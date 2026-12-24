// A new entry that isn't published (#201): no app hears of it, and the admin still finds it.

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createEntry } from '../src/entries.ts';
import { addWaiting, publish } from '../src/publishing.ts';
import { changeType, createType, type FieldChange } from '../src/types.ts';
import { world } from './world.ts';

const unquoted = (text: string) =>
  text.replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&quot;', '"').replaceAll('&#39;', "'").replaceAll('&amp;', '&');

// What a browser would send from the page's entry form.
function boxesOf(page: string): Record<string, string> {
  const form = /<form method="post"[^>]*class="sheet"[\s\S]*?<\/form>/.exec(page)![0];
  const sent: Record<string, string> = {};
  for (const [tag] of form.matchAll(/<input[^>]*>/g)) {
    const name = / name="([^"]*)"/.exec(tag)?.[1];
    if (name === undefined || (tag.includes('type="radio"') && !tag.includes(' checked'))) continue;
    sent[name] = unquoted(/ value="([^"]*)"/.exec(tag)?.[1] ?? '');
  }
  for (const [, name, text] of form.matchAll(/<textarea[^>]* name="([^"]*)"[^>]*>\n([\s\S]*?)<\/textarea>/g)) sent[name!] = unquoted(text!);
  for (const [, name, options] of form.matchAll(/<select[^>]* name="([^"]*)"[^>]*>([\s\S]*?)<\/select>/g)) {
    sent[name!] = unquoted(/<option value="([^"]*)" selected/.exec(options!)?.[1] ?? '');
  }
  return sent;
}

const dishFields: FieldChange[] = [
  { label: 'Name', kind: 'text', required: true },
  { label: 'Price', kind: 'number', required: false },
];
const menuFields: FieldChange[] = [
  { label: 'Title', kind: 'text', required: true },
  { label: 'Dish', kind: 'reference', required: false, target: 'dish' },
];
const DISHES = '/admin/types/dish/entries';
const MENUS = '/admin/types/menu/entries';

async function shop(t: TestContext) {
  const kit = await world(t);
  const { store, send, app } = kit;
  assert.ok(createType(store, { label: 'Dish', fields: dishFields, publishing: true }).ok);
  assert.ok(createType(store, { label: 'Menu', fields: menuFields, publishing: true }).ok);
  const open = async (url: string) => (await send('GET', url)).page;
  const form = (type: string) => open(`/admin/types/${type}/entries/new?id=${crypto.randomUUID()}`);
  // Fills a new form and presses a button.
  const add = async (type: string, typed: Record<string, string>, button: 'save' | 'publish' = 'save', page?: string) => {
    const sent = { ...boxesOf(page ?? (await form(type))), ...typed, ...(button === 'publish' && { publish: '1' }) };
    const done = await send('POST', `/admin/types/${type}/entries`, sent);
    // Published goes on to a blank form that names it, not published to the entry's own page.
    const to = new URL(done.status === 303 ? done.to : '/', 'http://x');
    const added = done.status === 303 ? (to.searchParams.get('added') ?? to.pathname.split('/').at(-1)!) : '';
    return { ...done, id: added };
  };
  // Presses a button on an entry's own page.
  const press = async (url: string, typed: Record<string, string> = {}, button: 'save' | 'publish' = 'save') =>
    send('POST', url, { ...boxesOf(await open(url)), ...typed, ...(button === 'publish' && { publish: '1' }) });

  store.createToken({ name: 'site', hash: createHash('sha256').update('secret').digest('hex'), access: 'read+write', types: 'every' });
  const api = async (method: 'GET' | 'POST' | 'DELETE' | 'PATCH', path: string, body?: object) => {
    const res = await app.inject({
      method,
      url: `/api${path}`,
      headers: { authorization: 'Bearer secret' },
      ...(body && { payload: body }),
    });
    return { status: res.statusCode, body: res.body };
  };
  const listed = async (type: string) => (JSON.parse((await api('GET', `/types/${type}/entries`)).body) as { entries: unknown[] }).entries;
  return { ...kit, open, form, add, press, api, listed };
}

const said = (page: string) => /<div role="(?:status|alert)"[^>]*>\s*<p>([\s\S]*?)<\/p>/.exec(page)?.[1];

test('added and not published: no app hears of it, by list or by id, and the admin has it', async (t) => {
  const { add, open, form, api, listed, store } = await shop(t);
  const blank = await form('dish');
  // Enter presses the first button, and that's never the one that publishes.
  assert.ok(blank.indexOf('Save, don&#39;t publish</button>') < blank.indexOf('>Publish</button>'));
  assert.doesNotMatch(blank, /Add entry|Not published|Throw away/);

  const done = await add('dish', { f_name: 'Dal', f_price: '12' }, 'save', blank);
  assert.equal(done.status, 303);
  assert.equal(done.to, `${DISHES}/${done.id}?back=unpublished`);
  const stayed = await open(done.to);
  assert.equal(said(stayed), 'Saved, not published.');
  assert.equal(boxesOf(stayed).f_name, 'Dal');
  assert.match(stayed, new RegExp(`<a href="${DISHES}/new">Add another entry</a>`));

  assert.deepEqual(await listed('dish'), []);
  assert.equal((await api('GET', `/types/dish/entries/${done.id}`)).status, 404);
  assert.equal((await api('PATCH', `/types/dish/entries/${done.id}`, { version: 1, data: { price: 1 } })).status, 404);
  assert.equal((await api('DELETE', `/types/dish/entries/${done.id}?version=1`)).status, 404);
  assert.equal(store.countEntries('dish'), 0);
  // A script can't point at it, and isn't told what it's called.
  const pointed = await api('POST', '/types/menu/entries', { data: { title: 'Lunch', dish: done.id } });
  assert.equal(pointed.status, 422);
  assert.doesNotMatch(pointed.body, /Dal/);

  const list = await open(DISHES);
  assert.match(list, new RegExp(`<a href="${DISHES}/${done.id}"><b>Dal</b>[\\s\\S]*?, not published</span>`));
  assert.match(list, /1 entry has changes that aren't published\./);
  assert.match(await open(`${DISHES}?q=dal`), new RegExp(`<a href="${DISHES}/${done.id}"`));
  assert.match(await open(`${DISHES}?waiting=1`), /<p>Never published\.<\/p>/);

  const own = await open(`${DISHES}/${done.id}`);
  assert.match(own, /Not published: apps don't have this entry yet\. Last changed by (you|the admin)\./);
  assert.equal(boxesOf(own).f_price, '12');
  assert.doesNotMatch(own, /throw-away|Earlier saves/);
});

test('saved again while it waits, then published: apps get it under the same id', async (t) => {
  const { add, press, open, api, listed, store } = await shop(t);
  const { id } = await add('dish', { f_name: 'Dal' });
  const url = `${DISHES}/${id}`;
  assert.equal((await press(url, { f_price: '14' })).to, `${url}?back=unpublished`);
  assert.deepEqual(await listed('dish'), []);

  const done = await press(url, {}, 'publish');
  assert.equal(done.to, `${url}?back=published`);
  assert.equal(said(await open(done.to)), 'Published.');
  assert.deepEqual(store.getEntry('dish', id)!.data, { name: 'Dal', price: 14 });
  assert.equal((await api('GET', `/types/dish/entries/${id}`)).status, 200);
  assert.equal(store.getWaiting('dish', id), undefined);
  assert.doesNotMatch(await open(url), /Not published/);
});

test('Publish on a new form sends it out at once, and twice makes one', async (t) => {
  const { add, form, open, store } = await shop(t);
  const blank = await form('dish');
  const first = await add('dish', { f_name: 'Dal' }, 'publish', blank);
  const again = await add('dish', { f_name: 'Dal' }, 'publish', blank);
  const saved = await add('dish', { f_name: 'Dal' }, 'save', blank);
  assert.deepEqual([again.id, saved.id], [first.id, first.id]);
  assert.equal(saved.to, `${DISHES}/${first.id}?back=published`);
  assert.deepEqual([store.countEntries('dish'), store.countNewEntries('dish')], [1, 0]);
  assert.match(await open(first.to), /<p>Published Dal\. Dish has 1 entry now\./);
});

test('Save then Publish from the same new form publishes the one that waits', async (t) => {
  const { add, form, store } = await shop(t);
  const blank = await form('dish');
  const first = await add('dish', { f_name: 'Dal' }, 'save', blank);
  const second = await add('dish', { f_name: 'Dal' }, 'publish', blank);
  assert.equal(second.id, first.id);
  assert.deepEqual([store.countEntries('dish'), store.countNewEntries('dish')], [1, 0]);
});

test('an empty required box can wait, and can\'t be published', async (t) => {
  const { add, press, open, store } = await shop(t);
  const refused = await add('dish', { f_price: '3' }, 'publish');
  assert.equal(refused.status, 422);
  assert.match(refused.page, /Not published: 1 field needs fixing\./);
  // Nothing of it was kept.
  assert.deepEqual([store.countEntries('dish'), store.countNewEntries('dish')], [0, 0]);

  const { id } = await add('dish', { f_price: '3' });
  const url = `${DISHES}/${id}`;
  const still = await press(url, {}, 'publish');
  assert.equal(still.status, 422);
  assert.match(still.page, /Name is required\. Fill it in\./);
  assert.match(still.page, /Not published: apps don't have this entry yet/);
  assert.match(await open(url), /Not published: apps don't have this entry yet/);
  assert.equal((await press(url, { f_name: 'Dal' }, 'publish')).to, `${url}?back=published`);
});

test('one that waits can point at another, and they publish in order', async (t) => {
  const { add, form, open, press, store } = await shop(t);
  const dal = await add('dish', { f_name: 'Dal' });
  assert.match(await form('menu'), new RegExp(`<option value="${dal.id}"[^>]*>Dal \\(not published\\)</option>`));

  const lunch = await add('menu', { f_title: 'Lunch', f_dish: dal.id });
  const url = `/admin/types/menu/entries/${lunch.id}`;
  assert.match(await open(url), new RegExp(`<option value="${dal.id}" selected`));
  // What it points at is said by name in the list, and found by it.
  assert.match(await open('/admin/types/menu/entries'), /Dal/);
  assert.match(await open('/admin/types/menu/entries?q=dal'), new RegExp(`href="${url}"`));

  const early = await press(url, {}, 'publish');
  assert.equal(early.status, 422);
  assert.match(early.page, /Publish &quot;Dal&quot; first\./);
  const atOnce = await add('menu', { f_title: 'Dinner', f_dish: dal.id }, 'publish');
  assert.match(atOnce.page, /Publish &quot;Dal&quot; first\./);
  assert.equal(store.countNewEntries('menu'), 1);

  await press(`${DISHES}/${dal.id}`, {}, 'publish');
  assert.equal((await press(url, {}, 'publish')).to, `${url}?back=published`);
});

test('a type without the switch doesn\'t offer what isn\'t out', async (t) => {
  const { add, store, open } = await shop(t);
  assert.ok(createType(store, { label: 'Card', fields: menuFields }).ok);
  const dal = await add('dish', { f_name: 'Dal' });
  assert.doesNotMatch(await open(`/admin/types/card/entries/new?id=${crypto.randomUUID()}`), new RegExp(dal.id));
});

test('deleted before it was published: kept with the deleted ones, and brought back it waits', async (t) => {
  const { add, open, send, listed, store } = await shop(t);
  const { id } = await add('dish', { f_name: 'Dal', f_price: '12' });
  const url = `${DISHES}/${id}`;
  const asked = await open(`${url}/delete`);
  assert.match(asked, /It was never published\. Brought back, it still isn't\./);
  const w = /name="w" value="(\d+)"/.exec(asked)![1]!;
  assert.equal((await send('POST', `${url}/delete`, { w })).to, `${DISHES}?deleted=1`);

  assert.deepEqual([store.countNewEntries('dish'), store.countDeleted('dish')], [0, 1]);
  assert.doesNotMatch(await open(DISHES), new RegExp(`<a href="${url}"`));
  assert.match(await open(`${DISHES}/deleted`), /<b>Dal<\/b>[\s\S]*?, never published/);

  const page = await open(`${DISHES}/deleted/${id}`);
  const version = /name="version" value="(\d+)"/.exec(page)![1]!;
  const back = await send('POST', `${DISHES}/deleted/${id}`, { version });
  assert.equal(back.to, `${url}?back=brought`);
  assert.equal(said(await open(back.to)), 'Brought back, not published.');
  assert.deepEqual(await listed('dish'), []);
  assert.deepEqual([store.countNewEntries('dish'), store.countDeleted('dish'), store.getNewEntry('dish', id)!.data], [1, 0, { name: 'Dal', price: 12 }]);
  // Pressed twice.
  assert.equal((await send('POST', `${DISHES}/deleted/${id}`, { version })).to, `${url}?back=already`);
});

test('a delete page left open while somebody publishes deletes nothing', async (t) => {
  const { add, open, send, press, store } = await shop(t);
  const { id } = await add('dish', { f_name: 'Dal' });
  const url = `${DISHES}/${id}`;
  const w = /name="w" value="(\d+)"/.exec(await open(`${url}/delete`))![1]!;
  await press(url, {}, 'publish');
  const late = await send('POST', `${url}/delete`, { w });
  assert.equal(late.status, 422);
  assert.ok(store.getEntry('dish', id));
});

test('publishing turned off after it was deleted: bringing it back says it goes to apps first', async (t) => {
  const { add, open, send, store } = await shop(t);
  const { id } = await add('dish', { f_name: 'Dal' });
  const url = `${DISHES}/${id}`;
  const w = /name="w" value="(\d+)"/.exec(await open(`${url}/delete`))![1]!;
  await send('POST', `${url}/delete`, { w });
  const before = await open(`${DISHES}/deleted/${id}`);
  const version = /name="version" value="(\d+)"/.exec(before)![1]!;
  const dish = store.getType('dish')!;
  const fields = dish.fields.map((f) => ({ from: f.key, label: f.label, kind: f.kind, required: f.required }));
  assert.ok(changeType(store, 'dish', { version: dish.version, label: 'Dish', fields, publishing: false }).ok);

  // The page from before the switch didn't say so.
  const stale = await send('POST', `${DISHES}/deleted/${id}`, { version });
  assert.equal(stale.status, 422);
  assert.match(stale.page, /bringing it back sends it to apps/);
  assert.equal(store.getEntry('dish', id), undefined);
  assert.equal((await send('POST', `${DISHES}/deleted/${id}`, { version, live: '1' })).to, `${url}?back=now`);
  assert.ok(store.getEntry('dish', id));
  assert.equal(store.countNewEntries('dish'), 0);
});

test('publishing can\'t be turned off while a new one waits, and the refusal names it', async (t) => {
  const { add, store } = await shop(t);
  await add('dish', { f_name: 'Dal' });
  const dish = store.getType('dish')!;
  const fields = dish.fields.map((f) => ({ from: f.key, label: f.label, kind: f.kind, required: f.required }));
  const done = changeType(store, 'dish', { version: dish.version, label: 'Dish', fields, publishing: false });
  assert.ok(!done.ok);
  assert.match(done.message, /1 entry of "Dish" has a change that isn't published\..*never published has nothing to throw away: publish it or delete it\./);
});

test('a pasted row is published, the page says so, and it can\'t point at one that isn\'t out', async (t) => {
  const { add, send, store } = await shop(t);
  await add('dish', { f_name: 'Dal' });
  const paste = '/admin/types/menu/entries/paste';
  const id = crypto.randomUUID();
  const refused = await send('POST', paste, { id, text: 'Title\tDish\nLunch\tDal' });
  assert.equal(refused.status, 422);
  assert.match(refused.page, /Row 2, &quot;Dish&quot;: it says &quot;Dal&quot;\. Publish &quot;Dal&quot; first\./);
  const shown = await send('POST', paste, { id, text: 'Title\nLunch' });
  assert.match(shown.page, /Add and publish 1 entry to Menu\?/);
  assert.match(shown.page, />Publish 1 entry<\/button>/);
  await send('POST', `${paste}/yes`, { id, text: 'Title\nLunch' });
  assert.equal(store.countEntries('menu'), 1);
});

test('the list pages through both kinds in the order they were saved', async (t) => {
  const { store, open, add } = await shop(t);
  const names: string[] = [];
  for (let i = 0; i < 60; i++) {
    const name = `Dish number ${String(i).padStart(2, '0')}`;
    if (i % 3 === 0) await add('dish', { f_name: name });
    else assert.ok(createEntry(store, 'dish', { name }).ok);
    names.unshift(name);
  }
  for (const start of [DISHES, `${DISHES}?q=number`]) {
    const seen: string[] = [];
    let url: string | undefined = start;
    while (url) {
      const page: string = await open(url);
      seen.push(...[...page.matchAll(/<li><a [^>]*><b>(Dish number \d\d)<\/b>/g)].map((m) => m[1]!));
      url = unquoted(/<a href="([^"]*)">(?:Older|More) entries<\/a>/.exec(page)?.[1] ?? '') || undefined;
    }
    assert.deepEqual(seen, names, start);
  }
});

test('a picture on one that waits has no public address until it\'s published, and goes when the entry is gone for good', async (t) => {
  const { store } = await shop(t);
  assert.ok(createType(store, { label: 'Shot', fields: [{ label: 'Photo', kind: 'picture', required: false }], publishing: true }).ok);
  const held = () => store.holdPicture('shot', 'photo', { mime: 'image/jpeg', width: 1, height: 1, bytes: Buffer.from('x') });
  const kept = (photo: string) => {
    const made = addWaiting(store, 'shot', { photo: { id: photo, description: '' } });
    assert.ok(made.ok);
    return made;
  };
  const first = held();
  const one = kept(first);
  assert.equal(store.publicPicture(first), undefined);
  assert.ok(publish(store, 'shot', one.id, { waiting: one.waiting!.version }).ok);
  assert.ok(store.publicPicture(first));

  const second = held();
  const two = kept(second);
  assert.ok(store.deleteNewEntry('shot', two.id, two.waiting!.version).ok);
  assert.ok(store.pictureInfo(second));
  store.removeDeleted('shot', two.id);
  assert.deepEqual([store.pictureInfo(second), store.getDeleted('shot', two.id), store.isFreeId(two.id)], [undefined, undefined, true]);
});

test('thirty days after it was deleted, nothing of it is left', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-01-01T00:00:00Z') });
  const { store } = await shop(t);
  const made = addWaiting(store, 'dish', { name: 'Dal' });
  assert.ok(made.ok);
  assert.ok(store.deleteNewEntry('dish', made.id, made.waiting!.version).ok);
  t.mock.timers.setTime(Date.parse('2026-01-30T00:00:00Z'));
  store.sweep();
  assert.ok(store.getDeleted('dish', made.id)?.neverOut);
  t.mock.timers.setTime(Date.parse('2026-02-02T00:00:00Z'));
  store.sweep();
  assert.deepEqual([store.getDeleted('dish', made.id), store.isFreeId(made.id)], [undefined, true]);
});

test('deleted while its form was open: the text is handed back to be added again', async (t) => {
  const { add, open, send, store } = await shop(t);
  const { id } = await add('dish', { f_name: 'Dal' });
  const url = `${DISHES}/${id}`;
  const stale = boxesOf(await open(url));
  const w = /name="w" value="(\d+)"/.exec(await open(`${url}/delete`))![1]!;
  await send('POST', `${url}/delete`, { w });
  for (const button of [{}, { publish: '1' }] as Record<string, string>[]) {
    const late = await send('POST', url, { ...stale, f_name: 'Dal tadka', ...button });
    assert.equal(late.status, 422);
    assert.match(late.page, /press Save, don(&#39;|')t publish: it(&#39;|')s saved as a new entry, not published\./);
    assert.equal(boxesOf(late.page).f_name, 'Dal tadka');
    assert.doesNotMatch(late.page, /throw-away/);
  }
  assert.equal(store.countNewEntries('dish'), 0);
});

// A byline fell off a live story, and nobody had taken it off (#276).
test('what is not published yet holds what it points at, in the admin and over the API', async (t) => {
  const { store, add, press, api, send } = await shop(t);
  const [dal, rice] = [(await add('dish', { f_name: 'Dal' }, 'publish')).id, (await add('dish', { f_name: 'Rice' }, 'publish')).id];
  const lunch = (await add('menu', { f_title: 'Lunch', f_dish: dal }, 'publish')).id;
  const dinner = (await add('menu', { f_title: 'Secret dinner', f_dish: rice })).id;
  await press(`${MENUS}/${lunch}`, { f_dish: rice });

  const page = `${DISHES}/${rice}/delete`;
  const refused = await send('POST', page, { version: '1' });
  assert.equal(refused.status, 422);
  assert.match(refused.page, /Not deleted: 2 entries point at &quot;Rice&quot; through &quot;Dish&quot; in what isn&#39;t published yet\. Change them first, then delete\. They are: <a [^>]*>Secret dinner<\/a>, <a [^>]*>Lunch<\/a>\./);
  const script = await api('DELETE', `/types/dish/entries/${rice}?version=1`);
  assert.equal(script.status, 409);
  const { message } = (JSON.parse(script.body) as { error: { message: string } }).error;
  // The name of one that was never published isn't for scripts.
  assert.match(message, /^Not deleted: 1 entry points at "Rice" through "Dish" in what isn't published yet\. Change it in the admin first, then delete\. It is: Lunch\. 1 entry this token can't see also points at "Rice"\./);
  assert.doesNotMatch(message, /Secret/);

  // Thrown away or changed, it lets go. What's deleted holds nobody either.
  const { version } = store.getWaiting('menu', lunch)!;
  assert.equal((await send('POST', `${MENUS}/${lunch}/throw-away`, { w: String(version) })).status, 303);
  const w = String(store.getWaiting('menu', dinner)!.version);
  assert.equal((await send('POST', `${MENUS}/${dinner}/delete`, { w })).status, 303);
  assert.equal((await api('DELETE', `/types/dish/entries/${rice}?version=1`)).status, 204);
});

test('a new one that is not published is held by another, and lets itself go', async (t) => {
  const { store, add, send } = await shop(t);
  const dal = (await add('dish', { f_name: 'Dal' })).id;
  const lunch = (await add('menu', { f_title: 'Lunch', f_dish: dal })).id;
  const remove = (type: string, id: string) => send('POST', `/admin/types/${type}/entries/${id}/delete`, { w: String(store.getWaiting(type, id)!.version) });
  const refused = await remove('dish', dal);
  assert.equal(refused.status, 422);
  assert.match(refused.page, /1 entry points at &quot;Dal&quot; through &quot;Dish&quot; in what isn&#39;t published yet\. Change it first, then delete\. It is: <a [^>]*>Lunch<\/a>/);
  assert.ok(store.getNewEntry('dish', dal));
  assert.equal((await remove('menu', lunch)).status, 303);
  assert.equal((await remove('dish', dal)).status, 303);
});

test('waiting for something that is gone, from before that was refused: Publish asks, and never empties the box by itself', async (t) => {
  for (const many of [false, true]) {
    const { store, add, press, open, send } = await shop(t);
    // Over two hundred there's a box to find one in, not a dropdown.
    if (many) store.transaction(() => { for (let i = 0; i < 210; i++) store.createEntry('dish', { name: `Dish ${i}` }); });
    const [dal, rice] = [(await add('dish', { f_name: 'Dal' }, 'publish')).id, (await add('dish', { f_name: 'Rice' }, 'publish')).id];
    const lunch = (await add('menu', { f_title: 'Lunch', f_dish: dal }, 'publish')).id;
    const url = `${MENUS}/${lunch}`;
    await press(url, { f_dish: rice });
    assert.ok(store.deleteEntry('dish', rice, 1).ok);

    const opened = await open(url);
    assert.match(opened, /The one you picked for &quot;Dish&quot; isn&#39;t in &quot;Dish&quot; any more\. Pick another, or No answer yet\./);
    assert.match(opened, many ? /value="[^"]+" checked> Rice, deleted</ : /<option value="[^"]+" selected>Rice, deleted<\/option>/);
    for (let presses = 0; presses < 3; presses++) {
      const refused = await press(url, {}, 'publish');
      assert.equal(refused.status, 422);
      assert.equal(said(refused.page), 'Not published: 1 field needs fixing.');
      // And from the page that came back.
      assert.equal((await send('POST', url, { ...boxesOf(refused.page), publish: '1' })).status, 422);
      assert.equal(store.getEntry('menu', lunch)!.data.dish, dal);
    }
    // Something else saved meanwhile leaves the box as it is.
    assert.equal((await press(url, { f_title: 'Late lunch' })).status, 303);
    assert.equal(store.getWaiting('menu', lunch)!.data.dish, rice);
    assert.equal((await press(url, { f_dish: '' }, 'publish')).status, 303);
    assert.equal(store.getEntry('menu', lunch)!.data.dish ?? null, null);
    assert.equal(store.getEntry('menu', lunch)!.data.title, 'Late lunch');
  }
});

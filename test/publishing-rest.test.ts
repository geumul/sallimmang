// The rest of publishing in the admin (#200): the switch, what the lists say, throwing away and bringing back, and the
// pages that change what apps get.

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { changeType, createType, type FieldChange } from '../src/types.ts';
import { updateEntry } from '../src/entries.ts';
import { addPerson, logIn, makeLink, setPassword } from '../src/people.ts';
import { element } from './markup.ts';
import { world } from './world.ts';

const fields: FieldChange[] = [
  { label: 'Name', kind: 'text', required: true },
  { label: 'Price', kind: 'number', required: false },
  { label: 'Story', kind: 'long_text', required: false },
];

const unquoted = (text: string) =>
  text.replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&quot;', '"').replaceAll('&#39;', "'").replaceAll('&amp;', '&');

// What a browser would send from a form of the page: the one whose opening tag matches.
function boxesOf(page: string, opens: RegExp): Record<string, string> {
  const form = [...page.matchAll(/<form method="post"[\s\S]*?<\/form>/g)].map(([one]) => one).find((one) => opens.test(one.slice(0, one.indexOf('>'))))!;
  const sent: Record<string, string> = {};
  for (const [tag] of form.matchAll(/<input[^>]*>/g)) {
    const name = / name="([^"]*)"/.exec(tag)?.[1];
    if (name === undefined || (/type="(radio|checkbox)"/.test(tag) && !/ checked[ >]/.test(tag))) continue;
    sent[name] = unquoted(/ value="([^"]*)"/.exec(tag)?.[1] ?? 'on');
  }
  for (const [, name, text] of form.matchAll(/<textarea[^>]* name="([^"]*)"[^>]*>\n([\s\S]*?)<\/textarea>/g)) sent[name!] = unquoted(text!);
  return sent;
}

const said = (page: string) => /<div role="(?:status|alert)"[^>]*>\s*<p>([\s\S]*?)<\/p>/.exec(page)?.[1];

async function shop(t: TestContext, publishing = true) {
  const kit = await world(t);
  const { store, send, add } = kit;
  assert.ok(createType(store, { label: 'Dish', fields, publishing }).ok);
  const dal = add('dish', { name: 'Dal', price: 12, story: 'Lentils.' });
  const list = '/admin/types/dish/entries';
  const url = `${list}/${dal.id}`;
  const open = async (at = url) => (await send('GET', at)).page;
  // Sends a form and comes back with the page it ends on.
  const post = async (to: string, form: Record<string, string>) => {
    const done = await send('POST', to, form);
    return done.status === 303 ? { ...done, page: await open(done.to) } : done;
  };
  const save = async (typed: Record<string, string>) => post(url, { ...boxesOf(await open(), /class="sheet"/), ...typed });
  const out = () => store.getEntry('dish', dal.id)!.data;
  const waiting = () => store.getWaiting('dish', dal.id)?.data;
  const typeForm = async () => boxesOf(await open('/admin/types/dish'), /action="\/admin\/types\/dish"/);
  return { ...kit, dal, list, url, open, post, save, out, waiting, typeForm };
}

test('the switch on the type page turns publishing on, and off only when nothing waits', async (t) => {
  const { store, open, post, save, typeForm, list } = await shop(t, false);
  const page = await open('/admin/types/dish');
  assert.match(page, /name="publishing" aria-describedby="publishing-about" > <label for="publishing">Let people save without publishing</);
  assert.ok((await post('/admin/types/dish', { ...(await typeForm()), publishing: 'on' })).status === 303);
  assert.equal(store.getType('dish')!.publishing, true);
  // Saved again as it stands, it stays on.
  await post('/admin/types/dish', await typeForm());
  assert.equal(store.getType('dish')!.publishing, true);

  await save({ f_price: '15' });
  const { publishing: _, ...unticked } = await typeForm();
  const refused = await post('/admin/types/dish', unticked);
  assert.equal(refused.status, 422);
  assert.equal(said(refused.page), '1 entry of &quot;Dish&quot; has a change that isn&#39;t published. Publish it or throw it away first.');
  assert.match(refused.page, new RegExp(`<a href="${list}\\?waiting=1"[^>]*>Show them`));
  // The box stays as it was left, so it can be put right and pressed again.
  assert.doesNotMatch(refused.page, /name="publishing"[^>]* checked/);
  assert.equal(store.getType('dish')!.publishing, true);
});

test('the list says which entries have changes that are not published, and shows only those', async (t) => {
  const { store, add, open, save, list, url } = await shop(t);
  add('dish', { name: 'Rice' });
  assert.doesNotMatch(await open(list), /published/);
  await save({ f_price: '15' });
  const all = await open(list);
  assert.match(all, /1 entry has changes that aren't published\. <a href="[^"]*\?waiting=1">Show them<\/a>/);
  assert.equal(all.match(/changes not published/g)?.length, 1);

  const only = await open(`${list}?waiting=1`);
  assert.match(only, new RegExp(`href="${url}"><b>Dal</b>`));
  assert.doesNotMatch(only, /Rice/);
  assert.match(only, /changed <time[^>]*>[^<]*<\/time> in the admin/);
  assert.match(only, /<p>Changed: Price<\/p>/);

  // Deleted, it's not on either.
  assert.ok(store.deleteEntry('dish', store.listWaiting('dish', { limit: 9 }).waiting[0]!.id, 1).ok);
  assert.doesNotMatch(await open(list), /published/);
  assert.match(await open(`${list}?waiting=1`), /Nothing is waiting to be published\./);
});

test('the list of what waits goes on to older changes', async (t) => {
  const { store, add, open, list } = await shop(t);
  for (let i = 0; i < 23; i += 1) {
    const { id } = add('dish', { name: `Dish ${i}` });
    store.putWaiting({ type: 'dish', id, isNew: false, data: { price: i }, was: { price: { mark: '', by: 'admin', at: '2026-01-01T00:00:00.000Z' } } }, true);
  }
  const first = await open(`${list}?waiting=1`);
  assert.match(first, /23 in all/);
  assert.match(first, /<b>Dish 22<\/b>/);
  const older = unquoted(/<a href="([^"]*before=\d+[^"]*)">Older changes/.exec(first)![1]!);
  const second = await open(older);
  assert.deepEqual([...second.matchAll(/<b>(Dish \d+)<\/b>/g)].map((match) => match[1]), ['Dish 2', 'Dish 1', 'Dish 0']);
});

test('throwing away asks first, and what was thrown away can be brought back at once', async (t) => {
  const { open, post, save, out, waiting, url } = await shop(t);
  assert.doesNotMatch(await open(), /Throw away/);
  const saved = await save({ f_price: '15', f_story: 'Lentils.\nAnd cumin.' });
  assert.match(saved.page, new RegExp(`<a href="${url}/throw-away">Throw away waiting changes</a>`));

  const asked = await open(`${url}/throw-away`);
  assert.match(asked, /<p><b>Price<\/b>: 15\. Apps get 12\. Changed by the admin\.<\/p>/);
  assert.match(asked, /<h2>Story<\/h2>/);
  assert.deepEqual(waiting(), { price: 15, story: 'Lentils.\nAnd cumin.' });

  const form = boxesOf(asked, /throw-away/);
  const thrown = await post(`${url}/throw-away`, form);
  assert.equal(said(thrown.page), 'Waiting changes thrown away.');
  assert.deepEqual([waiting(), out().price], [undefined, 12]);
  // A second press says the same.
  assert.equal(said((await post(`${url}/throw-away`, form)).page), 'Waiting changes thrown away.');

  const back = boxesOf(thrown.page, /bring-back/);
  const brought = await post(`${url}/bring-back`, back);
  assert.equal(said(brought.page), 'Brought back, not published.');
  assert.deepEqual([waiting(), out().price], [{ price: 15, story: 'Lentils.\nAnd cumin.' }, 12]);
  assert.equal(said((await post(`${url}/bring-back`, back)).page), 'Brought back, not published.');
  // The address of the first answer says nothing once it's back.
  assert.doesNotMatch(await open(thrown.to), /thrown away/);
});

test('throwing away from a page that is out of date throws nothing away', async (t) => {
  const { open, post, save, waiting, url } = await shop(t);
  await save({ f_price: '15' });
  const form = boxesOf(await open(`${url}/throw-away`), /throw-away/);
  await save({ f_price: '16' });
  const refused = await post(`${url}/throw-away`, form);
  assert.equal(refused.status, 422);
  assert.match(said(refused.page)!, /nothing was thrown away/);
  assert.match(refused.page, /<b>Price<\/b>: 16\./);
  assert.deepEqual(waiting(), { price: 16 });
});

test('earlier saves list what was thrown away, and a newer change to the same box stands in its way', async (t) => {
  const { open, post, save, waiting, url, add } = await shop(t);
  assert.doesNotMatch(await open(), /Earlier saves/);
  await save({ f_price: '15' });
  await post(`${url}/throw-away`, boxesOf(await open(`${url}/throw-away`), /throw-away/));
  // With nothing saved over yet, there's still a way there.
  assert.match(await open(), new RegExp(`<a href="${url}/saves">Earlier saves</a>`));
  const saves = await open(`${url}/saves`);
  assert.match(saves, /<h2>Thrown away, never published<\/h2>/);
  assert.match(saves, /<b>Thrown away <time[^>]*>[^<]*<\/time><\/b> in the admin · Price: 15<\/p>/);
  const form = boxesOf(saves, /bring-back/);

  // Another entry's address doesn't bring it back.
  const rice = add('dish', { name: 'Rice' });
  await post(`/admin/types/dish/entries/${rice.id}/bring-back`, form);
  assert.equal(waiting(), undefined);

  await save({ f_price: '17' });
  const refused = await post(`${url}/bring-back`, form);
  assert.equal(refused.status, 422);
  assert.equal(said(refused.page), 'Publish or throw away the newer changes first.');
  assert.deepEqual(waiting(), { price: 17 });
  // Both things it says to do work from the page it says it on.
  assert.match(refused.page, new RegExp(`<a href="${url}/throw-away">Throw away waiting changes</a>`));
  const published = await post(url, { ...boxesOf(refused.page, /class="sheet"/), publish: '1' });
  assert.equal(said(published.page), 'Published.');
});

test('bringing back what has been published since says apps have it', async (t) => {
  const { open, post, save, out, waiting, url } = await shop(t);
  await save({ f_price: '15' });
  await post(`${url}/throw-away`, boxesOf(await open(`${url}/throw-away`), /throw-away/));
  const form = boxesOf(await open(`${url}/saves`), /bring-back/);
  await post(url, { ...boxesOf(await open(), /class="sheet"/), f_price: '15', publish: '1' });
  assert.equal(said((await post(`${url}/bring-back`, form)).page), 'Nothing to bring back. Apps already get all of it.');
  assert.deepEqual([out().price, waiting()], [15, undefined]);
});

test('the delete page says what waits goes with it', async (t) => {
  const { open, save, url } = await shop(t);
  assert.doesNotMatch(await open(`${url}/delete`), /published/);
  await save({ f_price: '15' });
  assert.match(await open(`${url}/delete`), /Changes that aren't published are deleted with it, and come back if it does\./);
});

test('putting an earlier save back says apps get it at once, before and after', async (t) => {
  const { store, dal, open, post, save, out, waiting, url } = await shop(t);
  assert.ok(updateEntry(store, 'dish', dal.id, 1, { price: 13 }).ok);
  const first = await open(`${url}/saves/1`);
  assert.match(first, /<p id="at-once">Apps get these values as soon as you put them back\.<\/p>/);
  assert.match(first, /<button class="main" aria-describedby="at-once">Put these values back</);
  const done = await post(`${url}/saves/1`, boxesOf(first, /saves\/1/));
  assert.equal(said(done.page), 'Put back. Apps get it now. What was there before is under Earlier saves.');
  assert.equal(out().price, 12);

  await save({ f_price: '99' });
  const second = await open(`${url}/saves/2`);
  assert.match(second, /as soon as you put them back\. Changes that aren't published stay waiting\.<\/p>/);
  const again = await post(`${url}/saves/2`, boxesOf(second, /saves\/2/));
  assert.equal(said(again.page), 'Put back. Apps get it now. A box with a waiting change still shows that change.');
  assert.deepEqual([out().price, waiting()], [13, { price: 99 }]);
});

test('with publishing off none of it is there, and thrown away changes are not brought back', async (t) => {
  const { store, dal, open, post, save, url, list } = await shop(t);
  await save({ f_price: '15' });
  await post(`${url}/throw-away`, boxesOf(await open(`${url}/throw-away`), /throw-away/));
  const version = store.listThrown('dish', dal.id)[0]!.version;
  const type = store.getType('dish')!;
  const kept = type.fields.map((f) => ({ from: f.key, label: f.label, kind: f.kind, required: f.required }));
  assert.ok(changeType(store, 'dish', { version: type.version, label: 'Dish', fields: kept, publishing: false }).ok);
  assert.ok(updateEntry(store, 'dish', dal.id, 1, { price: 13 }).ok);

  for (const page of [url, list, `${list}?waiting=1`, `${url}/delete`, `${url}/saves`, `${url}/saves/1`]) {
    assert.doesNotMatch(await open(page), /publish|Thrown away|at-once/i, page);
  }
  for (const to of [`${url}/throw-away`, `${url}/bring-back`]) {
    const done = await post(to, { w: String(version), v: String(version) });
    assert.equal(done.to, url);
  }
  assert.equal(store.getWaiting('dish', dal.id), undefined);
});

test('somebody whose changes were thrown away is told who did it, until they are brought back (#357)', async (t) => {
  const { store, app, dal, url, open } = await shop(t);
  const person = async (name: string) => {
    const added = addPerson(store, { name, kind: 'editor' });
    assert.ok(added.ok);
    assert.ok((await setPassword(store, makeLink(store, added.person.id, null)!, 'long enough words')).ok);
    const cookie = `sallimmang_admin=${await logIn(store, name, 'long enough words')}`;
    const headers = { host: 'localhost:3000', origin: 'http://localhost:3000', cookie };
    const get = async (at = url) => (await app.inject({ method: 'GET', url: at, headers })).body;
    const post = async (to: string, form: Record<string, string>) =>
      app.inject({
        method: 'POST',
        url: to,
        headers: { ...headers, 'content-type': 'application/x-www-form-urlencoded' },
        payload: new URLSearchParams(form).toString(),
      });
    return { get, post };
  };
  const ana = await person('ana');
  const ben = await person('Ben');
  const cleo = await person('Cleo');
  const told = /threw away your changes, <time/;

  await ana.post(url, { ...boxesOf(await ana.get(), /class="sheet"/), f_story: 'Lentils, and more.' });
  assert.doesNotMatch(await ana.get(), told);
  await ben.post(`${url}/throw-away`, boxesOf(await ben.get(`${url}/throw-away`), /throw-away/));

  const page = await ana.get();
  assert.match(page, new RegExp(`<p>Ben threw away your changes, <time datetime="[^"]+">[^<]+</time>\\. You can bring them back from <a href="${url}/saves">Earlier saves</a>\\.</p>`));
  // Nobody else: not who threw them away, someone who had nothing in them, or the server password.
  assert.doesNotMatch(await ben.get(), told);
  assert.doesNotMatch(await cleo.get(), told);
  assert.doesNotMatch(await open(), told);

  await ana.post(`${url}/bring-back`, boxesOf(await ana.get(`${url}/saves`), /bring-back/));
  assert.equal(store.getWaiting('dish', dal.id)?.data.story, 'Lentils, and more.');
  assert.doesNotMatch(await ana.get(), told);

  // Thrown away again, and this time typed again by hand, first only waiting and then published.
  await ben.post(`${url}/throw-away`, boxesOf(await ben.get(`${url}/throw-away`), /throw-away/));
  assert.match(await ana.get(), told);
  await ana.post(url, { ...boxesOf(await ana.get(), /class="sheet"/), f_story: 'Something else.' });
  assert.match(await ana.get(), told);
  await ana.post(url, { ...boxesOf(await ana.get(), /class="sheet"/), f_story: 'Lentils, and more.' });
  assert.doesNotMatch(await ana.get(), told);
  await ana.post(url, { ...boxesOf(await ana.get(), /class="sheet"/), publish: '1' });
  assert.equal(store.getEntry('dish', dal.id)!.data.story, 'Lentils, and more.');
  assert.doesNotMatch(await ana.get(), told);
});

test('throwing away your own changes is not news to you (#357)', async (t) => {
  const { url, open, post, save } = await shop(t);
  await save({ f_price: '15' });
  await post(`${url}/throw-away`, boxesOf(await open(`${url}/throw-away`), /throw-away/));
  assert.doesNotMatch(await open(), /threw away your changes/);
});

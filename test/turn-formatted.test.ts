// Long text turned into formatted text where it is (#212): the change itself. Its page comes after.

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { markOf } from '../src/marks.ts';
import { valuesOf } from '../src/admin-entries.ts';
import { deleteEntry, restoreEntry } from '../src/entries.ts';
import { addWaiting, bringBack, publish, saveWaiting, throwAway } from '../src/publishing.ts';
import { plainAsRich, wordsOfRich } from '../src/rich-text.ts';
import type { Store, Writer } from '../src/store.ts';
import { createType, turnFormatted } from '../src/types.ts';
import { world } from './world.ts';

const STARS = '* 2*3 = 6 [sic]\n\n# not a heading';
const TURNED = '\\* 2\\*3 = 6 \\[sic\\]\n\n\\# not a heading';
const ANA: Writer = { token: 'website', made: '2026-12-01T00:00:00.000Z' };

async function paper(t: TestContext) {
  const kit = await world(t);
  const { store } = kit;
  const fields = [
    { label: 'Title', kind: 'text', required: true },
    { label: 'Body', kind: 'long_text', required: false },
    { label: 'Aside', kind: 'long_text', required: false, key: 'constructor' },
  ];
  assert.ok(createType(store, { label: 'Story', fields, publishing: true }).ok);
  assert.ok(createType(store, { label: 'Other', fields }).ok);
  return { ...kit, turn: () => turnFormatted(store, 'story', 'body', store.getType('story')!.version) };
}

// Saves a text into Body without publishing it, as the form does.
function wait(store: Store, id: string, body: string): number {
  const type = store.getType('story')!;
  const entry = store.getEntry('story', id)!;
  const shown = valuesOf(type, { ...entry, data: { ...entry.data, ...store.getWaiting('story', id)?.data } });
  const live = markOf(valuesOf(type, entry).get('body') ?? '');
  const box = { key: 'body', text: body, value: body, opened: markOf(shown.get('body') ?? ''), live };
  const kept = saveWaiting(store, 'story', id, [box], (one) => valuesOf(type, one));
  assert.ok(kept.ok && kept.waiting);
  return kept.waiting.version;
}

test('every word stays as it was written, and only what changes gets a new version', async (t) => {
  const { store, turn } = await paper(t);
  const plain = store.createEntry('story', { title: 'A * b', body: 'No marks.\nTwo lines.', constructor: STARS }, undefined, ANA);
  const starred = store.createEntry('story', { title: 'Sums', body: STARS }, undefined, ANA);
  const empty = store.createEntry('story', { title: 'Nothing' });
  const other = store.createEntry('other', { title: 'Another type', body: STARS });
  const before = store.listEntries('story', { limit: 10 }).entries.map((entry) => entry.id);

  const result = turn();
  assert.ok(result.ok);
  assert.equal(result.type.fields.find((field) => field.key === 'body')!.kind, 'rich_text');
  assert.deepEqual(store.getEntry('story', plain.id), plain);
  assert.deepEqual(store.getEntry('story', starred.id), { ...starred, version: 2, data: { title: 'Sums', body: TURNED } });
  assert.equal(wordsOfRich(TURNED), STARS);
  assert.deepEqual(store.getEntry('story', empty.id), empty);
  assert.deepEqual(store.getEntry('other', other.id), other);
  assert.deepEqual(store.listEntries('story', { limit: 10 }).entries.map((entry) => entry.id), before);
  // Nobody saved anything.
  assert.deepEqual(store.listSaves('story', starred.id), []);
  assert.deepEqual(store.updateEntry('story', starred.id, 1, { title: 'Old' }), { ok: false, reason: 'stale', currentVersion: 2 });
});

test('earlier saves and deleted entries are turned too', async (t) => {
  const { store, turn } = await paper(t);
  const { id } = store.createEntry('story', { title: 'One', body: STARS });
  store.updateEntry('story', id, 1, { title: 'One', body: 'Now without.' });
  const gone = store.createEntry('story', { title: 'Two', body: STARS });
  assert.ok(deleteEntry(store, 'story', gone.id, 1, 'every').ok);

  assert.ok(turn().ok);
  assert.deepEqual(store.listSaves('story', id).map((save) => [save.version, save.data.body]), [[1, TURNED]]);
  assert.ok(restoreEntry(store, 'story', gone.id, 1, {}).ok);
  assert.equal(store.getEntry('story', gone.id)!.data.body, TURNED);
});

test("what's waiting is turned, and still publishes without a question", async (t) => {
  const { store, turn } = await paper(t);
  const { id } = store.createEntry('story', { title: 'One', body: STARS });
  const version = wait(store, id, `${STARS}!`);
  const fresh = addWaiting(store, 'story', { title: 'New', body: STARS });
  const thrown = store.createEntry('story', { title: 'Two', body: '*' });
  const away = wait(store, thrown.id, '**');
  assert.ok(throwAway(store, 'story', thrown.id, away).ok);
  const deleted = store.createEntry('story', { title: 'Three', body: '*' });
  wait(store, deleted.id, '***');
  assert.ok(deleteEntry(store, 'story', deleted.id, 1, 'every').ok);

  assert.ok(turn().ok);
  assert.ok(publish(store, 'story', id, { waiting: version, entry: 2 }).ok);
  assert.equal(store.getEntry('story', id)!.data.body, `${TURNED}!`);

  assert.ok(fresh.ok && publish(store, 'story', fresh.id, { waiting: fresh.waiting!.version }).ok);
  assert.equal(store.getEntry('story', fresh.id)!.data.body, TURNED);

  const back = bringBack(store, 'story', away);
  assert.ok(back.ok && publish(store, 'story', thrown.id, { waiting: back.waiting!.version, entry: 2 }).ok);
  assert.equal(store.getEntry('story', thrown.id)!.data.body, '\\*\\*');

  assert.ok(restoreEntry(store, 'story', deleted.id, 1, {}).ok);
  const seen = { waiting: store.getWaiting('story', deleted.id)!.version, entry: 2, unpublished: store.getUnpublished(deleted.id)!.n };
  assert.ok(publish(store, 'story', deleted.id, seen).ok);
  assert.equal(store.getEntry('story', deleted.id)!.data.body, '\\*\\*\\*');
});

test('a question that was there before the turn is still asked after it', async (t) => {
  const { store, turn } = await paper(t);
  // The waiting change was made when `\*` was out, and somebody published `*` since. Turned, that's `\*` too.
  const { id } = store.createEntry('story', { title: 'One', body: '\\*' });
  const version = wait(store, id, 'Mine');
  store.updateEntry('story', id, 1, { title: 'One', body: '*' });
  assert.ok(turn().ok);
  assert.deepEqual(publish(store, 'story', id, { waiting: version, entry: 3 }), { ok: false, reason: 'clash', keys: ['body'] });
});

test("a change that's none once it's turned isn't waiting any more", async (t) => {
  const { store, turn } = await paper(t);
  const { id } = store.createEntry('story', { title: 'One', body: 'a\n\n\nb' });
  wait(store, id, 'a\n\nb');
  assert.ok(turn().ok);
  assert.equal(store.getEntry('story', id)!.data.body, 'a\n\nb');
  assert.equal(store.getWaiting('story', id), undefined);
});

test('a new entry that was never published is turned, a deleted one too', async (t) => {
  const { store, turn } = await paper(t);
  const [there, gone] = ['There', 'Gone'].map((title) => {
    const kept = addWaiting(store, 'story', { title, body: STARS });
    assert.ok(kept.ok && kept.waiting);
    return { id: kept.id, version: kept.waiting.version };
  });
  assert.ok(store.deleteNewEntry('story', gone!.id, gone!.version).ok);

  assert.ok(turn().ok);
  assert.equal(store.getNewEntry('story', there!.id)!.data.body, TURNED);
  assert.equal(store.getDeleted('story', gone!.id)!.entry.data.body, TURNED);
  assert.ok(store.bringBackNewEntry('story', gone!.id, gone!.version));
  assert.ok(publish(store, 'story', gone!.id, { waiting: store.getWaiting('story', gone!.id)!.version }).ok);
  assert.equal(store.getEntry('story', gone!.id)!.data.body, TURNED);
});

test("what can't be turned is refused, and nothing is written", async (t) => {
  const { store, turn } = await paper(t);
  const { id } = store.createEntry('story', { title: '*', body: '*' });
  const refused = (field: string, version = 1): string => {
    const result = turnFormatted(store, 'story', field, version);
    return result.ok ? 'turned' : result.message;
  };
  assert.equal(refused('title'), '"Title" is a text field. Only long text can be turned into formatted text.');
  assert.equal(refused('nope'), 'There\'s no field "nope" on this type.');
  assert.equal(refused('body', 7), '"Story" changed since you opened this page, so nothing was turned into formatted text.');
  assert.equal(store.getEntry('story', id)!.version, 1);
  assert.ok(turn().ok);
  assert.equal(refused('body', 2), '"Body" is a formatted text field. Only long text can be turned into formatted text.');
  assert.equal(store.getEntry('story', id)!.data.body, plainAsRich('*'));
});

// The page, and the forms that were open before.

const PAGE = '/admin/types/story/fields/body/format';

test('the page says what it found and changes nothing, and the button lands on the type', async (t) => {
  const { store, send } = await paper(t);
  assert.doesNotMatch((await send('GET', '/admin/types/story')).page, /Turn into formatted text/, 'its Kind can still be changed');
  store.createEntry('story', { title: 'Tagged', body: '<p>Hello</p>' });
  store.createEntry('story', { title: 'Spaced', body: '  a\n\n\nb' });
  const plain = store.createEntry('story', { title: 'Plain', body: '1 < 2, mail <ana@a.example>\n\nEnd ' });
  store.createEntry('story', { title: 'Empty' });

  const type = await send('GET', '/admin/types/story');
  assert.match(type.page, new RegExp(`Fixed, because the type already has entries\\.</p>\\s*<p><a href="${PAGE}">Turn into formatted text</a>`));
  const { page } = await send('GET', PAGE);
  assert.match(page, /3 entries have something in Body\./);
  assert.match(page, /1 of them has HTML in it, like <code>&lt;p&gt;<\/code>/);
  assert.match(page, />Tagged<\/a>/);
  assert.doesNotMatch(page, />(Plain|Spaced)<\/a>/);
  assert.match(page, /<p>1 has spaces at the start of a line, or more than one empty line in a row\. Those go\. The words stay\.<\/p>/);
  assert.match(page, /It should show <code>html\.body<\/code>\. <code>data\.body<\/code> gets marks in it, like <code>\*\*<\/code> round bold words and <code>\\<\/code> before a real/);
  assert.match(page, /This can't be turned back\./);
  assert.equal(store.getType('story')!.version, 1);

  const pressed = await send('POST', PAGE, { version: '1' });
  assert.equal(pressed.to, '/admin/types/story?formatted=body');
  assert.match((await send('GET', pressed.to)).page, /(&quot;|")Body(&quot;|") is formatted text now\./);
  assert.equal(store.getEntry('story', plain.id)!.data.body, '1 < 2, mail <ana@a.example>\n\nEnd');
  assert.equal((await send('POST', PAGE, { version: '1' })).to, pressed.to, 'pressed twice');
  assert.equal((await send('GET', PAGE)).to, '/admin/types/story');
});

test('a page from before the type changed turns nothing', async (t) => {
  const { store, send } = await paper(t);
  store.createEntry('story', { title: 'One', body: '*' });
  const { status, page } = await send('POST', PAGE, { version: '9' });
  assert.equal(status, 422);
  assert.match(page, /changed since you opened this page, so nothing was turned into formatted text/);
  assert.doesNotMatch(page, /<button>Turn/);
  assert.equal(store.getType('story')!.fields[1]!.kind, 'long_text');
});

// What a browser would send from a page: every hidden input and text box in the entry form.
function boxesOn(page: string): Record<string, string> {
  const text = (s: string) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');
  const form = page.slice(page.indexOf('class="sheet"'));
  const inputs = [...form.matchAll(/<input [^>]*name="([^"]+)"[^>]*value="([^"]*)"/g)].map(([, name, value]) => [name!, text(value!)]);
  const areas = [...form.matchAll(/<textarea [^>]*name="([^"]+)"[^>]*>\n([^<]*)<\/textarea>/g)].map(([, name, value]) => [name!, text(value!)]);
  return Object.fromEntries([...inputs, ...areas]);
}

for (const publishing of [false, true]) {
  test(`a form that was open before is read as plain words, publishing ${publishing ? 'on' : 'off'}`, async (t) => {
    const { store, send, turn } = await paper(t);
    if (!publishing) store.updateType('story', { label: 'Story', fields: store.getType('story')!.fields, publishing: false });
    const button: Record<string, string> = publishing ? { publish: '1' } : {};
    const at = (id: string) => `/admin/types/story/entries/${id}`;
    // Publish asks to look it over when the entry has moved, by the turning too. What was typed is on that page, in marks.
    const save = async (id: string, form: Record<string, string>): Promise<number> => {
      const first = await send('POST', at(id), { ...form, ...button });
      if (!publishing || first.status === 303) return first.status;
      assert.match(first.page, /press Publish again/i);
      return (await send('POST', at(id), { ...boxesOn(first.page), ...button })).status;
    };
    const body = (id: string) => store.getEntry('story', id)!.data.body;
    const typed = store.createEntry('story', { title: 'One', body: STARS });
    const left = store.createEntry('story', { title: 'Two', body: '  a\n\n\n* b' });
    const same = store.createEntry('story', { title: 'Three', body: 'No marks' });
    const [typedForm, leftForm, sameForm] = await Promise.all([typed, left, same].map(async ({ id }) => boxesOn((await send('GET', at(id))).page)));
    const blank = boxesOn((await send('GET', (await send('GET', '/admin/types/story/entries/new')).to)).page);
    assert.equal(typedForm!.f_body, STARS);
    assert.ok(turn().ok);

    assert.equal(await save(typed.id, { ...typedForm, f_body: `${STARS}\nsee note*` }), 303);
    assert.equal(body(typed.id), `${TURNED}\nsee note\\*`);
    // Only the title was changed. Body lost its extra spaces in the turning, and nobody's asked about that.
    assert.equal(await save(left.id, { ...leftForm, f_title: 'New' }), 303);
    assert.deepEqual(store.getEntry('story', left.id)!.data, { title: 'New', body: 'a\n\n\\* b' });
    // The turning didn't touch this one, so the form isn't even old.
    assert.equal(await save(same.id, { ...sameForm, f_body: '2*3*4' }), 303);
    assert.equal(body(same.id), '2\\*3\\*4');
    assert.equal((await send('POST', '/admin/types/story/entries', { ...blank, f_title: 'Added', f_body: '2*3*4' })).status, 303);
    assert.equal(store.listEntries('story', { limit: 1 }).entries[0]!.data.body, '2\\*3\\*4');

    // A form from after it sends marks.
    const after = boxesOn((await send('GET', at(same.id))).page);
    assert.equal(await save(same.id, { ...after, f_body: '2*3*4' }), 303);
    assert.equal(body(same.id), '2*3*4');
  });
}

test('a change waiting on the page and one typed over it both come through the turning', async (t) => {
  const { store, send, turn } = await paper(t);
  const { id } = store.createEntry('story', { title: 'One', body: 'old *' });
  wait(store, id, 'waiting *');
  const url = `/admin/types/story/entries/${id}`;
  const form = boxesOn((await send('GET', url)).page);
  assert.equal(form.f_body, 'waiting *');
  assert.ok(turn().ok);
  assert.equal((await send('POST', url, { ...form, f_body: 'waiting * more' })).status, 303);
  assert.equal(store.getWaiting('story', id)!.data.body, 'waiting \\* more');
  const seen = { waiting: store.getWaiting('story', id)!.version, entry: 2 };
  assert.ok(publish(store, 'story', id, seen).ok);
});

test('somebody who saved in between is still asked about', async (t) => {
  const { store, send, turn } = await paper(t);
  const { id } = store.createEntry('story', { title: 'One', body: 'old *' });
  const url = `/admin/types/story/entries/${id}`;
  const form = boxesOn((await send('GET', url)).page);
  store.updateEntry('story', id, 1, { title: 'One', body: 'theirs *' });
  assert.ok(turn().ok);
  assert.equal((await send('POST', url, { ...form, f_body: 'mine *', publish: '1' })).status, 422);
  assert.equal(store.getEntry('story', id)!.data.body, 'theirs \\*');
});

test('pasted rows that were shown before it are shown again, not added as marks', async (t) => {
  const { store, send, turn } = await paper(t);
  store.createEntry('story', { title: 'One', body: '*' });
  const start = (await send('GET', '/admin/types/story/entries/paste')).to;
  const id = new URL(start, 'http://a').searchParams.get('id')!;
  const text = 'Title\tBody\nTwo\t2*3*4';
  const shown = await send('POST', '/admin/types/story/entries/paste', { id, text });
  assert.match(shown.page, /name="formatted" value=""/);
  assert.ok(turn().ok);
  const add = '/admin/types/story/entries/paste/yes';
  const again = await send('POST', add, { id, text, formatted: '' });
  assert.equal(again.status, 422);
  assert.match(again.page, /name="formatted" value="body"/);
  assert.match(again.page, /Nothing has been added yet\. Body was turned into formatted text after you saw these rows, so look at them again\./);
  assert.equal(store.countEntries('story'), 1);
  assert.equal((await send('POST', add, { id, text, formatted: 'body' })).status, 303);
});

test('a new entry that was never published is turned, a deleted one too, and its open form is read as plain words', async (t) => {
  const { store, send, turn } = await paper(t);
  const made = (title: string) => {
    const kept = addWaiting(store, 'story', { title, body: STARS });
    assert.ok(kept.ok && kept.waiting);
    return { id: kept.id, version: kept.waiting.version };
  };
  const [there, gone] = [made('There'), made('Gone')];
  assert.ok(store.deleteNewEntry('story', gone.id, gone.version).ok);
  const url = `/admin/types/story/entries/${there.id}`;
  const form = boxesOn((await send('GET', url)).page);
  assert.match((await send('GET', PAGE)).page, /1 entry has something in Body\./);

  assert.ok(turn().ok);
  assert.equal((await send('POST', url, { ...form, f_body: '2*3*4', publish: '1' })).status, 303);
  assert.equal(store.getEntry('story', there.id)!.data.body, '2\\*3\\*4');
  assert.equal(store.getDeleted('story', gone.id)!.entry.data.body, TURNED);
  assert.ok(store.bringBackNewEntry('story', gone.id, gone.version));
  assert.ok(publish(store, 'story', gone.id, { waiting: store.getWaiting('story', gone.id)!.version }).ok);
  assert.equal(store.getEntry('story', gone.id)!.data.body, TURNED);
});

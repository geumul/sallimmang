// A reference into a type too big for a dropdown is found by name (#171).

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { buildApp } from '../src/app.ts';
import { findByName } from '../src/find.ts';
import { createEntry } from '../src/entries.ts';
import { createType } from '../src/types.ts';
import { PASSWORD, RECIPES, world } from './world.ts';

async function bigWorld(t: TestContext, people = 201) {
  const made = await world(t);
  // The first is the oldest. "Whitby" alone comes before 29 others that have the word, so it's the furthest down.
  const names = ['Whitby', ...Array.from({ length: 29 }, (_, i) => `Whitby Library ${i + 1}`)];
  while (names.length < people) names.push(`Person ${names.length}`);
  const ids = made.store.transaction(() =>
    names.map((name) => {
      const added = createEntry(made.store, 'person', { name });
      assert.ok(added.ok);
      return added.entry.id;
    }),
  );
  return { ...made, ids };
}

const radios = (page: string) => [...page.matchAll(/<input type="radio" name="f_cook" value="([^"]*)"( checked)?> ([^<]*)<\/label>/g)].map(([, id, checked, name]) => ({ id: id!, name: name!, checked: checked !== undefined }));
const names = (page: string) => radios(page).map((radio) => radio.name);

test('200 entries are a dropdown, 201 are a box to find one with', async (t) => {
  const { add, send } = await bigWorld(t, 200);
  const small = (await send('GET', `${RECIPES}/new?id=5f0c6a1e-0000-4000-8000-000000000000`)).page;
  assert.match(small, /<select id="field-3" name="f_cook">/);
  assert.match(small, /<button name="lists" value="update">/);
  assert.doesNotMatch(small, /name="q_cook"|class="hush"/);

  const last = add('person', { name: 'One more' });
  const soup = add('recipe', { title: 'Soup', cook: last.id });
  const big = (await send('GET', `${RECIPES}/${soup.id}`)).page;
  assert.doesNotMatch(big, /name="f_cook"[^>]*>\s*<option/);
  assert.deepEqual(radios(big), [{ id: last.id, name: 'One more', checked: true }, { id: '', name: 'No answer yet', checked: false }]);
  assert.match(big, /<input id="field-3" name="q_cook" type="text" value="" maxlength="200" enterkeyhint="search"> <button name="find" value="cook">Find<\/button>/);
  assert.doesNotMatch(big, /name="lists"|was_cook| found\./);
  // Enter in a box presses a form's first button.
  assert.match(big, /<form method="post"[^>]*>\s*<button class="hush" tabindex="-1" aria-hidden="true">Save<\/button>/);
  // Less the styles, which are most of the page. 201 names would be some 12,000 more.
  const markup = big.replace(/<style>[^]*?<\/style>/g, '');
  assert.ok(markup.length < 8_000, String(markup.length));
});

test('Find hands the form back with 20 matches and saves nothing', async (t) => {
  const { store, add, send, ids } = await bigWorld(t);
  const soup = add('recipe', { title: 'Soup' });
  const url = `${RECIPES}/${soup.id}`;
  const form = { version: '1', f_title: 'Stew', f_note: '', f_course: '', f_cook: '', find: 'cook' };

  const found = await send('POST', url, { ...form, q_cook: 'whit libr' });
  assert.equal(found.status, 200);
  assert.equal(store.getEntry('recipe', soup.id)!.data.title, 'Soup');
  assert.match(found.page, /name="f_title" type="text" value="Stew"/);
  assert.deepEqual(names(found.page), ['No answer yet', ...Array.from({ length: 20 }, (_, i) => `Whitby Library ${29 - i}`)]);
  assert.match(found.page, /<p>Showing 20\. Add a word to narrow it\.<\/p>/);
  assert.match(found.page, /aria-describedby="field-3-found" autofocus> <button name="find" value="cook">Find<\/button><\/span><span id="field-3-found">More than 20 found\. Nothing is saved yet\.<\/span>/);
  assert.match(found.page, /<input type="hidden" name="was_cook" value="whit libr">/);

  // Exactly what was typed comes first, however long ago it was saved.
  const exact = await send('POST', url, { ...form, q_cook: ' whitby ' });
  assert.deepEqual(names(exact.page).slice(1, 3), ['Whitby', 'Whitby Library 29']);
  assert.equal(names(exact.page).length, 21);

  // Nothing in the box: the newest, so the one just added in another tab is on top.
  const newest = await send('POST', url, { ...form, q_cook: '' });
  assert.equal(names(newest.page)[1], 'Person 200');
  assert.equal(names(newest.page).length, 21);

  const none = await send('POST', url, { ...form, q_cook: 'coun"<sil' });
  assert.match(none.page, />No Person has &quot;coun&quot;&lt;sil&quot; in its name\. Nothing is saved yet\.</);

  // Picked from the matches, then saved.
  const saved = await send('POST', url, { version: '1', f_title: 'Stew', f_note: '', f_course: '', f_cook: ids[0]!, q_cook: 'whitby', was_cook: 'whitby' });
  assert.equal(saved.status, 303, saved.page);
  assert.deepEqual(store.getEntry('recipe', soup.id)!.data, { title: 'Stew', cook: ids[0] });
});

test('words nobody pressed Find for are looked up, and nothing is saved until the matches were seen', async (t) => {
  const { store, add, send, ids } = await bigWorld(t);
  const soup = add('recipe', { title: 'Soup', cook: ids[40]! });
  const url = `${RECIPES}/${soup.id}`;
  const form = { version: '1', f_title: 'Stew', f_note: '', f_course: '', f_cook: ids[40]!, q_cook: 'whitby' };

  const back = await send('POST', url, form);
  assert.equal(back.status, 200);
  assert.equal(store.getEntry('recipe', soup.id)!.version, 1);
  assert.match(back.page, /<div role="status"><p id="notyet">Not saved yet\. Pick a Cook or leave it as it is, then save\.<\/p><\/div>/);
  assert.match(back.page, /name="q_cook" type="text" value="whitby"[^>]*aria-describedby="notyet (field-\d-found)" autofocus>/);
  assert.match(back.page, /<span id="field-\d-found">More than 20 found\.<\/span>/);
  assert.deepEqual(radios(back.page).slice(0, 3).map((radio) => [radio.name, radio.checked]), [['Person 40', true], ['Whitby', false], ['Whitby Library 29', false]]);
  assert.equal(names(back.page).at(-1), 'No answer yet');

  const again = await send('POST', url, { ...form, was_cook: 'whitby' });
  assert.equal(again.status, 303, again.page);
  assert.equal(store.getEntry('recipe', soup.id)!.data.cook, ids[40]);
  assert.equal(store.getEntry('recipe', soup.id)!.data.title, 'Stew');

  // The same when adding one.
  const added = await send('POST', RECIPES, { id: '5f0c6a1e-0000-4000-8000-000000000000', f_title: 'Dal', f_cook: '', q_cook: 'whitby' });
  assert.equal(added.status, 200);
  assert.match(added.page, /Not saved yet\./);
  assert.equal(store.countEntries('recipe'), 1);
});

test('a refused save keeps the matches on the page, and a pick that was deleted says so', async (t) => {
  const { store, add, del, send, ids } = await bigWorld(t, 203);
  const soup = add('recipe', { title: 'Soup' });
  const url = `${RECIPES}/${soup.id}`;
  const form = { version: '1', f_title: '', f_note: '', f_course: '', f_cook: ids[0]!, q_cook: 'whitby', was_cook: 'whitby' };
  const refused = await send('POST', url, form);
  assert.equal(refused.status, 422);
  assert.equal(radios(refused.page)[0]!.name, 'Whitby');
  assert.equal(radios(refused.page)[0]!.checked, true);
  assert.equal(names(refused.page).filter((name) => name === 'Whitby').length, 1);

  del(store.getEntry('person', ids[0]!)!);
  const gone = await send('POST', url, { ...form, f_title: 'Stew' });
  assert.equal(gone.status, 422);
  assert.match(gone.page, /The one you picked for &quot;Cook&quot; isn&#39;t in &quot;Person&quot; any more\. Pick another, or No answer yet\./);
  // Still picked, or the next press would empty it without anybody saying so (#276).
  assert.equal(radios(gone.page).find((radio) => radio.checked)!.name, 'Whitby, deleted');
});

test('what somebody else saved is shown by name, though the page never listed it', async (t) => {
  const { store, add, send, ids } = await bigWorld(t);
  const soup = add('recipe', { title: 'Soup' });
  const url = `${RECIPES}/${soup.id}`;
  assert.equal((await send('POST', url, { version: '1', f_title: 'Soup', f_note: '', f_course: '', f_cook: ids[50]! })).status, 303);
  const stale = await send('POST', url, { version: '1', f_title: 'Soup', f_note: '', f_course: '', f_cook: ids[60]! });
  assert.equal(stale.status, 422);
  assert.match(stale.page, /<dt>Cook<\/dt><dd>Person 50<\/dd>/);
  assert.equal(radios(stale.page)[0]!.name, 'Person 60');
});

test('a name longer than a list shows is found by its last word', async (t) => {
  const { store, add } = await bigWorld(t);
  const long = add('person', { name: `${'word '.repeat(30)}harbour` });
  const found = (await findByName(store, store.getType('person')!, 'harbour'))!;
  assert.deepEqual(found.entries.map((entry) => entry.id), [long.id]);
});

test('an entry with no words of its own is found by what it points at', async (t) => {
  const { store, add } = await bigWorld(t);
  assert.ok(createType(store, { label: 'Booking', fields: [{ label: 'Who', kind: 'reference', target: 'person', required: false }, { label: 'Note', kind: 'text', required: false }] }).ok);
  const bare = add('booking', { who: add('person', { name: 'Harbour Ann' }).id });
  const worded = add('booking', { who: add('person', { name: 'Harbour Bo' }).id, note: 'Lunch' });
  const found = async (words: string) => (await findByName(store, store.getType('booking')!, words))!.entries.map((entry) => entry.id);
  assert.deepEqual(await found('harbour'), [bare.id]);
  assert.deepEqual(await found('lunch'), [worded.id]);
});

test('other requests get a turn while every name is read', async (t) => {
  const { store } = await bigWorld(t, 450);
  let turns = 0;
  let done = false;
  const tick = (): void => {
    if (done) return;
    turns += 1;
    setImmediate(tick);
  };
  setImmediate(tick);
  const found = (await findByName(store, store.getType('person')!, 'no such name'))!;
  done = true;
  assert.deepEqual(found, { entries: [], more: false });
  assert.ok(turns >= 2, String(turns));
});

test('a field that has been picked in puts its matches away when something else is pressed', async (t) => {
  const { add, send, ids } = await bigWorld(t);
  const soup = add('recipe', { title: 'Soup' });
  const url = `${RECIPES}/${soup.id}`;
  const form = { version: '1', f_title: 'Stew', f_note: '', f_course: '', q_cook: 'whitby', was_cook: 'whitby', had_cook: '' };
  // Nothing picked yet: they're still looking.
  const looking = await send('POST', url, { ...form, f_cook: '', find: 'other' });
  assert.equal(radios(looking.page).length, 21);
  const picked = await send('POST', url, { ...form, f_cook: ids[0]!, find: 'other' });
  assert.deepEqual(names(picked.page), ['Whitby', 'No answer yet']);
  assert.match(picked.page, /name="q_cook" type="text" value=""/);
  // Its own Find shows them again.
  const again = await send('POST', url, { ...form, f_cook: ids[0]!, find: 'cook' });
  assert.equal(radios(again.page).length, 21);
});

test('an empty box shows the newest, and nothing found is said once', async (t) => {
  const { add, send } = await bigWorld(t);
  const soup = add('recipe', { title: 'Soup' });
  const url = `${RECIPES}/${soup.id}`;
  const form = { version: '1', f_title: 'Stew', f_note: '', f_course: '', f_cook: '', find: 'cook' };
  const newest = await send('POST', url, { ...form, q_cook: '' });
  assert.match(newest.page, />The 20 newest\. Nothing is saved yet\.</);
  const none = await send('POST', url, { ...form, q_cook: 'counsil' });
  assert.match(none.page, />No Person has &quot;counsil&quot; in its name\. Nothing is saved yet\.</);
  assert.equal(none.page.split('No Person has').length, 2);
});

// People go on working while a find goes through a big type.
test('what was saved or deleted while it looked is as it is when it answers', async (t) => {
  const { store, ids } = await bigWorld(t, 650);
  const type = store.getType('person')!;
  const search = findByName(store, type, 'whitby');
  // The newest 200 have been read, none of them a Whitby. The thirty Whitbys are the oldest.
  let done = false;
  void search.then(() => (done = true));
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(done, false);
  const change = (i: number, name: string) => assert.ok(store.updateEntry('person', ids[i]!, 1, { name }).ok);
  change(649, 'Whitby Pier'); // read already, so only the look at the end sees it
  change(29, 'Harbour'); // not read yet
  change(28, 'Whitby Library 28b');
  assert.ok(store.deleteEntry('person', ids[0]!, 1).ok); // the exact one
  const found = (await search)!;
  const names = found.entries.map((entry) => entry.data.name);
  assert.deepEqual(names.slice(0, 3), ['Whitby Library 28b', 'Whitby Pier', 'Whitby Library 27']);
  assert.equal(names.length, 20);
  assert.equal(new Set(names).size, 20);
  assert.equal(found.more, true);
});

test('one that was read and then saved or deleted is offered once, or not at all', async (t) => {
  const { store, ids } = await bigWorld(t, 250);
  const type = store.getType('person')!;
  const search = findByName(store, type, 'person 24');
  // Person 240 to 249 have been read.
  await new Promise((resolve) => setImmediate(resolve));
  assert.ok(store.updateEntry('person', ids[245]!, 1, { name: 'Person 245b' }).ok);
  assert.ok(store.updateEntry('person', ids[244]!, 1, { name: 'Somebody' }).ok);
  assert.ok(store.deleteEntry('person', ids[243]!, 1).ok);
  const found = (await search)!;
  assert.deepEqual(found.entries.map((entry) => entry.data.name), ['245b', 249, 248, 247, 246, 242, 241, 240, 224, 124].map((i) => `Person ${i}`));
  assert.equal(found.more, false);
});

test('deleted after it was read: the next one takes its place, and the exact one goes too', async (t) => {
  const { store, add } = await bigWorld(t, 450);
  const type = store.getType('person')!;
  const matches = Array.from({ length: 25 }, (_, i) => add('person', { name: `Ferry ${i}` }));
  const exact = add('person', { name: 'Ferry' });
  const gone = async (...entries: { id: string }[]) => {
    const search = findByName(store, type, 'ferry');
    await new Promise((resolve) => setImmediate(resolve));
    for (const { id } of entries) assert.ok(store.deleteEntry('person', id, 1).ok);
    const found = (await search)!;
    return { names: found.entries.map((entry) => entry.data.name), more: found.more };
  };
  const one = await gone(exact, matches[24]!);
  assert.deepEqual(one, { names: Array.from({ length: 20 }, (_, i) => `Ferry ${23 - i}`), more: true });
  // Two of the ones kept: fewer are shown than match, and it still says there are more.
  assert.equal((await gone(matches[23]!, matches[22]!)).more, true);
});

test('long entries are read a few at a time', async (t) => {
  const { store, add } = await bigWorld(t);
  assert.ok(createType(store, { label: 'Essay', fields: [{ label: 'Title', kind: 'text', required: false }, { label: 'Body', kind: 'long_text', required: false }] }).ok);
  for (let i = 0; i < 6; i++) add('essay', { title: `Essay ${i}`, body: 'x'.repeat(400_000) });
  const reads = t.mock.method(store, 'entriesBySaved');
  await findByName(store, store.getType('essay')!, 'nowhere');
  // Three with two in each, one that finds no more, and a look at the top.
  assert.equal(reads.mock.callCount(), 5);
});

for (const [who, leave] of [
  ['a person who leaves', async (app: ReturnType<typeof buildApp>, asked: AbortController) => asked.abort()],
  ['a stop', async (app: ReturnType<typeof buildApp>) => void app.close()],
] as const) {
  test(`${who} ends a find that is still going`, async (t) => {
    const { store } = await bigWorld(t, 20_000);
    const app = buildApp({ store, password: PASSWORD, wrongGuessDelayMs: 0 });
    const base = await app.listen({ port: 0, host: '127.0.0.1' });
    t.after(() => app.close());
    const headers = { origin: base, 'content-type': 'application/x-www-form-urlencoded' };
    const login = await fetch(`${base}/admin/login`, { method: 'POST', redirect: 'manual', headers, body: new URLSearchParams({ password: PASSWORD }) });
    const cookie = login.headers.get('set-cookie')!.split(';')[0]!;
    const reads = t.mock.method(store, 'entriesBySaved');
    const asked = new AbortController();
    const body = new URLSearchParams({ f_title: 'Soup', f_note: '', f_course: '', f_cook: '', q_cook: 'nowhere', find: 'cook' });
    const find = fetch(`${base}${RECIPES}/new`, { method: 'POST', headers: { ...headers, cookie }, body, signal: asked.signal });
    const refused = assert.rejects(find);
    while (reads.mock.callCount() < 5) await new Promise((resolve) => setImmediate(resolve));
    await leave(app, asked);
    await refused;
    await new Promise((resolve) => setTimeout(resolve, 50));
    const read = reads.mock.callCount();
    assert.ok(read < 100, `${read} of 100 reads`);
    await new Promise((resolve) => setTimeout(resolve, 100));
    assert.equal(reads.mock.callCount(), read, 'nothing is read any more');
  });
}

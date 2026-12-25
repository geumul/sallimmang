import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildApp } from '../src/app.ts';
import { openStore, type Data, type FieldDef } from '../src/store.ts';
import { plainAsRich, wordsOfRich, writeRich, type Span } from '../src/rich-text.ts';
import { couldHave, couldHaveMarked, folded, otherForms, searchEntries, wordsOf } from '../src/search.ts';
import { WordIndex } from '../src/word-index.ts';

const PASSWORD = 'correct horse';
const HOST = 'localhost:3000';
const field = (key: string, kind: string, extra: Partial<FieldDef> = {}): FieldDef => ({ key, label: key, kind, required: false, hidden: false, ...extra });

function world(t: TestContext) {
  const store = openStore(join(mkdtempSync(join(tmpdir(), 'sallimmang-search-')), 'data.sqlite'));
  t.after(() => void store.close());
  store.createType({ key: 'person', label: 'Person', fields: [field('name', 'text'), field('phone', 'text')] });
  store.createType({
    key: 'recipe',
    label: 'Recipe',
    fields: [
      field('title', 'text'),
      field('method', 'long_text'),
      field('price', 'number'),
      field('made_on', 'date'),
      field('vegan', 'yes_no'),
      field('season', 'choice', { choices: [{ key: 's1', label: 'Late summer', hidden: false }, { key: 's2', label: 'Winter', hidden: true }] }),
      field('cook', 'reference', { target: 'person' }),
      field('old', 'text', { hidden: true }),
    ],
  });
  const add = (data: Data, type = 'recipe') => store.createEntry(type, data).id;
  const find = async (text: string) =>
    (await searchEntries(store, store.getType('recipe')!, wordsOf(text), { limit: 20 }))!.entries.map((e) => e.data.title);
  return { store, add, find };
}

async function admin(t: TestContext, store: ReturnType<typeof world>['store']) {
  const app = buildApp({ store, password: PASSWORD, wrongGuessDelayMs: 0 });
  await app.ready();
  t.after(() => app.close());
  const headers = { host: HOST, origin: `http://${HOST}`, 'content-type': 'application/x-www-form-urlencoded' };
  const login = await app.inject({ method: 'POST', url: '/admin/login', headers, payload: new URLSearchParams({ password: PASSWORD }).toString() });
  const cookie = String(login.headers['set-cookie']).split(';')[0]!;
  return async (query = '', type = 'recipe') => (await app.inject({ url: `/admin/types/${type}/entries${query}`, headers: { host: HOST, cookie } })).body;
}

test('an entry is found by a word in any field a person reads', async (t) => {
  const { add, find } = world(t);
  const ana = add({ name: 'Ana Kim', phone: '555' }, 'person');
  add({ title: 'Soup', method: 'Boil.\nServe with parsley.', price: 12.5, made_on: '2026-12-24', vegan: true, season: 's1', cook: ana, old: 'gone' });
  add({ title: 'Bread', season: 's2' });
  for (const word of ['soup', 'PARSLEY', 'arsl', '12.5', '2026-12', 'late summer', 'ana', 'kim soup']) assert.deepEqual(await find(word), ['Soup'], word);
  // A choice taken off the list still shows on the entries that have it.
  assert.deepEqual(await find('winter'), ['Bread']);
  // What nobody sees in the entry: a key, a yes or no, an id, a removed field, what else is in the entry it points at.
  for (const word of ['s1', 'true', ana, 'gone', '555', 'title']) assert.deepEqual(await find(word), [], word);
});

test('a plural finds the one, and one that ends in y finds its plural', async (t) => {
  const { store, add, find } = world(t);
  for (const title of ['Storm', 'Thunderstorm warning', 'A true story', 'Box', 'Glass', 'Tomato', 'Daisy', 'Catalogue of isles', 'Viking ship']) add({ title });
  const finds: [string, string[]][] = [
    ['storms', ['Storm', 'Thunderstorm warning']],
    ['STORMS', ['Storm', 'Thunderstorm warning']],
    ['stories', ['A true story']],
    ['boxes', ['Box']],
    ['glasses', ['Glass']],
    ['tomatoes', ['Tomato']],
    ['daisies', ['Daisy']],
    // Another form counts only where a word ends: not "cat" in "Catalogue".
    ['cats', []],
    ['vikings ships', ['Viking ship']],
    // Half a word is still the letters that were typed.
    ['stor', ['A true story', 'Storm', 'Thunderstorm warning']],
    // Not "i", which is in half of them.
    ['is', ['Catalogue of isles', 'Daisy']],
  ];
  for (const [text, titles] of finds) assert.deepEqual(await find(text), titles, text);
  add({ title: 'Ghost stories' });
  assert.deepEqual(await find('story'), ['Ghost stories', 'A true story']);
  // With the marks inside the word, and before the next field.
  store.createType({ key: 'page', label: 'Page', fields: [field('notes', 'text'), field('body', 'rich_text')] });
  store.createEntry('page', { notes: 'flood', body: 'A **st**orm, then another.' });
  for (const word of ['storms', 'floods']) {
    assert.equal((await searchEntries(store, store.getType('page')!, [word], { limit: 20 }))!.entries.length, 1, word);
  }
});

test('only English words have another form, and never one of one or two letters', () => {
  for (const word of ['그물', '그물s', 'cafés', 'mp3s', "o'briens", 'is', 'as', 'ties', 'bus', 'glass', 'day']) {
    assert.deepEqual(otherForms(word), word === 'ties' ? ['tie'] : [], word);
  }
});

test('every word has to be in the entry, in any order, and none runs from one field into the next', async (t) => {
  const { add, find } = world(t);
  add({ title: 'Kimchi stew', method: 'Fry the kimchi.' });
  add({ title: 'Kimchi pancake', method: 'Mix.' });
  assert.deepEqual(await find('fry kimchi'), ['Kimchi stew']);
  assert.deepEqual(await find('kimchi'), ['Kimchi pancake', 'Kimchi stew']);
  assert.deepEqual(await find('stewfry'), []);
  assert.deepEqual(await find('100%'), []);
  assert.deepEqual(await find('_'), []);
});

test('quotes, commas and brackets around the words are not looked for', async (t) => {
  const { add, find } = world(t);
  add({ title: 'Lemon tart 12"' });
  add({ title: "O'Brien's soup" });
  for (const text of ['"lemon tart"', '“lemon” tart', "'Tart'", '12"']) assert.deepEqual(await find(text), ['Lemon tart 12"'], text);
  for (const text of ['tart, lemon', 'lemon (tart)', 'Lemon tart.', 'lemon; 12?']) assert.deepEqual(await find(text), ['Lemon tart 12"'], text);
  add({ title: 'Eggs', price: 12.5, made_on: '2026-12-24' });
  assert.deepEqual(await find('12.5, 2026-12-24'), ['Eggs']);
  assert.deepEqual(await find("o'brien's"), ["O'Brien's soup"]);
  assert.deepEqual(wordsOf('"'), []);
});

test('a curly apostrophe finds a straight one, and the other way round, in every kind of text', async (t) => {
  const { store, add, find } = world(t);
  add({ title: 'Ferry’s crossing' });
  add({ title: "Ferry's shed", method: 'Ask at the ferry’s office.' });
  add({ title: 'Ferries' });
  const found = async (text: string) => (await find(text)).sort();
  assert.deepEqual(await found("ferry's"), ["Ferry's shed", 'Ferry’s crossing']);
  assert.deepEqual(await found('ferry’s'), ["Ferry's shed", 'Ferry’s crossing']);
  assert.deepEqual(await found('‘ferry’s’'), ["Ferry's shed", 'Ferry’s crossing']);
  assert.deepEqual(await found("ferry's office"), ["Ferry's shed"]);
  assert.deepEqual(await found('ferries'), ['Ferries', "Ferry's shed", 'Ferry’s crossing']);
  assert.deepEqual(await found("ferry'sx"), []);
  store.createType({ key: 'page', label: 'Page', fields: [field('body', 'rich_text')] });
  add({ body: plainAsRich('Ask at the ferry’s **office**') }, 'page');
  const page = await searchEntries(store, store.getType('page')!, wordsOf("ferry's office"), { limit: 20 });
  assert.equal(page!.entries.length, 1);
});

test('the index finds a curly apostrophe the same as a straight one', async (t) => {
  const { store, add } = world(t);
  add({ title: 'Ferry’s crossing' });
  add({ title: "Ferry's shed" });
  const index = new WordIndex(store);
  try {
    while (index.work());
    for (const text of ["ferry's", 'ferry’s']) {
      const page = await searchEntries(store, store.getType('recipe')!, wordsOf(text), { limit: 20, index });
      assert.deepEqual(page!.entries.map((e) => e.data.title).sort(), ["Ferry's shed", 'Ferry’s crossing'], text);
    }
  } finally {
    index.stop();
  }
});

test('a raised or lowered number is found by the ordinary one, and the other way round, in every kind of text', async (t) => {
  const { store, add, find } = world(t);
  add({ title: 'Burnt: 40 km²' });
  add({ title: 'Dry', method: '12 km2 in all, and H₂O at 10⁻⁶.' });
  const found = async (text: string) => (await find(text)).sort();
  for (const text of ['km2', 'km²', 'KM2', 'm₂']) assert.deepEqual(await found(text), ['Burnt: 40 km²', 'Dry'], text);
  for (const text of ['h2o', 'H₂O', '10-6']) assert.deepEqual(await found(text), ['Dry'], text);
  assert.deepEqual(await found('km3'), []);
  store.createType({ key: 'page', label: 'Page', fields: [field('body', 'rich_text')] });
  add({ body: '40 **km**² burnt' }, 'page');
  assert.equal((await searchEntries(store, store.getType('page')!, ['km2'], { limit: 20 }))!.entries.length, 1);
});

test('Korean is found whichever way it is written', async (t) => {
  const { add, find } = world(t);
  add({ title: '김치찌개'.normalize('NFD') });
  assert.equal((await find('김치')).length, 1);
  add({ title: '된장국' });
  assert.deepEqual(await find('된장'.normalize('NFD')), ['된장국']);
});

test('the pages of a search go on where the last one ended, each entry once', async (t) => {
  const { store, add } = world(t);
  for (let i = 0; i < 95; i++) add({ title: i % 2 === 0 ? `Soup ${i}` : `Bread ${i}` });
  const type = store.getType('recipe')!;
  const seen: unknown[] = [];
  let from: { before?: number; at?: string } = {};
  for (let pages = 1; ; pages++) {
    const page = (await searchEntries(store, type, ['soup'], { limit: 16, ...from }))!;
    seen.push(...page.entries.map((e) => e.data.title));
    if (page.next === null) {
      // 48 is three full pages, and no fourth, empty one.
      assert.equal(pages, 3);
      break;
    }
    from = { before: page.next, at: page.at };
  }
  assert.deepEqual(seen, Array.from({ length: 48 }, (_, i) => `Soup ${94 - 2 * i}`));
});

test('entries far down the list are found by what they point at, and only what is pointed at is read', async (t) => {
  const { store, add } = world(t);
  const [ana, ben] = ['Ana', 'Ben'].map((name) => add({ name }, 'person'));
  store.transaction(() => {
    for (let i = 0; i < 450; i++) add({ title: `Dish ${i}`, cook: i % 150 === 0 ? ana : i % 2 === 0 ? ben : null });
  });
  const everybody = t.mock.method(store, 'allEntries');
  const page = async (before?: number) => (await searchEntries(store, store.getType('recipe')!, ['ana'], { limit: 2, before }))!;
  const first = await page();
  assert.deepEqual(first.entries.map((e) => e.data.title), ['Dish 300', 'Dish 150']);
  const second = await page(first.next!);
  assert.deepEqual(second.entries.map((e) => e.data.title), ['Dish 0']);
  assert.equal(second.next, null);
  assert.equal(everybody.mock.callCount(), 0);
});

test('the box is there once the entries take more than one page', async (t) => {
  const { store, add } = world(t);
  const list = await admin(t, store);
  assert.doesNotMatch(await list(), /role="search"/);
  for (let i = 0; i < 20; i++) add({ title: `Dish ${i}` });
  assert.doesNotMatch(await list(), /role="search"/);
  add({ title: 'Dish 20' });
  assert.match(await list(), /<label for="q">Find an entry by words in it<\/label>/);
  // Only blanks, or the address with two searches in it, is the list as it was.
  for (const query of ['?q=', '?q=+%20', '?q=a&q=b']) assert.match(await list(query), /21 in all, newest saved first\./);
});

test('the page says what the search came to, and the way back is on it', async (t) => {
  const { store, add } = world(t);
  const list = await admin(t, store);
  for (let i = 0; i < 25; i++) add({ title: `Dish ${i}` });
  add({ title: 'Soup & "bread"', method: 'Slow.' });
  const line = async (query: string) => {
    const body = await list(query);
    assert.match(body, /<a href="\/admin\/types\/recipe\/entries">Show all entries<\/a>/);
    return /<p id="found" tabindex="-1" autofocus>(.*?)<\/p>/.exec(body)![1];
  };
  assert.equal(await line('?q=soup'), '1 of 26 entries has &quot;soup&quot; in it.');
  assert.equal(await line('?q=dish+2'), '7 of 26 entries have &quot;dish&quot; and &quot;2&quot; in them.');
  assert.equal(await line('?q=stew'), 'No entry has &quot;stew&quot; in it. Try only part of the word, or another one.');
  assert.equal(await line('?q=dish+stew'), 'No entry has &quot;dish&quot; and &quot;stew&quot; in it. Try fewer words.');
  assert.equal(await line('?q=dish'), 'Entries with &quot;dish&quot; in them, matching names first. Add a word to see fewer.');
  assert.equal(await line('?q=dish&before=1'), 'No more entries have &quot;dish&quot; in them.');

  const older = /href="([^"]*)">More entries/.exec(await list('?q=dish'))![1]!.replaceAll('&amp;', '&');
  assert.match(older, /\?q=dish&before=\d+&at=1$/);
  const rest = await list(older.slice(older.indexOf('?')));
  assert.equal(rest.split('<li><a href="/admin/types/recipe/entries/').length - 1, 5);
  assert.match(rest, />More entries with &quot;dish&quot; in them, matching names first\.<\/p>/);

  // What was typed stays in the box, and can't get out of it.
  assert.match(await list(`?q=${encodeURIComponent('a"><b>x')}`), /name="q" type="text" value="a&quot;&gt;&lt;b&gt;x"/);
});

// People go on working while a search that finds nothing goes through a big type (#171).
test('others get a turn during a search, and it is right for when it is done', async (t) => {
  const { store, add } = world(t);
  const ids: string[] = [];
  store.transaction(() => {
    for (let i = 0; i < 1000; i++) ids.push(add({ title: `Dish ${i}`, method: i % 100 === 0 ? 'Add plums.' : 'Boil.' }));
  });
  const type = store.getType('recipe')!;
  const search = searchEntries(store, type, ['plums'], { limit: 20 });
  // The newest 200 have been read: 900 and 800 are found, the others aren't reached yet.
  let done = false;
  void search.then(() => (done = true));
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(done, false);
  store.updateEntry('recipe', ids[900]!, 1, { title: 'Dish 900', method: 'Plums again.' });
  store.updateEntry('recipe', ids[800]!, 1, { title: 'Dish 800', method: 'Boil.' });
  store.updateEntry('recipe', ids[0]!, 1, { title: 'Dish 0', method: 'More plums.' });
  store.updateEntry('recipe', ids[1]!, 1, { title: 'Dish 1', method: 'Plums now.' });
  store.deleteEntry('recipe', ids[100]!, 1);
  add({ title: 'New', method: 'Boil.' });
  const page = (await search)!;
  assert.deepEqual(page.entries.map((e) => e.data.title), ['Dish 1', 'Dish 0', 'Dish 900', 'Dish 700', 'Dish 600', 'Dish 500', 'Dish 400', 'Dish 300', 'Dish 200']);
  assert.equal(page.next, null);
});

test('what was saved during a search pushes the rest to the next page, and none is lost or there twice', async (t) => {
  const { store, add } = world(t);
  const ids: string[] = [];
  store.transaction(() => {
    for (let i = 0; i < 1000; i++) ids.push(add({ title: `Dish ${i}`, method: i % 200 === 0 ? 'Add plums.' : 'Boil.' }));
  });
  const type = store.getType('recipe')!;
  const search = searchEntries(store, type, ['plums'], { limit: 3 });
  store.updateEntry('recipe', ids[1]!, 1, { title: 'Dish 1', method: 'Plums now.' });
  const first = (await search)!;
  assert.deepEqual(first.entries.map((e) => e.data.title), ['Dish 1', 'Dish 800', 'Dish 600']);
  const second = (await searchEntries(store, type, ['plums'], { limit: 3, before: first.next! }))!;
  assert.deepEqual(second.entries.map((e) => e.data.title), ['Dish 400', 'Dish 200', 'Dish 0']);
  assert.equal(second.next, null);
  // One of a full page goes: what's after it is still on the next.
  const again = searchEntries(store, type, ['plums'], { limit: 2 });
  store.deleteEntry('recipe', ids[1]!, 2);
  const shorter = (await again)!;
  const rest = (await searchEntries(store, type, ['plums'], { limit: 9, before: shorter.next! }))!;
  assert.deepEqual([...shorter.entries, ...rest.entries].map((e) => e.data.title), ['Dish 800', 'Dish 600', 'Dish 400', 'Dish 200', 'Dish 0']);
});

test('huge entries are read a few at a time', async (t) => {
  const { store, add } = world(t);
  for (let i = 0; i < 6; i++) add({ title: `Dish ${i}`, method: 'x'.repeat(400_000) });
  const reads = t.mock.method(store, 'entriesBySaved');
  await searchEntries(store, store.getType('recipe')!, ['nowhere'], { limit: 20 });
  // Three with two in each, one that finds no more, and a look at the top.
  assert.equal(reads.mock.callCount(), 5);
});

for (const [who, leave] of [
  ['a person who leaves', async (app: ReturnType<typeof buildApp>, asked: AbortController) => asked.abort()],
  ['a stop', async (app: ReturnType<typeof buildApp>) => void app.close()],
] as const) {
  test(`${who} ends a search that is still going`, async (t) => {
    const { store, add } = world(t);
    store.transaction(() => {
      for (let i = 0; i < 20_000; i++) add({ title: `Dish ${i}` });
    });
    const app = buildApp({ store, password: PASSWORD, wrongGuessDelayMs: 0 });
    const base = await app.listen({ port: 0, host: '127.0.0.1' });
    t.after(() => app.close());
    const headers = { origin: base, 'content-type': 'application/x-www-form-urlencoded' };
    const login = await fetch(`${base}/admin/login`, { method: 'POST', redirect: 'manual', headers, body: new URLSearchParams({ password: PASSWORD }) });
    const cookie = login.headers.get('set-cookie')!.split(';')[0]!;
    const reads = t.mock.method(store, 'entriesBySaved');
    const asked = new AbortController();
    const search = fetch(`${base}/admin/types/recipe/entries?q=nowhere`, { headers: { cookie }, signal: asked.signal });
    const refused = assert.rejects(search);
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

// A text is only folded when it could have the word (#210). Saying no wrongly is an entry that isn't found.
test('no text with the word in it is passed over, however its letters are written', () => {
  for (let code = 1; code < 0x20000; code++) {
    if (code >= 0xd800 && code < 0xe000) continue;
    const letter = String.fromCodePoint(code);
    for (const text of [letter, letter.normalize('NFD')]) {
      const word = folded(text);
      if (!couldHave(word)(text)) assert.fail(`U+${code.toString(16)} isn't seen as ${word}`);
    }
  }
  // Letters that fold into others, or join the one before.
  const letters = [...'aAiIkKzsé.*[\\İıſßΣσςÅ그물각がガ漢豈;`가ᅳᆨᆯ', '\u212a', '\u212b', '\u037e', '\u1fef', '\u0301', '\u0307', '\u0323', '\u3099', 'か', '😀'];
  let seed = 210;
  const random = (below: number) => Math.floor(((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32) * below);
  let there = 0;
  for (let i = 0; i < 100_000; i++) {
    const text = Array.from({ length: 1 + random(8) }, () => letters[random(letters.length)]).join('');
    const whole = [...folded(text)];
    const from = random(whole.length);
    const word = whole.slice(from, from + 1 + random(4)).join('');
    if (!folded(text).includes(word)) continue;
    there++;
    if (!couldHave(word)(text)) assert.fail(`${JSON.stringify(word)} isn't seen in ${JSON.stringify(text)}`);
  }
  assert.ok(there > 90_000);
});

test('nor is one with marks inside the word', () => {
  const letters = [...'abiIKs*\\[]()#>-1.|! 그물', '\u212a', '\u0301', '\u0307', '\n'];
  let seed = 170;
  const random = (below: number) => Math.floor(((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32) * below);
  let marked = 0;
  for (let i = 0; i < 50_000; i++) {
    const text = Array.from({ length: 1 + random(5) }, (): Span => ({
      text: Array.from({ length: 1 + random(3) }, () => letters[random(letters.length)]).join(''),
      bold: random(3) === 0,
      italic: random(3) === 0,
      ...(random(3) === 0 && { link: 'https://a.example/b' }),
    }));
    const stored = writeRich([{ kind: 'paragraph', text }]);
    for (const word of folded(wordsOfRich(stored)).split(/\s+/)) {
      if (word === '') continue;
      if (!couldHaveMarked(word)(stored)) assert.fail(`${JSON.stringify(word)} isn't seen in ${JSON.stringify(stored)}`);
      if (!stored.includes(word)) marked++;
    }
  }
  assert.ok(marked > 10_000);
});

test('a divider of stars, or brackets that never close, take no time to look through', async (t) => {
  const { store } = world(t);
  store.createType({ key: 'page', label: 'Page', fields: [field('notes', 'long_text'), field('body', 'rich_text')] });
  for (const text of ['*'.repeat(80), 'a]('.repeat(100_000)]) store.createEntry('page', { notes: text, body: plainAsRich(text) });
  const start = performance.now();
  for (const word of ['***********x', 'ab', 'a](a](x', '\\\\\\\\x']) {
    assert.deepEqual((await searchEntries(store, store.getType('page')!, [word], { limit: 20 }))!.entries, [], word);
  }
  // It was minutes.
  assert.ok(performance.now() - start < 2000, `${performance.now() - start} ms`);
});

// Somebody who remembers the headline shouldn't have to go through what was saved since (#272).
test('those with the words in their title come first, and only where a word starts', async (t) => {
  const { add, find } = world(t);
  const ana = add({ name: 'Bert Hall' }, 'person');
  for (const title of ['Storm Bert shuts the quay', '태풍이 온다', '東京に台風', 'Under-storms', "O'Brien wins"]) add({ title });
  // Called after who it's with, and that isn't a title: it's among the rest.
  add({ cook: ana });
  for (const title of ['Albert at sea', 'Gilberto', 'The storming of it', 'Soup']) add({ title, method: 'The storms, and Bert. 태풍 台風 brien' });
  const finds: [string, string[]][] = [
    ['storm bert', ['Storm Bert shuts the quay', 'Soup']],
    ['storms', ['Under-storms', 'Storm Bert shuts the quay', 'Soup']],
    ['태풍', ['태풍이 온다', 'Soup']],
    ['台風', ['東京に台風', 'Soup']],
    ['brien', ["O'Brien wins", 'Soup']],
  ];
  for (const [text, [first, then]] of finds) {
    const titles = await find(text);
    assert.equal(titles[0], first, text);
    if (text === 'storm bert') assert.deepEqual(titles, [first, then, 'The storming of it', 'Gilberto', 'Albert at sea']);
    assert.ok(titles.includes(then), text);
  }
  assert.deepEqual(await find('BERT'), ['Storm Bert shuts the quay', 'Soup', 'The storming of it', 'Gilberto', 'Albert at sea', undefined]);
});

test('where nothing has a title, no line says names go first', async (t) => {
  const { store, add } = world(t);
  store.createType({ key: 'booking', label: 'Booking', fields: [field('who', 'reference', { target: 'person' }), field('day', 'date')] });
  const ana = add({ name: 'Ana Kim' }, 'person');
  for (let i = 0; i < 22; i++) add({ who: ana, day: '2026-12-24' }, 'booking');
  const list = await admin(t, store);
  assert.match(await list('?q=ana', 'booking'), />Entries with &quot;ana&quot; in them, newest saved first\. Add a word to see fewer\.<\/p>/);
  assert.match(await list(`?q=ana&data.who=${ana}`, 'booking'), />Newest saved first\.<\/p>/);
});

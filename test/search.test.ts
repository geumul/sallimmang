import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildApp } from '../src/app.ts';
import { openStore, type Data, type FieldDef } from '../src/store.ts';
import { searchEntries, wordsOf } from '../src/search.ts';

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
  const find = (text: string) => searchEntries(store, store.getType('recipe')!, wordsOf(text), { limit: 20 }).entries.map((e) => e.data.title);
  return { store, add, find };
}

async function admin(t: TestContext, store: ReturnType<typeof world>['store']) {
  const app = buildApp({ store, password: PASSWORD, wrongGuessDelayMs: 0 });
  await app.ready();
  t.after(() => app.close());
  const headers = { host: HOST, origin: `http://${HOST}`, 'content-type': 'application/x-www-form-urlencoded' };
  const login = await app.inject({ method: 'POST', url: '/admin/login', headers, payload: new URLSearchParams({ password: PASSWORD }).toString() });
  const cookie = String(login.headers['set-cookie']).split(';')[0]!;
  return async (query = '') => (await app.inject({ url: `/admin/types/recipe/entries${query}`, headers: { host: HOST, cookie } })).body;
}

test('an entry is found by a word in any field a person reads', (t) => {
  const { add, find } = world(t);
  const ana = add({ name: 'Ana Kim', phone: '555' }, 'person');
  add({ title: 'Soup', method: 'Boil.\nServe with parsley.', price: 12.5, made_on: '2026-12-24', vegan: true, season: 's1', cook: ana, old: 'gone' });
  add({ title: 'Bread', season: 's2' });
  for (const word of ['soup', 'PARSLEY', 'arsl', '12.5', '2026-12', 'late summer', 'ana', 'kim soup']) assert.deepEqual(find(word), ['Soup'], word);
  // A choice taken off the list still shows on the entries that have it.
  assert.deepEqual(find('winter'), ['Bread']);
  // What nobody sees in the entry: a key, a yes or no, an id, a removed field, what else is in the entry it points at.
  for (const word of ['s1', 'true', ana, 'gone', '555', 'title']) assert.deepEqual(find(word), [], word);
});

test('every word has to be in the entry, in any order, and none runs from one field into the next', (t) => {
  const { add, find } = world(t);
  add({ title: 'Kimchi stew', method: 'Fry the kimchi.' });
  add({ title: 'Kimchi pancake', method: 'Mix.' });
  assert.deepEqual(find('fry kimchi'), ['Kimchi stew']);
  assert.deepEqual(find('kimchi'), ['Kimchi pancake', 'Kimchi stew']);
  assert.deepEqual(find('stewfry'), []);
  assert.deepEqual(find('100%'), []);
  assert.deepEqual(find('_'), []);
});

test('quotes, commas and brackets around the words are not looked for', (t) => {
  const { add, find } = world(t);
  add({ title: 'Lemon tart 12"' });
  add({ title: "O'Brien's soup" });
  for (const text of ['"lemon tart"', '“lemon” tart', "'Tart'", '12"']) assert.deepEqual(find(text), ['Lemon tart 12"'], text);
  for (const text of ['tart, lemon', 'lemon (tart)', 'Lemon tart.', 'lemon; 12?']) assert.deepEqual(find(text), ['Lemon tart 12"'], text);
  add({ title: 'Eggs', price: 12.5, made_on: '2026-12-24' });
  assert.deepEqual(find('12.5, 2026-12-24'), ['Eggs']);
  assert.deepEqual(find("o'brien's"), ["O'Brien's soup"]);
  assert.deepEqual(wordsOf('"'), []);
});

test('Korean is found whichever way it is written', (t) => {
  const { add, find } = world(t);
  add({ title: '김치찌개'.normalize('NFD') });
  assert.equal(find('김치').length, 1);
  add({ title: '된장국' });
  assert.deepEqual(find('된장'.normalize('NFD')), ['된장국']);
});

test('the pages of a search go on where the last one ended, each entry once', (t) => {
  const { store, add } = world(t);
  for (let i = 0; i < 95; i++) add({ title: i % 2 === 0 ? `Soup ${i}` : `Bread ${i}` });
  const type = store.getType('recipe')!;
  const seen: unknown[] = [];
  let before: number | undefined;
  for (let pages = 1; ; pages++) {
    const page = searchEntries(store, type, ['soup'], { limit: 16, before });
    seen.push(...page.entries.map((e) => e.data.title));
    if (page.next === null) {
      // 48 is three full pages, and no fourth, empty one.
      assert.equal(pages, 3);
      break;
    }
    before = page.next;
  }
  assert.deepEqual(seen, Array.from({ length: 48 }, (_, i) => `Soup ${94 - 2 * i}`));
});

test('entries far down the list are found by what they point at, and only what is pointed at is read', (t) => {
  const { store, add } = world(t);
  const [ana, ben] = ['Ana', 'Ben'].map((name) => add({ name }, 'person'));
  store.transaction(() => {
    for (let i = 0; i < 450; i++) add({ title: `Dish ${i}`, cook: i % 150 === 0 ? ana : i % 2 === 0 ? ben : null });
  });
  const everybody = t.mock.method(store, 'allEntries');
  const page = (before?: number) => searchEntries(store, store.getType('recipe')!, ['ana'], { limit: 2, before });
  const first = page();
  assert.deepEqual(first.entries.map((e) => e.data.title), ['Dish 300', 'Dish 150']);
  const second = page(first.next!);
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
  assert.equal(await line('?q=dish'), 'Entries with &quot;dish&quot; in them, newest saved first. Add a word to see fewer.');
  assert.equal(await line('?q=dish&before=1'), 'Nothing older than this has &quot;dish&quot; in it.');

  const older = /href="([^"]*)">Older entries/.exec(await list('?q=dish'))![1]!.replaceAll('&amp;', '&');
  assert.match(older, /\?q=dish&before=\d+$/);
  const rest = await list(older.slice(older.indexOf('?')));
  assert.equal(rest.split('<li><a href="/admin/types/recipe/entries/').length - 1, 5);
  assert.match(rest, />Older entries with &quot;dish&quot; in them, newest saved first\.<\/p>/);

  // What was typed stays in the box, and can't get out of it.
  assert.match(await list(`?q=${encodeURIComponent('a"><b>x')}`), /name="q" type="text" value="a&quot;&gt;&lt;b&gt;x"/);
});

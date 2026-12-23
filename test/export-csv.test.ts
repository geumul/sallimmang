import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildApp } from '../src/app.ts';
import { createEntry, deleteEntry, updateEntry } from '../src/entries.ts';
import { entriesAsCsv, guard, unguard, type Exported } from '../src/export-csv.ts';
import { addPaste, MAX_ROWS, readPaste } from '../src/paste.ts';
import { openStore, type Store, type TypeRecord } from '../src/store.ts';
import { changeType, createType, type FieldChange } from '../src/types.ts';

const SITE = 'https://recipes.example.com';

function world(t: TestContext): Store {
  const store = openStore(join(mkdtempSync(join(tmpdir(), 'sallimmang-export-')), 'data.sqlite'));
  t.after(() => void store.close());
  return store;
}

function type(store: Store, label: string, fields: FieldChange[]): TypeRecord {
  const made = createType(store, { label, fields });
  assert.ok(made.ok, JSON.stringify(made));
  return made.type;
}

const field = (label: string, kind = 'text', extra: Partial<FieldChange> = {}): FieldChange => ({
  label,
  kind,
  required: false,
  ...extra,
});

// Data by field labels, so a test does not need to know how a label becomes a key. A choice is given by its label.
function save(store: Store, typeRecord: TypeRecord, byLabel: Record<string, unknown>): string {
  const data = Object.fromEntries(
    Object.entries(byLabel).map(([label, value]) => {
      const found = typeRecord.fields.find((f) => f.label === label);
      assert.ok(found, `no field "${label}" on ${typeRecord.label}`);
      if (found.kind === 'choice') {
        const choice = found.choices!.find((c) => c.label === value);
        assert.ok(choice, `no choice "${String(value)}"`);
        return [found.key, choice.key];
      }
      return [found.key, value];
    }),
  );
  const saved = createEntry(store, typeRecord.key, data);
  assert.ok(saved.ok, JSON.stringify(saved));
  return saved.entry.id;
}

// The recipe type, with a person to point at. Built twice: once to fill, once to paste into.
function recipeType(store: Store, label: string): TypeRecord {
  return type(store, label, [
    field('Title', 'text', { required: true }),
    field('Method', 'long_text'),
    field('Price', 'number'),
    field('Made on', 'date'),
    field('Vegan', 'yes_no'),
    field('Season', 'choice', { choices: [{ label: 'Spring' }, { label: 'Late summer' }] }),
    field('Cook', 'reference', { target: 'person' }),
  ]);
}

// The csv as a spreadsheet copies it: tab between cells, a line break inside a cell in quotes, as Excel puts it.
function asCopied(csv: string): string {
  return fromCsv(csv)
    .map((cells) => cells.map((c) => (c.includes('\n') ? `"${c.replaceAll('"', '""')}"` : c)).join('\t'))
    .join('\n');
}

// A small csv reader for what the export writes: quotes, doubled quotes, line breaks in quotes, a byte order mark.
function fromCsv(text: string): string[][] {
  const rows: string[][] = [[]];
  let cell = '';
  let quoted = false;
  for (let i = text.startsWith('﻿') ? 1 : 0; i < text.length; i++) {
    const c = text[i]!;
    if (quoted) {
      if (c !== '"') cell += c;
      else if (text[i + 1] === '"') {
        cell += '"';
        i++;
      } else quoted = false;
    } else if (c === '"') quoted = true;
    else if (c === ',') {
      rows.at(-1)!.push(cell);
      cell = '';
    } else if (c === '\n') {
      rows.at(-1)!.push(cell);
      cell = '';
      rows.push([]);
    } else if (c !== '\r') cell += c;
  }
  if (rows.at(-1)!.length === 0) rows.pop();
  return rows;
}

// The whole file.
async function textOf(exported: Exported): Promise<string> {
  assert.ok(exported.ok, JSON.stringify(exported));
  let text = '';
  for await (const piece of exported.pieces) text += piece;
  return text;
}

// Entries as the page would show them, by label, so two types with the same fields compare by what they hold.
const byLabel = (store: Store, typeRecord: TypeRecord) =>
  Array.from(store.allEntries(typeRecord.key), (entry) =>
    Object.fromEntries(typeRecord.fields.map((f) => [f.label, entry.data[f.key] ?? null])),
  );

test('the file has the labels on top, names for references, choices as labels, yes and no, and a byte order mark', async (t) => {
  const store = world(t);
  type(store, 'Person', [field('Name', 'text', { required: true })]);
  const ana = save(store, store.getType('person')!, { Name: 'Ana' });
  const recipe = recipeType(store, 'Recipe');
  save(store, recipe, {
    Title: '김치찌개',
    Method: '1. 김치를 볶는다\n2. 물을 붓는다',
    Price: 12000,
    'Made on': '2026-12-24',
    Vegan: true,
    Season: 'Late summer',
    Cook: ana,
  });
  save(store, recipe, { Title: 'Soup', Vegan: false });

  const text = await textOf(entriesAsCsv(store, store.getType('recipe')!, SITE));
  assert.ok(text.startsWith('﻿'));
  const rows = fromCsv(text);
  assert.deepEqual(rows[0], ['Title', 'Method', 'Price', 'Made on', 'Vegan', 'Season', 'Cook']);
  assert.deepEqual(rows[1], ['김치찌개', '1. 김치를 볶는다\n2. 물을 붓는다', '12000', '2026-12-24', 'yes', 'Late summer', 'Ana']);
  assert.deepEqual(rows[2], ['Soup', '', '', '', 'no', '', '']);
  assert.equal(rows.length, 3);
});

test('what the file holds pastes back, into an empty copy of the type, to the same entries', async (t) => {
  const store = world(t);
  type(store, 'Person', [field('Name', 'text', { required: true })]);
  const ana = save(store, store.getType('person')!, { Name: 'Ana' });
  const recipe = recipeType(store, 'Recipe');
  const copy = recipeType(store, 'Recipe copy');
  save(store, recipe, {
    Title: '김치찌개',
    Method: '1. 김치를 볶는다\n2. 물을 붓는다',
    Price: 12000,
    'Made on': '2026-12-24',
    Vegan: true,
    Season: 'Spring',
    Cook: ana,
  });
  save(store, recipe, { Title: '+82 10-1234-5678', Method: 'say "hi", then go', Price: -2.5, 'Made on': '2026-01-02' });
  save(store, recipe, { Title: '=SUM(1,2)', Method: "'=quoted", Vegan: false, Cook: ana });
  save(store, recipe, { Title: "'x", Method: '@handle', Price: 0 });
  save(store, recipe, { Title: '-abc', Method: '- a list' });
  save(store, recipe, { Title: "''=x", Method: 'two lines\nin one cell' });
  save(store, recipe, { Title: '01012345678', Method: '3/4 cup', Season: 'Spring' });
  save(store, recipe, { Title: "'90s", Method: '1.50 won', Price: 12 });

  const text = await textOf(entriesAsCsv(store, store.getType('recipe')!, SITE));
  const pasted = addPaste(store, copy.key, asCopied(text), '3f2b8c1a-9d4e-4b7a-8c11-2e5f6a7b8c9d');
  assert.deepEqual(pasted, { ok: true, added: 8 });
  assert.deepEqual(byLabel(store, copy), byLabel(store, recipe));
});

test('a formula, or digits and marks a spreadsheet would change, gets one quote in the file; paste takes it off', () => {
  assert.equal(guard('=1+1'), "'=1+1");
  assert.equal(guard('@ana'), "'@ana");
  assert.equal(guard('+1 foo'), "'+1 foo");
  assert.equal(guard('-abc'), "'-abc");
  assert.equal(guard('-5 a'), "'-5 a");
  assert.equal(guard('-1+x'), "'-1+x");
  assert.equal(guard("'=x"), "''=x");
  assert.equal(guard('+82 10-1234-5678'), "'+82 10-1234-5678");
  assert.equal(guard('+821012345678'), "'+821012345678");
  assert.equal(guard('01012345678'), "'01012345678");
  // A dashed phone number is left alone, the way a spreadsheet keeps it; paste reads it as it is either way.
  assert.equal(guard('010-1234-5678'), '010-1234-5678');
  assert.equal(guard('02-123-4567'), '02-123-4567');
  assert.equal(unguard('text', '010-1234-5678'), '010-1234-5678');
  assert.equal(guard('01-02-2026'), "'01-02-2026");
  assert.equal(guard('3/4'), "'3/4");
  assert.equal(guard('1.50'), "'1.50");
  assert.equal(guard('1,234'), "'1,234");
  assert.equal(guard('12:30'), "'12:30");
  assert.equal(guard('12345678901234567890'), "'12345678901234567890");
  // Plain numbers come out as they went in, so they go without.
  assert.equal(guard('12'), '12');
  assert.equal(guard('-2.5'), '-2.5');
  assert.equal(guard('-5'), '-5');
  // Words are left alone, and so is a quote that doesn't hide anything.
  assert.equal(guard('Jan 5'), 'Jan 5');
  assert.equal(guard("'x"), "'x");
  assert.equal(guard("'90s"), "'90s");
  assert.equal(unguard('text', "'=1+1"), '=1+1');
  assert.equal(unguard('text', "''=x"), "'=x");
  assert.equal(unguard('text', "'01012345678"), '01012345678');
  assert.equal(unguard('text', "'x"), "'x");
  assert.equal(unguard('text', "'90s"), "'90s");
  assert.equal(unguard('text', "'12"), "'12");
  // A number is not text: a quote in front of one is refused by paste as it always was, not taken off.
  assert.equal(unguard('number', "'-5"), "'-5");
});

test('a reference to a type with no text field is written when no cell holds one, and refused when one does', (t) => {
  const store = world(t);
  const tag = type(store, 'Tag', [field('Count', 'number', { required: true })]);
  const tagId = save(store, tag, { Count: 3 });
  const post = type(store, 'Post', [field('Title', 'text', { required: true }), field('Tag', 'reference', { target: 'tag' })]);
  save(store, post, { Title: 'Hello' });
  assert.ok(entriesAsCsv(store, store.getType('post')!, SITE).ok, 'no reference set, so nothing is lost');
  save(store, post, { Title: 'Tagged', Tag: tagId });
  const refused = entriesAsCsv(store, store.getType('post')!, SITE);
  assert.equal(refused.ok, false);
  assert.match(refused.ok ? '' : refused.problem, /"Tag" points at Tag entries, and Tag has no text field to name them by/);
});

test('a reference to an entry with nothing in its text field is refused, since the file would lose the link', (t) => {
  const store = world(t);
  type(store, 'Person', [field('Name', 'text')]);
  const nameless = save(store, store.getType('person')!, {});
  const recipe = recipeType(store, 'Recipe');
  save(store, recipe, { Title: 'Soup', Cook: nameless });
  const refused = entriesAsCsv(store, store.getType('recipe')!, SITE);
  assert.equal(refused.ok, false);
  assert.match(
    refused.ok ? '' : refused.problem,
    /"Cook" points at a Person entry with nothing in "Name", so there's no name to write\. Fill it in, then download again\./,
  );
  assert.equal(refused.ok ? '' : refused.blank, nameless);
});

test('a type with more rows than one paste takes exports them all, and one paste takes at most MAX_ROWS', async (t) => {
  const store = world(t);
  const list = type(store, 'List', [field('Name', 'text', { required: true })]);
  for (let i = 0; i < MAX_ROWS + 1; i++) save(store, list, { Name: `row ${i}` });
  const text = await textOf(entriesAsCsv(store, store.getType('list')!, SITE));
  assert.equal(fromCsv(text).length, MAX_ROWS + 2);
  const read = readPaste(store, store.getType('list')!, asCopied(text));
  assert.equal(read.ok, false);
});

// The page and the file as the browser gets them.
async function setUp(t: TestContext) {
  const store = world(t);
  type(store, 'Person', [field('Name', 'text', { required: true })]);
  const ana = save(store, store.getType('person')!, { Name: 'Ana' });
  save(store, recipeType(store, 'Recipe'), { Title: 'Soup', Cook: ana });
  const tag = type(store, 'Tag', [field('Count', 'number', { required: true })]);
  const tagId = save(store, tag, { Count: 3 });
  const post = type(store, 'Post', [field('Title', 'text', { required: true }), field('Tag', 'reference', { target: 'tag' })]);
  save(store, post, { Title: 'Tagged', Tag: tagId });
  const host = type(store, 'Host', [field('Name', 'text')]);
  save(store, host, { Name: 'Bo' });
  const nameless = save(store, host, {});
  const supper = type(store, 'Supper', [field('Title', 'text'), field('Host', 'reference', { target: 'host' })]);
  save(store, supper, { Title: 'Winter supper', Host: nameless });
  const app = buildApp({ store, password: 'pw', wrongGuessDelayMs: 0 });
  await app.ready();
  t.after(async () => {
    await app.close();
  });
  const HOST = 'localhost:3000';
  const headers = { host: HOST, origin: `http://${HOST}`, 'content-type': 'application/x-www-form-urlencoded' };
  const login = await app.inject({ method: 'POST', url: '/admin/login', headers, payload: 'password=pw' });
  const cookie = String(login.headers['set-cookie']).split(';')[0]!;
  const get = (url: string, more: Record<string, string> = {}) => app.inject({ method: 'GET', url, headers: { host: HOST, cookie, ...more } });
  // Over a real line, where a file is still on its way after the first piece.
  const listen = async (url: string) => fetch(`${await app.listen({ port: 0, host: '127.0.0.1' })}${url}`, { headers: { cookie } });
  return Object.assign(get, { nameless, store, listen, close: () => app.close() });
}

test('the list page offers the download, and the download comes with its file name', async (t) => {
  const get = await setUp(t);
  const list = await get('/admin/types/recipe/entries');
  assert.match(list.body, /href="\/admin\/types\/recipe\/export\.csv">Download all as CSV</);
  const file = await get('/admin/types/recipe/export.csv');
  assert.equal(file.statusCode, 200);
  assert.equal(file.headers['content-type'], 'text/csv; charset=utf-8');
  assert.equal(file.headers['content-disposition'], 'attachment; filename="recipe.csv"');
  assert.equal(fromCsv(file.body)[1]?.[0], 'Soup');
});

test('a type that is not there has no file, and a file that can not be written says why on the page', async (t) => {
  const get = await setUp(t);
  assert.equal((await get('/admin/types/nothing/export.csv')).statusCode, 404);
  const refused = await get('/admin/types/post/export.csv');
  assert.equal(refused.statusCode, 422);
  assert.match(refused.body, /Not downloaded/);
  assert.match(refused.body, /points at Tag entries, and Tag has no text field to name them by/);
  assert.match(refused.body, /href="\/admin\/types\/tag\/entries">Tag entries</);
  assert.match(refused.body, /href="\/admin\/types\/post\/entries">Back to Post entries</);
});

test('a refusal over one entry with no name links to that entry', async (t) => {
  const get = await setUp(t);
  const refused = await get('/admin/types/supper/export.csv');
  assert.equal(refused.statusCode, 422);
  assert.ok(refused.body.includes(`href="/admin/types/host/entries/${get.nameless}">Open that Host entry<`));
  assert.equal((await get(`/admin/types/host/entries/${get.nameless}`)).statusCode, 200);
});

test('a picture is written as its whole address, and paste asks for the column to be emptied', async (t) => {
  const store = world(t);
  const recipe = type(store, 'Recipe', [field('Title'), field('Photo', 'picture')]);
  const id = store.holdPicture(recipe.key, 'photo', { mime: 'image/jpeg', width: 4, height: 3, bytes: Buffer.from('soup') });
  save(store, recipe, { Title: 'Soup', Photo: { id, description: 'a bowl, not in the file' } });
  save(store, recipe, { Title: 'Toast' });

  const text = await textOf(entriesAsCsv(store, store.getType('recipe')!, SITE));
  const rows = fromCsv(text).sort();
  assert.deepEqual(rows, [['Soup', `${SITE}/pictures/${id}`], ['Title', 'Photo'], ['Toast', '']]);

  const paste = readPaste(store, store.getType('recipe')!, `Title\tPhoto\nSoup\t${SITE}/pictures/${id}`);
  assert.ok(!paste.ok && paste.problems.join().includes('Empty the "Photo" column'), JSON.stringify(paste));
});

// The address is for a person to click, so it's the one their browser has, which a proxy may hide from us.
test('the download takes its picture addresses from our own page it was asked from, and otherwise from Host', async (t) => {
  const get = await setUp(t);
  const dish = type(get.store, 'Dish', [field('Photo', 'picture')]);
  const id = get.store.holdPicture(dish.key, 'photo', { mime: 'image/jpeg', width: 4, height: 3, bytes: Buffer.from('soup') });
  save(get.store, dish, { Photo: { id, description: '' } });
  const address = async (more: Record<string, string>) => fromCsv((await get('/admin/types/dish/export.csv', more)).body)[1]![0];

  const referer = 'https://recipes.example.com/admin/types/dish/entries';
  assert.equal(await address({ referer, 'sec-fetch-site': 'same-origin' }), `https://recipes.example.com/pictures/${id}`);
  // Plain http to another machine sends no Sec-Fetch-Site.
  assert.equal(await address({ referer }), `https://recipes.example.com/pictures/${id}`);
  const ours = `http://localhost:3000/pictures/${id}`;
  assert.equal(await address({}), ours);
  // Another site's link: a browser sends only where it came from, or says it's elsewhere.
  assert.equal(await address({ referer: 'https://elsewhere.example/' }), ours);
  assert.equal(await address({ referer: 'https://elsewhere.example/admin/x', 'sec-fetch-site': 'cross-site' }), ours);
  assert.equal(await address({ referer: 'nonsense' }), ours);
});

// People go on working while a big file is on its way (#172).
test('a big type goes out in pieces, and what happens in between is in the file or not, never half', async (t) => {
  const store = world(t);
  type(store, 'Person', [field('Name', 'text')]);
  const ana = save(store, store.getType('person')!, { Name: 'Ana' });
  const recipe = recipeType(store, 'Recipe');
  const ids = Array.from({ length: 500 }, (_, i) => save(store, recipe, { Title: `Dish ${i}`, Price: i, Cook: ana }));
  const exported = entriesAsCsv(store, recipe, SITE);
  assert.ok(exported.ok);
  let text = String((await exported.pieces.next()).value);
  assert.ok(text.includes('Dish 0') && !text.includes('Dish 499'), 'the first piece is not all of it');

  assert.ok(updateEntry(store, 'recipe', ids[450]!, 1, { title: 'Changed' }).ok);
  assert.ok(updateEntry(store, 'recipe', ids[0]!, 1, { title: 'Too late' }).ok);
  assert.ok(deleteEntry(store, 'recipe', ids[451]!, 1, 'every').ok);
  // A choice nobody had when it started, a column taken off, and an entry more.
  const now = store.getType('recipe')!;
  const kept = now.fields.filter((f) => f.key !== 'price').map((f): FieldChange => ({ from: f.key, label: f.label, kind: f.kind, required: f.required, ...(f.target && { target: f.target }) }));
  const season = kept.find((f) => f.from === 'season')!;
  season.choices = [{ from: 'spring', label: 'Spring' }, { from: 'late_summer', label: 'Late summer' }, { label: 'Winter' }];
  const changed = changeType(store, 'recipe', { version: now.version, label: now.label, fields: kept });
  assert.ok(changed.ok, JSON.stringify(changed));
  store.removeValues('recipe', 'price');
  assert.ok(updateEntry(store, 'recipe', ids[452]!, 1, { season: 'winter' }).ok);
  assert.ok(createEntry(store, 'recipe', { title: 'One more' }).ok);

  for await (const piece of exported.pieces) text += piece;
  const rows = fromCsv(text);
  assert.deepEqual(rows[0], ['Title', 'Method', 'Price', 'Made on', 'Vegan', 'Season', 'Cook']);
  assert.ok(rows.every((row) => row.length === 7));
  const titles = rows.slice(1).map((row) => row[0]);
  assert.equal(new Set(titles).size, 500, 'one deleted, one more, none twice');
  assert.deepEqual([titles[0], titles[450], titles.at(-1)], ['Dish 0', 'Changed', 'One more']);
  assert.ok(!titles.includes('Dish 451'));
  assert.equal(rows.find((row) => row[0] === 'Dish 452')![5], 'Winter');
});

test('huge entries go out a few at a time', async (t) => {
  const store = world(t);
  type(store, 'Person', [field('Name')]);
  const recipe = recipeType(store, 'Recipe');
  for (let i = 0; i < 6; i++) save(store, recipe, { Title: `Dish ${i}`, Method: 'x'.repeat(400_000) });
  const exported = entriesAsCsv(store, recipe, SITE);
  assert.ok(exported.ok);
  const sizes: number[] = [];
  for await (const piece of exported.pieces) sizes.push(piece.length);
  assert.equal(sizes.length, 3);
});

test('a name that goes missing halfway breaks the download off: a file with a hole in it would look finished', async (t) => {
  const get = await setUp(t);
  const { store } = get;
  const cook = save(store, store.getType('person')!, { Name: 'Bo' });
  // Enough that it can't all be waiting in the line already.
  for (let i = 0; i < 40; i++) save(store, store.getType('recipe')!, { Title: `Dish ${i}`, Method: 'x'.repeat(900_000), Cook: cook });
  const { body, status } = await get.listen('/admin/types/recipe/export.csv');
  assert.equal(status, 200);
  const reader = body!.getReader();
  await reader.read();
  // Nobody can do this in the admin while Name is required, but it isn't always.
  store.updateEntry('person', cook, 1, {});
  await assert.rejects(async () => {
    while (!(await reader.read()).done);
  });
});

test('stopping does not wait for a download on a slow line', async (t) => {
  const get = await setUp(t);
  for (let i = 0; i < 40; i++) save(get.store, get.store.getType('recipe')!, { Title: `Dish ${i}`, Method: 'x'.repeat(900_000) });
  const { body } = await get.listen('/admin/types/recipe/export.csv');
  const reader = body!.getReader();
  await reader.read();
  const start = performance.now();
  await get.close();
  assert.ok(performance.now() - start < 2000);
  await assert.rejects(async () => {
    while (!(await reader.read()).done);
  });
});

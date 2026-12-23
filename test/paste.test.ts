import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createEntry, updateEntry } from '../src/entries.ts';
import { addPaste, cellsOf, readPaste } from '../src/paste.ts';
import { openStore, type Store, type TypeRecord } from '../src/store.ts';
import { changeType, createType, type FieldChange } from '../src/types.ts';
import { ourId } from '../src/admin-entries.ts';

// What Chrome sent after a selection was copied from LibreOffice Calc 26.2 and pasted into a textarea. The line breaks
// inside B2 and the tab inside B3 arrived as spaces, and no cell is quoted.
const FROM_LIBREOFFICE =
  'Title\tMethod\tPrice\tMade on\tVegan\tNote\r\n' +
  '김치찌개\t1. 김치를 볶는다 2. 물을 붓는다\t₩12,000\t12/24/2026\tTRUE\tsay "hi"\r\n' +
  '"Quoted" soup\ta tab inside\t1,234,567.50\t46380\tFALSE\t"starts with a quote\r\n' +
  '\t\t\t\t\t\r\n' +
  '  spaces  \tends with newline \t25%\t24 Dec 2026\tyes\t\r\n' +
  '007\t"whole cell in quotes"\t12345678901234\t2026-12-24\t\tmulti "line" with quotes\r\n';

function world(t: TestContext): Store {
  const store = openStore(join(mkdtempSync(join(tmpdir(), 'sallimmang-paste-')), 'data.sqlite'));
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

function entry(store: Store, typeKey: string, data: Record<string, unknown>): string {
  const saved = createEntry(store, typeKey, data);
  assert.ok(saved.ok, JSON.stringify(saved));
  return saved.entry.id;
}

function recipes(store: Store): TypeRecord {
  type(store, 'Person', [field('Name', 'text', { required: true })]);
  return type(store, 'Recipe', [
    field('Title', 'text', { required: true }),
    field('Method', 'long_text'),
    field('Price', 'number'),
    field('Made on', 'date'),
    field('Vegan', 'yes_no'),
    field('Season', 'choice', { choices: [{ label: 'Spring' }, { label: 'Late summer' }] }),
    field('Cook', 'reference', { target: 'person' }),
  ]);
}

const stored = (store: Store, typeKey: string) => Array.from(store.allEntries(typeKey), (e) => e.data);

function rows(store: Store, of: TypeRecord, text: string) {
  const read = readPaste(store, of, text);
  assert.ok(read.ok, JSON.stringify(read));
  return read.rows;
}

function problems(store: Store, of: TypeRecord, text: string): string[] {
  const read = readPaste(store, of, text);
  assert.ok(!read.ok, 'expected a refusal');
  return read.problems;
}

test('what LibreOffice copies is read cell for cell', () => {
  const cells = cellsOf(FROM_LIBREOFFICE);
  assert.deepEqual(cells.map((row) => row.length), [6, 6, 6, 6, 6, 6]);
  assert.equal(cells[2]![0], '"Quoted" soup');
  assert.equal(cells[2]![5], '"starts with a quote');
  assert.equal(cells[5]![1], '"whole cell in quotes"');
});

// Not tried against a real Excel: this is the form it is documented and widely reported to copy.
test('a quoted cell with a line break in it, as Excel copies one, is one cell', () => {
  assert.deepEqual(cellsOf('Title\tMethod\r\nSoup\t"Boil ""gently"".\nServe."\r\nBread\tBake\r\n'), [
    ['Title', 'Method'],
    ['Soup', 'Boil "gently".\nServe.'],
    ['Bread', 'Bake'],
  ]);
});

test('two ditto marks in different rows are two cells, not one quoted cell', () => {
  assert.deepEqual(cellsOf('a\tb\n"\t5\n"\t6'), [['a', 'b'], ['"', '5'], ['"', '6']]);
});

test('each kind of cell is stored as its field stores it', (t) => {
  const store = world(t);
  const recipe = recipes(store);
  const ana = entry(store, 'person', { name: 'Ana' });
  const got = rows(
    store,
    recipe,
    'title\tMethod\tPrice\tMade on\tVegan\tSeason\tCook\n' +
      '  Soup \tBoil.\t₩12,000\t2026. 3. 7.\tTRUE\tlate summer\t Ana \n' +
      '\t\t\t\t\t\t\n' +
      'Bread\t\t-1,234.5 원\t2026년 12월 24일\tno\tSpring\t\n',
  );
  assert.deepEqual(got, [
    {
      row: 2,
      data: { title: '  Soup ', method: 'Boil.', price: 12000, made_on: '2026-03-07', vegan: true, season: 'late_summer', cook: ana },
    },
    // Row 3 was blank. The next one keeps the number the spreadsheet gives it.
    { row: 4, data: { title: 'Bread', method: null, price: -1234.5, made_on: '2026-12-24', vegan: false, season: 'spring', cook: null } },
  ]);
  assert.equal(stored(store, 'recipe').length, 0, 'reading writes nothing');
});

test('a wrong column is one message, naming its rows', (t) => {
  const store = world(t);
  const recipe = recipes(store);
  const dates = Array.from({ length: 40 }, (_, i) => `Dish ${i}\t12/24/2026`).join('\n');
  assert.deepEqual(problems(store, recipe, `Title\tMade on\n${dates}`), [
    'Rows 2, 3, 4, 5, 6, 7, 8, 9, 10, 11 and 30 more, "Made on": they say "12/24/2026". ' +
      'Write the date year-month-day, like 2026-12-24: set the format of the column to that, then copy again.',
  ]);
});

test('each thing to put right is named by its rows, its field and what the cell says', (t) => {
  const store = world(t);
  const recipe = recipes(store);
  entry(store, 'person', { name: 'Kim' });
  entry(store, 'person', { name: 'Kim' });
  assert.deepEqual(
    problems(
      store,
      recipe,
      'Title\tPrice\tMade on\tVegan\tSeason\tCook\n' +
        '\tabout 5\t2026-02-30\tmaybe\tAutumn\tBo\n' +
        '\t25%\t\t\t\tKim\n' +
        'Soup\t1.23457E+13\t\t\t\t\n' +
        'Tea\t12,5\t\t\t\t\n' +
        'Rice\t12345678901234567\t\t\t\t\n',
    ),
    [
      'Rows 2 and 3, "Title": they\'re empty. "Title" is required. Fill it in.',
      'Rows 2 and 5, "Price": they say "about 5" and "12,5". Write a number, like 12, 12,000 or 2.5.',
      'Row 2, "Made on": it says "2026-02-30". There is no such day.',
      'Row 2, "Vegan": it says "maybe". Write yes or no.',
      'Row 2, "Season": it says "Autumn". The choices are: Spring, Late summer. Write one of them.',
      'Row 2, "Cook": it says "Bo". No "Person" has that as its "Name". Fix it in your spreadsheet, or leave the cell empty and pick it afterwards.',
      'Row 3, "Price": it says "25%". A percent can be read two ways. Write 25 or 0.25, whichever you mean.',
      'Row 3, "Cook": it says "Kim". More than one "Person" has that as its "Name", so there\'s no telling which you mean. Leave the cell empty and pick it afterwards.',
      'Row 4, "Price": it says "1.23457E+13". The spreadsheet shows this number rounded. Set the format of the column to Number, then copy again.',
      'Row 6, "Price": it says "12345678901234567". A number this big would not be kept exactly. Keep long ones, like serial numbers, in a text field.',
    ],
  );
});

test('a required reference is not told to leave the cell empty', (t) => {
  const store = world(t);
  type(store, 'Person', [field('Name')]);
  type(store, 'Shelf', [field('Number', 'number')]);
  const loan = type(store, 'Loan', [
    field('Who', 'reference', { target: 'person', required: true }),
    field('Where', 'reference', { target: 'shelf' }),
  ]);
  assert.deepEqual(problems(store, loan, 'Who\tWhere\nBo\t3'), [
    'Row 2, "Who": it says "Bo". No "Person" has that as its "Name". Fix it in your spreadsheet, or add it to "Person" first.',
    'Row 2, "Where": it says "3". "Shelf" has no text field, so nothing in it can be found by name. Leave these cells empty and pick them afterwards.',
  ]);
});

test('a reference is matched on the whole of the first text field, however long, and however its Korean is written', (t) => {
  const store = world(t);
  const recipe = recipes(store);
  const long = '가'.repeat(100);
  const first = entry(store, 'person', { name: long });
  const kim = entry(store, 'person', { name: '김' });
  const got = rows(store, recipe, `Title\tCook\nA\t${long}\nB\t${'김'.normalize('NFD')}`);
  assert.deepEqual(got.map((r) => r.data.cook), [first, kim]);
});

test('the row of names is checked before any cell, and says each thing once', (t) => {
  const store = world(t);
  const recipe = recipes(store);
  assert.deepEqual(problems(store, recipe, ''), [
    'Nothing was pasted. Select the cells in your spreadsheet, the row of names too, copy, and paste them into the box.',
  ]);
  assert.deepEqual(problems(store, recipe, 'Title\tMethod\n'), [
    'Only the row of names was pasted. Select the rows under it too, then copy and paste again.',
  ]);
  assert.deepEqual(problems(store, recipe, 'Soup\tBoil it.\nBread\tBake it.'), [
    'The first row has to be the names of the fields, and none of it matches. Copy that row too. ' +
      'The fields of "Recipe" are: Title, Method, Price, Made on, Vegan, Season, Cook.',
  ]);
  assert.deepEqual(problems(store, recipe, 'Method\tCost\tmethod\t\nBoil.\t5\tBoil.\tloose'), [
    'Two columns are called "method". Copy only one of them.',
    'Column 4 has no name in the first row. Name it after a field of "Recipe" (Title, Method, Price, Made on, Vegan, Season, Cook), or copy without it.',
    '"Recipe" has no field called "Cost". The fields are: Title, Method, Price, Made on, Vegan, Season, Cook. Rename the column in your spreadsheet, or copy without it.',
    '"Title" is required, and no column is called that. Add the column to your spreadsheet.',
  ]);
  // An empty column picked up along the way is nothing.
  assert.equal(rows(store, recipe, 'Title\t\nSoup\t').length, 1);
});

test('two fields with one label cannot be told apart by a column', (t) => {
  const store = world(t);
  const note = type(store, 'Note', [field('Text', 'text', { key: 'a' }), field('Text', 'text', { key: 'b' })]);
  assert.deepEqual(problems(store, note, 'Text\nhello'), [
    'Two fields of "Note" are called "Text", so there\'s no telling which the column is for. One of the labels on the type has to change before you can paste.',
  ]);
});

test('a required field with no column is refused, even one that shares its label', (t) => {
  const store = world(t);
  const note = type(store, 'Note', [
    field('Title'),
    field('Text', 'text', { key: 'a', required: true }),
    field('Text', 'text', { key: 'b', required: true }),
  ]);
  assert.deepEqual(problems(store, note, 'Title\nhello'), [
    '"Text" is required, and no column is called that. Add the column to your spreadsheet.',
  ]);
});

const PASTE = '3f2b8c1a-9d4e-4b7a-8c11-2e5f6a7b8c9d';

test('all the rows are added, or none', (t) => {
  const store = world(t);
  const recipe = recipes(store);
  const bad = addPaste(store, recipe.key, 'Title\tPrice\nSoup\t1\nBread\ttwo', PASTE);
  assert.ok(!bad.ok && bad.reason === 'invalid');
  assert.equal(stored(store, 'recipe').length, 0);

  assert.deepEqual(addPaste(store, recipe.key, 'Title\tPrice\nSoup\t1\nBread\t2', PASTE), { ok: true, added: 2 });
  assert.deepEqual(stored(store, 'recipe'), [
    { title: 'Soup', price: 1 },
    { title: 'Bread', price: 2 },
  ]);
  assert.ok(Array.from(store.allEntries('recipe')).every((e) => ourId(e.id)), 'ids have the shape of the others');
});

test('the same confirm sent twice adds once, edited or not', (t) => {
  const store = world(t);
  const recipe = recipes(store);
  const text = 'Title\nSoup\nBread';
  assert.ok(addPaste(store, recipe.key, text, PASTE).ok);
  assert.deepEqual(addPaste(store, recipe.key, text, PASTE), { ok: false, reason: 'already' });
  // Back, fix a typo in one row, send again: the rows that are there stay single.
  assert.deepEqual(addPaste(store, recipe.key, 'Title\nSoup\nBreads', PASTE), { ok: false, reason: 'already' });

  // Still "already" after the entry was changed, and after the type came to refuse the text.
  const [soup] = Array.from(store.allEntries('recipe'));
  assert.ok(updateEntry(store, 'recipe', soup!.id, 1, { title: 'Soup of the day', price: 3 }).ok);
  const current = store.getType('recipe')!;
  const tightened = changeType(store, 'recipe', {
    label: current.label,
    version: current.version,
    fields: current.fields.map((f) => ({ from: f.key, label: f.key === 'title' ? 'Name' : f.label, kind: f.kind, required: f.required })),
  });
  assert.ok(tightened.ok, JSON.stringify(tightened));
  assert.deepEqual(addPaste(store, recipe.key, text, PASTE), { ok: false, reason: 'already' });
  assert.equal(stored(store, 'recipe').length, 2);

  // Another paste of the same words is somebody asking for them again.
  assert.ok(addPaste(store, recipe.key, 'Name\nSoup', '4f2b8c1a-9d4e-4b7a-8c11-2e5f6a7b8c9d').ok);
});

test('200 recipes with their methods are read and added', (t) => {
  const store = world(t);
  const recipe = recipes(store);
  const text = `Title\tMethod\n${Array.from({ length: 200 }, (_, i) => `요리 ${i}\t${'끓인다 '.repeat(200)}`).join('\n')}`;
  assert.deepEqual(addPaste(store, recipe.key, text, PASTE), { ok: true, added: 200 });
});

test('two choices that differ only by a capital stay two', (t) => {
  const store = world(t);
  const shirt = type(store, 'Shirt', [
    field('Size', 'choice', { choices: [{ label: 'M', key: 'medium' }, { label: 'm', key: 'metre' }] }),
  ]);
  assert.deepEqual(rows(store, shirt, 'Size\nM\nm').map((r) => r.data.size), ['medium', 'metre']);
});

test('a name with a line break, two spaces or a no-break space in it is still that name', (t) => {
  const store = world(t);
  const recipe = recipes(store);
  const ana = entry(store, 'person', { name: 'Ana Kim' });
  const got = rows(store, recipe, '"Made\non"\tTitle\tCook\n2026-01-02\tSoup\tAna  Kim\n\tBread\tAna Kim');
  assert.deepEqual(got.map((r) => r.data), [
    { made_on: '2026-01-02', title: 'Soup', cook: ana },
    { made_on: null, title: 'Bread', cook: ana },
  ]);
});

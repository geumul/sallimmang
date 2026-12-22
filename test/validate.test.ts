import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openStore, type Data, type FieldDef } from '../src/store.ts';
import { validateEntry } from '../src/validate.ts';

function field(key: string, label: string, kind: string, extra: Partial<FieldDef> = {}): FieldDef {
  return { key, label, kind, required: false, hidden: false, ...extra };
}

const recipe = [
  field('title', 'Title', 'text', { required: true }),
  field('steps', 'Steps', 'long_text'),
  field('cook_time', 'Cook time', 'number'),
  field('notes', 'Notes', 'text', { hidden: true }),
];

function refusals(sent: unknown, stored: Data = {}, fields: FieldDef[] = recipe) {
  const result = validateEntry(fields, sent, stored);
  assert.ok(!result.ok, 'expected a refusal');
  return result;
}

function accepted(sent: unknown, stored: Data = {}, fields: FieldDef[] = recipe): Data {
  const result = validateEntry(fields, sent, stored);
  assert.ok(result.ok, JSON.stringify(result));
  return result.data;
}

test('fields that were not sent keep their value, hidden ones included', () => {
  const stored = { title: 'Soup', cook_time: 20, notes: 'from gran' };
  assert.deepEqual(accepted({ cook_time: 25 }, stored), { title: 'Soup', cook_time: 25, notes: 'from gran' });
});

test('null and blank text both clear a field, and are stored as null', () => {
  const stored = { title: 'Soup', steps: 'boil', cook_time: 20 };
  assert.deepEqual(accepted({ steps: ' \n　', cook_time: null }, stored), {
    title: 'Soup',
    steps: null,
    cook_time: null,
  });
});

test('text is stored as sent, spaces and all', () => {
  assert.equal(accepted({ title: '  Soup ' }).title, '  Soup ');
});

test('required: missing, null and blank are all refused, and so is clearing it', () => {
  const expected = [{ key: 'title', message: 'Title is required. Fill it in.' }];
  for (const sent of [{}, { title: null }, { title: '   ' }]) {
    assert.deepEqual(refusals(sent).fields, expected, JSON.stringify(sent));
  }
  assert.deepEqual(refusals({ title: '' }, { title: 'Soup' }).fields, expected);
});

test('a number field takes numbers only, and does not guess from text', () => {
  for (const bad of ['12', 'abc', true, {}, [], Number.NaN, Number.POSITIVE_INFINITY]) {
    assert.deepEqual(refusals({ title: 'Soup', cook_time: bad }).fields, [
      { key: 'cook_time', message: 'Cook time has to be a number, like 12 or 2.5.' },
    ]);
  }
  for (const good of [0, -3, 2.5, Number.MAX_SAFE_INTEGER, -Number.MAX_SAFE_INTEGER]) {
    assert.equal(accepted({ title: 'Soup', cook_time: good }).cook_time, good);
  }
});

test('a whole number JSON has already rounded is refused', () => {
  const sent = JSON.parse('{ "title": "Soup", "cook_time": 9007199254740993 }') as unknown;
  assert.deepEqual(refusals(sent).fields, [
    {
      key: 'cook_time',
      message:
        'Cook time is too big to keep exactly. The largest whole number, above or below zero, is 9007199254740991. ' +
        'Keep longer ones, like serial numbers, in a text field.',
    },
  ]);
});

test('a text field takes text only', () => {
  assert.deepEqual(refusals({ title: 12 }).fields, [
    { key: 'title', message: 'Title has to be text. A script has to send it in quotes.' },
  ]);
});

test('an unknown field is refused by name, not dropped', () => {
  assert.deepEqual(refusals({ title: 'Soup', tittle: 'x' }).fields, [
    { key: 'tittle', message: 'There is no field "tittle". Check the spelling. The fields are: title, steps, cook_time.' },
  ]);
});

test('a removed field says it was removed, even when cleared', () => {
  for (const value of ['x', null]) {
    assert.deepEqual(refusals({ title: 'Soup', notes: value }).fields, [
      { key: 'notes', message: '"notes" was removed from this type. Stop sending it, or bring the field back first.' },
    ]);
  }
});

test('every problem is reported at once', () => {
  const result = refusals({ cook_time: 'soon', notes: 'x', colour: 'red' });
  assert.equal(result.message, 'Not saved: 4 fields need fixing.');
  assert.deepEqual(
    result.fields.map((error) => error.key),
    ['title', 'cook_time', 'notes', 'colour'],
  );
  assert.equal(refusals({}).message, 'Not saved: 1 field needs fixing.');
});

test('something that is not an object of fields is refused as a whole', () => {
  for (const sent of [undefined, null, 'title', 5, ['Soup']]) {
    assert.deepEqual(validateEntry(recipe, sent), {
      ok: false,
      message: 'Not saved: send the fields as an object, like { "title": "Soup" }.',
      fields: [],
    });
  }
});

test('with nothing sent, a saved entry is checked against a changed field list', () => {
  const tightened = recipe.map((f) => (f.key === 'cook_time' ? { ...f, required: true } : f));
  assert.ok(validateEntry(tightened, {}, { title: 'Soup', cook_time: 20 }).ok);
  assert.deepEqual(refusals({}, { title: 'Soup' }, tightened).fields, [
    { key: 'cook_time', message: 'Cook time is required. Fill it in.' },
  ]);
});

test('keys that are also JavaScript object names are ordinary keys', () => {
  const fields = [field('constructor', 'Constructor', 'text'), field('__proto__', 'Proto', 'text')];
  assert.ok(validateEntry(fields, {}).ok);
  const data = accepted(JSON.parse('{ "__proto__": "a", "constructor": "b" }'), {}, fields);
  assert.equal(JSON.stringify(data), '{"__proto__":"a","constructor":"b"}');
  assert.equal(refusals(JSON.parse('{ "toString": "c" }'), {}, fields).fields[0]!.key, 'toString');
});

test('hide a field, save the entry without touching it: the hidden value is still there', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'sallimmang-'));
  const store = openStore(join(dir, 'db.sqlite'));
  t.after(() => {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const title = field('title', 'Title', 'text');
  const notes = field('notes', 'Notes', 'text');
  store.createType({ key: 'recipe', label: 'Recipe', fields: [title, notes] });
  const entry = store.createEntry('recipe', accepted({ title: 'Soup', notes: 'from gran' }, {}, [title, notes]));
  const type = store.updateType('recipe', { label: 'Recipe', fields: [title, { ...notes, hidden: true }] });

  const saved = store.updateEntry('recipe', entry.id, 1, accepted({ title: 'Stew' }, entry.data, type.fields));

  assert.ok(saved.ok);
  assert.deepEqual(store.getEntry('recipe', entry.id)!.data, { title: 'Stew', notes: 'from gran' });
});

test('yes or no takes true or false, and blank is no answer yet', () => {
  const fields = [field('vegetarian', 'Vegetarian', 'yes_no')];
  assert.deepEqual(accepted({ vegetarian: false }, {}, fields), { vegetarian: false });
  assert.deepEqual(accepted({ vegetarian: true }, { vegetarian: false }, fields), { vegetarian: true });
  assert.deepEqual(accepted({ vegetarian: null }, { vegetarian: true }, fields), { vegetarian: null });
  assert.deepEqual(accepted({ vegetarian: '' }, { vegetarian: true }, fields), { vegetarian: null });
});

test('yes or no refuses anything but true or false, with what was sent', () => {
  const fields = [field('vegetarian', 'Vegetarian', 'yes_no')];
  for (const bad of ['yes', 'false', 'Yes', 1, 0]) {
    assert.deepEqual(
      refusals({ vegetarian: bad }, {}, fields).fields,
      [{ key: 'vegetarian', message: `Vegetarian has to be true or false, not ${JSON.stringify(bad)}.` }],
      String(bad),
    );
  }
});

test('a required yes or no is answered by false, and refused while empty', () => {
  const fields = [field('vegetarian', 'Vegetarian', 'yes_no', { required: true })];
  assert.deepEqual(accepted({ vegetarian: false }, {}, fields), { vegetarian: false });
  assert.deepEqual(refusals({}, {}, fields).fields, [{ key: 'vegetarian', message: 'Vegetarian is required. Fill it in.' }]);
});

test('a date is a real day written year-month-day, and is stored as that text', () => {
  const fields = [field('day', 'Day', 'date')];
  assert.deepEqual(accepted({ day: '2026-12-24' }, {}, fields), { day: '2026-12-24' });
  assert.deepEqual(accepted({ day: '2028-02-29' }, {}, fields), { day: '2028-02-29' });
  assert.deepEqual(accepted({ day: '2000-02-29' }, {}, fields), { day: '2000-02-29' });
  assert.deepEqual(accepted({ day: '' }, { day: '2026-12-24' }, fields), { day: null });
});

test('a date refuses a day that does not exist, a wrong order, and anything that is not text', () => {
  const fields = [field('day', 'Day', 'date')];
  for (const bad of ['2026-02-31', '2027-02-29', '1900-02-29', '2026-13-01', '2026-00-10', '2026-12-00', '24/12/2026', '2026-12-4', '2026-12-24T00:00:00Z', ' 2026-12-24 ', 20261224, true]) {
    assert.deepEqual(
      refusals({ day: bad }, {}, fields).fields,
      [{ key: 'day', message: `Day has to be a real date, written year-month-day like 2026-12-24, not ${JSON.stringify(bad)}.` }],
      String(bad),
    );
  }
});

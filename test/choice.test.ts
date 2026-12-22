// The choice kind, rules only: the validator, the choice keys, the tightening check, and the type file. The form
// doesn't send choices yet, so these tests call the rules directly, the way the type file does.

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createEntry } from '../src/entries.ts';
import { openStore, type FieldDef, type Store } from '../src/store.ts';
import { validateEntry } from '../src/validate.ts';
import { loadTypes, readTypeFile, writeTypeFile } from '../src/type-file.ts';
import { changeType, createType, type FieldChange } from '../src/types.ts';

async function box(t: TestContext): Promise<Store> {
  const dir = mkdtempSync(join(tmpdir(), 'sallimmang-choice-'));
  const store = openStore(join(dir, 'data.sqlite'));
  t.after(() => {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  });
  return store;
}

const kind: FieldChange = {
  label: 'Course',
  kind: 'choice',
  required: false,
  choices: [
    { label: 'Soup', key: 'soup' },
    { label: 'Bread', key: 'bread' },
  ],
};

function make(store: Store, field: FieldChange = kind) {
  const made = createType(store, { label: 'Meal', fields: [field] });
  assert.ok(made.ok, made.ok ? '' : made.message);
  return made.type;
}

function change(store: Store, fields: FieldChange[]) {
  const current = store.getType('meal')!;
  return changeType(store, 'meal', { version: current.version, label: 'Meal', fields });
}

test('a choice field keeps its choices, and an entry stores the key, never the label', async (t) => {
  const store = await box(t);
  const type = make(store);
  assert.deepEqual(
    type.fields[0]!.choices?.map((c) => [c.key, c.label, c.hidden]),
    [
      ['soup', 'Soup', false],
      ['bread', 'Bread', false],
    ],
  );
  assert.ok(createEntry(store, 'meal', { course: 'soup' }).ok);
  const refused = createEntry(store, 'meal', { course: 'Soup' });
  assert.equal(refused.ok, false);
});

test('the validator takes only a visible choice key, and an empty answer when it is not required', () => {
  const fields: FieldDef[] = [
    {
      key: 'course',
      label: 'Course',
      kind: 'choice',
      required: false,
      hidden: false,
      choices: [
        { key: 'soup', label: 'Soup', hidden: false },
        { key: 'gone', label: 'Gone', hidden: true },
      ],
    },
  ];
  assert.equal(validateEntry(fields, { course: 'soup' }).ok, true);
  assert.equal(validateEntry(fields, { course: null }).ok, true);
  assert.equal(validateEntry(fields, { course: '' }).ok, true);
  const hidden = validateEntry(fields, { course: 'gone' });
  assert.equal(hidden.ok, false);
  assert.match(hidden.ok ? '' : hidden.message, /Not saved/);
  const errors = hidden.ok ? [] : hidden.fields;
  assert.match(errors[0]!.message, /has to be one of the choices: "soup" \(Soup\)\. "gone"/);
  assert.equal(validateEntry(fields, { course: 3 }).ok, false);
});

test('a choice needs a name, a key, and at least one visible choice', async (t) => {
  const store = await box(t);
  const noName = createType(store, { label: 'Meal', fields: [{ ...kind, choices: [{ label: ' ' }] }] });
  assert.equal(noName.ok, false);
  assert.deepEqual(noName.ok ? [] : noName.pointers, [{ part: 'choices', change: 0, choice: 0 }]);

  // A saved name cleared: the words say the choice can be removed, and the link goes to its name box.
  const cleared = createType(store, { label: 'Meal', fields: [{ ...kind, choices: [{ label: '' }] }] });
  assert.match(cleared.ok ? '' : cleared.message, /Give it one, like Soup, or remove the choice\./);

  const noKey = createType(store, { label: 'Meal', fields: [{ ...kind, choices: [{ label: '밥' }] }] });
  assert.equal(noKey.ok, false);
  assert.match(noKey.ok ? '' : noKey.message, /needs a key/);

  const none = createType(store, { label: 'Meal', fields: [{ ...kind, choices: [] }] });
  assert.equal(none.ok, false);
  assert.match(none.ok ? '' : none.message, /no choices/);

  const twice = createType(store, {
    label: 'Meal',
    fields: [{ ...kind, choices: [{ label: 'Soup', key: 'soup' }, { label: 'Stew', key: 'soup' }] }],
  });
  assert.equal(twice.ok, false);
  assert.match(twice.ok ? '' : twice.message, /used by two choices/);

  // A key typed for 밥 is taken, and the page can save it.
  const typed = createType(store, { label: 'Meal', fields: [{ ...kind, choices: [{ label: '밥', key: 'rice' }] }] });
  assert.ok(typed.ok);
});

test('a choice that is taken off the list is hidden and keeps its key, and nothing else of the field changes', async (t) => {
  const store = await box(t);
  make(store);
  const result = change(store, [{ from: 'course', label: 'Course', kind: 'choice', required: false, choices: [{ from: 'soup', label: 'Soup' }] }]);
  assert.ok(result.ok, result.ok ? '' : result.message);
  const choices = store.getType('meal')!.fields[0]!.choices!;
  assert.deepEqual(choices.map((c) => [c.key, c.hidden]), [
    ['soup', false],
    ['bread', true],
  ]);
  // Its key is taken for good: a new choice can't be given "bread".
  const reuse = change(store, [
    {
      from: 'course',
      label: 'Course',
      kind: 'choice',
      required: false,
      choices: [{ from: 'soup', label: 'Soup' }, { label: 'Roll', key: 'bread' }],
    },
  ]);
  assert.equal(reuse.ok, false);
  assert.match(reuse.ok ? '' : reuse.message, /Keys are never reused/);
});

test('a form that does not list choices keeps them as they are', async (t) => {
  const store = await box(t);
  make(store);
  const result = change(store, [{ from: 'course', label: 'Course', kind: 'choice', required: false }]);
  assert.ok(result.ok, result.ok ? '' : result.message);
  assert.deepEqual(
    store.getType('meal')!.fields[0]!.choices!.map((c) => [c.key, c.hidden]),
    [
      ['soup', false],
      ['bread', false],
    ],
  );
});

test('taking a choice off the list while an entry holds it is refused, with the entries and the choice named', async (t) => {
  const store = await box(t);
  make(store);
  assert.ok(createEntry(store, 'meal', { course: 'bread' }).ok);
  const result = change(store, [{ from: 'course', label: 'Course', kind: 'choice', required: false, choices: [{ from: 'soup', label: 'Soup' }] }]);
  assert.equal(result.ok, false);
  assert.match(result.ok ? '' : result.message, /1 entry/);
  assert.equal(result.ok ? 0 : result.entries.length, 1);
  assert.deepEqual(result.ok ? [] : result.pointers, [{ part: 'choices', change: 0, choiceKey: 'bread' }]);
  // Nothing was written: the choice is still there.
  assert.equal(store.getType('meal')!.fields[0]!.choices!.find((c) => c.key === 'bread')!.hidden, false);
});

test('a choice key is frozen once the type has an entry', async (t) => {
  const store = await box(t);
  make(store);
  assert.ok(createEntry(store, 'meal', { course: 'soup' }).ok);
  const result = change(store, [
    {
      from: 'course',
      label: 'Course',
      kind: 'choice',
      required: false,
      choices: [{ from: 'soup', key: 'broth', label: 'Soup' }, { from: 'bread', label: 'Bread' }],
    },
  ]);
  assert.equal(result.ok, false);
  assert.match(result.ok ? '' : result.message, /frozen/);
});

test('a type file with choices loads on the same box and round-trips, with a removed choice kept', async (t) => {
  const store = await box(t);
  make(store);
  assert.ok(changeType(store, 'meal', {
    version: 1,
    label: 'Meal',
    fields: [{ from: 'course', label: 'Course', kind: 'choice', required: false, choices: [{ from: 'soup', label: 'Soup' }] }],
  }).ok);

  const text = writeTypeFile(store.listTypes());
  const file = readTypeFile(text);
  assert.ok(file.ok, file.ok ? '' : file.message);
  assert.match(text, /"sallimmang": 4/);
  assert.match(text, /"removed": true/);

  const other = await box(t);
  // Nothing is in the other box yet, so the type is new there (seen as version 0).
  const loaded = loadTypes(other, file.types, { meal: 0 });
  assert.equal(loaded.ok, true);
  const got = other.getType('meal')!.fields[0]!.choices!;
  assert.deepEqual(got.map((c) => [c.key, c.hidden]), [
    ['soup', false],
    ['bread', true],
  ]);
  // Loading the same file again changes nothing.
  const again = loadTypes(other, file.types, { meal: other.getType('meal')!.version });
  assert.equal(again.ok && again.types[0]!.what, 'same');
});

test('a file that says version 3 can not hold a choice field', () => {
  const text = `{"sallimmang": 3, "types": [{"key": "meal", "label": "Meal", "fields": [{"key": "course", "label": "Course", "kind": "choice", "required": false, "choices": [{"key": "soup", "label": "Soup"}]}]}]}`;
  const file = readTypeFile(text);
  assert.equal(file.ok, false);
  assert.match(file.ok ? '' : file.message, /can't hold/);
});

test('the refusal names the keys a script sends, with the label next to a key only where it differs', async (t) => {
  const store = await box(t);
  make(store);
  const hidden = validateEntry(store.getType('meal')!.fields, { course: 'Soup' });
  assert.equal(hidden.ok, false);
  assert.match(hidden.ok ? '' : hidden.fields[0]!.message, /has to be one of the choices: "soup" \(Soup\), "bread" \(Bread\)\. "Soup" isn't one of them\./);
  const same = validateEntry([{ key: 'tag', label: 'Tag', kind: 'choice', required: false, hidden: false, choices: [{ key: 'red', label: 'red', hidden: false }] }], { tag: 'blue' });
  assert.match(same.ok ? '' : same.fields[0]!.message, /one of the choices: "red"\./);
});

test('a choice field removed on staging loads removed on an empty store, and comes back with the choices it had', async (t) => {
  const staging = await box(t);
  make(staging);
  assert.ok(change(staging, []).ok);
  const prod = await box(t);
  const first = loadTypes(prod, readFile(staging), { meal: 0 });
  assert.ok(first.ok);
  const course = prod.getType('meal')!.fields[0]!;
  assert.equal(course.hidden, true);
  assert.deepEqual(course.choices!.map((c) => [c.key, c.hidden]), [
    ['soup', false],
    ['bread', false],
  ]);

  // Bring it back on staging, then load that file here: the choices are still there, so the field can come back.
  const back = change(staging, [{ from: 'course', label: 'Course', kind: 'choice', required: false }]);
  assert.ok(back.ok, back.ok ? '' : back.message);
  const again = loadTypes(prod, readFile(staging), { meal: prod.getType('meal')!.version });
  assert.ok(again.ok, again.ok ? '' : again.reason);
  assert.equal(prod.getType('meal')!.fields[0]!.hidden, false);
});

// The file as staging wrote it, read back the way the load page reads it.
function readFile(store: Store) {
  const read = readTypeFile(writeTypeFile([store.getType('meal')!]));
  assert.ok(read.ok, read.ok ? '' : read.message);
  return read.types;
}

test('several choices with no key are all named in one refusal, each on its own line', async (t) => {
  const store = await box(t);
  const result = createType(store, {
    label: 'Meal',
    fields: [{ ...kind, choices: [{ label: '밥' }, { label: 'Soup', key: 'soup' }, { label: '국' }, { label: '반찬' }] }],
  });
  assert.equal(result.ok, false);
  assert.match(result.ok ? '' : result.message, /^3 choices need a key, because one can't be made from these names: "밥", "국", "반찬"\. /);
  assert.deepEqual(result.ok ? [] : result.pointers, [
    { part: 'choices', change: 0, choice: 0, keyBox: true },
    { part: 'choices', change: 0, choice: 2, keyBox: true },
    { part: 'choices', change: 0, choice: 3, keyBox: true },
  ]);
});

test('a line typed with the name of a choice taken off the list points at its Bring back box', async (t) => {
  const store = await box(t);
  make(store);
  const current = store.getType('meal')!;
  const off = changeType(store, 'meal', {
    version: current.version,
    label: 'Meal',
    fields: [{ from: 'course', label: 'Course', kind: 'choice', required: false, choices: [{ from: 'soup', label: 'Soup' }] }],
  });
  assert.ok(off.ok, off.ok ? '' : off.message);
  const back = change(store, [
    { from: 'course', label: 'Course', kind: 'choice', required: false, choices: [{ from: 'soup', label: 'Soup' }, { label: 'Bread' }] },
  ]);
  assert.equal(back.ok, false);
  assert.equal(
    back.ok ? '' : back.message,
    '"Bread" was removed from "Course" earlier. Tick Bring back Bread, and clear the line.',
  );
  assert.deepEqual(back.ok ? [] : back.pointers, [{ part: 'choices', change: 0, choiceKey: 'bread' }]);
});

test('a removed choice typed again with no key is brought back, not sent to the keyless list', async (t) => {
  const store = await box(t);
  make(store, { ...kind, choices: [{ label: '밥', key: 'rice' }, { label: 'Soup', key: 'soup' }] });
  const off = change(store, [{ from: 'course', label: 'Course', kind: 'choice', required: false, choices: [{ from: 'soup', label: 'Soup' }] }]);
  assert.ok(off.ok, off.ok ? '' : off.message);
  const back = change(store, [
    { from: 'course', label: 'Course', kind: 'choice', required: false, choices: [{ from: 'soup', label: 'Soup' }, { label: '밥' }] },
  ]);
  assert.equal(back.ok, false);
  assert.equal(
    back.ok ? '' : back.message,
    '"밥" was removed from "Course" earlier. Tick Bring back 밥, and clear the line.',
  );
  assert.deepEqual(back.ok ? [] : back.pointers, [{ part: 'choices', change: 0, choiceKey: 'rice' }]);
});

test('a name on the list twice is refused at the second line, and a second line with its own key gets through', async (t) => {
  const store = await box(t);
  const twice = createType(store, {
    label: 'Meal',
    fields: [{ ...kind, choices: [{ label: 'Soup', key: 'soup' }, { label: 'Bread', key: 'bread' }, { label: 'soup' }] }],
  });
  assert.equal(twice.ok, false);
  assert.equal(twice.ok ? '' : twice.message, '"soup" is on the list twice. Clear one of the two.');
  assert.deepEqual(twice.ok ? [] : twice.pointers, [{ part: 'choices', change: 0, choice: 2 }]);

  const own = createType(store, {
    label: 'Meal',
    fields: [{ ...kind, choices: [{ label: 'Bread', key: 'bread' }, { label: 'Bread', key: 'bread_2' }] }],
  });
  assert.ok(own.ok, own.ok ? '' : own.message);
});

test('two choices with the same name, made on purpose, do not stop the type from being saved again', async (t) => {
  const store = await box(t);
  assert.ok(createType(store, { label: 'Meal', fields: [{ ...kind, choices: [{ label: 'Bread' }, { label: 'Bread', key: 'bread_2' }] }] }).ok);
  const choices = [{ from: 'bread', label: 'Bread' }, { from: 'bread_2', label: 'Bread' }];
  const again = changeType(store, 'meal', { version: 1, label: 'Dinner', fields: [{ ...kind, from: 'course', choices }] });
  assert.ok(again.ok, again.ok ? '' : again.message);
});

test('an empty key box counts as no key, so a name typed twice is still refused', async (t) => {
  const store = await box(t);
  const twice = createType(store, {
    label: 'Meal',
    fields: [{ ...kind, choices: [{ label: 'Rye', key: '' }, { label: 'Rye', key: '' }] }],
  });
  assert.equal(twice.ok, false);
  assert.equal(twice.ok ? '' : twice.message, '"Rye" is on the list twice. Clear one of the two.');
});

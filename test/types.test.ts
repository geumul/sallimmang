import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openStore, type Store } from '../src/store.ts';
import { changeType, createType, keyFromLabel, type FieldChange, type RuleResult } from '../src/types.ts';

function fresh(): Store {
  return openStore(join(mkdtempSync(join(tmpdir(), 'sallimmang-types-')), 'data.sqlite'));
}

const title: FieldChange = { from: 'title', label: 'Title', kind: 'text', required: true };
const steps: FieldChange = { from: 'steps', label: 'Steps', kind: 'long_text', required: false };
const cook: FieldChange = { from: 'cook_time', label: 'Cook time', kind: 'number', required: false };

function makeRecipe(store: Store): void {
  const result = createType(store, {
    label: 'Recipe',
    fields: [
      { label: 'Title', kind: 'text', required: true },
      { label: 'Steps', kind: 'long_text', required: false },
      { label: 'Cook time', kind: 'number', required: false },
    ],
  });
  assert.ok(result.ok, JSON.stringify(result));
}

function ok(result: RuleResult) {
  assert.ok(result.ok, result.ok ? '' : result.message);
  return result.type;
}

function refused(result: RuleResult): { message: string; entries: string[] } {
  assert.ok(!result.ok, 'expected a refusal');
  return result;
}

test('keys come from the label, and a label with no usable letters asks for one', () => {
  assert.equal(keyFromLabel('Cook time'), 'cook_time');
  assert.equal(keyFromLabel('  Cook time! '), 'cook_time');
  assert.equal(keyFromLabel('살림'), undefined);
  assert.equal(keyFromLabel('2 eggs'), undefined);
  assert.equal(keyFromLabel('Café'), 'cafe');
  assert.equal(keyFromLabel('Crème brûlée'), 'creme_brulee');
  assert.equal(keyFromLabel('Smørbrød'), undefined, 'ø has no accent to strip, so no guessing');
  assert.equal(keyFromLabel('살림 v2'), undefined);
  assert.equal(keyFromLabel('요리 시간 (min)'), undefined);

  const store = fresh();
  const result = refused(createType(store, { label: 'Recipe', fields: [{ label: '살림', kind: 'text', required: false }] }));
  assert.match(result.message, /"살림" needs a key, and one can't be made from it/);
  assert.match(result.message, /like cook_time/);
});

test('a bad key is refused, and the message says what a key looks like', () => {
  const store = fresh();
  const result = refused(createType(store, { label: 'Recipe', key: 'Cook Time', fields: [] }));
  assert.match(result.message, /"Cook Time" can't be a key/);
});

test('a type is created with its fields, and required is allowed at creation', () => {
  const store = fresh();
  makeRecipe(store);
  const type = store.getType('recipe')!;
  assert.deepEqual(
    type.fields.map((f) => [f.key, f.kind, f.required, f.hidden]),
    [
      ['title', 'text', true, false],
      ['steps', 'long_text', false, false],
      ['cook_time', 'number', false, false],
    ],
  );
  assert.equal(type.hasEntries, false);
});

test('an optional field can be added, a label changed, and old entries read back the same', () => {
  const store = fresh();
  makeRecipe(store);
  const entry = store.createEntry('recipe', { title: 'Dal', cook_time: 30 });
  const before = store.getEntry('recipe', entry.id);

  ok(
    changeType(store, 'recipe', {
      label: 'Recipe card',
      fields: [title, steps, cook, { label: 'Serves', kind: 'number', required: false }],
    }),
  );
  assert.equal(store.getType('recipe')!.label, 'Recipe card');
  assert.deepEqual(store.getEntry('recipe', entry.id), before);
});

test('a removed field is hidden, keeps its values, and its key stays reserved', () => {
  const store = fresh();
  makeRecipe(store);
  const entry = store.createEntry('recipe', { title: 'Dal', steps: 'Boil.' });

  ok(changeType(store, 'recipe', { label: 'Recipe', fields: [title, cook] }));
  const type = store.getType('recipe')!;
  assert.equal(type.fields.find((f) => f.key === 'steps')!.hidden, true);
  assert.deepEqual(store.getEntry('recipe', entry.id)!.data, { title: 'Dal', steps: 'Boil.' });

  const reuse = refused(
    changeType(store, 'recipe', {
      label: 'Recipe',
      fields: [title, cook, { label: 'Steps again', key: 'steps', kind: 'text', required: false }],
    }),
  );
  assert.match(reuse.message, /The key "steps" is already used on this type, or was used by a removed field/);
});

test('bringing a hidden field back, optional and with its values, is allowed', () => {
  const store = fresh();
  makeRecipe(store);
  store.createEntry('recipe', { title: 'Dal', steps: 'Boil.' });
  ok(changeType(store, 'recipe', { label: 'Recipe', fields: [title, cook] }));
  ok(changeType(store, 'recipe', { label: 'Recipe', fields: [title, steps, cook] }));
  assert.equal(store.getType('recipe')!.fields.find((f) => f.key === 'steps')!.hidden, false);
});

test('a key can be fixed before the first entry, and is frozen after, even when that entry is deleted', () => {
  const store = fresh();
  makeRecipe(store);
  ok(
    changeType(store, 'recipe', {
      label: 'Recipe',
      fields: [{ from: 'title', key: 'name', label: 'Title', kind: 'text', required: true }, steps, cook],
    }),
  );
  assert.equal(store.getType('recipe')!.fields[0]!.key, 'name');

  const entry = store.createEntry('recipe', { name: 'Dal' });
  const frozen = refused(
    changeType(store, 'recipe', {
      label: 'Recipe',
      fields: [{ from: 'name', key: 'title', label: 'Title', kind: 'text', required: true }, steps, cook],
    }),
  );
  assert.match(frozen.message, /The key of "Title" is "name" and is frozen/);

  store.deleteEntry('recipe', entry.id, 1);
  const stillFrozen = refused(
    changeType(store, 'recipe', {
      label: 'Recipe',
      fields: [{ from: 'name', key: 'title', label: 'Title', kind: 'text', required: true }, steps, cook],
    }),
  );
  assert.match(stillFrozen.message, /is frozen/);
});

test('the type key can be fixed only before its first entry', () => {
  const store = fresh();
  makeRecipe(store);
  ok(changeType(store, 'recipe', { key: 'dish', label: 'Recipe', fields: [title, steps, cook] }));
  assert.ok(store.getType('dish'));
  assert.equal(store.getType('recipe'), undefined);

  store.createEntry('dish', { title: 'Dal' });
  const result = refused(changeType(store, 'dish', { key: 'meal', label: 'Recipe', fields: [title, steps, cook] }));
  assert.match(result.message, /The key of "Recipe" is "dish" and is frozen/);
});

test('a kind can change before the first entry, and is refused after', () => {
  const store = fresh();
  makeRecipe(store);
  ok(changeType(store, 'recipe', { label: 'Recipe', fields: [title, steps, { ...cook, kind: 'text' }] }));

  store.createEntry('recipe', { title: 'Dal', cook_time: 'about 30' });
  const result = refused(
    changeType(store, 'recipe', { label: 'Recipe', fields: [title, steps, { ...cook, kind: 'number' }] }),
  );
  assert.match(result.message, /"Cook time" is a text field, and its kind is frozen/);
  assert.match(result.message, /Add a new number field for this, and hide "Cook time"/);
});

test('making a field required is allowed when every entry already has a value', () => {
  const store = fresh();
  makeRecipe(store);
  store.createEntry('recipe', { title: 'Dal', steps: 'Boil.' });
  store.createEntry('recipe', { title: 'Soup', steps: 'Stir.' });
  ok(changeType(store, 'recipe', { label: 'Recipe', fields: [title, { ...steps, required: true }, cook] }));
  assert.equal(store.getType('recipe')!.fields.find((f) => f.key === 'steps')!.required, true);
});

test('making a field required is refused when entries lack it, and names how many and which', () => {
  const store = fresh();
  makeRecipe(store);
  const a = store.createEntry('recipe', { title: 'Dal' });
  const b = store.createEntry('recipe', { title: 'Soup', steps: 'Stir.' });
  const c = store.createEntry('recipe', { title: 'Rice' });
  const before = store.getType('recipe');

  const result = refused(
    changeType(store, 'recipe', { label: 'Recipe', fields: [title, { ...steps, required: true }, cook] }),
  );
  assert.match(result.message, /"Steps" can't be required yet: 2 entries have no value for it/);
  assert.match(result.message, /Steps" can't be required yet: 2 entries have no value for it. Fill those entries in, then make it required\./);
  assert.ok(!/Add it as optional/.test(result.message), 'an existing field is already there, so nothing to add');
  assert.deepEqual(result.entries.sort(), [a.id, c.id].sort());
  assert.ok(!result.entries.includes(b.id));
  assert.deepEqual(store.getType('recipe'), before, 'a refused change writes nothing');
});

test('a new required field is refused with entries, and allowed as optional first', () => {
  const store = fresh();
  makeRecipe(store);
  store.createEntry('recipe', { title: 'Dal' });
  store.createEntry('recipe', { title: 'Soup' });

  const result = refused(
    changeType(store, 'recipe', {
      label: 'Recipe',
      fields: [title, steps, cook, { label: 'Serves', kind: 'number', required: true }],
    }),
  );
  assert.match(result.message, /"Serves" can't be required yet: 2 entries have no value for it/);
  assert.equal(result.entries.length, 2);

  ok(
    changeType(store, 'recipe', {
      label: 'Recipe',
      fields: [title, steps, cook, { label: 'Serves', kind: 'number', required: false }],
    }),
  );
});

test('bringing back a hidden required field is refused when entries saved without it', () => {
  const store = fresh();
  createType(store, {
    label: 'Recipe',
    fields: [
      { label: 'Title', kind: 'text', required: true },
      { label: 'Notes', kind: 'text', required: true },
    ],
  });
  const entry = store.createEntry('recipe', { title: 'Dal' });
  ok(changeType(store, 'recipe', { label: 'Recipe', fields: [{ from: 'title', label: 'Title', kind: 'text', required: true }] }));

  const result = refused(
    changeType(store, 'recipe', {
      label: 'Recipe',
      fields: [
        { from: 'title', label: 'Title', kind: 'text', required: true },
        { from: 'notes', label: 'Notes', kind: 'text', required: true },
      ],
    }),
  );
  assert.match(result.message, /"Notes" can't be required yet: 1 entry has no value for it/);
  assert.deepEqual(result.entries, [entry.id]);
});

test('a removed field can come back as optional even with entries', () => {
  const store = fresh();
  makeRecipe(store);
  store.createEntry('recipe', { title: 'Dal', steps: 'Boil.' });
  ok(changeType(store, 'recipe', { label: 'Recipe', fields: [title, cook] }));
  ok(changeType(store, 'recipe', { label: 'Recipe', fields: [title, steps, cook] }));
});

test('a key still used by another field is refused, and so is a key two new fields share', () => {
  const store = fresh();
  makeRecipe(store);
  const taken = refused(
    changeType(store, 'recipe', {
      label: 'Recipe',
      fields: [title, { label: 'Steps', key: 'title', kind: 'long_text', required: false }, cook],
    }),
  );
  assert.match(taken.message, /The key "title" is already used on this type/);

  const twins = refused(
    changeType(store, 'recipe', {
      label: 'Recipe',
      fields: [title, steps, cook, { label: 'Serves', key: 'serves', kind: 'number', required: false }, { label: 'Yield', key: 'serves', kind: 'number', required: false }],
    }),
  );
  assert.match(twins.message, /The key "serves" is used by two fields/);
});

test('a field that does not exist is refused, and a change to an unknown type is refused', () => {
  const store = fresh();
  makeRecipe(store);
  const missing = refused(changeType(store, 'recipe', { label: 'Recipe', fields: [{ ...title, from: 'nope' }] }));
  assert.match(missing.message, /There's no field "nope" on this type to change/);
  const unknown = refused(changeType(store, 'soup', { label: 'Soup', fields: [] }));
  assert.match(unknown.message, /There's no type with the key "soup"/);
});

test('an empty key box is treated as no key, so the key comes from the label', () => {
  const store = fresh();
  const made = ok(createType(store, { key: '', label: 'Cook time', fields: [] }));
  assert.equal(made.key, 'cook_time');
});

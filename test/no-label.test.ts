// A new field on the type form that has something set but no Label: refused, never dropped behind a "Saved."

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { changesOf, draftFromForm } from '../src/admin.ts';
import { typeFormPage } from '../src/admin-pages.ts';

const rows = (form: Record<string, string>) => draftFromForm(undefined, new URLSearchParams({ type_label: 'Meal', ...form })).rows;
const untouched = { new_label_0: '', new_key_0: '', new_kind_0: 'text' };

test('a new field left as it came is skipped', () => {
  assert.deepEqual(rows(untouched), []);
  // Lines typed for a choice are hidden once Kind is Text again, so they don't keep the box in the form.
  assert.deepEqual(rows({ ...untouched, 'choice-lines-new-0': 'Soup' }), []);
});

test('a new field with a kind, Required or a key but no Label is sent, with everything typed in it', () => {
  assert.equal(changesOf(rows({ ...untouched, new_kind_0: 'number' })).length, 1);
  assert.equal(changesOf(rows({ ...untouched, new_required_0: 'on' })).length, 1);
  assert.equal(changesOf(rows({ ...untouched, new_key_0: 'course' })).length, 1);
  const [course] = changesOf(rows({ ...untouched, new_kind_0: 'choice', 'choice-lines-new-0': 'Soup\nBread' }));
  assert.deepEqual(course?.choices?.map((choice) => choice.label), ['Soup', 'Bread']);
});

test('the key box is open when a key is all a new field has', () => {
  const opened = (form: Record<string, string>) =>
    /<details open>\n<summary>Key: <code>course<\/code>/.test(String(typeFormPage(draftFromForm(undefined, new URLSearchParams({ type_label: 'Meal', ...untouched, new_key_0: 'course', ...form })), [])));
  assert.equal(opened({}), true);
  assert.equal(opened({ new_label_0: 'Course' }), false);
});

// Done check 4 of the first slice (issue #9): types change, entries don't. The entries are written and read over HTTP,
// on the real server. The type changes go through changeType on the same file while it runs, which is what the admin
// will call (#7).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { issueToken } from '../src/tokens.ts';
import { changeType, createType, type FieldChange, type TypeChange } from '../src/types.ts';
import { start, withStore } from './server.ts';

type ApiEntry = { id: string; version: number; data: Record<string, unknown> };

const title: FieldChange = { from: 'title', label: 'Title', kind: 'text', required: true };
const steps: FieldChange = { from: 'steps', label: 'Steps', kind: 'long_text', required: false };
const cook: FieldChange = { from: 'cook_time', label: 'Cook time', kind: 'number', required: false };
const source: FieldChange = { from: 'source', label: 'Source', kind: 'text', required: true };
const serves: FieldChange = { label: 'Serves', kind: 'number', required: false };

test('a type changes, and every refused change is tried: old entries read back the same and still save', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'sallimmang-types-change-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'data.sqlite');
  const secret = withStore(file, (store) => {
    const made = createType(store, {
      label: 'Recipe',
      fields: [title, steps, cook, source].map(({ from: _, ...field }) => field),
    });
    assert.ok(made.ok);
    return issueToken(store, { name: 'script', access: 'read+write', types: 'every' }).secret;
  });

  const server = await start(t, file);
  const path = '/api/types/recipe/entries';
  const add = async (data: Record<string, unknown>): Promise<string> => {
    const res = await server.call(secret, 'POST', path, { data });
    assert.equal(res.status, 201);
    return res.body.id;
  };
  const read = async (): Promise<ApiEntry[]> => {
    const res = await server.call(secret, 'GET', path);
    assert.equal(res.status, 200);
    return res.body.entries;
  };
  const change = (wanted: Omit<TypeChange, 'version'> & { version?: number }) =>
    withStore(file, (store) => changeType(store, 'recipe', { version: store.getType('recipe')!.version, ...wanted }));
  const allowed = (wanted: Omit<TypeChange, 'version'>): void => {
    const result = change(wanted);
    assert.ok(result.ok, result.ok ? '' : result.message);
  };
  const withData = (entries: ApiEntry[], edit: (data: ApiEntry['data']) => ApiEntry['data']): ApiEntry[] =>
    entries.map((entry) => ({ ...entry, data: edit(entry.data) }));
  // The way a script does it: read an entry, send all of it back. Nothing may change but the version.
  const saveUntouched = async (): Promise<void> => {
    for (const entry of await read()) {
      const res = await server.call(secret, 'PATCH', `${path}/${entry.id}`, { version: entry.version, data: entry.data });
      assert.equal(res.status, 200, JSON.stringify(res.body));
      assert.equal(res.body.version, entry.version + 1);
      assert.deepEqual(res.body.data, entry.data);
    }
  };

  const dal = await add({ title: 'Dal', steps: 'Boil.\nStir.', cook_time: 40, source: 'from mum' });
  const jjigae = await add({ title: '김치찌개 🍲', cook_time: 0.5, source: '할머니' });
  let entries = await read();

  // Add an optional field: the old entries have it, empty.
  allowed({ label: 'Recipe', fields: [title, steps, cook, source, serves] });
  assert.deepEqual(await read(), withData(entries, (data) => ({ ...data, serves: null })));
  await saveUntouched();

  // Change labels, the type's and a field's: scripts speak keys, so they see no difference.
  const servesNow: FieldChange = { ...serves, from: 'serves' };
  const cookNow: FieldChange = { ...cook, label: 'Minutes' };
  entries = await read();
  allowed({ label: 'Recipe card', fields: [title, steps, cookNow, source, servesNow] });
  assert.deepEqual(await read(), entries);
  await saveUntouched();

  // Remove a field, a required one: it's gone from what a script reads, and nothing else is.
  const now = [title, steps, cookNow, servesNow];
  entries = await read();
  allowed({ label: 'Recipe card', fields: now });
  assert.deepEqual(await read(), withData(entries, ({ source: _, ...data }) => data));
  await saveUntouched();
  const plain = await add({ title: 'Plain rice' });

  // Every refusal in #4. `stopped` is the entries that are in the way.
  const label = 'Recipe card';
  const refusals: { name: string; change: Omit<TypeChange, 'version'> & { version?: number }; says: RegExp; stopped?: string[] }[] = [
    {
      name: 'an optional field made required',
      change: { label, fields: [title, { ...steps, required: true }, cookNow, servesNow] },
      says: /^"Steps" can't be required yet: 2 entries have no value for it\. Fill those entries in, then make it required\.$/,
      stopped: [jjigae, plain],
    },
    {
      name: 'a new required field',
      change: { label, fields: [...now, { label: 'Cuisine', kind: 'text', required: true }] },
      says: /^"Cuisine" can't be required yet: 3 entries have no value for it\. Add it as optional, fill those entries in, then make it required\.$/,
      stopped: [dal, jjigae, plain],
    },
    {
      name: 'a removed field brought back as required',
      change: { label, fields: [...now, source] },
      says: /^"Source" can't be required yet: 1 entry has no value for it\. Bring it back as optional, fill those entries in, then make it required\.$/,
      stopped: [plain],
    },
    {
      name: 'a kind changed',
      change: { label, fields: [title, steps, { ...cookNow, kind: 'text' }, servesNow] },
      says: /^"Minutes" is a number field, and its kind is frozen, .* Add a new text field for this, and remove "Minutes"\.$/,
    },
    {
      name: "a removed field's key reused",
      change: { label, fields: [...now, { label: 'Source', kind: 'text', required: false }] },
      says: /^The key "source" is already used on this type, or was used by a removed field\. .* pick another key for this field\.$/,
    },
    {
      name: "a field's key reused",
      change: { label, fields: [...now, { label: 'Title', kind: 'text', required: false }] },
      says: /^The key "title" is already used on this type, or was used by a removed field\. .* pick another key for this field\.$/,
    },
    {
      name: "a field's frozen key changed",
      change: { label, fields: [{ ...title, key: 'name' }, steps, cookNow, servesNow] },
      says: /^The key of "Title" is "title" and is frozen, .* Keep "title" and change the label instead\.$/,
    },
    {
      name: "the type's frozen key changed",
      change: { key: 'dish', label, fields: now },
      says: /^The key of "Recipe card" is "recipe" and is frozen, .* Keep the key and change the label instead\.$/,
    },
    {
      name: "a key that isn't one",
      change: { label, fields: [...now, { label: 'Oven', key: 'Oven °C', kind: 'number', required: false }] },
      says: /^"Oven °C" can't be a key\. Keys use lowercase letters, numbers and underscores, /,
    },
    {
      name: "a label no key can be made from",
      change: { label, fields: [...now, { label: '살림', kind: 'text', required: false }] },
      says: /^"살림" needs a key, and one can't be made from it\. Type one: /,
    },
    {
      name: 'a change from an old copy of the type',
      change: { version: 1, label: 'Recipe', fields: [title, steps] },
      says: /^"Recipe card" changed since you opened it, so this change was not saved\.$/,
    },
  ];

  const type = () => withStore(file, (store) => store.getType('recipe'));
  const typeBefore = type();
  entries = await read();
  for (const { name, change: wanted, says, stopped = [] } of refusals) {
    await t.test(`refused: ${name}`, async () => {
      const result = change(wanted);
      assert.ok(!result.ok, 'it went through');
      assert.match(result.message, says);
      assert.deepEqual([...result.entries].sort(), [...stopped].sort());
      assert.deepEqual(type(), typeBefore);
      assert.deepEqual(await read(), entries);
    });
  }
  await saveUntouched();

  // The removed field comes back with what was in it, after all those saves by a script that never saw it.
  entries = await read();
  allowed({ label, fields: [...now, { ...source, required: false }] });
  const kept: Record<string, string | null> = { [dal]: 'from mum', [jjigae]: '할머니', [plain]: null };
  assert.deepEqual(
    await read(),
    entries.map((entry) => ({ ...entry, data: { ...entry.data, source: kept[entry.id] } })),
  );
  await server.stop();
});

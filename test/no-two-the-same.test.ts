// "No two the same" on a text field. The flag is stored, and it's in the type file under version 8. Turning it on is
// refused until the entries can be checked for doubles, so these tests pin what's refused now.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openStore, type Store } from '../src/store.ts';
import { readTypeFile, writeTypeFile } from '../src/type-file.ts';
import { changeType, createType, type FieldChange, type RuleResult } from '../src/types.ts';

function fresh(): Store {
  return openStore(join(mkdtempSync(join(tmpdir(), 'sallimmang-unique-')), 'data.sqlite'));
}

function latest(store: Store, key: string): number {
  return store.getType(key)?.version ?? 0;
}

function makeWebsite(store: Store): void {
  const result = createType(store, {
    label: 'Article',
    fields: [
      { label: 'Title', kind: 'text', required: true },
      { label: 'Web address', kind: 'text', required: false },
      { label: 'Cook time', kind: 'number', required: false },
    ],
  });
  assert.ok(result.ok, JSON.stringify(result));
}

const title: FieldChange = { from: 'title', label: 'Title', kind: 'text', required: true };
const address: FieldChange = { from: 'web_address', label: 'Web address', kind: 'text', required: false };
const cook: FieldChange = { from: 'cook_time', label: 'Cook time', kind: 'number', required: false };

function refusedWith(result: RuleResult): string {
  assert.equal(result.ok, false, 'expected a refusal');
  return result.ok ? '' : result.message;
}

test('a text field can be ticked "No two the same" only once that is allowed, and never a number', async () => {
  const store = fresh();
  makeWebsite(store);
  const version = latest(store, 'article');

  const number = refusedWith(
    changeType(store, 'article', { version, label: 'Article', fields: [title, { ...cook, unique: true }] }),
  );
  assert.match(number, /isn't a text field, so it can't be "No two the same"/);

  const text = refusedWith(
    changeType(store, 'article', { version, label: 'Article', fields: [title, { ...address, unique: true }] }),
  );
  assert.match(text, /can't be "No two the same" yet/);

  // Nothing was saved by either refusal.
  assert.equal(store.getType('article')?.fields.some((field) => field.unique === true), false);
  store.close();
});

test('an unticked text field and a number field are unchanged by the rule', async () => {
  const store = fresh();
  makeWebsite(store);
  const result = changeType(store, 'article', {
    version: latest(store, 'article'),
    label: 'Article',
    fields: [title, { ...address, unique: false }, cook],
  });
  assert.equal(result.ok, true, result.ok ? '' : result.message);
  assert.equal(store.getType('article')?.fields.some((field) => field.unique), false);
  store.close();
});

test('the flag round-trips in a type file, and a file without it writes the same as before', async () => {
  const store = fresh();
  makeWebsite(store);
  const plain = writeTypeFile(store.listTypes());
  assert.equal(JSON.parse(plain).sallimmang, 1, "no field is ticked, so the file doesn't need version 8");
  assert.equal(readTypeFile(plain).ok, true);

  const ticked = JSON.parse(plain);
  ticked.types[0].fields.find((f: { key: string }) => f.key === "web_address").unique = true;
  // A file that holds the flag has to be version 8 or later, as with every kind added since version 1.
  const old = readTypeFile(JSON.stringify({ ...ticked, sallimmang: 1 }));
  assert.equal(old.ok, false);
  assert.match(old.ok ? "" : old.message, /"No two the same", which a file saved as version 1 can't hold/);
  const loaded = readTypeFile(JSON.stringify({ ...ticked, sallimmang: 8 }));
  assert.equal(loaded.ok, true, loaded.ok ? "" : loaded.message);
  assert.equal(loaded.ok && loaded.types[0].fields.find((f) => f.key === "web_address")?.unique, true);
  store.close();
});

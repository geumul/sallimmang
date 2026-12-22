// Removing the values of a removed field, through the admin: it asks first, takes only those values, and leaves the
// field removed and its key taken.

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildApp } from '../src/app.ts';
import { createEntry } from '../src/entries.ts';
import { openStore, type Entry, type FieldDef, type Store } from '../src/store.ts';
import { loadTypes, readTypeFile, tryTypes, writeTypeFile } from '../src/type-file.ts';
import { changeType } from '../src/types.ts';
import { element } from './markup.ts';

const PASSWORD = 'correct horse';
const HOST = 'localhost:3000';
const PURGE = '/admin/types/recipe/fields/source/purge';

const fields: FieldDef[] = [
  { key: 'title', label: 'Title', kind: 'text', required: true, hidden: false },
  { key: 'source', label: 'Source', kind: 'text', required: false, hidden: false },
];

// Recipe with three entries, two of them with a source, and Source removed from the type.
async function world(t: TestContext) {
  const store: Store = openStore(join(mkdtempSync(join(tmpdir(), 'sallimmang-purge-')), 'data.sqlite'));
  store.createType({ key: 'recipe', label: 'Recipe', fields });
  store.createType({ key: 'book', label: 'Book', fields });
  const entries = [
    createEntry(store, 'recipe', { title: 'Soup 살림 "quoted"', source: 'Gran' }),
    createEntry(store, 'recipe', { title: 'Rice', source: 'A book' }),
    createEntry(store, 'recipe', { title: 'Toast' }),
    createEntry(store, 'book', { title: 'Bread', source: 'Kept' }),
  ].map((made) => {
    assert.ok(made.ok);
    return made.entry;
  });
  const removed = changeType(store, 'recipe', { version: 1, label: 'Recipe', fields: [{ from: 'title', label: 'Title', kind: 'text', required: true }] });
  assert.ok(removed.ok);

  const app = buildApp({ store, password: PASSWORD, wrongGuessDelayMs: 0 });
  await app.ready();
  t.after(async () => {
    await app.close();
    store.close();
  });
  let cookie = '';
  async function send(method: 'GET' | 'POST', url: string, form?: Record<string, string>) {
    const headers: Record<string, string> = { host: HOST, origin: `http://${HOST}`, cookie };
    if (form) headers['content-type'] = 'application/x-www-form-urlencoded';
    return app.inject({ method, url, headers, payload: form && new URLSearchParams(form).toString() });
  }
  cookie = String((await send('POST', '/admin/login', { password: PASSWORD })).headers['set-cookie']).split(';')[0]!;

  const now = () => entries.map((e) => store.getEntry(e === entries[3] ? 'book' : 'recipe', e.id) as Entry);
  return { store, send, entries, now };
}

test('it asks first, with the number of entries, and asking removes nothing', async (t) => {
  const { send, entries, now } = await world(t);
  const type = await send('GET', '/admin/types/recipe');
  assert.match(type.body, new RegExp(`<a href="${PURGE}">Remove its values</a>`));
  const asked = await send('GET', PURGE);
  assert.match(asked.body, /Remove the values of (&quot;|")Source(&quot;|") from 2 entries\?/);
  assert.match(asked.body, /Nothing else in the entries changes\./);
  assert.deepEqual(now(), entries);
});

test('only that field of that type goes, and versions and saved order stay', async (t) => {
  const { store, send, entries, now } = await world(t);
  const res = await send('POST', PURGE, { version: '2' });
  assert.equal(res.headers.location, '/admin/types/recipe?purged=1');
  const [soup, rice, toast, bread] = entries as [Entry, Entry, Entry, Entry];
  assert.deepEqual(now(), [
    { ...soup, data: { title: 'Soup 살림 "quoted"' } },
    { ...rice, data: { title: 'Rice' } },
    { ...toast, data: { title: 'Toast' } },
    bread,
  ]);
  assert.equal(store.getType('recipe')?.version, 3);

  const type = await send('GET', res.headers.location as string);
  assert.match(type.body, /Values removed\./);
  assert.match(type.body, /It comes back empty, because its values were removed\./);
  assert.doesNotMatch(type.body, /Remove its values|Its values are kept/);
});

test('pressing the button twice ends on the type, with nothing refused', async (t) => {
  const { send } = await world(t);
  await send('POST', PURGE, { version: '2' });
  const again = await send('POST', PURGE, { version: '2' });
  assert.equal(again.statusCode, 303);
  assert.equal(again.headers.location, '/admin/types/recipe');
});

test('a page opened before the type changed removes nothing', async (t) => {
  const { send, entries, now } = await world(t);
  const res = await send('POST', PURGE, { version: '1' });
  assert.equal(res.statusCode, 422);
  assert.match(res.body, /changed since you opened this page, so no values were removed/);
  assert.doesNotMatch(res.body, element('button', 'Remove its values'));
  // What to do next is inside the message, or a screen reader stops before it.
  assert.match(res.body, /<div role="alert" tabindex="-1" autofocus>[^]*<a href="\/admin\/types\/recipe">Open the type as it is now<\/a>[^]*<\/div>/);
  assert.deepEqual(now(), entries);
});

test('a field that was brought back keeps its values, and can be offered again once removed again', async (t) => {
  const { store, send, entries, now } = await world(t);
  const listed = [
    { from: 'title', label: 'Title', kind: 'text', required: true },
    { from: 'source', label: 'Source', kind: 'text', required: false },
  ];
  assert.ok(changeType(store, 'recipe', { version: 2, label: 'Recipe', fields: listed }).ok);
  assert.equal((await send('GET', PURGE)).statusCode, 303);
  const res = await send('POST', PURGE, { version: '3' });
  assert.match(res.body, /is still a field of this type, so its values stay/);
  assert.deepEqual(now(), entries);
});

test('a type file that brings a purged field back says it comes back empty', async (t) => {
  const { store, send } = await world(t);
  const before = readTypeFile(writeTypeFile([{ ...store.getType('recipe')!, fields }]));
  await send('POST', PURGE, { version: '2' });
  assert.ok(before.ok);
  const preview = tryTypes(store, before.types);
  assert.ok(preview.ok);
  assert.deepEqual(preview.types[0]!.changes.map((c) => c.message), ['"Source" comes back, empty, because its values were removed here.']);
  assert.ok(loadTypes(store, before.types, preview.seen).ok);
  assert.equal(store.getType('recipe')!.fields.find((f) => f.key === 'source')!.purged, undefined);
});

// A store and its admin, logged in, with a Person type and a Recipe type: for the tests of what's kept of entries.

import type { TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildApp } from '../src/app.ts';
import { createEntry, deleteEntry } from '../src/entries.ts';
import { openStore, type Entry, type Store } from '../src/store.ts';
import { changeType, createType, type FieldChange } from '../src/types.ts';

export const PASSWORD = 'correct horse';
const HOST = 'localhost:3000';
export const RECIPES = '/admin/types/recipe/entries';
export const DELETED = `${RECIPES}/deleted`;

const title: FieldChange = { label: 'Title', kind: 'text', required: true };
const note: FieldChange = { label: 'Note', kind: 'text', required: false };
const course: FieldChange = { label: 'Course', kind: 'choice', required: false, choices: [{ label: 'Soup' }, { label: 'Side' }] };
const cook: FieldChange = { label: 'Cook', kind: 'reference', required: false, target: 'person' };

export async function world(t: TestContext) {
  const path = join(mkdtempSync(join(tmpdir(), 'sallimmang-back-')), 'data.sqlite');
  const store: Store = openStore(path);
  assert.ok(createType(store, { label: 'Person', fields: [{ label: 'Name', kind: 'text', required: true }] }).ok);
  assert.ok(createType(store, { label: 'Recipe', fields: [title, note, course, cook] }).ok);
  const app = buildApp({ store, password: PASSWORD, wrongGuessDelayMs: 0 });
  await app.ready();
  let open = true;
  const close = () => {
    if (open) store.close();
    open = false;
  };
  t.after(async () => {
    await app.close();
    close();
  });

  let cookie = '';
  async function send(method: 'GET' | 'POST', url: string, form?: Record<string, string> | [string, string][]) {
    const headers: Record<string, string> = { host: HOST, origin: `http://${HOST}`, cookie };
    if (form) headers['content-type'] = 'application/x-www-form-urlencoded';
    const res = await app.inject({ method, url, headers, payload: form && new URLSearchParams(form).toString() });
    return { status: res.statusCode, to: String(res.headers.location ?? ''), page: res.body, headers: res.headers };
  }
  const login = await app.inject({
    method: 'POST',
    url: '/admin/login',
    headers: { host: HOST, origin: `http://${HOST}`, 'content-type': 'application/x-www-form-urlencoded' },
    payload: new URLSearchParams({ password: PASSWORD }).toString(),
  });
  cookie = String(login.headers['set-cookie']).split(';')[0]!;

  const add = (type: string, data: Record<string, unknown>): Entry => {
    const made = createEntry(store, type, data);
    assert.ok(made.ok, JSON.stringify(made));
    return made.entry;
  };
  const del = (entry: Entry) => assert.ok(deleteEntry(store, entry.type, entry.id, entry.version, 'every', 'admin').ok);
  // The recipe type as it is, with one field changed, taken off or put on.
  const change = (fields: (now: FieldChange[]) => FieldChange[]) => {
    const type = store.getType('recipe')!;
    const now = type.fields
      .filter((f) => !f.hidden)
      .map((f) => ({
        from: f.key,
        label: f.label,
        kind: f.kind,
        required: f.required,
        ...(f.target ? { target: f.target } : {}),
        ...(f.choices ? { choices: f.choices.filter((c) => !c.hidden).map((c) => ({ from: c.key, label: c.label })) } : {}),
      }));
    const done = changeType(store, 'recipe', { version: type.version, label: type.label, fields: fields(now) });
    assert.ok(done.ok, JSON.stringify(done));
  };
  return { app, path, store, send, add, del, change, close };
}

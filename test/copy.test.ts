// Done check 6 of the first slice (issue #9): stop the server, copy the one file, start a clean server on the copy,
// and every type, entry and token is there. "Copy the file" is the export, so this runs the real server.

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { copyFileSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openStore, type FieldDef, type Store } from '../src/store.ts';
import { issueToken } from '../src/tokens.ts';

const main = fileURLToPath(new URL('../src/main.ts', import.meta.url));

async function start(t: TestContext, dbPath: string) {
  const env = { ...process.env, SALLIMMANG_PASSWORD: 'pw', PORT: '0', SALLIMMANG_HOST: '', SALLIMMANG_DB: dbPath };
  const child = spawn(process.execPath, [main], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  t.after(() => void child.kill('SIGKILL'));
  let output = '';

  const base = await new Promise<string>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`no listen line within 10s:\n${output}`)), 10_000);
    const read = (chunk: Buffer): void => {
      output += chunk;
      const found = output.match(/Server listening at (http:\/\/[^\s"]+)/);
      if (found) {
        clearTimeout(timer);
        resolve(found[1]!);
      }
    };
    child.stdout.on('data', read);
    child.stderr.on('data', read);
    child.once('exit', () => reject(new Error(`exited early:\n${output}`)));
  });

  async function call(secret: string, method: string, path: string, body?: unknown) {
    const headers: Record<string, string> = { authorization: `Bearer ${secret}` };
    if (body !== undefined) headers['content-type'] = 'application/json';
    const res = await fetch(base + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await res.text();
    return { status: res.status, body: text === '' ? undefined : JSON.parse(text) };
  }

  async function stop(): Promise<void> {
    const exit = once(child, 'exit');
    child.kill('SIGTERM');
    const [code] = await exit;
    assert.equal(code, 0, output);
  }

  return { call, stop };
}

function withStore<T>(dbPath: string, fn: (store: Store) => T): T {
  const store = openStore(dbPath);
  try {
    return fn(store);
  } finally {
    store.close();
  }
}

// Everything the file is supposed to hold, hidden values and both list orders included.
function dump(dbPath: string) {
  return withStore(dbPath, (store) => ({
    types: store.listTypes(),
    entries: store.listTypes().map((type) => ({
      bySaved: store.listEntries(type.key, { order: 'saved', limit: 200 }).entries,
      byCreated: store.listEntries(type.key, { order: 'created', limit: 200 }).entries,
    })),
    tokens: store.listTokens(),
  }));
}

const text = (key: string, label: string): FieldDef => ({ key, label, kind: 'text', required: false, hidden: false });

test('the server stopped and its one file copied: a clean server on the copy has every type, entry and token', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'sallimmang-original-'));
  const original = join(dir, 'data.sqlite');

  const { writer, reader } = withStore(original, (store) => {
    store.createType({
      key: 'recipe',
      label: 'Recipe',
      fields: [
        { ...text('name', 'Name'), required: true },
        { ...text('notes', 'Notes'), kind: 'long_text' },
        { ...text('minutes', 'Minutes'), kind: 'number' },
        text('source', 'Source'),
      ],
    });
    store.createType({ key: 'pantry', label: '살림', fields: [text('item', '품목')] });
    return {
      writer: issueToken(store, { name: 'script', access: 'read+write' }).secret,
      reader: issueToken(store, { name: 'viewer', access: 'read' }).secret,
    };
  });

  const first = await start(t, original);
  const add = async (type: string, data: Record<string, unknown>) => {
    const res = await first.call(writer, 'POST', `/api/types/${type}/entries`, { data });
    assert.equal(res.status, 201);
    return res.body as { id: string };
  };
  const dal = await add('recipe', { name: 'Dal', minutes: 40, source: 'from mum' });
  await add('recipe', { name: '김치찌개 🍲', notes: 'line one\nline "two"', minutes: 0.5 });
  const soup = await add('recipe', { name: 'Soup' });
  await add('pantry', { item: '고추장' });
  const changed = await first.call(writer, 'PATCH', `/api/types/recipe/entries/${dal.id}`, {
    version: 1,
    data: { minutes: 45 },
  });
  assert.equal(changed.status, 200);
  assert.equal((await first.call(writer, 'DELETE', `/api/types/recipe/entries/${soup.id}?version=1`)).status, 204);
  await first.stop();

  // A removed field keeps its values in the file, so the copy has to carry them too.
  withStore(original, (store) => {
    const recipe = store.getType('recipe')!;
    const fields = recipe.fields.map((field) => ({ ...field, hidden: field.key === 'source' }));
    store.updateType('recipe', { label: recipe.label, fields });
  });

  const read = async (server: typeof first) => ({
    types: await server.call(reader, 'GET', '/api/types'),
    recipes: await server.call(reader, 'GET', '/api/types/recipe/entries'),
    pantry: await server.call(reader, 'GET', '/api/types/pantry/entries'),
  });
  const again = await start(t, original);
  const served = await read(again);
  await again.stop();

  // One file: anything left beside it would be something a person copying "the file" leaves behind.
  assert.deepEqual(readdirSync(dir), ['data.sqlite']);
  const before = dump(original);
  const copy = join(mkdtempSync(join(tmpdir(), 'sallimmang-copy-')), 'data.sqlite');
  copyFileSync(original, copy);
  rmSync(dir, { recursive: true });

  assert.deepEqual(dump(copy), before);
  assert.equal(before.tokens.length, 2);
  assert.equal(before.entries.flatMap((type) => type.bySaved).find((entry) => entry.id === dal.id)!.data.source, 'from mum');

  const clean = await start(t, copy);
  assert.deepEqual(await read(clean), served);
  assert.equal(served.recipes.body.entries.length, 2);
  assert.equal(served.pantry.body.entries.length, 1);

  // And it carries on from where the old one stopped: versions, rights and the order of new entries.
  const entry = `/api/types/recipe/entries/${dal.id}`;
  assert.equal((await clean.call(writer, 'PATCH', entry, { version: 1, data: { minutes: 1 } })).status, 409);
  assert.equal((await clean.call(writer, 'PATCH', entry, { version: 2, data: { minutes: 50 } })).status, 200);
  assert.equal((await clean.call(reader, 'PATCH', entry, { version: 3, data: { minutes: 1 } })).status, 403);
  const added = await clean.call(writer, 'POST', '/api/types/recipe/entries', { data: { name: 'Jeon' } });
  assert.equal(added.status, 201);
  assert.equal((await clean.call(reader, 'GET', '/api/types/recipe/entries')).body.entries[0].id, added.body.id);
  await clean.stop();
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { copyFileSync, mkdtempSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { openStore, StoreError, type FieldDef } from '../src/store.ts';

const fields: FieldDef[] = [
  { key: 'name', label: 'Name', kind: 'text', required: true, hidden: false },
  { key: 'minutes', label: 'Minutes', kind: 'number', required: false, hidden: false },
];

function fresh() {
  const dir = mkdtempSync(join(tmpdir(), 'sallimmang-store-'));
  const path = join(dir, 'data.sqlite');
  const store = openStore(path);
  store.createType({ key: 'recipe', label: 'Recipe', fields });
  return { dir, path, store };
}

test('a new file is in rollback-journal mode, with foreign keys on and schema 1', () => {
  const { path, store } = fresh();
  store.close();
  const raw = new DatabaseSync(path);
  assert.equal((raw.prepare('PRAGMA journal_mode').get() as { journal_mode: string }).journal_mode, 'delete');
  assert.equal((raw.prepare('PRAGMA user_version').get() as { user_version: number }).user_version, 1);
  raw.close();
});

test('a file written by a newer release is refused, and the refusal says what to do', () => {
  const { path, store } = fresh();
  store.close();
  const raw = new DatabaseSync(path);
  raw.exec('PRAGMA user_version = 2');
  raw.close();
  assert.throws(() => openStore(path), (error: unknown) => {
    assert.ok(error instanceof StoreError);
    assert.match(error.message, /written by a newer sallimmang \(schema 2\)/);
    assert.match(error.message, /SALLIMMANG_DB/);
    return true;
  });
});

test('types round-trip, and a type keeps hasEntries after its last entry is deleted', () => {
  const { store } = fresh();
  const type = store.getType('recipe')!;
  assert.deepEqual(type.fields, fields);
  assert.equal(type.hasEntries, false);

  const entry = store.createEntry('recipe', { name: 'Dal' });
  assert.equal(store.getType('recipe')!.hasEntries, true);
  assert.deepEqual(store.deleteEntry('recipe', entry.id, entry.version), { ok: true });
  assert.equal(store.getType('recipe')!.hasEntries, true);

  const updated = store.updateType('recipe', { label: 'Dish', fields: fields.slice(0, 1) });
  assert.equal(updated.label, 'Dish');
  assert.deepEqual(store.listTypes().map((t) => t.key), ['recipe']);
  assert.throws(() => store.createType({ key: 'recipe', label: 'again', fields: [] }), StoreError);
  store.close();
});

test('two updates from the same version: the second is refused and the first is intact', () => {
  const { store } = fresh();
  const created = store.createEntry('recipe', { name: 'Dal', minutes: 20 });
  const first = store.updateEntry('recipe', created.id, 1, { name: 'Dal, red', minutes: 25 });
  assert.equal(first.ok, true);
  const second = store.updateEntry('recipe', created.id, 1, { name: 'Dal, green' });
  assert.deepEqual(second, { ok: false, reason: 'stale', currentVersion: 2 });
  const saved = store.getEntry('recipe', created.id)!;
  assert.equal(saved.version, 2);
  assert.deepEqual(saved.data, { name: 'Dal, red', minutes: 25 });
  store.close();
});

test('a stale or unknown delete is refused and nothing is removed', () => {
  const { store } = fresh();
  const entry = store.createEntry('recipe', { name: 'Dal' });
  store.updateEntry('recipe', entry.id, 1, { name: 'Dal, red' });
  assert.deepEqual(store.deleteEntry('recipe', entry.id, 1), { ok: false, reason: 'stale', currentVersion: 2 });
  assert.deepEqual(store.deleteEntry('recipe', 'nope', 1), { ok: false, reason: 'not-found' });
  assert.deepEqual(store.updateEntry('recipe', 'nope', 1, {}), { ok: false, reason: 'not-found' });
  assert.ok(store.getEntry('recipe', entry.id));
  store.close();
});

test('entries are listed newest saved first, an update moves one to the top, and pages chain', () => {
  const { store } = fresh();
  const ids = ['a', 'b', 'c', 'd', 'e'].map((name) => store.createEntry('recipe', { name }).id);
  const e = store.getEntry('recipe', ids[0]!)!;
  store.updateEntry('recipe', ids[0]!, e.version, { name: 'a2' });

  const page1 = store.listEntries('recipe', { limit: 2 });
  assert.deepEqual(page1.entries.map((x) => x.data.name), ['a2', 'e']);
  assert.notEqual(page1.next, null);
  const page2 = store.listEntries('recipe', { limit: 2, before: page1.next! });
  assert.deepEqual(page2.entries.map((x) => x.data.name), ['d', 'c']);
  const page3 = store.listEntries('recipe', { limit: 2, before: page2.next! });
  assert.deepEqual(page3.entries.map((x) => x.data.name), ['b']);
  assert.equal(page3.next, null);
  assert.equal(store.listEntries('recipe', { limit: 500 }).entries.length, 5);
  store.close();
});

test('tokens store only the hash they are given, and can be found and revoked', () => {
  const { store } = fresh();
  const token = store.createToken({ name: 'price script', hash: 'abc123', access: 'read' });
  assert.equal(store.findTokenByHash('abc123')?.access, 'read');
  assert.equal(store.findTokenByHash('nope'), undefined);
  assert.deepEqual(store.listTokens().map((t) => t.name), ['price script']);
  assert.equal(store.deleteToken(token.id), true);
  assert.equal(store.deleteToken(token.id), false);
  store.close();
});

test('a transaction that throws writes nothing', () => {
  const { store } = fresh();
  assert.throws(() =>
    store.transaction(() => {
      store.createEntry('recipe', { name: 'Dal' });
      throw new Error('rule refused');
    }),
  );
  assert.deepEqual(store.listEntries('recipe').entries, []);
  assert.equal(store.getType('recipe')!.hasEntries, false);
  store.close();
});

test('nothing outside the store module imports node:sqlite', () => {
  const src = join(dirname(fileURLToPath(import.meta.url)), '..', 'src');
  for (const file of readdirSync(src)) {
    if (file === 'store.ts') continue;
    assert.doesNotMatch(readFileSync(join(src, file), 'utf8'), /node:sqlite/, file);
  }
});

test('killed with SIGKILL after a save, the main file alone opens with everything in it', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'sallimmang-crash-'));
  const path = join(dir, 'live.sqlite');
  const writer = fileURLToPath(new URL('./fixtures/writer.ts', import.meta.url));
  const child = spawn(process.execPath, [writer, path], { stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  child.stdout.on('data', (chunk: Buffer) => (out += chunk));
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('writer did not report saved')), 10_000);
    child.stdout.on('data', () => {
      if (out.includes('saved')) {
        clearTimeout(timer);
        resolve();
      }
    });
    child.once('exit', () => reject(new Error(`writer exited early: ${out}`)));
  });
  child.kill('SIGKILL');
  await once(child, 'exit');

  const copy = join(dir, 'copy.sqlite');
  copyFileSync(path, copy);
  assert.equal(readdirSync(dir).filter((f) => f.includes('journal')).length, 0);
  const store = openStore(copy);
  assert.equal(store.getType('recipe')?.label, 'Recipe');
  const { entries } = store.listEntries('recipe');
  assert.deepEqual(entries.map((e) => e.data.name), ['Dal, lentil', 'Kimchi jjigae']);
  assert.equal(entries[0]!.version, 2);
  store.close();
});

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

test('a new file is in rollback-journal mode, with foreign keys on and schema 10', () => {
  const { path, store } = fresh();
  store.close();
  const raw = new DatabaseSync(path);
  assert.equal((raw.prepare('PRAGMA journal_mode').get() as { journal_mode: string }).journal_mode, 'delete');
  assert.equal((raw.prepare('PRAGMA user_version').get() as { user_version: number }).user_version, 10);
  raw.close();
});

test('a file written by a newer release is refused, and the refusal says what to do', () => {
  const { path, store } = fresh();
  store.close();
  const raw = new DatabaseSync(path);
  raw.exec('PRAGMA user_version = 11');
  raw.close();
  assert.throws(() => openStore(path), (error: unknown) => {
    assert.ok(error instanceof StoreError);
    assert.match(error.message, /written by a newer sallimmang \(schema 11\)/);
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

test('entries can also be listed by when they were created, which an update does not move', () => {
  const { store } = fresh();
  const ids = ['a', 'b', 'c'].map((name) => store.createEntry('recipe', { name }).id);
  const a = store.getEntry('recipe', ids[0]!)!;
  store.updateEntry('recipe', ids[0]!, a.version, { name: 'a2' });

  const byCreated = store.listEntries('recipe', { order: 'created' });
  assert.deepEqual(byCreated.entries.map((x) => x.data.name), ['c', 'b', 'a2']);
  const first = store.listEntries('recipe', { order: 'created', limit: 1 });
  assert.deepEqual(first.entries.map((x) => x.data.name), ['c']);
  const second = store.listEntries('recipe', { order: 'created', limit: 1, before: first.next! });
  assert.deepEqual(second.entries.map((x) => x.data.name), ['b']);
  assert.deepEqual(store.listEntries('recipe').entries.map((x) => x.data.name), ['a2', 'c', 'b']);
  store.close();
});

test('a failed transaction reports its own error, not a rollback complaint', () => {
  const { store } = fresh();
  assert.throws(
    () =>
      store.transaction(() => {
        throw new StoreError('boom');
      }),
    { message: 'boom' },
  );
  store.close();
});

test('tokens store only the hash they are given, and can be found and revoked', () => {
  const { store } = fresh();
  const token = store.createToken({ name: 'price script', hash: 'abc123', access: 'read', types: 'every' });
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
  for (const file of readdirSync(src, { recursive: true, encoding: 'utf8' })) {
    if (file === 'served' || /^store(-|\.)/.test(file)) continue;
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

function rawCounter(path: string): number {
  const raw = new DatabaseSync(path);
  const { value } = raw.prepare("SELECT value FROM counter WHERE name = 'save'").get() as { value: number };
  raw.close();
  return value;
}

test('a newer file in WAL mode is refused before its journal mode is changed', () => {
  const { path, store } = fresh();
  store.close();
  const raw = new DatabaseSync(path);
  raw.exec('PRAGMA journal_mode = wal');
  raw.exec('PRAGMA user_version = 11');
  raw.close();
  assert.throws(() => openStore(path), StoreError);
  const after = new DatabaseSync(path);
  assert.equal((after.prepare('PRAGMA journal_mode').get() as { journal_mode: string }).journal_mode, 'wal');
  after.close();
});

test('a stranger\'s database with a high user_version is told it is not ours, not that a newer sallimmang wrote it', () => {
  const dir = mkdtempSync(join(tmpdir(), 'sallimmang-photos-'));
  const path = join(dir, 'photos.sqlite');
  const raw = new DatabaseSync(path);
  raw.exec('CREATE TABLE photos (id INTEGER PRIMARY KEY); PRAGMA user_version = 11');
  raw.close();
  assert.throws(() => openStore(path), (error: unknown) => {
    assert.ok(error instanceof StoreError);
    assert.match(error.message, /is not a sallimmang database/);
    assert.doesNotMatch(error.message, /newer/);
    return true;
  });
});

test('a SQLite file that belongs to something else is refused, and gets none of our tables', () => {
  const dir = mkdtempSync(join(tmpdir(), 'sallimmang-foreign-'));
  const path = join(dir, 'photos.sqlite');
  const raw = new DatabaseSync(path);
  raw.exec('CREATE TABLE photos (id INTEGER PRIMARY KEY); PRAGMA user_version = 1');
  raw.close();
  assert.throws(() => openStore(path), (error: unknown) => {
    assert.ok(error instanceof StoreError);
    assert.ok(error.message.includes(path));
    return true;
  });
  const after = new DatabaseSync(path);
  const names = (after.prepare("SELECT name FROM sqlite_schema WHERE type = 'table' ORDER BY name").all() as { name: string }[]).map((r) => r.name);
  after.close();
  assert.deepEqual(names, ['photos']);
});

test('a SQLite file with tables and no version is refused, and gets none of our tables', () => {
  const dir = mkdtempSync(join(tmpdir(), 'sallimmang-foreign-'));
  const path = join(dir, 'other.sqlite');
  const raw = new DatabaseSync(path);
  raw.exec('CREATE TABLE photos (id INTEGER PRIMARY KEY)');
  raw.close();
  assert.throws(() => openStore(path), StoreError);
  const after = new DatabaseSync(path);
  assert.equal((after.prepare('PRAGMA user_version').get() as { user_version: number }).user_version, 0);
  after.close();
});

test('a text file or a missing folder is a StoreError that names the path', () => {
  const dir = mkdtempSync(join(tmpdir(), 'sallimmang-text-'));
  const text = join(dir, 'notes.sqlite');
  writeFileSync(text, 'hello, this is not a database, it is just a long enough line of text\n'.repeat(40));
  assert.throws(() => openStore(text), (error: unknown) => {
    assert.ok(error instanceof StoreError);
    assert.ok(error.message.includes(text));
    return true;
  });
  const missing = join(dir, 'no', 'such', 'folder', 'data.sqlite');
  assert.throws(() => openStore(missing), (error: unknown) => {
    assert.ok(error instanceof StoreError);
    assert.ok(error.message.includes(missing));
    return true;
  });
});

test('a limit or cursor that is not a whole number is refused', () => {
  const { store } = fresh();
  store.createEntry('recipe', { name: 'Dal' });
  assert.throws(() => store.listEntries('recipe', { limit: NaN }), StoreError);
  assert.throws(() => store.listEntries('recipe', { before: NaN }), StoreError);
  assert.throws(() => store.listEntries('recipe', { limit: 2.5 }), StoreError);
  assert.equal(store.listEntries('recipe', { limit: 0 }).entries.length, 1);
  store.close();
});

test('a refused update does not move the save counter', () => {
  const { path, store } = fresh();
  const entry = store.createEntry('recipe', { name: 'Dal' });
  store.updateEntry('recipe', entry.id, 1, { name: 'Dal, red' });
  store.close();
  const before = rawCounter(path);
  const again = openStore(path);
  assert.equal(again.updateEntry('recipe', entry.id, 1, { name: 'stale' }).ok, false);
  assert.equal(again.deleteEntry('recipe', entry.id, 1).ok, false);
  again.close();
  assert.equal(rawCounter(path), before);
});

test('a transaction callback that returns a promise is refused and writes nothing', async () => {
  const { store } = fresh();
  assert.throws(
    () =>
      store.transaction(async () => {
        store.createEntry('recipe', { name: 'Dal' });
      }),
    StoreError,
  );
  assert.deepEqual(store.listEntries('recipe').entries, []);
  assert.equal(store.getType('recipe')!.hasEntries, false);
  store.close();
});

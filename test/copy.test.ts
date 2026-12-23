// Done check 6 of the first slice (issue #9): stop the server, copy the one file, start a clean server on the copy,
// and every type, entry and token is there. "Copy the file" is the export, so this runs the real server.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { BUSY, copyFileOf } from '../src/store-copy.ts';
import { openStore, type FieldDef } from '../src/store.ts';
import { issueToken } from '../src/tokens.ts';
import { start, withStore } from './server.ts';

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
      writer: issueToken(store, { name: 'script', access: 'read+write', types: 'every' }).secret,
      reader: issueToken(store, { name: 'viewer', access: 'read', types: 'every' }).secret,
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

test("what's saved over or deleted, and then removed for good, isn't in the file anymore, so it doesn't go along with a copy", () => {
  const file = join(mkdtempSync(join(tmpdir(), 'sallimmang-deleted-')), 'data.sqlite');
  // Short ones share a page of the file, long ones get pages of their own. SQLite leaves things behind in both.
  const long = 'x'.repeat(20_000);
  withStore(file, (store) => {
    store.createType({ key: 'recipe', label: 'Recipe', fields: [text('name', 'Name')] });
    for (let i = 0; i < 20; i++) {
      for (const filler of ['', long]) {
        store.createEntry('recipe', { name: `kept-${i} ${filler}` });
        const changed = store.createEntry('recipe', { name: `${filler} old-words-${i}` });
        store.updateEntry('recipe', changed.id, 1, { name: 'new' });
        store.removeSaves('recipe', changed.id);
        const deleted = store.createEntry('recipe', { name: `${filler} deleted-words-${i}` });
        store.deleteEntry('recipe', deleted.id, 1);
        store.removeDeleted('recipe', deleted.id);
      }
    }
  });

  const bytes = readFileSync(file).toString('latin1');
  const found = (words: RegExp) => new Set(bytes.match(words)).size;
  assert.equal(found(/kept-\d+/g), 20);
  assert.equal(found(/old-words-\d+/g), 0);
  assert.equal(found(/deleted-words-\d+/g), 0);
});

// Anouk's mix from #54: SQLite moves rows between pages as they come and go, and the old spot isn't a deleted one. Not
// every run leaves something in the file, so this looks for some that do.
test("a copy doesn't have what's deleted for good, not even where SQLite moved it from", async () => {
  const dir = mkdtempSync(join(tmpdir(), 'sallimmang-moved-'));
  let left = 0;
  for (let run = 1; run <= 40 && left < 2; run++) {
    const file = join(dir, `${run}.sqlite`);
    const { live, dead } = shuffle(file, run);
    const inIt = (path: string) => {
      const bytes = readFileSync(path).toString('latin1');
      return (mark: string) => bytes.includes(`${mark};`);
    };
    if (!dead.some(inIt(file))) continue;
    left++;
    await copyFileOf(file, `${file}.copy`);
    const inCopy = inIt(`${file}.copy`);
    assert.deepEqual(live.filter((mark) => !inCopy(mark)), []);
    assert.deepEqual(dead.filter(inCopy), []);
  }
  assert.ok(left > 0, "SQLite left nothing behind in any of these files, so this test shows nothing: try a longer mix");
});

function shuffle(file: string, seed: number): { live: string[]; dead: string[] } {
  const rnd = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
  const value = (mark: string) => `${mark};`.repeat(Math.floor([80, 200, 400, 900][rnd(4)]! / (mark.length + 1)));
  const live: { id: string; version: number; mark: string }[] = [];
  const dead: string[] = [];
  withStore(file, (store) => {
    store.createType({ key: 'recipe', label: 'Recipe', fields: [text('name', 'Name')] });
    for (let i = 0; i < 300; i++) {
      const what = rnd(10);
      const mark = `m${i}z`;
      if (what < 5 || live.length === 0) {
        live.push({ id: store.createEntry('recipe', { name: value(mark) }).id, version: 1, mark });
        continue;
      }
      const at = rnd(live.length);
      const entry = live[at]!;
      dead.push(entry.mark);
      if (what < 7) {
        store.updateEntry('recipe', entry.id, entry.version++, { name: value(mark) });
        store.removeSaves('recipe', entry.id);
        entry.mark = mark;
      } else {
        store.deleteEntry('recipe', entry.id, entry.version);
        store.removeDeleted('recipe', entry.id);
        live.splice(at, 1);
      }
    }
  });
  return { live: live.map((entry) => entry.mark), dead };
}

const main = fileURLToPath(new URL('../src/copy.ts', import.meta.url));

function runCopy(db: string, ...args: string[]) {
  const env = { ...process.env, SALLIMMANG_DB: db, SALLIMMANG_PASSWORD: '' };
  return spawnSync(process.execPath, [main, ...args], { env, encoding: 'utf8', cwd: dirname(db), timeout: 60_000 });
}

test('npm run copy while the server is saving: everything saved before it is in there, and nothing half-made is left', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'sallimmang-live-'));
  const file = join(dir, 'data.sqlite');
  const secret = withStore(file, (store) => {
    store.createType({ key: 'recipe', label: 'Recipe', fields: [text('name', 'Name')] });
    store.transaction(() => {
      for (let i = 0; i < 2000; i++) store.createEntry('recipe', { name: `${i} ${'x'.repeat(1000)}` });
    });
    return issueToken(store, { name: 'script', access: 'read+write', types: 'every' }).secret;
  });
  const server = await start(t, file);
  const save = async () => {
    const res = await server.call(secret, 'POST', '/api/types/recipe/entries', { data: { name: 'during' } });
    assert.equal(res.status, 201);
    return res.body.id as string;
  };
  const before = [await save(), await save()];

  const child = spawn(process.execPath, [main, join(dir, 'copy.sqlite')], { env: { ...process.env, SALLIMMANG_DB: file } });
  let ended = false;
  const exit = once(child, 'exit').then(([code]) => ((ended = true), code));
  while (!ended) {
    await save();
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  assert.equal(await exit, 0);
  await server.stop();

  assert.deepEqual(readdirSync(dir).sort(), ['copy.sqlite', 'data.sqlite']);
  withStore(join(dir, 'copy.sqlite'), (store) => {
    for (const id of before) assert.ok(store.getEntry('recipe', id), id);
    assert.equal(store.countEntries('recipe') >= 2002, true);
  });
});

// SQLite starts over at every save from outside, so it never gets past its first step.
test('a copy that gets no further because of saves gives up, and leaves nothing behind', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'sallimmang-busy-'));
  const file = join(dir, 'data.sqlite');
  withStore(file, (store) => {
    store.createType({ key: 'recipe', label: 'Recipe', fields: [text('name', 'Name')] });
    store.transaction(() => {
      for (let i = 0; i < 12_000; i++) store.createEntry('recipe', { name: `${i} ${'x'.repeat(3000)}` });
    });
  });
  const save = `const { DatabaseSync } = require('node:sqlite'); const db = new DatabaseSync(${JSON.stringify(file)}, { timeout: 5000 });
    const nap = new Int32Array(new SharedArrayBuffer(4));
    for (let i = 0; ; i++) { db.exec('UPDATE counter SET value = value + 1'); if (i === 0) require('node:fs').writeSync(1, 'saving'); Atomics.wait(nap, 0, 0, 1); }`;
  const other = spawn(process.execPath, ['-e', save], { stdio: ['ignore', 'pipe', 'inherit'] });
  t.after(() => void other.kill('SIGKILL'));
  await once(other.stdout, 'data');
  const stick = join(dir, 'stick');
  mkdirSync(stick);
  await assert.rejects(copyFileOf(file, join(stick, 'copy.sqlite'), 300), { message: BUSY });
  other.kill('SIGKILL');
  await once(other, 'exit');
  assert.deepEqual(readdirSync(stick), []);
  assert.deepEqual(readdirSync(dir).filter((name) => name.includes('part')), []);
});

test('the rough copy, which still has what was deleted for good, never gets to the folder the copy goes to', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'sallimmang-rough-'));
  const file = join(dir, 'data.sqlite');
  withStore(file, (store) => {
    store.createType({ key: 'recipe', label: 'Recipe', fields: [text('name', 'Name')] });
    store.transaction(() => {
      for (let i = 0; i < 2000; i++) store.createEntry('recipe', { name: `${i} ${'x'.repeat(3000)}` });
    });
  });
  const stick = join(dir, 'stick');
  mkdirSync(stick);
  const seen = { stick: new Set<string>(), beside: new Set<string>() };
  const watch = setInterval(() => {
    for (const name of readdirSync(stick)) seen.stick.add(name);
    for (const name of readdirSync(dir)) seen.beside.add(name);
  }, 1);
  await copyFileOf(file, join(stick, 'copy.sqlite'));
  clearInterval(watch);
  assert.ok(seen.beside.has('copy.sqlite.1.part'));
  assert.ok(![...seen.stick].some((name) => name.includes('.1.part')), [...seen.stick].join());
  assert.deepEqual(readdirSync(stick), ['copy.sqlite']);
});

test('a copy keeps the layout the file has, also one this version would change', () => {
  const dir = mkdtempSync(join(tmpdir(), 'sallimmang-layout-'));
  const file = join(dir, 'old.sqlite');
  const old = new DatabaseSync(file);
  old.exec('PRAGMA application_id = 0x534c4d47; PRAGMA user_version = 3; CREATE TABLE entry (id TEXT)');
  old.close();
  const run = runCopy(file, 'copy.sqlite');
  assert.equal(run.status, 0, run.stderr);
  for (const path of [file, join(dir, 'copy.sqlite')]) {
    const db = new DatabaseSync(path);
    assert.equal(db.prepare('PRAGMA user_version').get()!.user_version, 3);
    db.close();
  }
});

test('without a name the copy lands where you are, in a folder if you name one, and it says so', () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'sallimmang-named-')));
  const file = join(dir, 'data.sqlite');
  openStore(file).close();
  const run = runCopy(file);
  assert.equal(run.status, 0, run.stderr);
  const [copy] = readdirSync(dir).filter((name) => name !== 'data.sqlite');
  assert.match(copy!, /^sallimmang-copy-\d{4}-\d\d-\d\d-\d{6}\.sqlite$/);
  assert.ok(run.stdout.includes(join(dir, copy!)), run.stdout);

  const stick = join(dir, 'usb stick');
  mkdirSync(stick);
  const there = runCopy(file, stick);
  assert.equal(there.status, 0, there.stderr);
  const [other] = readdirSync(stick);
  assert.match(other!, /^sallimmang-copy-.*\.sqlite$/);
  assert.ok(there.stdout.includes(join(stick, other!)), there.stdout);
});

test('stopping while something else reads the file still stops, and loses nothing', () => {
  const file = join(mkdtempSync(join(tmpdir(), 'sallimmang-held-')), 'data.sqlite');
  const store = openStore(file);
  store.createType({ key: 'recipe', label: 'Recipe', fields: [text('name', 'Name')] });
  store.createEntry('recipe', { name: 'Dal' });
  const viewer = new DatabaseSync(file);
  viewer.exec('BEGIN');
  viewer.prepare('SELECT * FROM entry').all();
  store.close();
  viewer.close();
  withStore(file, (again) => assert.equal(again.listEntries('recipe').entries[0]!.data.name, 'Dal'));
});

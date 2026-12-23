// Done check 6 of the first slice (issue #9): stop the server, copy the one file, start a clean server on the copy,
// and every type, entry and token is there. "Copy the file" is the export, so this runs the real server.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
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

// Anouk's mix from #54: SQLite moves rows between pages as they come and go, and the old spot isn't a deleted one.
test("what's deleted for good isn't left behind where SQLite moved it from, either", () => {
  const file = join(mkdtempSync(join(tmpdir(), 'sallimmang-moved-')), 'data.sqlite');
  let seed = 77;
  const rnd = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
  const value = (mark: string) => `${mark};`.repeat(Math.floor([80, 200, 400, 900][rnd(4)]! / (mark.length + 1)));
  const live: { id: string; version: number; mark: string }[] = [];
  const dead: string[] = [];
  withStore(file, (store) => {
    store.createType({ key: 'recipe', label: 'Recipe', fields: [text('name', 'Name')] });
    for (let i = 0; i < 100; i++) {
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
  const bytes = readFileSync(file).toString('latin1');
  assert.deepEqual(live.filter(({ mark }) => !bytes.includes(`${mark};`)), []);
  assert.deepEqual(dead.filter((mark) => bytes.includes(`${mark};`)), []);
});

test('stopping while something else reads the file still stops, loses nothing, and says the wipe is not done', () => {
  const file = join(mkdtempSync(join(tmpdir(), 'sallimmang-held-')), 'data.sqlite');
  const store = openStore(file);
  store.createType({ key: 'recipe', label: 'Recipe', fields: [text('name', 'Name')] });
  store.createEntry('recipe', { name: 'Dal' });
  const viewer = new DatabaseSync(file);
  viewer.exec('BEGIN');
  viewer.prepare('SELECT * FROM entry').all();
  assert.equal(store.close(), false);
  viewer.close();
  const again = openStore(file);
  assert.equal(again.listEntries('recipe').entries[0]!.data.name, 'Dal');
  assert.equal(again.close(), true);
});

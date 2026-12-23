import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import sharp from 'sharp';
import { buildApp } from '../src/app.ts';
import { PICTURE_MAX_BYTES, shrink } from '../src/shrink.ts';
import { openStore, type FieldDef, type Store } from '../src/store.ts';

const flat = (width: number, height: number, channels: 3 | 4 = 3) =>
  sharp({ create: { width, height, channels, background: { r: 200, g: 40, b: 40, alpha: 0.5 } } });

test('a photo is made smaller, turned upright, and keeps nothing about where it was taken', async () => {
  const photo = await flat(4032, 3024)
    .jpeg()
    .withExif({ IFD0: { Make: 'Phone' }, IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '37/1 33/1 0/1' } })
    .withMetadata({ orientation: 6 })
    .toBuffer();
  assert.ok((await sharp(photo).metadata()).exif);

  const small = await shrink(photo);
  assert.ok(small.ok);
  assert.deepEqual([small.mime, small.width, small.height], ['image/jpeg', 1500, 2000]);
  const kept = await sharp(small.bytes).metadata();
  assert.deepEqual([kept.width, kept.height, kept.orientation, kept.exif, kept.xmp], [1500, 2000, undefined, undefined, undefined]);
  assert.equal(small.bytes.includes('Exif'), false);
});

// What's kept goes into the file and every copy of it, so it's squeezed harder than a plain save (#120).
test('a photo is kept in fewer bytes than a plain JPEG of the same quality setting', async () => {
  const noisy = sharp({ create: { width: 600, height: 400, channels: 3, noise: { type: 'gaussian', mean: 128, sigma: 30 }, background: 'black' } });
  const photo = await noisy.png().toBuffer();
  const small = await shrink(photo);
  assert.ok(small.ok);
  const plain = await sharp(photo).jpeg({ quality: 80 }).toBuffer();
  assert.ok(small.bytes.length < plain.length * 0.95, `${small.bytes.length} against ${plain.length}`);
});

test('a small picture is not made bigger, and what you can see through stays that way', async () => {
  for (const format of ['png', 'webp'] as const) {
    const out = await shrink(await flat(30, 20, 4)[format]().toBuffer());
    assert.ok(out.ok, format);
    assert.deepEqual([out.mime, out.width, out.height], ['image/webp', 30, 20]);
    assert.equal((await sharp(out.bytes).metadata()).hasAlpha, true);
  }
  const solid = await shrink(await flat(30, 20).png().toBuffer());
  assert.ok(solid.ok);
  assert.equal(solid.mime, 'image/jpeg');
});

test('what is not a picture we take is refused, each with its reason', async () => {
  const jpeg = await flat(400, 300).jpeg().toBuffer();
  const wrapped = (brands: string) => Buffer.from(`\0\0\0\x20ftyp${brands}${'\0'.repeat(40)}`, 'latin1');
  const cases: [string, Buffer, string][] = [
    ['an iPhone photo', wrapped('heic\0\0\0\0mif1heic'), 'heic'],
    ['AVIF', wrapped('mif1\0\0\0\0avifmiaf'), 'unreadable'],
    ['SVG', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"/>'), 'unreadable'],
    ['GIF', await flat(10, 10).gif().toBuffer(), 'unreadable'],
    ['TIFF', await flat(10, 10).tiff().toBuffer(), 'unreadable'],
    ['cut off', jpeg.subarray(0, jpeg.length / 2), 'unreadable'],
    ['only the first bytes of one', Buffer.from('\xff\xd8\xff', 'latin1'), 'unreadable'],
    ['nothing', Buffer.alloc(0), 'unreadable'],
    ['too big', Buffer.concat([jpeg, Buffer.alloc(PICTURE_MAX_BYTES)]), 'too-big'],
  ];
  for (const [what, file, reason] of cases) assert.deepEqual(await shrink(file), { ok: false, reason }, what);
});

test('too many pixels is refused from the header, however small the file', async () => {
  const bomb = await flat(8000, 7000).png().toBuffer();
  assert.ok(bomb.length < PICTURE_MAX_BYTES);
  assert.deepEqual(await shrink(bomb), { ok: false, reason: 'too-many-pixels', width: 8000, height: 7000 });
});

// Nobody can make a picture field yet, so these put `{ id }` under a field of another kind, straight into the store.
const fields: FieldDef[] = [
  { key: 'name', label: 'Name', kind: 'text', required: false, hidden: false },
  { key: 'photo', label: 'Photo', kind: 'text', required: false, hidden: false },
];
const MARK = 'these-are-the-bytes-of-the-picture';
const picture = { mime: 'image/jpeg', width: 4, height: 3, bytes: Buffer.from(MARK) };

async function serve(t: TestContext) {
  const path = join(mkdtempSync(join(tmpdir(), 'sallimmang-pictures-')), 'data.sqlite');
  const store = openStore(path);
  store.createType({ key: 'recipe', label: 'Recipe', fields });
  const app = buildApp({ store, password: 'test-password' });
  t.after(async () => {
    await app.close();
    store.close();
  });
  const get = (id: string, headers: Record<string, string> = {}, query = '') => app.inject({ method: 'GET', url: `/pictures/${id}${query}`, headers });
  const hold = () => store.holdPicture('recipe', 'photo', picture);
  const raw = (sql: string, ...values: string[]) => {
    const db = new DatabaseSync(path);
    try {
      return db.prepare(sql).all(...values);
    } finally {
      db.close();
    }
  };
  const there = (id: string) => raw('SELECT 1 FROM picture WHERE id = ?', id).length === 1;
  return { path, store, app, get, hold, raw, there };
}

const with_ = (id: string) => ({ name: 'Dal', photo: { id, description: '' } });

const save = (store: Store, id: string, data: Record<string, unknown>) => {
  const entry = store.getEntry('recipe', id)!;
  assert.ok(store.updateEntry('recipe', id, entry.version, data).ok);
};

const remove = (store: Store, id: string) => {
  assert.ok(store.deleteEntry('recipe', id, store.getEntry('recipe', id)!.version).ok);
};

const LONG_AGO = '2000-01-01T00:00:00.000Z';

test('the address answers only while an entry that is there has the picture', async (t) => {
  const { store, get, hold } = await serve(t);
  const id = hold();
  assert.match(id, /^[A-Za-z0-9_-]{32}$/);
  assert.equal((await get(id)).statusCode, 404, 'held for a form, and in no entry');

  const entry = store.createEntry('recipe', with_(id));
  const found = await get(id);
  assert.equal(found.statusCode, 200);
  assert.equal(found.body, MARK);
  assert.equal(found.headers['content-type'], 'image/jpeg');
  assert.equal(found.headers['cache-control'], 'no-cache');
  assert.equal(found.headers['x-content-type-options'], 'nosniff');
  assert.equal((await get(id, { 'if-none-match': found.headers.etag as string })).statusCode, 304);

  remove(store, entry.id);
  const gone = await get(id, { 'if-none-match': found.headers.etag as string });
  assert.equal(gone.statusCode, 404, 'a browser that has it is told too');
  assert.equal(gone.headers['cache-control'], 'no-cache');
  assert.equal(gone.body, 'There is no picture at this address. It may have been replaced or removed, or its entry deleted. Read the entry again for the address it has now.');

  assert.ok(store.restoreEntry('recipe', entry.id, 1, with_(id)).ok);
  assert.equal((await get(id)).statusCode, 200, 'brought back');

  assert.equal((await get(id, {}, '?w=10')).statusCode, 400);
  assert.equal((await get('nothing-here')).statusCode, 404);
});

test('a removed field takes its pictures off the address, and keeps them', async (t) => {
  const { store, get, hold, there } = await serve(t);
  const id = hold();
  store.createEntry('recipe', with_(id));

  store.updateType('recipe', { label: 'Recipe', fields: [fields[0]!, { ...fields[1]!, hidden: true }] });
  assert.equal((await get(id)).statusCode, 404);
  assert.equal(there(id), true);
  store.updateType('recipe', { label: 'Recipe', fields });
  assert.equal((await get(id)).statusCode, 200);

  store.removeValues('recipe', 'photo');
  assert.equal(there(id), false, 'its values removed for good');
});

test('a replaced picture is kept while an earlier save has it, and goes with the last one', async (t) => {
  const { store, get, hold, there } = await serve(t);
  const first = hold();
  const entry = store.createEntry('recipe', with_(first));
  const second = hold();
  save(store, entry.id, with_(second));

  assert.equal((await get(first)).statusCode, 404);
  assert.equal((await get(second)).statusCode, 200);
  assert.equal(there(first), true);

  store.removeSaves('recipe', entry.id);
  assert.equal(there(first), false);
  assert.equal(there(second), true);
});

test('a picture goes when the last save that had it drops out of the ones kept', async (t) => {
  const { store, hold, there, raw } = await serve(t);
  const id = hold();
  const entry = store.createEntry('recipe', with_(id));
  for (let n = 0; n < 20; n++) save(store, entry.id, { name: `Dal ${n}` });
  assert.equal(there(id), true);
  // The first save of its day is kept 30 days, however many come after.
  save(store, entry.id, { name: 'Dal, 21' });
  assert.equal(there(id), true);
  raw('UPDATE past SET gone = ? WHERE version = 1', LONG_AGO);
  store.sweep();
  assert.equal(there(id), false);
});

test('a deleted entry keeps its picture for as long as it can be brought back', async (t) => {
  const { store, hold, there, raw } = await serve(t);
  const swept = hold();
  const byHand = hold();
  const one = store.createEntry('recipe', with_(swept));
  const two = store.createEntry('recipe', with_(byHand));
  remove(store, one.id);
  remove(store, two.id);
  assert.deepEqual([there(swept), there(byHand)], [true, true]);

  store.removeDeleted('recipe', two.id);
  assert.deepEqual([there(swept), there(byHand)], [true, false]);
  raw('UPDATE past SET gone = ? WHERE entry = ?', LONG_AGO, one.id);
  store.sweep();
  assert.equal(there(swept), false);
});

test('a picked picture that nothing saves is dropped after a day, and one that was saved is not', async (t) => {
  const { store, hold, there, raw } = await serve(t);
  const held = hold();
  const saved = hold();
  store.createEntry('recipe', with_(saved));
  store.sweep();
  assert.equal(there(held), true);
  raw('UPDATE picture SET picked = ?', LONG_AGO);
  store.sweep();
  assert.deepEqual([there(held), there(saved)], [false, true]);
});

test('a picture belongs to the entry that saved it first, whatever another one says', async (t) => {
  const { store, get, hold, there } = await serve(t);
  const id = hold();
  const owner = store.createEntry('recipe', with_(id));
  const other = store.createEntry('recipe', with_(id));
  remove(store, other.id);
  store.removeDeleted('recipe', other.id);
  assert.equal(there(id), true);
  assert.equal((await get(id)).statusCode, 200);
  remove(store, owner.id);
  assert.equal((await get(id)).statusCode, 404);
});

test('a picture that is gone for good is out of the file', async (t) => {
  const { path, store, hold } = await serve(t);
  const big = store.holdPicture('recipe', 'photo', { ...picture, bytes: Buffer.from(MARK.repeat(10_000)) });
  const entry = store.createEntry('recipe', with_(big));
  hold();
  assert.ok(readFileSync(path).includes(MARK));
  remove(store, entry.id);
  store.removeDeleted('recipe', entry.id);
  // The one still held is the only copy of the words left.
  assert.equal(readFileSync(path).toString('latin1').split(MARK).length - 1, 1);
});

// Every write settles the pictures. Looked at in SQLite's own plans: with the wrong one the answers are all the same, and
// with one picture held, one save reads every entry of the type.
test('a save and the sweep go to the pictures they need, and read no others', async (t) => {
  const { store, hold, raw } = await serve(t);
  assert.equal(raw("SELECT name FROM pragma_table_info('picture') ORDER BY cid DESC LIMIT 1")[0]!.name, 'bytes');
  const id = hold();
  const entry = store.createEntry('recipe', with_(hold()));
  hold();

  const plans: string[] = [];
  const prepare = DatabaseSync.prototype.prepare;
  const exec = DatabaseSync.prototype.exec;
  const look = (db: DatabaseSync, sql: string) => {
    for (const one of sql.split(';').filter((q) => /^(SELECT|UPDATE|DELETE).*\bpicture/.test(q))) {
      const blanks = Array<string>(one.split('?').length - 1).fill('');
      for (const row of prepare.call(db, `EXPLAIN QUERY PLAN ${one}`).all(...blanks)) plans.push(String(row.detail));
    }
  };
  t.mock.method(DatabaseSync.prototype, 'prepare', function (this: DatabaseSync, sql: string) {
    look(this, sql);
    return prepare.call(this, sql);
  });
  t.mock.method(DatabaseSync.prototype, 'exec', function (this: DatabaseSync, sql: string) {
    look(this, sql);
    return exec.call(this, sql);
  });
  save(store, entry.id, with_(id));
  t.mock.restoreAll();

  const reads = plans.filter((line) => /^(SCAN|SEARCH) (picture|e|p|w)\b/.test(line));
  const expected = [
    /^SEARCH picture USING INDEX picture_held \(picked<\?\)$/, // the sweep
    /^SEARCH picture USING INDEX sqlite_autoindex_picture_1 \(id=\?\)$/, // taking a held one
    /^SEARCH picture USING INDEX picture_entry \(entry=\?\)$/, // letting one go
    /^SEARCH e USING INDEX sqlite_autoindex_entry_1 \(id=\?\)$/,
    /^SEARCH p USING INDEX \w+ \(entry=\?/,
    /^SEARCH e USING INDEX waiting_entry \(entry=\?\)$/, // held by what's waiting
    /^SEARCH w USING INDEX waiting_entry \(entry=\?\)$/,
  ];
  for (const pattern of expected) assert.ok(reads.some((line) => pattern.test(line)), `${pattern} in ${reads.join(', ')}`);
  assert.deepEqual(reads.filter((line) => !expected.some((pattern) => pattern.test(line))), []);
});

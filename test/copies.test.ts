// The nightly copies (#135): when one gets made, which ones go, and what the admin says about it.

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import fs from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildApp } from '../src/app.ts';
import { beforeName, Copies, lastTurn, nightlyName, type CopyNotes } from '../src/copies.ts';
import { openStore, SCHEMA_VERSION, StoreError } from '../src/store.ts';

const at = (day: number, hour: number, minute = 0) => new Date(2026, 11, day, hour, minute);

function setUp(hour = 3) {
  const folder = mkdtempSync(join(tmpdir(), 'sallimmang-copies-'));
  const beside = mkdtempSync(join(tmpdir(), 'sallimmang-data-'));
  const said: string[] = [];
  let made = 0;
  const copies = new Copies({ folder, hour, beside }, async (file) => (made++, writeFileSync(file, 'a copy')), (line) => said.push(line));
  return { folder, beside, copies, said, made: () => made, files: () => readdirSync(folder).sort() };
}

test('one a day at its hour, and one at the start when the server was off then', async () => {
  const { copies, files, made } = setUp();
  await copies.look(at(10, 14, 12)); // the first start
  assert.deepEqual(files(), ['sallimmang-2026-12-10-1412.sqlite']);
  for (const time of [at(10, 14, 13), at(10, 23, 59), at(11, 2, 59)]) await copies.look(time);
  assert.equal(made(), 1);
  await copies.look(at(11, 3));
  assert.equal(made(), 2);
  await copies.look(at(11, 3, 1));
  assert.equal(made(), 2);
  await copies.look(at(14, 9, 30)); // off for three nights
  assert.deepEqual(files().slice(1), ['sallimmang-2026-12-11-0300.sqlite', 'sallimmang-2026-12-14-0930.sqlite']);
  assert.deepEqual(copies.notes, { on: true, last: at(14, 9, 30) });
});

test('the last turn is today or yesterday', () => {
  assert.deepEqual(lastTurn(at(10, 3), 3), at(10, 3));
  assert.deepEqual(lastTurn(at(10, 2, 59), 3), at(9, 3));
  assert.deepEqual(lastTurn(new Date(2027, 0, 1, 0, 5), 23), at(31, 23));
});

test('seven are kept, and nothing goes that sallimmang did not put there', async () => {
  const { folder, beside, copies, files } = setUp();
  const others = ['monday.sqlite', 'sallimmang-copy-2026-12-01-101500.sqlite', 'sallimmang-2026-12-01.txt', 'sallimmang.sqlite'];
  for (const name of others) writeFileSync(join(folder, name), 'mine');
  writeFileSync(join(folder, beforeName(5, at(2, 12))), 'old layout');
  writeFileSync(join(folder, 'sallimmang-2026-12-01-0300.sqlite.2.part'), 'half');
  for (const name of ['data.sqlite', 'sallimmang-2026-12-01-0300.sqlite.1.part']) writeFileSync(join(beside, name), 'x');
  for (let day = 1; day <= 8; day++) await copies.look(at(day, 3));
  assert.deepEqual(files().filter((name) => /^sallimmang-2026-12-\d\d-0300/.test(name)), [2, 3, 4, 5, 6, 7, 8].map((day) => nightlyName(at(day, 3))));
  assert.deepEqual(readdirSync(beside), ['data.sqlite']);
  // The one from before the layout changed goes when the nightly ones from then do.
  assert.ok(files().includes(beforeName(5, at(2, 12))));
  await copies.look(at(9, 3));
  assert.ok(!files().includes(beforeName(5, at(2, 12))));
  assert.deepEqual(files().filter((name) => !/^sallimmang-2026-12-\d\d-0300/.test(name)), [...others].sort());
});

test('copies from a day when the clock was wrong do not count, and do not push the real ones out', async () => {
  const { folder, copies, files, made } = setUp();
  const future = Array.from({ length: 7 }, (_, i) => nightlyName(new Date(2031, 0, i + 1, 3)));
  for (const name of future) writeFileSync(join(folder, name), 'from the future');
  await copies.look(at(10, 3));
  await copies.look(at(11, 3));
  assert.equal(made(), 2);
  assert.deepEqual(files(), [nightlyName(at(10, 3)), nightlyName(at(11, 3)), ...future]);
  assert.deepEqual(copies.notes.last, at(11, 3));
});

test('a copy that fails is kept as failed until one works, is tried again after an hour, and costs no old ones', async () => {
  const { folder, copies, files, said, made } = setUp();
  await copies.look(at(10, 3));
  renameSync(folder, `${folder}-gone`);
  await copies.look(at(11, 3));
  assert.equal(copies.notes.failed?.why, `There's no folder ${folder}.`);
  assert.ok(!existsSync(folder), 'not made: the disk may only be unplugged');
  assert.equal(said.at(-1), `no copy was made. There's no folder ${folder}.`);
  renameSync(`${folder}-gone`, folder);
  await copies.look(at(11, 3, 59));
  assert.ok(copies.notes.failed);
  assert.deepEqual(copies.notes.last, at(10, 3));
  await copies.look(at(11, 4));
  assert.deepEqual(copies.notes, { on: true, last: at(11, 4) });
  assert.equal(made(), 2);
  assert.equal(files().length, 2);
});

test('a disk that is unplugged: the last copy on it still counts, and once it is back nothing is wrong any more', async () => {
  const { folder, copies, made } = setUp();
  await copies.look(at(10, 3));
  renameSync(folder, `${folder}-gone`);
  await copies.look(at(10, 10));
  assert.deepEqual(copies.notes, { on: true, last: at(10, 3), failed: { at: at(10, 10), why: `There's no folder ${folder}.` } });
  await copies.look(at(10, 11));
  assert.deepEqual(copies.notes.failed?.at, at(10, 11));
  renameSync(`${folder}-gone`, folder);
  await copies.look(at(10, 11, 1));
  assert.deepEqual(copies.notes, { on: true, last: at(10, 3) });
  assert.equal(made(), 1);
});

test('started with the disk unplugged, nobody knows if there is a copy', async () => {
  const { folder, copies } = setUp();
  rmSync(folder, { recursive: true });
  await copies.look(at(10, 3));
  await copies.look(at(10, 3, 1));
  assert.equal(copies.notes.unread, true);
  assert.equal(copies.notes.last, undefined);
  mkdirSync(folder);
  await copies.look(at(10, 3, 2)); // back and empty: now it's known that there's none
  assert.equal(copies.notes.unread, undefined);
  assert.ok(copies.notes.failed);
});

test('an old copy that cannot be thrown away is said in the log, and tonight still worked', async () => {
  const { folder, copies, files, said } = setUp();
  mkdirSync(join(folder, nightlyName(at(1, 3)))); // a folder with that name, which can't be removed like a file
  for (let day = 2; day <= 9; day++) await copies.look(at(day, 3));
  assert.deepEqual(copies.notes, { on: true, last: at(9, 3) });
  assert.ok(said.some((line) => line.startsWith(`couldn't throw away ${join(folder, nightlyName(at(1, 3)))}. `)), said.join('\n'));
  assert.equal(files().length, 8);
});

test('a second look while one is being made does nothing', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'sallimmang-copies-'));
  let made = 0;
  const copies = new Copies({ folder, hour: 3, beside: folder }, async () => (made++, new Promise((resolve) => setTimeout(resolve, 30))), () => {});
  await Promise.all([copies.look(at(10, 3)), copies.look(at(10, 3, 1))]);
  assert.equal(made, 1);
});

test('a copy that never ends: after an hour the admin says so, no second one is begun, and it goes on once it gets an answer', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'sallimmang-copies-'));
  writeFileSync(join(folder, nightlyName(at(9, 3))), 'a copy');
  const said: string[] = [];
  const waiting: Array<() => void> = [];
  const copyTo = (file: string) => new Promise<void>((resolve) => waiting.push(() => (writeFileSync(file, 'a copy'), resolve())));
  const copies = new Copies({ folder, hour: 3, beside: folder }, copyTo, (line) => said.push(line));
  const tonight = copies.look(at(10, 3));
  while (waiting.length === 0) await new Promise((resolve) => setImmediate(resolve));
  await copies.look(at(10, 3, 59));
  assert.equal(await copies.canExit(), true, 'only busy');
  assert.deepEqual(copies.notes, { on: true, last: at(9, 3) });
  for (const time of [at(10, 4), at(10, 4, 1), at(12, 9)]) await copies.look(time);
  assert.deepEqual(copies.notes, { on: true, last: at(9, 3), stuck: { since: at(10, 3), folder } });
  assert.deepEqual(said, [`copying has been stuck for an hour. Check the disk that ${folder} is on, it may have stopped answering.`]);
  assert.equal(waiting.length, 1);
  assert.equal(await copies.canExit(), false, 'the folder answers, and the old call may still never come back');
  waiting[0]!();
  await tonight;
  assert.deepEqual(copies.notes, { on: true, last: at(10, 3) });
});

test("stopping doesn't wait for a folder that gives no answer", async (t) => {
  t.mock.method(fs, 'readdir', () => new Promise(() => {}));
  syncBuiltinESMExports();
  t.after(() => (t.mock.restoreAll(), syncBuiltinESMExports()));
  const copies = new Copies({ folder: '/nowhere', hour: 3, beside: '/nowhere' }, async () => {}, () => {});
  void copies.look();
  assert.equal(await copies.canExit(), false);
});

test('a copy that was stuck and then fails is a failed one, tried again right away', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'sallimmang-copies-'));
  let fail: ((error: Error) => void) | undefined;
  let made = 0;
  const copyTo = async (file: string) => {
    if (made++ === 0) await new Promise((_, reject) => (fail = reject));
    writeFileSync(file, 'a copy');
  };
  const copies = new Copies({ folder, hour: 3, beside: folder }, copyTo, () => {});
  const tonight = copies.look(at(10, 3));
  while (!fail) await new Promise((resolve) => setImmediate(resolve));
  await copies.look(at(10, 5));
  assert.ok(copies.notes.stuck);
  fail(new Error('gone'));
  await tonight;
  assert.deepEqual(copies.notes, { on: true, last: undefined, failed: { at: at(10, 3), why: 'gone.' } });
  await copies.look(at(10, 5, 1));
  assert.deepEqual(copies.notes, { on: true, last: at(10, 5, 1) });
});

const release = fileURLToPath(new URL('./fixtures/0.1.0.db', import.meta.url));

test('before an older file gets a new layout, a copy of it as it was goes to the folder, once', () => {
  const dir = mkdtempSync(join(tmpdir(), 'sallimmang-before-'));
  const file = join(dir, 'data.sqlite');
  copyFileSync(release, file);
  const asked: number[] = [];
  const to = (layout: number) => (asked.push(layout), join(dir, beforeName(layout, at(10, 3))));
  const store = openStore(file, to);
  assert.ok(store.listTypes().length > 0);
  store.close();
  openStore(file, to).close();
  openStore(join(dir, 'new.sqlite'), to).close();
  assert.deepEqual(asked, [5]);
  // It's whole: the version that wrote the layout would open it, and so does this one.
  const old = openStore(join(dir, beforeName(5, at(10, 3))));
  assert.equal(old.layoutBefore, 5);
  assert.deepEqual(old.listTypes().map((type) => type.key), openStore(file).listTypes().map((type) => type.key));
  old.close();
  assert.ok(SCHEMA_VERSION > 5);
});

test('if that copy cannot be made, the start is refused and the file is left as it was', () => {
  const dir = mkdtempSync(join(tmpdir(), 'sallimmang-before-'));
  const file = join(dir, 'data.sqlite');
  copyFileSync(release, file);
  assert.throws(() => openStore(file, (layout) => join(dir, 'missing', beforeName(layout, at(10, 3)))), (error: unknown) => {
    assert.ok(error instanceof StoreError);
    assert.match(error.message, /Nothing was changed\. .* start once without SALLIMMANG_COPY_TO\./);
    return true;
  });
  assert.deepEqual(readFileSync(file), readFileSync(release));
});

async function admin(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'sallimmang-copies-'));
  mkdirSync(join(dir, 'copies'));
  const store = openStore(join(dir, 'data.sqlite'));
  store.createType({ key: 'recipe', label: 'Recipe', fields: [{ key: 'title', label: 'Title', kind: 'text', required: true, hidden: false }] });
  const entry = store.createEntry('recipe', { title: 'Dal' });
  store.deleteEntry('recipe', entry.id, 1);
  let notes: CopyNotes = { on: false };
  const app = buildApp({ store, password: 'pw', wrongGuessDelayMs: 0, copies: () => notes });
  t.after(async () => {
    await app.close();
    store.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const headers = { host: 'localhost:3000', origin: 'http://localhost:3000' };
  const login = await app.inject({ method: 'POST', url: '/admin/login', headers: { ...headers, 'content-type': 'application/x-www-form-urlencoded' }, payload: 'password=pw' });
  const cookie = String(login.headers['set-cookie']).split(';')[0]!;
  const get = async (url: string, loggedIn = true) => (await app.inject({ url, headers: loggedIn ? { ...headers, cookie } : headers })).body;
  return { get, say: (next: CopyNotes) => (notes = next), removal: `/admin/types/recipe/entries/deleted/${entry.id}/remove` };
}

test('every admin page says when the last copy was made, or that none are', async (t) => {
  const { get, say, removal } = await admin(t);
  assert.match(await get('/admin'), /<footer>\n<p>No copies are being made\.<\/p>/);
  assert.doesNotMatch(await get(removal), /copies made before/);

  say({ on: true });
  assert.match(await get('/admin'), /<p>The first copy is being made\.<\/p>/);
  const today = new Date();
  today.setHours(0, 0);
  say({ on: true, last: today });
  assert.match(await get('/admin/tokens'), /<p>Last copy: today 00:00\.<\/p>/);
  const yesterday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1, 3);
  say({ on: true, last: yesterday });
  assert.match(await get('/admin/types/recipe'), /<p>Last copy: yesterday 03:00\.<\/p>/);
  say({ on: true, last: new Date(2025, 11, 9, 3) });
  assert.match(await get('/admin'), /<p>Last copy: 9 Dec 2025, 03:00\.<\/p>/);
  assert.doesNotMatch(await get('/admin/login', false), /copy|copies/i);
  // Gone for good isn't gone from those yet.
  assert.match(await get(removal), /The copies made before now still have it, for up to 7 days more\./);
});

test('a copy that failed is an alert on every page, with why and the last good one', async (t) => {
  const { get, say, removal } = await admin(t);
  const failed = { at: new Date(2025, 11, 10, 3), why: "There's no folder /mnt/<disk>." };
  say({ on: true, last: new Date(2025, 11, 9, 3), failed });
  const page = await get('/admin/tokens');
  assert.match(page, /<div role="alert">\n<p>Copying your data failed, 10 Dec 2025, 03:00\. There&#39;s no folder \/mnt\/&lt;disk&gt;\. It's tried again every hour\.<\/p>\n<p>The last good copy is from 9 Dec 2025, 03:00\.<\/p>/);
  say({ on: true, failed });
  assert.match(await get('/admin'), /There(&#39;|')s no good copy yet\./);
  assert.match(await get(removal), /still have it\. They're only thrown away once new ones work\./);
  assert.doesNotMatch(await get(removal), /7 days more/);
  say({ on: true, failed, unread: true });
  const unread = await get('/admin');
  assert.match(unread, /<p>No copy found\.<\/p>/);
  assert.doesNotMatch(unread, /good copy/);
  assert.doesNotMatch(await get('/admin/login', false), /role="alert"/);
});

test('a copy that is stuck is an alert too, and does not promise to try again', async (t) => {
  const { get, say, removal } = await admin(t);
  const stuck = { since: new Date(2025, 11, 10, 3), folder: '/mnt/<disk>' };
  say({ on: true, last: new Date(2025, 11, 9, 3), stuck });
  const page = await get('/admin/tokens');
  assert.match(page, /<div role="alert">\n<p>Copying your data has been stuck since 10 Dec 2025, 03:00\. Check the disk that \/mnt\/&lt;disk&gt; is on, it may have stopped answering\. Copying goes on by itself once it answers\. If the disk is fine and this stays, stop sallimmang and start it again\.<\/p>\n<p>The last good copy is from 9 Dec 2025, 03:00\.<\/p>/);
  assert.doesNotMatch(page, /every hour/);
  assert.match(await get(removal), /still have it\. They're only thrown away once new ones work\./);
  say({ on: true, stuck, unread: true });
  assert.match(await get('/admin'), /<p>No copy found\.<\/p>/);
});

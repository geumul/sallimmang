// A picture added to a formatted text's box is held as soon as it arrives (#180, rule 14), before the entry is saved. The
// route answers JSON only, since a script reads it, and nothing is kept on a refusal.

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { buildApp } from '../src/app.ts';
import { openStore, type Store } from '../src/store.ts';
import { changeType, createType, type FieldChange } from '../src/types.ts';

const HOST = 'localhost:3000';
const title: FieldChange = { label: 'Title', kind: 'text', required: true };
const body: FieldChange = { label: 'Body', kind: 'rich_text', required: false };

const PICTURE = await sharp({ create: { width: 40, height: 30, channels: 3, background: { r: 200, g: 40, b: 40 } } }).jpeg().toBuffer();

async function serve(t: TestContext) {
  const path = join(mkdtempSync(join(tmpdir(), 'sallimmang-held-picture-')), 'data.sqlite');
  const store: Store = openStore(path);
  assert.ok(createType(store, { label: 'Recipe', fields: [title, body] }).ok);
  const app = buildApp({ store, password: 'pw', wrongGuessDelayMs: 0 });
  t.after(async () => {
    await app.close();
    store.close();
  });
  const site = { host: HOST, origin: `http://${HOST}` };
  const login = await app.inject({
    method: 'POST',
    url: '/admin/login',
    headers: { ...site, 'content-type': 'application/x-www-form-urlencoded' },
    payload: 'password=pw',
  });
  const cookie = String(login.headers['set-cookie']).split(';')[0]!;

  // The way a browser sends one file: a form with the file in it, under the field's key.
  async function pick(url: string, bytes: Buffer, options: { cookie?: string | null; origin?: string } = {}) {
    const form = new FormData();
    form.append('file_body', new File([new Uint8Array(bytes)], 'photo.jpg'));
    const made = new Response(form);
    const headers: Record<string, string> = { host: HOST, origin: options.origin ?? site.origin, 'content-type': made.headers.get('content-type')! };
    if (options.cookie !== null) headers.cookie = options.cookie ?? cookie;
    return app.inject({ method: 'POST', url, headers, payload: Buffer.from(await made.arrayBuffer()) });
  }

  const route = '/admin/types/recipe/fields/body/picture';
  return { app, store, pick, route, site, cookie };
}

test('a picture picked for formatted text is held and its id answered as JSON', async (t) => {
  const { store, pick, route } = await serve(t);
  const res = await pick(route, PICTURE);
  assert.equal(res.statusCode, 201);
  assert.equal(String(res.headers['content-type']).startsWith('application/json'), true);
  const { id } = res.json() as { id: string };
  const info = store.pictureInfo(id);
  assert.ok(info, 'the picture is held');
  assert.equal(info.type, 'recipe');
  assert.equal(info.field, 'body');
  assert.equal(info.entry, null, 'held, not yet in an entry');
});

test('a picture for a field that is not formatted text is refused, and nothing is held', async (t) => {
  const { store, pick } = await serve(t);
  const res = await pick('/admin/types/recipe/fields/title/picture', PICTURE);
  assert.equal(res.statusCode, 422);
  assert.match((res.json() as { error: string }).error, /"Title" isn't formatted text/);
  assert.equal(store.pictureInfo('anything'), undefined);
});

test('a field that does not exist, or was removed, is refused as JSON', async (t) => {
  const { store, pick } = await serve(t);
  const unknown = await pick('/admin/types/recipe/fields/nope/picture', PICTURE);
  assert.equal(unknown.statusCode, 404);
  assert.match((unknown.json() as { error: string }).error, /no such field/);
  assert.ok(changeType(store, 'recipe', { version: 1, label: 'Recipe', fields: [{ ...title, from: 'title' }] }).ok);
  const removed = await pick('/admin/types/recipe/fields/body/picture', PICTURE);
  assert.equal(removed.statusCode, 404);
  assert.match((removed.json() as { error: string }).error, /no such field/);
  const nowhere = await pick('/admin/types/nothing/fields/body/picture', PICTURE);
  assert.equal(nowhere.statusCode, 404);
});

test('a form with no picture, or something that is not a picture, is refused as JSON and nothing is held', async (t) => {
  const { store, app, route, cookie, site } = await serve(t);
  const empty = new FormData();
  empty.append('file_body', new File([], ''));
  const made = new Response(empty);
  const none = await app.inject({
    method: 'POST',
    url: route,
    headers: { ...site, cookie, 'content-type': made.headers.get('content-type')! },
    payload: Buffer.from(await made.arrayBuffer()),
  });
  assert.equal(none.statusCode, 400);
  assert.match((none.json() as { error: string }).error, /No picture came/);

  const pick = (await serve(t)).pick;
  const notPicture = await pick(route, Buffer.from('not one'));
  assert.equal(notPicture.statusCode, 422);
  assert.match((notPicture.json() as { error: string }).error, /couldn't read that file as a picture/);
  assert.equal(store.pictureInfo('anything'), undefined);
});

test('a picture over 25 MB is refused as JSON, before it is read', async (t) => {
  const { pick, route } = await serve(t);
  const res = await pick(route, Buffer.alloc(26 * 1024 * 1024));
  assert.equal(res.statusCode, 413);
  assert.match((res.json() as { error: string }).error, /takes up to 25 MB/);
});

test('a body that is not a form is refused as JSON', async (t) => {
  const { app, route, cookie, site } = await serve(t);
  const res = await app.inject({
    method: 'POST',
    url: route,
    headers: { ...site, cookie, 'content-type': 'application/json' },
    payload: '{"file":"x"}',
  });
  assert.ok(res.statusCode >= 400);
  assert.ok(String(res.headers['content-type']).startsWith('application/json'));
  assert.equal(typeof (res.json() as { error: unknown }).error, 'string');
});

test('logged out, a picture is refused as JSON and nothing is held', async (t) => {
  const { store, pick, route } = await serve(t);
  const res = await pick(route, PICTURE, { cookie: null });
  assert.equal(res.statusCode, 401);
  assert.ok(String(res.headers['content-type']).startsWith('application/json'));
  assert.match((res.json() as { error: string }).error, /logged out/);
  assert.equal(store.pictureInfo('anything'), undefined);
});

test('from another site, a picture is refused as JSON and nothing is held', async (t) => {
  const { store, pick, route } = await serve(t);
  const res = await pick(route, PICTURE, { origin: 'http://elsewhere.example' });
  assert.equal(res.statusCode, 403);
  assert.ok(String(res.headers['content-type']).startsWith('application/json'));
  assert.equal(store.pictureInfo('anything'), undefined);
});

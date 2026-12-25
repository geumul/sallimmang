// A script puts a picture in (#173): the file first, held like one picked on a form, and then the entry that has it.

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { connect } from 'node:net';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { buildApp } from '../src/app.ts';
import { shrink } from '../src/shrink.ts';
import { openStore } from '../src/store.ts';
import { issueToken } from '../src/tokens.ts';
import { changeType, createType } from '../src/types.ts';

const photo = (width = 40) => sharp({ create: { width, height: 30, channels: 3, background: { r: 200, g: 40, b: 40 } } }).jpeg().toBuffer();
const PHOTO = await photo();
const URL = '/api/types/recipe/fields/photo/pictures';
type Sent = { id: string; url: string; width: number; height: number };

async function serve(t: TestContext) {
  const store = openStore(join(mkdtempSync(join(tmpdir(), 'sallimmang-upload-')), 'data.sqlite'));
  const title = { label: 'Title', kind: 'text', required: true };
  const fields = [title, { label: 'Photo', kind: 'picture', required: false }, { label: 'Body', kind: 'rich_text', required: false }];
  assert.ok(createType(store, { label: 'Recipe', fields }).ok);
  assert.ok(createType(store, { label: 'Person', fields: [title] }).ok);
  const app = buildApp({ store, password: 'pw' });
  t.after(async () => {
    await app.close();
    store.close();
  });
  const writes = issueToken(store, { name: 'import', access: 'read+write', types: ['recipe'] }).secret;
  const call = async (method: 'GET' | 'POST' | 'PATCH', url: string, body?: unknown, { secret = writes, type = 'image/jpeg' } = {}) => {
    const file = Buffer.isBuffer(body);
    const headers: Record<string, string> = { authorization: `Bearer ${secret}` };
    if (body !== undefined) headers['content-type'] = file ? type : 'application/json';
    const res = await app.inject({ method, url, headers, payload: body === undefined ? undefined : file ? body : JSON.stringify(body) });
    const json = String(res.headers['content-type']).includes('json') ? res.json() : undefined;
    return { status: res.statusCode, body: json, says: json?.error?.message as string, code: json?.error?.code, headers: res.headers };
  };
  const upload = async (url = URL): Promise<Sent> => {
    const done = await call('POST', url, PHOTO);
    assert.equal(done.status, 201, done.says);
    return done.body;
  };
  return { store, app, call, upload, writes };
}

test('a script uploads a picture, puts it on a new entry, and changes it for another', async (t) => {
  const { call, upload } = await serve(t);
  const first = await upload();
  assert.deepEqual({ ...first, id: '' }, { id: '', url: `/pictures/${first.id}`, width: 40, height: 30 });
  assert.equal((await call('GET', first.url)).status, 404);

  const made = await call('POST', '/api/types/recipe/entries', { data: { title: 'Dal', photo: { url: first.url, description: 'A bowl' } } });
  assert.equal(made.status, 201);
  assert.deepEqual(made.body.data.photo, { url: first.url, description: 'A bowl', width: 40, height: 30 });
  assert.equal((await call('GET', first.url)).status, 200);

  const second = await upload();
  const url = `/api/types/recipe/entries/${made.body.id}`;
  const changed = await call('PATCH', url, { version: 1, data: { photo: { url: second.url, description: 'Another', width: 40, height: 30 } } });
  assert.equal(changed.body.data.photo.url, second.url);
  assert.equal((await call('GET', first.url)).status, 404);
  // Back as it was read keeps it.
  assert.equal((await call('PATCH', url, { version: 2, data: { photo: changed.body.data.photo } })).body.version, 2);
});

test('in formatted text it goes by its id, and the page has it', async (t) => {
  const { call, upload } = await serve(t);
  const { id, url } = await upload('/api/types/recipe/fields/body/pictures');
  const made = await call('POST', '/api/types/recipe/entries', { data: { title: 'Dal', body: `Soak it.\n\n![A bowl](picture:${id}) Dal.` } });
  assert.match(made.body.html.body, new RegExp(`<img src="[^"]*${url}" alt="A bowl" width="40" height="30"`));
  assert.equal((await call('GET', url)).status, 200);
});

test('a picture is for the field it was uploaded for, and for one entry', async (t) => {
  const { store, call, upload } = await serve(t);
  const add = (photo: unknown) => call('POST', '/api/types/recipe/entries', { data: { title: 'Dal', photo } });
  const one = await upload();
  const inText = await upload('/api/types/recipe/fields/body/pictures');
  assert.equal((await add({ url: one.url, description: '' })).status, 201);
  for (const photo of [
    { url: one.url, description: '' },
    { url: inText.url, description: '' },
    { url: '/pictures/nope', description: '' },
    { url: (await upload()).url },
    { id: (await upload()).id, description: '' },
    { url: (await upload()).url, description: '', width: 41 },
    'https://example.com/a.jpg',
    7,
  ]) {
    const no = await add(photo);
    assert.equal(no.status, 422, JSON.stringify(photo));
    assert.match(no.body.error.fields[0].message, /^"Photo" is a picture\. For a new one, upload the file to …\/fields\/photo\/pictures first/);
  }
  assert.equal(store.listEntries('recipe', { limit: 10 }).entries.length, 1);
});

test('what is no picture, has no place for one, or comes from who may not, is refused', async (t) => {
  const { store, call, writes } = await serve(t);
  const says = async (url: string, body?: unknown, type?: string, secret = writes) => {
    const { status, says } = await call('POST', url, body, { secret, ...(type && { type }) });
    return `${status} ${says}`;
  };
  assert.equal(await says(URL, Buffer.from('hello')), "422 This can't be read as a picture. Send a JPEG, PNG or WebP, the file itself as the body.");
  assert.equal(await says(URL, PHOTO.subarray(0, 200)), "422 This can't be read as a picture. Send a JPEG, PNG or WebP, the file itself as the body.");
  assert.equal(await says(URL, { photo: 'x' }), '422 Send the file itself as the body, not in a form or in JSON.');
  assert.equal(await says(URL, Buffer.from('--x'), 'multipart/form-data; boundary=x'), '422 Send the file itself as the body, not in a form or in JSON.');
  assert.equal(await says(URL), '400 There is no picture in this. Send the file itself as the body.');
  assert.equal(await says(URL, Buffer.alloc(25 * 1024 * 1024 + 1)), '413 A picture can be 25 MB at most. Make it smaller first.');
  assert.equal(await says(`${URL}?dry_run=true`, PHOTO), '400 Not saved: there is no "?dry_run=" here. Take it out of the address.');
  assert.equal(await says('/api/types/recipe/fields/nope/pictures', PHOTO), '404 There is no field "nope" that takes a picture. Check the spelling. The ones that do: photo, body.');
  assert.equal(await says('/api/types/recipe/fields/title/pictures', PHOTO), '422 "Title" doesn\'t take pictures. The ones that do: photo, body.');
  assert.match(await says('/api/types/person/fields/title/pictures', PHOTO), /^403 This token can't open "person"/);
  const reads = issueToken(store, { name: 'site', access: 'read', types: 'every' }).secret;
  assert.match(await says(URL, PHOTO, undefined, reads), /^403 This token can only read/);
  // curl sends a file as if it were a form.
  assert.equal((await call('POST', URL, PHOTO, { type: 'application/x-www-form-urlencoded' })).status, 201);

  const type = store.getType('recipe')!;
  assert.ok(changeType(store, 'recipe', { label: 'Recipe', version: type.version, fields: [{ label: 'Title', kind: 'text', required: true, from: 'title' }] }).ok);
  assert.match(await says(URL, PHOTO), /^404 There is no field "photo" that takes a picture/);
  // JSON is still all that's taken anywhere else.
  assert.equal(await says('/api/types/recipe/entries', PHOTO), '400 Send the body as JSON, with the header Content-Type: application/json.');
});

test('two at once, the third is told to wait, and one that hangs up gives its place back', async (t) => {
  const { app, call, writes } = await serve(t);
  await app.listen({ port: 0, host: '127.0.0.1' });
  const { port } = app.server.address() as AddressInfo;
  // Says it's sending a picture, and sends only the start of it.
  const hold = async () => {
    const socket = connect(port, '127.0.0.1');
    await once(socket, 'connect');
    const come = once(app.server, 'request');
    socket.write(`POST ${URL} HTTP/1.1\r\nHost: x\r\nAuthorization: Bearer ${writes}\r\nContent-Type: image/jpeg\r\nContent-Length: 5000\r\n\r\nabc`);
    t.after(() => void socket.destroy());
    await come;
    // The token is looked at first, in the same turn.
    await new Promise((resolve) => setImmediate(resolve));
    return socket;
  };
  const until = async (status: number) => {
    for (let i = 0; ; i++) {
      const done = await call('POST', URL, PHOTO);
      if (done.status === status) return done;
      assert.ok(i < 200, `still ${done.status}`);
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
  };
  const sockets = [await hold(), await hold()];
  const no = await call('POST', URL, PHOTO);
  assert.equal(no.status, 429);
  assert.equal(no.says, 'Two pictures are being taken in already. Send one at a time, and wait for the answer before the next.');
  assert.equal(no.code, 'busy');
  assert.equal(no.headers['retry-after'], '1');
  sockets[0]!.destroy();
  await until(201);
  sockets[1]!.destroy();
  // None is lost on the way: as many go in after each other as anybody likes.
  for (let i = 0; i < 5; i++) assert.equal((await call('POST', URL, PHOTO)).status, 201);
  const [one, two, three] = await Promise.all([1, 2, 3].map(() => call('POST', URL, PHOTO)));
  assert.deepEqual([one!.status, two!.status, three!.status].sort(), [201, 201, 429]);
});

test('what a person picked goes before everything that waits from scripts', async () => {
  const done: string[] = [];
  const big = await photo(1500);
  const scripts = [1, 2, 3].map((n) => shrink(big, 'script').then(() => done.push(`script ${n}`)));
  await Promise.all([...scripts, shrink(big).then(() => done.push('person'))]);
  assert.deepEqual(done, ['script 1', 'person', 'script 2', 'script 3']);
});

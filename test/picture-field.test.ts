// A picture field as somebody meets it: on the type, the entry form, deleted and earlier saves, and the API (#120).

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import sharp from 'sharp';
import { buildApp } from '../src/app.ts';
import { createEntry } from '../src/entries.ts';
import { openStore } from '../src/store.ts';
import { issueToken } from '../src/tokens.ts';
import { readTypeFile, writeTypeFile } from '../src/type-file.ts';
import { changeType, createType, type FieldChange } from '../src/types.ts';

const HOST = 'localhost:3000';
const title: FieldChange = { label: 'Title', kind: 'text', required: true };
const photo: FieldChange = { label: 'Photo', kind: 'picture', required: false };

const flat = (red: number) => sharp({ create: { width: 40, height: 30, channels: 3, background: { r: red, g: 40, b: 40 } } }).jpeg().toBuffer();
const RED = await flat(200);
const DARK = await flat(20);

async function serve(t: TestContext) {
  const path = join(mkdtempSync(join(tmpdir(), 'sallimmang-picture-field-')), 'data.sqlite');
  const store = openStore(path);
  assert.ok(createType(store, { label: 'Recipe', fields: [title, photo] }).ok);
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
  const get = (url: string) => app.inject({ method: 'GET', url, headers: { host: HOST, cookie } });

  // As a browser sends the form: every box, and a file box with nothing picked in it too.
  async function send(url: string, boxes: Record<string, string>, files: Record<string, Buffer> = {}) {
    const form = new FormData();
    for (const [name, value] of Object.entries(boxes)) form.append(name, value);
    if (!files.file_photo) form.append('file_photo', new File([], ''));
    for (const [name, bytes] of Object.entries(files)) form.append(name, new File([new Uint8Array(bytes)], 'photo.jpg'));
    const made = new Response(form);
    return app.inject({
      method: 'POST',
      url,
      headers: { ...site, cookie, 'content-type': made.headers.get('content-type')! },
      payload: Buffer.from(await made.arrayBuffer()),
    });
  }
  const press = (url: string, boxes: Record<string, string>) =>
    app.inject({
      method: 'POST',
      url,
      headers: { ...site, cookie, 'content-type': 'application/x-www-form-urlencoded' },
      payload: new URLSearchParams(boxes).toString(),
    });

  const secret = issueToken(store, { name: 'script', access: 'read+write', types: 'every' }).secret;
  async function api(method: 'GET' | 'POST' | 'PATCH', url: string, body?: object) {
    const res = await app.inject({
      method,
      url: `/api${url}`,
      headers: { authorization: `Bearer ${secret}`, ...(body && { 'content-type': 'application/json' }) },
      payload: body && JSON.stringify(body),
    });
    return { status: res.statusCode, body: res.json() };
  }

  const list = '/admin/types/recipe/entries';
  const entries = () => store.listEntries('recipe', { order: 'created' }).entries.reverse();
  const only = () => {
    assert.equal(entries().length, 1);
    return entries()[0]!;
  };
  const held = (entry = only()) => entry.data.photo as { id: string; description: string } | null;
  const raw = (sql: string) => {
    const db = new DatabaseSync(path);
    try {
      return db.prepare(sql).all();
    } finally {
      db.close();
    }
  };
  const pictures = () => raw('SELECT id FROM picture').length;
  const NEW = '3f2b8c1a-9d4e-4b7a-8c11-2e5f6a7b8c9d';
  const blank = { id: NEW, f_title: 'Dal', f_photo: '', d_photo: '' };
  // An entry with the red picture, added through the form.
  async function added(description = 'A bowl') {
    assert.equal((await send(list, { ...blank, d_photo: description }, { file_photo: RED })).statusCode, 303);
    const entry = entries().at(-1)!;
    const url = `${list}/${entry.id}`;
    const boxes = { version: '1', f_title: 'Dal', f_photo: held(entry)!.id, d_photo: description };
    return { entry, url, boxes, id: held(entry)!.id };
  }
  return { store, app, cookie, get, send, press, api, list, entries, only, held, pictures, blank, added };
}

// The boxes the page would send back.
const valueOf = (page: string, name: string) => new RegExp(`name="${name}"(?: type="text")? value="([^"]*)"`).exec(page)?.[1];
const images = (page: string) => [...page.matchAll(/<img class="shot" src="\/admin\/pictures\/([^"]+)"/g)].map((m) => m[1]!);

test('a picture picked on the form is saved, shown, and answers at its address', async (t) => {
  const { get, list, added, held, only, app, cookie } = await serve(t);
  const form = await get(`${list}/new?id=3f2b8c1a-9d4e-4b7a-8c11-2e5f6a7b8c9d`);
  assert.match(form.body, /<form method="post"[^>]* enctype="multipart\/form-data">/);
  assert.match(form.body, /<input id="field-1" name="file_photo" type="file" accept="image\/jpeg,image\/png,image\/webp"/);
  assert.match(form.body, /The original isn&#39;t kept, so hold on to yours\./);
  assert.match(String(form.headers['content-security-policy']), /img-src 'self'/);

  const { url, id } = await added();
  assert.deepEqual(held(only()), { id, description: 'A bowl' });
  const page = (await get(url)).body;
  assert.deepEqual(images(page), [id]);
  assert.equal(valueOf(page, 'f_photo'), id);
  assert.equal(valueOf(page, 'd_photo'), 'A bowl');
  assert.match(page, /Remove this picture/);
  assert.doesNotMatch(page, /Picked, not saved yet/);
  for (const address of [`/pictures/${id}`, `/admin/pictures/${id}`]) {
    const picture = await app.inject({ method: 'GET', url: address, headers: { cookie } });
    assert.equal(picture.statusCode, 200, address);
    assert.equal(picture.headers['content-type'], 'image/jpeg');
  }
  assert.equal((await app.inject({ method: 'GET', url: `/admin/pictures/${id}` })).statusCode, 303, 'the admin one asks who you are');
});

test('Add pressed twice saves one entry with one picture', async (t) => {
  const { send, list, blank, entries, pictures } = await serve(t);
  const twice = await Promise.all([send(list, blank, { file_photo: RED }), send(list, blank, { file_photo: RED })]);
  assert.deepEqual(twice.map((res) => res.statusCode), [303, 303]);
  assert.equal(entries().length, 1);
  assert.equal(pictures(), 1);
});

test('Add again after Back, with something changed, gives the second entry a picture of its own', async (t) => {
  const { send, list, blank, added, entries, held } = await serve(t);
  const { id } = await added('');
  // It's asked about first (#379), and the picture is still on the page that asks.
  const asked = await send(list, { ...blank, f_title: 'Stew', f_photo: id });
  assert.equal(asked.statusCode, 422);
  assert.equal(entries().length, 1);
  assert.equal((await send(list, { ...blank, f_title: 'Stew', f_photo: valueOf(asked.body, 'f_photo')!, second: valueOf(asked.body, 'second')! })).statusCode, 303);
  const ids = entries().map((entry) => held(entry)!.id);
  assert.equal(ids.length, 2);
  assert.equal(ids[0], id);
  assert.notEqual(ids[1], id);
});

test('a refused form holds the picture, so nobody picks twice', async (t) => {
  const { send, get, list, blank, only, held, app } = await serve(t);
  const refused = await send(list, { ...blank, f_title: '', d_photo: 'A bowl' }, { file_photo: RED });
  assert.equal(refused.statusCode, 422);
  const id = valueOf(refused.body, 'f_photo')!;
  assert.deepEqual(images(refused.body), [id]);
  assert.match(refused.body, /Picked, not saved yet\./);
  assert.equal(valueOf(refused.body, 'd_photo'), 'A bowl');
  assert.equal((await app.inject({ method: 'GET', url: `/pictures/${id}` })).statusCode, 404);
  assert.equal((await get(`/admin/pictures/${id}`)).statusCode, 200);

  assert.equal((await send(list, { ...blank, f_photo: id, d_photo: 'A bowl' })).statusCode, 303);
  assert.equal(held(only())!.id, id);
});

test('saving with nothing changed keeps the picture and makes no earlier save', async (t) => {
  const { send, added, store, only, held } = await serve(t);
  const { url, boxes, id, entry } = await added();
  assert.equal((await send(url, boxes)).statusCode, 303);
  assert.equal(held(only())!.id, id);
  assert.equal(store.listSaves('recipe', entry.id).length, 0);
});

test('a picture removed or replaced is in the earlier saves, and can be put back', async (t) => {
  const { send, press, get, added, only, held, app } = await serve(t);
  const { url, boxes, id, entry } = await added();
  assert.equal((await send(url, { ...boxes, r_photo: 'on' })).statusCode, 303);
  assert.equal(held(only()), null);
  assert.equal((await app.inject({ method: 'GET', url: `/pictures/${id}` })).statusCode, 404);

  const saves = `${url}/saves`;
  assert.match((await get(saves)).body, /Photo: a picture/);
  assert.deepEqual(images((await get(`${saves}/1`)).body), [id]);
  assert.equal((await press(`${saves}/1`, { version: '2' })).statusCode, 303);
  assert.equal(held(only())!.id, id);
  assert.equal((await app.inject({ method: 'GET', url: `/pictures/${id}` })).statusCode, 200);

  // A new file wins over a tick on Remove.
  assert.equal((await send(url, { ...boxes, version: '3', r_photo: 'on' }, { file_photo: DARK })).statusCode, 303);
  const next = held(only())!.id;
  assert.notEqual(next, id);
  const list = (await get(saves)).body;
  assert.match(list, /Photo: another picture/);
  assert.doesNotMatch(list, /&quot;id&quot;/);
  assert.deepEqual(images((await get(`${saves}/3`)).body), [id, next]);
  assert.equal(entry.id, only().id);
});

test('a description with line breaks, which a script can write, survives a save from the form', async (t) => {
  const { api, send, get, added, only, held } = await serve(t);
  const { url, id, entry } = await added('');
  const data = { photo: { url: `/pictures/${id}`, description: 'A bowl.\r\nTwo spoons.' } };
  assert.equal((await api('PATCH', `/types/recipe/entries/${entry.id}`, { version: 1, data })).status, 200);
  assert.match((await get(url)).body, /<textarea id="field-1-about" name="d_photo"[^>]*>\nA bowl\.\nTwo spoons\.<\/textarea>/);
  const boxes = { version: '2', f_title: 'Stew', f_photo: id, d_photo: 'A bowl.\r\nTwo spoons.' };
  assert.equal((await send(url, boxes)).statusCode, 303);
  assert.equal(held(only())!.description, 'A bowl.\r\nTwo spoons.');
});

test('a file that can\'t be taken saves nothing and leaves the picture there', async (t) => {
  const { send, added, only, held } = await serve(t);
  const { url, boxes, id } = await added();
  const refused = await send(url, { ...boxes, f_title: 'Stew' }, { file_photo: Buffer.from('not one') });
  assert.equal(refused.statusCode, 422);
  assert.match(refused.body, /&quot;Photo&quot; couldn&#39;t read that file as a picture/);
  assert.equal(valueOf(refused.body, 'f_photo'), id);
  assert.equal(valueOf(refused.body, 'f_title'), 'Stew');
  assert.equal(only().data.title, 'Dal');
  assert.equal(held(only())!.id, id);
});

test('a held picture that was dropped is said, and the one on the entry stays', async (t) => {
  const { send, added, only, held } = await serve(t);
  const { url, boxes, id } = await added();
  const refused = await send(url, { ...boxes, f_photo: 'dropped-by-now' });
  assert.equal(refused.statusCode, 422);
  assert.match(refused.body, /was only held for a day\. Pick it again\./);
  assert.equal(valueOf(refused.body, 'f_photo'), id);
  assert.equal((await send(url, { ...boxes, f_photo: valueOf(refused.body, 'f_photo')! })).statusCode, 303);
  assert.equal(held(only())!.id, id);
});

test('somebody saved first: the picked picture stays in the form, and theirs is shown', async (t) => {
  const { send, added, only, held } = await serve(t);
  const { url, boxes } = await added();
  assert.equal((await send(url, boxes, { file_photo: DARK })).statusCode, 303);
  const theirs = held(only())!.id;
  const stale = await send(url, { ...boxes, f_title: 'Stew' }, { file_photo: await flat(90) });
  assert.equal(stale.statusCode, 422);
  assert.match(stale.body, /Someone saved this entry after you opened it/);
  const mine = valueOf(stale.body, 'f_photo')!;
  assert.deepEqual(images(stale.body), [theirs, mine]);
  assert.equal(held(only())!.id, theirs);
});

test('deleted while somebody was editing: Add entry saves it with a copy of the picture', async (t) => {
  const { send, press, added, store, list, only, held, app } = await serve(t);
  const { url, boxes, id, entry } = await added();
  assert.equal((await press(`${url}/delete`, { version: '1' })).statusCode, 303);
  const gone = await send(url, boxes);
  assert.equal(gone.statusCode, 422);
  assert.deepEqual(images(gone.body), [id]);
  const newId = /name="id" value="([^"]+)"/.exec(gone.body)![1]!;
  assert.equal((await send(list, { id: newId, f_title: 'Dal', f_photo: id, d_photo: 'A bowl' })).statusCode, 303);
  const copy = held(only())!.id;
  assert.notEqual(copy, id);
  assert.equal((await app.inject({ method: 'GET', url: `/pictures/${copy}` })).statusCode, 200);
  // The deleted one still has its own.
  assert.equal((store.getDeleted('recipe', entry.id)!.entry.data.photo as { id: string }).id, id);
});

test('deleted while somebody was editing: Add pressed twice still saves one entry', async (t) => {
  const { send, press, added, list, entries, pictures } = await serve(t);
  const { url, boxes, id } = await added();
  await press(`${url}/delete`, { version: '1' });
  // The page both presses came from still has the deleted entry's picture, which the first one copies.
  const again = { id: '4f2b8c1a-9d4e-4b7a-8c11-2e5f6a7b8c9d', f_title: 'Dal', f_photo: id, d_photo: 'A bowl' };
  assert.equal((await send(list, again)).statusCode, 303);
  assert.equal((await send(list, again)).statusCode, 303);
  assert.equal(entries().length, 1);
  assert.equal(pictures(), 2);
});

test('a deleted entry is shown with its picture, and brought back with it', async (t) => {
  const { press, get, added, list, app } = await serve(t);
  const { url, id, entry } = await added();
  assert.deepEqual(images((await get(`${url}/delete`)).body), [id]);
  await press(`${url}/delete`, { version: '1' });
  const deleted = `${list}/deleted/${entry.id}`;
  assert.deepEqual(images((await get(deleted)).body), [id]);
  assert.doesNotMatch((await get(`${list}/deleted`)).body, /&quot;id&quot;/);
  assert.equal((await press(deleted, { version: '1' })).statusCode, 303);
  assert.equal((await app.inject({ method: 'GET', url: `/pictures/${id}` })).statusCode, 200);
});

test('bringing back with another entry\'s picture, which only a made-up request can do, takes a copy', async (t) => {
  const { press, send, added, list, entries, held, blank } = await serve(t);
  const { url, entry } = await added();
  await press(`${url}/delete`, { version: '1' });
  assert.equal((await send(list, { ...blank, id: '4f2b8c1a-9d4e-4b7a-8c11-2e5f6a7b8c9d', f_title: 'Stew' }, { file_photo: DARK })).statusCode, 303);
  const theirs = held(entries()[0]!)!.id;
  assert.equal((await send(`${list}/deleted/${entry.id}`, { version: '1', f_title: 'Dal', f_photo: theirs, d_photo: '' })).statusCode, 303);
  const back = entries().find((one) => one.id === entry.id)!;
  assert.notEqual(held(back)!.id, theirs);
});

test('a form with a picture box sent after logging out is told to go Back', async (t) => {
  const { app, list, entries } = await serve(t);
  const res = await app.inject({
    method: 'POST',
    url: list,
    headers: { host: HOST, origin: `http://${HOST}`, 'content-type': 'multipart/form-data; boundary=x' },
    payload: 'not even a form, and it is not read',
  });
  assert.equal(res.statusCode, 401);
  assert.match(res.body, /press your browser&#39;s Back button|press your browser's Back button/);
  assert.doesNotMatch(res.body, /Send again/);
  assert.equal(entries().length, 0);
});

test('a script reads a picture, sends it back, rewords it or removes it, and can do nothing else with it', async (t) => {
  const { api, added, store, held } = await serve(t);
  const { id, entry } = await added();
  const other = createEntry(store, 'recipe', { title: 'Stew' });
  assert.ok(other.ok);
  const one = `/types/recipe/entries/${entry.id}`;
  const read = (await api('GET', one)).body;
  assert.deepEqual(read.data.photo, { url: `/pictures/${id}`, description: 'A bowl', width: 40, height: 30 });
  assert.deepEqual((await api('GET', '/types/recipe/entries')).body.entries.map((e: { data: { photo: unknown } }) => e.data.photo), [null, read.data.photo]);
  assert.equal((await api('GET', '/types')).body.types[0].fields[1].kind, 'picture');

  const back = await api('PATCH', one, { version: 1, data: read.data });
  assert.equal(back.status, 200);
  assert.equal(back.body.version, 1);
  assert.equal(store.listSaves('recipe', entry.id).length, 0);
  assert.equal((await api('PATCH', one, { version: 1, data: { title: 'Dhal' } })).status, 200);
  assert.equal(held(store.getEntry('recipe', entry.id)!)!.id, id, 'left out, kept');

  const url = `/pictures/${id}`;
  const refused: [string, unknown][] = [
    [`/types/recipe/entries/${other.entry.id}`, { url, description: 'mine now' }],
    [one, { id, description: '' }],
    [one, { url }],
    [one, { url, description: 'x', width: 41 }],
    [one, { url, description: 'x', bytes: '' }],
    [one, url],
  ];
  for (const [at, value] of refused) {
    const res = await api('PATCH', at, { version: at === one ? 2 : 1, data: { photo: value } });
    assert.equal(res.status, 422, JSON.stringify(value));
    assert.equal(res.body.error.fields[0].key, 'photo');
  }
  assert.equal((await api('POST', '/types/recipe/entries', { data: { title: 'Pie', photo: { url, description: '' } } })).status, 422);

  const reworded = await api('PATCH', one, { version: 2, data: { photo: { url, description: 'Dhal, from above' } } });
  assert.deepEqual(reworded.body.data.photo, { ...read.data.photo, description: 'Dhal, from above' });
  const removed = await api('PATCH', one, { version: 3, data: { photo: null } });
  assert.equal(removed.body.data.photo, null);
});

test('a picture is no name, can be found by its description, and is an address in the CSV', async (t) => {
  const { added, get, list, press } = await serve(t);
  await added('Turmeric yellow');
  const page = (await get(`${list}?q=turmeric`)).body;
  assert.match(page, /<b>Dal<\/b>/);
  assert.doesNotMatch(page, /&quot;id&quot;|Turmeric yellow<\/p>/);
  const csv = (await get('/admin/types/recipe/export.csv')).body;
  assert.match(csv, /^\uFEFFTitle,Photo\r\nDal,http:\/\/localhost:3000\/pictures\/[\w-]{32}\r\n$/);
  // A sheet with every field, the pictures' column empty.
  const paste = await press(`${list}/paste`, { id: '3f2b8c1a-9d4e-4b7a-8c11-2e5f6a7b8c9d', text: 'Title\tPhoto\nSoup\t' });
  assert.equal(paste.statusCode, 200);
});

test('a file picked for a field that was removed meanwhile is not dropped without a word', async (t) => {
  const { send, added, store, only } = await serve(t);
  const { url, boxes } = await added();
  assert.ok(changeType(store, 'recipe', { version: 1, label: 'Recipe', fields: [{ ...title, from: 'title' }] }).ok);
  const refused = await send(url, boxes, { file_photo: DARK });
  assert.equal(refused.statusCode, 422);
  // Nothing was typed this time, so there is no text to tell anybody to copy.
  assert.match(refused.body, /&quot;Photo&quot; was removed from this type while this form was open, so your change to it can&#39;t be saved\. Press Save again to save the rest\./);
  assert.doesNotMatch(refused.body, /Copy that text|<textarea readonly/);
  assert.equal(only().version, 1);
});

test('a description typed for a picture field that was removed meanwhile can be copied', async (t) => {
  const { send, added, store } = await serve(t);
  const { url, boxes } = await added();
  assert.ok(changeType(store, 'recipe', { version: 1, label: 'Recipe', fields: [{ ...title, from: 'title' }] }).ok);
  const refused = await send(url, { ...boxes, d_photo: 'A blue bowl' });
  assert.equal(refused.statusCode, 422);
  assert.match(refused.body, /Copy that text if you want to keep it/);
  assert.match(refused.body, /<textarea readonly[^>]*>\nA blue bowl<\/textarea>/);
});

test('a picture field cannot be required, and travels in a type file that says version 6', async (t) => {
  const { store } = await serve(t);
  const required = createType(store, { label: 'Album', fields: [{ ...photo, required: true }] });
  assert.equal(required.ok, false);
  const file = writeTypeFile(store.listTypes());
  assert.equal(JSON.parse(file).sallimmang, 6);
  assert.ok(readTypeFile(file).ok);
  const older = readTypeFile(file.replace('"sallimmang": 6', '"sallimmang": 5'));
  assert.equal(older.ok, false);
});

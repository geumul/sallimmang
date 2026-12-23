import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildApp } from '../src/app.ts';
import { openStore, type FieldDef, type Store } from '../src/store.ts';
import { markOf } from '../src/marks.ts';
import { boxText } from '../src/admin-picture.ts';

// A picture box goes through the same merge as the words (#127, part 1): a picture or its description that only one of
// us changed lands, and both of us changing the box to different things is refused as stale. The picture's own mark is
// of its id, its description and its remove tick together (boxText).

const PASSWORD = 'correct horse';
const HOST = 'localhost:3000';
const ORIGIN = `http://${HOST}`;
const URL = '/admin/types/recipe/entries/';

const fields: FieldDef[] = [
  { key: 'title', label: 'Title', kind: 'text', required: true, hidden: false },
  { key: 'cook_time', label: 'Cook time', kind: 'number', required: false, hidden: false },
  { key: 'photo', label: 'Photo', kind: 'picture', required: false, hidden: false },
];

const picture = (bytes: string) => ({ mime: 'image/jpeg', width: 4, height: 3, bytes: Buffer.from(bytes) });

async function setUp(t: TestContext) {
  const store: Store = openStore(join(mkdtempSync(join(tmpdir(), 'sallimmang-merge-pictures-')), 'data.sqlite'));
  store.createType({ key: 'recipe', label: 'Recipe', fields });
  const app = buildApp({ store, password: PASSWORD, wrongGuessDelayMs: 0 });
  await app.ready();
  t.after(async () => {
    await app.close();
    store.close();
  });

  let cookie = '';
  const send = (method: 'GET' | 'POST', url: string, form?: Record<string, string>) => {
    const headers: Record<string, string> = { host: HOST, origin: ORIGIN, cookie };
    let payload: string | undefined;
    if (form) {
      headers['content-type'] = 'application/x-www-form-urlencoded';
      payload = new URLSearchParams(form).toString();
    }
    return app.inject({ method, url, headers, payload });
  };
  const login = await app.inject({
    method: 'POST',
    url: '/admin/login',
    headers: { host: HOST, origin: ORIGIN, 'content-type': 'application/x-www-form-urlencoded' },
    payload: new URLSearchParams({ password: PASSWORD }).toString(),
  });
  const set = login.headers['set-cookie'];
  cookie = ((Array.isArray(set) ? set[0] : set) ?? '').split(';')[0] ?? '';
  return { store, send };
}

type Send = Awaited<ReturnType<typeof setUp>>['send'];

// The form as a browser opened it: its version and its marks.
async function opened(send: Send, id: string) {
  const res = await send('GET', `${URL}${id}`);
  assert.equal(res.statusCode, 200);
  const marks = new Map([...res.body.matchAll(/name="m_(\w+)" value="([^"]+)"/g)].map((m) => [m[1]!, m[2]!]));
  const version = /name="version" value="(\d+)"/.exec(res.body)![1]!;
  return { version, marks };
}

// What the form sends: the words, and the picture box as it stands (`photo`: its id, `about`: its description, `remove`).
function formFor(
  form: { version: string; marks: Map<string, string> },
  boxes: { title: string; cook_time: string; photo: string; about: string; remove?: boolean },
): Record<string, string> {
  const sent: Record<string, string> = {
    version: form.version,
    f_title: boxes.title,
    f_cook_time: boxes.cook_time,
    f_photo: boxes.photo,
    d_photo: boxes.about,
  };
  if (boxes.remove) sent['r_photo'] = 'on';
  for (const [key, mark] of form.marks) sent[`m_${key}`] = mark;
  return sent;
}

test('their price and my words: both land', async (t) => {
  const { store, send } = await setUp(t);
  const { id } = store.createEntry('recipe', { title: 'Monza', cook_time: 5 });
  const form = await opened(send, id);

  store.updateEntry('recipe', id, 1, { title: 'Monza', cook_time: 9 });
  const res = await send('POST', `${URL}${id}`, formFor(form, { title: 'Monza Dhal', cook_time: '5', photo: '', about: '' }));

  assert.equal(res.statusCode, 303);
  assert.equal(store.getEntry('recipe', id)!.data['title'], 'Monza Dhal');
  assert.equal(store.getEntry('recipe', id)!.data['cook_time'], 9);
});

test('their photo and my title: both land, their photo stays', async (t) => {
  const { store, send } = await setUp(t);
  const old = store.holdPicture('recipe', 'photo', picture('old'));
  const theirs = store.holdPicture('recipe', 'photo', picture('theirs'));
  const { id } = store.createEntry('recipe', { title: 'Monza', photo: { id: old, description: 'Plate' } });
  const form = await opened(send, id);

  store.updateEntry('recipe', id, 1, { title: 'Monza', photo: { id: theirs, description: 'Plate' } });
  const res = await send('POST', `${URL}${id}`, formFor(form, { title: 'Monza Dhal', cook_time: '', photo: old, about: 'Plate' }));

  assert.equal(res.statusCode, 303);
  const saved = store.getEntry('recipe', id)!;
  assert.equal(saved.data['title'], 'Monza Dhal');
  assert.deepEqual(saved.data['photo'], { id: theirs, description: 'Plate' });
});

test('their photo and my words about it: refused as stale, nothing saved', async (t) => {
  const { store, send } = await setUp(t);
  const old = store.holdPicture('recipe', 'photo', picture('old'));
  const theirs = store.holdPicture('recipe', 'photo', picture('theirs'));
  const { id } = store.createEntry('recipe', { title: 'Monza', photo: { id: old, description: 'Plate' } });
  const form = await opened(send, id);

  store.updateEntry('recipe', id, 1, { title: 'Monza', photo: { id: theirs, description: 'Plate' } });
  const res = await send('POST', `${URL}${id}`, formFor(form, { title: 'Monza Dhal', cook_time: '', photo: old, about: 'Dal in a bowl' }));

  assert.equal(res.statusCode, 422);
  const kept = store.getEntry('recipe', id)!;
  assert.equal(kept.version, 2);
  assert.deepEqual(kept.data['photo'], { id: theirs, description: 'Plate' });
  assert.equal(kept.data['title'], 'Monza', 'my title is not saved either');
});

test('I remove the photo and they remove it too: the same change, nothing refused', async (t) => {
  const { store, send } = await setUp(t);
  const old = store.holdPicture('recipe', 'photo', picture('old'));
  const { id } = store.createEntry('recipe', { title: 'Monza', photo: { id: old, description: 'Plate' } });
  const form = await opened(send, id);

  store.updateEntry('recipe', id, 1, { title: 'Monza', photo: null });
  const res = await send('POST', `${URL}${id}`, formFor(form, { title: 'Monza', cook_time: '', photo: old, about: 'Plate', remove: true }));

  assert.equal(res.statusCode, 303);
  assert.equal(store.getEntry('recipe', id)!.data['photo'], null);
});

test('I remove the photo and they change the price: both land', async (t) => {
  const { store, send } = await setUp(t);
  const old = store.holdPicture('recipe', 'photo', picture('old'));
  const { id } = store.createEntry('recipe', { title: 'Monza', cook_time: 5, photo: { id: old, description: 'Plate' } });
  const form = await opened(send, id);

  store.updateEntry('recipe', id, 1, { title: 'Monza', cook_time: 9, photo: { id: old, description: 'Plate' } });
  const res = await send('POST', `${URL}${id}`, formFor(form, { title: 'Monza', cook_time: '5', photo: old, about: 'Plate', remove: true }));

  assert.equal(res.statusCode, 303);
  const saved = store.getEntry('recipe', id)!;
  assert.equal(saved.data['photo'], null);
  assert.equal(saved.data['cook_time'], 9);
});

test('they remove the photo and I change the title: both land, the photo stays removed', async (t) => {
  const { store, send } = await setUp(t);
  const old = store.holdPicture('recipe', 'photo', picture('old'));
  const { id } = store.createEntry('recipe', { title: 'Monza', photo: { id: old, description: 'Plate' } });
  const form = await opened(send, id);

  store.updateEntry('recipe', id, 1, { title: 'Monza', photo: null });
  const res = await send('POST', `${URL}${id}`, formFor(form, { title: 'Monza Dhal', cook_time: '', photo: old, about: 'Plate' }));

  assert.equal(res.statusCode, 303);
  const saved = store.getEntry('recipe', id)!;
  assert.equal(saved.data['title'], 'Monza Dhal');
  assert.equal(saved.data['photo'], null);
});

test('a new photo of mine and their title: both land', async (t) => {
  const { store, send } = await setUp(t);
  const old = store.holdPicture('recipe', 'photo', picture('old'));
  const mine = store.holdPicture('recipe', 'photo', picture('mine'));
  const { id } = store.createEntry('recipe', { title: 'Monza', photo: { id: old, description: 'Plate' } });
  const form = await opened(send, id);

  store.updateEntry('recipe', id, 1, { title: 'Daal', photo: { id: old, description: 'Plate' } });
  const res = await send('POST', `${URL}${id}`, formFor(form, { title: 'Monza', cook_time: '', photo: mine, about: '' }));

  assert.equal(res.statusCode, 303);
  const saved = store.getEntry('recipe', id)!;
  assert.equal(saved.data['title'], 'Daal');
  assert.deepEqual(saved.data['photo'], { id: mine, description: '' });
  assert.equal(store.pictureInfo(mine)?.entry, id, 'my new photo belongs to this entry');
});

test('the picture mark is of the id, the description and the remove tick together', () => {
  assert.equal(markOf(boxText({ id: 'a', description: 'x' })), markOf(boxText({ id: 'a', description: 'x' })));
  assert.notEqual(markOf(boxText({ id: 'a', description: 'x' })), markOf(boxText({ id: 'a', description: 'y' })));
  assert.notEqual(markOf(boxText({ id: 'a', description: 'x' })), markOf(boxText({ id: 'a', description: 'x', remove: true })));
});

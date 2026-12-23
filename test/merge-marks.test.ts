import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildApp } from '../src/app.ts';
import { openStore, type FieldDef, type Store } from '../src/store.ts';
import { markOf } from '../src/marks.ts';

// A plain Save from a form opened on an older version merges by marks (#127): a field only one person changed is
// saved, and a field both changed to different things is refused as stale.

const PASSWORD = 'correct horse';
const HOST = 'localhost:3000';
const ORIGIN = `http://${HOST}`;
const URL = '/admin/types/recipe/entries/';

const fields: FieldDef[] = [
  { key: 'title', label: 'Title', kind: 'text', required: true, hidden: false },
  { key: 'steps', label: 'Steps', kind: 'long_text', required: false, hidden: false },
  { key: 'cook_time', label: 'Cook time', kind: 'number', required: false, hidden: false },
];

async function setUp(t: TestContext) {
  const store: Store = openStore(join(mkdtempSync(join(tmpdir(), 'sallimmang-merge-')), 'data.sqlite'));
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

// The form as a browser opened it: its version, its marks, and what each box says.
type Send = Awaited<ReturnType<typeof setUp>>['send'];

async function opened(send: Send, id: string) {
  const res = await send('GET', `${URL}${id}`);
  assert.equal(res.statusCode, 200);
  const marks = new Map([...res.body.matchAll(/name="m_(\w+)" value="([^"]+)"/g)].map((m) => [m[1]!, m[2]!]));
  const version = /name="version" value="(\d+)"/.exec(res.body)![1]!;
  return { version, marks };
}

// What the form sends for every box it showed, with the marks it was opened on.
function formFor(version: string, marks: Map<string, string>, boxes: Record<string, string>): Record<string, string> {
  const form: Record<string, string> = { version };
  for (const key of ['title', 'steps', 'cook_time']) form[`f_${key}`] = boxes[key] ?? '';
  for (const [key, mark] of marks) form[`m_${key}`] = mark;
  return form;
}

test('a field only they changed and a field only I changed both land on my Save', async (t) => {
  const { store, send } = await setUp(t);
  const { id } = store.createEntry('recipe', { title: 'Monza', cook_time: 5 });
  const form = await opened(send, id);

  store.updateEntry('recipe', id, 1, { title: 'Monza', cook_time: 9 });
  const res = await send('POST', `${URL}${id}`, formFor(form.version, form.marks, { title: 'Monza Dhal', cook_time: '5' }));

  assert.equal(res.statusCode, 303);
  const saved = store.getEntry('recipe', id)!;
  assert.equal(saved.data['title'], 'Monza Dhal');
  assert.equal(saved.data['cook_time'], 9);
});

test('a field both of us changed, to different things, is refused as stale and nothing is saved', async (t) => {
  const { store, send } = await setUp(t);
  const { id } = store.createEntry('recipe', { title: 'Monza', cook_time: 5 });
  const form = await opened(send, id);

  store.updateEntry('recipe', id, 1, { title: 'Daal', cook_time: 5 });
  const res = await send('POST', `${URL}${id}`, formFor(form.version, form.marks, { title: 'Dhal', cook_time: '7' }));

  assert.equal(res.statusCode, 422);
  assert.match(res.body, /Daal/);
  const kept = store.getEntry('recipe', id)!;
  assert.equal(kept.data['title'], 'Daal');
  assert.equal(kept.data['cook_time'], 5, 'my change to the other field is not saved either');
});

test('both of us made the same change: nothing is refused', async (t) => {
  const { store, send } = await setUp(t);
  const { id } = store.createEntry('recipe', { title: 'Monza', cook_time: 5 });
  const form = await opened(send, id);

  store.updateEntry('recipe', id, 1, { title: 'Daal', cook_time: 5 });
  const res = await send('POST', `${URL}${id}`, formFor(form.version, form.marks, { title: 'Daal', cook_time: '5' }));

  assert.equal(res.statusCode, 303);
  assert.equal(store.getEntry('recipe', id)!.data['title'], 'Daal');
});

test('a stale save with no marks is refused, as it is today', async (t) => {
  const { store, send } = await setUp(t);
  const { id } = store.createEntry('recipe', { title: 'Monza', cook_time: 5 });
  store.updateEntry('recipe', id, 1, { title: 'Monza', cook_time: 9 });

  const res = await send('POST', `${URL}${id}`, { version: '1', f_title: 'Monza Dhal', f_steps: '', f_cook_time: '5' });

  assert.equal(res.statusCode, 422);
  assert.equal(store.getEntry('recipe', id)!.data['title'], 'Monza');
});

test('a changed box without its mark is refused as stale, not guessed at', async (t) => {
  const { store, send } = await setUp(t);
  const { id } = store.createEntry('recipe', { title: 'Monza', cook_time: 5 });
  const form = await opened(send, id);
  form.marks.delete('title');

  store.updateEntry('recipe', id, 1, { title: 'Monza', cook_time: 9 });
  const res = await send('POST', `${URL}${id}`, formFor(form.version, form.marks, { title: 'Monza Dhal', cook_time: '5' }));

  assert.equal(res.statusCode, 422);
  assert.equal(store.getEntry('recipe', id)!.data['title'], 'Monza');
});

test('a missing version is refused as stale even with marks', async (t) => {
  const { store, send } = await setUp(t);
  const { id } = store.createEntry('recipe', { title: 'Monza', cook_time: 5 });
  const form = await opened(send, id);

  const res = await send('POST', `${URL}${id}`, formFor('', form.marks, { title: 'Monza Dhal', cook_time: '5' }));

  assert.equal(res.statusCode, 422);
  assert.equal(store.getEntry('recipe', id)!.data['title'], 'Monza');
});

test('"Update the lists" hands the form back with the marks it was opened on, not new ones', async (t) => {
  const { store, send } = await setUp(t);
  const { id } = store.createEntry('recipe', { title: 'Monza', cook_time: 5 });
  const form = await opened(send, id);

  store.updateEntry('recipe', id, 1, { title: 'Daal', cook_time: 5 });
  const res = await send('POST', `${URL}${id}`, { ...formFor(form.version, form.marks, { title: 'Dhal', cook_time: '5' }), lists: '1' });

  assert.equal(res.statusCode, 200);
  for (const [key, mark] of form.marks) assert.match(res.body, new RegExp(`name="m_${key}" value="${mark}"`));
  assert.equal(store.getEntry('recipe', id)!.data['title'], 'Daal', 'nothing is saved by Update the lists');
});

test('I changed nothing, they changed the price, I press Save: nothing is written, and it isn\'t called saved', async (t) => {
  const { store, send } = await setUp(t);
  const { id } = store.createEntry('recipe', { title: 'Monza', cook_time: 5 });
  const form = await opened(send, id);

  store.updateEntry('recipe', id, 1, { title: 'Monza', cook_time: 9 });
  const res = await send('POST', `${URL}${id}`, formFor(form.version, form.marks, { title: 'Monza', cook_time: '5' }));

  assert.equal(res.statusCode, 303);
  assert.equal(res.headers.location, `${URL}${id}?moved=cook_time&to=2&theirs=2`, 'not called saved, and the price is said');
  const kept = store.getEntry('recipe', id)!;
  assert.equal(kept.version, 2, 'no new version');
  assert.equal(kept.data['cook_time'], 9);
});

test('the page after a save says what they changed and was kept, next to Saved. for what was mine', async (t) => {
  const { store, send } = await setUp(t);
  const { id } = store.createEntry('recipe', { title: 'Monza', cook_time: 5 });
  const form = await opened(send, id);

  store.updateEntry('recipe', id, 1, { title: 'Monza', cook_time: 9 }, 'admin');
  const res = await send('POST', `${URL}${id}`, formFor(form.version, form.marks, { title: 'Monza Dhal', cook_time: '5' }));
  assert.equal(res.statusCode, 303);
  assert.equal(res.headers.location, `${URL}${id}?saved=1&moved=cook_time&to=3&theirs=2`);

  const page = await send('GET', res.headers.location as string);
  assert.equal(page.statusCode, 200);
  assert.match(page.body, /Cook time is 9 now, changed by the admin while you had this open\./);
  assert.match(page.body, /Saved\./, 'my title was saved, so it is said');
});

test('a later save of someone else, after mine, is not blamed on them: the page says someone', async (t) => {
  const { store, send } = await setUp(t);
  const { id } = store.createEntry('recipe', { title: 'Monza', cook_time: 5 });
  const form = await opened(send, id);

  store.updateEntry('recipe', id, 1, { title: 'Monza', cook_time: 9 }, 'admin');
  store.updateEntry('recipe', id, 2, { title: 'Monza', cook_time: 11 }, 'admin');
  const res = await send('POST', `${URL}${id}`, formFor(form.version, form.marks, { title: 'Monza', cook_time: '5' }));
  assert.equal(res.headers.location, `${URL}${id}?moved=cook_time&to=3`, 'no theirs: two saves came, so nobody is named');
  const page = await send('GET', res.headers.location as string);
  assert.match(page.body, /Cook time is 11 now, changed by someone while you had this open\./);
});

test('the line goes once the entry has moved on from the version in the address', async (t) => {
  const { store, send } = await setUp(t);
  const { id } = store.createEntry('recipe', { title: 'Monza', cook_time: 5 });
  const form = await opened(send, id);

  store.updateEntry('recipe', id, 1, { title: 'Monza', cook_time: 9 }, 'admin');
  const res = await send('POST', `${URL}${id}`, formFor(form.version, form.marks, { title: 'Monza', cook_time: '5' }));
  store.updateEntry('recipe', id, 2, { title: 'Monza', cook_time: 12 }, 'admin');

  const page = await send('GET', res.headers.location as string);
  assert.equal(page.statusCode, 200);
  assert.doesNotMatch(page.body, /while you had this open/, 'the entry is at version 3 now, the address says 2');
});

test('the address is read by its versions and keys: a repeated parameter is no answer, and a name in the address is ignored', async (t) => {
  const { store, send } = await setUp(t);
  const { id } = store.createEntry('recipe', { title: 'Monza', cook_time: 5 });
  store.updateEntry('recipe', id, 1, { title: 'Monza', cook_time: 9 }, 'admin');

  const repeated = await send('GET', `${URL}${id}?moved=cook_time&moved=title&to=2`);
  assert.equal(repeated.statusCode, 200);
  assert.doesNotMatch(repeated.body, /while you had this open/);

  const typed = await send('GET', `${URL}${id}?moved=cook_time&to=2&by=Kim`);
  assert.equal(typed.statusCode, 200);
  assert.match(typed.body, /Cook time is 9 now, changed by someone while you had this open\./);
  assert.doesNotMatch(typed.body, /Kim/);
});

test('an old version with no boxes at all is refused as stale, not saved', async (t) => {
  const { store, send } = await setUp(t);
  const { id } = store.createEntry('recipe', { title: 'Monza', cook_time: 5 });
  const form = await opened(send, id);

  store.updateEntry('recipe', id, 1, { title: 'Monza', cook_time: 9 });
  const res = await send('POST', `${URL}${id}`, { version: form.version });

  assert.equal(res.statusCode, 422);
  assert.equal(store.getEntry('recipe', id)!.version, 2);
});

test('a box that was not on the form, filled from what is saved, comes back with the mark of what is saved', async (t) => {
  const { store, send } = await setUp(t);
  const { id } = store.createEntry('recipe', { title: 'Monza', cook_time: 5 });
  const form = await opened(send, id);

  store.updateEntry('recipe', id, 1, { title: 'Monza', cook_time: 9 });
  const form2: Record<string, string> = formFor(form.version, form.marks, { title: 'Monza', cook_time: '' });
  delete form2['f_cook_time'];
  delete form2['m_cook_time'];
  const back = await send('POST', `${URL}${id}`, { ...form2, lists: '1' });

  assert.equal(back.statusCode, 200);
  assert.match(back.body, new RegExp(`name="m_cook_time" value="${markOf('9')}"`));
  const again = await send('POST', `${URL}${id}`, formFor(form.version, new Map([...form.marks, ['cook_time', markOf('9')]]), { title: 'Monza Dhal', cook_time: '9' }));
  assert.equal(again.statusCode, 303);
  assert.equal(store.getEntry('recipe', id)!.data['title'], 'Monza Dhal');
});

test('a second press of my Save, with my change already in, is saved and says so; a press with nothing of mine is quiet', async (t) => {
  const { store, send } = await setUp(t);
  const { id } = store.createEntry('recipe', { title: 'Monza', cook_time: 5 });
  const form = await opened(send, id);

  const first = await send('POST', `${URL}${id}`, formFor(form.version, form.marks, { title: 'Monza Dhal', cook_time: '5' }));
  assert.equal(first.statusCode, 303);
  assert.equal(first.headers.location, `${URL}${id}?saved=1`);

  const again = await send('POST', `${URL}${id}`, formFor(form.version, form.marks, { title: 'Monza Dhal', cook_time: '5' }));
  assert.equal(again.statusCode, 303);
  assert.equal(again.headers.location, `${URL}${id}?saved=1`, 'my change is in, so it is said');
  assert.equal(store.getEntry('recipe', id)!.version, 2, 'no new version on the second press');

  store.updateEntry('recipe', id, 2, { title: 'Monza Dhal', cook_time: 9 });
  const nothing = await send('POST', `${URL}${id}`, formFor(form.version, form.marks, { title: 'Monza', cook_time: '5' }));
  assert.equal(nothing.statusCode, 303);
  assert.doesNotMatch(nothing.headers.location as string, /saved=1/, 'I changed nothing: no saved=1');
});

test('the lines are inside the box after Saved. (or Nothing was saved), words are in quotes, numbers are not, long text keeps its breaks', async (t) => {
  const { store, send } = await setUp(t);
  const { id } = store.createEntry('recipe', { title: 'Monza', steps: 'one', cook_time: 5 });
  const form = await opened(send, id);

  store.updateEntry('recipe', id, 1, { title: 'Monza Dhal', steps: 'first, a line long enough that it is over eighty letters in all\nsecond, which goes under it on its own line', cook_time: 9 }, 'admin');
  const res = await send('POST', `${URL}${id}`, formFor(form.version, form.marks, { title: 'Monza', steps: 'one', cook_time: '5' }));
  assert.equal(res.statusCode, 303);
  assert.equal(res.headers.location, `${URL}${id}?moved=title%2Csteps%2Ccook_time&to=2&theirs=2`);

  const page = await send('GET', res.headers.location as string);
  assert.match(page.body, /<div role="status" tabindex="-1" autofocus><p>Nothing was saved from this page\.<\/p>/);
  assert.match(page.body, /Title is “Monza Dhal” now, changed by the admin while you had this open\./);
  assert.match(page.body, /Cook time is 9 now, changed by the admin while you had this open\./);
  assert.match(page.body, /<details><summary>Show the new Steps<\/summary><p>first, a line long enough that it is over eighty letters in all<br>second, which goes under it on its own line<\/p><\/details>/);
  assert.match(page.body, /Steps was changed by the admin while you had this open\./);
});

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildApp } from '../src/app.ts';
import { openStore, type FieldDef, type Store } from '../src/store.ts';

const PASSWORD = 'correct horse';
const HOST = 'localhost:3000';
const ORIGIN = `http://${HOST}`;

const fields: FieldDef[] = [
  { key: 'title', label: 'Title', kind: 'text', required: true, hidden: false },
  { key: 'steps', label: 'Steps', kind: 'long_text', required: false, hidden: false },
  { key: 'cook_time', label: 'Cook time', kind: 'number', required: false, hidden: false },
];

async function setUp(t: TestContext, typeFields: FieldDef[] = fields) {
  const store: Store = openStore(join(mkdtempSync(join(tmpdir(), 'sallimmang-entries-')), 'data.sqlite'));
  store.createType({ key: 'recipe', label: 'Recipe', fields: typeFields });
  const app = buildApp({ store, password: PASSWORD, wrongGuessDelayMs: 0 });
  await app.ready();
  t.after(async () => {
    await app.close();
    store.close();
  });

  let cookie = '';

  async function send(method: 'GET' | 'POST', url: string, form?: Record<string, string>) {
    const headers: Record<string, string> = { host: HOST, origin: ORIGIN, cookie };
    let payload: string | undefined;
    if (form) {
      headers['content-type'] = 'application/x-www-form-urlencoded';
      payload = new URLSearchParams(form).toString();
    }
    return app.inject({ method, url, headers, payload });
  }

  const login = await app.inject({
    method: 'POST',
    url: '/admin/login',
    headers: { host: HOST, origin: ORIGIN, 'content-type': 'application/x-www-form-urlencoded' },
    payload: new URLSearchParams({ password: PASSWORD }).toString(),
  });
  const set = login.headers['set-cookie'];
  cookie = ((Array.isArray(set) ? set[0] : set) ?? '').split(';')[0] ?? '';
  assert.match(cookie, /^sallimmang_admin=/);

  return { store, send };
}

test('the list shows the newest saved first, twenty at most, and says how many more', async (t) => {
  const { store, send } = await setUp(t);
  for (let i = 0; i < 22; i++) store.createEntry('recipe', { title: `Dish ${i}` });
  const res = await send('GET', '/admin/types/recipe/entries');
  assert.equal(res.statusCode, 200);
  assert.equal([...res.body.matchAll(/<li><a href="\/admin\/types\/recipe\/entries\/[0-9a-f-]+">/g)].length, 20);
  assert.match(res.body, /Dish 21/);
  assert.doesNotMatch(res.body, /Dish 0</);
  assert.match(res.body, /and 2 more\. Only the first 20 are shown here/);
});

test('a new entry form has a box for each visible field and none for a removed one', async (t) => {
  const { send } = await setUp(t, [...fields, { key: 'old', label: 'Old', kind: 'text', required: false, hidden: true }]);
  const res = await send('GET', '/admin/types/recipe/entries/new');
  assert.equal(res.statusCode, 200);
  assert.match(res.body, /name="f_title"/);
  assert.match(res.body, /name="f_steps"/);
  assert.match(res.body, /name="f_cook_time"/);
  assert.doesNotMatch(res.body, /name="f_old"/);
});

test('adding an entry saves it and opens it, with the saved line', async (t) => {
  const { store, send } = await setUp(t);
  const res = await send('POST', '/admin/types/recipe/entries', { f_title: 'Soup', f_steps: '1. Boil', f_cook_time: ' 12 ' });
  assert.equal(res.statusCode, 303);
  const entry = store.listEntries('recipe').entries[0]!;
  assert.equal(res.headers.location, `/admin/types/recipe/entries/${entry.id}?saved=1`);
  assert.deepEqual(entry.data, { title: 'Soup', steps: '1. Boil', cook_time: 12 });
  assert.equal(store.getType('recipe')?.hasEntries, true);
  const shown = await send('GET', `/admin/types/recipe/entries/${entry.id}?saved=1`);
  assert.match(shown.body, /Saved\./);
});

test('a refused new entry names the field, keeps what was typed, and does not save', async (t) => {
  const { store, send } = await setUp(t);
  const res = await send('POST', '/admin/types/recipe/entries', { f_title: '', f_steps: 'Stir', f_cook_time: 'about ten' });
  assert.equal(res.statusCode, 422);
  assert.match(res.body, /Not saved: 2 fields need fixing\./);
  assert.match(res.body, /Title is required\. Fill it in\./);
  assert.match(res.body, /Cook time has to be a number, like 12 or 2\.5\./);
  assert.match(res.body, /href="#field-0"/);
  assert.match(res.body, /value="about ten"/);
  assert.match(res.body, /<textarea id="field-1" name="f_steps" rows="6" cols="60">Stir<\/textarea>/);
  assert.equal(store.listEntries('recipe').entries.length, 0);
});

test('a changed entry is saved with its version bumped, and a hidden field is carried forward', async (t) => {
  const { store, send } = await setUp(t, [
    ...fields,
    { key: 'source', label: 'Source', kind: 'text', required: false, hidden: true },
  ]);
  const made = store.createEntry('recipe', { title: 'Soup', source: 'grandma' });
  const shown = await send('GET', `/admin/types/recipe/entries/${made.id}`);
  assert.match(shown.body, /value="Soup"/);
  assert.doesNotMatch(shown.body, /name="f_source"/);

  const res = await send('POST', `/admin/types/recipe/entries/${made.id}`, {
    version: '1',
    f_title: 'Soup, better',
    f_steps: '',
    f_cook_time: '',
  });
  assert.equal(res.statusCode, 303);
  const after = store.getEntry('recipe', made.id)!;
  assert.equal(after.version, 2);
  assert.deepEqual(after.data, { title: 'Soup, better', source: 'grandma', steps: null, cook_time: null });
});

test('a save from a form that was open before a second save is refused, and both texts are shown', async (t) => {
  const { store, send } = await setUp(t);
  const made = store.createEntry('recipe', { title: 'Soup' });
  // Someone else saves first.
  store.updateEntry('recipe', made.id, 1, { title: 'Soup from Anouk' });

  const res = await send('POST', `/admin/types/recipe/entries/${made.id}`, { version: '1', f_title: 'Soup from me' });
  assert.equal(res.statusCode, 422);
  assert.match(res.body, /Someone saved this entry after you opened it, so your change was not saved/);
  assert.match(res.body, /href="\/admin\/types\/recipe\/entries\/[0-9a-f-]+" target="_blank" rel="noopener"/);
  assert.match(res.body, /Open the entry as it is now \(opens in a new tab\)/);
  assert.match(res.body, /value="Soup from me"/);
  assert.match(res.body, /<dd>Soup from Anouk<\/dd>/);
  assert.equal(store.getEntry('recipe', made.id)?.data.title, 'Soup from Anouk');
});

test('a save with no version is refused, not taken as the current one', async (t) => {
  const { store, send } = await setUp(t);
  const made = store.createEntry('recipe', { title: 'Soup' });
  const res = await send('POST', `/admin/types/recipe/entries/${made.id}`, { f_title: 'Changed' });
  assert.equal(res.statusCode, 422);
  assert.match(res.body, /changed since you opened it|Someone saved this entry/);
  assert.equal(store.getEntry('recipe', made.id)?.data.title, 'Soup');
  assert.equal(store.getEntry('recipe', made.id)?.version, 1);
});

test('delete asks first, then removes the entry and says so on the list', async (t) => {
  const { store, send } = await setUp(t);
  const made = store.createEntry('recipe', { title: 'Soup' });
  const asked = await send('GET', `/admin/types/recipe/entries/${made.id}/delete`);
  assert.equal(asked.statusCode, 200);
  assert.match(asked.body, /Delete this entry\?/);
  assert.match(asked.body, /can't be undone/);
  assert.ok(store.getEntry('recipe', made.id), 'asking does not delete');

  const res = await send('POST', `/admin/types/recipe/entries/${made.id}/delete`, { version: '1' });
  assert.equal(res.statusCode, 303);
  assert.equal(res.headers.location, '/admin/types/recipe/entries?deleted=1');
  assert.equal(store.getEntry('recipe', made.id), undefined);
  const list = await send('GET', '/admin/types/recipe/entries?deleted=1');
  assert.match(list.body, /Deleted\./);
  assert.match(list.body, /No entries yet\./);
});

test('a delete from a page opened before a save is refused, and nothing is deleted', async (t) => {
  const { store, send } = await setUp(t);
  const made = store.createEntry('recipe', { title: 'Soup' });
  store.updateEntry('recipe', made.id, 1, { title: 'Soup, changed' });
  const res = await send('POST', `/admin/types/recipe/entries/${made.id}/delete`, { version: '1' });
  assert.equal(res.statusCode, 422);
  assert.match(res.body, /nothing was deleted/);
  assert.ok(store.getEntry('recipe', made.id));
});

test('an entry that is not there gets a page that says so, not a blank form', async (t) => {
  const { send } = await setUp(t);
  const res = await send('GET', '/admin/types/recipe/entries/00000000-0000-4000-8000-000000000000');
  assert.equal(res.statusCode, 404);
  assert.match(res.body, /This entry isn't there any more/);
  assert.doesNotMatch(res.body, /name="f_/);
});

test('values typed into a form are escaped everywhere they show', async (t) => {
  const { store, send } = await setUp(t);
  const res = await send('POST', '/admin/types/recipe/entries', { f_title: '<script>alert(1)</script>' });
  assert.equal(res.statusCode, 303);
  const list = await send('GET', '/admin/types/recipe/entries');
  assert.doesNotMatch(list.body, /<script>alert/);
  assert.match(list.body, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  const made = store.listEntries('recipe').entries[0]!;
  const shown = await send('GET', `/admin/types/recipe/entries/${made.id}`);
  assert.doesNotMatch(shown.body, /<script>alert/);
});

test('a field named like a JavaScript object property is an ordinary field', async (t) => {
  const { store, send } = await setUp(t, [{ key: '__proto__', label: 'Odd', kind: 'text', required: false, hidden: false }]);
  const res = await send('POST', '/admin/types/recipe/entries', { 'f___proto__': 'still text' });
  assert.equal(res.statusCode, 303);
  const made = store.listEntries('recipe').entries[0]!;
  assert.equal(Object.getPrototypeOf(made.data), Object.prototype);
  assert.equal(made.data['__proto__'], 'still text');
});

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildApp } from '../src/app.ts';
import { openStore, type FieldDef, type Store } from '../src/store.ts';
import { createEntry } from '../src/entries.ts';
import { issueToken } from '../src/tokens.ts';

const PASSWORD = 'correct horse';
const HOST = 'localhost:3000';
const ORIGIN = `http://${HOST}`;

const fields: FieldDef[] = [
  { key: 'title', label: 'Title', kind: 'text', required: true, hidden: false },
  { key: 'steps', label: 'Steps', kind: 'long_text', required: false, hidden: false },
  { key: 'cook_time', label: 'Cook time', kind: 'number', required: false, hidden: false },
];

async function setUp(t: TestContext, { withRecipe = true, wrongGuessDelayMs = 0 } = {}) {
  const store: Store = openStore(join(mkdtempSync(join(tmpdir(), 'sallimmang-admin-')), 'data.sqlite'));
  if (withRecipe) store.createType({ key: 'recipe', label: 'Recipe', fields });
  const app = buildApp({ store, password: PASSWORD, wrongGuessDelayMs });
  await app.ready();
  t.after(async () => {
    await app.close();
    store.close();
  });

  let cookie = '';

  async function send(method: string, url: string, options: { form?: Record<string, string> | [string, string][]; origin?: string; cookie?: boolean; headers?: Record<string, string> } = {}) {
    const headers: Record<string, string> = { host: HOST, origin: options.origin ?? ORIGIN, ...options.headers };
    if (options.cookie !== false && cookie) headers.cookie = cookie;
    let payload: string | undefined;
    if (options.form) {
      headers['content-type'] = 'application/x-www-form-urlencoded';
      payload = new URLSearchParams(options.form).toString();
    }
    const res = await app.inject({ method: method as 'GET', url, headers, payload });
    return res;
  }

  async function logIn(): Promise<void> {
    const res = await send('POST', '/admin/login', { form: { password: PASSWORD }, cookie: false });
    assert.equal(res.statusCode, 303);
    const set = res.headers['set-cookie'];
    const value = (Array.isArray(set) ? set[0] : set) ?? '';
    cookie = value.split(';')[0] ?? '';
    assert.match(cookie, /^sallimmang_admin=/);
  }

  return { app, store, send, logIn, setCookie: (value: string) => (cookie = value) };
}

test('pages send you to log in until you do', async (t) => {
  const { send } = await setUp(t);
  const res = await send('GET', '/admin', { cookie: false });
  assert.equal(res.statusCode, 303);
  assert.equal(res.headers.location, '/admin/login');
});

test('a wrong password is refused, and a right one gets an HttpOnly session', async (t) => {
  const { send } = await setUp(t);
  const wrong = await send('POST', '/admin/login', { form: { password: 'nope' }, cookie: false });
  assert.equal(wrong.statusCode, 401);
  assert.equal(wrong.headers['set-cookie'], undefined);
  assert.match(wrong.body, /That password isn&#39;t right|That password isn't right/);

  const right = await send('POST', '/admin/login', { form: { password: PASSWORD }, cookie: false });
  assert.equal(right.statusCode, 303);
  const set = String(right.headers['set-cookie']);
  assert.match(set, /HttpOnly/);
  assert.match(set, /SameSite=Lax/);
});

test('a form posted from another site is refused, and nothing is saved', async (t) => {
  const { send, store, logIn } = await setUp(t);
  await logIn();
  const res = await send('POST', '/admin/tokens', { form: { name: 'sneaky', access: 'read+write' }, origin: 'https://evil.example' });
  assert.equal(res.statusCode, 403);
  assert.equal(store.listTokens().length, 0);
});

test('a form with no origin and no fetch-site header is refused too', async (t) => {
  const { app, logIn } = await setUp(t);
  await logIn();
  const res = await app.inject({
    method: 'POST',
    url: '/admin/tokens',
    headers: { host: HOST, cookie: '' , 'content-type': 'application/x-www-form-urlencoded' },
    payload: 'name=x&access=read',
  });
  assert.equal(res.statusCode, 403);
});

test('a new type is made from the form, with its fields', async (t) => {
  const { send, store, logIn } = await setUp(t, { withRecipe: false });
  await logIn();
  const res = await send('POST', '/admin/types', {
    form: {
      type_label: 'Recipe',
      new_label_0: 'Title',
      new_kind_0: 'text',
      new_required_0: 'on',
      new_label_1: 'Cook time',
      new_kind_1: 'number',
    },
  });
  assert.equal(res.statusCode, 303);
  assert.equal(res.headers.location, '/admin/types/recipe?saved=1');
  const type = store.getType('recipe');
  assert.deepEqual(
    type?.fields.map((f) => [f.key, f.kind, f.required]),
    [
      ['title', 'text', true],
      ['cook_time', 'number', false],
    ],
  );
});

test('a refused new type comes back with what was typed, and the message says what to do', async (t) => {
  const { send, store, logIn } = await setUp(t, { withRecipe: false });
  await logIn();
  const res = await send('POST', '/admin/types', {
    form: { type_label: '<i>Soup</i>', new_label_0: '살림', new_kind_0: 'text' },
  });
  assert.equal(res.statusCode, 422);
  assert.match(res.body, /one can&#39;t be made from &quot;살림&quot;/);
  assert.match(res.body, /value="&lt;i&gt;Soup&lt;\/i&gt;"/);
  assert.match(res.body, /value="살림"/);
  assert.equal(res.body.includes('<i>Soup</i>'), false);
  assert.equal(store.listTypes().length, 0);
});

test('names no key can be made from are asked about once, all together, with a key filled in for each', async (t) => {
  const { send, store, logIn } = await setUp(t, { withRecipe: false });
  await logIn();
  const names = { type_label: '레시피', new_label_0: '요리 이름', new_kind_0: 'text', new_label_1: 'Field 1', new_kind_1: 'text', new_label_2: '2 eggs', new_kind_2: 'text' };
  const first = await send('POST', '/admin/types', { form: names });
  assert.equal(first.statusCode, 422);
  assert.match(first.body, /from &quot;레시피&quot;, &quot;요리 이름&quot;, &quot;2 eggs&quot;\./);
  assert.equal(store.listTypes().length, 0);

  // What the page came back with, sent as it is. field_1 is what "Field 1" makes, so it isn't given out twice.
  const filled = Object.fromEntries([...first.body.matchAll(/name="(type_key|new_key_\d+)" type="text" value="([^"]*)"/g)].map((m) => [m[1]!, m[2]!]));
  assert.deepEqual([filled.type_key, filled.new_key_0, filled.new_key_1, filled.new_key_2], ['type_1', 'field_2', '', 'field_3']);
  const second = await send('POST', '/admin/types', { form: { ...names, ...filled } });
  assert.equal(second.statusCode, 303, second.body);
  assert.deepEqual(store.getType('type_1')?.fields.map((f) => [f.key, f.label]), [['field_2', '요리 이름'], ['field_1', 'Field 1'], ['field_3', '2 eggs']]);
});

test('a made-up key is never one the type has used, and a removed choice is asked back, not given a new one', async (t) => {
  const { send, store, logIn } = await setUp(t, { withRecipe: false });
  await logIn();
  store.createType({
    key: 'meal',
    label: 'Meal',
    fields: [
      { key: 'field_1', label: '옛것', kind: 'text', required: false, hidden: true },
      { key: 'course', label: 'Course', kind: 'choice', required: false, hidden: false, choices: [{ key: 'choice_1', label: '밥', hidden: true }, { key: 'soup', label: 'Soup', hidden: false }] },
    ],
  });
  const form = { version: '1', type_label: 'Meal', keep_course: 'on', label_course: 'Course', kind_course: 'choice', 'choice-keep-course-soup': 'on' };
  const added = await send('POST', '/admin/types/meal', { form: { ...form, new_label_0: '이름', new_kind_0: 'text', 'choice-lines-course': '국' } });
  assert.match(added.body, /name="new_key_0" type="text" value="field_2"/);
  assert.match(added.body, /name="choice-addkey-course-0" type="text" value="choice_2"/);

  const back = await send('POST', '/admin/types/meal', { form: { ...form, 'choice-lines-course': '밥' } });
  assert.match(back.body, /was removed from &quot;Course&quot; earlier/);
});

test('a stale change is refused and nothing is written', async (t) => {
  const { send, store, logIn } = await setUp(t);
  await logIn();
  const res = await send('POST', '/admin/types/recipe', {
    form: {
      version: '0',
      type_label: 'Dinner',
      keep_title: 'on',
      label_title: 'Title',
      kind_title: 'text',
      required_title: 'on',
      keep_steps: 'on',
      label_steps: 'Steps',
      kind_steps: 'long_text',
      keep_cook_time: 'on',
      label_cook_time: 'Cook time',
      kind_cook_time: 'number',
    },
  });
  assert.equal(res.statusCode, 422);
  assert.match(res.body, /changed since you opened it, so this change was not saved/);
  // The way out is a link to the type as it is now, in a new tab, so a reload doesn't resend this form.
  assert.match(res.body, /<a href="\/admin\/types\/recipe" target="_blank" rel="noopener">Open the type as it is now \(opens in a new tab\)<\/a>/);
  assert.equal(store.getType('recipe')?.label, 'Recipe');
  assert.equal(store.getType('recipe')?.version, 1);
});

test('a change from the form adds, relabels and removes, and removed values stay', async (t) => {
  const { send, store, logIn } = await setUp(t);
  store.transaction(() => createEntry(store, 'recipe', { title: 'Soup', steps: 'Boil' }));
  await logIn();
  const res = await send('POST', '/admin/types/recipe', {
    form: {
      version: '1',
      type_label: 'Recipe',
      keep_title: 'on',
      label_title: 'Title',
      kind_title: 'text',
      required_title: 'on',
      // steps is not kept: it is removed.
      keep_cook_time: 'on',
      label_cook_time: 'Cook minutes',
      kind_cook_time: 'number',
      new_label_0: 'Source',
      new_kind_0: 'text',
    },
  });
  assert.equal(res.statusCode, 303);
  const type = store.getType('recipe');
  assert.equal(type?.version, 2);
  const visible = type?.fields.filter((f) => !f.hidden).map((f) => f.label);
  assert.deepEqual(visible, ['Title', 'Cook minutes', 'Source']);
  const steps = type?.fields.find((f) => f.key === 'steps');
  assert.equal(steps?.hidden, true);
  assert.equal(store.listEntries('recipe', { order: 'created' }).entries[0]?.data.steps, 'Boil');
});

test('a change that would break an entry is refused, names the entries, and keeps what was typed', async (t) => {
  const { send, store, logIn } = await setUp(t);
  const entry = store.transaction(() => createEntry(store, 'recipe', { title: 'Soup' }));
  assert.equal(entry.ok, true);
  await logIn();
  const res = await send('POST', '/admin/types/recipe', {
    form: {
      version: '1',
      type_label: 'Recipe',
      keep_title: 'on',
      label_title: 'Title',
      kind_title: 'text',
      required_title: 'on',
      keep_steps: 'on',
      label_steps: 'Steps',
      kind_steps: 'long_text',
      keep_cook_time: 'on',
      label_cook_time: 'Cook time',
      kind_cook_time: 'number',
      required_cook_time: 'on',
    },
  });
  assert.equal(res.statusCode, 422);
  assert.match(res.body, /Fill those entries in, then make it required/);
  assert.match(res.body, /href="\/admin\/types\/recipe\/entries\/[0-9a-f-]+"/);
  assert.equal(store.getType('recipe')?.version, 1);
  // This form isn't stale, so it can be fixed where it is: no sending the person off to another tab.
  assert.doesNotMatch(res.body, /Open the type as it is now/);
});

test('a type with entries shows its key as fixed, with no box to change it', async (t) => {
  const { send, store, logIn } = await setUp(t);
  store.transaction(() => createEntry(store, 'recipe', { title: 'Soup' }));
  await logIn();
  const res = await send('GET', '/admin/types/recipe');
  assert.equal(res.statusCode, 200);
  assert.match(res.body, /Fixed, because the type already has entries/);
  assert.equal(res.body.includes('name="type_key"'), false);
  assert.equal(res.body.includes('name="key_title"'), false);
  assert.equal(res.body.includes('name="kind_title"'), false);
});

test('a removed field shows as one to bring back', async (t) => {
  const { send, store, logIn } = await setUp(t);
  store.updateType('recipe', { label: 'Recipe', fields: fields.map((f) => (f.key === 'steps' ? { ...f, hidden: true } : f)) });
  await logIn();
  const res = await send('GET', '/admin/types/recipe');
  assert.match(res.body, /Removed\. Its values are kept/);
  assert.match(res.body, /name="back_steps"/);
});

test('an unknown type is not found', async (t) => {
  const { send, logIn } = await setUp(t);
  await logIn();
  const res = await send('GET', '/admin/types/nope');
  assert.equal(res.statusCode, 404);
});

test('a page escapes what it shows', async (t) => {
  const { send, store, logIn } = await setUp(t);
  store.createType({ key: 'x', label: '<script>alert(1)</script>', fields: [] });
  await logIn();
  const res = await send('GET', '/admin');
  assert.equal(res.body.includes('<script>alert(1)</script>'), false);
  assert.match(res.body, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
});

test('a token is made once, works on the API, and stops working when revoked', async (t) => {
  const { app, send, store, logIn } = await setUp(t);
  await logIn();

  const blank = await send('POST', '/admin/tokens', { form: { name: '  ', access: 'read' } });
  assert.equal(blank.statusCode, 422);
  assert.equal(store.listTokens().length, 0);

  const made = await send('POST', '/admin/tokens', { form: { name: 'recipe script', access: 'read+write', types: 'recipe' } });
  assert.equal(made.statusCode, 200);
  const secret = /slm_[A-Za-z0-9_-]+/.exec(made.body)?.[0];
  assert.ok(secret, 'the page shows the secret');

  const api = await app.inject({ method: 'GET', url: '/api/types', headers: { authorization: `Bearer ${secret}` } });
  assert.equal(api.statusCode, 200);

  const listed = await send('GET', '/admin/tokens');
  assert.equal(listed.body.includes(secret), false, 'the list never shows the secret again');

  const { id, created } = store.listTokens()[0]!;
  const revoked = await send('POST', `/admin/tokens/${id}/revoke`, { form: { made: created } });
  assert.equal(revoked.statusCode, 303);
  const after = await app.inject({ method: 'GET', url: '/api/types', headers: { authorization: `Bearer ${secret}` } });
  assert.equal(after.statusCode, 401);
});

test('deleting a token asks first, then says it is gone', async (t) => {
  const { send, store, logIn } = await setUp(t);
  await logIn();
  const { token } = issueToken(store, { name: 'website', access: 'read', types: ['recipe'] });
  const url = `/admin/tokens/${token.id}/revoke`;

  const list = await send('GET', '/admin/tokens');
  assert.ok(list.body.includes(`<form method="get" action="${url}"><button>Delete website</button></form>`));

  // The button on the list sends the question mark of an empty form.
  const ask = await send('GET', `${url}?`);
  assert.equal(ask.statusCode, 200);
  assert.match(ask.body, /"website" will be gone for good\. A program that uses it stops working\. This can't be undone\./);
  assert.match(ask.body, /<dt>Access<\/dt><dd>Read only<\/dd><dt>Types<\/dt><dd>Recipe<\/dd><dt>Made<\/dt>/);
  assert.match(ask.body, /<a href="\/admin\/tokens">Cancel, keep it<\/a>/);
  assert.equal(store.listTokens().length, 1, 'asking deletes nothing');

  const made = /name="made" value="([^"]*)"/.exec(ask.body)![1]!;
  const done = await send('POST', url, { form: { made } });
  assert.equal(done.statusCode, 303);
  assert.equal(done.headers.location, '/admin/tokens?deleted=1');
  assert.equal(store.listTokens().length, 0);
  const after = await send('GET', '/admin/tokens?deleted=1');
  assert.match(after.body, /<div role="status" tabindex="-1" autofocus><p>Token deleted\./);

  // Pressed twice, or the page gone back to.
  assert.equal((await send('POST', url, { form: { made } })).headers.location, '/admin/tokens?deleted=1');
  assert.equal((await send('GET', url)).headers.location, '/admin/tokens');
});

test('a page left open cannot delete the token that got the old one\'s id', async (t) => {
  const { send, store, logIn } = await setUp(t);
  await logIn();
  const { token: old } = issueToken(store, { name: 'website', access: 'read', types: ['recipe'] });
  store.deleteToken(old.id);
  await new Promise((done) => setTimeout(done, 5));
  const { token: next } = issueToken(store, { name: 'kitchen tablet', access: 'read', types: ['recipe'] });
  assert.equal(next.id, old.id, 'SQLite hands the id out again');

  const sent = await send('POST', `/admin/tokens/${old.id}/revoke`, { form: { made: old.created } });
  // What they asked to delete is gone, so that's what it says, not a question about another one.
  assert.equal(sent.headers.location, '/admin/tokens?deleted=1');
  // A POST that says nothing about which token it means is asked.
  const bare = await send('POST', `/admin/tokens/${old.id}/revoke`, {});
  assert.equal(bare.statusCode, 409);
  assert.match(bare.body, /"kitchen tablet" will be gone for good/);
  assert.equal(store.listTokens().length, 1);
});

test('a token gets the types ticked, and says which', async (t) => {
  const { send, store, logIn } = await setUp(t);
  await logIn();
  store.createType({
    key: 'menu',
    label: 'Menu',
    fields: [
      { key: 'main', label: 'Main', kind: 'reference', target: 'recipe', required: false, hidden: false },
      { key: 'next', label: 'Next', kind: 'reference', target: 'menu', required: false, hidden: false },
    ],
  });

  const page = await send('GET', '/admin/tokens');
  assert.match(page.body, /value="recipe"> <label for="type_recipe">Recipe<\/label>/);
  // Itself is left out: it's the box being ticked.
  assert.match(page.body, /value="menu"> <label for="type_menu">Menu \(points at Recipe\)<\/label>/);

  const made = await send('POST', '/admin/tokens', { form: { name: 'menus', access: 'read', types: 'menu' } });
  assert.match(made.body, /<p>Types: Menu<\/p>/);
  assert.deepEqual(store.listTokens()[0]!.types, ['menu']);

  // A browser sends one `types` for every ticked box.
  const both = await send('POST', '/admin/tokens', { form: [['name', 'both'], ['access', 'read'], ['types', 'recipe'], ['types', 'menu']] });
  assert.match(both.body, /<p>Types: Menu, Recipe<\/p>|<p>Types: Recipe, Menu<\/p>/);
  assert.deepEqual(store.listTokens().find((token) => token.name === 'both')!.types, ['recipe', 'menu']);

  issueToken(store, { name: 'old', access: 'read', types: 'every' });
  const listed = await send('GET', '/admin/tokens');
  assert.match(listed.body, /<p>Types: Menu<\/p>/);
  assert.match(listed.body, /<p>Types: every type, also ones added later<\/p>/);
});

test('a refused token form comes back as it was sent', async (t) => {
  const { send, store, logIn } = await setUp(t);
  await logIn();

  const none = await send('POST', '/admin/tokens', { form: { name: 'site', access: 'read+write' } });
  assert.equal(none.statusCode, 422);
  assert.match(none.body, /Tick at least one type for this token\./);
  assert.match(none.body, /name="name" type="text" value="site"/);
  assert.match(none.body, /value="read\+write" checked>/);

  const unnamed = await send('POST', '/admin/tokens', { form: { name: ' ', access: 'read', types: 'recipe' } });
  assert.match(unnamed.body, /value="recipe" checked>/);

  // A key that has changed since the page was opened. Making a token without it would open less than was asked for.
  const gone = await send('POST', '/admin/tokens', { form: { name: 'site', access: 'read', types: 'receipe' } });
  assert.equal(gone.statusCode, 422);
  assert.match(gone.body, /The types changed after you opened this page/);
  assert.equal(store.listTokens().length, 0);
});

test('with no types there is no token form, and old tokens are still listed', async (t) => {
  const { send, store, logIn } = await setUp(t, { withRecipe: false });
  await logIn();
  issueToken(store, { name: 'old', access: 'read', types: 'every' });
  const page = await send('GET', '/admin/tokens');
  assert.match(page.body, /There are no types yet\. <a href="\/admin\/new-type">Make a type<\/a> first/);
  assert.equal(page.body.includes('action="/admin/tokens"'), false);
  assert.match(page.body, /Delete old/);
});

test('logging out ends the session', async (t) => {
  const { send, logIn } = await setUp(t);
  await logIn();
  const out = await send('POST', '/admin/logout', {});
  assert.equal(out.statusCode, 303);
  const again = await send('GET', '/admin');
  assert.equal(again.statusCode, 303);
  assert.equal(again.headers.location, '/admin/login');
});

test('after a wrong password, the right one is refused until the wait is over', async (t) => {
  const { send } = await setUp(t, { wrongGuessDelayMs: 60_000 });
  const wrong = await send('POST', '/admin/login', { form: { password: 'nope' }, cookie: false });
  assert.equal(wrong.statusCode, 401);
  const right = await send('POST', '/admin/login', { form: { password: PASSWORD }, cookie: false });
  assert.equal(right.statusCode, 429);
  assert.match(right.body, /Wait a few seconds and try again/);
  assert.equal(right.headers['set-cookie'], undefined);
});

test('a change with no version is refused as stale, not taken as current', async (t) => {
  const { send, store, logIn } = await setUp(t);
  await logIn();
  const res = await send('POST', '/admin/types/recipe', {
    form: { type_label: 'Dinner', keep_title: 'on', label_title: 'Title', kind_title: 'text', required_title: 'on' },
  });
  assert.equal(res.statusCode, 422);
  assert.match(res.body, /changed since you opened it/);
  assert.equal(store.getType('recipe')?.label, 'Recipe');
  assert.equal(store.getType('recipe')?.fields.length, 3);
});

test('a key change sent from a form opened before the first entry is refused, not saved', async (t) => {
  const { send, store, logIn } = await setUp(t);
  await logIn();
  // The form was opened with no entries, so the key box was there. A script then writes the first entry.
  store.transaction(() => createEntry(store, 'recipe', { title: 'Soup' }));
  const res = await send('POST', '/admin/types/recipe', {
    form: {
      version: '1',
      type_key: 'dinner',
      type_label: 'Recipe',
      keep_title: 'on',
      label_title: 'Title',
      key_title: 'name',
      kind_title: 'text',
      required_title: 'on',
      keep_steps: 'on',
      label_steps: 'Steps',
      kind_steps: 'long_text',
      keep_cook_time: 'on',
      label_cook_time: 'Cook time',
      kind_cook_time: 'number',
    },
  });
  assert.equal(res.statusCode, 422);
  assert.match(res.body, /is frozen, because the type already has entries/);
  assert.equal(res.headers.location, undefined);
  assert.equal(store.getType('recipe')?.fields.find((f) => f.key === 'title')?.key, 'title');
  assert.match(res.body, /<code>title<\/code>/);
});

test('a new type has five blank fields to fill, a type being changed has two', async (t) => {
  const { send, logIn } = await setUp(t);
  await logIn();
  const blanks = async (path: string) => [...(await send('GET', path)).body.matchAll(/name="new_label_\d+"/g)].length;
  assert.equal(await blanks('/admin/new-type'), 5);
  assert.equal(await blanks('/admin/types/recipe'), 2);
});

test('a form sent while logged out changes nothing, and its page sends the same thing once you log in', async (t) => {
  const { send, logIn, store } = await setUp(t, { withRecipe: false });
  const typed = { type_label: 'Mum\'s "best" <recipes>', new_label_0: 'Title', new_kind_0: 'text' };
  const refused = await send('POST', '/admin/types', { form: typed });
  assert.equal(refused.statusCode, 401);
  assert.match(refused.body, /You were logged out, so nothing was saved or changed\. What you sent is kept in this page, so don't close it\./);
  assert.match(refused.body, /<a href="\/admin\/login" target="_blank" rel="noopener">Log in \(opens in a new tab\)<\/a>, then come back here and press Send again\./);
  assert.doesNotMatch(refused.body, /<recipes>/);
  assert.equal(store.listTypes().length, 0);

  const { action, form } = sendAgainForm(refused.body);
  assert.deepEqual(keptIn(form), typed);

  // Pressed before logging in: the same page again, not wrapped a second time.
  const early = await send('POST', action, { form });
  assert.equal(early.statusCode, 401);
  assert.deepEqual(sendAgainForm(early.body), { action, form });

  await logIn();
  const again = await send('POST', action, { form });
  assert.equal(again.statusCode, 303);
  assert.equal(store.listTypes()[0]!.label, typed.type_label);
});

test('no form does anything while logged out', async (t) => {
  const { send, store } = await setUp(t);
  const before = JSON.stringify(store.listTypes());
  for (const url of ['/admin/types', '/admin/types/recipe', '/admin/tokens', '/admin/tokens/x/revoke']) {
    const res = await send('POST', url, { form: { type_label: 'New', name: 'n', access: 'read' }, cookie: false });
    assert.equal(res.statusCode, 401, url);
  }
  assert.equal(JSON.stringify(store.listTypes()), before);
  assert.equal(store.listTokens().length, 0);
  const out = await send('POST', '/admin/logout', { form: {}, cookie: false });
  assert.equal(out.headers.location, '/admin/login', 'logging out twice just goes to the login page');
});

// What the Send again button sends: the page's own hidden box, to the page's own action.
function sendAgainForm(body: string) {
  const action = body.match(/<form method="post" action="([^"]+)">\n<input type="hidden" name="again"/)![1]!;
  const inputs = [...body.matchAll(/<input type="hidden" name="([^"]+)" value="([^"]*)">/g)];
  assert.equal(inputs.length, 1, 'one box, however many were sent');
  return { action, form: { again: inputs[0]![2]! } };
}

function keptIn(form: { again: string }) {
  return Object.fromEntries(new URLSearchParams(Buffer.from(form.again, 'base64url').toString()));
}

const FORM = 'application/x-www-form-urlencoded';
// A form sent as these exact bytes, which `send` with `form` can't do.
const raw = (payload: string, type = FORM) => ({
  method: 'POST' as const,
  url: '/admin/types',
  payload,
  headers: { host: HOST, origin: ORIGIN, 'content-type': type },
});

test('a logged-out page holds one box, so it stays close to the size of what was sent', async (t) => {
  const { app } = await setUp(t);
  for (const box of ['a&', '=&', 'a=&']) {
    const payload = box.repeat(Math.floor(1_000_000 / box.length));
    const res = await app.inject(raw(payload));
    assert.equal(res.statusCode, 401, box);
    assert.match(res.body, /<div role="alert" tabindex="-1" autofocus>/);
    assert.ok(res.body.length < 1_400_000, `${box}: ${res.body.length}`);
  }
});

test('a body that is not a form is not handed back, whatever is in it', async (t) => {
  const { app } = await setUp(t);
  const json = 'application/json';
  for (const [payload, type] of [
    [`[${'{},'.repeat(100_000)}{}]`, json],
    ['{"toString":1}', json],
    ['['.repeat(100_000) + ']'.repeat(100_000), json],
    ['type_label=x', 'text/plain'],
  ] as const) {
    const res = await app.inject(raw(payload, type));
    assert.equal(res.statusCode, 401, payload.slice(0, 20));
    assert.deepEqual(sendAgainForm(res.body).form, { again: '' });
  }
});

test('the biggest form that was accepted still fits when it is sent again, and a bigger one is refused both ways', async (t) => {
  const { app, send, logIn, store } = await setUp(t, { withRecipe: false });
  const rest = 'new_label_0=Title&new_kind_0=text&type_label=Big&filler=';
  const largest = rest + 'x'.repeat(1024 * 1024 - rest.length);
  const refused = await app.inject(raw(largest));
  assert.equal(refused.statusCode, 401);
  const { action, form } = sendAgainForm(refused.body);

  assert.equal((await app.inject(raw(`${largest}x`))).statusCode, 413);
  assert.equal((await app.inject(raw(`again=${Buffer.from(`${largest}x`).toString('base64url')}`))).statusCode, 413);

  await logIn();
  assert.equal((await send('POST', action, { form })).statusCode, 303);
  assert.equal(store.listTypes()[0]?.label, 'Big');
});

test('a box sent with no = reads as an empty one', async (t) => {
  const { app, send, store } = await setUp(t, { withRecipe: false });
  const login = await send('POST', '/admin/login', { form: { password: PASSWORD }, cookie: false });
  const cookie = String(login.headers['set-cookie']).split(';')[0]!;
  const request = raw('type_label=Recipe&&junk&new_label_0=Title&new_kind_0=text&new_required_0');
  const res = await app.inject({ ...request, headers: { ...request.headers, cookie } });
  assert.equal(res.statusCode, 303);
  assert.equal(store.listTypes()[0]?.fields[0]?.required, true);
});

test('the address in the log leads to the admin', async (t) => {
  const { send } = await setUp(t);
  const res = await send('GET', '/', { cookie: false });
  assert.equal(res.statusCode, 303);
  assert.equal(res.headers.location, '/admin');
});

test('an admin page that is not there is a page, and asks for the login first', async (t) => {
  const { send, logIn } = await setUp(t);
  assert.equal((await send('GET', '/admin/nothing', { cookie: false })).headers.location, '/admin/login');
  await logIn();
  const res = await send('GET', '/admin/nothing');
  assert.equal(res.statusCode, 404);
  assert.match(String(res.headers['content-type']), /^text\/html/);
  assert.match(res.body, /There is no such page here/);
});

test('a form the server could not save says so, keeps what was typed, and sends it again', async (t) => {
  const { store, send, logIn } = await setUp(t);
  await logIn();
  const real = store.createEntry;
  store.createEntry = () => {
    throw new Error('database or disk is full');
  };
  const typed = { f_title: 'Soup & "bread"', f_steps: 'one\ntwo' };
  const res = await send('POST', '/admin/types/recipe/entries', { form: typed });
  assert.equal(res.statusCode, 500);
  assert.match(res.body, /Something went wrong on the server, so nothing was saved or changed/);
  assert.match(res.body, /Tell whoever runs sallimmang\. Once they've fixed it, press Send again\./);
  assert.match(res.body, /<div role="alert" tabindex="-1" autofocus>/);
  assert.doesNotMatch(res.body, /disk is full/, 'the reason is for the log');
  const { action, form } = sendAgainForm(res.body);
  assert.equal(action, '/admin/types/recipe/entries');
  assert.deepEqual(keptIn(form), typed);

  store.createEntry = real;
  assert.equal((await send('POST', action, { form })).statusCode, 303);
  assert.deepEqual(store.listEntries('recipe').entries[0]?.data, { title: 'Soup & "bread"', steps: 'one\ntwo' });
});

// The boxes a refused type form points at. The page links to each one by id, and the box says it is invalid and
// is described by the message, which has the id `refusal`.
function boxTag(body: string, id: string): string {
  const tag = body.match(new RegExp(`<(?:input|select)[^>]*\\bid="${id}"[^>]*>`))?.[0];
  assert.ok(tag, `no box with the id ${id} on the page`);
  return tag;
}

const recipeFields = {
  version: '1',
  type_label: 'Recipe',
  keep_title: 'on',
  label_title: 'Title',
  kind_title: 'text',
  required_title: 'on',
  keep_steps: 'on',
  label_steps: 'Steps',
  kind_steps: 'long_text',
  keep_cook_time: 'on',
  label_cook_time: 'Cook time',
  kind_cook_time: 'number',
};

test('a refused new field points at its own box, numbered the way the page draws it', async (t) => {
  const { send, store, logIn } = await setUp(t);
  await logIn();
  // A blank row in the middle is dropped; the page then draws the row that was typed as its first new one.
  const res = await send('POST', '/admin/types/recipe', {
    form: { ...recipeFields, new_label_0: '', new_key_0: '', new_label_1: '2 eggs', new_kind_1: 'text', new_label_2: 'Serves', new_kind_2: 'number' },
  });
  assert.equal(res.statusCode, 422);
  assert.match(res.body, /id="refusal"/);
  assert.match(res.body, /href="#new_key_0"/);
  assert.match(boxTag(res.body, 'new_key_0'), /aria-invalid="true" aria-describedby="refusal"/);
  assert.doesNotMatch(boxTag(res.body, 'new_label_1'), /aria-invalid/);
  assert.equal(store.getType('recipe')?.fields.length, 3);
});

test('a refused type name points at the name box', async (t) => {
  const { send, logIn } = await setUp(t);
  await logIn();
  const res = await send('POST', '/admin/types/recipe', { form: { ...recipeFields, type_label: '   ' } });
  assert.equal(res.statusCode, 422);
  assert.match(res.body, /href="#type_label"/);
  assert.match(boxTag(res.body, 'type_label'), /aria-invalid="true"/);
});

test('a frozen kind is refused with its message only: the page draws no box for it, so no link', async (t) => {
  const { send, store, logIn } = await setUp(t);
  await logIn();
  store.transaction(() => createEntry(store, 'recipe', { title: 'Soup' }));
  const res = await send('POST', '/admin/types/recipe', { form: { ...recipeFields, kind_steps: 'text' } });
  assert.equal(res.statusCode, 422);
  assert.match(res.body, /its kind is frozen/);
  assert.equal(res.body.includes('href="#kind_steps"'), false);
  assert.doesNotMatch(res.body, /aria-invalid="/);
});

test('two fields that can no longer be required are both linked and marked', async (t) => {
  const { send, store, logIn } = await setUp(t);
  await logIn();
  store.transaction(() => createEntry(store, 'recipe', { title: 'Soup' }));
  store.transaction(() => createEntry(store, 'recipe', { title: 'Stew' }));
  const res = await send('POST', '/admin/types/recipe', {
    form: { ...recipeFields, required_steps: 'on', required_cook_time: 'on' },
  });
  assert.equal(res.statusCode, 422);
  assert.match(res.body, /href="#required_steps"/);
  assert.match(res.body, /href="#required_cook_time"/);
  assert.match(boxTag(res.body, 'required_steps'), /aria-invalid="true"/);
  assert.match(boxTag(res.body, 'required_cook_time'), /aria-invalid="true"/);
  assert.doesNotMatch(boxTag(res.body, 'required_title'), /aria-invalid/);
});

// A message that's on the page when it loads is mostly not announced; one the keyboard starts on is read (#36).
const FOCUSED = / tabindex="-1" autofocus>/;

test('the keyboard starts on the message after a save and after a refusal', async (t) => {
  const { send, logIn } = await setUp(t);
  await logIn();
  const saved = await send('GET', '/admin/types/recipe?saved=1');
  assert.match(saved.body, /<div role="status" tabindex="-1" autofocus><p>Saved\.<\/p>/);
  const loaded = await send('GET', '/admin/setup?loaded=1');
  assert.match(loaded.body, /<div role="status" tabindex="-1" autofocus><p>Loaded\.<\/p>/);
  const token = await send('POST', '/admin/tokens', { form: { name: 'website', access: 'read', types: 'recipe' } });
  assert.match(token.body, /<div role="status" tabindex="-1" autofocus>\n<p>Token "website" is made/);
  const refused = await send('POST', '/admin/types', { form: { type_label: 'Recipe', new_label_0: 'Title', new_kind_0: 'text' } });
  assert.equal(refused.statusCode, 422);
  assert.match(refused.body, /<div role="alert" tabindex="-1" autofocus>/);
  const entry = await send('POST', '/admin/types/recipe/entries', { form: { f_title: '' } });
  assert.equal(entry.statusCode, 422);
  assert.match(entry.body, /<div role="alert" tabindex="-1" autofocus>/);
  // Nothing happened yet: nothing to start on.
  assert.doesNotMatch((await send('GET', '/admin/types/recipe')).body, FOCUSED);
});

test('after a wrong password the keyboard starts in the password box, not on the message', async (t) => {
  const { send } = await setUp(t);
  const wrong = await send('POST', '/admin/login', { form: { password: 'nope' }, cookie: false });
  assert.match(wrong.body, /<div role="alert">/);
  assert.equal(wrong.body.match(/ autofocus/g)?.length, 1);
  assert.match(wrong.body, /<input id="password"[^>]* autofocus>/);
});

test('the key line is closed until a refusal is about it, and then it is open', async (t) => {
  const { send, logIn } = await setUp(t, { withRecipe: false });
  await logIn();
  const blank = await send('GET', '/admin/new-type');
  assert.equal(blank.body.includes('<details>'), true);
  assert.doesNotMatch(blank.body, /<details\b[^>]*\sopen\b/);
  const refused = await send('POST', '/admin/types', { form: { type_label: 'Recipe', new_label_0: '밥', new_kind_0: 'text' } });
  assert.equal(refused.statusCode, 422);
  assert.equal(refused.body.split('<details open>').length, 2);
  assert.match(refused.body, /<details open>\s*<summary>[^\n]*<\/summary>\s*<p><label for="new_key_0">/);
});

test('a saved field is folded to one line, and new ones are not', async (t) => {
  const { send, logIn } = await setUp(t, { withRecipe: false });
  await logIn();
  await send('POST', '/admin/types', { form: { type_label: 'Recipe', new_label_0: 'Title', new_kind_0: 'text', new_required_0: 'on', new_label_1: 'Notes', new_kind_1: 'long_text' } });
  const { body } = await send('GET', '/admin/types/recipe');
  assert.equal(body.split('<details class="field">').length, 3);
  assert.match(body, /<summary><b>Title<\/b> <span class="quiet">Text<span class="if-ticked">, required<\/span>/);
  assert.match(body, /<summary><b>Notes<\/b> <span class="quiet">Long text<span class="if-ticked"><\/span><span class="if-unticked">, will be removed when you save<\/span><\/span><\/summary>/);
  assert.doesNotMatch(body, /<details class="field"[^>]*>(?:(?!<\/details>)[\s\S])*New field/);
});

test('a refusal opens the field it is about, and the others still say what will happen to them', async (t) => {
  const { send, logIn } = await setUp(t, { withRecipe: false });
  await logIn();
  await send('POST', '/admin/types', { form: { type_label: 'Recipe', new_label_0: 'Title', new_kind_0: 'text', new_label_1: 'Notes', new_kind_1: 'long_text' } });
  // Title's label is cleared, and Notes' Keep box is unticked.
  const refused = await send('POST', '/admin/types/recipe', {
    form: { version: '1', type_label: 'Recipe', label_title: '', kind_title: 'text', keep_title: 'on', label_notes: 'Notes', kind_notes: 'long_text' },
  });
  assert.equal(refused.statusCode, 422);
  assert.equal(refused.body.split('<details class="field" open>').length, 2);
  assert.match(refused.body, /<details class="field" open>\n<summary><b>title<\/b>/);
  assert.match(refused.body, /<details class="field">\n<summary><b>Notes<\/b> <span class="quiet">Long text<span class="if-ticked">/);
});

test('a form too old to save opens every field, so what was typed can be found', async (t) => {
  const { send, logIn } = await setUp(t, { withRecipe: false });
  await logIn();
  await send('POST', '/admin/types', { form: { type_label: 'Recipe', new_label_0: 'Title', new_kind_0: 'text', new_label_1: 'Notes', new_kind_1: 'long_text' } });
  const stale = await send('POST', '/admin/types/recipe', {
    form: { version: '0', type_label: 'Recipe', label_title: 'Name', kind_title: 'text', keep_title: 'on', label_notes: 'Notes', kind_notes: 'long_text', keep_notes: 'on' },
  });
  assert.equal(stale.statusCode, 422);
  assert.equal(stale.body.split('<details class="field" open>').length, 3);
});

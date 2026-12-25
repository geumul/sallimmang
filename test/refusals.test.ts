// Every refusal a person or a script can get, provoked through the real interface and written down in
// docs/refusals.md, so they can all be read in one go. This test fails when the file no longer says what the code
// says. After changing or adding a refusal: REFUSALS=write npm test
//
// A new refusal only shows up in the file once it has a case here.

import { addWaiting } from '../src/publishing.ts';
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { once } from 'node:events';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { buildApp } from '../src/app.ts';
import { createEntry, deleteEntry, doubledRefusal, updateEntry } from '../src/entries.ts';
import { listenErrorMessage } from '../src/listen-error.ts';
import { momentOf } from '../src/day-time.ts';
import { markOf, valueMark } from '../src/marks.ts';
import { BUSY } from '../src/store-copy.ts';
import { openStore, type Store } from '../src/store.ts';
import { addPerson, logIn, makeLink, secretFor, setPassword } from '../src/people.ts';
import { issueToken } from '../src/tokens.ts';
import { changeType, createType, type FieldChange, turnFormatted } from '../src/types.ts';
import { writeTypeFile, FILE_VERSION } from '../src/type-file.ts';

const file = fileURLToPath(new URL('../docs/refusals.md', import.meta.url));
const main = fileURLToPath(new URL('../src/main.ts', import.meta.url));
const copier = fileURLToPath(new URL('../src/copy.ts', import.meta.url));

const PASSWORD = 'correct horse';
const PASTE_ID = '3f2b8c1a-9d4e-4b7a-8c11-2e5f6a7b8c9d';
const HOST = 'localhost:3000';

type Form = Record<string, string>;
type Sent = { form?: Form; signedIn?: boolean; cookie?: string; origin?: string };

// A fresh app on an empty file, with a way to use the admin and the API.
async function world(t: TestContext) {
  const store: Store = openStore(join(mkdtempSync(join(tmpdir(), 'sallimmang-refusals-')), 'data.sqlite'));
  const app = buildApp({ store, password: PASSWORD, wrongGuessDelayMs: 0 });
  await app.ready();
  let open = true;
  const close = (): void => {
    if (open) store.close();
    open = false;
  };
  t.after(async () => {
    await app.close();
    close();
  });

  const form = (values: Form) => new URLSearchParams(values).toString();
  const login = await app.inject({
    method: 'POST',
    url: '/admin/login',
    headers: { host: HOST, origin: `http://${HOST}`, 'content-type': 'application/x-www-form-urlencoded' },
    payload: form({ password: PASSWORD }),
  });
  const cookie = String(login.headers['set-cookie']).split(';')[0]!;

  async function admin(method: 'GET' | 'POST', url: string, sent: Sent = {}): Promise<string> {
    const headers: Form = { host: HOST, origin: sent.origin ?? `http://${HOST}` };
    if (sent.signedIn !== false) headers.cookie = sent.cookie ?? cookie;
    if (sent.form) headers['content-type'] = 'application/x-www-form-urlencoded';
    const res = await app.inject({ method, url, headers, payload: sent.form && form(sent.form) });
    assert.ok(res.statusCode >= 400, `${method} ${url} was not refused: ${res.statusCode}`);
    if (!String(res.headers['content-type']).startsWith('text/html')) {
      const body = res.json() as { error: string; message: string };
      return `${body.error}: ${body.message}`;
    }
    return wordsOn(res.body);
  }

  const writer = issueToken(store, { name: 'script', access: 'read+write', types: 'every' }).secret;

  type Call = { token?: string | null; body?: unknown; raw?: string | Buffer | Buffer; contentType?: string; origin?: string };
  async function api(method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', url: string, call: Call = {}): Promise<string> {
    const headers: Form = call.origin === undefined ? {} : { origin: call.origin };
    const token = call.token === undefined ? writer : call.token;
    if (token !== null) headers.authorization = `Bearer ${token}`;
    const payload = call.body === undefined ? call.raw : JSON.stringify(call.body);
    if (payload !== undefined) headers['content-type'] = call.contentType ?? 'application/json';
    const res = await app.inject({ method, url: `/api${url}`, headers, payload });
    assert.ok(res.statusCode >= 400, `${method} ${url} was not refused: ${res.statusCode}`);
    const { error } = res.json() as { error: { message: string; fields: { message: string }[] } };
    return [error.message, ...error.fields.map((field) => `- ${field.message}`)].join('\n');
  }

  // A form that is not refused, and the line a page says something happened with.
  const send = (url: string, values: Form) =>
    app.inject({
      method: 'POST',
      url,
      headers: { host: HOST, origin: `http://${HOST}`, cookie, 'content-type': 'application/x-www-form-urlencoded' },
      payload: form(values),
    });
  async function statusOn(url: string): Promise<string> {
    const res = await app.inject({ method: 'GET', url, headers: { host: HOST, cookie } });
    return wordsOn(`<main>${res.body.match(/<div role="status"[^>]*>([\s\S]*?)<\/div>/)![1]!}</main>`);
  }

  // A picture's address is opened by a browser, so what it says is plain text.
  async function picture(url: string): Promise<string> {
    const res = await app.inject({ method: 'GET', url: `/pictures/${url}` });
    assert.ok(res.statusCode >= 400, `${url} was not refused: ${res.statusCode}`);
    return res.body;
  }

  // The entry form of a type with a picture field, which is sent with its files.
  async function upload(url: string, values: Form, files: Record<string, Buffer> = {}, signedIn = true): Promise<string> {
    const body = new FormData();
    for (const [name, value] of Object.entries(values)) body.append(name, value);
    for (const [name, bytes] of Object.entries(files)) body.append(name, new File([new Uint8Array(bytes)], 'photo.jpg'));
    const made = new Response(body);
    const headers: Form = { host: HOST, origin: `http://${HOST}`, 'content-type': made.headers.get('content-type')! };
    if (signedIn) headers.cookie = cookie;
    const res = await app.inject({ method: 'POST', url, headers, payload: Buffer.from(await made.arrayBuffer()) });
    assert.ok(res.statusCode >= 400, `POST ${url} was not refused: ${res.statusCode}`);
    return wordsOn(res.body);
  }

  // A picture added to a formatted text's box: answered as JSON, so what it says is its error.
  // Nothing picked (null) is the empty file box a browser sends.
  async function held(url: string, bytes: Buffer | null, signedIn = true, origin = `http://${HOST}`): Promise<string> {
    const body = new FormData();
    body.append('file_body', bytes === null ? new File([], '') : new File([new Uint8Array(bytes)], 'photo.jpg'));
    const made = new Response(body);
    const headers: Form = { host: HOST, origin, 'content-type': made.headers.get('content-type')! };
    if (signedIn) headers.cookie = cookie;
    const res = await app.inject({ method: 'POST', url, headers, payload: Buffer.from(await made.arrayBuffer()) });
    assert.ok(res.statusCode >= 400, `POST ${url} was not refused: ${res.statusCode}`);
    return (res.json() as { error: string }).error;
  }

  return { store, admin, api, close, send, statusOn, picture, upload, held };
}

// What the page says about the refusal: the paragraphs and field messages of its alert, or of the whole page
// when it has none. What is shown of the data (entry names, saved values, typed text) is only marked, in brackets.
function wordsOn(page: string): string {
  const part = page.match(/<div role="alert"[^>]*>([\s\S]*?)<\/div>/)?.[1] ?? page.match(/<main>([\s\S]*?)<\/main>/)![1]!;
  const marked = part
    .replace(/<textarea[\s\S]*?<\/textarea>/g, ' [the typed text, in a box to copy from]')
    .replace(/<dl>[\s\S]*?<\/dl>/g, '<p>[each field and its saved value]</p>')
    .replace(/<ul>(<li><a href="\/admin\/types\/[^/"]+\/entries\/[^"]+"(?: target="_blank" rel="noopener")?>[^<]*<\/a><\/li>)+<\/ul>/g, '<p>[the entries, by name, as links]</p>');
  return [...marked.matchAll(/<(h1|p|li)(?: [^>]*)?>([\s\S]*?)<\/\1>/g)]
    .map((m) => `${m[1] === 'li' ? '- ' : ''}${unescape(m[2]!.replace(/<[^>]+>/g, '')).replace(/\s+/g, ' ').trim()}`)
    .join('\n');
}

function unescape(text: string): string {
  return text.replaceAll('&#39;', "'").replaceAll('&quot;', '"').replaceAll('&gt;', '>').replaceAll('&lt;', '<').replaceAll('&amp;', '&');
}

const title: FieldChange = { label: 'Title', kind: 'text', required: true };
const minutes: FieldChange = { label: 'Minutes', kind: 'number', required: false };

// A type "recipe" with a required Title and a Minutes field.
function withRecipe(store: Store): void {
  assert.ok(createType(store, { label: 'Recipe', fields: [title, minutes] }).ok);
}

function addRecipe(store: Store, data: Record<string, unknown> = { title: 'Soup' }) {
  const saved = createEntry(store, 'recipe', data);
  assert.ok(saved.ok);
  return saved.entry;
}

// The form for changing "recipe" as the admin would send it, with some boxes altered. `null` unticks or drops one.
function typeForm(changes: Record<string, string | null> = {}, version = 1): Form {
  const form: Record<string, string | null> = {
    version: String(version),
    type_label: 'Recipe',
    keep_title: 'on',
    label_title: 'Title',
    required_title: 'on',
    keep_minutes: 'on',
    label_minutes: 'Minutes',
    ...changes,
  };
  return Object.fromEntries(Object.entries(form).filter((pair): pair is [string, string] => pair[1] !== null));
}

function removeMinutes(store: Store): void {
  const changed = changeType(store, 'recipe', { version: 1, label: 'Recipe', fields: [{ ...title, from: 'title' }] });
  assert.ok(changed.ok);
}

async function collect(t: TestContext): Promise<string> {
  const out: string[] = [
    '# Every refusal',
    '',
    'Written by `test/refusals.test.ts`, so don\'t edit it here. After changing or adding a message, run',
    '`REFUSALS=write npm test`. Names, numbers and ids are the ones the test happened to use.',
  ];
  const section = (name: string) => out.push('', `## ${name}`);
  const say = (when: string, words: string) => {
    const quoted = words
      .replace(/[\\`*_<>[\]]/g, '\\$&')
      .split('\n')
      .map((line) => `> ${line}`)
      .join('\n>\n')
      // Field messages are a list, so they stay together.
      .replace(/(> - .*)\n>\n(?=> - )/g, '$1\n');
    out.push('', `**${when}**`, '', quoted);
  };

  section('Admin: logging in and getting around');
  {
    const { admin } = await world(t);
    say('A form sent from another site', await admin('POST', '/admin/tokens', { origin: 'http://elsewhere.example', form: {} }));
    say('A form sent after being logged out', await admin('POST', '/admin/tokens', { signedIn: false, form: { name: 'n' } }));
    say('A page that does not exist', await admin('GET', '/admin/nothing'));
    say('A wrong password', await admin('POST', '/admin/login', { signedIn: false, form: { password: 'guess' } }));
  }
  {
    const { admin, close } = await world(t);
    close();
    say('Something broke on the server, opening a page', await admin('GET', '/admin'));
    say('Something broke on the server, sending a form', await admin('POST', '/admin/types', { form: { type_label: 'Recipe' } }));
  }
  {
    // Its own app, with the wait switched on, so the second guess lands inside it.
    const store = openStore(join(mkdtempSync(join(tmpdir(), 'sallimmang-refusals-')), 'data.sqlite'));
    const app = buildApp({ store, password: PASSWORD });
    await app.ready();
    t.after(async () => {
      await app.close();
      store.close();
    });
    const guess = () =>
      app.inject({
        method: 'POST',
        url: '/admin/login',
        headers: { host: HOST, origin: `http://${HOST}`, 'content-type': 'application/x-www-form-urlencoded' },
        payload: 'password=guess',
      });
    await guess();
    say('Another try straight after a wrong password', wordsOn((await guess()).body));
  }

  section('Admin: logging in, once there are people');
  {
    const { admin, store } = await world(t);
    const added = addPerson(store, { name: 'Bo', kind: 'editor' });
    assert.ok(added.ok);
    const link = `/admin/link/${makeLink(store, added.person.id, null)}`;
    const login = (form: Form) => admin('POST', '/admin/login', { signedIn: false, form });
    say('A name and a password that do not go together', await login({ name: 'Bo', password: 'guess' }));
    say('No name, and not the server password', await login({ name: '', password: 'guess' }));
    // As many as may wait, all at once, and one more.
    const flood = Array.from({ length: 60 }, (_, i) => login({ name: `n${i}`, password: 'guess' }));
    const busy = (await Promise.all(flood)).filter((words) => words.includes('Too many people'));
    assert.ok(busy.length > 0);
    say('More logins at once than can be checked', busy[0]!);
    const choose = (password: string, same = password) => admin('POST', link, { signedIn: false, form: { password, same } });
    say('A new password that is too short', await choose('ninechars'));
    say('The same again is something else', await choose('a long password', 'a long passwrod'));
    say('A link that was used, replaced, ran out or never was one', await admin('GET', '/admin/link/nothing', { signedIn: false }));
    const hers = makeLink(store, added.person.id, null)!;
    assert.ok((await setPassword(store, hers, 'a long password')).ok);
    const cookie = `sallimmang_admin=${await logIn(store, 'Bo', 'a long password')}`;
    say("An editor at an owner's page", await admin('GET', '/admin/tokens', { cookie }));
  }

  section('Admin: people');
  {
    const { store, admin } = await world(t);
    const add = (name: string) => admin('POST', '/admin/people', { form: { form: 'x', name, kind: 'editor' } });
    const bo = addPerson(store, { name: 'Bo', kind: 'editor' });
    const dee = addPerson(store, { name: 'Dee', kind: 'owner' });
    assert.ok(bo.ok && dee.ok);
    say('No name', await add(' '));
    say('A name that is too long', await add('x'.repeat(61)));
    say('A name the pages use for something else', await add('Admin'));
    say('A name somebody has', await add('bo'));
    const cleo = addPerson(store, { name: 'Cleo Kim', kind: 'editor' });
    assert.ok(cleo.ok);
    makeLink(store, cleo.person.id, null, secretFor('x', 'new cleo'));
    say('The form for somebody new, sent a second time when they have another name by now', await admin('POST', '/admin/people', { form: { form: 'x', name: 'Cleo', kind: 'owner' } }));
    say('A new link from a page that is too old', await admin('POST', `/admin/people/${bo.person.id}`, { form: { form: 'x', seen: 'x' } }));
    assert.ok((await setPassword(store, makeLink(store, dee.person.id, null)!, 'a long password')).ok);
    const cookie = `sallimmang_admin=${await logIn(store, 'Dee', 'a long password')}`;
    say('An owner making themselves an editor (only a hand-made request can do this)', await admin('POST', `/admin/people/${dee.person.id}`, { cookie, form: { kind: 'editor' } }));
    store.takeOut(dee.person.id);
    say('The name of somebody who was taken out', await add('Dee'));
    say('Changing somebody who was taken out', await admin('POST', `/admin/people/${dee.person.id}`, { form: { name: 'Dee Kim' } }));
    say('Nothing ticked under what somebody left', await admin('POST', `/admin/people/${dee.person.id}/out`, { form: {} }));
    say('Letting somebody back in from a page that is too old', await admin('POST', `/admin/people/${dee.person.id}`, { form: { back: 'yes', kind: 'editor', form: 'x', seen: 'x' } }));
    say('Letting somebody back in who is in', await admin('POST', `/admin/people/${bo.person.id}`, { form: { back: 'yes', kind: 'editor', form: 'x', seen: 'x' } }));
  }

  section('Admin: tokens');
  {
    const { admin } = await world(t);
    say('No name', await admin('POST', '/admin/tokens', { form: { name: ' ', access: 'read' } }));
    say('No access chosen (only a hand-made request can do this)', await admin('POST', '/admin/tokens', { form: { name: 'n' } }));
  }
  {
    const { admin, store } = await world(t);
    withRecipe(store);
    const make = (extra: Form) => admin('POST', '/admin/tokens', { form: { name: 'n', access: 'read', ...extra } });
    say('No type ticked', await make({}));
    say("A ticked type's key changed after the page was opened", await make({ types: 'dish' }));
    say('A preview token when no type can be saved without publishing', await make({ access: 'preview', types: 'recipe' }));
  }

  section('Admin: making a type');
  {
    const { admin, store } = await world(t);
    const make = (form: Form) => admin('POST', '/admin/types', { form: { type_label: 'Recipe', ...form } });
    say('No name', await make({ type_label: '' }));
    say('A name no key can be made from', await make({ type_label: '살림' }));
    say('A key with characters it cannot have', await make({ type_key: 'My Recipes' }));
    say('A field label no key can be made from', await make({ new_label_0: '2 eggs', new_kind_0: 'text' }));
    say('A new field with a kind picked and no Label', await make({ new_label_0: 'Title', new_kind_0: 'text', new_label_1: '', new_kind_1: 'number' }));
    say(
      'Two fields with one key',
      await make({ new_label_0: 'Title', new_kind_0: 'text', new_label_1: 'title', new_kind_1: 'text' }),
    );
    say('A kind that is not on the menu (only a hand-made request can do this)', await make({ new_label_0: 'Colour', new_kind_0: 'colour' }));
    say('A reference with nothing picked under Points at', await make({ new_label_0: 'Cook', new_kind_0: 'reference', new_target_0: '' }));
    withRecipe(store);
    say('A key another type has', await make({}));
  }

  section('Admin: changing a type');
  {
    const { admin, store } = await world(t);
    withRecipe(store);
    assert.ok(createType(store, { label: 'Book', fields: [] }).ok);
    const change = (form: Form) => admin('POST', '/admin/types/recipe', { form });
    say('Somebody changed the type since this form was opened', await change(typeForm({}, 0)));
    say('No name', await change(typeForm({ type_label: '' })));
    say('No name on a field', await change(typeForm({ label_minutes: '' })));
    say('A key another type has', await change(typeForm({ type_key: 'book' })));
    removeMinutes(store);
    say(
      'A new field with the key of a removed one',
      await change(typeForm({ new_label_0: 'Minutes', new_kind_0: 'number', keep_minutes: null }, 2)),
    );
  }
  {
    const { admin, store } = await world(t);
    withRecipe(store);
    // The form below was opened before the first entry, so it still offers keys and kinds.
    addRecipe(store);
    const change = (form: Form) => admin('POST', '/admin/types/recipe', { form });
    say('A new key for the type, after its first entry', await change(typeForm({ type_key: 'dish' })));
    say('A new key for a field, after the first entry', await change(typeForm({ key_minutes: 'cook_time' })));
    say('A new kind for a field, after the first entry', await change(typeForm({ kind_minutes: 'text' })));
    addRecipe(store);
    say('Making a field required while entries have it empty', await change(typeForm({ required_minutes: 'on' })));
    say(
      'Adding a required field to a type with entries',
      await change(typeForm({ new_label_0: 'Source', new_kind_0: 'text', new_required_0: 'on' })),
    );
    for (let i = 0; i < 19; i++) addRecipe(store);
    say('The same with more than twenty entries in the way', await change(typeForm({ required_minutes: 'on' })));
  }
  {
    const { admin, store } = await world(t);
    withRecipe(store);
    addRecipe(store);
    removeMinutes(store);
    const form = typeForm({ keep_minutes: null, back_minutes: 'on', required_minutes: 'on' }, 2);
    say('Bringing a removed field back as required', await admin('POST', '/admin/types/recipe', { form }));
  }

  {
    const { admin, store } = await world(t);
    assert.ok(createType(store, { label: 'Person', fields: [{ label: 'Name', kind: 'text', required: false }] }).ok);
    const cook: FieldChange = { label: 'Cook', kind: 'reference', required: true, target: 'person' };
    assert.ok(createType(store, { label: 'Recipe', fields: [cook] }).ok);
    // The form can't make a reference yet, so the circle is made the way a script's file would.
    const file = (types: object[]) => {
      const fd = { file: JSON.stringify({ sallimmang: FILE_VERSION, types }), seen: '{"person":1,"category":0}' };
      return admin('POST', '/admin/load-types/yes', { form: fd });
    };
    const reference = (key: string, label: string, target: string) => ({ key, label, kind: 'reference', required: true, target });
    say(
      'Required on a reference back to its own type (from a type file)',
      await file([{ key: 'category', label: 'Category', fields: [reference('part_of', 'Part of', 'category')] }]),
    );
    say(
      'Required on both of two types that point at each other (from a type file)',
      await file([{ key: 'person', label: 'Person', fields: [{ key: 'name', label: 'Name', kind: 'text' }, reference('dish', 'Signature dish', 'recipe')] }]),
    );
    say(
      'A reference to a type that is nowhere (from a type file)',
      await file([{ key: 'category', label: 'Category', fields: [reference('owner', 'Owner', 'household')] }]),
    );
  }

  section('Admin: ticking "No two the same" over values that are there');
  {
    const { store } = await world(t);
    const fields: FieldChange[] = [{ label: 'Title', kind: 'text', required: true }, { label: 'Web address', kind: 'text', required: false }];
    assert.ok(createType(store, { label: 'Article', fields }).ok);
    assert.ok(createEntry(store, 'article', { title: 'One', web_address: 'budget ' }).ok);
    assert.ok(createEntry(store, 'article', { title: 'Two', web_address: 'budget' }).ok);
    const tick = changeType(store, 'article', {
      version: 1,
      label: 'Article',
      fields: [{ ...fields[0]!, from: 'title' }, { ...fields[1]!, from: 'web_address', unique: true }],
    });
    assert.ok(!tick.ok);
    say('Ticking it where two entries have the same value, once the ends are taken off', tick.ok ? '' : tick.message);
    // Bringing back a removed entry whose value another one holds now (#219). Its own world: the ticked field has to exist.
    const { store: later } = await world(t);
    assert.ok(createType(later, { label: 'Article', fields }).ok);
    assert.ok(
      changeType(later, 'article', {
        version: 1,
        label: 'Article',
        fields: [{ ...fields[0]!, from: 'title' }, { ...fields[1]!, from: 'web_address', unique: true }],
      }).ok,
    );
    assert.ok(createEntry(later, 'article', { title: 'Budget', web_address: 'budget' }).ok);
    const held = doubledRefusal(later, later.getType('article')!, { title: 'Back', web_address: 'budget' }, undefined, { title: 'Back', web_address: 'budget' });
    say('Bringing back an entry whose web address another one holds now', held?.ok === false && 'fields' in held ? held.fields[0]!.message : '');
  }

  section('Admin: the settings of a field');
  {
    const { store } = await world(t);
    const set = createType(store, { label: 'Article', fields: [{ label: 'Title', kind: 'text', required: true, note: 'a'.repeat(301) }] });
    say('A note that goes on too long', set.ok ? '' : set.message);
  }

  section('Admin: the order of fields');
  {
    const { admin, store } = await world(t);
    withRecipe(store);
    say('The type changed since the page was opened, or a button was pressed twice', await admin('POST', '/admin/types/recipe/order', { form: { version: '9', down: 'title' } }));
  }

  section('Admin: turning long text into formatted text');
  {
    const { admin, store } = await world(t);
    const fields: FieldChange[] = [{ label: 'Title', kind: 'text', required: true }, { label: 'Body', kind: 'long_text', required: false }];
    assert.ok(createType(store, { label: 'Article', fields }).ok);
    assert.ok(createEntry(store, 'article', { title: 'Soup', body: '*' }).ok);
    const press = (field: string, version = 1) =>
      admin('POST', `/admin/types/article/fields/${field}/format`, { form: { version: String(version) } });
    say("A field that isn't long text (only a hand-made request can do this)", await press('title'));
    say('The type changed since the page asking was opened', await press('body', 9));
    const change = fields.map((field) => ({ ...field, from: field.label.toLowerCase() }));
    const loaded = changeType(store, 'article', { version: 1, label: 'Article', fields: [change[0]!, { ...change[1]!, kind: 'rich_text' }] });
    assert.ok(!loaded.ok);
    say("A type file from a sallimmang where it's formatted text already", loaded.message);
    assert.ok(changeType(store, 'article', { version: 1, label: 'Article', fields: [change[0]!] }).ok);
    say('The field was removed since', await press('body', 2));
    assert.ok(createType(store, { label: 'Note', fields }).ok);
    assert.ok(createEntry(store, 'note', { title: 'Soup', body: 'Boil.' }).ok);
    assert.ok(turnFormatted(store, 'note', 'body', 1).ok);
    const old = changeType(store, 'note', { version: 2, label: 'Note', fields: change });
    assert.ok(!old.ok);
    say('A type file saved before the field was turned into formatted text', old.message);
  }

  section("Admin: removing a removed field's values");
  {
    const { admin, store } = await world(t);
    withRecipe(store);
    const press = (version: number) =>
      admin('POST', '/admin/types/recipe/fields/minutes/purge', { form: { version: String(version) } });
    say('A field that was never removed (only a hand-made request can do this)', await press(store.getType('recipe')!.version));
    addRecipe(store, { title: 'Soup', minutes: 20 });
    removeMinutes(store);
    say('The type changed since the page asking was opened', await press(1));
  }

  section('Admin: loading types from a file');
  {
    const { store, admin } = await world(t);
    const load = (file: string) => admin('POST', '/admin/load-types', { form: { file } });
    const recipe = (more: object) => JSON.stringify({ sallimmang: 1, types: [{ key: 'recipe', label: 'Recipe', fields: [], ...more }] });
    const field = (more: object) => recipe({ fields: [{ key: 'title', label: 'Title', kind: 'text', ...more }] });
    say('No file picked, or an empty one', await load(''));
    say('Not JSON', await load('{ "sallimmang": 1, '));
    say('Some other file', await load('{ "name": "sallimmang" }'));
    say('Not UTF-8', await admin('POST', '/admin/load-types', { form: { not_utf8: '1' } }));
    say('From a newer sallimmang', await load(`{ "sallimmang": ${FILE_VERSION + 1}, "types": [] }`));
    say('Changed by hand: the number at the top', await load('{ "sallimmang": "1", "types": [] }'));
    say('Changed by hand: no list of types', await load('{ "sallimmang": 1 }'));
    say('Changed by hand: an empty list', await load('{ "sallimmang": 1, "types": [] }'));
    say('Changed by hand: a type that is not an object', await load('{ "sallimmang": 1, "types": ["recipe"] }'));
    say('Changed by hand: a type with no fields list', await load(recipe({ fields: null })));
    say('Changed by hand: a field that is not an object', await load(recipe({ fields: ['title'] })));
    say('Changed by hand: a misspelled name', await load(field({ requierd: true })));
    say('Changed by hand: something missing', await load(field({ label: undefined })));
    say('Changed by hand: "true" in quotes', await load(field({ required: 'true' })));
    say('Changed by hand: the same key twice', await load(recipe({ fields: [1, 2].map(() => ({ key: 'title', label: 'Title', kind: 'text' })) })));
    say('Asks for something the type rules refuse', await load(field({ kind: 'colour' })));
    say('A yes or no in a file that says version 1 (changed by hand)', await load(field({ kind: 'yes_no' })));
    say('A date in a file that says version 2 (changed by hand)', await load('{ "sallimmang": 2, "types": [{ "key": "recipe", "label": "Recipe", "fields": [{ "key": "title", "label": "Title", "kind": "date", "required": false }] }] }'));
    // Choice fields need the version a choice came in with, so these files say FILE_VERSION at the top.
    const choiceFile = (choices: object[]) =>
      JSON.stringify({ sallimmang: FILE_VERSION, types: [{ key: 'recipe', label: 'Recipe', fields: [{ key: 'title', label: 'Title', kind: 'choice', required: false, choices }] }] });
    say('A choice field with no choices in the file', await load(choiceFile([])));
    say('A choice with no name in the file', await load(choiceFile([{ key: 'soup', label: '' }])));
    say('A choice key that is not a key, in the file', await load(choiceFile([{ key: 'Soup Bowl', label: 'Soup' }])));
    // A removed field's choices are checked too: a bad one would block bringing the field back.
    const removedChoiceFile = JSON.stringify({ sallimmang: FILE_VERSION, types: [{ key: 'recipe', label: 'Recipe', fields: [{ key: 'title', label: 'Title', kind: 'choice', required: false, removed: true, choices: [{ key: 'Soup Bowl', label: 'Soup' }] }] }] });
    say('A removed choice field whose choice key is not a key, in the file', await load(removedChoiceFile));

    say('Publishing in a file that says version 7 (changed by hand)', await load(JSON.stringify({ sallimmang: 7, types: [{ key: 'recipe', label: 'Recipe', publishing: true, fields: [] }] })));
    say('"No two the same" in a file that says version 7 (changed by hand)', await load(JSON.stringify({ sallimmang: 7, types: [{ key: 'recipe', label: 'Recipe', fields: [{ key: 'title', label: 'Title', kind: 'text', required: false, unique: true }] }] })));

    withRecipe(store);
    addRecipe(store);
    const required = recipe({ fields: [{ key: 'title', label: 'Title', kind: 'text', required: true }, { key: 'minutes', label: 'Minutes', kind: 'number', required: true }] });
    say('Asks for something the entries here don\'t meet', await load(required));
    say('The type here changed after the preview', await admin('POST', '/admin/load-types/yes', { form: { file: field({}), seen: '{"recipe":0}' } }));
    const type = store.getType('recipe')!;
    store.updateType('recipe', { label: type.label, fields: type.fields, publishing: true });
    const waits = store.listEntries('recipe').entries[0]!;
    store.putWaiting({ type: 'recipe', id: waits.id, isNew: false, data: { title: 'Stew' }, was: { title: { mark: '', by: 'admin', at: '' } } }, true);
    say('A file that turns publishing off while something waits', await load(writeTypeFile([{ ...type, publishing: false }])));
    const there = store.getType('recipe')!;
    const unticked: Form = { version: String(there.version), type_label: 'Recipe', keep_title: 'on', label_title: 'Title', kind_title: 'text', keep_minutes: 'on', label_minutes: 'Minutes', kind_minutes: 'number' };
    say('Unticking publishing while something waits', await admin('POST', '/admin/types/recipe', { form: unticked }));
    // The preview page's address (#248), sent with publishing kept on so only the address is wrong.
    const kept = { ...unticked, publishing: 'on' };
    say('A preview page address with no {id} in it', await admin('POST', '/admin/types/recipe', { form: { ...kept, preview_address: 'https://preview.example.com/preview' } }));
    say('A preview page address that is not a web address', await admin('POST', '/admin/types/recipe', { form: { ...kept, preview_address: 'preview.example.com/?id={id}' } }));
    say('A preview page address that is not http or https', await admin('POST', '/admin/types/recipe', { form: { ...kept, preview_address: 'ftp://example.com/?id={id}' } }));
    say('A preview page address with one slash after https:', await admin('POST', '/admin/types/recipe', { form: { ...kept, preview_address: 'https:/x.example/?id={id}' } }));
    say('A preview page address over 2048 letters', await admin('POST', '/admin/types/recipe', { form: { ...kept, preview_address: `https://x.example/${'a'.repeat(2100)}?id={id}` } }));
  }

  section('Admin: entries');
  {
    const { admin, store } = await world(t);
    withRecipe(store);
    const add = (form: Form) => admin('POST', '/admin/types/recipe/entries', { form });
    say('A required box left empty, and a number box with words in it', await add({ f_title: '', f_minutes: 'ten' }));
    say('A whole number too big to keep exactly', await add({ f_title: 'Soup', f_minutes: '9007199254740993' }));
    assert.ok(createType(store, { label: 'Diary', fields: [{ label: 'Day', kind: 'date', required: false }, { label: 'Starts', kind: 'date_time', required: false }] }).ok);
    say('A date that is not a real day', await admin('POST', '/admin/types/diary/entries', { form: { f_day: '2026-02-31' } }));
    say('A day and time that is not one', await admin('POST', '/admin/types/diary/entries', { form: { f_starts: '2026-12-24 7pm' } }));

    assert.ok(createType(store, { label: 'Article', fields: [{ label: 'Body', kind: 'rich_text', required: false }] }).ok);
    for (const [what, text] of [
      ['a real star in it', 'The pier\n\n5 * 3'],
      ['bold that never ends', '**The pier'],
      ['too many stars', '****The pier'],
      ['a list written with stars', '* one\n* two'],
      ['a heading of the wrong size', '# The pier'],
      ['a table', '| a | b |'],
      ['a picture from somewhere else', '![The pier](https://example.com/pier.jpg)'],
      ['a picture in a list', '- ![The pier](picture:abc)'],
      ['a picture that is not here', '![The pier](picture:abc)'],
      ['more pictures than a text can have', '![](picture:abc)\n'.repeat(201)],
      ['a list in a list', '- one\n  - two'],
      ['a heading in a list', '- one\n  ## two'],
      ['an empty item', '- one\n- '],
      ['a year that reads as a list', '1986. A good year'],
      ['a list in a quote', '> one\n> - two'],
      ['a \\ that does nothing', 'C:\\temp'],
      ['a real ] in it', 'The pier [1]'],
      ['a [ that never ends', 'The pier [1'],
      ['a [ in the words of a link', '[The [pier](https://example.com)'],
      ['a link with no words', '[ ](https://example.com)'],
      ['a link to somewhere else than the web or a mail address', '[The pier](www.example.com)'],
    ] as const) {
      say(`Formatted text with ${what}`, await admin('POST', '/admin/types/article/entries', { form: { r_body: '1', f_body: text } }));
    }
    say(
      'Pasting a row with a picture that is not here',
      await admin('POST', '/admin/types/article/entries/paste', { form: { id: '33333333-3333-4333-8333-333333333333', text: 'Body\n![The pier](picture:abc)' } }),
    );

    const entry = addRecipe(store);
    const url = `/admin/types/recipe/entries/${entry.id}`;
    assert.ok(updateEntry(store, 'recipe', entry.id, 1, { minutes: 5 }).ok);
    say(
      'Saving an entry somebody else saved in the meantime',
      await admin('POST', url, { form: { version: '1', f_title: 'Stew', f_minutes: '' } }),
    );
    say('Deleting an entry somebody else saved in the meantime', await admin('POST', `${url}/delete`, { form: { version: '1' } }));
    removeMinutes(store);
    say(
      'Saving text typed into a field that was removed in the meantime',
      await admin('POST', url, { form: { version: '2', f_title: 'Soup', f_minutes: '45' } }),
    );
    assert.ok(deleteEntry(store, 'recipe', entry.id, 2, 'every').ok);
    say('Saving an entry somebody deleted in the meantime', await admin('POST', url, { form: { version: '2', f_title: 'Stew' } }));
    say('Opening an entry that was deleted', await admin('GET', url));
    say('A form with more than 1 MB of text', await admin('POST', '/admin/types/recipe/entries', { form: { f_title: 'x'.repeat(1_100_000) } }));
    const twice = { id: '44444444-4444-4444-8444-444444444444', f_title: 'Harbuor' };
    store.createEntry('recipe', { title: 'Harbuor' }, twice.id);
    say('Back after adding an entry, something changed, and Add pressed again', await admin('POST', '/admin/types/recipe/entries', { form: { ...twice, f_title: 'Harbour' } }));
  }


  {
    const { admin, api, store } = await world(t);
    assert.ok(createType(store, { label: 'Person', fields: [{ label: 'Name', kind: 'text', required: false }] }).ok);
    const cook: FieldChange = { label: 'Cook', kind: 'reference', required: false, target: 'person' };
    assert.ok(createType(store, { label: 'Recipe', fields: [title, cook] }).ok);
    const ana = createEntry(store, 'person', { name: 'Ana' });
    assert.ok(ana.ok);
    const soup = addRecipe(store, { title: 'Soup', cook: ana.entry.id });
    const url = `/admin/types/person/entries/${ana.entry.id}/delete`;
    say('A picked entry that was deleted before the form was sent', await admin('POST', '/admin/types/recipe/entries', { form: { f_title: 'Stew', f_cook: 'nobody' } }));
    say('A reference sent as a number', await api('POST', '/types/recipe/entries', { body: { data: { title: 'Stew', cook: 7 } } }));
    say('Deleting an entry something points at', await admin('POST', url, { form: { version: '1' } }));
    addRecipe(store, { title: 'Bread', cook: ana.entry.id });
    say('The same from a script', await api('DELETE', `/types/person/entries/${ana.entry.id}?version=1`));
    assert.ok(soup.id);
    assert.ok(changeType(store, 'recipe', { version: 1, label: 'Recipe', fields: [{ ...title, from: 'title' }] }).ok);
    say('Deleting an entry that a removed field points at', await admin('POST', url, { form: { version: '1' } }));

    // A token for people and not for recipes: what it can't open is counted, never named.
    const forPeople = issueToken(store, { name: 'people', access: 'read+write', types: ['person'] }).secret;
    const byToken = () => api('DELETE', `/types/person/entries/${ana.entry.id}?version=1`, { token: forPeople });
    say('Deleting an entry that only entries the token can\'t see point at', await byToken());
    assert.ok(createType(store, { label: 'Pet', fields: [{ label: 'Name', kind: 'text', required: false }, { label: 'Owner', kind: 'reference', required: false, target: 'person' }] }).ok);
    assert.ok(createEntry(store, 'pet', { name: 'Rex', owner: ana.entry.id }).ok);
    const forPets = issueToken(store, { name: 'pets', access: 'read+write', types: ['person', 'pet'] }).secret;
    say('The same, with some the token can see too', await api('DELETE', `/types/person/entries/${ana.entry.id}?version=1`, { token: forPets }));
  }

  section('Admin: publishing a change');
  {
    const { admin, store } = await world(t);
    assert.ok(createType(store, { label: 'Recipe', fields: [title, minutes], publishing: true }).ok);
    const soup = addRecipe(store, { title: 'Soup', minutes: 10 });
    const url = `/admin/types/recipe/entries/${soup.id}`;
    // The form as it was opened on the entry, with something typed.
    const sent = (typed: Form = {}): Form => ({
      version: '1',
      w: '0',
      m_title: markOf('Soup'),
      f_title: 'Soup',
      m_minutes: markOf('10'),
      f_minutes: '10',
      publish: '1',
      ...typed,
    });
    say('Publishing a change that is not fit to publish', await admin('POST', url, { form: sent({ f_title: '' }) }));
    const writes = (data: Record<string, unknown>) => assert.ok(updateEntry(store, 'recipe', soup.id, store.getEntry('recipe', soup.id)!.version, data).ok);
    writes({ title: 'Soup', minutes: 20 });
    say('Publishing from a page somebody has saved since', await admin('POST', url, { form: sent({ f_title: 'Stew' }) }));
    store.putWaiting({ type: 'recipe', id: soup.id, isNew: false, data: { minutes: 15 }, was: { minutes: { mark: '', by: 'admin', at: '' } } }, true);
    const now = { version: '2', w: String(store.getWaiting('recipe', soup.id)!.version), m_minutes: markOf('15'), f_minutes: '15' };
    say('Publishing over a box that was changed for apps since', await admin('POST', url, { form: sent(now) }));
    const asked = String(store.getWaiting('recipe', soup.id)!.version);
    store.putWaiting({ type: 'recipe', id: soup.id, isNew: false, data: { minutes: 16 }, was: { minutes: { mark: '', by: 'admin', at: '' } } }, true);
    say('Throwing away what has changed since the page asked', await admin('POST', `${url}/throw-away`, { form: { w: asked } }));
    const thrown = store.getWaiting('recipe', soup.id)!.version;
    store.throwWaiting('recipe', soup.id, 'admin');
    store.putWaiting({ type: 'recipe', id: soup.id, isNew: false, data: { minutes: 17 }, was: { minutes: { mark: '', by: 'admin', at: '' } } }, true);
    say('Bringing back over a newer change to the same box', await admin('POST', `${url}/bring-back`, { form: { v: String(thrown) } }));
    store.removeWaiting(soup.id);
    const type = store.getType('recipe')!;
    const there2 = store.getType('recipe')!;
    store.markUnpublished(soup.id, 'admin');
    say('Unticking publishing while something is unpublished', await admin('POST', '/admin/types/recipe', { form: { version: String(there2.version), type_label: 'Recipe', keep_title: 'on', label_title: 'Title', kind_title: 'text', keep_minutes: 'on', label_minutes: 'Minutes', kind_minutes: 'number' } }));
    store.removeUnpublished(soup.id);
    store.updateType('recipe', { label: type.label, fields: type.fields, publishing: false });
    say('Saving from a page opened before publishing was turned off', await admin('POST', url, { form: sent() }));
  }

  section('Admin: an entry that goes out at a time');
  {
    const { admin, store } = await world(t);
    assert.ok(createType(store, { label: 'Recipe', fields: [title, minutes], publishing: true }).ok);
    const soup = addRecipe(store, { title: 'Soup', minutes: 10 });
    const url = `/admin/types/recipe/entries/${soup.id}`;
    const wait = (data: Record<string, unknown>, mark = markOf('Soup')) =>
      store.putWaiting({ type: 'recipe', id: soup.id, isNew: false, data, was: Object.fromEntries(Object.keys(data).map((key) => [key, { mark, by: 'admin' as const, at: '' }])) }, true).version;
    const w = wait({ title: 'Broth' }, valueMark('Soup'));
    const seen = (more: Form = {}): Form => ({ version: '1', w: String(w), ...more });
    const set = (due: string) => {
      store.putTimed({ id: soup.id, type: 'recipe', due: momentOf(due).toISOString(), by: 'admin' });
      return String(store.getTimed(soup.id)!.n);
    };
    const when = (typed: string, more: Form = {}) => admin('POST', `${url}/time`, { form: seen({ f_when: typed, ...more }) });
    say('No time picked for an entry to go out', await when(''));
    say('Something else than a day and a time', await when('tomorrow'));
    // The clock is in the sentence, and it's another one each time.
    say('A time that has passed', (await when('2020-01-01 06:00')).replace(/It's \d\d:\d\d on \d+ \w+ \d{4}/, "It's 14:20 on 23 Dec 2026"));
    say('A time after somebody has saved', await when('9000-01-01 06:00', { version: '2' }));
    const first = set('9000-01-01T06:00');
    set('9000-01-02T07:00');
    say('Changing a time that somebody has changed', await when('9000-01-01 08:00', { n: first }));
    say('Taking off a time that somebody has changed', await admin('POST', `${url}/time/off`, { form: seen({ n: first }) }));
    say('Publishing now instead of a time that somebody has changed', await admin('POST', `${url}/publish`, { form: seen({ n: first }) }));
    store.removeTimed(soup.id);
    say('Changing a time that somebody has taken off', await when('9000-01-01 08:00', { n: first }));
    const empty = wait({ title: null }, valueMark('Soup'));
    say('A time for a change that is not fit to publish', await when('9000-01-01 06:00', { w: String(empty) }));
    const moved = wait({ title: 'Broth' }, valueMark('Stew'));
    say('A time for a box that was changed for apps since', await when('9000-01-01 06:00', { w: String(moved) }));
  }

  section('Admin: an entry taken off the site');
  {
    const { admin, store } = await world(t);
    assert.ok(createType(store, { label: 'Recipe', fields: [title, minutes], publishing: true }).ok);
    const soup = addRecipe(store, { title: 'Soup', minutes: 10 });
    const url = `/admin/types/recipe/entries/${soup.id}`;
    const mark = store.markUnpublished.bind(store);
    store.putWaiting({ type: 'recipe', id: soup.id, isNew: false, data: { title: 'Broth' }, was: { title: { mark: '', by: 'admin', at: '' } } }, true);
    store.markUnpublished(soup.id, 'admin');
    const fix = { version: '1', m_title: markOf('Soup'), f_title: 'Soop', m_minutes: markOf('10'), f_minutes: '12' };
    say("Fixing what's published after it was unpublished", await admin('POST', `${url}/published`, { form: fix }));
    store.removeUnpublished(soup.id);
    say("Fixing what's published, with a required box empty", await admin('POST', `${url}/published`, { form: { ...fix, f_title: '' } }));
    store.removeWaiting(soup.id);
    store.markUnpublished = () => {
      throw Object.assign(new Error('database is locked'), { errcode: 5 });
    };
    say('Unpublishing while another program is using the file', await admin('POST', `${url}/unpublish`));
    store.markUnpublished = mark;
    assert.ok(updateEntry(store, 'recipe', soup.id, 1, { title: 'Stew', minutes: 10 }).ok);
    const seen = (more: Form = {}): Form => ({ version: '2', w: '0', u: String(store.getUnpublished(soup.id)!.n), ...more });
    store.markUnpublished(soup.id, 'admin');
    const first = seen();
    say('Publishing it again after somebody has saved', await admin('POST', `${url}/publish`, { form: seen({ version: '1' }) }));
    store.removeUnpublished(soup.id);
    store.markUnpublished(soup.id, 'admin');
    say('Publishing it again after it was published and unpublished', await admin('POST', `${url}/publish`, { form: first }));
    store.putWaiting({ type: 'recipe', id: soup.id, isNew: false, data: { title: 'Broth' }, was: { title: { mark: '', by: 'admin', at: '' } } }, true);
    say('Putting an earlier save back over a change that waits', await admin('POST', `${url}/saves/1`, { form: { version: '2' } }));
    store.removeWaiting(soup.id);
    store.removeUnpublished(soup.id);
    say('Putting an earlier save back from a page that said apps would not get it', await admin('POST', `${url}/saves/1`, { form: { version: '2', u: '1' } }));
    // The version moves with nobody saving, as when what it points at is published again.
    const form = { version: '1', w: '0', m_title: markOf('Stew'), f_title: 'Broth', m_minutes: markOf('10'), f_minutes: '10', publish: '1' };
    say('Publishing from a page where only the version has moved since', await admin('POST', url, { form }));
    store.deleteEntry('recipe', soup.id, 2);
    const type = store.getType('recipe')!;
    store.updateType('recipe', { label: type.label, fields: type.fields, publishing: false });
    say('Bringing one back from a page opened before publishing was turned off', await admin('POST', `/admin/types/recipe/entries/deleted/${soup.id}`, { form: { version: '2', off: '1' } }));
  }

  section('Admin: an entry that was never published');
  {
    const { admin, store } = await world(t);
    assert.ok(createType(store, { label: 'Dish', fields: [title], publishing: true }).ok);
    const dish: FieldChange = { label: 'Dish', kind: 'reference', required: false, target: 'dish' };
    assert.ok(createType(store, { label: 'Menu', fields: [title, dish], publishing: true }).ok);
    const waits = addWaiting(store, 'dish', { title: 'Dal' });
    assert.ok(waits.ok);
    const id = '11111111-1111-4111-8111-111111111111';
    say('Publishing one that points at it', await admin('POST', '/admin/types/menu/entries', { form: { id, w: '0', f_title: 'Lunch', f_dish: waits.id, publish: '1' } }));
    const lunch = addWaiting(store, 'menu', { title: 'Lunch', dish: waits.id });
    assert.ok(lunch.ok);
    say('Deleting it while another one that is not published points at it', await admin('POST', `/admin/types/dish/entries/${waits.id}/delete`, { form: { w: String(waits.waiting!.version) } }));
    const gone = addWaiting(store, 'dish', { title: 'Rice' });
    assert.ok(gone.ok);
    const dinner = addWaiting(store, 'menu', { title: 'Dinner', dish: gone.id });
    assert.ok(dinner.ok);
    assert.ok(store.deleteNewEntry('dish', gone.id, gone.waiting!.version).ok);
    say('Publishing one that points at something deleted in the meantime', await admin('POST', `/admin/types/menu/entries/${dinner.id}`, { form: { version: '0', w: String(dinner.waiting!.version), m_title: markOf('Dinner'), f_title: 'Dinner', m_dish: markOf(gone.id), f_dish: gone.id, publish: '1' } }));
    say('Pasting a row that points at it', await admin('POST', '/admin/types/menu/entries/paste', { form: { id, text: 'Title\tDish\nLunch\tDal' } }));
    const type = store.getType('dish')!;
    say('Unticking publishing while it waits', await admin('POST', '/admin/types/dish', { form: { version: String(type.version), label: 'Dish', from_0: 'title', label_0: 'Title', kind_0: 'text' } }));
    assert.ok(store.deleteNewEntry('dish', waits.id, waits.waiting!.version).ok);
    say('Saving a form of it after it was deleted', await admin('POST', `/admin/types/dish/entries/${waits.id}`, { form: { version: '0', w: '0', f_title: 'Dal' } }));
    store.updateType('dish', { label: type.label, fields: type.fields, publishing: false });
    const deleted = String(store.getDeleted('dish', waits.id)!.entry.version);
    say('Bringing it back after publishing was turned off, from a page that did not say', await admin('POST', `/admin/types/dish/entries/deleted/${waits.id}`, { form: { version: deleted } }));
    say('Adding from a page opened before publishing was turned off', await admin('POST', '/admin/types/dish/entries', { form: { id, w: '0', f_title: 'Dal' } }));
  }

  section('Deleted entries');
  {
    const { admin, store } = await world(t);
    assert.ok(createType(store, { label: 'Person', fields: [{ label: 'Name', kind: 'text', required: true }] }).ok);
    const cook: FieldChange = { label: 'Cook', kind: 'reference', required: false, target: 'person' };
    const course: FieldChange = { label: 'Course', kind: 'choice', required: false, choices: [{ label: 'Soup' }, { label: 'Side' }] };
    assert.ok(createType(store, { label: 'Recipe', fields: [title, cook, course] }).ok);
    const del = (type: string, id: string, version = 1) => assert.ok(deleteEntry(store, type, id, version, 'every').ok);
    const [ana, kim] = ['Ana', 'Kim'].map((name) => {
      const made = createEntry(store, 'person', { name });
      assert.ok(made.ok);
      return made.entry;
    });
    const soup = addRecipe(store, { title: 'Soup', cook: ana!.id, course: 'soup' });
    const stew = addRecipe(store, { title: 'Stew', cook: kim!.id });
    del('recipe', soup.id);
    del('recipe', stew.id);
    del('person', ana!.id);
    del('person', kim!.id);
    store.removeDeleted('person', kim!.id);
    const changed = changeType(store, 'recipe', {
      version: 1,
      label: 'Recipe',
      fields: [
        { ...title, from: 'title' },
        { ...cook, from: 'cook' },
        { ...course, from: 'course', choices: [{ from: 'side', label: 'Side' }] },
      ],
    });
    assert.ok(changed.ok);
    const back = (id: string, version = '1') => admin('POST', `/admin/types/recipe/entries/deleted/${id}`, { form: { version } });
    say('Bringing back an entry whose choice is gone, and what it points at is deleted too', await back(soup.id));
    say('Bringing back an entry that pointed at one deleted for good', await back(stew.id));
    say('A page from before the entry was brought back and deleted again', await back(soup.id, '0'));
    store.removeDeleted('recipe', soup.id);
    say('A deleted entry that has since been deleted for good', await back(soup.id));
  }

  section('Earlier saves');
  {
    const { admin, store } = await world(t);
    assert.ok(createType(store, { label: 'Person', fields: [{ label: 'Name', kind: 'text', required: true }] }).ok);
    const cook: FieldChange = { label: 'Cook', kind: 'reference', required: false, target: 'person' };
    assert.ok(createType(store, { label: 'Recipe', fields: [title, cook] }).ok);
    const ana = createEntry(store, 'person', { name: 'Ana' });
    assert.ok(ana.ok);
    const soup = addRecipe(store, { title: 'Soup', cook: ana.entry.id });
    assert.ok(updateEntry(store, 'recipe', soup.id, 1, { cook: null }).ok);
    assert.ok(deleteEntry(store, 'person', ana.entry.id, 1, 'every').ok);
    const saves = `/admin/types/recipe/entries/${soup.id}/saves`;
    say('Putting back a save that points at an entry deleted since', await admin('POST', `${saves}/1`, { form: { version: '2' } }));
    assert.ok(updateEntry(store, 'recipe', soup.id, 2, { title: 'Stew' }).ok);
    say('Putting back after someone else saved', await admin('POST', `${saves}/1`, { form: { version: '2' } }));
    say('Deleting earlier saves after someone else saved', await admin('POST', `${saves}/remove`, { form: { version: '2' } }));
    say('A save that is not there any more', await admin('GET', `${saves}/99`));
  }

  section('Admin: moving what uses an entry to another');
  {
    const { admin, store } = await world(t);
    assert.ok(createType(store, { label: 'Person', fields: [{ label: 'Name', kind: 'text', required: true }] }).ok);
    const cook: FieldChange = { label: 'Cook', kind: 'reference', required: false, target: 'person' };
    assert.ok(createType(store, { label: 'Recipe', fields: [title, cook] }).ok);
    const kim = createEntry(store, 'person', { name: 'Kim' });
    const ana = createEntry(store, 'person', { name: 'Ana' });
    assert.ok(kim.ok && ana.ok);
    addRecipe(store, { title: 'Soup', cook: kim.entry.id });
    const move = `/admin/types/person/entries/${kim.entry.id}/move`;
    say('Moving to the same one', await admin('POST', move, { form: { to: kim.entry.id } }));
    say('Pressing after the number changed', await admin('POST', `${move}/yes`, { form: { to: ana.entry.id, count: '3' } }));
  }

  section('Admin: pasting rows from a spreadsheet');
  {
    const { admin, store, send, statusOn } = await world(t);
    assert.ok(createType(store, { label: 'Person', fields: [{ label: 'Name', kind: 'text', required: true }] }).ok);
    for (const name of ['Ana', 'Ana', 'Kim']) assert.ok(createEntry(store, 'person', { name }).ok);
    assert.ok(createType(store, { label: 'Box', fields: [{ label: 'Full', kind: 'yes_no', required: false }] }).ok);
    const fields: FieldChange[] = [
      title,
      minutes,
      { label: 'Made on', kind: 'date', required: false },
      { label: 'Taken out', kind: 'date_time', required: false },
      { label: 'Vegan', kind: 'yes_no', required: false },
      { label: 'Season', kind: 'choice', required: false, choices: [{ label: 'Spring' }, { label: 'Winter' }] },
      { label: 'Cook', kind: 'reference', required: false, target: 'person' },
      { label: 'Tester', kind: 'reference', required: true, target: 'person' },
      { label: 'Kept in', kind: 'reference', required: false, target: 'box' },
    ];
    assert.ok(createType(store, { label: 'Recipe', fields }).ok);
    const paste = (text: string) =>
      admin('POST', '/admin/types/recipe/entries/paste', { form: { id: PASTE_ID, text } });

    say('Nothing pasted', await paste(''));
    say('Only the row of names', await paste('Title\tTester'));
    say('No row of names', await paste('Soup\t10'));
    say('A column with no name, one that is no field, one twice, and a required field left out', await paste('Title\t\tCost\tTitle\nSoup\tx\t1\tSoup'));
    say('More rows than one paste takes', await paste(`Title\tTester\n${'Soup\tKim\n'.repeat(1001)}`));
    const cells = (name: string, ...values: string[]) => `Title\tTester\t${name}\n${values.map((v) => `Soup\tKim\t${v}`).join('\n')}`;
    say('A number that is not one, on two rows', await paste(cells('Minutes', 'ten', 'a few')));
    say('A number the spreadsheet rounded', await paste(cells('Minutes', '1.2E+15')));
    say('A percent', await paste(cells('Minutes', '25%')));
    say('A number too big to keep', await paste(cells('Minutes', '9007199254740993')));
    say('A date with the day first', await paste(cells('Made on', '24/12/2026')));
    say('A day and time that is only a day', await paste(cells('Taken out', '2026-12-24')));
    say('A day and time that does not exist', await paste(cells('Taken out', '2026-12-24 25:00')));
    say('A day that does not exist', await paste(cells('Made on', '2026-02-30')));
    say('A yes or no that is neither', await paste(cells('Vegan', 'maybe')));
    say('A choice that is not on the list', await paste(cells('Season', 'Fall')));
    say('A name nothing has', await paste(cells('Cook', 'Lee')));
    say('A name two entries have', await paste(cells('Cook', 'Ana')));
    say('A name in a type with no text field', await paste(cells('Kept in', 'Blue')));
    say('A required cell left empty, and a required name nothing has', await paste('Title\tTester\n\tKim\nSoup\tLee'));
    say('A required name two entries have', await paste('Title\tTester\nSoup\tAna'));
    // Not a 4xx: the list, with a line at the top.
    const yes = { id: PASTE_ID, text: 'Title\tTester\nSoup\tKim' };
    await send('/admin/types/recipe/entries/paste/yes', yes);
    const again = await send('/admin/types/recipe/entries/paste/yes', yes);
    say('The button that adds, pressed again', await statusOn(String(again.headers.location)));
    say('Too much text in one paste', await paste('x'.repeat(1_100_000)));
    assert.ok(createType(store, { label: 'Twins', fields: [{ label: 'Note', key: 'a', kind: 'text', required: false }, { label: 'Note', key: 'b', kind: 'text', required: false }] }).ok);
    say('Two fields with one name', await admin('POST', '/admin/types/twins/entries/paste', { form: { id: PASTE_ID, text: 'Note\nhello' } }));
    assert.ok(createType(store, { label: 'Drawer', fields: [{ label: 'Spare', kind: 'reference', required: true, target: 'box' }] }).ok);
    say('A required name in a type with no text field', await admin('POST', '/admin/types/drawer/entries/paste', { form: { id: PASTE_ID, text: 'Spare\nBlue' } }));
    // A download of a type whose reference would be written with no name to write.
    assert.ok(createType(store, { label: 'Shelf', fields: [{ label: 'Holds', kind: 'reference', required: false, target: 'box' }] }).ok);
    const crate = createEntry(store, 'box', { full: true });
    assert.ok(crate.ok);
    assert.ok(createEntry(store, 'shelf', { holds: crate.entry.id }).ok);
    say('A download of a type with a reference to a type with no text field', await admin('GET', '/admin/types/shelf/export.csv'));
  }

  section('API');
  {
    const { api, store, close } = await world(t);
    withRecipe(store);
    const entries = '/types/recipe/entries';
    const entry = addRecipe(store);
    const one = `${entries}/${entry.id}`;
    const reader = issueToken(store, { name: 'viewer', access: 'read', types: 'every' }).secret;

    say('No token', await api('GET', '/types', { token: null }));
    say('A token that is not known', await api('GET', '/types', { token: 'slm_nope' }));
    say('Writing with a read token', await api('POST', entries, { token: reader, body: { data: {} } }));
    const page = 'https://recipes.example.com';
    say('The same from a web page', await api('POST', entries, { token: reader, body: { data: {} }, origin: page }));
    say('A read+write token in a web page', await api('GET', entries, { origin: page }));
    const previewer = issueToken(store, { name: 'preview', access: 'read', preview: true, types: 'every' }).secret;
    say('A preview token in a web page', await api('GET', one, { token: previewer, origin: page }));
    say('A list with a preview token', await api('GET', entries, { token: previewer }));
    assert.ok(createType(store, { label: 'Member', fields: [{ label: 'Name', kind: 'text', required: false }] }).ok);
    const narrow = issueToken(store, { name: 'site', access: 'read', types: ['recipe'] }).secret;
    say('A type the token was not made for', await api('GET', '/types/member/entries', { token: narrow }));
    say('A path that does not exist', await api('GET', '/nothing'));
    say('PUT', await api('PUT', one, { body: {} }));
    say('A type that does not exist', await api('GET', '/types/book/entries'));
    say('An entry that does not exist', await api('GET', `${entries}/nope`));
    say('Changing an entry that does not exist', await api('PATCH', `${entries}/nope`, { body: { version: 1, data: {} } }));
    say('Deleting an entry that does not exist', await api('DELETE', `${entries}/nope?version=1`));
    say('A body that is not sent as JSON', await api('POST', entries, { raw: 'title=Soup', contentType: 'text/plain' }));
    say('A body that is not UTF-8', await api('POST', entries, { raw: Buffer.from([0x22, 0xff, 0x22]) }));
    say('Broken JSON', await api('POST', entries, { raw: '{"data":' }));
    say('A body over 1 MB', await api('POST', entries, { raw: `"${'x'.repeat(1_100_000)}"` }));
    say('Fields next to "data" instead of inside it', await api('POST', entries, { body: { title: 'Soup' } }));
    say('No "data"', await api('POST', entries, { body: {} }));
    say('A required field left out', await api('POST', entries, { body: { data: {} } }));
    say(
      'Values of the wrong kind, and a field that is not there',
      await api('POST', entries, { body: { data: { title: 5, minutes: 'ten', colour: 'red' } } }),
    );
    say('A whole number too big to keep exactly', await api('POST', entries, { raw: '{"data":{"title":"Soup","minutes":9007199254740993}}' }));
    assert.ok(createType(store, { label: 'Chore', fields: [{ label: 'Done', kind: 'yes_no', required: false }] }).ok);
    say('A yes or no sent as a word', await api('POST', '/types/chore/entries', { body: { data: { done: 'maybe' } } }));
    assert.ok(createType(store, { label: 'Meal', fields: [{ label: 'Course', kind: 'choice', required: false, choices: [{ label: 'Soup', key: 'soup' }] }] }).ok);
    say('A choice that is not on the list (the answer names the keys)', await api('POST', '/types/meal/entries', { body: { data: { course: 'Soup' } } }));
    // The list editor's refusals come from the rules, not from a request, so they're written from the rules' answer.
    const keyless = createType(store, { label: 'Rice', fields: [{ label: 'Course', kind: 'choice', required: false, choices: [{ label: '밥' }, { label: 'Soup', key: 'soup' }, { label: '국' }, { label: '반찬' }] }] });
    assert.equal(keyless.ok, false);
    say('Choices that can\'t make a key, named all at once', keyless.ok ? '' : keyless.message);
    assert.ok(createType(store, { label: 'Lunch', fields: [{ label: 'Course', kind: 'choice', required: false, choices: [{ label: 'Soup', key: 'soup' }, { label: 'Bread', key: 'bread' }] }] }).ok);
    const lunch = store.getType('lunch')!;
    const taken = changeType(store, 'lunch', { version: lunch.version, label: 'Lunch', fields: [{ from: 'course', label: 'Course', kind: 'choice', required: false, choices: [{ from: 'soup', label: 'Soup' }] }] });
    assert.ok(taken.ok, taken.ok ? '' : taken.message);
    const back = changeType(store, 'lunch', { version: store.getType('lunch')!.version, label: 'Lunch', fields: [{ from: 'course', label: 'Course', kind: 'choice', required: false, choices: [{ from: 'soup', label: 'Soup' }, { label: 'Bread' }] }] });
    assert.equal(back.ok, false);
    say('A choice typed with the name of one taken off the list', back.ok ? '' : back.message);
    // Two choices taken off that entries still hold: each is named, with its own count and its own link.
    assert.ok(createType(store, { label: 'Dinner', fields: [{ label: 'Course', kind: 'choice', required: false, choices: [{ label: 'Soup', key: 'soup' }, { label: 'Bread', key: 'bread' }, { label: 'Rice', key: 'rice' }] }] }).ok);
    assert.ok(createEntry(store, 'dinner', { course: 'soup' }).ok);
    assert.ok(createEntry(store, 'dinner', { course: 'soup' }).ok);
    assert.ok(createEntry(store, 'dinner', { course: 'bread' }).ok);
    const twoInUse = changeType(store, 'dinner', { version: store.getType('dinner')!.version, label: 'Dinner', fields: [{ from: 'course', label: 'Course', kind: 'choice', required: false, choices: [{ from: 'rice', label: 'Rice' }] }] });
    assert.equal(twoInUse.ok, false);
    say('Two choices taken off that entries still hold', twoInUse.ok ? '' : twoInUse.message);
    const twice = createType(store, { label: 'Lunch 2', fields: [{ label: 'Course', kind: 'choice', required: false, choices: [{ label: 'Soup', key: 'soup' }, { label: 'Soup' }] }] });
    assert.equal(twice.ok, false);
    say('A name on the list twice', twice.ok ? '' : twice.message);
    const cleared = createType(store, { label: 'Snack', fields: [{ label: 'Course', kind: 'choice', required: false, choices: [{ label: ' ' }] }] });
    assert.equal(cleared.ok, false);
    say('A choice with its name cleared', cleared.ok ? '' : cleared.message);
    // Nothing makes an entry unpublished without publishing on, but what the API says of one doesn't ask.
    store.markUnpublished(entry.id, 'admin');
    say('Reading an unpublished entry', await api('GET', one));
    say('The same with a read token', await api('GET', one, { token: reader }));
    say('Changing an unpublished entry', await api('PATCH', one, { body: { version: 1, data: {} } }));
    say('Deleting an unpublished entry', await api('DELETE', `${one}?version=1`));
    store.removeUnpublished(entry.id);
    say('A change without the version', await api('PATCH', one, { body: { data: {} } }));
    say('A change with an old version', await api('PATCH', one, { body: { version: 0, data: {} } }));
    say('A delete without the version', await api('DELETE', one));
    say('A delete with an old version', await api('DELETE', `${one}?version=0`));
    say('A list with a parameter it does not take', await api('GET', `${entries}?page=2`));
    say('A parameter where none is taken', await api('GET', `${one}?only=title`));
    say('A parameter on a new entry', await api('POST', `${entries}?dry_run=true`, { body: { data: { title: 'Soup' } } }));
    say('A parameter on a change', await api('PATCH', `${one}?dry_run=true`, { body: { version: 1, data: {} } }));
    say('A parameter on a delete', await api('DELETE', `${one}?version=1&force=true`));
    say('A body on a delete', await api('DELETE', `${one}?version=1`, { body: { dry_run: true } }));
    say('A limit out of range', await api('GET', `${entries}?limit=500`));
    say('A cursor that is not one', await api('GET', `${entries}?cursor=abc`));
    say('Asking for a field that is not there', await api('GET', `${entries}?fields=tittle`));
    say('Asking for fields without naming any', await api('GET', `${entries}?fields=`));
    say('A list filtered by a field that is not there', await api('GET', `${entries}?data.tittle=Soup`));
    say('A list filtered by a value that can\'t be right', await api('GET', `${entries}?data.minutes=soon`));
    say('A list filtered by nothing', await api('GET', `${entries}?data.title=`));
    say('A list filtered by the same field twice', await api('GET', `${entries}?data.title=Soup&data.title=Stew`));
    say('A list filtered by a choice that never was', await api('GET', '/types/meal/entries?data.course=Soup'));
    const note: FieldChange[] = [
      { label: 'Body', kind: 'long_text', required: false },
      { label: 'About', kind: 'reference', required: false, target: 'recipe' },
      { label: 'Story', kind: 'rich_text', required: false },
    ];
    assert.ok(createType(store, { label: 'Note', fields: note }).ok);
    assert.ok(createType(store, { label: 'Show', fields: [{ label: 'Starts', kind: 'date_time', required: false }] }).ok);
    say('A list filtered by a day, on a field that has a time too', await api('GET', '/types/show/entries?data.starts=2026-12-24'));
    say('A list filtered by long text', await api('GET', '/types/note/entries?data.body=Boil'));
    say('A list filtered by formatted text', await api('GET', '/types/note/entries?data.story=Boil'));
    say('A list filtered by a reference that is not an id', await api('GET', '/types/note/entries?data.about=Soup'));
    say('A list from a value on, for a field that has no order', await api('GET', `${entries}?data.title.from=A`));
    say('A list sorted by text', await api('GET', `${entries}?sort=data.title`));
    say('A sort that is not one', await api('GET', `${entries}?sort=minutes`));
    say('A cursor from a list with other filters', await api('GET', `${entries}?cursor=5-0123456789ab`));
    removeMinutes(store);
    say('A list filtered by a removed field', await api('GET', `${entries}?data.minutes=3`));
    say('Sending a removed field', await api('PATCH', one, { body: { version: 1, data: { minutes: 3 } } }));
    close();
    say('Something broke on the server', await api('GET', '/types'));
  }

  section('Pictures');
  {
    const { admin, api, store, close, upload, held } = await world(t);
    say('A required picture', await admin('POST', '/admin/types', { form: { type_label: 'Album', new_label_0: 'Cover', new_kind_0: 'picture', new_required_0: 'on' } }));
    assert.ok(createType(store, { label: 'Recipe', fields: [title, { label: 'Photo', kind: 'picture', required: false }] }).ok);
    const add = '/admin/types/recipe/entries';
    const form = { id: PASTE_ID, f_title: 'Soup', f_photo: '', d_photo: '' };
    const file = (bytes: Buffer) => upload(add, form, { file_photo: bytes });
    const NOT_A_PICTURE_BYTES = Buffer.from('not one');
    const heic = Buffer.from(`\0\0\0\x20ftypheic\0\0\0\0mif1heic${'\0'.repeat(40)}`, 'latin1');
    say('An HEIC picture', await file(heic));
    say('A file that is not a picture', await file(Buffer.from('not one')));
    say('A picture over 25 MB', await file(Buffer.alloc(31 * 1024 * 1024)));
    const huge = await sharp({ create: { width: 16000, height: 12500, channels: 3, background: '#c82828' }, limitInputPixels: false }).png().toBuffer();
    say('A picture with too many pixels', await file(huge));
    say('More than 60 MB of pictures in one save', await file(Buffer.alloc(63 * 1024 * 1024)));
    say('A description and no picture', await upload(add, { ...form, d_photo: 'A bowl' }));
    say('A held picture that was dropped before the save', await upload(add, { ...form, f_photo: 'gone-by-now' }));
    say('A form with a picture box sent after being logged out', await upload(add, form, {}, false));
    assert.ok(createType(store, { label: 'Article', fields: [title, { label: 'Body', kind: 'rich_text', required: false }] }).ok);
    const addHeld = '/admin/types/article/fields/body/picture';
    say('A picture added to a field that is not formatted text', await held('/admin/types/recipe/fields/photo/picture', NOT_A_PICTURE_BYTES));
    say('A picture added to a field that was removed or never was', await held('/admin/types/recipe/fields/nope/picture', NOT_A_PICTURE_BYTES));
    say('A picture added to formatted text, logged out', await held(addHeld, NOT_A_PICTURE_BYTES, false));
    say('A picture added to formatted text, from another site', await held(addHeld, NOT_A_PICTURE_BYTES, true, 'http://elsewhere.example'));
    say('A picture added with nothing picked', await held(addHeld, null));
    say('A picture added that is not a picture', await held(addHeld, NOT_A_PICTURE_BYTES));
    say('A picture added over 25 MB', await held(addHeld, Buffer.alloc(26 * 1024 * 1024)));
    const entry = createEntry(store, 'recipe', { title: 'Soup' });
    assert.ok(entry.ok);
    const url = `/types/recipe/entries/${entry.entry.id}`;
    const opened = `${add}/${entry.entry.id}`;
    say('A script sends a picture of its own', await api('PATCH', url, { body: { version: 1, data: { photo: { url: '/pictures/mine', description: '' } } } }));
    const photos = '/types/recipe/fields/photo/pictures';
    const sent = (raw?: Buffer, contentType = 'image/jpeg') => api('POST', photos, { raw, contentType });
    say('A script uploads what is not a picture', await sent(NOT_A_PICTURE_BYTES));
    say('A script uploads a form with the picture in it', await sent(NOT_A_PICTURE_BYTES, 'multipart/form-data; boundary=x'));
    say('A script uploads nothing', await sent());
    say('A script uploads an HEIC picture', await sent(heic));
    say('A script uploads a picture over 25 MB', await sent(Buffer.alloc(26 * 1024 * 1024)));
    say('A script uploads a picture with too many pixels', await sent(huge));
    say('A script uploads three pictures at once', (await Promise.all([1, 2, 3].map(() => sent(NOT_A_PICTURE_BYTES)))).find((said) => said.startsWith('Two'))!);
    say('A script uploads a picture for a field that is not there', await api('POST', '/types/recipe/fields/nope/pictures', { raw: NOT_A_PICTURE_BYTES }));
    say('A script uploads a picture for a field that takes none', await api('POST', '/types/recipe/fields/title/pictures', { raw: NOT_A_PICTURE_BYTES }));
    say('A list filtered by a picture', await api('GET', '/types/recipe/entries?data.photo=Soup'));
    say('A column of pictures pasted', await admin('POST', `${add}/paste`, { form: { id: PASTE_ID, text: 'Title\tPhoto\nSoup\tsoup.jpg' } }));
    assert.ok(changeType(store, 'recipe', { version: 1, label: 'Recipe', fields: [{ ...title, from: 'title' }] }).ok);
    say('A picture picked for a field that was removed in the meantime', await upload(opened, { version: '1', f_title: 'Soup', f_photo: '', d_photo: '' }, { file_photo: Buffer.from('not one') }));
    close();
    say('Something broke on the server, sending a form with a picture box', await upload(add, form));
  }

  section('HTML that a script sends');
  {
    const { api } = await world(t);
    const html = (body: unknown) => api('POST', '/html', { body });
    say('No HTML in it', await html({}));
    say('Something else next to the HTML', await html({ html: '<p>Soup</p>', dry_run: true }));
    say('A site that is not a whole address', await html({ html: '<p>Soup</p>', site: 'www.example.com' }));
    say('Newlines that are neither true nor false', await html({ html: 'Soup', newlines: 'yes' }));
    say('Pictures that are not a list of addresses', await html({ html: 'Soup', pictures: ['soup.jpg'] }));
    say('A picture without the id it has here', await html({ html: 'Soup', pictures: { 'https://www.example.com/soup.jpg': '/pictures/soup' } }));
    say('Tags too deep in each other', await html({ html: '<div>'.repeat(600) }));
    say('A long tag that is never closed', await html({ html: `<p><b style="${'color:red;'.repeat(5000)}">${'<p>x'.repeat(100)}` }));
    say('Too many tags', await html({ html: '<p>x'.repeat(100_001) }));
  }

  section('Picture addresses');
  {
    const { picture } = await world(t);
    say('No picture there', await picture('nothing-here'));
    say('A parameter on a picture', await picture('nothing-here?w=200'));
  }

  section('Starting the server');
  {
    const dir = mkdtempSync(join(tmpdir(), 'sallimmang-refusals-'));
    const start = (env: Form): string => {
      const full = { PATH: process.env.PATH, SALLIMMANG_PASSWORD: 'pw', PORT: '0', SALLIMMANG_DB: join(dir, 'ok.sqlite'), ...env };
      const run = spawnSync(process.execPath, [main], { env: full, encoding: 'utf8', timeout: 10_000 });
      assert.equal(run.status, 1, run.stderr);
      return run.stderr.trim().replaceAll(dir, '/home/you');
    };
    const database = (name: string, sql: string): string => {
      const path = join(dir, name);
      const db = new DatabaseSync(path);
      db.exec(sql);
      db.close();
      return path;
    };

    say('No password', start({ SALLIMMANG_PASSWORD: '' }));
    say('A port that is not a number', start({ PORT: 'http' }));
    const taken = createServer().listen(0, '127.0.0.1');
    await once(taken, 'listening');
    const port = (taken.address() as { port: number }).port;
    say('An address for the website that is not one', start({ SALLIMMANG_URL: 'cms.example.org' }));
    say('An hour for the copies that is not one', start({ SALLIMMANG_COPY_TO: dir, SALLIMMANG_COPY_HOUR: '3:30' }));
    say('The port is taken', start({ PORT: String(port) }).replaceAll(String(port), '3000').replaceAll(String(port + 1), '3001'));
    taken.close();
    // These two depend on the machine, so they are asked for directly.
    const listen = (code: string) => `sallimmang: ${listenErrorMessage({ code }, { host: '10.1.2.3', port: 80 })}`;
    say('A port this user may not use', listen('EACCES'));
    say('An address this machine does not have', listen('EADDRNOTAVAIL'));
    say('The database is in a folder that does not exist', start({ SALLIMMANG_DB: join(dir, 'missing', 'data.sqlite') }));
    writeFileSync(join(dir, 'notes.txt'), 'buy more rope\n'.repeat(100));
    say('The database file is something else', start({ SALLIMMANG_DB: join(dir, 'notes.txt') }));
    say('The database belongs to another program', start({ SALLIMMANG_DB: database('other.sqlite', 'CREATE TABLE a (b)') }));
    say('The same, from a program that numbers its files', start({ SALLIMMANG_DB: database('numbered.sqlite', 'PRAGMA user_version = 3') }));
    openStore(join(dir, 'whole.sqlite')).close();
    writeFileSync(join(dir, 'cut.sqlite'), readFileSync(join(dir, 'whole.sqlite')).subarray(0, 4096));
    say('The database file is cut short', start({ SALLIMMANG_DB: join(dir, 'cut.sqlite') }));
    copyFileSync(fileURLToPath(new URL('./fixtures/0.1.0.db', import.meta.url)), join(dir, 'older.sqlite'));
    say(
      'The copy before a new layout cannot be made',
      start({ SALLIMMANG_DB: join(dir, 'older.sqlite'), SALLIMMANG_COPY_TO: join(dir, 'missing') }).replace(/\d{4}-\d\d-\d\d-\d{4}/g, '2026-12-24-0300'),
    );
    // Takes a couple of seconds: the server waits for the other program to let go before it gives up.
    const holder = new DatabaseSync(join(dir, 'whole.sqlite'));
    holder.exec('BEGIN EXCLUSIVE');
    say('Another program is holding the database', start({ SALLIMMANG_DB: join(dir, 'whole.sqlite') }));
    holder.close();
    say(
      'The database is from a newer sallimmang',
      start({ SALLIMMANG_DB: database('newer.sqlite', 'PRAGMA application_id = 0x534c4d47; PRAGMA user_version = 17') }),
    );
  }

  section('Copying the file');
  {
    const dir = mkdtempSync(join(tmpdir(), 'sallimmang-refusals-'));
    const copy = (from: string, to: string): string => {
      const env = { PATH: process.env.PATH, SALLIMMANG_DB: join(dir, from) };
      const run = spawnSync(process.execPath, [copier, join(dir, to)], { env, encoding: 'utf8', timeout: 10_000 });
      assert.equal(run.status, 1, run.stderr);
      return run.stderr.trim().replaceAll(dir, '/home/you');
    };
    openStore(join(dir, 'sallimmang.sqlite')).close();
    writeFileSync(join(dir, 'monday.sqlite'), '');
    writeFileSync(join(dir, 'notes.txt'), 'buy more rope\n'.repeat(100));
    const other = new DatabaseSync(join(dir, 'other.sqlite'));
    other.exec('CREATE TABLE a (b)');
    other.close();
    say('There is a file with that name', copy('sallimmang.sqlite', 'monday.sqlite'));
    say('A folder that does not exist', copy('sallimmang.sqlite', 'missing/tuesday.sqlite'));
    say('There is nothing to copy', copy('nothing.sqlite', 'tuesday.sqlite'));
    say('The file is something else', copy('notes.txt', 'tuesday.sqlite'));
    say('The file belongs to another program', copy('other.sqlite', 'tuesday.sqlite'));
    // Takes half a minute of saves from another process, so it is asked for directly.
    say('Saves come in faster than it can copy', `sallimmang: ${BUSY}`);
  }

  // Ids differ on every run.
  return `${out.join('\n')}\n`.replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, 'ID');
}

test('docs/refusals.md says what the code says', async (t) => {
  const now = await collect(t);
  if (process.env.REFUSALS === 'write') writeFileSync(file, now);
  assert.equal(
    readFileSync(file, 'utf8').replaceAll('\r\n', '\n'),
    now,
    'A refusal changed. Run "REFUSALS=write npm test", read what changed in docs/refusals.md, and commit it.',
  );
});

// Picking the entry a reference points at, on the entry form.

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pickerOptions } from '../src/admin-entries.ts';
import { buildApp } from '../src/app.ts';
import { createEntry } from '../src/entries.ts';
import { openStore, type Entry, type Store, type TypeRecord } from '../src/store.ts';
import { changeType, createType, type FieldChange } from '../src/types.ts';

const HOST = 'localhost:3000';
const ORIGIN = `http://${HOST}`;

const name: FieldChange = { label: 'Name', kind: 'text', required: false };
const town: FieldChange = { label: 'Town', kind: 'text', required: false };
const title: FieldChange = { label: 'Title', kind: 'text', required: false };
const cook: FieldChange = { label: 'Cook', kind: 'reference', required: false, target: 'person' };

// People, and recipes that each have a Cook.
async function kitchen(t: TestContext) {
  const store = openStore(join(mkdtempSync(join(tmpdir(), 'sallimmang-picker-')), 'data.sqlite'));
  const app = buildApp({ store, password: 'correct horse', wrongGuessDelayMs: 0 });
  await app.ready();
  t.after(async () => {
    await app.close();
    store.close();
  });
  assert.ok(createType(store, { key: 'person', label: 'People', fields: [name, town] }).ok);
  assert.ok(createType(store, { label: 'Recipe', fields: [title, cook] }).ok);

  let cookie = '';
  async function send(method: 'GET' | 'POST', url: string, form?: Record<string, string>) {
    const headers: Record<string, string> = { host: HOST, origin: ORIGIN, cookie };
    if (form) headers['content-type'] = 'application/x-www-form-urlencoded';
    return app.inject({ method, url, headers, payload: form && new URLSearchParams(form).toString() });
  }
  // A blank entry form, as a browser gets to it: the bare address sends it on to one with an id.
  async function blank(url: string) {
    return send('GET', String((await send('GET', url)).headers.location));
  }
  const login = await send('POST', '/admin/login', { password: 'correct horse' });
  cookie = String(login.headers['set-cookie']).split(';')[0]!;

  function add(type: string, data: Record<string, unknown>): Entry {
    const saved = createEntry(store, type, data);
    assert.ok(saved.ok, saved.ok ? '' : JSON.stringify(saved));
    return saved.entry;
  }
  return { store, send, blank, add };
}

// The dropdown for Cook, as [value, words, selected].
function offered(body: string): [string, string, boolean][] {
  const select = body.match(/<select [^>]*name="f_cook"[^>]*>([\s\S]*?)<\/select>/)?.[1];
  assert.ok(select, 'a dropdown for Cook');
  return [...select.matchAll(/<option value="([^"]*)"( selected)?>([^<]*)<\/option>/g)].map((m) => [m[1]!, m[3]!, m[2] !== undefined]);
}
const words = (body: string) => offered(body).map((option) => option[1]);
const picked = (body: string) => offered(body).filter((option) => option[2]).map((option) => option[1]);

const NEW = '/admin/types/recipe/entries/new';
const ADD = '/admin/types/recipe/entries';
const GONE = 'The one you picked for &quot;Cook&quot; isn&#39;t in &quot;People&quot; any more. Pick another, or No answer yet.';

test('the box offers no answer and then every person by name, and saves the one picked', async (t) => {
  const { store, send, add, blank } = await kitchen(t);
  add('person', { name: 'Minji' });
  const ana = add('person', { name: 'ana' });
  add('person', { name: '하늘' });
  const form = await blank(NEW);
  assert.deepEqual(words(form.body), ['No answer yet', 'ana', 'Minji', '하늘']);
  const saved = await send('POST', ADD, { f_title: 'Soup', f_cook: ana.id });
  assert.equal(saved.statusCode, 303);
  const [soup] = store.listEntries('recipe').entries;
  assert.equal(soup!.data['cook'], ana.id);
  const open = await send('GET', `${ADD}/${soup!.id}`);
  assert.deepEqual(picked(open.body), ['ana']);
  // The done line of #57: somebody picked on the form can't be deleted, and the recipe is named.
  const refused = await send('POST', `/admin/types/person/entries/${ana.id}/delete`, { version: '1' });
  assert.equal(refused.statusCode, 422);
  assert.match(refused.body, /1 entry points at &quot;ana&quot; through &quot;Cook&quot;\. Change it first, then delete\. It is: <a [^>]*>Soup<\/a>/);
});

test('only people with the same name get more: the next filled field, or else when they were added', () => {
  const type = {
    fields: [
      { key: 'name', label: 'Name', kind: 'text', required: false, hidden: false },
      { key: 'town', label: 'Town', kind: 'text', required: false, hidden: false },
    ],
  } as unknown as TypeRecord;
  const person = (id: string, data: Record<string, string>, minute = '43') =>
    ({ id, data, createdAt: `2026-12-22T15:${minute}:00.000Z` }) as unknown as Entry;
  const names = (entries: Entry[]) => Object.fromEntries(pickerOptions({} as Store, type, entries).map((o) => [o.id, o.name]));
  assert.deepEqual(
    names([
      person('a', { name: 'Paul', town: 'Busan' }),
      person('b', { name: 'Paul', town: 'Seoul' }),
      person('c', { name: 'Paul' }, '44'),
      person('d', { name: 'Ana', town: 'Seoul' }),
      person('e', { name: 'Minji', town: 'Ulsan' }, '45'),
      person('f', { name: 'Minji', town: 'Ulsan' }, '46'),
      person('g', {}),
      person('h', {}),
    ]),
    {
      a: 'Paul, Busan',
      b: 'Paul, Seoul',
      c: 'Paul, added 22 Dec 2026, 15:44 UTC',
      d: 'Ana',
      e: 'Minji, added 22 Dec 2026, 15:45 UTC',
      f: 'Minji, added 22 Dec 2026, 15:46 UTC',
      // Nothing else to go by and the same minute, as a script adding many would leave them: numbered, oldest first.
      g: 'Untitled entry, added 22 Dec 2026, 15:43 UTC (1)',
      h: 'Untitled entry, added 22 Dec 2026, 15:43 UTC (2)',
    },
  );
});

test('an empty list says so, and the box links to where one is added, in a new tab', async (t) => {
  const { send, add, blank } = await kitchen(t);
  const empty = await blank(NEW);
  assert.deepEqual(words(empty.body), ['No answer yet']);
  assert.match(empty.body, /<select [^>]*aria-describedby="field-1-empty"/);
  assert.match(empty.body, /<span id="field-1-empty">Nothing in "People" yet\.<\/span>/);
  assert.match(
    empty.body,
    /<a href="\/admin\/types\/person\/entries\/new" target="_blank" rel="noopener">Add to People \(opens in a new tab\)<\/a>/,
  );
  add('person', { name: 'Ana' });
  const filled = await blank(NEW);
  assert.doesNotMatch(filled.body, /Nothing in/);
  assert.match(filled.body, /Add to People/);
});

test('updating the lists keeps what was typed, shows who was added since, and saves nothing', async (t) => {
  const { store, send, add, blank } = await kitchen(t);
  const before = await blank(NEW);
  // After the main button, so Enter still adds.
  assert.match(before.body, /<button class="main">Add entry<\/button> <button name="lists" value="update">Update the lists<\/button>/);
  add('person', { name: 'Ana' });
  const id = '0f8fad5b-d9cb-469f-a165-70867728950e';
  const res = await send('POST', ADD, { id, f_title: 'Soup', f_cook: '', lists: 'update' });
  assert.ok(res.body.includes(`name="id" value="${id}"`), 'the form keeps its id');
  assert.equal(res.statusCode, 200);
  // The keyboard goes to the dropdown, not the line at the top, and the dropdown carries the line.
  assert.match(res.body, /<div role="status"><p id="updated">Lists updated\. Nothing is saved yet\.<\/p><\/div>/);
  assert.match(res.body, /<select id="field-1" name="f_cook" aria-describedby="updated" autofocus>/);
  assert.equal(res.body.match(/ autofocus/g)?.length, 1);
  assert.match(res.body, /name="f_title" type="text" value="Soup"/);
  assert.deepEqual(words(res.body), ['No answer yet', 'Ana']);
  assert.equal(store.countEntries('recipe'), 0);
  // A type with no reference has no lists to update.
  assert.doesNotMatch((await blank('/admin/types/person/entries/new')).body, /Update the lists/);
});

test('after updating the lists the keyboard is on the first dropdown with no answer, or else the first one', async (t) => {
  const { store, send, add } = await kitchen(t);
  const ana = add('person', { name: 'Ana' });
  const helper: FieldChange = { label: 'Helper', kind: 'reference', required: false, target: 'person' };
  const fields = [{ ...title, from: 'title' }, { ...cook, from: 'cook' }, helper];
  assert.ok(changeType(store, 'recipe', { version: 1, label: 'Recipe', fields }).ok);
  const landsOn = async (form: Record<string, string>) => {
    const res = await send('POST', ADD, { ...form, lists: 'update' });
    assert.equal(res.body.match(/ autofocus/g)?.length, 1);
    return res.body.match(/<select id="field-\d" name="f_(\w+)" aria-describedby="updated[^"]*"[^>]* autofocus>/)?.[1];
  };
  assert.equal(await landsOn({ f_title: '', f_cook: ana.id, f_helper: '' }), 'helper');
  assert.equal(await landsOn({ f_title: '', f_cook: '', f_helper: '' }), 'cook');
  assert.equal(await landsOn({ f_title: '', f_cook: ana.id, f_helper: ana.id }), 'cook');

  // A pick that was deleted comes before an earlier box with no answer, or it might never be heard.
  const ben = add('person', { name: 'Ben' });
  store.deleteEntry('person', ben.id, 1);
  assert.equal(await landsOn({ f_title: '', f_cook: '', f_helper: ben.id }), 'helper');

  // Both fields removed while the form was open: no dropdown left, so the line takes the keyboard itself.
  assert.ok(changeType(store, 'recipe', { version: 2, label: 'Recipe', fields: [{ ...title, from: 'title' }] }).ok);
  const bare = await send('POST', ADD, { f_title: 'Soup', f_cook: '', f_helper: '', lists: 'update' });
  assert.match(bare.body, /<div role="status" tabindex="-1" autofocus><p id="updated">Lists updated\./);
});

test('updating the lists does not move the version on, so saving over someone else is still refused', async (t) => {
  const { store, send, add } = await kitchen(t);
  const soup = add('recipe', { title: 'Soup' });
  const url = `${ADD}/${soup.id}`;
  assert.equal((await send('POST', url, { version: '1', f_title: 'Stew', f_cook: '' })).statusCode, 303);
  const updated = await send('POST', url, { version: '1', f_title: 'Broth', f_cook: '', lists: 'update' });
  assert.equal(updated.statusCode, 200);
  assert.match(updated.body, /<input type="hidden" name="version" value="1">/);
  const save = await send('POST', url, { version: '1', f_title: 'Broth', f_cook: '' });
  assert.equal(save.statusCode, 422);
  assert.equal(store.getEntry('recipe', soup.id)!.data['title'], 'Stew');
});

test('a picked person who was deleted meanwhile is said so by the box, which keeps them picked', async (t) => {
  const { store, send, add } = await kitchen(t);
  const ana = add('person', { name: 'Ana' });
  add('person', { name: 'Ben' });
  store.deleteEntry('person', ana.id, 1);
  for (const extra of [{}, { lists: 'update' }] as Record<string, string>[]) {
    const res = await send('POST', ADD, { f_title: 'Soup', f_cook: ana.id, ...extra });
    // At no answer, the next press would save that, and nobody picked it (#276).
    assert.deepEqual(picked(res.body), ['Ana, deleted']);
    assert.deepEqual(words(res.body), ['No answer yet', 'Ana, deleted', 'Ben']);
    assert.match(res.body, new RegExp(`<span id="field-1-error">${GONE}</span>`));
    // Said at the top too, where the keyboard or the reader starts.
    const top = res.body.match(/<div role="(?:alert|status)"[^>]*>([\s\S]*?)<\/div>/)![1]!;
    assert.ok(top.includes(GONE), top);
    assert.doesNotMatch(res.body, /has to be a/);
  }
  assert.equal(store.countEntries('recipe'), 0);
});

test('the saved values on a stale form, and a pick for a removed field, are names and not ids', async (t) => {
  const { store, send, add } = await kitchen(t);
  const ana = add('person', { name: 'Ana' });
  const ben = add('person', { name: 'Ben' });
  const soup = add('recipe', { title: 'Soup', cook: ana.id });
  const url = `${ADD}/${soup.id}`;
  assert.equal((await send('POST', url, { version: '1', f_title: 'Stew', f_cook: ana.id })).statusCode, 303);
  const stale = await send('POST', url, { version: '1', f_title: 'Soup', f_cook: ben.id });
  assert.match(stale.body, /<dt>Cook<\/dt><dd>Ana<\/dd>/);
  assert.deepEqual(picked(stale.body), ['Ben']);
  // Cook is removed from the type while the form is open with Ben picked.
  assert.ok(changeType(store, 'recipe', { version: 1, label: 'Recipe', fields: [{ ...title, from: 'title' }] }).ok);
  const lost = await send('POST', url, { version: '2', f_title: 'Stew', f_cook: ben.id });
  assert.equal(lost.statusCode, 422);
  assert.match(lost.body, /<textarea readonly [^>]*>\nBen<\/textarea>/);
});

test('entries made of references are named after what they point at, on every page that names them', async (t) => {
  const { store, send, add, blank } = await kitchen(t);
  assert.ok(createType(store, { label: 'Shift', fields: [{ label: 'Who', kind: 'reference', required: false, target: 'person' }] }).ok);
  assert.ok(createType(store, { label: 'Swap', fields: [{ label: 'Shift', kind: 'reference', required: false, target: 'shift' }] }).ok);
  const ana = add('person', { name: 'Ana' });
  const shift = add('shift', { who: ana.id });

  assert.match((await send('GET', '/admin/types/shift/entries')).body, /<b>Ana<\/b><span class="hush">, <\/span><span class="when">saved /);
  assert.match((await blank(`/admin/types/shift/entries/new`)).body, /<option value="[^"]+">Ana<\/option>/);
  assert.match((await send('GET', `/admin/types/shift/entries/${shift.id}/delete`)).body, /<p>"Ana" will be kept/);
  const added = await send('POST', '/admin/types/shift/entries', { f_who: ana.id });
  assert.match((await send('GET', String(added.headers.location))).body, /<p>Added Ana\. Shift has 2 entries now\./);
  // One level: a swap points at a shift, which has no name of its own.
  const swap = add('swap', { shift: shift.id });
  assert.match((await send('GET', `/admin/types/swap/entries/${swap.id}/delete`)).body, /<p>"Untitled entry" will be kept/);
});

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildApp } from '../src/app.ts';
import { createEntry, deleteEntry, updateEntry } from '../src/entries.ts';
import { openStore, type Store } from '../src/store.ts';
import { issueToken } from '../src/tokens.ts';
import { loadTypes, readTypeFile, tryTypes, writeTypeFile, type FileType, type LoadResult } from '../src/type-file.ts';
import { changeType, createType, purgeField, type FieldChange, type RuleResult } from '../src/types.ts';
import { element } from './markup.ts';

const HOST = 'localhost:3000';

async function box(t: TestContext) {
  const store = openStore(join(mkdtempSync(join(tmpdir(), 'sallimmang-reference-')), 'data.sqlite'));
  const app = buildApp({ store, password: 'correct horse', wrongGuessDelayMs: 0 });
  await app.ready();
  t.after(async () => {
    await app.close();
    store.close();
  });
  return { store, app };
}

const name: FieldChange = { label: 'Name', kind: 'text', required: false };
const ref = (label: string, target: string, required = false): FieldChange => ({ label, kind: 'reference', required, target });
const kept = (change: FieldChange, from = change.label.toLowerCase()): FieldChange => ({ ...change, from });

function make(store: Store, label: string, fields: FieldChange[]): void {
  const made = createType(store, { label, fields });
  assert.ok(made.ok, made.ok ? '' : made.message);
}

function change(store: Store, key: string, fields: FieldChange[], more: { key?: string } = {}): RuleResult {
  const type = store.getType(key)!;
  return changeType(store, key, { version: type.version, label: type.label, fields, ...more });
}

function refusedWith(result: RuleResult, message: string): void {
  assert.equal(result.ok, false);
  assert.equal(!result.ok && result.message, message);
}

function add(store: Store, type: string, data: Record<string, unknown>) {
  const saved = createEntry(store, type, data);
  assert.ok(saved.ok, saved.ok ? '' : JSON.stringify(saved));
  return saved.entry;
}

// People, and recipes that each have a Cook.
function kitchen(store: Store): void {
  make(store, 'Person', [name]);
  make(store, 'Recipe', [{ label: 'Title', kind: 'text', required: false }, ref('Cook', 'person')]);
}

const targetOf = (store: Store, type: string, field: string) => store.getType(type)!.fields.find((f) => f.key === field)!.target;

test('a reference needs a type that is there, and only a reference has one', async (t) => {
  const { store } = await box(t);
  make(store, 'Person', [name]);
  refusedWith(
    createType(store, { label: 'Recipe', fields: [ref('Cook', 'chef')] }),
    '"Cook" points at "chef", and there\'s no type with that key. Make that type first, or load it from the same file.',
  );
  refusedWith(
    createType(store, { label: 'Recipe', fields: [{ label: 'Cook', kind: 'reference', required: false }] }),
    '"Cook" is a reference, so it needs a type to point at. Give it "target", the key of that type.',
  );
  refusedWith(
    createType(store, { label: 'Recipe', fields: [{ ...name, target: 'person' }] }),
    '"Name" isn\'t a reference field, so it can\'t point at a type. Take "target" off, or make it a reference.',
  );
  assert.equal(store.getType('recipe'), undefined);
});

test('the target can change until the type has an entry, and a change that does not say keeps it', async (t) => {
  const { store } = await box(t);
  kitchen(store);
  make(store, 'Pet', [name]);
  const title: FieldChange = { from: 'title', label: 'Title', kind: 'text', required: false };
  assert.ok(change(store, 'recipe', [title, kept(ref('Cook', 'pet'))]).ok);
  assert.ok(change(store, 'recipe', [title, { from: 'cook', label: 'Chef', kind: 'reference', required: false }]).ok);
  assert.equal(targetOf(store, 'recipe', 'cook'), 'pet');
  add(store, 'recipe', { title: 'Soup' });
  refusedWith(
    change(store, 'recipe', [title, { ...ref('Chef', 'person'), from: 'cook' }]),
    '"Chef" points at "pet", and that\'s frozen, because the type already has entries. ' +
      'Add a new reference field for "person", and remove "Chef".',
  );
});

test('a new key for a type moves everything that points at it, itself included', async (t) => {
  const { store } = await box(t);
  make(store, 'Person', [name]);
  assert.ok(change(store, 'person', [kept(name), ref('Mentor', 'person')]).ok);
  make(store, 'Recipe', [ref('Cook', 'person')]);
  add(store, 'recipe', {});
  const before = store.getType('recipe')!.version;

  // As the type form sends it: the field still names the old key.
  const renamed = change(store, 'person', [kept(name), kept(ref('Mentor', 'person'))], { key: 'cook' });
  assert.ok(renamed.ok, renamed.ok ? '' : renamed.message);
  assert.equal(targetOf(store, 'cook', 'mentor'), 'cook');
  assert.equal(targetOf(store, 'recipe', 'cook'), 'cook');
  assert.equal(store.getType('recipe')!.version, before + 1, 'a form open on Recipe is stale now');
  const cook = add(store, 'cook', { name: 'Ana' });
  add(store, 'recipe', { cook: cook.id });
});

test('required is refused on references that go round in a circle, and fine otherwise', async (t) => {
  const { store } = await box(t);
  refusedWith(
    createType(store, { label: 'Category', fields: [ref('Part of', 'category', true)] }),
    '"Part of" can\'t be required on "Category": it points back at "Category", and the first one would have nothing to point at. Untick Required.',
  );
  make(store, 'Person', [name]);
  make(store, 'Recipe', [ref('Cook', 'person', true)]);
  refusedWith(
    change(store, 'person', [kept(name), ref('Signature dish', 'recipe', true)]),
    'Required can\'t be on "Signature dish": "Person" needs an entry from "Recipe" and "Recipe" needs an entry from "Person", ' +
      'so neither could be added first. Untick Required on one of them.',
  );
  make(store, 'Menu', [ref('Main', 'recipe', true)]);
  refusedWith(
    change(store, 'person', [kept(name), ref('Menu', 'menu', true)]),
    'Required can\'t be on "Menu": "Person" needs an entry from "Menu", "Menu" needs an entry from "Recipe", and "Recipe" needs an entry from "Person", ' +
      'so none of them could be added first. Untick Required on one of them.',
  );
  assert.ok(change(store, 'person', [kept(name), ref('Menu', 'menu')]).ok, 'optional, so someone can go first');
});

test('a required reference to a type with no entries yet is allowed', async (t) => {
  const { store } = await box(t);
  make(store, 'Person', [name]);
  make(store, 'Recipe', [ref('Cook', 'person', true)]);
  const cook = add(store, 'person', { name: 'Ana' });
  add(store, 'recipe', { cook: cook.id });
});

test('a script gives a recipe a cook, reads it, and can not delete that person', async (t) => {
  const { store, app } = await box(t);
  kitchen(store);
  const headers = { authorization: `Bearer ${issueToken(store, { name: 'script', access: 'read+write', types: 'every' }).secret}` };
  const call = async (method: 'GET' | 'POST' | 'PATCH' | 'DELETE', url: string, payload?: object) => {
    const res = await app.inject({ method, url: `/api${url}`, headers, payload });
    return { status: res.statusCode, body: res.body === '' ? undefined : res.json() };
  };

  const types = await call('GET', '/types');
  assert.equal(types.body.types[1].fields[1].target, 'person');

  const ana = add(store, 'person', { name: 'Ana' });
  for (const [sent, message] of [
    ['nobody', 'Cook has to be a "Person" entry, and there\'s none with the id "nobody". Check the id.'],
    [7, 'Cook has to be the id of a "Person" entry, in quotes.'],
  ] as const) {
    const refused = await call('POST', '/types/recipe/entries', { data: { cook: sent } });
    assert.equal(refused.status, 422);
    assert.deepEqual(refused.body.error.fields, [{ key: 'cook', message }]);
  }

  const soup = await call('POST', '/types/recipe/entries', { data: { title: 'Soup', cook: ana.id } });
  assert.equal(soup.body.data.cook, ana.id);
  // An entry of another type is not a person, though it is an entry.
  assert.equal((await call('POST', '/types/recipe/entries', { data: { cook: soup.body.id } })).status, 422);
  await call('POST', '/types/recipe/entries', { data: { title: 'Bread', cook: ana.id } });

  const refused = await call('DELETE', `/types/person/entries/${ana.id}?version=1`);
  assert.equal(refused.status, 409);
  assert.equal(refused.body.error.message, 'Not deleted: 2 entries point at "Ana" through "Cook". Change them first, then delete. They are: Soup, Bread.');
  assert.ok(store.getEntry('person', ana.id));
  // A stale delete says stale, whatever points at the entry.
  assert.match((await call('DELETE', `/types/person/entries/${ana.id}?version=9`)).body.error.message, /changed since you read it/);
});

test('an entry that only points at itself can be deleted', async (t) => {
  const { store } = await box(t);
  make(store, 'Person', [name]);
  assert.ok(change(store, 'person', [kept(name), ref('Mentor', 'person')]).ok);
  const ana = add(store, 'person', { name: 'Ana' });
  assert.ok(updateEntry(store, 'person', ana.id, 1, { mentor: ana.id }).ok);
  assert.deepEqual(deleteEntry(store, 'person', ana.id, 2, 'every'), { ok: true });
});

test('a long list of what points at an entry names 50 and counts the rest', async (t) => {
  const { store } = await box(t);
  kitchen(store);
  const ana = add(store, 'person', { name: 'Ana' });
  for (let i = 1; i <= 53; i++) add(store, 'recipe', { title: `Dish ${i}`, cook: ana.id });
  const refused = deleteEntry(store, 'person', ana.id, 1, 'every');
  assert.ok(!refused.ok && refused.reason === 'pointed-at');
  const [group] = refused.groups;
  assert.deepEqual([group!.count, group!.entries.length, group!.more], [53, 50, 3]);
});

test('the delete page names and links what is in the way, and offers to remove the values of a removed field', async (t) => {
  const { store, app } = await box(t);
  kitchen(store);
  const ana = add(store, 'person', { name: 'Ana' });
  const soup = add(store, 'recipe', { title: 'Soup <1>', cook: ana.id });
  const headers = { host: HOST, origin: `http://${HOST}`, 'content-type': 'application/x-www-form-urlencoded' };
  const login = await app.inject({ method: 'POST', url: '/admin/login', headers, payload: 'password=correct+horse' });
  const cookie = String(login.headers['set-cookie']).split(';')[0]!;
  const remove = async () => {
    const res = await app.inject({
      method: 'POST',
      url: `/admin/types/person/entries/${ana.id}/delete`,
      headers: { ...headers, cookie },
      payload: 'version=1',
    });
    return { status: res.statusCode, page: res.body };
  };

  const live = await remove();
  assert.equal(live.status, 422);
  assert.match(live.page, /<div role="alert" tabindex="-1" autofocus>/);
  assert.ok(live.page.includes(`Change it first, then delete. It is: <a href="/admin/types/recipe/entries/${soup.id}">Soup &lt;1&gt;</a>.</p>`), live.page);
  assert.doesNotMatch(live.page, /will be kept/);
  assert.doesNotMatch(live.page, element('button', 'Delete entry'));

  assert.ok(change(store, 'recipe', [{ from: 'title', label: 'Title', kind: 'text', required: false }]).ok);
  const removed = await remove();
  assert.match(removed.page, /1 entry points at &quot;Ana&quot; through &quot;Cook&quot;, a removed field\. Remove the values of &quot;Cook&quot;, then delete\./);
  // The way out comes before the names.
  const link = removed.page.indexOf('<a href="/admin/types/recipe/fields/cook/purge">Remove its values</a>');
  assert.ok(link > 0 && link < removed.page.indexOf(`It is: <a href="/admin/types/recipe/entries/${soup.id}">`), removed.page);

  assert.ok(purgeField(store, 'recipe', 'cook', store.getType('recipe')!.version).ok);
  assert.equal((await remove()).status, 303);
});

function read(types: object[], version = 5): FileType[] {
  const file = readTypeFile(JSON.stringify({ sallimmang: version, types }));
  assert.ok(file.ok, file.ok ? '' : file.message);
  return file.types;
}

const inFile = (key: string, target: string, required = false) => ({
  key,
  label: key,
  fields: [{ key: 'to', label: 'To', kind: 'reference', required, target }],
});

const messages = (result: LoadResult) => (!result.ok && result.reason === 'refused' ? result.refused.map((r) => r.message) : []);

test('two types that point at each other go into a file and load from it, in either order', async (t) => {
  const { store } = await box(t);
  make(store, 'Person', [name]);
  make(store, 'Recipe', [ref('Cook', 'person')]);
  assert.ok(change(store, 'person', [kept(name), ref('Favourite', 'recipe')]).ok);
  const text = writeTypeFile(store.listTypes());
  assert.match(text, /"sallimmang": 5/);
  const file = readTypeFile(text);
  assert.ok(file.ok);

  for (const types of [file.types, file.types.toReversed()]) {
    const { store: other } = await box(t);
    const loaded = loadTypes(other, types, { person: 0, recipe: 0 });
    assert.ok(loaded.ok, JSON.stringify(loaded));
    assert.equal(targetOf(other, 'person', 'favourite'), 'recipe');
    assert.equal(targetOf(other, 'recipe', 'cook'), 'person');
    assert.equal(writeTypeFile([other.getType('person')!, other.getType('recipe')!]), text);
    const again = tryTypes(other, types);
    assert.deepEqual(again.ok && again.types.map((type) => type.what), ['same', 'same']);
  }
});

test('a file is refused whole for a target that is nowhere, or a required circle', async (t) => {
  const { store } = await box(t);
  assert.deepEqual(messages(tryTypes(store, read([inFile('a', 'b'), inFile('c', 'c')]))), [
    '"To" points at "b", and there\'s no type with that key. Make that type first, or load it from the same file.',
  ]);
  const circle = tryTypes(store, read([inFile('a', 'b', true), inFile('b', 'a', true)]));
  assert.equal(messages(circle).length, 2);
  assert.match(messages(circle)[0]!, /^Required can't be on "To": "a" needs an entry from "b" and "b" needs an entry from "a"/);
  assert.equal(store.listTypes().length, 0);
});

test('a file may move Required from one side of a circle to the other, whichever type comes first', async (t) => {
  const { store } = await box(t);
  assert.ok(loadTypes(store, read([inFile('a', 'b'), inFile('b', 'a', true)]), { a: 0, b: 0 }).ok);
  const flipped = loadTypes(store, read([inFile('a', 'b', true), inFile('b', 'a')]), { a: 1, b: 1 });
  assert.ok(flipped.ok, JSON.stringify(flipped));
});

test('a file that says version 4 can not hold a reference', () => {
  const file = readTypeFile(JSON.stringify({ sallimmang: 4, types: [inFile('a', 'a')] }));
  assert.match(file.ok ? '' : file.message, /is reference, which a file saved as version 4 can't hold.*change "sallimmang" at the top to 5/);
});

test('the page before Load says what a reference points at, new field or changed one', async (t) => {
  const { store } = await box(t);
  make(store, 'Person', [name]);
  make(store, 'Recipe', [name]);
  const file = read([
    {
      key: 'recipe',
      label: 'Recipe',
      fields: [
        { key: 'name', label: 'Name', kind: 'reference', target: 'person' },
        { key: 'cook', label: 'Cook', kind: 'reference', target: 'person' },
      ],
    },
  ]);
  const tried = tryTypes(store, file);
  assert.ok(tried.ok, JSON.stringify(tried));
  assert.deepEqual(
    tried.types[0]!.changes.map((c) => c.message),
    ['"Name" was text and is reference to "person" now.', 'New field "Cook": reference to "person".'],
  );
});

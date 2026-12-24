// A type made on one sallimmang and loaded on another, through the admin, as a browser does it.

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildApp } from '../src/app.ts';
import { createEntry } from '../src/entries.ts';
import { openStore, type FieldDef, type Store } from '../src/store.ts';
import { FILE_VERSION, readTypeFile, writeTypeFile } from '../src/type-file.ts';
import { changeType, createType, type FieldChange } from '../src/types.ts';
import { element } from './markup.ts';

const HOST = 'localhost:3000';

async function box(t: TestContext) {
  const store: Store = openStore(join(mkdtempSync(join(tmpdir(), 'sallimmang-type-file-')), 'data.sqlite'));
  const app = buildApp({ store, password: 'pw', wrongGuessDelayMs: 0 });
  await app.ready();
  t.after(async () => {
    await app.close();
    store.close();
  });
  const common = { host: HOST, origin: `http://${HOST}` };
  const post = (url: string, form: Record<string, string>, cookie = '') =>
    app.inject({
      method: 'POST',
      url,
      headers: { ...common, cookie, 'content-type': 'application/x-www-form-urlencoded' },
      payload: new URLSearchParams(form).toString(),
    });
  const login = await post('/admin/login', { password: 'pw' });
  const cookie = String(login.headers['set-cookie']).split(';')[0]!;

  const pick = (file: string | Buffer, signedIn = true, cutOff = 0) => upload('/admin/load-types', file, signedIn, cutOff);
  async function upload(url: string, file: string | Buffer, signedIn = true, cutOff = 0) {
    const form = new FormData();
    form.set('file', new Blob([new Uint8Array(Buffer.from(file))], { type: 'application/json' }), 'recipe.sallimmang.json');
    const sent = new Response(form);
    const body = Buffer.from(await sent.arrayBuffer());
    return app.inject({
      method: 'POST',
      url,
      headers: { ...common, cookie: signedIn ? cookie : '', 'content-type': sent.headers.get('content-type')! },
      payload: body.subarray(0, body.length - cutOff),
    });
  }
  // Presses Load on a preview page: sends back exactly the hidden boxes it holds.
  const load = (page: string) => post('/admin/load-types/yes', hiddenIn(page), cookie);
  const save = (url: string) => app.inject({ method: 'GET', url, headers: { ...common, cookie } });
  return { store, pick, upload, load, save, post: (url: string, form: Record<string, string>) => post(url, form, cookie) };
}

function unescape(text: string): string {
  return text.replaceAll('&#39;', "'").replaceAll('&quot;', '"').replaceAll('&gt;', '>').replaceAll('&lt;', '<').replaceAll('&amp;', '&');
}

function hiddenIn(page: string): Record<string, string> {
  return Object.fromEntries([...page.matchAll(/<input type="hidden" name="(\w+)" value="([^"]*)">/g)].map((m) => [m[1]!, unescape(m[2]!)]));
}

function linesIn(page: string): string[] {
  return [...page.match(/<main>[\s\S]*<\/main>/)![0].matchAll(/<li>((?!<a )[\s\S]*?)(?:<p>|<\/li>)/g)].map((m) => unescape(m[1]!));
}

const title: FieldChange = { label: 'Title', kind: 'text', required: true };
const cookTime: FieldChange = { label: 'Cook time', kind: 'number', required: false };

function make(store: Store, fields: FieldChange[] = [title, cookTime]): void {
  assert.ok(createType(store, { label: 'Recipe', fields }).ok);
}

function change(store: Store, fields: FieldChange[], label = 'Recipe'): void {
  const result = changeType(store, 'recipe', { version: store.getType('recipe')!.version, label, fields });
  assert.ok(result.ok, result.ok ? '' : result.message);
}

function add(store: Store, data: Record<string, unknown>) {
  const saved = createEntry(store, 'recipe', data);
  assert.ok(saved.ok);
  return saved.entry;
}

const from = (key: string, field: FieldChange): FieldChange => ({ ...field, from: key });

test('a type saved on one box and loaded on another has the same keys, kinds and labels, and nothing happens before Load', async (t) => {
  const [staging, prod] = [await box(t), await box(t)];
  make(staging.store, [title, { label: '재료 & <b>"more"</b>', key: 'ingredients', kind: 'long_text', required: false }]);

  const saved = await staging.save('/admin/type-file?type=recipe');
  assert.equal(saved.headers['content-disposition'], 'attachment; filename="recipe.sallimmang.json"');

  const preview = await prod.pick(saved.body);
  assert.equal(preview.statusCode, 200);
  assert.deepEqual(linesIn(preview.body), ['New field "Title": text, has to be filled in.', 'New field "재료 & <b>"more"</b>": long text.']);
  assert.equal(prod.store.getType('recipe'), undefined);

  const loaded = await prod.load(preview.body);
  assert.equal(loaded.headers.location, '/admin/setup?loaded=1');
  assert.deepEqual(prod.store.getType('recipe')?.fields, staging.store.getType('recipe')?.fields);
});

test('every type goes in one file, and entries never do', async (t) => {
  const [staging, prod] = [await box(t), await box(t)];
  make(staging.store);
  add(staging.store, { title: 'Secret soup' });
  assert.ok(createType(staging.store, { label: 'Event', fields: [title] }).ok);
  const saved = await staging.save('/admin/type-file');
  assert.doesNotMatch(saved.body, /Secret/);
  await prod.load((await prod.pick(saved.body)).body);
  assert.deepEqual(prod.store.listTypes().map((type) => type.key).sort(), ['event', 'recipe']);
});

test('loading the same file again changes nothing, not even the version', async (t) => {
  const { store, pick } = await box(t);
  make(store);
  const preview = await pick(writeTypeFile(store.listTypes()));
  assert.match(preview.body, /Nothing to load/);
  assert.doesNotMatch(preview.body, element('button', 'Load'));
  assert.equal(store.getType('recipe')?.version, 1);
});

test('a later file changes the type, says how, and leaves the entries alone', async (t) => {
  const [staging, prod] = [await box(t), await box(t)];
  make(staging.store);
  await prod.load((await prod.pick(writeTypeFile(staging.store.listTypes()))).body);
  const soup = add(prod.store, { title: 'Soup', cook_time: 20 });
  change(staging.store, [{ label: 'Servings', kind: 'number', required: false }, from('title', { ...title, label: 'Name' })], 'Dish');

  const preview = await prod.pick(writeTypeFile(staging.store.listTypes()));
  assert.deepEqual(linesIn(preview.body), [
    '"Recipe" is called "Dish" now.',
    'New field "Servings": number.',
    '"Title" is called "Name" now.',
    `"Cook time" is removed. 1 entry has something in it. That's kept, but nobody sees it until the field is brought back.`,
  ]);
  assert.match(preview.body, new RegExp(`<a href="/admin/types/recipe/entries/${soup.id}" target="_blank" rel="noopener">Soup</a>`));
  assert.equal(prod.store.getType('recipe')?.version, 1);
  await prod.load(preview.body);
  // `since` is about one box's own saves: the field is new on prod, which has entries, and wasn't on staging.
  const fields = (store: Store) => store.getType('recipe')?.fields.map(({ since, ...field }) => field);
  assert.deepEqual(fields(prod.store), fields(staging.store));
  assert.deepEqual(prod.store.getEntry('recipe', soup.id)?.data, { title: 'Soup', cook_time: 20 });
});

test('a field removed on the first box keeps its key taken on the others', async (t) => {
  const [staging, third] = [await box(t), await box(t)];
  make(staging.store);
  change(staging.store, [from('title', title)]);
  await third.load((await third.pick(writeTypeFile(staging.store.listTypes()))).body);
  const reuse = changeType(third.store, 'recipe', {
    version: 1,
    label: 'Recipe',
    fields: [from('title', title), { label: 'Resting', key: 'cook_time', kind: 'number', required: false }],
  });
  assert.equal(reuse.ok, false);
});

test('a field that was removed only here stays removed, and the file counts as the same', async (t) => {
  const { store, pick } = await box(t);
  make(store, [title]);
  const file = writeTypeFile(store.listTypes());
  change(store, [from('title', title), cookTime]);
  change(store, [from('title', title)]);
  assert.match((await pick(file)).body, /Nothing to load/);
});

test('one refused type stops the whole file, and the page links the entries in the way', async (t) => {
  const { store, pick } = await box(t);
  make(store);
  const soup = add(store, { title: 'Soup' });
  const field = (key: string, label: string, kind: string, required: boolean) => ({ key, label, kind, required });
  const file = JSON.stringify({
    sallimmang: 1,
    types: [
      { key: 'event', label: 'Event', fields: [] },
      { key: 'recipe', label: 'Recipe', fields: [field('title', 'Title', 'text', true), field('cook_time', 'Cook time', 'number', true)] },
    ],
  });
  const refused = await pick(file);
  assert.equal(refused.statusCode, 422);
  assert.match(refused.body, new RegExp(`<a href="/admin/types/recipe/entries/${soup.id}" target="_blank" rel="noopener">Soup</a>`));
  assert.equal(store.getType('event'), undefined);
  assert.equal(store.getType('recipe')?.version, 1);
});

test('a type changed here after the preview is not loaded over, and the page shows what the file does now', async (t) => {
  const { store, pick, load } = await box(t);
  make(store, [title]);
  const file = writeTypeFile(store.listTypes()).replace('"Title"', '"Name"');
  const preview = await pick(file);
  change(store, [from('title', title), cookTime]);
  const again = await load(preview.body);
  assert.equal(again.statusCode, 422);
  assert.match(again.body, /changed after you opened this page/);
  assert.match(again.body, /&quot;Cook time&quot; is removed\. No entry has anything in it\./);
  assert.equal(store.getType('recipe')?.version, 2);
  assert.equal((await load(again.body)).statusCode, 303);
  assert.equal(store.getType('recipe')?.fields[0]?.label, 'Name');
});

test('without what was seen on the preview, nothing is loaded', async (t) => {
  const { store, post } = await box(t);
  const file = '{ "sallimmang": 1, "types": [{ "key": "recipe", "label": "Recipe", "fields": [] }] }';
  for (const seen of ['', 'null', '[]', '{}', '{"recipe":"0"}']) {
    assert.equal((await post('/admin/load-types/yes', { file, seen })).statusCode, 422, seen);
  }
  assert.equal(store.getType('recipe'), undefined);
});

test('logged out while picking a file: Send again carries on with it', async (t) => {
  const { store, pick, post } = await box(t);
  make(store);
  const file = writeTypeFile(store.listTypes()).replace('"Cook time"', '"Minutes"');
  const page = await pick(file, false);
  assert.equal(page.statusCode, 401);
  assert.match(page.body, /Send again/);
  const preview = await post('/admin/load-types', hiddenIn(page.body));
  assert.equal(preview.statusCode, 200);
  assert.deepEqual(linesIn(preview.body), ['"Cook time" is called "Minutes" now.']);
});

test('a file with a byte order mark loads, and one in another encoding is refused', async (t) => {
  const { store, pick } = await box(t);
  make(store);
  const file = writeTypeFile(store.listTypes());
  assert.match((await pick(`﻿${file}`)).body, /Nothing to load/);
  const latin1 = await pick(Buffer.from(file.replace('Cook time', 'Durée'), 'latin1'));
  assert.equal(latin1.statusCode, 422);
  assert.match(latin1.body, /Save it as UTF-8/);
});

test('a removed field with values in many entries names 20 of them and counts the rest', async (t) => {
  const { store, pick } = await box(t);
  make(store, [title]);
  const file = writeTypeFile(store.listTypes());
  change(store, [from('title', title), cookTime]);
  for (let i = 0; i < 25; i++) add(store, { title: `Soup ${i}`, cook_time: i });
  add(store, { title: 'Bread' });
  const { body } = await pick(file);
  assert.match(body, /25 entries have something in it/);
  assert.equal(body.match(/>Soup \d+<\/a>/g)?.length, 20);
  assert.match(body, /and 5 more/);
});

test('a label with a U+FFFD in it is saved to a file that loads', async (t) => {
  const [staging, prod] = [await box(t), await box(t)];
  make(staging.store, [{ ...title, label: 'Caf\uFFFD' }]);
  await prod.load((await prod.pick((await staging.save('/admin/type-file')).body)).body);
  assert.equal(prod.store.getType('recipe')?.fields[0]?.label, 'Caf\uFFFD');
});

test('a removed field keyed "constructor" counts only the entries that have one', async (t) => {
  const { store, pick } = await box(t);
  make(store, [title]);
  const file = writeTypeFile(store.listTypes());
  const constructor: FieldChange = { label: 'Constructor', key: 'constructor', kind: 'text', required: false };
  change(store, [from('title', title), constructor]);
  add(store, { title: 'Monza' });
  assert.match((await pick(file)).body, /&quot;Constructor&quot; is removed\. No entry has anything in it\./);
  add(store, { title: 'Spa', constructor: 'Ferrari' });
  assert.match((await pick(file)).body, /&quot;Constructor&quot; is removed\. 1 entry has something in it\./);
});

test('pressing Load twice does not say nothing was loaded', async (t) => {
  const { store, pick, load } = await box(t);
  make(store);
  const preview = await pick(writeTypeFile(store.listTypes()).replace('"Cook time"', '"Minutes"'));
  assert.equal((await load(preview.body)).statusCode, 303);
  const second = await load(preview.body);
  assert.equal(second.statusCode, 200);
  assert.match(second.body, /Nothing to load/);
  assert.doesNotMatch(second.body, /nothing was loaded/);
  assert.equal(store.getType('recipe')?.version, 2);
});

// The entry form takes files too, for pictures (pictures.test.ts).
test('the other pages take no upload', async (t) => {
  const { store, upload } = await box(t);
  make(store, [{ ...title, required: false }]);
  for (const url of ['/admin/types', '/admin/types/recipe', '/admin/tokens', '/admin/types/recipe/entries/paste']) {
    assert.equal((await upload(url, '{}')).statusCode, 415, url);
  }
  assert.equal(store.getType('recipe')?.version, 1);
});

test('an upload that is cut off or not an upload at all asks for a file', async (t) => {
  const { store, pick, post } = await box(t);
  make(store);
  for (const res of [await pick(writeTypeFile(store.listTypes()), true, 60), await post('/admin/load-types', {})]) {
    assert.equal(res.statusCode, 422);
    assert.match(res.body, /No file was picked/);
  }
});

// A file somebody saved with version 1. NEVER EDIT THIS TEXT. If it stops loading, fix the reader, not the file: people
// have these in git and in chats, and rule 10 in CLAUDE.md says they load in every later version. A new version gets a
// text of its own next to this one.
const SAVED_BY_VERSION_1 = `{
  "sallimmang": 1,
  "types": [
    {
      "key": "recipe",
      "label": "Recipe",
      "fields": [
        { "key": "title", "label": "Title", "kind": "text", "required": true },
        { "key": "steps", "label": "Steps", "kind": "long_text", "required": false },
        { "key": "servings", "label": "Servings", "kind": "number" },
        { "key": "cook_time", "label": "Cook time", "kind": "number", "required": false, "removed": true }
      ]
    }
  ]
}
`;

test('a file saved by version 1 loads', async (t) => {
  const { store, pick, load } = await box(t);
  assert.equal((await load((await pick(SAVED_BY_VERSION_1)).body)).statusCode, 303);
  assert.equal(store.getType('recipe')?.label, 'Recipe');
  assert.deepEqual(store.getType('recipe')?.fields, [
    { key: 'title', label: 'Title', kind: 'text', required: true, hidden: false },
    { key: 'steps', label: 'Steps', kind: 'long_text', required: false, hidden: false },
    { key: 'servings', label: 'Servings', kind: 'number', required: false, hidden: false },
    { key: 'cook_time', label: 'Cook time', kind: 'number', required: false, hidden: true },
  ]);
});

// What is written today. If this fails, new files look different: see FILE_VERSION for what that takes.
test('the file looks like this', () => {
  const fields: FieldDef[] = [
    { key: 'title', label: 'Title', kind: 'text', required: true, hidden: false },
    { key: 'cook_time', label: 'Cook time', kind: 'number', required: false, hidden: true },
  ];
  const text = writeTypeFile([{ key: 'recipe', label: 'Recipe', fields, version: 7, hasEntries: true, created: '2026-12-22' }]);
  assert.deepEqual(JSON.parse(text), {
    sallimmang: 1,
    types: [
      {
        key: 'recipe',
        label: 'Recipe',
        fields: [
          { key: 'title', label: 'Title', kind: 'text', required: true },
          { key: 'cook_time', label: 'Cook time', kind: 'number', required: false, removed: true },
        ],
      },
    ],
  });
  assert.ok(readTypeFile(text).ok);
});

// A kind that a file of version 1 can't hold: the version says so, and a plain file stays at 1 so older prods load it.
test('a file that has a yes or no field is version 2, and a plain one is still version 1', () => {
  const plain: FieldDef[] = [{ key: 'title', label: 'Title', kind: 'text', required: true, hidden: false }];
  const withYesNo: FieldDef[] = [...plain, { key: 'vegetarian', label: 'Vegetarian', kind: 'yes_no', required: false, hidden: false }];
  const type = (fields: FieldDef[]) => ({ key: 'recipe', label: 'Recipe', fields, version: 1, hasEntries: false, created: '2026-12-22' });
  assert.equal(JSON.parse(writeTypeFile([type(plain)])).sallimmang, 1);
  assert.equal(JSON.parse(writeTypeFile([type(withYesNo)])).sallimmang, 2);
  assert.equal(JSON.parse(writeTypeFile([type(plain), { ...type(withYesNo), key: 'book' }])).sallimmang, 2);
  assert.ok(readTypeFile(writeTypeFile([type(withYesNo)])).ok);
});

test('a version 1 file with a yes or no field is refused, and says which field and what to do', () => {
  const file = JSON.stringify({
    sallimmang: 1,
    types: [{ key: 'recipe', label: 'Recipe', fields: [{ key: 'vegetarian', label: 'Vegetarian', kind: 'yes_no', required: false }] }],
  });
  const result = readTypeFile(file);
  assert.ok(!result.ok);
  assert.match(result.message, /Field "vegetarian" of "recipe" is yes\/no, which a file saved as version 1 can't hold\. If you wrote it by hand, change "sallimmang" at the top to 2 and load it again/);
});

test('a kind nobody has is left to the type rules to refuse, not called a version problem', () => {
  const file = JSON.stringify({
    sallimmang: 1,
    types: [{ key: 'recipe', label: 'Recipe', fields: [{ key: 'day', label: 'Day', kind: 'colour', required: false }] }],
  });
  assert.ok(readTypeFile(file).ok);
});

test('a version 2 file with a date field is refused, and says to change the number to 3', () => {
  const file = JSON.stringify({
    sallimmang: 2,
    types: [{ key: 'recipe', label: 'Recipe', fields: [{ key: 'day', label: 'Day', kind: 'date', required: false }] }],
  });
  const result = readTypeFile(file);
  assert.ok(!result.ok);
  assert.match(result.message, /Field "day" of "recipe" is date, which a file saved as version 2 can't hold\. If you wrote it by hand, change "sallimmang" at the top to 3/);
});

test('a file from a newer sallimmang is refused before anything else', () => {
  const result = readTypeFile(JSON.stringify({ sallimmang: FILE_VERSION + 1, types: [] }));
  assert.ok(!result.ok);
  assert.match(result.message, /newer sallimmang/);
});

test('a file that has a date field is version 3, and a yes or no file stays at 2', () => {
  const plain: FieldDef[] = [{ key: 'title', label: 'Title', kind: 'text', required: true, hidden: false }];
  const withDate: FieldDef[] = [...plain, { key: 'day', label: 'Day', kind: 'date', required: false, hidden: false }];
  const withYesNo: FieldDef[] = [...plain, { key: 'vegetarian', label: 'Vegetarian', kind: 'yes_no', required: false, hidden: false }];
  const type = (fields: FieldDef[]) => ({ key: 'recipe', label: 'Recipe', fields, version: 1, hasEntries: false, created: '2026-12-22' });
  assert.equal(JSON.parse(writeTypeFile([type(withDate)])).sallimmang, 3);
  assert.equal(JSON.parse(writeTypeFile([type(withYesNo)])).sallimmang, 2);
  assert.ok(readTypeFile(writeTypeFile([type(withDate)])).ok);
});

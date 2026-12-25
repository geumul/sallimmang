import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildApp } from '../src/app.ts';
import { openStore, type FieldDef, type Store } from '../src/store.ts';
import { element } from './markup.ts';

const PASSWORD = 'correct horse';
const HOST = 'localhost:3000';
const ORIGIN = `http://${HOST}`;

const fields: FieldDef[] = [
  { key: 'title', label: 'Title', kind: 'text', required: true, hidden: false },
  { key: 'steps', label: 'Steps', kind: 'long_text', required: false, hidden: false },
  { key: 'cook_time', label: 'Cook time', kind: 'number', required: false, hidden: false },
];

// The recipe fields with steps removed from the type, as a type change would leave them.
function withStepsRemoved(): FieldDef[] {
  return fields.map((field) => (field.key === 'steps' ? { ...field, hidden: true } : field));
}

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

  // A blank entry form, as a browser gets to it: the bare address sends it on to one with an id.
  async function open(url: string) {
    const res = await send('GET', url);
    return res.statusCode === 303 ? send('GET', String(res.headers.location)) : res;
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

  return { store, send, open };
}

test('the list shows the newest saved first, twenty at a time, with a link to the older ones', async (t) => {
  const { store, send } = await setUp(t);
  for (let i = 0; i < 22; i++) store.createEntry('recipe', { title: `Dish ${i}` });
  const res = await send('GET', '/admin/types/recipe/entries');
  assert.equal(res.statusCode, 200);
  assert.equal([...res.body.matchAll(/<li><a href="\/admin\/types\/recipe\/entries\/[0-9a-f-]+">/g)].length, 20);
  assert.match(res.body, /Dish 21/);
  assert.doesNotMatch(res.body, /Dish 0</);
  assert.match(res.body, /22 in all, newest saved first\./);
  const older = res.body.match(/href="(\/admin\/types\/recipe\/entries\?before=\d+)">Older entries/);
  assert.ok(older, 'an Older entries link');
  const rest = await send('GET', older[1]!.replace(/&amp;/g, '&'));
  assert.match(rest.body, /Dish 0</);
  assert.match(rest.body, /Dish 1</);
  assert.doesNotMatch(rest.body, /Dish 2</);
  assert.doesNotMatch(rest.body, /Older entries/, 'no further link on the last page');
});

test('on the first page a type opens its entries, and changing the type is a link of its own', async (t) => {
  const { send } = await setUp(t);
  const res = await send('GET', '/admin');
  assert.match(res.body, /<a href="\/admin\/types\/recipe\/entries">Recipe<\/a>/);
  assert.match(res.body, /<a href="\/admin\/types\/recipe\/entries\/new" class="button"><svg class="icon"[^>]*aria-hidden="true"[\s\S]*?<\/svg>New Recipe<\/a>/);
  // Changing a type is under Setup, not on the Writing page (#240).
  assert.match((await send('GET', '/admin/setup')).body, /<a href="\/admin\/types\/recipe">Recipe<\/a>/);
});

test('a list cursor that is not a number shows the newest page, not an error', async (t) => {
  const { store, send } = await setUp(t);
  store.createEntry('recipe', { title: 'Soup' });
  const res = await send('GET', '/admin/types/recipe/entries?before=abc');
  assert.equal(res.statusCode, 200);
  assert.match(res.body, /Soup/);
});

test('a new entry form has a box for each visible field and none for a removed one', async (t) => {
  const { open } = await setUp(t, [...fields, { key: 'old', label: 'Old', kind: 'text', required: false, hidden: true }]);
  const res = await open('/admin/types/recipe/entries/new');
  assert.equal(res.statusCode, 200);
  assert.match(res.body, /name="f_title"/);
  assert.match(res.body, /name="f_steps"/);
  assert.match(res.body, /name="f_cook_time"/);
  assert.doesNotMatch(res.body, /name="f_old"/);
});

test('adding an entry saves it and gives a blank form for the next one, naming what was added', async (t) => {
  const { store, send } = await setUp(t);
  const res = await send('POST', '/admin/types/recipe/entries', { f_title: 'Soup', f_steps: '1. Boil', f_cook_time: ' 12 ' });
  assert.equal(res.statusCode, 303);
  const entry = store.listEntries('recipe').entries[0]!;
  assert.equal(addedAt(res), entry.id);
  assert.deepEqual(entry.data, { title: 'Soup', steps: '1. Boil', cook_time: 12 });
  assert.equal(store.getType('recipe')?.hasEntries, true);
  const next = await send('GET', String(res.headers.location));
  assert.match(next.body, new RegExp(`Added Soup\\. Recipe has 1 entry now\\. <a href="/admin/types/recipe/entries/${entry.id}">Open it</a>`));
  // The next save adds a second entry. It can't change the first: the form posts to the list, with no version.
  assert.match(next.body, /<form method="post" action="\/admin\/types\/recipe\/entries" /);
  assert.doesNotMatch(next.body, /name="version"|value="Soup"|Boil/);
  // Two or more are "entries".
  const second = await send('POST', '/admin/types/recipe/entries', { f_title: 'Dal' });
  assert.match((await send('GET', String(second.headers.location))).body, /Added Dal\. Recipe has 2 entries now\. <a /);
});

test('no full stop after an added name that ends itself, cut ones included', async (t) => {
  const { send } = await setUp(t);
  for (const title of ['Mix well.', 'a'.repeat(81)]) {
    const res = await send('POST', '/admin/types/recipe/entries', { f_title: title });
    const { body } = await send('GET', String(res.headers.location));
    assert.match(body, /<p>Added (Mix well\.|a{80}…) Recipe has/, title);
  }
});

test('the line naming an added entry is left out when there is no such entry', async (t) => {
  const { open } = await setUp(t);
  const res = await open('/admin/types/recipe/entries/new?added=nothing');
  assert.equal(res.statusCode, 200);
  assert.doesNotMatch(res.body, /Added /);
});

test('an entry\'s own page links to a blank form', async (t) => {
  const { store, send } = await setUp(t);
  const made = store.createEntry('recipe', { title: 'Soup' });
  const res = await send('GET', `/admin/types/recipe/entries/${made.id}`);
  assert.match(res.body, /<a href="\/admin\/types\/recipe\/entries\/new">Add another entry<\/a>/);
});

test('a page drawn from what was sent is marked unsaved, and a blank new form is not', async (t) => {
  const { send } = await setUp(t);
  const refused = await send('POST', '/admin/types/recipe/entries', { f_title: '', f_steps: 'Stir' });
  assert.match(refused.body, /<form method="post"[^>]* data-unsaved[ >]/);
  const updated = await send('POST', '/admin/types/recipe/entries', { f_title: 'Soup', lists: 'update' });
  assert.match(updated.body, /<form method="post"[^>]* data-unsaved[ >]/);
  const blank = await send('GET', '/admin/types/recipe/entries/new');
  assert.doesNotMatch(blank.body, /data-unsaved/);
});

test('Get them back draws the kept words again and saves nothing (#308)', async (t) => {
  const { store, send } = await setUp(t);
  const back = await send('POST', '/admin/types/recipe/entries', { f_title: 'Dal', restore: '1' });
  assert.equal(back.statusCode, 200);
  assert.match(back.body, /Your words from before are back\. Nothing is saved yet\./);
  assert.match(back.body, /<form method="post"[^>]* data-unsaved[ >]/);
  assert.match(back.body, /name="f_title"[^>]* value="Dal"/);
  assert.equal(store.listEntries('recipe', { limit: 10 }).entries.length, 0);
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
  assert.match(res.body, /<textarea id="field-1" name="f_steps" rows="12" cols="60">\nStir<\/textarea>/);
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
  // Blank boxes the form showed as blank were not changed, so nothing new is written for them.
  assert.deepEqual(after.data, { title: 'Soup, better', source: 'grandma' });
});

test('saving a form unchanged leaves every stored value as it was, line breaks and all', async (t) => {
  const { store, send } = await setUp(t);
  const made = store.createEntry('recipe', {
    title: 'line one\nline two',
    steps: 'one\r\ntwo',
    cook_time: 1e-7,
  });
  // The form as a browser sends it back: textareas in CRLF, and the text box as it showed the value.
  const shown = await send('GET', `/admin/types/recipe/entries/${made.id}`);
  assert.match(shown.body, /<textarea id="field-0" name="f_title" rows="12" cols="60" required>\nline one\nline two<\/textarea>/);
  const res = await send('POST', `/admin/types/recipe/entries/${made.id}`, {
    version: '1',
    f_title: 'line one\r\nline two',
    f_steps: 'one\r\ntwo',
    f_cook_time: '1e-7',
  });
  assert.equal(res.statusCode, 303);
  const after = store.getEntry('recipe', made.id)!;
  assert.deepEqual(after.data, made.data);
  assert.equal(after.version, 1);
});

test('text typed in a form is stored with LF, so one typed character does not change every line', async (t) => {
  const { store, send } = await setUp(t);
  const made = store.createEntry('recipe', { title: 'Soup', steps: 'one\ntwo\nthree', cook_time: 4 });
  // The browser sends the textarea back in CRLF, with the typed "!" added on the last line.
  const res = await send('POST', `/admin/types/recipe/entries/${made.id}`, {
    version: '1',
    f_title: 'Soup',
    f_steps: 'one\r\ntwo\r\nthree!',
    f_cook_time: '4',
  });
  assert.equal(res.statusCode, 303);
  assert.equal(store.getEntry('recipe', made.id)!.data.steps, 'one\ntwo\nthree!');

  const added = await send('POST', '/admin/types/recipe/entries', { f_title: 'Pie', f_steps: 'a\r\nb', f_cook_time: '' });
  assert.equal(added.statusCode, 303);
  const pie = store.listEntries('recipe').entries.find((entry) => entry.data.title === 'Pie')!;
  assert.equal(pie.data.steps, 'a\nb');
});

test('the list shows when an entry was saved as a person reads it, with the machine form in datetime', async (t) => {
  const { store, send } = await setUp(t);
  const made = store.createEntry('recipe', { title: 'Soup' });
  const list = await send('GET', '/admin/types/recipe/entries');
  assert.match(list.body, new RegExp(`<time datetime="${made.updatedAt}">\\d{1,2} [A-Z][a-z]{2} \\d{4}, \\d{2}:\\d{2} UTC</time>`));
});

test('a number written in exponent form can be changed from its form', async (t) => {
  const { store, send } = await setUp(t);
  const made = store.createEntry('recipe', { title: 'Soup', cook_time: 5 });
  const res = await send('POST', `/admin/types/recipe/entries/${made.id}`, { version: '1', f_title: 'Soup', f_steps: '', f_cook_time: '2.5e1' });
  assert.equal(res.statusCode, 303);
  assert.equal(store.getEntry('recipe', made.id)?.data.cook_time, 25);
});

test('text that was typed for a field removed while the form was open is shown, not saved, and the save is refused', async (t) => {
  const { store, send } = await setUp(t, [...withStepsRemoved()]);
  const made = store.createEntry('recipe', { title: 'Soup', steps: 'Old steps' });
  const res = await send('POST', `/admin/types/recipe/entries/${made.id}`, {
    version: '1',
    f_title: 'Soup, new',
    f_steps: 'Typed before the removal',
    f_cook_time: '',
  });
  assert.equal(res.statusCode, 422);
  assert.match(res.body, /&quot;Steps&quot; was removed from this type while this form was open/);
  assert.match(res.body, /press Save again to save the rest/);
  assert.match(res.body, /Typed before the removal/);
  assert.match(res.body, /value="Soup, new"/);
  assert.equal(store.getEntry('recipe', made.id)?.version, 1);
  assert.equal(store.getEntry('recipe', made.id)?.data.title, 'Soup');

  // Pressing Save again on the page: the removed box is gone from the form, so the rest goes through.
  const again = await send('POST', `/admin/types/recipe/entries/${made.id}`, { version: '1', f_title: 'Soup, new' });
  assert.equal(again.statusCode, 303);
  assert.equal(store.getEntry('recipe', made.id)?.data.title, 'Soup, new');
  assert.equal(store.getEntry('recipe', made.id)?.data.steps, 'Old steps');
});

test('a removed field sent back with what is stored is not a loss, and saves', async (t) => {
  const { store, send } = await setUp(t, [...withStepsRemoved()]);
  const made = store.createEntry('recipe', { title: 'Soup', steps: 'Old steps' });
  const res = await send('POST', `/admin/types/recipe/entries/${made.id}`, { version: '1', f_title: 'Soup, new', f_steps: 'Old steps' });
  assert.equal(res.statusCode, 303);
  assert.equal(store.getEntry('recipe', made.id)?.data.steps, 'Old steps');
});

test('a type change refused for many entries names the first twenty by title and counts the rest', async (t) => {
  const { store, send } = await setUp(t);
  for (let i = 0; i < 23; i++) store.createEntry('recipe', { title: `Dish ${i}` });
  const res = await send('POST', '/admin/types/recipe', {
    version: '1',
    type_label: 'Recipe',
    keep_title: 'on',
    label_title: 'Title',
    kind_title: 'text',
    required_title: 'on',
    keep_steps: 'on',
    label_steps: 'Steps',
    kind_steps: 'long_text',
    required_steps: 'on',
    keep_cook_time: 'on',
    label_cook_time: 'Cook time',
    kind_cook_time: 'number',
  });
  assert.equal(res.statusCode, 422);
  assert.equal([...res.body.matchAll(/<li><a href="\/admin\/types\/recipe\/entries\/[0-9a-f-]+" target="_blank" rel="noopener">/g)].length, 20);
  assert.match(res.body, />Dish 0<\/a>/);
  assert.match(res.body, /and 3 more\. <a href="\/admin\/types\/recipe\/entries" target="_blank" rel="noopener">See all the entries of this type<\/a> \(opens in a new tab\)\./);
  assert.doesNotMatch(res.body, element('a', '[0-9a-f]{8}-[0-9a-f-]{27}'), 'names, not ids');
});

test('an entry deleted while its form was open keeps the typed text on the page', async (t) => {
  const { store, send } = await setUp(t);
  const made = store.createEntry('recipe', { title: 'Soup' });
  store.deleteEntry('recipe', made.id, 1);
  const res = await send('POST', `/admin/types/recipe/entries/${made.id}`, { version: '1', f_title: 'Soup, from my form' });
  assert.equal(res.statusCode, 422);
  assert.match(res.body, /This entry was deleted while you were editing it, so nothing was saved/);
  assert.match(res.body, /value="Soup, from my form"/);
  assert.match(res.body, /To keep it, press Add entry: it(&#39;|')s saved as a new entry\./);
  assert.match(res.body, /<button class="main">Add entry<\/button>/);
  assert.doesNotMatch(res.body, /Add a new entry/);
});

test('the delete page that was opened before a save has no delete button, only a way back', async (t) => {
  const { store, send } = await setUp(t);
  const made = store.createEntry('recipe', { title: 'Soup' });
  store.updateEntry('recipe', made.id, 1, { title: 'Soup, changed' });
  const res = await send('POST', `/admin/types/recipe/entries/${made.id}/delete`, { version: '1' });
  assert.equal(res.statusCode, 422);
  assert.doesNotMatch(res.body, element('button', 'Delete entry'));
  assert.match(res.body, /Back to the entry/);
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
  assert.match(asked.body, /will be kept for 30 days under Deleted entries, then deleted for good/);
  assert.ok(store.getEntry('recipe', made.id), 'asking does not delete');

  const res = await send('POST', `/admin/types/recipe/entries/${made.id}/delete`, { version: '1' });
  assert.equal(res.statusCode, 303);
  assert.equal(res.headers.location, '/admin/types/recipe/entries?deleted=1');
  assert.equal(store.getEntry('recipe', made.id), undefined);
  const list = await send('GET', '/admin/types/recipe/entries?deleted=1');
  assert.match(list.body, /Deleted\./);
  assert.match(list.body, /<p>No entries\.<\/p>/);
});

test('a delete from a page opened before a save is refused, and nothing is deleted', async (t) => {
  const { store, send } = await setUp(t);
  const made = store.createEntry('recipe', { title: 'Soup' });
  store.updateEntry('recipe', made.id, 1, { title: 'Soup, changed' });
  const res = await send('POST', `/admin/types/recipe/entries/${made.id}/delete`, { version: '1' });
  assert.equal(res.statusCode, 422);
  assert.match(res.body, /nothing was deleted/);
  assert.match(res.body, /<div role="alert" tabindex="-1" autofocus>/);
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

test('a field keyed "constructor" that an entry has nothing in is empty in the form, the list and a stale save', async (t) => {
  const constructor: FieldDef = { key: 'constructor', label: 'Constructor', kind: 'text', required: false, hidden: false };
  const { store, send } = await setUp(t, [constructor, ...fields]);
  // Saved before the type had the field, so there's nothing under its key, not even null.
  const { id } = store.createEntry('recipe', { title: 'Monza' });
  const url = `/admin/types/recipe/entries/${id}`;
  const stale = { version: '0', f_constructor: 'Ferrari', f_title: 'Monza' };
  for (const res of [await send('GET', url), await send('GET', '/admin/types/recipe/entries'), await send('POST', url, stale)]) {
    assert.match(res.body, /Monza/);
    assert.doesNotMatch(res.body, /native code/);
  }

  // Removed while the form was open: the empty box holds nothing that could be lost.
  store.updateType('recipe', { label: 'Recipe', fields: [{ ...constructor, hidden: true }, ...fields] });
  const saved = await send('POST', url, { version: '1', f_constructor: '', f_title: 'Spa' });
  assert.equal(saved.statusCode, 303);
  assert.deepEqual(store.getEntry('recipe', id)?.data, { title: 'Spa' });
});

// Safari drops the list role from a list whose bullets are styled away, unless the page says it again.
test('the lists drawn without bullets still say they are lists', async (t) => {
  const { store, send } = await setUp(t);
  store.createEntry('recipe', { title: 'Soup' });
  for (const url of ['/admin', '/admin/types/recipe/entries']) {
    const { body } = await send('GET', url);
    assert.match(body, /<ul class="rows[^"]*" role="list">/);
    assert.match(body, /<nav aria-label="Admin">\n<ul role="list">/);
  }
});

test('the whole entry line is the link, so the date is in its name too', async (t) => {
  const { store, send } = await setUp(t);
  const made = store.createEntry('recipe', { title: 'Soup' });
  const list = await send('GET', '/admin/types/recipe/entries');
  assert.match(
    list.body,
    new RegExp(`<a href="/admin/types/recipe/entries/${made.id}"><b>Soup</b><span class="hush">, </span><span class="when">saved <time datetime="${made.updatedAt}">[^<]+</time></span></a></li>`),
  );
});

test('a yes or no is a dropdown that saves true, false, or nothing, and an entry is never named after it', async (t) => {
  const yesNo: FieldDef = { key: 'vegetarian', label: 'Vegetarian', kind: 'yes_no', required: false, hidden: false };
  const { store, send, open } = await setUp(t, [yesNo, ...fields]);
  const blank = await open('/admin/types/recipe/entries/new');
  assert.match(blank.body, /<select id="field-0" name="f_vegetarian">/);
  assert.match(blank.body, /<option value="true">Yes<\/option>/);

  const res = await send('POST', '/admin/types/recipe/entries', { f_vegetarian: 'false', f_title: 'Soup' });
  assert.equal(res.statusCode, 303);
  const entry = store.listEntries('recipe').entries[0]!;
  assert.deepEqual(entry.data, { vegetarian: false, title: 'Soup' });
  const page = await send('GET', `/admin/types/recipe/entries/${entry.id}`);
  assert.match(page.body, /<option value="false" selected>No<\/option>/);
  const list = await send('GET', '/admin/types/recipe/entries');
  assert.match(list.body, />Soup</);

  const yes = await send('POST', `/admin/types/recipe/entries/${entry.id}`, { version: String(entry.version), f_vegetarian: 'true' });
  assert.equal(yes.statusCode, 303);
  assert.equal(store.listEntries('recipe').entries[0]!.data.vegetarian, true);

  const bad = await send('POST', `/admin/types/recipe/entries/${entry.id}`, {
    version: String(store.listEntries('recipe').entries[0]!.version),
    f_vegetarian: 'maybe',
  });
  assert.equal(bad.statusCode, 422);
  assert.match(bad.body, /Vegetarian has to be true or false, not &quot;maybe&quot;|Vegetarian has to be true or false, not "maybe"/);

  // A person is shown Yes or No, never the form's true or false, in the saved values of a stale save.
  const stale = await send('POST', `/admin/types/recipe/entries/${entry.id}`, { version: String(entry.version), f_vegetarian: 'false' });
  assert.equal(stale.statusCode, 422);
  assert.match(stale.body, /<dt>Vegetarian<\/dt><dd>Yes<\/dd>/);
  assert.doesNotMatch(stale.body, element('dd', 'true'));
});

test('a choice is a dropdown of its labels that saves the key, and the list and the page show the label, not the key', async (t) => {
  const course: FieldDef = {
    key: 'course',
    label: 'Course',
    kind: 'choice',
    required: false,
    hidden: false,
    choices: [
      { key: 'soup', label: 'Soup', hidden: false },
      { key: 'bread', label: 'Bread', hidden: false },
      { key: 'old', label: 'Old', hidden: true },
    ],
  };
  const { store, send, open } = await setUp(t, [course, ...fields]);
  const blank = await open('/admin/types/recipe/entries/new');
  assert.match(blank.body, /<select id="field-0" name="f_course">/);
  assert.match(blank.body, /<option value="soup">Soup<\/option>/);
  assert.doesNotMatch(blank.body, /value="old"/);

  const res = await send('POST', '/admin/types/recipe/entries', { f_course: 'soup', f_title: 'Tomato' });
  assert.equal(res.statusCode, 303);
  const entry = store.listEntries('recipe').entries[0]!;
  assert.deepEqual(entry.data, { course: 'soup', title: 'Tomato' });
  const list = await send('GET', '/admin/types/recipe/entries');
  // The first field with text names the entry. A choice is an answer, not a name: Title wins over Course.
  assert.match(list.body, />Tomato</);
  assert.doesNotMatch(list.body, />Soup</);
  assert.doesNotMatch(list.body, /soup,/);
  const page = await send('GET', `/admin/types/recipe/entries/${entry.id}`);
  assert.match(page.body, /<option value="soup" selected>Soup<\/option>/);

  // A key sent by hand that the list doesn't have stays in the box and is refused, with the key shown.
  const bad = await send('POST', `/admin/types/recipe/entries/${entry.id}`, { version: String(entry.version), f_course: 'old' });
  assert.equal(bad.statusCode, 422);
  // A removed choice keeps its label on the page, so the box never shows a key the person didn't type.
  assert.match(bad.body, /<option value="old" selected>Old<\/option>/);
  assert.match(bad.body, /&quot;old&quot; isn&#39;t one of them|"old" isn't one of them/);
});

test('an entry with only a choice filled is named by the choice label, and an empty one is still Untitled', async (t) => {
  const course: FieldDef = {
    key: 'course',
    label: 'Course',
    kind: 'choice',
    required: false,
    hidden: false,
    choices: [{ key: 'soup', label: 'Soup', hidden: false }],
  };
  const { store, send } = await setUp(t, [course, { ...fields[0]!, required: false }, fields[2]!]);
  const res = await send('POST', '/admin/types/recipe/entries', { f_course: 'soup' });
  assert.equal(res.statusCode, 303);
  await send('POST', '/admin/types/recipe/entries', {});
  const list = await send('GET', '/admin/types/recipe/entries');
  assert.match(list.body, />Soup</);
  assert.match(list.body, /Untitled entry/);
  assert.equal(store.listEntries('recipe').entries.length, 2);
});

test('a date is a plain text box with the format beside it; a wrong day is refused with what was typed still in the box', async (t) => {
  const day: FieldDef = { key: 'day', label: 'Day', kind: 'date', required: false, hidden: false };
  const { store, send, open } = await setUp(t, [day, ...fields]);
  const blank = await open('/admin/types/recipe/entries/new');
  assert.doesNotMatch(blank.body, /type="date"/);
  assert.match(blank.body, /<span id="field-0-format">Write it year-month-day, like 2026-12-24\.<\/span>/);
  assert.match(blank.body, /<input id="field-0" name="f_day" type="text" value="" aria-describedby="field-0-format">/);

  const bad = await send('POST', '/admin/types/recipe/entries', { f_day: '2026-02-31', f_title: 'Soup' });
  assert.equal(bad.statusCode, 422);
  assert.match(bad.body, /Day has to be a real date, written year-month-day like 2026-12-24, not &quot;2026-02-31&quot;/);
  assert.match(bad.body, /<input id="field-0" name="f_day" type="text" value="2026-02-31" aria-describedby="field-0-format field-0-error" aria-invalid="true">/);
  assert.equal(store.listEntries('recipe').entries.length, 0);

  const res = await send('POST', '/admin/types/recipe/entries', { f_day: '2026-12-24', f_title: 'Soup' });
  assert.equal(res.statusCode, 303);
  assert.deepEqual(store.listEntries('recipe').entries[0]!.data, { day: '2026-12-24', title: 'Soup' });
});

test('after adding an entry the keyboard starts in the first box, whatever its kind, and the box is tied to the "Added" line', async (t) => {
  for (const kind of ['text', 'long_text', 'number', 'yes_no', 'date'] as const) {
    const { store, send, open } = await setUp(t, [
      { key: 'first', label: 'First', kind, required: false, hidden: false },
      { key: 'second', label: 'Second', kind: 'text', required: false, hidden: false },
    ]);
    await send('POST', '/admin/types/recipe/entries', { f_second: 'Soup' });
    const { id } = store.listEntries('recipe').entries[0]!;
    const next = (await open(`/admin/types/recipe/entries/new?added=${id}`)).body;
    assert.match(next, /<div role="status" id="added"><p>Added Soup\./, kind);
    const tied = kind === 'date' ? 'added field-0-format' : 'added';
    assert.match(next, new RegExp(`<(input|select|textarea) id="field-0"[^>]* aria-describedby="${tied}" autofocus>`), kind);
    assert.equal(next.match(/ autofocus/g)?.length, 1, kind);
    // An iPhone's number pads have no minus and no hyphen (#59), so every box gets the full keyboard.
    assert.doesNotMatch(next, /inputmode/, kind);
    // The form as it's first opened has no line to tie to, and starts where a page starts.
    const blank = (await open('/admin/types/recipe/entries/new')).body;
    assert.doesNotMatch(blank, / autofocus|describedby="added/, kind);
  }
});

test('a field brought back while the form was open shows what is stored on the refused page, so saving again keeps it', async (t) => {
  const { store, send } = await setUp(t, withStepsRemoved());
  const entry = store.createEntry('recipe', { title: 'Soup', steps: 'Chop and boil.' });
  const url = `/admin/types/recipe/entries/${entry.id}`;
  // Opened without a box for Steps. Then someone brings the field back in another tab.
  store.updateType('recipe', { label: 'Recipe', fields });
  const refused = await send('POST', url, { version: '1', f_title: '', f_cook_time: '' });
  assert.equal(refused.statusCode, 422);
  const steps = refused.body.match(/<textarea[^>]*name="f_steps"[^>]*>\n([^<]*)<\/textarea>/)?.[1];
  assert.equal(steps, 'Chop and boil.');
  const saved = await send('POST', url, { version: '1', f_title: 'Soup', f_steps: steps, f_cook_time: '' });
  assert.equal(saved.statusCode, 303);
  assert.equal(store.getEntry('recipe', entry.id)!.data['steps'], 'Chop and boil.');
});

const NEW = '/admin/types/recipe/entries/new';
const ADD = '/admin/types/recipe/entries';

// The entry an add says it saved, from where it sends the browser: the next blank form, with an id of its own.
function addedAt(res: { headers: Record<string, unknown> }): string {
  const found = String(res.headers['location']).match(new RegExp(`^${NEW}\\?added=([0-9a-f-]{36})&id=([0-9a-f-]{36})$`));
  assert.ok(found, `on to a blank form, not ${res.headers['location']}`);
  assert.notEqual(found[2], found[1]);
  return found[1]!;
}

// The id the blank form carries for the entry it will add.
function formId(body: string): string {
  const found = body.match(/<input type="hidden" name="id" value="([^"]*)">/);
  assert.ok(found, 'the form carries an id');
  return found[1]!;
}

test('Add pressed twice on one form saves one entry, and both presses get the same answer', async (t) => {
  const { store, send, open } = await setUp(t);
  const id = formId((await open(NEW)).body);
  assert.notEqual(formId((await open(NEW)).body), id, 'each form as it is opened has its own');
  const typed = { id, f_title: 'Dal', f_steps: 'Soak.\r\nBoil.', f_cook_time: '-0' };
  const first = await send('POST', ADD, typed);
  const second = await send('POST', ADD, typed);
  assert.equal(first.statusCode, 303);
  assert.equal(second.statusCode, 303);
  assert.equal(addedAt(first), id);
  assert.equal(addedAt(second), id);
  assert.equal(store.countEntries('recipe'), 1);
  assert.equal(store.getEntry('recipe', id)?.version, 1);
});

test('something else typed over a form that was already added is asked about, and nothing is written until it is', async (t) => {
  const { store, send, open } = await setUp(t);
  const id = formId((await open(NEW)).body);
  await send('POST', ADD, { id, f_title: 'Dal' });
  // Back brings the form up again with its old id (#379).
  const asked = await send('POST', ADD, { id, f_title: 'Kimchi stew' });
  assert.equal(asked.statusCode, 422);
  assert.match(asked.body, new RegExp(`Nothing was saved this time\\. This form already made <a href="/admin/types/recipe/entries/${id}" target="_blank" rel="noopener">Dal</a>`));
  assert.match(asked.body, /value="Kimchi stew"/);
  assert.match(asked.body, new RegExp(`name="second" value="${id}"`));
  assert.equal(store.countEntries('recipe'), 1);
  const res = await send('POST', ADD, { id, second: id, f_title: 'Kimchi stew' });
  assert.equal(res.statusCode, 303);
  assert.notEqual(addedAt(res), id);
  assert.deepEqual([...store.allEntries('recipe')].map((e) => e.data.title).sort(), ['Dal', 'Kimchi stew']);
  assert.equal(store.getEntry('recipe', id)?.data.title, 'Dal');
});

test('a form that is refused comes back with the same id, and only a new entry has one', async (t) => {
  const { store, send, open } = await setUp(t);
  const id = formId((await open(NEW)).body);
  const refused = await send('POST', ADD, { id, f_title: '', f_steps: 'Boil.' });
  assert.equal(refused.statusCode, 422);
  assert.equal(formId(refused.body), id);
  const done = await send('POST', ADD, { id, f_title: 'Dal', f_steps: 'Boil.' });
  assert.equal(addedAt(done), id);
  assert.doesNotMatch((await send('GET', `${ADD}/${id}`)).body, /name="id"/);
  assert.equal(store.countEntries('recipe'), 1);
});

test('an id we could not have made, or one in use by another type, gets a fresh one', async (t) => {
  const { store, send } = await setUp(t);
  store.createType({ key: 'note', label: 'Note', fields: [fields[0]!] });
  const note = store.createEntry('note', { title: 'Dal' });
  for (const id of ['1', '', note.id]) {
    const res = await send('POST', ADD, { id, f_title: 'Dal' });
    assert.equal(res.statusCode, 303, `id "${id}"`);
    assert.notEqual(addedAt(res), id);
  }
  assert.equal(store.countEntries('recipe'), 3);
  assert.equal(store.countEntries('note'), 1);
});

test('a blank form keeps its id in its address, so fetching it again after Back saves the same entry once', async (t) => {
  const { store, send } = await setUp(t);
  const bare = await send('GET', NEW);
  assert.equal(bare.statusCode, 303);
  const address = String(bare.headers.location);
  const id = formId((await send('GET', address)).body);
  assert.equal(address, `${NEW}?id=${id}`);
  const typed = { id, f_title: 'Dal' };
  await send('POST', ADD, typed);
  // Back: the address is fetched again, and the browser types the old words into what comes.
  const again = await send('GET', address);
  assert.equal(again.statusCode, 200);
  assert.equal(formId(again.body), id);
  assert.equal(addedAt(await send('POST', ADD, { ...typed, id: formId(again.body) })), id);
  assert.equal(store.countEntries('recipe'), 1);
});

test('an address with no id we could have made goes to a blank form with a fresh one, still naming what was added', async (t) => {
  const { store, send } = await setUp(t);
  const entry = store.createEntry('recipe', { title: 'Soup' });
  for (const query of ['?id=1', '?id=', `?id=${entry.id}&id=${entry.id}`, '?id=%22%3E%3Cscript%3E']) {
    const res = await send('GET', `${NEW}${query}`);
    assert.equal(res.statusCode, 303, query);
    assert.match(String(res.headers.location), new RegExp(`^${NEW}\\?id=[0-9a-f-]{36}$`), query);
  }
  const res = await send('GET', `${NEW}?added=${entry.id}`);
  assert.match(String(res.headers.location), new RegExp(`^${NEW}\\?added=${entry.id}&id=[0-9a-f-]{36}$`));
});

test('a row says its first three filled fields, not what the name already says, and never long text', async (t) => {
  const { store, send } = await setUp(t, [
    { key: 'title', label: 'Title', kind: 'text', required: false, hidden: false },
    { key: 'method', label: 'Method', kind: 'long_text', required: false, hidden: false },
    { key: 'minutes', label: 'Minutes', kind: 'number', required: false, hidden: false },
    { key: 'veg', label: 'Vegetarian', kind: 'yes_no', required: false, hidden: false },
    { key: 'note', label: 'Note', kind: 'text', required: false, hidden: false },
    { key: 'fourth', label: 'Fourth', kind: 'text', required: false, hidden: false },
  ]);
  const long = 'n'.repeat(70);
  store.createEntry('recipe', { title: 'Soup', method: 'Chop it all.', minutes: 40, veg: false, note: long, fourth: 'too many' });
  const res = await send('GET', '/admin/types/recipe/entries');
  assert.ok(res.body.includes(`<p>Minutes: 40 · Vegetarian: No · Note: ${long.slice(0, 60)}…</p>`), res.body);
  assert.doesNotMatch(res.body, /Title:|Chop it all|too many/);
});

test('an older page whose entries are gone says so, with a way back', async (t) => {
  const { store, send } = await setUp(t);
  store.createEntry('recipe', { title: 'Soup' });
  const res = await send('GET', '/admin/types/recipe/entries?before=1');
  assert.match(res.body, /Nothing older than this\. <a href="\/admin\/types\/recipe\/entries">Back to the newest<\/a>/);
});

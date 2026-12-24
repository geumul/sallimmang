// Moving a type's fields up and down (#237).

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { calledAfter, entryName } from '../src/entry-name.ts';
import { loadTypes, readTypeFile, writeTypeFile } from '../src/type-file.ts';
import { changeType, createType, type FieldChange } from '../src/types.ts';
import { RECIPES, world } from './world.ts';

const ORDER = '/admin/types/recipe/order';

const plain = (html: string) => html.replace(/<[^>]+>/g, ' ').replaceAll('&quot;', '"').replaceAll('&#39;', "'").replace(/\s+/g, ' ').trim();

async function kitchen(t: TestContext) {
  const kit = await world(t);
  const { store, send } = kit;
  const recipe = () => store.getType('recipe')!;
  return {
    ...kit,
    recipe,
    keys: () => recipe().fields.map(({ key }) => key),
    press: (way: 'up' | 'down', key: string, version = recipe().version) => send('POST', ORDER, { version: String(version), [way]: key }),
    read: async (url: string) => {
      const { status, page } = await send('GET', url);
      assert.equal(status, 200);
      return { page, rows: [...(/<ol class="order">[\s\S]*<\/ol>/.exec(page)?.[0] ?? '').matchAll(/<li>([\s\S]*?)<\/li>/g)].map((row) => plain(row[1]!)), text: plain(page.replace(/<style>[\s\S]*?<\/style>/, '')) };
    },
  };
}

test('a press moves a field one place, says where it is in its own row, and touches no entry', async (t) => {
  const { store, add, keys, press, read, send } = await kitchen(t);
  assert.match((await read('/admin/types/recipe')).page, /<a href="\/admin\/types\/recipe\/order">Change the order of fields<\/a>/);
  const soup = add('recipe', { title: 'Soup', note: 'Boil it' });
  const form = (await read(`${RECIPES}/${soup.id}`)).page;
  const first = await read(ORDER);
  assert.deepEqual(first.rows, ['Title Down', 'Note Up Down', 'Course Up Down', 'Cook Up']);
  assert.match(first.page, /<button name="up" value="note" aria-label="Move Note up">Up<\/button>/);
  assert.match(first.text, /An entry is called by its "Title"\./);
  assert.doesNotMatch(first.page, /role="status"/);

  const moved = await press('up', 'course');
  assert.equal(moved.status, 303);
  assert.deepEqual(keys(), ['title', 'course', 'note', 'cook']);
  const page = await read(moved.to);
  assert.deepEqual(page.rows, ['Title Down', '"Course" is 2nd of 4 now. Course Up Down', 'Note Up Down', 'Cook Up']);
  assert.equal(page.page.match(/ autofocus/g)?.length, 1);
  assert.doesNotMatch(page.text, /not "/);

  assert.deepEqual(store.getEntry('recipe', soup.id), soup);
  // A form that was open meanwhile still saves.
  const sent = Object.fromEntries([...form.matchAll(/<input type="hidden" name="([^"]+)" value="([^"]*)">/g)].map((box) => [box[1]!, box[2]!]));
  const saved = await send('POST', `${RECIPES}/${soup.id}`, { ...sent, f_title: 'Stew', f_note: 'Boil it', f_course: '', f_cook: '' });
  assert.equal(saved.status, 303, plain(saved.page));
  assert.deepEqual([store.getEntry('recipe', soup.id)!.data.title, store.getEntry('recipe', soup.id)!.data.note], ['Stew', 'Boil it']);
});

test('moving what names the entries says so, and a file takes the order along', async (t) => {
  const { store, add, press, read, recipe } = await kitchen(t);
  const soup = add('recipe', { title: 'Soup', note: 'Boil it' });
  const page = await read((await press('down', 'title')).to);
  assert.match(page.rows[1]!, /^"Title" is 2nd of 4 now\. Entries are called by "Note" now, not "Title"\. Title Up Down$/);
  assert.match(page.text, /An entry is called by its "Note"\./);
  assert.equal(entryName(store, recipe(), store.getEntry('recipe', soup.id)!, 'every'), 'Boil it');

  const { store: other } = await world(t);
  const file = readTypeFile(writeTypeFile([recipe()]));
  assert.ok(file.ok);
  assert.ok(loadTypes(other, file.types, { recipe: other.getType('recipe')!.version }).ok);
  assert.deepEqual(other.getType('recipe')!.fields.map(({ key }) => key), ['note', 'title', 'course', 'cook']);
});

test('pressed twice it moves once, a removed field keeps its place, and an end is an end', async (t) => {
  const { store, keys, press, recipe } = await kitchen(t);
  const { version } = recipe();
  assert.equal((await press('down', 'title', version)).status, 303);
  const again = await press('down', 'title', version);
  assert.equal(again.status, 422);
  assert.match(plain(again.page), /"Recipe" changed since you opened this page, so nothing was moved\. This is the order now\./);
  assert.deepEqual(keys(), ['note', 'title', 'course', 'cook']);
  // The page that says so is the page as it is now, so pressing there works.
  assert.match(again.page, new RegExp(`name="version" value="${recipe().version}"`));

  const kept = recipe().fields.filter(({ key }) => key !== 'title').map(({ key, label, kind, required, target, choices }): FieldChange => ({ from: key, label, kind, required, target, ...(choices && { choices: choices.map((one) => ({ from: one.key, label: one.label })) }) }));
  assert.ok(changeType(store, 'recipe', { version: recipe().version, label: 'Recipe', fields: kept }).ok);
  const at = keys().indexOf('title');
  await press('down', 'note');
  assert.equal(keys().indexOf('title'), at);
  assert.deepEqual(keys().filter((key) => key !== 'title'), ['course', 'note', 'cook']);

  const before = recipe();
  for (const [way, key] of [['up', 'course'], ['down', 'cook'], ['up', 'title'], ['up', 'nothing'], ['down', '']] as const) assert.equal((await press(way, key)).status, 303, key);
  assert.deepEqual(recipe(), before);
});

test('what an entry is called by is said only when it is a field, and as the names have it', async (t) => {
  const { store } = await kitchen(t);
  const make = (label: string, kinds: string[]) => {
    const made = createType(store, { label, fields: kinds.map((kind, i) => ({ label: `${kind} ${i}`, kind, required: false, ...(kind === 'reference' && { target: 'person' }), ...(kind === 'choice' && { choices: [{ label: 'A' }] }) })) });
    assert.ok(made.ok, JSON.stringify(made));
    return calledAfter(made.type)?.kind;
  };
  assert.equal(make('Dated', ['yes_no', 'picture', 'choice', 'date', 'text']), 'date');
  // What it points at comes before its day, and a text before both.
  assert.equal(make('Booking', ['date', 'reference']), undefined);
  assert.equal(make('Shift', ['date', 'reference', 'text']), 'text');
  assert.equal(make('Flag', ['choice', 'yes_no']), undefined);
});

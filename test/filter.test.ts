// Asking for some of a type's entries, ?data.course=soup. Issue #72.

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildApp } from '../src/app.ts';
import { createEntry } from '../src/entries.ts';
import { openStore } from '../src/store.ts';
import { issueToken } from '../src/tokens.ts';
import { changeType, createType, type FieldChange } from '../src/types.ts';

const title: FieldChange = { label: 'Title', kind: 'text', required: false };
const steps: FieldChange = { label: 'Steps', kind: 'long_text', required: false };
const minutes: FieldChange = { label: 'Minutes', kind: 'number', required: false };
const day: FieldChange = { label: 'Day', kind: 'date', required: false };
const vegan: FieldChange = { label: 'Vegan', kind: 'yes_no', required: false };
const course: FieldChange = { label: 'Course', kind: 'choice', required: false, choices: [{ label: 'Soup' }, { label: 'Bread' }] };
const cook: FieldChange = { label: 'Cook', kind: 'reference', required: false, target: 'person' };
const all = [title, steps, minutes, day, vegan, course, cook];
// The field as it is, for a type change. With no `choices`, a choice field keeps the ones it has.
const kept = ({ choices: _, ...field }: FieldChange): FieldChange => ({ ...field, from: field.label.toLowerCase() });

async function kitchen(t: TestContext) {
  const store = openStore(join(mkdtempSync(join(tmpdir(), 'sallimmang-filter-')), 'data.sqlite'));
  const app = buildApp({ store, password: 'correct horse' });
  t.after(async () => {
    await app.close();
    store.close();
  });
  assert.ok(createType(store, { label: 'Person', fields: [{ label: 'Name', kind: 'text', required: true }] }).ok);
  assert.ok(createType(store, { label: 'Recipe', fields: all }).ok);
  const token = issueToken(store, { name: 'site', access: 'read' }).secret;

  function add(data: Record<string, unknown>, type = 'recipe') {
    const made = createEntry(store, type, data);
    assert.ok(made.ok, made.ok ? '' : JSON.stringify(made));
    return made.entry;
  }
  async function get(query: Record<string, string> | string) {
    const res = await app.inject({
      url: `/api/types/recipe/entries?${typeof query === 'string' ? query : new URLSearchParams(query)}`,
      headers: { authorization: `Bearer ${token}` },
    });
    return { status: res.statusCode, body: res.json() };
  }
  async function titles(query: Record<string, string> | string): Promise<string[]> {
    const { status, body } = await get(query);
    assert.equal(status, 200, JSON.stringify(body));
    return body.entries.map((entry: { data: { title: string } }) => entry.data.title);
  }
  async function refused(query: Record<string, string> | string): Promise<string> {
    const { status, body } = await get(query);
    assert.equal(status, 400, JSON.stringify(query));
    return body.error.message;
  }
  return { store, add, titles, refused, get };
}

test('each kind is found by its exact value, newest created first, and several filters all have to fit', async (t) => {
  const { add, titles } = await kitchen(t);
  const ana = add({ name: 'Ana' }, 'person').id;
  add({ title: 'Dal', minutes: 40, day: '2026-12-24', vegan: true, course: 'soup', cook: ana });
  add({ title: 'Ramen', minutes: 2.5, day: '2026-12-25', vegan: false, course: 'soup' });
  add({ title: 'Rye', minutes: 0, vegan: true, course: 'bread', cook: ana });
  add({ title: 'Nothing else' });

  assert.deepEqual(await titles({ 'data.title': 'Dal' }), ['Dal']);
  assert.deepEqual(await titles({ 'data.title': 'dal' }), []);
  assert.deepEqual(await titles({ 'data.minutes': '40' }), ['Dal']);
  assert.deepEqual(await titles({ 'data.minutes': '4.0e1' }), ['Dal']);
  assert.deepEqual(await titles({ 'data.minutes': '2.5' }), ['Ramen']);
  assert.deepEqual(await titles({ 'data.minutes': '-0' }), ['Rye'], 'an empty field is not 0');
  assert.deepEqual(await titles({ 'data.day': '2026-12-24' }), ['Dal']);
  assert.deepEqual(await titles({ 'data.vegan': 'true' }), ['Rye', 'Dal']);
  assert.deepEqual(await titles({ 'data.vegan': 'false' }), ['Ramen'], 'an empty field is not a no');
  assert.deepEqual(await titles({ 'data.course': 'soup' }), ['Ramen', 'Dal']);
  assert.deepEqual(await titles({ 'data.cook': ana }), ['Rye', 'Dal']);
  assert.deepEqual(await titles({ 'data.cook': ana, 'data.course': 'soup' }), ['Dal']);
  assert.deepEqual(await titles({ 'data.cook': ana, 'data.course': 'soup', 'data.minutes': '1' }), []);
});

test('text is matched as it is, whatever is in it', async (t) => {
  const { add, titles } = await kitchen(t);
  const odd = ['밥 & 국', '100%', `"quoted" \\ it's`, "' OR 1=1 --", '5', 'true', 'null', 'a=b&data.course=soup', ' Dal', ' 😀'];
  for (const text of odd) add({ title: text });
  for (const text of odd) assert.deepEqual(await titles({ 'data.title': text }), [text]);
  assert.deepEqual(await titles({ 'data.title': 'Dal' }), []);
});

test('a long or tiny number finds itself', async (t) => {
  const { add, titles } = await kitchen(t);
  for (const n of [0.1, 1e-7, 5e-324, 9007199254740991, -12.345678901234567]) {
    add({ title: String(n), minutes: n });
    assert.deepEqual(await titles({ 'data.minutes': JSON.stringify(n) }), [String(n)]);
  }
});

test('what cannot be meant is refused, by name, and never ignored', async (t) => {
  const { store, refused, titles } = await kitchen(t);
  assert.match(await refused({ 'data.tittle': 'Dal' }), /^There is no field "tittle" for \?data\.tittle=\. Check the spelling\. The fields are: title, steps, /);
  assert.match(await refused({ 'data.constructor': 'x' }), /no field "constructor"/);
  assert.match(await refused({ 'data.': 'x' }), /no field ""/);
  assert.match(await refused({ title: 'Dal' }), /There is no "\?title="\. A list takes .* like \?data\.title=Soup\./);
  assert.match(await refused('data.title=Dal&data.title=Rye'), /\?data\.title= is there more than once\. Send it once\./);
  for (const empty of ['data.title=', 'data.title', 'data.title=%20', 'data.minutes=', 'data.course=']) assert.match(await refused(empty), /is empty\. Give it a value/);
  assert.match(await refused({ 'data.steps': 'Boil' }), /Steps is long text/);
  for (const n of ['0x10', '1,5', '.5', '5.', '05', '+5', ' 5', 'Infinity', 'NaN', '1e999']) assert.match(await refused({ 'data.minutes': n }), /Minutes has to be a number/, n);
  assert.match(await refused({ 'data.minutes': '9007199254740993' }), /too big to keep exactly/);
  for (const d of ['tomorrow', '2026-02-31', '2026-12-24T00:00:00Z']) assert.match(await refused({ 'data.day': d }), /Day has to be a real date/, d);
  for (const v of ['yes', 'True', '1']) assert.match(await refused({ 'data.vegan': v }), /Vegan has to be true or false/, v);
  assert.match(await refused({ 'data.course': 'Soup' }), /Course has to be one of the choices: "soup" \(Soup\), "bread" \(Bread\)\. "Soup" isn't one of them\./);
  assert.match(await refused({ 'data.cook': 'Ana' }), /Cook has to be the id of an entry, as the API gives it, not "Ana"\./);

  assert.deepEqual(await titles({ 'data.minutes': '5' }), []);
  assert.ok(changeType(store, 'recipe', { version: 1, label: 'Recipe', fields: all.filter((f) => f !== minutes).map(kept) }).ok);
  assert.match(await refused({ 'data.minutes': '5' }), /"minutes" was removed from this type/);
});

test('a choice that was removed and an entry that was deleted are an empty list', async (t) => {
  const { store, add, titles } = await kitchen(t);
  const ana = add({ name: 'Ana' }, 'person');
  add({ title: 'Dal', course: 'soup' });
  const fields = all.map((f) => (f === course ? { ...kept(f), choices: [{ from: 'soup', label: 'Soup' }] } : kept(f)));
  assert.ok(changeType(store, 'recipe', { version: 1, label: 'Recipe', fields }).ok);
  assert.deepEqual(await titles({ 'data.course': 'bread' }), []);
  store.deleteEntry('person', ana.id, 1);
  assert.deepEqual(await titles({ 'data.cook': ana.id }), []);
});

test('"next" goes on with the same filters, in any order, and is refused with others', async (t) => {
  const { add, get, refused } = await kitchen(t);
  for (let i = 0; i < 9; i++) add({ title: `Dish ${i}`, course: i % 2 === 0 ? 'soup' : 'bread', minutes: 5 });
  const seen: string[] = [];
  let next: string | null = null;
  let spelling = 'data.course=soup&data.minutes=5';
  do {
    const page: { body: { entries: { data: { title: string } }[]; next: string | null } } = await get(`limit=2&${spelling}${next === null ? '' : `&cursor=${next}`}`);
    seen.push(...page.body.entries.map((entry) => entry.data.title));
    next = page.body.next;
    spelling = 'data.minutes=5.0&data.course=soup';
  } while (next !== null);
  assert.deepEqual(seen, ['Dish 8', 'Dish 6', 'Dish 4', 'Dish 2', 'Dish 0']);

  const filtered = (await get('limit=2&data.course=soup')).body.next;
  const plain = (await get('limit=2')).body.next;
  assert.match(plain, /^\d+$/, 'with no filters it is the number it always was');
  const other = /^This \?cursor= is from a list with other filters\. Send the same/;
  assert.match(await refused(`cursor=${filtered}`), other);
  assert.match(await refused(`cursor=${filtered}&data.course=bread`), other);
  assert.match(await refused(`cursor=${filtered}&data.course=soup&data.minutes=5`), other);
  assert.match(await refused(`cursor=${plain}&data.course=soup`), other);
  assert.match(await refused(`cursor=${filtered}x&data.course=soup`), /has to be the "next" of the page before/);
});

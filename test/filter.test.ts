// Asking for some of a type's entries, ?data.course=soup, and in an order, ?sort=data.day. Issue #72.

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
  const token = issueToken(store, { name: 'site', access: 'read', types: 'every' }).secret;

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
  const other = /^This \?cursor= is from a list with other filters or another sort\. Send the same/;
  assert.match(await refused(`cursor=${filtered}`), other);
  assert.match(await refused(`cursor=${filtered}&data.course=bread`), other);
  assert.match(await refused(`cursor=${filtered}&data.course=soup&data.minutes=5`), other);
  assert.match(await refused(`cursor=${plain}&data.course=soup`), other);
  assert.match(await refused(`cursor=${filtered}&data.course=soup&sort=data.minutes`), other);
  for (const end of ['x', '-', '-5']) assert.match(await refused(`cursor=${filtered}${end}&data.course=soup`), /has to be the "next" of the page before/, end);
});

test('from and to take a number or a date, both ends included, and leave out what is empty', async (t) => {
  const { add, titles, refused } = await kitchen(t);
  for (const n of [-1, 0, 2.5, 10, 9]) add({ title: `${n}`, minutes: n });
  for (const d of ['2026-12-24', '2026-12-31', '2027-01-01']) add({ title: d, day: d });
  assert.deepEqual(await titles({ 'data.minutes.from': '2.5' }), ['9', '10', '2.5'], 'as numbers, so 10 is more than 9 and 2.5');
  assert.deepEqual(await titles({ 'data.minutes.to': '0' }), ['0', '-1']);
  assert.deepEqual(await titles({ 'data.minutes.from': '0', 'data.minutes.to': '9' }), ['9', '2.5', '0']);
  assert.deepEqual(await titles({ 'data.day.from': '2026-12-31' }), ['2027-01-01', '2026-12-31']);
  assert.deepEqual(await titles({ 'data.day.from': '2026-12-25', 'data.day.to': '2026-12-31' }), ['2026-12-31']);
  // The wrong way round is an empty list: "from today to the end of the season" gets there by itself once the season's over.
  assert.deepEqual(await titles({ 'data.day.from': '2027-01-01', 'data.day.to': '2026-12-24' }), []);

  assert.match(await refused({ 'data.day.from': 'today' }), /^\?data\.day\.from= can't be used: Day has to be a real date/);
  assert.match(await refused({ 'data.day.from': '' }), /\?data\.day\.from= is empty/);
  assert.match(await refused({ 'data.title.from': 'A' }), /only a number or a date has a from and a to, and Title is neither/);
  assert.match(await refused({ 'data.day.form': '2026-12-24' }), /There is no field "day\.form"/);
});

// What's on from today, soonest first, out of a type with past events in it. The done line of #72.
test('sorted by a field, page by page: soonest first, the same day newest created first, and nothing in it last', async (t) => {
  const { add, get, titles, refused } = await kitchen(t);
  const days = ['2027-03-01', '2020-01-01', '2026-12-24', undefined, '2026-12-24', '2026-12-31', undefined, '2026-12-24'];
  days.forEach((day, i) => add({ title: `${i} ${day}`, ...(day === undefined ? {} : { day }) }));
  assert.deepEqual(await titles('data.day.from=2026-12-22&sort=data.day&limit=3'), ['7 2026-12-24', '4 2026-12-24', '2 2026-12-24']);

  const up = ['1 2020-01-01', '7 2026-12-24', '4 2026-12-24', '2 2026-12-24', '5 2026-12-31', '0 2027-03-01', '6 undefined', '3 undefined'];
  const down = ['0 2027-03-01', '5 2026-12-31', '7 2026-12-24', '4 2026-12-24', '2 2026-12-24', '1 2020-01-01', '6 undefined', '3 undefined'];
  for (const [sort, wanted] of [['data.day', up], ['-data.day', down]] as const) {
    for (const limit of [1, 2, 3, 8]) {
      const seen: string[] = [];
      let next: string | null = null;
      do {
        const page: { body: { entries: { data: { title: string } }[]; next: string | null } } = await get(`sort=${sort}&limit=${limit}${next === null ? '' : `&cursor=${next}`}`);
        seen.push(...page.body.entries.map((entry) => entry.data.title));
        next = page.body.next;
      } while (next !== null && seen.length < 20);
      assert.deepEqual(seen, wanted, `${sort}, ${limit} at a time`);
    }
  }

  const { next } = (await get('sort=data.day&limit=1')).body;
  for (const query of ['', '&sort=-data.day', '&sort=data.minutes', '&sort=data.day&data.course=soup']) assert.match(await refused(`cursor=${next}${query}`), /or another sort/, query);
  for (const cursor of [next.replace('2020-01-01', '2020-02-31'), next.replace('-2020-01-01', '')]) assert.match(await refused(`cursor=${cursor}&sort=data.day`), /has to be the "next"/, cursor);
});

test('the page after goes on from where the one before ended, even when that entry is gone or has moved', async (t) => {
  const { store, add, get } = await kitchen(t);
  const [, two, three] = [1, 2, 3, 4].map((n) => add({ title: `${n}`, minutes: n }));
  const { next } = (await get('sort=data.minutes&limit=2')).body;
  store.deleteEntry('recipe', two!.id, 1);
  const rest = async () => (await get(`sort=data.minutes&cursor=${next}`)).body.entries.map((entry: { data: { title: string } }) => entry.data.title);
  assert.deepEqual(await rest(), ['3', '4']);
  // Moved to before the page that was already read: skipped. The README says not to sort when you want everything.
  store.updateEntry('recipe', three!.id, 1, { title: '3', minutes: 0 });
  assert.deepEqual(await rest(), ['4']);
});

test('a sort that cannot be meant is refused', async (t) => {
  const { refused } = await kitchen(t);
  for (const sort of ['', 'day', 'title', 'data.', 'data.day,data.title', '+data.day', 'desc']) assert.match(await refused({ sort }), /^(\?sort= takes one field after "data\."|There is no field)/, sort);
  assert.match(await refused('sort=data.day&sort=data.minutes'), /takes one field/);
  assert.match(await refused({ sort: 'data.title' }), /can be sorted by a number or a date, and Title is neither/);
  assert.match(await refused({ sort: '-data.dya' }), /There is no field "dya" for \?sort=/);
});

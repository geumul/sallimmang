// The rows a listing looks entries up by (`field_item`, #217). They must always be what the entries' data says, through
// every kind of write and the first open of a file that doesn't have them yet. And a filtered or sorted listing must give
// the same entries, in the same order, as the same list worked out from the data in plain JavaScript.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { openStore, type Filter, type FieldDef, type Sort, type Store } from '../src/store.ts';

const fields: FieldDef[] = [
  { key: 'title', label: 'Title', kind: 'text', required: false, hidden: false },
  { key: 'minutes', label: 'Minutes', kind: 'number', required: false, hidden: false },
  { key: 'day', label: 'Day', kind: 'date', required: false, hidden: false },
  { key: 'vegan', label: 'Vegan', kind: 'yes_no', required: false, hidden: false },
];

const LONG = 'a'.repeat(200);
// Same first 200 letters, the emoji after them: the rows keep 200, so these two look the same to a lookup.
const TITLES = ['Soup', 'Bread', 'Soup', 'a\u0000b', 'a', `${LONG}🍲`, `${LONG}🥣`, '🍲 soup', 'Stew'];
const MINUTES = [5, 10, 5, 1234567890123456800, 7, 0];

// The rows as the entries' data says them, the same way the triggers and the first fill make them.
const FROM_DATA = `
  SELECT e.type, j.key AS field,
    CASE j.type WHEN 'text' THEN substr(j.value, 1, 200) WHEN 'integer' THEN CAST(j.value AS REAL) ELSE j.value END AS item,
    e.created_seq
  FROM entry AS e, json_each(e.data) AS j WHERE j.type IN ('text', 'integer', 'real', 'true', 'false')`;

function fresh() {
  const dir = mkdtempSync(join(tmpdir(), 'sallimmang-items-'));
  const path = join(dir, 'data.sqlite');
  const store = openStore(path);
  store.createType({ key: 'recipe', label: 'Recipe', fields });
  return { path, store };
}

// Fails if a row is missing, extra or different. Read through a second connection, the store is left alone.
function rowsAgree(path: string): void {
  const raw = new DatabaseSync(path);
  const differ = raw
    .prepare(`SELECT 'kept' AS side, * FROM (SELECT type, field, item, created_seq FROM field_item EXCEPT ${FROM_DATA})
      UNION ALL SELECT 'made' AS side, * FROM (${FROM_DATA} EXCEPT SELECT type, field, item, created_seq FROM field_item)`)
    .all();
  raw.close();
  assert.deepEqual(differ, []);
}

function entryData(store: Store, type = 'recipe') {
  return store.listEntries(type, { order: 'created', limit: 200 }).entries;
}

// Every entry in the order a list gives, paged 3 at a time the way a reader's "next" does it.
function pages(store: Store, options: { where?: Filter[]; sort?: Sort }): string[] {
  const ids: string[] = [];
  let before: number | undefined;
  let beforeValue: string | number | null | undefined;
  for (;;) {
    const page = store.listEntries('recipe', {
      limit: 3,
      order: options.sort ? undefined : 'created',
      where: options.where,
      sort: options.sort,
      before,
      beforeValue,
    });
    for (const entry of page.entries) ids.push(entry.id);
    if (page.next === null) return ids;
    const last = page.entries.at(-1)!;
    before = page.next;
    beforeValue = options.sort ? ((last.data[options.sort.key] as string | number | undefined) ?? null) : undefined;
  }
}

// The same list, worked out from the data: entries in creation order (`made` is that order), as the store's sort says.
type Made = { id: string; data: Record<string, unknown> };
function expected(made: Made[], where: Filter[], sort?: Sort): string[] {
  const kept = made.filter((entry) =>
    where.every(({ key, is, value }) => {
      const found = entry.data[key];
      if (found === undefined) return false;
      if (is === 'exactly') return found === value;
      return is === 'from' ? (found as string | number) >= (value as string | number) : (found as string | number) <= (value as string | number);
    }),
  );
  const newestFirst = [...kept].reverse();
  if (!sort) return newestFirst.map((entry) => entry.id);
  const has = newestFirst.filter((entry) => entry.data[sort.key] !== undefined);
  const empty = newestFirst.filter((entry) => entry.data[sort.key] === undefined);
  has.sort((a, b) => {
    const x = a.data[sort.key] as string | number;
    const y = b.data[sort.key] as string | number;
    if (x === y) return 0;
    return (x < y ? -1 : 1) * (sort.descending ? -1 : 1);
  });
  return [...has, ...empty].map((entry) => entry.id);
}

test('the rows agree with the data after every kind of write, and a field removed leaves none of its own', () => {
  const { path, store } = fresh();
  const made: Made[] = [];
  for (let i = 0; i < 24; i++) {
    const data: Record<string, unknown> = { title: TITLES[i % TITLES.length] };
    if (i % 5 !== 0) data.minutes = MINUTES[i % MINUTES.length];
    if (i % 4 !== 0) data.day = `2026-12-${String(10 + (i % 7)).padStart(2, '0')}`;
    if (i % 3 !== 0) data.vegan = i % 2 === 0;
    made.push({ id: store.createEntry('recipe', data).id, data });
  }
  rowsAgree(path);

  const third = made[3]!;
  const changed = { ...third.data, title: 'Changed', vegan: false };
  const version = store.getEntry('recipe', third.id)!.version;
  assert.equal(store.updateEntry('recipe', third.id, version, changed).ok, true);
  third.data = changed;
  rowsAgree(path);

  const gone = store.getEntry('recipe', made[4]!.id)!;
  assert.equal(store.deleteEntry('recipe', gone.id, gone.version).ok, true);
  rowsAgree(path);
  const back = store.restoreEntry('recipe', gone.id, gone.version, made[4]!.data);
  assert.equal(back.ok, true);
  rowsAgree(path);

  store.removeValues('recipe', 'minutes');
  rowsAgree(path);
  const raw = new DatabaseSync(path);
  assert.equal(raw.prepare("SELECT count(*) AS n FROM field_item WHERE field = 'minutes'").get()!.n, 0);
  raw.close();
});

test('a listing with a filter or a sort gives the entries the data says, in order, page after page', () => {
  const { store } = fresh();
  const made: Made[] = [];
  for (let i = 0; i < 40; i++) {
    const data: Record<string, unknown> = { title: TITLES[i % TITLES.length] };
    if (i % 5 !== 0) data.minutes = MINUTES[i % MINUTES.length];
    if (i % 4 !== 0) data.day = `2026-12-${String(10 + (i % 7)).padStart(2, '0')}`;
    if (i % 3 !== 0) data.vegan = i % 2 === 0;
    made.push({ id: store.createEntry('recipe', data).id, data });
  }
  const sorts: (Sort | undefined)[] = [
    undefined,
    { key: 'minutes', descending: false },
    { key: 'minutes', descending: true },
    { key: 'day', descending: false },
    { key: 'day', descending: true },
  ];
  const wheres: Filter[][] = [
    [],
    [{ key: 'title', is: 'exactly', value: 'Soup' }],
    [{ key: 'title', is: 'exactly', value: `${LONG}🍲` }],
    [{ key: 'title', is: 'exactly', value: `${LONG}🥣` }],
    [{ key: 'title', is: 'exactly', value: 'a\u0000b' }],
    [{ key: 'vegan', is: 'exactly', value: true }],
    [{ key: 'vegan', is: 'exactly', value: false }],
    [{ key: 'minutes', is: 'exactly', value: 1234567890123456800 }],
    [{ key: 'minutes', is: 'from', value: 5 }, { key: 'minutes', is: 'to', value: 10 }],
    [{ key: 'day', is: 'from', value: '2026-12-12' }, { key: 'day', is: 'to', value: '2026-12-14' }],
    [{ key: 'vegan', is: 'exactly', value: true }, { key: 'title', is: 'exactly', value: 'Soup' }],
  ];
  for (const where of wheres) {
    if (where.length > 0) assert.ok(expected(made, where).length > 0, `nothing matches ${JSON.stringify(where)}, so the test proves little`);
    // Without a sort the list is the newest created first; with one, that's the order of the sorted value.
    assert.deepEqual(pages(store, { where }), expected(made, where), `filters ${JSON.stringify(where)}`);
    for (const sort of sorts.filter(Boolean) as Sort[]) {
      assert.deepEqual(
        pages(store, { where, sort }),
        expected(made, where, sort),
        `filters ${JSON.stringify(where)} sorted by ${JSON.stringify(sort)}`,
      );
    }
  }
  store.close();
});

test('a file that was there before the rows are made has them after it is opened', () => {
  const dir = mkdtempSync(join(tmpdir(), 'sallimmang-items-old-'));
  const path = join(dir, 'old.sqlite');
  copyFileSync(join(import.meta.dirname, 'fixtures', '0.5.0.db'), path);
  const store = openStore(path);
  rowsAgree(path);
  store.close();
});

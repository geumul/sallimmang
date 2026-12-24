import { test } from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { openStore, type Data, type FieldDef, type Store } from '../src/store.ts';

// Written by the last release before `ref` (83f5c67). Never make it again: it stands for the files people already have.
const SCHEMA_1_FILE = fileURLToPath(new URL('fixtures/schema-1.db', import.meta.url));

const newPath = () => join(mkdtempSync(join(tmpdir(), 'sallimmang-ref-')), 'data.sqlite');

function read<T>(path: string, sql: string): T[] {
  const db = new DatabaseSync(path);
  try {
    return db.prepare(sql).all() as T[];
  } finally {
    db.close();
  }
}

const schemaOf = (path: string) => read<{ user_version: number }>(path, 'PRAGMA user_version')[0]!.user_version;
const rows = (path: string) =>
  ['type', 'entry', 'token', 'counter'].map((table) => read(path, `SELECT * FROM ${table} ORDER BY 1`));
const layout = (path: string) => read(path, 'SELECT type, name, sql FROM sqlite_schema ORDER BY name');

test('a schema 1 file gets the ref table and the new number, and nothing in it is touched', () => {
  const path = newPath();
  copyFileSync(SCHEMA_1_FILE, path);
  assert.equal(schemaOf(path), 1);
  const before = rows(path);
  assert.equal(before[1]!.length, 3, 'the fixture has its entries');

  openStore(path).close();
  assert.equal(schemaOf(path), 12);
  // Schema 3 says of each token there already was that it keeps every type.
  // node:sqlite's rows have no prototype, and deepEqual minds that.
  // Schema 10: none of them is a preview token.
  before[2] = before[2]!.map((token) => Object.assign(Object.create(null) as object, token, { every_type: 1, made_by: null, made_by_person: null, preview: 0 }));
  // Schema 8: publishing is off on every type there was. Schema 11 (and 12): no type has a preview address.
  before[0] = before[0]!.map((type) => Object.assign(Object.create(null) as object, type, { publishing: 0, preview_address: null }));
  // Schemas 4 and 7: nobody knows who saved what was there, or made that token.
  before[1] = before[1]!.map((entry) => Object.assign(Object.create(null) as object, entry, { saved_by: null, saved_by_made: null, saved_by_person: null }));
  assert.deepEqual(rows(path), before);
  assert.deepEqual(read(path, 'SELECT * FROM ref'), []);
  const opened = openStore(path);
  assert.deepEqual(opened.listTokens().map((token) => [token.access, token.types]), [['read', 'every']]);
  opened.close();

  // The same layout as a file that starts new, and a second start has nothing left to do.
  const made = newPath();
  openStore(made).close();
  openStore(path).close();
  assert.deepEqual(layout(path), layout(made));
  assert.deepEqual(rows(path), before);
});

const field = (key: string, kind: string, target?: string): FieldDef => ({
  key,
  label: key,
  kind,
  required: false,
  hidden: false,
  ...(target ? { target } : {}),
});

function kitchen(): { path: string; store: Store } {
  const path = newPath();
  const store = openStore(path);
  store.createType({ key: 'person', label: 'Person', fields: [field('name', 'text'), field('boss', 'reference', 'person')] });
  store.createType({
    key: 'recipe',
    label: 'Recipe',
    // `constructor` is a legal key, and every object has one without having been given it.
    fields: [field('title', 'text'), field('cook', 'reference', 'person'), field('constructor', 'reference', 'person')],
  });
  return { path, store };
}

const refRows = (path: string) =>
  read<{ source: string; field: string; target: string }>(path, 'SELECT * FROM ref ORDER BY source, field').map(
    (r) => `${r.source} ${r.field} ${r.target}`,
  );

// What `ref` ought to hold, worked out from the entries alone.
function pointers(store: Store): string[] {
  const out: string[] = [];
  for (const type of store.listTypes()) {
    for (const entry of store.allEntries(type.key)) {
      for (const { key, kind } of type.fields) {
        if (kind === 'reference' && Object.hasOwn(entry.data, key)) out.push(`${entry.id} ${key} ${String(entry.data[key])}`);
      }
    }
  }
  return out.sort();
}

test('an id that is not an entry is refused, and nothing of the save is kept', () => {
  const { path, store } = kitchen();
  const paul = store.createEntry('person', { name: 'Paul' });
  assert.throws(() => store.createEntry('recipe', { title: 'Dal', cook: 'nobody' }), /FOREIGN KEY/);
  assert.equal(store.countEntries('recipe'), 0);
  assert.throws(() => store.updateEntry('person', paul.id, 1, { name: 'P', boss: 'nobody' }), /FOREIGN KEY/);
  assert.deepEqual(store.getEntry('person', paul.id), paul);
  store.close();
  assert.deepEqual(refRows(path), []);
});

test('a pointed-at entry stays until nothing points at it, and one that points at itself just goes', () => {
  const { path, store } = kitchen();
  const paul = store.createEntry('person', { name: 'Paul' });
  const dal = store.createEntry('recipe', { title: 'Dal', cook: paul.id });
  assert.throws(() => store.deleteEntry('person', paul.id, 1), /FOREIGN KEY/);
  assert.ok(store.getEntry('person', paul.id));

  // A removed field keeps its values, so it still holds on.
  const recipe = store.getType('recipe')!;
  store.updateType('recipe', { label: 'Recipe', fields: recipe.fields.map((f) => ({ ...f, hidden: f.key === 'cook' })) });
  assert.throws(() => store.deleteEntry('person', paul.id, 1), /FOREIGN KEY/);

  // Until its values are taken out.
  store.removeValues('recipe', 'cook');
  assert.deepEqual(store.deleteEntry('person', paul.id, 1), { ok: true });
  assert.deepEqual(store.getEntry('recipe', dal.id)!.data, { title: 'Dal' });

  const boss = store.createEntry('person', { name: 'Own boss' });
  store.updateEntry('person', boss.id, 1, { name: 'Own boss', boss: boss.id });
  assert.deepEqual(store.deleteEntry('person', boss.id, 2), { ok: true });
  store.close();
  assert.deepEqual(refRows(path), []);
});

test('after a long mess of saves, purges and deletes, ref says what the entries say', () => {
  const { path, store } = kitchen();
  let seed = 41;
  const rnd = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
  const ids = (type: string) => [...store.allEntries(type)].map((e) => e.id);
  const pick = (from: string[]) => from[rnd(from.length)]!;
  const data = (type: string): Data => {
    const people = ids('person');
    const out: Data = type === 'person' ? { name: 'n' } : { title: 't' };
    for (const key of type === 'person' ? ['boss'] : ['cook', 'constructor']) {
      if (people.length && rnd(3)) out[key] = pick(people);
    }
    return out;
  };
  let refused = 0;
  let deleted = 0;
  let purged = 0;

  for (let i = 0; i < 600; i++) {
    const type = rnd(2) ? 'person' : 'recipe';
    const have = ids(type);
    const what = rnd(20);
    if (what < 8 || !have.length) {
      store.createEntry(type, data(type));
    } else {
      const entry = store.getEntry(type, pick(have))!;
      if (what < 13) {
        store.updateEntry(type, entry.id, entry.version, data(type));
      } else if (what < 19) {
        const held = pointers(store).some((p) => p.endsWith(` ${entry.id}`) && !p.startsWith(`${entry.id} `));
        if (held) {
          assert.throws(() => store.deleteEntry(type, entry.id, entry.version), /FOREIGN KEY/);
          refused++;
        } else {
          assert.deepEqual(store.deleteEntry(type, entry.id, entry.version), { ok: true });
          deleted++;
        }
      } else {
        store.removeValues(type, type === 'person' ? 'boss' : pick(['cook', 'constructor']));
        purged++;
      }
    }
  }

  const expected = pointers(store);
  store.close();
  assert.deepEqual(refRows(path), expected);
  assert.ok(expected.length > 20 && refused > 10 && deleted > 10 && purged > 5, `${expected.length} ${refused} ${deleted} ${purged}`);
});

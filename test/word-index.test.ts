// The index of words (src/word-index.ts, #236) may never change what a search finds, only how quickly. So the same searches are
// asked with it and without it, over entries that people go on changing.

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createEntry, deleteEntry, restoreEntry, updateEntry } from '../src/entries.ts';
import { findByName } from '../src/find.ts';
import { searchEntries, wordsOf } from '../src/search.ts';
import { entryName } from '../src/entry-name.ts';
import { openStore, type Data, type Store } from '../src/store.ts';
import { changeType, createType, moveField, purgeField, turnFormatted, type FieldChange } from '../src/types.ts';
import { StoreWords } from '../src/store-words.ts';
import { WordIndex } from '../src/word-index.ts';

const field = (label: string, kind: string, more: Partial<FieldChange> = {}): FieldChange => ({ label, kind, required: false, ...more });
const ARTICLE = [
  field('Headline', 'text'),
  field('Body', 'long_text'),
  field('Story', 'rich_text'),
  field('Pages', 'number'),
  field('Day_out', 'date'),
  field('Starts', 'date_time'),
  field('Paid', 'yes_no'),
  field('Desk', 'choice', { choices: [{ label: 'City storms' }, { label: 'Sport' }, { label: '서울', key: 'seoul' }] }),
  field('Writer', 'reference', { target: 'news_writer' }),
];

function setup(t: TestContext, most?: number) {
  const path = join(mkdtempSync(join(tmpdir(), 'sallimmang-words-')), 'data.sqlite');
  const store = openStore(path);
  const make = (label: string, fields: FieldChange[]) => {
    const made = createType(store, { label, fields });
    assert.ok(made.ok, JSON.stringify(made));
  };
  make('Place', [field('Name', 'text')]);
  // Called after its place when it has no name of its own.
  make('News writer', [field('Name', 'text'), field('Town', 'reference', { target: 'place' })]);
  make('Article', ARTICLE);
  const index = new WordIndex(store, most);
  t.after(() => {
    index.stop();
    store.close();
  });
  return { path, store, index };
}

const settle = (index: WordIndex) => {
  while (index.work());
};

// Every page of it.
async function found(store: Store, type: string, typed: string, limit: number, index?: WordIndex): Promise<string[]> {
  const ids: string[] = [];
  for (let before: number | undefined, at: string | undefined; ; ) {
    const page = (await searchEntries(store, store.getType(type)!, wordsOf(typed), { limit, before, at, index }))!;
    ids.push(...page.entries.map((entry) => entry.id));
    if (page.next === null) return ids;
    [before, at] = [page.next, page.at];
  }
}

// What Find on an entry's form offers for this name (#238).
async function named(store: Store, type: string, typed: string, index?: WordIndex) {
  const { entries, more } = (await findByName(store, store.getType(type)!, typed, undefined, false, index))!;
  return { ids: entries.map((entry) => entry.id), more };
}

// The same numbers every time, so a red one can be looked at.
function random(seed: number) {
  const next = () => ((seed = (seed * 48271) % 2147483647) / 2147483647);
  return { next, pick: <T>(from: readonly T[]): T => from[Math.floor(next() * from.length)]! };
}

const WORDS = ['storm', 'storms', 'Storm-hit', 'story', 'stories', 'city', 'cities', 'box', 'boxes', "o'brien", 'O’Brien', '서울', '서울'.normalize('NFD'), '서울에서', 'café', 'café', 'İstanbul', 'ΟΔΟΣ', 'x2', 'storm2', '12.5', '💩', 'a_b', 'tarticle', 'under-storms', 'c++', '"', 'OR', 'NEAR', '東京で嵐の夜に', 'カード', 'พายุฝน', 'y'.repeat(70) + 'storm', 'km²', 'km2', '10⁻⁶', 'H₂O'];
const LOOKED_FOR = [...WORDS, 's', 'st', 'tor', 'orm', 'sport', 'sto city', 'storms 서울', '울', '2026', '19:00', '-24', 'true', "brien's", 'nowhere', 'οδος', 'istanbul', 'news_writer', 'tarticle', '東京', '京東', '夜', 'ード', 'ฝน', 'yy', '+', '. .', 'km2', 'm2', 'km²', '10-6', '106', '-6'];

test('a search finds the same with the index as without it, whatever was done to the entries', async (t) => {
  for (const seed of [11, 222, 3333]) {
    const { store, index } = setup(t);
    const { next, pick } = random(seed);
    const some = () => Array.from({ length: 1 + Math.floor(next() * 3) }, () => pick(WORDS)).join(pick([' ', ' ', ', ', '\n']));
    const ids: Record<string, string[]> = { place: [], news_writer: [], article: [] };
    const maybe = <T>(value: T): T | null => (next() < 0.5 ? value : null);
    const dataOf = (type: string): Data => {
      if (type === 'place') return { name: some().replace(/\n/g, ' ') };
      if (type === 'news_writer') return { name: maybe(some()), town: maybe(pick(ids.place!) ?? null) };
      const story = some().replace(/[\\*[\]]/g, '').replace(/^/gm, 'So **') .replace(/$/gm, '** it *is*');
      return {
        ...(store.getType('article')!.fields.some(({ key, hidden }) => key === 'headline' && hidden) ? {} : { headline: maybe(some()) }), body: maybe(some()), story: maybe(story), pages: maybe(pick([12, 12.5, 2026])), day_out: maybe('2026-12-24'),
        starts: maybe('2026-12-24T19:00'), paid: maybe(true), desk: maybe(pick(store.getType('article')!.fields.find((one) => one.key === 'desk')!.choices!).key), writer: maybe(pick(ids.news_writer!) ?? null),
      };
    };
    const same = async () => {
      for (let i = 0; i < 12; i++) {
        const type = pick(['article', 'article', 'news_writer']);
        const typed = pick(LOOKED_FOR);
        if (wordsOf(typed).length === 0) continue;
        assert.deepEqual(await found(store, type, typed, pick([1, 3, 20]), index), await found(store, type, typed, 20), `${seed}: "${typed}" in ${type}`);
        // A whole name too, one somebody has.
        const whole = entryName(store, store.getType(type)!, store.getEntry(type, pick(ids[type]!) ?? '') ?? { id: '', type, version: 1, data: {}, createdAt: '', updatedAt: '' }, 'every');
        for (const name of [typed, whole, whole.toUpperCase()]) assert.deepEqual(await named(store, type, name, index), await named(store, type, name), `${seed}: the name "${name}" in ${type}`);
      }
    };
    const act = () => {
      const type = pick(['place', 'news_writer', 'article', 'article', 'article']);
      const id = pick(ids[type]!);
      const entry = id === undefined ? undefined : store.getEntry(type, id);
      const what = next();
      if (!entry || what < 0.5) {
        const made = createEntry(store, type, dataOf(type));
        if (made.ok) ids[type]!.push(made.entry.id);
      } else if (what < 0.85) updateEntry(store, type, entry.id, entry.version, dataOf(type));
      else if (deleteEntry(store, type, entry.id, entry.version, 'every').ok) {
        if (next() < 0.5) restoreEntry(store, type, entry.id, entry.version, {});
        ids[type] = ids[type]!.filter((one) => store.getEntry(type, one));
      }
    };
    for (let i = 0; i < 40; i++) act();
    // Not filled yet, half filled, filled.
    await same();
    index.work();
    index.work();
    await same();
    settle(index);
    for (let round = 0; round < 15; round++) {
      for (let i = 0; i < 6; i++) act();
      if (next() < 0.3) settle(index);
      await same();
    }
    // A new name for a choice, a field that goes, one whose values go, and one that's turned.
    const change = (edit: (fields: FieldChange[]) => FieldChange[]) => {
      const type = store.getType('article')!;
      const now = type.fields.filter((one) => !one.hidden).map((one): FieldChange => ({ from: one.key, label: one.label, kind: one.kind, required: one.required, ...(one.target ? { target: one.target } : {}), ...(one.choices ? { choices: one.choices.map((choice) => ({ from: choice.key, label: choice.label })) } : {}) }));
      const done = changeType(store, 'article', { version: type.version, label: type.label, fields: edit(now) });
      assert.ok(done.ok, JSON.stringify(done));
    };
    change((fields) => fields.map((one) => (one.from === 'desk' ? { ...one, choices: one.choices!.map((choice, i) => (i === 1 ? { ...choice, label: 'Stories' } : choice)) } : one)));
    await same();
    // Saved while the headline was gone, and then it's back, and in another place.
    let headline: FieldChange | undefined;
    change((fields) => fields.filter((one) => one.from !== 'headline' || !(headline = one)));
    for (let i = 0; i < 20; i++) act();
    await same();
    settle(index);
    change((fields) => [...fields, headline!]);
    await same();
    for (let i = 0; i < 2; i++) assert.ok(moveField(store, 'article', 'story', 'up', store.getType('article')!.version).ok || i > 0);
    await same();
    change((fields) => fields.filter((one) => one.from !== 'headline'));
    await same();
    assert.ok(purgeField(store, 'article', 'headline', store.getType('article')!.version).ok);
    await same();
    assert.ok(turnFormatted(store, 'article', 'body', store.getType('article')!.version).ok);
    await same();
    settle(index);
    await same();
    index.stop();
    await same();
  }
});

test('with the index filled, a search reads only the entries that could have the word', async (t) => {
  const { store, index } = setup(t);
  for (let i = 0; i < 300; i++) assert.ok(createEntry(store, 'article', { headline: `Item ${i}`, body: i === 7 ? 'a storm at sea' : 'nothing much' }).ok);
  settle(index);
  // The one that looks what was saved meanwhile only looks at the newest.
  store.entriesBySaved = function* () {};
  assert.equal((await found(store, 'article', 'storms', 20, index)).length, 1);
  assert.equal((await found(store, 'article', 'nowhere', 20, index)).length, 0);
  assert.equal((await found(store, 'article', 'much', 20, index)).length, 299);
});

test('with the index filled, titles come first without reading all that only have the words', async (t) => {
  const { store, index } = setup(t);
  assert.ok(createEntry(store, 'article', { headline: 'Storm Bert shuts the quay', body: 'Until Friday.' }).ok);
  assert.ok(createEntry(store, 'article', { body: 'Bert, and no headline. A storm.' }).ok);
  for (let i = 0; i < 1500; i++) assert.ok(createEntry(store, 'article', { headline: `Albert ${i}`, body: 'A storm, and Bert.' }).ok);
  settle(index);
  let read = 0;
  const { entriesAt } = store;
  store.entriesAt = (seqs) => ((read += seqs.length), entriesAt.call(store, seqs));
  store.entriesBySaved = function* () {};
  const { entries } = (await searchEntries(store, store.getType('article')!, ['storm', 'bert'], { limit: 5, index }))!;
  assert.deepEqual(entries.map(({ data }) => data.headline ?? data.body), ['Bert, and no headline. A storm.', 'Storm Bert shuts the quay', 'Albert 1499', 'Albert 1498', 'Albert 1497']);
  assert.ok(read < 20, `${read} read`);
});

test('with the index filled, a name is found by reading only what could be called that', async (t) => {
  const { store, index } = setup(t);
  const add = (data: Data) => assert.ok(createEntry(store, 'article', data).ok);
  add({ headline: 'The storm', body: 'x' });
  for (let i = 0; i < 300; i++) add({ headline: `Calm ${i}`, body: 'The storm is in all of these.' });
  add({ body: 'The storm that nobody gave a headline' });
  settle(index);
  store.entriesBySaved = () => [][Symbol.iterator]() as ReturnType<Store['entriesBySaved']>;
  const names = async (typed: string) => (await findByName(store, store.getType('article')!, typed, undefined, false, index))!;
  assert.deepEqual((await names('storm')).entries.map(({ data }) => data.headline ?? null), [null, 'The storm']);
  // The one called exactly that is first, and isn't said to be there twice.
  assert.deepEqual((await names('the STORM ')).entries.map(({ data }) => data.headline ?? null), ['The storm', null]);
  const calm = await names('calm');
  assert.deepEqual([calm.entries.length, calm.entries[0]!.data.headline, calm.more], [20, 'Calm 299', true]);
  assert.equal((await names('calm 7')).more, true);
  assert.deepEqual((await names('calm 7')).entries[0]!.data.headline, 'Calm 7');
});

test('a name is still found when those the index gave were all saved again meanwhile', async (t) => {
  const { store, index } = setup(t);
  const ids = ['storm', ...Array.from({ length: 100 }, (_, i) => `Storm ${i}`)].map((headline) => {
    const made = createEntry(store, 'article', { headline });
    assert.ok(made.ok);
    return made.entry.id;
  });
  settle(index);
  // Runs when the search first lets the others go.
  setImmediate(() => {
    for (const id of ids.slice(-60)) assert.ok(updateEntry(store, 'article', id, 1, { headline: 'Calm' }).ok);
  });
  const { entries, more } = (await findByName(store, store.getType('article')!, 'storm', undefined, false, index))!;
  assert.deepEqual([entries.length, more], [20, true]);
});

test('entries with nothing that names them are asked for in one go', async (t) => {
  const { store, index } = setup(t);
  for (let i = 0; i < 300; i++) assert.ok(createEntry(store, 'article', { pages: i }).ok);
  settle(index);
  const { find } = StoreWords.prototype;
  t.after(() => (StoreWords.prototype.find = find));
  let asked = 0;
  StoreWords.prototype.find = function (this: StoreWords, ...how) {
    asked++;
    return find.apply(this, how);
  };
  assert.equal((await named(store, 'article', '7', index)).ids.length, 20);
  // Asking fifty at a time took 2.4 s with 60,000 of them: each time goes through all that came before.
  assert.ok(asked < 8, `${asked} times`);
});

test('writing without spaces does not fill the memory with sentences, and past too many words it does without', async (t) => {
  for (const [most, works] of [[40, true], [20, false]] as const) {
    const { store, index } = setup(t, most);
    for (let i = 0; i < 50; i++) assert.ok(createEntry(store, 'article', { headline: `東京で嵐の夜に${'一二三四五'[i % 5]}${'六七八九十'[Math.floor(i / 5) % 5]}` }).ok);
    settle(index);
    assert.equal(index.could(store.getType('article')!, ['嵐']) !== undefined, works);
    assert.equal((await found(store, 'article', '嵐の夜', 20, index)).length, 50);
    // One more save after it gave up is fine too.
    assert.ok(createEntry(store, 'article', { headline: '嵐の夜' }).ok);
    assert.equal(index.work(), works);
    assert.equal((await found(store, 'article', '嵐の夜', 20, index)).length, 51);
  }
});

test('it breaks, on a full disk for one: saves and searches go on, and it is filled again later', async (t) => {
  const { store, index } = setup(t);
  assert.ok(createEntry(store, 'article', { headline: 'A storm' }).ok);
  settle(index);
  for (const broken of ['change', 'find'] as const) {
    const { [broken]: works } = StoreWords.prototype;
    StoreWords.prototype[broken] = () => {
      throw new Error('database or disk is full');
    };
    assert.ok(createEntry(store, 'article', { headline: 'Another storm' }).ok);
    const before = await found(store, 'article', 'storm', 20);
    assert.deepEqual(await found(store, 'article', 'storm', 1, index), before);
    index.work();
    assert.deepEqual(await found(store, 'article', 'storm', 20, index), before);
    Object.assign(StoreWords.prototype, { [broken]: works });
    settle(index);
    assert.notEqual(index.could(store.getType('article')!, ['storm']), undefined);
    assert.deepEqual(await found(store, 'article', 'storm', 20, index), before);
  }
  // Halfway through a name: it starts over without the index, and says nothing twice.
  const { find } = StoreWords.prototype;
  let asked = 0;
  StoreWords.prototype.find = function (this: StoreWords, ...how) {
    if (++asked > 1) throw new Error('database or disk is full');
    return find.apply(this, how);
  };
  assert.deepEqual(await named(store, 'article', 'storm', index), await named(store, 'article', 'storm'));
  assert.ok(asked > 1);
  StoreWords.prototype.find = find;
});

test('another process writes in the file: it starts over, and searches are right meanwhile', async (t) => {
  const { store, index, path } = setup(t);
  assert.ok(createEntry(store, 'article', { headline: 'A storm' }).ok);
  settle(index);
  const other = new DatabaseSync(path);
  other.exec(`UPDATE entry SET data = replace(data, 'storm', 'flood')`);
  other.close();
  for (const settled of [false, true]) {
    if (settled) settle(index);
    assert.equal((await found(store, 'article', 'flood', 20, index)).length, 1);
    assert.equal((await found(store, 'article', 'storm', 20, index)).length, 0);
  }
});

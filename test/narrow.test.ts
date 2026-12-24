// The entries that have some words and fit some filters, in the order the admin lists them (#236).

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createEntry, deleteEntry, updateEntry } from '../src/entries.ts';
import { addWaiting, throwAway } from '../src/publishing.ts';
import { searchEntries } from '../src/search.ts';
import { openStore, type Data, type Filter, type Store } from '../src/store.ts';
import { createType } from '../src/types.ts';
import { WordIndex } from '../src/word-index.ts';

function paper(t: TestContext, publishing: boolean) {
  const store = openStore(join(mkdtempSync(join(tmpdir(), 'sallimmang-narrow-')), 'data.sqlite'));
  assert.ok(createType(store, { label: 'Writer', fields: [{ label: 'Name', kind: 'text', required: true }] }).ok);
  const fields = [
    { label: 'Title', kind: 'text', required: true },
    { label: 'Body', kind: 'long_text', required: false },
    { label: 'Section', kind: 'choice', required: false, choices: [{ label: 'News desk' }, { label: 'Sport' }] },
    { label: 'Writer', kind: 'reference', required: false, target: 'writer' },
    { label: 'Second writer', kind: 'reference', required: false, target: 'writer' },
    { label: 'Day', kind: 'date', required: false },
    { label: 'Starts', kind: 'date_time', required: false },
  ];
  assert.ok(createType(store, { label: 'Story', fields, publishing }).ok);
  const index = new WordIndex(store);
  t.after(() => {
    index.stop();
    store.close();
  });
  const writers = ['Ana', 'Kim', 'Priya storm'].map((name) => {
    const made = createEntry(store, 'writer', { name });
    assert.ok(made.ok);
    return made.entry.id;
  });
  return { store, index, writers };
}

type Asked = { words: string[]; where: Filter[]; by?: string };

// Every page of it, and what the first one says there are.
async function pages(store: Store, { words, where, by }: Asked, limit: number, index?: WordIndex) {
  const ids: string[] = [];
  let total: number | undefined;
  for (let next: { before?: number; at?: string } = {}; ; ) {
    const page = (await searchEntries(store, store.getType('story')!, words, { limit, ...next, where, by, index }))!;
    if (next.before === undefined) total = page.total;
    else assert.equal(page.total, total);
    ids.push(...page.entries.map((entry) => entry.id));
    if (page.next === null) return { ids, total };
    assert.ok(ids.length < 1000, 'a next that never ends');
    next = { before: page.next, at: page.at };
  }
}

// What it has to be, the slow way: read everything, ask each one, put them in order.
function plainly(store: Store, { words, where, by }: Asked): string[] {
  const text = (value: unknown) => (typeof value === 'string' ? value : '');
  const name = (id: unknown) => text(store.getEntry('writer', text(id))?.data.name);
  const fitting = (data: Data) =>
    words.every((word) => [data.title, data.body, name(data.writer), name(data.second_writer), { news_desk: 'News desk', sport: 'Sport' }[text(data.section)], data.day, text(data.starts).replace('T', ' ')].some((has) => text(has).toLowerCase().includes(word))) &&
    where.every(({ key, is, value }) => {
      const has = text(data[key]);
      return is === 'exactly' ? has === value : has !== '' && (is === 'from' ? has >= String(value) : has <= String(value));
    });
  // Those with the words in their name come first, also when it only waits. All of these are called by their title.
  const half = (data: Data) => (words.length === 0 ? '' : words.every((word) => text(data.title).toLowerCase().split(' ').some((has) => has.startsWith(word))) ? '1' : '2');
  const rows = [...store.allEntries('story')].flatMap((entry) => {
    const { seq, created } = [...store.entriesBySaved('story')].find((one) => one.entry.id === entry.id)!;
    const those = [entry.data, { ...entry.data, ...store.getWaiting('story', entry.id)?.data }].filter(fitting);
    const as = (by ? undefined : those.find((data) => half(data) === '1')) ?? those[0];
    return as ? [{ id: entry.id, at: by ? text(as[by]) : half(as), n: by ? created : seq }] : [];
  });
  const news = store.newEntries('story').flatMap(({ entry, seq }) => (fitting(entry.data) ? [{ id: entry.id, at: by ? text(entry.data[by]) : half(entry.data), n: seq }] : []));
  return [...rows, ...news].sort((a, b) => (a.at === b.at ? b.n - a.n : a.at < b.at ? -1 : 1)).map(({ id }) => id);
}

function random(seed: number) {
  const next = () => ((seed = (seed * 48271) % 2147483647) / 2147483647);
  return { next, pick: <T>(from: readonly T[]): T => from[Math.floor(next() * from.length)]! };
}

test('whatever was saved, published or not, every page together is what reading everything would find', async (t) => {
  for (const [seed, publishing] of [[7, true], [88, true], [999, false]] as const) {
    const { store, index, writers } = paper(t, publishing);
    const { next, pick } = random(seed);
    const maybe = <T>(value: T): T | null => (next() < 0.8 ? value : null);
    const day = () => `2026-12-0${1 + Math.floor(next() * 5)}`;
    const data = (): Data => ({
      title: pick(['Storm warning', 'Calm', 'Quiet harbour']), body: maybe(pick(['a storm at sea', 'nothing'])), section: maybe(pick(['news_desk', 'sport'])),
      writer: maybe(pick(writers)), second_writer: maybe(pick(writers)), day: maybe(day()), starts: maybe(`${day()}T${pick(['00:00', '19:00', '23:59'])}`),
    });
    const act = () => {
      const entry = pick([undefined, ...store.allEntries('story')]);
      const what = next();
      if (!entry || what < 0.3) assert.ok(publishing && next() < 0.3 ? addWaiting(store, 'story', data()).ok : createEntry(store, 'story', data()).ok);
      else if (what < 0.6) assert.ok(updateEntry(store, 'story', entry.id, entry.version, data()).ok);
      else if (what < 0.7) assert.ok(deleteEntry(store, 'story', entry.id, entry.version, 'every').ok);
      else if (publishing) {
        const waiting = store.getWaiting('story', entry.id);
        if (waiting && what < 0.8) assert.ok(throwAway(store, 'story', entry.id, waiting.version).ok);
        else {
          const box = pick(['title', 'writer', 'day', 'starts', 'section']);
          store.putWaiting({ type: 'story', id: entry.id, isNew: false, data: { ...waiting?.data, [box]: data()[box] ?? null }, was: {} }, true);
        }
      }
    };
    const asked = (): Asked => {
      const by = pick([undefined, 'day', 'starts']);
      const end = (is: 'from' | 'to'): Filter[] => (by === undefined ? [] : [{ key: by, is, value: by === 'day' ? day() : `${day()}T${is === 'from' ? '00:00' : '23:59'}` }]);
      const where = [
        ...pick([[], [{ key: 'writer', is: 'exactly', value: pick(writers) } as const]]),
        ...pick([[], [], [{ key: 'second_writer', is: 'exactly', value: pick(writers) } as const]]),
        ...pick([[], [{ key: 'section', is: 'exactly', value: pick(['news_desk', 'sport']) } as const]]),
        ...pick([end('from'), end('to'), [...end('from'), ...end('to')]]),
      ];
      return { words: pick([[], [], ['storm'], ['storm', 'desk'], ['harb'], ['ana']]), where, by };
    };
    for (let round = 0; round < 25; round++) {
      for (let i = 0; i < 4; i++) act();
      if (round % 3 === 0) while (index.work());
      for (let i = 0; i < 6; i++) {
        const one = asked();
        const right = plainly(store, one);
        const limit = pick([1, 2, 5, 50]);
        for (const with_ of [index, undefined]) {
          const { ids, total } = await pages(store, one, limit, with_);
          assert.deepEqual(ids, right, `${seed}, ${limit} at once: ${JSON.stringify(one)}`);
          assert.equal(total, one.words.length > 0 || one.where.length === 0 ? undefined : right.length);
        }
      }
    }
  }
});

test('saved while it reads: what fits by the end is in it once, and what no longer does is not', async (t) => {
  const { store, index, writers } = paper(t, false);
  const add = (data: Data) => {
    const made = createEntry(store, 'story', { title: 'Storm', writer: writers[0], ...data });
    assert.ok(made.ok, JSON.stringify(made));
    return made.entry;
  };
  const [a, b, c] = ['2026-12-01', '2026-12-02', '2026-12-03'].map((day) => add({ day }));
  const where: Filter[] = [{ key: 'day', is: 'from', value: '2026-12-01' }, { key: 'writer', is: 'exactly', value: writers[0]! }];
  while (index.work());
  for (const with_ of [index, undefined]) {
    const search = searchEntries(store, store.getType('story')!, ['storm'], { limit: 20, where, by: 'day', index: with_ });
    const now = (id: string) => store.getEntry('story', id)!;
    assert.ok(updateEntry(store, 'story', a!.id, now(a!.id).version, { day: '2026-12-09' }).ok);
    assert.ok(updateEntry(store, 'story', b!.id, now(b!.id).version, { writer: writers[1] }).ok);
    const d = add({ day: '2026-12-02' });
    assert.deepEqual((await search)!.entries.map(({ id }) => id), [d.id, c!.id, a!.id]);
    assert.ok(updateEntry(store, 'story', a!.id, now(a!.id).version, { day: '2026-12-01' }).ok);
    assert.ok(updateEntry(store, 'story', b!.id, now(b!.id).version, { writer: writers[0] }).ok);
    assert.ok(deleteEntry(store, 'story', d.id, 1, 'every').ok);
  }
});

test('moved to a later day while it reads: nothing between is skipped', async (t) => {
  const { store, index } = paper(t, false);
  const made = Array.from({ length: 450 }, (_, i) => {
    const one = createEntry(store, 'story', { title: 'Storm', day: new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10) });
    assert.ok(one.ok);
    return one.entry;
  });
  while (index.work());
  const where: Filter[] = [{ key: 'day', is: 'from', value: '2026-01-01' }];
  const ask = (before?: number, at?: string) => searchEntries(store, store.getType('story')!, ['storm'], { limit: 399, before, at, where, by: 'day', index });
  const search = ask();
  assert.ok(updateEntry(store, 'story', made[399]!.id, 1, { title: 'Storm', day: '2029-01-01' }).ok);
  assert.ok(deleteEntry(store, 'story', made[0]!.id, 1, 'every').ok);
  const first = (await search)!;
  const rest = (await ask(first.next!, first.at))!.entries;
  assert.equal(new Set([...first.entries, ...rest].map(({ id }) => id)).size, 449);
});

// Publishing at a time (#225): the time, what takes it off, and going out by itself.

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { sentBoxes, valuesOf } from '../src/admin-entries.ts';
import { momentOf } from '../src/day-time.ts';
import { deleteEntry, updateEntry } from '../src/entries.ts';
import { markOf } from '../src/marks.ts';
import { addPublished, addWaiting, bringBack, publish, saveWaiting, throwAway, unpublish, type Seen } from '../src/publishing.ts';
import type { Data, Entry, Writer } from '../src/store.ts';
import { setTime, takeTimeOff, TimedPublishing } from '../src/timed.ts';
import { changeType, createType, purgeField } from '../src/types.ts';
import { world } from './world.ts';

// In the middle of a winter's day, so that no clock is changed around it wherever this runs.
const NOW = new Date(2031, 0, 15, 14, 20);
const SIX = '2031-01-16T06:00';
const at = (dayTime: string, seconds = 0) => new Date(momentOf(dayTime).getTime() + seconds * 1000);

async function desk(t: TestContext) {
  const kit = await world(t);
  const { store } = kit;
  assert.ok(createType(store, { label: 'Writer', publishing: true, fields: [{ label: 'Name', kind: 'text', required: true }] }).ok);
  assert.ok(
    createType(store, {
      label: 'Story',
      publishing: true,
      fields: [
        { label: 'Title', kind: 'text', required: true },
        { label: 'Price', kind: 'number', required: false },
        { label: 'By', kind: 'reference', target: 'writer', required: false },
        { label: 'Follows', kind: 'reference', target: 'story', required: false },
      ],
    }).ok,
  );
  const out = (data: Data, type = 'story'): string => {
    const done = addPublished(store, type, data);
    assert.ok(done.ok, JSON.stringify(done));
    return done.id;
  };
  const draft = (data: Data, type = 'story'): string => {
    const done = addWaiting(store, type, data);
    assert.ok(done.ok, JSON.stringify(done));
    return done.id;
  };
  const save = (id: string, typed: Record<string, string>, by: Writer | null = null, type = 'story') => {
    const entry = store.getEntry(type, id);
    const page: Entry = entry ?? { id, type, version: 0, data: {}, createdAt: '', updatedAt: '' };
    const shown = valuesOf(store.getType(type)!, { ...page, data: { ...entry?.data, ...store.getWaiting(type, id)?.data } });
    const sent = new URLSearchParams();
    for (const [key, text] of shown) {
      sent.set(`m_${key}`, markOf(text));
      sent.set(`f_${key}`, typed[key] ?? text);
    }
    const done = saveWaiting(store, type, id, sentBoxes(store.getType(type)!, sent), (of) => valuesOf(store.getType(type)!, of), by);
    assert.ok(done.ok, JSON.stringify(done));
  };
  const seen = (id: string, type = 'story'): Seen & { n?: number } => ({
    waiting: store.getWaiting(type, id)?.version ?? 0,
    entry: store.getEntry(type, id)?.version,
    unpublished: store.getUnpublished(id)?.n,
    n: store.getTimed(id)?.n,
  });
  const set = (id: string, when = SIX, by: Writer | null = null, type = 'story') => setTime(store, type, id, when, seen(id, type), by, NOW);
  const timed = (id: string, when = SIX, by: Writer | null = null, type = 'story') => {
    const done = set(id, when, by, type);
    assert.ok(done.ok, JSON.stringify(done));
    return done.timed;
  };
  const said: string[] = [];
  const clock = new TimedPublishing(store, (line) => said.push(line));
  const look = (when: Date) => clock.look(() => when);
  const title = (id: string, type = 'story') => store.getEntry(type, id)?.data[type === 'story' ? 'title' : 'name'];
  return { ...kit, out, draft, save, seen, set, timed, look, said, title, clock };
}

test('at six and not a second before, with what was saved since, in the name of whoever set the time', async (t) => {
  const { store, out, draft, save, timed, look, said, title } = await desk(t);
  const ana: Writer = { person: store.addPerson({ name: 'Ana', folded: 'ana', kind: 'editor' })!.id, name: 'Ana' };
  const old = out({ title: 'Figures', price: 1 });
  const fresh = draft({ title: 'Storm' });
  save(old, { price: '2' });
  assert.deepEqual([timed(old, SIX, ana).due, timed(fresh, SIX, ana).due], [at(SIX).toISOString(), at(SIX).toISOString()]);
  // The typo fix at five.
  save(fresh, { title: 'Storm on the quay' });
  assert.equal(store.getTimed(fresh)!.due, at(SIX).toISOString());

  await look(at(SIX, -1));
  assert.deepEqual([store.getEntry('story', old)!.data.price, title(fresh)], [1, undefined]);
  await look(at(SIX));
  assert.deepEqual([store.getEntry('story', old)!.data.price, title(fresh)], [2, 'Storm on the quay']);
  for (const id of [old, fresh]) {
    assert.deepEqual(store.savedBy('story', id), ana);
    assert.equal(store.getTimed(id), undefined);
    assert.equal(store.getWaiting('story', id), undefined);
  }
  assert.equal(said.length, 2);
  assert.match(said[0]!, /went out\.$/);
  // Not again.
  const version = store.getEntry('story', old)!.version;
  await look(at(SIX, 10));
  assert.equal(store.getEntry('story', old)!.version, version);
});

test('the server was off at six: it goes at the start and says it was late, until somebody saves', async (t) => {
  const { store, draft, save, timed, look, title } = await desk(t);
  const [one, two, three] = ['One', 'Two', 'Three'].map((name) => draft({ title: name })) as [string, string, string];
  for (const id of [one, two, three]) timed(id);
  await look(at('2031-01-16T07:12'));
  assert.deepEqual([one, two, three].map((id) => title(id)), ['One', 'Two', 'Three']);
  for (const id of [one, two, three]) {
    const { due, late, refused } = store.getTimed(id)!;
    assert.deepEqual([due, late, refused], [at(SIX).toISOString(), at('2031-01-16T07:12').toISOString(), undefined]);
  }
  // A save that waits, a script's, and unpublishing.
  save(one, { price: '3' });
  assert.ok(updateEntry(store, 'story', two, store.getEntry('story', two)!.version, { price: 4 }).ok);
  assert.ok(unpublish(store, 'story', three).ok);
  for (const id of [one, two, three]) assert.equal(store.getTimed(id), undefined);
});

test("it couldn't go: nothing of it is out, it says over what, and a save doesn't send it out later", async (t) => {
  const { store, out, save, timed, seen, look, said, title } = await desk(t);
  const id = out({ title: 'Ferry', price: 45 });
  save(id, { title: 'The ferry', price: '50' });
  const before = timed(id);
  assert.ok(updateEntry(store, 'story', id, store.getEntry('story', id)!.version, { price: 4.5 }).ok);
  await look(at(SIX));
  assert.deepEqual(store.getEntry('story', id)!.data, { title: 'Ferry', price: 4.5 });
  const { refused, n } = store.getTimed(id)!;
  assert.deepEqual(refused, { at: at(SIX).toISOString(), reason: 'clash', keys: ['price'] });
  assert.match(said[0]!, /couldn't be published/);
  // A page from before six can't take it off, or nobody would see it.
  assert.notEqual(n, before.n);
  assert.deepEqual(takeTimeOff(store, id, before.n), { ok: false, reason: 'stale' });

  // What stopped it is gone. It stays where it is.
  assert.ok(updateEntry(store, 'story', id, store.getEntry('story', id)!.version, { price: 45 }).ok);
  save(id, { title: 'The ferries' });
  await look(at('2031-01-16T14:20'));
  assert.equal(title(id), 'Ferry');
  assert.deepEqual(store.getTimed(id)!.refused, refused);

  // A new time does it, and so does Publish.
  const again = setTime(store, 'story', id, '2031-01-17T06:00', seen(id), null, at('2031-01-16T15:00'));
  assert.ok(again.ok && !again.timed.refused);
  await look(at('2031-01-17T06:00'));
  assert.equal(title(id), 'The ferries');
});

test('setting it is refused where Publish would be, when the time has passed, and from a page that has moved', async (t) => {
  const { store, out, draft, save, set, seen, timed } = await desk(t);
  const empty = draft({ price: 3 });
  const refusal = set(empty);
  assert.ok(!refusal.ok && refusal.reason === 'invalid');
  assert.deepEqual(refusal.fields.map((field) => field.key), ['title']);
  assert.equal(store.getTimed(empty), undefined);

  const nothing = out({ title: 'Nothing waits' });
  assert.deepEqual(set(nothing), { ok: false, reason: 'nothing-waiting' });

  const id = draft({ title: 'Storm' });
  assert.deepEqual(set(id, '2031-01-15T14:20'), { ok: false, reason: 'passed' });
  // Typed to mean never. West of UTC that's the year 10000, which as text comes before today.
  assert.equal(set(id, '9999-12-31T23:59').ok, new Date(9999, 11, 31, 23, 59).getUTCFullYear() === 9999);
  if (store.getTimed(id)) takeTimeOff(store, id, store.getTimed(id)!.n);
  const page = seen(id);
  timed(id);
  // Ben set one while this page was open.
  assert.deepEqual(setTime(store, 'story', id, '2031-01-16T07:00', page, null, NOW), { ok: false, reason: 'stale' });
  assert.equal(store.getTimed(id)!.due, at(SIX).toISOString());
  const { n } = store.getTimed(id)!;
  save(id, { title: 'Storms' });
  assert.deepEqual(setTime(store, 'story', id, '2031-01-16T07:00', { ...page, n }, null, NOW), { ok: false, reason: 'stale' });

  // Moved, and the time it had is no time any more.
  timed(id, '2031-01-16T07:00');
  assert.deepEqual(takeTimeOff(store, id, n), { ok: false, reason: 'stale' });
  assert.ok(takeTimeOff(store, id, store.getTimed(id)!.n).ok);
  assert.equal(store.getTimed(id), undefined);
  assert.equal(store.getWaiting('story', id)!.data.title, 'Storms');
});

test('a new writer and their first story for the same time: the writer goes first, whichever was set first', async (t) => {
  const { store, draft, save, set, timed, look, title } = await desk(t);
  const kim = draft({ name: 'Kim' }, 'writer');
  const story = draft({ title: 'Storm', by: kim });
  const part = draft({ title: 'Storm, part two', follows: story, by: kim });
  const early = set(story);
  assert.ok(!early.ok && early.reason === 'invalid');
  assert.deepEqual(early.fields, [{ key: 'by', message: 'Publish "Kim" first.' }]);
  // Later than the story is too late.
  timed(kim, '2031-01-16T06:01', null, 'writer');
  assert.equal(set(story).ok, false);
  timed(kim, SIX, null, 'writer');
  timed(story);
  timed(part);
  // Set again, so that they come out of the file the other way round.
  timed(story);
  timed(kim, SIX, null, 'writer');
  await look(at(SIX));
  assert.deepEqual([title(kim, 'writer'), title(story), title(part)], ['Kim', 'Storm', 'Storm, part two']);

  // Two that point at each other by the time it's six: neither goes, and both say so.
  const one = draft({ title: 'One' });
  const two = draft({ title: 'Two', follows: one });
  const next = '2031-01-17T06:00';
  timed(one, next);
  timed(two, next);
  save(one, { follows: two });
  await look(at(next));
  for (const id of [one, two]) assert.deepEqual([title(id), store.getTimed(id)!.refused!.keys], [undefined, ['follows']]);
});

test('a time goes when what waits goes, and comes back with nothing', async (t) => {
  const { store, out, draft, save, timed, seen, look, title } = await desk(t);
  const gone = (id: string) => assert.equal(store.getTimed(id), undefined);
  const id = out({ title: 'Ferry', price: 1 });

  // Thrown away, and brought back.
  save(id, { price: '2' });
  timed(id);
  const { version } = store.getWaiting('story', id)!;
  assert.ok(throwAway(store, 'story', id, version).ok);
  gone(id);
  assert.ok(bringBack(store, 'story', version).ok);
  gone(id);
  // Typed back to what's out.
  timed(id);
  save(id, { price: '1' });
  gone(id);
  // Published before it was time.
  save(id, { price: '3' });
  timed(id);
  assert.ok(publish(store, 'story', id, seen(id)).ok);
  gone(id);
  // The only box that waited is taken out, with its field.
  save(id, { follows: out({ title: 'Quay' }) });
  timed(id);
  const { version: was, label, fields } = store.getType('story')!;
  const left = fields.filter(({ key }) => key !== 'follows').map(({ key, label, kind, required, target }) => ({ from: key, label, kind, required, target }));
  assert.ok(changeType(store, 'story', { version: was, label, fields: left }).ok);
  assert.ok(purgeField(store, 'story', 'follows', store.getType('story')!.version).ok);
  gone(id);
  // Deleted, with the change still kept.
  save(id, { price: '4' });
  timed(id);
  assert.ok(deleteEntry(store, 'story', id, store.getEntry('story', id)!.version, 'every').ok);
  gone(id);

  const fresh = draft({ title: 'Never out' });
  timed(fresh);
  assert.ok(store.deleteNewEntry('story', fresh, store.getWaiting('story', fresh)!.version).ok);
  gone(fresh);
  assert.ok(store.bringBackNewEntry('story', fresh, store.getDeleted('story', fresh)!.entry.version));
  gone(fresh);
  await look(at('2031-02-01T00:00'));
  assert.equal(title(fresh), undefined);
});

test('taken off the site, it stays off at six, unless the time was set while it was', async (t) => {
  const { store, out, save, seen, timed, look } = await desk(t);
  const id = out({ title: 'Ferry', price: 1 });
  save(id, { price: '2' });
  const page = seen(id);
  timed(id);
  assert.ok(unpublish(store, 'story', id).ok);
  assert.equal(store.getTimed(id), undefined);
  await look(at(SIX));
  assert.ok(store.getUnpublished(id));
  // A page that said apps get it can't be what puts it back.
  assert.deepEqual(setTime(store, 'story', id, '2031-01-17T06:00', page, null, NOW), { ok: false, reason: 'stale' });

  // Set to go back on, and somebody else presses Unpublish on a page from before: it was off already, and it stays off.
  const lost = timed(id, '2031-01-17T06:00');
  assert.deepEqual(unpublish(store, 'story', id), { ok: true, already: true, lost });
  assert.equal(store.getTimed(id), undefined);

  timed(id, '2031-01-17T06:00');
  // What waited is typed back: it's still set to go back on.
  save(id, { price: '1' });
  assert.equal(store.getWaiting('story', id), undefined);
  assert.ok(store.getTimed(id));
  await look(at('2031-01-17T06:00'));
  assert.equal(store.getUnpublished(id), undefined);
  assert.equal(store.getTimed(id), undefined);
});

test('another program has the file at six: nothing is refused for it, and it goes a moment later', async (t) => {
  const { path, store, draft, timed, look, said, title } = await desk(t);
  const kim = draft({ name: 'Kim' }, 'writer');
  const story = draft({ title: 'Storm', by: kim });
  timed(kim, SIX, null, 'writer');
  timed(story);
  const other = new DatabaseSync(path);
  other.exec('BEGIN IMMEDIATE');
  await look(at(SIX));
  await look(at(SIX, 10));
  assert.deepEqual([title(kim, 'writer'), title(story), store.getTimed(story)!.refused], [undefined, undefined, undefined]);
  assert.equal(said.length, 1, 'said once');
  assert.match(said[0]!, /another program was using the file/);
  other.exec('ROLLBACK');
  other.close();
  await look(at(SIX, 20));
  assert.deepEqual([title(kim, 'writer'), title(story)], ['Kim', 'Storm']);
});

test('what the writer hits by itself holds the story back too, and nothing else', async (t) => {
  const { store, draft, timed, look, title } = await desk(t);
  const kim = draft({ name: 'Kim' }, 'writer');
  const story = draft({ title: 'Storm', by: kim });
  const other = draft({ title: 'Another' });
  timed(kim, SIX, null, 'writer');
  for (const id of [story, other]) timed(id);
  const create = store.createEntry.bind(store);
  store.createEntry = (type, ...rest) => {
    if (type === 'writer') throw new Error('something nobody thought of');
    return create(type, ...rest);
  };
  await look(at(SIX));
  assert.deepEqual([title(kim, 'writer'), title(story), title(other)], [undefined, undefined, 'Another']);
  assert.equal(store.getTimed(story)!.refused, undefined);
  store.createEntry = create;
  await look(at(SIX, 10));
  assert.deepEqual([title(kim, 'writer'), title(story)], ['Kim', 'Storm']);
});

test('stopped in the middle, the rest goes at the next start', async (t) => {
  const { store, draft, timed, look, clock, title } = await desk(t);
  const ids = Array.from({ length: 5 }, (_, i) => draft({ title: `Story ${i}` }));
  for (const id of ids) timed(id);
  const looking = look(at(SIX));
  clock.stop();
  await looking;
  assert.equal(ids.filter((id) => title(id)).length, 1);
  await new TimedPublishing(store, () => {}).look(() => at(SIX, 5));
  assert.equal(ids.filter((id) => title(id)).length, 5);
});

test('a day and a time is that moment on this clock, and never early on the nights it changes', () => {
  assert.equal(momentOf(SIX).getTime(), new Date(2031, 0, 16, 6, 0).getTime());
  // Another clock needs another process: `TZ` is read once.
  const script = `import { momentOf } from ${JSON.stringify(import.meta.resolve('../src/day-time.ts'))};
    console.log(process.argv.slice(1).map((one) => momentOf(one).toISOString()).join(' '));`;
  const on = (TZ: string, ...times: string[]) =>
    execFileSync(process.execPath, ['--input-type=module', '-e', script, ...times], { env: { ...process.env, TZ }, encoding: 'utf8' }).trim().split(' ').map((one) => one.slice(0, 16));
  // Skipped in spring, twice in autumn, and just before and after both.
  assert.deepEqual(on('America/New_York', '2027-03-14T01:59', '2027-03-14T02:30', '2027-03-14T03:00'), ['2027-03-14T06:59', '2027-03-14T07:30', '2027-03-14T07:00']);
  assert.deepEqual(on('America/New_York', '2027-11-07T00:59', '2027-11-07T01:30', '2027-11-07T02:00'), ['2027-11-07T04:59', '2027-11-07T06:30', '2027-11-07T07:00']);
  // Half an hour there.
  assert.deepEqual(on('Australia/Lord_Howe', '2027-04-04T01:29', '2027-04-04T01:45', '2027-04-04T02:00'), ['2027-04-03T14:29', '2027-04-03T15:15', '2027-04-03T15:30']);
});

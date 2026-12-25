// When an entry was off the site and who did it (#369), on its Earlier saves. That it's off and back on is in unpublished.test.ts.

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { momentOf } from '../src/day-time.ts';
import { restoreEntry } from '../src/entries.ts';
import { addPerson } from '../src/people.ts';
import { publish, unpublish } from '../src/publishing.ts';
import type { Writer } from '../src/store.ts';
import { setTime, TimedPublishing } from '../src/timed.ts';
import { changeType, createType, type FieldChange } from '../src/types.ts';
import { world } from './world.ts';

const fields: FieldChange[] = [{ label: 'Title', kind: 'text', required: true }];

async function paper(t: TestContext) {
  const kit = await world(t);
  const { store, send } = kit;
  // The page says it in UTC, so the times in here are.
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-10-09T06:00:00Z') });
  const at = (time: string) => t.mock.timers.setTime(Date.parse(`${time}:00Z`));
  assert.ok(createType(store, { label: 'Article', fields, publishing: true }).ok);
  const person = (name: string): Writer => {
    const added = addPerson(store, { name, kind: 'editor' });
    assert.ok(added.ok);
    return { person: added.person.id, name };
  };
  const story = kit.add('article', { title: 'Storm' });
  const own = `/admin/types/article/entries/${story.id}`;
  const seen = () => ({ waiting: store.getWaiting('article', story.id)?.version ?? 0, entry: store.getEntry('article', story.id)?.version, unpublished: store.getUnpublished(story.id)?.n });
  const off = (by: Writer) => assert.ok(unpublish(store, 'article', story.id, by).ok);
  const on = (by: Writer) => assert.ok(publish(store, 'article', story.id, seen(), by).ok);
  const del = () => kit.del(store.getEntry('article', story.id)!);
  const back = (by: Writer) => {
    const done = restoreEntry(store, 'article', story.id, store.getDeleted('article', story.id)!.entry.version, { title: 'Storm' }, by);
    assert.ok(done.ok, JSON.stringify(done));
  };
  // The lines under Unpublished. None when there's no such heading.
  const lines = async (): Promise<string[]> => {
    const { page } = await send('GET', `${own}/saves`);
    const list = /<h2>Unpublished<\/h2>\s*<ul[^>]*>([\s\S]*?)<\/ul>\s*<h2>Saves<\/h2>/.exec(page)?.[1] ?? '';
    return [...list.matchAll(/<li>([\s\S]*?)<\/li>/g)].map(([, line]) => line!.replace(/<[^>]*>/g, ''));
  };
  return { ...kit, story, own, at, ben: person('Ben'), kim: person('Kim'), seen, off, on, del, back, lines };
}

test('unpublished and published twice, it says each time from when to when, and who did it', async (t) => {
  const { store, send, own, story, at, ben, kim, off, on, lines } = await paper(t);
  assert.deepEqual(await lines(), []);
  const link = async () => (await send('GET', own)).page.includes(`${own}/saves"`);
  assert.equal(await link(), false);

  at('2026-10-09T14:02');
  off(ben);
  assert.deepEqual(await lines(), ['9 Oct 2026, 14:02 UTC by Ben, still unpublished']);
  assert.equal(await link(), true, 'with nothing else to see there');
  // Off already, so it's still Ben's.
  at('2026-10-09T15:00');
  off(kim);
  at('2026-10-09T16:40');
  on(kim);
  at('2026-11-02T09:10');
  off(kim);
  at('2026-11-03T09:00');
  on('admin');
  const both = ['2 Nov 2026, 09:10 UTC by Kim, published again 3 Nov 2026, 09:00 UTC in the admin', '9 Oct 2026, 14:02 UTC by Ben, published again 16:40 UTC by Kim'];
  assert.deepEqual(await lines(), both);

  // Months later, and with its earlier saves deleted.
  at('2027-06-01T09:00');
  store.removeSaves('article', story.id);
  store.sweep();
  assert.deepEqual(await lines(), both);
});

test('one that goes back at a set time says so, and what it was set for when that was late', async (t) => {
  const { store, story, at, ben, kim, seen, off, lines } = await paper(t);
  const clock = new TimedPublishing(store, () => {});
  for (const [day, late] of [['10', 0], ['11', 72]] as const) {
    at(`2026-10-${day}T01:00`);
    off(ben);
    const six = `2026-10-${day}T06:00`;
    assert.ok(setTime(store, 'article', story.id, six, seen(), kim).ok);
    t.mock.timers.setTime(momentOf(six).getTime() + late * 60_000);
    await clock.look();
    assert.equal(store.getUnpublished(story.id), undefined);
  }
  const [second, first] = store.listTakenOff(story.id);
  assert.deepEqual(first!.back, { at: momentOf('2026-10-10T06:00').toISOString(), by: kim, due: momentOf('2026-10-10T06:00').toISOString() });
  assert.equal(Date.parse(second!.back!.at) - Date.parse(second!.back!.due!), 72 * 60_000);
  assert.match((await lines())[0]!, /, published again .*\d\d:\d\d UTC, set for \d\d:\d\d UTC by Kim$/);
  assert.match((await lines())[1]!, /, published again .*\d\d:\d\d UTC, at the time Kim set$/);
});

test('deleted and brought back, it was off from when it was deleted, or since before', async (t) => {
  const { at, ben, kim, off, on, del, back, lines } = await paper(t);
  at('2026-10-09T14:00');
  del();
  at('2026-10-10T09:00');
  back(kim);
  assert.deepEqual(await lines(), ['Deleted 9 Oct 2026, 14:00 UTC in the admin, still unpublished']);
  at('2026-10-10T09:30');
  on(kim);
  at('2026-10-12T10:00');
  off(ben);
  at('2026-10-12T11:00');
  del();
  at('2026-10-12T12:00');
  back(kim);
  at('2026-10-12T13:00');
  on(kim);
  assert.deepEqual(await lines(), [
    '12 Oct 2026, 10:00 UTC by Ben, published again 13:00 UTC by Kim',
    'Deleted 9 Oct 2026, 14:00 UTC in the admin, published again 10 Oct 2026, 09:30 UTC by Kim',
  ]);
});

test('brought back and deleted again before anybody publishes it, it was off once', async (t) => {
  const { at, kim, on, del, back, lines } = await paper(t);
  at('2026-10-09T14:00');
  del();
  at('2026-10-09T15:00');
  back(kim);
  at('2026-10-09T16:00');
  del();
  at('2026-10-09T17:00');
  back(kim);
  assert.deepEqual(await lines(), ['Deleted 9 Oct 2026, 14:00 UTC in the admin, still unpublished']);
  at('2026-10-09T18:00');
  on(kim);
  at('2026-10-10T09:00');
  del();
  at('2026-10-10T10:00');
  back(kim);
  assert.deepEqual(await lines(), [
    'Deleted 10 Oct 2026, 09:00 UTC in the admin, still unpublished',
    'Deleted 9 Oct 2026, 14:00 UTC in the admin, published again 18:00 UTC by Kim',
  ]);
});

test('brought back when publishing is off by then, it is on the site at once', async (t) => {
  const { store, at, ben, kim, off, del, back, lines } = await paper(t);
  at('2026-10-09T14:00');
  off(ben);
  del();
  const type = store.getType('article')!;
  assert.ok(changeType(store, 'article', { version: type.version, label: 'Article', fields: [{ ...fields[0]!, from: 'title' }], publishing: false }).ok);
  at('2026-10-09T15:00');
  back(kim);
  assert.deepEqual(await lines(), ['9 Oct 2026, 14:00 UTC by Ben, published again 15:00 UTC by Kim']);
});

test('it goes when nothing is left of the entry, and not before', async (t) => {
  const { store, path, story, at, ben, kim, off, on, del } = await paper(t);
  const left = () => {
    const file = new DatabaseSync(path, { readOnly: true });
    const { n } = file.prepare('SELECT count(*) AS n FROM taken_off').get() as { n: number };
    file.close();
    return n;
  };
  off(ben);
  on(ben);
  del();
  assert.equal(left(), 1, 'it can still be brought back');
  store.removeDeleted('article', story.id);
  assert.equal(left(), 0);

  // The same after its 30 days.
  const again = store.createEntry('article', { title: 'Calm' });
  assert.ok(unpublish(store, 'article', again.id, kim).ok);
  assert.ok(store.deleteEntry('article', again.id, 1).ok);
  at('2026-11-07T06:00');
  store.sweep();
  assert.equal(left(), 1);
  at('2026-11-09T06:00');
  store.sweep();
  assert.equal(left(), 0);
});

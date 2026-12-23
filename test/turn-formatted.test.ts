// Long text turned into formatted text where it is (#212): the change itself. Its page comes after.

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { markOf } from '../src/marks.ts';
import { valuesOf } from '../src/admin-entries.ts';
import { deleteEntry, restoreEntry } from '../src/entries.ts';
import { addWaiting, bringBack, publish, saveWaiting, throwAway } from '../src/publishing.ts';
import { plainAsRich, wordsOfRich } from '../src/rich-text.ts';
import type { Store, Writer } from '../src/store.ts';
import { createType, turnFormatted } from '../src/types.ts';
import { world } from './world.ts';

const STARS = '* 2*3 = 6 [sic]\n\n# not a heading';
const TURNED = '\\* 2\\*3 = 6 \\[sic\\]\n\n\\# not a heading';
const ANA: Writer = { token: 'website', made: '2026-12-01T00:00:00.000Z' };

async function paper(t: TestContext) {
  const kit = await world(t);
  const { store } = kit;
  const fields = [
    { label: 'Title', kind: 'text', required: true },
    { label: 'Body', kind: 'long_text', required: false },
    { label: 'Aside', kind: 'long_text', required: false, key: 'constructor' },
  ];
  assert.ok(createType(store, { label: 'Story', fields, publishing: true }).ok);
  assert.ok(createType(store, { label: 'Other', fields }).ok);
  return { ...kit, turn: () => turnFormatted(store, 'story', 'body', store.getType('story')!.version) };
}

// Saves a text into Body without publishing it, as the form does.
function wait(store: Store, id: string, body: string): number {
  const type = store.getType('story')!;
  const entry = store.getEntry('story', id)!;
  const shown = valuesOf(type, { ...entry, data: { ...entry.data, ...store.getWaiting('story', id)?.data } });
  const live = markOf(valuesOf(type, entry).get('body') ?? '');
  const box = { key: 'body', text: body, value: body, opened: markOf(shown.get('body') ?? ''), live };
  const kept = saveWaiting(store, 'story', id, [box], (one) => valuesOf(type, one));
  assert.ok(kept.ok && kept.waiting);
  return kept.waiting.version;
}

test('every word stays as it was written, and only what changes gets a new version', async (t) => {
  const { store, turn } = await paper(t);
  const plain = store.createEntry('story', { title: 'A * b', body: 'No marks.\nTwo lines.', constructor: STARS }, undefined, ANA);
  const starred = store.createEntry('story', { title: 'Sums', body: STARS }, undefined, ANA);
  const empty = store.createEntry('story', { title: 'Nothing' });
  const other = store.createEntry('other', { title: 'Another type', body: STARS });
  const before = store.listEntries('story', { limit: 10 }).entries.map((entry) => entry.id);

  const result = turn();
  assert.ok(result.ok);
  assert.equal(result.type.fields.find((field) => field.key === 'body')!.kind, 'rich_text');
  assert.deepEqual(store.getEntry('story', plain.id), plain);
  assert.deepEqual(store.getEntry('story', starred.id), { ...starred, version: 2, data: { title: 'Sums', body: TURNED } });
  assert.equal(wordsOfRich(TURNED), STARS);
  assert.deepEqual(store.getEntry('story', empty.id), empty);
  assert.deepEqual(store.getEntry('other', other.id), other);
  assert.deepEqual(store.listEntries('story', { limit: 10 }).entries.map((entry) => entry.id), before);
  // Nobody saved anything.
  assert.deepEqual(store.listSaves('story', starred.id), []);
  assert.deepEqual(store.updateEntry('story', starred.id, 1, { title: 'Old' }), { ok: false, reason: 'stale', currentVersion: 2 });
});

test('earlier saves and deleted entries are turned too', async (t) => {
  const { store, turn } = await paper(t);
  const { id } = store.createEntry('story', { title: 'One', body: STARS });
  store.updateEntry('story', id, 1, { title: 'One', body: 'Now without.' });
  const gone = store.createEntry('story', { title: 'Two', body: STARS });
  assert.ok(deleteEntry(store, 'story', gone.id, 1, 'every').ok);

  assert.ok(turn().ok);
  assert.deepEqual(store.listSaves('story', id).map((save) => [save.version, save.data.body]), [[1, TURNED]]);
  assert.ok(restoreEntry(store, 'story', gone.id, 1, {}).ok);
  assert.equal(store.getEntry('story', gone.id)!.data.body, TURNED);
});

test("what's waiting is turned, and still publishes without a question", async (t) => {
  const { store, turn } = await paper(t);
  const { id } = store.createEntry('story', { title: 'One', body: STARS });
  const version = wait(store, id, `${STARS}!`);
  const fresh = addWaiting(store, 'story', { title: 'New', body: STARS });
  const thrown = store.createEntry('story', { title: 'Two', body: '*' });
  const away = wait(store, thrown.id, '**');
  assert.ok(throwAway(store, 'story', thrown.id, away).ok);
  const deleted = store.createEntry('story', { title: 'Three', body: '*' });
  wait(store, deleted.id, '***');
  assert.ok(deleteEntry(store, 'story', deleted.id, 1, 'every').ok);

  assert.ok(turn().ok);
  assert.ok(publish(store, 'story', id, { waiting: version, entry: 2 }).ok);
  assert.equal(store.getEntry('story', id)!.data.body, `${TURNED}!`);

  assert.ok(fresh.ok && publish(store, 'story', fresh.id, { waiting: fresh.waiting!.version }).ok);
  assert.equal(store.getEntry('story', fresh.id)!.data.body, TURNED);

  const back = bringBack(store, 'story', away);
  assert.ok(back.ok && publish(store, 'story', thrown.id, { waiting: back.waiting!.version, entry: 2 }).ok);
  assert.equal(store.getEntry('story', thrown.id)!.data.body, '\\*\\*');

  assert.ok(restoreEntry(store, 'story', deleted.id, 1, {}).ok);
  const seen = { waiting: store.getWaiting('story', deleted.id)!.version, entry: 2 };
  assert.ok(publish(store, 'story', deleted.id, seen).ok);
  assert.equal(store.getEntry('story', deleted.id)!.data.body, '\\*\\*\\*');
});

test('a question that was there before the turn is still asked after it', async (t) => {
  const { store, turn } = await paper(t);
  // The waiting change was made when `\*` was out, and somebody published `*` since. Turned, that's `\*` too.
  const { id } = store.createEntry('story', { title: 'One', body: '\\*' });
  const version = wait(store, id, 'Mine');
  store.updateEntry('story', id, 1, { title: 'One', body: '*' });
  assert.ok(turn().ok);
  assert.deepEqual(publish(store, 'story', id, { waiting: version, entry: 3 }), { ok: false, reason: 'clash', keys: ['body'] });
});

test("a change that's none once it's turned isn't waiting any more", async (t) => {
  const { store, turn } = await paper(t);
  const { id } = store.createEntry('story', { title: 'One', body: 'a\n\n\nb' });
  wait(store, id, 'a\n\nb');
  assert.ok(turn().ok);
  assert.equal(store.getEntry('story', id)!.data.body, 'a\n\nb');
  assert.equal(store.getWaiting('story', id), undefined);
});

test('a new entry that was never published is turned, a deleted one too', async (t) => {
  const { store, turn } = await paper(t);
  const [there, gone] = ['There', 'Gone'].map((title) => {
    const kept = addWaiting(store, 'story', { title, body: STARS });
    assert.ok(kept.ok && kept.waiting);
    return { id: kept.id, version: kept.waiting.version };
  });
  assert.ok(store.deleteNewEntry('story', gone!.id, gone!.version).ok);

  assert.ok(turn().ok);
  assert.equal(store.getNewEntry('story', there!.id)!.data.body, TURNED);
  assert.equal(store.getDeleted('story', gone!.id)!.entry.data.body, TURNED);
  assert.ok(store.bringBackNewEntry('story', gone!.id, gone!.version));
  assert.ok(publish(store, 'story', gone!.id, { waiting: store.getWaiting('story', gone!.id)!.version }).ok);
  assert.equal(store.getEntry('story', gone!.id)!.data.body, TURNED);
});

test("what can't be turned is refused, and nothing is written", async (t) => {
  const { store, turn } = await paper(t);
  const { id } = store.createEntry('story', { title: '*', body: '*' });
  const refused = (field: string, version = 1): string => {
    const result = turnFormatted(store, 'story', field, version);
    return result.ok ? 'turned' : result.message;
  };
  assert.equal(refused('title'), '"Title" is a text field. Only long text can be turned into formatted text.');
  assert.equal(refused('nope'), 'There\'s no field "nope" on this type.');
  assert.equal(refused('body', 7), '"Story" changed since you opened this page, so nothing was turned into formatted text.');
  assert.equal(store.getEntry('story', id)!.version, 1);
  assert.ok(turn().ok);
  assert.equal(refused('body', 2), '"Body" is a formatted text field. Only long text can be turned into formatted text.');
  assert.equal(store.getEntry('story', id)!.data.body, plainAsRich('*'));
});

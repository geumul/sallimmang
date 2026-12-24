// Moving everything that uses one entry to another (#278). No pages yet.

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { createEntry, deleteEntry, updateEntry } from '../src/entries.ts';
import { markOf } from '../src/marks.ts';
import { MOVE_LOT, moveUses, usersOf } from '../src/move.ts';
import { addWaiting, publish, saveWaiting, throwAway } from '../src/publishing.ts';
import type { Data, Entry, Store, Writer } from '../src/store.ts';
import { changeType, createType, type FieldChange } from '../src/types.ts';
import { world } from './world.ts';

const ANA: Writer = { token: 'ana', made: '2026-01-01T00:00:00.000Z' };
const ref = (label: string, target: string): FieldChange => ({ label, kind: 'reference', required: false, target });
const title: FieldChange = { label: 'Title', kind: 'text', required: true };

// What the form would show, near enough for the marks.
const shownOf = (entry: Entry) => new Map(['title', 'writer', 'editor'].map((key) => [key, String(entry.data[key] ?? '')]));

async function paper(t: TestContext) {
  const kit = await world(t);
  const { store } = kit;
  assert.ok(createType(store, { label: 'Writer', fields: [{ label: 'Name', kind: 'text', required: true }] }).ok);
  assert.ok(createType(store, { label: 'Story', publishing: true, fields: [title, ref('Writer', 'writer'), ref('Editor', 'writer'), ref('Photos', 'writer')] }).ok);
  const writer = (name: string) => kit.add('writer', { name });
  const story = (data: Data) => kit.add('story', data);
  // "Save, don't publish" on a story that's out, with these boxes changed.
  const later = (id: string, typed: Record<string, string>, by: Writer | null = null) => {
    const was = store.getWaiting('story', id);
    const entry = store.getEntry('story', id)!;
    const shown = shownOf({ ...entry, data: { ...entry.data, ...was?.data } });
    const boxes = Object.entries(typed).map(([key, text]) => ({ key, text, value: text, opened: markOf(shown.get(key)!) }));
    const done = saveWaiting(store, 'story', id, boxes, shownOf, by);
    assert.ok(done.ok, JSON.stringify(done));
  };
  const draft = (data: Data) => {
    const done = addWaiting(store, 'story', data);
    assert.ok(done.ok, JSON.stringify(done));
    return done.id;
  };
  const out = (id: string) => {
    const waiting = store.getWaiting('story', id)!;
    return publish(store, 'story', id, { waiting: waiting.version, entry: store.getEntry('story', id)?.version });
  };
  const data = (id: string) => store.getEntry('story', id)!.data;
  const waits = (id: string) => store.getWaiting('story', id)?.data;
  const move = (from: Entry, to: Entry, by: Writer | null = null) => moveUses(store, 'writer', from.id, to.id, by);
  return { ...kit, writer, story, later, draft, out, data, waits, move };
}

const free = (store: Store, writer: Entry) => deleteEntry(store, 'writer', writer.id, writer.version, 'every', 'admin', true);

test('everything that uses one moves to the other, and the old one can be deleted', async (t) => {
  const { store, writer, story, later, draft, data, waits, move } = await paper(t);
  const [old, kim, other] = [writer('Kim Lee'), writer('Kim Lee'), writer('Bo')];
  const both = story({ title: 'Both', writer: old.id, editor: old.id, photos: old.id });
  const changing = story({ title: 'Changing', writer: other.id });
  later(changing.id, { writer: old.id });
  const retitled = story({ title: 'Retitled', writer: old.id });
  later(retitled.id, { title: 'A new title' });
  const leaving = story({ title: 'Leaving', writer: old.id });
  later(leaving.id, { writer: other.id });
  const already = story({ title: 'Already', writer: old.id });
  later(already.id, { writer: kim.id });
  const unwritten = draft({ title: 'Draft', writer: old.id });
  const elsewhere = story({ title: 'Elsewhere', writer: other.id });
  // "Photos" is removed, and what it holds still keeps the old one from being deleted.
  const type = store.getType('story')!;
  const fields = type.fields.filter((f) => f.key !== 'photos').map((f) => ({ from: f.key, label: f.label, kind: f.kind, required: f.required, ...(f.target && { target: f.target }) }));
  assert.ok(changeType(store, 'story', { version: type.version, label: type.label, fields }).ok);

  assert.equal(usersOf(store, old.id, kim.id).length, 6);
  assert.deepEqual(await move(old, kim), { ok: true, moved: 6 });

  assert.deepEqual(data(both.id), { title: 'Both', writer: kim.id, editor: kim.id, photos: kim.id });
  assert.equal(store.getEntry('story', both.id)!.version, both.version + 1, 'saved once, through three fields');
  assert.deepEqual([data(changing.id).writer, waits(changing.id)], [other.id, { writer: kim.id }]);
  assert.deepEqual([data(retitled.id).writer, data(retitled.id).title, waits(retitled.id)], [kim.id, 'Retitled', { title: 'A new title' }]);
  assert.deepEqual([data(leaving.id).writer, waits(leaving.id)], [kim.id, { writer: other.id }]);
  assert.deepEqual([data(already.id).writer, waits(already.id)], [kim.id, undefined], 'what waited is what is out');
  assert.deepEqual([store.getEntry('story', unwritten), waits(unwritten)!.writer], [undefined, kim.id]);
  assert.equal(store.getEntry('story', elsewhere.id)!.version, elsewhere.version);
  assert.deepEqual(usersOf(store, old.id, kim.id), []);
  assert.deepEqual(free(store, old), { ok: true });
});

test('the move is in the earlier saves, waiting boxes keep their name and time, and what was thrown or deleted stays', async (t) => {
  const { store, writer, story, later, data, waits, move, out, del } = await paper(t);
  const [old, kim] = [writer('Kim Lee'), writer('Kim Lee')];
  const one = story({ title: 'One', writer: old.id });
  const two = story({ title: 'Two' });
  later(two.id, { writer: old.id }, ANA);
  const thrown = story({ title: 'Thrown' });
  later(thrown.id, { writer: old.id });
  assert.ok(throwAway(store, 'story', thrown.id, store.getWaiting('story', thrown.id)!.version).ok);
  const gone = story({ title: 'Gone', writer: old.id });
  del(gone);
  const box = store.getWaiting('story', two.id)!;

  assert.deepEqual(await move(old, kim, 'admin'), { ok: true, moved: 2 });

  assert.deepEqual(store.listSaves('story', one.id).map((save) => [save.data.writer, save.by]), [[old.id, null]]);
  assert.equal(store.savedBy('story', one.id), 'admin');
  const after = store.getWaiting('story', two.id)!;
  assert.deepEqual([after.was.writer!.by, after.was.writer!.at, after.at], [ANA, box.was.writer!.at, box.at]);
  assert.notEqual(after.version, box.version, 'a page from before the move can not publish what it did not show');
  assert.equal(store.getDeleted('story', gone.id)!.entry.data.writer, old.id);
  assert.equal(store.listThrown('story', thrown.id)[0]!.data.writer, old.id);
  assert.equal(data(thrown.id).writer, undefined);
  assert.equal(waits(one.id), undefined);
  assert.ok(out(two.id).ok);
  assert.equal(data(two.id).writer, kim.id);
});

test('publishing afterwards asks about what a person changed, and nothing else', async (t) => {
  const { store, writer, story, later, out, move, data } = await paper(t);
  const [old, kim, bo] = [writer('Kim Lee'), writer('Kim Lee'), writer('Bo')];
  // Published has the old one, and a box waits with a third.
  const quiet = story({ title: 'Quiet', writer: old.id });
  later(quiet.id, { writer: bo.id });
  // Somebody published another one under a waiting box, before the move.
  const asked = story({ title: 'Asked', writer: kim.id });
  later(asked.id, { writer: bo.id });
  assert.ok(updateEntry(store, 'story', asked.id, asked.version, { writer: old.id }).ok);

  assert.deepEqual(await move(old, kim), { ok: true, moved: 2 });

  assert.ok(out(quiet.id).ok);
  assert.equal(data(quiet.id).writer, bo.id);
  // It was the new one when the box was changed, and is again, but somebody changed it in between.
  assert.deepEqual(out(asked.id), { ok: false, reason: 'clash', keys: ['writer'] });
});

test('the new one that uses the old one is left as it is, and still keeps it', async (t) => {
  const { store, add } = await paper(t);
  assert.ok(createType(store, { label: 'Topic', fields: [title] }).ok);
  const type = store.getType('topic')!;
  const fields = [{ from: 'title', ...title }, ref('Under', 'topic')];
  assert.ok(changeType(store, 'topic', { version: type.version, label: 'Topic', fields }).ok);
  const old = add('topic', { title: 'Boats' });
  const next = add('topic', { title: 'Ships', under: old.id });
  const child = add('topic', { title: 'Ferries', under: old.id });

  assert.deepEqual(await moveUses(store, 'topic', old.id, next.id), { ok: true, moved: 1 });

  assert.equal(store.getEntry('topic', child.id)!.data.under, next.id);
  assert.equal(store.getEntry('topic', next.id)!.data.under, old.id);
});

test('nothing moves to itself, to one that is not there, or from one that is not there', async (t) => {
  const { store, writer, story, del, move, data } = await paper(t);
  const [old, kim] = [writer('Kim Lee'), writer('Kim Lee')];
  const one = story({ title: 'One', writer: old.id });
  assert.deepEqual(await move(old, old), { ok: false, reason: 'same', moved: 0 });
  del(kim);
  assert.deepEqual(await move(old, kim), { ok: false, reason: 'gone', moved: 0 });
  assert.deepEqual(await move(kim, old), { ok: false, reason: 'gone', moved: 0 });
  assert.equal(data(one.id).writer, old.id);
});

test('many move in lots, the others get a turn between them, and each is read as it is by then', async (t) => {
  const { store, writer, story, move, data, del } = await paper(t);
  const [old, kim, bo] = [writer('Kim Lee'), writer('Kim Lee'), writer('Bo')];
  const all = store.transaction(() => Array.from({ length: MOVE_LOT * 2 + 1 }, (_, i) => story({ title: `S${i}`, writer: old.id })));
  const moving = move(old, kim);
  // The first lot is in, and nothing else.
  assert.equal(all.filter((one) => data(one.id).writer === kim.id).length, MOVE_LOT);
  const [changed, deleted] = [all[MOVE_LOT]!, all[MOVE_LOT + 1]!];
  assert.ok(updateEntry(store, 'story', changed.id, changed.version, { writer: bo.id, title: 'Changed' }).ok);
  del(deleted);
  const made = createEntry(store, 'story', { title: 'Late', writer: old.id });
  assert.ok(made.ok);

  assert.deepEqual(await moving, { ok: true, moved: MOVE_LOT * 2 - 1 });

  assert.deepEqual(data(changed.id), { writer: bo.id, title: 'Changed' });
  assert.equal(store.getDeleted('story', deleted.id)!.entry.data.writer, old.id);
  // What came to use it on the way is for another go.
  assert.deepEqual(usersOf(store, old.id, kim.id), [{ type: 'story', id: made.entry.id }]);
  assert.deepEqual(await move(old, kim), { ok: true, moved: 1 });
});

test('the new one deleted on the way stops it', async (t) => {
  const { store, writer, story, move, data, del } = await paper(t);
  const [old, kim] = [writer('Kim Lee'), writer('Kim Lee')];
  const all = store.transaction(() => Array.from({ length: MOVE_LOT + 1 }, (_, i) => story({ title: `S${i}`, writer: old.id })));
  const moving = move(old, kim);
  // Only once nothing uses it: the ones that moved go first.
  store.transaction(() => all.slice(0, MOVE_LOT).forEach((one) => del(store.getEntry('story', one.id)!)));
  del(kim);

  assert.deepEqual(await moving, { ok: false, reason: 'gone', moved: MOVE_LOT });
  assert.equal(data(all[MOVE_LOT]!.id).writer, old.id);
});

test('a form left open during the move saves without bringing the old one back', async (t) => {
  const { store, add, send, move, writer } = await paper(t);
  assert.ok(createType(store, { label: 'Note', fields: [title, ref('Writer', 'writer')] }).ok);
  const [old, kim] = [writer('Kim Lee'), writer('Kim Lee')];
  const note = add('note', { title: 'Before', writer: old.id });
  const url = `/admin/types/note/entries/${note.id}`;
  const page = (await send('GET', url)).page;
  const form = /<form method="post"[^>]*class="sheet"[\s\S]*?<\/form>/.exec(page)![0];
  const sent: Record<string, string> = {};
  for (const [tag] of form.matchAll(/<input[^>]*>/g)) sent[/ name="([^"]*)"/.exec(tag)![1]!] = / value="([^"]*)"/.exec(tag)?.[1] ?? '';
  for (const [, name, options] of form.matchAll(/<select[^>]* name="([^"]*)"[^>]*>([\s\S]*?)<\/select>/g)) sent[name!] = /<option value="([^"]*)" selected/.exec(options!)![1]!;
  assert.equal(sent.f_writer, old.id);

  await move(old, kim);

  assert.equal((await send('POST', url, { ...sent, f_title: 'After' })).status, 303);
  assert.deepEqual(store.getEntry('note', note.id)!.data, { title: 'After', writer: kim.id });
});

test('a stop is noticed between lots, not in the middle of one', async (t) => {
  const { store, writer, story, move } = await paper(t);
  const [old, kim] = [writer('Kim Lee'), writer('Kim Lee')];
  for (let i = 0; i < MOVE_LOT + 5; i++) story({ title: `Story ${i}`, writer: old.id });
  let asked = 0;
  const stopped = await moveUses(store, 'writer', old.id, kim.id, null, () => ++asked > 1);
  assert.deepEqual(stopped, { ok: false, reason: 'stopped', moved: MOVE_LOT });
  assert.equal(usersOf(store, old.id, kim.id).length, 5);
  // Pressing again does the rest.
  assert.deepEqual(await move(old, kim), { ok: true, moved: 5 });
  assert.deepEqual(usersOf(store, old.id, kim.id), []);
});

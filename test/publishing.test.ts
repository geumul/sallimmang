// Saving without publishing, and publishing (#160, #199). There's no screen yet, so `open` below does what the form will:
// sends back every box with the mark of what it showed, and the mark of what the page said apps get.

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { sentBoxes, valuesOf } from '../src/admin-entries.ts';
import { restoreEntry, updateEntry } from '../src/entries.ts';
import { entriesAsCsv } from '../src/export-csv.ts';
import { markOf } from '../src/marks.ts';
import { addWaiting, bringBack, publish, saveWaiting, throwAway, type Kept } from '../src/publishing.ts';
import { searchEntries } from '../src/search.ts';
import type { Data, Entry, Store, Writer } from '../src/store.ts';
import { issueToken } from '../src/tokens.ts';
import { readTypeFile, loadTypes, tryTypes, writeTypeFile } from '../src/type-file.ts';
import { changeType, createType, purgeField, type FieldChange } from '../src/types.ts';
import { world } from './world.ts';

type Answers = Record<string, 'yours' | 'theirs'>;

const DAY = 24 * 60 * 60 * 1000;
const picture = (bytes: string) => ({ mime: 'image/jpeg', width: 4, height: 3, bytes: Buffer.from(bytes) });

async function shop(t: TestContext) {
  const kit = await world(t);
  const { store } = kit;
  const fields: FieldChange[] = [
    { label: 'Name', kind: 'text', required: true },
    { label: 'Price', kind: 'number', required: false },
    { label: 'Goes with', kind: 'reference', required: false, target: 'dish', key: 'with' },
    { label: 'Photo', kind: 'picture', required: false },
    { label: 'Note', kind: 'text', required: false, key: 'constructor' },
  ];
  assert.ok(createType(store, { label: 'Dish', fields, publishing: true }).ok);
  return { ...kit, ...forms(store) };
}

function forms(store: Store) {
  const type = () => store.getType('dish')!;
  // The form as it's opened. What comes back sends it, with something typed.
  const open = (id: string) => {
    const entry = store.getEntry('dish', id);
    const waiting = store.getWaiting('dish', id);
    const page: Entry = entry ?? { id, type: 'dish', version: 0, data: {}, createdAt: '', updatedAt: '' };
    const shown = valuesOf(type(), { ...page, data: { ...entry?.data, ...waiting?.data } });
    const published = valuesOf(type(), { ...page, data: entry?.data ?? {} });
    // `answers` are the radios under a box that Publish was refused over, which the page shows with what apps get.
    return (typed: Record<string, string> = {}, by: Writer | null = null, answers: Answers = {}): Kept => {
      const sent = new URLSearchParams();
      for (const [key, text] of shown) {
        sent.set(`m_${key}`, markOf(text));
        // `hasOwn`, because one of the fields is `constructor`.
        const value = Object.hasOwn(typed, key) ? typed[key]! : undefined;
        if (key !== 'photo') sent.set(`f_${key}`, value ?? text);
        else {
          // A picture is two boxes: which one, and what's on it.
          const box = text === '' ? { id: '', description: '' } : (JSON.parse(text) as { id: string; description: string });
          sent.set('f_photo', value ?? box.id);
          sent.set('d_photo', value === undefined ? box.description : 'Dal');
        }
      }
      const boxes = sentBoxes(type(), sent).map((box) => {
        const live = markOf(published.get(box.key) ?? '');
        const pick = Object.hasOwn(answers, box.key) ? answers[box.key] : undefined;
        return { ...box, ...(pick ? { pick, shown: live } : {}) };
      });
      return saveWaiting(store, 'dish', id, boxes, (of) => valuesOf(type(), of), by);
    };
  };
  const save = (id: string, typed: Record<string, string>, by: Writer | null = null, answers: Answers = {}) => {
    const done = open(id)(typed, by, answers);
    assert.ok(done.ok, JSON.stringify(done));
    return done;
  };
  // Publish, pressed on a page that shows everything as it is now.
  const out = (id: string): Kept =>
    publish(store, 'dish', id, { waiting: store.getWaiting('dish', id)?.version ?? 0, entry: store.getEntry('dish', id)?.version });
  const script = (id: string, data: Data) => {
    const done = updateEntry(store, 'dish', id, store.getEntry('dish', id)!.version, data);
    assert.ok(done.ok, JSON.stringify(done));
  };
  const added = (data: Data, id?: string) => {
    const done = addWaiting(store, 'dish', data, id);
    assert.ok(done.ok, JSON.stringify(done));
    return done.id;
  };
  return { open, save, out, script, added };
}

test('a price saved and not published: the API, the list, the CSV and references still say the old one, and a search finds both', async (t) => {
  const { store, app, add, save, out } = await shop(t);
  const dal = add('dish', { name: 'Dal', price: 12 });
  const rice = add('dish', { name: 'Rice' });
  save(dal.id, { price: '15', with: rice.id, constructor: 'smoky' });
  const found = async (word: string) => (await searchEntries(store, store.getType('dish')!, [word], { limit: 5 }))!.entries.length;
  const csv = async () => {
    const file = entriesAsCsv(store, store.getType('dish')!, 'https://example.test');
    assert.ok(file.ok);
    let text = '';
    for await (const piece of file.pieces) text += piece;
    return text;
  };
  // Whoever wrote it looks for it by that (#236).
  assert.equal(await found('smoky'), 1);
  assert.doesNotMatch(await csv(), /smoky|15/);
  const { secret } = issueToken(store, { name: 'site', access: 'read', types: 'every' });
  const read = async (path: string) => (await app.inject({ url: `/api${path}`, headers: { authorization: `Bearer ${secret}` } })).json();
  assert.deepEqual((await read(`/types/dish/entries/${dal.id}`)).data.price, 12);
  assert.equal((await read('/types/dish/entries?data.price=15')).entries.length, 0);
  assert.deepEqual(store.getEntry('dish', dal.id), dal);
  // It holds what it points at all the same (#276).
  assert.deepEqual(store.referrers(rice.id), [{ type: 'dish', field: 'with', id: dal.id, waiting: 'changed' }]);
  assert.deepEqual(store.getWaiting('dish', dal.id)!.data, { price: 15, with: rice.id, constructor: 'smoky' });

  assert.deepEqual(out(dal.id), { ok: true, id: dal.id });
  assert.equal((await read(`/types/dish/entries/${dal.id}`)).data.price, 15);
  assert.equal(store.referrers(rice.id).length, 1);
  assert.equal(store.getWaiting('dish', dal.id), undefined);
  assert.equal(store.listSaves('dish', dal.id)[0]!.data.price, 12);
  assert.equal(await found('smoky'), 1);
  assert.match(await csv(), /15.*smoky/);
});

test('what a script changed meanwhile: another box, both are in; the same box, refused and nothing written', async (t) => {
  const { store, add, save, out, script } = await shop(t);
  const dal = add('dish', { name: 'Dal', price: 12 });
  save(dal.id, { price: '15' });
  script(dal.id, { name: 'Tarka dal' });
  assert.ok(out(dal.id).ok);
  assert.deepEqual(store.getEntry('dish', dal.id)!.data, { name: 'Tarka dal', price: 15 });

  save(dal.id, { price: '16', constructor: 'hot' });
  script(dal.id, { price: 13 });
  const before = [store.getEntry('dish', dal.id), store.getWaiting('dish', dal.id)];
  assert.deepEqual(out(dal.id), { ok: false, reason: 'clash', keys: ['price'] });
  assert.deepEqual([store.getEntry('dish', dal.id), store.getWaiting('dish', dal.id)], before);
  // Saving past it is no answer, even with "Apps still get 13." on the screen.
  save(dal.id, {});
  assert.deepEqual(out(dal.id), { ok: false, reason: 'clash', keys: ['price'] });
  // Picked, the 16 goes over the 13.
  save(dal.id, {}, null, { price: 'yours' });
  assert.ok(out(dal.id).ok);
  assert.equal(store.getEntry('dish', dal.id)!.data.price, 16);
});

test('somebody else saving past a clash does not settle it, and each box says who changed it', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-24T10:00:00Z') });
  const { store, path, add, save, out, script } = await shop(t);
  const [ana, ben] = ['Ana', 'Ben'].map((name) => {
    const { id } = store.addPerson({ name, folded: name.toLowerCase(), kind: 'editor' })!;
    return { person: id, name };
  });
  const dal = add('dish', { name: 'Dal', price: 12 });
  save(dal.id, { price: '15' }, ana);
  script(dal.id, { price: 13 });
  t.mock.timers.tick(DAY);
  save(dal.id, { name: 'Daal' }, ben);
  assert.deepEqual(out(dal.id), { ok: false, reason: 'clash', keys: ['price'] });
  const boxes = () => {
    const { was } = store.getWaiting('dish', dal.id)!;
    return Object.fromEntries(Object.entries(was).map(([key, box]) => [key, [box.by, box.at]]));
  };
  assert.deepEqual(boxes(), { price: [ana, '2026-12-24T10:00:00.000Z'], name: [ben, '2026-12-25T10:00:00.000Z'] });
  // Ben picks the waiting one: it's still Ana's price.
  save(dal.id, {}, ben, { price: 'yours' });
  assert.deepEqual(boxes().price, [ana, '2026-12-24T10:00:00.000Z']);
  // By id, so a new name is new here too.
  store.renamePerson(ana!.person, 'Anabel', 'anabel');
  assert.deepEqual(boxes().price![0], { person: ana!.person, name: 'Anabel' });
  // Changed by Ben now, and then it's Ben's.
  t.mock.timers.tick(DAY);
  save(dal.id, { price: '17' }, ben);
  assert.deepEqual(boxes().price, [ben, '2026-12-26T10:00:00.000Z']);
  assert.ok(out(dal.id).ok);
  assert.deepEqual(store.getEntry('dish', dal.id)!.data, { name: 'Daal', price: 17 });
  assert.equal(readFileSync(path, 'latin1').includes('"name":"Ana"'), false);
});

test('picking what apps get, and an answer about a price that has moved again', async (t) => {
  const { store, add, save, open, out, script } = await shop(t);
  const dal = add('dish', { name: 'Dal', price: 12 });
  save(dal.id, { price: '15', name: 'Daal' });
  script(dal.id, { price: 13 });
  const old = open(dal.id);
  script(dal.id, { price: 14 });
  // The screen said 13, so neither answer is about the 14.
  for (const pick of ['yours', 'theirs'] as const) {
    assert.ok(old({}, null, { price: pick }).ok);
    assert.deepEqual(store.getWaiting('dish', dal.id)!.data, { name: 'Daal', price: 15 });
    assert.deepEqual(out(dal.id), { ok: false, reason: 'clash', keys: ['price'] });
  }
  // Nor does one from a page opened before the other editor changed the waiting price, and it's not dropped without a word.
  const before = open(dal.id);
  save(dal.id, { price: '16' });
  assert.deepEqual(before({}, null, { price: 'theirs' }), { ok: false, reason: 'clash', keys: ['price'] });
  assert.deepEqual(store.getWaiting('dish', dal.id)!.data, { name: 'Daal', price: 16 });

  const page = open(dal.id);
  assert.ok(page({}, null, { price: 'theirs' }).ok);
  assert.ok(page({}, null, { price: 'theirs' }).ok, 'pressed twice');
  assert.deepEqual(store.getWaiting('dish', dal.id)!.data, { name: 'Daal' });
  assert.ok(out(dal.id).ok);
  assert.deepEqual(store.getEntry('dish', dal.id)!.data, { name: 'Daal', price: 14 });
});

test('a page from before the script wrote does not say its price was seen', async (t) => {
  const { store, add, save, open, out, script } = await shop(t);
  const dal = add('dish', { name: 'Dal', price: 12 });
  save(dal.id, { price: '15' });
  const old = open(dal.id);
  script(dal.id, { price: 13 });
  assert.ok(old({ name: 'Daal' }).ok);
  assert.deepEqual(out(dal.id), { ok: false, reason: 'clash', keys: ['price'] });
  assert.equal(store.getEntry('dish', dal.id)!.data.price, 13);
  // Nor does typing a new price on one.
  const older = open(dal.id);
  script(dal.id, { price: 14 });
  assert.ok(older({ price: '16' }).ok);
  assert.deepEqual(out(dal.id), { ok: false, reason: 'clash', keys: ['price'] });
});

test('typing on in a box after apps got a fix there is no answer: Publish asks, and the fix stays until somebody picks', async (t) => {
  const { store, add, save, out, script } = await shop(t);
  const dal = add('dish', { name: 'Dal, £45', price: 12 });
  save(dal.id, { name: 'Dal, £45, rewritten TK' });
  script(dal.id, { name: 'Dal, £4.50' });
  // Opened after the fix, with what apps get on the page. Under a long text that's folded shut.
  save(dal.id, { name: 'Dal, £45, rewritten' });
  assert.deepEqual(out(dal.id), { ok: false, reason: 'clash', keys: ['name'] });
  assert.equal(store.getEntry('dish', dal.id)!.data.name, 'Dal, £4.50');
  // The fix typed in, and yours picked: asked once, not again.
  save(dal.id, { name: 'Dal, £4.50, rewritten' }, null, { name: 'yours' });
  assert.ok(out(dal.id).ok);
  assert.equal(store.getEntry('dish', dal.id)!.data.name, 'Dal, £4.50, rewritten');
});

test('publish is refused on a page that is out of date, the waiting change or the entry', async (t) => {
  const { store, add, save, script } = await shop(t);
  const dal = add('dish', { name: 'Dal', price: 12 });
  save(dal.id, { price: '15' });
  const seen = { waiting: store.getWaiting('dish', dal.id)!.version, entry: 1 };
  save(dal.id, { name: 'Daal' });
  assert.deepEqual(publish(store, 'dish', dal.id, seen), { ok: false, reason: 'stale' });
  seen.waiting = store.getWaiting('dish', dal.id)!.version;
  script(dal.id, { constructor: 'x' });
  assert.deepEqual(publish(store, 'dish', dal.id, seen), { ok: false, reason: 'stale' });
});

test('two editors on one waiting change: their own boxes merge, the same box is refused', async (t) => {
  const { store, add, open, save } = await shop(t);
  const dal = add('dish', { name: 'Dal', price: 12 });
  save(dal.id, { price: '15' });
  const [ana, ben, cat] = [open(dal.id), open(dal.id), open(dal.id)];
  assert.ok(ana({ price: '16' }).ok);
  assert.ok(ben({ name: 'Daal' }).ok);
  assert.deepEqual(store.getWaiting('dish', dal.id)!.data, { price: 16, name: 'Daal' });
  assert.deepEqual(cat({ price: '17', constructor: 'x' }), { ok: false, reason: 'clash', keys: ['price'] });
  assert.equal(Object.hasOwn(store.getWaiting('dish', dal.id)!.data, 'constructor'), false);
});

test('a box put back to what is published waits no more, and a save with nothing new keeps the name and time', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-24T10:00:00Z') });
  const { store, add, save } = await shop(t);
  const dal = add('dish', { name: 'Dal', price: 12 });
  save(dal.id, { price: '12' });
  assert.equal(store.getWaiting('dish', dal.id), undefined);
  save(dal.id, { price: '15', name: 'Daal' });
  const first = store.getWaiting('dish', dal.id)!;
  t.mock.timers.tick(DAY);
  save(dal.id, {}, 'admin');
  assert.deepEqual(store.getWaiting('dish', dal.id), first);
  save(dal.id, { price: '12' });
  assert.deepEqual(store.getWaiting('dish', dal.id)!.data, { name: 'Daal' });
  save(dal.id, { name: 'Dal' });
  assert.equal(store.getWaiting('dish', dal.id), undefined);
});

test('typed back to what is published, it is, whatever line endings a script wrote there', async (t) => {
  const { store, add, save } = await shop(t);
  const dal = add('dish', { name: 'Dal', constructor: 'one\r\ntwo' });
  save(dal.id, { constructor: 'three' });
  save(dal.id, { constructor: 'one\r\ntwo' });
  assert.equal(store.getWaiting('dish', dal.id), undefined);
});

test('a new entry is nowhere apps look until published, needs nothing filled in, and keeps its id', async (t) => {
  const { store, save, out, added, add } = await shop(t);
  const id = added({ price: 9 }, '00000000-0000-4000-8000-000000000001');
  assert.equal(id, '00000000-0000-4000-8000-000000000001');
  assert.equal(added({ price: 9 }, id), id, 'pressed twice');
  assert.equal(store.countEntries('dish'), 0);
  assert.equal(store.getType('dish')!.hasEntries, true, 'the keys are frozen');
  // Publishing it straight away from another page doesn't take its id.
  assert.notEqual(add('dish', { name: 'Other' }).id, id);
  assert.notEqual(store.createEntry('dish', { name: 'Same id' }, id).id, id);

  const refused = out(id);
  assert.equal(!refused.ok && refused.reason, 'invalid');
  assert.match(JSON.stringify(refused), /Name is required/);
  save(id, { name: 'Kheer' });
  assert.deepEqual(out(id), { ok: true, id });
  assert.deepEqual(store.getEntry('dish', id)!.data, { name: 'Kheer', price: 9 });
  assert.equal(store.getWaiting('dish', id), undefined);
});

test('pointing at one that is only waiting is fine to save, and publishing says which to publish first', async (t) => {
  const { out, added } = await shop(t);
  const dal = added({ name: 'Dal' });
  const rice = added({ name: 'Rice', with: dal });
  const refused = out(rice);
  assert.equal(!refused.ok && refused.reason === 'invalid' && refused.message, 'Publish "Dal" first.');
  assert.ok(out(dal).ok);
  assert.ok(out(rice).ok);
});

test('what can\'t be kept at all is refused on save', async (t) => {
  const { add, open } = await shop(t);
  const dal = add('dish', { name: 'Dal' });
  for (const typed of [{ price: 'cheap' }, { with: 'nothing' }] as Record<string, string>[]) {
    const done = open(dal.id)(typed);
    assert.equal(!done.ok && done.reason, 'invalid');
  }
});

test('thrown away, brought back within 30 days: it waits again and was never published', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-24T10:00:00Z') });
  const { store, add, save, script, out } = await shop(t);
  const dal = add('dish', { name: 'Dal', price: 12 });
  save(dal.id, { price: '15' });
  const was = store.getWaiting('dish', dal.id)!;
  assert.deepEqual(throwAway(store, 'dish', dal.id, was.version - 1), { ok: false, reason: 'stale' });
  assert.ok(throwAway(store, 'dish', dal.id, was.version, 'admin').ok);
  assert.equal(store.getWaiting('dish', dal.id), undefined);
  assert.equal(store.listThrown('dish', dal.id)[0]!.thrown!.by, 'admin');

  t.mock.timers.tick(29 * DAY);
  const back = bringBack(store, 'dish', was.version);
  assert.ok(back.ok && back.waiting);
  assert.deepEqual(back.waiting.data, { price: 15 });
  assert.deepEqual(back.waiting.was, was.was, 'each box keeps who changed it, and its mark');
  assert.ok(back.waiting.version > was.version, 'a page from before is stale');
  assert.equal(back.waiting.at, was.at);
  assert.equal(store.getEntry('dish', dal.id)!.data.price, 12);
  assert.deepEqual(bringBack(store, 'dish', was.version), { ok: false, reason: 'nothing-waiting' });

  // With something else waiting by now: put together, unless a box was changed two ways.
  assert.ok(throwAway(store, 'dish', dal.id, back.waiting.version).ok);
  const first = store.listThrown('dish', dal.id)[0]!.version;
  save(dal.id, { price: '16' });
  assert.deepEqual(bringBack(store, 'dish', first), { ok: false, reason: 'clash', keys: ['price'] });
  save(dal.id, { price: '12', name: 'Daal' });
  assert.ok(bringBack(store, 'dish', first).ok);
  assert.deepEqual(store.getWaiting('dish', dal.id)!.data, { name: 'Daal', price: 15 });
  assert.deepEqual(store.listThrown('dish', dal.id), []);

  // A price a script fixed since it was thrown away is not undone by bringing it back.
  assert.ok(throwAway(store, 'dish', dal.id, store.getWaiting('dish', dal.id)!.version).ok);
  script(dal.id, { price: 13 });
  assert.ok(bringBack(store, 'dish', store.listThrown('dish', dal.id)[0]!.version).ok);
  assert.deepEqual(out(dal.id), { ok: false, reason: 'clash', keys: ['price'] });

  // After 30 days it's out of the file.
  assert.ok(throwAway(store, 'dish', dal.id, store.getWaiting('dish', dal.id)!.version).ok);
  const last = store.listThrown('dish', dal.id)[0]!.version;
  t.mock.timers.tick(31 * DAY);
  assert.deepEqual(bringBack(store, 'dish', last), { ok: false, reason: 'nothing-waiting' });
});

test('a new entry thrown away comes back waiting', async (t) => {
  const { store, added } = await shop(t);
  const id = added({ name: 'Kheer' });
  assert.ok(throwAway(store, 'dish', id, store.getWaiting('dish', id)!.version).ok);
  assert.notEqual(added({ name: 'Other' }, id), id);
  assert.ok(bringBack(store, 'dish', store.listThrown('dish', id)[0]!.version).ok);
  assert.deepEqual(store.getWaiting('dish', id)!.data, { name: 'Kheer' });
  assert.equal(store.getEntry('dish', id), undefined);
});

test('a waiting picture is kept and not served, and goes when nothing holds it', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-24T10:00:00Z') });
  const { store, add, save } = await shop(t);
  const dal = add('dish', { name: 'Dal' });
  const id = store.holdPicture('dish', 'photo', picture('waiting'));
  save(dal.id, { photo: id });
  assert.equal((store.getWaiting('dish', dal.id)!.data.photo as { id: string }).id, id);
  t.mock.timers.tick(2 * DAY);
  store.sweep();
  assert.equal(store.pictureInfo(id)?.entry, dal.id);
  assert.equal(store.publicPicture(id), undefined);
  assert.ok(throwAway(store, 'dish', dal.id, store.getWaiting('dish', dal.id)!.version).ok);
  assert.ok(store.pictureInfo(id), 'it can still be brought back');
  t.mock.timers.tick(31 * DAY);
  store.sweep();
  assert.equal(store.pictureInfo(id), undefined);
});

test('a deleted entry takes what waits along, and brings it back, or out of the file with it', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-24T10:00:00Z') });
  const { store, add, del, save } = await shop(t);
  const [dal, rice] = [add('dish', { name: 'Dal' }), add('dish', { name: 'Rice' })];
  save(dal.id, { price: '15' });
  save(rice.id, { price: '3' });
  del(dal);
  del(rice);
  assert.deepEqual(store.waitingIds('dish'), []);
  assert.ok(restoreEntry(store, 'dish', dal.id, 1, {}).ok);
  assert.deepEqual(store.getWaiting('dish', dal.id)!.data, { price: 15 });
  t.mock.timers.tick(31 * DAY);
  store.sweep();
  assert.equal(store.getWaiting('dish', rice.id), undefined);
  del(store.getEntry('dish', dal.id)!);
  store.removeDeleted('dish', dal.id);
  assert.equal(store.getWaiting('dish', dal.id), undefined);
});

test('values removed for good are not in the file, waiting and thrown away ones neither', async (t) => {
  const { store, path, add, save, added, close } = await shop(t);
  const dal = add('dish', { name: 'Dal' });
  save(dal.id, { constructor: 'secretthrown' });
  assert.ok(throwAway(store, 'dish', dal.id, store.getWaiting('dish', dal.id)!.version).ok);
  save(dal.id, { constructor: 'secretwaiting' });
  const id = added({ name: 'Kheer', constructor: 'secretnew' });
  const type = store.getType('dish')!;
  const fields = type.fields.filter((f) => f.key !== 'constructor').map((f) => ({ from: f.key, label: f.label, kind: f.kind, required: f.required }));
  assert.ok(changeType(store, 'dish', { version: type.version, label: 'Dish', fields }).ok);
  assert.equal(store.countValues('dish', 'constructor'), 2);
  assert.ok(purgeField(store, 'dish', 'constructor', store.getType('dish')!.version).ok);
  assert.equal(store.getWaiting('dish', dal.id), undefined);
  assert.deepEqual(store.getWaiting('dish', id)!.data, { name: 'Kheer' });
  assert.deepEqual(store.listThrown('dish', dal.id), []);
  close();
  assert.doesNotMatch(readFileSync(path, 'latin1'), /secret/);
});

test('a box of a removed field goes along when published, without asking', async (t) => {
  const { store, add, save, out } = await shop(t);
  const dal = add('dish', { name: 'Dal' });
  save(dal.id, { constructor: 'kept', price: '4' });
  const type = store.getType('dish')!;
  const fields = type.fields.filter((f) => f.key !== 'constructor').map((f) => ({ from: f.key, label: f.label, kind: f.kind, required: f.required }));
  assert.ok(changeType(store, 'dish', { version: type.version, label: 'Dish', fields }).ok);
  assert.ok(out(dal.id).ok);
  assert.deepEqual(store.getEntry('dish', dal.id)!.data, { name: 'Dal', price: 4, constructor: 'kept' });
});

test('publishing is off unless somebody turns it on, and can\'t go off while something waits', async (t) => {
  const { store, add, save, out } = await shop(t);
  assert.equal(store.getType('recipe')!.publishing, undefined);
  const soup = add('recipe', { title: 'Soup' });
  assert.deepEqual(saveWaiting(store, 'recipe', soup.id, [], () => new Map()), { ok: false, reason: 'off' });
  assert.deepEqual(addWaiting(store, 'recipe', { title: 'x' }), { ok: false, reason: 'off' });

  const dal = add('dish', { name: 'Dal' });
  save(dal.id, { price: '4' });
  const off = () => {
    const type = store.getType('dish')!;
    const fields = type.fields.map((f) => ({ from: f.key, label: f.label, kind: f.kind, required: f.required }));
    return changeType(store, 'dish', { version: type.version, label: 'Dish', fields, publishing: false });
  };
  const refused = off();
  assert.equal(
    !refused.ok && refused.message,
    '1 entry of "Dish" has a change that isn\'t published. Publish it or throw it away first.',
  );
  assert.ok(out(dal.id).ok);
  assert.ok(off().ok);
  assert.equal(store.getType('dish')!.publishing, undefined);
});

test('a type file says publishing is on, an older one reads as off', async (t) => {
  const { store } = await shop(t);
  const file = writeTypeFile([store.getType('dish')!]);
  assert.equal(JSON.parse(file).sallimmang, 8);
  assert.equal(JSON.parse(writeTypeFile([store.getType('recipe')!])).sallimmang < 8, true);
  const read = readTypeFile(file);
  assert.ok(read.ok);
  assert.equal(read.types[0]!.publishing, true);
  const same = tryTypes(store, read.types);
  assert.equal(same.ok && same.types[0]!.what, 'same');

  const older = JSON.parse(file);
  older.sallimmang = 7;
  const refused = readTypeFile(JSON.stringify(older));
  assert.match(!refused.ok ? refused.message : '', /has publishing on, which a file saved as version 7 can't hold/);
  delete older.types[0].publishing;
  const off = readTypeFile(JSON.stringify(older));
  assert.ok(off.ok);
  const tried = tryTypes(store, off.types);
  assert.ok(tried.ok);
  assert.deepEqual(tried.types[0]!.changes.map((c) => c.message), ['Publishing is turned off for "Dish": what\'s saved is what apps get.']);
  assert.ok(loadTypes(store, off.types, tried.seen).ok);
  assert.equal(store.getType('dish')!.publishing, undefined);
});

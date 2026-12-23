// What an entry that points at others is called (#89): the admin's pages and the refusals that name it.

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createEntry, deleteEntry, pointingSentence, updateEntry } from '../src/entries.ts';
import { pickerOptions, rowDetails } from '../src/admin-entries.ts';
import { cut, entryName, listNames, namesOf } from '../src/entry-name.ts';
import { openStore, type Entry, type Store } from '../src/store.ts';
import { changeType, createType, type FieldChange } from '../src/types.ts';

const text = (label: string): FieldChange => ({ label, kind: 'text', required: false });
const field = (label: string, kind: string): FieldChange => ({ label, kind, required: false });
const ref = (label: string, target: string): FieldChange => ({ label, kind: 'reference', required: false, target });

// Guests and rooms with a name each, and bookings made of pointers at them.
function hotel(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'sallimmang-reference-name-'));
  const store: Store = openStore(join(dir, 'data.sqlite'));
  t.after(() => {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const type = (label: string, fields: FieldChange[]) => assert.ok(createType(store, { label, fields }).ok, label);
  const add = (key: string, data: Record<string, unknown>): Entry => {
    const saved = createEntry(store, key, data);
    assert.ok(saved.ok, saved.ok ? '' : JSON.stringify(saved));
    return saved.entry;
  };
  const called = (entry: Entry) => entryName(store, store.getType(entry.type)!, entry, 'every');
  type('Guest', [text('Name')]);
  type('Room', [text('Colour')]);
  return { store, type, add, called };
}

test('a booking is called by who and which room, and follows a rename', (t) => {
  const { store, type, add, called } = hotel(t);
  type('Booking', [ref('Guest', 'guest'), ref('Room', 'room')]);
  const ana = add('guest', { name: 'Ana' });
  const booking = add('booking', { guest: ana.id, room: add('room', { colour: 'Blue' }).id });
  assert.equal(called(booking), 'Ana – Blue');
  assert.ok(updateEntry(store, 'guest', ana.id, 1, { name: 'Anna' }).ok);
  assert.equal(called(booking), 'Anna – Blue');
});

test('a booking called by two references has neither said again under it', (t) => {
  const { store, type, add } = hotel(t);
  type('Booking', [ref('Guest', 'guest'), ref('Room', 'room'), field('Paid', 'yes_no'), field('Nights', 'number')]);
  const guest = add('guest', { name: 'Ana' }).id;
  const booking = add('booking', { guest, room: add('room', { colour: 'Blue' }).id, paid: true, nights: 2 });
  const said = rowDetails(store, store.getType('booking')!, [booking])[0];
  assert.deepEqual(said, [['Paid', 'Yes'], ['Nights', '2']]);
});

test('a value that is only half of a name with a dash in it is still said under it', (t) => {
  const { store, type, add } = hotel(t);
  type('Dish', [field('Title', 'text'), field('Season', 'text')]);
  const dish = add('dish', { title: 'Soup – Winter', season: 'Winter' });
  assert.deepEqual(rowDetails(store, store.getType('dish')!, [dish])[0], [['Season', 'Winter']]);
});

test('cutting a long name or value never leaves half an emoji', () => {
  assert.equal(cut('abc', 3), 'abc');
  assert.equal(cut('abcd', 3), 'abc…');
  assert.equal(cut('ab🐟d', 3), 'ab…');
  assert.equal(cut('a🐟cd', 3), 'a🐟…');
});

test('the refusal to delete what a booking points at tells the bookings apart, dates and all', (t) => {
  const { store, type, add } = hotel(t);
  type('Booking', [field('From', 'date'), ref('Guest', 'guest'), ref('Room', 'room')]);
  const ana = add('guest', { name: 'Ana' });
  add('booking', { from: '2026-12-24', guest: ana.id, room: add('room', { colour: 'Blue' }).id });
  add('booking', { from: '2026-12-24', guest: ana.id, room: add('room', { colour: 'Red' }).id });
  const refused = deleteEntry(store, 'guest', ana.id, 1, 'every');
  assert.ok(!refused.ok && refused.reason === 'pointed-at');
  assert.match(pointingSentence(refused.groups[0]!), /They are: Ana – Blue, Ana – Red\.$/);
});

test('text comes before what an entry points at, which comes before its numbers, dates and choices', (t) => {
  const { store, type, add } = hotel(t);
  type('Booking', [
    field('From', 'date'),
    { label: 'State', kind: 'choice', required: false, choices: [{ label: 'Confirmed' }] },
    field('Nights', 'number'),
    ref('Guest', 'guest'),
    text('Note'),
  ]);
  const ana = add('guest', { name: 'Ana' });
  const data = { from: '2026-12-22', state: 'confirmed', nights: 2, note: 'Late' };
  const booking = store.getType('booking')!;
  const [pointing, not] = [add('booking', { ...data, guest: ana.id }), add('booking', data)];
  const names = namesOf(store, booking, [pointing, not], 'every');
  assert.deepEqual(names[0], ['Late', 'Ana', '2026-12-22', '2', 'Confirmed']);
  // With nothing picked the fields go in their own order, as they always have.
  assert.deepEqual(names[1], ['2026-12-22', '2', 'Late', 'Confirmed']);
  // Picked but nameless counts as picked: the order doesn't change the day somebody gives that guest a name.
  const nameless = add('booking', { ...data, guest: add('guest', {}).id });
  assert.deepEqual(namesOf(store, booking, [nameless], 'every')[0], ['Late', '2026-12-22', '2', 'Confirmed']);
});

test('in a dropdown, two with the same text are told apart by what they point at, and so are two pointing alike by date', (t) => {
  const { store, type, add } = hotel(t);
  type('Meal', [text('Title'), field('Day', 'date'), ref('Guest', 'guest')]);
  const [ana, bo] = [add('guest', { name: 'Ana' }).id, add('guest', { name: 'Bo' }).id];
  const one = add('meal', { title: 'Dinner', guest: ana });
  const two = add('meal', { title: 'Dinner', guest: bo });
  const three = add('meal', { day: '2026-12-24', guest: ana });
  const four = add('meal', { day: '2026-12-25', guest: ana });
  const names = pickerOptions(store, store.getType('meal')!, store.allEntries('meal'));
  assert.deepEqual(Object.fromEntries(names.map((o) => [o.id, o.name])), {
    [one.id]: 'Dinner, Ana',
    [two.id]: 'Dinner, Bo',
    [three.id]: 'Ana, 2026-12-24',
    [four.id]: 'Ana, 2026-12-25',
  });
});

test('a removed reference no longer names anything', (t) => {
  const { store, type, add, called } = hotel(t);
  type('Booking', [ref('Guest', 'guest'), ref('Room', 'room')]);
  const booking = add('booking', { guest: add('guest', { name: 'Ana' }).id, room: add('room', { colour: 'Blue' }).id });
  const before = store.getType('booking')!;
  const removed = changeType(store, 'booking', { label: 'Booking', version: before.version, fields: [{ from: 'room', label: 'Room', kind: 'reference', required: false }] });
  assert.ok(removed.ok, JSON.stringify(removed));
  assert.equal(called(booking), 'Blue');
});

test('the first two that have a name, one level only, and nothing left is untitled', (t) => {
  const { store, type, add, called } = hotel(t);
  type('Stay', [ref('Guest', 'guest'), ref('Room', 'room')]);
  type('Bill', [ref('Stay', 'stay'), ref('First', 'guest'), ref('Second', 'guest'), ref('Third', 'guest')]);
  const guest = (name: string) => add('guest', { name }).id;
  const stay = add('stay', { guest: guest('Ana') });
  // A stay is named by what it points at, so it has no name of its own to lend a bill.
  assert.equal(called(add('bill', { stay: stay.id })), 'Untitled entry');
  const unnamed = add('guest', {}).id;
  assert.equal(called(add('bill', { first: unnamed, second: guest('Bo'), third: guest('Cy') })), 'Bo – Cy');
  assert.equal(called(add('bill', { first: guest('Di'), second: guest('Ed'), third: guest('Flo') })), 'Di – Ed');
  assert.equal(store.countEntries('bill'), 3);
});

test('two stays that read alike get their next field, in a list and in the refusal', (t) => {
  const { store, type, add } = hotel(t);
  type('Booking', [field('From', 'date'), ref('Guest', 'guest'), ref('Room', 'room')]);
  const ana = add('guest', { name: 'Ana' });
  const blue = add('room', { colour: 'Blue' }).id;
  const first = add('booking', { from: '2026-12-24', guest: ana.id, room: blue });
  const second = add('booking', { from: '2027-01-02', guest: ana.id, room: blue });
  const other = add('booking', { from: '2027-01-02', guest: ana.id, room: add('room', { colour: 'Red' }).id });
  // Only the two that share a name get more.
  assert.deepEqual(listNames(store, store.getType('booking')!, [first, second, other], 'every'), [
    'Ana – Blue, 2026-12-24',
    'Ana – Blue, 2027-01-02',
    'Ana – Red',
  ]);
  const refused = deleteEntry(store, 'guest', ana.id, 1, 'every');
  assert.ok(!refused.ok && refused.reason === 'pointed-at');
  assert.match(pointingSentence(refused.groups[0]!), /They are: Ana – Blue \(2026-12-24\), Ana – Blue \(2027-01-02\), Ana – Red\.$/);
});

test('entries with the same name and nothing more to go by keep the plain name', (t) => {
  const { store, add } = hotel(t);
  const guests = [add('guest', { name: 'Ana' }), add('guest', { name: 'Ana' })];
  assert.deepEqual(listNames(store, store.getType('guest')!, guests, 'every'), ['Ana', 'Ana']);
});

test("two drills Ana has are told apart by their dates, and by nothing when there's nothing", (t) => {
  const { store, type, add } = hotel(t);
  type('Tool', [text('Name'), ref('Borrowed by', 'guest'), field('Since', 'date')]);
  const ana = add('guest', { name: 'Ana' });
  const drill = (since: string | null) => add('tool', { name: 'Drill', borrowed_by: ana.id, since });
  const drills = [drill('2026-12-01'), drill('2026-12-20'), drill(null)];
  const tool = store.getType('tool')!;
  assert.deepEqual(listNames(store, tool, drills, 'every'), ['Drill, 2026-12-01', 'Drill, 2026-12-20', 'Drill']);
  assert.deepEqual(pickerOptions(store, tool, drills.slice(0, 2)).map((option) => option.name), ['Drill, 2026-12-01', 'Drill, 2026-12-20']);
  const refused = deleteEntry(store, 'guest', ana.id, 1, 'every');
  assert.ok(!refused.ok && refused.reason === 'pointed-at');
  assert.match(pointingSentence(refused.groups[0]!), /They are: Drill \(2026-12-01\), Drill \(2026-12-20\), Drill\.$/);
  // The same all the way: the name, and not "Drill, Ana" on both.
  assert.deepEqual(listNames(store, tool, [drills[2]!, drill(null)], 'every'), ['Drill', 'Drill']);
});

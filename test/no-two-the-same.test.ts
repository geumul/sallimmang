// "No two the same" on a text field. The flag is stored, and it's in the type file under version 8. Turning it on is
// refused until the entries can be checked for doubles, so these tests pin what's refused now.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { openStore, type Store } from '../src/store.ts';
import { createEntry, deleteEntry, doubledRefusal, restoreEntry, updateEntry } from '../src/entries.ts';
import { readPaste } from '../src/paste.ts';
import { sentBoxes } from '../src/admin-entries.ts';
import { loadTypes, readTypeFile, writeTypeFile } from '../src/type-file.ts';
import { changeType, createType, type FieldChange, type RuleResult } from '../src/types.ts';

function fresh(): Store {
  return openStore(join(mkdtempSync(join(tmpdir(), 'sallimmang-unique-')), 'data.sqlite'));
}

function latest(store: Store, key: string): number {
  return store.getType(key)?.version ?? 0;
}

function makeWebsite(store: Store): void {
  const result = createType(store, {
    label: 'Article',
    fields: [
      { label: 'Title', kind: 'text', required: true },
      { label: 'Web address', kind: 'text', required: false },
      { label: 'Cook time', kind: 'number', required: false },
    ],
  });
  assert.ok(result.ok, JSON.stringify(result));
}

const title: FieldChange = { from: 'title', label: 'Title', kind: 'text', required: true };
const address: FieldChange = { from: 'web_address', label: 'Web address', kind: 'text', required: false };
const cook: FieldChange = { from: 'cook_time', label: 'Cook time', kind: 'number', required: false };

function refusedWith(result: RuleResult): string {
  assert.equal(result.ok, false, 'expected a refusal');
  return result.ok ? '' : result.message;
}

test('a text field can be ticked "No two the same", and never a number', async () => {
  const store = fresh();
  makeWebsite(store);
  const version = latest(store, 'article');

  const number = refusedWith(
    changeType(store, 'article', { version, label: 'Article', fields: [title, { ...cook, unique: true }] }),
  );
  assert.match(number, /isn't a text field, so it can't be "No two the same"/);

  // A text field with no values yet can be ticked; nothing is there to be a double.
  const text = changeType(store, 'article', { version, label: 'Article', fields: [title, { ...address, unique: true }] });
  assert.equal(text.ok, true, text.ok ? '' : text.message);

  // The refusal above wrote nothing: the number field is not ticked.
  assert.equal(store.getType('article')?.fields.find((field) => field.key === 'cook_time')?.unique === true, false);
  store.close();
});

test('an unticked text field and a number field are unchanged by the rule', async () => {
  const store = fresh();
  makeWebsite(store);
  const result = changeType(store, 'article', {
    version: latest(store, 'article'),
    label: 'Article',
    fields: [title, { ...address, unique: false }, cook],
  });
  assert.equal(result.ok, true, result.ok ? '' : result.message);
  assert.equal(store.getType('article')?.fields.some((field) => field.unique), false);
  store.close();
});

test('the flag round-trips in a type file, and a file without it writes the same as before', async () => {
  const store = fresh();
  makeWebsite(store);
  const plain = writeTypeFile(store.listTypes());
  assert.equal(JSON.parse(plain).sallimmang, 1, "no field is ticked, so the file doesn't need version 8");
  assert.equal(readTypeFile(plain).ok, true);

  const ticked = JSON.parse(plain);
  ticked.types[0].fields.find((f: { key: string }) => f.key === "web_address").unique = true;
  // A file that holds the flag has to be version 8 or later, as with every kind added since version 1.
  const old = readTypeFile(JSON.stringify({ ...ticked, sallimmang: 1 }));
  assert.equal(old.ok, false);
  assert.match(old.ok ? "" : old.message, /"No two the same", which a file saved as version 1 can't hold/);
  const loaded = readTypeFile(JSON.stringify({ ...ticked, sallimmang: 8 }));
  assert.equal(loaded.ok, true, loaded.ok ? "" : loaded.message);
  assert.equal(loaded.ok && loaded.types[0].fields.find((f) => f.key === "web_address")?.unique, true);
  store.close();
});

// The rule can't be turned on yet, so these tests set the flag in the file directly, as a later version will.
function ticked(path: string, store: Store, key: string): void {
  const db = new DatabaseSync(path);
  const row = db.prepare('SELECT fields FROM type WHERE key = ?').get(key) as { fields: string };
  const fields = JSON.parse(row.fields) as { key: string; unique?: boolean }[];
  for (const field of fields) if (field.key === 'web_address') field.unique = true;
  db.prepare('UPDATE type SET fields = ? WHERE key = ?').run(JSON.stringify(fields), key);
  db.close();
  assert.equal(store.getType(key)?.fields.find((field) => field.key === 'web_address')?.unique, true);
}

function withTicked(): { store: Store; path: string } {
  const path = join(mkdtempSync(join(tmpdir(), 'sallimmang-unique-')), 'data.sqlite');
  const store = openStore(path);
  makeWebsite(store);
  ticked(path, store, 'article');
  return { store, path };
}

test('a second entry with the same value is refused, and the first one is named; the same entry can keep its own', () => {
  const { store } = withTicked();
  const first = createEntry(store, 'article', { title: 'Council meeting moves to May', web_address: 'council-meeting' });
  assert.equal(first.ok, true);
  const second = createEntry(store, 'article', { title: 'Another', web_address: 'council-meeting' });
  assert.ok(second.ok === false && second.reason === 'invalid');
  assert.equal(second.ok ? '' : second.message, 'Not saved: 1 field needs fixing.');
  assert.equal(
    second.ok ? '' : second.fields[0]!.message,
    'Another Article has the Web address "council-meeting" already: Council meeting moves to May. Change yours, or change that one first.',
  );
  // The name of the other entry is a link on the page (#219), so the refusal says where its name starts and ends.
  if (first.ok && second.ok === false && second.reason === 'invalid') {
    const link = second.fields[0]!.entry;
    assert.equal(link?.id, first.entry.id);
    assert.equal(link && link.before + link.name + link.after, second.fields[0]!.message);
  }
  // Saving the entry that has it again is not a double of itself.
  if (first.ok) {
    const again = updateEntry(store, 'article', first.entry.id, first.entry.version, { title: 'Council meeting moves to 12 May' });
    assert.ok(again.ok, again.ok ? '' : JSON.stringify(again));
  }
  store.close();
});

test('spaces at the ends are taken off when saved, so they never make a double', () => {
  const { store } = withTicked();
  const first = createEntry(store, 'article', { title: 'Budget', web_address: '  budget ' });
  assert.equal(first.ok && first.entry.data.web_address, 'budget');
  const second = createEntry(store, 'article', { title: 'Budget again', web_address: 'budget' });
  assert.ok(second.ok === false && second.reason === 'invalid');
  store.close();
});

test('a value longer than 200 letters is refused, not looked up', () => {
  const { store } = withTicked();
  const long = 'a'.repeat(201);
  const result = createEntry(store, 'article', { title: 'Long', web_address: long });
  assert.ok(result.ok === false && result.reason === 'invalid');
  assert.match(result.ok ? '' : result.fields[0]!.message, /can be 200 letters at most\. This one is 201\./);
  store.close();
});

test('a paste that says the same twice, or what an entry has, is refused before anything is added', () => {
  const { store } = withTicked();
  const type = store.getType('article')!;
  assert.equal(createEntry(store, 'article', { title: 'Taken', web_address: 'budget' }).ok, true);
  const text = ['Title\tWeb address', 'A\tcouncil', 'B\tcouncil', 'C\tbudget'].join('\n');
  const read = readPaste(store, type, text);
  assert.equal(read.ok, false);
  if (!read.ok) {
    assert.equal(read.problems.length, 2);
    assert.match(read.problems[0]!, /^Rows 2 and 3, "Web address": they both say "council"\. No two entries can have the same one\. Change one in/);
    assert.match(read.problems[1]!, /^Row 4, "Web address": it says "budget"\. Another Article has that already/);
  }
  // Two rows that say what an entry has: one line, and it asks for both to change.
  const held = readPaste(store, type, ['Title\tWeb address', 'A\tbudget', 'B\tbudget'].join('\n'));
  assert.ok(!held.ok);
  assert.equal(held.problems.length, 1);
  assert.match(held.problems[0]!, /they say "budget"\. Another Article has that already\. Give each its own in/);
  store.close();
});

test('a half of an emoji is refused, and so is a save pressed twice with a space at the end (#219)', () => {
  const { store } = withTicked();
  const broken = createEntry(store, 'article', { title: 'Broken', web_address: '\ud800x' });
  assert.ok(broken.ok === false && broken.reason === 'invalid');
  assert.match(broken.ok ? '' : broken.fields[0]!.message, /has a character that can't be read/);
  // The admin's pair of saves: the same value with and without the space is one change, not a clash.
  const sent = new URLSearchParams({ f_web_address: 'budget ', m_web_address: '' });
  const [box] = sentBoxes(store.getType('article')!, sent);
  assert.equal(box!.value, 'budget');
  store.close();
});

// Ticking over values that are already there (#219): what's refused names the entries, writes nothing, and a clean tick
// trims the ends as a save would.
function tickAddress(store: Store): RuleResult {
  return changeType(store, 'article', { version: latest(store, 'article'), label: 'Article', fields: [title, { ...address, unique: true }] });
}

test('ticking refuses doubles already there, names them, and changes no entry', () => {
  const store = fresh();
  makeWebsite(store);
  const one = createEntry(store, 'article', { title: 'One', web_address: 'budget ' });
  const two = createEntry(store, 'article', { title: 'Two', web_address: 'budget' });
  assert.ok(one.ok && two.ok);
  const refusal = refusedWith(tickAddress(store));
  assert.match(refusal, /2 entries have a value that another one has too\. Change them, then tick it\./);
  assert.equal(store.getType('article')?.fields.some((field) => field.unique === true), false);
  assert.equal(store.getEntry('article', one.entry.id)?.data.web_address, 'budget ');
  store.close();
});

test('ticking names each doubled value with its entries, grouped, and the bringing-back line says what was held', () => {
  const store = fresh();
  makeWebsite(store);
  const a = createEntry(store, 'article', { title: 'Council', web_address: 'council-meeting' });
  const b = createEntry(store, 'article', { title: 'Council again', web_address: 'council-meeting' });
  const c = createEntry(store, 'article', { title: 'Budget', web_address: 'budget' });
  const d = createEntry(store, 'article', { title: 'Budget too', web_address: 'budget' });
  assert.ok(a.ok && b.ok && c.ok && d.ok);
  const result = tickAddress(store);
  assert.equal(result.ok, false);
  if (result.ok) return;
  assert.deepEqual(result.groups?.map((group) => group.value).sort(), ['budget', 'council-meeting']);
  const council = result.groups?.find((group) => group.value === 'council-meeting');
  assert.deepEqual([...(council?.entries ?? [])].sort(), [a.entry.id, b.entry.id].sort());
  assert.equal(result.moreGroups, 0);
  assert.deepEqual(result.entries, []);
  store.close();
});

test('bringing back an entry whose value another one holds now says what was held', () => {
  const store = fresh();
  makeWebsite(store);
  assert.ok(changeType(store, 'article', { version: latest(store, 'article'), label: 'Article', fields: [title, { ...address, unique: true }] }).ok);
  assert.ok(createEntry(store, 'article', { title: 'Budget', web_address: 'budget' }).ok);
  const back = doubledRefusal(store, store.getType('article')!, { title: 'Back', web_address: 'budget' }, undefined, { title: 'Back', web_address: 'budget' });
  if (!back || back.ok || back.reason !== 'invalid') throw new Error('expected a refusal naming the field');
  assert.match(back.message, /^Not saved: 1 field needs fixing\.$/);
  assert.match(back.fields[0]!.message, /^"Web address" was "budget", which another Article has now: Budget\. Change it here, or change that one first\.$/);
  store.close();
});

test('bringing back says "was" only for the value the entry had, through restoreEntry', () => {
  const store = fresh();
  makeWebsite(store);
  assert.ok(changeType(store, 'article', { version: latest(store, 'article'), label: 'Article', fields: [title, { ...address, unique: true }] }).ok);
  const gone = createEntry(store, 'article', { title: 'Two', web_address: 'budget' });
  assert.ok(gone.ok);
  assert.ok(deleteEntry(store, 'article', gone.entry.id, gone.entry.version, 'every').ok);
  assert.ok(createEntry(store, 'article', { title: 'Budget', web_address: 'budget' }).ok);
  assert.ok(createEntry(store, 'article', { title: 'Three', web_address: 'other' }).ok);

  // Its own value, taken: "was".
  const same = restoreEntry(store, 'article', gone.entry.id, gone.entry.version, {});
  assert.equal(same.ok, false);
  if (same.ok) return;
  assert.equal(same.reason, 'invalid');
  if (same.reason !== 'invalid') return;
  assert.match(same.fields[0]!.message, /^"Web address" was "budget", which another Article has now: Budget\. Change it here, or change that one first\.$/);

  // A value somebody typed instead, taken: the usual line.
  const typed = restoreEntry(store, 'article', gone.entry.id, gone.entry.version, { web_address: 'other' });
  assert.equal(typed.ok, false);
  if (typed.ok || typed.reason !== 'invalid') return;
  assert.equal(typed.fields[0]!.message, 'Another Article has the Web address "other" already: Three. Change yours, or change that one first.');
  store.close();
});

test('a tick refused on load names the doubled values, not just a count', () => {
  const ticked = fresh();
  makeWebsite(ticked);
  assert.ok(changeType(ticked, 'article', { version: latest(ticked, 'article'), label: 'Article', fields: [title, { ...address, unique: true }] }).ok);
  const file = readTypeFile(writeTypeFile(ticked.listTypes()));
  assert.ok(file.ok, file.ok ? '' : file.message);

  const store = fresh();
  makeWebsite(store);
  assert.ok(createEntry(store, 'article', { title: 'Council', web_address: 'council-meeting' }).ok);
  assert.ok(createEntry(store, 'article', { title: 'Council again', web_address: 'council-meeting' }).ok);
  const loaded = loadTypes(store, file.types, { article: latest(store, 'article') });
  assert.equal(loaded.ok, false);
  if (loaded.ok || loaded.reason !== 'refused') return;
  const [refused] = loaded.refused;
  assert.deepEqual(refused?.groups?.map((group) => group.value), ['council-meeting']);
  assert.equal(refused?.groups?.[0]?.entries.length, 2);
  store.close();
  ticked.close();
});

test('ticking refuses a value over 200 letters that is already there, without looking it up', () => {
  const store = fresh();
  makeWebsite(store);
  assert.ok(createEntry(store, 'article', { title: 'Long', web_address: 'a'.repeat(201) }).ok);
  assert.match(refusedWith(tickAddress(store)), /1 entry has more than 200 letters in it\. Change it, then tick it\./);
  store.close();
});

test('ticking refuses a half of an emoji that is already there', () => {
  const store = fresh();
  makeWebsite(store);
  assert.ok(createEntry(store, 'article', { title: 'Broken', web_address: '\ud800x' }).ok);
  assert.match(refusedWith(tickAddress(store)), /1 entry has a character that can't be read/);
  store.close();
});

test('ticking with no doubles takes the ends off the values it keeps', () => {
  const store = fresh();
  makeWebsite(store);
  const kept = createEntry(store, 'article', { title: 'Kept', web_address: ' budget ' });
  assert.ok(kept.ok);
  const result = tickAddress(store);
  assert.equal(result.ok, true, result.ok ? '' : result.message);
  assert.equal(store.getEntry('article', kept.entry.id)?.data.web_address, 'budget');
  store.close();
});

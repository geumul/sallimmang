// Earlier saves of an entry (#113): what a save replaced is kept, can be put back through the validator, or deleted.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { updateEntry } from '../src/entries.ts';
import { openStore, type Store } from '../src/store.ts';
import { issueToken } from '../src/tokens.ts';
import { createType, purgeField } from '../src/types.ts';
import { element } from './markup.ts';
import { DELETED, RECIPES, world } from './world.ts';

const DAY = 24 * 60 * 60 * 1000;
const start = Date.parse('2026-01-01T12:00:00Z');

// The titles kept of a recipe, newest first.
const titles = (store: Store, id: string) => store.listSaves('recipe', id).map((save) => save.data.title);

const save = (store: Store, id: string, data: Record<string, unknown>) => {
  const done = updateEntry(store, 'recipe', id, store.getEntry('recipe', id)!.version, data, 'admin');
  assert.ok(done.ok, JSON.stringify(done));
};

test('a save keeps what was there, and one that changes nothing is no save at all', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: start });
  const { store, add } = await world(t);
  const soup = add('recipe', { title: 'Soup' });
  assert.deepEqual(titles(store, soup.id), []);
  save(store, soup.id, { title: 'Stew' });
  assert.deepEqual(titles(store, soup.id), ['Soup']);
  add('recipe', { title: 'Pie' });
  const then = store.getEntry('recipe', soup.id)!;
  const list = () => store.listEntries('recipe', { limit: 9 }).entries.map((entry) => entry.data.title);
  assert.deepEqual(list(), ['Pie', 'Stew']);
  t.mock.timers.setTime(start + DAY);
  // The same again, and an empty field sent as empty: neither is a change. The day, the version and its place in the list stay
  // (#183), and it's still the one who changed it last who saved it.
  save(store, soup.id, { title: 'Stew' });
  save(store, soup.id, { note: null });
  assert.ok(updateEntry(store, 'recipe', soup.id, then.version, { title: 'Stew' }, { token: 'nightly', made: '2026-01-01T00:00:00.000Z' }).ok);
  assert.deepEqual(titles(store, soup.id), ['Soup']);
  assert.deepEqual(store.getEntry('recipe', soup.id), then);
  assert.deepEqual(list(), ['Pie', 'Stew']);
  assert.equal(store.savedBy('recipe', soup.id), 'admin');
  // Who read it before somebody's change is told, whether theirs would change anything or not.
  const stale = updateEntry(store, 'recipe', soup.id, 1, { title: 'Stew' });
  assert.equal(!stale.ok && stale.reason, 'stale');
});

test('the last 20 are kept, and each day what was there first, so a script in a loop can\'t push it out', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: start });
  const { store, add } = await world(t);
  const soup = add('recipe', { title: 'good' });
  for (let i = 0; i < 100; i++) save(store, soup.id, { title: `junk ${i}` });
  const kept = titles(store, soup.id);
  assert.equal(kept.length, 21);
  assert.equal(kept[0], 'junk 98');
  assert.equal(kept[19], 'junk 79');
  assert.equal(kept[20], 'good');

  // The next day, the loop again: that day's first stays too.
  t.mock.timers.setTime(start + DAY);
  for (let i = 100; i < 140; i++) save(store, soup.id, { title: `junk ${i}` });
  assert.deepEqual(titles(store, soup.id).slice(20), ['junk 99', 'good']);
});

test('a day\'s first goes after 30 days, the last 20 stay however old', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: start });
  const { store, add, path } = await world(t);
  const soup = add('recipe', { title: 'good' });
  for (let i = 0; i < 30; i++) save(store, soup.id, { title: `junk ${i}` });
  const stew = add('recipe', { title: 'first' });
  save(store, stew.id, { title: 'second' });
  const rows = (id: string) => {
    const db = new DatabaseSync(path);
    const found = db.prepare('SELECT count(*) AS n FROM past WHERE entry = ?').get(id) as { n: number };
    db.close();
    return found.n;
  };

  t.mock.timers.setTime(start + 30 * DAY);
  assert.equal(titles(store, soup.id).length, 21);
  // Not shown from that moment, out of the file at the next write.
  t.mock.timers.setTime(start + 30 * DAY + 1000);
  assert.equal(titles(store, soup.id).length, 20);
  assert.equal(rows(soup.id), 21);
  add('person', { name: 'Ana' });
  assert.equal(rows(soup.id), 20);
  assert.deepEqual(titles(store, stew.id), ['first']);

  // One that was among the newest when its day ran out goes as soon as 20 saves are newer.
  for (let i = 0; i < 19; i++) save(store, stew.id, { title: `more ${i}` });
  assert.equal(titles(store, stew.id).at(-1), 'first');
  save(store, stew.id, { title: 'one more' });
  assert.ok(!titles(store, stew.id).includes('first'));
  assert.equal(rows(stew.id), 20);
});

test('a deleted entry takes its earlier saves with it: brought back, after 30 days, or for good', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: start });
  const { store, send, add, del, path, close } = await world(t);
  const soup = add('recipe', { title: 'Soup', note: 'phone-555-0100' });
  save(store, soup.id, { note: 'new' });
  del(store.getEntry('recipe', soup.id)!);
  await send('POST', `${DELETED}/${soup.id}`, { version: '2' });
  assert.deepEqual(store.listSaves('recipe', soup.id).map((s) => s.data.note), ['phone-555-0100']);

  del(store.getEntry('recipe', soup.id)!);
  const stew = add('recipe', { title: 'Stew', note: 'phone-555-0199' });
  save(store, stew.id, { note: 'new' });
  del(store.getEntry('recipe', stew.id)!);
  store.removeDeleted('recipe', stew.id);
  t.mock.timers.setTime(start + 31 * DAY);
  close();
  openStore(path).close();
  assert.doesNotMatch(readFileSync(path, 'latin1'), /phone-555-01/);
});

test('one brought back with something put right keeps what it was as an earlier save', async (t) => {
  const { store, send, add, del, change } = await world(t);
  const soup = add('recipe', { title: 'Soup', course: 'soup' });
  del(soup);
  change((fields) => fields.map((f) => (f.label === 'Course' ? { ...f, choices: f.choices!.filter((c) => c.label !== 'Soup') } : f)));
  assert.equal((await send('POST', `${DELETED}/${soup.id}`, { version: '1', f_title: 'Soup', f_course: 'side' })).status, 303);
  assert.deepEqual(store.listSaves('recipe', soup.id).map((s) => [s.version, s.data.course]), [[1, 'soup']]);
});

test('from the entry to the list, to one save, and back with every field as it was', async (t) => {
  const { app, store, send, add } = await world(t);
  const soup = add('recipe', { title: 'Soup', note: 'line one\nline two' });
  const url = `${RECIPES}/${soup.id}`;
  const link = `<a href="${url}/saves">Earlier saves</a>`;
  assert.ok(!(await send('GET', url)).page.includes(link));

  const { secret } = issueToken(store, { name: 'website', access: 'read+write', types: 'every' });
  const patched = await app.inject({
    method: 'PATCH',
    url: `/api/types/recipe/entries/${soup.id}`,
    headers: { authorization: `Bearer ${secret}` },
    payload: { version: 1, data: { title: 'Wiped', note: null, course: 'side' } },
  });
  assert.equal(patched.statusCode, 200);
  assert.ok((await send('GET', url)).page.includes(link));

  const list = (await send('GET', `${url}/saves`)).page;
  assert.match(list, /<h1>Earlier saves<\/h1>/);
  assert.match(list, /<p>Now: saved <time[^>]+>[^<]+<\/time>, by the token website\.<\/p>/);
  assert.match(list, /The last 20 are kept, and for 30 days what was there at the start of each day\./);
  assert.match(list, /<span class="when">not known who<\/span><\/a><p>Title: Soup · Note: line one\nline two · Course: \(empty\)<\/p>/);

  const one = (await send('GET', `${url}/saves/1`)).page;
  assert.match(one, /<h2>Note<\/h2>\s*<dl class="sheet"><dt>Then<\/dt><dd>line one\nline two<\/dd><dt>Now<\/dt><dd>\(empty\)<\/dd>/);
  assert.match(one, /<h2>Course<\/h2>\s*<dl class="sheet"><dt>Then<\/dt><dd>\(empty\)<\/dd><dt>Now<\/dt><dd>Side<\/dd>/);
  assert.match(one, element('button', 'Put these values back'));

  const put = await send('POST', `${url}/saves/1`, { version: '2' });
  assert.equal(put.to, `${url}?back=put`);
  assert.match((await send('GET', put.to)).page, /<p>Put back\. What was there before is under Earlier saves\.<\/p>/);
  const now = store.getEntry('recipe', soup.id)!;
  assert.deepEqual([now.version, now.data.title, now.data.note, now.data.course], [3, 'Soup', 'line one\nline two', null]);
  assert.deepEqual(titles(store, soup.id), ['Wiped', 'Soup']);

  // Pressed twice: it's there, and it says so.
  assert.equal((await send('POST', `${url}/saves/1`, { version: '2' })).to, put.to);
  assert.equal(store.getEntry('recipe', soup.id)!.version, 3);

  const same = (await send('GET', `${url}/saves/1`)).page;
  assert.match(same, /<p>Same as now\.<\/p>/);
  assert.doesNotMatch(same, element('button', 'Put these values back'));
  assert.match((await send('GET', `${url}/saves`)).page, /<p>Same as now\.<\/p>/);
});

test('a row says three fields that differ and counts the rest', async (t) => {
  const { store, send, add } = await world(t);
  const ana = add('person', { name: 'Ana' });
  const soup = add('recipe', { title: 'Soup' });
  save(store, soup.id, { title: 'Stew', note: 'x', course: 'side', cook: ana.id });
  assert.match((await send('GET', `${RECIPES}/${soup.id}/saves`)).page, /Title: Soup · Note: \(empty\) · Course: \(empty\) · and 1 more<\/p>/);
});

test('two entries of the same name are told apart, then and now', async (t) => {
  const { store, send, add, change } = await world(t);
  assert.ok(createType(store, { label: 'Chef', fields: [{ label: 'Name', kind: 'text', required: true }, { label: 'Town', kind: 'text', required: false }] }).ok);
  change((fields) => [...fields, { label: 'Chef', kind: 'reference', required: false, target: 'chef' }]);
  const [a, b] = ['Busan', 'Seoul'].map((town) => add('chef', { name: 'Kim', town }));
  const soup = add('recipe', { title: 'Soup', chef: a!.id });
  save(store, soup.id, { chef: b!.id });
  assert.match((await send('GET', `${RECIPES}/${soup.id}/saves/1`)).page, /<dd>Kim, Busan<\/dd><dt>Now<\/dt><dd>Kim, Seoul<\/dd>/);
});

test('saved over after the page was opened: nothing is put back, and it\'s shown against what\'s there now', async (t) => {
  const { store, send, add } = await world(t);
  const soup = add('recipe', { title: 'Soup' });
  save(store, soup.id, { title: 'Stew' });
  save(store, soup.id, { title: 'Broth' });
  const res = await send('POST', `${RECIPES}/${soup.id}/saves/1`, { version: '2' });
  assert.equal(res.status, 422);
  assert.match(res.page, /Someone saved this entry after you opened this page, so nothing was put back\./);
  assert.match(res.page, /<dd>Soup<\/dd><dt>Now<\/dt><dd>Broth<\/dd>/);
  assert.match(res.page, /name="version" value="3"/);
  assert.equal(store.getEntry('recipe', soup.id)!.data.title, 'Broth');
});

test('one that doesn\'t fit its type any more is put back through the form, and typing there isn\'t lost', async (t) => {
  const { store, send, add, del, change } = await world(t);
  const ana = add('person', { name: 'Ana' });
  const soup = add('recipe', { title: 'Soup', course: 'soup', cook: ana.id });
  save(store, soup.id, { title: 'Stew', course: 'side', cook: null });
  del(ana);
  change((fields) => fields.map((f) => (f.label === 'Course' ? { ...f, choices: f.choices!.filter((c) => c.label !== 'Soup') } : f)));
  const url = `${RECIPES}/${soup.id}/saves/1`;

  const asked = await send('POST', url, { version: '2' });
  assert.equal(asked.status, 422);
  assert.match(asked.page, /<h1>Put back an earlier Recipe save<\/h1>/);
  assert.match(asked.page, /Not put back yet\. 2 things to put right\./);
  assert.match(asked.page, /which is deleted\. Bring that back first, from the deleted Person entries, then put this back\./);
  assert.match(asked.page, /&quot;Soup&quot; isn&#39;t a choice for &quot;Course&quot; any more\./);
  assert.ok(asked.page.includes(`<form method="post" action="${url}"`), asked.page);
  assert.match(asked.page, element('button', 'Save and put back'));
  assert.ok(asked.page.includes(`<a href="${RECIPES}/${soup.id}">Cancel, keep it as it is</a>`), asked.page);
  assert.doesNotMatch(asked.page, /Delete this entry|Earlier saves<\/a>/);
  assert.equal(store.getEntry('recipe', soup.id)!.data.title, 'Stew');

  const form = { version: '2', f_title: 'Soup', f_note: 'typed', f_course: 'side', f_cook: '' };
  save(store, soup.id, { title: 'Broth' });
  const late = await send('POST', url, form);
  assert.equal(late.status, 422);
  assert.match(late.page, /so your change was not saved/);
  assert.match(late.page, /value="typed"/);
  assert.equal(store.getEntry('recipe', soup.id)!.data.title, 'Broth');

  const done = await send('POST', url, { ...form, version: '3' });
  assert.equal(done.status, 303);
  assert.deepEqual(store.getEntry('recipe', soup.id)!.data, { title: 'Soup', note: 'typed', course: 'side', cook: null });
});

test('deleting earlier saves asks first, and keeps them if the entry was saved meanwhile', async (t) => {
  const { store, send, add, path, close } = await world(t);
  const soup = add('recipe', { title: 'Soup', note: 'phone-555-0100' });
  save(store, soup.id, { note: 'gone' });
  const url = `${RECIPES}/${soup.id}`;
  const list = (await send('GET', `${url}/saves`)).page;
  assert.ok(list.includes(`<a href="${url}/saves/remove?version=2">Delete earlier saves</a>`), list);
  const ask = await send('GET', `${url}/saves/remove?version=2`);
  assert.match(ask.page, /The earlier save of "Soup" will be gone\. The entry stays as it is now\. This can't be undone\./);

  // A token saves over it while the question is being read.
  save(store, soup.id, { title: 'Wiped' });
  for (const res of [await send('POST', `${url}/saves/remove`, { version: '2' }), await send('GET', `${url}/saves/remove?version=2`)]) {
    assert.equal(res.status, 422);
    assert.match(res.page, /Someone saved this entry after you opened this page, so nothing was deleted\./);
    assert.doesNotMatch(res.page, element('button', 'Delete earlier saves'));
  }
  assert.equal(store.listSaves('recipe', soup.id).length, 2);
  assert.match((await send('GET', `${url}/saves/remove`)).page, /All 2 earlier saves of "Wiped"/);

  const done = await send('POST', `${url}/saves/remove`, { version: '3' });
  assert.equal(done.to, `${url}?back=cleared`);
  const after = (await send('GET', done.to)).page;
  assert.match(after, /<p>Earlier saves deleted\.<\/p>/);
  assert.doesNotMatch(after, /Earlier saves<\/a>/);
  assert.equal((await send('POST', `${url}/saves/remove`, { version: '3' })).to, done.to);
  assert.equal(store.getEntry('recipe', soup.id)!.data.title, 'Wiped');

  const gone = await send('GET', `${url}/saves/1`);
  assert.equal(gone.status, 404);
  assert.match(gone.page, /This earlier save isn&#39;t there any more|This earlier save isn't there any more/);
  assert.ok(gone.page.includes(`<a href="${url}">Back to the entry</a>`), gone.page);
  close();
  assert.doesNotMatch(readFileSync(path, 'latin1'), /phone-555-0100/);
});

test('removing a field\'s values takes them out of earlier saves, and an entry that only has them there counts', async (t) => {
  const { store, add, change, path, close } = await world(t);
  const soup = add('recipe', { title: 'Soup', note: 'phone-555-0100' });
  save(store, soup.id, { note: null });
  change((fields) => fields.filter((f) => f.label !== 'Note'));
  assert.deepEqual([store.countValues('recipe', 'note'), store.countDeletedValues('recipe', 'note')], [1, 0]);
  assert.ok(purgeField(store, 'recipe', 'note', store.getType('recipe')!.version).ok);
  assert.equal(store.countValues('recipe', 'note'), 0);
  close();
  assert.doesNotMatch(readFileSync(path, 'latin1'), /phone-555-0100/);
});

test('a field added after a save is left as it is when that save is put back', async (t) => {
  const { store, send, add, del, change } = await world(t);
  const ana = add('person', { name: 'Ana' });
  const soup = add('recipe', { title: 'Soup', cook: ana.id });
  save(store, soup.id, { title: 'Sopu', cook: null });
  change((now) => [...now, { label: 'Price', kind: 'text', required: false }]);
  save(store, soup.id, { price: '4' });
  const url = `${RECIPES}/${soup.id}/saves`;

  // Version 2 is the typo, saved before there was a price. The one field that differs from it is the title.
  const one = await send('GET', `${url}/2`);
  assert.doesNotMatch(one.page, /Price/);
  assert.doesNotMatch((await send('GET', url)).page, /Price/);

  // Version 1 points at somebody who's gone, so it comes back as a form, with today's price in its box.
  del(ana);
  const version = String(store.getEntry('recipe', soup.id)!.version);
  const form = await send('POST', `${url}/1`, { version });
  assert.equal(form.status, 422);
  assert.match(form.page, /name="f_price"[^>]*value="4"/);

  assert.equal((await send('POST', `${url}/2`, { version })).status, 303);
  assert.equal(store.getEntry('recipe', soup.id)!.data.price, '4');

  // A save made once the field was there, and empty, does say it was empty.
  save(store, soup.id, { price: null });
  save(store, soup.id, { price: '5' });
  const empty = store.listSaves('recipe', soup.id)[0]!;
  const after = String(store.getEntry('recipe', soup.id)!.version);
  assert.equal((await send('POST', `${url}/${empty.version}`, { version: after })).status, 303);
  assert.equal(store.getEntry('recipe', soup.id)!.data.price ?? null, null);
});

test('a field back after its values were removed is left as it is too', async (t) => {
  const { store, send, add, change } = await world(t);
  const soup = add('recipe', { title: 'Soup', note: 'old' });
  save(store, soup.id, { title: 'Stew' });
  change((now) => now.filter((f) => f.from !== 'note'));
  assert.ok(purgeField(store, 'recipe', 'note', store.getType('recipe')!.version).ok);
  change((now) => [...now, { from: 'note', label: 'Note', kind: 'text', required: false }]);
  save(store, soup.id, { note: 'new' });

  const version = String(store.getEntry('recipe', soup.id)!.version);
  assert.equal((await send('POST', `${RECIPES}/${soup.id}/saves/1`, { version })).status, 303);
  assert.deepEqual(store.getEntry('recipe', soup.id)!.data, { title: 'Soup', note: 'new' });
});

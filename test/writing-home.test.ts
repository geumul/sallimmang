// Writing, the admin's first page (#240): what isn't published yet, newest five of every kind, and how many of each.

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createType, type FieldChange } from '../src/types.ts';
import { createEntry, deleteEntry, restoreEntry } from '../src/entries.ts';
import { world } from './world.ts';
import { addPerson, makeLink, setPassword } from '../src/people.ts';
import { addWaiting } from '../src/publishing.ts';

const unquoted = (text: string) =>
  text.replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&quot;', '"').replaceAll('&#39;', "'").replaceAll('&amp;', '&');

function boxesOf(page: string): Record<string, string> {
  const form = /<form method="post"[^>]*class="sheet"[\s\S]*?<\/form>/.exec(page)![0];
  const sent: Record<string, string> = {};
  for (const [tag] of form.matchAll(/<input[^>]*>/g)) {
    const name = / name="([^"]*)"/.exec(tag)?.[1];
    if (name === undefined || (tag.includes('type="radio"') && !tag.includes(' checked'))) continue;
    sent[name] = unquoted(/ value="([^"]*)"/.exec(tag)?.[1] ?? '');
  }
  for (const [, name, text] of form.matchAll(/<textarea[^>]* name="([^"]*)"[^>]*>\n([\s\S]*?)<\/textarea>/g)) sent[name!] = unquoted(text!);
  return sent;
}

const dishFields: FieldChange[] = [{ label: 'Name', kind: 'text', required: true }];
const menuFields: FieldChange[] = [{ label: 'Title', kind: 'text', required: true }];

async function kitchen(t: TestContext) {
  const kit = await world(t);
  const { store, send } = kit;
  assert.ok(createType(store, { label: 'Dish', fields: dishFields, publishing: true }).ok);
  assert.ok(createType(store, { label: 'Menu', fields: menuFields, publishing: false }).ok);
  const open = async (url: string) => (await send('GET', url)).page;
  // Saves a new dish without publishing it, as the form's first button does.
  const addDish = async (name: string) => {
    const blank = await open(`/admin/types/dish/entries/new?id=${crypto.randomUUID()}`);
    const sent = { ...boxesOf(blank), f_name: name };
    return send('POST', '/admin/types/dish/entries', sent);
  };
  return { ...kit, open, addDish };
}

const WRITING = '/admin';
const block = (page: string) => /<h2>Not published yet<\/h2>\s*<ul[\s\S]*?<\/ul>/.exec(page)?.[0];

test('Writing has no waiting list when nothing is waiting, and counts each kind', async (t) => {
  const { open, store } = await kitchen(t);
  const page = await open(WRITING);
  assert.equal(block(page), undefined);
  assert.doesNotMatch(page, /Not published yet/);
  assert.match(page, /<a href="\/admin\/types\/dish\/entries">Dish<\/a><span class="when"> 0<\/span>/);
  assert.equal(store.countEntries('dish'), 0);
});

test('a change that is not published is listed on Writing, with its kind, who and when', async (t) => {
  const { open, addDish } = await kitchen(t);
  const done = await addDish('Dal');
  assert.equal(done.status, 303);
  const page = await open(WRITING);
  const section = block(page);
  assert.ok(section, 'the Not published yet list is there');
  assert.match(section, /<b>Dal<\/b><span class="hush">, <\/span><span class="when">Dish, changed <time datetime="[^"]+">[^<]+<\/time> in the admin<\/span>/);
  assert.match(section, new RegExp(`href="/admin/types/dish/entries/[0-9a-f-]{36}"`));
  // The count is what's there, published or not.
  assert.match(page, /<a href="\/admin\/types\/dish\/entries">Dish<\/a><span class="when"> 1<\/span>/);
});

test('only the newest five show, of every kind, last changed first', async (t) => {
  const { open, addDish } = await kitchen(t);
  for (const name of ['One', 'Two', 'Three', 'Four', 'Five', 'Six']) await addDish(name);
  const section = block(await open(WRITING))!;
  const names = [...section.matchAll(/<b>([^<]+)<\/b>/g)].map(([, name]) => name);
  assert.deepEqual(names, ['Six', 'Five', 'Four', 'Three', 'Two']);
});

test('the New buttons carry an icon that a screen reader skips', async (t) => {
  const { open } = await kitchen(t);
  const page = await open(WRITING);
  assert.match(page, /<a href="\/admin\/types\/person\/entries\/new" class="button main"><svg class="icon"[^>]*aria-hidden="true"[\s\S]*?<\/svg>New Person<\/a>/);
});

test('a deleted entry whose change waited is not listed once publishing is off, and it comes back without it', async (t) => {
  const { store, add, open } = await kitchen(t);
  const dal = add('dish', { name: 'Dal' });
  store.putWaiting({ type: 'dish', id: dal.id, isNew: false, data: { name: 'Dal, with lentils' }, was: {} }, true);
  assert.match(block(await open(WRITING))!, /<b>Dal<\/b>/);
  assert.ok(deleteEntry(store, 'dish', dal.id, store.getEntry('dish', dal.id)!.version, 'every', 'admin').ok);
  const dish = store.getType('dish')!;
  store.updateType('dish', { label: dish.label, fields: dish.fields, publishing: false });
  assert.ok(restoreEntry(store, 'dish', dal.id, store.getDeleted('dish', dal.id)!.entry.version, { name: 'Dal' }).ok);
  assert.ok(store.getEntry('dish', dal.id));
  assert.equal(block(await open(WRITING)), undefined);
});

// "You saved last" (#240): the newest five saves of one person, or of everyone for the server password. What's waiting counts
// as that person's save when they made it last, and an entry with something waiting is only there as what's waiting.
test('You saved last shows the newest five of everyone for the server password, and each person\'s own on the store', async (t) => {
  const { open, store } = await kitchen(t);
  const person = (name: string) => {
    const added = addPerson(store, { name, kind: 'editor' });
    assert.ok(added.ok);
    return added.person;
  };
  const ana = person('Ana');
  const bo = person('Bo');
  const by = (person: { id: number; name: string }) => ({ person: person.id, name: person.name }) as const;
  assert.ok(createEntry(store, 'menu', { title: 'Soup night' }, undefined, by(ana)).ok);
  assert.ok(createEntry(store, 'menu', { title: 'Bo menu' }, undefined, by(bo)).ok);
  assert.ok(createEntry(store, 'dish', { name: 'Dal' }, undefined, by(ana)).ok);
  assert.ok(createEntry(store, 'menu', { title: 'Late menu' }, undefined, by(bo)).ok);
  assert.equal(store.recentSaves(5, ana.id).map((one) => one.type + ':' + (one.by as { name: string }).name).join(' '), 'dish:Ana menu:Ana');
  assert.deepEqual(store.recentSaves(5, bo.id).map((one) => one.type), ['menu', 'menu']);
  // Anyone's, the newest first, and the change that isn't published counts from its own save.
  assert.deepEqual(store.recentSaves(5).map((one) => one.type), ['menu', 'dish', 'menu', 'menu']);
  assert.deepEqual(store.recentSaves(2).map((one) => one.type), ['menu', 'dish']);
  // The page, as the server password sees it.
  const page = await open(WRITING);
  assert.match(page, /<h2>Saved last<\/h2>/);
  const saved = /<h2>Saved last<\/h2>\s*<ul[\s\S]*?<\/ul>/.exec(page)![0];
  assert.deepEqual([...saved.matchAll(/<b>([^<]+)<\/b>/g)].map(([, name]) => name), ['Late menu', 'Dal', 'Bo menu', 'Soup night']);
});

test('Writing shows no saved list when nothing has been saved', async (t) => {
  const { open } = await kitchen(t);
  assert.doesNotMatch(await open(WRITING), /saved last|Saved last/);
});

test('logged in as Ana, You saved last lists her saves and not Bo\'s', async (t) => {
  const { store, app } = await kitchen(t);
  const ana = addPerson(store, { name: 'Ana', kind: 'editor' });
  const bo = addPerson(store, { name: 'Bo', kind: 'editor' });
  assert.ok(ana.ok && bo.ok);
  assert.ok((await setPassword(store, makeLink(store, ana.person.id, null)!, 'ana and the soup pot')).ok);
  const by = (person: { id: number; name: string }) => ({ person: person.id, name: person.name }) as const;
  assert.ok(createEntry(store, 'menu', { title: 'Ana menu' }, undefined, by(ana.person)).ok);
  assert.ok(createEntry(store, 'menu', { title: 'Bo menu' }, undefined, by(bo.person)).ok);
  const login = await app.inject({
    method: 'POST',
    url: '/admin/login',
    headers: { host: 'localhost:3000', origin: 'http://localhost:3000', 'content-type': 'application/x-www-form-urlencoded' },
    payload: new URLSearchParams({ name: 'Ana', password: 'ana and the soup pot' }).toString(),
  });
  assert.equal(login.statusCode, 303);
  const cookie = String(login.headers['set-cookie']).split(';')[0]!;
  const page = (await app.inject({ method: 'GET', url: WRITING, headers: { host: 'localhost:3000', cookie } })).body;
  const saved = /<h2>You saved last<\/h2>\s*<ul[\s\S]*?<\/ul>/.exec(page)![0];
  assert.deepEqual([...saved.matchAll(/<b>([^<]+)<\/b>/g)].map(([, name]) => name), ['Ana menu']);
  assert.doesNotMatch(page, /Bo menu/);
});

test('what is under Not published yet is not listed again under Saved last, which still fills', async (t) => {
  const { open, store } = await kitchen(t);
  for (let i = 1; i <= 5; i++) assert.ok(createEntry(store, 'menu', { title: `Saved ${i}` }).ok);
  for (let i = 1; i <= 2; i++) assert.ok(addWaiting(store, 'dish', { name: `Draft ${i}` }).ok);
  const page = await open(WRITING);
  const saved = /<h2>Saved last<\/h2>\s*<ul[\s\S]*?<\/ul>/.exec(page)![0];
  assert.deepEqual([...saved.matchAll(/<b>([^<]+)<\/b>/g)].map(([, name]) => name), ['Saved 5', 'Saved 4', 'Saved 3', 'Saved 2', 'Saved 1']);
  assert.equal(page.split('<b>Draft 1</b>').length, 2);
});

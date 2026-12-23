// A deleted entry is kept for 30 days (#113): found from its type's list, brought back through the validator, or removed
// for good.

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { buildApp } from '../src/app.ts';
import { createEntry, deleteEntry, updateEntry } from '../src/entries.ts';
import { openStore, type Entry, type Store } from '../src/store.ts';
import { issueToken } from '../src/tokens.ts';
import { changeType, createType, purgeField, type FieldChange } from '../src/types.ts';
import { element } from './markup.ts';

const PASSWORD = 'correct horse';
const HOST = 'localhost:3000';
const RECIPES = '/admin/types/recipe/entries';
const DELETED = `${RECIPES}/deleted`;

const title: FieldChange = { label: 'Title', kind: 'text', required: true };
const note: FieldChange = { label: 'Note', kind: 'text', required: false };
const course: FieldChange = { label: 'Course', kind: 'choice', required: false, choices: [{ label: 'Soup' }, { label: 'Side' }] };
const cook: FieldChange = { label: 'Cook', kind: 'reference', required: false, target: 'person' };

async function world(t: TestContext) {
  const path = join(mkdtempSync(join(tmpdir(), 'sallimmang-back-')), 'data.sqlite');
  const store: Store = openStore(path);
  assert.ok(createType(store, { label: 'Person', fields: [{ label: 'Name', kind: 'text', required: true }] }).ok);
  assert.ok(createType(store, { label: 'Recipe', fields: [title, note, course, cook] }).ok);
  const app = buildApp({ store, password: PASSWORD, wrongGuessDelayMs: 0 });
  await app.ready();
  let open = true;
  const close = () => {
    if (open) store.close();
    open = false;
  };
  t.after(async () => {
    await app.close();
    close();
  });

  let cookie = '';
  async function send(method: 'GET' | 'POST', url: string, form?: Record<string, string>) {
    const headers: Record<string, string> = { host: HOST, origin: `http://${HOST}`, cookie };
    if (form) headers['content-type'] = 'application/x-www-form-urlencoded';
    const res = await app.inject({ method, url, headers, payload: form && new URLSearchParams(form).toString() });
    return { status: res.statusCode, to: String(res.headers.location ?? ''), page: res.body };
  }
  const login = await app.inject({
    method: 'POST',
    url: '/admin/login',
    headers: { host: HOST, origin: `http://${HOST}`, 'content-type': 'application/x-www-form-urlencoded' },
    payload: new URLSearchParams({ password: PASSWORD }).toString(),
  });
  cookie = String(login.headers['set-cookie']).split(';')[0]!;

  const add = (type: string, data: Record<string, unknown>): Entry => {
    const made = createEntry(store, type, data);
    assert.ok(made.ok, JSON.stringify(made));
    return made.entry;
  };
  const del = (entry: Entry) => assert.ok(deleteEntry(store, entry.type, entry.id, entry.version, 'every', 'admin').ok);
  // The recipe type as it is, with one field changed, taken off or put on.
  const change = (fields: (now: FieldChange[]) => FieldChange[]) => {
    const type = store.getType('recipe')!;
    const now = type.fields
      .filter((f) => !f.hidden)
      .map((f) => ({
        from: f.key,
        label: f.label,
        kind: f.kind,
        required: f.required,
        ...(f.target ? { target: f.target } : {}),
        ...(f.choices ? { choices: f.choices.filter((c) => !c.hidden).map((c) => ({ from: c.key, label: c.label })) } : {}),
      }));
    const done = changeType(store, 'recipe', { version: type.version, label: type.label, fields: fields(now) });
    assert.ok(done.ok, JSON.stringify(done));
  };
  return { app, path, store, send, add, del, change, close };
}

test('deleted in the admin, found from the list, and back as the same entry', async (t) => {
  const { store, send, add } = await world(t);
  const soup = add('recipe', { title: 'Soup', note: 'hot' });
  const bread = add('recipe', { title: 'Bread' });
  const link = `<a href="${DELETED}">Deleted entries</a>`;
  assert.ok(!(await send('GET', RECIPES)).page.includes(link));

  const gone = await send('POST', `${RECIPES}/${soup.id}/delete`, { version: '1' });
  const list = (await send('GET', gone.to)).page;
  assert.ok(list.includes(`<div role="status" tabindex="-1" autofocus><p>Deleted. It's kept for 30 days under ${link}.</p>`), list);
  assert.ok(list.includes(`<a href="/admin">Back to types</a> ${link}`), list);

  const deleted = (await send('GET', DELETED)).page;
  assert.match(deleted, /<b>Soup<\/b><span class="hush">, <\/span><span class="when">deleted <time datetime="[^"]+">[^<]+<\/time> in the admin<\/span>/);
  assert.match(deleted, /1 in all, last deleted first\. Each is kept for 30 days\./);
  assert.match(deleted, /Note: hot/);
  const one = (await send('GET', `${DELETED}/${soup.id}`)).page;
  assert.match(one, /<dt>Title<\/dt><dd>Soup<\/dd><dt>Note<\/dt><dd>hot<\/dd>/);
  assert.ok((await send('GET', `${RECIPES}/${soup.id}`)).page.includes(`<a href="${DELETED}/${soup.id}">Look at it, or bring it back</a>`));

  const back = await send('POST', `${DELETED}/${soup.id}`, { version: '1' });
  assert.equal(back.status, 303);
  assert.equal(back.to, `${RECIPES}/${soup.id}?back=now`);
  assert.match((await send('GET', back.to)).page, /<p>Brought back\.<\/p>/);
  const now = store.getEntry('recipe', soup.id)!;
  assert.deepEqual([now.version, now.data, now.createdAt], [2, soup.data, soup.createdAt]);
  // Its old place in the order the API lists, and first in the order the admin does.
  assert.deepEqual(store.listEntries('recipe', { order: 'created' }).entries.map((e) => e.id), [bread.id, soup.id]);
  assert.deepEqual(store.listEntries('recipe').entries.map((e) => e.id), [soup.id, bread.id]);
  assert.equal(store.countDeleted('recipe'), 0);

  // Pressed twice.
  const again = await send('POST', `${DELETED}/${soup.id}`, { version: '1' });
  assert.deepEqual([again.status, again.to], [303, `${RECIPES}/${soup.id}?back=already`]);
  assert.match((await send('GET', again.to)).page, /This entry was already back\./);
  assert.equal(store.getEntry('recipe', soup.id)!.version, 2);
});

test('a token\'s delete says which token, and the API has no deleted entries', async (t) => {
  const { app, store, send, add } = await world(t);
  const soup = add('recipe', { title: 'Soup' });
  const { secret } = issueToken(store, { name: 'kitchen "tablet"', access: 'read+write', types: ['recipe'] });
  const api = (method: 'GET' | 'DELETE', url: string) => app.inject({ method, url, headers: { authorization: `Bearer ${secret}` } });
  assert.equal((await api('DELETE', `/api/types/recipe/entries/${soup.id}?version=1`)).statusCode, 204);

  assert.match((await send('GET', DELETED)).page, /<\/time> by the token kitchen &quot;tablet&quot;<\/span>/);
  assert.equal((await api('GET', `/api/types/recipe/entries/${soup.id}`)).statusCode, 404);
  assert.deepEqual((await api('GET', '/api/types/recipe/entries')).json().entries, []);
});

test('who saved and who deleted are kept with the entry, a token by name and when it was made', async (t) => {
  const { app, path, store, send } = await world(t);
  const { secret, token } = issueToken(store, { name: 'site', access: 'read+write', types: 'every' });
  const headers = { authorization: `Bearer ${secret}` };
  const made = await app.inject({ method: 'POST', url: '/api/types/recipe/entries', headers, payload: { data: { title: 'Soup' } } });
  const { id } = made.json();
  const row = () => {
    const db = new DatabaseSync(path);
    const found = db.prepare('SELECT saved_by, saved_by_made FROM entry WHERE id = ?').get(id);
    db.close();
    return { ...found };
  };
  assert.deepEqual(row(), { saved_by: 'site', saved_by_made: token.created });
  await send('POST', `${RECIPES}/${id}`, { version: '1', f_title: 'Stew' });
  assert.deepEqual(row(), { saved_by: 'admin', saved_by_made: null });
  await app.inject({ method: 'PATCH', url: `/api/types/recipe/entries/${id}`, headers, payload: { version: 2, data: { note: 'x' } } });
  await app.inject({ method: 'DELETE', url: `/api/types/recipe/entries/${id}?version=3`, headers });
  assert.deepEqual(store.getDeleted('recipe', id)!.by, { token: 'site', made: token.created });
});

test('a page open since before the delete can\'t save over the entry once it\'s back', async (t) => {
  const { store, send, add, del } = await world(t);
  const soup = add('recipe', { title: 'Soup' });
  del(soup);
  await send('POST', `${DELETED}/${soup.id}`, { version: '1' });
  const old = await send('POST', `${RECIPES}/${soup.id}`, { version: '1', f_title: 'Old typing' });
  assert.equal(old.status, 422);
  assert.equal(store.getEntry('recipe', soup.id)!.data.title, 'Soup');
});

test('Add pressed again on a page from before the delete brings the same words back as the same entry', async (t) => {
  const { store, send } = await world(t);
  const form = { id: '3f2b8c1a-9d4e-4b7a-8c11-2e5f6a7b8c9d', f_title: 'Soup', f_note: '', f_course: '', f_cook: '' };
  await send('POST', RECIPES, form);
  assert.ok(deleteEntry(store, 'recipe', form.id, 1, 'every').ok);
  await send('POST', RECIPES, form);
  await send('POST', RECIPES, form);
  assert.equal(store.countEntries('recipe'), 1);
  // One version on, and nothing left behind that no page would show.
  assert.equal(store.getEntry('recipe', form.id)!.version, 2);
  assert.equal(store.countDeleted('recipe'), 0);
});

test('other words under a deleted entry\'s id are a new entry, and the deleted one stays', async (t) => {
  const { store, send, add, del } = await world(t);
  const soup = add('recipe', { title: 'Soup' });
  del(soup);
  assert.equal((await send('POST', RECIPES, { id: soup.id, f_title: 'Stew' })).status, 303);
  assert.equal(store.getEntry('recipe', soup.id), undefined);
  assert.equal(store.countEntries('recipe'), 1);
  assert.equal(store.getDeleted('recipe', soup.id)!.entry.data.title, 'Soup');
});

test('a page from an earlier delete neither brings back nor removes the later one', async (t) => {
  const { store, send, add, del } = await world(t);
  const soup = add('recipe', { title: 'Soup' });
  del(soup);
  await send('POST', `${DELETED}/${soup.id}`, { version: '1' });
  assert.ok(updateEntry(store, 'recipe', soup.id, 2, { title: 'Stew' }).ok);
  assert.ok(deleteEntry(store, 'recipe', soup.id, 3, 'every').ok);

  for (const url of [`${DELETED}/${soup.id}`, `${DELETED}/${soup.id}/remove`]) {
    const res = await send('POST', url, { version: '1' });
    assert.equal(res.status, 422);
    assert.match(res.page, /brought back and deleted again after you opened this page, so nothing was done/);
    assert.match(res.page, /<dd>Stew<\/dd>/);
  }
  assert.equal(store.getDeleted('recipe', soup.id)!.entry.version, 3);
});

test('bringing back twice with something typed the second time says nothing was saved', async (t) => {
  const { store, send, add, del, change } = await world(t);
  const soup = add('recipe', { title: 'Soup' });
  del(soup);
  change((fields) => fields.map((f) => (f.label === 'Note' ? { ...f, required: true } : f)));
  assert.equal((await send('POST', `${DELETED}/${soup.id}`, { version: '1', f_note: 'one' })).status, 303);
  const again = await send('POST', `${DELETED}/${soup.id}`, { version: '1', f_note: 'two' });
  assert.equal(again.status, 422);
  assert.match(again.page, /so your change was not saved/);
  assert.match(again.page, /value="two"/);
  assert.equal(store.getEntry('recipe', soup.id)!.data.note, 'one');
  // And its Save button doesn't write over what's there.
  assert.equal((await send('POST', `${RECIPES}/${soup.id}`, { version: '1', f_note: 'two' })).status, 422);
});

test('one that doesn\'t fit its type any more comes back through the form, with why on the field', async (t) => {
  const { store, send, add, del, change } = await world(t);
  const soup = add('recipe', { title: 'Soup', course: 'soup' });
  del(soup);
  // With the entry deleted, nothing stops either of these.
  change((fields) => [
    ...fields.map((f) => (f.label === 'Course' ? { ...f, choices: f.choices!.filter((c) => c.label !== 'Soup') } : f)),
    { label: 'Serves', kind: 'number', required: true },
  ]);

  const asked = await send('POST', `${DELETED}/${soup.id}`, { version: '1' });
  assert.equal(asked.status, 422);
  assert.match(asked.page, /<h1>Bring back this Recipe entry<\/h1>/);
  assert.match(asked.page, /Not brought back yet\. 2 things to put right\./);
  assert.match(asked.page, /Serves is required\. Fill it in\./);
  assert.match(asked.page, /&quot;Soup&quot; isn&#39;t a choice for &quot;Course&quot; any more\. Pick another, or leave it at No answer yet\./);
  assert.match(asked.page, element('button', 'Save and bring back'));
  assert.ok(asked.page.includes(`<form method="post" action="${DELETED}/${soup.id}"`), asked.page);
  assert.doesNotMatch(asked.page, element('button', 'Save entry'));
  assert.doesNotMatch(asked.page, /Delete this entry/);
  assert.equal(store.getEntry('recipe', soup.id), undefined);

  const done = await send('POST', `${DELETED}/${soup.id}`, { version: '1', f_title: 'Soup', f_note: '', f_course: 'side', f_cook: '', f_serves: '4' });
  assert.equal(done.status, 303);
  assert.deepEqual(store.getEntry('recipe', soup.id)!.data, { title: 'Soup', course: 'side', serves: 4 });
});

test('what it pointed at was deleted too: it says to bring that back first, and then it comes back whole', async (t) => {
  const { store, send, add, del } = await world(t);
  const ana = add('person', { name: 'Ana' });
  const soup = add('recipe', { title: 'Soup', cook: ana.id });
  del(soup);
  // A deleted entry holds nobody back.
  del(ana);

  assert.match((await send('GET', `${DELETED}/${soup.id}`)).page, /<dt>Cook<\/dt><dd>Ana \(deleted\)<\/dd>/);
  const asked = await send('POST', `${DELETED}/${soup.id}`, { version: '1' });
  assert.equal(asked.status, 422);
  assert.match(asked.page, /&quot;Cook&quot; was &quot;Ana&quot;, which is deleted too\. Bring that back first, from the deleted Person entries, then this one\. Or pick another, or leave it at No answer yet\./);

  await send('POST', `/admin/types/person/entries/deleted/${ana.id}`, { version: '1' });
  assert.equal((await send('POST', `${DELETED}/${soup.id}`, { version: '1' })).status, 303);
  assert.equal(store.getEntry('recipe', soup.id)!.data.cook, ana.id);
  assert.equal(store.referrers(ana.id).length, 1);
});

test('what it pointed at was deleted for good: pick another', async (t) => {
  const { store, send, add, del } = await world(t);
  const ana = add('person', { name: 'Ana' });
  const kim = add('person', { name: 'Kim' });
  const soup = add('recipe', { title: 'Soup', cook: ana.id });
  del(soup);
  del(ana);
  store.removeDeleted('person', ana.id);

  assert.match((await send('GET', `${DELETED}/${soup.id}`)).page, /<dt>Cook<\/dt><dd>an entry that has been removed<\/dd>/);
  const asked = await send('POST', `${DELETED}/${soup.id}`, { version: '1' });
  assert.match(asked.page, /What &quot;Cook&quot; pointed at isn&#39;t in &quot;Person&quot; any more\. Pick another, or leave it at No answer yet\./);
  await send('POST', `${DELETED}/${soup.id}`, { version: '1', f_cook: kim.id });
  assert.equal(store.getEntry('recipe', soup.id)!.data.cook, kim.id);
});

test('removed fields come back with it, except a reference to something that has gone', async (t) => {
  const { store, send, add, del, change } = await world(t);
  const ana = add('person', { name: 'Ana' });
  const soup = add('recipe', { title: 'Soup', note: 'kept', cook: ana.id });
  del(soup);
  del(ana);
  change((fields) => fields.filter((f) => f.label !== 'Note' && f.label !== 'Cook'));

  assert.equal((await send('POST', `${DELETED}/${soup.id}`, { version: '1' })).status, 303);
  assert.deepEqual(store.getEntry('recipe', soup.id)!.data, { title: 'Soup', note: 'kept' });
});

test('an entry that points at itself comes back, through the form too', async (t) => {
  const { store, send, add, del, change } = await world(t);
  change((fields) => [...fields, { label: 'Goes with', kind: 'reference', required: false, target: 'recipe' }]);
  const soup = add('recipe', { title: 'Soup' });
  assert.ok(updateEntry(store, 'recipe', soup.id, 1, { goes_with: soup.id }).ok);
  del(store.getEntry('recipe', soup.id)!);
  change((fields) => fields.map((f) => (f.label === 'Note' ? { ...f, required: true } : f)));

  const asked = await send('POST', `${DELETED}/${soup.id}`, { version: '2' });
  assert.ok(asked.page.includes(`<option value="${soup.id}" selected>This entry</option>`), asked.page);
  const done = await send('POST', `${DELETED}/${soup.id}`, { version: '2', f_note: 'x', f_goes_with: soup.id });
  assert.equal(done.status, 303);
  assert.equal(store.getEntry('recipe', soup.id)!.data.goes_with, soup.id);
});

test('removing a field\'s values takes them out of deleted entries too, and they count', async (t) => {
  const { store, send, add, del, change, path, close } = await world(t);
  const soup = add('recipe', { title: 'Soup', note: 'phone-555-0100' });
  del(soup);
  change((fields) => fields.filter((f) => f.label !== 'Note'));
  assert.equal(store.countValues('recipe', 'note'), 1);
  const ask = (await send('GET', '/admin/types/recipe/fields/note/purge')).page;
  assert.match(ask, /from 1 entry\?/);
  assert.match(ask, /1 of them is a deleted entry that can still be brought back\./);

  assert.ok(purgeField(store, 'recipe', 'note', store.getType('recipe')!.version).ok);
  await send('POST', `${DELETED}/${soup.id}`, { version: '1' });
  assert.deepEqual(store.getEntry('recipe', soup.id)!.data, { title: 'Soup' });
  close();
  assert.doesNotMatch(readFileSync(path, 'latin1'), /phone-555-0100/);
});

test('delete for good asks first, and then it is out of the pages and the file', async (t) => {
  const { store, send, add, del, path, close } = await world(t);
  const soup = add('recipe', { title: 'Soup', note: 'phone-555-0100' });
  del(soup);
  const url = `${DELETED}/${soup.id}/remove`;
  const ask = await send('GET', url);
  assert.match(ask.page, /"Soup" and everything saved in it will be gone\. This can't be undone\./);
  assert.equal(store.countDeleted('recipe'), 1);

  const done = await send('POST', url, { version: '1' });
  assert.equal(done.to, `${DELETED}?removed=1`);
  assert.match((await send('GET', done.to)).page, /Deleted for good\./);
  assert.equal((await send('POST', url, { version: '1' })).to, done.to);
  const after = await send('POST', `${DELETED}/${soup.id}`, { version: '1' });
  assert.equal(after.status, 404);
  assert.match(after.page, /It was deleted for good, or more than 30 days ago\./);
  close();
  assert.doesNotMatch(readFileSync(path, 'latin1'), /phone-555-0100/);
});

test('one brought back meanwhile is not removed by an old ask page', async (t) => {
  const { store, send, add, del } = await world(t);
  const soup = add('recipe', { title: 'Soup' });
  del(soup);
  await send('POST', `${DELETED}/${soup.id}`, { version: '1' });
  const res = await send('POST', `${DELETED}/${soup.id}/remove`, { version: '1' });
  assert.equal(res.to, `${RECIPES}/${soup.id}?back=kept`);
  assert.match((await send('GET', res.to)).page, /so it wasn&#39;t deleted for good\./);
  assert.ok(store.getEntry('recipe', soup.id));
});

test('after 30 days it is gone, from the pages at once and from the file at the next write or start', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-01-01T00:00:00Z') });
  const { store, add, del, path, close } = await world(t);
  const soup = add('recipe', { title: 'Soup', note: 'phone-555-0100' });
  del(soup);
  const kept = () => {
    const db = new DatabaseSync(path);
    const { n } = db.prepare('SELECT count(*) AS n FROM past').get() as { n: number };
    db.close();
    return n;
  };

  t.mock.timers.setTime(Date.parse('2026-01-31T00:00:00Z'));
  assert.equal(store.countDeleted('recipe'), 1);
  t.mock.timers.setTime(Date.parse('2026-01-31T00:00:01Z'));
  assert.equal(store.countDeleted('recipe'), 0);
  assert.equal(store.getDeleted('recipe', soup.id), undefined);
  assert.equal(store.countValues('recipe', 'note'), 0);
  assert.equal(kept(), 1);
  add('person', { name: 'Ana' });
  assert.equal(kept(), 0);

  const bread = add('recipe', { title: 'Bread', note: 'phone-555-0199' });
  del(bread);
  close();
  t.mock.timers.setTime(Date.parse('2026-03-31T00:00:00Z'));
  openStore(path).close();
  assert.equal(kept(), 0);
  assert.doesNotMatch(readFileSync(path, 'latin1'), /phone-555-01/);
});

test('twenty to a page, last deleted first', async (t) => {
  const { send, add, del } = await world(t);
  for (let i = 0; i < 22; i++) del(add('recipe', { title: `Dish ${i}` }));
  const first = (await send('GET', DELETED)).page;
  assert.equal([...first.matchAll(/<li><a href="[^"]+\/deleted\//g)].length, 20);
  assert.ok(first.indexOf('Dish 21<') < first.indexOf('Dish 20<'));
  assert.match(first, /22 in all/);
  const older = first.match(/href="([^"]+\?before=\d+)">Older entries/)![1]!;
  const rest = (await send('GET', older)).page;
  assert.match(rest, /Dish 1</);
  assert.match(rest, /Dish 0</);
  assert.doesNotMatch(rest, /Dish 2</);
  assert.doesNotMatch(rest, /Older entries/);
});

test('after what they pointed at was deleted too, the rows still say which is which', async (t) => {
  const { store, send, add, del } = await world(t);
  assert.ok(createType(store, { label: 'Loan', fields: [{ label: 'Borrower', kind: 'reference', required: false, target: 'person' }] }).ok);
  assert.match((await send('GET', '/admin/types/loan/entries')).page, /<p>No entries yet\.<\/p>/);
  const fatima = add('person', { name: 'Fatima' });
  const kim = add('person', { name: 'Kim' });
  const loans = [add('loan', { borrower: fatima.id }), add('loan', { borrower: kim.id })];
  for (const entry of [...loans, fatima, kim]) del(entry);

  const list = (await send('GET', '/admin/types/loan/entries/deleted')).page;
  assert.match(list, /<b>Fatima<\/b>/);
  assert.match(list, /<b>Kim<\/b>/);
  assert.doesNotMatch(list, /Untitled entry/);
});

// The reference kind on the admin's type form: the Points at list. The rules are in reference.test.ts; these go through
// the form, as a person with no JavaScript would.

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildApp } from '../src/app.ts';
import { createEntry } from '../src/entries.ts';
import { openStore, type Store } from '../src/store.ts';
import { changeType, createType } from '../src/types.ts';
import { element } from './markup.ts';

const PASSWORD = 'correct horse';
const HOST = 'localhost:3000';
const ORIGIN = `http://${HOST}`;

async function setUp(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'sallimmang-reference-page-'));
  const store: Store = openStore(join(dir, 'data.sqlite'));
  const app = buildApp({ store, password: PASSWORD, wrongGuessDelayMs: 0 });
  await app.ready();
  t.after(async () => {
    await app.close();
    store.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const form = { host: HOST, origin: ORIGIN, 'content-type': 'application/x-www-form-urlencoded' };
  const login = await app.inject({ method: 'POST', url: '/admin/login', headers: form, payload: `password=${encodeURIComponent(PASSWORD)}` });
  const cookie = String(login.headers['set-cookie']).split(';')[0]!;
  const get = (url: string) => app.inject({ method: 'GET', url, headers: { host: HOST, cookie } });
  const post = (url: string, fields: Record<string, string>) =>
    app.inject({ method: 'POST', url, headers: { ...form, cookie }, payload: new URLSearchParams(fields).toString() });
  return { store, get, post };
}

function addPerson(store: Store): void {
  assert.ok(createType(store, { label: 'Person', fields: [{ label: 'Name', kind: 'text', required: true }] }).ok);
}

const cook = { type_label: 'Recipe', new_label_0: 'Cook', new_kind_0: 'reference' };
const target = (store: Store, field = 'cook') => store.getType('recipe')?.fields.find((f) => f.key === field)?.target;

test('with no type to point at, Reference is not offered', async (t) => {
  const { get } = await setUp(t);
  const page = (await get('/admin/new-type')).body;
  assert.doesNotMatch(page, /value="reference"/);
  assert.doesNotMatch(page, element('label', 'Points at'));
});

test('a reference is made by picking its type, and is asked for one when nothing is picked', async (t) => {
  const { store, get, post } = await setUp(t);
  addPerson(store);
  const page = (await get('/admin/new-type')).body;
  assert.match(page, /<option value="reference">Reference<\/option>/);
  assert.match(page, /<label for="new_target_0">Points at<\/label><br><select id="new_target_0" name="new_target_0"><option value="">Pick a type<\/option><option value="person">Person<\/option>/);
  // The one rule that hides the list unless Kind says Reference, and the two hooks it needs.
  assert.match(page, /option\[value=reference\]:checked\)\) > \.points-at \{ display: none \}/);
  assert.match(page, /<select class="kind" id="new_kind_0"/);
  assert.match(page, /<div class="points-at">/);

  const refused = await post('/admin/types', { ...cook, new_target_0: '' });
  assert.equal(refused.statusCode, 422);
  assert.match(refused.body, /&quot;Cook&quot; needs a type to point at\. Pick one under Points at\./);
  assert.doesNotMatch(refused.body, /Give it &quot;target&quot;/);
  assert.match(refused.body, /<a href="#new_target_0">Points at of &quot;Cook&quot;<\/a>/);
  assert.match(refused.body, /id="new_target_0"[^>]*aria-invalid="true"/);
  assert.equal(store.getType('recipe'), undefined);

  assert.equal((await post('/admin/types', { ...cook, new_target_0: 'person' })).statusCode, 303);
  assert.equal(target(store), 'person');
});

test('a new reference with no Label is asked for one first, and keeps the type that was picked', async (t) => {
  const { store, post } = await setUp(t);
  addPerson(store);
  for (const picked of ['person', '']) {
    const refused = await post('/admin/types', { ...cook, new_label_0: '', new_target_0: picked });
    assert.equal(refused.statusCode, 422);
    assert.match(refused.body, /A new field is filled in but has no Label\./);
    assert.doesNotMatch(refused.body, /needs a type to point at/);
    assert.match(refused.body, /<a href="#new_label_0">/);
    assert.equal(refused.body.includes('<option value="person" selected>'), picked === 'person');
  }
  assert.equal(store.getType('recipe'), undefined);
});

test('a type picked for a kind that was then changed is not sent', async (t) => {
  const { store, post } = await setUp(t);
  addPerson(store);
  const saved = await post('/admin/types', { ...cook, new_kind_0: 'text', new_target_0: 'person' });
  assert.equal(saved.statusCode, 303, saved.body);
  assert.equal(target(store), undefined);
});

test('before the first entry the target can be changed, and a refused form keeps what was picked', async (t) => {
  const { store, get, post } = await setUp(t);
  addPerson(store);
  assert.ok(createType(store, { label: 'Shop', fields: [{ label: 'Name', kind: 'text', required: true }] }).ok);
  assert.equal((await post('/admin/types', { ...cook, new_target_0: 'person' })).statusCode, 303);
  // No blank in a saved reference's list: sent empty it would keep Person, under a page saying Saved.
  assert.match((await get('/admin/types/recipe')).body, /<select id="target_cook" name="target_cook"><option value="person" selected>Person<\/option>/);

  const change = { version: '1', type_label: '', keep_cook: 'on', label_cook: 'Cook', kind_cook: 'reference', target_cook: 'shop' };
  const refused = await post('/admin/types/recipe', change);
  assert.equal(refused.statusCode, 422);
  assert.match(refused.body, /<option value="shop" selected>Shop<\/option>/);

  assert.equal((await post('/admin/types/recipe', { ...change, type_label: 'Recipe' })).statusCode, 303);
  assert.equal(target(store), 'shop');
});

test('with entries, what a reference points at is said and not asked, and a new reference can still be added', async (t) => {
  const { store, get, post } = await setUp(t);
  addPerson(store);
  assert.equal((await post('/admin/types', { ...cook, new_target_0: 'person' })).statusCode, 303);
  assert.ok(createEntry(store, 'recipe', {}).ok);

  const page = (await get('/admin/types/recipe')).body;
  assert.match(page, /<p>Points at: Person\. Fixed, because the type already has entries\.<\/p>/);
  assert.doesNotMatch(page, /name="target_cook"/);
  assert.match(page, /name="new_target_0"/);

  const change = { version: '1', type_label: 'Recipe', keep_cook: 'on', label_cook: 'Cook', new_label_0: 'Taster', new_kind_0: 'reference', new_target_0: 'person' };
  const saved = await post('/admin/types/recipe', change);
  assert.equal(saved.statusCode, 303, saved.body);
  assert.equal(target(store), 'person');
  assert.equal(target(store, 'taster'), 'person');
});

test('a form opened before the first entry is refused a new target, with no link to a box that is gone', async (t) => {
  const { store, post } = await setUp(t);
  addPerson(store);
  assert.ok(createType(store, { label: 'Shop', fields: [{ label: 'Name', kind: 'text', required: true }] }).ok);
  assert.equal((await post('/admin/types', { ...cook, new_target_0: 'person' })).statusCode, 303);
  assert.ok(createEntry(store, 'recipe', {}).ok);

  const refused = await post('/admin/types/recipe', { version: '1', type_label: 'Recipe', keep_cook: 'on', label_cook: 'Cook', kind_cook: 'reference', target_cook: 'shop' });
  assert.equal(refused.statusCode, 422);
  assert.match(refused.body, /that&#39;s frozen/);
  assert.doesNotMatch(refused.body, /href="#target_cook"/);
  assert.match(refused.body, /Points at: Person\. Fixed/);
  assert.equal(target(store), 'person');
});

test('a removed reference hides Points at until Bring back is ticked', async (t) => {
  const { store, get, post } = await setUp(t);
  addPerson(store);
  assert.equal((await post('/admin/types', { ...cook, new_target_0: 'person' })).statusCode, 303);
  assert.equal((await post('/admin/types/recipe', { version: '1', type_label: 'Recipe', label_cook: 'Cook', kind_cook: 'reference', target_cook: 'person' })).statusCode, 303);
  const page = (await get('/admin/types/recipe')).body;
  assert.match(page, /name="back_cook"/);
  assert.match(page, /fieldset:has\(> p > input\[name\^=back_\]:not\(:checked\)\) > :is\(\.choices, \.points-at\) \{ display: none \}/);
});

test('two types with the same name are told apart by their keys', async (t) => {
  const { store, get } = await setUp(t);
  addPerson(store);
  assert.ok(createType(store, { key: 'guest', label: 'Person', fields: [] }).ok);
  const page = (await get('/admin/new-type')).body;
  assert.match(page, />Person \(person\)<\/option>/);
  assert.match(page, />Person \(guest\)<\/option>/);
});

test('two entries with one name are told apart in the list and in a refused type change, and a lone one is left alone', async (t) => {
  const { store, get, post } = await setUp(t);
  const fields = [
    { label: 'Name', kind: 'text' as const, required: true },
    { label: 'Town', kind: 'text' as const, required: false },
  ];
  assert.ok(createType(store, { label: 'Person', fields }).ok);
  assert.ok(createEntry(store, 'person', { name: 'Ana', town: 'Busan' }).ok);
  assert.ok(createEntry(store, 'person', { name: 'Ana', town: 'Seoul' }).ok);
  assert.ok(createEntry(store, 'person', { name: 'Bo', town: 'Daegu' }).ok);

  const list = (await get('/admin/types/person/entries')).body;
  assert.match(list, /<b>Ana, Busan<\/b><span class="hush">, <\/span><span class="when">saved /);
  assert.match(list, /<b>Ana, Seoul<\/b><span class="hush">, <\/span><span class="when">saved /);
  assert.match(list, /<b>Bo<\/b><span class="hush">, <\/span><span class="when">saved /);

  // Making a field required that nobody has stops at all three, by name.
  const person = store.getType('person')!;
  const refused = await post('/admin/types/person', {
    version: String(person.version),
    type_label: 'Person',
    label_name: 'Name',
    required_name: 'on',
    label_town: 'Town',
    new_label_0: 'Age',
    new_kind_0: 'number',
    new_required_0: 'on',
  });
  assert.equal(refused.statusCode, 422);
  assert.match(refused.body, />Ana, Busan<\/a>/);
  assert.match(refused.body, />Ana, Seoul<\/a>/);
  assert.match(refused.body, />Bo<\/a>/);
});

test('the delete page shows what the entry holds, not only its name, and a stale one says nothing will go', async (t) => {
  const { store, get, post } = await setUp(t);
  const fields = [
    { label: 'Name', kind: 'text' as const, required: true },
    { label: 'Town', kind: 'text' as const, required: false },
    { label: 'Regular', kind: 'yes_no' as const, required: false },
    { label: 'Note', kind: 'long_text' as const, required: false },
  ];
  assert.ok(createType(store, { label: 'Person', fields }).ok);
  const busan = createEntry(store, 'person', { name: 'Ana', town: 'Busan', regular: false, note: 'x'.repeat(100) });
  assert.ok(busan.ok);
  assert.ok(createType(store, { label: 'Visit', fields: [{ label: 'Who', kind: 'reference', target: 'person', required: true }] }).ok);
  const visit = createEntry(store, 'visit', { who: busan.entry.id });
  assert.ok(visit.ok);

  const url = `/admin/types/person/entries/${busan.entry.id}/delete`;
  const { body } = await get(url);
  assert.match(body, /<p>"Ana" will be kept for 30 days under Deleted entries/);
  assert.match(body, /<dt>Town<\/dt><dd>Busan<\/dd><dt>Regular<\/dt><dd>No<\/dd><dt>Note<\/dt><dd>x{80}…<\/dd><dt>Saved<\/dt><dd>\d+ \w{3} \d{4}, \d\d:\d\d UTC<\/dd><\/dl>/);
  // A reference is shown by name, never by its id.
  assert.match((await get(`/admin/types/visit/entries/${visit.entry.id}/delete`)).body, /<dt>Who<\/dt><dd>Ana<\/dd>/);

  const stale = await post(url, { version: '0' });
  assert.equal(stale.statusCode, 422);
  assert.match(stale.body, /so nothing was deleted/);
  assert.doesNotMatch(stale.body, /will be kept|<dl\b/);
  assert.doesNotMatch(stale.body, element('button', 'Delete entry'));

  // A removed field's value goes with the entry, so the page says it's there.
  const person = store.getType('person')!;
  const kept = person.fields.filter((f) => f.key !== 'town').map(({ key, label, kind }) => ({ from: key, label, kind, required: false }));
  assert.ok(changeType(store, 'person', { version: person.version, label: 'Person', fields: kept }).ok);
  assert.match((await get(url)).body, /<dt>Note<\/dt><dd>x{80}…<\/dd><dt>Town \(removed field\)<\/dt><dd>Busan<\/dd><dt>Saved<\/dt>/);
});

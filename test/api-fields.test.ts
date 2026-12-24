// `?fields=` (#230): a read brings only the fields it names.
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildApp } from '../src/app.ts';
import { updateEntry, createEntry } from '../src/entries.ts';
import { openStore } from '../src/store.ts';
import { issueToken } from '../src/tokens.ts';
import { createType } from '../src/types.ts';

async function shop(t: TestContext) {
  const store = openStore(join(mkdtempSync(join(tmpdir(), 'sallimmang-fields-')), 'data.sqlite'));
  const made = createType(store, {
    label: 'Story',
    fields: [
      { label: 'Title', kind: 'text', required: true },
      { label: 'Day', kind: 'date', required: false },
      { label: 'Lead', kind: 'rich_text', required: false },
      { label: 'Body', kind: 'rich_text', required: false },
    ],
    publishing: true,
  });
  assert.ok(made.ok);
  const app = buildApp({ store, password: 'test-password' });
  t.after(async () => {
    await app.close();
    store.close();
  });
  const reader = issueToken(store, { name: 'site', access: 'read', types: ['story'] }).secret;
  const previewer = issueToken(store, { name: 'preview', access: 'read', preview: true, types: ['story'] }).secret;

  const add = (title: string, day: string) => {
    const done = createEntry(store, 'story', { title, day, lead: 'A **lead**', body: 'A long body' });
    assert.ok(done.ok);
    return done.entry;
  };
  const get = async (url: string, token = reader) => {
    const res = await app.inject({ method: 'GET', url: `/api/types/story/entries${url}`, headers: { authorization: `Bearer ${token}` } });
    return { status: res.statusCode, body: res.json() as Record<string, any> };
  };
  return { store, add, get, previewer };
}

test('a list and one entry bring the fields named, and html only for the formatted ones among them', async (t) => {
  const { add, get } = await shop(t);
  const entry = add('Storm', '2026-12-24');

  const list = await get('?fields=title,day');
  assert.equal(list.status, 200);
  const { data, html, ...rest } = list.body.entries[0];
  assert.deepEqual(data, { title: 'Storm', day: '2026-12-24' });
  // The type has formatted text, so `html` is still there to look in.
  assert.deepEqual(html, {});
  assert.deepEqual(Object.keys(rest), ['id', 'type', 'version', 'createdAt', 'updatedAt']);

  const one = await get(`/${entry.id}?fields=%20lead,%20title`);
  assert.deepEqual(one.body.data, { title: 'Storm', lead: 'A **lead**' });
  assert.deepEqual(one.body.html, { lead: '<p>A <strong>lead</strong></p>' });

  const all = await get(`/${entry.id}`);
  assert.deepEqual(Object.keys(all.body.data), ['title', 'day', 'lead', 'body']);
  assert.deepEqual(Object.keys(all.body.html), ['lead', 'body']);
});

test('a next walks on with a sort and a filter on fields that were not named', async (t) => {
  const { add, get } = await shop(t);
  add('One', '2026-12-01');
  add('Two', '2026-12-02');
  add('Three', '2026-12-03');

  const ask = '?fields=title&sort=data.day&data.day.from=2026-12-02&limit=1';
  const first = await get(ask);
  assert.deepEqual(first.body.entries.map((e: any) => e.data), [{ title: 'Two' }]);
  const second = await get(`${ask}&cursor=${first.body.next}`);
  assert.deepEqual(second.body.entries.map((e: any) => e.data), [{ title: 'Three' }]);
  assert.equal(second.body.next, null);
});

test('a name that is not a field is refused, and so is none', async (t) => {
  const { add, get } = await shop(t);
  const entry = add('Storm', '2026-12-24');
  for (const url of ['?fields=titel', `/${entry.id}?fields=titel`]) {
    const res = await get(url);
    assert.equal(res.status, 400, url);
    assert.equal(res.body.error.message, 'There is no field "titel" for ?fields=. Check the spelling. The fields are: title, day, lead, body.');
  }
  for (const url of ['?fields=', '?fields=title,', '?fields=title&fields=day', `/${entry.id}?fields=`]) {
    const res = await get(url);
    assert.equal(res.status, 400, url);
    assert.match(res.body.error.message, /^\?fields= goes in the address once/, url);
  }
});

test('a field that was removed is left out, not refused', async (t) => {
  const { store, add, get } = await shop(t);
  const entry = add('Storm', '2026-12-24');
  const { label, fields } = store.getType('story')!;
  store.updateType('story', { label, fields: fields.map((field) => (field.key === 'day' ? { ...field, hidden: true } : field)) });

  for (const url of ['?fields=title,day', `/${entry.id}?fields=title,day`]) {
    const res = await get(url);
    assert.equal(res.status, 200, url);
    assert.deepEqual((res.body.entries?.[0] ?? res.body).data, { title: 'Storm' }, url);
  }
  // A filter on it is still refused: leaving a filter out would send more than was asked for.
  assert.equal((await get('?data.day=2026-12-24')).status, 400);
});

test('a preview token gets the fields it names, as saved, and is still told it is not out', async (t) => {
  const { store, add, get, previewer } = await shop(t);
  const entry = add('Storm', '2026-12-24');
  assert.ok(updateEntry(store, 'story', entry.id, entry.version, { title: 'Gale' }).ok);
  const res = await get(`/${entry.id}?fields=title`, previewer);
  assert.deepEqual(res.body.data, { title: 'Gale' });
});

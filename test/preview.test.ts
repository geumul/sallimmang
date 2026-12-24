// A preview token (#248): it reads an entry as it would be with everything saved published. Every other token reads
// what it always did.

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { sentBoxes, valuesOf } from '../src/admin-entries.ts';
import { deleteEntry, restoreEntry, updateEntry } from '../src/entries.ts';
import { markOf } from '../src/marks.ts';
import { previewOf } from '../src/preview.ts';
import { addWaiting, bringBack, publish, saveWaiting, throwAway } from '../src/publishing.ts';
import type { Data, Entry } from '../src/store.ts';
import { issueToken } from '../src/tokens.ts';
import { changeType, createType, type FieldChange } from '../src/types.ts';
import { world } from './world.ts';

const picture = (bytes: string) => ({ mime: 'image/jpeg', width: 4, height: 3, bytes: Buffer.from(bytes) });

async function shop(t: TestContext) {
  const kit = await world(t);
  const { store, app } = kit;
  const fields: FieldChange[] = [
    { label: 'Name', kind: 'text', required: true },
    { label: 'Price', kind: 'number', required: false },
    { label: 'Goes with', kind: 'reference', required: false, target: 'dish', key: 'with' },
    { label: 'Photo', kind: 'picture', required: false },
    { label: 'Story', kind: 'rich_text', required: false },
  ];
  assert.ok(createType(store, { label: 'Dish', fields, publishing: true }).ok);

  const token = (access: 'read' | 'read+write', types: string[], preview = false) =>
    issueToken(store, { name: preview ? 'preview' : access, access, preview, types }).secret;
  const reader = token('read', ['dish']);
  const previewer = token('read', ['dish'], true);
  const get = async (secret: string | undefined, url: string, headers: Record<string, string> = {}) => {
    const res = await app.inject({ method: 'GET', url, headers: { ...(secret ? { authorization: `Bearer ${secret}` } : {}), ...headers } });
    return { status: res.statusCode, body: res.body, headers: res.headers, json: () => res.json() as Record<string, any> };
  };
  const one = (secret: string, id: string) => get(secret, `/api/types/dish/entries/${id}`);

  const type = () => store.getType('dish')!;
  // Save, don't publish, from a form that shows everything as it is now.
  const save = (id: string, typed: Record<string, string>) => {
    const entry = store.getEntry('dish', id);
    const waiting = store.getWaiting('dish', id);
    const page: Entry = entry ?? { id, type: 'dish', version: 0, data: {}, createdAt: '', updatedAt: '' };
    const shown = valuesOf(type(), { ...page, data: { ...entry?.data, ...waiting?.data } });
    const sent = new URLSearchParams();
    for (const [key, text] of shown) {
      sent.set(`m_${key}`, markOf(text));
      if (key !== 'photo') sent.set(`f_${key}`, typed[key] ?? text);
      else {
        const box = text === '' ? { id: '', description: '' } : (JSON.parse(text) as { id: string; description: string });
        sent.set('f_photo', typed.photo ?? box.id);
        sent.set('d_photo', typed.photo === undefined ? box.description : 'Dal');
      }
    }
    return saveWaiting(store, 'dish', id, sentBoxes(type(), sent), (of) => valuesOf(type(), of));
  };
  const saved = (id: string, typed: Record<string, string>) => {
    const done = save(id, typed);
    assert.ok(done.ok, JSON.stringify(done));
  };
  const added = (data: Data) => {
    const done = addWaiting(store, 'dish', data);
    assert.ok(done.ok, JSON.stringify(done));
    return done.id;
  };
  return { ...kit, token, reader, previewer, get, one, type, save, saved, added };
}

test('by id it reads what is saved over what is out, and says so; a read token reads what it did', async (t) => {
  const { store, add, reader, previewer, one, saved } = await shop(t);
  const soup = add('dish', { name: 'Soup', price: 5 });
  const before = await one(reader, soup.id);

  const same = await one(previewer, soup.id);
  assert.deepEqual(same.json(), before.json());
  assert.ok(!('unpublished' in same.json()));
  assert.equal(same.headers['cache-control'], 'no-store');

  saved(soup.id, { price: '7', story: 'Very **good**' });
  const preview = (await one(previewer, soup.id)).json();
  assert.equal(preview.data.price, 7);
  assert.equal(preview.data.name, 'Soup');
  assert.match(preview.html.story, /<strong>good<\/strong>/);
  assert.equal(preview.unpublished, true);
  assert.equal(preview.version, soup.version);
  assert.equal((await one(reader, soup.id)).body, before.body);

  // A required box can be empty, and what's published over meanwhile shows through where nothing waits.
  saved(soup.id, { name: '' });
  assert.ok(updateEntry(store, 'dish', soup.id, soup.version, { name: 'Broth' }).ok);
  assert.equal((await one(previewer, soup.id)).json().data.name, null);
  assert.equal((await one(reader, soup.id)).json().data.name, 'Broth');
});

test('what waits and matches what is out is not called unpublished', async (t) => {
  const { store, add, previewer, one, saved } = await shop(t);
  const soup = add('dish', { name: 'Soup', price: 5 });
  saved(soup.id, { price: '7' });
  assert.ok(updateEntry(store, 'dish', soup.id, soup.version, { price: 7 }).ok);
  assert.ok(store.getWaiting('dish', soup.id));
  assert.ok(!('unpublished' in (await one(previewer, soup.id)).json()));
});

test('a new entry that is not published is there, until it is thrown away or deleted', async (t) => {
  const { store, reader, previewer, one, added } = await shop(t);
  const id = added({ price: 3 });
  const got = (await one(previewer, id)).json();
  assert.deepEqual([got.id, got.version, got.unpublished, got.data.name, got.data.price], [id, 0, true, null, 3]);
  assert.equal((await one(reader, id)).status, 404);

  const thrown = throwAway(store, 'dish', id, store.getWaiting('dish', id)!.version);
  assert.ok(thrown.ok);
  assert.equal((await one(previewer, id)).status, 404);

  const second = added({ name: 'Stew' });
  assert.ok(store.deleteNewEntry('dish', second, store.getWaiting('dish', second)!.version).ok);
  assert.equal((await one(previewer, second)).status, 404);
});

test('a deleted entry is not found, whatever waits for it', async (t) => {
  const { store, add, previewer, one, saved } = await shop(t);
  const soup = add('dish', { name: 'Soup' });
  saved(soup.id, { price: '7' });
  assert.ok(deleteEntry(store, 'dish', soup.id, soup.version, 'every', 'admin').ok);
  assert.equal((await one(previewer, soup.id)).status, 404);
});

test('something waiting that points at what is gone is empty, not an id that leads nowhere', async (t) => {
  const { store, add, previewer, one, saved } = await shop(t);
  const bread = add('dish', { name: 'Bread' });
  const soup = add('dish', { name: 'Soup' });
  saved(soup.id, { with: bread.id });
  assert.equal((await one(previewer, soup.id)).json().data.with, bread.id);
  // A delete is refused while something waits on it (#276), so it's taken past the rules, as an old file has it.
  assert.ok(store.deleteEntry('dish', bread.id, bread.version).ok);
  const got = (await one(previewer, soup.id)).json();
  assert.equal(got.data.with, null);
  assert.ok(!('unpublished' in got));
});

test('a new entry that points at another new one keeps it', async (t) => {
  const { previewer, one, added } = await shop(t);
  const bread = added({ name: 'Bread' });
  const soup = added({ name: 'Soup', with: bread });
  assert.equal((await one(previewer, soup)).json().data.with, bread);
});

test('a picture that was published over is not handed out again, though its bytes are still kept', async (t) => {
  const { store, add, previewer, get, one, saved } = await shop(t);
  const soup = add('dish', { name: 'Soup' });
  const out = async (bytes: string) => {
    saved(soup.id, { photo: store.holdPicture('dish', 'photo', picture(bytes)) });
    const waiting = store.getWaiting('dish', soup.id)!.version;
    assert.ok(publish(store, 'dish', soup.id, { waiting, entry: store.getEntry('dish', soup.id)!.version }).ok);
    const { id } = store.getEntry('dish', soup.id)!.data.photo as { id: string };
    return { id, url: (await one(previewer, soup.id)).json().data.photo.url as string };
  };
  const first = await out('first');
  await out('second');
  assert.ok(store.pictureBytes(first.id));
  assert.equal((await get(previewer, first.url)).status, 404);
});

test('something waiting in a removed field is not called unpublished', async (t) => {
  const { store, add, previewer, one, type, saved } = await shop(t);
  const soup = add('dish', { name: 'Soup', price: 5 });
  saved(soup.id, { price: '7' });
  const fields = type().fields.filter((f) => f.key !== 'price').map((f) => ({ from: f.key, label: f.label, kind: f.kind, required: f.required, ...(f.target ? { target: f.target } : {}) }));
  assert.ok(changeType(store, 'dish', { version: type().version, label: 'Dish', fields }).ok);
  assert.ok(Object.hasOwn(store.getWaiting('dish', soup.id)!.data, 'price'));
  assert.ok(!('unpublished' in (await one(previewer, soup.id)).json()));
});

test('it only reads, by id, its own types, and never from a web page', async (t) => {
  const { app, add, previewer, get, one, token } = await shop(t);
  const soup = add('dish', { name: 'Soup' });

  const list = await get(previewer, '/api/types/dish/entries');
  assert.equal(list.status, 403);
  assert.match(list.json().error.message, /by its id/);

  const write = await app.inject({
    method: 'PATCH',
    url: `/api/types/dish/entries/${soup.id}`,
    headers: { authorization: `Bearer ${previewer}`, 'content-type': 'application/json' },
    payload: JSON.stringify({ version: 1, data: { name: 'Stew' } }),
  });
  assert.equal(write.statusCode, 403);

  const page = await get(previewer, `/api/types/dish/entries/${soup.id}`, { host: 'localhost:3000', origin: 'https://example.com' });
  assert.equal(page.status, 403);
  assert.match(page.json().error.message, /preview token doesn't work in a web page/);

  assert.equal((await one(token('read', ['person'], true), soup.id)).status, 403);
});

test('a picture that is not published goes to a preview token for its type, and to nobody else', async (t) => {
  const { store, add, reader, previewer, get, one, token, saved, added } = await shop(t);
  const soup = add('dish', { name: 'Soup' });
  saved(soup.id, { photo: store.holdPicture('dish', 'photo', picture('new')) });
  const url = (await one(previewer, soup.id)).json().data.photo.url as string;

  const got = await get(previewer, url);
  assert.equal(got.status, 200);
  assert.equal(got.body, 'new');
  assert.equal(got.headers['cache-control'], 'no-store');

  const elsewhere = token('read', ['person'], true);
  for (const secret of [undefined, reader, elsewhere, 'slm_nothing']) assert.equal((await get(secret, url)).status, 404);
  assert.equal((await get(previewer, url, { host: 'localhost:3000', origin: 'https://example.com' })).status, 404);

  // On a new one too, and gone with what's thrown away.
  const id = added({ photo: { id: store.holdPicture('dish', 'photo', picture('draft')), description: 'Dal' } });
  const other = (await one(previewer, id)).json().data.photo.url as string;
  assert.equal((await get(previewer, other)).body, 'draft');
  assert.ok(throwAway(store, 'dish', id, store.getWaiting('dish', id)!.version).ok);
  assert.equal((await get(previewer, other)).status, 404);
});

test('a picture of a removed field, or one only held for a form, is not for a preview token', async (t) => {
  const { store, previewer, get, type, added } = await shop(t);
  const held = store.holdPicture('dish', 'photo', picture('held'));
  assert.equal((await get(previewer, `/pictures/${held}`)).status, 404);

  const id = added({ photo: { id: held, description: 'Dal' } });
  const stored = (store.getWaiting('dish', id)!.data.photo as { id: string }).id;
  assert.equal((await get(previewer, `/pictures/${stored}`)).status, 200);
  const fields = type().fields.filter((f) => f.key !== 'photo').map((f) => ({ from: f.key, label: f.label, kind: f.kind, required: f.required, ...(f.target ? { target: f.target } : {}) }));
  assert.ok(changeType(store, 'dish', { version: type().version, label: 'Dish', fields }).ok);
  assert.equal((await get(previewer, `/pictures/${stored}`)).status, 404);
});

test('the admin makes one only while something can be saved without publishing, and calls it Preview', async (t) => {
  const { send, store, type } = await shop(t);
  const page = await send('GET', '/admin/tokens');
  assert.match(page.page, /value="preview"/);
  const made = await send('POST', '/admin/tokens', { name: 'site preview', access: 'preview', types: 'dish' });
  assert.equal(made.status, 200);
  const kept = store.listTokens().find((token) => token.name === 'site preview')!;
  assert.deepEqual([kept.access, kept.preview, kept.types], ['read', true, ['dish']]);
  assert.match((await send('GET', '/admin/tokens')).page, /<b>site preview<\/b> <span class="when">preview, made/);
  assert.match((await send('GET', `/admin/tokens/${kept.id}/revoke`)).page, /<dt>Access<\/dt><dd>Preview<\/dd>/);

  const nameless = await send('POST', '/admin/tokens', { name: '', access: 'preview', types: 'dish' });
  assert.match(nameless.page, /value="preview" checked/);

  assert.ok(changeType(store, 'dish', { version: type().version, label: 'Dish', publishing: false, fields: type().fields.map((f) => ({ from: f.key, label: f.label, kind: f.kind, required: f.required, ...(f.target ? { target: f.target } : {}) })) }).ok);
  assert.doesNotMatch((await send('GET', '/admin/tokens')).page, /value="preview"/);
  const late = await send('POST', '/admin/tokens', { name: 'late', access: 'preview', types: 'dish' });
  assert.equal(late.status, 422);
  assert.match(late.page, /none does now/);
});

// Saves, publishes, throwing away and bringing back, deletes, new ones and a script's writes, at random. After each:
// a read token is told nothing about what only waits, and the preview token what Publish would send.
test('a random walk: the read token never sees what waits, and the preview token what Publish would send', async (t) => {
  const { store, add, reader, previewer, get, one, save, type } = await shop(t);
  let seed = 7;
  const random = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
  const pick = <T>(all: readonly T[]): T => all[random(all.length)]!;

  const ids = [add('dish', { name: 'Soup' }).id, add('dish', { name: 'Bread', price: 2 }).id];
  const box = () =>
    pick<[string, () => string]>([
      ['name', () => pick(['Soup', 'Stew', 'Bread', ''])],
      ['price', () => pick(['1', '2', ''])],
      ['with', () => pick([...ids, ''])],
      ['photo', () => pick([store.holdPicture('dish', 'photo', picture('p')), ''])],
      ['story', () => pick(['Hot', '**Cold**', ''])],
    ]);
  // Everything a read token can be told.
  const told = async () => {
    const all = [(await get(reader, '/api/types/dish/entries?limit=200')).body];
    for (const id of ids) all.push((await one(reader, id)).body);
    return all;
  };

  class Back {
    out: Entry | undefined;
  }
  // What publishing would make of it, tried and taken back. Nothing when Publish is refused.
  const wouldSend = (id: string): Entry | undefined => {
    const waiting = store.getWaiting('dish', id);
    if (!waiting) return undefined;
    const back = new Back();
    try {
      store.transaction(() => {
        if (publish(store, 'dish', id, { waiting: waiting.version, entry: store.getEntry('dish', id)?.version, unpublished: store.getUnpublished(id)?.n }).ok) {
          back.out = store.getEntry('dish', id);
        }
        throw back;
      });
    } catch (error) {
      if (error !== back) throw error;
    }
    return back.out;
  };

  const did = { quiet: 0, compared: 0, waiting: 0 };
  for (let step = 0; step < 300; step++) {
    const id = pick(ids);
    const entry = store.getEntry('dish', id);
    const waiting = store.getWaiting('dish', id);
    const before = await told();
    // Whether what apps get is meant to stay as it was.
    let quiet = true;
    switch (pick(['save', 'save', 'save', 'publish', 'throw', 'back', 'delete', 'restore', 'add', 'script'])) {
      case 'save': {
        const [key, value] = box();
        if (entry || waiting?.isNew) save(id, { [key]: value() });
        break;
      }
      case 'publish':
        quiet = false;
        publish(store, 'dish', id, { waiting: waiting?.version ?? 0, entry: entry?.version, unpublished: store.getUnpublished(id)?.n });
        break;
      case 'throw':
        if (waiting) throwAway(store, 'dish', id, waiting.version);
        break;
      case 'back': {
        const thrown = store.listThrown('dish', id)[0];
        if (thrown) bringBack(store, 'dish', thrown.version);
        break;
      }
      case 'delete':
        if (entry) {
          quiet = false;
          deleteEntry(store, 'dish', id, entry.version, 'every', 'admin');
        } else if (waiting?.isNew) store.deleteNewEntry('dish', id, waiting.version);
        break;
      case 'restore': {
        const gone = store.getDeleted('dish', id);
        if (gone?.neverOut) store.bringBackNewEntry('dish', id, gone.entry.version);
        // It's unpublished when it's back (#295), so apps are told nothing new.
        else if (gone) restoreEntry(store, 'dish', id, gone.entry.version, {});
        break;
      }
      case 'add': {
        const [key, value] = box();
        const made = addWaiting(store, 'dish', key === 'photo' ? {} : { [key]: value() });
        if (made.ok) ids.push(made.id);
        break;
      }
      case 'script':
        quiet = false;
        if (entry) updateEntry(store, 'dish', id, entry.version, { price: random(5) });
        break;
    }

    if (quiet) {
      // A new id has nothing to have been told about.
      assert.deepEqual((await told()).slice(0, before.length), before, `step ${step}`);
      did.quiet++;
    }
    for (const each of ids) {
      const got = await one(previewer, each);
      const live = store.getEntry('dish', each);
      const now = store.getWaiting('dish', each);
      if (!live && !now?.isNew) {
        assert.equal(got.status, 404, `step ${step}`);
        continue;
      }
      assert.equal(got.status, 200, `step ${step} ${got.body}`);
      const off = store.getUnpublished(each) !== undefined;
      if (!now && off) {
        assert.equal(got.json().unpublished, true, `step ${step}`);
        continue;
      }
      if (!now) {
        assert.equal(got.body, (await one(reader, each)).body, `step ${step}`);
        continue;
      }
      did.waiting++;
      const sends = wouldSend(each);
      if (!sends) continue;
      did.compared++;
      const previewed = previewOf(store, type(), each)!;
      for (const { key } of type().fields) {
        assert.deepEqual(previewed.entry.data[key] ?? null, sends.data[key] ?? null, `step ${step} ${key}`);
        if (key !== 'photo' && key !== 'story') assert.deepEqual(got.json().data[key], sends.data[key] ?? null, `step ${step} ${key}`);
      }
      const differs = !live || off || type().fields.some(({ key }) => JSON.stringify(live.data[key] ?? null) !== JSON.stringify(sends.data[key] ?? null));
      assert.equal(got.json().unpublished ?? false, differs, `step ${step}`);
    }
  }
  // The walk went where it was meant to.
  assert.ok(did.quiet > 100 && did.compared > 100 && did.waiting > did.compared, JSON.stringify(did));
});

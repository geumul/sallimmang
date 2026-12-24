// Taking an entry off the site (#295): the store and the API. The pages are in unpublish-page.test.ts.

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { restoreEntry, updateEntry } from '../src/entries.ts';
import { publish, saveAndPublish, saveWaiting, unpublish, type WaitingBox } from '../src/publishing.ts';
import { markOf } from '../src/marks.ts';
import { valuesOf } from '../src/admin-entries.ts';
import { issueToken } from '../src/tokens.ts';
import type { Data, Entry } from '../src/store.ts';
import { changeType, createType, type FieldChange } from '../src/types.ts';
import { world } from './world.ts';

const photoBytes = { mime: 'image/jpeg', width: 4, height: 3, bytes: Buffer.from('a photo') };

const fields: FieldChange[] = [
  { label: 'Title', kind: 'text', required: true },
  { label: 'Slug', kind: 'text', required: false, unique: true },
  { label: 'Follows', kind: 'reference', required: false, target: 'article' },
  { label: 'Photo', kind: 'picture', required: false },
  { label: 'Story', kind: 'rich_text', required: false },
];

async function paper(t: TestContext) {
  const kit = await world(t);
  const { store, app } = kit;
  assert.ok(createType(store, { label: 'Article', fields, publishing: true }).ok);
  const reader = issueToken(store, { name: 'site', access: 'read', types: 'every' }).secret;
  const writer = issueToken(store, { name: 'sync', access: 'read+write', types: 'every' }).secret;
  const previewer = issueToken(store, { name: 'preview', access: 'read', preview: true, types: 'every' }).secret;
  const call = async (secret: string, method: 'GET' | 'POST' | 'PATCH' | 'DELETE', url: string, body?: object) => {
    const res = await app.inject({
      method,
      url: `/api/types/article/entries${url}`,
      headers: { authorization: `Bearer ${secret}`, ...(body ? { 'content-type': 'application/json' } : {}) },
      payload: body && JSON.stringify(body),
    });
    return { status: res.statusCode, body: res.body === '' ? undefined : res.json() };
  };
  const picture = async (id: string) => (await app.inject({ url: `/pictures/${id}` })).statusCode;
  const get = (id: string) => store.getEntry('article', id)!;
  const off = (entry: Entry) => assert.deepEqual(unpublish(store, 'article', entry.id, 'admin'), { ok: true, already: false });
  // Publish, pressed on a page that shows everything as it is now.
  const seen = (id: string) => ({
    waiting: store.getWaiting('article', id)?.version ?? 0,
    entry: store.getEntry('article', id)?.version,
    unpublished: store.getUnpublished(id)?.n,
  });
  const on = (entry: Entry) => assert.deepEqual(publish(store, 'article', entry.id, seen(entry.id)), { ok: true, id: entry.id });

  // A story with a photo and a picture in its text, and a follow-up that points at it.
  const held = store.holdPicture('article', 'photo', photoBytes);
  const inText = store.holdPicture('article', 'story', photoBytes);
  const story = kit.add('article', { title: 'Storm', slug: 'storm', photo: { id: held, description: 'Rain' }, story: `![Hail](picture:${inText})` });
  const after = kit.add('article', { title: 'After the storm', follows: story.id });
  return { ...kit, reader, writer, previewer, call, picture, get, off, on, seen, story, after, pictures: [held, inText] };
}

test('apps stop getting it: by id, in lists, through what points at it and at its pictures, and Publish puts it back', async (t) => {
  const { app, store, reader, previewer, call, picture, get, off, on, story, after, pictures } = await paper(t);
  const before = (await call(reader, 'GET', `/${story.id}`)).body;
  off(story);
  assert.equal(store.getUnpublished(story.id)!.by, 'admin');
  // Nothing on it changed.
  assert.deepEqual(get(story.id), story);

  // To a token that reads, it's the same answer as for one that was never there.
  const gone = await call(reader, 'GET', `/${story.id}`);
  assert.equal(gone.status, 404);
  assert.equal(gone.body.error.code, undefined);
  assert.match(gone.body.error.message, /^Not found: there is no "article" entry with id ".*"\. It may have been deleted\.$/);
  const listed = async (query: string) => (await call(reader, 'GET', query)).body.entries.map((entry: Entry) => entry.id);
  assert.deepEqual(await listed(''), [after.id]);
  assert.deepEqual(await listed('?data.title=Storm'), []);
  assert.deepEqual(await listed('?data.slug=storm'), []);
  // Asking who follows it would say what the boxes don't.
  assert.deepEqual(await listed(`?data.follows=${story.id}`), []);
  assert.equal((await call(reader, 'GET', `/${after.id}`)).body.data.follows, null);
  assert.equal((await call(reader, 'GET', '')).body.entries[0].data.follows, null);
  for (const id of pictures) assert.equal(await picture(id), 404);

  // A preview token reads it, is told, and keeps the pick.
  const preview = await call(previewer, 'GET', `/${story.id}`);
  assert.equal(preview.body.unpublished, true);
  assert.equal(preview.body.data.title, 'Storm');
  assert.equal((await call(previewer, 'GET', `/${after.id}`)).body.data.follows, story.id);
  for (const id of pictures) {
    assert.equal((await app.inject({ url: `/pictures/${id}`, headers: { authorization: `Bearer ${previewer}` } })).statusCode, 200);
  }

  on(story);
  assert.equal(store.getUnpublished(story.id), undefined);
  // No save: the same version and day.
  assert.deepEqual(get(story.id), story);
  assert.deepEqual((await call(reader, 'GET', `/${story.id}`)).body, before);
  assert.deepEqual(await listed(`?data.follows=${story.id}`), [after.id]);
  assert.equal((await call(reader, 'GET', `/${after.id}`)).body.data.follows, story.id);
  for (const id of pictures) assert.equal(await picture(id), 200);
});

test('a script that can write is told, and can neither change it, delete it nor add it again', async (t) => {
  const { store, writer, call, get, off, story } = await paper(t);
  off(story);
  const tries = [
    ['GET', `/${story.id}`, undefined, 'Not read'],
    ['PATCH', `/${story.id}`, { version: story.version, data: { title: 'Rain' } }, 'Not saved'],
    // Before the version is looked at: reading it again wouldn't help.
    ['PATCH', `/${story.id}`, { version: 99, data: { title: 'Rain' } }, 'Not saved'],
    ['DELETE', `/${story.id}?version=${story.version}`, undefined, 'Not deleted'],
  ] as const;
  for (const [method, url, body, lead] of tries) {
    const refused = await call(writer, method, url, body);
    assert.equal(refused.status, 409);
    assert.equal(refused.body.error.code, 'unpublished');
    assert.equal(
      refused.body.error.message,
      `${lead}: the "article" entry with id "${story.id}" is unpublished. It's still there, so don't add it again. ` +
        'Once somebody publishes it in the admin, a script can read and change it as before.',
    );
  }
  assert.deepEqual(get(story.id), story);
  // With "No two the same" on the slug, a script that looks things up by it can't add a second one (#295).
  const again = await call(writer, 'POST', '', { data: { title: 'Storm', slug: 'storm' } });
  assert.equal(again.status, 422);
  assert.equal(store.listEntries('article').entries.length, 2);
});

test('an empty box sent back for an unpublished pick leaves the pick', async (t) => {
  const { writer, call, get, off, on, story, after } = await paper(t);
  off(story);
  for (const empty of [null, '', '  ']) {
    const read = (await call(writer, 'GET', `/${after.id}`)).body;
    assert.equal(read.data.follows, null);
    const saved = await call(writer, 'PATCH', `/${after.id}`, { version: read.version, data: { ...read.data, follows: empty } });
    assert.equal(saved.status, 200, JSON.stringify(saved.body));
    assert.equal(saved.body.version, read.version);
    assert.equal(get(after.id).data.follows, story.id);
  }
  // Published again, an empty box is a person's or a script's to send.
  on(story);
  const read = (await call(writer, 'GET', `/${after.id}`)).body;
  assert.equal((await call(writer, 'PATCH', `/${after.id}`, { version: read.version, data: { follows: null } })).status, 200);
  assert.equal(get(after.id).data.follows, null);
});

test("a script that read the empty box can't save it over the pick once it's published again", async (t) => {
  const { writer, call, get, off, on, story, after } = await paper(t);
  off(story);
  const read = (await call(writer, 'GET', `/${after.id}`)).body;
  on(story);
  const saved = await call(writer, 'PATCH', `/${after.id}`, { version: read.version, data: read.data });
  assert.equal(saved.body.error?.code, 'stale', JSON.stringify(saved.body));
  assert.equal(get(after.id).data.follows, story.id);
  // Only the version moved: nobody saved it.
  assert.deepEqual(get(after.id), { ...after, version: after.version + 1 });
});

test('publish sends what is waiting, and only from a page that showed the mark there is', async (t) => {
  const { store, get, off, seen, story } = await paper(t);
  const before = seen(story.id);
  off(story);
  // A page from before it was taken off.
  assert.deepEqual(publish(store, 'article', story.id, before), { ok: false, reason: 'stale' });
  const shownOf = (entry: Entry) => valuesOf(store.getType('article')!, entry);
  const boxes = (title: string): WaitingBox[] => {
    const was = shownOf({ ...get(story.id), data: { ...get(story.id).data, ...store.getWaiting('article', story.id)?.data } });
    const opened = markOf(was.get('title')!);
    return [{ key: 'title', text: title, value: title, opened, live: markOf(get(story.id).data.title as string) }];
  };
  assert.ok(saveWaiting(store, 'article', story.id, boxes('Gale'), shownOf).ok);
  assert.deepEqual(publish(store, 'article', story.id, { ...before, waiting: seen(story.id).waiting }), { ok: false, reason: 'stale' });
  // On the form Publish only asks, whether or not the page showed the mark. What was typed is saved.
  assert.deepEqual(saveAndPublish(store, 'article', story.id, boxes('Squall'), shownOf, { ...seen(story.id), unpublished: undefined }), {
    ok: true,
    asks: seen(story.id),
  });
  assert.equal(store.getWaiting('article', story.id)!.data.title, 'Squall');
  assert.ok(saveWaiting(store, 'article', story.id, boxes('Gale'), shownOf).ok);
  // Unpublished and published again in between: not the mark the page showed.
  const first = seen(story.id);
  assert.deepEqual(publish(store, 'article', story.id, first), { ok: true, id: story.id });
  off(get(story.id));
  assert.equal(get(story.id).data.title, 'Gale');
  assert.deepEqual(publish(store, 'article', story.id, { ...seen(story.id), unpublished: first.unpublished }), { ok: false, reason: 'stale' });
  // Nothing typed and nothing waiting: Publish still puts it back, once it's been asked.
  assert.deepEqual(saveAndPublish(store, 'article', story.id, boxes('Gale'), shownOf, seen(story.id)), { ok: true, asks: seen(story.id) });
  const last = seen(story.id);
  assert.deepEqual(publish(store, 'article', story.id, last), { ok: true, id: story.id });
  // A form that showed the mark, sent once it's out again: saved, and only saved.
  assert.deepEqual(saveAndPublish(store, 'article', story.id, boxes('Gust'), shownOf, last), { ok: true, again: true, waiting: true });
  assert.equal(get(story.id).data.title, 'Gale');
});

test('pressed twice it keeps the first mark, and only an entry of a type with publishing on has one', async (t) => {
  const { store, add, off, story } = await paper(t);
  off(story);
  const mark = store.getUnpublished(story.id);
  assert.deepEqual(unpublish(store, 'article', story.id, { token: 'other', made: '' }), { ok: true, already: true });
  assert.deepEqual(store.getUnpublished(story.id), mark);
  assert.deepEqual(unpublish(store, 'article', crypto.randomUUID(), 'admin'), { ok: false, reason: 'no-entry' });
  const ana = add('person', { name: 'Ana' });
  assert.deepEqual(unpublish(store, 'person', ana.id, 'admin'), { ok: false, reason: 'off' });
});

test("publishing can't be turned off while something is unpublished", async (t) => {
  const { store, off, on, story } = await paper(t);
  const turnOff = () => {
    const type = store.getType('article')!;
    const now = type.fields.map((f) => ({ from: f.key, label: f.label, kind: f.kind, required: f.required, ...(f.target ? { target: f.target } : {}) }));
    return changeType(store, 'article', { version: type.version, label: type.label, fields: now, publishing: false });
  };
  off(story);
  const refused = turnOff();
  assert.ok(!refused.ok);
  assert.equal(refused.message, '1 entry of "Article" is unpublished. Publish it or delete it first.');
  assert.deepEqual(refused.entries, [story.id]);
  on(story);
  assert.ok(turnOff().ok);
});

// Whatever else happens to them, a token that reads never sees a marked one.
test('random saves, deletes, picks and type changes never let an unpublished entry out', async (t) => {
  const { store, reader, call, picture, add, seen } = await paper(t);
  let seed = 1;
  const roll = (n: number) => {
    seed = (seed * 48271) % 2147483647;
    return seed % n;
  };
  const any = <T>(all: readonly T[]): T => all[roll(all.length)]!;
  const photos = new Map<string, string>();
  const made = (): void => {
    const id = store.holdPicture('article', 'photo', photoBytes);
    const entry = add('article', { title: `T${roll(1000)}`, photo: { id, description: '' } });
    photos.set(entry.id, id);
  };
  for (let i = 0; i < 4; i++) made();
  const done: Record<string, number> = {};
  for (let step = 0; step < 300; step++) {
    const live = store.listEntries('article', { limit: 200 }).entries;
    const one = any(live);
    const what = any(['off', 'off', 'on', 'on', 'save', 'pick', 'delete', 'back', 'add', 'type']);
    let ok = false;
    if (what === 'off') ok = unpublish(store, 'article', one.id, 'admin').ok;
    else if (what === 'on') ok = publish(store, 'article', one.id, seen(one.id)).ok;
    else if (what === 'save') ok = updateEntry(store, 'article', one.id, one.version, { title: `T${roll(1000)}` }).ok;
    else if (what === 'pick') ok = updateEntry(store, 'article', one.id, one.version, { follows: any(live).id }).ok;
    else if (what === 'delete' && live.length > 2) ok = store.referrers(one.id).length === 0 && store.deleteEntry('article', one.id, one.version).ok;
    else if (what === 'back') {
      const gone = store.listDeleted('article', { limit: 50 }).deleted;
      if (gone.length > 0) {
        const { entry } = any(gone);
        ok = restoreEntry(store, 'article', entry.id, entry.version, { follows: null }).ok;
      }
    } else if (what === 'add') {
      made();
      ok = true;
    } else if (what === 'type') {
      const type = store.getType('article')!;
      const now = type.fields
        .filter((f) => !f.hidden)
        .map((f) => ({ from: f.key, label: f.label, kind: f.kind, required: f.required, ...(f.target ? { target: f.target } : {}) }));
      ok = changeType(store, 'article', { version: type.version, label: type.label, fields: [...now, { label: `Extra ${step}`, kind: 'text', required: false }] }).ok;
    }
    if (!ok) continue;
    done[what] = (done[what] ?? 0) + 1;

    const marked = new Set(store.unpublishedIds('article'));
    const listed: { id: string; data: Data }[] = (await call(reader, 'GET', '?limit=200')).body.entries;
    const there = store.listEntries('article', { limit: 200 }).entries;
    assert.deepEqual(listed.map((e) => e.id).sort(), there.map((e) => e.id).filter((id) => !marked.has(id)).sort(), `step ${step}`);
    for (const entry of listed) assert.ok(!marked.has(entry.data.follows as string), `step ${step}: a box says ${String(entry.data.follows)}`);
    for (const id of marked) {
      assert.equal((await call(reader, 'GET', `/${id}`)).status, 404, `step ${step}`);
      assert.deepEqual((await call(reader, 'GET', `?data.follows=${id}`)).body.entries, [], `step ${step}`);
    }
    for (const entry of there) {
      const id = photos.get(entry.id);
      if (id) assert.equal(await picture(id), marked.has(entry.id) ? 404 : 200, `step ${step}`);
    }
  }
  // Or it proved little.
  for (const what of ['off', 'on', 'save', 'pick', 'delete', 'back', 'type']) assert.ok((done[what] ?? 0) >= 5, JSON.stringify(done));
});

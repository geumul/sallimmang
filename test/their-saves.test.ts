// What somebody's page under People says they saved (#317) and left unpublished (#289).

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { createType } from '../src/types.ts';
import { createEntry, deleteEntry, updateEntry } from '../src/entries.ts';
import { addPublished, addWaiting } from '../src/publishing.ts';
import { addPerson } from '../src/people.ts';
import type { Writer } from '../src/store.ts';
import { world } from './world.ts';

async function desk(t: TestContext) {
  const kit = await world(t);
  const { store, send } = kit;
  assert.ok(createType(store, { label: 'Article', fields: [{ label: 'Title', kind: 'text', required: true }], publishing: true }).ok);
  const named = (name: string) => {
    const added = addPerson(store, { name, kind: 'editor' });
    assert.ok(added.ok);
    const { id } = added.person;
    return { id, by: { person: id, name } satisfies Writer };
  };
  const [bo, ana] = [named('Bo'), named('Ana')];
  const add = (title: string, by: Writer) => {
    const made = createEntry(store, 'article', { title }, undefined, by);
    assert.ok(made.ok);
    return made.entry;
  };
  const save = (id: string, title: string, by: Writer) => {
    const done = updateEntry(store, 'article', id, store.getEntry('article', id)!.version, { title }, by);
    assert.ok(done.ok);
  };
  const open = async (url: string) => (await send('GET', url)).page;
  return { ...kit, bo, ana, add, save, open };
}

const section = (page: string, heading: RegExp) => new RegExp(`<h2[^>]*>${heading.source}</h2>[\\s\\S]*?</ul>`).exec(page)?.[0];
const SAVED = /What Bo saved in the last 30 days/;
const names = (list: string) => [...list.matchAll(/<b>([^<]*)<\/b>/g)].map(([, name]) => name);
const row = (list: string, name: string) => new RegExp(`<li><a href="([^"]*)"><b>${name}</b>[\\s\\S]*?</li>`).exec(list)!;

test('everything a person saved is on their page, also what was saved over or deleted since', async (t) => {
  const { store, bo, ana, add, save, open } = await desk(t);
  const theirs = add('Untouched', bo.by);
  const fixed = add('Rubbish one', bo.by);
  save(fixed.id, 'Fixed by Ana', ana.by);
  const gone = add('Rubbish two', bo.by);
  assert.ok(deleteEntry(store, 'article', gone.id, 1, 'every', ana.by).ok);
  const annas = add('Ana wrote it', ana.by);
  save(annas.id, 'Bo wrote over it', bo.by);
  add('Nothing to do with Bo', ana.by);
  assert.ok(addPublished(store, 'article', { title: 'Sent out' }, undefined, bo.by).ok);
  assert.ok(addWaiting(store, 'article', { title: 'Half done' }, undefined, bo.by).ok);
  const dropped = addWaiting(store, 'article', { title: 'Dropped draft' }, undefined, bo.by);
  assert.ok(dropped.ok && dropped.waiting);
  assert.ok(store.deleteNewEntry('article', dropped.id, dropped.waiting.version, ana.by).ok);

  for (const url of [`/admin/people/${bo.id}`, `/admin/people/${bo.id}/out`]) {
    const list = section(await open(url), SAVED)!;
    assert.deepEqual(names(list).sort(), ['Bo wrote over it', 'Dropped draft', 'Fixed by Ana', 'Half done', 'Rubbish two', 'Sent out', 'Untouched'], url);
    assert.equal(row(list, 'Untouched')[1], `/admin/types/article/entries/${theirs.id}`);
    assert.match(row(list, 'Untouched')[0], /Article, saved <time datetime="[^"]+">[^<]+<\/time><\/span>/);
    assert.match(row(list, 'Fixed by Ana')[0], /<\/time>, saved again since by Ana<\/span>/);
    assert.equal(row(list, 'Rubbish two')[1], `/admin/types/article/entries/deleted/${gone.id}`);
    assert.match(row(list, 'Rubbish two')[0], /, deleted since<\/span>/);
    assert.match(row(list, 'Half done')[0], /, not published<\/span>/);
    assert.equal(row(list, 'Dropped draft')[1], `/admin/types/article/entries/deleted/${dropped.id}`);
  }
});

test('what a person has not published is said before they are taken out, and on their page after', async (t) => {
  const { store, send, bo, ana, open } = await desk(t);
  const draft = addWaiting(store, 'article', { title: 'Half done' }, undefined, bo.by);
  assert.ok(draft.ok);
  assert.ok(addWaiting(store, 'article', { title: 'Hers' }, undefined, ana.by).ok);

  const before = await open(`/admin/people/${bo.id}/out`);
  const list = section(before, /Not published yet/)!;
  assert.deepEqual(names(list), ['Half done']);
  assert.match(list, /Bo saved this one last, and it isn&#39;t published\./);
  assert.match(list, /, never published<\/span>/);
  assert.equal(row(list, 'Half done')[1], `/admin/types/article/entries/${draft.id}`);
  // Heard on the way to the button by somebody going by Tab.
  assert.match(before, /aria-describedby="[^"]*\bunpublished\b[^"]*">Take out Bo</);

  assert.equal((await send('POST', `/admin/people/${bo.id}/out`, { out: 'yes' })).status, 303);
  const after = await open(`/admin/people/${bo.id}?out=1`);
  assert.deepEqual(names(section(after, /Not published yet/)!), ['Half done']);
  assert.ok(section(after, SAVED));
  assert.ok(store.getWaiting('article', draft.id), 'nothing changed hands');
});

test('a person who saved nothing is said to have, with where to look for what they deleted, and the preview link is only named where there is one', async (t) => {
  const { store, ana, open } = await desk(t);
  const url = `/admin/people/${ana.id}/out`;
  const bare = await open(url);
  assert.doesNotMatch(bare, /Not published yet|preview link/);
  for (const page of [bare, await open(`/admin/people/${ana.id}`)])
    assert.match(page, /<h2 id="saved">What Ana saved in the last 30 days<\/h2>\s*<p>Nothing that's still kept\. What Ana deleted is under each type's Deleted entries\.<\/p>/);
  const type = store.getType('article')!;
  store.updateType('article', { label: type.label, fields: type.fields, previewAddress: 'https://example.com/p?id={id}' });
  assert.match(await open(url), /<p id="preview-link">Ana may have the preview link\. If it has a secret in it, change it\.<\/p>/);
});

test('a long list comes in pages, with nothing lost between them though the times tie', async (t) => {
  const { bo, add, open, store } = await desk(t);
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  store.transaction(() => {
    for (let i = 0; i < 230; i++) add(`Story ${i}`, bo.by);
  });
  const seen: string[] = [];
  let url: string | undefined = `/admin/people/${bo.id}`;
  for (let pages = 0; url; pages++) {
    assert.ok(pages < 3);
    const page: string = await open(url);
    assert.match(page, /230 entries, each with the time of their last save[^<]*What Bo deleted is under each type's Deleted entries/);
    seen.push(...names(section(page, SAVED)!) as string[]);
    url = /<a href="([^"#]*)#saved">Earlier ones<\/a>/.exec(page)?.[1]?.replaceAll('&amp;', '&');
  }
  assert.equal(seen.length, 230);
  assert.equal(new Set(seen).size, 230);
});

test('a save from more than 30 days ago is not on the list', async (t) => {
  const { bo, add, open } = await desk(t);
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() - 31 * 24 * 60 * 60 * 1000 });
  add('Old news', bo.by);
  t.mock.timers.reset();
  assert.doesNotMatch(await open(`/admin/people/${bo.id}`), /Old news/);
});

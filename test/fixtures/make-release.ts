// Makes the file a release leaves behind, and what its API said about it. Run it once, on the commit that gets the tag:
//   node test/fixtures/make-release.ts
// It writes test/fixtures/<version>.db and <version>.json. Both are never made again: they stand for files people have. And it
// writes down in changes.json how many changes CHANGES.md has under this version, so none can be added there later.
// When a new kind of field or thing to keep comes along, put one in here for the next release.

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { valuesOf } from '../../src/admin-entries.ts';
import { buildApp } from '../../src/app.ts';
import { createEntry, deleteEntry, updateEntry } from '../../src/entries.ts';
import { addPerson, makeLink, setPassword } from '../../src/people.ts';
import { markOf } from '../../src/marks.ts';
import { addPublished, addWaiting, saveWaiting, throwAway, unpublish } from '../../src/publishing.ts';
import { shrink } from '../../src/shrink.ts';
import { setTime, TimedPublishing } from '../../src/timed.ts';
import { openStore, type Entry, type Data, type Writer } from '../../src/store.ts';
import { changeType, createType, turnFormatted } from '../../src/types.ts';
import { VERSION } from '../../src/version.ts';
import { linesByVersion } from './changes.ts';

const at = (name: string): string => fileURLToPath(new URL(name, import.meta.url));
const file = at(`${VERSION}.db`);
assert.ok(!existsSync(file), `${file} is there already, and a release's file is never made again`);

const [newest] = linesByVersion(readFileSync(at('../../CHANGES.md'), 'utf8'));
assert.equal(newest?.[0], VERSION, `put ${VERSION} over the newest section of CHANGES.md first`);

const store = openStore(file);
const made = (result: { ok: boolean }): void => assert.ok(result.ok, JSON.stringify(result));
made(createType(store, { label: 'Person', fields: [{ label: 'Name', kind: 'text', required: true, unique: true }, { label: 'Boss', kind: 'reference', target: 'person', required: false }] }));
made(
  createType(store, {
    label: 'Recipe',
    fields: [
      { label: 'Title', kind: 'text', required: true, note: 'As you say it at home.' },
      { label: 'Method', kind: 'long_text', required: false, example: 'Rinse, then boil.' },
      { label: 'Story', kind: 'rich_text', required: false },
      { label: 'Cook time', kind: 'number', required: false },
      { label: 'Vegan', kind: 'yes_no', required: false },
      { label: 'First made', kind: 'date', required: false },
      { label: 'Served at', kind: 'date_time', required: false },
      { label: 'Course', kind: 'choice', required: false, choices: [{ label: 'Soup' }, { label: 'Side' }] },
      { label: 'Cook', kind: 'reference', target: 'person', required: false },
      { label: 'Photo', kind: 'picture', required: false },
      { label: 'Old note', kind: 'text', required: false },
    ],
  }),
);
const add = (type: string, data: Data): Entry => {
  const result = createEntry(store, type, data);
  assert.ok(result.ok, JSON.stringify(result));
  return result.entry;
};
const ana = add('person', { name: 'Ana 안나' });
const kim = add('person', { name: 'Kim', boss: ana.id });
const photo = await shrink(await sharp({ create: { width: 60, height: 40, channels: 3, background: '#c84' } }).jpeg().toBuffer());
assert.ok(photo.ok);
const photoId = store.holdPicture('recipe', 'photo', photo);
const full = { title: 'Dal "Tadka" & 밥', method: ' Rinse.\n\nBoil.\r\n', story: '## 할머니\n\nFrom **서울(Seoul)**에서, [here](https://example.com/dal) \\*\n\n- one\n- two', cook_time: 0.1, vegan: true, first_made: '2024-02-29', served_at: '2024-02-29T19:30', course: 'soup', cook: kim.id, photo: { id: photoId, description: 'Yellow dal' }, old_note: 'from before' };
const dal = add('recipe', full);
add('recipe', { title: 'Only a title', vegan: false, cook_time: 0 });
// A picture as a line in a text (#180): the photo above, so this entry gets a copy of its own.
add('recipe', { title: 'A picture in the story', story: `Before.\n\n![Yellow dal](picture:${photoId}) The pot.\n\nAfter.` });
const gone = add('recipe', { title: 'Deleted', cook: ana.id });
made(updateEntry(store, 'recipe', dal.id, dal.version, { ...full, cook_time: 25 }));
made(deleteEntry(store, 'recipe', gone.id, gone.version, 'every'));
const recipe = store.getType('recipe')!;
made(
  changeType(store, 'recipe', {
    version: recipe.version,
    label: 'Recipe',
    // Not listed is removed.
    fields: recipe.fields
      .filter((field) => field.key !== 'old_note')
      .map(({ key, label, kind, required }) => ({ from: key, label, kind, required })),
  }),
);
// Somebody with a login of their own, and something they saved.
const lee = addPerson(store, { name: 'Lee Émile', kind: 'owner' });
assert.ok(lee.ok);
const person = { name: lee.person.name, password: 'opens only this file' };
made(await setPassword(store, makeLink(store, lee.person.id, null)!, person.password));
made(updateEntry(store, 'person', kim.id, kim.version, { name: 'Kim Lee', boss: ana.id }, { person: lee.person.id, name: lee.person.name }));
// And somebody they let in, who was taken out.
const bo = addPerson(store, { name: 'Bo', kind: 'editor' });
assert.ok(bo.ok);
const out = { name: bo.person.name, password: 'opens nothing any more' };
made(await setPassword(store, makeLink(store, bo.person.id, lee.person.id)!, out.password));
// Who saved what was saved over, and who deleted: one saves and another comes after, so the two can't be mixed up.
const by = (one: { id: number; name: string }) => ({ person: one.id, name: one.name });
const addBy = (name: string): Entry => {
  const result = createEntry(store, 'person', { name }, undefined, by(bo.person));
  assert.ok(result.ok, JSON.stringify(result));
  return result.entry;
};
const dee = addBy('Dee');
made(updateEntry(store, 'person', dee.id, dee.version, { name: 'Dee Oh' }, by(lee.person)));
const eve = addBy('Eve');
made(deleteEntry(store, 'person', eve.id, eve.version, 'every', by(lee.person)));
const who = { savedOver: { id: dee.id, by: bo.person.name }, deleted: { id: eve.id, by: lee.person.name } };
store.takeOut(bo.person.id);
// A type where saving isn't publishing (#160), and a long text that was turned into formatted text (#212): something waiting on
// an entry that's out, a new one that isn't, a new one that was deleted, and a change that was thrown away.
made(createType(store, { label: 'Story', publishing: true, fields: [{ label: 'Title', kind: 'text', required: true }, { label: 'Body', kind: 'long_text', required: false }, { label: 'Photo', kind: 'picture', required: false }, { label: 'Follows', kind: 'reference', target: 'story', required: false }] }));
// With the address of its preview page (#248).
const story = store.getType('story')!;
made(
  changeType(store, 'story', {
    version: story.version,
    label: 'Story',
    publishing: true,
    previewAddress: 'http://127.0.0.1:4000/preview?id={id}',
    fields: story.fields.map(({ key, label, kind, required }) => ({ from: key, label, kind, required })),
  }),
);
const kept = (result: ReturnType<typeof addWaiting>): { id: string; version: number } => {
  assert.ok(result.ok, JSON.stringify(result));
  return { id: result.id, version: result.waiting?.version ?? 0 };
};
const wait = (id: string, title: string, who: Writer = by(lee.person)) => {
  const opened = markOf(store.getEntry('story', id)!.data.title as string);
  return kept(saveWaiting(store, 'story', id, [{ key: 'title', text: title, value: title, opened }], (entry) => valuesOf(store.getType('story')!, entry), who));
};
const stars = '2*3*4\n\n# not a heading';
const changed = kept(addPublished(store, 'story', { title: 'Out', body: stars }));
const thrown = kept(addPublished(store, 'story', { title: 'Out too', body: stars }));
// A picture that nothing but a change that waits holds.
const shot = await shrink(await sharp({ create: { width: 30, height: 20, channels: 3, background: '#48c' } }).jpeg().toBuffer());
assert.ok(shot.ok);
const shotId = store.holdPicture('story', 'photo', shot);
const fresh = kept(addWaiting(store, 'story', { title: 'Not out', body: stars, photo: { id: shotId, description: 'Blue' } }));
const binned = kept(addWaiting(store, 'story', { title: 'Never out', body: stars }));
// Two that were taken off the site (#295). One by a person, with a picture and another entry that picks it. One by the
// admin, with a change waiting on it.
const flyer = await shrink(await sharp({ create: { width: 20, height: 30, channels: 3, background: '#4a6' } }).jpeg().toBuffer());
assert.ok(flyer.ok);
const flyerId = store.holdPicture('story', 'photo', flyer);
const off = kept(addPublished(store, 'story', { title: 'Taken down', body: stars, photo: { id: flyerId, description: 'Green' } }));
const after = kept(addPublished(store, 'story', { title: 'Picks it', follows: off.id }));
const admins = kept(addPublished(store, 'story', { title: 'Down too', body: stars }));
made(unpublish(store, 'story', off.id, by(lee.person)));
made(unpublish(store, 'story', admins.id));
wait(admins.id, 'Down too, fixed');
// Set to go out at a time (#225): one that went out late, one that couldn't go, and one that's still to go, in the year 2100.
const toGo = (title: string, when: string, who: Writer): string => {
  const { id, version } = kept(addWaiting(store, 'story', { title }));
  made(setTime(store, 'story', id, when, { waiting: version }, who));
  return id;
};
const late = toGo('Went late', '2098-01-01T06:00', by(lee.person));
const refused = toGo('Could not go', '2098-01-01T06:00', 'admin');
const emptied = store.getWaiting('story', refused)!;
store.putWaiting({ ...emptied, data: { ...emptied.data, title: null } }, true);
const wentAt = new Date(2099, 0, 1);
await new TimedPublishing(store, () => {}).look(() => wentAt);
assert.ok(store.getTimed(late)!.late && store.getTimed(refused)!.refused);
const due = toGo('In 2100', '2100-01-01T06:00', by(lee.person));
const timed = { late, refused, due, by: lee.person.name, at: store.getTimed(due)!.due, went: wentAt.toISOString() };
// The secrets are written out in release.test.ts. They open nothing but these files.
const hash = (secret: string): string => createHash('sha256').update(secret).digest('hex');
store.createToken({ name: 'every', hash: hash('slm_release_every'), access: 'read+write', types: 'every', by: { person: lee.person.id, name: lee.person.name } });
store.createToken({ name: 'people', hash: hash('slm_release_people'), access: 'read', types: ['person'] });
store.createToken({ name: 'preview', hash: hash('slm_release_preview'), access: 'read', preview: true, types: 'every' });
// What a script does is kept under its token's name, and when that was made.
const token = store.listTokens().find((one) => one.name === 'every')!;
const script: Writer = { token: token.name, made: token.created };
wait(changed.id, 'Out, better', script);
const worse = wait(thrown.id, 'Out too, worse');
made(throwAway(store, 'story', thrown.id, worse.version, by(lee.person)));
made(store.deleteNewEntry('story', binned.id, binned.version, script));
const fay = createEntry(store, 'person', { name: 'Fay' }, undefined, script);
assert.ok(fay.ok);
made(updateEntry(store, 'person', fay.entry.id, fay.entry.version, { name: 'Fay Wu' }, script));
const gus = createEntry(store, 'person', { name: 'Gus' }, undefined, script);
assert.ok(gus.ok);
made(deleteEntry(store, 'person', gus.entry.id, gus.entry.version, 'every', script));
const scripted = { savedOver: fay.entry.id, deleted: gus.entry.id, by: script };
made(turnFormatted(store, 'story', 'body', store.getType('story')!.version));
const waits = { changed: changed.id, thrown: thrown.id, fresh: fresh.id, binned: binned.id, by: lee.person.name, photo: { url: `/pictures/${shotId}`, sha256: createHash('sha256').update(shot.bytes).digest('hex') } };

// And a link that was sent and hasn't been opened.
const cho = addPerson(store, { name: 'Cho', kind: 'editor' });
assert.ok(cho.ok);
const invited = { name: cho.person.name, link: makeLink(store, cho.person.id, lee.person.id)! };
const app = buildApp({ store, password: 'pw' });
const said = [];
for (const url of [
  '/api/types',
  '/api/types/person/entries',
  '/api/types/recipe/entries',
  `/api/types/recipe/entries/${dal.id}`,
  `/api/types/recipe/entries/${gone.id}`,
  '/api/types/recipe/entries?data.course=soup',
  '/api/types/recipe/entries?data.cook_time.from=0&sort=data.cook_time',
  '/api/types/story/entries',
  `/api/types/story/entries/${off.id}`,
  `/api/types/story/entries/${after.id}`,
  `/api/types/story/entries?data.follows=${off.id}`,
]) {
  for (const token of ['slm_release_every', 'slm_release_people']) {
    const res = await app.inject({ url, headers: { authorization: `Bearer ${token}` } });
    said.push({ url, token, status: res.statusCode, body: res.json() as unknown });
  }
}
// A preview token reads what waits, by id. Lists aren't asked: they're refused today and may not always be (rule 13).
for (const id of [changed.id, thrown.id, fresh.id, binned.id, off.id, admins.id, after.id]) {
  const url = `/api/types/story/entries/${id}`;
  const res = await app.inject({ url, headers: { authorization: 'Bearer slm_release_preview' } });
  said.push({ url, token: 'slm_release_preview', status: res.statusCode, body: res.json() as unknown });
}
// A picture has no token, its address is enough. Bytes are written down as what they add up to.
const res = await app.inject({ url: `/pictures/${photoId}` });
assert.equal(res.statusCode, 200);
const picture = { url: `/pictures/${photoId}`, type: res.headers['content-type'], sha256: createHash('sha256').update(res.rawPayload).digest('hex') };
// Nobody gets the picture of what's unpublished.
assert.equal((await app.inject({ url: `/pictures/${flyerId}` })).statusCode, 404);
const unpublished = { off: off.id, admins: admins.id, after: after.id, by: lee.person.name, photo: { url: `/pictures/${flyerId}`, sha256: createHash('sha256').update(flyer.bytes).digest('hex') } };
await app.close();
store.close();
writeFileSync(at(`${VERSION}.json`), `${JSON.stringify({ dal: dal.id, gone: gone.id, picture, person, out, invited, who, scripted, waits, unpublished, timed, said }, null, 1)}\n`);
const were = JSON.parse(readFileSync(at('changes.json'), 'utf8')) as Record<string, number>;
writeFileSync(at('changes.json'), `${JSON.stringify({ [VERSION]: newest[1], ...were }, null, 1)}\n`);

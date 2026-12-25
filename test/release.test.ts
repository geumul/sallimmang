// What somebody has who installed a release: its file, and scripts that read it. Both have to survive an update.
// `<version>.db` and `<version>.json` come from fixtures/make-release.ts, run on the commit that got the tag.
// `<version>-<what>` is a second file from the same release, for something its first one has none of. 0.3.0-who is what
// the script wrote when run on the v0.3.0 tag, after it had learnt to have people save over each other and delete.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { copyFileSync, mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { buildApp } from '../src/app.ts';
import { createEntry, restoreEntry, updateEntry } from '../src/entries.ts';
import { publish, bringBack } from '../src/publishing.ts';
import { linkFor, logIn, mayBeInAs } from '../src/people.ts';
import { openStore, SCHEMA_VERSION, type Writer } from '../src/store.ts';
import { TimedPublishing } from '../src/timed.ts';
import { VERSION } from '../src/version.ts';
import { linesByVersion } from './fixtures/changes.ts';

const FIXTURES = fileURLToPath(new URL('fixtures/', import.meta.url));
const releases = readdirSync(FIXTURES).flatMap((name) => name.match(/^(\d+\.\d+\.\d+(-[a-z]+)?)\.db$/)?.[1] ?? []);

// Since 0.2.0.
type Picture = { url: string; type: string; sha256: string };
// Since 0.3.0. `out` was let in by `person`, and taken out.
type Login = { name: string; password: string };
type Invited = { name: string; link: string };
type Said = { url: string; token: string; status: number; body: unknown };
// Who saved what's been saved over, and who deleted.
type Who = Record<'savedOver' | 'deleted', { id: string; by: string }>;
// These were made before the script did that.
const WITHOUT_WHO = ['0.1.0', '0.2.0', '0.2.1', '0.3.0'];

// By id, entries of a type with publishing on: a change waits on one, one's was thrown away, one was never published, and one
// of those was deleted. `by` is the person who threw away. `photo` is on the one never published, and nothing else holds it.
// These were made before there was any of that.
type Waits = Record<'changed' | 'thrown' | 'fresh' | 'binned' | 'by', string> & { photo: { url: string; sha256: string } };
// By id, entries of a type with publishing on that were unpublished (#295): `off` by the person `by`, holding `photo`, with
// `after` picking it, and `admins` by the admin, with a change waiting. There are none before layout 15.
type Unpublished = Record<'off' | 'admins' | 'after' | 'by', string> & { photo: { url: string; sha256: string } };
// By id, entries set to go out at a time (#225): one that went out late, at the moment `went`, one the admin set that couldn't
// go then, and one that's `due` at the moment `at`. The other two were set by the person `by`. There are none before layout 16.
type Times = Record<'late' | 'refused' | 'due' | 'by' | 'at' | 'went', string>;
// What a script did with its token: saved over, deleted, and changed a box that waits.
type Scripted = { savedOver: string; deleted: string; by: Writer };
const WITHOUT_WAITS = [...WITHOUT_WHO, '0.3.0-who', '0.4.0', '0.5.0'];

// Everything that was said is still said. There may be more: properties are what we add.
function stillSays(now: unknown, then: unknown, where: string): void {
  if (Array.isArray(then)) {
    assert.ok(Array.isArray(now), where);
    assert.equal(now.length, then.length, where);
    then.forEach((item, i) => stillSays(now[i], item, `${where}[${i}]`));
  } else if (then !== null && typeof then === 'object') {
    assert.ok(now !== null && typeof now === 'object', where);
    for (const [key, value] of Object.entries(then)) {
      assert.ok(Object.hasOwn(now, key), `${where}.${key} is gone`);
      stillSays((now as Record<string, unknown>)[key], value, `${where}.${key}`);
    }
  } else assert.deepEqual(now, then, where);
}

// A refusal's words may change. Its status and everything else in it may not.
const words = new Set(['message']);
const promised = (body: unknown): unknown => JSON.parse(JSON.stringify(body, (key, value: unknown) => (words.has(key) ? undefined : value)));

test('there is a file from the first release', () => assert.ok(releases.includes('0.1.0')));

for (const release of releases) {
  test(`a file from ${release} opens, and a script that read it reads the same`, async (t) => {
    const { dal, gone, picture, person, out, invited, who, scripted, waits, unpublished, timed, said } = JSON.parse(readFileSync(join(FIXTURES, `${release}.json`), 'utf8')) as { dal: string; gone: string; picture?: Picture; person?: Login; out?: Login; invited?: Invited; who?: Who; scripted?: Scripted; waits?: Waits; unpublished?: Unpublished; timed?: Times; said: Said[] };
    const path = join(mkdtempSync(join(tmpdir(), 'sallimmang-release-')), 'data.sqlite');
    copyFileSync(join(FIXTURES, `${release}.db`), path);
    // What was deleted is kept for 30 days, and this file gets older than that.
    const raw = new DatabaseSync(path);
    raw.prepare('UPDATE past SET gone = ?').run(new Date().toISOString());
    // So does a link, after 7.
    if (invited) raw.prepare('UPDATE invite SET made = ?').run(new Date().toISOString());
    if (waits) raw.prepare('UPDATE waiting SET thrown = ? WHERE thrown IS NOT NULL').run(new Date().toISOString());
    const before = (raw.prepare('PRAGMA user_version').get() as { user_version: number }).user_version;
    // A picture that's a line in a text (#180), and the one it was copied from. There are none before layout 14.
    const lines = before < 14 ? [] : (raw.prepare(
      'SELECT p.id AS id, p.type AS type, p.entry AS entry, p.field AS field, p.bytes AS bytes, c.source AS source ' +
        'FROM entry AS e JOIN picture AS p ON p.entry = e.id AND p.type = e.type LEFT JOIN picture_copy AS c ON c.picture = p.id ' +
        "WHERE instr(e.data, '](picture:' || p.id || ')') > 0",
    ).all() as { id: string; type: string; entry: string; field: string; bytes: Uint8Array; source: string | null }[]);
    raw.close();

    const store = openStore(path);
    const app = buildApp({ store, password: 'pw' });
    t.after(async () => {
      await app.close();
      store.close();
    });
    assert.equal(store.layoutBefore, before === SCHEMA_VERSION ? undefined : before);

    if (person) assert.ok(await logIn(store, person.name, person.password), 'a password that worked in it works');
    if (person && out) {
      assert.equal(await logIn(store, out.name, out.password), undefined, 'somebody taken out stays out');
      const [who, gone] = [person, out].map(({ name }) => store.listPeople().find((one) => one.name === name)!);
      assert.ok(gone!.out);
      assert.ok(mayBeInAs(store, who!.id).has(gone!.id), 'who let them in is still known');
    }

    if (invited) assert.equal(linkFor(store, invited.link)?.name, invited.name, 'a link sent before still works');
    if (person && invited) {
      const tokenBy = store.listTokens().find((token) => token.name === 'every')!.by;
      const saver = store.listEntries('person').entries.map((entry) => store.savedBy('person', entry.id)).find((by) => by && typeof by === 'object' && 'person' in by);
      for (const by of [tokenBy, saver]) assert.equal(typeof by === 'object' && by && 'person' in by && by.name, person.name, 'it still says who');
    }

    assert.ok(who || WITHOUT_WHO.includes(release));
    if (who) {
      const named = (by: Writer | null | undefined) => (by && typeof by === 'object' && 'person' in by ? by.name : by);
      assert.equal(named(store.listSaves('person', who.savedOver.id)[0]?.by), who.savedOver.by, 'it still says who saved what was saved over');
      assert.equal(named(store.getDeleted('person', who.deleted.id)?.by), who.deleted.by, 'and who deleted');
    }

    assert.ok(said.length > 0);
    for (const { url, token, status, body } of said) {
      const res = await app.inject({ url, headers: { authorization: `Bearer ${token}` } });
      assert.equal(res.statusCode, status, `${url} with ${token}`);
      stillSays(res.json(), promised(body), url);
    }

    assert.ok(picture || release === '0.1.0');
    if (picture) {
      const res = await app.inject({ url: picture.url });
      const sha256 = createHash('sha256').update(res.rawPayload).digest('hex');
      assert.deepEqual({ url: picture.url, type: res.headers['content-type'], sha256 }, picture);
    }

    assert.ok(before < 14 || lines.some((line) => line.source), 'a file from layout 14 on has a picture copied into a text');
    const served = async () => {
      for (const { id, bytes } of lines) assert.deepEqual((await app.inject({ url: `/pictures/${id}` })).rawPayload, Buffer.from(bytes), 'a picture in a text is served');
    };
    await served();

    // None of the earlier ones have anything a script did.
    assert.ok(scripted || WITHOUT_WAITS.includes(release));
    if (scripted) {
      assert.deepEqual(store.savedBy('person', scripted.savedOver), scripted.by, 'it still says which script saved');
      assert.deepEqual(store.listSaves('person', scripted.savedOver)[0]?.by, scripted.by, 'and what it saved over');
      assert.deepEqual(store.getDeleted('person', scripted.deleted)?.by, scripted.by, 'and what it deleted');
    }

    // What wasn't published still isn't (above, in what was said), is still there, and can be.
    assert.ok(waits || WITHOUT_WAITS.includes(release));
    if (waits) {
      const title = (id: string) => store.getEntry('story', id)?.data.title;
      const out = (id: string) => publish(store, 'story', id, { waiting: store.getWaiting('story', id)!.version, entry: store.getEntry('story', id)?.version }).ok;
      const named = (by: Writer | null | undefined) => (by && typeof by === 'object' && 'person' in by ? by.name : by);
      assert.deepEqual(store.getWaiting('story', waits.changed)!.was.title!.by, scripted!.by, 'it still says who changed what waits');
      assert.equal(named(store.listThrown('story', waits.thrown)[0]!.thrown!.by), waits.by, 'and who threw away');
      assert.deepEqual(store.getDeleted('story', waits.binned)!.by, scripted!.by, 'and who deleted what was never published');
      assert.equal((await app.inject({ url: waits.photo.url })).statusCode, 404, 'a picture nobody has published');
      assert.equal(title(waits.changed), 'Out');
      assert.ok(out(waits.changed));
      assert.equal(title(waits.changed), 'Out, better');
      assert.ok(bringBack(store, 'story', store.listThrown('story', waits.thrown)[0]!.version).ok);
      assert.ok(out(waits.thrown));
      assert.equal(title(waits.thrown), 'Out too, worse');
      assert.equal(title(waits.fresh), undefined);
      assert.ok(out(waits.fresh));
      const photo = await app.inject({ url: waits.photo.url });
      assert.equal(createHash('sha256').update(photo.rawPayload).digest('hex'), waits.photo.sha256);
      assert.ok(store.bringBackNewEntry('story', waits.binned, store.getDeleted('story', waits.binned)!.entry.version));
      assert.ok(out(waits.binned));
      for (const id of [waits.changed, waits.thrown, waits.fresh, waits.binned]) assert.equal(store.getEntry('story', id)!.data.body, '2\\*3\\*4\n\n\\# not a heading');
    }

    // What was unpublished says who took it off, and publishing is what puts it back.
    assert.ok(unpublished || before < 15);
    if (unpublished) {
      const { off, admins, after } = unpublished;
      const mark = (id: string) => store.getUnpublished(id)!;
      const by = mark(off).by;
      assert.equal(by && typeof by === 'object' && 'person' in by && by.name, unpublished.by, 'it still says who unpublished');
      assert.equal(mark(admins).by, null, 'or that the admin did');
      assert.match(mark(off).at, /^\d{4}-\d\d-\d\dT/, 'and when');
      // Off when the file got this layout, so that's written down (#369).
      assert.deepEqual(store.listTakenOff(off), [{ at: mark(off).at, by, deleted: false }]);
      const picked = async () => (await app.inject({ url: `/api/types/story/entries/${after}`, headers: { authorization: 'Bearer slm_release_every' } })).json().data.follows as unknown;
      assert.equal((await app.inject({ url: unpublished.photo.url })).statusCode, 404, 'a picture of what was unpublished');
      assert.equal(await picked(), null);
      for (const id of [off, admins]) {
        assert.ok(publish(store, 'story', id, { waiting: store.getWaiting('story', id)?.version ?? 0, entry: store.getEntry('story', id)!.version, unpublished: mark(id).n }).ok);
        assert.equal(store.getUnpublished(id), undefined);
        assert.ok(store.listTakenOff(id)[0]!.back);
      }
      assert.equal(await picked(), off);
      assert.equal(store.getEntry('story', admins)!.data.title, 'Down too, fixed');
      const photo = await app.inject({ url: unpublished.photo.url });
      assert.equal(createHash('sha256').update(photo.rawPayload).digest('hex'), unpublished.photo.sha256);
    }

    // What was set to go out still goes then, and what couldn't stays where it is.
    assert.ok(timed || before < 16);
    if (timed) {
      const of = (id: string) => store.getTimed(id)!;
      const named = (by: Writer | null) => (by && typeof by === 'object' && 'person' in by ? by.name : by);
      assert.deepEqual([of(timed.late).late, named(of(timed.late).by)], [timed.went, timed.by]);
      assert.deepEqual([of(timed.refused).refused, of(timed.refused).by], [{ at: timed.went, reason: 'invalid', keys: ['title'] }, 'admin']);
      const { by, due } = of(timed.due);
      assert.equal(named(by), timed.by, 'it still says who set it');
      assert.equal(due, timed.at);
      await new TimedPublishing(store, () => {}).look(() => new Date(due));
      assert.equal(store.getEntry('story', timed.due)!.data.title, 'In 2100');
      assert.equal(store.getEntry('story', timed.refused), undefined);
    }

    // The removed field's value is still under there.
    const entry = store.getEntry('recipe', dal)!;
    assert.equal(entry.data.old_note, 'from before');
    assert.deepEqual(store.listSaves('recipe', dal).map((save) => save.data.cook_time), [0.1]);

    // And it can be worked on: saved, added to, and what was deleted comes back.
    const changed = updateEntry(store, 'recipe', dal, entry.version, { title: 'Dal' });
    assert.ok(changed.ok);
    assert.equal(changed.entry.data.old_note, 'from before');
    assert.ok(createEntry(store, 'recipe', { title: 'New' }).ok);
    const deleted = store.getDeleted('recipe', gone)!;
    assert.ok(restoreEntry(store, 'recipe', gone, deleted.entry.version, deleted.entry.data).ok);

    // A save keeps a picture in a text, and one sent again with the id it was copied from gets the copy it has.
    for (const { id, type, entry, field, source } of lines) {
      const now = store.getEntry(type, entry)!;
      const text = `${now.data[field] as string}\n\nMore.`;
      const saved = updateEntry(store, type, entry, now.version, { ...now.data, [field]: source ? text.replace(id, source) : text });
      assert.ok(saved.ok);
      assert.equal(saved.entry.data[field], text);
    }
    await served();
  });
}

test('the list of changes starts with what is in this version, and says which layout its files have', () => {
  const changes = readFileSync(new URL('../CHANGES.md', import.meta.url), 'utf8');
  const newest = changes.split(/^## /m)[1]!;
  const heading = newest.split('\n')[0]!;
  assert.ok(heading === VERSION || heading === 'Not released yet', `"${heading}" is neither ${VERSION} nor "Not released yet"`);
  assert.match(newest, new RegExp(`^File layout: ${SCHEMA_VERSION}[.,]`, 'm'), `say "File layout: ${SCHEMA_VERSION}." under "${heading}"`);
});

// A branch that was open over a release brings its line in under that release, and git says nothing (#308's did).
test('nothing new is listed under a version that is out', () => {
  const changes = readFileSync(new URL('../CHANGES.md', import.meta.url), 'utf8');
  const were = JSON.parse(readFileSync(join(FIXTURES, 'changes.json'), 'utf8')) as Record<string, number>;
  const are = Object.fromEntries(linesByVersion(changes));
  delete are['Not released yet'];
  for (const [version, lines] of Object.entries(are)) {
    assert.equal(lines, were[version], `${version} came out with ${were[version]} changes in CHANGES.md and now it lists ${lines}. A new one goes under "## Not released yet"`);
  }
  assert.deepEqual(Object.keys(are), Object.keys(were), 'every version that came out is listed, the newest first');
});

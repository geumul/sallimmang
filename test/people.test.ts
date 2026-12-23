// Names, passwords, links and logins (#132), below any page.

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createEntry, deleteEntry, updateEntry } from '../src/entries.ts';
import { addPerson, foldName, hashPassword, letBackIn, linkFor, logIn, logOut, makeLink, passwordFits, renamePerson, setPassword, whoIs } from '../src/people.ts';
import { openStore, type Person, type Store } from '../src/store.ts';
import { hashOf, issueToken } from '../src/tokens.ts';
import { createType } from '../src/types.ts';

const DAY = 24 * 60 * 60 * 1000;
const GOOD = 'a long password';

function opened(t: TestContext): { store: Store; path: string } {
  const path = join(mkdtempSync(join(tmpdir(), 'sallimmang-people-')), 'data.sqlite');
  const store = openStore(path);
  t.after(() => store.close());
  return { store, path };
}

function add(store: Store, name: string): Person {
  const added = addPerson(store, { name, kind: 'editor' });
  assert.ok(added.ok);
  return added.person;
}

async function withPassword(store: Store, name: string, by: number | null = null): Promise<Person> {
  const set = await setPassword(store, makeLink(store, add(store, name).id, by)!, GOOD);
  assert.ok(set.ok);
  return set.person;
}

test('two names that read alike are one, and it stays taken by somebody who is out', (t) => {
  const { store } = opened(t);
  for (const [one, same] of [['Émile', 'émile'], ['Straße', 'STRASSE'], ['Weiß', 'WEIẞ'], ['ΟΔΟΣ', 'οδοσ'], ['김 안나', ' 김  안나 '.normalize('NFD')], ['Ana', 'A​NA'], ['Bo', 'Ｂｏ']] as const) {
    const first = add(store, one);
    assert.deepEqual(addPerson(store, { name: same, kind: 'owner' }), { ok: false, reason: 'taken' }, same);
    store.takeOut(first.id);
    assert.deepEqual(addPerson(store, { name: same, kind: 'owner' }), { ok: false, reason: 'taken' }, `${same}, out`);
  }
  assert.equal(foldName(foldName('İpek Ǆ ﬁ')), foldName('İpek Ǆ ﬁ'));
  assert.deepEqual(addPerson(store, { name: ' ​ㅤ ', kind: 'editor' }), { ok: false, reason: 'blank' });
  assert.deepEqual(addPerson(store, { name: 'x'.repeat(61), kind: 'editor' }), { ok: false, reason: 'long' });
  assert.equal(add(store, ' Kim   Lee ').name, 'Kim Lee');
});

test('a link sets a password once, looking at it changes nothing, and a new one replaces it', async (t) => {
  const { store } = opened(t);
  const ana = add(store, 'Ana');
  const lost = makeLink(store, ana.id, null)!;
  const link = makeLink(store, ana.id, null)!;
  assert.equal(linkFor(store, lost), undefined);
  assert.equal(linkFor(store, link)?.name, 'Ana');
  assert.equal(linkFor(store, link)?.name, 'Ana');
  assert.deepEqual(await setPassword(store, link, 'elevenchars'), { ok: false, reason: 'short' });
  assert.equal(await logIn(store, 'Ana', 'elevenchars'), undefined);

  // Two presses at once: one of them sets it.
  const both = await Promise.all([setPassword(store, link, GOOD), setPassword(store, link, 'another long one')]);
  assert.deepEqual(both.map((set) => set.ok).sort(), [false, true]);
  assert.deepEqual(await setPassword(store, link, GOOD), { ok: false, reason: 'gone' });
});

test('the old password and its logins work until a new link is used, not until it is made', async (t) => {
  const { store } = opened(t);
  const ana = await withPassword(store, 'Ana');
  const session = (await logIn(store, 'ANA', GOOD))!;
  const link = makeLink(store, ana.id, null)!;
  assert.equal(whoIs(store, session)?.id, ana.id);
  assert.ok(await logIn(store, 'Ana', GOOD));
  assert.ok((await setPassword(store, link, 'a new long password')).ok);
  assert.equal(whoIs(store, session), undefined);
  assert.equal(await logIn(store, 'Ana', GOOD), undefined);
  assert.ok(await logIn(store, 'Ana', 'a new long password'));
});

test('taken out is out on the next click, with every link they made, and the ones who used one can be told', async (t) => {
  const { store } = opened(t);
  const ana = await withPassword(store, 'Ana');
  const session = (await logIn(store, 'Ana', GOOD))!;
  const bo = await withPassword(store, 'Bo', ana.id);
  const forCleo = makeLink(store, add(store, 'Cleo').id, ana.id)!;
  const hers = makeLink(store, ana.id, null)!;
  assert.equal(bo.from, ana.id);
  assert.equal(ana.from, null);

  store.takeOut(ana.id);
  assert.equal(whoIs(store, session), undefined);
  assert.equal(linkFor(store, forCleo), undefined);
  assert.equal(linkFor(store, hers), undefined);
  assert.equal(await logIn(store, 'Ana', GOOD), undefined);
  assert.equal(makeLink(store, ana.id, null), undefined);
  // A form she sent while she was in, that arrived after.
  assert.equal(makeLink(store, bo.id, ana.id), undefined);
  // The old password doesn't wait for her to come back.
  assert.equal(store.getPerson(ana.id)?.password, null);
  assert.equal(store.getPerson(bo.id)?.from, ana.id);
  const since = store.getPerson(ana.id)?.out;
  assert.ok(since);
  store.takeOut(ana.id);
  assert.equal(store.getPerson(ana.id)?.out, since);
});

test("who made the link somebody's password came from stays, whatever they do about it themselves", async (t) => {
  const { store } = opened(t);
  const ana = await withPassword(store, 'Ana');
  const bo = await withPassword(store, 'Bo', ana.id);
  assert.ok((await setPassword(store, makeLink(store, bo.id, bo.id)!, 'another long one')).ok);
  assert.equal(store.getPerson(bo.id)?.from, ana.id);
  assert.ok((await setPassword(store, makeLink(store, bo.id, null)!, GOOD)).ok);
  assert.equal(store.getPerson(bo.id)?.from, null);
});

test('no way round it: from anybody Ana let in, a link from somebody they let in does not lose her', async (t) => {
  const { store } = opened(t);
  const ana = await withPassword(store, 'Ana');
  const zed = await withPassword(store, 'Zed', ana.id);
  const yan = await withPassword(store, 'Yan', zed.id);
  const xia = await withPassword(store, 'Xia', yan.id);
  const from = (person: Person) => store.getPerson(person.id)!.from;
  for (const by of [yan, xia, zed]) {
    assert.ok((await setPassword(store, makeLink(store, zed.id, by.id)!, GOOD)).ok);
    assert.equal(from(zed), ana.id, by.name);
  }
  // Out and back in changes nothing about that, unless it's somebody else who lets them in.
  store.takeOut(zed.id);
  assert.equal(from(zed), ana.id);
  assert.ok((await setPassword(store, letBackIn(store, zed.id, { kind: 'owner', by: xia.id, secret: 'from xia' })!, GOOD)).ok);
  assert.equal(from(zed), ana.id);
  const kim = await withPassword(store, 'Kim');
  assert.ok((await setPassword(store, makeLink(store, zed.id, kim.id)!, GOOD)).ok);
  assert.equal(from(zed), kim.id);
  assert.deepEqual([from(yan), from(xia)], [zed.id, yan.id]);
});

test('folding a name twice is folding it once, and capitals never matter, for every character there is', () => {
  const odd: string[] = [];
  for (let code = 0; code <= 0x10ffff; code++) {
    const one = String.fromCodePoint(code);
    const folded = foldName(one);
    if (foldName(folded) !== folded || foldName(one.toLowerCase()) !== folded || foldName(one.toUpperCase()) !== folded || foldName(one.normalize('NFD')) !== folded) odd.push(code.toString(16));
  }
  assert.deepEqual(odd, []);
});

test("a kind this version doesn't know is an editor", (t) => {
  const { store, path } = opened(t);
  const { id } = add(store, 'Ana');
  const raw = new DatabaseSync(path);
  raw.prepare("UPDATE person SET kind = 'admin'").run();
  raw.close();
  assert.equal(store.getPerson(id)?.kind, 'editor');
});

test('taken out, or given another password, while the password is being checked: no login comes of it', async (t) => {
  const { store } = opened(t);
  const ana = await withPassword(store, 'Ana');
  const link = makeLink(store, ana.id, null)!;
  const other = await hashPassword('another long one');
  const first = logIn(store, 'Ana', GOOD);
  store.acceptInvite(hashOf(link), other);
  assert.equal(await first, undefined);

  const second = logIn(store, 'Ana', 'another long one');
  store.takeOut(ana.id);
  assert.equal(await second, undefined);
});

test('a login ends 30 days after its last click, and a link after 7 days', async (t) => {
  const { store } = opened(t);
  const ana = await withPassword(store, 'Ana');
  const session = (await logIn(store, 'Ana', GOOD))!;
  const start = Date.now();
  t.mock.timers.enable({ apis: ['Date'], now: start });
  const at = (days: number) => t.mock.timers.setTime(start + days * DAY);
  const link = makeLink(store, ana.id, null)!;
  at(6.9);
  assert.ok(linkFor(store, link));
  at(7.1);
  assert.equal(linkFor(store, link), undefined);
  assert.deepEqual(await setPassword(store, link, GOOD), { ok: false, reason: 'gone' });
  for (const day of [29, 58, 87]) {
    at(day);
    assert.equal(whoIs(store, session)?.name, 'Ana', `day ${day}`);
  }
  at(117.1);
  assert.equal(whoIs(store, session), undefined);
});

test('logging out ends that login and no other', async (t) => {
  const { store } = opened(t);
  await withPassword(store, 'Ana');
  const [phone, desk] = [(await logIn(store, 'Ana', GOOD))!, (await logIn(store, 'Ana', GOOD))!];
  logOut(store, phone);
  assert.equal(whoIs(store, phone), undefined);
  assert.equal(whoIs(store, desk)?.name, 'Ana');
});

test('a password fits however the keyboard wrote it, nothing fits for a name nobody has', async (t) => {
  const { store } = opened(t);
  const stored = await hashPassword('café au lait 안녕');
  assert.ok(await passwordFits('café au lait 안녕'.normalize('NFD'), stored));
  assert.ok(!(await passwordFits('cafe au lait 안녕', stored)));
  assert.match(stored, /^scrypt\$32768\$8\$3\$/);
  assert.equal(await logIn(store, 'Nobody', GOOD), undefined);
  add(store, 'Not yet');
  assert.equal(await logIn(store, 'Not yet', ''), undefined);
});

test('a save says the person, under the name they have', (t) => {
  const { store } = opened(t);
  assert.ok(createType(store, { label: 'Tool', fields: [{ label: 'Name', kind: 'text', required: true }] }).ok);
  const ana = { person: add(store, 'Ana').id, name: 'Ana' };
  const bo = { person: add(store, 'Bo').id, name: 'Bo' };
  const made = createEntry(store, 'tool', { name: 'Drill' }, undefined, ana);
  assert.ok(made.ok);
  const { id } = made.entry;
  assert.deepEqual(store.savedBy('tool', id), ana);
  assert.ok(updateEntry(store, 'tool', id, 1, { name: 'Drill 2' }, 'admin').ok);
  assert.equal(store.savedBy('tool', id), 'admin');
  assert.ok(updateEntry(store, 'tool', id, 2, { name: 'Drill 3' }, bo).ok);
  assert.deepEqual(store.listSaves('tool', id).map((save) => save.by), ['admin', ana]);
  assert.ok(deleteEntry(store, 'tool', id, 3, 'every', ana).ok);
  const deleted = store.getDeleted('tool', id)!;
  assert.deepEqual(deleted.by, ana);
  assert.equal(store.restoreEntry('tool', id, 3, { name: 'Drill 4' }, ana).ok, true);
  assert.deepEqual(store.savedBy('tool', id), ana);
  assert.deepEqual(store.listSaves('tool', id).map((save) => save.by), [bo, 'admin', ana]);
});

test('a token says who made it: a person, the admin password, or nobody knows', (t) => {
  const { store } = opened(t);
  const ana = { person: add(store, 'Ana').id, name: 'Ana' };
  for (const by of [ana, 'admin', undefined] as const) issueToken(store, { name: 'site', access: 'read', types: 'every', by });
  assert.deepEqual(store.listTokens().map((token) => token.by), [ana, 'admin', null]);
});

test('a copy has the people and their passwords, and no login or link', async (t) => {
  const { store, path } = opened(t);
  const ana = await withPassword(store, 'Ana');
  const session = (await logIn(store, 'Ana', GOOD))!;
  const link = makeLink(store, ana.id, null)!;
  const secrets = [hashOf(session), hashOf(link)];
  // Enough of them to fill pages: one or two are wiped by any way of deleting them.
  const { password } = store.passwordOf(foldName('Ana'))!;
  store.transaction(() => {
    for (let i = 0; i < 300; i++) {
      secrets.push(hashOf(`login ${i}`), hashOf(`link ${i}`));
      assert.ok(store.startSession(hashOf(`login ${i}`), ana.id, password));
      assert.ok(store.invite(add(store, `Person ${i}`).id, hashOf(`link ${i}`), ana.id));
    }
  });
  const whole = readFileSync(path);
  for (const secret of secrets) assert.ok(whole.includes(secret));

  await store.copyTo(`${path}.copy`);
  const copied = readFileSync(`${path}.copy`);
  assert.deepEqual(secrets.filter((secret) => copied.includes(secret)), []);
  const copy = openStore(`${path}.copy`);
  t.after(() => copy.close());
  assert.equal(whoIs(copy, session), undefined);
  assert.equal(linkFor(copy, link), undefined);
  assert.ok(await logIn(copy, 'Ana', GOOD));
  assert.equal(whoIs(store, session)?.name, 'Ana');

  // And it has every table and index the file has.
  const layout = (file: string) => {
    const db = new DatabaseSync(file, { readOnly: true });
    const rows = db.prepare('SELECT type, name, sql FROM sqlite_schema ORDER BY name').all();
    db.close();
    return rows;
  };
  assert.deepEqual(layout(`${path}.copy`), layout(path));
});

test('a new name or kind is for somebody who is in, and a name somebody has stays theirs', (t) => {
  const { store } = opened(t);
  const ana = add(store, 'Ana');
  const bo = add(store, 'Bo');
  assert.deepEqual(renamePerson(store, bo.id, 'ANA'), { ok: false, reason: 'taken' });
  assert.equal(store.changeKind(ana.id, 'owner')?.kind, 'owner');
  store.takeOut(ana.id);
  assert.deepEqual(renamePerson(store, bo.id, 'ANA'), { ok: false, reason: 'taken' });
  assert.ok(!renamePerson(store, ana.id, 'Chi').ok);
  assert.equal(store.changeKind(ana.id, 'editor'), undefined);
  assert.deepEqual(store.listPeople().map(({ name, kind }) => `${name} ${kind}`), ['Ana owner', 'Bo editor']);
});

test('letting back in is for somebody who is out, by somebody who is in', (t) => {
  const { store } = opened(t);
  const [ana, bo] = [add(store, 'Ana'), add(store, 'Bo')];
  assert.equal(letBackIn(store, ana.id, { kind: 'owner', by: null, secret: 'one' }), undefined);
  assert.equal(store.getPerson(ana.id)!.kind, 'editor');
  store.takeOut(ana.id);
  store.takeOut(bo.id);
  assert.equal(letBackIn(store, ana.id, { kind: 'owner', by: bo.id, secret: 'two' }), undefined);
  assert.ok(store.getPerson(ana.id)!.out);
  assert.equal(letBackIn(store, 99, { kind: 'owner', by: null, secret: 'three' }), undefined);
  assert.equal(letBackIn(store, ana.id, { kind: 'owner', by: null, secret: 'four' }), 'four');
  assert.equal(linkFor(store, 'four')?.kind, 'owner');
});

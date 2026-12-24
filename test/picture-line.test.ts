// A picture in formatted text (#180): the line it's written as, what a website gets, and whose the picture is. There's no
// button for one yet, so a picture gets into a text from another entry that has it.

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { buildApp } from '../src/app.ts';
import { createEntry, mergeEntry, updateEntry } from '../src/entries.ts';
import { titleIn } from '../src/entry-name.ts';
import { markOf } from '../src/marks.ts';
import { addPaste } from '../src/paste.ts';
import { publish, saveWaiting } from '../src/publishing.ts';
import { htmlOfRich, picturesIn, readRich, richToKeep, withPictureIds, wordsOfRich, writeRich, type Block } from '../src/rich-text.ts';
import { openStore, type Entry, type FieldDef, type Opens } from '../src/store.ts';
import { issueToken } from '../src/tokens.ts';

const fields: FieldDef[] = [
  { key: 'title', label: 'Title', kind: 'text', required: false, hidden: false },
  { key: 'body', label: 'Body', kind: 'rich_text', required: false, hidden: false },
  { key: 'more', label: 'More', kind: 'rich_text', required: false, hidden: false },
];
const photoFields: FieldDef[] = [{ key: 'photo', label: 'Photo', kind: 'picture', required: false, hidden: false }];
const MARK = 'these-are-the-bytes-of-the-picture';
const bytes = { mime: 'image/jpeg', width: 40, height: 30, bytes: Buffer.from(MARK) };
const line = (id: string, about = 'A boat', caption = 'The harbour.') => `![${about}](picture:${id})${caption && ` ${caption}`}`;

async function serve(t: TestContext) {
  const path = join(mkdtempSync(join(tmpdir(), 'sallimmang-line-')), 'data.sqlite');
  const store = openStore(path);
  store.createType({ key: 'story', label: 'Story', fields });
  store.createType({ key: 'photo', label: 'Photo', fields: photoFields });
  const app = buildApp({ store, password: 'test-password' });
  t.after(async () => {
    await app.close();
    store.close();
  });
  const raw = (sql: string, ...values: string[]) => {
    const db = new DatabaseSync(path);
    try {
      return db.prepare(sql).all(...values) as Record<string, unknown>[];
    } finally {
      db.close();
    }
  };
  const count = () => raw('SELECT count(*) AS n FROM picture')[0]!.n;
  // A photo entry, and the id of its picture.
  const source = () => {
    const id = store.holdPicture('photo', 'photo', bytes);
    const entry = store.createEntry('photo', { photo: { id, description: '' } });
    return { id, entry };
  };
  const token = (types: Opens, more: { preview?: boolean } = {}) =>
    issueToken(store, { name: 'site', access: more.preview ? 'read' : 'read+write', types, ...more }).secret;
  const api = async (secret: string, method: 'GET' | 'POST' | 'PATCH', url: string, payload?: object, headers: Record<string, string> = {}) => {
    const res = await app.inject({ method, url, payload, headers: { authorization: `Bearer ${secret}`, host: 'recipes.example.com', ...headers } });
    return { status: res.statusCode, body: res.json() };
  };
  const bodyOf = (id: string, key = 'body') => store.getEntry('story', id)!.data[key] as string;
  const inBody = (id: string, key = 'body') => picturesIn(bodyOf(id, key));
  const shown = async (id: string) => (await app.inject({ method: 'GET', url: `/pictures/${id}` })).statusCode;
  const add = (data: Record<string, unknown>, id?: string) => {
    const made = createEntry(store, 'story', data, id);
    assert.ok(made.ok, JSON.stringify(made));
    return made.entry;
  };
  const save = (entry: Entry, sent: Record<string, unknown>) => {
    const done = updateEntry(store, 'story', entry.id, store.getEntry('story', entry.id)!.version, sent);
    assert.ok(done.ok, JSON.stringify(done));
    return done.entry;
  };
  return { path, store, app, raw, count, source, token, api, inBody, bodyOf, shown, add, save };
}

test('a picture is a line of its own, and is written one way', () => {
  const read = readRich('before\n  ![a \\[red\\] boat ](picture:ab-C_1)   The \\*old\\* harbour.  \nafter');
  assert.ok(read.ok);
  assert.deepEqual(read.blocks[1], { kind: 'picture', id: 'ab-C_1', description: 'a [red] boat', caption: 'The *old* harbour.' });
  assert.equal(writeRich(read.blocks), 'before\n\n![a \\[red\\] boat](picture:ab-C_1) The \\*old\\* harbour.\n\nafter');
  for (const source of ['![](picture:x)', '![](picture:x) c', '![d](picture:x)']) assert.deepEqual(richToKeep(source), { ok: true, text: source });
  assert.deepEqual(richToKeep('- a\n![](picture:x)\n- b'), { ok: true, text: '- a\n\n![](picture:x)\n\n- b' });

  // In a sentence it's words, and there the ! and the brackets are written as such or refused.
  assert.equal(richToKeep('see ![d](picture:x) there').ok, false);
  assert.deepEqual(picturesIn('see !\\[d\\](picture:x) there'), []);
  for (const wrong of ['![a](picture:x)b', '![a](picture:) b', '![a](picture:x y)', '![a *b*](picture:x)', '![a](picture:x) [b](https://a.example)', '![a](picture:x) c\\d', '- ![a](picture:x)', '> ![a](picture:x)', '- a\n  ![a](picture:x)']) {
    assert.equal(readRich(wrong).ok, false, wrong);
  }

  assert.equal(withPictureIds('![d](picture:x) x picture:x\r\nx ![d](picture:x)\n![e](picture:y)', new Map([['x', 'z']])), '![d](picture:z) x picture:x\r\nx ![d](picture:x)\n![e](picture:y)');
});

test('what is written with any words in a picture reads back the same', () => {
  const letters = ['a', ' ', '*', '[', ']', '\\', '(', ')', '!', '#', '-', '|', '.', '1', '>', '\n', 'picture:', '한'];
  let seed = 3;
  const random = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
  const words = () => Array.from({ length: random(8) }, () => letters[random(letters.length)]).join('');
  for (let round = 0; round < 3000; round++) {
    const blocks: Block[] = [
      { kind: 'paragraph', text: [{ text: words() }] },
      { kind: 'picture', id: `p${round}`, description: words(), caption: words() },
      { kind: 'paragraph', text: [{ text: words() }] },
    ];
    const written = writeRich(blocks);
    assert.deepEqual(richToKeep(written), { ok: true, text: written }, JSON.stringify(written));
    assert.deepEqual(picturesIn(written), [`p${round}`]);
  }
});

test('a line that does not end is given up on at once', () => {
  const started = performance.now();
  for (const source of [`![${'a\\\\'.repeat(200_000)}`, `![${'a'.repeat(1_000_000)}](picture:x`, `![](picture:x) ${'a '.repeat(500_000)}*`, '![](picture:x)\n'.repeat(60_000)]) {
    readRich(source);
    picturesIn(source);
  }
  assert.ok(performance.now() - started < 5000);
});

test('a line separator from a layout program ends no line, in the words or in the caption', () => {
  const text = '![a boat](picture:x) The old harbour.';
  assert.deepEqual(picturesIn(text), ['x']);
  assert.equal(richToKeep(text).ok, true);
  assert.equal(withPictureIds(`one\r${text}\r\n${text}`, new Map([['x', 'z']])), `one\r${text.replace(':x', ':z')}\r\n${text.replace(':x', ':z')}`);
  assert.equal(titleIn(fields[1]!, { body: `${text}\n\nThe storm` }), 'The storm');
});

test('a text has 200 pictures at most', () => {
  const many = (n: number) => Array.from({ length: n }, () => '![](picture:x)').join('\n');
  assert.equal(richToKeep(many(200)).ok, true);
  const over = richToKeep(many(201));
  assert.ok(!over.ok);
  assert.equal(over.line, 201);
  assert.match(over.problem, /200 pictures at most/);
});

test('a website gets a figure with a whole address, and a search gets the words', () => {
  const shown = () => ({ src: 'https://a.example/pictures/x', width: 40, height: 30 });
  assert.equal(htmlOfRich('![A "boat"](picture:x) Here.', shown), '<figure><img src="https://a.example/pictures/x" alt="A &quot;boat&quot;" width="40" height="30"><figcaption>Here.</figcaption></figure>');
  assert.equal(htmlOfRich('![](picture:x)', shown), '<figure><img src="https://a.example/pictures/x" alt="" width="40" height="30"></figure>');
  assert.equal(htmlOfRich('![](picture:x) Here.'), '<figure><figcaption>Here.</figcaption></figure>');
  assert.equal(wordsOfRich('one\n\n![A boat\\]](picture:x) The \\*harbour\\*.\n\n![](picture:y) Two\n\n![](picture:z)'), 'one\n\nA boat] The *harbour*.\n\nTwo\n\n');
  const body = fields[1]!;
  assert.equal(titleIn(body, { body: '![A boat](picture:x) 1968\n\nThe storm\n\nmore' }), 'The storm');
  assert.equal(titleIn(body, { body: '![A boat](picture:x) 1968' }), '');
});

test('a text copied into another entry gets a copy of the picture, once however often it is sent', async (t) => {
  const { store, source, add, save, inBody, bodyOf, shown, count } = await serve(t);
  const from = source();
  const entry = add({ body: `Storm.\n\n${line(from.id)}\n\n${line(from.id, 'Again', '')}` });
  const [copy, ...rest] = inBody(entry.id);
  assert.deepEqual(rest, [], 'the same one twice is one copy');
  assert.notEqual(copy, from.id);
  assert.equal(bodyOf(entry.id), `Storm.\n\n${line(copy!)}\n\n${line(copy!, 'Again', '')}`);
  assert.equal(store.pictureInfo(copy!)!.entry, entry.id);
  assert.equal(await shown(copy!), 200);
  assert.equal(count(), 2);

  // Sent again as it was the first time: it means the copy, and nothing is saved.
  const again = save(entry, { body: `Storm.\n\n${line(from.id)}\n\n${line(from.id, 'Again', '')}` });
  assert.equal(again.version, entry.version);
  assert.equal(count(), 2);

  // Also when what it was copied from is gone for good by then.
  assert.ok(store.deleteEntry('photo', from.entry.id, from.entry.version).ok);
  store.removeDeleted('photo', from.entry.id);
  assert.equal(store.pictureInfo(from.id), undefined);
  assert.equal(save(entry, { body: `Storm.\n\n${line(from.id)}\n\n${line(from.id, 'Again', '')}` }).version, entry.version);
  assert.equal(save(entry, { body: `Still.\n\n${line(from.id)}` }).version, entry.version + 1);
  assert.equal(bodyOf(entry.id), `Still.\n\n${line(copy!)}`);
});

test('from one field into another of the same entry it is copied too, and taking it out of the first loses nothing', async (t) => {
  const { store, source, add, save, inBody, shown } = await serve(t);
  const entry = add({ body: line(source().id) });
  const [first] = inBody(entry.id);
  save(entry, { body: 'Moved.', more: line(first!) });
  const [second] = inBody(entry.id, 'more');
  assert.notEqual(second, first);
  assert.equal(await shown(second!), 200);
  assert.equal(await shown(first!), 404);
  store.removeSaves('story', entry.id);
  assert.equal(store.pictureInfo(first!), undefined);
  assert.equal(await shown(second!), 200);
});

test('a copy stays as long as anything that can come back holds it, and only a picture line holds it', async (t) => {
  const { store, source, add, save, inBody, shown, raw, count } = await serve(t);
  const entry = add({ body: line(source().id) });
  const [copy] = inBody(entry.id);

  save(entry, { body: `Not a picture: !\\[A boat\\](picture:${copy}) and ${copy}.` });
  assert.equal(await shown(copy!), 404);
  assert.ok(store.pictureInfo(copy!), 'an earlier save has it');
  assert.equal(raw('SELECT count(*) AS n FROM picture_copy')[0]!.n, 1);

  store.removeSaves('story', entry.id);
  assert.equal(store.pictureInfo(copy!), undefined);
  assert.equal(raw('SELECT count(*) AS n FROM picture_copy')[0]!.n, 0, 'what it was made from goes with it');
  assert.equal(count(), 1);

  const other = add({ body: line(source().id) });
  const [kept] = inBody(other.id);
  assert.ok(store.deleteEntry('story', other.id, other.version).ok);
  assert.ok(store.pictureInfo(kept!));
  assert.equal(await shown(kept!), 404);
  store.removeDeleted('story', other.id);
  assert.equal(store.pictureInfo(kept!), undefined);
});

test('a picture held for this field is taken by the entry that saves it', async (t) => {
  const { store, add, inBody, shown, count } = await serve(t);
  const held = store.holdPicture('story', 'body', bytes);
  const entry = add({ body: line(held) });
  assert.deepEqual(inBody(entry.id), [held]);
  assert.equal(store.pictureInfo(held)!.entry, entry.id);
  assert.equal(await shown(held), 200);
  assert.equal(count(), 1);
});

test('Add pressed twice on the same page makes one entry and one copy', async (t) => {
  const { store, source, add, count } = await serve(t);
  const sent = { body: line(source().id) };
  const id = '11111111-1111-4111-8111-111111111111';
  assert.equal(add(sent, id).id, id);
  assert.equal(add(sent, id).id, id);
  assert.equal(store.listEntries('story', { limit: 10 }).entries.length, 1);
  assert.equal(count(), 2);
});

test('Save pressed twice on the same page is saved, not a clash with yourself', async (t) => {
  const { store, source, add, count, bodyOf } = await serve(t);
  const from = source();
  const entry = add({ body: 'Storm.' });
  const sent = `Storm.\n\n${line(from.id)}`;
  const shownOf = (at: Entry) => new Map([['body', (at.data.body as string) ?? '']]);
  const press = () => mergeEntry(store, 'story', entry.id, entry.version, [{ key: 'body', text: sent, value: sent, opened: markOf('Storm.') }], shownOf);
  assert.ok(press().ok);
  const saved = bodyOf(entry.id);
  const second = press();
  assert.ok(second.ok, JSON.stringify(second));
  assert.equal(second.entry.version, 2);
  assert.equal(bodyOf(entry.id), saved);
  assert.equal(count(), 2);
});

test('what is waiting has its own copy, which is shown once it is published', async (t) => {
  const { store, source, add, count, shown, token, app } = await serve(t);
  store.updateType('story', { label: 'Story', fields, publishing: true });
  const from = source();
  const entry = add({ body: 'Storm.' });
  const sent = `Storm.\n\n${line(from.id)}`;
  const shownOf = (at: Entry) => new Map([['body', (at.data.body as string) ?? '']]);
  const press = () => saveWaiting(store, 'story', entry.id, [{ key: 'body', text: sent, value: sent, opened: markOf('Storm.') }], shownOf);
  const first = press();
  assert.ok(first.ok && first.waiting);
  const [copy] = picturesIn(first.waiting.data.body as string);
  assert.notEqual(copy, from.id);
  const second = press();
  assert.ok(second.ok, JSON.stringify(second));
  assert.equal(second.waiting!.version, first.waiting.version);
  assert.equal(count(), 2);

  assert.equal(await shown(copy!), 404);
  const preview = token(['story'], { preview: true });
  const got = await app.inject({ method: 'GET', url: `/pictures/${copy}`, headers: { authorization: `Bearer ${preview}` } });
  assert.equal(got.body, MARK);

  assert.ok(publish(store, 'story', entry.id, { waiting: first.waiting.version, entry: entry.version }).ok);
  assert.equal(await shown(copy!), 200);
  assert.equal(count(), 2);
});

test('a script gets a whole address in html, https when the proxy says so', async (t) => {
  const { source, add, token, api, inBody } = await serve(t);
  const entry = add({ body: line(source().id) });
  const [copy] = inBody(entry.id);
  const read = token(['story']);
  const plain = await api(read, 'GET', `/api/types/story/entries/${entry.id}`);
  assert.equal(plain.body.data.body, line(copy!), 'data keeps the id');
  assert.equal(plain.body.html.body, `<figure><img src="http://recipes.example.com/pictures/${copy}" alt="A boat" width="40" height="30"><figcaption>The harbour.</figcaption></figure>`);
  const proxied = await api(read, 'GET', '/api/types/story/entries', undefined, { 'x-forwarded-proto': 'https' });
  assert.match(proxied.body.entries[0].html.body, /src="https:\/\/recipes\.example\.com\/pictures\//);
});

test('with an address set, html says that one, wherever the script asked and whatever the proxy said', async (t) => {
  const { store, source, add, token } = await serve(t);
  const entry = add({ body: line(source().id) });
  const app = buildApp({ store, password: 'test-password', url: 'https://cms.example.org' });
  t.after(() => app.close());
  const headers = { authorization: `Bearer ${token(['story'])}`, host: '127.0.0.1:3000', 'x-forwarded-proto': 'http' };
  const one = (await app.inject({ url: `/api/types/story/entries/${entry.id}`, headers })).json();
  const list = (await app.inject({ url: '/api/types/story/entries', headers })).json();
  const changed = await app.inject({ method: 'PATCH', url: `/api/types/story/entries/${entry.id}`, headers, payload: { version: 1, data: { title: 'T' } } });
  for (const { html } of [one, list.entries[0], changed.json()]) assert.match(html.body, /<img src="https:\/\/cms\.example\.org\/pictures\/[\w-]+"/);
});

test('a token copies only from types it can open, and is not told which of the others are there', async (t) => {
  const { source, token, api, count, store } = await serve(t);
  const from = source();
  const without = token(['story']);
  const refused = await api(without, 'POST', '/api/types/story/entries', { data: { body: line(from.id) } });
  const nothing = await api(without, 'POST', '/api/types/story/entries', { data: { body: line('nothing') } });
  assert.equal(refused.status, 422);
  assert.equal(refused.body.error.fields[0].message, `"Body" has a picture that isn't here. Take out the line with "picture:${from.id}" in it, or copy it again from where you got it.`);
  assert.equal(JSON.stringify(refused.body).replaceAll(from.id, 'nothing'), JSON.stringify(nothing.body));
  assert.equal(count(), 1);

  const made = await api(token(['story', 'photo']), 'POST', '/api/types/story/entries', { data: { body: line(from.id) } });
  assert.equal(made.status, 201);
  const [copy] = picturesIn(made.body.data.body);
  assert.notEqual(copy, from.id);

  // What it reads it can send back, and what it sent the first time means the same.
  for (const body of [made.body.data.body, line(from.id)]) {
    const same = await api(without, 'PATCH', `/api/types/story/entries/${made.body.id}`, { version: 1, data: { body } });
    assert.equal(same.status, 200, JSON.stringify(same.body));
    assert.equal(same.body.version, 1);
  }
  assert.equal(store.listEntries('story', { limit: 10 }).entries.length, 1);
});

test('pasted rows copy what they name, and one that is not there is said before anything is added', async (t) => {
  const { store, source, count, inBody } = await serve(t);
  const from = source();
  const paste = (cell: string) => addPaste(store, 'story', `Title\tBody\nOne\t${cell}`, 'paste-one');
  const wrong = paste(line('nothing'));
  assert.ok(!wrong.ok && wrong.reason === 'invalid');
  assert.match(wrong.problems[0]!, /picture line for a picture that isn't here/);
  assert.ok(paste(line(from.id)).ok);
  const [entry] = store.listEntries('story', { limit: 10 }).entries;
  assert.notEqual(inBody(entry!.id)[0], from.id);
  assert.equal(count(), 2);
});

test('a removed formatted field takes its pictures off the address, and removing its values ends them', async (t) => {
  const { store, source, add, inBody, shown } = await serve(t);
  const entry = add({ body: line(source().id) });
  const [copy] = inBody(entry.id);
  store.updateType('story', { label: 'Story', fields: [fields[0]!, { ...fields[1]!, hidden: true }, fields[2]!] });
  assert.equal(await shown(copy!), 404);
  assert.ok(store.pictureInfo(copy!));
  store.removeValues('story', 'body');
  assert.equal(store.pictureInfo(copy!), undefined);
});

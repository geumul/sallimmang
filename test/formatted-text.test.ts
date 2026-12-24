// A field that holds formatted text (#170), all the way through: rules, form, API, search, paste, csv, type file. How the
// text itself is read and written is in rich-text.test.ts.

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { entryName } from '../src/entry-name.ts';
import { entriesAsCsv } from '../src/export-csv.ts';
import { findByName } from '../src/find.ts';
import { readPaste } from '../src/paste.ts';
import { searchEntries, wordsOf } from '../src/search.ts';
import { issueToken } from '../src/tokens.ts';
import { BOX_SCRIPT, CALENDAR_SCRIPT, files, made, UNSAVED_SCRIPT } from '../src/script.ts';
import { readTypeFile, writeTypeFile } from '../src/type-file.ts';
import { changeType, createType, type FieldChange } from '../src/types.ts';
import { world } from './world.ts';

const ENTRIES = '/admin/types/article/entries';
const title: FieldChange = { label: 'Title', kind: 'text', required: false };
const body: FieldChange = { label: 'Body', kind: 'rich_text', required: false };

async function paper(t: TestContext, fields: FieldChange[] = [title, body]) {
  const made = await world(t);
  assert.ok(createType(made.store, { label: 'Article', fields }).ok);
  const token = issueToken(made.store, { name: 'script', access: 'read+write', types: 'every' }).secret;
  const api = async (method: 'GET' | 'POST' | 'PATCH', path: string, sent?: object) => {
    const res = await made.app.inject({ method, url: `/api/types/${path}`, headers: { authorization: `Bearer ${token}` }, ...(sent && { payload: sent }) });
    return { status: res.statusCode, body: res.json() };
  };
  const type = () => made.store.getType('article')!;
  return { ...made, api, type };
}

test('the API takes the text with its marks, keeps it one way, and gives the HTML next to it', async (t) => {
  const { api } = await paper(t);
  const made = await api('POST', 'article/entries', { data: { title: 'Pier', body: '\n##  The pier\r\nIt is **new** & [open](https://a.example)\n\n\n\n- one\n\n- two  \n' } });
  assert.equal(made.status, 201);
  assert.equal(made.body.data.body, '## The pier\n\nIt is **new** & [open](https://a.example)\n\n- one\n- two');
  const html = { body: '<h2>The pier</h2><p>It is <strong>new</strong> &amp; <a href="https://a.example">open</a></p><ul><li>one</li><li>two</li></ul>' };
  assert.deepEqual(made.body.html, html);
  assert.deepEqual((await api('GET', `article/entries/${made.body.id}`)).body, made.body);
  assert.deepEqual((await api('GET', 'article/entries')).body.entries, [made.body]);
  // What it was read as, sent back, and the same in another spelling: nothing changed, so nothing was saved (#183).
  for (const same of [made.body.data.body, `${made.body.data.body}\n\n`]) {
    const again = await api('PATCH', `article/entries/${made.body.id}`, { version: 1, data: { body: same } });
    assert.deepEqual(again.body, made.body);
  }
});

test('nothing in it is null in both, and only fields of this kind are in `html`', async (t) => {
  const { api, store } = await paper(t);
  for (const empty of [undefined, null, '', ' \n ', '>', '** **']) {
    const { body: entry } = await api('POST', 'article/entries', { data: { title: 'a', body: empty } });
    assert.equal(entry.data.body, null, JSON.stringify(empty));
    assert.deepEqual(entry.html, { body: null });
  }
  assert.ok(createType(store, { label: 'Tool', fields: [title, { label: 'Notes', kind: 'long_text', required: false }] }).ok);
  assert.ok(!('html' in (await api('POST', 'tool/entries', { data: { title: '*a*' } })).body), 'a type without one is answered as it always was');
});

test('a removed one is in neither, and is there again when the field comes back', async (t) => {
  const { api, store, type } = await paper(t);
  const { id } = (await api('POST', 'article/entries', { data: { title: 'a', body: '*a*' } })).body;
  assert.ok(changeType(store, 'article', { version: type().version, label: 'Article', fields: [{ from: 'title', ...title }] }).ok);
  const without = (await api('GET', `article/entries/${id}`)).body;
  assert.deepEqual(without.data, { title: 'a' });
  assert.ok(!('html' in without));
  assert.ok(changeType(store, 'article', { version: type().version, label: 'Article', fields: [{ from: 'title', ...title }, { from: 'body', ...body }] }).ok);
  assert.deepEqual((await api('GET', `article/entries/${id}`)).body.html, { body: '<p><em>a</em></p>' });
});

test('what cannot be read is refused with its line, and nothing is saved', async (t) => {
  const { api, store } = await paper(t, [title, { ...body, required: true }]);
  const refused = async (sent: unknown) => {
    const res = await api('POST', 'article/entries', { data: { body: sent } });
    assert.equal(res.status, 422);
    return res.body.error.fields;
  };
  assert.deepEqual(await refused('ok\n\n5 * 3'), [{ key: 'body', message: 'Body, line 3: a * is never closed. A real * is written \\*.' }]);
  assert.deepEqual(await refused(['a']), [{ key: 'body', message: 'Body has to be text. A script has to send it in quotes.' }]);
  for (const nothing of ['', '>', '** **']) assert.deepEqual(await refused(nothing), [{ key: 'body', message: 'Body is required. Fill it in.' }]);
  // An address can be a megabyte long.
  assert.ok((await refused(`[a](${'x'.repeat(100_000)})`))[0].message.length < 400);
  assert.equal(store.listEntries('article', { limit: 1 }).entries.length, 0);
});

test('a save that leaves it alone does not touch it', async (t) => {
  const { api } = await paper(t);
  const made = (await api('POST', 'article/entries', { data: { title: 'a', body: '**a**' } })).body;
  const { status, body: saved } = await api('PATCH', `article/entries/${made.id}`, { version: 1, data: { title: 'b' } });
  assert.equal(status, 200);
  assert.equal(saved.data.body, '**a**');
});

test('the form shows what is kept, and what cannot be read stays in the box as it was typed', async (t) => {
  const { store, send } = await paper(t);
  const bad = await send('POST', ENTRIES, { f_title: 'a', r_body: '1', f_body: '# Big\r\n<b>' });
  assert.equal(bad.status, 422);
  assert.match(bad.page, /Body, line 1: a heading is written ## and a space/);
  assert.match(bad.page, /<textarea id="field-1"[^>]*>\n# Big\r?\n&lt;b&gt;<\/textarea>/);
  assert.equal((await send('POST', ENTRIES, { f_title: 'a', r_body: '1', f_body: '## Big\r\n\r\n\r\n\\*real' })).status, 303);
  const [entry] = store.listEntries('article', { limit: 1 }).entries;
  assert.equal(entry!.data.body, '## Big\n\n\\*real');
  assert.match((await send('GET', `${ENTRIES}/${entry!.id}`)).page, /<textarea id="field-1"[^>]*>\n## Big\n\n\\\*real<\/textarea>/);
});

test('Save pressed twice on text in another spelling is one change, and one person', async (t) => {
  const { store, send } = await paper(t);
  const { id } = store.createEntry('article', { title: 'a', body: 'old' });
  const page = (await send('GET', `${ENTRIES}/${id}`)).page;
  const marks = Object.fromEntries([...page.matchAll(/name="(m_\w+)" value="([^"]+)"/g)].map((m) => [m[1]!, m[2]!]));
  const form = { version: '1', ...marks, f_title: 'a', r_body: '1', f_body: 'new\r\n\r\n\r\n- one\r\n\r\n- two  ' };
  assert.equal((await send('POST', `${ENTRIES}/${id}`, form)).status, 303);
  assert.equal((await send('POST', `${ENTRIES}/${id}`, form)).status, 303);
  assert.equal(store.getEntry('article', id)!.version, 2);
  assert.equal(store.getEntry('article', id)!.data.body, 'new\n\n- one\n- two');
});

test('a search and a name read the words and not the marks', async (t) => {
  const { store, type } = await paper(t);
  const pier = store.createEntry('article', { title: 'Pier', body: 'the **very** best \\*real\\* [open](https://a.example/hidden)' });
  const found = async (typed: string) => (await searchEntries(store, type(), wordsOf(typed), { limit: 5 }))!.entries.map((entry) => entry.id);
  for (const typed of ['very best', 'open', '*real*']) assert.deepEqual(await found(typed), [pier.id], typed);
  for (const typed of ['**very**', 'hidden', '\\*real']) assert.deepEqual(await found(typed), [], typed);

  // Nothing but text in it: called by its first line.
  const bare = store.createEntry('article', { title: null, body: '## The **old** pier\n\nIt fell down.' });
  assert.equal(entryName(store, type(), bare, 'every'), 'The old pier');
  assert.deepEqual((await findByName(store, type(), 'old pier'))!.entries.map((entry) => entry.id), [bare.id]);
});

test('an entry cannot be looked up by it, and says so', async (t) => {
  const { api } = await paper(t);
  const { status, body: said } = await api('GET', 'article/entries?data.body=a');
  assert.equal(status, 400);
  assert.equal(said.error.message, "?data.body= can't be used: Body is formatted text, and entries can't be looked up by that.");
});

test('the download pastes back as it was, and a cell that cannot be read says its line', async (t) => {
  const { store, type } = await paper(t);
  const texts = ['- one\n- two "**three**"', '## a\n\n> b, c', '1. a\n2. b', "\\- a\n'b'", '[a](https://a.example)', '= a', '*a*'];
  for (const text of texts) store.createEntry('article', { title: 'a', body: text });
  const file = entriesAsCsv(store, type(), 'http://a.example');
  assert.ok(file.ok);
  let csv = '';
  for await (const piece of file.pieces) csv += piece;
  // As a spreadsheet hands it over: tabs, and quotes where a cell needs them.
  const sheet = csv.replace(/^﻿/, '').replace(/^(Title|a),/gm, '$1\t');
  const back = readPaste(store, type(), sheet);
  assert.ok(back.ok, JSON.stringify(back));
  assert.deepEqual(back.rows.map((row) => row.data.body), texts);

  const bad = readPaste(store, type(), 'Title\tBody\nPier\t"ok\n\n# Big"');
  assert.deepEqual(bad, {
    ok: false,
    problems: [
      'Row 2, "Body": it says "ok # Big". Line 3: a heading is written ## and a space, a smaller one ### and a space. A line that really starts with # is written \\#.',
    ],
  });
});

test('an earlier save and a deleted entry come back with it', async (t) => {
  const { store, send } = await paper(t);
  const { id } = store.createEntry('article', { title: 'a', body: '**a** \\[b\\]' });
  const { version } = store.getEntry('article', id)!;
  store.deleteEntry('article', id, version);
  assert.equal((await send('POST', `${ENTRIES}/deleted/${id}`, { version: String(version) })).status, 303);
  assert.equal(store.getEntry('article', id)!.data.body, '**a** \\[b\\]');
});

test('a type file with one is version 8, and one that says 7 is told so', async (t) => {
  const { type } = await paper(t);
  const file = writeTypeFile([type()]);
  assert.equal(JSON.parse(file).sallimmang, 8);
  assert.ok(readTypeFile(file).ok);
  const old = readTypeFile(file.replace('"sallimmang": 8', '"sallimmang": 7'));
  assert.ok(!old.ok);
  assert.match(old.message, /Field "body" of "article" is formatted text, which a file saved as version 7 can't hold\./);
});

test('the admin shows it formatted, one heading level down, with links in a new tab, and says how the marks are written', async (t) => {
  const { store, send } = await paper(t);
  const text = '## The pier\n\nIt is **new** [open](https://a.example)\n\n### Small\n\n- one\n- two';
  assert.equal((await send('POST', ENTRIES, { f_title: 'Pier', r_body: '1', f_body: text })).status, 303);
  const [entry] = store.listEntries('article', { limit: 1 }).entries;
  const id = entry!.id;

  // The form keeps the marks in its box, and says how they're written under it, tied to the box.
  const form = (await send('GET', `${ENTRIES}/${id}`)).page;
  assert.match(form, /<textarea id="field-1"[^>]*aria-describedby="field-1-marks"[^>]*>\n## The pier/);
  assert.match(form, /<span id="field-1-marks">Links and formatting in a paste are lost here\. Turn on JavaScript to keep them\. Write \*\*bold\*\*/);

  // The delete page is for telling which entry it is: the first of the words, so the button stays near (#208).
  const deleting = (await send('GET', `${ENTRIES}/${id}/delete`)).page;
  assert.match(deleting, /<dd>The pier\s+It is new open/);
  assert.doesNotMatch(deleting, /<h3>|\*\*new\*\*/);

  // A clash is the other way: theirs as marks, like the box it's compared with, so a changed address can be seen and copied.
  const opened = Object.fromEntries([...form.matchAll(/<input type="hidden" name="([^"]*)" value="([^"]*)">/g)].map(([, name, value]) => [name!, value!]));
  await send('POST', `${ENTRIES}/${id}`, { ...opened, f_title: 'Pier', r_body: '1', f_body: text.replace('a.example', 'b.example') });
  const clash = (await send('POST', `${ENTRIES}/${id}`, { ...opened, f_title: 'Pier', r_body: '1', f_body: `${text}\n\nMore.` })).page;
  assert.match(clash, /<textarea id="field-1-theirs" readonly[^>]*>\n## The pier/);
  assert.match(clash, /\[open\]\(https:\/\/b\.example\)/);

  // Set beside another version it's formatted, and says where each link goes, or then and now would look alike.
  const earlier = (await send('GET', `${ENTRIES}/${id}/saves/1`)).page;
  assert.match(earlier, /<h3>The pier<\/h3>/);
  assert.match(earlier, /<h4>Small<\/h4>/);
  assert.match(earlier, /<strong>new<\/strong>/);
  assert.match(earlier, /<ul><li>one<\/li><li>two<\/li><\/ul>/);
  for (const host of ['a', 'b']) {
    assert.ok(earlier.includes(`<a href="https://${host}.example" target="_blank" rel="noopener">open</a> (https://${host}.example)`));
  }
});

test('the scripts in src/served are what src says: if not, run node src/script.ts', () => {
  for (const [name, served] of files) assert.equal(served, made(name), name);
});

test('only a form with formatted text or a date on it may run a script, and only ours', async (t) => {
  const { app, store, send } = await paper(t);
  assert.ok(createType(store, { label: 'Tool', fields: [title] }).ok);
  const policy = async (url: string) => {
    let res = await send('GET', url);
    if (res.to !== '') res = await send('GET', res.to);
    assert.equal(res.status, 200, url);
    return { page: res.page, script: /script-src[^;]*/.exec(String(res.headers['content-security-policy']))?.[0] };
  };
  assert.ok(createType(store, { label: 'Fair', fields: [title, { label: 'Day', kind: 'date', required: false }] }).ok);
  assert.ok(createType(store, { label: 'Show', fields: [{ label: 'Doors open', kind: 'date_time', required: false }] }).ok);
  for (const key of ['fair', 'show']) {
    const dated = await policy(`/admin/types/${key}/entries/new`);
    assert.equal(dated.script, "script-src 'self'", key);
    assert.ok(dated.page.includes(`<script type="module" src="${CALENDAR_SCRIPT}"></script>`), key);
    assert.ok(!dated.page.includes(BOX_SCRIPT), key);
  }
  // The form over a list has From and To. The list without the form, below, has no script.
  const narrowed = await policy('/admin/types/fair/entries?data.day.from=2026-12-01');
  assert.equal(narrowed.script, "script-src 'self'");
  assert.ok(narrowed.page.includes(`<script type="module" src="${CALENDAR_SCRIPT}"></script>`));
  assert.equal([...narrowed.page.matchAll(/data-calendar="date"/g)].length, 2);
  assert.equal((await send('GET', CALENDAR_SCRIPT)).status, 200);
  const form = await policy(`${ENTRIES}/new`);
  assert.equal(form.script, "script-src 'self'");
  assert.ok(form.page.includes(`<script type="module" src="${BOX_SCRIPT}"></script>`));
  assert.ok(!form.page.includes(CALENDAR_SCRIPT));
  // Every entry form asks before it's left with changes (#308), so a form with only a title has that script and no other.
  const plain = await policy('/admin/types/tool/entries/new');
  assert.equal(plain.script, "script-src 'self'");
  assert.ok(plain.page.includes(`<script type="module" src="${UNSAVED_SCRIPT}"></script>`));
  assert.ok(!plain.page.includes(BOX_SCRIPT) && !plain.page.includes(CALENDAR_SCRIPT));
  for (const url of ['/admin', '/admin/types/fair/entries', '/admin/types/fair', ENTRIES, '/admin/types/article']) {
    const { page, script } = await policy(url);
    assert.equal(script, undefined, url);
    assert.doesNotMatch(page, /<script/, url);
  }

  const got = await send('GET', BOX_SCRIPT);
  assert.equal(got.status, 200);
  assert.match(String(got.headers['content-type']), /^text\/javascript/);
  assert.match(String(got.headers['cache-control']), /immutable/);
  assert.equal((await send('GET', BOX_SCRIPT.replace(/[^/]+\/box/, 'old/box'))).status, 404);
  assert.equal((await send('GET', BOX_SCRIPT.replace('box.js', 'store.js'))).status, 404);
  assert.equal((await app.inject({ method: 'GET', url: BOX_SCRIPT })).statusCode, 303, 'a stranger logs in first');
});

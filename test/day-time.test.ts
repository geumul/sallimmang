// A field that holds a day and a time (#169), all the way through: rules, form, API, paste, csv, type file.

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { dayTimeFrom } from '../src/day-time.ts';
import { entriesAsCsv } from '../src/export-csv.ts';
import { readPaste } from '../src/paste.ts';
import type { FieldDef } from '../src/store.ts';
import { issueToken } from '../src/tokens.ts';
import { readTypeFile, writeTypeFile } from '../src/type-file.ts';
import { changeType, createType, type FieldChange } from '../src/types.ts';
import { validateEntry } from '../src/validate.ts';
import { world } from './world.ts';

const ENTRIES = '/admin/types/event/entries';
const title: FieldChange = { label: 'Title', kind: 'text', required: false };
const starts: FieldChange = { label: 'Starts', kind: 'date_time', required: false };

async function calendar(t: TestContext) {
  const made = await world(t);
  assert.ok(createType(made.store, { label: 'Event', fields: [title, starts] }).ok);
  const token = issueToken(made.store, { name: 'site', access: 'read', types: 'every' }).secret;
  const get = async (query: string) => {
    const res = await made.app.inject({ url: `/api/types/event/entries?${query}`, headers: { authorization: `Bearer ${token}` } });
    return { status: res.statusCode, body: res.json() };
  };
  return { ...made, get, stored: (id: string) => made.store.getEntry('event', id)!.data.starts };
}

test('a day and a time is one written form, a real day and a real minute, and no time zone is dropped quietly', () => {
  const field: FieldDef = { key: 'starts', label: 'Starts', kind: 'date_time', required: false, hidden: false };
  for (const good of ['2026-12-24T19:00', '2028-02-29T00:00', '2026-12-31T23:59']) {
    assert.deepEqual(validateEntry([field], { starts: good }), { ok: true, data: { starts: good } });
  }
  const script = ' A script writes 2026-12-24T19:00, without seconds or a time zone.';
  for (const [bad, more] of [
    ['2026-12-24', ''], ['7pm', ''], ['2026-12-24 7pm', ''], ['2026-02-31 19:00', ''], ['Tuesday 19:00', ''],
    ['2026-12-24 19:00', script], ['2026-12-24T7:00', script], ['2026-12-24T24:00', script], ['2026-12-24T19:60', script],
    ['2026-02-31T19:00', script], ['2026-12-24T19:00:00', script], ['2026-12-24T19:00Z', script], ['2026-12-24T19:00+09:00', script],
    [' 2026-12-24T19:00', script], ['2026-12-24T19:00\n', script], [202612241900, script], [true, script],
  ] as const) {
    const refused = validateEntry([field], { starts: bad });
    assert.ok(!refused.ok, String(bad));
    assert.equal(refused.fields[0]!.message, `Starts has to be a real day and time, written like 2026-12-24 19:00, not ${JSON.stringify(bad)}.${more}`);
  }
});

test('what a person types becomes the stored form, and what is not a time stays as it was typed', () => {
  for (const typed of ['2026-12-24 19:00', ' 2026-12-24   19:00 ', '2026-12-24T19:00']) assert.equal(dayTimeFrom(typed), '2026-12-24T19:00');
  assert.equal(dayTimeFrom('2026-12-24 9:05'), '2026-12-24T09:05');
  for (const typed of ['2026-02-31 19:00', '2026-12-24', '2026-12-24 7pm', '2026-12-24 19:00:30', '19:00', '']) assert.equal(dayTimeFrom(typed), typed);
});

test('the form takes and shows it with a space, and the wrong one stays in the box as it was typed', async (t) => {
  const { store, send, stored } = await calendar(t);
  const bad = await send('POST', ENTRIES, { f_title: 'Choir', f_starts: '2026-12-24 7pm' });
  assert.equal(bad.status, 422);
  assert.match(bad.page, /not &quot;2026-12-24 7pm&quot;/);
  assert.match(bad.page, /<span id="field-1-format">Write it year-month-day hour:minute, like 2026-12-24 19:00\.<\/span>/);
  assert.match(bad.page, /<input id="field-1" name="f_starts" type="text" value="2026-12-24 7pm" aria-describedby="field-1-format field-1-error" aria-invalid="true">/);

  assert.equal((await send('POST', ENTRIES, { f_title: 'Choir', f_starts: '2026-12-24 9:30' })).status, 303);
  const { id } = store.listEntries('event').entries[0]!;
  assert.equal(stored(id), '2026-12-24T09:30');
  assert.match((await send('GET', `${ENTRIES}/${id}`)).page, /name="f_starts" type="text" value="2026-12-24 09:30"/);
  // The list and the page that asks before a delete: nobody reads a T.
  for (const url of [ENTRIES, `${ENTRIES}/${id}/delete`]) {
    const { page } = await send('GET', url);
    assert.match(page, /2026-12-24 09:30/, url);
    assert.doesNotMatch(page, /2026-12-24T09:30/, url);
  }
  // Saved with the box untouched: the value stays, and nothing says it changed.
  await send('POST', `${ENTRIES}/${id}`, { version: '1', f_title: 'Carols', f_starts: '2026-12-24 09:30' });
  assert.equal(stored(id), '2026-12-24T09:30');
  const saves = await send('GET', `${ENTRIES}/${id}/saves`);
  assert.equal(saves.status, 200);
  assert.doesNotMatch(saves.page, /Starts/);
});

test('Save pressed twice on 9:30 is one change, and one person', async (t) => {
  const { add, send, stored } = await calendar(t);
  const { id } = add('event', { title: 'Choir', starts: '2026-12-24T19:00' });
  const { page } = await send('GET', `${ENTRIES}/${id}`);
  const marks = Object.fromEntries([...page.matchAll(/name="(m_\w+)" value="([^"]*)"/g)].map(([, name, mark]) => [name!, mark!]));
  assert.deepEqual(Object.keys(marks), ['m_title', 'm_starts']);
  const form = { version: '1', f_title: 'Choir', f_starts: '2026-12-24 9:30', ...marks };
  for (const press of [1, 2]) {
    const saved = await send('POST', `${ENTRIES}/${id}`, form);
    assert.equal(saved.status, 303, `press ${press}`);
    assert.equal(stored(id), '2026-12-24T09:30');
  }
});

test('removed while the form was open, an untouched time is not something typed that would be lost', async (t) => {
  const { store, add, send, stored } = await calendar(t);
  const { id } = add('event', { title: 'Choir', starts: '2026-12-24T19:00' });
  assert.ok(changeType(store, 'event', { version: store.getType('event')!.version, label: 'Event', fields: [{ ...title, from: 'title' }] }).ok);
  const saved = await send('POST', `${ENTRIES}/${id}`, { version: '1', f_title: 'Carols', f_starts: '2026-12-24 19:00' });
  assert.equal(saved.status, 303, saved.page);
  assert.equal(stored(id), '2026-12-24T19:00');
  const changed = await send('POST', `${ENTRIES}/${id}`, { version: '2', f_title: 'Carols', f_starts: '2026-12-24 20:00' });
  assert.equal(changed.status, 422);
  assert.match(changed.page, /2026-12-24 20:00/);
});

test('from and to take a minute or a whole day, and the day as an end has its evening in it', async (t) => {
  const { add, get } = await calendar(t);
  for (const at of ['2026-12-23T23:59', '2026-12-24T00:00', '2026-12-24T19:00', '2026-12-24T23:59', '2026-12-25T00:00']) add('event', { title: at, starts: at });
  add('event', { title: 'some day' });
  const found = async (query: string) => {
    const { status, body } = await get(query);
    assert.equal(status, 200, JSON.stringify(body));
    return body.entries.map((entry: { data: { title: string } }) => entry.data.title.slice(8));
  };
  assert.deepEqual(await found('data.starts.from=2026-12-24&data.starts.to=2026-12-24&sort=data.starts'), ['24T00:00', '24T19:00', '24T23:59']);
  assert.deepEqual(await found('data.starts.from=2026-12-24T19:00&sort=data.starts'), ['24T19:00', '24T23:59', '25T00:00']);
  assert.deepEqual(await found('data.starts.to=2026-12-24T19:00&sort=-data.starts'), ['24T19:00', '24T00:00', '23T23:59']);
  assert.deepEqual(await found('data.starts=2026-12-24T19:00'), ['24T19:00']);

  const day = await get('data.starts=2026-12-24');
  assert.equal(day.status, 400);
  assert.match(day.body.error.message, /Starts has a time too\. For all of that day, use \?data\.starts\.from=2026-12-24&data\.starts\.to=2026-12-24\.$/);
  for (const bad of ['2026-02-31', '2026-12-24T19:00Z', 'now']) assert.equal((await get(`data.starts.from=${bad}`)).status, 400, bad);
});

test('sorted by it, page by page, every entry comes once', async (t) => {
  const { add, get } = await calendar(t);
  const times = ['2026-12-24T19:00', '2026-12-24T09:00', undefined, '2026-12-24T19:00', '2025-01-01T00:00'];
  times.forEach((at, i) => add('event', { title: `${i}`, ...(at === undefined ? {} : { starts: at }) }));
  const seen: string[] = [];
  let next = '';
  do {
    const { body } = await get(`sort=data.starts&limit=1${next && `&cursor=${next}`}`);
    seen.push(...body.entries.map((entry: { data: { title: string } }) => entry.data.title));
    next = body.next ?? '';
  } while (next && seen.length < 9);
  assert.deepEqual(seen, ['4', '1', '3', '0', '2']);
});

test('a search finds it the way it is read, and an entry with nothing else in it is called by it', async (t) => {
  const { add, send } = await calendar(t);
  add('event', { starts: '2026-12-24T19:00' });
  for (const words of ['19:00', '2026-12-24', '2026-12-24 19:00']) {
    assert.match((await send('GET', `${ENTRIES}?${new URLSearchParams({ q: words })}`)).page, />2026-12-24 19:00</, words);
  }
});

test('pasted as sheets write it, and the download pastes back as it was', async (t) => {
  const { store, add } = await calendar(t);
  const type = store.getType('event')!;
  const read = readPaste(store, type, 'Title\tStarts\na\t2026-12-24 19:00\nb\t2026-12-24 19:00:00\nc\t2026. 3. 7. 9:05\nd\t2026년 3월 7일 19:05\ne\t2026-12-24T19:00\nf\t');
  assert.ok(read.ok, JSON.stringify(read));
  assert.deepEqual(read.rows.map(({ data }) => data.starts), ['2026-12-24T19:00', '2026-12-24T19:00', '2026-03-07T09:05', '2026-03-07T19:05', '2026-12-24T19:00', null]);
  for (const cell of ['2026-12-24', '12/24/2026 19:00', '2026-12-24 19:00:30', '2026-12-24 7:00 PM', '46380.79']) {
    const refused = readPaste(store, type, `Title\tStarts\na\t${cell}`);
    assert.ok(!refused.ok, cell);
    assert.match(refused.problems[0]!, /Write the day and the time like 2026-12-24 19:00: set the format of the column to that, then copy again\./);
  }
  for (const cell of ['2026-02-31 19:00', '2026-12-24 25:00']) {
    const refused = readPaste(store, type, `Title\tStarts\na\t${cell}`);
    assert.ok(!refused.ok && refused.problems[0]!.endsWith('There is no such day or time.'), cell);
  }
  add('event', { title: 'Choir', starts: '2026-12-24T19:00' });
  const file = entriesAsCsv(store, type, 'http://localhost');
  assert.ok(file.ok);
  let text = '';
  for await (const piece of file.pieces) text += piece;
  assert.match(text, /Choir,2026-12-24 19:00/);
  const back = readPaste(store, type, text.replace(/^\uFEFF/, '').replaceAll(',', '\t'));
  assert.ok(back.ok, JSON.stringify(back));
  assert.deepEqual(back.rows.map(({ data }) => data), [{ title: 'Choir', starts: '2026-12-24T19:00' }]);
});

test('a type file with one is version 7, and one that says 6 is told so', () => {
  const field: FieldDef = { key: 'starts', label: 'Starts', kind: 'date_time', required: false, hidden: false };
  const file = writeTypeFile([{ key: 'event', label: 'Event', fields: [field], version: 1, hasEntries: false, created: '2026-12-23' }]);
  assert.equal(JSON.parse(file).sallimmang, 7);
  assert.ok(readTypeFile(file).ok);
  const old = readTypeFile(JSON.stringify({ ...JSON.parse(file), sallimmang: 6 }));
  assert.ok(!old.ok);
  assert.match(old.message, /is date and time, which a file saved as version 6 can't hold/);
});

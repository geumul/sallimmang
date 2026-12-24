// A type's list, narrowed by a writer, a choice or days (#236). The form is sent as a browser would send it.

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { DROPDOWN_MOST } from '../src/admin-entries.ts';
import { deleteEntry } from '../src/entries.ts';
import type { Data } from '../src/store.ts';
import { changeType, createType, type FieldChange } from '../src/types.ts';
import { world } from './world.ts';

const LIST = '/admin/types/story/entries';
const fields: FieldChange[] = [
  { label: 'Title', kind: 'text', required: true },
  { label: 'Body', kind: 'long_text', required: false },
  { label: 'Writer', kind: 'reference', required: false, target: 'person' },
  { label: 'Section', kind: 'choice', required: false, choices: [{ label: 'News' }, { label: 'Sport' }] },
  { label: 'Starts', kind: 'date_time', required: false },
];

const plain = (html: string) =>
  html.replace(/<[^>]+>/g, '').replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&quot;', '"').replaceAll('&#39;', "'").replaceAll('&amp;', '&').replace(/\s+/g, ' ').trim();

async function desk(t: TestContext, more: FieldChange[] = []) {
  const kit = await world(t);
  const { store, send, add } = kit;
  assert.ok(createType(store, { label: 'Story', fields: [...fields, ...more], publishing: true }).ok);
  const [ana, kim] = ['Ana', 'Kim'].map((name) => add('person', { name }).id) as [string, string];
  const story = (title: string, data: Data = {}) => add('story', { title, ...data });
  const read = async (at: string) => {
    const { status, page, to } = await send('GET', at);
    assert.equal(status, 200, to);
    const rows = [...page.matchAll(/<li><a href="\/admin\/types\/story\/entries\/([^"]+)"><b>([\s\S]*?)<\/b>([\s\S]*?)<\/li>/g)];
    return {
      page,
      rows: rows.map((row) => plain(row[2]!)),
      saying: rows.map((row) => plain(row[3]!)),
      line: plain(/<p id="found"[^>]*>([\s\S]*?)<\/p>/.exec(page)?.[1] ?? ''),
      on: [...(/<ul class="on"[\s\S]*?<\/ul>/.exec(page)?.[0] ?? '').matchAll(/<a href="([^"]*)">([\s\S]*?)<\/a>/g)].map((link) => ({ to: link[1]!.replaceAll('&amp;', '&'), said: plain(link[2]!) })),
      next: /<a href="([^"]*)">(?:Older|Later) entries<\/a>/.exec(page)?.[1]?.replaceAll('&amp;', '&'),
      title: plain(/<title>([\s\S]*?)<\/title>/.exec(page)![1]!),
    };
  };
  // The form with these filled in. Empty boxes are sent too.
  const find = async (typed: Record<string, string>) => {
    const sent = new URLSearchParams({ narrow: '1', q: '', f_writer: '', f_section: '', of: 'starts', from: '', to: '', ...typed });
    return send('GET', `${LIST}?${sent}`);
  };
  return { ...kit, ana, kim, story, read, find };
}

test('the form leads to an address with only what was filled in, and that page says what is on and how to take it off', async (t) => {
  const { story, find, read, ana, kim } = await desk(t);
  story('Storm', { writer: ana, section: 'news', starts: '2026-12-02T19:00' });
  story('Storm later', { writer: ana, section: 'news', starts: '2026-12-09T08:30' });
  story('Calm', { writer: ana, section: 'news', starts: '2026-12-03T00:00' });
  story('Storm by Kim', { writer: kim, starts: '2026-12-02T19:00' });
  story('No day', { writer: ana });

  const asked = await find({ q: ' storm ', f_writer: ana, from: '2026-12-01', to: ' 2026-12-09' });
  assert.equal(asked.status, 303);
  assert.equal(asked.to, `${LIST}?q=storm&data.writer=${ana}&data.starts.from=2026-12-01&data.starts.to=2026-12-09`);
  const page = await read(asked.to);
  assert.deepEqual(page.rows, ['Storm', 'Storm later']);
  assert.deepEqual(page.saying, [', Starts Wednesday 2026-12-02 19:00Writer: Ana · Section: News', ', Starts Wednesday 2026-12-09 08:30Writer: Ana · Section: News']);
  assert.equal(page.line, '2 entries, soonest Starts first.');
  assert.equal(page.title, '“storm”, Writer: Ana, From 2026-12-01, To 2026-12-09 - Story entries · sallimmang admin');
  assert.deepEqual(page.on.map(({ said }) => said), ['Stop looking for “storm” ×', 'Stop narrowing by Writer: Ana ×', 'Stop narrowing by From 2026-12-01 ×', 'Stop narrowing by To 2026-12-09 ×']);

  const without = await Promise.all(page.on.map(async ({ to }) => (await read(to)).rows));
  assert.deepEqual(without, [['Storm', 'Calm', 'Storm later'], ['Storm by Kim', 'Storm', 'Storm later'], ['Storm', 'Storm later'], ['Storm', 'Storm later']]);
  // No words: then everybody who fits is counted, and who has no day is said.
  const all = await read(page.on[0]!.to);
  assert.equal(all.line, '3 entries, soonest Starts first.');
  assert.match(plain(all.page), /1 entry has no Starts, so it isn't here\./);

  assert.equal((await find({})).to, LIST);
  assert.deepEqual((await read(`${LIST}?data.section=news`)).rows, ['Calm', 'Storm later', 'Storm']);
});

test('one page follows another in order of the day, with everything that is on', async (t) => {
  const { story, read, ana } = await desk(t);
  for (let i = 0; i < 45; i++) story(`S${i}`, { writer: ana, section: i % 2 ? 'news' : 'sport', starts: `2026-12-${String(1 + (i % 15)).padStart(2, '0')}T10:00` });
  const seen: string[] = [];
  let pages = 0;
  for (let at: string | undefined = `${LIST}?data.writer=${ana}&data.starts.from=2026-12-02`; at; pages++) {
    const page = await read(at);
    assert.equal(page.line, '42 entries, soonest Starts first.');
    seen.push(...page.rows);
    at = page.next;
  }
  assert.equal(pages, 3);
  assert.equal(new Set(seen).size, 42);
  const days = seen.map((title) => Number(title.slice(1)) % 15);
  assert.deepEqual(days, days.toSorted((a, b) => a - b));
  const past = await read(`${LIST}?data.writer=${ana}&data.starts.from=2026-12-02&before=1&at=2026-12-31T10%3A00`);
  assert.equal(past.line, 'Nothing later than this.');
  assert.match(past.page, new RegExp(`<a href="[^"]*data.starts.from=2026-12-02">Back to the first</a>`));
});

test('nothing fits, a day that is none, days the wrong way round, and something that is gone: each says so', async (t) => {
  const { store, story, read, ana, kim } = await desk(t);
  story('Storm', { writer: ana, starts: '2026-12-02T19:00' });
  const none = await read(`${LIST}?q=calm&data.writer=${ana}`);
  assert.equal(none.line, 'No entry matches all of that. Take one of these off:');
  assert.equal((await read(`${LIST}?data.writer=${kim}`)).line, 'No entry matches that. Take it off:');

  const wrong = await read(`${LIST}?data.starts.from=28/12/2026`);
  assert.deepEqual([wrong.line, wrong.rows], ['"28/12/2026" isn\'t a day. Write it year-month-day, like 2026-12-28.', []]);
  assert.match(wrong.page, /<details open>/);
  assert.match(wrong.page, /<input id="from" name="from" type="text" value="28\/12\/2026"[^>]* aria-invalid="true">/);
  assert.doesNotMatch(wrong.page, /<input id="to"[^>]*aria-invalid/);
  assert.equal((await read(`${LIST}?data.starts.from=2026-02-30&data.starts.to=soon`)).line, '"2026-02-30" and "soon" aren\'t days. Write them year-month-day, like 2026-12-28.');
  const backwards = await read(`${LIST}?data.starts.from=2026-12-31&data.starts.to=2026-12-01`);
  assert.deepEqual([backwards.line, backwards.rows], ['From 2026-12-31 to 2026-12-01 has no days in it.', []]);

  assert.ok(deleteEntry(store, 'person', kim, 1, 'every').ok);
  const gone = await read(`${LIST}?data.writer=${kim}&data.section=cooking&data.starts.from=2026-12-01`);
  assert.deepEqual(gone.rows, ['Storm']);
  for (const label of ['Writer', 'Section']) assert.match(plain(gone.page), new RegExp(`${label} isn't narrowed: what was picked isn't there any more\\.`));
  const only = await read(`${LIST}?data.writer=${kim}`);
  assert.deepEqual([only.rows, only.line, only.title], [['Storm'], '1 entry, newest saved first.', 'Story entries · sallimmang admin']);
  // Nothing anybody can put in an address is more than that.
  for (const odd of ['data.=1', 'data.title=Storm', 'data.starts=2026-12-02', 'data.writer.from=1', 'data.constructor=x', 'q=a&q=b', 'at=5&before=2', 'data.starts.from=2026-12-01&before=5', `data.writer=${ana}&data.writer=${kim}`]) await read(`${LIST}?${odd}`);
});

test('what is saved and not published is in the list too, and the row says what it will be', async (t) => {
  const { store, story, read, ana, kim } = await desk(t);
  const calm = story('Calm', { writer: kim, starts: '2026-12-02T19:00' });
  const waits = (data: Data) => store.putWaiting({ type: 'story', id: calm.id, isNew: false, data, was: {} }, true);
  const says = async (at: string) => {
    const { rows, saying, line } = await read(`${LIST}?${at}`);
    assert.deepEqual(rows, ['Calm'], at);
    assert.ok(!line || /^1 /.test(line), line);
    return /Not published yet: .*/.exec(saying[0]!)?.[0];
  };
  waits({ writer: ana });
  assert.equal(await says(`data.writer=${ana}`), 'Not published yet: Writer is Ana.');
  assert.equal(await says(`data.writer=${kim}`), 'Not published yet: Writer is Ana.');
  assert.equal(await says('q=ana'), 'Not published yet: Writer is Ana.');
  assert.equal(await says('q=calm'), undefined);
  waits({ writer: null, title: 'Storm warning', body: 'Long. '.repeat(20) + 'A storm.', starts: '2026-12-09T08:00' });
  assert.equal(await says('q=storm'), 'Not published yet: Title is “Storm warning”, Body has “storm”.');
  assert.equal(await says('q=calm'), 'Not published yet: Title is “Storm warning”.');
  assert.equal(await says(`data.writer=${kim}`), 'Not published yet: Writer is empty.');
  assert.equal(await says('data.starts.from=2026-12-05'), 'Not published yet: Starts is 2026-12-09 08:00.');
  assert.deepEqual((await read(`${LIST}?data.writer=${ana}`)).rows, []);
});

test('who has no day is counted with what waits, as the list is', async (t) => {
  const { store, story, read, ana, kim } = await desk(t);
  const waits = (id: string, data: Data, isNew = false) => store.putWaiting({ type: 'story', id, isNew, data, was: {} }, true);
  const none = async (at = '') => {
    const { page, rows } = await read(`${LIST}?data.starts.from=2026-01-01${at}`);
    return [rows.length, /(\d+) (?:entry has|entries have) no Starts/.exec(plain(page))?.[1]];
  };
  story('Out with a day', { writer: ana, starts: '2026-12-02T19:00' });
  const later = story('Out, its day waits', { writer: ana });
  assert.deepEqual(await none(), [1, '1']);
  waits(later.id, { starts: '2026-12-03T19:00' });
  assert.deepEqual(await none(), [2, undefined]);
  // It's by Kim once it's published, and by Ana until then: with either it has a day.
  waits(later.id, { starts: '2026-12-03T19:00', writer: kim });
  assert.deepEqual(await none(`&data.writer=${kim}`), [1, undefined]);
  waits(randomUUID(), { title: 'New, no day', writer: kim }, true);
  waits(randomUUID(), { title: 'New, a day', writer: kim, starts: '2026-12-04T19:00' }, true);
  assert.deepEqual(await none(), [3, '1']);
  assert.deepEqual(await none(`&data.writer=${kim}`), [2, '1']);
});

test('with more people than a dropdown takes: find one by name, pick, and the rest that was filled in stays', async (t) => {
  const { story, add, send, find, read, ana } = await desk(t);
  for (let i = 0; i <= DROPDOWN_MOST; i++) add('person', { name: `Somebody ${i}` });
  story('Storm', { writer: ana, section: 'news' });
  for (let i = 0; i < 25; i++) story(`Other ${i}`);
  const start = await read(LIST);
  assert.match(start.page, /<details><summary>Narrow by Writer, Section, Starts<\/summary>/);
  assert.doesNotMatch(start.page, /Somebody/);

  // Its own button, and Enter in its box: both only look.
  for (const pressed of [{ find: 'writer' }, {}] as Record<string, string>[]) {
    const looked = await find({ q: 'storm', f_section: 'news', from: '2026-12-01', q_writer: 'ana', ...pressed });
    assert.equal(looked.status, 200);
    assert.match(looked.page, /<details open>/);
    assert.match(plain(looked.page), /1 found\. Press Find below\./);
    assert.match(looked.page, new RegExp(`<input type="radio" name="f_writer" value="${ana}" checked> Ana`));
    assert.match(looked.page, /<input id="by-writer"[^>]* autofocus>/);
    assert.equal([...looked.page.matchAll(/ autofocus/g)].length, 1);
    assert.match(looked.page, /<option value="news" selected>/);
    assert.match(looked.page, /name="from" type="text" value="2026-12-01"/);
  }
  const picked = await find({ q_writer: 'ana', was_writer: 'ana', had_writer: '', f_writer: ana });
  assert.equal(picked.to, `${LIST}?data.writer=${ana}`);
  const narrowed = await send('GET', picked.to);
  assert.match(narrowed.page, new RegExp(`value="${ana}" checked> Ana`));
  assert.equal((await read(picked.to)).on[0]!.said, 'Stop narrowing by Writer: Ana ×');
  assert.match(plain((await find({ q_writer: 'zebra', find: 'writer' })).page), /No Person has "zebra" in its name\./);
  // The only match was ticked for them. Looking for somebody else doesn't bring it along as if they'd picked it.
  const ticked = { q_writer: 'ana', was_writer: 'ana', had_writer: '', one_writer: ana, f_writer: ana };
  assert.equal((await find(ticked)).to, `${LIST}?data.writer=${ana}`);
  for (const pressed of [{ find: 'writer' }, {}] as Record<string, string>[]) {
    const again = await find({ ...ticked, q_writer: 'somebody 1', ...pressed });
    assert.doesNotMatch(again.page, new RegExp(`value="${ana}"`));
    assert.match(again.page, /<input type="radio" name="f_writer" value="" checked> Any/);
    assert.match(plain(again.page), /Pick one, then press Find below\./);
  }
});

test('two fields with a day: one is picked, and what is on says which. Nothing to narrow by: the box as it was', async (t) => {
  const { store, story, find, read, add } = await desk(t, [{ label: 'Ends', kind: 'date', required: false }]);
  story('Long one', { starts: '2026-12-01T10:00', ends: '2026-12-20' });
  story('Short one', { starts: '2026-12-02T10:00', ends: '2026-12-02' });
  const { to } = await find({ of: 'ends', to: '2026-12-10' });
  assert.equal(to, `${LIST}?data.ends.to=2026-12-10`);
  const page = await read(to);
  assert.deepEqual([page.rows, page.saying[0]!.slice(0, 27)], [['Short one'], ', Ends Wednesday 2026-12-02']);
  assert.equal(page.on[0]!.said, 'Stop narrowing by Ends to 2026-12-10 ×');
  assert.match(page.page, /<option value="ends" selected>Ends<\/option>/);

  // Nobody can fill that in, but it can be typed.
  const both = await read(`${LIST}?data.starts.from=2026-12-02&data.ends.to=2026-12-10`);
  assert.deepEqual(both.rows, ['Short one']);
  assert.match(plain(both.page), /Ends isn't narrowed: a list has the days of one field at a time, and this one has Starts\./);

  const type = store.getType('story')!;
  const kept = type.fields.map(({ key, label, kind, required, target }): FieldChange => ({ from: key, label, kind, required, target, ...(key === 'section' && { choices: [{ from: 'news', label: 'News' }] }) }));
  const done = changeType(store, 'story', { version: type.version, label: 'Story', fields: kept });
  assert.ok(done.ok, JSON.stringify(done));
  assert.doesNotMatch((await read(`${LIST}?q=one`)).page, /Sport<\/option>/);
  assert.match(plain((await read(`${LIST}?data.section=sport`)).page), /Section isn't narrowed: what was picked isn't there any more\./);

  for (let i = 0; i < 25; i++) add('person', { name: `P${i}` });
  const people = await read('/admin/types/person/entries');
  assert.doesNotMatch(people.page, /Narrow by/);
  assert.match(people.page, /class="find"/);
});

test("a writer's page says how many have them, and leads to the list of those", async (t) => {
  const { store, story, send, read, add, ana, kim } = await desk(t, [{ label: 'Second writer', kind: 'reference', required: false, target: 'person' }]);
  story('One', { writer: ana });
  story('Two', { writer: ana, second_writer: ana });
  const calm = story('Calm', { writer: kim });
  store.putWaiting({ type: 'story', id: calm.id, isNew: false, data: { writer: ana }, was: {} }, true);
  add('recipe', { title: 'Dal', cook: ana });
  const lines = async (id: string) =>
    [...(await send('GET', `/admin/types/person/entries/${id}`)).page.matchAll(/<p>([^<]* under [^<]*)<a href="([^"]*)">([^<]*)<\/a><\/p>/g)].map(([, said, to, link]) => [`${said}${link}`, to!] as const);
  const all = await lines(ana);
  assert.deepEqual(all.map(([said]) => said), [
    '1 Recipe entry has Ana under Cook. Show it',
    '3 Story entries have Ana under Writer. Show them',
    '1 Story entry has Ana under Second writer. Show it',
  ]);
  const list = await read(all[1]![1]);
  assert.deepEqual([list.rows, list.line], [['Calm', 'Two', 'One'], '3 entries, newest saved first.']);
  assert.deepEqual(await lines(add('person', { name: 'Nobody' }).id), []);
});

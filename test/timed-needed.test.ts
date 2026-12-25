// Entries that go out at a time and need another one there by then (#225): a story by a writer who's new too. What the pages say
// about that is checked against what happens at the time.

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { valueMark } from '../src/marks.ts';
import { addWaiting } from '../src/publishing.ts';
import type { Data } from '../src/store.ts';
import { setTime, takeTimeOff, timeNow, TimedPublishing } from '../src/timed.ts';
import { createType } from '../src/types.ts';
import { element } from './markup.ts';
import { world } from './world.ts';

const unquoted = (text: string) => text.replaceAll('&quot;', '"').replaceAll('&#39;', "'").replaceAll('&amp;', '&');
const words = (page: string) => unquoted(page.replace(/^[\s\S]*?<main/, '<main').replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').replace(/ ([,.])/g, '$1');
const at = (hour: number, day = 16) => new Date(2031, 0, day, hour);
const typed = (hour: number) => `2031-01-16 ${String(hour).padStart(2, '0')}:00`;

async function desk(t: TestContext) {
  t.mock.timers.enable({ apis: ['Date'], now: at(14, 15) });
  const kit = await world(t);
  const { store, send } = kit;
  const text = (label: string) => ({ label, kind: 'text' as const, required: true });
  assert.ok(createType(store, { label: 'Writer', publishing: true, fields: [text('Name')] }).ok);
  const fields = [text('Title'), { label: 'By', kind: 'reference', target: 'writer', required: false }, { label: 'Follows', kind: 'reference', target: 'story', required: false }];
  assert.ok(createType(store, { label: 'Story', publishing: true, fields }).ok);
  const draft = (type: string, data: Data): string => {
    const done = addWaiting(store, type, data);
    assert.ok(done.ok, JSON.stringify(done));
    return done.id;
  };
  const kim = draft('writer', { name: 'Kim' });
  const row = (id: string, hour: number, type = 'story') => store.putTimed({ id, type, due: at(hour).toISOString(), by: 'admin' });
  // Changed behind the page, as a save would.
  const change = (id: string, data: Data, type = 'story') => {
    const { isNew, at } = store.getWaiting(type, id)!;
    const was = Object.fromEntries(Object.keys(data).map((key) => [key, { mark: valueMark(null), by: 'admin' as const, at }]));
    store.putWaiting({ type, id, isNew, data, was }, false);
  };
  const own = (id: string, type = 'story') => `/admin/types/${type}/entries/${id}`;
  // The hidden boxes of the form that goes to an address ending in this, with more over them.
  const press = async (page: string, end: string, more: Record<string, string> = {}) => {
    const form = [...page.matchAll(/<form method="post" action="([^"]*)"[\s\S]*?<\/form>/g)].find(([, action]) => action!.endsWith(end));
    assert.ok(form, `no form to ${end}: ${words(page)}`);
    const sent = [...form[0].matchAll(/<input type="hidden" name="([^"]*)" value="([^"]*)">/g)].map(([, name, value]): [string, string] => [name!, unquoted(value!)]);
    const { status, page: answer, to } = await send('POST', form[1]!, [...sent, ...Object.entries(more)]);
    return status === 303 ? { status, page: (await send('GET', to)).page } : { status, page: answer };
  };
  const open = async (url: string) => (await send('GET', url)).page;
  const timePage = async (id: string, type: string) => open(unquoted(/<a href="([^"]*)">Change the time/.exec(await open(own(id, type)))![1]!));
  const look = (now: Date) => new TimedPublishing(store, () => {}).look(() => now);
  return { ...kit, draft, kim, row, change, own, press, open, timePage, look };
}

test('taking the time off a new writer says first which story will not go, and does it when told', async (t) => {
  const { store, draft, kim, row, own, press, open, look } = await desk(t);
  const storm = draft('story', { title: 'Storm on the quay', by: kim });
  row(kim, 6, 'writer');
  row(storm, 6);
  // Goes with or without.
  row(draft('story', { title: 'Fog' }), 6);

  const asks = await press(await open(own(kim, 'writer')), '/time/off');
  assert.equal(asks.status, 422);
  assert.match(asks.page, element('h1', 'Take the time off\\?'));
  assert.match(words(asks.page), /Kim One entry is set to go out and needs "Kim"\. It won't after this\. Storm on the quay, 16 Jan 2031, 06:00 Leave it for 06:00 Take the time off/);
  assert.ok(store.getTimed(kim));

  // Another one since the page was made. It hasn't been told of.
  row(draft('story', { title: 'Part two', follows: storm }), 7);
  const both = await press(asks.page, '/time/off');
  assert.equal(both.status, 422);
  assert.match(words(both.page), /These are set to go out and need "Kim"\. They won't after this\. Storm on the quay, 16 Jan 2031, 06:00 Part two, 16 Jan 2031, 07:00/);

  const off = await press(both.page, '/time/off');
  assert.match(words(off.page), /No time set now\./);
  assert.equal(store.getTimed(kim), undefined);
  assert.match(words(await open(own(storm))), /As it is, this won't go out 16 Jan 2031, 06:00\. Publish "Kim" first\./);
  await look(at(6));
  assert.equal(store.getEntry('story', storm), undefined);
});

test('a later time asks too, an earlier one or one that is early enough does not', async (t) => {
  const { store, draft, kim, row, press, timePage } = await desk(t);
  row(kim, 5, 'writer');
  row(draft('story', { title: 'Storm', by: kim }), 7);
  const due = () => store.getTimed(kim)!.due;
  for (const hour of [6, 4, 7]) {
    assert.equal((await press(await timePage(kim, 'writer'), '/time', { f_when: typed(hour) })).status, 303);
    assert.equal(due(), at(hour).toISOString());
  }
  const asks = await press(await timePage(kim, 'writer'), '/time', { f_when: typed(8) });
  assert.match(words(asks.page), /Set it to 16 Jan 2031, 08:00\? Kim One entry is set to go out and needs "Kim"\. It won't after this\. Storm, 16 Jan 2031, 07:00 Leave it for 07:00 Set the time/);
  assert.equal(due(), at(7).toISOString());
  assert.equal((await press(asks.page, '/time')).status, 303);
  assert.equal(due(), at(8).toISOString());
});

test('nobody is asked about one that would not have gone anyway, or about a writer who is out', async (t) => {
  const { store, add, draft, kim, row, change, own, press, open } = await desk(t);
  const storm = draft('story', { title: 'Storm', by: kim });
  row(kim, 6, 'writer');
  row(storm, 6);
  change(storm, { by: kim });
  assert.match(words((await press(await open(own(kim, 'writer')), '/time/off')).page), /No time set now\./);

  // Kim has no time now, so a story by Kim can't go at six, and a first time after that takes nothing away.
  const { due } = store.getTimed(storm)!;
  assert.equal(timeNow(store, storm)?.how, 'stuck');
  const seen = { waiting: store.getWaiting('writer', kim)!.version };
  assert.ok(setTime(store, 'writer', kim, '2031-01-16T07:00', seen).ok);
  assert.equal(store.getTimed(storm)!.due, due);

  const { id } = add('writer', { name: 'Lee' });
  store.markUnpublished(id, 'admin');
  row(id, 6, 'writer');
  row(draft('story', { title: 'Tide', by: id }), 6);
  assert.match(words((await press(await open(own(id, 'writer')), '/time/off')).page), /No time set now\./);
});

test('a story says it will not go when the writer it needs cannot', async (t) => {
  const { draft, kim, row, change, own, open } = await desk(t);
  const storm = draft('story', { title: 'Storm', by: kim });
  const part = draft('story', { title: 'Part two', follows: storm });
  row(kim, 6, 'writer');
  row(storm, 6);
  row(part, 7);
  assert.match(words(await open(own(part))), /Goes out 16 Jan 2031, 07:00/);
  change(kim, {}, 'writer');
  assert.match(words(await open(own(storm))), /As it is, this won't go out .* Publish ".*" first\./);
  assert.match(words(await open(own(part))), /As it is, this won't go out .* Publish "Storm" first\./);
});

test('what is said beforehand is what happens, however they point at each other', async (t) => {
  const { store, draft, row, change, look } = await desk(t);
  let x = 7;
  const pick = (n: number) => {
    x = (x * 1103515245 + 12345) % 2147483648;
    return Math.floor((x / 2147483648) * n);
  };
  const came = { went: 0, not: 0, asked: 0 };
  for (let round = 1; round <= 80; round++) {
    const names = ['a', 'b', 'c', 'd', 'e'];
    const writers = [0, 1].map((n) => draft('writer', { name: `Writer ${n}` }));
    const ids = names.map((title) => draft('story', { title }));
    ids.forEach((id, n) => change(id, { ...(pick(12) && { title: names[n] }), ...(pick(2) && { by: writers[pick(2)] }), ...(pick(3) && { follows: ids[pick(5)] }) }));
    writers.forEach((id) => row(id, 5 + pick(3), 'writer'));
    ids.forEach((id) => pick(8) && row(id, 5 + pick(4)));
    const all = [...writers, ...ids];
    const going = () => all.filter((id) => timeNow(store, id)?.how === 'going');

    // One is taken off, or set to another time. Who's named is who went before and doesn't now.
    const id = pick(2) ? writers[pick(2)]! : all[pick(all.length)]!;
    const timed = store.getTimed(id);
    if (timed) {
      const before = going();
      const seen = { waiting: store.getWaiting(timed.type, id)!.version, n: timed.n };
      const act = pick(2) ? (told: string[]) => takeTimeOff(store, id, timed.n, told) : ((hour) => (told: string[]) => setTime(store, timed.type, id, `2031-01-16T0${hour}:00`, seen, null, undefined, told))(5 + pick(4));
      let done = act([]);
      const named = !done.ok && done.reason === 'needed' ? done.those.map((one) => one.id) : [];
      if (named.length > 0) done = act(named);
      const after = going();
      if (done.ok) assert.deepEqual(named.sort(), before.filter((one) => one !== id && !after.includes(one)).sort(), `round ${round}`);
      came.asked += named.length;
    }

    const said = new Set(going());
    for (const hour of [5, 6, 7, 8]) await look(at(hour));
    for (const one of all) {
      const out = (store.getEntry('story', one) ?? store.getEntry('writer', one)) !== undefined;
      assert.equal(out, said.has(one), `round ${round}`);
      came[out ? 'went' : 'not']++;
    }
  }
  assert.ok(came.went > 50 && came.not > 50 && came.asked > 5, JSON.stringify(came));
});

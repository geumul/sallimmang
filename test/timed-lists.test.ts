// Where the admin says when something goes out by itself (#225), other than on the entry's own page: Writing, the lists, the pages
// that ask before something that takes the time off, and the page of who set it.

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { valueMark } from '../src/marks.ts';
import { addPerson } from '../src/people.ts';
import { addWaiting, publish, unpublish } from '../src/publishing.ts';
import type { Data, Writer } from '../src/store.ts';
import { createType } from '../src/types.ts';
import { world } from './world.ts';

const words = (page: string) => page.replace(/^[\s\S]*?<main/, '<main').replace(/<[^>]+>/g, ' ').replaceAll('&#39;', "'").replaceAll('&quot;', '"').replace(/\s+/g, ' ').replace(/ ([,.])/g, '$1');

async function desk(t: TestContext) {
  const kit = await world(t);
  const { store, send, add } = kit;
  assert.ok(createType(store, { label: 'Story', publishing: true, fields: [{ label: 'Title', kind: 'text', required: true }, { label: 'Price', kind: 'number', required: false }] }).ok);
  const list = '/admin/types/story/entries';
  const open = async (url: string) => {
    const { status, page, to } = await send('GET', url);
    return status === 303 ? (await send('GET', to)).page : page;
  };
  const draft = (title: string): string => {
    const done = addWaiting(store, 'story', { title });
    assert.ok(done.ok);
    return done.id;
  };
  // One that's out, with a change waiting.
  const changed = (title: string, data: Data = { price: 2 }): string => {
    const { id } = add('story', { title, price: 1 });
    const was = Object.fromEntries(Object.keys(data).map((key) => [key, { mark: valueMark(1), by: 'admin' as const, at: '2030-01-01T00:00:00.000Z' }]));
    store.putWaiting({ type: 'story', id, isNew: false, data, was }, false);
    return id;
  };
  const row = (id: string, more: object = {}, by: Writer | null = 'admin') => store.putTimed({ id, type: 'story', due: new Date(2031, 0, 16, 6, 0).toISOString(), by, ...more });
  const refused = (id: string) => row(id, { refused: { at: '2031-01-16T06:00:00.000Z', reason: 'clash', keys: ['price'] } });
  const person = (name: string): Writer & { person: number } => {
    const made = addPerson(store, { name, kind: 'editor' });
    assert.ok(made.ok);
    return { person: made.person.id, name };
  };
  return { ...kit, list, open, draft, changed, row, refused, person };
}

test('the list of what waits: what did not go out first, then what is set to go out, a page at a time', async (t) => {
  const { store, list, open, draft, row, refused } = await desk(t);
  const ids = Array.from({ length: 50 }, (_, i) => draft(`Number ${i}.`));
  assert.match(words(await open(`${list}?waiting=1`)), /50 in all, last changed first\. .* Number 49\./);
  assert.doesNotMatch(words(await open(list)), /go out/);

  for (const i of [3, 7]) refused(ids[i]!);
  for (let i = 10; i < 35; i++) row(ids[i]!);
  row(ids[1]!, { late: '2031-01-16T07:12:00.000Z' });
  const seen: string[] = [];
  let url: string | undefined = `${list}?waiting=1`;
  const first = words(await open(url));
  assert.match(first, /50 in all, the ones that didn't go out first, then what's set to go out, soonest first, then the rest, last changed first\./);
  assert.match(first, /Number 7\., changed [^,]+, \d\d:\d\d UTC Didn't go out\. Never published\. Number 3\./);
  assert.match(first, /Number 10\., changed [^,]+, \d\d:\d\d UTC Goes out 16 Jan 2031, 06:00\. Never published\./);
  while (url) {
    const page = await open(url);
    seen.push(...[...page.matchAll(/<b>Number (\d+)\.<\/b>/g)].map(([, n]) => n!));
    url = /<a href="([^"]*)">(?:More|Older changes)<\/a>/.exec(page)?.[1]?.replaceAll('&amp;', '&');
  }
  const down = (from: number, to: number) => Array.from({ length: from - to + 1 }, (_, i) => from - i);
  assert.deepEqual(seen.map(Number), [7, 3, ...down(34, 10).reverse(), ...down(49, 35), 9, 8, 6, 5, 4, 2, 1, 0]);

  assert.match(words(await open(list)), /50 entries have changes that aren't published\. Show them 2 entries didn't go out\. 25 entries are set to go out\./);
  for (let i = 11; i < 35; i++) store.removeTimed(ids[i]!);
  store.removeTimed(ids[3]!);
  assert.match(words(await open(list)), /1 entry didn't go out\. 1 entry is set to go out\./);
});

test('what is set to go out is listed soonest first, whatever was changed last, and over a page', async (t) => {
  const { store, list, open, draft, row } = await desk(t);
  // Set in an order that's neither how they go nor how they were saved. Two go at the same time: the one set first goes first.
  const hours = [7, 12, 6, 9, 6, ...Array.from({ length: 20 }, (_, i) => 30 - i)];
  const ids = hours.map((_, i) => draft(`Number ${i}.`));
  hours.forEach((hour, i) => row(ids[i]!, { due: new Date(2031, 0, 16, hour, 0).toISOString() }));
  const seen: number[] = [];
  let url: string | undefined = `${list}?waiting=1`;
  while (url) {
    const page = await open(url);
    seen.push(...[...page.matchAll(/<b>Number (\d+)\.<\/b>/g)].map(([, n]) => Number(n)));
    url = /<a href="([^"]*)">More<\/a>/.exec(page)?.[1]?.replaceAll('&amp;', '&');
  }
  const soonest = hours.map((_, i) => i).sort((a, b) => hours[a]! - hours[b]! || a - b);
  assert.deepEqual(seen, soonest);
  assert.equal(store.countTimed('story').set, hours.length);
});

test('Writing says what did not go out, and only then', async (t) => {
  const { open, draft, changed, row, refused } = await desk(t);
  const storm = draft('Storm');
  row(storm);
  const set = words(await open('/admin'));
  assert.match(set, /Not published yet Storm, Story, changed [^,]+, \d\d:\d\d UTC Goes out 16 Jan 2031, 06:00\./);
  assert.doesNotMatch(set, /didn't go out|late/i);

  refused(storm);
  const one = await open('/admin');
  assert.match(one, new RegExp(`<p><a href="/admin/types/story/entries/${storm}">1 entry</a> didn't go out\\.</p>`.replace("'", "(?:'|&#39;)")));
  assert.ok(one.indexOf('go out') < one.indexOf('New Story'));

  for (let i = 0; i < 6; i++) refused(changed(`Fog ${i}`));
  assert.match(words(await open('/admin')), /7 entries didn't go out\. Fog 5 \(Story\) Fog 4 \(Story\) Fog 3 \(Story\) Fog 2 \(Story\) Fog 1 \(Story\) and 2 more/);

  // It should be out by now, and something is in the way.
  row(changed('Tide'), { due: new Date(Date.now() - 20 * 60_000).toISOString() });
  row(changed('Just now'), { due: new Date(Date.now() - 5_000).toISOString() });
  const late = words(await open('/admin'));
  assert.match(late, /Saved last .*Storm, Story, saved .*? Didn't go out\./);
  assert.match(late, /1 entry is late going out\./);
  assert.match(late, /Tide, Story, changed .*? Late, due \d+ \w+, \d\d:\d\d\./);
});

test('a row says when it will not go out as it is, on Writing and in the lists', async (t) => {
  const { store, list, open, changed, row } = await desk(t);
  // A required box that somebody emptied, and one that was changed two ways.
  const [emptied, both, fine] = [changed('Fog', { title: null }), changed('Tide'), changed('Storm')];
  const waiting = store.getWaiting('story', emptied)!;
  store.putWaiting({ ...waiting, was: { title: { ...waiting.was['title']!, mark: valueMark('Fog') } } }, false);
  store.updateEntry('story', both, 1, { title: 'Tide', price: 9 });
  for (const id of [emptied, both, fine]) row(id);
  for (const url of ['/admin', `${list}?waiting=1`]) {
    const page = words(await open(url));
    for (const name of ['Fog', 'Tide']) assert.match(page, new RegExp(`${name}, [^.]*Won't go out 16 Jan 2031, 06:00 as it is\\.`));
    assert.match(page, /Storm, [^.]*Goes out 16 Jan 2031, 06:00\./);
  }
});

test('the pages that ask before Unpublish, Throw away and Delete say it will not go out after', async (t) => {
  const { store, list, open, draft, changed, row, refused } = await desk(t);
  const [old, fresh] = [changed('Figures'), draft('Storm')];
  const pages = [`${list}/${old}/unpublish`, `${list}/${old}/throw-away`, `${list}/${old}/delete`, `${list}/${fresh}/delete`];
  const SAYS = /It's set to go out 16 Jan 2031, 06:00\. It won't after this\./;
  for (const page of pages) assert.doesNotMatch(words(await open(page)), /set to go out/);
  row(old);
  row(fresh);
  for (const page of pages) assert.match(words(await open(page)), SAYS);
  // There's no time to lose on one that couldn't go.
  refused(old);
  for (const page of pages.slice(0, 3)) assert.doesNotMatch(words(await open(page)), SAYS);
  assert.ok(store.getTimed(old));
});

test('Unpublish from an old page says whose time it took off, and from one that said so it does not', async (t) => {
  const { store, list, open, send, changed, row, person } = await desk(t);
  const [ana, id] = [person('Ana'), changed('Figures')];
  const unpublishFrom = async (page: string) => {
    const n = /name="n" value="(\d+)"/.exec(page)?.[1];
    const { to } = await send('POST', `${list}/${id}/unpublish`, n === undefined ? {} : { n });
    return { to, page: words((await send('GET', to)).page) };
  };
  const back = () => assert.ok(publish(store, 'story', id, { waiting: store.getWaiting('story', id)?.version ?? 0, entry: store.getEntry('story', id)!.version, unpublished: store.getUnpublished(id)!.n }).ok);

  row(id, {}, ana);
  const told = await unpublishFrom(await open(`${list}/${id}/unpublish`));
  assert.match(told.page, /Unpublished\. Apps don't get it now\. Check your site, in case it kept a copy\. /);
  assert.doesNotMatch(told.page, /It won't now/);
  assert.equal(store.getTimed(id), undefined);

  // Taken off by somebody else, and set to go back at six, while this page was open.
  store.removeWaiting(id);
  back();
  const old = await open(`${list}/${id}/unpublish`);
  assert.ok(unpublish(store, 'story', id, ana).ok);
  row(id, {}, ana);
  const already = await unpublishFrom(old);
  assert.match(already.page, /It was already unpublished, since [^(]+\(Ana\)\. Ana had set it to go back 16 Jan 2031, 06:00\. It won't now\./);
  assert.equal(store.getTimed(id), undefined);
  // Ana sets it again, and the same address is loaded again.
  row(id, {}, ana);
  const again = words((await send('GET', already.to)).page);
  assert.match(again, /Goes out 16 Jan 2031, 06:00, by sallimmang's clock\. Set by Ana\./);
  assert.doesNotMatch(again, /It won't now/);
  store.removeTimed(id);
  // Again, and there's nothing more to say.
  assert.doesNotMatch((await unpublishFrom(old)).page, /It won't now/);

  // Set since the page was opened, on one that's out.
  back();
  const before = await open(`${list}/${id}/unpublish`);
  row(id, {}, 'admin');
  assert.match((await unpublishFrom(before)).page, /in case it kept a copy\. The admin had set it to go out 16 Jan 2031, 06:00\. It won't now\./);

  // An address somebody made up says nothing of its own.
  for (const made of ['due=now&by=admin', 'due=2031-01-16T06:00:00.000Z&by=<b>Bo', 'due=2031-99-16T06:00:00.000Z&by=admin', 'due=2031-01-16T06:00:00.000Z&by=99', 'due=a&due=b&by=admin&by=1']) {
    assert.doesNotMatch(words(await open(`${list}/${id}?back=off&${made}`)), /had set it/);
  }
});

test("the page before somebody is taken out lists what they set to go out, and it still goes", async (t) => {
  const { open, draft, changed, row, refused, person } = await desk(t);
  const [ana, bo] = [person('Ana'), person('Bo')];
  row(draft('Storm'), {}, ana);
  row(changed('Later'), { due: new Date(2031, 0, 17, 6, 0).toISOString() }, ana);
  row(draft('Fog'), {}, bo);
  row(draft('Stuck'), { due: '2026-01-01T06:00:00.000Z' }, bo);
  refused(draft('Never'));
  const cy = person('Cy');
  row(draft('Tide'), {}, cy);
  assert.match(words(await open(`/admin/people/${cy.person}/out`)), /Cy set this one to go out, and it still will, unless/);
  const page = await open(`/admin/people/${ana.person}/out`);
  assert.match(words(page), /Set to go out Ana set these 2 to go out, and they still will, unless somebody takes the time off\. Storm, Story, goes out 16 Jan 2031, 06:00 Later, Story, goes out 17 Jan 2031, 06:00/);
  assert.match(page, /<button aria-describedby="[^"]*\btimed\b[^"]*">Take out Ana/);
  assert.match(words(await open(`/admin/people/${bo.person}/out`)), /Bo set these 2 to go out, and they still will, .*Stuck, Story, late, due \d+ \w+(?: 2026)?, \d\d:\d\d Fog, Story, goes out/);
});

test('under a box on Fix what is published: a change there keeps the rest from going out', async (t) => {
  const { list, open, changed, row } = await desk(t);
  const id = changed('Figures');
  assert.match(words(await open(`${list}/${id}/published`)), /You have a change waiting in this box\. If you change it here too, publishing yours will ask which to keep\./);
  row(id);
  assert.match(words(await open(`${list}/${id}/published`)), /You have a change waiting in this box, set to go out 16 Jan 2031, 06:00\. If you change it here too, none of it goes out then, until somebody picks which to keep\./);
});

test('the list of what is unpublished says when one is set to go back', async (t) => {
  const { store, list, open, add, row } = await desk(t);
  const { id } = add('story', { title: 'Storm' });
  assert.ok(unpublish(store, 'story', id).ok);
  row(id);
  assert.match(words(await open(`${list}?unpublished=1`)), /Storm, Unpublished \d+ \w+ \d{4} Goes out 16 Jan 2031, 06:00\./);
  assert.match(words(await open(list)), /1 entry is unpublished\. Show it 1 entry is set to go out\./);
});

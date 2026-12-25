// Setting a time for an entry to go out, on its own page in the admin (#225). Pages are read and sent back as a browser would, on a
// clock that the test moves. What happens at the time is in timed.test.ts.

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { updateEntry } from '../src/entries.ts';
import { addPerson } from '../src/people.ts';
import { saveWaiting, throwAway } from '../src/publishing.ts';
import { sentBoxes, valuesOf } from '../src/admin-entries.ts';
import { markOf } from '../src/marks.ts';
import type { Writer } from '../src/store.ts';
import { setTime, TimedPublishing } from '../src/timed.ts';
import { createType } from '../src/types.ts';
import { element } from './markup.ts';
import { world } from './world.ts';

const unquoted = (text: string) =>
  text.replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&quot;', '"').replaceAll('&#39;', "'").replaceAll('&amp;', '&');
const words = (page: string) => unquoted(page.replace(/<style>[\s\S]*?<\/style>/g, '').replace(/<[^>]*>/g, '')).replace(/\s+/g, ' ');
// The green line or the red one.
const said = (page: string) => unquoted(/<div role="(?:status|alert)"[^>]*>\s*<p[^>]*>([\s\S]*?)<\/p>/.exec(page)?.[1] ?? '');

// What a browser would send from the form on the page that goes to an address ending in this.
function formTo(page: string, end: string): Record<string, string> {
  const form = [...page.matchAll(/<form method="post" action="([^"]*)"[\s\S]*?<\/form>/g)].find(([, action]) => action!.endsWith(end));
  assert.ok(form, `no form to ${end}: ${words(page)}`);
  const sent: Record<string, string> = {};
  for (const [tag] of form[0].matchAll(/<input[^>]*>/g)) {
    const name = / name="([^"]*)"/.exec(tag)?.[1];
    if (name === undefined || (tag.includes('type="radio"') && !tag.includes(' checked'))) continue;
    sent[name] = unquoted(/ value="([^"]*)"/.exec(tag)?.[1] ?? '');
  }
  return sent;
}

const DAY = (day: number, hour: number, minute = 0) => new Date(2031, 0, day, hour, minute);
const SIX = '16 Jan 2031, 06:00';

async function desk(t: TestContext) {
  // A winter's afternoon, so that no clock is changed around it wherever this runs.
  t.mock.timers.enable({ apis: ['Date'], now: DAY(15, 14, 20) });
  const kit = await world(t);
  const { store, send } = kit;
  const fields = [
    { label: 'Title', kind: 'text', required: true },
    { label: 'Price', kind: 'number', required: false },
  ];
  assert.ok(createType(store, { label: 'Story', fields, publishing: true }).ok);
  const story = kit.add('story', { title: 'Storm', price: 45 });
  const list = '/admin/types/story/entries';
  const at = (id = story.id) => `${list}/${id}`;
  const open = async (url: string) => {
    const { status, page, to } = await send('GET', url);
    return status === 303 ? (await send('GET', to)).page : page;
  };
  const post = async (url: string, form: Record<string, string>) => {
    const done = await send('POST', url, form);
    return done.status === 303 ? { ...done, page: await open(done.to) } : done;
  };
  // Presses a button on the entry's form, with what's typed over what the page holds.
  const press = (page: string, button: 'save' | 'publish' | 'later', typed: Record<string, string> = {}, id = story.id) =>
    post(at(id), { ...formTo(page, `/${id}`), ...typed, ...(button !== 'save' && { [button]: '1' }) });
  const pick = (page: string, when: string, id = story.id) => post(`${at(id)}/time`, { ...formTo(page, '/time'), f_when: when });
  // A change that waits, and its time, all by the page.
  const timed = async (title = 'Gale', when = '2031-01-16 06:00') => pick((await press(await open(at()), 'later', { f_title: title })).page, when);
  const change = async (page: string) => open(unquoted(/<a href="([^"]*)">Change the time<\/a>/.exec(page)![1]!));
  const takeOff = (page: string, id = story.id) => post(`${at(id)}/time/off`, formTo(page, '/time/off'));
  const go = async (now: Date) => {
    t.mock.timers.setTime(now.getTime());
    await new TimedPublishing(store, () => {}).look();
  };
  const title = (id = story.id) => store.getEntry('story', id)?.data['title'];
  const person = (name: string): Writer => {
    const made = addPerson(store, { name, kind: 'editor' });
    assert.ok(made.ok);
    return { person: made.person.id, name };
  };
  // Somebody else's, past the pages.
  const seen = (id = story.id) => ({ waiting: store.getWaiting('story', id)?.version ?? 0, entry: store.getEntry('story', id)?.version, unpublished: store.getUnpublished(id)?.n, n: store.getTimed(id)?.n });
  const set = (when: string, by: Writer | null = null, id = story.id) => {
    const done = setTime(store, 'story', id, when, seen(id), by);
    assert.ok(done.ok, JSON.stringify(done));
  };
  const save = (key: string, text: string, by: Writer) => {
    const type = store.getType('story')!;
    const entry = store.getEntry('story', story.id)!;
    const shown = valuesOf(type, { ...entry, data: { ...entry.data, ...store.getWaiting('story', story.id)?.data } });
    const sent = new URLSearchParams({ [`m_${key}`]: markOf(shown.get(key)!), [`f_${key}`]: text });
    assert.ok(saveWaiting(store, 'story', story.id, sentBoxes(type, sent), (one) => valuesOf(type, one), by).ok);
  };
  const fix = (data: Record<string, unknown>) => assert.ok(updateEntry(store, 'story', story.id, store.getEntry('story', story.id)!.version, data).ok);
  return { ...kit, story, list, at, open, post, press, pick, timed, change, takeOff, go, title, person, seen, set, save, fix };
}

const LATER = element('button', 'Publish later');
const WHEN = element('h1', 'When should it go out\\?');

test('Publish later saves, asks when, and the entry says it goes out then, by whose clock and who set it', async (t) => {
  const { open, at, press, pick, store, story, go, title } = await desk(t);
  const page = await open(at());
  assert.match(words(page), /Save, don't publish Publish Publish later/);
  const asks = await press(page, 'later', { f_title: 'Gale' });
  assert.match(asks.page, WHEN);
  assert.equal(store.getWaiting('story', story.id)!.data['title'], 'Gale');
  assert.match(words(asks.page), /Gale Day and time.*It's 14:20 on 15 Jan 2031 on sallimmang's clock\. Set the time Cancel/);
  // The box is a date field's, with the calendar, and the keyboard starts in it.
  assert.match(asks.page, /data-calendar="date_time"/);
  assert.match(asks.page, /<input id="field-0" name="f_when"[^>]* aria-describedby="field-0-format field-0-kept" autofocus>/);
  assert.match(asks.page, /<script type="module" src="[^"]*calendar\.js">/);

  const done = await pick(asks.page, '2031-01-16 6:00');
  assert.equal(said(done.page), "Time set. Apps don't get it until then.");
  assert.ok(words(done.page).includes(`Goes out ${SIX}, by sallimmang's clock. Set by the admin. Whatever is saved here by then goes with it. Change the time Take the time off`));
  assert.doesNotMatch(done.page, LATER);
  assert.equal(title(), 'Storm');

  // A typo at five goes along, and saving says so.
  t.mock.timers.setTime(DAY(16, 5).getTime());
  const saved = await press(done.page, 'save', { f_title: 'Gales' });
  assert.equal(said(saved.page), `Saved. It still goes out ${SIX}.`);
  await go(DAY(16, 6));
  assert.equal(title(), 'Gales');
  const after = await open(at());
  assert.doesNotMatch(words(after), /Goes out|Set for/);
  assert.match(after, LATER);
});

test('a time that can’t be is refused, with what was typed still in it', async (t) => {
  const { open, at, press, pick, store, story } = await desk(t);
  const { page } = await press(await open(at()), 'later', { f_title: 'Gale' });
  for (const [typed, sentence] of [
    ['', 'Pick a day and a time.'],
    ['2031-01-16', `"2031-01-16" isn't a day and a time. Write it like 2026-12-24 06:00.`],
    ['2031-01-15 14:20', "That time has passed. It's 14:20 on 15 Jan 2031 on sallimmang's clock."],
    ['9999-12-31 23:59', "That's too far off. Pick an earlier day."],
  ]) {
    // West of Greenwich the last one is in the year 10000. Elsewhere it's a time like any other.
    if (typed!.startsWith('9999') && new Date(9999, 11, 31, 23, 59).getUTCFullYear() === 9999) continue;
    const no = await pick(page, typed!);
    assert.equal(no.status, 422);
    assert.ok(no.page.includes(`value="${typed}"`));
    assert.equal(said(no.page), sentence);
    assert.match(no.page, /<input id="field-0"[^>]* aria-describedby="refusal field-0-format[^>]* aria-invalid="true" autofocus>/);
    // What time it is there is said once.
    assert.equal(words(no.page).split("on sallimmang's clock").length, 2);
    assert.equal(store.getTimed(story.id), undefined);
  }
});

test('the time is changed and taken off, and what waits stays', async (t) => {
  const { open, at, pick, timed, change, takeOff, store, story, go, title } = await desk(t);
  const set = await timed();
  const asks = await change(set.page);
  assert.match(words(asks), new RegExp(`Set to go out ${SIX} now, by the admin\\.`));
  assert.match(asks, / name="f_when" type="text" value="2031-01-16 06:00"/);
  const moved = await pick(asks, '2031-01-17 07:30');
  assert.match(words(moved.page), /Goes out 17 Jan 2031, 07:30/);
  const off = await takeOff(moved.page);
  assert.equal(said(off.page), 'No time set now. The changes are still waiting.');
  assert.match(off.page, LATER);
  // Pressed twice.
  assert.equal(said((await takeOff(moved.page)).page), 'No time set now. The changes are still waiting.');
  await go(DAY(18, 6));
  assert.equal(title(), 'Storm');
  assert.equal(store.getWaiting('story', story.id)!.data['title'], 'Gale');
  assert.doesNotMatch(await open(at()), /Goes out/);
});

test('Publish before the time saves, and asks first, with the time as the first answer', async (t) => {
  const { open, at, press, post, timed, title, person, save, set, store, story } = await desk(t);
  // Ana's, and Ben has had the page open since before.
  const old = await open(at());
  const ana = person('Ana');
  save('price', '60', ana);
  set('2031-01-16T06:00', ana);
  const stale = await press(old, 'publish', { f_title: 'Gale' });
  assert.equal(stale.status, 422);
  assert.equal(title(), 'Storm');
  // From the page as it is now.
  const asks = await press(await open(at()), 'publish', { f_title: 'Gale' });
  assert.match(asks.page, element('h1', `Publish now instead of ${SIX}\\?`));
  assert.match(words(asks.page), /Your changes are saved\. Ana set them to go out then\. Title: Gale\. Apps get Storm\. Changed by the admin\. ?Price: 60\. Apps get 45\. Changed by Ana\. Leave it for 06:00 Publish now/);
  // Neither is filled in.
  assert.doesNotMatch(asks.page, /class="(button )?main"/);
  assert.equal(title(), 'Storm');
  const left = unquoted(/<a href="([^"]*)" class="button">Leave it/.exec(asks.page)![1]!);
  assert.equal(said(await open(left)), `Saved. It still goes out ${SIX}.`);

  const done = await post(`${at()}/publish`, formTo(asks.page, '/publish'));
  assert.equal(said(done.page), 'Published.');
  assert.equal(title(), 'Gale');
  assert.equal(store.getTimed(story.id), undefined);
  // Pressed twice.
  assert.equal(said((await post(`${at()}/publish`, formTo(asks.page, '/publish'))).page), 'Published.');

  // It has another time by now than the page that asked said.
  const again = await press((await timed('Squall')).page, 'publish');
  set('2031-01-17T07:00', ana);
  const no = await post(`${at()}/publish`, formTo(again.page, '/publish'));
  assert.equal(no.status, 422);
  assert.equal(said(no.page), 'Not published. After you opened this page it was set to go out 17 Jan 2031, 07:00.');
  assert.match(no.page, element('h1', 'Publish now instead of 17 Jan 2031, 07:00\\?'));
  assert.equal(title(), 'Gale');
});

test('what was asked is over once it went out: the entry says when', async (t) => {
  const { open, at, press, post, pick, timed, change, takeOff, go, title, person, save, set } = await desk(t);
  save('title', 'Gale', person('Ana'));
  set('2031-01-16T06:00', person('Cleo'));
  const page = await open(at());
  const asks = await press(page, 'publish');
  const when = await change(page);
  await go(DAY(16, 6));
  assert.equal(title(), 'Gale');
  const went = 'It went out at 06:00 while you had this open.';
  t.mock.timers.setTime(DAY(16, 6, 40).getTime());
  assert.equal(said((await post(`${at()}/publish`, formTo(asks.page, '/publish'))).page), went);
  assert.equal(said((await pick(when, '2031-01-16 09:00')).page), went);
  const off = await takeOff(page);
  assert.equal(said(off.page), went);
  // The address stays, and it isn't said of a later save.
  await timed('Squall', '2031-01-16 07:00');
  await go(DAY(16, 7));
  assert.equal(said(await open(off.to)), '');
});

test('a change that was saved again, thrown away and followed by a script isn’t said to have gone out', async (t) => {
  const { at, press, timed, takeOff, fix, store, story, title } = await desk(t);
  const { page } = await timed();
  await press(page, 'save', { f_title: 'Squall' });
  assert.ok(throwAway(store, 'story', story.id, store.getWaiting('story', story.id)!.version).ok);
  fix({ price: 50 });
  const off = await takeOff(page);
  assert.equal(off.to, `${at()}?back=timeOff`);
  assert.equal(said(off.page), '');
  assert.equal(title(), 'Storm');
});

test('one that can’t go is said before the time: what to fix, or which to pick', async (t) => {
  const { open, at, press, timed, fix, go, title, store, story } = await desk(t);
  const set = await timed();
  const emptied = await press(set.page, 'save', { f_title: '' });
  assert.equal(said(emptied.page), 'Saved, not published.');
  assert.match(words(emptied.page), new RegExp(`As it is, this won't go out ${SIX}\\. .*Title.* Put that right before then, and it goes out\\. Change the time`));
  assert.match(emptied.page, /<div class="missed"><p>As it is/);
  assert.doesNotMatch(emptied.page, LATER);
  const fixed = await press(emptied.page, 'save', { f_title: 'Gale' });
  assert.equal(said(fixed.page), `Saved. It still goes out ${SIX}.`);
  assert.doesNotMatch(fixed.page, /class="missed"/);

  // On the page that would stop it, and once it has.
  const under = await open(`${at()}/published`);
  assert.ok(words(under).includes(`You have a change waiting in this box, set to go out ${SIX}. If you change it here too, none of it goes out then, until somebody picks which to keep.`), words(under));
  fix({ title: 'Storms' });
  const stuck = await open(at());
  assert.ok(words(stuck).includes(`This won't go out ${SIX}: Title was changed since the waiting one was written. Press Publish later to pick which to keep.`));
  assert.match(words(stuck), /was started\. It won't go out at 06:00 until somebody picks\./);
  const which = await press(stuck, 'later');
  assert.equal(which.status, 422);
  assert.equal(said(which.page), 'Not published. Title was changed since this change was made. Pick which one to keep.');
  // Picked, and saved: the time is still there.
  const form = formTo(which.page, `/${story.id}`);
  const pickName = /<input[^>]*name="(\w+_title)"[^>]*value="yours"/.exec(which.page)![1]!;
  const picked = await press(which.page, 'save', { ...form, [pickName]: 'yours' });
  assert.equal(said(picked.page), `Saved. It still goes out ${SIX}.`);
  await go(DAY(16, 6));
  assert.equal(title(), 'Gale');
  assert.equal(store.getTimed(story.id), undefined);
});

test('one that couldn’t go says so until it’s published or has a new time or none, and a save doesn’t send it', async (t) => {
  const { open, at, press, pick, timed, takeOff, go, title, fix, story, store } = await desk(t);
  const emptied = await press((await timed()).page, 'save', { f_title: '' });
  assert.equal(emptied.status, 303);
  await go(DAY(16, 6));
  const page = await open(at());
  assert.match(words(page), new RegExp(`This didn't go out on ${SIX}\\. .*Title.* Nothing was published\\. Fix it, then press Publish or Publish later\\.`));
  assert.match(page, /<div class="missed"><p>This didn/);
  assert.match(page, LATER);
  const saved = await press(page, 'save', { f_title: 'Gale' });
  assert.equal(said(saved.page), 'Saved. It has no time set: press Publish or Publish later.');
  assert.ok(words(saved.page).includes(`This didn't go out on ${SIX}. Title needed fixing then, and doesn't any more. Nothing was published. Press Publish or Publish later.`));
  await go(DAY(16, 14));
  assert.equal(title(), 'Storm');
  // A new time.
  const again = await pick((await press(saved.page, 'later')).page, '2031-01-17 06:00');
  assert.match(words(again.page), /Goes out 17 Jan 2031, 06:00/);
  // Over a box that was changed two ways.
  fix({ title: 'Storms' });
  await go(DAY(17, 6));
  const clash = await open(at());
  assert.ok(words(clash).includes("This didn't go out on 17 Jan 2031, 06:00. Title was changed since the waiting one was written. Nothing was published. Press Publish or Publish later to pick which to keep."));
  // Publish asks nothing about a time that's over.
  assert.equal((await press(clash, 'publish')).status, 422);
  assert.equal(store.getTimed(story.id)!.refused!.reason, 'clash');
  // Or held: the time comes off, and the changes go on waiting.
  const held = await takeOff(await open(at()));
  assert.equal(said(held.page), 'No time set now. The changes are still waiting.');
  assert.doesNotMatch(held.page, /class="missed"/);
  assert.equal(store.getTimed(story.id), undefined);
  assert.doesNotMatch(words(await open('/admin')), /didn't go out/i);
  assert.equal(title(), 'Storms');
});

test('one that went late says when, until the next save, and one that’s due and not out says it’s tried', async (t) => {
  const { open, at, press, timed, go, title } = await desk(t);
  await timed();
  t.mock.timers.setTime(DAY(16, 6, 20).getTime());
  const due = await open(at());
  assert.ok(words(due).includes(`Due out ${SIX}, and not out yet. sallimmang keeps trying. If this is still here in a few minutes, tell whoever runs sallimmang.`));
  assert.match(due, /<div class="missed"><p>Due out/);
  await go(DAY(16, 7, 12));
  assert.equal(title(), 'Gale');
  const late = await open(at());
  assert.ok(words(late).includes(`Set for ${SIX}, went out 07:12.`));
  assert.match(late, LATER);
  assert.doesNotMatch((await press(late, 'save', { f_title: 'Gales' })).page, /went out/);

  await timed('Squall', '2031-01-17 06:00');
  await go(DAY(18, 1, 5));
  assert.match(words(await open(at())), /Set for 17 Jan 2031, 06:00, went out 18 Jan 2031, 01:05\./);
});

test('a new entry gets a time from its first form, and Publish asks before it, also from that form sent again', async (t) => {
  const { open, post, pick, list, store, go, title, press } = await desk(t);
  const page = await open(`${list}/new`);
  assert.match(page, LATER);
  const blank: Record<string, string> = { ...formTo(page, '/entries'), f_title: 'First', f_price: '' };
  const no = await post(list, { ...blank, f_title: '', later: '1' });
  assert.equal(no.status, 422);
  assert.equal(said(no.page), 'Not published: 1 field needs fixing.');
  assert.equal(store.countNewEntries('story'), 0);

  const asks = await post(list, { ...blank, later: '1' });
  assert.match(asks.page, WHEN);
  const id = blank['id']!;
  const set = await pick(asks.page, '2031-01-16 06:00', id);
  assert.match(words(set.page), new RegExp(`Not published: apps don't have this entry yet\\. Last changed by the admin\\. Goes out ${SIX}`));
  for (const asked of [await post(list, { ...blank, publish: '1' }), await press(set.page, 'publish', {}, id)]) {
    assert.match(asked.page, element('h1', `Publish now instead of ${SIX}\\?`));
    assert.match(words(asked.page), /Apps don't have this entry yet\. Leave it for 06:00 Publish now/);
  }
  assert.equal(title(id), undefined);
  await go(DAY(16, 6));
  assert.equal(title(id), 'First');
});

test('an unpublished entry goes back on the site at its time, and every page that sets it says so', async (t) => {
  const { open, at, press, pick, post, takeOff, store, story, go } = await desk(t);
  store.markUnpublished(story.id, 'admin');
  const asks = await press(await open(at()), 'later');
  assert.match(words(asks.page), /Unpublished since 15 Jan 2031, .* \(the admin\)\. It goes back on the site then\./);
  const set = await pick(asks.page, '2031-01-16 06:00');
  const now = await press(set.page, 'publish');
  assert.match(words(now.page), /Unpublished since .*\. Publish now puts it back on the site\./);
  assert.equal(said((await takeOff(set.page)).page), 'No time set now. It stays unpublished.');
  const again = await pick((await press(await open(at()), 'later')).page, '2031-01-16 06:00');
  assert.match(words(again.page), /Goes out/);
  // The page that asks about putting it back, from before it had a time, asks about that first.
  const plain = await post(`${at()}/publish`, { version: '1', w: '0', u: String(store.getUnpublished(story.id)!.n) });
  assert.equal(plain.status, 422);
  assert.equal(said(plain.page), `Not published. After you opened this page it was set to go out ${SIX}.`);
  await go(DAY(16, 6));
  assert.equal(store.getUnpublished(story.id), undefined);
});

test('a time set from a page that somebody has saved over, or set over, isn’t set', async (t) => {
  const { open, at, press, pick, takeOff, change, timed, person, save, set, store, story } = await desk(t);
  const ana = person('Ana');
  const asks = await press(await open(at()), 'later', { f_title: 'Gale' });
  save('price', '60', ana);
  const no = await pick(asks.page, '2031-01-16 06:00');
  assert.equal(no.status, 422);
  assert.equal(said(no.page), "The time wasn't set. It was updated while you had this open. Look it over and set it again.");
  assert.equal(store.getTimed(story.id), undefined);

  const mine = await timed('Squall');
  const changing = await change(mine.page);
  set('2031-01-17T07:00', ana);
  const over = await pick(changing, '2031-01-16 05:00');
  assert.equal(said(over.page), 'Nothing was changed. After you opened this page it was set to go out 17 Jan 2031, 07:00.');
  assert.match(over.page, /value="2031-01-16 05:00"/);
  const off = await takeOff(mine.page);
  assert.equal(said(off.page), "The time wasn't taken off. After you opened this page it was set to go out 17 Jan 2031, 07:00.");
  // With that on the screen, it's theirs to change.
  assert.match(words((await pick(over.page, '2031-01-16 05:00')).page), /Goes out 16 Jan 2031, 05:00/);
  // And not once it's not there.
  const last = await change(await open(at()));
  store.removeTimed(story.id);
  assert.equal(said((await pick(last, '2031-01-16 08:00')).page), 'Nothing was changed. After you opened this page its time was taken off.');
});

test('the page opens while another program has the file', async (t) => {
  const { open, at, timed, store } = await desk(t);
  await timed();
  store.transaction = () => {
    throw new Error('it writes');
  };
  assert.match(words(await open(at())), /Goes out/);
});

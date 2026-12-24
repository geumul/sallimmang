// Fixing what's published while something waits (#356). Pages are read and sent back as a browser would, and a token that reads
// says what's out.

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { updateEntry } from '../src/entries.ts';
import { addPerson, logIn, makeLink, setPassword } from '../src/people.ts';
import { throwAway, unpublish } from '../src/publishing.ts';
import type { Data } from '../src/store.ts';
import { issueToken } from '../src/tokens.ts';
import { changeType, createType, type FieldChange } from '../src/types.ts';
import { world } from './world.ts';

const fields: FieldChange[] = [
  { label: 'Title', kind: 'text', required: true },
  { label: 'Price', kind: 'number', required: false },
  { label: 'Story', kind: 'long_text', required: false },
  { label: 'Follows', kind: 'reference', required: false, target: 'article' },
];
const KEYS = ['title', 'price', 'story'];

const unquoted = (text: string) =>
  text.replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&quot;', '"').replaceAll('&#39;', "'").replaceAll('&amp;', '&');

// The page's own form: where it goes, and what a browser would send.
function formIn(page: string): { action: string; sent: Record<string, string> } {
  const form = [...page.matchAll(/<form method="post"[\s\S]*?<\/form>/g)].map(([one]) => one).find((one) => one.includes('class="sheet"'));
  assert.ok(form, page);
  const sent: Record<string, string> = {};
  for (const [tag] of form.matchAll(/<input[^>]*>/g)) {
    const name = / name="([^"]*)"/.exec(tag)?.[1];
    if (name === undefined || (tag.includes('type="radio"') && !tag.includes(' checked'))) continue;
    sent[name] = unquoted(/ value="([^"]*)"/.exec(tag)?.[1] ?? '');
  }
  for (const [, name, text] of form.matchAll(/<textarea[^>]* name="([^"]*)"[^>]*>\n([\s\S]*?)<\/textarea>/g)) sent[name!] = unquoted(text!);
  for (const [, name, options] of form.matchAll(/<select[^>]* name="([^"]*)"[^>]*>([\s\S]*?)<\/select>/g)) {
    sent[name!] = /<option value="([^"]*)" selected>/.exec(options!)?.[1] ?? '';
  }
  return { action: / action="([^"]*)"/.exec(form)![1]!, sent };
}

const said = (page: string) => unquoted(/<div role="(?:status|alert)"[^>]*>\s*<p>([\s\S]*?)<\/p>/.exec(page)?.[1] ?? '').replace(/<[^>]*>/g, '');
const words = (page: string) => unquoted(page.replace(/<style>[\s\S]*?<\/style>/g, '').replace(/<[^>]*>/g, '')).replace(/\s+/g, ' ');

async function paper(t: TestContext) {
  const kit = await world(t);
  const { store, app } = kit;
  assert.ok(createType(store, { label: 'Article', fields, publishing: true }).ok);
  const secret = issueToken(store, { name: 'site', access: 'read', types: 'every' }).secret;
  const story = kit.add('article', { title: 'Ferry fares', price: 45, story: 'It costs £45.' });
  const own = `/admin/types/article/entries/${story.id}`;
  const fix = `${own}/published`;

  const person = async (name: string) => {
    const added = addPerson(store, { name, kind: 'editor' });
    assert.ok(added.ok);
    assert.ok((await setPassword(store, makeLink(store, added.person.id, null)!, 'a long password')).ok);
    const cookie = `sallimmang_admin=${await logIn(store, name, 'a long password')}`;
    const send = async (method: 'GET' | 'POST', url: string, form?: Record<string, string>): Promise<{ status: number; page: string; at: string }> => {
      const headers: Record<string, string> = { host: 'localhost:3000', origin: 'http://localhost:3000', cookie };
      if (form) headers['content-type'] = 'application/x-www-form-urlencoded';
      const res = await app.inject({ method, url, headers, payload: form && new URLSearchParams(form).toString() });
      if (res.statusCode === 303) return { ...(await send('GET', String(res.headers.location))), status: 303 };
      return { status: res.statusCode, page: res.body, at: url };
    };
    const open = async (url = own) => (await send('GET', url)).page;
    // Sends a page's form to where it goes, with this typed over what it holds.
    const press = async (page: string, typed: Record<string, string> = {}) => {
      const { action, sent } = formIn(page);
      return send('POST', action, { ...sent, ...typed });
    };
    return { open, press, send };
  };
  const reads = async (): Promise<Data | undefined> => {
    const res = await app.inject({ url: `/api/types/article/entries/${story.id}`, headers: { authorization: `Bearer ${secret}` } });
    if (res.statusCode !== 200) return undefined;
    const { follows: _, ...data } = res.json().data;
    return data;
  };
  const waiting = () => store.getWaiting('article', story.id);
  return { ...kit, story, own, fix, ana: await person('Ana'), ben: await person('Ben'), reads, waiting };
}

test('a correction goes out alone, the rewrite stays waiting, and publishing the rewrite asks about the box they share', async (t) => {
  const { ana, ben, own, fix, reads, waiting } = await paper(t);
  await ana.press(await ana.open(), { f_story: 'A rewrite, TK £45', f_title: 'New title' });
  const before = waiting()!;

  assert.match(await ben.open(), new RegExp(`<a href="${fix}">fix what's published</a>`));
  const page = await ben.open(fix);
  assert.match(words(page), /Fix what's published This is what apps get now\./);
  assert.match(page, /<button class="main" aria-describedby="at-once">Publish the fix<\/button>/);
  // What apps get is in the boxes, and none of the rewrite is on the page.
  assert.equal(formIn(page).sent.f_story, 'It costs £45.');
  assert.doesNotMatch(page, /rewrite, TK|New title|name="w"|name="publish"|Apps still|Unpublish/);
  assert.match(words(page), /Ana has a change waiting in this box\. If you change it here too, publishing Ana's will ask which to keep\./);

  const done = await ben.press(page, { f_story: 'It costs £4.50.' });
  assert.equal(done.at, `${own}?back=fixed`);
  assert.equal(said(done.page), 'Published. Apps get it now. A box with a waiting change still shows that change.');
  assert.deepEqual(await reads(), { title: 'Ferry fares', price: 45, story: 'It costs £4.50.' });
  assert.deepEqual(waiting(), before);

  // Ana types one more word, and it still asks (#363).
  const refused = await ana.press(await ana.open(), { f_story: 'A rewrite, £45', publish: '1' });
  assert.equal(refused.status, 422);
  assert.match(said(refused.page), /^Not published\. Story was changed since this change was made\./);
  assert.equal((await reads())!.story, 'It costs £4.50.');
});

test('a box fixed to what was waiting in it is not waiting any more, and with nothing left the entry has nothing waiting', async (t) => {
  const { ana, ben, fix, reads, waiting } = await paper(t);
  await ana.press(await ana.open(), { f_price: '4.5', f_title: 'New title' });
  await ben.press(await ben.open(fix), { f_price: '4.5' });
  assert.deepEqual(waiting()!.data, { title: 'New title' });
  assert.deepEqual(Object.keys(waiting()!.was), ['title']);
  const done = await ben.press(await ben.open(fix), { f_title: 'New title' });
  assert.equal(said(done.page), 'Published. Apps get it now.');
  assert.equal(waiting(), undefined);
  assert.deepEqual(await reads(), { title: 'New title', price: 4.5, story: 'It costs £45.' });
});

test('two people fixing two boxes both land, and the same box asks, on this page', async (t) => {
  const { ana, ben, fix, reads, waiting } = await paper(t);
  await ana.press(await ana.open(), { f_title: 'New title' });
  const [one, two] = [await ana.open(fix), await ben.open(fix)];
  await ana.press(one, { f_price: '4.5' });
  const both = await ben.press(two, { f_story: 'It costs less.' });
  assert.match(both.at, /\?back=fixed&moved=price&to=\d+&theirs=\d+$/);
  assert.deepEqual(await reads(), { title: 'Ferry fares', price: 4.5, story: 'It costs less.' });

  const asked = await ben.press(two, { f_price: '5' });
  assert.equal(asked.status, 422);
  assert.equal(said(asked.page), 'Not saved. While you had this open, Price was changed by someone, and you changed it too. Pick which one to save.');
  assert.equal(formIn(asked.page).action, fix);
  const kept = await ben.press(asked.page, { pick_price: 'yours' });
  assert.equal(kept.status, 303);
  assert.equal((await reads())!.price, 5);
  assert.deepEqual(waiting()!.data, { title: 'New title' });
});

test('what was typed stays when it can not go out: a required box, a pick that is gone, an unpublished or deleted entry', async (t) => {
  const { store, add, ana, ben, fix, story, reads, waiting } = await paper(t);
  const old = add('article', { title: 'Old' });
  await ana.press(await ana.open(), { f_story: 'Rewrite' });
  const page = await ben.open(fix);

  const empty = await ben.press(page, { f_title: '', f_price: '7' });
  assert.equal(said(empty.page), 'Not published: 1 field needs fixing.');
  assert.deepEqual([formIn(empty.page).action, formIn(empty.page).sent.f_price], [fix, '7']);

  assert.ok(store.deleteEntry('article', old.id, 1, 'admin').ok);
  const gone = await ben.press(page, { f_follows: old.id, f_price: '7' });
  assert.equal(gone.status, 422);
  assert.match(words(gone.page), /The one you picked for "Follows" isn't in "Article" any more\./);

  // A page with no marks isn't one of ours, and nothing is guessed about it.
  const bare = await ben.send('POST', fix, { version: '1', f_title: 'X' });
  assert.equal(bare.status, 422);

  assert.ok(unpublish(store, 'article', story.id).ok);
  const off = await ben.press(page, { f_price: '7' });
  assert.equal(
    said(off.page),
    "Not published. This entry was unpublished while you had this open, so there's nothing out to fix. What you typed is still here: copy it to the entry's own page.",
  );
  assert.doesNotMatch(words(off.page), /what apps get now|a change waiting in this box/);
  assert.doesNotMatch(off.page, /at-once/);
  assert.equal(formIn(off.page).sent.f_price, '7');
  assert.equal(store.getEntry('article', story.id)!.data.price, 45);
  store.removeUnpublished(story.id);

  assert.deepEqual(await reads(), { title: 'Ferry fares', price: 45, story: 'It costs £45.' });
  assert.deepEqual(waiting()!.data, { story: 'Rewrite' });

  assert.ok(store.deleteEntry('article', story.id, store.getEntry('article', story.id)!.version, 'admin').ok);
  const deleted = await ben.press(page, { f_price: '7' });
  assert.match(said(deleted.page), /^This entry was deleted while you were editing it/);
  assert.equal(formIn(deleted.page).sent.f_price, '7');
});

test('it is only there while something waits on a published entry, and offers no entry that is not out', async (t) => {
  const { store, ana, ben, own, fix, story, waiting } = await paper(t);
  const offered = () => ana.open().then((page) => page.includes(`href="${fix}"`));
  assert.equal((await ana.send('GET', fix)).at, own);
  assert.equal(await offered(), false);

  await ana.press(await ana.open(), { f_title: 'New title' });
  assert.equal(await offered(), true);
  const added = await ana.press(await ana.open('/admin/types/article/entries/new'), { f_title: 'Not out yet' });
  assert.match(await ana.open(), /Not out yet/);
  assert.doesNotMatch(await ana.open(fix), /Not out yet/);
  // A new one that was never published has nothing out.
  assert.equal((await ana.send('GET', `${added.at.split('?')[0]}/published`)).status, 404);

  assert.ok(unpublish(store, 'article', story.id).ok);
  assert.equal((await ana.send('GET', fix)).at, own);
  assert.equal(await offered(), false);
  store.removeUnpublished(story.id);

  // Thrown away and publishing turned off while it's open: it still does what the page said, it goes to apps.
  const page = await ben.open(fix);
  assert.ok(throwAway(store, 'article', story.id, waiting()!.version).ok);
  store.throwWaiting('article', added.at.split('?')[0]!.split('/').at(-1)!, 'admin');
  const type = store.getType('article')!;
  const same = type.fields.map((f) => ({ from: f.key, label: f.label, kind: f.kind, required: f.required, ...(f.target ? { target: f.target } : {}) }));
  assert.ok(changeType(store, 'article', { version: type.version, label: type.label, fields: same, publishing: false }).ok);
  const done = await ben.press(page, { f_price: '7' });
  assert.equal(said(done.page), 'Published. Apps get it now.');
  assert.equal(store.getEntry('article', story.id)!.data.price, 7);
});

test('saving, publishing, fixing, throwing away and unpublishing from old pages: a fix leaves what waits, and only Publish sends it', async (t) => {
  let fixes = 0;
  for (let seed = 1; seed <= 4; seed++) {
    let state = seed * 7919;
    const random = (n: number) => {
      state = (state * 1103515245 + 12345) % 2147483648;
      return Math.floor((state / 2147483648) * n);
    };
    const { store, ana, ben, story, own, fix, reads, waiting } = await paper(t);
    const pages: string[] = [];
    // Values that were typed and saved without publishing, and have never been sent out.
    const secret = new Set<string>();
    let typed = 0;
    const value = (key: string) => (key === 'price' ? String(1000 + ++typed) : `${key} ${++typed}`);
    for (let step = 0; step < 200; step++) {
      const who = random(2) ? ana : ben;
      const what = random(12);
      if (what < 4 || pages.length === 0) {
        const page = await who.open(random(4) ? fix : own);
        pages.push(page);
        if (pages.length > 6) pages.shift();
      } else if (what === 4) {
        const waits = waiting();
        if (waits) assert.ok(throwAway(store, 'article', story.id, waits.version).ok);
      } else if (what === 5) {
        if (store.getUnpublished(story.id)) store.removeUnpublished(story.id);
        else if (random(3) === 0) store.markUnpublished(story.id, 'admin');
      } else {
        const page = pages[random(3) ? pages.length - 1 : random(pages.length)]!;
        const { action, sent } = formIn(page);
        const change: Record<string, string> = {};
        for (const key of KEYS) {
          if (random(3) === 0) change[`f_${key}`] = random(4) === 0 && waiting()?.data[key] !== undefined ? String(waiting()!.data[key]) : value(key);
          if (`t_${key}` in sent && random(4) > 0) change[`pick_${key}`] = random(3) ? 'yours' : 'theirs';
        }
        if (action === own && random(3) === 0) change.publish = '1';
        const had = waiting();
        const off = store.getUnpublished(story.id) !== undefined;
        const live = store.getEntry('article', story.id)!.data;
        const done = await who.press(page, change);
        const now = store.getEntry('article', story.id)!.data;
        if (done.status === 422) pages.push(done.page);
        if (done.status === 422 || off) assert.deepEqual(now, live);
        if (action === fix) {
          if (done.status === 303) fixes++;
          for (const [key, one] of Object.entries(had?.data ?? {})) {
            if (Object.hasOwn(waiting()?.data ?? {}, key)) {
              assert.deepEqual([waiting()!.data[key], waiting()!.was[key]], [one, had!.was[key]]);
            } else assert.deepEqual(now[key], one);
          }
          assert.ok(Object.keys(waiting()?.data ?? {}).every((key) => Object.hasOwn(had?.data ?? {}, key)));
        }
        // Whoever sent it out typed it there or pressed Publish.
        const sentOut = done.status === 303 && (change.publish === '1' || action === fix);
        for (const key of KEYS) {
          const waits = waiting()?.data[key];
          if (waits !== undefined && waits !== null && waits !== now[key]) secret.add(`${key} ${waits}`);
          if (now[key] !== live[key]) {
            assert.ok(sentOut, `${key} changed by neither`);
            if (action === fix) assert.equal(String(now[key]), { ...sent, ...change }[`f_${key}`]);
            secret.delete(`${key} ${now[key]}`);
          }
        }
      }
      const out = await reads();
      if (store.getUnpublished(story.id)) assert.equal(out, undefined);
      else for (const key of KEYS) assert.ok(!secret.has(`${key} ${out![key]}`), `${key} is out and was only waiting`);
    }
  }
  assert.ok(fixes > 20, `${fixes} fixes`);
});

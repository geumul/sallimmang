// Taking an entry off the site in the admin and putting it back (#295). Pages are read and sent back as a browser would, and
// after each one a token that reads says what's out.

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { updateEntry } from '../src/entries.ts';
import { addPerson } from '../src/people.ts';
import { unpublish } from '../src/publishing.ts';
import type { Data } from '../src/store.ts';
import { issueToken } from '../src/tokens.ts';
import { changeType, createType, type FieldChange } from '../src/types.ts';
import { element } from './markup.ts';
import { world } from './world.ts';

const fields: FieldChange[] = [
  { label: 'Title', kind: 'text', required: true },
  { label: 'Price', kind: 'number', required: false },
  { label: 'Story', kind: 'long_text', required: false },
  { label: 'Follows', kind: 'reference', required: false, target: 'article' },
];

const unquoted = (text: string) =>
  text.replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&quot;', '"').replaceAll('&#39;', "'").replaceAll('&amp;', '&');

// What a browser would send from the page's own form, not the one in the header.
function boxesOf(page: string): Record<string, string> {
  const form = [...page.matchAll(/<form method="post"[\s\S]*?<\/form>/g)].map(([one]) => one).find((one) => !one.includes('/admin/logout'))!;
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
  return sent;
}

// What the page says first, and everything on it as plain words.
const said = (page: string) => unquoted(/<div role="(?:status|alert)"[^>]*>\s*<p>([\s\S]*?)<\/p>/.exec(page)?.[1] ?? '');
const words = (page: string) => unquoted(page.replace(/<style>[\s\S]*?<\/style>/g, '').replace(/<[^>]*>/g, '')).replace(/\s+/g, ' ');

const WHEN = String.raw`\d{1,2} \w{3} \d{4}, \d\d:\d\d UTC`;
const OFF = "Unpublished. Apps don't get it now. Check your site, in case it kept a copy.";

async function paper(t: TestContext) {
  const kit = await world(t);
  const { store, send, app } = kit;
  assert.ok(createType(store, { label: 'Article', fields, publishing: true }).ok);
  const secret = issueToken(store, { name: 'site', access: 'read', types: 'every' }).secret;
  const story = kit.add('article', { title: 'Storm', price: 12, story: 'Rain.' });
  const list = '/admin/types/article/entries';
  const at = (id = story.id) => `${list}/${id}`;
  const open = async (url: string) => {
    const { status, page, to } = await send('GET', url);
    return status === 303 ? (await send('GET', to)).page : page;
  };
  const post = async (url: string, form: Record<string, string> = {}) => {
    const done = await send('POST', url, form);
    return done.status === 303 ? { ...done, page: await open(done.to) } : done;
  };
  // Presses a button on a page of this entry's form, with what's typed over what the page holds.
  const press = (page: string, button: 'save' | 'publish', typed: Record<string, string> = {}, id = story.id) =>
    post(at(id), { ...boxesOf(page), ...typed, ...(button === 'publish' && { publish: '1' }) });
  const off = (id = story.id) => post(`${at(id)}/unpublish`);
  // Publish, and yes to the question.
  const again = async (page: string, id = story.id) => post(`${at(id)}/publish`, boxesOf(page));
  const reads = async (id = story.id): Promise<Data | undefined> => {
    const res = await app.inject({ url: `/api/types/article/entries/${id}`, headers: { authorization: `Bearer ${secret}` } });
    return res.statusCode === 200 ? res.json().data : undefined;
  };
  const waiting = (id = story.id) => store.getWaiting('article', id)?.data;
  const ana = addPerson(store, { name: 'Ana', kind: 'editor' });
  assert.ok(ana.ok);
  return { ...kit, story, list, at, open, post, press, off, again, reads, waiting, ana: { person: ana.person.id, name: 'Ana' } };
}

const ASKS = element('h1', 'Publish it again?');

test('Unpublish is on top of a published entry, asks first, and then apps stop getting it', async (t) => {
  const { open, at, post, reads, store, story, add, list } = await paper(t);
  const page = await open(at());
  assert.match(words(page), /Change this Article entry Published: apps get it\. Unpublish/);
  assert.ok(page.indexOf('/unpublish"') < page.indexOf('<form method="post" action="/admin/types'));
  // Not where it isn't out.
  assert.doesNotMatch(await open(`${list}/new`), /apps get it/);
  const soup = add('recipe', { title: 'Soup' });
  assert.doesNotMatch(await open(`/admin/types/recipe/entries/${soup.id}`), /apps get it|unpublish/i);

  const asks = await open(`${at()}/unpublish`);
  assert.match(asks, element('h1', 'Unpublish this entry?'));
  assert.match(words(asks), /Storm Apps stop getting it, and its pictures, as soon as you do\. It all stays here to edit, and goes back only on Publish\. A page your site has already built or saved may still show it\. Check the site\. Unpublish Cancel/);
  assert.equal((await reads())!.title, 'Storm');

  const done = await post(`${at()}/unpublish`);
  assert.equal(said(done.page), OFF);
  assert.equal(await reads(), undefined);
  assert.match(words(done.page), new RegExp(`Unpublished since ${WHEN} \\(the admin\\)\\. Apps don't get it\\.`));
  assert.doesNotMatch(done.page, /Published: apps get it/);
  assert.deepEqual(store.getEntry('article', story.id), story);
  // Pressed twice, it's the same.
  assert.equal(said((await post(`${at()}/unpublish`)).page), OFF);
});

test('the page that asks names the boxes apps will get empty, and the box says so', async (t) => {
  const { open, at, off, press, again, add, story, reads } = await paper(t);
  const first = add('article', { title: 'After', follows: story.id });
  assert.match(words(await open(`${at()}/unpublish`)), /Apps will get these boxes empty until it's published again: After \(Follows\) Unpublish/);
  for (let i = 0; i < 12; i++) add('article', { title: `More ${i}`, follows: story.id });
  const asks = await open(`${at()}/unpublish`);
  assert.equal(asks.match(/ \(Follows\)<\/li>/g)!.length, 10);
  assert.match(asks, element('li', 'and 3 more'));
  assert.ok(asks.includes(`<a href="${at(first.id)}">After</a>`));

  await off();
  const page = await open(at(first.id));
  assert.match(page, /<span id="field-3-kept">Unpublished: apps get this box empty\.<\/span>/);
  assert.match(page, /<select id="field-3"[^>]*aria-describedby="field-3-kept"/);
  assert.equal((await reads(first.id))!.follows, null);
  // It isn't out itself, so apps get nothing of it to be empty.
  await off(first.id);
  assert.match(await open(at(first.id)), /Unpublished: apps will get this box empty\./);
  // One that's unpublished isn't named: apps don't get its box at all.
  await again((await press(await open(at()), 'publish')).page);
  const fewer = await open(`${at()}/unpublish`);
  assert.doesNotMatch(fewer, />After</);
  assert.match(fewer, element('li', 'and 2 more'));
});

test('Publish on it saves what was typed, and asks: it goes out only after that', async (t) => {
  const { open, at, off, press, again, reads, waiting } = await paper(t);
  await off();
  const asked = await press(await open(at()), 'publish', { f_title: 'Gale' });
  assert.match(asked.page, ASKS);
  assert.match(words(asked.page), new RegExp(`Gale Unpublished since ${WHEN} \\(the admin\\)\\. Publishing also sends out the admin's change to Title\\. Leave it unpublished Publish`));
  // Neither is filled in, and leaving it comes first.
  assert.doesNotMatch(asked.page, /class="(button )?main"/);
  assert.deepEqual([await reads(), waiting()], [undefined, { title: 'Gale' }]);

  const left = /<a href="([^"]*)" class="button">Leave it unpublished/.exec(asked.page)![1]!;
  assert.equal(said(await open(left)), 'Saved, not published.');

  const done = await again(asked.page);
  assert.equal(said(done.page), 'Published.');
  assert.match(done.page, /Published: apps get it/);
  assert.deepEqual([(await reads())!.title, waiting()], ['Gale', undefined]);
  // Pressed twice.
  assert.equal(said((await again(asked.page)).page), 'Published.');
});

test('with nothing typed Publish asks too, and what is not fit to publish is refused before the question', async (t) => {
  const { open, at, off, press, again, reads, waiting } = await paper(t);
  await off();
  const wrong = await press(await open(at()), 'publish', { f_title: '' });
  assert.equal(wrong.status, 422);
  assert.equal(said(wrong.page), 'Not published: 1 field needs fixing.');
  assert.equal(waiting(), undefined);
  // That page still knows what it showed.
  const asked = await press(wrong.page, 'publish', { f_title: 'Storm' });
  assert.match(asked.page, ASKS);
  assert.match(asked.page, /entries\/[0-9a-f-]+" class="button">Leave/);
  assert.equal((await again(asked.page)).status, 303);
  assert.equal((await reads())!.title, 'Storm');
});

test('Save on it says what is true: not that apps get it', async (t) => {
  const { open, at, off, press, reads, waiting } = await paper(t);
  await off();
  const same = await press(await open(at()), 'save');
  assert.equal(said(same.page), "Nothing new to save. Apps still don't get it.");
  const saved = await press(same.page, 'save', { f_price: '15', f_story: 'Hail.\nAnd wind.' });
  assert.equal(said(saved.page), 'Saved, not published.');
  assert.deepEqual([await reads(), waiting()], [undefined, { price: 15, story: 'Hail.\nAnd wind.' }]);
  assert.match(words(saved.page), /Last published as 12\. Changed by the admin\./);
  const long = await press(saved.page, 'save', { f_story: '' });
  assert.match(words(long.page), /Last published as Rain\. Changed by/);
  assert.doesNotMatch(words(long.page), /Apps (still )?get/);

  const asks = words(await open(`${at()}/throw-away`));
  assert.match(asks, /Price: 15\. Last published as 12\. Changed by the admin\./);
  assert.match(asks, /They're kept for 30 days\. It stays unpublished\./);
});

test('a page from before it was unpublished: its Publish saves and asks', async (t) => {
  const { open, at, off, press, reads, waiting } = await paper(t);
  const old = await open(at());
  await off();
  const asked = await press(old, 'publish', { f_title: 'Gale' });
  assert.match(asked.page, ASKS);
  assert.deepEqual([await reads(), waiting()], [undefined, { title: 'Gale' }]);
});

test("a page that says it's unpublished, sent once it's published again, saves and publishes nothing", async (t) => {
  const { open, at, off, press, again, reads, waiting } = await paper(t);
  await off();
  const old = await open(at());
  await again((await press(await open(at()), 'publish')).page);
  const OUT = 'It was published again after you opened this page, so apps get it now.';
  assert.equal(said((await press(old, 'publish')).page), OUT);
  const kept = await press(old, 'publish', { f_title: 'Gale' });
  assert.equal(said(kept.page), `${OUT} Your changes are saved, not published.`);
  assert.deepEqual([(await reads())!.title, waiting()], ['Storm', { title: 'Gale' }]);
  // Handed back with something to fix in between, it still knows.
  await press(kept.page, 'save', { f_title: 'Storm' });
  const wrong = await press(old, 'publish', { f_price: 'twelve' });
  assert.equal(wrong.status, 422);
  assert.match(wrong.page, /Published: apps get it/);
  assert.equal(said((await press(wrong.page, 'publish', { f_price: '13' })).page), `${OUT} Your changes are saved, not published.`);
  assert.equal((await reads())!.price, 12);
});

test('the question is about what was on the form: saved, or taken off again, since then, and nothing goes out', async (t) => {
  const { open, at, off, press, again, reads, post } = await paper(t);
  await off();
  const asked = await press(await open(at()), 'publish', { f_title: 'Gale' });
  await press(await open(at()), 'save', { f_story: 'Libel.' });
  const stale = await again(asked.page);
  assert.equal(stale.status, 422);
  assert.equal(said(stale.page), 'Not published. It was updated while you had this open. Look it over and press Publish again.');
  assert.equal(boxesOf(stale.page).f_story, 'Libel.');
  assert.equal(await reads(), undefined);

  const second = await press(stale.page, 'publish', { f_story: 'Rain.' });
  assert.match(second.page, ASKS);
  // Out, and off again with nothing on it changed.
  await again(second.page);
  await off();
  const third = await press(await open(at()), 'publish');
  await again(third.page);
  await off();
  const more = await again(third.page);
  assert.equal(more.status, 422);
  assert.equal(said(more.page), 'Not published. It was published and unpublished again after you opened this page.');
  assert.equal(await reads(), undefined);
  assert.equal(said((await again(more.page)).page), 'Published.');
  // Sent by hand with nothing in it.
  await off();
  assert.equal((await post(`${at()}/publish`)).status, 422);
  assert.equal(await reads(), undefined);
  assert.equal((await open(`${at()}/publish`)).includes('Unpublished since'), true);
});

test('who did it is named, and somebody who comes second is told it was already done', async (t) => {
  const { open, at, off, store, story, ana } = await paper(t);
  const asks = await open(`${at()}/unpublish`);
  assert.match(asks, /Unpublish this entry\?/);
  assert.ok(unpublish(store, 'article', story.id, ana).ok);
  const done = await off();
  assert.match(said(done.page), new RegExp(`^It was already unpublished, since ${WHEN} \\(Ana\\)\\.$`));
  assert.match(words(done.page), new RegExp(`Unpublished since ${WHEN} \\(Ana\\)\\. Apps don't get it\\.`));
  assert.match(said(await open(`${at()}/unpublish`)), /^It was already unpublished/);
});

test('it does not happen, and the page says it is still published', async (t) => {
  const { at, off, path, reads } = await paper(t);
  const other = new DatabaseSync(path);
  t.after(() => other.close());
  // Reading in the middle of something, so nobody else gets to finish a write.
  other.exec('BEGIN');
  other.prepare('SELECT count(*) FROM entry').get();
  const failed = await off();
  assert.equal(failed.status, 500);
  assert.equal(said(failed.page), "It's still published: another program was using the file. Press Unpublish again.");
  assert.ok(failed.page.includes(`action="${at()}/unpublish"`));
  other.exec('COMMIT');
  assert.ok(await reads());
  assert.equal(said((await off()).page), OFF);
});

test('brought back, it is not published, whether it was when it was deleted or not', async (t) => {
  for (const was of ['published', 'unpublished'] as const) {
    await t.test(was, async (t) => {
      const { open, at, off, post, store, story, reads, list } = await paper(t);
      if (was === 'unpublished') await off();
      await post(`${at()}/delete`, { version: String(store.getEntry('article', story.id)!.version) });
      const page = await open(`${list}/deleted/${story.id}`);
      assert.match(page, element('p', "Brought back, it isn't published."));
      const done = await post(`${list}/deleted/${story.id}`, boxesOf(page));
      assert.equal(said(done.page), "Brought back. Apps don't get it until you publish it.");
      assert.match(words(done.page), new RegExp(`Unpublished since ${WHEN} \\(the admin\\)`));
      assert.equal(await reads(), undefined);
    });
  }
});

test('publishing turned off while the page to bring it back was open: it says so before it goes out', async (t) => {
  const { open, at, post, store, story, reads, list } = await paper(t);
  await post(`${at()}/delete`, { version: '1' });
  const page = await open(`${list}/deleted/${story.id}`);
  const type = store.getType('article')!;
  const now = type.fields.map((f) => ({ from: f.key, label: f.label, kind: f.kind, required: f.required, ...(f.target ? { target: f.target } : {}) }));
  assert.ok(changeType(store, 'article', { version: type.version, label: type.label, fields: now, publishing: false }).ok);
  const refused = await post(`${list}/deleted/${story.id}`, boxesOf(page));
  assert.equal(refused.status, 422);
  assert.match(said(refused.page), /^Not brought back\. Publishing was turned off for Article while you had this open, so bringing it back sends it to apps\./);
  assert.equal(await reads(), undefined);
  assert.equal((await post(`${list}/deleted/${story.id}`, boxesOf(refused.page))).status, 303);
  assert.ok(await reads());
});

test('an earlier save put back on it waits for Publish', async (t) => {
  const { open, at, off, post, press, again, store, story, reads, waiting } = await paper(t);
  assert.ok(updateEntry(store, 'article', story.id, 1, { title: 'Libel', price: 13 }).ok);
  const live = await open(`${at()}/saves/1`);
  assert.match(live, /Apps get these values as soon as you put them back\./);
  await off();
  const page = await open(`${at()}/saves/1`);
  assert.match(words(page), /It's unpublished, so apps don't get these until you press Publish\. Put these values back/);
  const done = await post(`${at()}/saves/1`, boxesOf(page));
  assert.equal(said(done.page), "Put back, not published. Apps don't get it until you press Publish.");
  assert.deepEqual([await reads(), waiting()], [undefined, { title: 'Storm', price: 12 }]);
  assert.equal(store.getEntry('article', story.id)!.data.title, 'Libel');
  // Pressed twice, and from the page that said it would go out.
  assert.equal(said((await post(`${at()}/saves/1`, boxesOf(live))).page), "Put back, not published. Apps don't get it until you press Publish.");

  // Somebody's newer change in the same box is never written over.
  await press(await open(at()), 'save', { f_title: 'Gale' });
  const refused = await post(`${at()}/saves/1`, boxesOf(page));
  assert.equal(refused.status, 422);
  assert.equal(said(refused.page), "Nothing was put back. Title has a newer change that isn't published. Throw the waiting changes away first, on the entry's page.");
  assert.deepEqual(waiting(), { title: 'Gale', price: 12 });

  // The page said apps don't get it, and by now they would.
  await post(`${at()}/throw-away`, boxesOf(await open(`${at()}/throw-away`)));
  await again((await press(await open(at()), 'publish')).page);
  const out = await post(`${at()}/saves/1`, boxesOf(page));
  assert.equal(out.status, 422);
  assert.equal(said(out.page), 'It was published again after you opened this page, so nothing was put back.');
  assert.equal((await reads())!.title, 'Libel');
  assert.equal(said((await post(`${at()}/saves/1`, boxesOf(out.page))).page), 'Put back. Apps get it now. What was there before is under Earlier saves.');
});

test('lists and Writing say it is unpublished', async (t) => {
  const { open, off, list, press, at } = await paper(t);
  await off();
  const row = new RegExp(`Storm, saved ${WHEN}, unpublished`);
  assert.match(words(await open(list)), row);
  assert.match(words(await open('/admin/search?q=storm')), row);
  assert.match(words(await open('/admin')), /Storm, Article, unpublished, saved/);
  await press(await open(at()), 'save', { f_price: '15' });
  assert.match(words(await open(list)), row);
  assert.match(words(await open('/admin')), /Storm, Article, unpublished, changed/);
  assert.match(words(await open(`${list}?waiting=1`)), /changed [^,]+, \d\d:\d\d UTC in the admin, unpublished/);
});

test('the list of what is unpublished: how many, longest down first, since when and by whom (#365)', async (t) => {
  const { store, open, off, again, press, list, at, add, story, ana } = await paper(t);
  const day = String.raw`\d{1,2} \w{3} \d{4}`;
  const down = `${list}?unpublished=1`;
  assert.doesNotMatch(words(await open(list)), /unpublished/);
  assert.match(words(await open(down)), /Unpublished Article entries Nothing is unpublished\. Back to all entries/);

  // Another type's isn't counted, and neither is a deleted one, or one that was never out.
  await off();
  assert.match(await open(list), new RegExp(`<p>1 entry is unpublished\\. <a href="${list}\\?unpublished=1">Show it</a></p>`));
  const fog = add('article', { title: 'Fog' });
  assert.ok(unpublish(store, 'article', fog.id, ana).ok);
  const gone = add('article', { title: 'Gone' });
  assert.ok(unpublish(store, 'article', gone.id, ana).ok);
  assert.ok(store.deleteEntry('article', gone.id, gone.version, 'admin').ok);
  assert.ok(createType(store, { label: 'Notice', fields: [{ label: 'Title', kind: 'text', required: true }], publishing: true }).ok);
  assert.ok(unpublish(store, 'notice', add('notice', { title: 'Elsewhere' }).id, ana).ok);
  assert.match(words(await open(list)), /2 entries are unpublished\. Show them/);
  assert.match(
    words(await open(down)),
    new RegExp(`2 in all, the longest unpublished first\\. Apps don't get them until somebody publishes them\\. Storm, Unpublished ${day} in the admin ?Fog, Unpublished ${day} by Ana Back to all`),
  );

  // Fixed and not back yet. Then back, and down again: it's the last one now.
  const asks = await press(await open(at()), 'publish', { f_title: 'Gale' });
  assert.match(words(await open(down)), new RegExp(`Storm, Unpublished ${day} in the admin, changes waiting`));
  await again(asks.page);
  assert.match(words(await open(down)), /1 in all, the longest unpublished first\. Apps don't get it until somebody publishes it\. Fog/);
  await off(story.id);
  assert.match(words(await open(down)), /Fog, .*Gale, /);
});

test('more unpublished ones than fit on a page', async (t) => {
  const { store, open, list, add } = await paper(t);
  const ids = Array.from({ length: 45 }, (_, i) => add('article', { title: `Number ${i}.` }).id);
  for (const id of ids) assert.ok(unpublish(store, 'article', id).ok);
  const seen: string[] = [];
  let url: string | undefined = `${list}?unpublished=1`;
  let last = url;
  while (url) {
    const page = await open(url);
    seen.push(...[...page.matchAll(/<b>Number (\d+)\.<\/b>/g)].map(([, n]) => n!));
    last = url;
    url = /<a href="([^"]*after=\d+)">More<\/a>/.exec(page)?.[1]?.replaceAll('&amp;', '&');
  }
  assert.deepEqual(seen, ids.map((_, i) => String(i)));
  // The last page's are published again while somebody has the page before open.
  for (const id of ids.slice(40)) store.removeUnpublished(id);
  assert.match(words(await open(last)), /40 in all.*Nothing after this\. Back to the first/);
});

test('nothing that is unpublished can be picked to move to', async (t) => {
  const { open, off, add, story, at, post } = await paper(t);
  const old = add('article', { title: 'Old' });
  add('article', { title: 'Uses it', follows: old.id });
  assert.match(await open(`${at(old.id)}/move`), new RegExp(`<option value="${story.id}">Storm`));
  await off();
  assert.doesNotMatch(await open(`${at(old.id)}/move`), new RegExp(story.id));
  assert.equal((await post(`${at(old.id)}/move`, { to: story.id })).status, 422);
  assert.equal((await post(`${at(old.id)}/move/yes`, { to: story.id, count: '1' })).status, 422);
});

test('what it follows was published again meanwhile: nobody saved it, and the page says that', async (t) => {
  const { open, at, off, press, again, add, story, reads } = await paper(t);
  const after = add('article', { title: 'After', follows: story.id });
  await off();
  const page = await open(at(after.id));
  await again((await press(await open(at()), 'publish')).page);
  const refused = await press(page, 'publish', { f_title: 'Later' }, after.id);
  assert.equal(refused.status, 422);
  assert.equal(said(refused.page), 'Not published yet. It was updated while you had it open, but nothing in its boxes changed. Press Publish again.');
  assert.equal(said((await press(refused.page, 'publish', {}, after.id)).page), 'Published.');
  assert.equal((await reads(after.id))!.title, 'Later');
});

test("the question says whose unfinished changes would go back with it", async (t) => {
  const { open, at, off, press, store, story, reads, ana } = await paper(t);
  await press(await open(at()), 'save', { f_title: 'Half done' });
  const waiting = store.getWaiting('article', story.id)!;
  store.putWaiting({ ...waiting, was: { title: { ...waiting.was.title!, by: ana } } }, false);
  await off();
  const asks = (await press(await open(at()), 'publish')).page;
  assert.match(asks, ASKS);
  assert.match(asks, /<p id="also">Publishing also sends out Ana&#39;s change to Title\.<\/p>/);
  assert.match(asks, /<button aria-describedby="also">Publish<\/button>/);
  assert.equal(await reads(), undefined);
});

// People with old tabs: every page anybody opened is kept, and any of them can be sent at any time.
test('random presses on old pages: it only goes out through a question that says it is unpublished', async (t) => {
  const { open, at, post, store, story, reads, list } = await paper(t);
  let seed = 3;
  const roll = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
  const any = <T>(all: readonly T[]): T => all[roll(all.length)]!;
  assert.ok(updateEntry(store, 'article', story.id, 1, { title: 'Two' }).ok);
  const pages: { url: string; page: string }[] = [];
  const done: Record<string, number> = {};
  let typed = 0;
  for (let step = 0; step < 800; step++) {
    const there = store.getEntry('article', story.id) !== undefined;
    const from = any(there ? ['', '', '', '/unpublish', '/throw-away', '/delete', '/saves/1'] : ['deleted']);
    const url = from === 'deleted' ? `${list}/deleted/${story.id}` : `${at()}${from}`;
    const page = await open(url);
    if (page.includes('<form method="post" action="/admin/types')) pages.push({ url, page });
    const out = store.getEntry('article', story.id) && !store.getUnpublished(story.id);
    const chosen = any(pages.slice(-8));
    const action = /<form method="post" action="(\/admin\/types[^"]*)"/.exec(chosen.page)![1]!;
    const form = boxesOf(chosen.page);
    if ('f_title' in form) {
      if (roll(2) === 0) form[any(['f_title', 'f_story'])] = `t${typed++}`;
      if (roll(2) === 0) form.publish = '1';
    }
    const res = await post(action, form);
    assert.ok(res.status < 500, `step ${step} ${action}`);
    if (res.page.includes('<form method="post" action="/admin/types')) pages.push({ url: action, page: res.page });
    const now = store.getEntry('article', story.id) && !store.getUnpublished(story.id);
    const kind = action.replace(/^.*[0-9a-f-]{36}/, '');
    if (now && !out) {
      assert.equal(kind, '/publish', `step ${step}: ${action} put it back`);
      assert.match(chosen.page, /<h1>Publish it again\?<\/h1>[\s\S]*Unpublished since/);
      done.out = (done.out ?? 0) + 1;
    }
    if (out && !now) done[kind] = (done[kind] ?? 0) + 1;
    assert.equal((await reads()) !== undefined, now === true, `step ${step}`);
  }
  for (const what of ['out', '/unpublish', '/delete']) assert.ok((done[what] ?? 0) >= 5, JSON.stringify(done));
});

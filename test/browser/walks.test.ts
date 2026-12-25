// What only a browser can break (#138). If one of these goes red for nothing twice, it comes out until somebody knows
// why. No retries.

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import type { Page } from 'playwright-core';
import sharp from 'sharp';
import { readHtml } from '../../src/from-html.ts';
import { createEntry, deleteEntry, updateEntry } from '../../src/entries.ts';
import { valueMark } from '../../src/marks.ts';
import { addWaiting, unpublish } from '../../src/publishing.ts';
import { addPerson, makeLink, setPassword } from '../../src/people.ts';
import { shrink } from '../../src/shrink.ts';
import { openStore, type Entry, type Store } from '../../src/store.ts';
import { setTime } from '../../src/timed.ts';
import { issueToken } from '../../src/tokens.ts';
import { changeType, createType, type FieldChange } from '../../src/types.ts';
import { withStore } from '../server.ts';
import { accessibilityProblems, back, logIn, open, PHONE, press, until } from './chrome.ts';

const newPath = () => join(mkdtempSync(join(tmpdir(), 'sallimmang-browser-')), 'data.sqlite');
const jpeg = () => sharp({ create: { width: 1200, height: 800, channels: 3, background: { r: 200, g: 40, b: 40 } } }).jpeg().toBuffer();

// A word with nowhere to break is what pushes a phone's page sideways.
const LONG = 'Ssanghwatangbosintangsamgyetanggalbijjimtteokbokkibibimbapkongnamulgukbap';

const field = (label: string, kind: string, more: Partial<FieldChange> = {}): FieldChange => ({ label, kind, required: false, ...more });

const must = <T extends { ok: boolean }>(result: T): Extract<T, { ok: true }> => {
  assert.ok(result.ok, JSON.stringify(result));
  return result as Extract<T, { ok: true }>;
};

// Something on every admin page, long words included.
async function fill(store: Store) {
  must(createType(store, { label: 'Person', fields: [field('Name', 'text', { required: true })] }));
  const fields = [
    field('Title', 'text', { required: true }),
    field(`Notes ${LONG}`, 'long_text', { key: 'notes' }),
    field('Serves', 'number'),
    field('Vegan', 'yes_no'),
    field('Cooked', 'date'),
    field('Course', 'choice', { choices: [{ label: LONG, key: 'long' }, { label: 'Side' }] }),
    field('Cook', 'reference', { target: 'person' }),
    field('Photo', 'picture'),
    field(`Story ${LONG}`, 'rich_text', { key: 'story' }),
    field(`Source ${LONG}`, 'text', { key: 'source' }),
  ];
  must(createType(store, { label: `Recipe ${LONG}`, key: 'recipe', fields }));
  const cook = must(createEntry(store, 'person', { name: LONG })).entry;
  const photo = store.holdPicture('recipe', 'photo', must(await shrink(await jpeg())));
  const data = {
    title: LONG,
    notes: `${LONG}\nhttps://example.com/${LONG}`,
    serves: 4,
    vegan: true,
    cooked: '2026-12-23',
    course: store.getType('recipe')!.fields.find((f) => f.key === 'course')!.choices![0]!.key,
    cook: cook.id,
    photo: { id: photo, description: LONG },
    story: `## ${LONG}\n\n[${LONG}](https://a.example/${LONG})\n\n- ${LONG}\n\n> ${LONG}`,
    source: LONG,
  };
  let entry: Entry = must(createEntry(store, 'recipe', data)).entry;
  entry = must(updateEntry(store, 'recipe', entry.id, entry.version, { ...data, serves: 5 })).entry;
  const gone = must(createEntry(store, 'recipe', { title: `Gone ${LONG}` })).entry;
  assert.ok(deleteEntry(store, 'recipe', gone.id, gone.version, 'every', 'admin').ok);
  // One removed field with values in it, for the page that asks before they go.
  const type = store.getType('recipe')!;
  const kept = fields.slice(0, -1).map((f, i) => ({ ...f, from: type.fields[i]!.key, key: undefined, choices: undefined }));
  must(changeType(store, 'recipe', { version: type.version, label: type.label, fields: kept }));
  const { token } = issueToken(store, { name: LONG, access: 'read', types: ['recipe'] });
  return { cook, entry, gone, token };
}

test('no admin page scrolls sideways on a phone', async (t) => {
  const path = newPath();
  const seeded = openStore(path);
  const { cook, entry, gone, token } = await fill(seeded);
  const save = seeded.listSaves('recipe', entry.id)[0]!;
  // Publishing on, with one set of changes thrown away and another waiting.
  const recipe = seeded.getType('recipe')!;
  seeded.updateType('recipe', { label: recipe.label, fields: recipe.fields, publishing: true });
  const box = { mark: '', by: 'admin' as const, at: new Date().toISOString() };
  const change = (title: string) => seeded.putWaiting({ type: 'recipe', id: entry.id, isNew: false, data: { title, notes: `${title}\n${title}` }, was: { title: box, notes: box } }, true);
  change(`Thrown ${LONG}`);
  seeded.throwWaiting('recipe', entry.id, 'admin');
  change(`Waiting ${LONG}`);
  // And two that were never published: one waiting, one deleted.
  const unpublished = (title: string) => must(addWaiting(seeded, 'recipe', { title })).id;
  const waits = unpublished(`New ${LONG}`);
  const dropped = unpublished(`Dropped ${LONG}`);
  must(seeded.deleteNewEntry('recipe', dropped, seeded.getWaiting('recipe', dropped)!.version));
  // One that's off the site, and one that points at the recipe's cook, for the page that names what apps get empty (#295).
  const off = must(createEntry(seeded, 'recipe', { title: `Off ${LONG}` })).entry;
  must(unpublish(seeded, 'recipe', off.id, 'admin'));
  const asks = new URLSearchParams({ version: String(off.version), w: '0', u: String(seeded.getUnpublished(off.id)!.n) });
  // And one that goes out at a time (#225).
  const goes = unpublished(`Goes ${LONG}`);
  const showed = { waiting: seeded.getWaiting('recipe', goes)!.version };
  const { n } = must(setTime(seeded, 'recipe', goes, '9000-01-01T06:00', showed, { person: must(addPerson(seeded, { name: `w${LONG.slice(0, 59)}`, kind: 'editor' })).person.id, name: '' })).timed;
  const showing = new URLSearchParams({ w: String(showed.waiting), n: String(n) });
  const person0 = seeded.getType('person')!;
  seeded.updateType('person', { label: person0.label, fields: person0.fields, publishing: true });
  // Somebody new, and what goes out only if they do.
  const cookToo = must(addWaiting(seeded, 'person', { name: `Cook ${LONG}` })).id;
  const needs = must(addWaiting(seeded, 'recipe', { title: `Needs ${LONG}`, cook: cookToo })).id;
  for (const [type, id] of [['person', cookToo], ['recipe', needs]] as const) must(setTime(seeded, type, id, '9000-01-01T06:00', { waiting: seeded.getWaiting(type, id)!.version }));
  // As long as a name can be, and its link is looked at twice: by a stranger, and by who made it.
  const person = must(addPerson(seeded, { name: LONG.slice(0, 60), kind: 'owner' })).person;
  const link = `/admin/link/${makeLink(seeded, person.id, null)}`;
  // Somebody with one of everything to leave, and the same for somebody who's out.
  const leaver = async (name: string) => {
    const { id } = must(addPerson(seeded, { name, kind: 'owner' })).person;
    const invited = (whose: string, by = id) => makeLink(seeded, must(addPerson(seeded, { name: `${name.slice(0, 50)}${whose}`, kind: 'owner' })).person.id, by)!;
    const letIn = must(await setPassword(seeded, invited(' in'), 'a long password')).person;
    invited(' waiting');
    // And whoever they let in has some too.
    invited(' further', letIn.id);
    for (const by of [{ person: id, name }, { person: letIn.id, name: letIn.name }]) issueToken(seeded, { name: LONG, access: 'read', types: 'every', by });
    return id;
  };
  const leaving = await leaver(`y${LONG.slice(0, 59)}`);
  const left = await leaver(`z${LONG.slice(0, 59)}`);
  seeded.takeOut(left);
  // Both saved things, one saved over since and one never published, for the lists on their pages.
  for (const id of [leaving, left]) {
    const by = { person: id, name: '' };
    const over = must(createEntry(seeded, 'recipe', { title: LONG }, undefined, by)).entry;
    must(updateEntry(seeded, 'recipe', over.id, over.version, { title: `${LONG}x` }, { person: person.id, name: person.name }));
    must(addWaiting(seeded, 'recipe', { title: LONG }, undefined, by));
  }
  seeded.updateType('recipe', { ...seeded.getType('recipe')!, previewAddress: `https://example.com/${LONG}?id={id}` });
  seeded.close();
  const { page, output } = await open(t, path);

  const wide: string[] = [];
  const a11y: string[] = [];
  async function look(name: string) {
    const width = (await page.evaluate('document.documentElement.scrollWidth')) as number;
    if (width > 375) wide.push(`${name} is ${width}px wide`);
    a11y.push(...(await accessibilityProblems(page)));
  }
  async function visit(url: string) {
    const res = await page.goto(url);
    assert.equal(res!.status(), 200, url);
    assert.equal(new URL(page.url()).pathname, url.split('?')[0], `sent elsewhere from ${url}`);
    await look(url);
  }

  await visit('/admin/login');
  await page.fill('[name=name]', LONG.slice(0, 60));
  await page.fill('[name=password]', 'wrong');
  await press(page, 'Log in');
  await look('a wrong password');
  await visit(link);
  await logIn(page);
  const list = '/admin/types/recipe/entries';
  const pages = [
    '/admin',
    '/admin/setup',
    `/admin/search?q=${LONG}`,
    '/admin/new-type',
    '/admin/types/recipe',
    '/admin/types/recipe/order?moved=title',
    '/admin/types/recipe/fields/source/purge',
    '/admin/types/recipe/fields/notes/format',
    '/admin/load-types',
    list,
    `${list}/new`,
    `${list}/paste`,
    `${list}/${entry.id}`,
    `${list}/${entry.id}/delete`,
    `${list}/${entry.id}/saves`,
    `${list}/${entry.id}/saves/${save.version}`,
    `${list}/${entry.id}/saves/remove`,
    `${list}/${entry.id}/move`,
    `${list}?waiting=1`,
    `${list}?unpublished=1`,
    `${list}?q=${LONG}&data.course=long&data.cook=${entry.data.cook}&data.cooked.from=2026-12-01`,
    `${list}?data.cooked.from=soon`,
    `${list}/${entry.id}/throw-away`,
    `${list}/${entry.id}/published`,
    `${list}/${off.id}`,
    `${list}/${off.id}/publish?${asks}`,
    `/admin/types/person/entries/${cook.id}/unpublish`,
    `${list}/${waits}`,
    `${list}/${goes}`,
    `${list}/${goes}/time?${showing}`,
    `${list}/${goes}/publish?${showing}`,
    `${list}/${waits}/delete`,
    `${list}/deleted`,
    `${list}/deleted/${dropped}`,
    `${list}/deleted/${gone.id}`,
    `${list}/deleted/${gone.id}/remove`,
    '/admin/tokens',
    `/admin/tokens/${token.id}/revoke`,
    '/admin/people',
    `/admin/people/${person.id}`,
    `/admin/people/${leaving}/out`,
    `/admin/people/${left}`,
    link,
  ];
  for (const url of pages) await visit(url);

  // And what's only reached by sending a form: the widest one is what a paste will add.
  await page.goto(`${list}/paste`);
  await page.fill('textarea', `Title\tServes\n${LONG}\t2`);
  await press(page, 'Check these rows');
  await page.getByRole('button', { name: /^Publish 1 entry/ }).waitFor();
  await look('the paste preview');

  await page.goto(`/admin/types/person/entries/${cookToo}`);
  await press(page, 'Take the time off');
  await page.getByRole('heading', { name: 'Take the time off?' }).waitFor();
  await look('a time that others need');

  // The page with the link, and its box is where the keyboard is.
  await page.goto('/admin/people');
  await page.fill('[name=name]', `x${LONG.slice(0, 59)}`);
  await press(page, 'Add and make a link');
  // Chrome sometimes gives it the keyboard a moment after 'load'.
  await until(async () => (await page.evaluate('document.activeElement.id')) === 'link');
  await look('a new link');

  // Last, because from here on it's that person who's logged in, with their name at the top.
  await page.goto(link);
  await page.fill('[name=password]', 'a long password');
  await page.fill('[name=same]', 'a long password');
  await press(page, 'Set password');
  assert.match((await page.textContent('header'))!, new RegExp(LONG.slice(0, 60)));
  await look('the first page of somebody new');
  await page.goto(link);
  await look('a dead link');
  assert.deepEqual(a11y, [], output());

  // A new page in the admin goes on the list above. The ones left out send a file, not a page.
  const source = readFileSync(new URL('../../src/admin.ts', import.meta.url), 'utf8');
  const routes = [...source.matchAll(/app\.get(?:<[^(]*>)?\(\s*'([^']+)'/g)].map((found) => found[1]!);
  const files = ['/icon.svg', '/type-file', '/types/:key/export.csv', '/pictures/:id', '/script/:mark/:file', '/types/:key/names'];
  for (const route of routes.filter((r) => !files.includes(r))) {
    const shape = new RegExp(`^/admin${route.replace(/\/$/, '').replace(/:\w+/g, '[^/]+')}$`);
    assert.ok(['/admin/login', ...pages].some((url) => shape.test(url.split('?')[0]!)), `${route} isn't looked at`);
  }
  assert.ok(routes.length > 15, `only ${routes.length} routes found in admin.ts`);
  assert.deepEqual(wide, [], output());
});

function recipes(): string {
  const path = newPath();
  withStore(path, (store) => must(createType(store, { label: 'Recipe', fields: [field('Title', 'text', { required: true }), field('Photo', 'picture')] })));
  return path;
}

const titles = (path: string) => withStore(path, (store) => store.listEntries('recipe', { limit: 10 }).entries.map((e) => e.data.title));
const NEW = '/admin/types/recipe/entries/new';

for (const backForwardCache of [true, false]) {
  const how = `back/forward cache ${backForwardCache ? 'on' : 'off'}`;

  test(`Back after a save, and pressing again, adds and overwrites nothing (${how})`, async (t) => {
    const path = recipes();
    const { page } = await open(t, path, { backForwardCache });
    await logIn(page);

    await page.goto(NEW);
    await page.fill('[name=f_title]', 'Dal');
    await press(page, 'Add entry');
    assert.equal(await back(page), backForwardCache);
    await until(async () => (await page.inputValue('[name=f_title]')) === 'Dal');
    await press(page, 'Add entry');
    assert.deepEqual(titles(path), ['Dal']);

    await page.getByRole('link', { name: 'Open it' }).click();
    await page.fill('[name=f_title]', 'Daal');
    await press(page, 'Save entry');
    assert.equal(await back(page), backForwardCache);
    await until(async () => (await page.inputValue('[name=f_title]')) === 'Daal');
    await press(page, 'Save entry');
    assert.deepEqual(titles(path), ['Daal']);
    assert.deepEqual(await accessibilityProblems(page), []);
  });
}

// Typed words that would be lost are asked about before the page is left, a link as much as a reload (#308). Saving doesn't ask,
// and a form nobody typed in doesn't either.
test('a form with typing in it asks before it is left, and Save and an untouched form do not', async (t) => {
  const path = recipes();
  const { page } = await open(t, path);
  await logIn(page);

  const asked: string[] = [];
  page.on('dialog', (dialog) => {
    asked.push(dialog.type());
    void dialog.dismiss();
  });
  await page.goto(NEW);
  await page.fill('[name=f_title]', 'Dal');
  await page.getByRole('link', { name: 'Back to entries' }).click();
  await until(async () => asked.length === 1);
  assert.deepEqual(asked, ['beforeunload']);
  assert.equal(await page.inputValue('[name=f_title]'), 'Dal', 'staying keeps what was typed');

  await press(page, 'Add entry');
  assert.deepEqual(titles(path), ['Dal']);
  assert.deepEqual(asked, ['beforeunload'], 'saving is not asked about');

  await page.goto(NEW);
  await page.getByRole('link', { name: 'Back to entries' }).click();
  await page.waitForURL(/\/admin\/types\/recipe\/entries$/);
  assert.deepEqual(asked, ['beforeunload'], 'an untouched form leaves without a question');
});

test('a refused save still asks before the form is left (#308)', async (t) => {
  const path = newPath();
  withStore(path, (store) => must(createType(store, { label: 'Recipe', fields: [field('Title', 'text', { required: true }), field('Steps', 'long_text')] })));
  const { page } = await open(t, path);
  await logIn(page);

  const asked: string[] = [];
  page.on('dialog', (dialog) => {
    asked.push(dialog.type());
    void dialog.dismiss();
  });
  await page.goto(NEW);
  await page.fill('[name=f_steps]', 'Stir for a long time');
  await press(page, 'Add entry');
  await page.waitForSelector('text=Title is required');
  await page.getByRole('link', { name: 'Back to entries' }).click();
  await until(async () => asked.length === 1);
  assert.equal(await page.inputValue('[name=f_steps]'), 'Stir for a long time', 'staying keeps what was typed');
  assert.deepEqual(titles(path), []);

});

test('Save, then Back to the kept page, then typing and leaving asks (#308)', async (t) => {
  const path = recipes();
  const { page } = await open(t, path);
  await logIn(page);

  const asked: string[] = [];
  page.on('dialog', (dialog) => {
    asked.push(dialog.type());
    void dialog.dismiss();
  });
  await page.goto(NEW);
  await page.fill('[name=f_title]', 'Dal');
  await press(page, 'Add entry');
  await page.waitForURL(/\/admin\/types\/recipe\/entries/);
  await back(page);
  await until(async () => (await page.inputValue('[name=f_title]')) === 'Dal');
  await page.fill('[name=f_title]', 'Dal and rice');
  await page.getByRole('link', { name: 'Back to entries' }).click();
  await until(async () => asked.length === 1);
});

test('typing, leaving, Back, then leaving again still asks (#310)', async (t) => {
  const path = recipes();
  const { page } = await open(t, path);
  await logIn(page);

  const asked: string[] = [];
  let answer: 'accept' | 'dismiss' = 'dismiss';
  page.on('dialog', (dialog) => {
    asked.push(dialog.type());
    if (answer === 'accept') void dialog.accept();
    else void dialog.dismiss();
  });
  await page.goto(NEW);
  await page.fill('[name=f_title]', 'Dal');
  answer = 'accept';
  await page.getByRole('link', { name: 'Back to entries' }).click();
  await until(async () => asked.length === 1);
  // The answer isn't the next page yet, and Back before that has nothing to go back from.
  await page.waitForURL(/\/admin\/types\/recipe\/entries$/);
  await back(page);
  await until(async () => (await page.inputValue('[name=f_title]')) === 'Dal');
  answer = 'dismiss';
  await page.getByRole('link', { name: 'Back to entries' }).click();
  await until(async () => asked.length === 2);
  assert.deepEqual(titles(path), [], 'nothing was saved');
});

// The photo is the one thing a person can't type again. Chrome drops the page from the back/forward cache when the
// cookies change, so there's only one way Back goes here.
test('logged out with a photo picked, Back still has it', async (t) => {
  const path = recipes();
  const photo = join(mkdtempSync(join(tmpdir(), 'sallimmang-photo-')), 'dal.jpg');
  writeFileSync(photo, await jpeg());
  const { page, context } = await open(t, path);
  await logIn(page);
  await page.goto(NEW);
  await page.fill('[name=f_title]', 'Dal');
  await page.setInputFiles('[name=file_photo]', photo);

  await context.clearCookies();
  await press(page, 'Add entry');
  assert.match((await page.textContent('main'))!, /You were logged out/);
  await logIn(await context.newPage());
  await back(page);
  await until(async () => (await page.inputValue('[name=f_title]')) === 'Dal');
  assert.equal(await page.evaluate("document.querySelector('[name=file_photo]').files[0]?.name"), 'dal.jpg');

  await press(page, 'Add entry');
  const added = withStore(path, (store) => store.listEntries('recipe', { limit: 10 }).entries[0]);
  assert.ok(added?.data.photo, 'saved without its photo');
  assert.deepEqual(await accessibilityProblems(page), []);
});

// Presses the button twice, a moment apart, while the answer to the first is still on its way. Says how many of the two
// reached the server: with one, the test would pass having tried nothing.
async function twice(server: Awaited<ReturnType<typeof open>>, button: string, apartMs = 150): Promise<void> {
  const { page, context, output } = server;
  const posts = () => output().split('"method":"POST"').length - 1;
  const before = posts();
  const network = await context.newCDPSession(page);
  await network.send('Network.enable');
  const slow = (latency: number) => network.send('Network.emulateNetworkConditions', { offline: false, latency, downloadThroughput: -1, uploadThroughput: -1 });
  const box = (await page.getByRole('button', { name: button, exact: true }).boundingBox())!;
  await slow(700);
  const loaded = page.waitForEvent('load');
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await sleep(apartMs);
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await loaded;
  await slow(0);
  assert.equal(posts() - before, 2);
}

test('Add pressed twice on a slow line adds one entry', async (t) => {
  const path = recipes();
  const server = await open(t, path);
  await logIn(server.page);
  await server.page.goto(NEW);
  await server.page.fill('[name=f_title]', 'Dal');
  await twice(server, 'Add entry');
  assert.deepEqual(titles(path), ['Dal']);
  assert.deepEqual(await accessibilityProblems(server.page), []);
});

// Today it says "your change was not saved", and it was. The marks of #127 should put that right: take `todo` off then.
test('Save pressed twice on a slow line says it saved', { todo: '#127' }, async (t) => {
  const path = recipes();
  withStore(path, (store) => must(createEntry(store, 'recipe', { title: 'Dal' })));
  const server = await open(t, path);
  await logIn(server.page);
  await server.page.goto('/admin/types/recipe/entries');
  await server.page.getByRole('link', { name: 'Dal' }).click();
  await server.page.fill('[name=f_title]', 'Daal');
  await twice(server, 'Save entry');
  assert.deepEqual(titles(path), ['Daal']);
  assert.doesNotMatch((await server.page.textContent('main'))!, /not saved/);
});

// Two hashes take about 0.3 s: the second press comes in the middle of the first, or when it's done but the page isn't here.
for (const apart of [150, 500]) {
  test(`Set password pressed twice on a slow line, ${apart} ms apart, logs in`, async (t) => {
    const path = newPath();
    const link = withStore(path, (store) => makeLink(store, must(addPerson(store, { name: 'Bo', kind: 'editor' })).person.id, null)!);
    const server = await open(t, path);
    await server.page.goto(`/admin/link/${link}`);
    await server.page.fill('[name=password]', 'a long password');
    await server.page.fill('[name=same]', 'a long password');
    await twice(server, 'Set password', apart);
    assert.match((await server.page.textContent('body'))!, /Logged in as Bo[^]*Your password is set\./);
  });
}

// Which button Enter presses is the browser's choice, and the Find buttons of a big reference come before Save (#171).
test('with a Find button on the form, Enter saves from any other box and finds from its own', async (t) => {
  const path = newPath();
  const seeded = openStore(path);
  must(createType(seeded, { label: 'Person', fields: [field('Name', 'text', { required: true })] }));
  must(createType(seeded, { label: 'Recipe', fields: [field('Cook', 'reference', { target: 'person' }), field('Title', 'text')] }));
  seeded.transaction(() => {
    for (let i = 0; i < 200; i++) must(createEntry(seeded, 'person', { name: `Person ${i}` }));
    must(createEntry(seeded, 'person', { name: LONG }));
  });
  const soup = must(createEntry(seeded, 'recipe', { title: 'Soup' })).entry;
  seeded.close();
  const { page, context } = await open(t, path);
  // The Find button is what there is without the script.
  await context.route('**/names.js', (route) => route.abort());
  await page.goto('/admin/login');
  await logIn(page);
  await page.goto(`/admin/types/recipe/entries/${soup.id}`);

  await page.fill('[name=f_title]', 'Stew');
  await Promise.all([page.waitForURL('**?saved=1'), page.press('[name=f_title]', 'Enter')]);

  await page.fill('[name=q_cook]', LONG.slice(0, 20));
  await Promise.all([page.waitForEvent('load'), page.press('[name=q_cook]', 'Enter')]);
  // `autofocus` is carried out at the next paint, which can be after `load`.
  await until(async () => (await page.evaluate('document.activeElement.name')) === 'q_cook');
  assert.match((await page.textContent('#notyet'))!, /^Not saved yet\./);
  assert.deepEqual(await accessibilityProblems(page), []);
  assert.ok(((await page.evaluate('document.documentElement.scrollWidth')) as number) <= 375);

  // By keyboard: past Find, into the radios, and down to the match. Tab goes into a group of radios at the checked one only.
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  await page.keyboard.press('ArrowDown');
  assert.equal(await page.isChecked(`label:has-text("${LONG}") input`), true);
  await Promise.all([page.waitForURL('**?saved=1'), press(page, 'Save entry')]);
  assert.equal(await page.isChecked(`label:has-text("${LONG}") input`), true);
});

// The box for formatted text (#209): what's in it is what's saved, by way of the browser's own editing.
async function article(t: TestContext, body: string | null = null, options = {}) {
  const path = newPath();
  const id = withStore(path, (store) => {
    must(createType(store, { label: 'Article', fields: [field('Title', 'text'), field('Body', 'rich_text')] }));
    return must(createEntry(store, 'article', { title: 'Pier', body })).entry.id;
  });
  const server = await open(t, path, options);
  const { page } = server;
  await logIn(page);
  await page.goto(`/admin/types/article/entries/${id}`);
  const box = page.getByRole('textbox', { name: 'Body', exact: true });
  const entry = () => withStore(path, (store) => store.getEntry('article', id)!);
  return { ...server, box, entry };
}

// The clipboard itself is out of reach here, so this is the event with what a browser would have put in it.
const paste = (page: Page, html: string) =>
  page.evaluate(`{
    const data = new DataTransfer();
    data.setData('text/html', ${JSON.stringify(html)});
    document.querySelector('.box').dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
  }`);

test('an article is written with the buttons, and a paste from a doc comes along', async (t) => {
  const { page, box, entry } = await article(t);
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await box.click();
  await button('Heading').click();
  await page.keyboard.type('The pier');
  await page.keyboard.press('Enter');
  await page.keyboard.type('It is ');
  await button('Bold').click();
  await page.keyboard.type('new');
  assert.equal(await button('Bold').getAttribute('aria-pressed'), 'true');
  await button('Bold').click();
  await page.keyboard.type(' and open');
  for (let i = 0; i < 4; i++) await page.keyboard.press('Shift+ArrowLeft');
  // Enter in the address adds the link. It mustn't save the entry.
  await button('Link').click();
  await page.keyboard.type('www.a.example');
  await page.keyboard.press('Enter');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  assert.equal(entry().version, 1);
  assert.deepEqual(await accessibilityProblems(page), []);

  // As Google Docs has it: all of it in a <b> that isn't bold, and the looks in styles.
  await paste(
    page,
    '<b style="font-weight:normal"><h1><span style="font-weight:400">Times</span></h1><ul><li><p><span style="font-weight:700">Mon</span></p></li><ul><li><p>noon</p></li></ul></ul>' +
      '<p><a href="https://b.example" style="text-decoration:none"><span style="text-decoration:underline">more</span></a><span style="text-decoration:line-through"> old</span></p><p><img src="https://a.example/p.jpg"></p>' +
      '<blockquote><p>first</p><ul><li>then</li></ul><p>last</p></blockquote></b>',
  );
  await until(async () => (await page.textContent('.pasted')) !== '');
  assert.equal(
    await page.textContent('.pasted'),
    'Left out of that paste: 1 picture. A list inside a list came in as one list. 1 crossed-out word came in as an ordinary word. Check it.',
  );
  await press(page, 'Save entry');
  assert.equal(entry().data.body, '## The pier\n\nIt is **new** and [open](https://www.a.example)\n\n## Times\n\n- **Mon**\n- noon\n\n[more](https://b.example) old\n\n> first\n\n- then\n\n> last');
});

test('formatted text that is opened and saved is no change, and Ctrl+Z takes back a paste', async (t) => {
  const body = '## Pier\n\nIt is **new** and [open](https://a.example).\ntwo lines \\* and a\u00a0hard space\n\n### Small\n\n- one\n- two\n\n1. a\n\n> said\n>\n> so';
  const { page, box, entry } = await article(t, body);
  await press(page, 'Save entry');
  assert.equal(entry().version, 1);
  await box.click();
  await page.keyboard.press('Control+End');
  await page.keyboard.type('!');
  await paste(page, '<h2>x</h2><p>y</p>');
  await page.keyboard.press('Control+z');
  await press(page, 'Save entry');
  assert.equal(entry().data.body, `${body}!`);
});

test('what a script sends as HTML comes out as it does when it is pasted (#211)', async (t) => {
  const { page } = await article(t);
  const src = await page.getAttribute('script[src$="/box.js"]', 'src');
  const all = [
    '<h1>a</h1><h3>b</h3><p>c <b style="font-weight:normal">d <i>e</i></b><br>f&nbsp;&nbsp;g</p>\n<p>&amp;lt; &notit; 한 글</p>',
    '<table><caption>t<tr><td>a<td><b>b</b><tr><td><table><tr><td>c</table>d</table>e',
    '<ul><li>a<p>b</p><ul><li>c</ul><li>d</ul><ol><li>e</ol><blockquote><p>f</p><h2>g</h2>h</blockquote>',
    '<p><a href="www.x.example/(a)">a</a> <a href=#x>b</a> <a href="/c">c</a><a href="https://d.example">d <u>e</u></a> <u>f <b><u>g</u></b></u></p>',
    '<b><p>a<i>b<p>c</b>d</i>e<p><b>f<table>g<tr>h<td>i</b>j</table>k',
    '<img><svg><title>t</title><p>a</p></svg><iframe>x</iframe><video><p>y</p></video><noscript><img><p>z</p></noscript><picture><img></picture>',
    '<span style="FONT-WEIGHT: 700 !important; font-style:italic">a</span><span style="text-decoration: underline line-through">b c</span><span style="display:block">d</span><pre>\n e  f\ng</pre>',
    '<p class=MsoListParagraph style="mso-list:l0 level1 lfo1"><span style="mso-list:Ignore">1.<span>  </span></span>a</p><p class=MsoListParagraph style="mso-list:l0 level2 lfo1"><span style="mso-list:Ignore">o</span>b</p>',
    '<p>a<del cite="x">b c</del><span class="x msoDel"><del>d</del></span><del>e</del></p><template><p>q</template><style>p{}</style><!-- c --><math><mi>x',
    'a\n\nb <i>\n \n</i>c\n&nbsp;\n<p>d\n\n</p>\n\n<table><tr><td><p>e</p><p>f </p>g</table>\n\n<pre>h\n\ni</pre>',
    '<p>a</div></p></p>b<h2>c<h3>d</h2>e<a href="https://f.example">f<a href="https://g.example">g</a>h<select><option>i</select>',
    '<figure><a href="https://a.example/s"><img src=1 alt=" a\n[b]"></a><figcaption>c <a href="https://d.example">d<b>e</b></a> <u>f</u></figcaption></figure><p>g<img src=2>h</p><figure><img src=3><figcaption>i</figcaption></figure>',
    '<div class="x wp-caption"><p class="wp-caption-text">a</p><picture><source><img src=1></picture></div><figure><figure><img src=2></figure><img><figcaption>b<figure><img src=1><figcaption>c</figcaption></figure></figcaption></figure>',
    '<ul><li>a<img src=1></ul><h2><img src=2>b<img src=1></h2><blockquote>c<img src=1></blockquote><table><tr><td><img src=2><td><tr><td>d<td><img src=1></table>e',
    '',
  ];
  const here = { 1: 'a'.repeat(32), 2: 'b'.repeat(32) };
  const pasted = await page.evaluate(
    `(async () => {
      const [{ blocksIn, nothingLeft }, { writeRich }] = await Promise.all(['read-html', 'rich-text'].map((name) => import(${JSON.stringify(src)}.replace('box', name))));
      return ${JSON.stringify(all)}.map((html) => {
        const left = nothingLeft();
        const coming = (picture) => (${JSON.stringify(here)})[(picture.nodeName === 'IMG' ? picture : picture.querySelector('img'))?.getAttribute('src')];
        return { text: writeRich(blocksIn(new DOMParser().parseFromString(html, 'text/html').body, left, { coming })), left };
      });
    })()`,
  ) as { text: string; left: object }[];
  for (const [i, html] of all.entries()) {
    const { text, left } = readHtml(html, { pictures: new Map(Object.entries(here)) });
    assert.deepEqual({ text, left }, pasted[i], html);
  }
});

test('a paste of blocks arrives as those blocks, whatever was selected, and one Ctrl+Z takes it back', async (t) => {
  const { page, box } = await article(t);
  const src = await page.getAttribute('script[src$="/box.js"]', 'src');
  const marks = () =>
    page.evaluate(`(async () => {
      const [{ blocksIn }, { writeRich }] = await Promise.all(['read-html', 'rich-text'].map((name) => import(${JSON.stringify(src)}.replace('box', name))));
      return writeRich(blocksIn(document.querySelector('.box')));
    })()`);
  const two = '<p>x</p><p><u>y</u></p>';
  const list = '<ul><li>x</li><li>y</li></ul>';
  // What's in the box, how many letters before its end the selection starts (all of it, if not said), what's pasted, what's there after.
  const cases: [string, number | 'all', string, string][] = [
    ['<h3>a</h3><p>b</p><ul><li>c</li></ul>', 'all', two, 'x\n\ny'],
    ['<ul><li>a<a href="https://a.example">b</a></li></ul>', 'all', `<h2>x</h2><p>y</p>`, '## x\n\ny'],
    ['<blockquote>a</blockquote>', 'all', '<h2>x</h2><p>y</p>', '## x\n\ny'],
    ['<h3><br></h3>', 0, two, 'x\n\ny'],
    ['<h3>ab</h3>', 1, two, '## a\n\nx\n\ny\n\n## b'],
    ['<blockquote>a</blockquote>', 0, two, '> a\n>\n> x\n>\n> y'],
    ['<ul><li><br></li></ul>', 0, list, '- x\n- y'],
    ['<ol><li>aa</li><li>b</li></ol>', 1, list, '1. aa\n2. x\n3. y\n4. b'],
  ];
  for (const [before, letters, html, after] of cases) {
    await box.click();
    await page.evaluate(`document.querySelector('.box').innerHTML = ${JSON.stringify(before)}`);
    await page.keyboard.press(letters === 'all' ? 'Control+a' : 'Control+End');
    for (let i = 0; i < Number(letters) || 0; i++) await page.keyboard.press('ArrowLeft');
    await paste(page, html);
    assert.equal(await marks(), after, before);
    // The caret is behind what came.
    await page.keyboard.type('!');
    assert.equal(await marks(), after.replace('y', 'y!'), before);
    await page.keyboard.press('Control+z');
    if (html === two) await until(async () => (await page.textContent('.pasted')) === 'Left out of that paste: underlining.');
    await page.keyboard.press('Control+z');
    assert.equal(await box.innerHTML(), before);
    assert.equal(await page.textContent('.pasted'), '');
  }

  // A heading in a quote ends it, as it does on the screen.
  await page.evaluate("document.querySelector('.box').innerHTML = '<blockquote>a</blockquote><blockquote>b</blockquote>'");
  await page.keyboard.press('Control+Home');
  await page.getByRole('button', { name: 'Heading', exact: true }).click();
  assert.equal(await marks(), '## a\n\n> b');
  // One stop for Tab, and arrows from there. Bold does nothing in a heading, and stays in reach.
  await page.keyboard.press('Shift+Tab');
  for (const name of ['Heading', 'Subheading', 'Bold']) {
    assert.equal(await page.evaluate('document.activeElement.textContent'), name);
    if (name !== 'Bold') await page.keyboard.press('ArrowRight');
  }
  await page.keyboard.press('Space');
  assert.equal(await marks(), '## a\n\n> b');
});

test('a raised number in a paste is still raised, and one that can\'t be is said (#389)', async (t) => {
  const { page, box } = await article(t);
  await box.click();
  await paste(page, '<p>10<sup>5</sup> people, 40 km<span style="font-size:0.6em;vertical-align:super">2</span>, H<sub>2</sub>O, the 49<sup>th</sup></p>');
  assert.equal(await box.innerText(), '10⁵ people, 40 km², H₂O, the 49th');
  assert.equal(await page.textContent('.pasted'), '');
  await page.keyboard.press('Control+a');
  await paste(page, '<p>10<sup>2.5</sup></p>');
  await until(async () => (await page.textContent('.pasted')) !== '');
  assert.equal(await page.textContent('.pasted'), '1 raised or lowered number came in as an ordinary one. Check it.');
});

test('a paste from Word brings its lists, and not its comments or what was deleted', async (t) => {
  const { page, box, entry } = await article(t);
  await box.click();
  const item = (level: number, mark: string, words: string) =>
    `<p class=MsoListParagraph style='text-indent:-18.0pt;mso-list:l0 level${level} lfo1'><![if !supportLists]><span style='mso-fareast-font-family:Calibri'><span style='mso-list:Ignore'>${mark}<span style='font:7.0pt "Times New Roman"'>&nbsp;&nbsp; </span></span></span><![endif]>${words}<o:p></o:p></p>`;
  const mark = (n: number) => `<span class=MsoCommentReference><a class=msocomanchor href="#_msocom_${n}">[TA${n}]</a><span style='mso-special-character:comment'>&nbsp;</span></span>`;
  await paste(
    page,
    `<h1 style='mso-list:l1 level1 lfo2'><span style='mso-list:Ignore'>2.<span>&nbsp;&nbsp; </span></span>Pier</h1><p class=MsoNormal>The press${mark(1)}${mark(2)}.</p>` +
      `${item(1, '·', 'steel')}<p class=MsoListParagraph>and more</p>${item(2, 'o', 'deep')}${item(1, '1.', 'timber')}${item(1, '2.', 'rope')}<p class=MsoNormal>End` +
      ' of <span class=msoDel><del cite="mailto:Ana" datetime="2026-12-01T10:00">the old</del></span><span class=msoIns><ins cite="mailto:Ana" datetime="2026-12-01T10:00">it</ins></span>, <del>or not</del></p>' +
      "<div style='mso-element:comment-list'><hr class=msocomoff><div style='mso-element:comment'><p class=MsoCommentText>Make it Press.</p></div><div style='mso-element:comment'><p class=MsoCommentText>No.</p></div></div>",
  );
  await until(async () => (await page.textContent('.pasted')) !== '');
  assert.equal(await page.textContent('.pasted'), 'Left out of that paste: 2 comments, 2 deleted words. A list inside a list came in as one list. 2 crossed-out words came in as ordinary words. Check them.');
  await press(page, 'Save entry');
  assert.equal(entry().data.body, '## 2\\. Pier\n\nThe press.\n\n- steel\n  and more\n- deep\n\n1. timber\n2. rope\n\nEnd of it, or not');
});

for (const backForwardCache of [true, false]) {
  test(`Back has what was typed in the box for formatted text (back/forward cache ${backForwardCache ? 'on' : 'off'})`, async (t) => {
    const { page, box } = await article(t, 'a', { backForwardCache });
    await box.click();
    await page.keyboard.press('Control+End');
    await page.keyboard.type(' typed');
    await page.getByRole('link', { name: 'Back to entries' }).click();
    await page.waitForURL('**/entries');
    await page.goBack({ waitUntil: 'commit' });
    await until(async () => (await box.innerText()).trim() === 'a typed');
  });
}

test('a Backspace too many in an emptied box, and Ctrl+Z still brings the words back (#348)', async (t) => {
  const { page, box } = await article(t, '');
  await box.click();
  for (const tool of [undefined, 'List', 'Quote']) {
    if (tool) await page.getByRole('button', { name: tool, exact: true }).click();
    await page.keyboard.type('Just this.');
    for (let i = 0; i < 15; i++) await page.keyboard.press('Backspace');
    assert.equal(await box.textContent(), '');
    // Once, or twice where the list or the quote went as a step of its own.
    await page.keyboard.press('Control+z');
    if (tool) await page.keyboard.press('Control+z');
    assert.equal(await box.textContent(), 'Just this.', tool);
    await page.keyboard.press('Control+a');
    await page.keyboard.press('Backspace');
  }
});

test('without the script it is a plain box with marks', async (t) => {
  const { page, context, entry } = await article(t, 'a **b**');
  await context.route('**/box.js', (route) => route.abort());
  await page.reload();
  assert.equal(await page.inputValue('textarea[name=f_body]'), 'a **b**');
  assert.ok(await page.getByText('Write **bold**').isVisible());
  await page.fill('textarea[name=f_body]', '*c*');
  await press(page, 'Save entry');
  assert.equal(entry().data.body, '*c*');
});

// Enter must never publish (#200), and which button it presses is up to the browser.
test('with publishing on, Enter saves without publishing, with a Find button on the form and without', async (t) => {
  for (const people of [0, 201]) {
    await t.test(people === 0 ? 'no Find button' : 'a Find button', async (t) => {
      const path = newPath();
      const seeded = openStore(path);
      must(createType(seeded, { label: 'Person', fields: [field('Name', 'text', { required: true })] }));
      const fields = [field('Cook', 'reference', { target: 'person' }), field('Title', 'text'), field('Notes', 'long_text')];
      must(createType(seeded, { label: 'Recipe', fields, publishing: true }));
      seeded.transaction(() => {
        for (let i = 0; i < people; i++) must(createEntry(seeded, 'person', { name: `Person ${i}` }));
      });
      const soup = must(createEntry(seeded, 'recipe', { title: LONG, notes: `${LONG} ${LONG}` })).entry;
      seeded.close();
      const { page } = await open(t, path);
      await logIn(page);
      await page.goto(`/admin/types/recipe/entries/${soup.id}`);
      const published = () => {
        const store = openStore(path);
        const { data } = store.getEntry('recipe', soup.id)!;
        store.close();
        return data;
      };

      await page.fill('[name=f_title]', 'Stew');
      await page.fill('[name=f_notes]', 'Simmer.');
      await Promise.all([page.waitForURL('**?back=unpublished'), page.press('[name=f_title]', 'Enter')]);
      assert.equal(published().title, LONG);
      assert.match((await page.textContent('#field-1-kept'))!, /^Apps still get /);
      assert.deepEqual(await accessibilityProblems(page), []);
      assert.ok(((await page.evaluate('document.documentElement.scrollWidth')) as number) <= 375);

      await Promise.all([page.waitForURL('**?back=published'), press(page, 'Publish')]);
      assert.equal(published().title, 'Stew');
    });
  }
});

// The calendar is all script (#238): what's written in the box, where the keyboard goes, and that its buttons don't save.
test('a date is picked from the calendar, by keyboard, and nothing is written until it is', async (t) => {
  const path = newPath();
  const seeded = openStore(path);
  must(createType(seeded, { label: 'Event', fields: [field('Day', 'date'), field('Doors open', 'date_time')] }));
  const { id } = must(createEntry(seeded, 'event', { day: '2026-12-24', doors_open: '2026-12-24T19:00' })).entry;
  seeded.close();
  const { page } = await open(t, path);
  await logIn(page);
  await page.goto(`/admin/types/event/entries/${id}`);
  const [day, doors] = [page.locator('input[name=f_day]'), page.locator('input[name=f_doors_open]')];
  const focused = () => page.evaluate('document.activeElement.getAttribute("aria-label") ?? document.activeElement.name');
  const opener = (label: string) => page.getByRole('button', { name: `Pick a day for ${label}` });

  await day.focus();
  await page.keyboard.press('Tab');
  await page.keyboard.press('Enter');
  assert.equal(await focused(), 'Thursday 24 December 2026');
  assert.deepEqual(await accessibilityProblems(page), []);
  assert.equal(await page.evaluate('document.documentElement.scrollWidth'), PHONE.width);
  for (const key of ['ArrowDown', 'PageDown', 'ArrowRight']) await page.keyboard.press(key);
  assert.equal(await focused(), 'Monday 1 February 2027');
  await page.keyboard.press('Escape');
  assert.equal(await focused(), 'Pick a day for Day');
  assert.equal(await day.inputValue(), '2026-12-24');

  // A month button moves and keeps the keyboard. It doesn't send the form.
  await page.keyboard.press('Enter');
  await page.getByRole('button', { name: 'Next month' }).focus();
  await page.keyboard.press('Enter');
  assert.equal(await focused(), 'Next month');
  await page.getByRole('gridcell', { name: 'Sunday 24 January 2027' }).click();
  assert.equal(await day.inputValue(), '2027-01-24');
  assert.equal(await focused(), 'Pick a day for Day');
  assert.ok(await page.getByText('Sunday 24 January 2027', { exact: true }).isVisible());

  // Opening another closes the first. A time that's there stays, and with none the keyboard waits for one.
  await opener('Day').click();
  await opener('Doors open').click();
  assert.equal(await page.getByRole('grid').count(), 1);
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Space');
  assert.equal(await doors.inputValue(), '2026-12-25 19:00');
  await doors.fill('');
  await opener('Doors open').click();
  await page.keyboard.press('Enter');
  assert.equal(await focused(), 'f_doors_open');
  await page.keyboard.type('20:30');
  assert.match(await doors.inputValue(), /^\d{4}-\d\d-\d\d 20:30$/);
  await doors.fill('2027-01-24 20:30');
  // Words it can't read stay until a day is pressed.
  await day.fill('next friday');
  await opener('Day').click();
  await page.keyboard.press('Escape');
  assert.equal(await day.inputValue(), 'next friday');
  await day.fill('2027-01-24');
  await day.press('Enter');
  await page.getByRole('status').getByText('Saved').waitFor();
  assert.deepEqual(withStore(path, (store) => store.getEntry('event', id)!.data), { day: '2027-01-24', doors_open: '2027-01-24T20:30' });

  // From and To over the list are whole days, also of a field with a time. A picked one is looked for with Find.
  await page.goto('/admin/types/event/entries?data.doors_open.from=2027-01-01');
  await page.getByText('Narrow by').click();
  await opener('To').click();
  await page.getByRole('gridcell', { name: /^\w+ 15 / }).click();
  assert.match(await page.locator('input[name=to]').inputValue(), /^\d{4}-\d\d-15$/);
  assert.equal(await focused(), 'Pick a day for To');
  await opener('From').click();
  assert.equal(await focused(), 'Friday 1 January 2027');
  assert.deepEqual(await accessibilityProblems(page), []);
  assert.equal(await page.evaluate('document.documentElement.scrollWidth'), PHONE.width);
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await page.locator('input[name=to]').fill('');
  await page.getByRole('button', { name: 'Find', exact: true }).click();
  await page.getByText('1 entry, soonest Doors open first.').waitFor();
  assert.equal(new URL(page.url()).search, '?data.doors_open.from=2027-01-08');
});

// A booking's Cook picks from `people` of them: over 20 is a box to type in where the dropdown was, over 200 where Find was.
function cooks(people: number) {
  const path = newPath();
  const store = openStore(path);
  must(createType(store, { label: 'Person', fields: [field('Name', 'text')] }));
  must(createType(store, { label: 'Booking', fields: [field('Title', 'text'), field('Cook', 'reference', { target: 'person' })] }));
  const ids = new Map<string, string>();
  store.transaction(() => {
    for (let i = 1; i <= people; i++) ids.set(`Cook ${i}`, must(createEntry(store, 'person', { name: `Cook ${i}` })).entry.id);
  });
  store.close();
  const bookings = () => withStore(path, (store) => store.listEntries('booking', { limit: 10 }).entries.map((entry) => entry.data));
  return { path, ids, bookings };
}

for (const [people, plain] of [[30, 'dropdown'], [250, 'Find']] as const) {
  test(`a name is typed and picked where the ${plain} was, and only what's pressed is the answer`, async (t) => {
    const { path, ids, bookings } = cooks(people);
    const { page } = await open(t, path);
    await logIn(page);
    await page.goto('/admin/types/booking/entries/new');
    const box = page.getByPlaceholder('Type part of a name');
    const focused = () => page.evaluate('document.activeElement.getAttribute("aria-label") ?? (document.activeElement.textContent || document.activeElement.name)');
    const matches = page.locator('.names li button');
    const said = page.locator('.names [role=status]');

    // Tabbing through shows nothing.
    await page.locator('[name=f_title]').focus();
    await page.keyboard.press('Tab');
    assert.equal(await page.evaluate('document.activeElement.placeholder'), 'Type part of a name');
    assert.equal(await matches.count(), 0);
    assert.equal(await page.locator('select:visible, input[type=radio]:visible').count(), 0);
    // No dropdown is left, so there's nothing to update.
    assert.equal(await page.getByRole('button', { name: 'Update the lists' }).count(), 0);
    await page.keyboard.press('ArrowDown');
    await until(async () => (await matches.count()) === 8);
    assert.equal(await said.textContent(), 'The 8 newest. Type to find another.');
    assert.deepEqual(await accessibilityProblems(page), []);
    assert.equal(await page.evaluate('document.documentElement.scrollWidth'), PHONE.width);

    await box.fill('nobody');
    await until(async () => (await said.textContent()) === 'No Person has "nobody" in its name.');
    // Words and nothing picked: not saved as no cook.
    await page.getByRole('button', { name: 'Add entry' }).click();
    await until(async () => (await said.textContent())!.startsWith('Not saved yet.'));
    assert.deepEqual(bookings(), []);

    // Enter goes to the first match and saves nothing. The one called exactly that is first.
    await box.fill('cook 2');
    await box.press('Enter');
    await until(async () => (await focused()) === 'Cook 2');
    await until(async () => (await said.textContent()) === 'More than 8. Add a word to narrow it.');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowUp');
    await page.keyboard.press('Enter');
    assert.equal(await focused(), 'Change Cook');
    assert.equal(await page.locator('.names .chosen span').textContent(), 'Cook 2');
    assert.deepEqual(bookings(), []);

    // Changing, the old one stands until another is pressed.
    await page.keyboard.press('Enter');
    await page.keyboard.type('cook 3');
    await page.getByRole('button', { name: 'Keep Cook 2' }).waitFor();
    // Words and nothing pressed: saving now would keep Cook 2 and drop them.
    await page.getByRole('button', { name: 'Add entry' }).click();
    await until(async () => (await said.textContent())!.startsWith('Not saved yet.'));
    assert.deepEqual(bookings(), []);
    await page.keyboard.press('Escape');
    assert.equal(await focused(), 'Change Cook');
    await page.keyboard.press('Enter');
    await page.getByRole('button', { name: 'No Cook' }).click();
    assert.equal(await page.evaluate('document.activeElement.placeholder'), 'Type part of a name');
    await page.keyboard.type('cook 7');
    await page.getByRole('button', { name: 'Cook 7', exact: true }).click();
    await press(page, 'Add entry');
    assert.deepEqual(bookings(), [{ title: null, cook: ids.get('Cook 7') }]);

    // Enter in another box still saves, with what was picked.
    await Promise.all([page.waitForURL(/entries\/[0-9a-f-]{36}$/), page.getByRole('link', { name: 'Open it' }).click()]);
    await page.fill('[name=f_title]', 'Sunday');
    await Promise.all([page.waitForURL('**?saved=1'), page.press('[name=f_title]', 'Enter')]);
    assert.deepEqual(bookings(), [{ title: 'Sunday', cook: ids.get('Cook 7') }]);

    // The entry's own page shows the name, and saving it as it is changes nothing.
    assert.equal(await page.locator('.names .chosen span').textContent(), 'Cook 7');
    await press(page, 'Save entry');
    assert.deepEqual(bookings(), [{ title: 'Sunday', cook: ids.get('Cook 7') }]);
  });

  test(`when asking doesn't work, the ${plain} is what's left`, async (t) => {
    const { path, ids, bookings } = cooks(people);
    const { page, context } = await open(t, path);
    await logIn(page);
    await context.route('**/names?**', (route) => route.abort());
    await page.goto('/admin/types/booking/entries/new');
    await page.fill('[name=f_title]', 'Friday');
    await page.getByPlaceholder('Type part of a name').fill('cook 7');
    if (plain === 'dropdown') {
      await page.getByText("Couldn't look just now. Pick from the list instead.").waitFor();
      await page.selectOption('select[name=f_cook]', ids.get('Cook 7')!);
    } else {
      await page.getByText("Couldn't look just now. Press Find to try the other way.").waitFor();
      await press(page, 'Find');
      assert.equal(await page.inputValue('[name=f_title]'), 'Friday');
      await page.getByRole('radio', { name: 'Cook 7', exact: true }).check();
    }
    await press(page, 'Add entry');
    assert.deepEqual(bookings(), [{ title: 'Friday', cook: ids.get('Cook 7') }]);
  });
}

test('logged out with a name picked, Back still has it', async (t) => {
  const { path, ids, bookings } = cooks(30);
  const { page, context } = await open(t, path);
  await logIn(page);
  await page.goto('/admin/types/booking/entries/new');
  await page.getByPlaceholder('Type part of a name').fill('cook 7');
  await page.getByRole('button', { name: 'Cook 7', exact: true }).click();

  await context.clearCookies();
  await press(page, 'Add entry');
  await logIn(await context.newPage());
  await back(page);
  await until(async () => (await page.locator('.names .chosen span').textContent()) === 'Cook 7');
  await press(page, 'Add entry');
  assert.deepEqual(bookings(), [{ title: null, cook: ids.get('Cook 7') }]);
});

// Half a name typed in a box with many to pick from, then Add entry: names.ts stops the send, so nothing is saved and leaving asks (#310).
test('a half-typed name stopped by the box is not a save, so leaving still asks', async (t) => {
  const { path, bookings } = cooks(30);
  const { page } = await open(t, path);
  await logIn(page);
  const asked: string[] = [];
  let answer: 'accept' | 'dismiss' = 'dismiss';
  page.on('dialog', (dialog) => {
    asked.push(dialog.type());
    if (answer === 'accept') void dialog.accept();
    else void dialog.dismiss();
  });
  await page.goto('/admin/types/booking/entries/new');
  await page.fill('[name=f_title]', 'Supper');
  await page.getByPlaceholder('Type part of a name').fill('Cook 2');
  await page.getByRole('button', { name: 'Add entry', exact: true }).click();
  await page.waitForTimeout(300);
  assert.deepEqual(bookings(), []);
  answer = 'accept';
  await page.getByRole('link', { name: 'Back to entries' }).click();
  await until(async () => asked.length === 1);
  assert.deepEqual(bookings(), []);
});

// Words typed and left unsaved are kept in this browser for the person who typed them (#308, part 2). The copy is per person, not
// per login: gone on save and Log out, and offered back when the form is opened again. A person logs in through their link.
const keptCopies = (page: Page) => page.evaluate(() => Object.keys(localStorage).filter((key) => key.startsWith('sallimmang-words:')).length);

async function asPerson(page: Page, link: string): Promise<void> {
  await page.goto(`/admin/link/${link}`);
  await page.fill('[name=password]', 'a long password');
  await page.fill('[name=same]', 'a long password');
  await press(page, 'Set password');
}

function asked(page: Page): { seen: string[]; answer: { accept: boolean } } {
  const seen: string[] = [];
  const answer = { accept: true };
  page.on('dialog', (dialog) => {
    seen.push(dialog.type());
    if (answer.accept) void dialog.accept();
    else void dialog.dismiss();
  });
  return { seen, answer };
}

// Leaves the form by its link and says yes to the browser's question. The question comes before the page goes, so this
// waits for the list: a `goto` in between can be cut off by the link's own way there, ERR_ABORTED.
async function leaveUnsaved(page: Page, dialogs: { seen: string[] }): Promise<void> {
  await page.getByRole('link', { name: 'Back to entries' }).click();
  await page.waitForURL(/\/entries$/);
  assert.equal(dialogs.seen.length, 1, 'the browser asked once');
}

test('words left unsaved are offered back, and Get them back fills the form without saving (#308)', async (t) => {
  const path = recipes();
  const link = withStore(path, (store) => makeLink(store, must(addPerson(store, { name: 'Ana', kind: 'editor' })).person.id, null)!);
  const { page } = await open(t, path);
  await asPerson(page, link);
  const dialogs = asked(page);

  await page.goto(NEW);
  await page.fill('[name=f_title]', 'Dal');
  await leaveUnsaved(page, dialogs);
  assert.equal(await keptCopies(page), 1, 'the words are kept');

  await page.goto(NEW);
  await page.waitForSelector('#kept-offer');
  await page.getByRole('button', { name: 'Get them back' }).click();
  await page.waitForSelector('text=Your words from before are back');
  assert.equal(await page.inputValue('[name=f_title]'), 'Dal');
  assert.deepEqual(titles(path), [], 'nothing was saved');
  assert.equal(await keptCopies(page), 1, 'the copy stays until something is saved');
  assert.deepEqual(await accessibilityProblems(page), []);
});

test('typing after the offer leaves the kept words as they were until they are answered (#308)', async (t) => {
  const path = recipes();
  const link = withStore(path, (store) => makeLink(store, must(addPerson(store, { name: 'Ana', kind: 'editor' })).person.id, null)!);
  const { page } = await open(t, path);
  await asPerson(page, link);
  const dialogs = asked(page);

  await page.goto(NEW);
  await page.fill('[name=f_title]', 'Dal');
  await leaveUnsaved(page, dialogs);

  await page.goto(NEW);
  await page.waitForSelector('#kept-offer');
  await page.fill('[name=f_title]', 'Dalx');
  assert.equal(await page.locator('#kept-offer').count(), 1, 'the offer stays up until answered');
  await page.getByRole('button', { name: 'Get them back' }).click();
  await page.waitForSelector('text=Your words from before are back');
  assert.equal(await page.inputValue('[name=f_title]'), 'Dal', 'the kept words, not what was typed after the offer');
  assert.deepEqual(titles(path), []);
  assert.deepEqual(await accessibilityProblems(page), []);
});

test('words typed as a fix to what is published are offered on that page only, and go once the fix is out (#356)', async (t) => {
  const path = recipes();
  const [link, own] = withStore(path, (store) => {
    const type = store.getType('recipe')!;
    store.updateType('recipe', { label: type.label, fields: type.fields, publishing: true });
    const entry = must(createEntry(store, 'recipe', { title: 'Soup' })).entry;
    const was = { title: { mark: valueMark('Soup'), by: 'admin' as const, at: '' } };
    store.putWaiting({ type: 'recipe', id: entry.id, isNew: false, data: { title: 'Rewrite' }, was }, true);
    return [makeLink(store, must(addPerson(store, { name: 'Ana', kind: 'editor' })).person.id, null)!, `/admin/types/recipe/entries/${entry.id}`];
  });
  const { page } = await open(t, path);
  await asPerson(page, link!);
  const dialogs = asked(page);

  await page.goto(`${own}/published`);
  await page.fill('[name=f_title]', 'Soup, fixed');
  await page.getByRole('link', { name: 'Cancel, change nothing' }).click();
  await page.waitForURL(/[0-9a-f]$/);
  assert.equal(dialogs.seen.length, 1, 'the browser asked once');
  assert.equal(await page.locator('#kept-offer').count(), 0, "a fix isn't offered as part of the rewrite");
  await page.goto(`${own}/published`);
  await page.getByRole('button', { name: 'Get them back' }).click();
  await page.getByText('Your words from before are back.').waitFor();
  assert.equal(await page.inputValue('[name=f_title]'), 'Soup, fixed');
  await press(page, 'Publish the fix');
  assert.equal(await page.inputValue('[name=f_title]'), 'Rewrite');
  await until(async () => (await keptCopies(page)) === 0);
});

test('Throw them away takes the words out, and Save takes them out too (#308)', async (t) => {
  const path = recipes();
  const link = withStore(path, (store) => makeLink(store, must(addPerson(store, { name: 'Ana', kind: 'editor' })).person.id, null)!);
  const { page } = await open(t, path);
  await asPerson(page, link);
  const dialogs = asked(page);

  await page.goto(NEW);
  await page.fill('[name=f_title]', 'Dal');
  await leaveUnsaved(page, dialogs);
  await page.goto(NEW);
  await page.waitForSelector('#kept-offer');
  await page.getByRole('button', { name: 'Throw them away' }).click();
  assert.equal(await page.locator('#kept-offer').count(), 0);
  assert.equal(await keptCopies(page), 0);
  await page.reload();
  assert.equal(await page.locator('#kept-offer').count(), 0, 'nothing is offered once turned down');
});

// A copy keeps what the form was opened on, so "Get them back" changes only what was typed, not what someone else saved (#315).
const stories = (): string => {
  const path = newPath();
  withStore(path, (store) => must(createType(store, { label: 'Story', fields: [field('Headline', 'text', { required: true }), field('Body', 'text')] })));
  return path;
};
const storyPage = (id: string) => `/admin/types/story/entries/${id}`;
const storyRows = (path: string) => withStore(path, (store) => store.listEntries('story', { limit: 10 }).entries.map((e) => e.data));

async function storyWithLink(t: TestContext) {
  const path = stories();
  const link = withStore(path, (store) => makeLink(store, must(addPerson(store, { name: 'Ana', kind: 'editor' })).person.id, null)!);
  const seeded = withStore(path, (store) => must(createEntry(store, 'story', { headline: 'Storm warning', body: 'first draft' })));
  const { page } = await open(t, path);
  await asPerson(page, link);
  return { path, page, dialogs: asked(page), seeded: seeded.entry };
}

test('Get them back keeps what someone else saved in a box the copy did not change (#315)', async (t) => {
  const { path, page, dialogs, seeded } = await storyWithLink(t);
  await page.goto(storyPage(seeded.id));
  await page.fill('[name=f_headline]', 'Gale');
  await leaveUnsaved(page, dialogs);
  withStore(path, (store) => must(updateEntry(store, 'story', seeded.id, seeded.version, { headline: 'Storm warning', body: 'BOB REWROTE THIS' })));

  await page.goto(storyPage(seeded.id));
  await page.waitForSelector('#kept-offer');
  await page.getByRole('button', { name: 'Get them back' }).click();
  await page.waitForSelector('text=Your words from before are back');
  await press(page, 'Save entry');
  const [saved] = storyRows(path);
  assert.equal(saved?.headline, 'Gale', 'the box Ana changed is saved');
  assert.equal(saved?.body, 'BOB REWROTE THIS', "the box Ana didn't change keeps Bob's words");
  assert.deepEqual(await accessibilityProblems(page), []);
});

test('Get them back on a box someone else changed too is refused, not saved over them (#315)', async (t) => {
  const { path, page, dialogs, seeded } = await storyWithLink(t);
  await page.goto(storyPage(seeded.id));
  await page.fill('[name=f_headline]', 'Gale');
  await leaveUnsaved(page, dialogs);
  withStore(path, (store) => must(updateEntry(store, 'story', seeded.id, seeded.version, { headline: 'Lull', body: 'first draft' })));

  await page.goto(storyPage(seeded.id));
  await page.waitForSelector('#kept-offer');
  await page.getByRole('button', { name: 'Get them back' }).click();
  await page.waitForSelector('text=Your words from before are back');
  await press(page, 'Save entry');
  await page.waitForSelector('text=Not saved');
  assert.equal(storyRows(path)[0]?.headline, 'Lull', "Bob's headline is still there, and nothing was picked for it");
});

test('a save that never reached the server keeps the words until the form is opened again (#315)', async (t) => {
  const { path, page, seeded } = await storyWithLink(t);
  await page.goto(storyPage(seeded.id));
  await page.fill('[name=f_headline]', 'Gale');
  await page.context().setOffline(true);
  await page.getByRole('button', { name: 'Save entry' }).click({ noWaitAfter: true });
  await page.waitForTimeout(500);
  await page.context().setOffline(false);
  assert.equal(storyRows(path)[0]?.headline, 'Storm warning', 'nothing was saved');

  await page.goto(storyPage(seeded.id));
  await page.waitForSelector('#kept-offer');
  assert.equal(await keptCopies(page), 1, 'the words stay: the save may not have reached the server');
  await page.getByRole('button', { name: 'Get them back' }).click();
  await page.waitForSelector('text=Your words from before are back');
  await press(page, 'Save entry');
  assert.equal(storyRows(path)[0]?.headline, 'Gale');
  await page.goto(storyPage(seeded.id));
  assert.equal(await page.locator('#kept-offer').count(), 0, 'a saved copy is not offered again');
  assert.equal(await keptCopies(page), 0, 'and it is gone');
});

test('Log out takes this login\'s words out, so the next person at the computer is not offered them (#308)', async (t) => {
  const path = recipes();
  const { link, other } = withStore(path, (store) => ({
    link: makeLink(store, must(addPerson(store, { name: 'Ana', kind: 'editor' })).person.id, null)!,
    other: makeLink(store, must(addPerson(store, { name: 'Bo', kind: 'editor' })).person.id, null)!,
  }));
  const { page } = await open(t, path);
  await asPerson(page, link);
  const dialogs = asked(page);

  await page.goto(NEW);
  await page.fill('[name=f_title]', 'Dal');
  await leaveUnsaved(page, dialogs);
  await page.goto(NEW);
  await page.fill('[name=f_title]', 'Dal and rice');
  // The offer from before is still there, so its copy stays with this page's own.
  assert.equal(await keptCopies(page), 2);
  await press(page, 'Log out');
  assert.equal(await keptCopies(page), 0, 'Log out clears the copy');

  await asPerson(page, other);
  await page.goto(NEW);
  assert.equal(await page.locator('#kept-offer').count(), 0, 'somebody else logging in is not offered it');
});

test('a new login of the same person is offered the copy, and nobody else is (#315)', async (t) => {
  const path = recipes();
  const { link, id } = withStore(path, (store) => {
    const ana = must(addPerson(store, { name: 'Ana', kind: 'editor' })).person;
    return { link: makeLink(store, ana.id, null)!, id: ana.id };
  });
  const { page } = await open(t, path);
  await asPerson(page, link);
  const dialogs = asked(page);

  await page.goto(NEW);
  await page.fill('[name=f_title]', 'Dal');
  await leaveUnsaved(page, dialogs);

  const again = withStore(path, (store) => makeLink(store, id, null)!);
  await asPerson(page, again);
  await page.goto(NEW);
  await page.waitForSelector('#kept-offer');
  assert.equal(await keptCopies(page), 1, 'the copy is still there');
});

test('a tab that never typed in the form leaves the kept words of another tab alone (#315)', async (t) => {
  const path = recipes();
  const link = withStore(path, (store) => makeLink(store, must(addPerson(store, { name: 'Ana', kind: 'editor' })).person.id, null)!);
  const { page } = await open(t, path);
  await asPerson(page, link);
  const dialogs = asked(page);

  await page.goto(NEW);
  const quiet = await page.context().newPage();
  await quiet.goto(NEW);
  await page.fill('[name=f_title]', 'Dal');
  await leaveUnsaved(page, dialogs);
  assert.equal(await keptCopies(page), 1, 'the words are kept');

  await quiet.reload();
  await quiet.waitForSelector('#kept-offer');
  assert.equal(await keptCopies(page), 1, 'reloading the untouched tab did not remove them');
  assert.deepEqual(titles(path), []);
});

const isOffered = async (page: Page) => {
  await until(async () => (await page.evaluate('document.readyState')) === 'complete');
  return (await page.locator('#kept-offer').count()) === 1;
};

test('an entry that was added is not offered back on the blank form after it (#308)', async (t) => {
  const { path, page } = await storyWithLink(t);
  await page.goto('/admin/types/story/entries/new');
  for (const headline of ['Gale', 'Lull']) {
    await page.fill('[name=f_headline]', headline);
    await press(page, 'Add entry');
    await page.waitForSelector(`text=Added ${headline}`);
    assert.equal(await isOffered(page), false, headline);
    assert.equal(await keptCopies(page), 0);
  }
  assert.equal(storyRows(path).length, 3);
});

test('a save that never arrived is still offered when somebody else saved meanwhile (#308)', async (t) => {
  const { path, page, seeded } = await storyWithLink(t);
  await page.goto(storyPage(seeded.id));
  await page.fill('[name=f_headline]', 'Gale');
  await page.context().setOffline(true);
  await page.getByRole('button', { name: 'Save entry' }).click({ noWaitAfter: true });
  await page.waitForTimeout(500);
  await page.context().setOffline(false);
  withStore(path, (store) => must(updateEntry(store, 'story', seeded.id, seeded.version, { headline: 'Storm warning', body: 'Bo was here' })));
  await page.goto(storyPage(seeded.id));
  assert.equal(await isOffered(page), true);
  await press(page, 'Get them back');
  await press(page, 'Save entry');
  assert.deepEqual(storyRows(path), [{ headline: 'Gale', body: 'Bo was here' }]);
  assert.equal(await isOffered(page), false);
});

test('words got back and then sent offline are still offered after another save there (#308)', async (t) => {
  const { path, page, seeded } = await storyWithLink(t);
  await page.goto(storyPage(seeded.id));
  await page.fill('[name=f_body]', 'one');
  await page.goto('/admin');
  await page.goto(storyPage(seeded.id));
  await press(page, 'Get them back');
  await page.fill('[name=f_body]', 'one two');
  await page.context().setOffline(true);
  await page.getByRole('button', { name: 'Save entry' }).click({ noWaitAfter: true });
  await page.waitForTimeout(500);
  await page.context().setOffline(false);
  await page.goto(storyPage(seeded.id));
  assert.equal(await isOffered(page), true);
  await page.fill('[name=f_headline]', 'Gale');
  await press(page, 'Save entry');
  assert.equal(storyRows(path)[0]?.headline, 'Gale');
  assert.equal(await isOffered(page), true, 'that save had other words in it');
  await press(page, 'Get them back');
  assert.equal(await page.inputValue('[name=f_body]'), 'one two');
});

test('a save with the offer still up leaves the kept words, and they are offered again (#308)', async (t) => {
  const { path, page, seeded } = await storyWithLink(t);
  await page.goto(storyPage(seeded.id));
  await page.fill('[name=f_headline]', 'Gale');
  await page.goto('/admin');
  await page.goto(storyPage(seeded.id));
  assert.equal(await isOffered(page), true);
  await page.fill('[name=f_body]', 'one letter');
  await press(page, 'Save entry');
  assert.equal(await isOffered(page), true);
  await press(page, 'Get them back');
  await press(page, 'Save entry');
  assert.deepEqual(storyRows(path), [{ headline: 'Gale', body: 'one letter' }]);
});

// A press or a paste, and nothing typed after it: the box, the names and the calendar write their value themselves.
test('formatted text put in in one go, a picked name and a picked day are kept without another key (#308)', async (t) => {
  const path = newPath();
  const link = withStore(path, (store) => {
    must(createType(store, { label: 'Writer', fields: [field('Name', 'text', { required: true })] }));
    // Over 20, so the name is typed.
    for (const name of [...Array.from({ length: 21 }, (_, i) => `Wind ${i}`), 'Bo Rain']) must(createEntry(store, 'writer', { name }));
    must(createType(store, { label: 'Story', fields: [field('Text', 'rich_text'), field('Writer', 'reference', { target: 'writer' }), field('Day', 'date')] }));
    return makeLink(store, must(addPerson(store, { name: 'Ana', kind: 'editor' })).person.id, null)!;
  });
  const { page } = await open(t, path);
  await asPerson(page, link);
  await page.goto('/admin/types/story/entries/new');
  const kept = (name: string) =>
    page.evaluate((name) => {
      const key = Object.keys(localStorage).find((one) => one.startsWith('sallimmang-words:'));
      const { words } = JSON.parse(localStorage.getItem(key ?? '') ?? '{"words":[]}') as { words: [string, string][] };
      return words.find(([one]) => one === name)?.[1] ?? '';
    }, name);
  await page.locator('[contenteditable=true]').click();
  await page.keyboard.insertText('A whole paragraph, dictated.');
  await until(async () => (await kept('f_text')) === 'A whole paragraph, dictated.');
  await page.getByPlaceholder('Type part of a name').fill('Rain');
  await page.getByRole('button', { name: 'Bo Rain' }).click();
  await until(async () => (await kept('f_writer')) !== '');
  await page.getByRole('button', { name: 'Pick a day' }).click();
  await page.keyboard.press('Enter');
  await until(async () => (await kept('f_day')) !== '');
});

// A phone that dropped the tab opens it again at the address it had, and after a save that's the one that says so.
test('words typed after a save are offered when the tab comes back at the same address (#308)', async (t) => {
  const { page, seeded } = await storyWithLink(t);
  await page.goto(storyPage(seeded.id));
  await page.fill('[name=f_headline]', 'Gale');
  await press(page, 'Save entry');
  assert.equal(await isOffered(page), false);
  await page.fill('[name=f_body]', 'twenty more minutes');
  const address = page.url();
  // Closing it like this asks nothing and runs no `beforeunload`, as when the phone does it.
  const again = await page.context().newPage();
  await page.close();
  await again.goto(address);
  assert.equal(await isOffered(again), true);
  // The same with a save that didn't arrive.
  await press(again, 'Get them back');
  await again.context().setOffline(true);
  await again.getByRole('button', { name: 'Save entry' }).click({ noWaitAfter: true });
  await again.waitForTimeout(500);
  await again.context().setOffline(false);
  await again.goto(address);
  assert.equal(await isOffered(again), true);
});

test('an offer ignored while typing on: the newest copy is offered first, and Throw them away offers the next (#315)', async (t) => {
  const path = recipes();
  const link = withStore(path, (store) => makeLink(store, must(addPerson(store, { name: 'Ana', kind: 'editor' })).person.id, null)!);
  const { page } = await open(t, path);
  await asPerson(page, link);
  const dialogs = asked(page);

  await page.goto(NEW);
  await page.fill('[name=f_title]', 'Dal');
  await leaveUnsaved(page, dialogs);

  // Ignored: the offer is up and twenty minutes of typing go on under it, in a page of their own.
  await page.goto(NEW);
  await page.waitForSelector('#kept-offer');
  await page.fill('[name=f_title]', 'Dal and rice');
  assert.equal(await keptCopies(page), 2, 'the offered copy and the page\'s own');

  // The tab comes back: the newest copy is offered, and turning it down offers the older one.
  await page.goto(NEW);
  await page.waitForSelector('#kept-offer');
  await page.getByRole('button', { name: 'Throw them away' }).click();
  await page.waitForSelector('#kept-offer');
  await page.getByRole('button', { name: 'Get them back' }).click();
  await page.waitForSelector('text=Your words from before are back');
  assert.equal(await page.inputValue('[name=f_title]'), 'Dal', 'the older copy is the one left');
  assert.deepEqual(titles(path), []);
  assert.deepEqual(await accessibilityProblems(page), []);
});

test('a tab opened before the other tab typed, saved with nothing changed, leaves the other tab\'s words (#315)', async (t) => {
  const { path, page, dialogs, seeded } = await storyWithLink(t);
  await page.goto(storyPage(seeded.id));
  const quiet = await page.context().newPage();
  await quiet.goto(storyPage(seeded.id));
  await page.fill('[name=f_headline]', 'Gale');
  await leaveUnsaved(page, dialogs);
  assert.equal(await keptCopies(page), 1);

  await press(quiet, 'Save entry');
  assert.equal(await keptCopies(page), 1, 'the other tab\'s copy is still there');
  await page.goto(storyPage(seeded.id));
  assert.equal(await isOffered(page), true);
  assert.equal(storyRows(path)[0]?.headline, 'Storm warning');
});

test('after an add, leaving the added page asks nothing and offers nothing (#315)', async (t) => {
  const { path, page, dialogs } = await storyWithLink(t);
  await page.goto('/admin/types/story/entries/new');
  await page.fill('[name=f_headline]', 'Gale');
  await press(page, 'Add entry');
  await page.waitForSelector('text=Added Gale');
  assert.equal(await keptCopies(page), 0);
  await page.goto('/admin/types/story/entries');
  assert.equal(dialogs.seen.length, 0, 'nothing was typed after the add, so nothing is asked');
  assert.equal(storyRows(path).length, 2);
});

test('a save that never arrived is still there under a save with the offer up, and is offered as maybe saved (#315)', async (t) => {
  const { path, page, seeded } = await storyWithLink(t);
  await page.goto(storyPage(seeded.id));
  await page.fill('[name=f_headline]', 'Gale');
  await page.context().setOffline(true);
  await page.getByRole('button', { name: 'Save entry' }).click({ noWaitAfter: true });
  await page.waitForTimeout(500);
  await page.context().setOffline(false);

  await page.goto(storyPage(seeded.id));
  assert.equal(await isOffered(page), true);
  await page.fill('[name=f_body]', 'one letter');
  await press(page, 'Save entry');
  assert.equal(await isOffered(page), true, 'the words that may not have landed are still offered');
  assert.match(await page.locator('#kept-offer').textContent() ?? '', /may not have been saved/);
  await press(page, 'Get them back');
  await press(page, 'Save entry');
  assert.deepEqual(storyRows(path), [{ headline: 'Gale', body: 'one letter' }]);
  assert.equal(await isOffered(page), false);
});

test('a save that never arrived on a new entry says to look in Writing first (#315)', async (t) => {
  const { page } = await storyWithLink(t);
  await page.goto('/admin/types/story/entries/new');
  await page.fill('[name=f_headline]', 'Gale');
  await page.context().setOffline(true);
  await page.getByRole('button', { name: 'Add entry' }).click({ noWaitAfter: true });
  await page.waitForTimeout(500);
  await page.context().setOffline(false);

  await page.goto('/admin/types/story/entries/new');
  assert.equal(await isOffered(page), true);
  const text = (await page.locator('#kept-offer').textContent()) ?? '';
  assert.match(text, /may not have been saved\. Look in Writing \(opens in a new tab\) first/);
  assert.deepEqual(await accessibilityProblems(page), []);
});

// A picture line (#180) has no place in the box with buttons yet, and what the box can't hold it would drop.
test('a picture in formatted text is a card: its caption and what is in it are typed, Enter saves nothing, and Remove takes it out (#180)', async (t) => {
  const path = newPath();
  const made = withStore(path, (store) => {
    must(createType(store, { label: 'Article', fields: [field('Title', 'text'), field('Body', 'rich_text')] }));
    const held = store.holdPicture('article', 'body', { mime: 'image/jpeg', width: 4, height: 3, bytes: Buffer.from('not really') });
    return must(createEntry(store, 'article', { title: 'Pier', body: `![a boat](picture:${held}) The harbour.` })).entry;
  });
  const { page } = await open(t, path);
  await logIn(page);
  await page.goto(`/admin/types/article/entries/${made.id}`);
  await page.locator('input[name=f_title]').fill('The pier');
  const card = page.locator('.box figure[data-picture]');
  assert.equal(await card.count(), 1);
  assert.equal(await card.getAttribute('contenteditable'), 'false');
  const address = page.url();

  await card.locator('figcaption').click();
  await page.keyboard.press('End');
  await page.keyboard.type(' 1968');
  // Enter in a caption is not a new line, and not a save of the entry.
  await page.keyboard.press('Enter');
  assert.equal(page.url(), address);
  assert.equal(await page.locator('input[name=f_title]').count(), 1);
  await card.getByLabel("What's in the picture, for someone who can't see it").fill('A small white boat');
  await page.keyboard.press('Enter');
  assert.equal(page.url(), address);
  assert.equal(await card.count(), 1);

  await press(page, 'Save entry');
  const saved = withStore(path, (store) => store.getEntry('article', made.id)!);
  assert.match(saved.data.body as string, /^!\[A small white boat\]\(picture:[\w-]+\) The harbour\. 1968$/);

  // Removed, it's gone from the text, and a save says so.
  await page.goto(`/admin/types/article/entries/${made.id}`);
  await page.locator('.box figure[data-picture]').getByRole('button', { name: 'Remove picture', exact: true }).click();
  assert.equal(await page.locator('.box figure[data-picture]').count(), 0);
  await press(page, 'Save entry');
  assert.equal(withStore(path, (store) => store.getEntry('article', made.id)!.data.body), null);
});

test('a card is kept from the tools: Ctrl+B in a caption makes nothing bold, and Remove picture works from the keyboard (#180)', async (t) => {
  const path = newPath();
  const made = withStore(path, (store) => {
    must(createType(store, { label: 'Article', fields: [field('Title', 'text'), field('Body', 'rich_text')] }));
    const held = store.holdPicture('article', 'body', { mime: 'image/jpeg', width: 4, height: 3, bytes: Buffer.from('not really') });
    return must(createEntry(store, 'article', { title: 'Pier', body: `Before.\n\n![a boat](picture:${held}) The harbour.\n\nAfter.` })).entry;
  });
  const { page } = await open(t, path);
  await logIn(page);
  await page.goto(`/admin/types/article/entries/${made.id}`);
  const card = page.locator('.box figure[data-picture]');
  await card.locator('figcaption').click();
  await page.keyboard.press('Control+b');
  await page.keyboard.type('Dock');
  assert.equal(await card.locator('figcaption b, figcaption strong').count(), 0);
  assert.equal(await card.locator('figcaption').textContent(), 'The harbour.Dock');
  await press(page, 'Save entry');
  const saved = withStore(path, (store) => store.getEntry('article', made.id)!);
  assert.match(saved.data.body as string, /\n\n!\[a boat\]\(picture:[\w-]+\) The harbour\.Dock\n\nAfter\.$/);

  await page.goto(`/admin/types/article/entries/${made.id}`);
  await page.locator('.box figure[data-picture] figcaption').click();
  // Caption, then what's in it, then Remove picture: from there, Enter removes it.
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  assert.equal(await page.getByRole('button', { name: 'Remove picture', exact: true }).evaluate((el) => el === document.activeElement), true);
  await page.keyboard.press('Enter');
  assert.equal(await page.locator('.box figure[data-picture]').count(), 0);
  await press(page, 'Save entry');
  const after = withStore(path, (store) => store.getEntry('article', made.id)!);
  assert.equal(after.data.body, 'Before.\n\nAfter.');
});

test('two pictures in a row: an empty line above the first and between, Delete next to a card does nothing, Ctrl+A in a caption, and Remove can be undone (#180)', async (t) => {
  const path = newPath();
  const made = withStore(path, (store) => {
    must(createType(store, { label: 'Article', fields: [field('Title', 'text'), field('Body', 'rich_text')] }));
    const one = store.holdPicture('article', 'body', { mime: 'image/jpeg', width: 4, height: 3, bytes: Buffer.from('one') });
    const two = store.holdPicture('article', 'body', { mime: 'image/jpeg', width: 4, height: 3, bytes: Buffer.from('two') });
    return must(createEntry(store, 'article', { title: 'Pier', body: `![a boat](picture:${one}) The harbour.\n\n![a gull](picture:${two}) Gull.` })).entry;
  });
  const { page } = await open(t, path);
  await logIn(page);
  await page.goto(`/admin/types/article/entries/${made.id}`);
  const box = page.locator('.box');
  // An empty line above the first picture and between the two, so there's a place to type.
  assert.equal(await box.evaluate((el) => el.firstElementChild!.nodeName === 'P' && el.firstElementChild!.textContent === ''), true);
  assert.equal(await box.locator('figure + p + figure').count(), 1);
  assert.equal(await box.locator('figure[data-picture]').count(), 2);

  // Delete at the end of a line above a card takes nothing.
  await page.locator('.box figure').first().evaluate((el) => {
    const before = el.previousElementSibling!;
    const range = document.createRange();
    range.selectNodeContents(before);
    range.collapse(false);
    getSelection()!.removeAllRanges();
    getSelection()!.addRange(range);
  });
  await page.keyboard.press('Delete');
  assert.equal(await box.locator('figure[data-picture]').count(), 2);

  // Ctrl+A in a caption selects the caption, and typing replaces only that.
  await box.locator('figure').first().locator('figcaption').click();
  await page.keyboard.press('Control+a');
  await page.keyboard.type('Dock');
  assert.equal(await box.locator('figure').first().locator('figcaption').textContent(), 'Dock');
  assert.equal(await box.locator('figure[data-picture]').count(), 2);
  await press(page, 'Save entry');
  const saved = withStore(path, (store) => store.getEntry('article', made.id)!);
  assert.match(saved.data.body as string, /^!\[a boat\]\(picture:[\w-]+\) Dock\n\n!\[a gull\]\(picture:[\w-]+\) Gull\.$/);

  // Removed, then Ctrl+Z brings it back, caption and all.
  await page.goto(`/admin/types/article/entries/${made.id}`);
  await page.locator('.box figure').first().getByRole('button', { name: 'Remove picture', exact: true }).click();
  assert.equal(await page.locator('.box figure[data-picture]').count(), 1);
  await page.locator('.box > p').last().click();
  await page.keyboard.press('Control+z');
  assert.equal(await page.locator('.box figure[data-picture]').count(), 2);
  assert.equal(await page.locator('.box figure').first().locator('figcaption').textContent(), 'Dock');

  // Delete at the end of the line above picks the card, a second Delete takes it out, and Ctrl+Z brings it back (#342).
  await page.locator('.box figure').first().evaluate((el) => {
    const before = el.previousElementSibling!;
    const range = document.createRange();
    range.selectNodeContents(before);
    range.collapse(false);
    getSelection()!.removeAllRanges();
    getSelection()!.addRange(range);
  });
  await page.keyboard.press('Delete');
  assert.equal(await page.locator('.box figure[data-picture]').count(), 2);
  await page.keyboard.press('Delete');
  assert.equal(await page.locator('.box figure[data-picture]').count(), 1);
  await page.keyboard.press('Control+z');
  assert.equal(await page.locator('.box figure[data-picture]').count(), 2);
  assert.equal(await page.locator('.box figure').first().locator('figcaption').textContent(), 'Dock');

  // It's picked again after Ctrl+Z. Cutting it or pasting over it does nothing.
  await page.keyboard.press('Control+x');
  assert.equal(await page.locator('.box figure[data-picture]').count(), 2);
  await page.locator('.box').evaluate((box) => {
    const clipboardData = new DataTransfer();
    clipboardData.setData('text/html', '<p>AA</p><h2>BB</h2>');
    box.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }));
  });
  assert.equal(await page.locator('.box figure[data-picture]').count(), 2);
  assert.ok(!(await page.locator('.box').textContent())!.includes('AA'));

  // Clicking the photo picks the card, with a ring, and a cut leaves it where it is.
  await page.locator('.box figure img').first().dispatchEvent('click');
  await page.locator('.box figure.picked').waitFor();
  await page.keyboard.press('Control+x');
  assert.equal(await page.locator('.box figure[data-picture]').count(), 2);
  await page.keyboard.press('Delete');
  assert.equal(await page.locator('.box figure[data-picture]').count(), 1);

  // A caption is a text box to a screen reader, not a "figcaption".
  assert.equal(await page.getByRole('textbox', { name: 'Caption', exact: true }).count(), 1);

  // The photo can't be dragged off by itself: a copy in the text would look real and not be saved.
  await page.locator('.box > p').last().click();
  const dragged = await page.locator('.box figure img').evaluate((img) => img.dispatchEvent(new DragEvent('dragstart', { bubbles: true, cancelable: true })));
  assert.equal(dragged, false);
});

test('Add picture in formatted text sends the picture as it is picked, Save waits while it goes up, and a refused one says so (#180)', async (t) => {
  const path = newPath();
  const made = withStore(path, (store) => {
    must(createType(store, { label: 'Article', fields: [field('Title', 'text'), field('Body', 'rich_text')] }));
    return must(createEntry(store, 'article', { title: 'Pier', body: 'The harbour.' })).entry;
  });
  const photo = join(mkdtempSync(join(tmpdir(), 'sallimmang-photo-')), 'boat.jpg');
  writeFileSync(photo, await jpeg());
  const { page } = await open(t, path);
  await logIn(page);
  await page.goto(`/admin/types/article/entries/${made.id}`);
  await page.locator('input[name=f_title]').fill('The pier');
  // Untouched, neither line under the buttons draws a box: their roles would by default.
  for (const line of ['.picture-adding', '.picture-wrong']) {
    assert.equal(await page.locator(line).evaluate((element) => getComputedStyle(element).borderLeftWidth), '0px', line);
  }

  // A picture the server answers with a page of its own, not JSON: nothing is kept, and the box says so.
  await page.route('**/admin/types/article/fields/body/picture', (route) =>
    route.fulfill({ status: 502, contentType: 'text/html', body: '<html><body>Bad Gateway</body></html>' }),
  );
  await page.locator('.picturing input').setInputFiles(photo);
  await page.getByRole('alert').filter({ hasText: "didn't get through" }).waitFor();
  assert.equal(await page.locator('.box figure[data-picture]').count(), 0);
  await page.unroute('**/admin/types/article/fields/body/picture');

  // Held while it goes up: Save says to wait and doesn't save, then the card is there and Save saves it.
  let release!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  await page.route('**/admin/types/article/fields/body/picture', async (route) => {
    await gate;
    await route.continue();
  });
  await page.locator('.picturing input').setInputFiles(photo);
  // While it goes up the line under the buttons says which one, and the box says the originals aren't kept.
  await page.locator('.picture-adding').filter({ hasText: 'Adding boat.jpg…' }).waitFor();
  assert.ok(await page.locator('.originals').isVisible());
  // Held back: the page doesn't load, so it's a click, not a press that waits for one.
  await page.getByRole('button', { name: 'Save entry', exact: true }).click();
  await page.getByRole('alert').filter({ hasText: 'still being added' }).waitFor();
  assert.equal(withStore(path, (store) => store.getEntry('article', made.id)!.data.body), 'The harbour.');
  release();
  await page.locator('.box figure[data-picture]').waitFor();
  // What a screen reader hears once it's there: the name, in the status line, and nothing visible left of the wait.
  await page.locator('.picture-adding .hush').filter({ hasText: 'boat.jpg added.' }).waitFor({ state: 'attached' });
  assert.equal(await page.locator('.picture-adding').evaluate((el) => el.textContent), 'boat.jpg added.');
  await page.unroute('**/admin/types/article/fields/body/picture');
  // Save waited for it, so the box says nothing's saved yet.
  await page.getByRole('alert').filter({ hasText: 'press the button again' }).waitFor();

  await press(page, 'Save entry');
  const saved = withStore(path, (store) => store.getEntry('article', made.id)!);
  const id = /picture:([\w-]+)\)/.exec(saved.data.body as string)?.[1];
  assert.ok(id, `saved without the picture: ${saved.data.body}`);
  assert.ok(withStore(path, (store) => store.pictureBytes(id)), 'the picture was not kept');
  assert.equal(await page.locator('.picture-wrong').textContent(), '');
});

test('words typed while a picture goes up stay in the box, and Save\'s wait is brought into view (#372)', async (t) => {
  const path = newPath();
  const made = withStore(path, (store) => {
    must(createType(store, { label: 'Article', fields: [field('Title', 'text'), field('Body', 'rich_text')] }));
    return must(createEntry(store, 'article', { title: 'Pier', body: 'The harbour.' })).entry;
  });
  const photo = join(mkdtempSync(join(tmpdir(), 'sallimmang-photo-')), 'boat.jpg');
  writeFileSync(photo, await jpeg());
  const { page } = await open(t, path);
  await logIn(page);
  await page.goto(`/admin/types/article/entries/${made.id}`);

  let release!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  await page.route('**/admin/types/article/fields/body/picture', async (route) => {
    await gate;
    await route.continue();
  });
  // Put the caret at the end of the text, press Add picture, and pick a file: the picture goes up while typing goes on.
  await page.locator('.box p').first().click();
  await page.keyboard.press('End');
  await page.getByRole('button', { name: 'Add picture' }).click();
  await page.locator('.picturing input').setInputFiles(photo);
  await page.locator('.picture-adding').filter({ hasText: 'Adding boat.jpg…' }).waitFor();
  await page.keyboard.type(' Still here');
  // Space doesn't press Add picture again, and nothing is lost: the words are in the box while it goes up.
  assert.equal(await page.evaluate(() => !!document.activeElement?.closest('.box')), true);
  assert.match(await page.locator('.box').innerText(), /Still here/);

  // Save is pressed at the bottom of the page: the wait line is brought up to where it's seen.
  await page.getByRole('button', { name: 'Save entry', exact: true }).click();
  await page.getByRole('alert').filter({ hasText: 'still being added' }).waitFor();
  const shown = await page.locator('.picture-wrong').evaluate((el) => {
    const r = el.getBoundingClientRect();
    return r.top >= 0 && r.bottom <= innerHeight;
  });
  assert.equal(shown, true, 'the wait line is not on the screen');
  release();
  await page.locator('.box figure[data-picture]').waitFor();
  await page.unroute('**/admin/types/article/fields/body/picture');
});

test('a picture that goes up while words are typed in its paragraph lands after that paragraph, and the words are whole (#372)', async (t) => {
  const path = newPath();
  const made = withStore(path, (store) => {
    must(createType(store, { label: 'Article', fields: [field('Title', 'text'), field('Body', 'rich_text')] }));
    return must(createEntry(store, 'article', { title: 'Pier', body: 'What they fo' })).entry;
  });
  const photo = join(mkdtempSync(join(tmpdir(), 'sallimmang-photo-')), 'boat.jpg');
  writeFileSync(photo, await jpeg());
  const { page } = await open(t, path);
  await logIn(page);
  await page.goto(`/admin/types/article/entries/${made.id}`);

  let release!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  await page.route('**/admin/types/article/fields/body/picture', async (route) => {
    await gate;
    await route.continue();
  });
  // Half a word, then the picture is picked. The rest of the word is typed while it goes up, in the same paragraph.
  await page.locator('.box p').first().click();
  await page.keyboard.press('End');
  await page.getByRole('button', { name: 'Add picture' }).click();
  await page.locator('.picturing input').setInputFiles(photo);
  await page.locator('.picture-adding').filter({ hasText: 'Adding boat.jpg…' }).waitFor();
  await page.keyboard.type('und there.');
  release();
  await page.locator('.box figure[data-picture]').waitFor();
  await page.unroute('**/admin/types/article/fields/body/picture');
  assert.equal(await page.locator('.box p').first().textContent(), 'What they found there.');

  await press(page, 'Save entry');
  const saved = withStore(path, (store) => store.getEntry('article', made.id)!);
  assert.match(saved.data.body as string, /^What they found there\.\n\n!\[[^\]]*\]\(picture:[\w-]+\)$/);
});

// Pictures held until the test lets them through (#372). They're asked for in the order they're picked, so `picked` is that order.
async function holdPictures(page: Page) {
  const picked: string[] = [];
  const gates: Array<() => void> = [];
  const order = new Map<unknown, number>();
  page.on('response', async (response) => {
    const index = order.get(response.request());
    if (index !== undefined) picked[index] = (await response.json()).id;
  });
  await page.route('**/admin/types/article/fields/body/picture', async (route) => {
    order.set(route.request(), picked.length);
    picked.push('');
    await new Promise<void>((resolve) => gates.push(resolve));
    await route.continue();
  });
  return {
    // Waits until n pictures have been asked for, then lets the oldest through, and waits until `total` are in the box.
    async release(total: number, n = 1) {
      for (let i = 0; i < n; i++) {
        while (gates.length === 0) await new Promise((resolve) => setTimeout(resolve, 20));
        gates.shift()!();
      }
      await page.waitForFunction((count) => document.querySelectorAll('.box figure[data-picture]').length === count, total);
    },
    async asked(n: number) {
      while (picked.length < n) await new Promise((resolve) => setTimeout(resolve, 20));
    },
    // The box's top-level blocks, in order: the text of a paragraph, or F for a picture.
    blocks: () =>
      page.locator('.box').evaluate((box) =>
        [...box.children].map((child) => (child.matches('figure[data-picture]') ? 'F' : child.textContent ?? '')).filter((text) => text !== ''),
      ),
    picked,
  };
}

test('three pictures picked in one place go in in the order they were picked, whatever order they arrive in (#372)', async (t) => {
  const path = newPath();
  const made = withStore(path, (store) => {
    must(createType(store, { label: 'Article', fields: [field('Title', 'text'), field('Body', 'rich_text')] }));
    return must(createEntry(store, 'article', { title: 'Pier', body: 'One.\n\nTwo.' })).entry;
  });
  const photo = join(mkdtempSync(join(tmpdir(), 'sallimmang-photo-')), 'boat.jpg');
  writeFileSync(photo, await jpeg());
  const { page } = await open(t, path);
  await logIn(page);
  await page.goto(`/admin/types/article/entries/${made.id}`);
  const held = await holdPictures(page);

  await page.locator('.box p').first().click();
  await page.keyboard.press('End');
  for (let i = 1; i <= 3; i++) {
    await page.getByRole('button', { name: 'Add picture' }).click();
    await page.locator('.picturing input').setInputFiles(photo);
    await held.asked(i);
  }
  await held.release(3, 3);
  assert.deepEqual(await held.blocks(), ['One.', 'F', 'F', 'F', 'Two.']);
  const ids = await page.locator('.box figure[data-picture]').evaluateAll((els) => els.map((el) => el.getAttribute('data-picture')));
  assert.deepEqual(ids, held.picked);
  await page.unroute('**/admin/types/article/fields/body/picture');
});

test('a picture picked with the caret at the very start goes above the first paragraph, and Ctrl+Z takes it out (#372)', async (t) => {
  const path = newPath();
  const made = withStore(path, (store) => {
    must(createType(store, { label: 'Article', fields: [field('Title', 'text'), field('Body', 'rich_text')] }));
    return must(createEntry(store, 'article', { title: 'Pier', body: 'One.' })).entry;
  });
  const photo = join(mkdtempSync(join(tmpdir(), 'sallimmang-photo-')), 'boat.jpg');
  writeFileSync(photo, await jpeg());
  const { page } = await open(t, path);
  await logIn(page);
  await page.goto(`/admin/types/article/entries/${made.id}`);
  const held = await holdPictures(page);

  await page.locator('.box p').first().click();
  await page.keyboard.press('Home');
  await page.getByRole('button', { name: 'Add picture' }).click();
  await page.locator('.picturing input').setInputFiles(photo);
  await held.asked(1);
  await held.release(1);
  assert.deepEqual(await held.blocks(), ['F', 'One.']);

  // Typing after the picture goes after it. Then Ctrl+Z takes out the typing and the picture, and the text is as it was.
  await page.keyboard.type('Two.');
  assert.deepEqual(await held.blocks(), ['F', 'Two.', 'One.']);
  await page.keyboard.press('Control+z');
  await page.keyboard.press('Control+z');
  assert.equal(await page.locator('.box figure[data-picture]').count(), 0);
  assert.deepEqual(await held.blocks(), ['One.']);
  await page.unroute('**/admin/types/article/fields/body/picture');
});

test('typing goes on in the box while a picture goes up, however the picture was asked for (#372)', async (t) => {
  const path = newPath();
  const made = withStore(path, (store) => {
    must(createType(store, { label: 'Article', fields: [field('Title', 'text'), field('Body', 'rich_text')] }));
    return must(createEntry(store, 'article', { title: 'Pier', body: 'One.' })).entry;
  });
  const photo = join(mkdtempSync(join(tmpdir(), 'sallimmang-photo-')), 'boat.jpg');
  writeFileSync(photo, await jpeg());
  const { page } = await open(t, path);
  await logIn(page);
  await page.goto(`/admin/types/article/entries/${made.id}`);
  const held = await holdPictures(page);

  // With Enter on the button, from the keyboard, the caret at the end of the paragraph.
  await page.locator('.box p').first().click();
  await page.keyboard.press('End');
  await page.getByRole('button', { name: 'Add picture' }).focus();
  await page.keyboard.press('Enter');
  await page.locator('.picturing input').setInputFiles(photo);
  await held.asked(1);
  await page.keyboard.type(' typed on');
  await held.release(1);
  assert.deepEqual(await held.blocks(), ['One. typed on', 'F']);

  // With the mouse, and nothing in the box clicked first: the words are in the box, not nowhere.
  await page.goto(`/admin/types/article/entries/${made.id}`);
  await page.getByRole('button', { name: 'Add picture' }).click();
  await page.locator('.picturing input').setInputFiles(photo);
  await held.asked(2);
  await page.keyboard.type('Late');
  await held.release(1);
  assert.match(await page.locator('.box').innerText(), /Late/);
  await page.unroute('**/admin/types/article/fields/body/picture');
});

test('a picture picked over a triple-clicked paragraph goes after that paragraph, not after the next one (#372)', async (t) => {
  const path = newPath();
  const made = withStore(path, (store) => {
    must(createType(store, { label: 'Article', fields: [field('Title', 'text'), field('Body', 'rich_text')] }));
    return must(createEntry(store, 'article', { title: 'Pier', body: 'One.\n\nTwo.' })).entry;
  });
  const photo = join(mkdtempSync(join(tmpdir(), 'sallimmang-photo-')), 'boat.jpg');
  writeFileSync(photo, await jpeg());
  const { page } = await open(t, path);
  await logIn(page);
  await page.goto(`/admin/types/article/entries/${made.id}`);
  const held = await holdPictures(page);

  await page.locator('.box p').first().click({ clickCount: 3 });
  await page.getByRole('button', { name: 'Add picture' }).click();
  await page.locator('.picturing input').setInputFiles(photo);
  await held.asked(1);
  await held.release(1);
  assert.deepEqual(await held.blocks(), ['One.', 'F', 'Two.']);
  await page.unroute('**/admin/types/article/fields/body/picture');
});

test('a second picture picked later at the start of a paragraph that has one goes above that one, not under it (#372)', async (t) => {
  const path = newPath();
  const made = withStore(path, (store) => {
    must(createType(store, { label: 'Article', fields: [field('Title', 'text'), field('Body', 'rich_text')] }));
    return must(createEntry(store, 'article', { title: 'Pier', body: 'One.\n\nTwo.' })).entry;
  });
  const photo = join(mkdtempSync(join(tmpdir(), 'sallimmang-photo-')), 'boat.jpg');
  writeFileSync(photo, await jpeg());
  const { page } = await open(t, path);
  await logIn(page);
  await page.goto(`/admin/types/article/entries/${made.id}`);
  const held = await holdPictures(page);

  // The first picture goes in after One., and has arrived when the second is picked.
  await page.locator('.box p').first().click();
  await page.keyboard.press('End');
  await page.getByRole('button', { name: 'Add picture' }).click();
  await page.locator('.picturing input').setInputFiles(photo);
  await held.asked(1);
  await held.release(1);
  assert.deepEqual(await held.blocks(), ['One.', 'F', 'Two.']);

  // Later, the caret is at the start of One., and a second picture is picked there: it goes above the first one.
  await page.locator('.box p').first().click();
  await page.keyboard.press('Home');
  await page.getByRole('button', { name: 'Add picture' }).click();
  await page.locator('.picturing input').setInputFiles(photo);
  await held.asked(2);
  await held.release(2);
  assert.deepEqual(await held.blocks(), ['F', 'One.', 'F', 'Two.']);
  const ids = await page.locator('.box figure[data-picture]').evaluateAll((els) => els.map((el) => el.getAttribute('data-picture')));
  assert.deepEqual(ids, [held.picked[1], held.picked[0]]);
  await page.unroute('**/admin/types/article/fields/body/picture');
});

test('a picture held for 20 hours is sent again when Save is pressed, and the card and the saved text get the new one (#180)', async (t) => {
  const path = newPath();
  const made = withStore(path, (store) => {
    must(createType(store, { label: 'Article', fields: [field('Title', 'text'), field('Body', 'rich_text')] }));
    return must(createEntry(store, 'article', { title: 'Pier', body: 'The harbour.' })).entry;
  });
  const photo = join(mkdtempSync(join(tmpdir(), 'sallimmang-photo-')), 'boat.jpg');
  writeFileSync(photo, await jpeg());
  const { page } = await open(t, path);
  // The page's clock runs on, and is moved on by 21 hours after the picture is held.
  await page.clock.install({ time: new Date('2026-12-24T10:00:00Z') });
  await logIn(page);
  await page.goto(`/admin/types/article/entries/${made.id}`);
  await page.locator('input[name=f_title]').fill('The pier');
  await page.locator('.picturing input').setInputFiles(photo);
  const card = page.locator('.box figure[data-picture]');
  await card.waitFor();
  const first = await card.getAttribute('data-picture');
  await page.clock.fastForward('21:00:00');

  // Sent again: Save waits while it goes up, and the card is given the new id when it's there.
  let release!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  await page.route('**/admin/types/article/fields/body/picture', async (route) => {
    await gate;
    await route.continue();
  });
  await page.getByRole('button', { name: 'Save entry', exact: true }).click();
  await page.getByRole('alert').filter({ hasText: 'still being added' }).waitFor();
  assert.equal(withStore(path, (store) => store.getEntry('article', made.id)!.data.body), 'The harbour.');
  release();
  await page.waitForFunction((old) => {
    const now = document.querySelector('.box figure[data-picture]')?.getAttribute('data-picture');
    return now !== undefined && now !== old;
  }, first);
  await page.unroute('**/admin/types/article/fields/body/picture');
  // Save waited for it, so the box now says to press the button again, not that it's still going up.
  await page.getByRole('alert').filter({ hasText: 'press the button again' }).waitFor();
  const second = await card.getAttribute('data-picture');
  assert.notEqual(second, first);

  await press(page, 'Save entry');
  const saved = withStore(path, (store) => store.getEntry('article', made.id)!);
  assert.match(saved.data.body as string, new RegExp(`picture:${second}\\)`));
  assert.ok(withStore(path, (store) => store.pictureBytes(second!)), 'the sent-again picture was not kept');
});

test('a picture added over a selection goes after it, and a caret in a caption puts the next one after that card (#180)', async (t) => {
  const path = newPath();
  const made = withStore(path, (store) => {
    must(createType(store, { label: 'Article', fields: [field('Title', 'text'), field('Body', 'rich_text')] }));
    const held = store.holdPicture('article', 'body', { mime: 'image/jpeg', width: 4, height: 3, bytes: Buffer.from('one') });
    return must(createEntry(store, 'article', { title: 'Pier', body: `The harbour.\n\n![a boat](picture:${held}) The boat.` })).entry;
  });
  const photo = join(mkdtempSync(join(tmpdir(), 'sallimmang-photo-')), 'boat.jpg');
  writeFileSync(photo, await jpeg());
  const { page } = await open(t, path);
  await logIn(page);
  await page.goto(`/admin/types/article/entries/${made.id}`);

  // Everything selected: the new picture goes after the selection, and the words stay.
  await page.locator('.box p').first().click();
  await page.keyboard.press('Control+A');
  await page.locator('.picturing input').setInputFiles(photo);
  await page.locator('.box figure[data-picture]').nth(1).waitFor();
  assert.equal(await page.locator('.box figure[data-picture]').count(), 2);

  // A caret in a caption with words in it, then in one that's empty: the next picture goes after that card, not inside it.
  await page.locator('.box figure[data-picture]').nth(0).locator('figcaption').click();
  await page.keyboard.press('End');
  await page.locator('.picturing input').setInputFiles(photo);
  await page.locator('.box figure[data-picture]').nth(2).waitFor();
  assert.equal(await page.locator('.box figure[data-picture]').nth(0).locator('figcaption').textContent(), 'The boat.');
  await page.locator('.box figure[data-picture]').nth(1).locator('figcaption').click();
  await page.locator('.picturing input').setInputFiles(photo);
  await page.locator('.box figure[data-picture]').nth(3).waitFor();
  assert.equal(await page.locator('.box figure figure').count(), 0);

  await press(page, 'Save entry');
  const saved = withStore(path, (store) => store.getEntry('article', made.id)!);
  assert.match(saved.data.body as string, /The harbour\./);
  assert.equal([...(saved.data.body as string).matchAll(/!\[[^\]]*\]\(picture:[\w-]+\)/g)].length, 4);
});

test('Korean typed over a selection with a picture in it keeps the picture: the syllable goes after it (#180)', async (t) => {
  const path = newPath();
  const made = withStore(path, (store) => {
    must(createType(store, { label: 'Article', fields: [field('Title', 'text'), field('Body', 'rich_text')] }));
    const held = store.holdPicture('article', 'body', { mime: 'image/jpeg', width: 4, height: 3, bytes: Buffer.from('one') });
    return must(createEntry(store, 'article', { title: 'Pier', body: `The harbour.\n\n![a boat](picture:${held}) The boat.` })).entry;
  });
  const { page } = await open(t, path);
  await logIn(page);
  await page.goto(`/admin/types/article/entries/${made.id}`);

  // Everything selected, then a Korean syllable is composed over it. The browser would replace the selection, picture and all.
  await page.locator('.box p').first().click();
  await page.keyboard.press('Control+A');
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Input.imeSetComposition', { text: '한', selectionStart: 1, selectionEnd: 1 });
  await cdp.send('Input.insertText', { text: '한' });
  await page.locator('.box figure[data-picture]').waitFor();
  assert.equal(await page.locator('.box figure[data-picture]').count(), 1);
  // A word selected in the caption has no picture in it, so that one is typed over.
  await page.locator('.box figcaption').dblclick({ position: { x: 5, y: 5 } });
  assert.equal(await page.evaluate(() => getSelection()!.toString().trim()), 'The');
  await cdp.send('Input.imeSetComposition', { text: '그', selectionStart: 1, selectionEnd: 1 });
  await cdp.send('Input.insertText', { text: '그' });

  await press(page, 'Save entry');
  const saved = withStore(path, (store) => store.getEntry('article', made.id)!);
  assert.match(saved.data.body as string, /^The harbour\.\n\n!\[a boat\]\(picture:[\w-]+\) 그 ?boat\.\n\n한$/);
});

test('a picture still going up does not take the keyboard from the title (#180)', async (t) => {
  const path = newPath();
  const made = withStore(path, (store) => {
    must(createType(store, { label: 'Article', fields: [field('Title', 'text'), field('Body', 'rich_text')] }));
    return must(createEntry(store, 'article', { title: 'Pier', body: 'The harbour.' })).entry;
  });
  const photo = join(mkdtempSync(join(tmpdir(), 'sallimmang-photo-')), 'boat.jpg');
  writeFileSync(photo, await jpeg());
  const { page } = await open(t, path);
  await logIn(page);
  await page.goto(`/admin/types/article/entries/${made.id}`);

  let release!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  await page.route('**/admin/types/article/fields/body/picture', async (route) => {
    await gate;
    await route.continue();
  });
  // The caret's in the middle of a word when the picture's picked.
  await page.locator('.box p').click();
  await page.keyboard.press('Home');
  for (let i = 0; i < 6; i++) await page.keyboard.press('ArrowRight');
  await page.locator('.picturing input').setInputFiles(photo);
  // Typed in the title while it goes up.
  await page.locator('input[name=f_title]').click();
  await page.keyboard.type(' again');
  release();
  await page.locator('.box figure[data-picture]').waitFor();
  await page.unroute('**/admin/types/article/fields/body/picture');
  assert.equal(await page.locator('input[name=f_title]').inputValue(), 'Pier again');
  assert.equal(await page.locator('input[name=f_title]').evaluate((el) => el === document.activeElement), true);
  // After the paragraph, not in it: a card inside a <p> goes at a second Backspace, with nothing said.
  assert.equal(await page.locator('.box > p').first().textContent(), 'The harbour.');
  assert.equal(await page.locator('.box > figure[data-picture]').count(), 1);
});

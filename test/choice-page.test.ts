// The choice kind on the admin's type form: the lines box, the saved rows, bring back, and the refusals with the boxes
// they point at. The rules are in choice.test.ts; these go through the form, as a person with no JavaScript would.

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildApp } from '../src/app.ts';
import { createEntry } from '../src/entries.ts';
import { openStore, type Store } from '../src/store.ts';

const PASSWORD = 'correct horse';
const HOST = 'localhost:3000';
const ORIGIN = `http://${HOST}`;

async function setUp(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'sallimmang-choice-page-'));
  const store: Store = openStore(join(dir, 'data.sqlite'));
  const app = buildApp({ store, password: PASSWORD, wrongGuessDelayMs: 0 });
  await app.ready();
  t.after(async () => {
    await app.close();
    store.close();
    rmSync(dir, { recursive: true, force: true });
  });
  let cookie = '';
  async function send(method: string, url: string, form?: Record<string, string | string[]>) {
    const headers: Record<string, string> = { host: HOST, origin: ORIGIN, cookie };
    let payload: string | undefined;
    if (form) {
      headers['content-type'] = 'application/x-www-form-urlencoded';
      const pairs = Object.entries(form).flatMap(([name, value]) => (Array.isArray(value) ? value.map((v) => [name, v]) : [[name, value]]));
      payload = new URLSearchParams(pairs as [string, string][]).toString();
    }
    return app.inject({ method: method as 'GET', url, headers, payload });
  }
  const login = await app.inject({ method: 'POST', url: '/admin/login', headers: { host: HOST, origin: ORIGIN, 'content-type': 'application/x-www-form-urlencoded' }, payload: `password=${encodeURIComponent(PASSWORD)}` });
  cookie = ((login.headers['set-cookie'] as string | string[]) ?? '').toString().split(';')[0]!;
  return { store, send };
}

// The five courses of a meal, two of them with no key a person can't make from the name.
const COURSES = ['Main dish', 'Soup', 'Bread', '밥', '국'];

test('five courses go in with one save, and the two that need a key come back asking for one', async (t) => {
  const { store, send } = await setUp(t);
  const refused = await send('POST', '/admin/types', { type_label: 'Meal', new_label_0: 'Course', new_kind_0: 'choice', 'choice-lines-new-0': COURSES.join('\n') });
  assert.equal(refused.statusCode, 422);
  assert.match(refused.body, /Not saved yet\. .*can&#39;t be made from &quot;밥&quot;, &quot;국&quot;\./);
  // Each has one filled in, so pressing again is enough.
  assert.match(refused.body, /id="choice-addkey-new-0-3"[^>]*value="choice_1"/);
  assert.match(refused.body, /id="choice-addkey-new-0-4"[^>]*value="choice_2"/);
  // Every typed line is a row now, so the two Korean names have a key box, and the links go there.
  assert.match(refused.body, /<a href="#choice-addkey-new-0-3">Key of &quot;밥&quot;<\/a>/);
  assert.match(refused.body, /<a href="#choice-addkey-new-0-4">Key of &quot;국&quot;<\/a>/);
  assert.match(refused.body, /id="choice-addlabel-new-0-0"[^>]*value="Main dish"/);
  assert.match(refused.body, /value="Soup"/);
  assert.match(refused.body, /:has\(&gt;|:has\(>/); // the one rule that hides a choices block when Kind is not Choice
  assert.equal(store.listTypes().length, 0);

  const keys = ['main_dish', 'soup', 'bread', 'rice', 'soup_guk'];
  const saved = await send('POST', '/admin/types', {
    type_label: 'Meal',
    new_label_0: 'Course',
    new_kind_0: 'choice',
    ...Object.fromEntries(COURSES.flatMap((label, j) => [[`choice-addlabel-new-0-${j}`, label], [`choice-addkey-new-0-${j}`, keys[j]!]])),
  });
  assert.equal(saved.statusCode, 303, saved.body);
  const course = store.getType('meal')?.fields.find((f) => f.key === 'course');
  assert.deepEqual(course?.choices?.map((c) => [c.key, c.label]), [
    ['main_dish', 'Main dish'],
    ['soup', 'Soup'],
    ['bread', 'Bread'],
    ['rice', '밥'],
    ['soup_guk', '국'],
  ]);
});

test('a saved choice field shows its choices, and taking one off that an entry has is refused at its block', async (t) => {
  const { store, send } = await setUp(t);
  store.createType({
    key: 'meal',
    label: 'Meal',
    fields: [
      {
        key: 'course',
        label: 'Course',
        kind: 'choice',
        required: false,
        hidden: false,
        choices: [
          { key: 'soup', label: 'Soup', hidden: false },
          { key: 'bread', label: 'Bread', hidden: false },
        ],
      },
    ],
  });
  assert.ok(createEntry(store, 'meal', { course: 'soup' }).ok);

  const page = await send('GET', '/admin/types/meal');
  assert.equal(page.statusCode, 200);
  assert.match(page.body, /Keys are fixed, because the type already has entries\./);
  assert.match(page.body, /name="choice-keep-course-soup"/);
  assert.match(page.body, /value="Soup"/);

  // Soup is in use: taking it off is refused, and the message links to its Keep box.
  const refused = await send('POST', '/admin/types/meal', {
    version: String(store.getType('meal')!.version),
    type_label: 'Meal',
    keep_course: 'on',
    label_course: 'Course',
    kind_course: 'choice',
    'choice-label-course-soup': 'Soup',
    'choice-keep-course-bread': 'on',
    'choice-label-course-bread': 'Bread',
  });
  assert.equal(refused.statusCode, 422);
  assert.match(refused.body, /1 entry has it\. Pick something else on those entries, then remove it\./);
  assert.match(refused.body, /href="#choice-keep-course-soup"/);
  assert.match(refused.body, /id="choice-keep-course-soup"/);
  assert.equal(store.getType('meal')?.fields[0]?.choices?.filter((c) => !c.hidden).length, 2);
});

test('a cleared name on a choice in use is refused, and the link and the Keep box use its key', async (t) => {
  const { store, send } = await setUp(t);
  store.createType({
    key: 'meal',
    label: 'Meal',
    fields: [
      {
        key: 'course',
        label: 'Course',
        kind: 'choice',
        required: false,
        hidden: false,
        choices: [
          { key: 'soup', label: 'Soup', hidden: false },
          { key: 'bread', label: 'Bread', hidden: false },
        ],
      },
    ],
  });
  assert.ok(createEntry(store, 'meal', { course: 'soup' }).ok);

  // Soup's name is cleared and its Keep is unticked: the refusal names it by its key, and links to the Keep box.
  const refused = await send('POST', '/admin/types/meal', {
    version: String(store.getType('meal')!.version),
    type_label: 'Meal',
    keep_course: 'on',
    label_course: 'Course',
    kind_course: 'choice',
    'choice-label-course-soup': '',
    'choice-keep-course-bread': 'on',
    'choice-label-course-bread': 'Bread',
  });
  assert.equal(refused.statusCode, 422);
  assert.match(refused.body, /href="#choice-keep-course-soup"/);
  assert.match(refused.body, /<a href="#choice-keep-course-soup">Choice &quot;soup&quot; of &quot;Course&quot;<\/a>/);
  assert.match(refused.body, /<label for="choice-keep-course-soup">Keep soup<\/label>/);
});

test('a removed choice comes back with its Bring back line', async (t) => {
  const { store, send } = await setUp(t);
  store.createType({
    key: 'meal',
    label: 'Meal',
    fields: [
      {
        key: 'course',
        label: 'Course',
        kind: 'choice',
        required: false,
        hidden: false,
        choices: [
          { key: 'soup', label: 'Soup', hidden: false },
          { key: 'bread', label: 'Bread', hidden: true },
        ],
      },
    ],
  });
  const page = await send('GET', '/admin/types/meal');
  assert.match(page.body, /Removed: Bread\./);
  assert.match(page.body, /name="choice-back-course-bread"/);

  // Bread back: its box ticked, and Soup kept.
  const back = await send('POST', '/admin/types/meal', {
    version: String(store.getType('meal')!.version),
    type_label: 'Meal',
    keep_course: 'on',
    label_course: 'Course',
    kind_course: 'choice',
    'choice-label-course-soup': 'Soup',
    'choice-keep-course-soup': 'on',
    'choice-back-course-bread': 'on',
    'choice-label-course-bread': 'Bread',
  });
  assert.equal(back.statusCode, 303, back.body);
  assert.deepEqual(
    store.getType('meal')?.fields[0]?.choices?.map((c) => [c.key, c.hidden]),
    [
      ['soup', false],
      ['bread', false],
    ],
  );
});

test('the Kind select carries the class the hiding rule looks for, and the choices are numbered', async (t) => {
  const { store, send } = await setUp(t);
  store.createType({
    key: 'meal',
    label: 'Meal',
    fields: [
      {
        key: 'course',
        label: 'Course',
        kind: 'choice',
        required: false,
        hidden: false,
        choices: [
          { key: 'soup', label: 'Soup', hidden: false },
          { key: 'bread', label: 'Bread', hidden: true },
          { key: 'rice', label: 'Rice', hidden: false },
        ],
      },
    ],
  });
  const page = await send('GET', '/admin/types/meal');
  assert.match(page.body, /<select class="kind" id="kind_course"/);
  assert.match(page.body, /fieldset:has\(&gt; p &gt; select\.kind\)|fieldset:has\(> p > select\.kind\)/);
  assert.match(page.body, /body \{ overflow-wrap: anywhere;/);
  assert.match(page.body, /fieldset:has\(&gt; p &gt; input\[name\^=back_\]:not\(:checked\)\) &gt; :is\(\.choices, \.points-at\) \{ display: none \}|fieldset:has\(> p > input\[name\^=back_\]:not\(:checked\)\) > :is\(\.choices, \.points-at\) \{ display: none \}/);
  assert.match(page.body, /<label for="choice-label-course-soup">Choice 1<\/label>/);
  assert.match(page.body, /<label for="choice-label-course-rice">Choice 2<\/label>/);
});

test('a removed choice field comes back with its choices, so Bring this field back saves', async (t) => {
  const { store, send } = await setUp(t);
  store.createType({
    key: 'meal',
    label: 'Meal',
    fields: [
      {
        key: 'course',
        label: 'Course',
        kind: 'choice',
        required: false,
        hidden: true,
        choices: [{ key: 'soup', label: 'Soup', hidden: false }],
      },
    ],
  });
  const page = await send('GET', '/admin/types/meal');
  assert.match(page.body, /id="choices-course"/);

  const back = await send('POST', '/admin/types/meal', {
    version: String(store.getType('meal')!.version),
    type_label: 'Meal',
    back_course: 'on',
    label_course: 'Course',
    kind_course: 'choice',
    'choice-label-course-soup': 'Soup',
    'choice-keep-course-soup': 'on',
  });
  assert.equal(back.statusCode, 303, back.body);
  const field = store.getType('meal')?.fields[0];
  assert.equal(field?.hidden, false);
  assert.deepEqual(field?.choices?.map((c) => [c.key, c.hidden]), [['soup', false]]);
});

test('Kind back to Text is saved with the lines box ignored, not refused', async (t) => {
  const { store, send } = await setUp(t);
  store.createType({
    key: 'meal',
    label: 'Meal',
    fields: [{ key: 'note', label: 'Note', kind: 'text', required: false, hidden: false }],
  });
  const saved = await send('POST', '/admin/types/meal', {
    version: String(store.getType('meal')!.version),
    type_label: 'Meal',
    keep_note: 'on',
    label_note: 'Note',
    kind_note: 'text',
    'choice-lines-note': 'Soup\nBread',
  });
  assert.equal(saved.statusCode, 303, saved.body);
  assert.equal(store.getType('meal')?.fields[0]?.kind, 'text');
  assert.equal(store.getType('meal')?.fields[0]?.choices, undefined);
});

test('typed rows from a refusal come before the lines box, so the order on the page is kept', async (t) => {
  const { store, send } = await setUp(t);
  const saved = await send('POST', '/admin/types', {
    type_label: 'Meal',
    new_label_0: 'Course',
    new_kind_0: 'choice',
    'choice-addlabel-new-0-0': 'Starter',
    'choice-addkey-new-0-0': '',
    'choice-addlabel-new-0-1': '밥',
    'choice-addkey-new-0-1': 'rice',
    'choice-addlabel-new-0-2': 'Dessert',
    'choice-addkey-new-0-2': '',
    'choice-lines-new-0': 'Coffee',
  });
  assert.equal(saved.statusCode, 303, saved.body);
  const course = store.getType('meal')?.fields.find((f) => f.key === 'course');
  assert.deepEqual(course?.choices?.map((c) => c.label), ['Starter', '밥', 'Dessert', 'Coffee']);
});

test('an entry link in a refusal opens in a new tab, and says so in words', async (t) => {
  const { store, send } = await setUp(t);
  store.createType({
    key: 'meal',
    label: 'Meal',
    fields: [{ key: 'note', label: 'Note', kind: 'text', required: false, hidden: false }],
  });
  assert.ok(createEntry(store, 'meal', {}).ok);
  const refused = await send('POST', '/admin/types/meal', {
    version: String(store.getType('meal')!.version),
    type_label: 'Meal',
    keep_note: 'on',
    label_note: 'Note',
    kind_note: 'text',
    required_note: 'on',
  });
  assert.equal(refused.statusCode, 422);
  assert.match(refused.body, /These entries are in the way \(each opens in a new tab\):/);
  assert.match(refused.body, /<a href="\/admin\/types\/meal\/entries\/[^"]+" target="_blank" rel="noopener">/);
});

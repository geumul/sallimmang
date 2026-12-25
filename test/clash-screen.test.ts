import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildApp } from '../src/app.ts';
import { openStore, type FieldDef, type Store } from '../src/store.ts';

// Both of us changed a box, to different things (#127 clauses 2-9): the screen asks which one to keep. Nothing is saved
// until somebody picks, and a pick counts only for what was saved when the screen showed it.

const PASSWORD = 'correct horse';
const HOST = 'localhost:3000';
const ORIGIN = `http://${HOST}`;
const URL = '/admin/types/recipe/entries/';

const fields: FieldDef[] = [
  { key: 'title', label: 'Title', kind: 'text', required: true, hidden: false },
  { key: 'steps', label: 'Steps', kind: 'long_text', required: false, hidden: false },
  { key: 'cook_time', label: 'Cook time', kind: 'number', required: false, hidden: false },
];

async function setUp(t: TestContext) {
  const store: Store = openStore(join(mkdtempSync(join(tmpdir(), 'sallimmang-clash-')), 'data.sqlite'));
  store.createType({ key: 'recipe', label: 'Recipe', fields });
  const app = buildApp({ store, password: PASSWORD, wrongGuessDelayMs: 0 });
  await app.ready();
  t.after(async () => {
    await app.close();
    store.close();
  });

  let cookie = '';
  const send = (method: 'GET' | 'POST', url: string, form?: Record<string, string | string[]>) => {
    const headers: Record<string, string> = { host: HOST, origin: ORIGIN, cookie };
    let payload: string | undefined;
    if (form) {
      headers['content-type'] = 'application/x-www-form-urlencoded';
      const body = new URLSearchParams();
      for (const [name, value] of Object.entries(form)) for (const one of [value].flat()) body.append(name, one);
      payload = body.toString();
    }
    return app.inject({ method, url, headers, payload });
  };
  const login = await app.inject({
    method: 'POST',
    url: '/admin/login',
    headers: { host: HOST, origin: ORIGIN, 'content-type': 'application/x-www-form-urlencoded' },
    payload: new URLSearchParams({ password: PASSWORD }).toString(),
  });
  const set = login.headers['set-cookie'];
  cookie = ((Array.isArray(set) ? set[0] : set) ?? '').split(';')[0] ?? '';
  return { store, send };
}

type Send = Awaited<ReturnType<typeof setUp>>['send'];

// The form as a browser has it after the last page: version, marks, the screen's own hidden answers, and each box.
async function formOf(send: Send, id: string) {
  const res = await send('GET', `${URL}${id}`);
  assert.equal(res.statusCode, 200);
  return {
    version: /name="version" value="(\d+)"/.exec(res.body)![1]!,
    marks: Object.fromEntries([...res.body.matchAll(/name="m_(\w+)" value="([^"]+)"/g)].map((m) => [`m_${m[1]}`, m[2]!])),
  };
}

// What the screen sent back for each field it asked about: its shown mark.
function shownOf(body: string): Record<string, string> {
  return Object.fromEntries([...body.matchAll(/name="t_(\w+)" value="([^"]+)"/g)].map((m) => [`t_${m[1]}`, m[2]!]));
}

// What the page says about its boxes: the marks they have by now, and which ones hold theirs.
function boxMarksOf(body: string): Record<string, string> {
  return Object.fromEntries([...body.matchAll(/name="([km]_\w+)" value="([^"]+)"/g)].map((m) => [m[1]!, m[2]!]));
}

// A browser's Save: every box as it stands, the marks it was opened on, and any answers on the screen.
function save(form: { version: string; marks: Record<string, string> }, boxes: Record<string, string>, extra: Record<string, string> = {}) {
  return {
    version: form.version,
    ...form.marks,
    f_title: boxes['title'] ?? '',
    f_steps: boxes['steps'] ?? '',
    f_cook_time: boxes['cook_time'] ?? '',
    ...extra,
  };
}

test('both changed a title to different things: the screen asks, and nothing is saved', async (t) => {
  const { store, send } = await setUp(t);
  const { id } = store.createEntry('recipe', { title: 'Monza', cook_time: 5 });
  const form = await formOf(send, id);
  store.updateEntry('recipe', id, 1, { title: 'Daal', cook_time: 5 }, 'admin');

  const res = await send('POST', `${URL}${id}`, save(form, { title: 'Dhal', steps: '', cook_time: '5' }));

  assert.equal(res.statusCode, 422);
  assert.match(res.body, /Not saved\. While you had this open, <a href="#field-0">Title<\/a> was changed by the admin, and you changed it too\./);
  assert.match(res.body, /Which Title should be saved\?/);
  assert.match(res.body, /name="pick_title" value="yours"/);
  assert.match(res.body, /name="pick_title" value="theirs"/);
  assert.doesNotMatch(res.body, /pick_title" value="(yours|theirs)" checked/, 'neither is picked');
  assert.match(res.body, /Theirs: Daal/);
  assert.match(res.body, /value="Dhal"/, 'my box keeps what I typed');
  assert.equal(store.getEntry('recipe', id)!.data['title'], 'Daal');
  assert.equal(store.getEntry('recipe', id)!.version, 2);
});

test('picking mine saves mine over theirs', async (t) => {
  const { store, send } = await setUp(t);
  const { id } = store.createEntry('recipe', { title: 'Monza', cook_time: 5 });
  const form = await formOf(send, id);
  store.updateEntry('recipe', id, 1, { title: 'Daal', cook_time: 5 });
  const shown = shownOf((await send('POST', `${URL}${id}`, save(form, { title: 'Dhal', steps: '', cook_time: '5' }))).body);

  const res = await send('POST', `${URL}${id}`, save(form, { title: 'Dhal', steps: '', cook_time: '5' }, { ...shown, pick_title: 'yours' }));

  assert.equal(res.statusCode, 303);
  assert.equal(store.getEntry('recipe', id)!.data['title'], 'Dhal');
});

test('picking theirs keeps theirs, and my other change is still saved', async (t) => {
  const { store, send } = await setUp(t);
  const { id } = store.createEntry('recipe', { title: 'Monza', cook_time: 5 });
  const form = await formOf(send, id);
  store.updateEntry('recipe', id, 1, { title: 'Daal', cook_time: 5 });
  const boxes = { title: 'Dhal', steps: '', cook_time: '7' };
  const shown = shownOf((await send('POST', `${URL}${id}`, save(form, boxes))).body);

  const res = await send('POST', `${URL}${id}`, save(form, boxes, { ...shown, pick_title: 'theirs' }));

  assert.equal(res.statusCode, 303);
  const kept = store.getEntry('recipe', id)!;
  assert.equal(kept.data['title'], 'Daal');
  assert.equal(kept.data['cook_time'], 7);
});

test('a save with one of the clashes unpicked shows the screen again, and saves nothing', async (t) => {
  const { store, send } = await setUp(t);
  const { id } = store.createEntry('recipe', { title: 'Monza', cook_time: 5, steps: 'Fry' });
  const form = await formOf(send, id);
  store.updateEntry('recipe', id, 1, { title: 'Daal', cook_time: 5, steps: 'Boil' });
  const boxes = { title: 'Dhal', steps: 'Roast', cook_time: '5' };
  const first = await send('POST', `${URL}${id}`, save(form, boxes));
  const shown = shownOf(first.body);
  assert.equal(Object.keys(shown).length, 2, 'both clashes are asked about');

  const res = await send('POST', `${URL}${id}`, save(form, boxes, { ...shown, pick_title: 'yours' }));

  assert.equal(res.statusCode, 422);
  assert.match(res.body, /Steps<\/a> was changed/);
  assert.equal(store.getEntry('recipe', id)!.data['title'], 'Daal', 'the picked one waits for the other');
  assert.equal(store.getEntry('recipe', id)!.version, 2);
});

test('a pick made before they change it again is not used: the screen asks again', async (t) => {
  const { store, send } = await setUp(t);
  const { id } = store.createEntry('recipe', { title: 'Monza', cook_time: 5 });
  const form = await formOf(send, id);
  store.updateEntry('recipe', id, 1, { title: 'Daal', cook_time: 5 });
  const boxes = { title: 'Dhal', steps: '', cook_time: '5' };
  const shown = shownOf((await send('POST', `${URL}${id}`, save(form, boxes))).body);

  store.updateEntry('recipe', id, 2, { title: 'Lentil', cook_time: 5 });
  const res = await send('POST', `${URL}${id}`, save(form, boxes, { ...shown, pick_title: 'yours' }));

  assert.equal(res.statusCode, 422);
  assert.match(res.body, /Theirs: Lentil/);
  assert.equal(store.getEntry('recipe', id)!.data['title'], 'Lentil');
});

test('what only they changed is shown as saved, and says who changed it', async (t) => {
  const { store, send } = await setUp(t);
  const { id } = store.createEntry('recipe', { title: 'Monza', cook_time: 5 });
  const form = await formOf(send, id);
  store.updateEntry('recipe', id, 1, { title: 'Daal', cook_time: 9 }, 'admin');

  const res = await send('POST', `${URL}${id}`, save(form, { title: 'Dhal', steps: '', cook_time: '5' }));

  assert.equal(res.statusCode, 422);
  assert.match(res.body, /name="f_cook_time" type="text" value="9"/, 'the box shows the price as it is saved');
  assert.match(res.body, /Changed by the admin while you had this open\./);
  assert.match(res.body, /aria-describedby="field-2-kept"/, 'the line is tied to its box');
  assert.doesNotMatch(res.body, /pick_cook_time/, 'no question about a price only they changed');
});

test('Update the lists hands the screen back with the picks still on it', async (t) => {
  const { store, send } = await setUp(t);
  const { id } = store.createEntry('recipe', { title: 'Monza', cook_time: 5 });
  const form = await formOf(send, id);
  store.updateEntry('recipe', id, 1, { title: 'Daal', cook_time: 5 });
  const boxes = { title: 'Dhal', steps: '', cook_time: '5' };
  const shown = shownOf((await send('POST', `${URL}${id}`, save(form, boxes))).body);

  const res = await send('POST', `${URL}${id}`, save(form, boxes, { ...shown, pick_title: 'theirs', lists: 'update' }));

  assert.equal(res.statusCode, 200);
  assert.match(res.body, /pick_title" value="theirs" checked/);
  assert.match(res.body, /name="t_title" value="/);
  assert.equal(store.getEntry('recipe', id)!.data['title'], 'Daal');
});

test('a long theirs is read in a box above the answers, and the answer says so', async (t) => {
  const { store, send } = await setUp(t);
  const long = 'Simmer it slowly. '.repeat(8);
  const { id } = store.createEntry('recipe', { title: 'Monza', cook_time: 5, steps: 'Fry' });
  const form = await formOf(send, id);
  store.updateEntry('recipe', id, 1, { title: 'Monza', cook_time: 5, steps: long });

  const res = await send('POST', `${URL}${id}`, save(form, { title: 'Monza', steps: 'Roast', cook_time: '5' }));

  assert.equal(res.statusCode, 422);
  assert.match(res.body, /Theirs: the text above/);
  assert.match(res.body, /readonly[^>]*>\n?Simmer it slowly\./);
});

test('an answered clash stays on the screen with its pick while another is still open', async (t) => {
  const { store, send } = await setUp(t);
  const { id } = store.createEntry('recipe', { title: 'Monza', cook_time: 5, steps: 'Fry' });
  const form = await formOf(send, id);
  store.updateEntry('recipe', id, 1, { title: 'Daal', cook_time: 5, steps: 'Boil' });
  const boxes = { title: 'Dhal', steps: 'Roast', cook_time: '5' };
  const shown = shownOf((await send('POST', `${URL}${id}`, save(form, boxes))).body);

  const res = await send('POST', `${URL}${id}`, save(form, boxes, { ...shown, pick_title: 'yours' }));

  assert.equal(res.statusCode, 422);
  assert.match(res.body, /name="pick_title" value="yours" checked/, 'the answer to Title is still there');
  assert.match(res.body, /name="pick_steps" value="yours"/, 'Steps is still asked about');
  assert.match(res.body, /name="t_title"/);
  assert.doesNotMatch(res.body, /<a href="#field-0">Title<\/a> was/, 'the alert names only what is still open');
});

test('a pick is what counts, even when theirs goes back to what I opened on', async (t) => {
  const { store, send } = await setUp(t);
  const { id } = store.createEntry('recipe', { title: 'Monza', cook_time: 5 });
  const form = await formOf(send, id);
  store.updateEntry('recipe', id, 1, { title: 'Daal', cook_time: 5 });
  const boxes = { title: 'Dhal', steps: '', cook_time: '5' };
  const shown = shownOf((await send('POST', `${URL}${id}`, save(form, boxes))).body);
  const picked = await send('POST', `${URL}${id}`, save(form, boxes, { ...shown, pick_title: 'theirs' }));
  assert.equal(picked.statusCode, 303, 'a pick of theirs is kept, and the other change saved');
  assert.equal(store.getEntry('recipe', id)!.data['title'], 'Daal');

  // Somebody puts it back to what I opened on, after I picked theirs: my typing is not saved without another question.
  store.updateEntry('recipe', id, 2, { title: 'Monza', cook_time: 5 });
  const res = await send('POST', `${URL}${id}`, save(form, { ...boxes, cook_time: '5' }, { ...shown, pick_title: 'theirs' }));

  assert.equal(res.statusCode, 422);
  assert.equal(store.getEntry('recipe', id)!.data['title'], 'Monza');
});

test('what only they changed stays marked as theirs: the line survives a re-show, and the saved page names it', async (t) => {
  const { store, send } = await setUp(t);
  const { id } = store.createEntry('recipe', { title: 'Monza', cook_time: 5 });
  const form = await formOf(send, id);
  store.updateEntry('recipe', id, 1, { title: 'Daal', cook_time: 9 }, 'admin');
  const boxes = { title: 'Dhal', steps: '', cook_time: '5' };
  const first = await send('POST', `${URL}${id}`, save(form, boxes));
  const shown = shownOf(first.body);
  const kept = boxMarksOf(first.body);
  assert.ok(kept['k_cook_time'], 'the price box says what it showed');

  // The box now shows what's saved, so that is what the browser sends back.
  const shownBoxes = { ...boxes, cook_time: '9' };
  const again = await send('POST', `${URL}${id}`, save(form, shownBoxes, { ...shown, ...kept }));
  assert.equal(again.statusCode, 422);
  assert.match(again.body, /Changed by the admin while you had this open\./, 'the line is still there');

  const done = await send('POST', `${URL}${id}`, save(form, shownBoxes, { ...shown, ...kept, pick_title: 'theirs' }));
  assert.equal(done.statusCode, 303);
  assert.match(done.headers['location'] as string, /moved=/, 'the saved page is told what was kept');
  assert.equal(store.getEntry('recipe', id)!.data['cook_time'], 9);
  assert.equal(store.getEntry('recipe', id)!.version, 2);
});

test('three clashes are named in a list, and the screen asks for one pick each', async (t) => {
  const { store, send } = await setUp(t);
  const { id } = store.createEntry('recipe', { title: 'Monza', cook_time: 5, steps: 'Fry' });
  const form = await formOf(send, id);
  store.updateEntry('recipe', id, 1, { title: 'Daal', cook_time: 9, steps: 'Boil' });

  const res = await send('POST', `${URL}${id}`, save(form, { title: 'Dhal', steps: 'Roast', cook_time: '7' }));

  assert.equal(res.statusCode, 422);
  assert.match(res.body, /<a href="#field-0">Title<\/a>, <a href="#field-1">Steps<\/a> and <a href="#field-2">Cook time<\/a> were changed/);
  assert.match(res.body, /Pick one for each\./);
});

// The clash screen puts what only they changed into the box. That box is still theirs on every page after.
async function theirsInMyBox(t: TestContext) {
  const { store, send } = await setUp(t);
  const { id } = store.createEntry('recipe', { title: 'Monza', cook_time: 5 });
  const form = await formOf(send, id);
  store.updateEntry('recipe', id, 1, { title: 'Daal', cook_time: 10 }, 'admin');
  const screen = (await send('POST', `${URL}${id}`, save(form, { title: 'Dhal', steps: '', cook_time: '5' }))).body;
  const hidden = (body: string) => ({ ...shownOf(body), ...boxMarksOf(body) });
  return { store, send, id, form, screen, hidden };
}

test("another refusal in between doesn't forget which box is theirs: the saved page still says it", async (t) => {
  const { send, id, form, screen, hidden } = await theirsInMyBox(t);
  const refused = await send('POST', `${URL}${id}`, save(form, { title: '', steps: '', cook_time: '10' }, { ...hidden(screen), pick_title: 'yours' }));
  assert.equal(refused.statusCode, 422);

  const res = await send('POST', `${URL}${id}`, save(form, { title: 'Dhal', steps: '', cook_time: '10' }, { ...hidden(refused.body), pick_title: 'yours' }));

  assert.equal(res.statusCode, 303);
  const saved = await send('GET', String(res.headers['location']));
  assert.match(saved.body, /Cook time is 10 now/);
});

for (const [when, theirs] of [['on', 20], ['back to what it was', 5]] as const) {
  test(`they move it ${when} after it was shown: kept, and nobody is told I changed it`, async (t) => {
    const { store, send, id, form, screen, hidden } = await theirsInMyBox(t);
    store.updateEntry('recipe', id, 2, { title: 'Daal', cook_time: theirs }, 'admin');

    const res = await send('POST', `${URL}${id}`, save(form, { title: 'Dhal', steps: '', cook_time: '10' }, { ...hidden(screen), pick_title: 'yours' }));

    assert.equal(res.statusCode, 303);
    assert.equal(store.getEntry('recipe', id)!.data['cook_time'], theirs);
    assert.equal(store.getEntry('recipe', id)!.data['title'], 'Dhal');
  });
}

for (const [what, typed] of [['type over', '7'], ['put back', '5']] as const) {
  test(`I ${what} what was shown as theirs: that's my change, and it's saved without asking`, async (t) => {
    const { store, send, id, form, screen, hidden } = await theirsInMyBox(t);
    const boxes = { title: 'Dhal', steps: '', cook_time: typed };
    // Title isn't picked yet, so the page comes back once more.
    const again = await send('POST', `${URL}${id}`, save(form, boxes, hidden(screen)));
    assert.equal(again.statusCode, 422);

    const res = await send('POST', `${URL}${id}`, save(form, boxes, { ...hidden(again.body), pick_title: 'yours' }));

    assert.equal(res.statusCode, 303);
    assert.equal(store.getEntry('recipe', id)!.data['cook_time'], Number(typed));
  });
}

// What the other person changed in a long text is listed above the answers, and only that (#213).
test('a long text clash lists what they changed that mine didn’t, and not what I changed', async (t) => {
  const { store, send } = await setUp(t);
  const steps = Array.from({ length: 12 }, (_, i) => `Step ${i + 1} as it was`);
  const { id } = store.createEntry('recipe', { title: 'Monza', cook_time: 5, steps: steps.join('\n') });
  const form = await formOf(send, id);
  const theirs = steps.map((line, i) => (i === 4 ? 'Step 5 changed by them' : line)).join('\n');
  store.updateEntry('recipe', id, 1, { title: 'Monza', cook_time: 5, steps: theirs }, 'admin');
  const mine = steps.map((line, i) => (i === 9 ? 'Step 10 changed by me' : line)).join('\n');

  const res = await send('POST', `${URL}${id}`, save(form, { title: 'Monza', steps: mine, cook_time: '5' }));

  assert.equal(res.statusCode, 422);
  assert.match(res.body, /<h3>The admin changed 1 line<\/h3>/);
  assert.match(res.body, /Step 5 changed by them/);
  assert.match(res.body, /After “Step 4 as it was”/);
  assert.doesNotMatch(res.body, /<li><p>[^<]*<\/p><p>Step 10 changed by me/, 'my own change is not listed');
  assert.match(res.body, /Which Steps should be saved\?/);
  assert.equal(store.getEntry('recipe', id)!.data['steps'], theirs, 'nothing is saved until somebody picks');
});

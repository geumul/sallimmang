// The form of an entry that's out, on a type with publishing on (#200). The pages are read and sent back as a browser
// would: every box, hidden ones too, and the button that was pressed.

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { updateEntry } from '../src/entries.ts';
import type { Data, Entry } from '../src/store.ts';
import { changeType, createType, type FieldChange } from '../src/types.ts';
import { element } from './markup.ts';
import { world } from './world.ts';

const fields: FieldChange[] = [
  { label: 'Name', kind: 'text', required: true },
  { label: 'Price', kind: 'number', required: false },
  { label: 'Story', kind: 'long_text', required: false },
];

const unquoted = (text: string) =>
  text.replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&quot;', '"').replaceAll('&#39;', "'").replaceAll('&amp;', '&');

// What a browser would send from the page's entry form.
function boxesOf(page: string): Record<string, string> {
  const form = /<form method="post"[^>]*class="sheet"[\s\S]*?<\/form>/.exec(page)![0];
  const sent: Record<string, string> = {};
  for (const [tag] of form.matchAll(/<input[^>]*>/g)) {
    const name = / name="([^"]*)"/.exec(tag)?.[1];
    if (name === undefined || (tag.includes('type="radio"') && !tag.includes(' checked'))) continue;
    sent[name] = unquoted(/ value="([^"]*)"/.exec(tag)?.[1] ?? '');
  }
  for (const [, name, text] of form.matchAll(/<textarea[^>]* name="([^"]*)"[^>]*>\n([\s\S]*?)<\/textarea>/g)) sent[name!] = unquoted(text!);
  return sent;
}

async function shop(t: TestContext) {
  const kit = await world(t);
  const { store, send, add } = kit;
  assert.ok(createType(store, { label: 'Dish', fields, publishing: true }).ok);
  const dal = add('dish', { name: 'Dal', price: 12, story: 'Lentils.' });
  const url = `/admin/types/dish/entries/${dal.id}`;
  const open = async (at = url) => (await send('GET', at)).page;
  // Presses a button on a page: what's typed goes over what the page holds. Comes back with the page it ends on.
  const press = async (page: string, button: 'save' | 'publish', typed: Record<string, string> = {}) => {
    const done = await send('POST', url, { ...boxesOf(page), ...typed, ...(button === 'publish' && { publish: '1' }) });
    return done.status === 303 ? { ...done, page: await open(done.to) } : done;
  };
  const out = () => store.getEntry('dish', dal.id)!.data;
  const waiting = () => store.getWaiting('dish', dal.id)?.data;
  const script = (data: Data) => {
    const now = store.getEntry('dish', dal.id)!;
    assert.ok(updateEntry(store, 'dish', dal.id, now.version, data, { token: 'website', made: '2026-01-01T00:00:00.000Z' }).ok);
  };
  return { ...kit, dal, url, open, press, out, waiting, script };
}

const said = (page: string) => /<div role="(?:status|alert)"[^>]*>\s*<p>([\s\S]*?)<\/p>/.exec(page)?.[1];

test('a price saved and not published waits, with what apps still get under it, and Publish sends it out', async (t) => {
  const { open, press, out, waiting } = await shop(t);
  const first = await open();
  // Enter presses the first button, and that's never the one that publishes.
  assert.ok(first.indexOf('Save, don&#39;t publish</button>') < first.indexOf('>Publish</button>'));
  assert.doesNotMatch(first, element('button', 'Save entry'));
  assert.doesNotMatch(first, /Apps still/);

  const saved = await press(first, 'save', { f_price: '15' });
  assert.equal(said(saved.page), 'Saved, not published.');
  assert.deepEqual([out().price, waiting()], [12, { price: 15 }]);

  const later = await open();
  assert.equal(boxesOf(later).f_price, '15');
  assert.match(later, /Apps still get 12\. Changed by the admin\./);
  assert.match(later, /<input id="field-1"[^>]*aria-describedby="field-1-kept"/);

  const done = await press(later, 'publish');
  assert.equal(said(done.page), 'Published.');
  assert.deepEqual([out().price, waiting()], [15, undefined]);
  assert.doesNotMatch(done.page, /Apps still/);
});

test('Publish with something typed saves and publishes it, and a second press says so again', async (t) => {
  const { open, send, url, store, dal, out, waiting } = await shop(t);
  const form = { ...boxesOf(await open()), f_price: '15', publish: '1' };
  assert.equal((await send('POST', url, form)).to, `${url}?back=published`);
  assert.equal((await send('POST', url, form)).to, `${url}?back=published`);
  assert.deepEqual([out().price, waiting(), store.getEntry('dish', dal.id)!.version], [15, undefined, 2]);
});

test('nothing different from what apps get: nothing to publish, whichever button', async (t) => {
  const { open, press, store, dal } = await shop(t);
  for (const button of ['save', 'publish'] as const) {
    const done = await press(await open(), button);
    assert.equal(said(done.page), 'Nothing to publish. Apps already get what you see.');
  }
  assert.deepEqual([store.getEntry('dish', dal.id)!.version, store.getWaiting('dish', dal.id)], [1, undefined]);
});

test('somebody saved since the page was opened: nothing is written, the page shows theirs, and Publish again sends it', async (t) => {
  const { open, press, out, waiting } = await shop(t);
  const ana = await open();
  await press(await open(), 'save', { f_price: '15' });

  const refused = await press(ana, 'publish', { f_name: 'Tadka dal' });
  assert.equal(refused.status, 422);
  assert.equal(said(refused.page), 'Not published. The admin saved this while you had it open. Look it over and press Publish again.');
  assert.deepEqual([out().name, out().price, waiting()], ['Dal', 12, { price: 15 }]);
  assert.deepEqual([boxesOf(refused.page).f_name, boxesOf(refused.page).f_price], ['Tadka dal', '15']);

  const done = await press(refused.page, 'publish');
  assert.equal(said(done.page), 'Published.');
  assert.deepEqual([out().name, out().price], ['Tadka dal', 15]);
});

// The trap from #206: a page handed back for another reason mustn't forget what it was opened on.
test('a page handed back with something to fix still knows it is out of date', async (t) => {
  const { open, press, out, waiting } = await shop(t);
  const ana = await open();
  await press(await open(), 'save', { f_name: 'Tadka dal' });
  const fix = await press(ana, 'publish', { f_price: 'twelve' });
  assert.equal(said(fix.page), 'Not published: 1 field needs fixing.');
  const again = await press(fix.page, 'publish', { f_price: '14' });
  assert.match(said(again.page)!, /^Not published\. The admin saved this/);
  assert.deepEqual([out().name, out().price, waiting()], ['Dal', 12, { name: 'Tadka dal' }]);
});

// Required boxes can wait empty. Publishing is where they're asked for.
test('publishing what is not fit to publish writes nothing', async (t) => {
  const { open, press, out, waiting } = await shop(t);
  const refused = await press(await open(), 'publish', { f_name: '' });
  assert.equal(said(refused.page), 'Not published: 1 field needs fixing.');
  assert.deepEqual([out().name, waiting()], ['Dal', undefined]);
});

test('a script changed a waiting box: Publish asks which to keep, and saves nothing until it is told', async (t) => {
  for (const pick of ['yours', 'theirs']) {
    await t.test(pick, async (t) => {
      const { open, press, out, waiting, script } = await shop(t);
      await press(await open(), 'save', { f_price: '15' });
      script({ name: 'Dal', price: 13, story: 'Lentils.' });

      const asked = await press(await open(), 'publish', { f_name: 'Tadka dal' });
      assert.equal(said(asked.page), 'Not published. Price was changed since this change was made. Pick which one to keep.');
      assert.match(asked.page, /The waiting one, what's in the box|The waiting one, what&#39;s in the box/);
      assert.match(asked.page, /What apps get: 13/);
      assert.doesNotMatch(asked.page, /name="pick_price" value="\w+" checked/);
      assert.deepEqual([out().name, out().price, waiting()], ['Dal', 13, { price: 15 }]);

      // Unanswered, asked again.
      const again = await press(asked.page, 'publish');
      assert.match(said(again.page)!, /^Not published\. Price/);

      const done = await press(again.page, 'publish', { pick_price: pick });
      assert.equal(said(done.page), 'Published.');
      assert.deepEqual([out().name, out().price, waiting()], ['Tadka dal', pick === 'yours' ? 15 : 13, undefined]);
    });
  }
});

test('two people, one box: the clash screen, and either answer works', async (t) => {
  for (const pick of ['yours', 'theirs']) {
    for (const button of ['save', 'publish'] as const) {
      await t.test(`${pick}, then ${button}`, async (t) => {
        const { open, press, out, waiting } = await shop(t);
        const ana = await open();
        await press(await open(), 'save', { f_price: '15', f_story: 'Red lentils.' });

        const asked = await press(ana, button, { f_price: '14' });
        assert.equal(asked.status, 422);
        assert.match(asked.page, /While you had this open/);
        assert.match(asked.page, /Theirs: 15/);
        // Only they changed the story, so it shows theirs.
        assert.equal(boxesOf(asked.page).f_story, 'Red lentils.');
        assert.deepEqual(waiting(), { price: 15, story: 'Red lentils.' });

        const done = await press(asked.page, button, { pick_price: pick });
        const price = pick === 'yours' ? 14 : 15;
        assert.equal(said(done.page), button === 'save' ? 'Saved, not published.' : 'Published.');
        assert.equal((button === 'save' ? waiting()! : out()).price, price);
        assert.equal(out().price, button === 'save' ? 12 : price);
      });
    }
  }
});

test("somebody else's waiting change is named beside Publish, and tied to it", async (t) => {
  const { open, store, dal, send, url } = await shop(t);
  const form = boxesOf(await open());
  await send('POST', url, { ...form, f_price: '15' });
  // With nobody added, it was whoever is reading.
  assert.doesNotMatch(await open(), /id="also"|aria-describedby="also"/);
  const person = store.addPerson({ name: 'Ana', folded: 'ana', kind: 'editor' })!;
  const waiting = store.getWaiting('dish', dal.id)!;
  store.putWaiting({ ...waiting, was: { price: { ...waiting.was.price!, by: { person: person.id, name: 'Ana' } } } }, false);
  const page = await open();
  assert.match(page, /<p id="also">Publishing also sends out Ana&#39;s change to Price\.<\/p>/);
  assert.match(page, /<button name="publish" value="1" aria-describedby="also">Publish<\/button>/);
});

test('a long text apps still get is closed under its box', async (t) => {
  const { open, press } = await shop(t);
  const story = `Old ${'words '.repeat(30)}`.trim();
  await press(await open(), 'publish', { f_story: story });
  await press(await open(), 'save', { f_story: 'New.' });
  const page = await open();
  assert.match(page, /Apps still get the published text\. Changed by the admin\./);
  assert.match(page, /<\/p><details><summary>Show the Story apps get<\/summary><div class="formatted">Old words/);
});

test('publishing turned off while the page was open: the button that said it would not publish does not', async (t) => {
  const { open, press, out, store, url, send } = await shop(t);
  const page = await open();
  const type = store.getType('dish')!;
  const now = type.fields.map((f) => ({ from: f.key, label: f.label, kind: f.kind, required: f.required }));
  assert.ok(changeType(store, 'dish', { version: type.version, label: type.label, fields: now, publishing: false }).ok);
  const refused = await press(page, 'save', { f_price: '15' });
  assert.equal(refused.status, 422);
  assert.match(said(refused.page)!, /^Not saved\. Publishing was turned off for Dish/);
  assert.equal(out().price, 12);
  assert.equal((await send('POST', url, boxesOf(refused.page))).to, `${url}?saved=1`);
  assert.equal(out().price, 15);
});

test('publishing off: the form has none of this', async (t) => {
  const { add, send } = await shop(t);
  const soup: Entry = add('recipe', { title: 'Soup' });
  const { page } = await send('GET', `/admin/types/recipe/entries/${soup.id}`);
  assert.match(page, element('button', 'Save entry'));
  assert.doesNotMatch(page, /name="w"|name="publish"|Apps still/);
});

test('a box typed back to what it was opened on counts, once it has been asked about or both typed the same', async (t) => {
  const { open, press, out, waiting } = await shop(t);
  const [mine, theirs] = [await open(), await open()];
  await press(theirs, 'save', { f_price: '15', f_name: 'Daal' });
  // Name is the same in both, Price isn't, so that's asked.
  const asked = await press(mine, 'save', { f_price: '20', f_name: 'Daal' });
  assert.equal(asked.status, 422);
  assert.match(asked.page, element('legend', 'Which Price should be saved?'));
  // Without an answer it's asked again, and nothing goes out.
  const again = await press(asked.page, 'publish', { f_price: '12' });
  assert.equal(again.status, 422);
  assert.deepEqual(out(), { name: 'Dal', price: 12, story: 'Lentils.' });

  const done = await press(asked.page, 'save', { f_price: '12', pick_price: 'yours', f_name: 'Dal' });
  assert.equal(done.status, 303);
  assert.deepEqual([boxesOf(done.page).f_price, boxesOf(done.page).f_name], ['12', 'Dal']);
  assert.equal(waiting(), undefined);
});

test('a number written another way is not a change, so the page that comes back shows what is saved', async (t) => {
  const { open, press } = await shop(t);
  const [mine, theirs] = [await open(), await open()];
  await press(theirs, 'save', { f_price: '15' });
  const back = await press(mine, 'publish', { f_price: '12.0', f_name: 'Daal' });
  assert.equal(back.status, 422);
  assert.deepEqual([boxesOf(back.page).f_price, boxesOf(back.page).f_name], ['15', 'Daal']);
});

// Over 200 to pick from there's no dropdown with every name in it (#277).
test('what apps get of a reference is said by name, also where there are too many for a dropdown', async (t) => {
  const { store, send, add } = await shop(t);
  assert.ok(createType(store, { label: 'Cook', fields: [{ label: 'Name', kind: 'text', required: true }] }).ok);
  const menu: FieldChange[] = [{ label: 'Name', kind: 'text', required: true }, { label: 'Chef', kind: 'reference', required: false, target: 'cook' }];
  assert.ok(createType(store, { label: 'Menu', fields: menu, publishing: true }).ok);
  const [ana, ben] = store.transaction(() => Array.from({ length: 250 }, (_, i) => add('cook', { name: i === 0 ? 'Ana' : i === 1 ? 'Ben' : `Cook ${i}` })));
  const url = `/admin/types/menu/entries/${add('menu', { name: 'Lunch', chef: ana!.id }).id}`;
  const open = async () => (await send('GET', url)).page;

  assert.equal((await send('POST', url, { ...boxesOf(await open()), f_chef: ben!.id })).status, 303);
  assert.match(await open(), /Apps still get Ana\. Changed by the admin\./);
});

const words = (page: string) => unquoted(page.replace(/<[^>]+>/g, ''));

test('apps get something else than when a box began to wait: the line says who changed it, and that Publish will ask', async (t) => {
  const { open, press, script } = await shop(t);
  await press(await open(), 'save', { f_price: '15', f_story: 'Red lentils.' });

  script({ price: 13 });
  // Saving another box afterwards doesn't take the credit.
  script({ name: 'Daal' });
  const page = words(await open());
  assert.match(page, /Apps now get 13\. The token website changed that on \d+ \w+ \d{4}, \d\d:\d\d UTC, after the admin's change here was started\. Publish will ask which one to keep\./);
  assert.match(page, /Apps still get Lentils\. Changed by the admin\./);

  script({ story: 'Yellow\nlentils.' });
  assert.match(words(await open()), /The token website changed the published text on [^.]+, after the admin's change here was started\. Publish will ask/);

  script({ story: null, price: 12 });
  const after = words(await open());
  assert.match(after, /Apps now get nothing here\. The token website changed that on /);
  // Back to what it was when the change began: nothing to ask about.
  assert.match(after, /Apps still get 12\. Changed by the admin\./);

  // Publish asks, so the line doesn't say it will.
  const asked = words((await press(await open(), 'publish')).page);
  assert.match(asked, /after the admin's change here was started\./);
  assert.doesNotMatch(asked, /Publish will ask/);
});

test('apps get what is waiting by another way: nothing to ask, and the line stays as it was', async (t) => {
  const { open, press, script } = await shop(t);
  await press(await open(), 'save', { f_price: '15' });
  script({ price: 15 });
  assert.match(words(await open()), /Apps still get 15\. Changed by the admin\./);
});

test('the save that changed it is not kept any more: the line names nobody', async (t) => {
  const { open, press, script } = await shop(t);
  await press(await open(), 'save', { f_price: '15' });
  script({ price: 13 });
  for (let i = 0; i < 25; i++) script({ name: `Dal ${i}` });
  assert.match(words(await open()), /Apps now get 13\. That changed after the admin's change here was started\. Publish will ask/);
});

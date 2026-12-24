// What can be set on a field (src/field-settings.ts, #241). The first test goes through the list, so a new setting is asked the
// same: through the form, into the file and back, off again, and refused under a file version that's too old for it.

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { SETTINGS, settingsOf } from '../src/field-settings.ts';
import { loadTypes, readTypeFile, writeTypeFile } from '../src/type-file.ts';
import { createType, turnFormatted } from '../src/types.ts';
import { world } from './world.ts';

const TYPE = '/admin/types/recipe';

async function setup(t: TestContext) {
  const here = await world(t);
  // The type's page as it is, with these boxes on top. A box that's undefined isn't sent, as an unticked one.
  const save = async (boxes: Record<string, string | undefined>) => {
    const type = here.store.getType('recipe')!;
    const form: Record<string, string> = { version: String(type.version), type_label: type.label };
    for (const field of type.fields) {
      Object.assign(form, { [`keep_${field.key}`]: 'on', [`label_${field.key}`]: field.label, [`target_${field.key}`]: field.target ?? '' });
      if (field.required) form[`required_${field.key}`] = 'on';
      for (const choice of field.choices ?? []) form[`choice-keep-${field.key}-${choice.key}`] = 'on';
      for (const { name } of SETTINGS) if (field[name]) form[`${name}_${field.key}`] = field[name] === true ? 'on' : String(field[name]);
    }
    for (const [name, value] of Object.entries(boxes)) {
      if (value === undefined) delete form[name];
      else form[name] = value;
    }
    return here.send('POST', TYPE, form);
  };
  const field = (key: string) => here.store.getType('recipe')!.fields.find((one) => one.key === key)!;
  return { ...here, save, field };
}

for (const setting of SETTINGS) {
  const { name } = setting;
  test(`"${setting.box.part}" is set on the type form, goes along in a file, and comes off again`, async (t) => {
    const { store, save, field } = await setup(t);
    const before = writeTypeFile(store.listTypes());
    const value = setting.takes === 'tick' ? true : 'As it says on the menu';
    const set = await save({ [`${name}_title`]: value === true ? 'on' : value });
    assert.equal(set.status, 303, set.page);
    assert.deepEqual(settingsOf(field('title')), { [name]: value });

    const saved = writeTypeFile(store.listTypes());
    const written = JSON.parse(saved) as { sallimmang: number };
    assert.ok(written.sallimmang >= setting.fileVersion);
    const tooOld = readTypeFile(JSON.stringify({ ...written, sallimmang: setting.fileVersion - 1 }));
    assert.ok(!tooOld.ok);
    assert.ok(tooOld.message.includes(setting.words.has), tooOld.message);

    // The same file again changes nothing, the one from before turns it off, and this one turns it on. Each says so.
    const load = (text: string) => {
      const file = readTypeFile(text);
      assert.ok(file.ok, file.ok ? '' : file.message);
      const loaded = loadTypes(store, file.types, Object.fromEntries(store.listTypes().map((type) => [type.key, type.version])));
      assert.ok(loaded.ok, JSON.stringify(loaded));
      const recipe = loaded.types.find((type) => type.key === 'recipe')!;
      return { what: recipe.what, says: recipe.changes.map((change) => change.message) };
    };
    assert.equal(load(saved).what, 'same');
    const off = load(before);
    assert.equal(off.what, 'changed');
    assert.equal(off.says.length, 1);
    assert.deepEqual(settingsOf(field('title')), {});
    const on = load(saved);
    assert.equal(on.says.length, 1);
    assert.notDeepEqual(on.says, off.says);
    assert.deepEqual(settingsOf(field('title')), { [name]: value });

    assert.equal((await save({ [`${name}_title`]: setting.takes === 'tick' ? undefined : ' ' })).status, 303);
    assert.deepEqual(settingsOf(field('title')), {});
  });
}

test('a note is under the label of its field, and the box is tied to it, whatever the kind', async (t) => {
  const { send, save } = await setup(t);
  const kinds = ['text', 'long_text', 'rich_text', 'number', 'yes_no', 'date', 'date_time', 'picture'];
  const form: Record<string, string> = {};
  kinds.forEach((kind, i) => Object.assign(form, { [`new_label_${i}`]: `A ${kind}`, [`new_kind_${i}`]: kind, [`new_note_${i}`]: `About <b>${kind}</b>` }));
  assert.equal((await save({ ...form, note_course: 'About course', note_cook: 'About cook' })).status, 303);
  const { page } = await send('GET', `${TYPE}/entries/new`).then((res) => (res.to === '' ? res : send('GET', res.to)));
  for (const what of [...kinds.map((kind) => `&lt;b&gt;${kind}&lt;/b&gt;`), 'course', 'cook']) {
    const id = new RegExp(`<span id="(field-\\d+-note)" class="quiet">About ${what}</span>`).exec(page)?.[1];
    assert.ok(id !== undefined, what);
    assert.match(page, new RegExp(`<(input|select|textarea)[^>]* id="${id.replace('-note', '')}"[^>]* aria-describedby="[^"]*\\b${id}\\b`), what);
  }
});

test('a note is one line and has an end, and the refusal links to its box', async (t) => {
  const { save, field, send } = await setup(t);
  const long = await save({ note_title: 'a'.repeat(301) });
  assert.equal(long.status, 422);
  assert.match(long.page, /The note for &quot;Title&quot; can be 300 letters at most\. This one is 301\. Make it shorter\./);
  assert.match(long.page, /<a href="#note_title">Note of &quot;Title&quot;<\/a>/);
  assert.match(long.page, /<details class="more" open>\n<summary>More settings<\/summary>[^]*?<textarea id="note_title"[^>]* aria-invalid="true"/);
  assert.equal((await save({ note_title: ' Say  it\tshort ' })).status, 303);
  assert.equal(field('title').note, 'Say it short');
  assert.match((await send('GET', TYPE)).page, /id="note_title"[^>]*>Say it short</);
});

test('ticking "No two the same" over doubles links to the tick, and opens only that field', async (t) => {
  const { save, add } = await setup(t);
  for (const title of ['Dal', 'Dal ']) add('recipe', { title });
  const { status, page } = await save({ unique_title: 'on' });
  assert.equal(status, 422);
  assert.match(page, /<a href="#unique_title">No two the same of &quot;Title&quot;<\/a>/);
  assert.match(page, /id="unique_title"[^>]* checked[^>]* aria-invalid="true"/);
  assert.equal(page.match(/<details class="field" open>/g)?.length, 1);
});

test('a kind that can\'t be "No two the same" drops the tick, and a note stays', async (t) => {
  const { save, field, send, add } = await setup(t);
  assert.equal((await save({ unique_note: 'on', note_note: 'Kept' })).status, 303);
  assert.match((await send('GET', TYPE)).page, /Text<span class="if-ticked">, no two the same<\/span>/);
  // The box is hidden once Kind says Number, and still sent.
  assert.equal((await save({ kind_note: 'number' })).status, 303);
  assert.deepEqual(settingsOf(field('note')), { note: 'Kept' });
  // With the kind fixed, the page has no box for it.
  add('recipe', { title: 'Dal' });
  const { page } = await send('GET', TYPE);
  assert.match(page, /id="unique_title"/);
  assert.doesNotMatch(page, /id="unique_(note|course|cook)"/);
});

test('an example is the placeholder of a text box, read once', async (t) => {
  const { save, field, send } = await setup(t);
  assert.equal((await save({ example_title: ' Dal, lentils or beans ' })).status, 303);
  assert.equal(field('title').example, 'Dal, lentils or beans');
  const { page } = await send('GET', `${TYPE}/entries/new`).then((res) => (res.to === '' ? res : send('GET', res.to)));
  const tag = /<input id="(field-\d+)" name="f_title"[^>]*>/.exec(page)?.[0];
  assert.ok(tag !== undefined, page);
  assert.match(tag, / placeholder="Example: Dal, lentils or beans"/);
  assert.doesNotMatch(tag, /-example/);
  assert.doesNotMatch(page, /class="hush">Example:/);
  // Nothing but the line break between the label and its box: this once printed a function's own code there, on every text box.
  assert.match(page, /<\/label><br><input id="field-\d+" name="f_title"/);

  const long = await save({ example_title: 'a'.repeat(201) });
  assert.equal(long.status, 422);
  assert.match(long.page, /The example for &quot;Title&quot; can be 200 letters at most\. This one is 201\. Make it shorter\./);

  // A number has no box for it, so the one that's still sent is dropped, as "No two the same" is (see changesOf).
  assert.equal((await save({ kind_title: 'number', example_title: 'Dal' })).status, 303);
  assert.equal(field('title').example, undefined);
});

test('long text turned into formatted text keeps only what formatted text can have, and its file still loads', async (t) => {
  const { store } = await world(t);
  const body = { label: 'Body', kind: 'long_text', required: false, note: 'Kept', example: 'It was raining' };
  assert.ok(createType(store, { label: 'Story', fields: [{ label: 'Title', kind: 'text', required: false }, body] }).ok);
  const turned = turnFormatted(store, 'story', 'body', store.getType('story')!.version);
  assert.ok(turned.ok);
  assert.deepEqual(settingsOf(turned.type.fields[1]!), { note: 'Kept' });
  const file = readTypeFile(writeTypeFile([turned.type]));
  assert.ok(file.ok);
  const loaded = loadTypes((await world(t)).store, file.types, { story: 0 });
  assert.ok(loaded.ok, JSON.stringify(loaded));
});

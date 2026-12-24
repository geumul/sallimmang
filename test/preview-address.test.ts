// The address of a type's preview page (#248): what an owner types, what the rules keep, and the link an entry's form shows.

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { previewAddressProblem, previewLinkOf } from '../src/preview.ts';
import type { Store } from '../src/store.ts';
import { changeType, createType } from '../src/types.ts';
import { world } from './world.ts';

const ADDRESS = 'https://preview.example.com/preview?id={id}';

test('a preview address has {id} once, and is a web address', () => {
  assert.equal(previewAddressProblem(''), undefined, 'empty takes the address away');
  assert.equal(previewAddressProblem(`  ${ADDRESS}  `), undefined);
  assert.equal(previewAddressProblem('http://127.0.0.1:4000/preview?id={id}'), undefined);
  assert.match(previewAddressProblem('https://preview.example.com/preview') ?? '', /needs \{id\} once/);
  assert.match(previewAddressProblem('https://x.example/{id}/{id}') ?? '', /needs \{id\} once/);
  assert.match(previewAddressProblem('preview.example.com/?id={id}') ?? '', /isn't a web address/);
  assert.match(previewAddressProblem('ftp://example.com/?id={id}') ?? '', /has to start with https:\/\/ \(or http:\/\/ on this computer\)/);
  // `new URL` forgives one slash, and on an https admin that link goes to the admin itself.
  assert.match(previewAddressProblem('https:/x.example/{id}') ?? '', /isn't a web address/);
});

test('a preview address is at most 2048 letters, counted as the database counts them', () => {
  const fits = `https://x.example/${'a'.repeat(2048 - 'https://x.example/{id}'.length)}{id}`;
  assert.equal([...fits].length, 2048);
  assert.equal(previewAddressProblem(fits), undefined);
  assert.match(previewAddressProblem(`${fits}a`) ?? '', /over 2048 letters/);
  // Letters, not bytes: 2048 of a letter that takes two bytes in UTF-8 still fits.
  const accented = `https://x.example/${'é'.repeat(2048 - 'https://x.example/{id}'.length)}{id}`;
  assert.equal(previewAddressProblem(accented), undefined);
});

test('the link for an entry puts its id in the address', () => {
  assert.equal(
    previewLinkOf(ADDRESS, '6f1c9a2e-0000-4000-8000-000000000001'),
    'https://preview.example.com/preview?id=6f1c9a2e-0000-4000-8000-000000000001',
  );
});

// A publishing type with one field, and the rules to change only its address.
async function dish(t: TestContext) {
  const kit = await world(t);
  assert.ok(createType(kit.store, { label: 'Dish', key: 'dish', publishing: true, fields: [{ label: 'Name', kind: 'text', required: true }] }).ok);
  return kit;
}

function setAddress(store: Store, previewAddress?: string) {
  const type = store.getType('dish')!;
  const fields = type.fields.map((f) => ({ from: f.key, label: f.label, kind: f.kind, required: f.required }));
  return changeType(store, 'dish', { version: type.version, label: type.label, fields, publishing: true, previewAddress });
}

test('the rules keep the address unless one is given, and blank takes it away', async (t) => {
  const { store } = await dish(t);
  assert.equal(store.getType('dish')!.previewAddress, undefined);

  assert.ok(setAddress(store, ADDRESS).ok);
  assert.equal(store.getType('dish')!.previewAddress, ADDRESS);

  // A type file, or any change that doesn't say, leaves it as it is.
  assert.ok(setAddress(store).ok);
  assert.equal(store.getType('dish')!.previewAddress, ADDRESS);

  const refused = setAddress(store, 'preview.example.com');
  assert.equal(refused.ok, false);
  assert.equal(store.getType('dish')!.previewAddress, ADDRESS, 'a refused address is not kept');

  assert.ok(setAddress(store, '  ').ok);
  assert.equal(store.getType('dish')!.previewAddress, undefined, 'blank takes it away');
});

test('an entry form links to its preview, and says so before it is saved', async (t) => {
  const { store, send, add } = await dish(t);
  assert.ok(setAddress(store, ADDRESS).ok);

  const saved = add('dish', { name: 'Dal' });
  const page = (await send('GET', `/admin/types/dish/entries/${saved.id}`)).page;
  assert.ok(page.includes(`href="https://preview.example.com/preview?id=${saved.id}"`), 'the link has the id');
  assert.match(page, /target="_blank" rel="noopener"/);

  // A new entry's page goes on to its own address, with the id it'll get.
  const start = await send('GET', '/admin/types/dish/entries/new');
  const fresh = (await send('GET', start.to || '/admin/types/dish/entries/new')).page;
  assert.ok(fresh.includes("You can preview it once it's saved."));
  assert.ok(!fresh.includes('preview.example.com'), 'no link before there is an id to put in it');
});

test('no preview line without an address, or on a type without publishing', async (t) => {
  const { store, send, add } = await dish(t);
  const saved = add('dish', { name: 'Dal' });
  const page = (await send('GET', `/admin/types/dish/entries/${saved.id}`)).page;
  assert.ok(!page.includes('Preview what'), 'no address, no link');
  assert.ok(!page.includes("once it's saved"));

  assert.ok(setAddress(store, ADDRESS).ok);
  const recipe = add('recipe', { title: 'Soup' });
  const recipePage = (await send('GET', `/admin/types/recipe/entries/${recipe.id}`)).page;
  assert.ok(!recipePage.includes('Preview what'), 'a type without publishing has no link');
});

test('the type page has the address box with what is set in it', async (t) => {
  const { store, send } = await dish(t);
  assert.ok(setAddress(store, ADDRESS).ok);
  const page = (await send('GET', '/admin/types/dish')).page;
  assert.ok(page.includes('name="preview_address"'));
  assert.ok(page.includes(`value="${ADDRESS}"`), 'the address as it is');
  assert.ok(page.includes("Anyone who can open the page sees what isn't published, so have it ask for a login."));
});

test('the line that says it was saved and not published has the preview link in it', async (t) => {
  const { store, send, add } = await dish(t);
  assert.ok(setAddress(store, ADDRESS).ok);
  const saved = add('dish', { name: 'Dal' });
  const page = (await send('GET', `/admin/types/dish/entries/${saved.id}?back=unpublished`)).page;
  const status = /<div role="status"[\s\S]*?<\/div>/.exec(page)![0];
  assert.match(status, /Saved, not published\./);
  assert.ok(status.includes(`href="https://preview.example.com/preview?id=${saved.id}"`));
});

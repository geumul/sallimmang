// The pages for moving what uses one entry to another (#278): pick, look, press, and what the entry's page says after.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { world } from './world.ts';

const PERSON = '/admin/types/person/entries';
const RECIPES = '/admin/types/recipe/entries';

test('the entry says it can move what uses it, only with another to move to', async (t) => {
  const { add, send } = await world(t);
  const kim = add('person', { name: 'Kim Lee' });
  add('recipe', { title: 'Soup', cook: kim.id });
  const alone = await send('GET', `${PERSON}/${kim.id}`);
  assert.doesNotMatch(alone.page, /Move them to another Person/);
  add('person', { name: 'Ana' });
  const page = await send('GET', `${PERSON}/${kim.id}`);
  assert.match(page.page, /Move them to another Person/);
  assert.match(page.page, new RegExp(`href="${PERSON}/${kim.id}/move"`));
});

test('the pick page offers only the others, and says what uses this one', async (t) => {
  const { add, send } = await world(t);
  const kim = add('person', { name: 'Kim Lee' });
  const ana = add('person', { name: 'Ana' });
  add('recipe', { title: 'Soup', cook: kim.id });
  const res = await send('GET', `${PERSON}/${kim.id}/move`);
  assert.equal(res.status, 200);
  assert.match(res.page, /What uses Kim Lee/);
  assert.match(res.page, new RegExp(`<option value="${ana.id}"`));
  assert.doesNotMatch(res.page, new RegExp(`<option value="${kim.id}"`));
});

test('moving: the look page, then the press, then the old entry says what moved and that nothing uses it', async (t) => {
  const { add, send, store } = await world(t);
  const kim = add('person', { name: 'Kim Lee' });
  const ana = add('person', { name: 'Ana' });
  const soup = add('recipe', { title: 'Soup', cook: kim.id });
  add('recipe', { title: 'Bread', cook: kim.id });
  const look = await send('POST', `${PERSON}/${kim.id}/move`, { to: ana.id });
  assert.equal(look.status, 200);
  assert.match(look.page, /<h1>Move 2 entries\?<\/h1>/);
  assert.match(look.page, /There's no one press to move them back/);
  assert.match(look.page, /<input type="hidden" name="count" value="2">/);
  const press = await send('POST', `${PERSON}/${kim.id}/move/yes`, { to: ana.id, count: '2' });
  assert.equal(press.status, 303);
  assert.equal(press.to, `${PERSON}/${kim.id}?moved=2&to=${ana.id}`);
  const after = await send('GET', press.to);
  assert.match(after.page, /2 entries moved to Ana\./);
  assert.match(after.page, /Nothing uses this one now\./);
  assert.equal(store.getEntry('recipe', soup.id)!.data.cook, ana.id);
});

test('a press after the number changed moves nothing and asks again', async (t) => {
  const { add, send, store } = await world(t);
  const kim = add('person', { name: 'Kim Lee' });
  const ana = add('person', { name: 'Ana' });
  const soup = add('recipe', { title: 'Soup', cook: kim.id });
  const res = await send('POST', `${PERSON}/${kim.id}/move/yes`, { to: ana.id, count: '5' });
  assert.equal(res.status, 422);
  assert.match(res.page, /1 entry now, not 5\. Press again to move them\./);
  assert.equal(store.getEntry('recipe', soup.id)!.data.cook, kim.id);
});

test('pressed twice, the second time says nothing uses it any more', async (t) => {
  const { add, send } = await world(t);
  const kim = add('person', { name: 'Kim Lee' });
  const ana = add('person', { name: 'Ana' });
  add('recipe', { title: 'Soup', cook: kim.id });
  const first = await send('POST', `${PERSON}/${kim.id}/move/yes`, { to: ana.id, count: '1' });
  assert.equal(first.status, 303);
  const second = await send('POST', `${PERSON}/${kim.id}/move/yes`, { to: ana.id, count: '1' });
  assert.equal(second.status, 303);
  const page = await send('GET', second.to);
  assert.match(page.page, /Nothing moved\. Nothing uses this one now\./);
});

test('the same one picked, or one that isn\'t published, is refused on the pick page', async (t) => {
  const { add, send } = await world(t);
  const kim = add('person', { name: 'Kim Lee' });
  add('recipe', { title: 'Soup', cook: kim.id });
  const same = await send('POST', `${PERSON}/${kim.id}/move`, { to: kim.id });
  assert.equal(same.status, 422);
  assert.match(same.page, /Pick another Person from the list/);
  const none = await send('POST', `${PERSON}/${kim.id}/move`, { to: '00000000-0000-4000-8000-000000000000' });
  assert.equal(none.status, 422);
});

test('a delete that a person is refused says where to move what points at it', async (t) => {
  const { add, send } = await world(t);
  const kim = add('person', { name: 'Kim Lee' });
  add('person', { name: 'Ana' });
  add('recipe', { title: 'Soup', cook: kim.id });
  const refused = await send('POST', `${PERSON}/${kim.id}/delete`, { version: String(kim.version) });
  assert.equal(refused.status, 422);
  assert.match(refused.page, /Move them to another Person/);
  assert.match(refused.page, new RegExp(`href="${PERSON}/${kim.id}/move"`));
});

test('with more published than a dropdown holds, the pick page finds by name, and offers only what it finds', async (t) => {
  const { add, send } = await world(t);
  const kim = add('person', { name: 'Kim Lee' });
  const ana = add('person', { name: 'Ana Ruiz' });
  for (let i = 0; i < 200; i++) add('person', { name: `Writer ${i}` });
  add('recipe', { title: 'Soup', cook: kim.id });
  const asked = await send('GET', `${PERSON}/${kim.id}/move`);
  assert.equal(asked.status, 200);
  assert.match(asked.page, /Type part of the name, then press Find\./);
  assert.doesNotMatch(asked.page, /<option value=/);
  const found = await send('GET', `${PERSON}/${kim.id}/move?find=Ana`);
  assert.match(found.page, new RegExp(`<option value="${ana.id}"`));
  assert.doesNotMatch(found.page, new RegExp(`<option value="${kim.id}"`));
  const none = await send('GET', `${PERSON}/${kim.id}/move?find=zzzz`);
  assert.match(none.page, /No other Person that's published is called “zzzz”/);
});

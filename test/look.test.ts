// The top of every page (#239): which part somebody is in, and the icon in the tab.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { RECIPES, world } from './world.ts';

test('the header says which part of the admin a page is in', async (t) => {
  const { send } = await world(t);
  const current = async (at: string) =>
    [...(await send('GET', at)).page.matchAll(/<a href="([^"]+)" aria-current="(\w+)">/g)].map(([, to, is]) => [to, is]);
  assert.deepEqual(await current('/admin'), [['/admin', 'page']]);
  assert.deepEqual(await current(RECIPES), [['/admin', 'true']]);
  assert.deepEqual(await current('/admin/setup'), [['/admin/setup', 'page']]);
  // People and Tokens live under Setup (#240), so the header has no link to them.
  assert.deepEqual(await current('/admin/tokens'), [['/admin/setup', 'true']]);
  assert.deepEqual(await current('/admin/people'), [['/admin/setup', 'true']]);
  assert.deepEqual(await current('/admin/nothing'), []);
});

test("the tab's icon is there for somebody who isn't logged in", async (t) => {
  const { app } = await world(t);
  const icon = await app.inject({ method: 'GET', url: '/admin/icon.svg' });
  assert.equal(icon.statusCode, 200);
  assert.match(String(icon.headers['content-type']), /^image\/svg\+xml/);
});

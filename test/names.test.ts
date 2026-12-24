// The box a name is typed in, where there's a lot to pick from (#238). The page and what it asks for. What happens in the box
// is walked in test/browser.

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { matchesLine } from '../src/names.ts';
import { addWaiting } from '../src/publishing.ts';
import { createType } from '../src/types.ts';
import { RECIPES, world } from './world.ts';

async function cooks(t: TestContext, people: number) {
  const made = await world(t);
  const entries = made.store.transaction(() => Array.from({ length: people }, (_, i) => made.add('person', { name: `Cook ${i + 1}` })));
  const ask = async (query: string) => {
    const res = await made.send('GET', `/admin/types/person/names?${query}`);
    assert.equal(res.status, 200, res.page);
    const { found, more } = JSON.parse(res.page) as { found: { id: string; name: string }[]; more: boolean };
    return { found, names: found.map((one) => one.name), more };
  };
  return { ...made, entries, ask };
}

const NEW = `${RECIPES}/new?id=5f0c6a1e-0000-4000-8000-000000000000`;

test('20 to pick from are a dropdown as it was, and 21 get the box, with the dropdown left for without the script', async (t) => {
  const { add, send } = await cooks(t, 20);
  const small = await send('GET', NEW);
  assert.doesNotMatch(small.page, /data-names|names\.js/);
  // Every entry form runs the script that asks before it's left (#308), so the page has a policy for scripts; the names' box is what's missing.
  assert.match(String(small.headers['content-security-policy']), /script-src 'self'/);

  add('person', { name: 'One more' });
  const big = await send('GET', NEW);
  assert.match(big.page, /<span data-names="\/admin\/types\/person\/names\?" data-key="cook" data-label="Cook" data-target="Person"><input type="text" name="p_cook" hidden><input type="text" name="pn_cook" hidden><select id="field-3" name="f_cook">/);
  assert.match(big.page, /<script type="module" src="\/admin\/script\/\w+\/names\.js"><\/script>/);
  assert.match(String(big.headers['content-security-policy']), /script-src 'self'; connect-src 'self'/);
});

test('it asks for matches and gets 8 at most, the one called exactly that first', async (t) => {
  const { ask, entries, add } = await cooks(t, 30);
  const newest = await ask('q=');
  assert.deepEqual([newest.names, newest.more], [Array.from({ length: 8 }, (_, i) => `Cook ${30 - i}`), true]);
  const two = await ask('q=cook%202');
  assert.deepEqual([two.names[0], two.names.length, two.more], ['Cook 2', 8, true]);
  assert.equal(two.found[0]!.id, entries[1]!.id);
  assert.deepEqual(await ask('q=cook%2030'), { found: [{ id: entries[29]!.id, name: 'Cook 30' }], names: ['Cook 30'], more: false });
  assert.deepEqual((await ask('q=nobody')).names, []);
  // Two with one name are told apart as in a dropdown.
  add('person', { name: 'Cook 30' });
  const twins = (await ask('q=cook%2030')).names;
  assert.equal(new Set(twins).size, 2, twins.join());
});

test('asking is the form’s own: logged out it gets no names, and there is no such type to ask about', async (t) => {
  const { app, send } = await cooks(t, 30);
  const out = await app.inject({ method: 'GET', url: '/admin/types/person/names?q=cook', headers: { host: 'localhost:3000' } });
  assert.notEqual(out.statusCode, 200);
  assert.doesNotMatch(out.body, /Cook/);
  assert.equal((await send('GET', '/admin/types/nothing/names?q=a')).status, 404);
});

test('one that is not published is offered only to a form that can point at it', async (t) => {
  const { store, send } = await cooks(t, 1);
  assert.ok(createType(store, { label: 'Dish', fields: [{ label: 'Name', kind: 'text', required: false }], publishing: true }).ok);
  const waiting = addWaiting(store, 'dish', { name: 'Dal' });
  assert.ok(waiting.ok, JSON.stringify(waiting));
  const names = async (query: string) => (JSON.parse((await send('GET', `/admin/types/dish/names?${query}`)).page) as { found: { name: string }[] }).found.map((one) => one.name);
  assert.deepEqual(await names('q=dal'), []);
  assert.deepEqual(await names('new=1&q=dal'), ['Dal (not published)']);
  assert.deepEqual(await names('new=1&q='), ['Dal (not published)']);
});

test('the page Find made is left as Find made it: that is the way when asking does not work', async (t) => {
  const { send, add } = await cooks(t, 201);
  const soup = add('recipe', { title: 'Soup' });
  const before = (await send('GET', `${RECIPES}/${soup.id}`)).page;
  assert.match(before, /<div data-names="\/admin\/types\/person\/names\?"/);
  const found = await send('POST', `${RECIPES}/${soup.id}`, { version: '1', f_title: 'Soup', f_note: '', f_course: '', f_cook: '', q_cook: 'cook 7', find: 'cook' });
  assert.doesNotMatch(found.page, /data-names/);
  assert.match(found.page, /> Cook 7<\/label>/);
});

test('the line under the matches', () => {
  assert.equal(matchesLine('', 8, true, 'Writer'), 'The 8 newest. Type to find another.');
  assert.equal(matchesLine(' zz ', 0, false, 'Writer'), 'No Writer has "zz" in its name.');
  assert.equal(matchesLine('p', 8, true, 'Writer'), 'More than 8. Add a word to narrow it.');
  assert.equal(matchesLine('pri', 3, false, 'Writer'), '3 found.');
});

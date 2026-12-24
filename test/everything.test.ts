// Looking for words in every type at once, from the home page (#236).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LIST_SHOWN } from '../src/admin-entries.ts';
import { createType } from '../src/types.ts';
import { element } from './markup.ts';
import { world } from './world.ts';

const plain = (html: string) => html.replace(/<[^>]+>/g, '').replaceAll('&quot;', '"').replaceAll('&#39;', "'").replaceAll('&amp;', '&').replace(/\s+/g, ' ').trim();

test('five of each type that has it, in the order of the home page, and a way to the rest in its own list', async (t) => {
  const { store, send, add } = await world(t);
  assert.ok(createType(store, { label: 'Event', fields: [{ label: 'Title', kind: 'text', required: true }], publishing: true }).ok);
  const look = async (q: string) => {
    const { status, page, to } = await send('GET', `/admin/search?${new URLSearchParams({ q })}`);
    assert.equal(status, 200, to);
    return {
      page,
      line: plain(/<p id="found" tabindex="-1" autofocus>([\s\S]*?)<\/p>/.exec(page)![1]!),
      groups: [...page.matchAll(/<h2>([^<]*)<\/h2>\s*(<ul class="rows"[\s\S]*?<\/ul>)/g)].map(([, label, rows]) => [label, ...[...rows!.matchAll(/<b>([^<]*)<\/b>/g)].map((name) => name[1])]),
      text: plain(page),
    };
  };
  const home = async () => (await send('GET', '/admin')).page;

  for (let i = 1; i <= 6; i++) add('recipe', { title: `Storm soup ${i}` });
  const ana = add('person', { name: 'Ana Gale' }).id;
  add('recipe', { title: 'Bread', cook: ana });
  const fair = add('event', { title: 'Fair' });
  store.putWaiting({ type: 'event', id: fair.id, isNew: false, data: { title: 'Storms and tides' }, was: {} }, true);
  assert.doesNotMatch(await home(), /Find anything/);

  const storms = await look('storms');
  assert.equal(storms.line, 'Found "storms" in Recipe and Event.');
  assert.deepEqual(storms.groups, [['Recipe', ...[6, 5, 4, 3, 2].map((i) => `Storm soup ${i}`)], ['Event', 'Fair']]);
  assert.match(storms.page, new RegExp(element('a', 'All Recipe entries with &quot;storms&quot;').source));
  assert.match(storms.page, /href="\/admin\/types\/recipe\/entries\?q=storms"/);
  assert.doesNotMatch(storms.text, /All Event entries/);
  assert.match(storms.text, /Not published yet: Title is “Storms and tides”\./);
  assert.match(storms.text, /Nothing in Person\./);
  // Found by the name of what it points at too, as in its own list.
  assert.deepEqual((await look('gale')).groups, [['Person', 'Ana Gale'], ['Recipe', 'Bread']]);
  assert.equal((await look('blizzard')).line, 'Nothing has "blizzard" in it. Try only part of the word, or another one.');
  const none = await look('blizzard <b>');
  assert.equal(none.line, 'Nothing has "blizzard" and "&lt;b&gt;" in it. Try fewer words.');
  assert.doesNotMatch(none.text, /Nothing in/);

  for (const empty of ['/admin/search', '/admin/search?q=+', '/admin/search?q=a&q=b']) assert.equal((await send('GET', empty)).to, '/admin');
  // The other way round, for who looked in the wrong type.
  const recipes = (await send('GET', '/admin/types/recipe/entries?q=storm')).page;
  assert.match(recipes, /<a href="\/admin\/search\?q=storm">Look in every type<\/a>/);
  assert.match((await send('GET', `/admin/types/recipe/entries?q=storm&data.cook=${ana}`)).page, /<a href="\/admin\/search\?q=storm">Look in every type<\/a>/);

  for (let i = 0; i < LIST_SHOWN; i++) add('person', { name: `P${i}` });
  assert.match(await home(), /<label for="q">Find anything by words in it<\/label>/);
});

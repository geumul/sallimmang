// Who may open what in the admin (#132): an editor adds and changes entries, an owner also does types, tokens, people and
// deleting for good.

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { once } from 'node:events';
import { request } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { buildApp } from '../src/app.ts';
import { createEntry, deleteEntry, updateEntry } from '../src/entries.ts';
import { addPerson, logIn, makeLink, setPassword } from '../src/people.ts';
import { openStore, type PersonKind, type Store } from '../src/store.ts';
import { issueToken } from '../src/tokens.ts';
import { changeType, createType } from '../src/types.ts';

const SERVER = 'correct horse';
const GOOD = 'a long password';
const HOST = 'localhost:3000';
const SENTENCE = /<h1>Only an owner can do this<\/h1>\s*<p>Nothing was changed\./;

// A new page goes in here, and it's worth a second thought which of the three it is.
const DOORS = {
  stranger: ['GET /login', 'POST /login', 'GET /link/:secret', 'POST /link/:secret', 'GET /icon.svg'],
  editor: [
    'GET /',
    'POST /logout',
    'GET /search',
    'GET /types/:key/entries',
    'POST /types/:key/entries',
    'GET /types/:key/entries/new',
    'GET /types/:key/entries/paste',
    'POST /types/:key/entries/paste',
    'POST /types/:key/entries/paste/yes',
    'POST /types/:key/fields/:field/picture',
    'GET /types/:key/entries/:id',
    'POST /types/:key/entries/:id',
    'GET /types/:key/entries/:id/delete',
    'POST /types/:key/entries/:id/delete',
    'GET /types/:key/entries/:id/move',
    'POST /types/:key/entries/:id/move',
    'POST /types/:key/entries/:id/move/yes',
    'GET /types/:key/entries/:id/throw-away',
    'POST /types/:key/entries/:id/throw-away',
    'POST /types/:key/entries/:id/bring-back',
    'GET /types/:key/entries/:id/unpublish',
    'POST /types/:key/entries/:id/unpublish',
    'GET /types/:key/entries/:id/published',
    'POST /types/:key/entries/:id/published',
    'GET /types/:key/entries/:id/publish',
    'POST /types/:key/entries/:id/publish',
    'GET /types/:key/entries/:id/time',
    'POST /types/:key/entries/:id/time',
    'POST /types/:key/entries/:id/time/off',
    'GET /types/:key/entries/:id/saves',
    'GET /types/:key/entries/:id/saves/:version',
    'POST /types/:key/entries/:id/saves/:version',
    'GET /types/:key/entries/deleted',
    'GET /types/:key/entries/deleted/:id',
    'POST /types/:key/entries/deleted/:id',
    'GET /types/:key/export.csv',
    'GET /pictures/:id',
    'GET /script/:mark/:file',
    'GET /types/:key/names',
  ],
  owner: [
    'GET /setup',
    'GET /new-type',
    'POST /types',
    'GET /types/:key',
    'POST /types/:key',
    'GET /types/:key/order',
    'POST /types/:key/order',
    'GET /types/:key/fields/:field/purge',
    'POST /types/:key/fields/:field/purge',
    'GET /types/:key/fields/:field/format',
    'POST /types/:key/fields/:field/format',
    'GET /type-file',
    'GET /load-types',
    'POST /load-types',
    'POST /load-types/yes',
    'GET /types/:key/entries/:id/saves/remove',
    'POST /types/:key/entries/:id/saves/remove',
    'GET /types/:key/entries/deleted/:id/remove',
    'POST /types/:key/entries/deleted/:id/remove',
    'GET /tokens',
    'POST /tokens',
    'GET /tokens/:id/revoke',
    'POST /tokens/:id/revoke',
    'GET /people',
    'POST /people',
    'GET /people/:id',
    'POST /people/:id',
    'GET /people/:id/out',
    'POST /people/:id/out',
  ],
};

async function setUp(t: TestContext) {
  const path = join(mkdtempSync(join(tmpdir(), 'sallimmang-doors-')), 'data.sqlite');
  const store = openStore(path);
  const app = buildApp({ store, password: SERVER, wrongGuessDelayMs: 0 });
  const routes: { method: string; url: string; for?: string }[] = [];
  app.addHook('onRoute', ({ method, url, config }) => {
    if (url.startsWith('/admin') && method !== 'HEAD') routes.push({ method: String(method), url, for: config?.for });
  });
  await app.ready();
  t.after(async () => {
    await app.close();
    store.close();
  });

  async function somebody(name: string, kind: PersonKind) {
    const added = addPerson(store, { name, kind });
    assert.ok(added.ok);
    assert.ok((await setPassword(store, makeLink(store, added.person.id, null)!, GOOD)).ok);
    const cookie = `sallimmang_admin=${await logIn(store, name, GOOD)}`;
    const send = async (method: 'GET' | 'POST' | 'HEAD', url: string, form?: Record<string, string>) => {
      const headers: Record<string, string> = { host: HOST, origin: `http://${HOST}`, cookie };
      if (form) headers['content-type'] = 'application/x-www-form-urlencoded';
      const res = await app.inject({ method, url, headers, payload: form && new URLSearchParams(form).toString() });
      return { status: res.statusCode, to: String(res.headers.location ?? ''), html: res.body };
    };
    return { id: added.person.id, cookie, send };
  }
  // There's no page for it yet, and a version to come may write a kind that this one doesn't know.
  const makeKind = (id: number, kind: string) => {
    const file = new DatabaseSync(path);
    file.prepare('UPDATE person SET kind = ? WHERE id = ?').run(kind, id);
    file.close();
  };
  return { store, app, routes, somebody, makeKind };
}

// One of everything a page can lead to: a removed field with a value that points, earlier saves, a deleted entry, a token.
function fill(store: Store) {
  const must = <T extends { ok: boolean }>(made: T) => {
    assert.ok(made.ok, JSON.stringify(made));
    return made as Extract<T, { ok: true }>;
  };
  must(createType(store, { label: 'Tool', fields: [{ label: 'Name', kind: 'text', required: true }] }));
  must(createType(store, { label: 'Empty', fields: [{ label: 'Name', kind: 'text', required: false }] }));
  must(changeType(store, 'empty', { version: 1, label: 'Empty', fields: [] }));
  const booking = must(
    createType(store, { label: 'Booking', fields: [{ label: 'Who', kind: 'text', required: true }, { label: 'Note', kind: 'long_text', required: false }, { label: 'Tool', kind: 'reference', required: false, target: 'tool' }] }),
  ).type;
  const saw = must(createEntry(store, 'tool', { name: 'Saw' })).entry;
  must(updateEntry(store, 'tool', saw.id, 1, { name: 'Big saw' }, 'admin'));
  must(createEntry(store, 'booking', { who: 'Kim', tool: saw.id }));
  must(changeType(store, 'booking', { version: booking.version, label: 'Booking', fields: [{ from: 'who', label: 'Who', kind: 'text', required: true }, { from: 'note', label: 'Note', kind: 'long_text', required: false }] }));
  const plane = must(createEntry(store, 'tool', { name: 'Plane' })).entry;
  must(deleteEntry(store, 'tool', plane.id, 1, 'every', 'admin'));
  const { token } = issueToken(store, { name: 'site', access: 'read', types: ['tool'] });
  const all = () => JSON.stringify([store.listPeople(), store.listTypes(), store.listTokens(), store.getEntry('tool', saw.id), store.getDeleted('tool', plane.id), store.listSaves('tool', saw.id)]);
  return { saw, plane, token, all };
}

test('every route says who it is for, and it is the one on the list', async (t) => {
  const { routes } = await setUp(t);
  const listed = Object.entries(DOORS).flatMap(([who, all]) => all.map((route) => `${who} ${route}`));
  const said = routes.map((route) => `${route.for} ${route.method} ${route.url.slice('/admin'.length) || '/'}`);
  assert.deepEqual([...new Set(said)].sort(), listed.sort());
});

test("an editor at an owner's page: refused, whatever was sent, and nothing is changed", async (t) => {
  const { store, somebody } = await setUp(t);
  const { saw, plane, token, all } = fill(store);
  const editor = await somebody('Bo', 'editor');
  const before = all();
  const address = (url: string) =>
    `/admin${url
      .replace('deleted/:id', `deleted/${plane.id}`)
      .replace('tokens/:id', `tokens/${token.id}`)
      .replace('people/:id', `people/${editor.id}`)
      .replace(':id', saw.id)
      .replace(':field', url.includes('format') ? 'note' : 'tool')
      .replace(':key', /:field|order/.test(url) ? 'booking' : 'tool')}`;
  // What each of the forms sends when it means it.
  const forms: Record<string, Record<string, string>> = {
    '/types': { type_label: 'Mine', new_label_0: 'Name' },
    '/types/:key': { version: '1', type_label: 'Mine', keep_name: 'on', label_name: 'Name', required_name: 'on' },
    '/types/:key/fields/:field/purge': { version: '2' },
    '/types/:key/fields/:field/format': { version: '3' },
    '/types/:key/order': { version: '4', down: 'who' },
    '/types/:key/entries/:id/saves/remove': { version: '2' },
    '/types/:key/entries/deleted/:id/remove': { version: '1' },
    '/people': { name: 'Mine', kind: 'owner', form: 'x' },
    '/people/:id': { kind: 'owner' },
    '/people/:id/out': { out: 'yes' },
    '/tokens': { name: 'mine', access: 'read+write', types: 'tool' },
    '/tokens/:id/revoke': { made: token.created },
  };
  for (const route of DOORS.owner) {
    const [method, url] = route.split(' ') as ['GET' | 'POST', string];
    const res = await editor.send(method, address(url), method === 'POST' ? (forms[url] ?? { file: '{}' }) : undefined);
    assert.equal(res.status, 403, route);
    assert.match(res.html, SENTENCE, route);
    if (method === 'GET') assert.equal((await editor.send('HEAD', address(url))).status, 403, `HEAD ${url}`);
  }
  assert.equal(all(), before);

  // The same forms from an owner do something, or the list above proves nothing. Taking things away comes last.
  const owner = await somebody('Ana', 'owner');
  for (const url of Object.keys(forms)) {
    const was = all();
    const res = await owner.send('POST', address(url), forms[url]);
    assert.ok(res.status < 400, `${url} ${res.status}`);
    assert.notEqual(all(), was, url);
  }
});

// Every link and every form that only asks, from the first page on.
async function walk({ send }: { send: (method: 'GET', url: string) => Promise<{ status: number; to: string; html: string }> }) {
  const pages = new Map<string, { status: number; html: string }>();
  // A blank form's address has a new id each time.
  const shape = (url: string) => url.replace(/([?&]id=)[^&]*/, '$1');
  const next = ['/admin'];
  const seen = new Set(next);
  for (let url = next.pop(); url !== undefined; url = next.pop()) {
    const page = await send('GET', url);
    pages.set(shape(url), page);
    const links = [...page.html.matchAll(/(?:href|<form method="get" action)="(\/admin[^"]*)"/g)].map((found) => found[1]!.replaceAll('&amp;', '&'));
    for (const to of page.status === 303 ? [page.to] : links) {
      if (!seen.has(shape(to))) next.push(to);
      seen.add(shape(to));
    }
  }
  return pages;
}

test('nothing an editor can see leads to a page they may not open, and an owner gets to all of them', async (t) => {
  const { store, somebody } = await setUp(t);
  const { saw } = fill(store);
  const bo = await somebody('Bo', 'editor');
  const editor = await walk(bo);
  assert.deepEqual([...editor].filter(([, page]) => page.status !== 200 && page.status !== 303).map(([url]) => url), []);
  const words = [...editor.values()].map((page) => page.html).join('\n');
  assert.doesNotMatch(words, /Make a type|Load types|Tokens|People|Change this type|Change Tool|to a file|for good<\/a>|Delete earlier saves|Remove its values|Turn into/);
  assert.match(words, /There(&#39;|')s nothing to fill in for .* yet\. An owner adds it\./);
  // The buttons too. They aren't pressed: where a form goes says enough.
  const at = (route: string) => new RegExp(`^/admin${route.split(' ')[1]!.replace(/^\/$/, '').replace(/:\w+/g, '[^/?]+')}(\\?.*)?$`);
  const posts = (routes: string[]) => routes.filter((route) => route.startsWith('POST ')).map(at);
  const buttons = new Set([...editor.values()].flatMap((page) => [...page.html.matchAll(/<form\b(?=[^>]* method="post")[^>]*\baction="([^"]*)"/g)].map((found) => found[1]!)));
  assert.ok(buttons.size > 5, [...buttons].join());
  for (const to of buttons) {
    assert.ok(posts(DOORS.editor).some((door) => door.test(to)), to);
    assert.ok(!posts(DOORS.owner).some((door) => door.test(to)), to);
  }
  // No link goes there, only an address from before the fields went.
  assert.match((await bo.send('GET', '/admin/types/empty/entries/paste?id=3f2b8c1a-9d4e-4b7a-8c11-2e5f6a7b8c9d')).html, /There(&#39;|')s nothing to fill in for [^<]+ yet\. An owner adds it\./);

  // Only after pressing: a removed field that still points at it.
  const refused = await bo.send('POST', `/admin/types/tool/entries/${saw.id}/delete`, { version: '2' });
  assert.match(refused.html, /Remove the values of &quot;Tool&quot;[^]*<p>Only an owner can remove its values\.<\/p>/);
  assert.doesNotMatch(refused.html, /purge/);

  const owner = await walk(await somebody('Ana', 'owner'));
  for (const url of editor.keys()) assert.ok(owner.has(url), url);
  const reached = (route: string) => [...owner].some(([url, page]) => at(route).test(url) && page.status === 200);
  assert.deepEqual(DOORS.owner.filter((route) => route.startsWith('GET ') && !reached(route)), []);
});

test('with no types yet an editor hears who makes them', async (t) => {
  const { somebody } = await setUp(t);
  assert.match((await (await somebody('Bo', 'editor')).send('GET', '/admin')).html, /<p>Nothing to write yet\. An owner sets it up\.<\/p>/);
  assert.match((await (await somebody('Ana', 'owner')).send('GET', '/admin/setup')).html, /Make a type/);
});

test('made an editor halfway: the next click counts, and so does a kind nobody knows', async (t) => {
  const { store, somebody, makeKind } = await setUp(t);
  const ana = await somebody('Ana', 'owner');
  assert.equal((await ana.send('GET', '/admin/new-type')).status, 200);
  for (const kind of ['editor', 'guest', 'Owner', '']) {
    makeKind(ana.id, kind);
    const res = await ana.send('POST', '/admin/types', { type_label: 'Tool', new_label_0: 'Name' });
    assert.equal(res.status, 403, kind);
    assert.match(res.html, SENTENCE);
    assert.doesNotMatch(res.html, /Tokens/);
    assert.equal((await ana.send('GET', '/admin')).status, 200, kind);
  }
  assert.deepEqual(store.listTypes(), []);
  makeKind(ana.id, 'owner');
  assert.equal((await ana.send('GET', '/admin/new-type')).status, 200);
});

test("an address with nothing at it says so to an editor too, and an odd one is no way in", async (t) => {
  const { somebody } = await setUp(t);
  const editor = await somebody('Bo', 'editor');
  assert.equal((await editor.send('GET', '/admin/nothing')).status, 404);
  for (const url of ['/admin/%74okens', '/admin/tokens?x=/admin/login', '/admin/tokens#/admin/link/x']) {
    assert.equal((await editor.send('GET', url)).status, 403, url);
  }
  for (const url of ['/admin/tokens/', '/admin//tokens', '/admin/link/../tokens', '/admin/login/../tokens', '/Admin/tokens']) {
    const { html } = await editor.send('GET', url);
    assert.doesNotMatch(html, /Make token/, url);
  }
});

test('taken out or made an editor while the form is on its way: no token is made', async (t) => {
  const { store, app, somebody, makeKind } = await setUp(t);
  fill(store);
  await app.listen({ port: 0, host: '127.0.0.1' });
  const { port } = app.server.address() as AddressInfo;
  const body = new URLSearchParams({ name: 'late', access: 'read+write', types: 'tool' }).toString();
  // Half of the form, then what happens to them, then the rest.
  async function halfway(cookie: string, happens: () => void): Promise<number> {
    const headers = { host: HOST, origin: `http://${HOST}`, cookie, 'content-type': 'application/x-www-form-urlencoded', 'content-length': body.length };
    const arrived = once(app.server, 'request');
    const sending = request({ port, host: '127.0.0.1', method: 'POST', path: '/admin/tokens', headers, agent: false });
    sending.write(body.slice(0, 10));
    await arrived;
    await new Promise((resolve) => setTimeout(resolve, 50));
    happens();
    sending.end(body.slice(10));
    const [res] = await once(sending, 'response');
    res.resume();
    return res.statusCode;
  }
  const names = () => store.listTokens().map((token) => token.name);
  const ana = await somebody('Ana', 'owner');
  const chi = await somebody('Chi', 'owner');
  assert.equal(await halfway(ana.cookie, () => store.takeOut(ana.id)), 401);
  assert.equal(await halfway(chi.cookie, () => makeKind(chi.id, 'editor')), 403);
  assert.deepEqual(names(), ['site']);
  makeKind(chi.id, 'owner');
  assert.equal(await halfway(chi.cookie, () => {}), 200);
  assert.ok(names().includes('late'));
});

// The API as a page in a browser meets it. The browser is played with its headers: Origin, Sec-Fetch-Site, and the
// OPTIONS request it sends first. It keeps an answer from the page unless Access-Control-Allow-Origin is on it, so that's
// checked on every answer here, refusals most of all.

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildApp } from '../src/app.ts';
import { createEntry } from '../src/entries.ts';
import { openStore } from '../src/store.ts';
import { issueToken } from '../src/tokens.ts';
import { createType } from '../src/types.ts';

const ENTRIES = '/api/types/recipe/entries';
const PAGE = { origin: 'https://recipes.example.com', 'sec-fetch-site': 'cross-site' };

type Method = 'GET' | 'POST' | 'PATCH' | 'DELETE' | 'OPTIONS';

async function world(t: TestContext) {
  const store = openStore(join(mkdtempSync(join(tmpdir(), 'sallimmang-page-')), 'data.sqlite'));
  for (const label of ['Recipe', 'Person']) {
    assert.ok(createType(store, { label, fields: [{ label: 'Title', kind: 'text', required: false }] }).ok);
  }
  const soup = createEntry(store, 'recipe', { title: 'Soup' });
  assert.ok(soup.ok);
  const read = issueToken(store, { name: 'page', access: 'read', types: ['recipe'] }).secret;
  const write = issueToken(store, { name: 'script', access: 'read+write', types: 'every' }).secret;
  const app = buildApp({ store, password: 'pw' });
  t.after(async () => {
    await app.close();
    store.close();
  });
  const call = (method: Method, url: string, token: string | undefined, headers: Record<string, string>, body?: string) =>
    app.inject({
      method,
      url,
      headers: {
        ...(token === undefined ? {} : { authorization: `Bearer ${token}` }),
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        ...headers,
      },
      payload: body,
    });
  return { store, call, read, write, id: soup.entry.id };
}

test('a page on another site reads with a read token, and can read every refusal', async (t) => {
  const { call, read } = await world(t);
  const fine = await call('GET', `${ENTRIES}?data.title=Soup&limit=1`, read, PAGE);
  assert.equal(fine.statusCode, 200);
  assert.equal(fine.json().entries[0].data.title, 'Soup');
  assert.equal(fine.headers['access-control-allow-origin'], '*');

  const refused: [number, string, string | undefined][] = [
    [401, ENTRIES, undefined],
    [401, ENTRIES, 'slm_nope'],
    [403, '/api/types/person/entries', read],
    [404, `${ENTRIES}/nope`, read],
    [404, '/api/nothing', read],
    [400, `${ENTRIES}?limit=0`, read],
  ];
  for (const [status, url, token] of refused) {
    const res = await call('GET', url, token, PAGE);
    assert.equal(res.statusCode, status, url);
    assert.equal(res.headers['access-control-allow-origin'], '*', url);
    assert.notEqual(res.json().error.message, '');
  }
});

test('the browser asks first, without a token, and is told yes for everything', async (t) => {
  const { call } = await world(t);
  for (const url of ['/api/types', ENTRIES, `${ENTRIES}/x`, '/api/nothing']) {
    const res = await call('OPTIONS', url, undefined, {
      ...PAGE,
      'access-control-request-method': 'PATCH',
      'access-control-request-headers': 'authorization,content-type',
    });
    assert.equal(res.statusCode, 204, url);
    assert.equal(res.body, '');
    assert.equal(res.headers['access-control-allow-origin'], '*');
    assert.equal(res.headers['access-control-allow-methods'], '*');
    // A * alone leaves Authorization out.
    assert.equal(res.headers['access-control-allow-headers'], 'authorization, *');
  }
  // Not a browser asking, so it needs a token like anything else.
  assert.equal((await call('OPTIONS', ENTRIES, undefined, {})).statusCode, 401);
});

test('a read+write token is refused in a page, for reading too, and nothing is changed', async (t) => {
  const { store, call, write, id } = await world(t);
  // Another site, another port on this machine, a page opened as a file, and a browser that only sends Origin.
  const pages = [PAGE, { origin: 'http://localhost:5173', 'sec-fetch-site': 'same-site' }, { origin: 'null', 'sec-fetch-site': 'cross-site' }, { origin: PAGE.origin }];
  for (const page of pages) {
    const answers = [
      await call('GET', ENTRIES, write, page),
      await call('POST', ENTRIES, write, page, '{"data":{"title":"Stew"}}'),
      await call('PATCH', `${ENTRIES}/${id}`, write, page, '{"version":1,"data":{"title":"Stew"}}'),
      await call('DELETE', `${ENTRIES}/${id}?version=1`, write, page),
    ];
    for (const res of answers) {
      assert.equal(res.statusCode, 403);
      assert.match(res.json().error.message, /^A read\+write token doesn't work in a web page/);
      assert.equal(res.headers['access-control-allow-origin'], '*');
    }
  }
  assert.equal(store.listEntries('recipe').entries.length, 1);
  assert.equal(store.getEntry('recipe', id)!.version, 1);
});

test("writing with a read token from a page isn't answered with: use a read+write token there", async (t) => {
  const { call, read } = await world(t);
  const res = await call('POST', ENTRIES, read, PAGE, '{"data":{}}');
  assert.equal(res.statusCode, 403);
  assert.match(res.json().error.message, /through a server of your own/);
});

test("a read+write token on a server works, also when it passes its own page's requests on", async (t) => {
  const { call, write } = await world(t);
  const servers: Record<string, string>[] = [
    {},
    // The page and the server have one address, so the browser says same-origin. The server left Origin on.
    { origin: 'http://localhost:5173', 'sec-fetch-site': 'same-origin' },
    // Over plain http to another machine the browser leaves Sec-Fetch-Site out, but this server left Host on too.
    { origin: 'http://192.168.1.5:5173', host: '192.168.1.5:5173' },
  ];
  for (const headers of servers) {
    assert.equal((await call('GET', ENTRIES, write, headers)).statusCode, 200);
    assert.equal((await call('POST', ENTRIES, write, headers, '{"data":{"title":"Stew"}}')).statusCode, 201);
  }
});

test("the admin stays shut to other sites' pages", async (t) => {
  const { call } = await world(t);
  for (const url of ['/admin/login', '/admin/types', '/health']) {
    const res = await call('GET', url, undefined, PAGE);
    assert.equal(res.headers['access-control-allow-origin'], undefined, url);
  }
  const asked = await call('OPTIONS', '/admin/login', undefined, { ...PAGE, 'access-control-request-method': 'POST' });
  assert.equal(asked.headers['access-control-allow-origin'], undefined);
});

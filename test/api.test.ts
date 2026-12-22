import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildApp } from '../src/app.ts';
import { openStore, type FieldDef } from '../src/store.ts';
import { issueToken } from '../src/tokens.ts';

const fields: FieldDef[] = [
  { key: 'name', label: 'Name', kind: 'text', required: true, hidden: false },
  { key: 'minutes', label: 'Minutes', kind: 'number', required: false, hidden: false },
  { key: 'source', label: 'Source', kind: 'text', required: false, hidden: true },
];

type Call = { token?: string | null; body?: unknown; raw?: string | Buffer<ArrayBuffer>; headers?: Record<string, string> };

// A real server on a real socket, with one type, "recipe", and a token of each kind.
async function serve(t: TestContext) {
  const store = openStore(join(mkdtempSync(join(tmpdir(), 'sallimmang-api-')), 'data.sqlite'));
  store.createType({ key: 'recipe', label: 'Recipe', fields });
  const write = issueToken(store, { name: 'script', access: 'read+write', types: 'every' });
  const read = issueToken(store, { name: 'viewer', access: 'read', types: 'every' });
  const app = buildApp({ store, password: 'test-password' });
  const base = await app.listen({ host: '127.0.0.1', port: 0 });
  t.after(async () => {
    await app.close();
    store.close();
  });

  async function call(method: string, path: string, options: Call = {}) {
    const token = options.token === undefined ? write.secret : options.token;
    const headers: Record<string, string> = {};
    if (token !== null) headers.authorization = `Bearer ${token}`;
    let body = options.raw;
    if (options.body !== undefined) {
      body = JSON.stringify(options.body);
      headers['content-type'] = 'application/json';
    }
    const res = await fetch(base + path, { method, headers: { ...headers, ...options.headers }, body });
    const text = await res.text();
    return { status: res.status, headers: res.headers, body: text === '' ? undefined : JSON.parse(text) };
  }

  async function add(name: string) {
    const res = await call('POST', '/api/types/recipe/entries', { body: { data: { name } } });
    assert.equal(res.status, 201);
    return res.body as { id: string; version: number };
  }

  return { store, call, add, write, read };
}

const ENTRIES = '/api/types/recipe/entries';

test('201, 200, 204: an entry is made, read, changed and deleted', async (t) => {
  const { call } = await serve(t);

  const made = await call('POST', ENTRIES, { body: { data: { name: 'Dal' } } });
  assert.equal(made.status, 201);
  const { id, createdAt, updatedAt, ...rest } = made.body;
  assert.deepEqual(rest, { type: 'recipe', version: 1, data: { name: 'Dal', minutes: null } });
  assert.equal(createdAt, updatedAt);

  const one = await call('GET', `${ENTRIES}/${id}`);
  assert.equal(one.status, 200);
  assert.deepEqual(one.body, made.body);

  const changed = await call('PATCH', `${ENTRIES}/${id}`, { body: { version: 1, data: { minutes: 40 } } });
  assert.equal(changed.status, 200);
  assert.equal(changed.body.version, 2);
  assert.deepEqual(changed.body.data, { name: 'Dal', minutes: 40 });

  const gone = await call('DELETE', `${ENTRIES}/${id}?version=2`);
  assert.equal(gone.status, 204);
  assert.equal(gone.body, undefined);
  assert.equal((await call('GET', `${ENTRIES}/${id}`)).status, 404);
});

test('types list only their visible fields', async (t) => {
  const { call, read } = await serve(t);
  const res = await call('GET', '/api/types', { token: read.secret });
  assert.equal(res.status, 200);
  assert.deepEqual(res.body, {
    types: [
      {
        key: 'recipe',
        label: 'Recipe',
        fields: [
          { key: 'name', label: 'Name', kind: 'text', required: true },
          { key: 'minutes', label: 'Minutes', kind: 'number', required: false },
        ],
      },
    ],
  });
});

test('a hidden value never leaves through the API, and survives a change made through it', async (t) => {
  const { store, call } = await serve(t);
  const { id } = store.createEntry('recipe', { name: 'Dal', source: 'gran' });

  const seen = await call('GET', `${ENTRIES}/${id}`);
  assert.deepEqual(seen.body.data, { name: 'Dal', minutes: null });
  assert.deepEqual((await call('GET', ENTRIES)).body.entries[0].data, { name: 'Dal', minutes: null });

  const changed = await call('PATCH', `${ENTRIES}/${id}`, { body: { version: 1, data: { minutes: 30 } } });
  assert.deepEqual(changed.body.data, { name: 'Dal', minutes: 30 });
  assert.deepEqual(store.getEntry('recipe', id)!.data, { name: 'Dal', source: 'gran', minutes: 30 });
});

test('pages run newest created first, and an edit between pages skips and repeats nothing', async (t) => {
  const { call, add } = await serve(t);
  const first = await add('A');
  await add('B');
  await add('C');

  const pageOne = await call('GET', `${ENTRIES}?limit=1`);
  assert.equal(pageOne.status, 200);
  assert.equal(typeof pageOne.body.next, 'string');
  const names = [pageOne.body.entries[0].data.name];

  // A was on the last page. Saved order would move it to the front, behind the script's back.
  await call('PATCH', `${ENTRIES}/${first.id}`, { body: { version: 1, data: { minutes: 5 } } });

  let next: string | null = pageOne.body.next;
  while (next !== null) {
    const page = await call('GET', `${ENTRIES}?limit=1&cursor=${next}`);
    names.push(...page.body.entries.map((e: { data: { name: string } }) => e.data.name));
    next = page.body.next;
  }
  assert.deepEqual(names, ['C', 'B', 'A']);
});

test('a page is 50 unless asked, and 200 at most', async (t) => {
  const { store, call } = await serve(t);
  store.transaction(() => {
    for (let i = 0; i < 201; i++) store.createEntry('recipe', { name: `n${i}` });
  });
  const usual = await call('GET', ENTRIES);
  assert.equal(usual.body.entries.length, 50);
  assert.notEqual(usual.body.next, null);
  assert.equal((await call('GET', `${ENTRIES}?limit=200`)).body.entries.length, 200);
});

test('401: every route needs a token the server knows', async (t) => {
  const { store, call, write } = await serve(t);
  const routes = [
    ['GET', '/api/types'],
    ['GET', ENTRIES],
    ['POST', ENTRIES],
    ['GET', `${ENTRIES}/x`],
    ['PATCH', `${ENTRIES}/x`],
    ['DELETE', `${ENTRIES}/x`],
    ['GET', '/api/nothing-here'],
  ] as const;
  for (const [method, path] of routes) {
    const res = await call(method, path, { token: null });
    assert.equal(res.status, 401, `${method} ${path}`);
    assert.equal(res.headers.get('www-authenticate'), 'Bearer');
    assert.deepEqual(res.body, {
      error: { message: 'Send a token, in the header: Authorization: Bearer <your token>.', fields: [] },
    });
  }

  // The token is checked before the body is read.
  const garbled = await call('POST', ENTRIES, { token: null, raw: '{', headers: { 'content-type': 'application/json' } });
  assert.equal(garbled.status, 401);

  const unknown = await call('GET', '/api/types', { token: 'slm_nope' });
  assert.equal(unknown.status, 401);
  assert.match(unknown.body.error.message, /isn't known here\. It may have been revoked/);

  store.deleteToken(write.token.id);
  assert.equal((await call('GET', '/api/types')).status, 401);
});

test('403: a read token reads and cannot write', async (t) => {
  const { store, call, add, read } = await serve(t);
  const { id } = await add('Dal');

  assert.equal((await call('GET', ENTRIES, { token: read.secret })).status, 200);
  assert.equal((await call('GET', `${ENTRIES}/${id}`, { token: read.secret })).status, 200);

  const writes = [
    await call('POST', ENTRIES, { token: read.secret, body: { data: { name: 'Soup' } } }),
    await call('PATCH', `${ENTRIES}/${id}`, { token: read.secret, body: { version: 1, data: { name: 'Soup' } } }),
    await call('DELETE', `${ENTRIES}/${id}?version=1`, { token: read.secret }),
  ];
  for (const res of writes) {
    assert.equal(res.status, 403);
    assert.equal(res.body.error.message, 'This token can only read. To change things, use a read+write token.');
  }
  assert.equal(store.listEntries('recipe').entries.length, 1);
  assert.equal(store.getEntry('recipe', id)!.version, 1);
});

test('404: no such type, entry or address', async (t) => {
  const { call } = await serve(t);
  const noType = 'There is no type "soup". GET /api/types lists the ones this token can open.';
  for (const res of [
    await call('GET', '/api/types/soup/entries'),
    await call('GET', '/api/types/soup/entries/x'),
    await call('POST', '/api/types/soup/entries', { body: { data: {} } }),
    await call('PATCH', '/api/types/soup/entries/x', { body: { version: 1, data: {} } }),
    await call('DELETE', '/api/types/soup/entries/x?version=1'),
  ]) {
    assert.equal(res.status, 404);
    assert.equal(res.body.error.message, noType);
  }

  const missing = 'there is no "recipe" entry with id "x". It may have been deleted.';
  assert.equal((await call('GET', `${ENTRIES}/x`)).body.error.message, `Not found: ${missing}`);
  const patch = await call('PATCH', `${ENTRIES}/x`, { body: { version: 1, data: {} } });
  assert.equal(patch.status, 404);
  assert.equal(patch.body.error.message, `Not saved: ${missing}`);
  const gone = await call('DELETE', `${ENTRIES}/x?version=1`);
  assert.equal(gone.status, 404);
  assert.equal(gone.body.error.message, `Not deleted: ${missing}`);

  const put = await call('PUT', `${ENTRIES}/x`, { body: {} });
  assert.equal(put.status, 404);
  assert.deepEqual(put.body.error.fields, []);
  assert.match(put.body.error.message, /nothing at PUT .*use PATCH/);
});

test('409: a stale version changes nothing, and says which version it is at', async (t) => {
  const { store, call, add } = await serve(t);
  const { id } = await add('Dal');
  await call('PATCH', `${ENTRIES}/${id}`, { body: { version: 1, data: { minutes: 40 } } });

  // Stale wins over invalid: what was sent was written against values that are gone.
  const stale = await call('PATCH', `${ENTRIES}/${id}`, { body: { version: 1, data: { minutes: 'soon' } } });
  assert.equal(stale.status, 409);
  assert.deepEqual(stale.body, {
    error: {
      message:
        'Not saved: this entry changed since you read it, and is at version 2 now. Read it again, then send that version.',
      fields: [],
    },
  });

  const gone = await call('DELETE', `${ENTRIES}/${id}?version=1`);
  assert.equal(gone.status, 409);
  assert.match(gone.body.error.message, /^Not deleted: .* at version 2 now/);
  assert.deepEqual(store.getEntry('recipe', id)!.data, { name: 'Dal', minutes: 40 });
});

test('422: invalid data is refused field by field, and nothing is stored', async (t) => {
  const { store, call, add } = await serve(t);
  const made = await call('POST', ENTRIES, { body: { data: { minutes: '40', source: 'x' } } });
  assert.equal(made.status, 422);
  assert.equal(made.body.error.message, 'Not saved: 3 fields need fixing.');
  assert.deepEqual(
    made.body.error.fields.map((f: { key: string }) => f.key),
    ['name', 'minutes', 'source'],
  );

  const { id } = await add('Dal');
  const cleared = await call('PATCH', `${ENTRIES}/${id}`, { body: { version: 1, data: { name: '' } } });
  assert.equal(cleared.status, 422);
  assert.deepEqual(cleared.body.error.fields, [{ key: 'name', message: 'Name is required. Fill it in.' }]);
  assert.equal(store.listEntries('recipe').entries.length, 1);
  assert.equal(store.getEntry('recipe', id)!.version, 1);
});

test('422: a field outside "data" is refused, not dropped', async (t) => {
  const { store, call, add } = await serve(t);
  const { id } = await add('Dal');

  const beside = await call('PATCH', `${ENTRIES}/${id}`, { body: { version: 1, data: {}, minutes: 40 } });
  assert.equal(beside.status, 422);
  assert.equal(beside.body.error.message, 'Not saved: fields go inside "data". Move or remove "minutes".');

  for (const body of [{ name: 'Soup' }, {}, { data: [] }, []]) {
    const res = await call('POST', ENTRIES, { body });
    assert.equal(res.status, 422, JSON.stringify(body));
  }
  assert.equal(store.listEntries('recipe').entries.length, 1);
  assert.equal(store.getEntry('recipe', id)!.version, 1);
});

test('400: a body that is not JSON', async (t) => {
  const { call } = await serve(t);
  const garbled = await call('POST', ENTRIES, { raw: '{"data":', headers: { 'content-type': 'application/json' } });
  assert.equal(garbled.status, 400);
  assert.deepEqual(garbled.body, {
    error: { message: "The body isn't JSON we can read. Check the quotes and commas.", fields: [] },
  });

  // What curl -d sends when nobody says otherwise.
  const form = await call('POST', ENTRIES, {
    raw: 'name=Dal',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
  });
  assert.equal(form.status, 400);
  assert.equal(form.body.error.message, 'Send the body as JSON, with the header Content-Type: application/json.');

  const text = await call('POST', ENTRIES, { raw: '{"data":{"name":"Dal"}}' });
  assert.equal(text.status, 400);
});

test('400: a body that is not UTF-8 is refused, not saved with letters missing', async (t) => {
  const { store, call } = await serve(t);
  const json = { 'content-type': 'application/json' };

  // "café" the way an old Latin-1 export writes it: é is the single byte E9.
  const latin1 = Buffer.from('{"data":{"name":"caf\u00e9"}}', 'latin1');
  const res = await call('POST', ENTRIES, { raw: latin1, headers: json });
  assert.equal(res.status, 400);
  assert.equal(
    res.body.error.message,
    "Not saved: the body isn't UTF-8, so some letters would be lost. Send it as UTF-8.",
  );
  assert.equal(store.listEntries('recipe').entries.length, 0);

  // A byte order mark is still UTF-8.
  const marked = await call('POST', ENTRIES, { raw: '\ufeff{"data":{"name":"caf\u00e9"}}', headers: json });
  assert.equal(marked.status, 201);
  assert.equal(marked.body.data.name, 'caf\u00e9');
});

test('400: a version that is missing or not a whole number', async (t) => {
  const { store, call, add } = await serve(t);
  const { id } = await add('Dal');

  for (const version of [undefined, '1', 1.5, null]) {
    const res = await call('PATCH', `${ENTRIES}/${id}`, { body: { version, data: { name: 'Soup' } } });
    assert.equal(res.status, 400, String(version));
    assert.match(res.body.error.message, /^Not saved: send "version"/);
  }
  for (const query of ['', '?version=', '?version=one', '?version=1.5', '?version=1&version=1']) {
    const res = await call('DELETE', `${ENTRIES}/${id}${query}`);
    assert.equal(res.status, 400, query);
    assert.match(res.body.error.message, /^Not deleted: add \?version=/);
  }
  assert.equal(store.getEntry('recipe', id)!.version, 1);
});

test('400: a bad limit or cursor, or a misspelled one', async (t) => {
  const { call } = await serve(t);
  for (const query of ['limit=0', 'limit=201', 'limit=ten', 'limit=', 'cursor=', 'cursor=abc', 'cursor=-1', 'curser=2']) {
    const res = await call('GET', `${ENTRIES}?${query}`);
    assert.equal(res.status, 400, query);
    assert.deepEqual(res.body.error.fields, []);
    assert.match(res.body.error.message, /limit|cursor|curser/);
  }
});

test('a DELETE that claims to send JSON and sends nothing still deletes', async (t) => {
  const { call, add } = await serve(t);
  const { id } = await add('Dal');
  const res = await call('DELETE', `${ENTRIES}/${id}?version=1`, { headers: { 'content-type': 'application/json' } });
  assert.equal(res.status, 204);
});

test('a body over 1 MB is refused in the same shape', async (t) => {
  const { call } = await serve(t);
  const res = await call('POST', ENTRIES, { body: { data: { name: 'x'.repeat(1_100_000) } } });
  assert.equal(res.status, 413);
  assert.deepEqual(res.body, { error: { message: 'The body is too big. It can be 1 MB at most.', fields: [] } });
});

test('/health still answers without a token', async (t) => {
  const { call } = await serve(t);
  assert.equal((await call('GET', '/health', { token: null })).status, 200);
});

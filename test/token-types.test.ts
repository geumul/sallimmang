// A token opens the types it was made for, and nothing else (#95). Over a real socket, because what the server makes of
// an odd address is the point.

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { subscribe, unsubscribe } from 'node:diagnostics_channel';
import { mkdtempSync, rmSync } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.ts';
import { createEntry } from '../src/entries.ts';
import { openStore, type Entry, type Opens, type Store } from '../src/store.ts';
import { issueToken } from '../src/tokens.ts';
import { changeType, createType, type FieldChange } from '../src/types.ts';

const field = (label: string, kind: string): FieldChange => ({ label, kind, required: false });
const ref = (label: string, target: string): FieldChange => ({ label, kind: 'reference', required: false, target });

// Every route the API has, caught as Fastify adds them, so that a new one fails the test below until it's in there.
async function serve(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'sallimmang-token-types-'));
  const store: Store = openStore(join(dir, 'data.sqlite'));
  const routes: string[] = [];
  const watch = (message: unknown): void => {
    (message as { fastify: FastifyInstance }).fastify.addHook('onRoute', (route) => {
      if (route.url.startsWith('/api/') && route.method !== 'HEAD') routes.push(`${String(route.method)} ${route.url}`);
    });
  };
  subscribe('fastify.initialization', watch);
  const app = buildApp({ store, password: 'test-password' });
  unsubscribe('fastify.initialization', watch);
  const base = new URL(await app.listen({ host: '127.0.0.1', port: 0 }));
  t.after(async () => {
    await app.close();
    store.close();
    rmSync(dir, { recursive: true, force: true });
  });

  const type = (label: string, fields: FieldChange[]) => assert.ok(createType(store, { label, fields }).ok, label);
  const add = (key: string, data: Record<string, unknown>): Entry => {
    const saved = createEntry(store, key, data);
    assert.ok(saved.ok, saved.ok ? '' : JSON.stringify(saved));
    return saved.entry;
  };
  const tokenFor = (types: Opens) => issueToken(store, { name: 'script', access: 'read+write', types }).secret;

  // The path goes on the wire as written: no client tidies it first.
  function call(secret: string, method: string, path: string, body?: unknown) {
    return new Promise<{ status: number; text: string }>((resolve, reject) => {
      const sent = body === undefined ? undefined : JSON.stringify(body);
      const headers: Record<string, string> = { authorization: `Bearer ${secret}` };
      if (sent !== undefined) {
        headers['content-type'] = 'application/json';
        headers['content-length'] = String(Buffer.byteLength(sent));
      }
      const req = request({ host: base.hostname, port: base.port, method, path, headers }, (res) => {
        let text = '';
        res.setEncoding('utf8');
        res.on('data', (chunk: string) => (text += chunk));
        res.on('end', () => resolve({ status: res.statusCode!, text }));
      });
      req.on('error', reject);
      req.end(sent);
    });
  }
  const message = (answer: { text: string }): string => (JSON.parse(answer.text) as { error: { message: string } }).error.message;

  return { base, store, routes, type, add, tokenFor, call, message };
}

test('a token for one type gets nothing of another, by any route or address', async (t) => {
  const { store, routes, type, add, tokenFor, call, message } = await serve(t);
  type('Guest', [field('Name', 'text')]);
  type('Booking', [field('Wombat', 'text'), ref('Guest', 'guest'), { label: 'Kind', kind: 'choice', required: false, choices: [{ label: 'Quokka', key: 'q' }] }]);
  const ana = add('guest', { name: 'Ana' });
  const booking = add('booking', { wombat: 'Numbat', guest: ana.id, kind: 'q' });
  const forGuests = tokenFor(['guest']);
  // Everything that's only in bookings: its field's name, a value, a choice and an id.
  const theirs = new RegExp(`Wombat|Numbat|Quokka|${booking.id}`, 'i');

  const one = `/api/types/booking/entries/${booking.id}`;
  const calls: [string, string, string, unknown?][] = [
    ['GET /api/types', 'GET', '/api/types'],
    ['GET /api/types/:type/entries', 'GET', '/api/types/booking/entries'],
    ['GET /api/types/:type/entries/:id', 'GET', one],
    ['POST /api/types/:type/entries', 'POST', '/api/types/booking/entries', { data: { wombat: 'x' } }],
    ['PATCH /api/types/:type/entries/:id', 'PATCH', one, { version: 1, data: { wombat: 'x' } }],
    ['DELETE /api/types/:type/entries/:id', 'DELETE', `${one}?version=1`],
    ['POST /api/types/:type/fields/:field/pictures', 'POST', '/api/types/booking/fields/wombat/pictures', {}],
    ['POST /api/html', 'POST', '/api/html', { html: '<p>x</p>' }],
  ];
  assert.deepEqual(calls.map(([route]) => route).sort(), [...routes].sort(), 'a route nobody has tried with another type');
  for (const [route, method, path, body] of calls) {
    const answer = await call(forGuests, method, path, body);
    assert.doesNotMatch(answer.text, theirs, route);
    if (route === 'GET /api/types') {
      assert.deepEqual((JSON.parse(answer.text) as { types: { key: string }[] }).types.map((found) => found.key), ['guest']);
    } else if (route === 'POST /api/html') {
      // It has nothing to do with a type.
      assert.equal(answer.status, 200);
    } else {
      assert.equal(answer.status, 403, route);
      assert.equal(message(answer), 'This token can\'t open "booking". Make a token with that type ticked.', route);
    }
  }
  assert.equal(store.countEntries('booking'), 1);
  assert.equal(store.getEntry('booking', booking.id)!.version, 1);

  const every = tokenFor('every');
  const addresses = [
    '/api/types/%62ooking/entries',
    `/api/types/%62%6F%6Fking/entries/${booking.id}`,
    'http://elsewhere.example/api/types/booking/entries',
    '/api/types/booking/entries/',
    '/api//types/booking/entries',
    '/api/types//booking/entries',
    '/api/types/booking//entries',
    '/api/types/guest/../booking/entries',
    '/api/types/guest%2F..%2Fbooking/entries',
    '/api/types/BOOKING/entries',
    '/api/types/booking%00/entries',
    '/api/types/booking;/entries',
  ];
  let reached = 0;
  for (const path of addresses) {
    const answer = await call(forGuests, 'GET', path);
    assert.ok(answer.status >= 400, `${path} answered ${answer.status}`);
    assert.doesNotMatch(answer.text, theirs, path);
    const open = await call(every, 'GET', path);
    if (open.status === 200) reached++;
  }
  assert.ok(reached >= 3, 'some of these do lead to bookings, or the refusals above prove nothing');

  // A type that isn't there is the 404 it always was.
  const none = await call(forGuests, 'GET', '/api/types/nothing/entries');
  assert.equal(none.status, 404);
  assert.equal(message(none), 'There is no type "nothing". GET /api/types lists the ones this token can open.');

  // Pointing at what it can't open is fine: it takes the id, and an id is all that comes back.
  const forBookings = tokenFor(['booking']);
  const made = await call(forBookings, 'POST', '/api/types/booking/entries', { data: { guest: ana.id } });
  assert.equal(made.status, 201);
  assert.doesNotMatch(made.text, /Ana/);
});

test('a refused delete counts what the token can\'t see, and says nothing else about it', async (t) => {
  const { store, type, add, tokenFor, call, message } = await serve(t);
  type('Guest', [field('Name', 'text')]);
  type('Booking', [field('Wombat', 'text'), ref('Host', 'guest'), ref('Numbat', 'guest')]);
  type('Visit', [field('Day', 'date'), ref('Who', 'guest')]);
  const ana = add('guest', { name: 'Ana' });
  const remove = async (types: Opens) => {
    const answer = await call(tokenFor(types), 'DELETE', `/api/types/guest/entries/${ana.id}?version=1`);
    assert.equal(answer.status, 409);
    return message(answer);
  };
  const next = `Try deleting it in the admin, at /admin/types/guest/entries/${ana.id}/delete: the page there says what to do.`;

  // Through two fields, and still one entry.
  add('booking', { wombat: 'Quokka', host: ana.id, numbat: ana.id });
  assert.equal(await remove(['guest']), `Not deleted: 1 entry this token can't see points at "Ana". ${next}`);

  // A removed field gets no advice of its own, and two types still make one sentence.
  const booking = store.getType('booking')!;
  const kept = booking.fields.filter((f) => f.key !== 'numbat').map(({ key, label, kind, target }) => ({ from: key, label, kind, required: false, target }));
  assert.ok(changeType(store, 'booking', { version: booking.version, label: 'Booking', fields: kept }).ok);
  add('booking', { host: ana.id });
  add('visit', { day: '2026-12-24', who: ana.id });
  assert.equal(await remove(['guest']), `Not deleted: 3 entries this token can't see point at "Ana". ${next}`);
  assert.equal(
    await remove(['guest', 'visit']),
    'Not deleted: 1 entry points at "Ana" through "Who". Change it first, then delete. It is: Ana. ' +
      `2 entries this token can't see also point at "Ana". ${next}`,
  );
  assert.ok(store.getEntry('guest', ana.id), 'still there');
});

test('a name borrowed from what the token can\'t open is no name, everywhere in a refusal', async (t) => {
  const { type, add, tokenFor, call, message } = await serve(t);
  type('Guest', [field('Name', 'text')]);
  type('Booking', [field('From', 'date'), ref('Guest', 'guest')]);
  type('Loan', [field('Thing', 'text'), field('Since', 'date'), ref('Booking', 'booking'), ref('Guest', 'guest')]);
  const ana = add('guest', { name: 'Ana' });
  const bo = add('guest', { name: 'Bo' });
  const dated = add('booking', { from: '2026-12-24', guest: ana.id });
  const bare = add('booking', { guest: ana.id });
  for (const booking of [dated, bare]) {
    add('loan', { thing: 'Drill', since: '2026-12-01', booking: booking.id, guest: ana.id });
    add('loan', { thing: 'Drill', since: '2026-12-02', booking: booking.id, guest: bo.id });
  }
  const remove = async (types: Opens, id: string) =>
    message(await call(tokenFor(types), 'DELETE', `/api/types/booking/entries/${id}?version=1`));

  // Ana and Bo would tell the two drills apart. The dates do it instead.
  const told = 'through "Booking". Change them first, then delete. They are: Drill (2026-12-01), Drill (2026-12-02).';
  assert.equal(await remove(['booking', 'loan'], dated.id), `Not deleted: 2 entries point at "2026-12-24" ${told}`);
  assert.equal(await remove(['booking', 'loan'], bare.id), `Not deleted: 2 entries point at "Untitled entry" ${told}`);
  assert.match(await remove(['booking'], dated.id), /^Not deleted: 2 entries this token can't see point at "2026-12-24"\./);
  // With guests ticked the names are back.
  assert.match(await remove(['booking', 'guest'], dated.id), /point at "Ana"\./);
});

test('the types of a token follow a rename, go with the token, and none listed means none', async (t) => {
  const { store, type, tokenFor, call } = await serve(t);
  type('Guest', [field('Name', 'text')]);
  type('Room', [field('Colour', 'text')]);
  const secret = tokenFor(['room', 'guest', 'room']);
  assert.deepEqual(store.listTokens()[0]!.types, ['guest', 'room'], 'as the types were made, each once');

  store.renameType('room', 'space');
  assert.deepEqual(store.listTokens()[0]!.types, ['guest', 'space']);
  assert.equal((await call(secret, 'GET', '/api/types/space/entries')).status, 200);
  assert.ok(store.deleteToken(store.listTokens()[0]!.id));

  const nothing = tokenFor([]);
  assert.equal((await call(nothing, 'GET', '/api/types')).text, '{"types":[]}');
  assert.equal((await call(nothing, 'GET', '/api/types/guest/entries')).status, 403);
  assert.throws(() => tokenFor(['nothing']), /FOREIGN KEY/);
  assert.equal(store.listTokens().length, 1, 'and no half-made token is left');
});

test('a type made while the body is on its way is not let through', async (t) => {
  const { base, store, type, tokenFor } = await serve(t);
  type('Guest', [field('Name', 'text')]);
  const body = JSON.stringify({ data: { name: 'Ana' } });
  const headers = { authorization: `Bearer ${tokenFor(['guest'])}`, 'content-type': 'application/json', 'content-length': body.length, expect: '100-continue' };
  const req = request({ host: base.hostname, port: base.port, method: 'POST', path: '/api/types/member/entries', headers });
  const status = new Promise<number>((resolve, reject) => {
    req.on('response', (res) => resolve(res.resume().statusCode!));
    req.on('error', reject);
  });
  req.flushHeaders();
  // Long enough for the headers to have been answered or not. Only then does the type appear, and then the body.
  await new Promise((done) => setTimeout(done, 200));
  type('Member', [field('Name', 'text')]);
  req.end(body);
  assert.equal(await status, 404);
  assert.equal(store.countEntries('member'), 0);
});

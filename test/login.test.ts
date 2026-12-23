// Logging in as somebody, and the page a link opens (#132). What's below the pages is in people.test.ts.

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { request } from 'node:http';
import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';
import sharp from 'sharp';
import { buildApp } from '../src/app.ts';
import { createEntry } from '../src/entries.ts';
import { addPerson, foldName, makeLink, setPassword } from '../src/people.ts';
import { openStore, type Person, type PersonKind } from '../src/store.ts';
import { createType } from '../src/types.ts';
import { Turns, WrongGuesses } from '../src/turns.ts';
import { start, withStore } from './server.ts';

const SERVER = 'correct horse';
const GOOD = 'a long password';
const HOST = 'localhost:3000';

async function setUp(t: TestContext, { wrongGuessDelayMs = 0 } = {}) {
  const store = openStore(join(mkdtempSync(join(tmpdir(), 'sallimmang-login-')), 'data.sqlite'));
  const app = buildApp({ store, password: SERVER, wrongGuessDelayMs });
  await app.ready();
  t.after(async () => {
    await app.close();
    store.close();
  });

  // One browser: it keeps the cookie it's given.
  function browser() {
    let cookie = '';
    const send = async (method: 'GET' | 'POST', url: string, form?: Record<string, string>) => {
      const headers: Record<string, string> = { host: HOST, origin: `http://${HOST}`, cookie };
      if (form) headers['content-type'] = 'application/x-www-form-urlencoded';
      const res = await app.inject({ method, url, headers, payload: form && new URLSearchParams(form).toString() });
      const set = res.headers['set-cookie'];
      if (set !== undefined) cookie = String(set).split(';')[0]!;
      return { status: res.statusCode, to: res.headers.location, html: res.body, set: set && String(set) };
    };
    return {
      get: (url: string) => send('GET', url),
      post: (url: string, form: Record<string, string> = {}) => send('POST', url, form),
      logIn: (name: string, password: string) => send('POST', '/admin/login', { name, password }),
      cookie: () => cookie,
    };
  }

  function add(name: string, kind: PersonKind = 'editor'): Person {
    const added = addPerson(store, { name, kind });
    assert.ok(added.ok);
    return added.person;
  }
  const linkOf = (person: Person) => `/admin/link/${makeLink(store, person.id, null)}`;
  async function withPassword(name: string, kind?: PersonKind): Promise<Person> {
    const person = add(name, kind);
    assert.ok((await setPassword(store, makeLink(store, person.id, null)!, GOOD)).ok);
    return person;
  }
  return { store, app, browser, add, linkOf, withPassword };
}

const says = (html: string) => html.replace(/<style>[\s\S]*?<\/style>/, '').replace(/<[^>]+>/g, '').replaceAll('&#39;', "'");

test('as long as there are no people, only the admin password is asked for, and nobody is named', async (t) => {
  const { browser, add } = await setUp(t);
  const one = browser();
  assert.doesNotMatch((await one.get('/admin/login')).html, /name="name"|owner/);
  assert.match(says((await one.post('/admin/login', { password: 'nope' })).html), /That password isn't right\. Check it and try again\./);
  assert.equal((await one.post('/admin/login', { password: SERVER })).to, '/admin');
  assert.doesNotMatch((await one.get('/admin')).html, /Server password/);

  add('Ana');
  assert.match((await one.get('/admin')).html, /Server password<\/li>/);
  const page = (await browser().get('/admin/login')).html;
  assert.match(page, /<input id="name" name="name"[^>]* autofocus>/);
  assert.match(says(page), /Leave it empty to use the server password\.[\s\S]*Forgot your password\? Ask an owner for a new link\./);
});

test('a link: looked at twice, a password chosen, logged in, and then it is dead', async (t) => {
  const { browser, add, linkOf } = await setUp(t);
  const link = linkOf(add('Bo <3'));
  const bo = browser();
  await bo.get(link);
  const page = await bo.get(link);
  assert.equal(page.status, 200);
  assert.match(page.html, /<h1>Choose a password for Bo &lt;3<\/h1>/);
  assert.match(page.html, /value="Bo &lt;3" autocomplete="username" readonly/);
  assert.doesNotMatch(says(page.html), /logged in/);

  const short = await bo.post(link, { password: 'ninechars', same: 'ninechars' });
  assert.equal(short.status, 422);
  assert.match(says(short.html), /That's 9 characters\. It needs 12 or more\./);
  const typo = await bo.post(link, { password: GOOD, same: `${GOOD}!` });
  assert.match(says(typo.html), /The two don't match\. Type both again\./);
  assert.ok(!short.html.includes('ninechars') && !typo.html.includes(GOOD));

  const set = await bo.post(link, { password: GOOD, same: GOOD });
  assert.equal(set.to, '/admin?password=set');
  const home = says((await bo.get(String(set.to))).html);
  assert.match(home, /Your password is set\./);
  assert.match(home, /Logged in as Bo &lt;3/);

  const other = 'another long one';
  for (const dead of [link, '/admin/link/nothing', '/admin/link/']) {
    for (const res of [await browser().get(dead), await browser().post(dead, { password: other, same: other })]) {
      assert.equal(res.status, 404);
      assert.match(says(res.html), /This link doesn't work any more\s+If you've set your password, log in\. If not, ask an owner for a new link\./, dead);
    }
  }
  assert.equal((await browser().logIn('BO  <3', GOOD)).status, 303);
});

test('Set password pressed twice logs in both times, and a used link is no way around the password or the wait', async (t) => {
  const { store, browser, add, linkOf } = await setUp(t, { wrongGuessDelayMs: 60_000 });
  const ana = add('Ana');
  const link = linkOf(ana);
  const set = (password: string) => browser().post(link, { password, same: password });
  // At the same moment, and again when the first answer is still on its way.
  for (const res of [...(await Promise.all([set(GOOD), set(GOOD)])), await set(GOOD)]) {
    assert.equal(res.to, '/admin?password=set');
    assert.ok(res.set);
  }
  assert.equal((await browser().get(link)).status, 404);
  const wrong = await set('another long one');
  assert.equal(wrong.status, 404);
  assert.equal(wrong.set, undefined);
  // That was a wrong password, so now even the right one waits.
  assert.equal((await set(GOOD)).status, 404);
  assert.equal((await browser().logIn('Ana', GOOD)).status, 429);
  const bo = add('Bo');
  const his = linkOf(bo);
  assert.equal((await browser().post(his, { password: GOOD, same: GOOD })).status, 303);
  store.takeOut(bo.id);
  assert.equal((await browser().post(his, { password: GOOD, same: GOOD })).status, 404);
});

test('a link opened while logged in as somebody else says so, and ends that login', async (t) => {
  const { browser, add, linkOf, withPassword } = await setUp(t);
  const ana = await withPassword('Ana');
  const link = linkOf(add('Bo'));
  const one = browser();
  await one.logIn('', SERVER);
  assert.match(says((await one.get(link)).html), /You're logged in with the server password\. This link is for Bo\. If you set a password here, you'll be logged in as Bo\./);
  await one.post('/admin/logout');
  await one.logIn('Ana', GOOD);
  assert.match(says((await one.get(link)).html), /You're logged in as Ana\. This link is for Bo\./);
  // The keyboard starts below that line, so the box it starts in says it, and again after a refusal.
  assert.match((await one.get(link)).html, /<p id="instead">You're logged in as[^]*aria-describedby="instead password-format" autofocus/);
  assert.match((await one.post(link, { password: 'short', same: 'short' })).html, /aria-describedby="refusal instead password-format" autofocus/);
  // Her own link has nobody to warn about.
  const own = (await one.get(linkOf(ana))).html;
  assert.doesNotMatch(says(own), /This link is for/);
  assert.match(own, /aria-describedby="password-format" autofocus/);

  const before = one.cookie();
  await one.post(link, { password: GOOD, same: GOOD });
  assert.match((await one.get('/admin')).html, /Logged in as <\/span>Bo</);
  assert.notEqual(before, one.cookie());
});

test('what somebody does is theirs, and what the server password does is the admin', async (t) => {
  const { store, browser, withPassword } = await setUp(t);
  assert.ok(createType(store, { label: 'Tool', fields: [{ label: 'Name', kind: 'text', required: true }] }).ok);
  const ana = await withPassword('Ana', 'owner');
  const by = { person: ana.id, name: 'Ana' };
  const hers = browser();
  await hers.logIn('ana', GOOD);
  const boss = browser();
  await boss.logIn('', SERVER);
  const tools = '/admin/types/tool/entries';
  const first = '3f2b8c1a-9d4e-4b7a-8c11-2e5f6a7b8c9d';
  const saw = `${tools}/${first}`;

  await hers.post(tools, { id: first, f_name: 'Saw' });
  assert.deepEqual(store.savedBy('tool', first), by);
  await boss.post(saw, { version: '1', f_name: 'Big saw' });
  assert.equal(store.savedBy('tool', first), 'admin');
  await hers.post(saw, { version: '2', f_name: 'Small saw' });
  await hers.post(`${saw}/saves/1`, { version: '3' });
  assert.equal(store.getEntry('tool', first)?.data.name, 'Saw');
  assert.deepEqual(store.savedBy('tool', first), by);
  assert.match((await boss.get(`${saw}/saves`)).html, /by Ana/);
  await hers.post(`${saw}/delete`, { version: '4' });
  assert.deepEqual(store.getDeleted('tool', first)?.by, by);
  await hers.post(`${tools}/deleted/${first}`, { version: '4' });
  assert.deepEqual(store.savedBy('tool', first), by);

  await hers.post(`${tools}/paste/yes`, { id: '3f2b8c1a-9d4e-4b7a-8c11-2e5f6a7b8c9e', text: 'Name\nPlane' });
  const plane = store.listEntries('tool', { limit: 10 }).entries.find((entry) => entry.data.name === 'Plane')!;
  assert.deepEqual(store.savedBy('tool', plane.id), by);

  await hers.post('/admin/tokens', { name: 'site', access: 'read', types: 'tool' });
  await boss.post('/admin/tokens', { name: 'boss', access: 'read', types: 'tool' });
  assert.deepEqual(Object.fromEntries(store.listTokens().map((token) => [token.name, token.by])), { site: by, boss: 'admin' });
});

test('taken out while a picture is being made smaller: nothing is saved', async (t) => {
  const { store, app, browser, withPassword } = await setUp(t);
  assert.ok(createType(store, { label: 'Tool', fields: [{ label: 'Name', kind: 'text', required: true }, { label: 'Photo', kind: 'picture', required: false }] }).ok);
  const ana = await withPassword('Ana');
  const hers = browser();
  await hers.logIn('Ana', GOOD);
  const form = new FormData();
  form.set('f_name', 'Saw');
  const photo = await sharp({ create: { width: 3000, height: 2000, channels: 3, background: '#c84' } }).jpeg().toBuffer();
  form.set('file_photo', new File([new Uint8Array(photo)], 'saw.jpg'));
  const body = new Response(form);
  const headers = { host: HOST, origin: `http://${HOST}`, cookie: hers.cookie(), 'content-type': body.headers.get('content-type')! };
  let looks = 0;
  const really = store.sessionPerson.bind(store);
  // Out right after the look that let the form in.
  store.sessionPerson = (hash) => {
    const person = really(hash);
    if (++looks === 2) store.takeOut(ana.id);
    return person;
  };
  const res = await app.inject({ method: 'POST', url: '/admin/types/tool/entries', headers, payload: Buffer.from(await body.arrayBuffer()) });
  assert.equal(res.statusCode, 401);
  assert.match(says(res.body), /You were logged out, so nothing was saved or changed\./);
  assert.equal(store.countEntries('tool'), 0);
});

test('taken out or given a new password: the next click asks for a login, a form is kept, and logging in needs the new one', async (t) => {
  const { store, browser, withPassword, linkOf } = await setUp(t);
  const ana = await withPassword('Ana');
  const hers = browser();
  await hers.logIn('Ana', GOOD);
  const phone = browser();
  await phone.post(linkOf(ana), { password: 'another long one', same: 'another long one' });
  assert.equal((await hers.get('/admin')).to, '/admin/login');
  assert.equal((await hers.logIn('Ana', GOOD)).status, 401);

  store.takeOut(ana.id);
  const kept = await phone.post('/admin/types', { type_label: 'Tool' });
  assert.equal(kept.status, 401);
  assert.match(kept.html, /Send again/);
  assert.match(says((await phone.logIn('Ana', 'another long one')).html), /That name and password don't go together\. Check both\./);
});

test('logging out, or in as somebody else, ends the login there was', async (t) => {
  const { browser, withPassword, app } = await setUp(t);
  await withPassword('Ana');
  await withPassword('Bo');
  const one = browser();
  const opens = async (cookie: string) => (await app.inject({ url: '/admin', headers: { host: HOST, cookie } })).statusCode === 200;
  const cookies: string[] = [];
  for (const [name, password] of [['Ana', GOOD], ['', SERVER], ['Bo', GOOD]] as const) {
    await one.logIn(name, password);
    cookies.push(one.cookie());
    assert.deepEqual(await Promise.all(cookies.map(opens)), cookies.map((cookie) => cookie === one.cookie()));
  }
  await one.post('/admin/logout');
  assert.deepEqual(await Promise.all(cookies.map(opens)), [false, false, false]);
});

test("a person's cookie outlives the browser, the server password's doesn't", async (t) => {
  const { browser, withPassword } = await setUp(t);
  await withPassword('Ana');
  assert.match((await browser().logIn('Ana', GOOD)).set!, /HttpOnly; SameSite=Lax; Path=\/admin; Max-Age=34560000$/);
  assert.match((await browser().logIn('', SERVER)).set!, /Path=\/admin$/);
});

test('a wrong password makes only that name wait, in capitals too, and a name nobody has waits the same', async (t) => {
  const { browser, withPassword } = await setUp(t, { wrongGuessDelayMs: 60_000 });
  await withPassword('Ana');
  await withPassword('Bo');
  const one = browser();
  for (const name of ['Ana', 'Nobody']) {
    const wrong = await one.logIn(name, 'nope');
    assert.equal(wrong.status, 401);
    assert.match(says(wrong.html), /That name and password don't go together\. Check both\./);
    assert.match(wrong.html, new RegExp(`value="${name}"`));
    assert.match(wrong.html, /<input id="password"[^>]* aria-describedby="refusal" autofocus>/);
    const waits = await one.logIn(name.toUpperCase(), GOOD);
    assert.equal(waits.status, 429);
    assert.match(says(waits.html), /Too many wrong passwords\. Wait a few seconds and try again\./);
  }
  const server = await one.logIn(' ', 'nope');
  assert.match(says(server.html), /That isn't the server password\. If you have your own, put your name in too\./);
  assert.equal((await one.logIn('', SERVER)).status, 429);
  assert.equal((await one.logIn('Bo', GOOD)).status, 303);
  assert.equal((await one.logIn('x'.repeat(5000), GOOD)).status, 401);
});

test('twenty guesses at once under one name: one is checked', async (t) => {
  const { browser, withPassword } = await setUp(t, { wrongGuessDelayMs: 60_000 });
  await withPassword('Ana');
  const statuses = await Promise.all(Array.from({ length: 20 }, async (_, i) => (await browser().logIn('Ana', i === 19 ? GOOD : `guess ${i}`)).status));
  assert.deepEqual(statuses.sort(), [401, ...Array(19).fill(429)]);
});

test('a flood of names is told to come back, and the server password still gets in', async (t) => {
  const { browser, add } = await setUp(t);
  add('Ana');
  const flood = Array.from({ length: 80 }, (_, i) => browser().logIn(`name ${i}`, 'guess'));
  const boss = await browser().logIn('', SERVER);
  assert.equal(boss.status, 303);
  const statuses = (await Promise.all(flood)).map((res) => res.status);
  // Two being checked and fifty waiting, and maybe one that was done before the last ones came.
  assert.ok(statuses.filter((status) => status === 401).length >= 52, statuses.join());
  assert.ok(statuses.filter((status) => status === 503).length > 0, statuses.join());
});

test('two at a time, never two of one name, and one that fails lets the next one in', async () => {
  const turns = new Turns();
  const now: string[] = [];
  let most = 0;
  const work = (name: string) =>
    turns.take(name, async () => {
      assert.ok(!now.includes(name));
      now.push(name);
      most = Math.max(most, now.length);
      await new Promise((resolve) => setTimeout(resolve, 5));
      now.splice(now.indexOf(name), 1);
      if (name === 'a') throw new Error('no');
      return name;
    });
  const all = await Promise.allSettled(['a', 'a', 'a', 'b', 'c', 'b'].map(work));
  assert.deepEqual(all.map((one) => one.status), ['rejected', 'rejected', 'rejected', 'fulfilled', 'fulfilled', 'fulfilled']);
  assert.equal(most, 2);
});

test('a stop does not wait for the line', async (t) => {
  const { app, browser, add } = await setUp(t);
  add('Ana');
  const line = Promise.all(Array.from({ length: 40 }, (_, i) => browser().logIn(`name ${i}`, 'guess')));
  await new Promise((resolve) => setTimeout(resolve, 20));
  await app.close();
  const statuses = (await line).map((res) => res.status);
  assert.ok(statuses.filter((status) => status === 503).length >= 30, statuses.join());
});

test('the wait grows, a right one clears it, and only so many names are remembered', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 0 });
  const guesses = new WrongGuesses(1000);
  for (let i = 1; i <= 12; i++) {
    guesses.wrong('ana');
    const wait = Math.min(i, 10) * 1000;
    t.mock.timers.tick(wait - 1);
    assert.ok(guesses.mustWait('ana'));
    t.mock.timers.tick(1);
    assert.ok(!guesses.mustWait('ana'));
  }
  guesses.wrong('ana');
  guesses.right('ana');
  assert.ok(!guesses.mustWait('ana'));
  guesses.wrong('first');
  for (let i = 0; i < 10_000; i++) guesses.wrong(`n${i}`);
  assert.ok(!guesses.mustWait('first'));
  assert.ok(guesses.mustWait('n0'));
});

test('names nobody has, as long as they get, do not fill the memory', () => {
  setFlagsFromString('--expose-gc');
  const gc = runInNewContext('gc') as () => void;
  const guesses = new WrongGuesses(1000);
  gc();
  const before = process.memoryUsage().heapUsed;
  // This one letter folds into eighteen.
  for (let i = 0; i < 1000; i++) guesses.wrong(foldName(`${i}${'\ufdfa'.repeat(590)}`));
  gc();
  const kept = process.memoryUsage().heapUsed - before;
  assert.ok(kept < 5_000_000, `${kept} bytes for 1,000 names`);
  assert.ok(guesses.mustWait(foldName(`0${'\ufdfa'.repeat(590)}`)));
});

test('something breaks while a password is being sent: it is not in the page that says so', async (t) => {
  const { store, browser, add, linkOf } = await setUp(t);
  const link = linkOf(add('Ana'));
  const one = browser();
  store.passwordOf = () => { throw new Error('the disk'); };
  store.acceptInvite = () => { throw new Error('the disk'); };
  for (const res of [await one.post(link, { password: GOOD, same: GOOD }), await one.logIn('Ana', GOOD)]) {
    assert.equal(res.status, 500);
    assert.doesNotMatch(res.html, /name="again"/);
    assert.ok(!res.html.includes(Buffer.from(new URLSearchParams({ password: GOOD }).toString()).toString('base64url').slice(0, 12)));
  }
});

test('on the real server: a login is still good after a restart, and no secret is in the log', async (t) => {
  const file = join(mkdtempSync(join(tmpdir(), 'sallimmang-login-')), 'data.sqlite');
  const secret = withStore(file, (store) => {
    const added = addPerson(store, { name: 'Ana', kind: 'owner' });
    assert.ok(added.ok);
    assert.ok(createType(store, { label: 'Tool', fields: [{ label: 'Name', kind: 'text', required: true }] }).ok);
    assert.ok(createEntry(store, 'tool', { name: 'Saw' }).ok);
    return makeLink(store, added.person.id, null)!;
  });
  const first = await start(t, file);
  const post = (base: string, path: string, form: Record<string, string>) =>
    fetch(base + path, { method: 'POST', headers: { origin: base }, body: new URLSearchParams(form), redirect: 'manual' });
  for (const path of [secret, `${secret}/more`, `${secret}?utm=1`, `%2e${secret}`]) await fetch(`${first.base}/admin/link/${path}`);
  // Slightly off. None of them uses the link up.
  const encoded = `${secret.slice(0, 20)}%${secret.charCodeAt(20).toString(16)}${secret.slice(21)}`;
  const off = ['/Admin/link/', '//admin/link/', '/admin//link/', '/admin/%6Cink/', '/admin/link', '/link/', '/', '/api/', '/pictures/', '/?next=/admin/%6cink/'];
  for (const path of off) await sendRaw(first.base, `${path}${secret}`);
  await sendRaw(first.base, `/admin/%6Cink/${encoded}`);
  await post(first.base, `/admin/link/${secret}`, { password: 'short', same: 'short' });
  const set = await post(first.base, `/admin/link/${secret}`, { password: GOOD, same: GOOD });
  assert.equal(set.status, 303);
  const cookie = set.headers.getSetCookie()[0]!.split(';')[0]!;
  await first.stop();
  const said = first.output();
  assert.match(said, /"url":"\/admin\/link\/\[left out\]"/);
  for (const hidden of [secret, GOOD, encodeURIComponent(GOOD), cookie.split('=')[1]!, secret.slice(21)]) assert.ok(!said.includes(hidden), said);

  const second = await start(t, file);
  assert.equal((await fetch(`${second.base}/admin/types/tool/entries`, { headers: { cookie } })).status, 200);
  // The answer can be here before the line in the log is.
  await second.stop();
  assert.match(second.output(), /"method":"GET","url":"\/admin\/types\/tool\/entries","host":"[^"]+","remoteAddress":"127\.0\.0\.1","remotePort":\d+/);
});

// The address as it's written here. `fetch` tidies some of them up first.
function sendRaw(base: string, path: string): Promise<number> {
  return new Promise((resolve, reject) => {
    const { hostname, port } = new URL(base);
    request({ hostname, port, path }, (res) => res.resume().on('end', () => resolve(res.statusCode!))).on('error', reject).end();
  });
}

test('a used link stops logging in after a minute', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { browser, add, linkOf } = await setUp(t);
  const link = linkOf(add('Ana'));
  const set = () => browser().post(link, { password: GOOD, same: GOOD });
  assert.equal((await set()).status, 303);
  t.mock.timers.tick(59_000);
  assert.equal((await set()).status, 303);
  t.mock.timers.tick(1000);
  assert.equal((await set()).status, 404);
});

// The People page (#132): adding somebody, the link they get, and one person's page. What's below it is in people.test.ts.

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildApp } from '../src/app.ts';
import { addPerson, linkFor, logIn, makeLink, setPassword } from '../src/people.ts';
import { openStore, type PersonKind } from '../src/store.ts';
import { issueToken } from '../src/tokens.ts';

const SERVER = 'correct horse';
const GOOD = 'a long password';
const HOST = 'recipes.example.com';

async function setUp(t: TestContext) {
  const store = openStore(join(mkdtempSync(join(tmpdir(), 'sallimmang-people-page-')), 'data.sqlite'));
  const app = buildApp({ store, password: SERVER, wrongGuessDelayMs: 0 });
  await app.ready();
  t.after(async () => {
    await app.close();
    store.close();
  });

  function browser(cookie: string, host = HOST) {
    const send = async (method: 'GET' | 'POST', url: string, form?: Record<string, string>) => {
      const headers: Record<string, string> = { host, origin: `http://${host}`, cookie };
      if (form) headers['content-type'] = 'application/x-www-form-urlencoded';
      const res = await app.inject({ method, url, headers, payload: form && new URLSearchParams(form).toString() });
      const link = /<input id="link"[^>]* value="([^"]*)" readonly/.exec(res.body)?.[1];
      return { status: res.statusCode, to: String(res.headers.location ?? ''), html: res.body, link, set: res.headers['set-cookie'] };
    };
    return { get: (url: string) => send('GET', url), post: (url: string, form: Record<string, string>) => send('POST', url, form) };
  }
  async function person(name: string, kind: PersonKind, by: number | null = null) {
    const added = addPerson(store, { name, kind });
    assert.ok(added.ok);
    assert.ok((await setPassword(store, makeLink(store, added.person.id, by)!, GOOD)).ok);
    return { id: added.person.id, ...browser(`sallimmang_admin=${await logIn(store, name, GOOD)}`) };
  }
  const res = await browser('').post('/admin/login', { password: SERVER });
  const cookie = String(res.set).split(';')[0]!;
  return { store, person, browser, cookie, server: browser(cookie) };
}

const says = (html: string) => html.replace(/<style>[\s\S]*?<\/style>/, '').replace(/<[^>]+>/g, '').replaceAll('&#39;', "'").replace(/\s+/g, ' ');
const hidden = (html: string, name: string) => new RegExp(`name="${name}" value="([^"]*)"`).exec(html)![1]!;
const secretIn = (link: string | undefined) => link!.split('/').at(-1)!;

test('the first person: added, sent a link, in with their own password', async (t) => {
  const { store, server, browser } = await setUp(t);
  assert.match(says((await server.get('/admin')).html), /Everyone who edits shares this password\. Give each of them their own under People\./);
  const page = await server.get('/admin/people');
  assert.match(page.html, /value="editor" checked/);
  assert.match(says(page.html), /Nobody yet\./);

  const made = await server.post('/admin/people', { form: hidden(page.html, 'form'), name: ' Bo <3 ', kind: 'editor' });
  assert.equal(made.status, 200);
  assert.match(made.link!, /^http:\/\/recipes\.example\.com\/admin\/link\/[\w-]{43}$/);
  assert.match(says(made.html), /Send this to Bo &lt;3\. It works once, for 7 days, and anyone who has it can set Bo &lt;3's password\. Leave this page and it can't be shown again\./);
  assert.doesNotMatch(says(made.html), /only works on this computer/);
  assert.match(says((await server.get('/admin/people')).html), /Bo &lt;3, Editor\. No password yet, link good until \d+ \w+/);
  assert.doesNotMatch((await server.get('/admin')).html, /shares this password/);

  const link = new URL(made.link!).pathname;
  assert.equal((await browser('').post(link, { password: GOOD, same: GOOD })).to, '/admin?password=set');
  assert.equal(store.listPeople()[0]!.kind, 'editor');
  assert.match(says((await server.get('/admin/people')).html), /Bo &lt;3, Editor /);
});

test('on this computer only: the link says others need another address', async (t) => {
  const { browser, cookie } = await setUp(t);
  for (const [i, host] of ['localhost:3000', '127.0.0.1:3000', '[::1]:3000'].entries()) {
    const page = await browser(cookie, host).post('/admin/people', { form: host, name: `Bo ${i}`, kind: 'editor' });
    assert.match(says(page.html), /This address only works on this computer\. Open the admin at the address others use and make a new link\./, host);
  }
});

test('the same form twice is the same link, and never a second person', async (t) => {
  const { store, server } = await setUp(t);
  const form = hidden((await server.get('/admin/people')).html, 'form');
  const bo = { form, name: 'Bo', kind: 'editor' };
  const first = await server.post('/admin/people', bo);
  const again = await server.post('/admin/people', bo);
  assert.equal(again.status, 200);
  assert.equal(again.link, first.link);
  assert.equal(store.listPeople().length, 1);
  assert.ok(linkFor(store, secretIn(first.link)));

  // Back, and somebody else typed into it, or the other kind picked.
  const chi = await server.post('/admin/people', { ...bo, name: 'Chi' });
  assert.equal(chi.status, 200);
  assert.notEqual(chi.link, first.link);
  const changed = await server.post('/admin/people', { ...bo, kind: 'owner' });
  assert.equal(changed.status, 422);
  assert.match(says(changed.html), /There's already someone called Bo\. Add something to tell them apart\./);
  assert.ok(linkFor(store, secretIn(first.link)));

  // What's in the form isn't enough to know the link.
  assert.ok(!first.link!.includes(form));
  // Used up: loading the page again doesn't bring it back to life.
  assert.ok((await setPassword(store, secretIn(first.link), GOOD)).ok);
  assert.equal((await server.post('/admin/people', bo)).status, 422);
  assert.equal(linkFor(store, secretIn(first.link)), undefined);
});

test('a form from before never makes the same link twice, whatever became of the person since', async (t) => {
  const { store, server } = await setUp(t);
  const bo = { form: 'sent before', name: 'Bo', kind: 'editor' };
  const first = await server.post('/admin/people', bo);
  const { id } = store.listPeople()[0]!;
  await server.post(`/admin/people/${id}`, { name: 'Bo Kim' });
  // The link still works, and it's still the same person's.
  assert.equal((await server.post('/admin/people', bo)).link, first.link);
  // The other kind picked, and then the link used: there's no Bo now, and the old Bo has this link.
  const refused = /This form was sent before, so nobody was added\. If they still have to be, press the button again\./;
  assert.match(says((await server.post('/admin/people', { ...bo, kind: 'owner' })).html), refused);
  assert.ok((await setPassword(store, secretIn(first.link), GOOD)).ok);
  const late = await server.post('/admin/people', bo);
  assert.equal(late.status, 422);
  assert.match(says(late.html), refused);
  assert.equal(store.listPeople().length, 1);
  const again = await server.post('/admin/people', { ...bo, form: hidden(late.html, 'form') });
  assert.equal(again.status, 200);
  assert.notEqual(again.link, first.link);

  // The same for a new link, once nothing about the person tells the two moments apart: no password and no link.
  const cleo = addPerson(store, { name: 'Cleo', kind: 'editor' });
  assert.ok(cleo.ok);
  const dee = addPerson(store, { name: 'Dee', kind: 'owner' });
  assert.ok(dee.ok);
  const at = `/admin/people/${cleo.person.id}`;
  const page = await server.get(at);
  const form = { form: hidden(page.html, 'form'), seen: hidden(page.html, 'seen') };
  const one = await server.post(at, form);
  makeLink(store, cleo.person.id, dee.person.id);
  store.changeKind(dee.person.id, 'editor');
  assert.equal(hidden((await server.get(at)).html, 'seen'), form.seen);
  assert.equal((await server.post(at, form)).status, 422);
  assert.equal(linkFor(store, secretIn(one.link)), undefined);
});

test('names that are refused, with what was typed still there', async (t) => {
  const { store, server } = await setUp(t);
  const gone = addPerson(store, { name: 'Dee', kind: 'editor' });
  assert.ok(gone.ok);
  store.takeOut(gone.person.id);
  for (const [name, why] of [
    ['', /A person needs a name\. Type one\./],
    ['x'.repeat(61), /A name takes up to 60 characters\./],
    ['ﷺ'.repeat(5000), /A name takes up to 60 characters\./],
    ['The  Admin', /The pages already use that for something else\. Pick another name\./],
    ['SOMEONE', /The pages already use that/],
    ['server password', /The pages already use that/],
    ['dee', /Dee was taken out, and the name stays theirs\. Add something to tell them apart\./],
  ] as const) {
    const res = await server.post('/admin/people', { form: 'x', name, kind: 'owner' });
    assert.equal(res.status, 422, name);
    assert.match(says(res.html), why);
    assert.match(res.html, /value="owner" checked/);
    assert.ok(res.html.includes(`value="${name}" autocomplete="off" required aria-describedby="refusal"`), name);
  }
  assert.equal(store.listPeople().length, 1);
});

test('a new link: twice is once, the old password works until it is used, and an old page makes none', async (t) => {
  const { store, person, server } = await setUp(t);
  const bo = await person('Bo', 'editor');
  const at = `/admin/people/${bo.id}`;
  const page = await server.get(at);
  assert.match(says(page.html), /Their password works until they use it\./);
  const form = { form: hidden(page.html, 'form'), seen: hidden(page.html, 'seen') };
  const other = await server.get(at);

  const first = await server.post(at, form);
  assert.equal((await server.post(at, form)).link, first.link);
  assert.ok(await logIn(store, 'Bo', GOOD));
  assert.match(says((await server.get(at)).html), /It takes the place of the link made \d+ \w+, which stops working\./);

  // Another owner had the page open since before.
  const late = { form: hidden(other.html, 'form'), seen: hidden(other.html, 'seen') };
  const refused = await server.post(at, late);
  assert.equal(refused.status, 422);
  assert.match(says(refused.html), /No new link was made\. Since this page was opened, Bo set a password or got another link\. If a new one is still needed, press the button again\./);
  // No box to go to, so the keyboard goes to the refusal.
  assert.match(refused.html, /<div role="alert" tabindex="-1" autofocus>/);
  assert.ok(linkFor(store, secretIn(first.link)));
  // Pressed again, it's one.
  const second = await server.post(at, { form: hidden(refused.html, 'form'), seen: hidden(refused.html, 'seen') });
  assert.equal(second.status, 200);
  assert.equal(linkFor(store, secretIn(first.link)), undefined);

  // Used, and then the page with the link is loaded again.
  assert.ok((await setPassword(store, secretIn(second.link), GOOD)).ok);
  const reloaded = await server.post(at, { form: hidden(refused.html, 'form'), seen: hidden(refused.html, 'seen') });
  assert.equal(reloaded.status, 422);
  assert.equal(linkFor(store, secretIn(second.link)), undefined);
});

test('a new name is new everywhere, taking somebody else\'s is not possible, and capitals can change', async (t) => {
  const { store, person, server } = await setUp(t);
  const bo = await person('Bo', 'editor');
  await person('Ana', 'owner');
  const at = `/admin/people/${bo.id}`;
  assert.equal((await server.post(at, { name: 'BO' })).to, `${at}?saved=1`);
  assert.match(says((await server.get(`${at}?saved=1`)).html), /Saved\./);
  const taken = await server.post(at, { name: 'ANA' });
  assert.equal(taken.status, 422);
  assert.match(says(taken.html), /There's already someone called Ana\./);
  assert.match(taken.html, /<h1>BO<\/h1>[^]*value="ANA" autocomplete/);
  assert.equal((await server.post(at, { name: 'admin' })).status, 422);
  await server.post(at, { name: 'Bo Kim' });
  assert.equal(await logIn(store, 'Bo', GOOD), undefined);
  assert.ok(await logIn(store, 'bo kim', GOOD));
  assert.match((await bo.get('/admin')).html, /Bo Kim<\/li>/);
});

test('made an editor: their unused links end, their own stays, and they are out of the owners\' pages', async (t) => {
  const { store, person, server } = await setUp(t);
  const ana = await person('Ana', 'owner');
  const at = `/admin/people/${ana.id}`;
  const made = await ana.post('/admin/people', { form: 'x', name: 'Bo', kind: 'owner' });
  const own = await ana.get(at);
  const herself = await ana.post(at, { form: hidden(own.html, 'form'), seen: hidden(own.html, 'seen') });
  const chi = await server.post('/admin/people', { form: 'x', name: 'Chi', kind: 'editor' });
  issueToken(store, { name: 'site', access: 'read', types: 'every', by: { person: ana.id, name: 'Ana' } });

  const page = says((await server.get(at)).html);
  assert.match(page, /Ana is an owner\. An editor only adds and changes entries\./);
  assert.match(page, /Links they made that nobody has used stop working: Bo\. Tokens they made keep working: site\./);
  assert.equal((await server.post(at, { kind: 'editor' })).status, 303);
  assert.match(says((await server.get(at)).html), /Ana is an editor\. An owner also does types, tokens, people and deleting for good\./);
  assert.equal(linkFor(store, secretIn(made.link)), undefined);
  assert.ok(linkFor(store, secretIn(herself.link)));
  assert.ok(linkFor(store, secretIn(chi.link)));
  assert.equal((await ana.get('/admin/people')).status, 403);
  assert.match(says((await server.get('/admin/people')).html), /Bo, Owner\. No password yet, link ran out/);
  // Pressed twice, or two owners at once.
  assert.equal((await server.post(at, { kind: 'editor' })).status, 303);
  await server.post(at, { kind: 'owner' });
  assert.equal((await ana.get('/admin/people')).status, 200);
});

test('your own page: no button to change what you are, and no way around that', async (t) => {
  const { store, person } = await setUp(t);
  const ana = await person('Ana', 'owner');
  const page = await ana.get(`/admin/people/${ana.id}`);
  assert.match(says(page.html), /Another owner can make you an editor or take you out\./);
  assert.match(says(page.html), /Your password works until you use it\./);
  assert.doesNotMatch(page.html, /name="kind"/);
  assert.equal((await ana.post(`/admin/people/${ana.id}`, { kind: 'editor' })).status, 422);
  assert.equal(store.getPerson(ana.id)!.kind, 'owner');
});

test('somebody taken out is last on the list, and their page changes nothing', async (t) => {
  const { store, person, server } = await setUp(t);
  const ana = await person('Ana', 'owner');
  await person('Bo', 'editor');
  store.takeOut(ana.id);
  assert.match(says((await server.get('/admin/people')).html), /Bo, EditorAna, Owner\. Taken out \d+ \w+/);
  const at = `/admin/people/${ana.id}`;
  assert.doesNotMatch((await server.get(at)).html, /action="\/admin\/people/);
  const before = JSON.stringify([store.listPeople(), store.listInvites()]);
  for (const form of [{ name: 'New' }, { kind: 'editor' }, { form: 'x', seen: 'x' }]) {
    const res = await server.post(at, form as unknown as Record<string, string>);
    assert.equal(res.status, 422);
    assert.match(says(res.html), /Ana was taken out, so nothing was changed\./);
  }
  assert.equal(JSON.stringify([store.listPeople(), store.listInvites()]), before);
  for (const id of ['0', '99', '1e0', 'x', '%20']) assert.equal((await server.get(`/admin/people/${id}`)).status, 404, id);
});

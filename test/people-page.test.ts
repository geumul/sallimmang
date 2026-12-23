// The People page (#132): adding somebody, the link they get, and one person's page. What's below it is in people.test.ts.

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildApp } from '../src/app.ts';
import { addPerson, letBackIn, linkFor, logIn, makeLink, setPassword } from '../src/people.ts';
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
// What a screen reader says after the button: by Tab nobody hears the lines before it.
const buttonSays = (html: string) =>
  /<button aria-describedby="([^"]*)"/.exec(html)![1]!.split(' ').map((id) => says(new RegExp(`id="${id}">([^]*?)</(p|div)>`).exec(html)![1]!)).join(' ');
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
    ['dee', /Dee was taken out\. Let them back in from their page\. If it's somebody else, add something to tell them apart\./],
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
  assert.match(page, /If you make them an editor, links they made that nobody has used stop working: Bo\. Tokens they made keep working: site\./);
  assert.equal((await server.post(at, { kind: 'editor' })).status, 303);
  assert.match(says((await server.get(at)).html), /Ana is an editor\. An owner also does types, tokens, people and deleting for good\./);
  assert.equal(linkFor(store, secretIn(made.link)), undefined);
  assert.ok(linkFor(store, secretIn(herself.link)));
  assert.ok(linkFor(store, secretIn(chi.link)));
  assert.equal((await ana.get('/admin/people')).status, 403);
  assert.match(says((await server.get('/admin/people')).html), /Bo, Owner\. No password yet, no working link/);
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

test('somebody taken out is last on the list, and nothing about them changes until they are back in', async (t) => {
  const { store, person, server } = await setUp(t);
  const ana = await person('Ana', 'owner');
  await person('Bo', 'editor');
  store.takeOut(ana.id);
  assert.match(says((await server.get('/admin/people')).html), /Bo, EditorAna, Owner\. Taken out \d+ \w+/);
  const at = `/admin/people/${ana.id}`;
  const page = says((await server.get(at)).html);
  assert.match(page, /Owner\. Taken out \d+ \w+\. Let Ana back in You get a new link for them, and they choose a new password with it\. The old one stays dead\./);
  assert.doesNotMatch(page, /What Ana left|Save name|Make a new link/);
  const before = JSON.stringify([store.listPeople(), store.listInvites()]);
  for (const form of [{ name: 'New' }, { kind: 'editor' }, { form: 'x', seen: 'x' }]) {
    const res = await server.post(at, form as unknown as Record<string, string>);
    assert.equal(res.status, 422);
    assert.match(says(res.html), /Ana was taken out, so nothing was changed\./);
  }
  assert.equal(JSON.stringify([store.listPeople(), store.listInvites()]), before);
  for (const id of ['0', '99', '1e0', 'x', '%20']) {
    assert.equal((await server.get(`/admin/people/${id}`)).status, 404, id);
    assert.equal((await server.get(`/admin/people/${id}/out`)).status, 404, id);
    assert.equal((await server.post(`/admin/people/${id}/out`, { out: 'yes' })).status, 404, id);
  }
});

const mark = (token: { id: number; created: string }) => `${token.id} ${token.created}`;

test('taking somebody out: the page says what goes with them, nothing is ticked, and what is left stays on their page', async (t) => {
  const { store, person, server } = await setUp(t);
  const ana = await person('Ana', 'owner');
  const bo = await person('Bo', 'owner', ana.id);
  const cleo = await person('Cleo', 'editor', ana.id);
  const dee = await person('Dee', 'editor', bo.id);
  await ana.post('/admin/people', { form: 'for eve', name: 'Eve', kind: 'editor' });
  const by = { person: ana.id, name: 'Ana' };
  const site = issueToken(store, { name: 'website', access: 'read', types: 'every', by }).token;
  const script = issueToken(store, { name: 'script', access: 'read', types: 'every', by }).token;
  issueToken(store, { name: 'ours', access: 'read', types: 'every', by: 'admin' });
  issueToken(store, { name: 'from bo', access: 'read', types: 'every', by: { person: bo.id, name: 'Bo' } });
  const at = `/admin/people/${ana.id}`;
  assert.match((await server.get(at)).html, new RegExp(`action="${at}/out"><button>Take out Ana<`));

  const ask = await server.get(`${at}/out`);
  const words = says(ask.html);
  assert.match(words, /Ana is logged out on their next click and can't log in\. Their name stays on what they saved\. Their unused links stop working: Eve\./);
  assert.match(words, /Delete website, made \d+ \w+\. Whatever uses it stops working\./);
  // The newest first.
  assert.match(words, /People whose password Ana may know Tick people even if they're staying, and let them back in after\./);
  assert.match(words, /Take out Cleo too, password set \d+ \w+ Take out Bo too, password set \d+ \w+ Take out Dee too, link made by Bo, password set/);
  assert.match(words, /If Ana knows the server password, change that too, and check the tokens and links made with it\./);
  assert.doesNotMatch(words, /before people had names|ours|Your own password/);
  assert.doesNotMatch(ask.html, /type="checkbox"[^>]*checked/);
  assert.equal(store.getPerson(ana.id)!.out, null);

  const form = { out: 'yes', token: mark(site), person: String(bo.id) };
  const done = await server.post(`${at}/out`, form);
  assert.equal(done.status, 303);
  assert.equal((await ana.get('/admin')).status, 303);
  assert.equal((await bo.get('/admin')).status, 303);
  assert.equal((await cleo.get('/admin')).status, 200);
  assert.deepEqual(store.listTokens().map((token) => token.name), ['script', 'ours', 'from bo']);
  assert.deepEqual(store.listInvites(), []);
  const after = await server.get(done.to);
  assert.match(says(after.html), /Ana is taken out\. Also taken out: Bo\. Whoever's staying can be let back in from their page\. Bo made things too\. Check Bo's page\./);
  assert.match(after.html, new RegExp(`Also taken out: <a href="/admin/people/${bo.id}">Bo</a>\\.`));
  assert.match(says(after.html), /What Ana left Tokens Ana made Delete script, .* Take out Cleo too, .* Take out Dee too, .* Delete and take out what I ticked/);

  // A second press, and the same words.
  const was = JSON.stringify([store.listPeople(), store.listTokens()]);
  const twice = await server.post(`${at}/out`, form);
  assert.equal(twice.to, done.to);
  assert.equal(JSON.stringify([store.listPeople(), store.listTokens()]), was);

  // What's left, from there. A token made since the page was opened shows up, and nothing goes that wasn't ticked.
  const none = await server.post(`${at}/out`, {});
  assert.equal(none.status, 422);
  assert.match(says(none.html), /Nothing was ticked, so nothing was changed\. Tick what should go, then press the button again\./);
  const rest = await server.post(`${at}/out`, { token: mark(script), person: String(cleo.id) });
  assert.equal((await dee.get('/admin')).status, 200);
  await server.post(`${at}/out`, { person: String(dee.id) });
  assert.match(says((await server.get(rest.to)).html), /Done\. Taken out: Cleo\. Whoever's staying can be let back in from their page\. Bo made things too\. Check Bo's page\. Owner\. Taken out \d+ \w+\. Let Ana back in/);
  assert.match(says((await server.get(at)).html), /Taken out \d+ \w+\. Bo made things too\. Check Bo's page\. Let Ana back in/);
  assert.equal((await cleo.get('/admin')).status, 303);
  assert.equal((await dee.get('/admin')).status, 303);
  assert.match(says((await server.get(`/admin/people/${bo.id}`)).html), /What Bo left Tokens Bo made Delete from bo, [^.]*\. Whatever uses it stops working\. Delete the ones I ticked/);
});

test('only what somebody made can go with them, and never a token that got the number of one that was asked about', async (t) => {
  const { store, person, server } = await setUp(t);
  const ana = await person('Ana', 'owner');
  const bo = await person('Bo', 'editor', ana.id);
  const cleo = await person('Cleo', 'editor');
  const ours = issueToken(store, { name: 'ours', access: 'read', types: 'every' }).token;
  const hers = issueToken(store, { name: 'hers', access: 'read', types: 'every', by: { person: ana.id, name: 'Ana' } }).token;
  const at = `/admin/people/${ana.id}/out`;
  assert.match(says((await server.get(at)).html), /Some tokens were made before people had names\. Check them under Tokens\./);
  await server.post(at, { out: 'yes', token: mark(ours), person: String(cleo.id) });
  await server.post(at, { token: `${hers.id} 2026-01-01T00:00:00.000Z` });
  assert.equal(store.listTokens().length, 2);
  assert.equal((await cleo.get('/admin')).status, 200);

  // Bo got another link while the page was open: whoever has Ana's can't get in with it any more.
  assert.ok((await setPassword(store, makeLink(store, bo.id, null)!, GOOD)).ok);
  const late = await server.post(at, { person: String(bo.id) });
  assert.equal(store.getPerson(bo.id)!.out, null);
  assert.match(says((await server.get(late.to)).html), /Done\. Bo is still in: since you opened that page, their password came from somebody else's link\. If they should be out, do it on Bo's page\./);
  // The address says who, and what's said is looked up.
  assert.doesNotMatch(says((await server.get(`/admin/people/${ana.id}?out=1&still=${ana.id},x,99`)).html), /made things|still in/);
});

test('everybody they may be in as is on the one page, whoever let them in themselves too', async (t) => {
  const { store, person, server } = await setUp(t);
  const owen = await person('Owen', 'owner');
  const ana = await person('Ana', 'owner', owen.id);
  const zed = await person('Zed', 'owner', ana.id);
  const yan = await person('Yan', 'owner', zed.id);
  const xia = await person('Xia', 'owner', yan.id);
  // All of it Ana, before anybody looks: Owen's password, and the ones between them and Xia taken out.
  await ana.post(`/admin/people/${owen.id}/out`, { out: 'yes' });
  assert.ok((await setPassword(store, letBackIn(store, owen.id, { kind: 'owner', by: ana.id, secret: 'back as Owen' })!, GOOD)).ok);
  await xia.post(`/admin/people/${zed.id}/out`, { out: 'yes' });
  await xia.post(`/admin/people/${yan.id}/out`, { out: 'yes' });
  const at = `/admin/people/${ana.id}/out`;
  assert.match(says((await server.get(at)).html), /Take out Owen too, password set \d+ \w+ Take out Xia too, link made by Yan, password set/);
  // Xia, if she's who looks, can't take herself out and hears why it matters.
  assert.match(says((await xia.get(at)).html), /Your own password came from a link Yan made, and Ana may have been in as Yan\. If they may have used it/);
  await server.post(at, { out: 'yes', person: String(owen.id) });
  await server.post(at, { person: String(xia.id) });
  assert.equal((await xia.get('/admin')).status, 303);
  assert.equal(await logIn(store, 'Owen', GOOD), undefined);
  assert.equal(store.listPeople().every((one) => one.out !== null), true);
});

test('a link kept in a pocket: it ends with the password of whoever it was made as, and the page says how to be sure', async (t) => {
  const { store, person, server, browser } = await setUp(t);
  const ana = await person('Ana', 'owner');
  const owen = await person('Owen', 'owner', ana.id);
  const at = `/admin/people/${ana.id}/out`;
  // Ana as Owen: somebody new, with a link kept for later, and a token.
  const pocket = secretIn((await owen.post('/admin/people', { form: 'sam', name: 'Sam', kind: 'owner' })).link);
  issueToken(store, { name: 'website', access: 'read+write', types: 'every', by: { person: owen.id, name: 'Owen' } });

  const { html } = await server.get(at);
  const ask = says(html);
  assert.match(buttonSays(html), /Owen made tokens too, and it may have been Ana: website\. .*If Ana knows the server password/);
  assert.match(html, /<fieldset aria-describedby="may-stay">/);
  assert.match(ask, /Tick people even if they're staying, and let them back in after\. A new link alone leaves the old password working until it's used\./);
  assert.match(ask, /Take out Owen too, password set \d+ \w+\. Their unused links stop working: Sam/);
  assert.match(ask, /Owen made tokens too, and it may have been Ana: website\. Check them under Tokens\./);
  // Owen only gets a new link. Until it's used Ana is in as Owen, so she makes another one too.
  const done = await server.post(at, { out: 'yes' });
  assert.match(says((await server.get(done.to)).html), /Ana is taken out\. Owen made tokens too, and it may have been Ana: website\./);
  const page = await server.get(`/admin/people/${owen.id}`);
  assert.match(says(page.html), /Once they've chosen it, links they made that nobody has used stop working: Sam\./);
  const fresh = await server.post(`/admin/people/${owen.id}`, { form: hidden(page.html, 'form'), seen: hidden(page.html, 'seen') });
  const second = secretIn((await owen.post('/admin/people', { form: 'tim', name: 'Tim', kind: 'owner' })).link);
  assert.ok(linkFor(store, pocket) && linkFor(store, second));
  assert.match(says((await owen.get(`/admin/people/${owen.id}`)).html), /Once you've chosen it, links you made that nobody has used stop working: Sam, Tim\./);

  assert.ok((await setPassword(store, secretIn(fresh.link), 'only Owen knows it')).ok);
  for (const secret of [pocket, second]) {
    const late = await browser('').post(`/admin/link/${secret}`, { password: GOOD, again: GOOD });
    assert.notEqual(late.status, 303);
    assert.match(says(late.html), /This link doesn't work any more/);
  }
  assert.equal(await logIn(store, 'Sam', GOOD), undefined);
  assert.match(says((await server.get(`/admin/people/${ana.id}`)).html), /Taken out \d+ \w+\. Let Ana back in/);
});

test('out and back in with whoever let them in: no moment for the old password in between', async (t) => {
  const { store, person, server } = await setUp(t);
  const ana = await person('Ana', 'owner');
  const owen = await person('Owen', 'owner', ana.id);
  const pocket = secretIn((await owen.post('/admin/people', { form: 'sam again', name: 'Sam', kind: 'owner' })).link);
  await server.post(`/admin/people/${ana.id}/out`, { out: 'yes', person: String(owen.id) });
  assert.equal(linkFor(store, pocket), undefined);
  const page = await server.get(`/admin/people/${owen.id}`);
  const back = await server.post(`/admin/people/${owen.id}`, { back: 'yes', kind: 'owner', form: hidden(page.html, 'form'), seen: hidden(page.html, 'seen') });
  assert.ok(back.link);
  assert.equal((await owen.get('/admin')).status, 303);
  assert.equal(await logIn(store, 'Owen', GOOD), undefined);
  assert.ok((await setPassword(store, secretIn(back.link), 'only Owen knows it')).ok);
  assert.match(says((await server.get(`/admin/people/${ana.id}`)).html), /Taken out \d+ \w+\. Let Ana back in/);
});

test('nobody takes themselves out, and somebody let in by who they take out hears it', async (t) => {
  const { store, person } = await setUp(t);
  const ana = await person('Ana', 'owner');
  const bo = await person('Bo', 'owner', ana.id);
  assert.equal((await bo.get(`/admin/people/${bo.id}/out`)).to, `/admin/people/${bo.id}`);
  const self = await bo.post(`/admin/people/${bo.id}/out`, { out: 'yes' });
  assert.equal(self.status, 422);
  assert.match(says(self.html), /Another owner has to do that\. Nothing was changed\./);
  const ask = await bo.get(`/admin/people/${ana.id}/out`);
  assert.match(says(ask.html), /Your own password came from a link Ana made\. If they may have used it themselves, ask another owner for a new link\./);
  assert.match(buttonSays(ask.html), /Your own password came from a link Ana made\./);
  assert.doesNotMatch(ask.html, /name="person"/);
  await bo.post(`/admin/people/${ana.id}/out`, { out: 'yes', person: String(bo.id) });
  assert.ok(store.getPerson(ana.id)!.out);
  assert.equal(store.getPerson(bo.id)!.out, null);
  assert.equal((await bo.get(`/admin/people/${ana.id}/out`)).to, `/admin/people/${ana.id}`);
  assert.doesNotMatch((await bo.get(`/admin/people/${ana.id}`)).html, /I ticked/);
});

test('let back in: a kind, a new link, the old password dead, and an old page lets nobody in', async (t) => {
  const { store, person, server } = await setUp(t);
  const ana = await person('Ana', 'owner');
  const at = `/admin/people/${ana.id}`;
  const back = (html: string, kind = 'editor') => ({ back: 'yes', kind, form: hidden(html, 'form'), seen: hidden(html, 'seen') });
  await server.post(`${at}/out`, { out: 'yes' });
  const [page, other] = [await server.get(at), await server.get(at)];
  assert.match(page.html, /value="editor" checked/);
  const made = await server.post(at, back(page.html));
  assert.equal(made.status, 200);
  assert.equal((await server.post(at, back(page.html))).link, made.link);
  assert.equal(store.getPerson(ana.id)!.kind, 'editor');
  assert.equal(await logIn(store, 'Ana', GOOD), undefined);
  assert.equal((await ana.get('/admin')).status, 303);

  // Another owner had the page open too, or Back and the other kind.
  for (const form of [back(other.html), back(page.html, 'owner')]) {
    const res = await server.post(at, form);
    assert.equal(res.status, 422);
    assert.match(says(res.html), /Ana is in already, so nothing was changed\./);
  }
  assert.ok(linkFor(store, secretIn(made.link)));
  // What they left, on a page still open from when they were out: it doesn't take them out again.
  assert.equal((await server.post(`${at}/out`, { token: '1 x' })).status, 303);
  assert.equal(store.getPerson(ana.id)!.out, null);

  // Used, out again, and then the page with the link is loaded again, or the other one's button pressed.
  assert.ok((await setPassword(store, secretIn(made.link), 'another long one')).ok);
  assert.ok(await logIn(store, 'Ana', 'another long one'));
  await new Promise((resolve) => setTimeout(resolve, 2));
  await server.post(`${at}/out`, { out: 'yes' });
  for (const form of [back(page.html, 'owner'), back(other.html, 'owner')]) {
    const res = await server.post(at, form);
    assert.equal(res.status, 422);
    assert.match(says(res.html), /Ana wasn't let back in\. Since this page was opened, they were in and taken out again\. If they should be in, press the button again\./);
    assert.match(res.html, /value="owner" checked/);
  }
  assert.ok(store.getPerson(ana.id)!.out);
  assert.equal(linkFor(store, secretIn(made.link)), undefined);
  const again = await server.post(at, back((await server.get(at)).html, 'owner'));
  assert.ok((await setPassword(store, secretIn(again.link), GOOD)).ok);
  assert.equal(store.getPerson(ana.id)!.kind, 'owner');
});

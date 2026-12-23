import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildApp } from '../src/app.ts';
import { createEntry } from '../src/entries.ts';
import { openStore, type Store } from '../src/store.ts';
import { createType } from '../src/types.ts';

const HOST = 'localhost:3000';
const PASTE = '/admin/types/recipe/entries/paste';

async function setUp(t: TestContext) {
  const store: Store = openStore(join(mkdtempSync(join(tmpdir(), 'sallimmang-paste-page-')), 'data.sqlite'));
  const person = createType(store, { label: 'Person', fields: [{ label: 'Name', kind: 'text', required: true }] });
  assert.ok(person.ok);
  assert.ok(createEntry(store, 'person', { name: 'Ana' }).ok);
  const recipe = createType(store, {
    label: 'Recipe',
    fields: [
      { label: 'Title', kind: 'text', required: true },
      { label: 'Method', kind: 'long_text', required: false },
      { label: 'Price', kind: 'number', required: false },
      { label: 'Vegan', kind: 'yes_no', required: false },
      { label: 'Cook', kind: 'reference', required: false, target: 'person' },
    ],
  });
  assert.ok(recipe.ok);
  const app = buildApp({ store, password: 'pw', wrongGuessDelayMs: 0 });
  await app.ready();
  t.after(async () => {
    await app.close();
    store.close();
  });
  const headers = { host: HOST, origin: `http://${HOST}`, 'content-type': 'application/x-www-form-urlencoded' };
  const login = await app.inject({ method: 'POST', url: '/admin/login', headers, payload: 'password=pw' });
  const cookie = String(login.headers['set-cookie']).split(';')[0]!;

  const get = (url: string) => app.inject({ method: 'GET', url, headers: { host: HOST, cookie } });
  const post = (url: string, form: Record<string, string>, signedIn = true) =>
    app.inject({
      method: 'POST',
      url,
      headers: signedIn ? { ...headers, cookie } : headers,
      payload: new URLSearchParams(form).toString(),
    });
  const titles = () => Array.from(store.allEntries('recipe'), (entry) => entry.data.title);

  // The paste page as a person gets to it, and the id it carries.
  async function open() {
    const res = await get(PASTE);
    assert.equal(res.statusCode, 303);
    const page = await get(String(res.headers.location));
    return /name="id" value="([^"]+)"/.exec(page.body)![1]!;
  }

  return { store, app, get, post, titles, open, headers };
}

// What a browser sends back from the preview: the hidden boxes of its form.
function hidden(body: string): Record<string, string> {
  const unescape = (text: string) =>
    text.replaceAll('&#39;', "'").replaceAll('&quot;', '"').replaceAll('&gt;', '>').replaceAll('&lt;', '<').replaceAll('&amp;', '&');
  return Object.fromEntries(
    [...body.matchAll(/<input type="hidden" name="(\w+)" value="([^"]*)">/g)].map((m) => [m[1]!, unescape(m[2]!)]),
  );
}

test('the entry list links to the paste page, which names the fields', async (t) => {
  const { get, open } = await setUp(t);
  assert.match((await get('/admin/types/recipe/entries')).body, /href="\/admin\/types\/recipe\/entries\/paste">Paste from a spreadsheet</);
  const id = await open();
  const page = await get(`${PASTE}?id=${id}`);
  assert.match(page.body, /The names to use: Title \(required\), Method, Price, Vegan, Cook\./);
});

test('pasted rows are shown as they will be saved, and nothing is written until the button', async (t) => {
  const { post, get, titles, open } = await setUp(t);
  const text = 'Title\tPrice\tVegan\tCook\r\n"Soup" <b>\t₩12,000\tyes\tAna\r\nBread\t\t\t\r\n';
  const preview = await post(PASTE, { id: await open(), text });
  assert.equal(preview.statusCode, 200);
  assert.match(preview.body, /<h1>Add 2 entries to Recipe\?<\/h1>/);
  assert.match(preview.body, /Nothing has been added yet\./);
  assert.match(
    preview.body,
    /<h2>Row 2<\/h2>\n<dl class="sheet"><dt>Title<\/dt><dd>&quot;Soup&quot; &lt;b&gt;<\/dd><dt>Price<\/dt><dd>12000<\/dd><dt>Vegan<\/dt><dd>Yes<\/dd><dt>Cook<\/dt><dd>Ana<\/dd><\/dl>/,
  );
  assert.match(preview.body, /<h2>Row 3<\/h2>\n<dl class="sheet"><dt>Title<\/dt><dd>Bread<\/dd><\/dl>/);
  assert.match(preview.body, /No column for Method, so it stays empty\./);
  assert.ok(preview.body.indexOf('>Add 2 entries</button>') < preview.body.indexOf('<h2>Row 2'));
  assert.match(preview.body, /entries">Cancel, add nothing<\/a>/);
  assert.equal(titles().length, 0);

  const done = await post(`${PASTE}/yes`, hidden(preview.body));
  assert.equal(done.statusCode, 303);
  assert.equal(done.headers.location, '/admin/types/recipe/entries?added=2');
  assert.match((await get(String(done.headers.location))).body, /Added 2 entries\./);
  assert.deepEqual(titles().sort(), ['"Soup" <b>', 'Bread']);
});

test('long text is shown whole with its lines, and one with no line break in its column is warned about', async (t) => {
  const { store, post, open } = await setUp(t);
  const long = `Boil.\n${'stir '.repeat(100)}`;
  const kept = await post(PASTE, { id: await open(), text: `Title\tMethod\r\nSoup\t"${long.replace('\n', '\r\n')}"` });
  assert.ok(kept.body.includes(`<dd>${long}</dd>`));
  assert.doesNotMatch(kept.body, /as one line/);
  // It comes through both steps as written.
  assert.equal((await post(`${PASTE}/yes`, hidden(kept.body))).statusCode, 303);
  assert.equal(Array.from(store.allEntries('recipe'))[0]!.data.method, long);

  const flat = await post(PASTE, { id: await open(), text: 'Title\tMethod\nSoup\tBoil. Stir.' });
  assert.match(flat.body, /copy a cell's lines as one line\. Look through the long ones below\./);
  const none = await post(PASTE, { id: await open(), text: 'Title\nSoup' });
  assert.doesNotMatch(none.body, /as one line/);
});

test('a type with no fields has no way in', async (t) => {
  const { store, get } = await setUp(t);
  store.createType({ key: 'empty', label: 'Empty', fields: [] });
  assert.doesNotMatch((await get('/admin/types/empty/entries')).body, /Paste from a spreadsheet/);
});

test('the button pressed twice adds once, also from a preview the browser fetched again', async (t) => {
  const { get, post, titles, open } = await setUp(t);
  const sent = { id: await open(), text: 'Title\r\nSoup\r\nBread' };
  const first = hidden((await post(PASTE, sent)).body);
  assert.equal((await post(`${PASTE}/yes`, first)).statusCode, 303);
  const again = await post(`${PASTE}/yes`, first);
  assert.equal(again.headers.location, '/admin/types/recipe/entries?already=1');
  assert.match((await get(String(again.headers.location))).body, /Rows from that paste page were added before, so nothing was added now\./);
  // Back to the preview sends the paste form again, and the page is made anew.
  const remade = hidden((await post(PASTE, sent)).body);
  assert.equal((await post(`${PASTE}/yes`, remade)).headers.location, '/admin/types/recipe/entries?already=1');
  assert.equal(titles().length, 2);
});

test('a paste page adds once: a cell fixed after Back does not add the others a second time', async (t) => {
  const { post, titles, open } = await setUp(t);
  const id = await open();
  assert.equal((await post(`${PASTE}/yes`, { id, text: 'Title\nSoup\nBred' })).headers.location, '/admin/types/recipe/entries?added=2');
  const again = await post(`${PASTE}/yes`, { id, text: 'Title\nSoup\nBread' });
  assert.equal(again.headers.location, '/admin/types/recipe/entries?already=1');
  assert.deepEqual(titles().sort(), ['Bred', 'Soup']);
});

test('the same rows from a paste page opened anew are asked for again', async (t) => {
  const { post, titles, open } = await setUp(t);
  for (let i = 0; i < 2; i++) await post(`${PASTE}/yes`, { id: await open(), text: 'Title\nSoup' });
  assert.equal(titles().length, 2);
});

test('a refused paste lists what to put right and gives an empty box', async (t) => {
  const { post, titles, open } = await setUp(t);
  const res = await post(PASTE, { id: await open(), text: 'Title\tPrice\r\n</textarea>\tten' });
  assert.equal(res.statusCode, 422);
  assert.match(res.body, /Nothing was added\. 1 thing to put right, then copy and paste again\. Row 1 is the row of names\./);
  assert.match(res.body, /<li>Row 2, &quot;Price&quot;: it says &quot;ten&quot;\. /);
  assert.match(res.body, /<textarea id="cells"[^>]*><\/textarea>/);
  const two = await post(PASTE, { id: await open(), text: 'Title\tPrice\nSoup\tten\n\t1' });
  assert.match(two.body, /2 things to put right/);
  assert.equal(titles().length, 0);
});

test('a type that changed between the preview and the button refuses, and adds nothing', async (t) => {
  const { store, post, titles, open } = await setUp(t);
  const preview = await post(PASTE, { id: await open(), text: 'Title\tCook\nSoup\tAna' });
  const [ana] = Array.from(store.allEntries('person'));
  assert.ok(store.deleteEntry('person', ana!.id, 1).ok);
  const res = await post(`${PASTE}/yes`, hidden(preview.body));
  assert.equal(res.statusCode, 422);
  assert.match(res.body, /No &quot;Person&quot; has that/);
  assert.equal(titles().length, 0);
});

test('200 Korean recipes with their methods go through both steps', async (t) => {
  const { post, titles, open } = await setUp(t);
  const rows = Array.from({ length: 200 }, (_, i) => `된장찌개 ${i}\t${'끓인다 '.repeat(200)}`);
  const text = ['Title\tMethod', ...rows].join('\r\n');
  const sent = { id: await open(), text };
  // Past what any other form may be.
  assert.ok(new URLSearchParams(sent).toString().length > 1024 * 1024);
  const preview = await post(PASTE, sent);
  assert.equal(preview.statusCode, 200);
  assert.equal((await post(`${PASTE}/yes`, hidden(preview.body))).statusCode, 303);
  assert.equal(titles().length, 200);
});

test('a paste is limited by its text, at 1 MB', async (t) => {
  const { post, open } = await setUp(t);
  const id = await open();
  // 9 bytes a syllable in the form: a megabyte of text is still read, and one byte more is not.
  const fits = `Title\n${'가'.repeat(349_523)}`;
  assert.ok(Buffer.byteLength(fits) <= 1024 * 1024);
  const preview = await post(PASTE, { id, text: fits });
  assert.equal(preview.statusCode, 200);
  // What passed the check page is not too big to add.
  assert.equal((await post(`${PASTE}/yes`, hidden(preview.body))).statusCode, 303);
  for (const text of [`${fits}가`, 'x'.repeat(5 * 1024 * 1024)]) {
    const res = await post(PASTE, { id, text });
    assert.equal(res.statusCode, 413);
    assert.match(res.body, /too much for one paste, so copy fewer rows/);
  }
});

test('a paste sent after being logged out is kept and can be sent again, a large one too', async (t) => {
  const { app, post, titles, open, headers } = await setUp(t);
  const text = `Title\n${Array.from({ length: 200 }, (_, i) => `${'국'.repeat(700)}${i}`).join('\n')}`;
  const out = await post(`${PASTE}/yes`, { id: await open(), text }, false);
  assert.equal(out.statusCode, 401);
  const again = /name="again" value="([^"]+)"/.exec(out.body)![1]!;
  const login = await app.inject({ method: 'POST', url: '/admin/login', headers, payload: 'password=pw' });
  const cookie = String(login.headers['set-cookie']).split(';')[0]!;
  const res = await app.inject({ method: 'POST', url: `${PASTE}/yes`, headers: { ...headers, cookie }, payload: `again=${again}` });
  assert.equal(res.statusCode, 303, res.body.slice(0, 2000));
  assert.equal(titles().length, 200);
});

test('other forms still stop at 1 MB', async (t) => {
  const { post } = await setUp(t);
  const res = await post('/admin/types/recipe/entries', { f_title: 'x'.repeat(1_100_000) });
  assert.equal(res.statusCode, 413);
  assert.match(res.body, /too much text for one save/);
});

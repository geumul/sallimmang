// A script sends an old article's HTML and gets formatted text back, with what the text can't hold (#211).
// That it's the same as what a paste into the box makes of it is in test/browser.

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { buildApp } from '../src/app.ts';
import { fromHtml, type How } from '../src/from-html.ts';
import { openStore } from '../src/store.ts';
import { issueToken } from '../src/tokens.ts';
import { createType } from '../src/types.ts';

// What's put in the text for each of the pictures: their names here are a letter 32 times.
const HERE = new Map(['a', 'b', 'c'].map((name) => [`https://old.example/${name}.jpg`, name.repeat(32)]));
const withHere = { site: 'https://old.example/', pictures: HERE };
const brief = (text: string | null) => text?.replace(/picture:(\w)\1{31}/g, 'picture:$1');

function made(html: string, how?: How): { text: string | null; lost: Record<string, number> } {
  const got = fromHtml(html, how);
  assert.ok(got.ok, html);
  return { text: got.text, lost: Object.fromEntries(got.lost.map(({ kind, count }) => [kind, count])) };
}

test('an article comes across with its headings, links, lists and quotes', () => {
  assert.deepEqual(
    made(`<h2>The quay</h2>\n<p>A <strong>single</strong> is &pound;4.50, <em>says</em> <a href="https://a.example/x_(1)">the company</a>.</p>
      <ul>\n<li>One</li>\n<li>Two</li></ul><blockquote><p>We had to.</p></blockquote><p>2 * 3 [sic]</p>`),
    {
      text: '## The quay\n\nA **single** is £4.50, *says* [the company](https://a.example/x_%281%29).\n\n- One\n- Two\n\n> We had to.\n\n2 \\* 3 \\[sic\\]',
      lost: {},
    },
  );
});

test('each thing the text can\'t hold is a kind and a count', () => {
  const cases: [string, string | null, Record<string, number>][] = [
    ['<p>a</p><img src=x><picture><source><img src=y></picture><svg><path/></svg>', 'a', { picture: 3 }],
    ['<figure><img src=x><figcaption>a</figcaption></figure><figure><video></video><figcaption>b</figcaption></figure>', 'a\n\nb', { picture: 1, caption: 2, embed: 1 }],
    ['<figure><table><tr><td>a</table><figcaption>b</figcaption></figure>', 'a\n\nb', { table: 1 }],
    ['<p>a</p><iframe src="https://video.example"></iframe><video><source></video><object><img></object>', 'a', { embed: 3 }],
    ['<table><tr><td>a<td>b<tr><td>c</table>', 'a | b\n\nc', { table: 1 }],
    ['<p><u>a <b><u>b</u></b></u> c <span style="text-decoration: underline">d</span></p>', 'a **b** c d', { underline: 2 }],
    ['<ul><li>a<ul><li>b</ul><li>c<ol><li>d</ol></ul>', '- a\n- b\n- c\n- d', { nested_list: 2 }],
    ['<p><a href="#n1">1</a> <a href="mongabay://a/1">b</a> <a href="/2024/05/c">c</a> <a name="n1"></a></p>', '1 b c', { link_local: 3 }],
    ['<p><s>one two</s> three</p>', 'one two three', { crossed_out: 2 }],
    ['<p>a <del datetime="2024-01-01">b c</del></p>', 'a', { deleted_word: 2 }],
    ['<p>a<a class="msocomanchor" href="#c">[1]</a></p><div style="mso-element:comment-list"><div style="mso-element:comment">x</div></div>', 'a', { comment: 1 }],
    ['Low tide.\n\nHigh <b>tide</b>.\n \nNo\ntide.', 'Low tide. High **tide**. No tide.', { blank_line: 2 }],
    // Between tags it's only how the HTML is written, and in a <pre> it's there.
    ['<p>a</p>\n\n<p>\n\nb\n\n</p>\n\n<pre>c\n\nd</pre>\n\n', 'a\n\nb\n\nc\n\nd', {}],
    ['', null, {}],
    ['<script>x()</script><style>p{}</style><!-- c -->', null, {}],
  ];
  for (const [html, text, lost] of cases) assert.deepEqual(made(html), { text, lost }, html);
});

test('a raised or lowered number stays one, and is counted when it can\'t', () => {
  const same: [string, string][] = [
    ['10<sup>5</sup> and 10<sup>-6</sup> and 10<sup>\u22126</sup>', '10⁵ and 10⁻⁶ and 10⁻⁶'],
    ['H<sub>2</sub>O, Ca<sup>2+</sup>, 2<sup>1</sup>/<sub>2</sub>', 'H₂O, Ca²⁺, 2¹/₂'],
    ['<b>40 km<sup>2</sup></b>', '**40 km²**'],
    ['<table><tr><td>40 m<sup><b>2</b></sup></td></tr></table>', '40 m²'],
    // Google Docs, and a site that moves its <sup> up another way.
    ['5<span style="font-size:0.6em;vertical-align:super">2</span> 5<sup style="vertical-align:baseline"><span style="vertical-align:super">2</span></sup>', '5² 5²'],
    // Nobody reads these as another number.
    ['49<sup>th</sup>, she said.<sup>[1]</sup>', '49th, she said.\\[1\\]'],
  ];
  for (const [html, text] of same) assert.equal(made(html).text, text);
  for (const [html] of same.filter(([html]) => !html.includes('<table'))) assert.deepEqual(made(html).lost, {}, html);
  assert.deepEqual(made('so.<sup><a href="https://a.example">1</a></sup>'), { text: 'so.[¹](https://a.example)', lost: {} });
  // 2 to the 3rd in one, a point and a comma in the others.
  assert.deepEqual(made('x<sup>2<sup>3</sup></sup> 10<sup>2.5</sup> so.<sup>1,2</sup>'), { text: 'x23 102.5 so.1,2', lost: { superscript: 3 } });
});

test('with the address of the site, a link within it goes there', () => {
  const site = 'https://old.example/2024/05/storm';
  const links = '<a href="/2024/06/calm?p=1#x">a</a> <a href="../04/fog">b</a> <a href="//cdn.example/c">c</a> <a href="https://d.example">d</a>';
  assert.deepEqual(made(links, { site }), {
    text: '[a](https://old.example/2024/06/calm?p=1#x) [b](https://old.example/2024/04/fog) [c](https://cdn.example/c) [d](https://d.example)',
    lost: {},
  });
  // Within the page there's nowhere to go, and these go nowhere.
  assert.deepEqual(made('<a href="#top">a</a> <a href="">b</a> <a href="javascript:x()">c</a> <a href="mongabay://a/1">d</a>', { site }), { text: 'a b c d', lost: { link_local: 4 } });
});

test('from a database that keeps blank lines and not <p>, they are the paragraphs', () => {
  const post = 'One <em>two\n\nthree</em>\nfour<br />\nfive\n&nbsp;\nsix\n<h2>seven</h2>\neight\n<ul>\n<li>nine</li>\n<li>ten\neleven</li>\n</ul>\n<blockquote>a\r\n\r\nb</blockquote>\n\n<p>c</p>\n\n<!--more-->\n\nd\n\n<img src=x>\n\ne';
  assert.deepEqual(made(post, { newlines: true }), {
    text: 'One *two*\n\n*three*\nfour\nfive\n\nsix\n\n## seven\n\neight\n\n- nine\n- ten\n  eleven\n\n> a\n>\n> b\n\nc\n\nd\n\ne',
    lost: { picture: 1 },
  });
});

test('a picture lands where it was, with what\'s in it and its caption', () => {
  const cases: [string, string, Record<string, number>][] = [
    ['<p>x</p><figure><img src="/a.jpg" alt="A\n boat [1]"><figcaption>The <b>quay</b>,<br> 1968.</figcaption></figure><p>y</p>', 'x\n\n![A boat \\[1\\]](picture:a) The quay, 1968.\n\ny', {}],
    ['<div class="wp-caption"><img src="/a.jpg"><p class="wp-caption-text">Low tide</p></div>', '![](picture:a) Low tide', {}],
    ['<figure><figcaption>First</figcaption><picture><source srcset="/z.webp"><img src="/a.jpg"></picture></figure>', '![](picture:a) First', {}],
    ['<p>x <img src="/a.jpg"> y</p>', 'x\n\n![](picture:a)\n\ny', {}],
    // Where it can't be, it's right after.
    ['<ul><li>x <img src="/a.jpg"> y<li>z</ul>w', '- x y\n- z\n\n![](picture:a)\n\nw', {}],
    ['<blockquote>x<figure><img src="/a.jpg"><figcaption>y</figcaption></figure>z</blockquote>w', '> x\n>\n> z\n\n![](picture:a) y\n\nw', {}],
    ['<h2>x <img src="/a.jpg">y</h2>z', '## x y\n\n![](picture:a)\n\nz', {}],
    ['<table><tr><td>x<td>y<tr><td><img src="/a.jpg"><td><figure><img src="/b.jpg"><figcaption>z</figcaption></figure></table>w', 'x | y\n\n![](picture:a)\n\n![](picture:b) z\n\nw', { table: 1 }],
    // The same one twice is one address and two lines. One that didn't come leaves its caption.
    ['<img src="/a.jpg"><img src="/a.jpg">', '![](picture:a)\n\n![](picture:a)', {}],
    ['<figure><img src="/a.jpg"><figcaption>x</figcaption></figure><figure><img src="/z.jpg"><figcaption>y</figcaption></figure>', '![](picture:a) x\n\ny', { picture: 1, caption: 1 }],
    // A caption under two is nobody's.
    ['<figure><figure><img src="/a.jpg"></figure><figure><img src="/b.jpg"></figure><figcaption>x</figcaption></figure>', '![](picture:a)\n\n![](picture:b)\n\nx', { caption: 1 }],
    // Links: one to the picture is only its big version.
    ['<a href="/big/a.JPG?x"><img src="/a.jpg"></a><a href="/story"><img src="/b.jpg"></a>', '![](picture:a)\n\n![](picture:b)', { picture_link: 1 }],
    ['<a href="https://commons.example/wiki/File:A.jpg"><img src="/a.jpg"></a>', '![](picture:a)', { picture_link: 1 }],
    ['<figure><img src="/a.jpg"><figcaption>x <a href="/1">b<b>c</b></a> <a href="/2">d</a> <a href="#n">e</a></figcaption></figure>', '![](picture:a) x bc d e', { caption_link: 2, link_local: 1 }],
    // Words that somebody had deleted, and the picture with them: its caption isn't put on one that never comes.
    ['<figure><del datetime="2024"><img src="/a.jpg"></del><figcaption>x</figcaption></figure>', 'x', {}],
  ];
  for (const [html, text, lost] of cases) {
    const got = made(html, withHere);
    assert.deepEqual({ text: brief(got.text), lost: got.lost }, { text, lost }, html);
  }
});

test('the answer says where each picture is, the biggest there is of it, once', () => {
  const found = (html: string, how?: How) => {
    const got = fromHtml(html, how);
    assert.ok(got.ok);
    return got.pictures.map(({ url }) => url);
  };
  const site = 'https://old.example/2024/05/';
  assert.deepEqual(found('<img src="a-300x200.jpg" srcset="a-300x200.jpg 300w, /a,w_2.jpg 1200w , a-600.jpg 600w"><img src="b.jpg" srcset="c.jpg, d.jpg 2x">', { site }), ['https://old.example/a,w_2.jpg', 'https://old.example/2024/05/d.jpg']);
  // Loaded only when somebody scrolls there. What's in the <noscript> next to it is the same one.
  assert.deepEqual(found('<img src="data:image/gif;base64,R0lG,x" data-src="/a.jpg"><noscript><img src="/a.jpg"></noscript><img srcset="data:x,y 1w" data-srcset="/b.jpg 1x">', { site }), ['https://old.example/a.jpg', 'https://old.example/b.jpg']);
  // Without a site, as it stands. What's not on the web can't be fetched, and is only counted.
  const none = '<img src="a b.jpg"><img src="//c.example/c.jpg"><img src="cid:1"><img src="file:///C:/x.jpg"><img><svg></svg>';
  assert.deepEqual(found(none), ['a b.jpg', '//c.example/c.jpg']);
  assert.deepEqual(made(none).lost, { picture: 6 });
  const twice = fromHtml('<figure><img src="/a.jpg" alt="A boat"><figcaption>The <i>quay</i></figcaption></figure><img src="/a.jpg">', { site });
  assert.deepEqual(twice.ok && twice.pictures, [{ url: 'https://old.example/a.jpg', description: 'A boat', caption: 'The quay' }]);
});

test('a text gets as many pictures as it can hold, and the rest are counted', () => {
  const got = made('<figure><img src="/a.jpg"><figcaption>x</figcaption></figure>'.repeat(203), withHere);
  assert.equal(got.text!.match(/picture:/g)!.length, 200);
  assert.deepEqual(got.lost, { picture: 3, caption: 3 });
});

test('two paragraphs in a cell of a table are still two words', () => {
  assert.equal(made('<table><tr><td><p>Low</p><p>tide </p>now</td><td><ul><li>a<li>b</ul></td></table>').text, 'Low tide now | a b');
});

test('a table in a table comes in once, and what it\'s called comes too', () => {
  const nested = (depth: number): string => (depth === 0 ? 'x' : `<table><tr><td>${nested(depth - 1)}</td></tr></table>`);
  // It was read again for every table around it, so thirty took for ever.
  assert.deepEqual(made(nested(30)), { text: 'x', lost: { table: 30 } });
  assert.equal(made('<table><caption>Fares</caption><thead><tr><th>From<th>To</thead><tbody><tr><td>1<td>2</table>').text, 'Fares\n\nFrom | To\n\n1 | 2');
});

test('HTML that would take the server down is refused', () => {
  const megabyte = (tags: string, before = '') => before + tags.repeat(Math.ceil(1_000_000 / tags.length));
  const bolds = `<p>${Array.from({ length: 490 }, (_, i) => `<b a=${i}>`).join('')}</p>`;
  for (const html of [megabyte('<div>'), megabyte('<table><td>'), megabyte('<ul><li>'), megabyte('<svg>')]) assert.deepEqual(fromHtml(html), { ok: false, reason: 'too-deep' });
  // Each of these paragraphs gets all 490 again.
  assert.deepEqual(fromHtml(megabyte('<p>x</p>', bolds)), { ok: false, reason: 'too-many' });
  // A <br> is never open, and it's a tag like any other.
  assert.deepEqual(fromHtml(megabyte('<br>')), { ok: false, reason: 'too-many' });
  // What's in a tag that's never closed is there again in every paragraph: half a minute, and then the memory of 480 at once.
  assert.deepEqual(fromHtml(megabyte('<p>x', `<p><b style="${'a:b;'.repeat(50_000)}">`)), { ok: false, reason: 'too-long' });
  const many = Array.from({ length: 50 }, (_, i) => `a${i}`).join(' ');
  assert.deepEqual(fromHtml(`<p>${Array.from({ length: 480 }, (_, i) => `<b c=${i} ${many}>`).join('')}${'<p>x'.repeat(200)}`), { ok: false, reason: 'too-long' });
  // Each line is a piece of its own, and has the address of the link it's in.
  assert.deepEqual(fromHtml(megabyte('a\n\n'), { newlines: true }), { ok: false, reason: 'too-many' });
  assert.deepEqual(fromHtml(megabyte('a\n\n', '<pre>')), { ok: false, reason: 'too-many' });
  const address = `https://a.example/${'p'.repeat(400_000)}`;
  assert.deepEqual(fromHtml(`<a href="${address}">${'a\n\n'.repeat(1000)}`, { newlines: true }), { ok: false, reason: 'too-long' });
  assert.deepEqual(fromHtml(`<a href="${address}">${'a<b>b</b>'.repeat(40_000)}`), { ok: false, reason: 'too-long' });
  // And where the article was is read again for each link.
  for (const link of ['<a href="/x">a</a>', '<a href="x">a</a>']) assert.deepEqual(fromHtml(link.repeat(25_000), { site: address }), { ok: false, reason: 'too-long' });
  assert.equal(fromHtml('<a href="/x">a</a>'.repeat(5000), { site: 'https://old.example/2024/05/storm' }).ok, true);
  for (const link of ['<img src="/x">', '<img src="x">']) assert.deepEqual(fromHtml(link.repeat(25_000), { site: address }), { ok: false, reason: 'too-long' });
  assert.equal(fromHtml('<div>'.repeat(490) + 'x').ok, true);
  // A caption is read once more than other words, but not once more for every one it's in.
  const deep = performance.now();
  assert.equal(fromHtml(`${'<figure><img src="/a.jpg"><figcaption>'.repeat(200)}${'<p>x'.repeat(40_000)}`, withHere).ok, true);
  assert.ok(performance.now() - deep < 5000);
});

async function serve(t: TestContext) {
  const store = openStore(join(mkdtempSync(join(tmpdir(), 'sallimmang-from-html-')), 'data.sqlite'));
  const app = buildApp({ store, password: 'pw' });
  t.after(async () => {
    await app.close();
    store.close();
  });
  assert.ok(createType(store, { label: 'Article', fields: [{ label: 'Body', kind: 'rich_text', required: false }] }).ok);
  const post = (url: string, payload: object, access: 'read' | 'read+write' = 'read+write') =>
    app.inject({ method: 'POST', url, headers: { authorization: `Bearer ${issueToken(store, { name: 'move', access, types: 'every' }).secret}` }, payload });
  const upload = async (): Promise<string> => {
    const { secret } = issueToken(store, { name: 'photos', access: 'read+write', types: 'every' });
    const file = await sharp({ create: { width: 40, height: 30, channels: 3, background: 'teal' } }).jpeg().toBuffer();
    const got = await app.inject({ method: 'POST', url: '/api/types/article/fields/body/pictures', headers: { authorization: `Bearer ${secret}`, 'content-type': 'image/jpeg' }, payload: file });
    return got.json<{ id: string }>().id;
  };
  return { store, post, upload };
}

test('a script gets the text and saves the entry with it', async (t) => {
  const { store, post } = await serve(t);
  const answer = await post('/api/html', { html: '<p>Low <a href="/tide">tide</a></p><img src=a.jpg>', site: 'https://old.example' });
  assert.equal(answer.statusCode, 200);
  assert.deepEqual(answer.json(), {
    text: 'Low [tide](https://old.example/tide)',
    lost: [{ kind: 'picture', count: 1 }],
    pictures: [{ url: 'https://old.example/a.jpg', description: '', caption: '' }],
  });
  assert.equal((await post('/api/html', { html: 'a\n\nb', newlines: true })).json().text, 'a\n\nb');
  assert.equal(store.countEntries('article'), 0);
  const saved = await post('/api/types/article/entries', { data: { body: answer.json<{ text: string }>().text } });
  assert.equal(saved.statusCode, 201);
  assert.deepEqual(saved.json().html, { body: '<p>Low <a href="https://old.example/tide">tide</a></p>' });
});

test('a script brings an article with its pictures', async (t) => {
  const { post, upload } = await serve(t);
  const sent = { html: '<p>Low tide.</p><figure><img src="/a.jpg" alt="A boat"><figcaption>1968</figcaption></figure><p>High tide.</p>', site: 'https://old.example' };
  const [{ url }] = (await post('/api/html', sent)).json<{ pictures: [{ url: string }] }>().pictures;
  const id = await upload();
  const { text, lost } = (await post('/api/html', { ...sent, pictures: { [url]: id } })).json<{ text: string; lost: object[] }>();
  assert.deepEqual(lost, []);
  const saved = await post('/api/types/article/entries', { data: { body: text } });
  assert.equal(saved.statusCode, 201, saved.body);
  assert.match(saved.json<{ html: { body: string } }>().html.body, new RegExp(`^<p>Low tide\\.</p><figure><img src="[^"]*/pictures/${id}" alt="A boat" [^>]*><figcaption>1968</figcaption></figure><p>High tide\\.</p>$`));
  // It only looks like one: whether it's here is said by the save.
  const gone = (await post('/api/html', { ...sent, pictures: { [url]: 'x'.repeat(32) } })).json<{ text: string }>().text;
  assert.equal((await post('/api/types/article/entries', { data: { body: gone } })).statusCode, 422);
});

test('a token that only reads can\'t, and what isn\'t HTML is refused', async (t) => {
  const { post } = await serve(t);
  assert.equal((await post('/api/html', { html: '<p>x</p>' }, 'read')).statusCode, 403);
  for (const body of [{}, { html: null }, { html: ['x'] }, { html: 'x', dry_run: true }, { html: 'x', site: '/2024' }, { html: 'x', site: 'mailto:a@b.example' }, { html: 'x', site: null }, { html: 'x', newlines: 'yes' }, { html: 'x', newlines: null }, { html: 'x', pictures: null }, { html: 'x', pictures: [] }, { html: 'x', pictures: { a: 1 } }, { html: 'x', pictures: { a: 'x' } }, { html: 'x', pictures: { a: `${'a'.repeat(31)})` } }]) {
    assert.equal((await post('/api/html', body)).statusCode, 422, JSON.stringify(body));
  }
  assert.equal((await post('/api/html?dry_run=true', { html: 'x' })).statusCode, 400);
});

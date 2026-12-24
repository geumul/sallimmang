import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isAddress, plainAsRich, readRich, richHtml, tidy, wordsOfRich, writeRich, type Block, type Span } from '../src/rich-text.ts';

function page(source: string): string {
  const read = readRich(source);
  assert.ok(read.ok, `${JSON.stringify(source)}: ${JSON.stringify(read)}`);
  return richHtml(read.blocks).value;
}

test('each mark comes out as its tag', () => {
  for (const [source, wanted] of [
    ['Dal', '<p>Dal</p>'],
    ['One\nline break\n\nTwo', '<p>One<br>line break</p><p>Two</p>'],
    ['## Pier\n### Cost\nWords', '<h2>Pier</h2><h3>Cost</h3><p>Words</p>'],
    ['a **b** *c* d ***e***', '<p>a <strong>b</strong> <em>c</em> d <strong><em>e</em></strong></p>'],
    ['**a\nb**', '<p><strong>a<br>b</strong></p>'],
    ['**a***b*', '<p><strong>a</strong><em>b</em></p>'],
    ['**a *b* c**', '<p><strong>a <em>b</em> c</strong></p>'],
    ['See [the **new** pier](https://a.example/?a=1&b=2).', '<p>See <a href="https://a.example/?a=1&amp;b=2">the <strong>new</strong> pier</a>.</p>'],
    ['- a\n- b\n  and more\n\n1. c\n2. d', '<ul><li>a</li><li>b<br>and more</li></ul><ol><li>c</li><li>d</li></ol>'],
    ['- a\n\n- b', '<ul><li>a</li><li>b</li></ul>'],
    ['> a\n> b\n>\n> c', '<blockquote><p>a<br>b</p><p>c</p></blockquote>'],
    ['', ''],
  ] as const) assert.equal(page(source), wanted, source);
});

// Markdown shows the stars in all of these: bold that ends in a bracket or a quote can't have a letter right after it.
test('bold works in the middle of Korean, and next to any letter', () => {
  assert.equal(page('**서울(Seoul)**에서'), '<p><strong>서울(Seoul)</strong>에서</p>');
  assert.equal(page('**"안녕"**이라고 **10%**를'), '<p><strong>&quot;안녕&quot;</strong>이라고 <strong>10%</strong>를</p>');
  assert.equal(page('**Note:**the'), '<p><strong>Note:</strong>the</p>');
  assert.equal(page('**[보도자료](https://a.kr)**를'), '<p><a href="https://a.kr"><strong>보도자료</strong></a>를</p>');
  assert.equal(page('snake_case_name'), '<p>snake_case_name</p>');
});

test('HTML in the text is words', () => {
  assert.equal(page('<script>alert(1)</script> & "b"'), '<p>&lt;script&gt;alert(1)&lt;/script&gt; &amp; &quot;b&quot;</p>');
});

test('what it cannot hold is refused, with the line and what to write instead', () => {
  for (const [source, line, problem] of [
    ['ok\n\n5 * 3', 3, 'a * is never closed. A real * is written \\*.'],
    ['ok\n**a\nb', 2, 'a ** is never closed. A real * is written \\*.'],
    ['a ****b****', 1, "there are 4 * in a row, which doesn't mean anything. A real * is written \\*."],
    ['* a\n* b', 1, 'a list is written with - and not with *. A real * is written \\*.'],
    ['a\n| b | c |', 2, "there's a table here, and a table can't be in this text. A line that really starts with | is written \\|."],
    ['![pier](https://a.example/a.jpg)', 1, "there's a picture here that can't be read. A picture in a text is one of this sallimmang's, written ![what's in it](picture:…) with the caption after it, and a real * [ or ] in either has a \\ in front. A real ! in front of a link is written \\!."],
    ['# Big', 1, 'a heading is written ## and a space, a smaller one ### and a space. A line that really starts with # is written \\#.'],
    ['#hashtag', 1, 'a heading is written ## and a space, a smaller one ### and a space. A line that really starts with # is written \\#.'],
    ['- a\n  - b', 2, "there's a list inside a list, and lists only go one deep."],
    ['- a\n  ## b', 2, "a list item can't be a heading, a quote or another list. If the words really start that way, put a \\ in front."],
    ['- - a', 1, "a list item can't be a heading, a quote or another list. If the words really start that way, put a \\ in front."],
    ['- a\n- \n- b', 2, "there's an item here with nothing in it. A line that's only - is written \\-."],
    ['1.', 1, "there's an item here with nothing in it. A line that's only 1. is written 1\\."],
    ['1986. A good year', 1, "a numbered list counts 1, 2, 3, so this would have to be 1. If it isn't a list, write 1986\\."],
    ['> a\n> - b', 2, "a quote can't hold a heading, a list or another quote. If the words really start that way, put a \\ in front."],
    ['- 1986. A good year', 1, "a list item can't be a heading, a quote or another list. If it isn't a list, write 1986\\."],
    ['> 1986. A good year', 1, "a quote can't hold a heading, a list or another quote. If it isn't a list, write 1986\\."],
    ['- ![pier](https://a.example/a.jpg)', 1, "a picture has to be on a line of its own, not in a list or a quote. A real ! in front of a link is written \\!."],
    ['> a\n> | b | c |', 2, "there's a table here, and a table can't be in this text. A line that really starts with | is written \\|."],
    ['C:\\temp', 1, "there's a \\ in front of something that needs none. A real \\ is written \\\\."],
    ['[note]', 1, 'a link is written [words](https://example.com). A real ] is written \\].'],
    ['a\n[note', 2, 'a [ is never closed. A link is written [words](https://example.com), a real [ is written \\[.'],
    ['[a [b](https://a.example)', 1, "there's a [ inside the words of a link. A real [ is written \\[."],
    ['[ ](https://a.example)', 1, 'the link to https://a.example has no words to press.'],
    [
      '[a](javascript:alert(1))',
      1,
      'a link can\'t go to "javascript:alert(1". It goes to a whole address that starts with https://, http:// or mailto:, with no spaces, and ( and ) in it written %28 and %29.',
    ],
  ] as const) assert.deepEqual(readRich(source), { ok: false, line, problem }, source);
});

test('what the refusal says to write is taken, and comes out as it was meant', () => {
  for (const [refused, written, shown] of [
    ['- 1986. A good year', '- 1986\\. A good year', '<ul><li>1986. A good year</li></ul>'],
    ['> 1986. A good year', '> 1986\\. A good year', '<blockquote><p>1986. A good year</p></blockquote>'],
    ['1986. A good year', '1986\\. A good year', '<p>1986. A good year</p>'],
    ['- # one', '- \\# one', '<ul><li># one</li></ul>'],
    ['- * a', '- \\* a', '<ul><li>* a</li></ul>'],
    ['- | a', '- \\| a', '<ul><li>| a</li></ul>'],
    ['> - b', '> \\- b', '<blockquote><p>- b</p></blockquote>'],
  ] as const) {
    assert.equal(readRich(refused).ok, false, refused);
    assert.equal(page(written), shown);
  }
});

test('a link goes to the web or to a mail address, and nowhere else', () => {
  for (const good of ['https://a.example', 'http://a.example/b?c=d#e', 'HTTPS://A.EXAMPLE', 'mailto:ana@a.example', 'https://ko.wikipedia.org/wiki/그물', 'https://a.example/%28b%29',
    'https://서울.kr', 'https://💩.example', 'https://xn--h32bi4v.kr/a', 'http://a_b.example:8080', 'http://a.example:', 'http://[::1]:80/', 'https://1.2.3.4', 'https://ana:p%40s@a.example/a@b', 'https://a.example/%', 'https://a.example?[b]|c'])
    assert.ok(isAddress(good), good);
  for (const bad of [
    '', 'a.example', '/a', '//a.example', '#a', 'javascript:alert(1)', 'JaVaScRiPt:a', 'data:text/html,a', 'file:///etc', 'https://', 'https:a', 'mailto:',
    ' https://a.example', 'https://a.example/a b', 'https://a.example/\n', 'https://a.example/\u0000', 'java\tscript:a', 'https://a.example/\u202E', 'https://a.example/"a', "https://a.example/<a>", 'https://a.example/(a)', 'https:\\\\a.example',
    'https://a.example:99999', 'https://%', 'https://.', 'https://ana@', 'https://a|b.example', 'https://[a.example', 'https://a.example:b', 'https:///a',
    // Chrome's own parser takes these and Node's doesn't. The box and the server have to say the same.
    'http://the%20latest%20figures', 'http://%20', 'http://[::1]\uFE0F',
  ]) assert.ok(!isAddress(bad), JSON.stringify(bad));
  assert.throws(() => writeRich([{ kind: 'paragraph', text: [{ text: 'a', link: 'javascript:a' }] }]));
});

test('words from a plain box come out as they were, marks included', () => {
  const plain = ['* not a list', '- nor this', '1986. A year', '3. Mai', '# a', '> b', '| c |', '![d](e)', '[note] 5*3*2 **b** C:\\temp \\* snake_case'].join('\n');
  const stored = plainAsRich(plain);
  assert.equal(wordsOfRich(stored), plain);
  assert.equal(page(stored).replaceAll('<br>', '\n'), `<p>${plain.replaceAll('>', '&gt;')}</p>`);
  // Most text has nothing in it to change.
  assert.equal(plainAsRich('Boil.\nServe.\n\nEat - it is 5 o\'clock.'), 'Boil.\nServe.\n\nEat - it is 5 o\'clock.');
});

test('a page cut in pieces is written as somebody would', () => {
  const link = 'https://a.example';
  const text: Span[] = [{ text: 'The', bold: true }, { text: ' ' }, { text: 'pier', bold: true }, { text: ' ', link }, { text: 'opens', link }, { text: ' ', link }, { text: 'now\n' }, { text: ' ', italic: true }];
  assert.equal(writeRich([{ kind: 'paragraph', text }, { kind: 'paragraph', text: [{ text: ' \n' }] }]), '**The pier** [opens](https://a.example) now');
  const list = (...items: string[]): Block => ({ kind: 'list', numbered: true, items: items.map((item) => [{ text: item }]) });
  assert.equal(writeRich([list('a', ' '), list('b')]), '1. a\n2. b');
});

// Anything the box could make, with every letter that could be mistaken for a mark. Seeded, so a failure comes back.
function maker(seed: number) {
  const random = () => ((seed = (seed * 48271) % 2147483647) / 2147483647);
  const pick = <T>(from: readonly T[]): T => from[Math.floor(random() * from.length)]!;
  const some = <T>(most: number, make: () => T): T[] => Array.from({ length: Math.floor(random() * (most + 1)) }, make);
  const letters = ['*', '**', '\\', '[', ']', '](', '(', ')', '#', '## ', '>', '- ', '-', '.', '1. ', '12.', '|', '!', '![', ' ', '  ', '\n', '\n\n', '\t', '\r\n', '\r', 'a', 'b', '가', '😀', '<b>', '&', '"', '_', '\u00a0', '\u2028', '\u200b'];
  const text = () => some(5, () => pick(letters)).join('');
  const link = () => pick([undefined, undefined, undefined, 'https://a.example', 'https://b.example/*a*[b]_c', 'mailto:ana@a.example']);
  const span = (): Span => ({ text: text(), bold: random() < 0.3, italic: random() < 0.3, link: link() });
  const spans = () => some(5, span);
  const block = (): Block =>
    pick<() => Block>([
      () => ({ kind: 'paragraph', text: spans() }),
      () => ({ kind: 'heading', level: pick([2, 3]), text: spans() }),
      () => ({ kind: 'list', numbered: random() < 0.5, items: some(3, spans) }),
      () => ({ kind: 'quote', paragraphs: some(3, spans) }),
    ])();
  return { blocks: () => some(4, block), source: () => some(12, () => pick(letters)).join('') };
}

const wordsIn = (blocks: readonly Block[]): string =>
  blocks
    .map((block) => (block.kind === 'picture' ? [] : block.kind === 'list' ? block.items : block.kind === 'quote' ? block.paragraphs : [block.text]).map((spans) => spans.map((span) => span.text).join('')))
    .map((parts, i) => parts.join(blocks[i]!.kind === 'quote' ? '\n\n' : '\n'))
    .join('\n\n');

const TAGS = /<\/?(?:p|h2|h3|ul|ol|li|blockquote|strong|em)>|<br>|<a href="(?:https?:\/\/|mailto:)[^"<>]*">|<\/a>/g;

test('whatever the box makes is the same when it is written and read back, and written again', () => {
  const make = maker(7);
  for (let i = 0; i < 20_000; i++) {
    const blocks = make.blocks();
    const stored = writeRich(blocks);
    const read = readRich(stored);
    const said = JSON.stringify({ blocks, stored, read });
    assert.ok(read.ok, said);
    assert.deepEqual(read.blocks, tidy(blocks), said);
    assert.deepEqual(tidy(read.blocks), read.blocks, said);
    assert.equal(writeRich(read.blocks), stored, said);
    assert.equal(wordsOfRich(stored), wordsIn(read.blocks), said);
    assert.doesNotMatch(richHtml(read.blocks).value.replace(TAGS, ''), /[<>"]/, said);
  }
});

test('whatever a script sends is refused or read, and what is stored of it reads the same', () => {
  const make = maker(11);
  let read = 0;
  for (let i = 0; i < 50_000; i++) {
    const source = make.source();
    const first = readRich(source);
    if (!first.ok) {
      assert.ok(first.line >= 1 && first.line <= source.split(/\r\n?|\n/).length, JSON.stringify({ source, first }));
      continue;
    }
    read++;
    const stored = writeRich(first.blocks);
    assert.deepEqual(readRich(stored), first, JSON.stringify({ source, stored }));
  }
  assert.ok(read > 5000, `${read} were read`);
});

test('any plain text keeps every word', () => {
  const make = maker(13);
  const bare = (text: string) => text.replace(/\r\n?/g, '\n').split('\n').map((line) => line.trim()).join('\n').replace(/\n{2,}/g, '\n\n').replace(/^\n+|\n+$/g, '');
  for (let i = 0; i < 20_000; i++) {
    const text = make.source();
    const stored = plainAsRich(text);
    assert.equal(wordsOfRich(stored), bare(text), JSON.stringify({ text, stored }));
    assert.equal(plainAsRich(wordsOfRich(stored)), stored);
    assert.ok(readRich(stored).ok);
  }
});

test('a megabyte of marks is read in no time', () => {
  const megabytes = [
    ...([['*', 1_000_000], ['[', 1_000_000], ['*a* ', 250_000], ['[a](https://a.example) ', 40_000], ['- a\n', 250_000], ['> a\n', 250_000], ['a\n', 500_000], [' ', 1_000_000], ['1', 1_000_000], ['](', 500_000]] as const).map(([part, times]) => part.repeat(times)),
    // A line of many pieces after another one, two long lists that become one, and many blank pieces at the start of a line.
    `x\n${'*a* '.repeat(250_000)}`,
    `- a\n** **\n${'- b\n'.repeat(250_000)}`,
    `${'** '.repeat(330_000)}x`,
  ];
  for (const source of megabytes) {
    const start = performance.now();
    const read = readRich(source);
    if (read.ok) wordsOfRich(writeRich(read.blocks));
    plainAsRich(source);
    assert.ok(performance.now() - start < 5000, `${JSON.stringify(source.slice(0, 30))}: ${Math.round(performance.now() - start)} ms`);
  }
});

test("plain words with nothing to change are left alone, and nothing that has to change slips through", () => {
  const bits = ['a', 'b c', ' ', '\t', '\n', '\n\n', '\r\n', '\r', '*', '\\', '[', ']', '#', '## ', '>', '- ', '-', '1', '. ', '|', '![', '\u00a0', '\u2028', '\ufeff', '서'];
  let seed = 11;
  const next = (n: number): number => (seed = (seed * 48271) % 2147483647) % n;
  let same = 0;
  for (let i = 0; i < 30_000; i++) {
    const text = Array.from({ length: 1 + next(7) }, () => bits[next(bits.length)]).join('');
    const slow = writeRich([{ kind: 'paragraph', text: [{ text }] }]);
    assert.equal(plainAsRich(text), slow, JSON.stringify(text));
    if (slow === text) same++;
  }
  assert.ok(same > 500);
});

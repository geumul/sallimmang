// Text with headings, bold, italic, links, lists and quotes (#170), as it's kept in the file and spoken by the API, and
// the HTML that's made of it. It looks like Markdown and isn't: Markdown can't do bold in the middle of Korean, and reads
// a "1986. " as a list. Here every mark is always a mark, and a real one gets a \ in front:
//
//   **bold**  *italic*  [words](https://example.com)      anywhere in a line; a real \ * [ or ] is \\ \* \[ \]
//   ## Heading   ### Smaller heading   - item   1. item   > quote      at the start of a line
//
// An empty line ends a paragraph, a single line break stays one. A second line of a list item has two spaces in front.
// A picture (#180) is a line of its own, with what's in it for somebody who can't see it, and its caption after it:
//
//   ![a boat](picture:<id>) The harbour, 1968.
//
// Both are plain words. The id is one of ours: the bytes are kept apart, as a picture field's are (rule 14).
// A line that starts with | means nothing yet and is refused, so that tables can come later.
//
// What's stored is only ever what writeRich writes, so the same text is always the same letters.

import { html, type Html } from './html.ts';

export type Span = { text: string; bold?: boolean; italic?: boolean; link?: string };
export type Block =
  | { kind: 'paragraph'; text: Span[] }
  | { kind: 'heading'; level: 2 | 3; text: Span[] }
  | { kind: 'list'; numbered: boolean; items: Span[][] }
  | { kind: 'quote'; paragraphs: Span[][] }
  | Picture;
export type Picture = { kind: 'picture'; id: string; description: string; caption: string };

// Digits and signs that are written raised or lowered (#389). There's no mark for that here: these are letters like any other, and a
// search takes them for the ordinary ones, in the same place in `ORDINARY`.
export const ORDINARY = '0123456789+-';
export const RAISED = '⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻';
export const LOWERED = '₀₁₂₃₄₅₆₇₈₉₊₋';

export type Read = { ok: true; blocks: Block[] } | { ok: false; line: number; problem: string };

// Thrown and caught in here only.
class Problem extends Error {
  readonly line: number;
  constructor(line: number, problem: string) {
    super(problem);
    this.line = line;
  }
}

const MARK = /^(?:(#+)|(>)|(-)(?=[ \t]|$)|(\d+)\.(?=[ \t]|$)|(\|)|(!)(?=\[))/;

const NO_TABLE = "there's a table here, and a table can't be in this text. A line that really starts with | is written \\|.";
const NO_PICTURE =
  "there's a picture here that can't be read. A picture in a text is one of this sallimmang's, written ![what's in it](picture:…) with " +
  'the caption after it, and a real * [ or ] in either has a \\ in front. A real ! in front of a link is written \\!.';
// Every save looks through every line once for each picture, so the work goes up with the square (#180).
export const PICTURES_MOST = 200;
const TOO_MANY_PICTURES = `a text can have ${PICTURES_MOST} pictures at most, and this is one more. Take some out, or put them in another field.`;
const PICTURE_ALONE = 'a picture has to be on a line of its own, not in a list or a quote. A real ! in front of a link is written \\!.';

// The line in pieces: what's before the id, the id, and the rest. Unrolled, so a line that doesn't fit is given up on at once.
const PICTURE = /^(!\[([^\\[\]\n]*(?:\\.[^\\[\]\n]*)*)\]\(picture:)([A-Za-z0-9_-]+)\)((?:[ \t][^\n]*)?)$/;
// Words with no marks in them: a real * [ ] or \ has its \ in front.
const PLAIN = /^[^\\*[\]]*(?:\\[\\*[\]#>\-.|!][^\\*[\]]*)*$/;
const unescaped = (words: string): string => words.replace(/\\(.)/g, '$1').trim();

function pictureOf(line: string): Picture | undefined {
  const [, , description, id, caption] = PICTURE.exec(line) ?? [];
  if (id === undefined || !PLAIN.test(description!) || !PLAIN.test(caption!)) return undefined;
  return { kind: 'picture', id, description: unescaped(description!), caption: unescaped(caption!) };
}

// The ids in the picture lines of a text, kept or typed, each once.
export function picturesIn(text: string): string[] {
  // Nearly every text has none, and this is asked on every write.
  if (!text.includes('](picture:')) return [];
  const ids = new Set<string>();
  for (const line of text.split(/\r\n?|\n/)) {
    const picture = pictureOf(line.trim());
    if (picture) ids.add(picture.id);
  }
  return [...ids];
}

// The same text with other ids in its picture lines, where `by` has one. Nothing else in it is touched.
export function withPictureIds(text: string, by: ReadonlyMap<string, string>): string {
  if (by.size === 0) return text;
  // Lines end where picturesIn says they do. To `.`, `^` and `$` a U+2028 pasted from a layout program ends one too.
  return text.replace(/(^|[\r\n])([ \t]*)(!\[[^\r\n]*)/g, (all, end: string, indent: string, line: string) => {
    const [, before, , id] = PICTURE.exec(line.trimEnd()) ?? [];
    const other = id === undefined || !pictureOf(line.trim()) ? undefined : by.get(id);
    return other === undefined ? all : `${end}${indent}${before}${other}${line.slice(before!.length + id!.length)}`;
  });
}

// A line in a list item or a quote that starts like something else. A number has its \ behind it and not in front.
function notIn(what: string, text: string): string {
  const [, , , , number, bar, picture] = MARK.exec(text) ?? [];
  if (bar) return NO_TABLE;
  if (picture) return PICTURE_ALONE;
  return `${what}. ${number ? `If it isn't a list, write ${number}\\.` : 'If the words really start that way, put a \\ in front.'}`;
}
const IN_ITEM = "a list item can't be a heading, a quote or another list";
const IN_QUOTE = "a quote can't hold a heading, a list or another quote";

export function readRich(source: string): Read {
  try {
    return { ok: true, blocks: tidy(blocksOf(source.replace(/\r\n?/g, '\n').split('\n'))) };
  } catch (error) {
    if (error instanceof Problem) return { ok: false, line: error.line, problem: error.message };
    throw error;
  }
}

function blocksOf(lines: readonly string[]): Block[] {
  const blocks: Block[] = [];
  let pictures = 0;
  // The list the last line was in, how far in its items start, and whether an empty line came after it.
  let list: { block: Block & { kind: 'list' }; indent: number; empty: boolean } | undefined;
  for (let at = 0; at < lines.length; ) {
    const line = at + 1;
    const raw = lines[at]!;
    const text = raw.trim();
    const indent = raw.length - raw.trimStart().length;
    if (text === '') {
      if (list) list.empty = true;
      at++;
      continue;
    }
    const mark = MARK.exec(text);
    const [, hashes, quote, dash, number, bar, picture] = mark ?? [];
    if (bar) throw new Problem(line, NO_TABLE);
    if (/^\*[ \t]/.test(text)) throw new Problem(line, 'a list is written with - and not with *. A real * is written \\*.');
    if (dash || number) {
      if (list && indent > list.indent) throw new Problem(line, "there's a list inside a list, and lists only go one deep.");
      const numbered = number !== undefined;
      if (!list || list.block.numbered !== numbered) {
        const block = { kind: 'list' as const, numbered, items: [] };
        blocks.push(block);
        list = { block, indent, empty: false };
      }
      const next = list.block.items.length + 1;
      if (numbered && Number(number) !== next) {
        throw new Problem(line, `a numbered list counts 1, 2, 3, so this would have to be ${next}. If it isn't a list, write ${number}\\.`);
      }
      list.empty = false;
      const own = [text.slice(mark![0].length)];
      if (own[0]!.trim() === '') throw new Problem(line, `there's an item here with nothing in it. A line that's only ${mark![0]} is written ${numbered ? `${number}\\.` : '\\-.'}`);
      if (!isPlain(own[0]!)) throw new Problem(line, notIn(IN_ITEM, own[0]!.trim()));
      for (at++; at < lines.length && isMore(lines[at]!, list.indent); at++) own.push(lines[at]!);
      list.block.items.push(spansOf(own, line));
      continue;
    }
    if (list && !list.empty && indent > list.indent) throw new Problem(line, notIn(IN_ITEM, text));
    list = undefined;
    if (picture) {
      const read = pictureOf(text);
      if (!read) throw new Problem(line, NO_PICTURE);
      if (++pictures > PICTURES_MOST) throw new Problem(line, TOO_MANY_PICTURES);
      blocks.push(read);
      at++;
    } else if (hashes) {
      if (hashes.length === 1 || hashes.length > 3 || !/^#+[ \t]/.test(text)) {
        throw new Problem(line, 'a heading is written ## and a space, a smaller one ### and a space. A line that really starts with # is written \\#.');
      }
      blocks.push({ kind: 'heading', level: hashes.length as 2 | 3, text: spansOf([text.slice(hashes.length)], line) });
      at++;
    } else if (quote) {
      const paragraphs: Span[][] = [];
      let own: string[] = [];
      let from = line;
      const end = () => {
        if (own.length > 0) paragraphs.push(spansOf(own, from));
        own = [];
      };
      for (; at < lines.length && lines[at]!.trim().startsWith('>'); at++) {
        const inside = lines[at]!.trim().slice(1).trim();
        if (inside === '') {
          end();
          continue;
        }
        if (!isPlain(inside)) throw new Problem(at + 1, notIn(IN_QUOTE, inside));
        if (own.length === 0) from = at + 1;
        own.push(inside);
      }
      end();
      blocks.push({ kind: 'quote', paragraphs });
    } else {
      const own = [text];
      for (at++; at < lines.length && isPlain(lines[at]!); at++) own.push(lines[at]!);
      blocks.push({ kind: 'paragraph', text: spansOf(own, line) });
    }
  }
  return blocks;
}

function isPlain(line: string): boolean {
  const text = line.trim();
  return text !== '' && !MARK.test(text) && !/^\*[ \t]/.test(text);
}

function isMore(line: string, indent: number): boolean {
  return isPlain(line) && line.length - line.trimStart().length > indent;
}

// What's up to the next letter that spansOf has to look at.
const WORDS = /[^\\*[\]\n]*/y;

// The words of one paragraph, item or heading. Stars switch bold and italic on and off, so three of them can end one and
// start the other: no guessing which belongs to which.
function spansOf(lines: readonly string[], firstLine: number): Span[] {
  const source = lines.map((line) => line.trim()).join('\n');
  const spans: Span[] = [];
  let line = firstLine;
  let text = '';
  // The line each was switched on at.
  let bold: number | undefined;
  let italic: number | undefined;
  let link: { line: number; from: number } | undefined;
  const end = () => {
    if (text !== '') spans.push({ text, ...(bold && { bold: true }), ...(italic && { italic: true }) });
    text = '';
  };
  for (let i = 0; i < source.length; i++) {
    const letter = source[i]!;
    if (letter === '\\') {
      const next = source[++i];
      if (next === undefined || !'\\*[]#>-.|!'.includes(next)) throw new Problem(line, 'there\'s a \\ in front of something that needs none. A real \\ is written \\\\.');
      text += next;
    } else if (letter === '*') {
      let stars = 1;
      while (source[i + 1] === '*') (stars++, i++);
      if (stars > 3) throw new Problem(line, `there are ${stars} * in a row, which doesn't mean anything. A real * is written \\*.`);
      end();
      if (stars !== 1) bold = bold ? undefined : line;
      if (stars !== 2) italic = italic ? undefined : line;
    } else if (letter === '[') {
      if (link) throw new Problem(line, "there's a [ inside the words of a link. A real [ is written \\[.");
      end();
      link = { line, from: spans.length };
    } else if (letter === ']') {
      const close = source[i + 1] === '(' ? source.indexOf(')', i) : -1;
      if (!link || close === -1) throw new Problem(line, 'a link is written [words](https://example.com). A real ] is written \\].');
      end();
      const address = source.slice(i + 2, close);
      const short = address.length > 100 ? `${address.slice(0, 100)}…` : address;
      if (!isAddress(address)) {
        throw new Problem(line, `a link can't go to "${short}". It goes to a whole address that starts with https://, http:// or mailto:, with no spaces, and ( and ) in it written %28 and %29.`);
      }
      if (spans.slice(link.from).every((span) => span.text.trim() === '')) throw new Problem(line, `the link to ${short} has no words to press.`);
      for (const span of spans.slice(link.from)) span.link = address;
      link = undefined;
      i = close;
    } else {
      if (letter === '\n') line++;
      WORDS.lastIndex = i + 1;
      const more = WORDS.exec(source)![0];
      text += letter + more;
      i += more.length;
    }
  }
  end();
  if (link) throw new Problem(link.line, 'a [ is never closed. A link is written [words](https://example.com), a real [ is written \\[.');
  if (bold) throw new Problem(bold, 'a ** is never closed. A real * is written \\*.');
  if (italic) throw new Problem(italic, 'a * is never closed. A real * is written \\*.');
  return spans;
}

// Nothing a browser would run, and nothing that would end the link early in the text or in the HTML. Our own rule, and not
// `URL.canParse`: the box asks in the browser and the server asks again, and Chrome says yes to addresses that Node says no to.
// The site's name is letters in any script, or numbers with colons in [ ].
const WEB = /^https?:\/\/(?:[^/?#@]*@)?(?:[\p{L}\p{N}\p{So}_][^\x00-,/:-@[-^`{-\x7f]*|\[[\da-f:.]+\])(?::(\d{0,5}))?(?:[/?#]|$)/iu;
export function isAddress(address: string): boolean {
  if (/[\s\p{C}()<>"\\]/u.test(address)) return false;
  if (/^mailto:./i.test(address)) return true;
  const web = WEB.exec(address);
  return web !== null && Number(web[1] ?? 0) <= 65535;
}

// The one shape there is for what a page shows. A paste or a script can bring empty paragraphs, two lists where one ends
// and the next begins, bold that's cut in three. Throws on a link that isAddress says no to: that's for whoever made it.
export function tidy(blocks: readonly Block[]): Block[] {
  const tidied: Block[] = [];
  for (const block of blocks) {
    if (block.kind === 'picture') {
      // One line each, whatever brought them.
      const line = (words: string): string => words.replace(/[\r\n]+/g, ' ').trim();
      tidied.push({ ...block, description: line(block.description), caption: line(block.caption) });
    } else if (block.kind === 'paragraph') {
      for (const text of paragraphsOf(block.text)) tidied.push({ kind: 'paragraph', text });
    } else if (block.kind === 'heading') {
      const text = joined(paragraphsOf(block.text), ' ').map((span) => ({ ...span, text: span.text.replaceAll('\n', ' ') }));
      if (text.length > 0) tidied.push({ ...block, text });
    } else if (block.kind === 'quote') {
      const paragraphs = block.paragraphs.flatMap(paragraphsOf);
      const last = tidied.at(-1);
      // Two quotes after one another are one, as with lists: nobody can see where one would end.
      if (last?.kind === 'quote') for (const paragraph of paragraphs) last.paragraphs.push(paragraph);
      else if (paragraphs.length > 0) tidied.push({ kind: 'quote', paragraphs });
    } else {
      const items = block.items.map((item) => joined(paragraphsOf(item), '\n')).filter((item) => item.length > 0);
      const last = tidied.at(-1);
      if (last?.kind === 'list' && last.numbered === block.numbered) for (const item of items) last.items.push(item);
      else if (items.length > 0) tidied.push({ kind: 'list', numbered: block.numbered, items });
    }
  }
  return tidied;
}

function joined(paragraphs: readonly Span[][], by: string): Span[] {
  return merged(paragraphs.flatMap((spans, i) => (i === 0 ? spans : [{ text: by }, ...spans])));
}

// Cut where an empty line is, with no spaces at either end of a line.
function paragraphsOf(spans: readonly Span[]): Span[][] {
  const lines: Span[][] = [[]];
  for (const span of spans) {
    if (span.link !== undefined && !isAddress(span.link)) throw new Error(`"${span.link}" can't be a link`);
    span.text.replace(/\r\n?/g, '\n').split('\n').forEach((text, i) => {
      if (i > 0) lines.push([]);
      lines.at(-1)!.push({ ...span, text });
    });
  }
  const paragraphs: Span[][] = [];
  let open = false;
  for (const line of lines.map(trimmed)) {
    if (line.length === 0) {
      open = false;
      continue;
    }
    if (open) {
      // One at a time: a line can have more pieces than a call takes arguments.
      const into = paragraphs.at(-1)!;
      into.push({ text: '\n' });
      for (const span of line) into.push(span);
    } else paragraphs.push(line);
    open = true;
  }
  return paragraphs.map(merged);
}

function trimmed(line: readonly Span[]): Span[] {
  const spans = line.map((span) => ({ ...span }));
  let from = 0;
  while (from < spans.length && (spans[from]!.text = spans[from]!.text.trimStart()) === '') from++;
  spans.splice(0, from);
  while (spans.length > 0 && (spans.at(-1)!.text = spans.at(-1)!.text.trimEnd()) === '') spans.pop();
  return spans;
}

// A line break or a space between two alike goes with them, so bold over two lines is one bold. Blank words are no link,
// and bold or italic on nothing but blanks is nothing.
function merged(spans: readonly Span[]): Span[] {
  const all: Span[] = [];
  const add = ({ text, bold, italic, link }: Span) => {
    const last = all.at(-1);
    if (last && !last.bold === !bold && !last.italic === !italic && last.link === link) last.text += text;
    else all.push({ text, ...(bold && { bold }), ...(italic && { italic }), ...(link !== undefined && { link }) });
  };
  let blank = '';
  for (const span of spans) {
    if (span.text.trim() === '') {
      blank += span.text;
      continue;
    }
    const last = all.at(-1);
    if (blank !== '') {
      const both = (one: boolean | undefined, other: boolean | undefined) => Boolean(one && other);
      add({ text: blank, bold: both(last?.bold, span.bold), italic: both(last?.italic, span.italic), link: last?.link === span.link ? span.link : undefined });
      blank = '';
    }
    add(span);
  }
  return all;
}

export function writeRich(blocks: readonly Block[]): string {
  return tidy(blocks)
    .map((block) => {
      switch (block.kind) {
        case 'paragraph':
          return linesOf(block.text).join('\n');
        case 'heading':
          return `${'#'.repeat(block.level)} ${linesOf(block.text).join(' ')}`;
        case 'quote':
          return block.paragraphs.map((text) => linesOf(text).map((line) => `> ${line}`).join('\n')).join('\n>\n');
        case 'list':
          return block.items.map((item, i) => `${block.numbered ? `${i + 1}.` : '-'} ${linesOf(item).join('\n  ')}`).join('\n');
        case 'picture':
          return `![${escaped(block.description)}](picture:${block.id})${block.caption && ` ${escaped(block.caption)}`}`;
      }
    })
    .join('\n\n');
}

const escaped = (words: string): string => words.replace(/[\\*[\]]/g, '\\$&');

function linesOf(spans: readonly Span[]): string[] {
  let source = '';
  let now: Span = { text: '' };
  for (const span of [...spans, { text: '' } as Span]) {
    if (now.link !== span.link && now.link !== undefined) source += `](${now.link})`;
    source += '*'.repeat((!now.bold === !span.bold ? 0 : 2) + (!now.italic === !span.italic ? 0 : 1));
    if (now.link !== span.link && span.link !== undefined) source += '[';
    source += escaped(span.text);
    now = span;
  }
  return source.split('\n').map((line) => line.replace(/^(?=[#>|]|-(?:[ \t]|$)|!\[)/, '\\').replace(/^(\d+)(?=\.(?:[ \t]|$))/, '$1\\'));
}

// What's kept of a text somebody sent: the one way to write it, null when there's nothing in it.
export function richToKeep(sent: string): { ok: true; text: string | null } | { ok: false; line: number; problem: string } {
  const read = readRich(sent);
  return read.ok ? { ok: true, text: writeRich(read.blocks) || null } : read;
}

// Where a website gets a picture, and how big it is. Undefined for one that isn't there.
export type Shown = (id: string) => { src: string; width: number; height: number } | undefined;

// The HTML of a text that's kept, for the API. It was read when it was sent, so it's not tidied again: a list can ask for 200.
export function htmlOfRich(stored: string, shown?: Shown): string {
  return richHtml(blocksOf(stored.split('\n')), undefined, shown).toString();
}

// Words from a box that had no marks, such as a long text field: every letter comes out as it was, marks included.
export function plainAsRich(text: string): string {
  // Most articles have nothing in them to change, and turning a field into formatted text asks this of every one there is.
  // Says no to more than it has to, never yes to one that would change: a test asks writeRich too.
  if (text.trim() === text && !/[\\*[\]\r]/.test(text) && !/\n(?:\n\n|[^\S\n]|[#>|!\d-])/.test(text) && !/[^\S\n]\n/.test(text) && !/^[#>|!\d-]/.test(text)) return text;
  return writeRich([{ kind: 'paragraph', text: [{ text }] }]);
}

// Only the words, for a search or a list. Takes what's stored: it doesn't look whether it could be read. Quicker than
// reading it, and a search does this for every entry there is.
export function wordsOfRich(stored: string): string {
  // Of a picture line: what's in it and the caption, not the ! or the id.
  const words = stored.includes('![') ? stored.replace(/(^|\n)!\[(?:\]\(picture:[\w-]+\) ?)?/g, '$1') : stored;
  return words
    .replace(/(^|\n)(?:#{2,3} |> ?|- |\d+\. | {2})/g, '$1')
    .replace(/\\(.)|\*+|\[|\]\([^)]*\)/g, '$1');
}

// What can stand between two letters of a word in a text that's kept, as a pattern: the end of a link, bold and italic going on or
// off, the start of a link, a \ in front of a real mark. In that order, because writeRich writes them so.
export const MARKS_BETWEEN = String.raw`(?:\]\([^)]*\))?\*{0,3}\[?\\?`;

// The HTML of a text as a person reads it on a page of the admin (#208): a heading one level down, so an article's
// `##` is an h3 under the page's h2, and a link opens in a new tab, so pressing it doesn't lose what's typed. With
// `addresses`, where each link goes is written after it.
export function formattedOf(stored: string, addresses = false): Html {
  return richHtml(blocksOf(stored.split('\n')), { addresses });
}

type Admin = { addresses: boolean };

// In the admin: small, the caption, and under it what's in the picture in quiet text, so two that differ only there don't
// look the same.
function adminPicture({ id, description, caption }: Picture): Html {
  return html`<figure><img class="shot" src="/admin/pictures/${id}" alt=""><figcaption>${caption}${
    caption && description ? html`<br>` : ''
  }${description && html`<span class="quiet">${description}</span>`}</figcaption></figure>`;
}

// For a website. `alt=""` with no description, or a screen reader reads out the address.
function publicPicture({ id, description, caption }: Picture, shown?: Shown): Html {
  const at = shown?.(id);
  const img = at ? html`<img src="${at.src}" alt="${description}" width="${at.width}" height="${at.height}">` : '';
  return html`<figure>${img}${caption && html`<figcaption>${caption}</figcaption>`}</figure>`;
}

export function richHtml(blocks: readonly Block[], admin?: Admin, shown?: Shown): Html {
  return html`${blocks.map((block) => {
    switch (block.kind) {
      case 'picture':
        return admin ? adminPicture(block) : publicPicture(block, shown);
      case 'paragraph':
        return html`<p>${inline(block.text, admin)}</p>`;
      case 'heading':
        if (admin) return block.level === 2 ? html`<h3>${inline(block.text, admin)}</h3>` : html`<h4>${inline(block.text, admin)}</h4>`;
        return block.level === 2 ? html`<h2>${inline(block.text, admin)}</h2>` : html`<h3>${inline(block.text, admin)}</h3>`;
      case 'quote':
        return html`<blockquote>${block.paragraphs.map((text) => html`<p>${inline(text, admin)}</p>`)}</blockquote>`;
      case 'list': {
        const items = block.items.map((item) => html`<li>${inline(item, admin)}</li>`);
        return block.numbered ? html`<ol>${items}</ol>` : html`<ul>${items}</ul>`;
      }
    }
  })}`;
}

// Neighbours that share a link are in one <a>, and in there those that share bold in one <strong>.
export function inline(spans: readonly Span[], admin?: Admin): Html {
  return html`${runs(spans, (span) => span.link).map((linked) => {
    const words = runs(linked, (span) => span.bold).map((strong) => {
      const inside = runs(strong, (span) => span.italic).map((em) => {
        const text = em.flatMap((span) => span.text.split('\n').map((line, i) => (i === 0 ? line : html`<br>${line}`)));
        return em[0]!.italic ? html`<em>${text}</em>` : html`${text}`;
      });
      return strong[0]!.bold ? html`<strong>${inside}</strong>` : html`${inside}`;
    });
    if (linked[0]!.link === undefined) return html`${words}`;
    if (!admin) return html`<a href="${linked[0]!.link}">${words}</a>`;
    const link = html`<a href="${linked[0]!.link}" target="_blank" rel="noopener">${words}</a>`;
    return admin.addresses ? html`${link} (${linked[0]!.link})` : link;
  })}`;
}

function runs(spans: readonly Span[], by: (span: Span) => unknown): Span[][] {
  const all: Span[][] = [];
  for (const span of spans) {
    const last = all.at(-1);
    if (last && by(last[0]!) === by(span)) last.push(span);
    else all.push([span]);
  }
  return all;
}

// Reads HTML as our formatted text (#170): what's in the box, what's pasted into it, and what a script sends (#211). Shared, so it asks
// nothing of the page it's in, only of the elements it's given: box.ts gives it the browser's own, from-html.ts gives it a stand-in.

import { isAddress, LOWERED, ORDINARY, RAISED, type Block, type Picture, type Span } from './rich-text.ts';

// What it asks of an element. Anything more has to be in from-html.ts too.
export type Part = { readonly nodeType: number; readonly nodeName: string; readonly textContent: string | null; readonly childNodes: Iterable<Part> };
export type PartElement = Part & {
  readonly className: string;
  readonly classList: { contains(name: string): boolean };
  readonly children: Iterable<PartElement>;
  readonly style: { readonly [K in 'fontWeight' | 'fontStyle' | 'whiteSpace' | 'textDecoration' | 'textDecorationLine' | 'verticalAlign' | 'display']: string };
  getAttribute(name: string): string | null;
  hasAttribute(name: string): boolean;
  closest(selector: '.msoDel'): object | null;
  querySelectorAll(selector: '[style*="mso-list"]'): Iterable<PartElement>;
};

// What a paste had that this kind of text can't hold.
// `marks` and `notes` are the comments of a Word document: where each one is, and the comments themselves.
// `embeds` are what plays or is another page: a video, a map, a post from somewhere.
// `raised` are the raised and lowered bits with a number in them that can't be written with raised or lowered digits.
// `blanks` are blank lines that were read as a space, as a browser does. Only a script is told: what's copied from a page has none.
// `captions` are those that are an ordinary paragraph, because what they were under didn't come along. `pictureLinks` and
// `captionLinks` were on a picture that did, or in its caption, and neither can go anywhere here.
export type Left = { blanks: number; pictures: number; captions: number; pictureLinks: number; captionLinks: number; embeds: number; tables: number; underlined: number; nested: number; inside: number; crossed: number; raised: number; marks: number; notes: number; deleted: number };
export const nothingLeft = (): Left => ({ blanks: 0, pictures: 0, captions: 0, pictureLinks: 0, captionLinks: 0, embeds: 0, tables: 0, underlined: 0, nested: 0, inside: 0, crossed: 0, raised: 0, marks: 0, notes: 0, deleted: 0 });

// Which of our pictures one in the HTML is, undefined when it doesn't come along. Asked once for each, with the words that go with it.
export type Coming = (picture: PartElement, words: { description: string; caption: string }) => string | undefined;

// What the HTML is read with. With `newlines`, a newline in it is a line break and a blank line starts a paragraph: that's how WordPress
// keeps an article, and puts the tags in when it shows one.
export type Reading = { newlines?: boolean | undefined; coming?: Coming | undefined };
// The words of a caption are read on their own. A frame in there is none: each would be read once more for every one it's in.
type Inside = Reading & { inCaption?: boolean };

// `linked` is being in a link that goes somewhere else than to the picture itself. `digits` are what the digits are written with in
// something raised or lowered, null when they stay as they are.
type Look = { bold: boolean; italic: boolean; link?: string | undefined; crossed: boolean; under: boolean; pre: boolean; linked?: boolean; digits?: string | null };
const PLAIN: Look = { bold: false, italic: false, crossed: false, under: false, pre: false };

// What the words being read are part of. `own` is what a list item has so far.
type Place =
  | { in: 'text' }
  | { in: 'heading'; level: number }
  | { in: 'quote'; quote: Block & { kind: 'quote' } }
  | { in: 'item'; list: Block & { kind: 'list' }; own?: Span[] };

// Node.TEXT_NODE and Node.ELEMENT_NODE, which only a browser has.
const TEXT = 3;
const ELEMENT = 1;
const NOTHING = new Set(['SCRIPT', 'STYLE', 'TITLE', 'TEMPLATE', 'NOSCRIPT', 'META', 'LINK']);
const PICTURES = new Set(['IMG', 'PICTURE', 'SVG']);
const EMBEDS = new Set(['VIDEO', 'AUDIO', 'IFRAME', 'OBJECT', 'EMBED', 'CANVAS']);
const TEXTS = new Set(['P', 'DIV']);
// What Word puts in front of an item, and when that's a number: 1. or a) and not a bullet, which may be the letter o.
const IGNORED = /mso-list:\s*Ignore/i;
const NUMBER = /\p{N}|^\(?\p{L}+[.)]/u;
const BLOCKS = new Set(
  'P DIV SECTION ARTICLE ASIDE MAIN HEADER FOOTER NAV FIGURE FIGCAPTION ADDRESS DL DT DD FORM FIELDSET DETAILS SUMMARY HR CENTER PRE'.split(' '),
);

// A picture and the words under it are in one of these, and WordPress has a <div> or a <p> with a class of its own for either.
const isFrame = (element: PartElement): boolean => element.nodeName === 'FIGURE' || element.classList.contains('wp-caption');
const isCaption = (element: PartElement): boolean => element.nodeName === 'FIGCAPTION' || element.classList.contains('wp-caption-text');

// What a card says. What's typed is read, not the attributes, which only say what the card was made with.
function cardOf(element: HTMLElement): Picture {
  const about = element.querySelector('input')?.value ?? '';
  const caption = (element.querySelector('figcaption')?.textContent ?? '').replace(/\u200b/g, '').replace(/\u00a0/g, ' ');
  return { kind: 'picture', id: element.getAttribute('data-picture') ?? '', description: about, caption };
}

// The text in the box, or in a paste when there's a `left` to note what doesn't come along.
export function blocksIn(root: Part, left?: Left, reading: Reading = {}): Block[] {
  const { newlines = false, coming } = reading;
  let { inCaption = false }: Inside = reading;
  const blocks: Block[] = [];
  let place: Place = { in: 'text' };
  // Where the next words go. Undefined: they start something new.
  let into: Span[] | undefined;
  // There was a blank line after the last words, and a <br> right before this.
  let blank = false;
  let broke = false;
  // The list being made out of Word's paragraphs, and how deep its items are.
  let word: { list: Block & { kind: 'list' }; level: number } | undefined;
  // Pictures out of a list, a quote, a heading or a table, which can't have one. They go after it.
  let after: Picture[] = [];
  // Of each caption whose frame was met: whether it's on its picture, or is words of its own now.
  const captions = new Map<PartElement, 'on its picture' | 'words'>();
  // The picture a frame's caption is about, asked for when the frame was met: the caption may stand first.
  const asked = new Map<PartElement, Picture | undefined>();

  const add = (block: Block): void => {
    for (const picture of after) blocks.push(picture);
    after = [];
    blocks.push(block);
  };

  const start = (): Span[] => {
    const spans: Span[] = [];
    if (place.in === 'quote') {
      // A list in the middle of a quote ends it, and what comes after the list is another one.
      if (blocks.at(-1) !== place.quote) add((place.quote = { kind: 'quote', paragraphs: [] }));
      place.quote.paragraphs.push(spans);
    } else if (place.in === 'text') add({ kind: 'paragraph', text: spans });
    // The real level for now, see below.
    else if (place.in === 'heading') add({ kind: 'heading', level: place.level as 2, text: spans });
    else if (place.own !== undefined && place.list.items.at(-1) === place.own) {
      // A second paragraph in an item is another line of it.
      place.own.push({ text: '\n' });
      return place.own;
    } else {
      place.list.items.push(spans);
      place.own = spans;
    }
    return spans;
  };

  const words = (data: string, look: Look) => {
    let text = data.replaceAll('\ufeff', '');
    // A heading is one line. What shows as two in the box is two.
    if (!left && place.in === 'heading' && text.includes('\n')) {
      for (const line of text.split('\n')) {
        words(line, look);
        into = undefined;
      }
      return;
    }
    if (left) {
      text = text.replace(/\u200b/g, '');
      if (!look.pre && newlines) {
        // One at the end of a line that has its <br> already is only how it's written.
        if (broke) text = text.replace(/^[^\S\n]*\n/, '');
        text = text.replace(/[ \t\r\f]+/g, ' ');
      } else if (!look.pre) {
        let said = into !== undefined;
        blank &&= said;
        text.split(/\n[^\S\n]*\n/).forEach((part, i) => {
          if (i > 0) blank = said;
          if (part.trim() === '') return;
          if (blank) left.blanks++;
          blank = false;
          said = true;
        });
        text = text.replace(/[ \t\n\r\f]+/g, ' ');
      }
      broke = false;
      // A browser writes some ordinary spaces this way. One between two words is somebody's own.
      text = text.replace(/\u00a0(?=[ \u00a0]|$)|(?<=^|[ \u00a0])\u00a0/g, ' ');
      if (text.startsWith(' ') && /\s$/.test(into?.at(-1)?.text ?? ' ')) text = text.slice(1);
      if (look.crossed) left.crossed += text.match(/\S+/g)?.length ?? 0;
    }
    if (look.digits) text = text.replaceAll('\u2212', '-').replace(/[\d+-]/g, (one) => look.digits![ORDINARY.indexOf(one)]!);
    if (text === '' || (!into && text.trim() === '')) return;
    into ??= start();
    // A heading in a paste is bold everywhere, and that's only how it looked.
    const bold = look.bold && !(left && place.in === 'heading');
    into.push({ text, ...(bold && { bold }), ...(look.italic && { italic: true }), ...(look.link !== undefined && { link: look.link }) });
  };

  const inside = (node: Part, look: Look, there: Place = place) => {
    const before = place;
    place = there;
    into = undefined;
    walk(node, look);
    into = undefined;
    place = before;
  };

  // Word has no lists in what it copies. There are paragraphs that say in a style of its own that they're an item, with the
  // bullet or the number in them as text.
  const itemOf = (element: PartElement, style: string): Place | undefined => {
    if (place.in !== 'text' || !TEXTS.has(element.nodeName)) return;
    const before = word && blocks.at(-1) === word.list ? word : undefined;
    const item = /mso-list:\s*\w+\s+level(\d+)/.exec(style);
    if (!item) {
      const own = before?.list.items.at(-1);
      return own && element.className.startsWith('MsoList') ? { in: 'item', list: before!.list, own } : undefined;
    }
    const level = Number(item[1]);
    const mark = [...element.querySelectorAll('[style*="mso-list"]')].find((part) => IGNORED.test(part.getAttribute('style')!))?.textContent?.trim() ?? '';
    const numbered = NUMBER.test(mark);
    if (before && level > before.level) left!.nested++;
    if (before && (level > before.level || mark === '' || numbered === before.list.numbered)) before.level = Math.min(level, before.level);
    else {
      word = { list: { kind: 'list', numbered, items: [] }, level };
      add(word.list);
    }
    return { in: 'item', list: word!.list };
  };

  const pictureOf = (element: PartElement, caption: string): Picture | undefined => {
    const description = lineOf(imageIn(element)?.getAttribute('alt') ?? '');
    // One in a caption is an icon at best, and there's no place for it there.
    const id = inCaption ? undefined : coming?.(element, { description, caption });
    return id === undefined ? undefined : { kind: 'picture', id, description, caption };
  };

  // A frame with one picture in it and a caption: the caption is the picture's, if the picture comes.
  const readFrame = (frame: PartElement): void => {
    const own = { pictures: [] as PartElement[], captions: [] as PartElement[], others: 0 };
    partsOf(frame, own);
    const [picture] = own.pictures;
    const [caption] = own.captions;
    if (!caption) return;
    if (coming && picture && own.pictures.length + own.others === 1) {
      // Read on its own first, and what doesn't come along with it only counts if it's used.
      const lost = nothingLeft();
      const spans = blocksIn(caption, lost, { newlines, inCaption: true } as Inside).flatMap(spansIn);
      const comes = pictureOf(picture, lineOf(spans.map(({ text }) => text).join('')));
      asked.set(picture, comes);
      if (comes) {
        lost.captionLinks += spans.filter(({ link, text }, i) => link !== undefined && text.trim() !== '' && spans[i - 1]?.link !== link).length;
        for (const name of Object.keys(lost) as (keyof Left)[]) left![name] += lost[name];
        captions.set(caption, 'on its picture');
      }
    }
    if (own.pictures.length + own.others > 0) for (const each of own.captions) if (!captions.has(each)) captions.set(each, 'words');
  };

  const walk = (node: Part, look: Look): void => {
    for (const child of node.childNodes) {
      if (child.nodeType === TEXT) words(child.textContent ?? '', look);
      if (child.nodeType !== ELEMENT) continue;
      const element = child as PartElement;
      const said = () => element.textContent ?? '';
      const tag = element.nodeName.toUpperCase();
      if (NOTHING.has(tag)) continue;
      const style = left ? (element.getAttribute('style') ?? '') : '';
      if (left && !inCaption && isFrame(element)) readFrame(element);
      const caption = captions.get(element);
      if (caption === 'on its picture') {
        into = undefined;
        continue;
      }
      if (caption === 'words') {
        if (said().trim() !== '') left!.captions++;
        captions.delete(element);
        inCaption = true;
        walk({ nodeType: ELEMENT, nodeName: '', textContent: null, childNodes: [element] }, look);
        inCaption = false;
        continue;
      }
      if (left && isCommentList(style)) {
        left.notes += [...element.children].filter((note) => /mso-element:\s*comment\b/.test(note.getAttribute('style') ?? '')).length;
        continue;
      }
      if (left && isCommentMark(element)) {
        left.marks++;
        continue;
      }
      if (left && isDeleted(element, tag)) {
        left.deleted += said().match(/\S+/g)?.length ?? 0;
        continue;
      }
      if (IGNORED.test(style)) {
        // The number of a heading is part of it.
        const mark = said().trim();
        if (place.in === 'heading' && NUMBER.test(mark)) words(`${mark} `, look);
        if (place.in !== 'text') continue;
      }
      const item = left && itemOf(element, style);
      if (item) {
        inside(element, look, item);
        continue;
      }
      // A card is the picture it stands for. A paste doesn't bring one along yet, so it's counted, as a picture is.
      if (element.hasAttribute('data-picture')) {
        if (left) left.pictures++;
        else {
          into = undefined;
          blocks.push(cardOf(child as unknown as HTMLElement));
          into = undefined;
        }
        continue;
      }
      if (PICTURES.has(tag)) {
        const picture = asked.has(element) ? asked.get(element) : left && pictureOf(element, '');
        if (!picture) {
          if (left) left.pictures++;
        } else {
          if (look.linked) left!.pictureLinks++;
          if (place.in === 'text') {
            // In the middle of words it ends the paragraph, and they go on in the next.
            into = undefined;
            add(picture);
          } else after.push(picture);
        }
      } else if (EMBEDS.has(tag)) {
        if (left) left.embeds++;
      } else if (tag === 'BR') {
        if (!left && place.in === 'heading') into = undefined;
        else into?.push({ text: '\n' });
        broke = true;
      }
      else if (tag === 'TABLE' && left) {
        left.tables++;
        const pictures: Picture[] = [];
        for (const row of rowsOf(element)) {
          into = undefined;
          const cells = (row.nodeName === 'CAPTION' ? [row] : [...row.children]).map((cell) => {
            const inCell = blocksIn(cell, left, { newlines, coming, inCaption } as Inside);
            for (const block of inCell) if (block.kind === 'picture') pictures.push(block);
            return inCell.flatMap(linesIn);
          });
          // A row of nothing but pictures would be a line of nothing but |.
          if (cells.every((lines) => lines.every((line) => line.trim() === ''))) continue;
          cells.forEach((lines, i) => {
            if (i > 0) (into ??= start()).push({ text: ' | ' });
            lines.forEach((line, n) => {
              // Two paragraphs in a cell are two words apart, not one word.
              if (n > 0 && !/\s$/.test(into?.at(-1)?.text ?? ' ')) into!.push({ text: ' ' });
              (into ??= start()).push({ text: line });
            });
          });
        }
        into = undefined;
        for (const picture of pictures) after.push(picture);
      } else if (/^H[1-6]$/.test(tag)) {
        // In a quote it ends it, as a list does.
        inside(element, look, place.in === 'item' ? place : { in: 'heading', level: Number(tag[1]) });
      } else if (tag === 'BLOCKQUOTE') {
        if (place.in === 'item') inside(element, look);
        else {
          const quote: Block & { kind: 'quote' } = { kind: 'quote', paragraphs: [] };
          if (place.in !== 'quote') add(quote);
          inside(element, look, place.in === 'quote' ? place : { in: 'quote', quote });
        }
      } else if (tag === 'UL' || tag === 'OL') {
        // One in another goes flat into the outer one.
        if (place.in === 'item' && left) left.nested++;
        let list = place.in === 'item' ? place.list : undefined;
        if (!list) add((list = { kind: 'list', numbered: tag === 'OL', items: [] }));
        inside(element, look, { in: 'item', list });
      } else if (tag === 'LI' && place.in === 'item') inside(element, look, { in: 'item', list: place.list });
      else if (BLOCKS.has(tag) || tag === 'LI') inside(element, tag === 'PRE' ? { ...look, pre: true } : look);
      else if (left && element.style.display === 'block') inside(element, lookOf(element, tag, look, left));
      else walk(element, lookOf(element, tag, look, left));
    }
  };
  // The style that's on what was pasted as a whole is on its parts too.
  walk(root, PLAIN);
  for (const picture of after) blocks.push(picture);

  // Ours are h3 and h4, because the page has its own h2. In a paste that starts higher, the biggest is the heading.
  const levels = blocks.flatMap((block) => (block.kind === 'heading' ? [block.level as number] : []));
  const top = Math.min(3, ...levels);
  for (const block of blocks) if (block.kind === 'heading') block.level = (block.level as number) === top ? 2 : 3;
  return blocks;
}

// The rows of a table, and what it's called. Not those of a table in one of its cells: they come with that cell.
function rowsOf(table: PartElement): PartElement[] {
  return [...table.children].flatMap((part) => (part.nodeName === 'TR' || part.nodeName === 'CAPTION' ? [part] : part.nodeName === 'TABLE' ? [] : rowsOf(part)));
}

const isCommentList = (style: string): boolean => /mso-element:\s*comment-list/.test(style);
const isCommentMark = (element: PartElement): boolean => element.classList.contains('MsoCommentReference') || element.classList.contains('msocomanchor');
// A tracked change: whoever wrote it took these words out. With who or when on it, because elsewhere a <del> is only a look.
const isDeleted = (element: PartElement, tag: string): boolean =>
  tag === 'DEL' && (element.hasAttribute('cite') || element.hasAttribute('datetime') || element.closest('.msoDel') !== null);

// What a frame has of its own: a frame in it has its own, and so has a caption. Nothing that isn't read, or a caption would be put on a
// picture that never comes. Nor what's in a table: each cell is read by itself.
function partsOf(frame: PartElement, own: { pictures: PartElement[]; captions: PartElement[]; others: number }): void {
  for (const child of frame.children) {
    const tag = child.nodeName.toUpperCase();
    const style = child.getAttribute('style') ?? '';
    if (NOTHING.has(tag) || tag === 'TABLE' || child.hasAttribute('data-picture') || isCommentList(style) || isCommentMark(child) || isDeleted(child, tag) || IGNORED.test(style)) continue;
    if (isCaption(child)) own.captions.push(child);
    else if (PICTURES.has(tag)) own.pictures.push(child);
    else if (EMBEDS.has(tag) || isFrame(child)) own.others++;
    else partsOf(child, own);
  }
}

// The <img> of a <picture>, the only one of the two that says what's in it.
export function imageIn(picture: PartElement): PartElement | undefined {
  return picture.nodeName === 'IMG' ? picture : [...picture.children].find((part) => part.nodeName === 'IMG');
}

const lineOf = (words: string): string => words.replace(/[ \t\n\r\f]+/g, ' ').trim();

// The words of a caption, with a space from one paragraph to the next.
function spansIn(block: Block): Span[] {
  if (block.kind === 'picture') return [];
  const lines = block.kind === 'list' ? block.items : block.kind === 'quote' ? block.paragraphs : [block.text];
  return lines.flatMap((line) => [...line, { text: ' ' }]);
}

// Each line as one piece, or a table in a table in a table passes every piece on again.
function linesIn(block: Block): string[] {
  if (block.kind === 'picture') return [];
  const lines = block.kind === 'list' ? block.items : block.kind === 'quote' ? block.paragraphs : [block.text];
  return lines.map((line) => line.map(({ text }) => text).join('').replaceAll('\n', ' '));
}

function lookOf(element: PartElement, tag: string, look: Look, left: Left | undefined): Look {
  const { fontWeight, fontStyle, whiteSpace } = element.style;
  const line = `${element.style.textDecoration} ${element.style.textDecorationLine}`;
  const now = { ...look };
  if (tag === 'B' || tag === 'STRONG') now.bold = true;
  if (tag === 'I' || tag === 'EM') now.italic = true;
  // What it says wins over what it is: Google Docs puts a whole paste in <b style="font-weight:normal">.
  if (fontWeight !== '') now.bold = /^bold/.test(fontWeight) || Number(fontWeight) >= 600;
  if (fontStyle !== '') now.italic = fontStyle !== 'normal';
  if (whiteSpace !== '') now.pre = whiteSpace.startsWith('pre');
  if (tag === 'A' && element.hasAttribute('href')) {
    const href = element.getAttribute('href')!;
    const address = addressOf(href);
    now.linked = !/^\s*(?:#|$)/.test(href) && !isPictureFile(href);
    if (address !== undefined) now.link = address;
    else if (left && element.textContent?.trim()) left.inside++;
  }
  if (tag === 'S' || tag === 'STRIKE' || tag === 'DEL' || line.includes('line-through')) now.crossed = true;
  if (left && !look.under && now.link === undefined && tag !== 'A' && (tag === 'U' || line.includes('underline'))) {
    if (element.textContent?.trim()) left.underlined++;
    // With no words in it there are none further in either, so nobody has to look again.
    now.under = true;
  }
  const digits = digitsOf(element);
  if (digits !== undefined && look.digits === undefined) {
    const said = (element.textContent ?? '').replace(/[\u200b\ufeff]/g, '').trim();
    // 2 to the 3rd in one is something else than 23.
    const fits = said.length < 100 && /^[\d+\-\u2212\s]+$/.test(said) && timesIn(element).size === 1;
    now.digits = fits ? digits : null;
    // The th of 49th reads the same without, and nobody takes the [1] of a note for part of a number.
    if (left && !fits && /\p{Nd}/u.test(said) && !/^[[(]/.test(said)) left.raised++;
  }
  return now;
}

function digitsOf(element: PartElement): string | undefined {
  const tag = element.nodeName.toUpperCase();
  // The tag wins here: many a site has its <sup> on the line and moves it up another way. Google Docs has no tag, only the style.
  if (tag === 'SUP' || tag === 'SUB') return tag === 'SUP' ? RAISED : LOWERED;
  const { verticalAlign } = element.style;
  return verticalAlign === 'super' ? RAISED : verticalAlign === 'sub' ? LOWERED : undefined;
}

// How many times each of the words in it is raised or lowered again.
function timesIn(part: Part, times = 0, all = new Set<number>()): Set<number> {
  for (const child of part.childNodes) {
    if (child.nodeType === ELEMENT) timesIn(child, digitsOf(child as PartElement) === undefined ? times : times + 1, all);
    else if (child.nodeType === TEXT && child.textContent?.trim()) all.add(times);
  }
  return all;
}

// An address as it's stored, undefined if a link can't go there.
export function addressOf(typed: string): string | undefined {
  const whole = /^www\./i.test(typed.trim()) ? `https://${typed.trim()}` : typed.trim();
  const address = whole.replace(/[\s()<>"\\]/g, (letter) => `%${letter.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0')}`);
  return isAddress(address) ? address : undefined;
}

// A link on a picture that goes to the picture is only its big version. One to Wikipedia's page about it isn't.
function isPictureFile(href: string): boolean {
  const path = href.split(/[?#]/, 1)[0]!.trim();
  return /\.(?:jpe?g|png|webp|gif|avif|tiff?|bmp|svg)$/i.test(path) && !path.includes('/wiki/');
}

// The line under the buttons after a paste (Yusra's 7 in #170).
export function saidOf(left: Left): string {
  const some = (n: number, what: string) => (n === 0 ? [] : [`${n} ${what}${n === 1 ? '' : 's'}`]);
  const gone = [
    ...some(left.pictures, 'picture'),
    ...(left.embeds === 0 ? [] : [left.embeds === 1 ? '1 video or other embed' : `${left.embeds} videos or other embeds`]),
    // Either half can be there without the other.
    ...some(Math.max(left.marks, left.notes), 'comment'),
    ...some(left.deleted, 'deleted word'),
    ...(left.underlined > 0 ? ['underlining'] : []),
    ...(left.inside === 0 ? [] : [`${left.inside} ${left.inside === 1 ? 'link that only works' : 'links that only work'} where you copied this`]),
  ];
  return [
    ...(gone.length === 0 ? [] : [`Left out of that paste: ${gone.join(', ')}.`]),
    ...(left.tables === 0 ? [] : [left.tables === 1 ? 'A table came in as plain lines.' : `${left.tables} tables came in as plain lines.`]),
    ...(left.nested > 0 ? ['A list inside a list came in as one list.'] : []),
    ...(left.crossed === 0 ? [] : [`${left.crossed} crossed-out ${left.crossed === 1 ? 'word came in as an ordinary word. Check it.' : 'words came in as ordinary words. Check them.'}`]),
    ...(left.raised === 0 ? [] : [`${left.raised} raised or lowered ${left.raised === 1 ? 'number came in as an ordinary one. Check it.' : 'numbers came in as ordinary ones. Check them.'}`]),
  ].join(' ');
}

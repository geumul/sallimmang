// The box formatted text is written in (#209). This runs in the browser, and it's the only thing in the admin that does:
// src/served has it with its types taken off, see script.ts.
//
// It's an editable element and the browser's own editing commands. Those are what Ctrl+Z knows how to take back, a paste
// included, and nothing newer does what they do. What's in the box goes back into the plain box it stands in for, as the text
// that somebody would have typed there: the server can't tell the two apart, and if this never runs the plain box is there.
// So whatever a browser makes of the HTML in here, blocksIn has to read it. What a page shows is not to be trusted to be tidy.

import { html, type Html } from './html.ts';
import { inline, isAddress, readRich, tidy, writeRich, type Block, type Picture, type Span } from './rich-text.ts';

// What a paste had that this kind of text can't hold.
// `marks` and `notes` are the comments of a Word document: where each one is, and the comments themselves.
type Left = { pictures: number; tables: number; underlined: boolean; nested: boolean; inside: number; crossed: number; marks: number; notes: number; deleted: number };

type Look = { bold: boolean; italic: boolean; link?: string | undefined; crossed: boolean; pre: boolean };
const PLAIN: Look = { bold: false, italic: false, crossed: false, pre: false };

// What the words being read are part of. `own` is what a list item has so far.
type Place =
  | { in: 'text' }
  | { in: 'heading'; level: number }
  | { in: 'quote'; quote: Block & { kind: 'quote' } }
  | { in: 'item'; list: Block & { kind: 'list' }; own?: Span[] };

const NOTHING = new Set(['SCRIPT', 'STYLE', 'TITLE', 'TEMPLATE', 'NOSCRIPT', 'META', 'LINK']);
const PICTURES = new Set(['IMG', 'PICTURE', 'SVG', 'VIDEO', 'AUDIO', 'IFRAME', 'OBJECT', 'EMBED', 'CANVAS']);
const TEXTS = new Set(['P', 'DIV']);
// What Word puts in front of an item, and when that's a number: 1. or a) and not a bullet, which may be the letter o.
const IGNORED = /mso-list:\s*Ignore/i;
const NUMBER = /\p{N}|^\(?\p{L}+[.)]/u;
// A picture in the box (#180): a card, `<figure data-picture>`, that isn't typed into. Its caption and what's in it are.
const CARD = 'figure[data-picture]';
// A caret is in a text node, not in an element, once there's a word there.
const cardAt = (node: EventTarget | null): HTMLElement | undefined =>
  (node instanceof Element ? node : node instanceof Node ? node.parentElement : null)?.closest<HTMLElement>(CARD) ?? undefined;
const BLOCKS = new Set(
  'P DIV SECTION ARTICLE ASIDE MAIN HEADER FOOTER NAV FIGURE FIGCAPTION ADDRESS DL DT DD FORM FIELDSET DETAILS SUMMARY HR CENTER PRE'.split(' '),
);

// What a card says. What's typed is read, not the attributes, which only say what the card was made with.
function cardOf(element: HTMLElement): Picture {
  const about = element.querySelector('input')?.value ?? '';
  const caption = (element.querySelector('figcaption')?.textContent ?? '').replace(/\u200b/g, '').replace(/\u00a0/g, ' ');
  return { kind: 'picture', id: element.getAttribute('data-picture') ?? '', description: about, caption };
}

// The text in the box, or in a paste when there's a `left` to note what doesn't come along.
export function blocksIn(root: Node, left?: Left): Block[] {
  const blocks: Block[] = [];
  let place: Place = { in: 'text' };
  // Where the next words go. Undefined: they start something new.
  let into: Span[] | undefined;
  // The list being made out of Word's paragraphs, and how deep its items are.
  let word: { list: Block & { kind: 'list' }; level: number } | undefined;

  const start = (): Span[] => {
    const spans: Span[] = [];
    if (place.in === 'quote') {
      // A list in the middle of a quote ends it, and what comes after the list is another one.
      if (blocks.at(-1) !== place.quote) blocks.push((place.quote = { kind: 'quote', paragraphs: [] }));
      place.quote.paragraphs.push(spans);
    } else if (place.in === 'text') blocks.push({ kind: 'paragraph', text: spans });
    // The real level for now, see below.
    else if (place.in === 'heading') blocks.push({ kind: 'heading', level: place.level as 2, text: spans });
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
      if (!look.pre) text = text.replace(/[ \t\n\r\f]+/g, ' ');
      // A browser writes some ordinary spaces this way. One between two words is somebody's own.
      text = text.replace(/\u00a0(?=[ \u00a0]|$)|(?<=^|[ \u00a0])\u00a0/g, ' ');
      if (text.startsWith(' ') && /\s$/.test(into?.at(-1)?.text ?? ' ')) text = text.slice(1);
      if (look.crossed) left.crossed += text.match(/\S+/g)?.length ?? 0;
    }
    if (text === '' || (!into && text.trim() === '')) return;
    into ??= start();
    // A heading in a paste is bold everywhere, and that's only how it looked.
    const bold = look.bold && !(left && place.in === 'heading');
    into.push({ text, ...(bold && { bold }), ...(look.italic && { italic: true }), ...(look.link !== undefined && { link: look.link }) });
  };

  const inside = (node: Node, look: Look, there: Place = place) => {
    const before = place;
    place = there;
    into = undefined;
    walk(node, look);
    into = undefined;
    place = before;
  };

  // Word has no lists in what it copies. There are paragraphs that say in a style of its own that they're an item, with the
  // bullet or the number in them as text.
  const itemOf = (element: HTMLElement, style: string): Place | undefined => {
    if (place.in !== 'text' || !TEXTS.has(element.nodeName)) return;
    const before = word && blocks.at(-1) === word.list ? word : undefined;
    const item = /mso-list:\s*\w+\s+level(\d+)/.exec(style);
    if (!item) {
      const own = before?.list.items.at(-1);
      return own && element.className.startsWith('MsoList') ? { in: 'item', list: before!.list, own } : undefined;
    }
    const level = Number(item[1]);
    const mark = [...element.querySelectorAll('[style*="mso-list"]')].find((part) => IGNORED.test(part.getAttribute('style')!))?.textContent.trim() ?? '';
    const numbered = NUMBER.test(mark);
    if (before && level > before.level) left!.nested = true;
    if (before && (level > before.level || mark === '' || numbered === before.list.numbered)) before.level = Math.min(level, before.level);
    else {
      word = { list: { kind: 'list', numbered, items: [] }, level };
      blocks.push(word.list);
    }
    return { in: 'item', list: word!.list };
  };

  const walk = (node: Node, look: Look): void => {
    for (const child of node.childNodes) {
      if (child.nodeType === Node.TEXT_NODE) words((child as Text).data, look);
      if (child.nodeType !== Node.ELEMENT_NODE) continue;
      const element = child as HTMLElement;
      const tag = element.nodeName.toUpperCase();
      if (NOTHING.has(tag)) continue;
      const style = left ? (element.getAttribute('style') ?? '') : '';
      if (left && /mso-element:\s*comment-list/.test(style)) {
        left.notes += [...element.children].filter((note) => /mso-element:\s*comment\b/.test(note.getAttribute('style') ?? '')).length;
        continue;
      }
      if (left && (element.classList.contains('MsoCommentReference') || element.classList.contains('msocomanchor'))) {
        left.marks++;
        continue;
      }
      // A tracked change: whoever wrote it took these words out. With who or when on it, because elsewhere a <del> is only a look.
      if (left && tag === 'DEL' && (element.hasAttribute('cite') || element.hasAttribute('datetime') || element.closest('.msoDel'))) {
        left.deleted += element.textContent.match(/\S+/g)?.length ?? 0;
        continue;
      }
      if (IGNORED.test(style)) {
        // The number of a heading is part of it.
        const mark = element.textContent.trim();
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
          blocks.push(cardOf(element));
          into = undefined;
        }
        continue;
      }
      if (PICTURES.has(tag)) {
        if (left) left.pictures++;
      } else if (tag === 'BR') {
        if (!left && place.in === 'heading') into = undefined;
        else into?.push({ text: '\n' });
      }
      else if (tag === 'TABLE' && left) {
        left.tables++;
        for (const row of element.querySelectorAll('tr')) {
          into = undefined;
          [...row.children].forEach((cell, i) => {
            if (i > 0) (into ??= start()).push({ text: ' | ' });
            for (const { text } of blocksIn(cell, left).flatMap(linesIn)) (into ??= start()).push({ text });
          });
        }
        into = undefined;
      } else if (/^H[1-6]$/.test(tag)) {
        // In a quote it ends it, as a list does.
        inside(element, look, place.in === 'item' ? place : { in: 'heading', level: Number(tag[1]) });
      } else if (tag === 'BLOCKQUOTE') {
        if (place.in === 'item') inside(element, look);
        else {
          const quote: Block & { kind: 'quote' } = { kind: 'quote', paragraphs: [] };
          if (place.in !== 'quote') blocks.push(quote);
          inside(element, look, place.in === 'quote' ? place : { in: 'quote', quote });
        }
      } else if (tag === 'UL' || tag === 'OL') {
        // One in another goes flat into the outer one.
        if (place.in === 'item' && left) left.nested = true;
        let list = place.in === 'item' ? place.list : undefined;
        if (!list) blocks.push((list = { kind: 'list', numbered: tag === 'OL', items: [] }));
        inside(element, look, { in: 'item', list });
      } else if (tag === 'LI' && place.in === 'item') inside(element, look, { in: 'item', list: place.list });
      else if (BLOCKS.has(tag) || tag === 'LI') inside(element, tag === 'PRE' ? { ...look, pre: true } : look);
      else if (left && element.style.display === 'block') inside(element, lookOf(element, tag, look, left));
      else walk(element, lookOf(element, tag, look, left));
    }
  };
  // The style that's on what was pasted as a whole is on its parts too.
  walk(root, PLAIN);

  // Ours are h3 and h4, because the page has its own h2. In a paste that starts higher, the biggest is the heading.
  const levels = blocks.flatMap((block) => (block.kind === 'heading' ? [block.level as number] : []));
  const top = Math.min(3, ...levels);
  for (const block of blocks) if (block.kind === 'heading') block.level = (block.level as number) === top ? 2 : 3;
  return blocks;
}

function linesIn(block: Block): Span[] {
  // Nothing that's read from a browser is a picture.
  if (block.kind === 'picture') return [];
  const lines = block.kind === 'list' ? block.items : block.kind === 'quote' ? block.paragraphs : [block.text];
  return lines.flat().map(({ text }) => ({ text: text.replaceAll('\n', ' ') }));
}

function lookOf(element: HTMLElement, tag: string, look: Look, left: Left | undefined): Look {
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
    const address = addressOf(element.getAttribute('href')!);
    if (address !== undefined) now.link = address;
    else if (left && element.textContent.trim() !== '') left.inside++;
  }
  if (tag === 'S' || tag === 'STRIKE' || tag === 'DEL' || line.includes('line-through')) now.crossed = true;
  if (left && now.link === undefined && tag !== 'A' && (tag === 'U' || line.includes('underline')) && element.textContent.trim() !== '') left.underlined = true;
  return now;
}

// An address as it's stored, undefined if a link can't go there.
export function addressOf(typed: string): string | undefined {
  const whole = /^www\./i.test(typed.trim()) ? `https://${typed.trim()}` : typed.trim();
  const address = whole.replace(/[\s()<>"\\]/g, (letter) => `%${letter.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0')}`);
  return isAddress(address) ? address : undefined;
}

// How it stands in the box. Each paragraph of a quote is a quote, so every element at the top is one the buttons can change
// into another.
export function shown(blocks: readonly Block[]): Html {
  return html`${blocks.map((block) => {
    if (block.kind === 'paragraph') return html`<p>${inline(block.text)}</p>`;
    if (block.kind === 'heading') return block.level === 2 ? html`<h3>${inline(block.text)}</h3>` : html`<h4>${inline(block.text)}</h4>`;
    if (block.kind === 'quote') return html`${block.paragraphs.map((text) => html`<blockquote>${inline(text)}</blockquote>`)}`;
    if (block.kind === 'picture') return card(block);
    const items = block.items.map((item) => html`<li>${inline(item)}</li>`);
    return block.numbered ? html`<ol>${items}</ol>` : html`<ul>${items}</ul>`;
  })}`;
}

// A picture as the box shows it: the picture, its caption, and what's in it, which is typed. Remove takes it out.
function card({ id, description, caption }: Picture): Html {
  return html`<figure contenteditable="false" data-picture="${id}"><img class="shot" src="/admin/pictures/${id}" alt=""><figcaption contenteditable="true" role="textbox" aria-multiline="true" aria-label="Caption">${caption}</figcaption><p><label>What's in the picture, for someone who can't see it <input type="text" value="${description}"></label> <button type="button" data-remove>Remove picture</button></p></figure>`;
}

// Put right what a browser made of the cards: Safari takes contenteditable off what insertHTML puts in, and an input's value
// is copied into its attribute, so that a copy of the box has what's typed.
function cardsIn(box: HTMLElement): void {
  for (const card of box.querySelectorAll<HTMLElement>(CARD)) {
    card.contentEditable = 'false';
    const caption = card.querySelector<HTMLElement>('figcaption');
    if (caption) caption.contentEditable = 'true';
    const about = card.querySelector('input');
    if (about) about.setAttribute('value', about.value);
  }
}

// The words of a block that's one line, undefined if it's more.
function lineOf(block: Block): Span[] | undefined {
  if (block.kind === 'picture') return undefined;
  const lines = block.kind === 'list' ? block.items : block.kind === 'quote' ? block.paragraphs : [block.text];
  return lines.length === 1 ? lines[0] : undefined;
}

// The line under the buttons after a paste (Yusra's 7 in #170).
export function saidOf(left: Left): string {
  const some = (n: number, what: string) => (n === 0 ? [] : [`${n} ${what}${n === 1 ? '' : 's'}`]);
  const gone = [
    ...some(left.pictures, 'picture'),
    // Either half can be there without the other.
    ...some(Math.max(left.marks, left.notes), 'comment'),
    ...some(left.deleted, 'deleted word'),
    ...(left.underlined ? ['underlining'] : []),
    ...(left.inside === 0 ? [] : [`${left.inside} ${left.inside === 1 ? 'link that only works' : 'links that only work'} where you copied this`]),
  ];
  return [
    ...(gone.length === 0 ? [] : [`Left out of that paste: ${gone.join(', ')}.`]),
    ...(left.tables === 0 ? [] : [left.tables === 1 ? 'A table came in as plain lines.' : `${left.tables} tables came in as plain lines.`]),
    ...(left.nested ? ['A list inside a list came in as one list.'] : []),
    ...(left.crossed === 0 ? [] : [`${left.crossed} crossed-out ${left.crossed === 1 ? 'word came in as an ordinary word. Check it.' : 'words came in as ordinary words. Check them.'}`]),
  ].join(' ');
}

const FIREFOX = typeof navigator !== 'undefined' && navigator.userAgent.includes('Firefox/');

const SAFARI = typeof navigator !== 'undefined' && navigator.vendor.startsWith('Apple');

const HEADINGS = 'h3, h4';
const PARTS = 'li, h3, h4, blockquote, p';

const TOOLS = [
  ['h3', 'Heading'],
  ['h4', 'Subheading'],
  ['bold', 'Bold'],
  ['italic', 'Italic'],
  ['link', 'Link'],
  ['ul', 'List'],
  ['ol', 'Numbered list'],
  ['blockquote', 'Quote'],
] as const;
type Tool = (typeof TOOLS)[number][0];

// Pictures added to a box (#180, rule 14). The server refuses a bigger one, and a text has 200 at most.
const PICTURE_MAX = 25 * 1024 * 1024;
const PICTURES_IN_TEXT = 200;
// A held picture is dropped a day after it was picked, so one held this long is sent again when Save is pressed.
const HELD_LONG = 20 * 60 * 60 * 1000;
// Said where Save or Publish is pressed while a picture goes up. Yusra's words: on a publishing type there's no Save.
const WAIT = "A picture is still being added. Press the button again when it's there.";
// Once the last one is there after Save waited for it, Save is pressed again. Said in place of WAIT.
const THERE = "The picture is there now. Nothing's saved yet: press the button again.";
// Copy for when the answer isn't the server's: a page from nginx, or none while it restarts. Yusra's line.
const NOT_HERE = "That picture wasn't added. It didn't get through. Check you're online and pick it again. If it keeps happening, tell whoever runs sallimmang.";

function boxFor(area: HTMLTextAreaElement): void {
  // Somebody was quicker than this script. Taking the box from under their hands is worse than leaving it plain.
  if (document.activeElement === area && area.value !== area.defaultValue) return;
  const read = readRich(area.value);
  // Marks that can't be read, from somebody who had the plain box. The page says what's wrong, and there it can be put right.
  if (!read.ok) return;

  const { id } = area;
  const field = area.closest<HTMLElement>('.rich')!;
  const label = field.querySelector<HTMLLabelElement>(`label[for="${id}"]`)!;
  const box = document.createElement('div');
  box.className = 'box';
  box.contentEditable = 'true';
  box.setAttribute('role', 'textbox');
  box.setAttribute('aria-multiline', 'true');
  box.setAttribute('aria-labelledby', (label.id = `${id}-label`));
  for (const name of ['aria-invalid', 'aria-describedby']) if (area.hasAttribute(name)) box.setAttribute(name, area.getAttribute(name)!);
  if (area.required) box.setAttribute('aria-required', 'true');
  // A picture with no text beside it on that side has an empty line there, so there's somewhere to type above a first one and
  // between two. Nothing's in it, so it isn't saved.
  const fill = (blocks: readonly Block[]) => {
    const gap = '<p><br></p>';
    const text = (block?: Block) => block !== undefined && block.kind !== 'picture';
    let made = '';
    blocks.forEach((block, i) => {
      if (!text(blocks[i - 1]) && !text(block)) made += gap;
      made += shown([block]).toString();
    });
    if (!text(blocks.at(-1))) made += gap;
    box.innerHTML = made || gap;
  };
  fill(read.blocks);

  // Nothing is written until something's changed, so a form that's only opened and saved sends back what came.
  let waiting: ReturnType<typeof setTimeout> | undefined;
  let written = area.value;
  const write = () => {
    clearTimeout(waiting);
    waiting = undefined;
    area.value = written = writeRich(blocksIn(box));
    area.dispatchEvent(new Event('change', { bubbles: true }));
  };
  // After Back, Chrome puts what was typed into the plain box, and only once the page has loaded.
  addEventListener('pageshow', () => {
    if (waiting !== undefined || area.value === written) return;
    const typed = readRich(area.value);
    if (typed.ok) fill(typed.blocks);
    written = area.value;
  });

  const place = () => {
    const had = document.activeElement === area || area.autofocus;
    area.removeAttribute('id');
    area.hidden = true;
    box.id = id;
    area.before(box);
    label.addEventListener('click', () => box.focus());
    if (had) box.focus();
  };

  if (area.readOnly) {
    // To read and copy from, and a keyboard has to be able to get in and select.
    box.setAttribute('aria-readonly', 'true');
    for (const type of ['beforeinput', 'paste', 'cut', 'drop']) box.addEventListener(type, (event) => event.preventDefault());
    return place();
  }

  // The line that says how the marks are written is for the plain box.
  const marks = document.getElementById(`${id}-marks`);
  const described = (box.getAttribute('aria-describedby') ?? '').split(' ').filter((other) => other !== '' && other !== marks?.id);
  if (described.length === 0) box.removeAttribute('aria-describedby');
  else box.setAttribute('aria-describedby', described.join(' '));

  const tools = document.createElement('div');
  tools.className = 'tools';
  tools.innerHTML = html`<div role="toolbar" aria-labelledby="${label.id}">${TOOLS.map(([tool, name]) => html`<button type="button" data-tool="${tool}" ${tool === 'link' ? html`aria-expanded` : html`aria-pressed`}="false" tabindex="${tool === 'h3' ? 0 : -1}">${name}</button>`)} <button type="button" data-do="picture" tabindex="-1">Add picture</button></div>
<div class="address" hidden><label for="${id}-address">Address</label> <input type="text" inputmode="url" id="${id}-address" aria-describedby="${id}-wrong"> <button type="button" data-do="add">Add link</button> <button type="button" data-do="remove">Remove link</button> <span id="${id}-wrong" role="alert"></span></div>
<div class="picturing"><input type="file" accept="image/jpeg,image/png,image/webp" hidden> <span class="picture-adding" role="status"></span> <span class="picture-wrong" role="alert"></span></div>
<div class="pasted" role="status"></div>`.toString();
  const buttons = new Map([...tools.querySelectorAll<HTMLButtonElement>('[data-tool]')].map((button) => [button.dataset['tool'] as Tool, button]));
  const row = tools.querySelector<HTMLElement>('.address')!;
  const address = row.querySelector('input')!;
  const [add, remove] = [...row.querySelectorAll('button')] as [HTMLButtonElement, HTMLButtonElement];
  const wrong = row.querySelector('span')!;
  const said = tools.querySelector<HTMLElement>('.pasted')!;
  const addPicture = tools.querySelector<HTMLButtonElement>('[data-do="picture"]')!;
  const pictureFile = tools.querySelector<HTMLInputElement>('.picturing input')!;
  const pictureWrong = tools.querySelector<HTMLElement>('.picture-wrong')!;
  // The line under the buttons says which one is going up; a picture that's there or refused takes it away.
  const pictureAdding = tools.querySelector<HTMLElement>('.picture-adding')!;
  const originals = document.createElement('p');
  originals.className = 'originals';
  originals.textContent = 'Pictures are made smaller and where they were taken is removed. Keep your originals. Anyone with a picture\'s address can see it.';

  // Where the caret was last in this box: a button, or the address, takes the keyboard away from it.
  let last: Range | undefined;
  const at = (selector: string): HTMLElement | undefined => {
    note();
    const node = last?.startContainer;
    const element = node instanceof Element ? node : node?.parentElement;
    const found = element?.closest<HTMLElement>(selector);
    return found && box.contains(found) && found !== box ? found : undefined;
  };
  const back = () => {
    // Putting the caret where it is already would forget a bold that was just switched on or off.
    if (note() && document.activeElement === box) return;
    box.focus();
    if (!last) return;
    const selection = getSelection()!;
    selection.removeAllRanges();
    selection.addRange(last);
  };
  const run = (command: string, value?: string) => document.execCommand(command, false, value);
  const tagOf = () => at(PARTS)?.nodeName.toLowerCase();
  const listOf = () => at('li')?.parentElement?.nodeName.toLowerCase();

  // Asked for as well as listened for: the browser says so a moment late, and somebody who types fast is ahead of it. It's
  // still in the box when a button has the keyboard.
  const note = (): boolean => {
    const selection = getSelection()!;
    const here = selection.rangeCount > 0 && box.contains(selection.anchorNode);
    if (here) last = selection.getRangeAt(0).cloneRange();
    return here;
  };
  const states = () => {
    const [part, list] = [tagOf(), listOf()];
    for (const [tool, button] of buttons) {
      if (tool === 'link') continue;
      const on = tool === 'bold' || tool === 'italic' ? document.queryCommandState(tool) : tool === 'ul' || tool === 'ol' ? list === tool : part === tool;
      button.setAttribute('aria-pressed', String(on));
    }
    // A heading is bold as it is. Not `disabled`: the keyboard may be on it, or have no other way to the buttons.
    buttons.get('bold')!.setAttribute('aria-disabled', String(at(HEADINGS) !== undefined));
  };
  document.addEventListener('selectionchange', () => {
    if (note()) states();
  });

  // A selection that holds a card, as Ctrl+A over the whole article does.
  const selectedCard = (): boolean => {
    const selection = getSelection();
    return !!selection && selection.rangeCount > 0 && [...box.querySelectorAll(CARD)].some((card) => selection.getRangeAt(0).intersectsNode(card));
  };
  const press = (tool: Tool) => {
    // The tools are for the text. A caption is plain, and a card that's selected is left as it is.
    if (at(CARD) || selectedCard()) return;
    if (tool === 'link') return void (row.hidden ? askAddress() : closeRow());
    back();
    if (tool === 'bold' && at(HEADINGS)) return;
    if (tool === 'bold' || tool === 'italic') run(tool);
    else if (tool === 'ul' || tool === 'ol') {
      if (at('h3, h4, blockquote')) run('formatBlock', '<p>');
      run(tool === 'ul' ? 'insertUnorderedList' : 'insertOrderedList');
    } else {
      const same = tagOf() === tool;
      const list = listOf();
      if (list) run(list === 'ul' ? 'insertUnorderedList' : 'insertOrderedList');
      run('formatBlock', same ? '<p>' : `<${tool}>`);
    }
    states();
  };

  const closeRow = () => {
    row.hidden = true;
    buttons.get('link')!.setAttribute('aria-expanded', 'false');
    back();
  };
  // A double click on a link can select it from the end of the word before.
  const linkHere = (): HTMLElement | undefined => {
    const inside = at('a');
    if (inside || !last || last.collapsed) return inside;
    const words = last.toString().trim();
    return [...box.querySelectorAll('a')].find((link) => last!.intersectsNode(link) && link.textContent.includes(words));
  };
  const askAddress = () => {
    const link = linkHere();
    address.value = link?.getAttribute('href') ?? '';
    add.textContent = link ? 'Change link' : 'Add link';
    remove.hidden = link === undefined;
    wrong.textContent = '';
    row.hidden = false;
    buttons.get('link')!.setAttribute('aria-expanded', 'true');
    address.focus();
    address.select();
  };
  const wholeLink = () => {
    const link = linkHere();
    if (!link) return;
    last = document.createRange();
    last.selectNodeContents(link);
  };
  const link = () => {
    const to = addressOf(address.value);
    if (to === undefined) {
      wrong.textContent = 'A link goes to a whole address, one that starts with https://, http:// or mailto:.';
      address.setAttribute('aria-invalid', 'true');
      return address.focus();
    }
    address.removeAttribute('aria-invalid');
    wholeLink();
    closeRow();
    // Nothing was selected: the address is what there is to press.
    if (last === undefined || last.collapsed) run('insertHTML', html`<a href="${to}">${to}</a>`.toString());
    else run('createLink', to);
  };
  add.addEventListener('click', link);
  remove.addEventListener('click', () => {
    wholeLink();
    closeRow();
    run('unlink');
  });
  row.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') closeRow();
    // Enter in a box of a form saves the entry.
    if (event.key !== 'Enter' || event.target !== address) return;
    event.preventDefault();
    if (!event.isComposing) link();
  });
  let composing = false;
  box.addEventListener('compositionstart', () => {
    composing = true;
    // A Korean syllable over a selection replaces it, and a browser won't let beforeinput stop that (#180). So a selection that
    // holds a picture is moved to its end first: the words go in after it, and the picture stays. Words selected in a caption
    // are only words.
    const selection = getSelection();
    if (!selection || selection.rangeCount === 0 || selection.isCollapsed) return;
    const range = selection.getRangeAt(0);
    if (cardAt(range.commonAncestorContainer)) return;
    if ([...box.querySelectorAll<HTMLElement>(CARD)].some((card) => range.intersectsNode(card))) selection.collapseToEnd();
  });
  box.addEventListener('compositionend', () => (composing = false));
  for (const [tool, button] of buttons) {
    button.addEventListener('click', () => press(tool));
    // The keyboard stays in the box. Not in the middle of a Korean syllable: leaving is what finishes that.
    button.addEventListener('mousedown', (event) => composing || event.preventDefault());
  }

  // One stop for Tab, and arrows from one button to the next.
  const bar = [...buttons.values(), addPicture];
  for (const button of bar) button.addEventListener('focus', () => bar.forEach((other) => (other.tabIndex = other === button ? 0 : -1)));
  bar[0]!.parentElement!.addEventListener('keydown', (event) => {
    const now = bar.indexOf(event.target as HTMLButtonElement);
    const to = { ArrowRight: now + 1, ArrowLeft: now - 1, Home: 0, End: -1 }[event.key];
    if (to === undefined || event.ctrlKey || event.metaKey || event.altKey) return;
    event.preventDefault();
    bar.at(to % bar.length)!.focus();
  });

  // A paste of whole blocks takes a few commands. What the box was between them, so that Ctrl+Z goes past it.
  const between = new Set<string>();
  let before: { html: string; text: string; from: Node; start: number; to: Node; end: number } | undefined;

  const topOf = (node: Node, offset: number): Node => {
    if (node === box) return box.childNodes[Math.min(offset, box.childNodes.length - 1)] ?? box;
    while (node.parentNode !== box) node = node.parentNode!;
    return node;
  };
  const partOf = (from: [Node, number], to: [Node, number]): Block[] => {
    const range = document.createRange();
    range.setStart(...from);
    range.setEnd(...to);
    return tidy(blocksIn(range.cloneContents()));
  };
  const lengthOf = (blocks: readonly Block[]): number => {
    const element = document.createElement('div');
    element.innerHTML = shown(blocks).toString();
    return element.textContent.length;
  };
  // Puts the caret where this many letters come after it.
  const caretBefore = (letters: number) => {
    const texts = document.createTreeWalker(box, NodeFilter.SHOW_TEXT);
    let node = texts.lastChild() as Text | null;
    // The end of one text before the start of the next.
    while (node && letters >= node.data.length) {
      letters -= node.data.length;
      node = texts.previousNode() as Text | null;
    }
    if (node) getSelection()!.collapse(node, node.data.length - letters);
  };

  // A space at either end counts when it's a few words that go into a line, and in the HTML there's no telling.
  const spaced = (words: Html, text: string) => html`${/^[ \u00a0]/.test(text) ? ' ' : ''}${words}${/[ \u00a0]$/.test(text) ? ' ' : ''}`;
  const replace = (first: Node, end: Node, blocks: Block[], below: Block[]) => {
    const kids = [...box.childNodes];
    const [from, to] = [kids.indexOf(first as ChildNode), kids.indexOf(end as ChildNode) + 1];
    const meant = writeRich([...partOf([box, 0], [box, from]), ...blocks, ...partOf([box, to], [box, kids.length])]);
    const after = lengthOf(below) + kids.slice(to).reduce((sum, kid) => sum + kid.textContent!.length, 0);
    const all = document.createRange();
    all.selectNodeContents(end);
    all.setStart(first, 0);
    const empty = all.toString() === '';
    if (empty) {
      // As deep as it goes: it may be a list in a paragraph.
      let deepest = first;
      while (deepest.firstChild && deepest.firstChild.nodeName !== 'BR') deepest = deepest.firstChild;
      all.setStart(deepest, 0);
      all.collapse(true);
    }
    const selection = getSelection()!;
    selection.removeAllRanges();
    selection.addRange(all);
    const steps = [
      // With a link at the end of a list, Chrome deletes the last item and leaves the list.
      () => empty || run('unlink'),
      () => empty || run('delete'),
      () => listOf() && run(listOf() === 'ul' ? 'insertUnorderedList' : 'insertOrderedList'),
      () => tagOf() === 'p' || run('formatBlock', '<p>'),
    ];
    for (const step of steps) {
      step();
      if (box.innerHTML !== before!.html) between.add(box.innerHTML);
    }
    run('insertHTML', shown(tidy(blocks)).toString());
    between.delete(box.innerHTML);
    // If a browser made something else of it, then it's right and Ctrl+Z can't take it back. Better than the other way round.
    if (writeRich(blocksIn(box)) !== meant) {
      const read = readRich(meant);
      if (read.ok) fill(read.blocks);
      box.dispatchEvent(new InputEvent('input', { inputType: 'insertFromPaste' }));
    }
    caretBefore(after);
  };
  const insert = (data: DataTransfer) => {
    const left: Left = { pictures: 0, tables: 0, underlined: false, nested: false, inside: 0, crossed: 0, marks: 0, notes: 0, deleted: 0 };
    const sent = data.getData('text/html');
    const text = data.getData('text/plain');
    let blocks: Block[];
    if (sent !== '') blocks = blocksIn(new DOMParser().parseFromString(sent, 'text/html').body, left);
    else {
      if (text === '') left.pictures = data.files.length;
      blocks = [{ kind: 'paragraph', text: [{ text }] }];
    }
    // Through the text and back, so what lands here is what will be saved.
    const tidied = readRich(writeRich(blocks));
    let coming = tidied.ok ? tidied.blocks : [];
    const hard = [box.textContent, writeRich(coming)].some((words) => words.includes('\u00a0'));
    note();
    if (!last || !box.contains(last.startContainer)) (last = document.createRange()).selectNodeContents(box);
    const { startContainer, startOffset, endContainer, endOffset, collapsed } = last;
    before = { html: box.innerHTML, text: writeRich(blocksIn(box)), from: startContainer, start: startOffset, to: endContainer, end: endOffset };
    between.delete(before.html);
    // Every block that's touched is made again: what stays of the first, what's coming, what stays of the last. Left to
    // itself a browser puts the first into the block it lands in, or all of them.
    const first = topOf(startContainer, startOffset);
    const end = topOf(endContainer, endContainer === box && !collapsed ? endOffset - 1 : endOffset);
    const above = partOf([box, [...box.childNodes].indexOf(first as ChildNode)], [startContainer, startOffset]);
    const below = partOf([endContainer, endOffset], [box, [...box.childNodes].indexOf(end as ChildNode) + 1]);
    const stays = above.length + below.length > 0;
    const line = coming.length === 1 ? lineOf(coming[0]!) : undefined;
    // Firefox can lose what stays of the last block when it puts words over the end of one and the start of another.
    const within = first === end || (stays && !FIREFOX);
    if (line && within && (stays || coming[0]!.kind === 'paragraph')) run('insertHTML', spaced(inline(line), text).toString());
    else if (coming.length > 0) {
      if (at('blockquote') && (collapsed || above.length > 0)) coming = coming.map((block) => (block.kind === 'paragraph' ? { kind: 'quote', paragraphs: [block.text] } : block));
      const [only] = coming;
      const around = [above.at(-1), below[0]].find((block) => block?.kind === 'list');
      if (coming.length === 1 && only!.kind === 'list' && around?.kind === 'list') only.numbered = around.numbered;
      replace(first, end, [...above, ...coming, ...below], below);
    }
    // Safari turns the spaces next to it into hard ones. If there were none, there are none.
    if (!hard && box.textContent.includes('\u00a0')) {
      const texts = document.createTreeWalker(box, NodeFilter.SHOW_TEXT);
      while (texts.nextNode()) {
        const node = texts.currentNode as Text;
        for (let i = node.data.indexOf('\u00a0'); i !== -1; i = node.data.indexOf('\u00a0', i)) node.replaceData(i, 1, ' ');
      }
    }
    // Emptied first, or the same line twice isn't read out the second time.
    said.textContent = '';
    setTimeout(() => {
      said.textContent = saidOf(left);
      // The bar may be taller now, and what was pasted ends right under it.
      const caret = last!.getBoundingClientRect();
      const under = tools.getBoundingClientRect().bottom + 8 - caret.top;
      if (caret.height > 0 && under > 0) scrollBy(0, -under);
    }, 50);
  };
  box.addEventListener('paste', (event) => {
    // In a caption, what's pasted is its words. In a box of what's in the picture the browser does it.
    if (cardAt(event.target)) {
      if (event.target instanceof HTMLInputElement) return;
      event.preventDefault();
      run('insertText', (event.clipboardData?.getData('text/plain') ?? '').replace(/[\r\n]+/g, ' '));
      return;
    }
    event.preventDefault();
    // Over a card it does nothing, like a letter: Ctrl+Z doesn't always bring the picture back.
    if (event.clipboardData && !selectedCard()) insert(event.clipboardData);
  });
  // Dragged from somewhere else is a paste. Dragged from here to here the browser does well.
  let own = false;
  // With a card in it the first may stay where it was, and then it's there twice. A photo dragged on its own leaves a
  // copy that looks real and isn't saved.
  box.addEventListener('dragstart', (event) => (selectedCard() || event.target instanceof HTMLImageElement ? event.preventDefault() : (own = true)));
  document.addEventListener('dragend', () => (own = false));
  box.addEventListener('drop', (event) => {
    if (cardAt(event.target)) {
      if (!(event.target instanceof HTMLInputElement)) event.preventDefault();
      return;
    }
    if (own || !event.dataTransfer) return;
    event.preventDefault();
    const there = document.caretPositionFromPoint?.(event.clientX, event.clientY);
    if (there) {
      last = document.createRange();
      last.setStart(there.offsetNode, there.offset);
    }
    back();
    insert(event.dataTransfer);
  });

  // Not left to the browser: Firefox may keep Ctrl+B for itself, and WebKit on a Mac takes Shift+Enter for an Enter.
  box.addEventListener('keydown', (event) => {
    // In a card Enter is not a line, nor saves the entry (which it does in a box of a form), and the marks don't apply.
    if (cardAt(event.target)) {
      // Ctrl+A in a caption is the caption, not the article.
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'a' && event.target instanceof HTMLElement && event.target.nodeName === 'FIGCAPTION') {
        event.preventDefault();
        const all = document.createRange();
        all.selectNodeContents(event.target);
        getSelection()!.removeAllRanges();
        getSelection()!.addRange(all);
        return;
      }
      const mark = (event.ctrlKey || event.metaKey) && /^[biu]$/i.test(event.key);
      if ((event.key === 'Enter' && !(event.target instanceof HTMLButtonElement) && !event.isComposing) || mark) event.preventDefault();
      return;
    }
    if (event.key === 'Enter' && event.shiftKey && !event.isComposing && document.queryCommandSupported('insertLineBreak')) {
      event.preventDefault();
      // A heading is one line, so there it's an Enter.
      run(at(HEADINGS) ? 'insertParagraph' : 'insertLineBreak');
      return;
    }
    const tool = event.key.toLowerCase() === 'b' ? 'bold' : event.key.toLowerCase() === 'i' ? 'italic' : undefined;
    if (!tool || event.isComposing || !(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey) return;
    event.preventDefault();
    press(tool);
  });
  // A card leaves by Remove picture, or by Delete or Backspace: the first press picks it, the second takes it out. A typed letter
  // over one does nothing, and nothing a browser does to the lines round one may merge them.
  let removing = false;
  const picked = (card: HTMLElement): boolean => {
    const selection = getSelection();
    if (!selection || selection.rangeCount === 0) return false;
    const range = selection.getRangeAt(0);
    const index = [...box.childNodes].indexOf(card);
    return index >= 0 && range.startContainer === box && range.startOffset === index && range.endOffset === index + 1;
  };
  // A card that's the whole selection gets a ring, so it looks picked and not just highlighted by the browser.
  const showPicked = () => {
    for (const card of box.querySelectorAll<HTMLElement>(CARD)) card.classList.toggle('picked', picked(card));
  };
  document.addEventListener('selectionchange', () => {
    if (box.contains(getSelection()?.anchorNode ?? null) || box.querySelector('.picked')) showPicked();
  });
  const pick = (card: HTMLElement) => {
    const range = document.createRange();
    range.selectNode(card);
    box.focus();
    getSelection()!.removeAllRanges();
    getSelection()!.addRange(range);
  };
  // A click on the photo picks its card, or a Delete after it would act wherever the caret was left.
  box.addEventListener('click', (event) => {
    if (event.target instanceof HTMLImageElement && cardAt(event.target)) pick(cardAt(event.target)!);
  });
  // A held key stops at a picture.
  let held = false;
  box.addEventListener('keydown', (event) => (held = event.repeat), true);
  box.addEventListener('keyup', () => (held = false), true);
  // The card a delete or a typed letter would reach from the caret, or that a selection holds.
  const cardReached = (inputType: string): HTMLElement | undefined => {
    if (!inputType.startsWith('delete') && !inputType.startsWith('insert')) return undefined;
    const selection = getSelection();
    if (!selection || selection.rangeCount === 0) return undefined;
    const range = selection.getRangeAt(0);
    const isCard = (node: Node | null | undefined): HTMLElement | undefined => (node instanceof Element && node.matches(CARD) ? (node as HTMLElement) : undefined);
    if (!range.collapsed) return [...box.querySelectorAll<HTMLElement>(CARD)].find((card) => range.intersectsNode(card));
    if (!inputType.startsWith('delete')) return undefined;
    let before: Node | null;
    let after: Node | null;
    if (range.startContainer === box) {
      before = box.childNodes[range.startOffset - 1] ?? null;
      after = box.childNodes[range.startOffset] ?? null;
    } else {
      const block = topOf(range.startContainer, range.startOffset);
      // Measured in words, so the end of a text and the end of its paragraph are one place. An empty line is both its ends.
      const toStart = document.createRange();
      toStart.selectNodeContents(block);
      toStart.setEnd(range.startContainer, range.startOffset);
      const toEnd = document.createRange();
      toEnd.selectNodeContents(block);
      toEnd.setStart(range.startContainer, range.startOffset);
      const empty = block.textContent === '';
      before = empty || toStart.toString() === '' ? block.previousSibling : null;
      after = empty || toEnd.toString() === '' ? block.nextSibling : null;
    }
    if (inputType.includes('Forward')) return isCard(after);
    if (inputType.includes('Backward')) return isCard(before);
    return isCard(before) ?? isCard(after);
  };
  box.addEventListener('beforeinput', (event) => {
    const { inputType } = event;
    if (cardAt(event.target)) {
      if (inputType.startsWith('format') || inputType.startsWith('insertParagraph') || inputType === 'insertLineBreak') event.preventDefault();
      return;
    }
    const card = removing ? undefined : cardReached(inputType);
    if (card) {
      event.preventDefault();
      // A cut would take it where no paste can bring it back from, until there's a paste of our own cards.
      if (!inputType.startsWith('delete') || inputType === 'deleteByCut') return;
      if (picked(card)) return held ? undefined : removeCard(card);
      // Only a caret next to a card picks it: a selection that holds other things is left alone.
      if (!getSelection()!.isCollapsed) return;
      return pick(card);
    }
    // There's nothing to take, and the browser would take the empty paragraph out all the same.
    if (inputType.startsWith('delete') && box.innerHTML === '<p><br></p>') return event.preventDefault();
    // Ctrl+U, or what a phone's menu offers. There's no underline in this text.
    if (inputType.startsWith('format') && inputType !== 'formatBold' && inputType !== 'formatItalic') event.preventDefault();
    if (inputType === 'formatBold' && at(HEADINGS)) event.preventDefault();
    // Enter with nothing in it is how you get out of a list, so of these too.
    const part = at('h3, h4, blockquote');
    if (inputType === 'insertParagraph' && part?.textContent === '') {
      event.preventDefault();
      run('formatBlock', '<p>');
    } else if (inputType === 'insertParagraph' && part?.nodeName === 'BLOCKQUOTE' && FIREFOX) {
      // It only makes a new line in there, and then nobody gets out of a quote again. In paragraphs it knows how.
      event.preventDefault();
      run('formatBlock', '<p>');
      run('insertParagraph');
      const next = at('p');
      const caret = last;
      run('formatBlock', '<blockquote>');
      const before = next && (at('blockquote')?.previousElementSibling ?? undefined);
      if (before?.nodeName !== 'P') return;
      getSelection()!.collapse(before, 0);
      run('formatBlock', '<blockquote>');
      const second = at('blockquote')?.nextElementSibling;
      if (second) getSelection()!.collapse(second, 0);
      else if (caret) getSelection()!.collapse(caret.startContainer, caret.startOffset);
    }
  });
  // Ctrl+Z stopped in the middle of a paste: on to where that started, or ended.
  let going = false;
  const goOn = (command: 'undo' | 'redo', later = false) => {
    if (going) return;
    // Safari may take several back at once, and tells about each on the way. Another one in the middle of that goes wrong.
    if (SAFARI && !later) return void setTimeout(() => goOn(command, true));
    going = true;
    for (let i = 0; i < 5 && between.has(box.innerHTML); i++) run(command);
    going = false;
    // It can also leave an empty line where a list was. That isn't saved, so it's back all the same.
    if (!before || (box.innerHTML !== before.html && !(SAFARI && writeRich(blocksIn(box)) === before.text))) return;
    said.textContent = '';
    const { from, start, to, end } = before;
    if (box.contains(from) && box.contains(to)) getSelection()!.setBaseAndExtent(from, start, to, end);
  };
  const schedule = () => {
    clearTimeout(waiting);
    waiting = setTimeout(write, 200);
  };
  // Remove takes the card out, and the caret goes where it was. Cards are at the top of the box, so that's where it's put.
  // An empty line goes in over the card (insertHTML, not delete): nothing merges with the lines round it, and Ctrl+Z brings the
  // card back with its words.
  const removeCard = (card: HTMLElement) => {
    const index = [...box.childNodes].indexOf(card);
    const select = document.createRange();
    select.selectNode(card);
    getSelection()!.removeAllRanges();
    getSelection()!.addRange(select);
    removing = true;
    run('insertHTML', '<p><br></p>');
    removing = false;
    // If a browser left the card in, it's taken out plainly, and Ctrl+Z won't bring it back.
    if (card.isConnected) card.remove();
    if (box.childNodes.length === 0) box.innerHTML = '<p><br></p>';
    const where = document.createRange();
    where.selectNodeContents(box.childNodes[Math.min(index, box.childNodes.length - 1)]);
    where.collapse(true);
    getSelection()!.removeAllRanges();
    getSelection()!.addRange(where);
    schedule();
  };
  box.addEventListener('click', (event) => {
    const button = event.target instanceof Element ? event.target.closest<HTMLButtonElement>('[data-remove]') : null;
    const card = button && cardAt(button);
    if (!card || card.parentNode !== box) return;
    event.preventDefault();
    removeCard(card);
  });
  box.addEventListener('input', (event) => {
    const { inputType } = event as InputEvent;
    cardsIn(box);
    // A caption or what's in the picture is typed as it is: the text's own tidying is for the words around it.
    if (cardAt(event.target)) return schedule();
    if (inputType === 'historyUndo' || inputType === 'historyRedo') {
      goOn(inputType === 'historyUndo' ? 'undo' : 'redo');
      if (between.has(box.innerHTML)) return;
    }
    // Everything was deleted: the paragraph too, or a heading is still there with nothing in it.
    const emptied = inputType?.startsWith('delete') && box.textContent === '' && box.children.length < 2;
    if (box.querySelector(PARTS) === null || (emptied && at(HEADINGS))) {
      // Our paragraph is a step of its own. Ctrl+Z has to go past it, or it's put back each time and gets no further.
      between.add(box.innerHTML);
      run('formatBlock', '<p>');
    }
    schedule();
  });
  // Pictures added here are held by the server as they're picked (rule 14). The file is kept too, for the day it's sent again.
  const route = area.dataset['pictureRoute'] ?? '';
  const fieldLabel = area.dataset['label'] ?? '';
  const heldFiles = new Map<string, { file: File; at: number }>();
  const again = new Set<HTMLElement>();
  let inFlight = 0;
  const complain = (message: string) => (pictureWrong.textContent = message);
  const sendOne = async (file: File): Promise<string> => {
    const body = new FormData();
    body.append(`file_${area.name.replace(/^f_/, '')}`, file);
    let reply: Response;
    try {
      reply = await fetch(route, { method: 'POST', body });
    } catch {
      throw new Error(NOT_HERE);
    }
    const answer: { id?: unknown; error?: unknown } | undefined = await reply.json().catch(() => undefined);
    if (reply.ok && typeof answer?.id === 'string') return answer.id;
    throw new Error(typeof answer?.error === 'string' ? answer.error : NOT_HERE);
  };
  // Counted from the moment it starts, so Save can see it's still going up.
  const hold = async (file: File): Promise<string> => {
    inFlight++;
    pictureAdding.textContent = `Adding ${file.name}…`;
    let added = false;
    try {
      const id = await sendOne(file);
      heldFiles.set(id, { file, at: Date.now() });
      added = true;
      return id;
    } finally {
      inFlight--;
      if (inFlight === 0) {
        // Screen readers hear the name once it's there. Hidden, so the box doesn't show it twice.
        pictureAdding.textContent = '';
        if (added) {
          const heard = document.createElement('span');
          heard.className = 'hush';
          heard.textContent = `${file.name} added.`;
          pictureAdding.append(heard);
        }
      }
    }
  };
  // Where a picture goes is the caret when it was picked, kept as a live range, so words typed meanwhile move it along (#372).
  // With no caret in the box, the end of it.
  const pickSpot = (): Range => {
    note();
    if (last && box.contains(last.startContainer)) return last.cloneRange();
    const end = document.createRange();
    end.selectNodeContents(box);
    end.collapse(false);
    return end;
  };
  // The keyboard is in another field: then a picture goes in without taking it.
  const elsewhere = () => {
    const active = document.activeElement;
    return !!active && active !== document.body && !box.contains(active) && !tools.contains(active);
  };
  // The top-level block the caret is in, or the one before it when it's between two.
  const blockOf = (node: Node, offset: number): ChildNode | null => {
    let block: Node = node;
    while (block !== box && block.parentNode !== box) block = block.parentNode!;
    return block === box ? (box.childNodes[offset - 1] ?? null) : (block as ChildNode);
  };
  // Pictures picked in the same place go in in the order they were picked. The block they were picked in keeps the empty line
  // after its last picture here, and the next one goes in before that line.
  let after: { block: Node; spot: Range; line: Element }[] = [];
  const sameSpot = (a: Range, b: Range) =>
    a.compareBoundaryPoints(Range.START_TO_START, b) === 0 && a.compareBoundaryPoints(Range.END_TO_END, b) === 0;
  const insertCard = (id: string, spot: Range) => {
    const gap = '<p><br></p>';
    const card = shown([{ kind: 'picture', id, description: '', caption: '' }]).toString();
    const block = blockOf(spot.startContainer, spot.startOffset);
    // At the end of a paragraph it's the same place too: the one before it was typed on after, and went there.
    const rest = spot.cloneRange();
    if (block) rest.setEnd(block, block.childNodes.length);
    const atEnd = !!block && rest.toString() === '';
    const next = after.findLast((one) => box.contains(one.line) && (sameSpot(one.spot, spot) || (atEnd && one.block === block)))?.line;
    const user = getSelection()!;
    // Where the typing was, to go back to when the picture went in somewhere else.
    const keep = user.rangeCount > 0 && box.contains(user.anchorNode) ? user.getRangeAt(0).cloneRange() : undefined;
    const took = !elsewhere();
    const paragraph = block instanceof HTMLParagraphElement || (block instanceof HTMLElement && /^H[1-6]$/.test(block.nodeName));
    // The caret is still where the picture was picked: it goes in there, and typing goes on after it, as it did before (#372).
    const still = took && !!keep && sameSpot(keep, spot) && !next;
    let inserted = false;
    let startOfBlock = false;
    if (still) {
      const at = spot.cloneRange();
      at.collapse(false);
      const pre = document.createRange();
      if (block) pre.selectNodeContents(block);
      pre.setEnd(at.startContainer, at.startOffset);
      startOfBlock = !block || pre.toString() === '';
      const under = cardAt(at.startContainer);
      if (under) at.setStartAfter(under);
      at.collapse(true);
      box.focus();
      user.removeAllRanges();
      user.addRange(at);
      // An insertion, so Ctrl+Z takes the picture out again.
      run('insertHTML', (under ? gap : '') + card + gap);
      inserted = !!box.querySelector(`[data-picture="${id}"]`);
    } else if (took && (next || paragraph)) {
      // Typed on meanwhile: in front of the line after the last picture picked here, or at the end of the paragraph.
      const at = document.createRange();
      if (next) at.setStart(next, 0);
      else at.setStart(block!, block!.childNodes.length);
      at.collapse(true);
      box.focus();
      user.removeAllRanges();
      user.addRange(at);
      run('insertHTML', next ? card : card + gap);
      inserted = !!box.querySelector(`[data-picture="${id}"]`);
    }
    if (!inserted) {
      // The keyboard is elsewhere, or the command did nothing (Chrome's does, between two cards with no line): placed in the DOM.
      if (next) next.before(document.createRange().createContextualFragment(card));
      else if (block) (block as ChildNode).after(document.createRange().createContextualFragment(card + gap));
      else box.prepend(document.createRange().createContextualFragment(card + gap));
    }
    // The line after the picture is the one the next picture picked here goes in front of.
    const placed = box.querySelector<HTMLElement>(`figure[data-picture="${id}"]`);
    let caret = false;
    if (placed?.parentElement === box) {
      const rest = placed.nextElementSibling;
      let below = rest;
      if (!(below instanceof HTMLParagraphElement && below.innerHTML === '<br>')) {
        below = document.createElement('p');
        below.innerHTML = '<br>';
        placed.after(below);
      }
      after.push({ block: block ?? box, spot, line: below });
      if (still && inserted) {
        // Where the typing goes on: the empty line after the picture, or the rest of the paragraph if the caret was in its middle.
        const at = document.createRange();
        const onto = !startOfBlock && rest instanceof HTMLParagraphElement && rest !== below ? rest : below;
        at.setStart(onto, 0);
        at.collapse(true);
        box.focus();
        user.removeAllRanges();
        user.addRange(at);
        caret = true;
      }
    }
    if (took && keep && !caret) {
      box.focus();
      user.removeAllRanges();
      user.addRange(keep);
    }
    // Save waited for this one, so say it isn't saved yet. Anything else in the line is about another picture, and stays.
    if (inFlight === 0 && pictureWrong.textContent === WAIT) complain(THERE);
    schedule();
  };
  // Pictures are placed in the order they were picked, even when they arrive in another.
  let turn: Promise<void> = Promise.resolve();
  const pickPicture = async () => {
    const [file] = pictureFile.files ?? [];
    pictureFile.value = '';
    if (!file) return;
    if (file.size > PICTURE_MAX) {
      return complain(`"${fieldLabel}" takes up to 25 MB, and this one is ${Math.ceil(file.size / (1024 * 1024))} MB. Pick a smaller one.`);
    }
    if (box.querySelectorAll(CARD).length + inFlight >= PICTURES_IN_TEXT) {
      return complain(`A text has ${PICTURES_IN_TEXT} pictures at most. Take one out before adding another.`);
    }
    complain('');
    const spot = pickSpot();
    if (inFlight === 0) after = [];
    // Typing goes on in the box while it goes up: the keyboard is taken here, unless it's in another field already.
    if (!elsewhere()) {
      box.focus();
      const selection = getSelection()!;
      selection.removeAllRanges();
      selection.addRange(spot.cloneRange());
    }
    const earlier = turn;
    let release!: () => void;
    turn = new Promise<void>((resolve) => (release = resolve));
    try {
      const id = await hold(file);
      await earlier;
      insertCard(id, spot);
    } catch (error) {
      complain(error instanceof Error ? error.message : NOT_HERE);
    } finally {
      release();
    }
  };
  // Sent again under a new id, and the card and the box follow it. Only if the card is still here.
  const sendAgain = async (card: HTMLElement) => {
    const old = card.getAttribute('data-picture') ?? '';
    const { file } = heldFiles.get(old)!;
    again.add(card);
    try {
      const id = await hold(file);
      heldFiles.delete(old);
      const kept = box.contains(card);
      if (kept) {
        card.setAttribute('data-picture', id);
        card.querySelector('img')?.setAttribute('src', `/admin/pictures/${id}`);
        write();
      }
      // Save waited for this one: the box stops saying it's still going up, and says to press Save again.
      if (inFlight === 0 && pictureWrong.textContent === WAIT) complain(kept ? THERE : '');
    } catch (error) {
      complain(error instanceof Error ? error.message : NOT_HERE);
    } finally {
      again.delete(card);
    }
  };
  // A box with no route (a page from before this) has no button: there's nowhere to send a picture.
  addPicture.hidden = route === '';
  originals.hidden = route === '';
  // The button doesn't take the keyboard on a click, as the other buttons don't: the words typed while a picture goes up stay in
  // the box, and a space doesn't press Add picture again (#372).
  addPicture.addEventListener('mousedown', (event) => event.preventDefault());
  addPicture.addEventListener('click', () => pictureFile.click());
  pictureFile.addEventListener('change', () => void pickPicture());

  const flush = () => waiting !== undefined && write();
  // Saved while a picture is still going up, or one is held a long time and sent again first: Save is pressed again then.
  area.form?.addEventListener('submit', (event) => {
    const now = Date.now();
    for (const card of box.querySelectorAll<HTMLElement>(CARD)) {
      const was = heldFiles.get(card.getAttribute('data-picture') ?? '');
      if (was && now - was.at >= HELD_LONG && !again.has(card)) void sendAgain(card);
    }
    if (inFlight > 0) {
      event.preventDefault();
      complain(WAIT);
      // Save was pressed at the bottom of the page and the line is up by the buttons: bring it to where Save was pressed (#372).
      pictureWrong.scrollIntoView({ block: 'center' });
    }
  });
  area.form?.addEventListener('submit', flush);
  addEventListener('pagehide', flush);

  if (marks) marks.hidden = true;
  place();
  box.before(tools);
  box.after(originals);
  // The buttons stay on the screen, and the line that's typed in mustn't end up behind them.
  new ResizeObserver(() => {
    const heights = [...document.querySelectorAll<HTMLElement>('.tools')].map((bar) => bar.offsetHeight);
    document.documentElement.style.scrollPaddingTop = `${Math.max(...heights) + 8}px`;
  }).observe(tools);
}

function start(): void {
  // Enter makes a <p>, bold is a <b>.
  document.execCommand('defaultParagraphSeparator', false, 'p');
  document.execCommand('styleWithCSS', false, 'false');
  for (const area of document.querySelectorAll<HTMLTextAreaElement>('.rich textarea')) {
    try {
      boxFor(area);
    } catch (error) {
      // Then it's the plain box.
      console.error(error);
    }
  }
}

if (typeof document !== 'undefined') start();

// The box formatted text is written in (#209). This runs in the browser, and it's the only thing in the admin that does:
// src/served has it with its types taken off, see script.ts.
//
// It's an editable element and the browser's own editing commands. Those are what Ctrl+Z knows how to take back, a paste
// included, and nothing newer does what they do. What's in the box goes back into the plain box it stands in for, as the text
// that somebody would have typed there: the server can't tell the two apart, and if this never runs the plain box is there.
// So whatever a browser makes of the HTML in here, blocksIn has to read it. What a page shows is not to be trusted to be tidy.

import { html, type Html } from './html.ts';
import { inline, isAddress, readRich, writeRich, type Block, type Span } from './rich-text.ts';

// What a paste had that this kind of text can't hold.
type Left = { pictures: number; tables: number; underlined: boolean; nested: boolean; inside: number; crossed: number };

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
const BLOCKS = new Set(
  'P DIV SECTION ARTICLE ASIDE MAIN HEADER FOOTER NAV FIGURE FIGCAPTION ADDRESS DL DT DD FORM FIELDSET DETAILS SUMMARY HR CENTER PRE'.split(' '),
);

// The text in the box, or in a paste when there's a `left` to note what doesn't come along.
export function blocksIn(root: Node, left?: Left): Block[] {
  const blocks: Block[] = [];
  let place: Place = { in: 'text' };
  // Where the next words go. Undefined: they start something new.
  let into: Span[] | undefined;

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

  const walk = (node: Node, look: Look): void => {
    for (const child of node.childNodes) {
      if (child.nodeType === Node.TEXT_NODE) words((child as Text).data, look);
      if (child.nodeType !== Node.ELEMENT_NODE) continue;
      const element = child as HTMLElement;
      const tag = element.nodeName.toUpperCase();
      if (NOTHING.has(tag)) continue;
      if (PICTURES.has(tag)) {
        if (left) left.pictures++;
      } else if (tag === 'BR') into?.push({ text: '\n' });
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
        inside(element, look, place.in === 'text' || place.in === 'heading' ? { in: 'heading', level: Number(tag[1]) } : place);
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
  if (left && now.link === undefined && tag !== 'A' && (tag === 'U' || tag === 'INS' || line.includes('underline')) && element.textContent.trim() !== '') left.underlined = true;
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
    const items = block.items.map((item) => html`<li>${inline(item)}</li>`);
    return block.numbered ? html`<ol>${items}</ol>` : html`<ul>${items}</ul>`;
  })}`;
}

// The line under the box after a paste (Yusra's 7 in #170).
export function saidOf(left: Left): string {
  const some = (n: number, what: string) => (n === 0 ? [] : [`${n} ${what}${n === 1 ? '' : 's'}`]);
  const gone = [
    ...some(left.pictures, 'picture'),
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

const HEADINGS = 'h3, h4';
const PARTS = 'li, h3, h4, blockquote, p';

const TOOLS = [
  ['h3', 'Heading'],
  ['h4', 'Smaller heading'],
  ['bold', 'Bold'],
  ['italic', 'Italic'],
  ['link', 'Link'],
  ['ul', 'List'],
  ['ol', 'Numbered list'],
  ['blockquote', 'Quote'],
] as const;
type Tool = (typeof TOOLS)[number][0];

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
  const fill = (blocks: readonly Block[]) => (box.innerHTML = shown(blocks).toString() || '<p><br></p>');
  fill(read.blocks);

  // Nothing is written until something's changed, so a form that's only opened and saved sends back what came.
  let waiting: ReturnType<typeof setTimeout> | undefined;
  let written = area.value;
  const write = () => {
    clearTimeout(waiting);
    waiting = undefined;
    area.value = written = writeRich(blocksIn(box));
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
  tools.setAttribute('role', 'group');
  tools.setAttribute('aria-labelledby', label.id);
  tools.innerHTML = html`${TOOLS.map(([tool, name]) => html`<button type="button" data-tool="${tool}" ${tool === 'link' ? html`aria-expanded` : html`aria-pressed`}="false">${name}</button>`)}
<div class="address" hidden><label for="${id}-address">Address</label> <input type="text" inputmode="url" id="${id}-address" aria-describedby="${id}-wrong"> <button type="button" data-do="add">Add link</button> <button type="button" data-do="remove">Remove link</button> <span id="${id}-wrong" role="alert"></span></div>`.toString();
  const buttons = new Map([...tools.querySelectorAll<HTMLButtonElement>('[data-tool]')].map((button) => [button.dataset['tool'] as Tool, button]));
  const row = tools.querySelector<HTMLElement>('.address')!;
  const address = row.querySelector('input')!;
  const [add, remove] = [...row.querySelectorAll('button')] as [HTMLButtonElement, HTMLButtonElement];
  const wrong = row.querySelector('span')!;
  const said = document.createElement('div');
  said.setAttribute('role', 'status');
  said.className = 'pasted';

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
    // A heading is bold as it is.
    buttons.get('bold')!.disabled = at(HEADINGS) !== undefined;
  };
  document.addEventListener('selectionchange', () => {
    if (note()) states();
  });

  const press = (tool: Tool) => {
    if (tool === 'link') return void (row.hidden ? askAddress() : closeRow());
    back();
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
  box.addEventListener('compositionstart', () => (composing = true));
  box.addEventListener('compositionend', () => (composing = false));
  for (const [tool, button] of buttons) {
    button.addEventListener('click', () => press(tool));
    // The keyboard stays in the box. Not in the middle of a Korean syllable: leaving is what finishes that.
    button.addEventListener('mousedown', (event) => composing || event.preventDefault());
  }

  // A space at either end counts when it's a few words that go into a line, and in the HTML there's no telling.
  const spaced = (words: Html, text: string) => html`${/^[ \u00a0]/.test(text) ? ' ' : ''}${words}${/[ \u00a0]$/.test(text) ? ' ' : ''}`;
  const insert = (data: DataTransfer) => {
    const left: Left = { pictures: 0, tables: 0, underlined: false, nested: false, inside: 0, crossed: 0 };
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
    const [first] = coming;
    if (coming.length === 1 && first!.kind === 'paragraph') run('insertHTML', spaced(inline(first!.text), text).toString());
    else {
      if (at('blockquote')) coming = coming.map((block) => (block.kind === 'paragraph' ? { kind: 'quote', paragraphs: [block.text] } : block));
      if (first) run('insertHTML', shown(coming).toString());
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
    setTimeout(() => (said.textContent = saidOf(left)), 50);
  };
  box.addEventListener('paste', (event) => {
    event.preventDefault();
    if (event.clipboardData) insert(event.clipboardData);
  });
  // Dragged from somewhere else is a paste. Dragged from here to here the browser does well.
  let own = false;
  box.addEventListener('dragstart', () => (own = true));
  document.addEventListener('dragend', () => (own = false));
  box.addEventListener('drop', (event) => {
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
    if (event.key === 'Enter' && event.shiftKey && !event.isComposing && document.queryCommandSupported('insertLineBreak')) {
      event.preventDefault();
      run('insertLineBreak');
      return;
    }
    const tool = event.key.toLowerCase() === 'b' ? 'bold' : event.key.toLowerCase() === 'i' ? 'italic' : undefined;
    if (!tool || event.isComposing || !(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey) return;
    event.preventDefault();
    if (tool === 'italic' || !at(HEADINGS)) press(tool);
  });
  box.addEventListener('beforeinput', (event) => {
    const { inputType } = event;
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
  box.addEventListener('input', (event) => {
    // Everything was deleted: the paragraph too, or a heading is still there with nothing in it.
    const emptied = (event as InputEvent).inputType?.startsWith('delete') && box.textContent === '' && box.children.length < 2;
    if (box.querySelector(PARTS) === null || (emptied && at(HEADINGS))) run('formatBlock', '<p>');
    clearTimeout(waiting);
    waiting = setTimeout(write, 200);
  });
  const flush = () => waiting !== undefined && write();
  area.form?.addEventListener('submit', flush);
  addEventListener('pagehide', flush);

  if (marks) marks.hidden = true;
  place();
  box.before(tools);
  box.after(said);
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

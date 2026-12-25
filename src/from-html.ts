// HTML that a script sends, as formatted text (#211). parse5 reads it the way a browser does, and read-html.ts, which reads what's pasted
// into the box, reads what comes out. So there's one converter, and an article comes in the same whichever way.

import { defaultTreeAdapter, parse, type DefaultTreeAdapterTypes } from 'parse5';
import { addressOf, blocksIn, imageIn, nothingLeft, type Coming, type Left, type Part, type PartElement } from './read-html.ts';
import { PICTURES_MOST, richToKeep, writeRich, type Block } from './rich-text.ts';

// What the text can't hold, as a script is told. These are for good (rule 13).
export type Kind = 'blank_line' | 'picture' | 'caption' | 'picture_link' | 'caption_link' | 'embed' | 'table' | 'underline' | 'nested_list' | 'link_local' | 'crossed_out' | 'superscript' | 'comment' | 'deleted_word';
const KINDS: Record<keyof Left, Kind> = {
  blanks: 'blank_line',
  pictures: 'picture',
  captions: 'caption',
  pictureLinks: 'picture_link',
  captionLinks: 'caption_link',
  embeds: 'embed',
  tables: 'table',
  underlined: 'underline',
  nested: 'nested_list',
  inside: 'link_local',
  crossed: 'crossed_out',
  raised: 'superscript',
  marks: 'comment',
  notes: 'comment',
  deleted: 'deleted_word',
};

// `site` is where the article was, so that a link like /2024/05/storm goes somewhere. With `newlines` they count, as in blocksIn.
// `pictures` says which of ours is the one at an address, for those that are here already.
export type How = { site?: string | undefined; newlines?: boolean | undefined; pictures?: ReadonlyMap<string, string> | undefined };
// One in the HTML: where it is, what's in it, and the words under it.
export type Found = { url: string; description: string; caption: string };

type No = 'too-deep' | 'too-many' | 'too-long';
export type FromHtml =
  | { ok: true; text: string | null; lost: { kind: Kind; count: number }[]; pictures: Found[] }
  | { ok: false; reason: No };

// What reads it calls itself for what's inside, and a few letters can make a parser write the same tags again for every paragraph.
// So what each step hands to the next has a limit: the parser's tags, and then the lines that are made of them. No article comes near any.
export const MOST_NESTED = 500;
// Of tags, and of lines.
export const MOST_TAGS = 100_000;
// In what's written inside the tags, each time it's there again. Four times all that a script can send.
const MOST_LETTERS = 4_000_000;

class TooMuch extends Error {
  readonly reason: No;
  constructor(reason: No) {
    super(reason);
    this.reason = reason;
  }
}

// The text, and what it can't hold. By itself, so that a test can hold it against a browser's.
export function readHtml(html: string, { site, newlines, pictures }: How = {}): { text: string; left: Left; found: Found[] } {
  const left = nothingLeft();
  const found = new Map<string, Found>();
  let come = 0;
  const coming: Coming = (picture, words) => {
    const image = imageIn(picture);
    const url = image && whereIs(image, site);
    if (url === undefined) return undefined;
    if (!found.has(url)) found.set(url, { url, ...words });
    const id = pictures?.get(url);
    // A text with one more can't be saved.
    return id === undefined || ++come > PICTURES_MOST ? undefined : id;
  };
  const blocks = blocksIn(bodyOf(html, site), left, { newlines, coming });
  notTooMuch(blocks);
  return { text: writeRich(blocks), left, found: [...found.values()] };
}

export function fromHtml(html: string, how?: How): FromHtml {
  let read: ReturnType<typeof readHtml>;
  try {
    read = readHtml(html, how);
  } catch (error) {
    if (error instanceof TooMuch) return { ok: false, reason: error.reason };
    throw error;
  }
  const kept = richToKeep(read.text);
  if (!kept.ok) throw new Error(`text made from HTML was refused at line ${kept.line}: ${kept.problem}`);
  const counts = new Map<Kind, number>();
  // A comment can be counted by its mark, by itself or both.
  for (const [name, kind] of Object.entries(KINDS)) counts.set(kind, Math.max(counts.get(kind) ?? 0, read.left[name as keyof Left]));
  return { ok: true, text: kept.text, lost: [...counts].flatMap(([kind, count]) => (count > 0 ? [{ kind, count }] : [])), pictures: read.found };
}

// Each line is a piece of its own from here on, and one in a link has the whole address again.
function notTooMuch(blocks: readonly Block[]): void {
  let lines = 0;
  let letters = 0;
  for (const block of blocks) {
    // What's in one is there once.
    if (block.kind === 'picture') continue;
    const texts = block.kind === 'list' ? block.items : block.kind === 'quote' ? block.paragraphs : [block.text];
    for (const { text, link } of texts.flat()) {
      let own = 1;
      for (let at = text.indexOf('\n'); at >= 0; at = text.indexOf('\n', at + 1)) own++;
      lines += own - 1;
      letters += own * (link?.length ?? 0);
      if (lines > MOST_TAGS) throw new TooMuch('too-many');
      if (letters > MOST_LETTERS) throw new TooMuch('too-long');
    }
  }
}

function bodyOf(html: string, site: string | undefined): StandIn {
  let deep = 0;
  let tags = 0;
  let letters = 0;
  const treeAdapter = {
    ...defaultTreeAdapter,
    onItemPush: () => {
      if (++deep > MOST_NESTED) throw new TooMuch('too-deep');
    },
    // Every one, also a <br>, which is never open.
    createElement: (...made: Parameters<typeof defaultTreeAdapter.createElement>) => {
      if (++tags > MOST_TAGS) throw new TooMuch('too-many');
      // A tag that isn't closed is made again in every paragraph after it, with all that's in it.
      for (const { name, value } of made[2]) letters += name.length + value.length;
      // Where the article was is read again for every link and picture.
      if (site !== undefined && (made[0] === 'a' || made[0] === 'img')) letters += site.length;
      if (letters > MOST_LETTERS) throw new TooMuch('too-long');
      return defaultTreeAdapter.createElement(...made);
    },
    onItemPop: () => {
      deep--;
    },
  };
  // As in a page that a browser reads without running it, which is how the box reads a paste.
  const page = parse(html, { scriptingEnabled: false, treeAdapter });
  const root = page.childNodes.find((node) => node.nodeName === 'html') as DefaultTreeAdapterTypes.Element;
  const body = root.childNodes.find((node) => node.nodeName === 'body' || node.nodeName === 'frameset') as DefaultTreeAdapterTypes.Element;
  return new StandIn(body, undefined, site, 0);
}

const HTML = 'http://www.w3.org/1999/xhtml';
const STYLES = ['fontWeight', 'fontStyle', 'whiteSpace', 'textDecoration', 'textDecorationLine', 'verticalAlign', 'display'] as const;
type Style = Record<(typeof STYLES)[number], string>;

// The few things read-html.ts asks of an element, answered as a browser does.
class StandIn implements PartElement {
  readonly nodeType = 1;
  readonly nodeName: string;
  readonly className: string;
  readonly classList: { contains(name: string): boolean };
  readonly children: StandIn[] = [];
  readonly childNodes: Part[] = [];
  readonly #attributes: Map<string, string>;
  readonly #deleted: StandIn | null;
  #style: Style | undefined;

  constructor(node: DefaultTreeAdapterTypes.Element, parent: StandIn | undefined, site: string | undefined, depth: number) {
    // Tags that are closed out of order can end up deeper than they were opened.
    if (depth > MOST_NESTED * 2) throw new TooMuch('too-deep');
    this.nodeName = node.namespaceURI === HTML ? node.nodeName.toUpperCase() : node.nodeName;
    this.#attributes = new Map(node.attrs.map(({ name, value }) => [name, value]));
    this.className = this.#attributes.get('class') ?? '';
    const classes = new Set(this.className.split(/\s+/));
    this.classList = { contains: (name) => classes.has(name) };
    this.#deleted = classes.has('msoDel') ? this : (parent ? parent.#deleted : null);
    const whole = this.nodeName === 'A' && site !== undefined ? onSite(this.#attributes.get('href'), site) : undefined;
    if (whole !== undefined) this.#attributes.set('href', whole);
    for (const child of node.childNodes) {
      if (child.nodeName === '#text') {
        const { value } = child as DefaultTreeAdapterTypes.TextNode;
        this.childNodes.push({ nodeType: 3, nodeName: '#text', textContent: value, childNodes: [] });
      } else if ('childNodes' in child) {
        const element = new StandIn(child as DefaultTreeAdapterTypes.Element, this, site, depth + 1);
        this.children.push(element);
        this.childNodes.push(element);
      }
    }
  }

  get textContent(): string {
    return this.childNodes.map((child) => child.textContent).join('');
  }

  get style(): Style {
    return (this.#style ??= styleOf(this.#attributes.get('style') ?? ''));
  }

  getAttribute(name: string): string | null {
    return this.#attributes.get(name) ?? null;
  }

  hasAttribute(name: string): boolean {
    return this.#attributes.has(name);
  }

  // Only ever asked for .msoDel, and of so many that going up each time takes seconds.
  closest(): StandIn | null {
    return this.#deleted;
  }

  // Only ever asked for what Word calls part of a list.
  querySelectorAll(): StandIn[] {
    return this.children.flatMap((child) => [...(child.#attributes.get('style')?.includes('mso-list') ? [child] : []), ...child.querySelectorAll()]);
  }
}

function styleOf(text: string): Style {
  const style = Object.fromEntries(STYLES.map((name) => [name, ''])) as Style;
  for (const one of text.split(';')) {
    const colon = one.indexOf(':');
    if (colon < 0) continue;
    const name = one.slice(0, colon).trim().toLowerCase().replace(/-([a-z])/g, (_dash, letter: string) => letter.toUpperCase());
    const value = one.slice(colon + 1).replace(/!\s*important\s*$/i, '').trim().toLowerCase();
    const known = STYLES.find((each) => each === name);
    if (known && value !== '') style[known] = value;
  }
  return style;
}

// A link within the old site, as an address that works from anywhere. One to a place on the same page stays as it is: there's no page.
function onSite(href: string | undefined, site: string): string | undefined {
  if (href === undefined || href.trim() === '' || href.trim().startsWith('#') || addressOf(href) !== undefined) return undefined;
  const whole = URL.parse(href, site)?.href;
  return whole !== undefined && addressOf(whole) !== undefined ? whole : undefined;
}

// Where to get a picture, as big as they have it: WordPress puts a small one in the text and names the bigger ones next to it. One that
// a page only loads when somebody scrolls there has nothing in the usual places yet. As it stands when it isn't whole and nobody said
// where the article was. Undefined for one that isn't on the web.
function whereIs(image: PartElement, site: string | undefined): string | undefined {
  const of = (name: string) => image.getAttribute(name)?.trim() ?? '';
  const address = [widest(of('srcset')), widest(of('data-srcset')), widest(of('data-lazy-srcset')), of('src'), of('data-src'), of('data-lazy-src')].find((one) => one !== '' && !isInline(one));
  if (address === undefined) return undefined;
  const whole = URL.parse(address, site);
  return !whole ? (/^[a-z][a-z\d+.-]*:/i.test(address) ? undefined : address) : /^https?:$/.test(whole.protocol) ? whole.href : undefined;
}

const isInline = (address: string): boolean => /^data:/i.test(address);

// The address with the biggest size after it, in "a.jpg 300w, b.jpg 1024w". There can be commas in an address too.
function widest(srcset: string): string {
  let best = '';
  let most = -1;
  for (const [, sent, size] of srcset.matchAll(/([^\s,]\S*)(?:(?<=,)|([^,]*))/g)) {
    const address = sent!.replace(/,$/, '');
    const wide = parseFloat(size ?? '') || 1;
    if (wide > most && !isInline(address)) [best, most] = [address, wide];
  }
  return best;
}

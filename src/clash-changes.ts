// What somebody else changed in a long text, for the clash screen (#213): only the paragraphs (or lines) theirs has that
// yours doesn't, compared with the save both of us started from. Nothing is stored; the screen is drawn from the saves.

import { html, type Html } from './html.ts';
import { readRich, richHtml, type Block, type Span } from './rich-text.ts';

// What a list counts as "most of it": past this many changes, or more than half the text, nothing is listed.
const MOST = 10;
// The LCS table is n*m cells; past this the comparison isn't worth making, and the screen says "most of it".
const TABLE_LIMIT = 4_000_000;

const TOO = html`<b>You changed this one too.</b>`;

type Unit = { key: string; words: string; block?: Block; line?: string };

const spansText = (spans: readonly Span[]): string => spans.map((span) => span.text).join('');

function wordsOfBlock(block: Block): string {
  switch (block.kind) {
    case 'paragraph':
    case 'heading':
      return spansText(block.text);
    case 'list':
      return block.items.map(spansText).join(' ');
    case 'quote':
      return block.paragraphs.map(spansText).join(' ');
    case 'picture':
      return block.caption || block.description;
  }
}

// A text as units: each block of formatted text, or each line of plain text that has any words in it.
function unitsOf(text: string, rich: boolean): { units: Unit[]; plain: boolean } {
  if (rich) {
    const read = readRich(text);
    // Each item of a list is one, or a word changed in one item shows the whole list.
    const blocks = read.ok ? read.blocks.flatMap((block): Block[] => (block.kind === 'list' ? block.items.map((item) => ({ ...block, items: [item] })) : [block])) : [];
    if (read.ok) return { units: blocks.map((block) => ({ key: JSON.stringify(block), words: wordsOfBlock(block), block })), plain: false };
  }
  const units = text
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .filter((line) => line.trim() !== '')
    .map((line) => ({ key: line, words: line, line }));
  return { units, plain: true };
}

// The first few words, for a place in the text.
function shortOf(words: string): string {
  const all = words.trim().split(/\s+/);
  return all.slice(0, 6).join(' ') + (all.length > 6 ? '…' : '');
}

// Two units that are the same thing reworded: at least a third of the words of the longer one are in both.
function alike(one: string, other: string): boolean {
  const [a, b] = [one, other].map((words) => new Set(words.toLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu)));
  let both = 0;
  for (const word of a!) if (b!.has(word)) both++;
  return both * 3 >= Math.max(a!.size, b!.size);
}

type Change = { kind: 'changed' | 'added' | 'removed'; at: number; unit: Unit; old?: Unit };

// The changes from `start` to `theirs`, as runs of deletions and insertions paired up. `at` is the index in theirs.
function changesFrom(start: Unit[], theirs: Unit[]): Change[] | undefined {
  // Nearly all of a long text is the same at both ends, and that needs no table.
  let from = 0;
  while (from < start.length && from < theirs.length && start[from]!.key === theirs[from]!.key) from++;
  let n = start.length;
  let m = theirs.length;
  while (n > from && m > from && start[n - 1]!.key === theirs[m - 1]!.key) (n--, m--);
  if ((n - from + 1) * (m - from + 1) > TABLE_LIMIT) return undefined;
  const table = Array.from({ length: n - from + 1 }, () => new Int32Array(m - from + 1));
  const same = (i: number, j: number): number => table[i - from]![j - from]!;
  for (let i = n - 1; i >= from; i--) {
    for (let j = m - 1; j >= from; j--) {
      table[i - from]![j - from] = start[i]!.key === theirs[j]!.key ? same(i + 1, j + 1) + 1 : Math.max(same(i + 1, j), same(i, j + 1));
    }
  }
  // A run of deletions and insertions is paired only within itself, so a change never moves to another place in the text.
  // One taken out and one put in is a change. With more of them, an insertion is a change of the first taken out that's alike,
  // and a deletion with no match is said as taken out, so it's never lost.
  const changes: Change[] = [];
  let dels: Unit[] = [];
  let adds: { unit: Unit; at: number }[] = [];
  const flush = () => {
    let next = 0;
    for (const { unit, at } of adds) {
      // More than this isn't listed anyway.
      const old = dels.length * adds.length > MOST * MOST * 4 ? -1 : dels.findIndex((del, k) => k >= next && ((dels.length === 1 && adds.length === 1) || alike(del.words, unit.words)));
      if (old < 0) {
        changes.push({ kind: 'added', at, unit });
        continue;
      }
      for (; next < old; next++) changes.push({ kind: 'removed', at, unit: dels[next]!, old: dels[next] });
      changes.push({ kind: 'changed', at, unit, old: dels[next++] });
    }
    for (; next < dels.length; next++) changes.push({ kind: 'removed', at: 0, unit: dels[next]!, old: dels[next] });
    dels = [];
    adds = [];
  };
  let i = from;
  let j = from;
  while (i < n || j < m) {
    if (i < n && j < m && start[i]!.key === theirs[j]!.key) {
      flush();
      i++;
      j++;
    } else if (j >= m || (i < n && same(i + 1, j) >= same(i, j + 1))) dels.push(start[i++]!);
    else adds.push({ unit: theirs[j]!, at: j++ });
  }
  flush();
  return changes;
}

// What the screen says above a long text's answers: who changed what, as a list, with where each one is.
// `start` is what was saved when the box was opened on, when it's still kept; without it, only what isn't in yours is said.
export function changesHtml({
  rich,
  theirs,
  yours,
  start,
  who,
}: {
  rich: boolean;
  theirs: string;
  yours: string;
  start?: string;
  who: string | undefined;
}): Html | undefined {
  const name = who === undefined ? 'Someone' : who;
  const theirUnits = unitsOf(theirs, rich);
  const yourUnits = unitsOf(yours, rich);
  const word = theirUnits.plain ? 'line' : 'paragraph';
  const plural = (n: number) => `${n} ${word}${n === 1 ? '' : 's'}`;
  const yoursKeys = new Set(yourUnits.units.map((unit) => unit.key));

  // Where a change sits: after the paragraph right before it in theirs, even one yours has other words for. Reaching further
  // back for one that's the same in both says "At the start" about the second paragraph once the first was reworded.
  const placeOf = (at: number): string => {
    for (let k = at - 1; k >= 0; k--) {
      const { words } = theirUnits.units[k]!;
      if (words.trim() !== '') return `After “${shortOf(words)}”`;
    }
    return 'At the start';
  };

  const startUnits = start === undefined ? undefined : unitsOf(start, rich).units;
  const changes = startUnits === undefined ? theirUnits.units.map((unit, at) => ({ kind: 'added' as const, at, unit })) : changesFrom(startUnits, theirUnits.units);
  if (changes === undefined) return html`<p>${name} changed most of it. Read theirs below.</p>`;
  // One they took out and yours has reworded: picking Yours puts it back, so it has to be said. If yours took it out too, there's
  // nothing to say.
  const reworded = new Set<Unit>();
  if (startUnits !== undefined && changes.some((change) => change.kind === 'removed' && !yoursKeys.has(change.old!.key))) {
    const mine = changesFrom(startUnits, yourUnits.units);
    // Too much to compare: rather say one too many than none.
    if (mine === undefined) for (const unit of startUnits) reworded.add(unit);
    else for (const change of mine) if (change.kind === 'changed') reworded.add(change.old!);
  }
  // How many more of each theirs has than yours. A line that's in the text twice, like * * *, isn't in yours just because one is.
  const short = new Map<string, number>();
  for (const { key } of theirUnits.units) short.set(key, (short.get(key) ?? 0) + 1);
  for (const { key } of yourUnits.units) short.set(key, (short.get(key) ?? 0) - 1);
  const kept = changes.filter((change) => {
    if (change.kind === 'removed') return yoursKeys.has(change.old!.key) || reworded.has(change.old!);
    const count = short.get(change.unit.key)!;
    short.set(change.unit.key, count - 1);
    return count > 0;
  });

  if (changes.length === 0 || (startUnits === undefined && kept.length === 0)) return undefined;
  if (kept.length === 0) return html`<p>Everything ${name} changed is in yours already.</p>`;
  if (kept.length > MOST || kept.length * 2 > theirUnits.units.length) {
    return html`<p>${name} changed most of it. Read theirs below.</p>`;
  }

  if (startUnits === undefined) {
    return html`<div class="changes"><h3>${plural(kept.length)} of theirs ${kept.length === 1 ? html`isn't` : html`aren't`} in yours</h3><ul role="list">${kept.map((change) => unitLine(change.unit, placeOf(change.at), undefined, theirUnits.plain))}</ul></div>`;
  }
  const heading = `${name} changed ${plural(kept.length)}`;
  return html`<div class="changes"><h3>${heading}</h3><ul role="list">${kept.map((change) => {
    const youToo = change.kind !== 'added' && !yoursKeys.has(change.old!.key);
    if (change.kind === 'removed') return html`<li>${name} took out “${shortOf(change.old!.words)}”${youToo ? html`<p>${TOO}</p>` : ''}</li>`;
    return unitLine(change.unit, placeOf(change.at), youToo, theirUnits.plain);
  })}</ul></div>`;
}

// One listed change: where it is, what it says as it is in theirs, and whether yours changed it too.
function unitLine(unit: Unit, where: string, youToo: boolean | undefined, plain: boolean): Html {
  const content = plain || !unit.block ? html`<p>${unit.line ?? unit.words}</p>` : richHtml([unit.block]);
  return html`<li><p class="where">${where}</p>${content}${youToo ? html`<p>${TOO}</p>` : ''}</li>`;
}

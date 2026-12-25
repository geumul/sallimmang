// What somebody else changed in a long text, for the clash screen (#213): only the paragraphs (or lines) theirs has that
// yours doesn't, compared with the save both of us started from. Nothing is stored; the screen is drawn from the saves.

import { html, type Html } from './html.ts';
import { readRich, richHtml, type Block, type Span } from './rich-text.ts';

// What a list counts as "most of it": past this many changes, or more than half the text, nothing is listed.
const MOST = 10;
// The LCS table is n*m cells; past this the comparison isn't worth making, and the screen says "most of it".
const TABLE_LIMIT = 4_000_000;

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
    if (read.ok) return { units: read.blocks.map((block) => ({ key: JSON.stringify(block), words: wordsOfBlock(block), block })), plain: false };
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

type Change = { kind: 'changed' | 'added' | 'removed'; at: number; unit: Unit; old?: Unit };

// The changes from `start` to `theirs`, as runs of deletions and insertions paired up. `at` is the index in theirs.
function changesFrom(start: Unit[], theirs: Unit[]): Change[] | undefined {
  const n = start.length;
  const m = theirs.length;
  if ((n + 1) * (m + 1) > TABLE_LIMIT) return undefined;
  const table = Array.from({ length: n + 1 }, () => new Int32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      table[i]![j] = start[i]!.key === theirs[j]!.key ? table[i + 1]![j + 1]! + 1 : Math.max(table[i + 1]![j]!, table[i]![j + 1]!);
    }
  }
  // Walk the table: what's only in start is deleted, what's only in theirs is added, in order.
  const ops: { del?: Unit; add?: { unit: Unit; at: number } }[] = [];
  let i = 0;
  let j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && start[i]!.key === theirs[j]!.key) {
      i++;
      j++;
    } else if (j >= m || (i < n && table[i + 1]![j]! >= table[i]![j + 1]!)) {
      ops.push({ del: start[i++]! });
    } else {
      ops.push({ add: { unit: theirs[j]!, at: j } });
      j++;
    }
  }
  // A run of deletions and insertions reads as changes: the first deletion with the first insertion, and so on.
  const changes: Change[] = [];
  let dels: Unit[] = [];
  let adds: { unit: Unit; at: number }[] = [];
  const flush = () => {
    const paired = Math.min(dels.length, adds.length);
    for (let k = 0; k < paired; k++) changes.push({ kind: 'changed', at: adds[k]!.at, unit: adds[k]!.unit, old: dels[k] });
    for (let k = paired; k < adds.length; k++) changes.push({ kind: 'added', at: adds[k]!.at, unit: adds[k]!.unit });
    for (let k = paired; k < dels.length; k++) changes.push({ kind: 'removed', at: 0, unit: dels[k]!, old: dels[k] });
    dels = [];
    adds = [];
  };
  for (const op of ops) {
    if (op.del) dels.push(op.del);
    else adds.push(op.add!);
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

  // Where a change sits: after the nearest paragraph before it that's in yours too.
  const placeOf = (at: number): string => {
    for (let k = at - 1; k >= 0; k--) {
      const unit = theirUnits.units[k]!;
      if (yoursKeys.has(unit.key)) return `After “${shortOf(unit.words)}”`;
    }
    return 'At the start';
  };

  const startUnits = start === undefined ? undefined : unitsOf(start, rich).units;
  const changes = startUnits === undefined ? theirUnits.units.map((unit, at) => ({ kind: 'added' as const, at, unit })) : changesFrom(startUnits, theirUnits.units);
  if (changes === undefined) return html`<p>${name} changed most of it. Read theirs below.</p>`;
  const kept = changes.filter((change) => {
    if (change.kind === 'removed') return yoursKeys.has(change.old!.key);
    return !yoursKeys.has(change.unit.key);
  });

  if (changes.length === 0 || (startUnits === undefined && kept.length === 0)) return undefined;
  if (kept.length === 0) return html`<p>Everything ${name} changed is in yours already.</p>`;
  if (kept.length > MOST || kept.length * 2 > theirUnits.units.length) {
    return html`<p>${name} changed most of it. Read theirs below.</p>`;
  }

  if (startUnits === undefined) {
    return html`<div class="changes"><p>${plural(kept.length)} of theirs aren't in yours</p><ul>${kept.map((change) => unitLine(change.unit, placeOf(change.at), undefined, theirUnits.plain))}</ul></div>`;
  }
  const heading = `${name} changed ${plural(kept.length)}`;
  return html`<div class="changes"><p>${heading}</p><ul>${kept.map((change) => {
    if (change.kind === 'removed') return html`<li>${name} took out “${shortOf(change.old!.words)}”</li>`;
    const youToo = change.kind === 'changed' && !yoursKeys.has(change.old!.key);
    return unitLine(change.unit, placeOf(change.at), youToo, theirUnits.plain);
  })}</ul></div>`;
}

// One listed change: where it is, what it says as it is in theirs, and whether yours changed it too.
function unitLine(unit: Unit, where: string, youToo: boolean | undefined, plain: boolean): Html {
  const content = plain || !unit.block ? html`<p>${unit.line ?? unit.words}</p>` : richHtml([unit.block]);
  return html`<li><p>${where}</p>${content}${youToo ? html`<p>You changed this one too.</p>` : ''}</li>`;
}

// Rows pasted from a spreadsheet: read the cells, turn each into what its field stores, and add all the rows or none
// (#108). The first row names the fields by their labels. Writing goes through createEntry, so the same validator has
// the last word as for a form.
//
// A spreadsheet copies what a cell shows, not what it holds, and the cells arrive tab-separated, one row to a line.
// What's read here is only what can be read one way. Anything that could mean two things is refused, in words.

import { createHash } from 'node:crypto';
import { dayTimeFrom } from './day-time.ts';
import { createEntry, lookupIn } from './entries.ts';
import { cut, textIn } from './entry-name.ts';
import { unguard } from './export-csv.ts';
import type { Data, FieldDef, Store, TypeRecord, Writer } from './store.ts';
import { picturesIn, richToKeep } from './rich-text.ts';
import { problemWith, type Lookup } from './validate.ts';

// `row` is the row's number in what was pasted, the row of names being 1, as a spreadsheet numbers them.
export type PastedRow = { row: number; data: Data };

export type Pasted =
  // `fields` are the ones that got a column, in the order of the columns.
  | { ok: true; fields: FieldDef[]; rows: PastedRow[] }
  // One message for each thing to put right, not one for each cell.
  | { ok: false; problems: string[] };

export type PasteAdded =
  | { ok: true; added: number }
  | { ok: false; reason: 'no-type' }
  // This paste was added before. Nothing was written now.
  | { ok: false; reason: 'already' }
  | { ok: false; reason: 'invalid'; problems: string[] };

// The most rows one paste takes. Adding them holds everyone else up, and the page that shows them first gets long.
export const MAX_ROWS = 1000;

// The most row numbers one message lists, and the most of what their cells say.
const ROWS_NAMED = 10;
const VALUES_NAMED = 3;

// Tab-separated text as rows of cells. Excel puts quotes around a cell that has a line break in it, and doubles the
// quotes inside; LibreOffice quotes nothing. So quotes count as quoting only around a line break: a cell that merely
// starts with one keeps it. A tab inside them means they are two cells' own quotes, two ditto marks say, not a pair.
export function cellsOf(text: string): string[][] {
  const s = text.replace(/\r\n?/g, '\n').replace(/\n$/, '');
  if (s === '') return [];
  const quoted = /"((?:[^"]|"")*)"(?=[\t\n]|$)/y;
  const plain = /[^\t\n]*/y;
  const rows: string[][] = [[]];
  let at = 0;
  for (;;) {
    quoted.lastIndex = at;
    const inside = quoted.exec(s)?.[1];
    if (inside !== undefined && inside.includes('\n') && !inside.includes('\t')) {
      rows.at(-1)!.push(inside.replaceAll('""', '"'));
      at = quoted.lastIndex;
    } else {
      plain.lastIndex = at;
      rows.at(-1)!.push(plain.exec(s)![0]);
      at = plain.lastIndex;
    }
    if (at >= s.length) return rows;
    if (s[at] === '\n') rows.push([]);
    at += 1;
  }
}

// Names are compared without spaces around them, with a line break or a run of spaces as one space, and with Korean
// written one way: it can arrive as whole syllables or as their letters. All of those look the same in a refusal.
function same(text: string): string {
  return text.normalize('NFC').trim().replace(/\s+/g, ' ');
}

function list(items: readonly string[], most: number): string {
  const shown = items.slice(0, most);
  if (items.length > most) return `${shown.join(', ')} and ${items.length - most} more`;
  return shown.length < 2 ? shown.join('') : `${shown.slice(0, -1).join(', ')} and ${shown.at(-1)}`;
}

function quote(text: string): string {
  return `"${cut(text.replace(/\s+/g, ' '), 40)}"`;
}

type Column = { at: number; field: FieldDef };

// Which field each column is for, and what's wrong with the row of names.
function columnsOf(
  type: TypeRecord,
  names: readonly string[],
  below: readonly string[][],
): { columns: Column[]; problems: string[] } {
  const fields = type.fields.filter((field) => !field.hidden);
  const labels = fields.map((field) => field.label).join(', ') || 'none yet';
  const columns: Column[] = [];
  const problems: string[] = [];
  const unknown: string[] = [];
  // Fields a column could have been for, but two of them answer to its name.
  const unsure = new Set<FieldDef>();
  const width = below.reduce((most, row) => Math.max(most, row.length), names.length);
  for (let at = 0; at < width; at++) {
    const name = same(names[at] ?? '');
    if (name === '') {
      // An empty column picked up with the others says nothing, so it is nothing.
      if (below.every((row) => same(row[at] ?? '') === '')) continue;
      problems.push(
        `Column ${at + 1} has no name in the first row. Name it after a field of "${type.label}" (${labels}), or copy without it.`,
      );
      continue;
    }
    let matches = fields.filter((field) => same(field.label) === name);
    if (matches.length === 0) matches = fields.filter((field) => same(field.label).toLowerCase() === name.toLowerCase());
    const [field, other] = matches;
    if (!field) unknown.push(quote(name));
    else if (other) {
      for (const one of matches) unsure.add(one);
      problems.push(
        `Two fields of "${type.label}" are called ${quote(name)}, so there's no telling which the column is for. ` +
          'One of the labels on the type has to change before you can paste.',
      );
    } else if (field.kind === 'picture') {
      // An empty one, from a sheet that has every field, is no trouble.
      if (below.every((row) => same(row[at] ?? '') === '')) continue;
      problems.push(`Pictures can't be pasted. Empty the ${quote(field.label)} column, paste, then add each picture on its entry.`);
    } else if (columns.some((column) => column.field === field)) {
      problems.push(`Two columns are called ${quote(name)}. Copy only one of them.`);
    } else columns.push({ at, field });
  }
  if (columns.length === 0 && unknown.length > 0) {
    const none =
      'The first row has to be the names of the fields, and none of it matches. Copy that row too. ' +
      `The fields of "${type.label}" are: ${labels}.`;
    return { columns, problems: [none] };
  }
  if (unknown.length > 0) {
    problems.push(
      `"${type.label}" has no field called ${list(unknown, ROWS_NAMED)}. The fields are: ${labels}. ` +
        'Rename the column in your spreadsheet, or copy without it.',
    );
  }
  for (const field of fields) {
    if (!field.required || unsure.has(field) || columns.some((column) => column.field === field)) continue;
    problems.push(`${quote(field.label)} is required, and no column is called that. Add the column to your spreadsheet.`);
  }
  // Said once, however many columns or fields it's true of.
  return { columns, problems: [...new Set(problems)] };
}

// A cell as its field stores it, or why it can't be.
type Read = { value: unknown } | { why: string };

type Reader = (cell: string) => Read;

// Thousands in threes, and a currency sign or 원, as a money column shows them. A comma anywhere else is refused.
const NUMBER = /^([+-])?\s*(?:[₩￦$€£¥]\s*)?([+-])?((?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d*)?|\.\d+)(?:\s*원)?$/;

function number(cell: string): Read {
  const found = NUMBER.exec(cell);
  if (found && !(found[1] && found[2])) {
    return { value: Number(`${found[1] ?? found[2] ?? ''}${found[3]!.replaceAll(',', '')}`) };
  }
  if (/^[+-]?[\d.]+e[+-]?\d+$/i.test(cell)) {
    return { why: 'The spreadsheet shows this number rounded. Set the format of the column to Number, then copy again.' };
  }
  if (cell.endsWith('%')) return { why: 'A percent can be read two ways. Write 25 or 0.25, whichever you mean.' };
  return { why: 'Write a number, like 12, 12,000 or 2.5.' };
}

// Only with the year first. 03/04/2026 is March in one country and April in the next.
const DATE = /^(\d{4})\s*([-/.])\s*(\d{1,2})\s*\2\s*(\d{1,2})\.?$|^(\d{4})\s*년\s*(\d{1,2})\s*월\s*(\d{1,2})\s*일$/;

function dayOf(cell: string): string | undefined {
  const found = DATE.exec(cell);
  if (!found) return undefined;
  const [year, month, day] = found[1] ? [found[1], found[3]!, found[4]!] : [found[5]!, found[6]!, found[7]!];
  return `${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`;
}

function date(field: FieldDef, cell: string): Read {
  const value = dayOf(cell);
  if (value !== undefined) {
    if (problemWith(field, value, undefined) === undefined) return { value };
    return { why: 'There is no such day.' };
  }
  return { why: 'Write the date year-month-day, like 2026-12-24: set the format of the column to that, then copy again.' };
}

// The day as above, then a clock of 24 hours. A sheet may show seconds, and only none of them can be kept.
function dayTime(field: FieldDef, cell: string): Read {
  const found = /^(.*?)(?:\s+|T)(\d{1,2}:\d{2})(?::00)?$/.exec(cell);
  const day = found && dayOf(found[1]!);
  if (day) {
    const value = dayTimeFrom(`${day} ${found[2]}`);
    if (problemWith(field, value, undefined) === undefined) return { value };
    return { why: 'There is no such day or time.' };
  }
  return {
    why: 'Write the day and the time like 2026-12-24 19:00: set the format of the column to that, then copy again.',
  };
}

function yesNo(cell: string): Read {
  if (/^(yes|true)$/i.test(cell)) return { value: true };
  if (/^(no|false)$/i.test(cell)) return { value: false };
  return { why: 'Write yes or no.' };
}

// By the name on the page, as a person typed it into the sheet. The key is taken too, for a sheet a script made.
function choice(field: FieldDef, cell: string): Read {
  const offered = (field.choices ?? []).filter((c) => !c.hidden);
  // As it's written first: "M" and "m" can be two choices.
  const found =
    offered.find((c) => same(c.label) === cell) ??
    offered.find((c) => same(c.label).toLowerCase() === cell.toLowerCase()) ??
    offered.find((c) => c.key === cell);
  if (found) return { value: found.key };
  return { why: `The choices are: ${offered.map((c) => c.label).join(', ') || 'none yet'}. Write one of them.` };
}

// A reference cell names an entry by the first text field of the type it points at.
function reference(store: Store, field: FieldDef): Reader {
  const target = store.getType(field.target!)!;
  const by = target.fields.find((f) => !f.hidden && f.kind === 'text');
  if (!by) {
    const why =
      `"${target.label}" has no text field, so nothing in it can be found by name. ` +
      (field.required
        ? `These rows can be pasted once "${target.label}" has one, filled in.`
        : 'Leave these cells empty and pick them afterwards.');
    return () => ({ why });
  }
  // Read once, when the first cell needs it.
  let named: Map<string, string[]> | undefined;
  return (cell) => {
    if (!named) {
      named = new Map();
      for (const entry of store.allEntries(target.key)) {
        const name = same(textIn(entry.data, by.key));
        const ids = named.get(name);
        if (ids) ids.push(entry.id);
        else named.set(name, [entry.id]);
      }
    }
    const [id, other] = named.get(cell) ?? [];
    // Pasted rows are published at once, so they can't point at a new entry that isn't (#201).
    if (id === undefined && store.newEntries(target.key).some(({ entry }) => same(textIn(entry.data, by.key)) === cell)) {
      return { why: `Publish ${quote(cell)} first.` };
    }
    if (id === undefined) {
      return {
        why:
          `No "${target.label}" has that as its "${by.label}". ` +
          (field.required
            ? `Fix it in your spreadsheet, or add it to "${target.label}" first.`
            : 'Fix it in your spreadsheet, or leave the cell empty and pick it afterwards.'),
      };
    }
    if (other !== undefined) {
      return {
        why:
          `More than one "${target.label}" has that as its "${by.label}", so there's no telling which you mean. ` +
          (field.required
            ? `Rename one of them in "${target.label}" first.`
            : 'Leave the cell empty and pick it afterwards.'),
      };
    }
    return { value: id };
  };
}

// What turns a cell of this field, spaces around it taken off, into what is stored.
function readerOf(store: Store, field: FieldDef): Reader {
  switch (field.kind) {
    case 'number':
      return number;
    case 'date':
      return (cell) => date(field, cell);
    case 'date_time':
      return (cell) => dayTime(field, cell);
    case 'yes_no':
      return yesNo;
    case 'choice':
      return (cell) => choice(field, cell);
    case 'reference':
      return reference(store, field);
    default:
      throw new Error(`field "${field.key}" has a kind a paste can't read: "${field.kind}"`);
  }
}

// With its marks, as the API takes it. Lines count, so it's read from the cell as it came.
function richText(cell: string): Read {
  const read = richToKeep(cell);
  return read.ok ? { value: read.text } : { why: `Line ${read.line}: ${read.problem}` };
}

// The cells of one column that are wrong in the same way.
type Wrong = { field: FieldDef; why: string; rows: number[]; said: Set<string> };

function sentence({ field, why, rows, said }: Wrong): string {
  const one = rows.length === 1;
  const where = `${one ? 'Row' : 'Rows'} ${list(rows.map(String), ROWS_NAMED)}, ${quote(field.label)}`;
  // An empty cell has nothing to quote.
  if (said.size === 0) return `${where}: ${one ? "it's" : "they're"} empty. ${why}`;
  return `${where}: ${one ? 'it says' : 'they say'} ${list([...said], VALUES_NAMED)}. ${why}`;
}

// Everything that would be added, or everything that's in the way. Writes nothing.
export function readPaste(store: Store, type: TypeRecord, text: string): Pasted {
  const [names, ...below] = cellsOf(text);
  // Rows left blank in the middle of a selection are skipped, but keep their numbers.
  const filled = below.map((cells, i) => ({ row: i + 2, cells })).filter(({ cells }) => cells.some((c) => same(c) !== ''));
  if (!names || (names.every((name) => same(name) === '') && filled.length === 0)) {
    return {
      ok: false,
      problems: ['Nothing was pasted. Select the cells in your spreadsheet, the row of names too, copy, and paste them into the box.'],
    };
  }
  if (filled.length > MAX_ROWS) {
    return {
      ok: false,
      problems: [
        `That's ${filled.length} rows, and ${MAX_ROWS} can be pasted at a time. ` +
          'Paste them in parts, each with the row of field names on top.',
      ],
    };
  }
  const { columns, problems } = columnsOf(type, names, filled.map(({ cells }) => cells));
  if (problems.length > 0) return { ok: false, problems };
  if (filled.length === 0) {
    return {
      ok: false,
      problems: ['Only the row of names was pasted. Select the rows under it too, then copy and paste again.'],
    };
  }

  const readers = columns.map(({ at, field }) => ({
    at,
    field,
    read: ['text', 'long_text', 'rich_text'].includes(field.kind) ? undefined : readerOf(store, field),
  }));
  const lookup: Lookup = lookupIn(store);
  const wrong = new Map<string, Wrong>();
  const rows = filled.map(({ row, cells }): PastedRow => {
    // fromEntries, not assignment: a field keyed "__proto__" is an ordinary field.
    const data = readers.map(({ at, field, read }): [string, unknown] => {
      const cell = cells[at] ?? '';
      const trimmed = same(cell);
      // Text is kept as it is. The rest is read without the spaces around it. A ' that a file put in front of a
      // formula sign comes off first (export-csv.ts).
      const got: Read =
        trimmed === ''
          ? { value: null }
          : read
            ? read(unguard(field.kind, trimmed))
            : field.kind === 'rich_text'
              ? richText(unguard(field.kind, cell))
              : { value: unguard(field.kind, cell) };
      let why: string | undefined;
      if ('why' in got) why = got.why;
      else if (field.kind === 'rich_text' && typeof got.value === 'string' && picturesIn(got.value).some((id) => !store.pictureInfo(id))) {
        why = "There's a picture line for a picture that isn't here. Take that line out of the cell.";
      }
      else if (problemWith(field, got.value, lookup) !== undefined) why = whyRefused(field, got.value);
      if (why !== undefined) {
        const key = JSON.stringify([field.key, why]);
        const group: Wrong = wrong.get(key) ?? { field, why, rows: [], said: new Set() };
        group.rows.push(row);
        if (trimmed !== '') group.said.add(quote(trimmed));
        wrong.set(key, group);
      }
      return [field.key, 'value' in got ? got.value : null];
    });
    return { row, data: Object.fromEntries(data) };
  });
  if (wrong.size > 0) return { ok: false, problems: [...wrong.values()].map(sentence) };
  const doubles = doubledProblems(store, type, rows, readers.map(({ field }) => field));
  if (doubles.length > 0) return { ok: false, problems: doubles };
  return { ok: true, fields: readers.map(({ field }) => field), rows };
}

// "No two the same" (#219), for the rows of one paste: two rows that say the same, or a row that says what an entry
// already has. Trimmed, as the save trims it. A row that's refused here is never handed to createEntry.
function doubledProblems(store: Store, type: TypeRecord, rows: PastedRow[], fields: FieldDef[]): string[] {
  const problems: string[] = [];
  for (const field of fields) {
    if (!field.unique || field.hidden) continue;
    const byValue = new Map<string, number[]>();
    for (const { row, data } of rows) {
      const value = data[field.key];
      if (typeof value !== 'string') continue;
      const key = value.trim();
      byValue.set(key, [...(byValue.get(key) ?? []), row]);
    }
    const name = type.label;
    for (const [value, numbers] of byValue) {
      const held = store.holderOf(type.key, field.key, value);
      const one = numbers.length === 1;
      const where = `${one ? 'Row' : 'Rows'} ${list(numbers.map(String), ROWS_NAMED)}, ${quote(field.label)}`;
      // One line for each value. When an entry has it, every one of these rows has to change, so it says only that.
      if (held) {
        const fix = one ? 'Change it' : 'Give each its own';
        problems.push(`${where}: ${one ? 'it says' : 'they say'} ${quote(value)}. Another ${name} has that already. ${fix} in your spreadsheet.`);
      } else if (!one) {
        const two = numbers.length === 2;
        problems.push(`${where}: they ${two ? 'both' : 'all'} say ${quote(value)}. No two entries can have the same one. ${two ? 'Change one' : 'Change all but one'} in your spreadsheet.`);
      }
    }
  }
  return problems;
}

// Why the validator won't have a value that was read: it's required and missing, or a number too big to keep.
function whyRefused(field: FieldDef, value: unknown): string {
  if (value === null) return `"${field.label}" is required. Fill it in.`;
  // A "No two the same" value that's too long is said by the validator itself.
  if (field.unique && typeof value === 'string') return problemWith(field, value, undefined) ?? '';
  if (field.kind === 'number') {
    return 'A number this big would not be kept exactly. Keep long ones, like serial numbers, in a text field.';
  }
  throw new Error(`a pasted "${field.key}" was read as something the validator refuses`);
}

// The id a row gets: made from the paste's own id and the row's number, so the same confirm sent again is known.
function rowId(paste: string, row: number): string {
  const h = createHash('sha256').update(`${paste}\n${row}`).digest('hex');
  const variant = '89ab'[Number.parseInt(h[16]!, 16) % 4]!;
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-${variant}${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

// Adds every row, or none. `paste` is the id the page that asked for the confirm carries. The text is read again here,
// since the type and what it points at may have changed since that page was made.
export function addPaste(store: Store, typeKey: string, text: string, paste: string, by?: Writer): PasteAdded {
  return store.transaction((): PasteAdded => {
    const type = store.getType(typeKey);
    if (!type) return { ok: false, reason: 'no-type' };
    // Before anything about the cells: once added, the answer is that it was, whatever has changed since. One row
    // is enough. Somebody who changed a cell and sent it again would otherwise get that row twice.
    const numbers = cellsOf(text).map((_cells, i) => i + 1);
    if (numbers.some((row) => store.getEntry(typeKey, rowId(paste, row)))) return { ok: false, reason: 'already' };
    const read = readPaste(store, type, text);
    if (!read.ok) return { ok: false, reason: 'invalid', problems: read.problems };
    for (const { row, data } of read.rows) {
      const saved = createEntry(store, typeKey, data, rowId(paste, row), by);
      // readPaste asked the same validator inside this transaction, so this is a bug. Throwing undoes the rows before.
      if (!saved.ok) throw new Error(`pasted row ${row} was read and then refused: ${saved.reason}`);
    }
    return { ok: true, added: read.rows.length };
  });
}

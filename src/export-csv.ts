// The entries of one type as a csv file, in the shape paste reads back (#121): the field labels on top, one row an
// entry. A reference is written as the name of what it points at, the first text field of its type, which is what paste
// looks for. Nothing here is read back by paste except through the same rules, so the two are kept side by side.
//
// A picture is written as its whole address, for a person to click (#120). Paste doesn't take it back, and says to empty
// the column. The picture itself and the words about it aren't in the file.
//
// Text a spreadsheet would change gets one ' in front: a formula, and anything made only of digits and marks that isn't a
// plain number, since a spreadsheet turns "01012345678" into 1012345678 and "3/4" into a date. Paste takes that one off
// again. Plain numbers come out as they went in, so they go without.

import { pictureIn } from './admin-picture.ts';
import { dayTimeShown } from './day-time.ts';
import { textIn } from './entry-name.ts';
import { pictureUrl } from './pictures.ts';
import type { Data, Entry, FieldDef, Store, TypeRecord } from './store.ts';

// Kinds whose cells are text, so a quote goes on them and paste takes it off again.
const TEXT_KINDS = new Set(['text', 'long_text', 'rich_text', 'choice', 'reference']);

// Digits and the marks that a spreadsheet reads as a number, a date or a time.
const MARKS = /^[\s\d.,:/$%()+\-eE]+$/;

// A phone number written with dashes, 010-1234-5678: a spreadsheet keeps it as it is (checked in LibreOffice), so it goes
// without a quote. Without the dashes it's a number to a spreadsheet, and gets one.
const DASHED_PHONE = /^0\d{1,2}-\d{3,4}-\d{4}$/;

// A number that comes out of a spreadsheet as it went in: a plain one, short enough to be exact.
function plainNumber(text: string): boolean {
  return text.length <= 15 && String(Number(text)) === text;
}

// Whether a spreadsheet would change this text. Leading quotes count too, so that guard and unguard undo each other:
// "'=x" is written "''=x", and "'90s" stays "'90s".
function needsQuote(text: string): boolean {
  const s = text.replace(/^'+/, '');
  if (/^[=@]/.test(s)) return true;
  if (/^[+-]/.test(s)) return !plainNumber(s);
  if (DASHED_PHONE.test(s)) return false;
  return /^\s*[\d.,$(]/.test(s) && MARKS.test(s) && !plainNumber(s);
}

// The one ' a spreadsheet hides, in front of text it would otherwise change.
export function guard(text: string): string {
  return needsQuote(text) ? `'${text}` : text;
}

// What paste does with a text cell: one ' taken off where guard put one.
export function unguard(kind: string, text: string): string {
  return TEXT_KINDS.has(kind) && text.startsWith("'") && needsQuote(text.slice(1)) ? text.slice(1) : text;
}

// Starts with a byte order mark, so a spreadsheet that opens the file reads the Korean in it as UTF-8. Excel is not
// tried yet, and the admin says so.
const BOM = '﻿';

function csvCell(text: string): string {
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

export type Exported =
  // The file, a piece at a time: all of it at once was 1.6 GB of memory for 60,000 articles (#172).
  | { ok: true; pieces: AsyncGenerator<string> }
  // `blank` is the id of the entry to fill in, when one entry with no name is what's in the way.
  | { ok: false; problem: string; from: TypeRecord; target: TypeRecord; blank?: string };

// `site` is this sallimmang's address, see ownAddress.
//
// A reference with no name to write would be lost in the file, so that's looked for first, while it can still be refused.
export function entriesAsCsv(store: Store, type: TypeRecord, site: string): Exported {
  const fields = type.fields.filter((field) => !field.hidden);
  for (const field of fields) {
    if (field.kind !== 'reference') continue;
    const target = store.getType(field.target!)!;
    const by = namedBy(target);
    const unnamed = store.pointedWithout(type.key, field.key, target.key, by?.key);
    if (unnamed === undefined) continue;
    const problem =
      by === undefined
        ? `"${type.label}" can't be written to a file yet: "${field.label}" points at ${target.label} entries, and ${target.label} has no text field to name them by. ` +
          `${type.label} can be downloaded once ${target.label} has one, filled in.`
        : `"${type.label}" can't be written to a file yet: "${field.label}" points at a ${target.label} entry with nothing in "${by.label}", so there's no name to write. ` +
          'Fill it in, then download again.';
    return { ok: false, problem, from: type, target, ...(by && { blank: unnamed }) };
  }
  return { ok: true, pieces: pieces(store, type.key, fields.map((field) => field.key), site) };
}

// What a reference is written as: the first text field of the type it points at, which is what paste looks for.
function namedBy(target: TypeRecord): FieldDef | undefined {
  return target.fields.find((field) => !field.hidden && field.kind === 'text');
}

// How much is read before the others get a turn: whichever comes first, so that neither many small entries nor a few huge
// ones hold everybody up.
const ROWS_AT_ONCE = 200;
const TEXT_AT_ONCE = 512 * 1024;

// People go on working while this runs, so an entry is as it is when its turn comes. The columns are the ones there were at
// the start; the type is read again each time, for a choice that's been added since. If a name goes missing halfway, it
// throws, and the browser says the download failed: better than a file with a hole in it that nobody was told about.
async function* pieces(store: Store, typeKey: string, columns: readonly string[], site: string): AsyncGenerator<string> {
  let after: number | undefined = 0;
  let piece = BOM + rowOf(fieldsOf(store, typeKey, columns).map((field) => field.label));
  while (after !== undefined) {
    const fields = fieldsOf(store, typeKey, columns);
    const entries: Entry[] = [];
    let size = 0;
    let last: number | undefined;
    for (const { entry, seq } of store.entriesByCreated(typeKey, after)) {
      entries.push(entry);
      last = seq;
      for (const { key } of fields) size += textIn(entry.data, key).length;
      if (entries.length >= ROWS_AT_ONCE || size >= TEXT_AT_ONCE) break;
    }
    const names = namesFor(store, fields, entries);
    for (const { data } of entries) piece += rowOf(fields.map((field) => cellOf(field, data, names.get(field.key), site)));
    if (piece !== '') yield piece;
    piece = '';
    after = last;
    // A stream that's read quickly would otherwise never let anybody else in.
    await new Promise((resolve) => setImmediate(resolve));
  }
}

function rowOf(cells: readonly string[]): string {
  return `${cells.map(csvCell).join(',')}\r\n`;
}

function fieldsOf(store: Store, typeKey: string, columns: readonly string[]): FieldDef[] {
  const { fields } = store.getType(typeKey)!;
  return columns.map((key) => fields.find((field) => field.key === key)!);
}

// The names of what these entries point at, by field and then by id.
function namesFor(store: Store, fields: readonly FieldDef[], entries: readonly Entry[]): Map<string, Map<string, string>> {
  return new Map(
    fields.flatMap((field): [string, Map<string, string>][] => {
      if (field.kind !== 'reference') return [];
      const by = namedBy(store.getType(field.target!)!);
      const ids = new Set(entries.map(({ data }) => textIn(data, field.key)).filter((id) => id !== ''));
      const targets = by && ids.size > 0 ? store.entriesWithIds([...ids]).values() : [];
      return [[field.key, new Map(Array.from(targets, ({ id, data }) => [id, textIn(data, by!.key)]))]];
    }),
  );
}

function cellOf(field: FieldDef, data: Data, names: ReadonlyMap<string, string> | undefined, site: string): string {
  const value = Object.hasOwn(data, field.key) ? data[field.key] : null;
  if (value === null || value === undefined) return '';
  switch (field.kind) {
    case 'text':
    case 'long_text':
    // With its marks, or pasting the file back would lose them.
    case 'rich_text':
      return guard(String(value));
    case 'picture': {
      const picture = pictureIn(data, field.key);
      return picture ? `${site}${pictureUrl(picture.id)}` : '';
    }
    case 'number':
    case 'date':
      return String(value);
    case 'date_time':
      return dayTimeShown(String(value));
    case 'yes_no':
      return value ? 'yes' : 'no';
    case 'choice': {
      // A removed choice is still written, by its label. Paste refuses it, since it's no longer one of the choices.
      const choice = field.choices?.find((c) => c.key === value);
      if (!choice) throw new Error(`entry holds choice "${String(value)}" that "${field.key}" never offered`);
      return guard(choice.label);
    }
    case 'reference': {
      const name = names?.get(String(value));
      if (!name) throw new Error(`"${field.key}" points at "${String(value)}", which has no name to write any more`);
      return guard(name);
    }
    default:
      throw new Error(`field "${field.key}" has a kind a file can't hold: "${field.kind}"`);
  }
}

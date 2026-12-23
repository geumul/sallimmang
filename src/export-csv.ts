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
import type { Data, FieldDef, Store, TypeRecord } from './store.ts';

// Kinds whose cells are text, so a quote goes on them and paste takes it off again.
const TEXT_KINDS = new Set(['text', 'long_text', 'choice', 'reference']);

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

// Why one cell can't be written: the reference points at something with no text field to name it by, or at an entry
// whose name is empty. Either way the file would lose the link.
type Unnamed = { unnamed: 'no-text' } | { unnamed: 'blank'; id: string };

export type Exported =
  | { ok: true; text: string }
  // `blank` is the id of the entry to fill in, when one entry with no name is what's in the way.
  | { ok: false; problem: string; from: TypeRecord; target: TypeRecord; blank?: string };

// What a reference's cells say: the name of the entry, by the first text field of the type it points at.
type Names = { target: TypeRecord; by: FieldDef | undefined; named: Map<string, string> };

// `site` is this sallimmang's address, see ownAddress.
export function entriesAsCsv(store: Store, type: TypeRecord, site: string): Exported {
  const fields = type.fields.filter((field) => !field.hidden);
  const names = new Map<string, Names>();
  for (const field of fields) {
    if (field.kind !== 'reference') continue;
    const target = store.getType(field.target!)!;
    const by = target.fields.find((f) => !f.hidden && f.kind === 'text');
    const named = new Map<string, string>();
    if (by) for (const entry of store.allEntries(target.key)) named.set(entry.id, textIn(entry.data, by.key));
    names.set(field.key, { target, by, named });
  }

  // Refused, not written with the cells empty: a reference with no name to write would be lost in the file.
  const unnamed = new Map<FieldDef, Unnamed>();
  const lines = [fields.map((field) => csvCell(field.label)).join(',')];
  for (const entry of store.allEntries(type.key)) {
    lines.push(
      fields
        .map((field) => {
          const cell = cellOf(field, entry.data, names.get(field.key), site);
          if (typeof cell !== 'string') {
            if (!unnamed.has(field)) unnamed.set(field, cell);
            return '';
          }
          return csvCell(cell);
        })
        .join(','),
    );
  }
  if (unnamed.size > 0) {
    const [field, why] = [...unnamed][0]!;
    const { target, by } = names.get(field.key)!;
    const problem =
      why.unnamed === 'no-text'
        ? `"${type.label}" can't be written to a file yet: "${field.label}" points at ${target.label} entries, and ${target.label} has no text field to name them by. ` +
          `${type.label} can be downloaded once ${target.label} has one, filled in.`
        : `"${type.label}" can't be written to a file yet: "${field.label}" points at a ${target.label} entry with nothing in "${by!.label}", so there's no name to write. ` +
          'Fill it in, then download again.';
    return { ok: false, problem, from: type, target, ...(why.unnamed === 'blank' && { blank: why.id }) };
  }
  return { ok: true, text: `${BOM}${lines.join('\r\n')}\r\n` };
}

// The cell of one field for one entry, or why a reference can't be named.
function cellOf(field: FieldDef, data: Data, names: Names | undefined, site: string): string | Unnamed {
  const value = Object.hasOwn(data, field.key) ? data[field.key] : null;
  if (value === null || value === undefined) return '';
  switch (field.kind) {
    case 'text':
    case 'long_text':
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
      if (!names?.by) return { unnamed: 'no-text' };
      const name = names.named.get(String(value));
      if (name === undefined) throw new Error(`entry points at "${String(value)}", which is not an entry of its type`);
      if (name === '') return { unnamed: 'blank', id: String(value) };
      return guard(name);
    }
    default:
      throw new Error(`field "${field.key}" has a kind a file can't hold: "${field.kind}"`);
  }
}

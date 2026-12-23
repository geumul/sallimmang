// The entries of one type as a csv file, in the shape paste reads back (#121): the field labels on top, one row an
// entry. A reference is written as the name of what it points at, the first text field of its type, which is what paste
// looks for. Nothing here is read back by paste except through the same rules, so the two are kept side by side.
//
// Text a spreadsheet would run as a formula gets one ' in front. Paste takes that one off again. Plain numbers and phone
// numbers with a sign are left alone. Text that really starts with '= gets a second '.

import { textIn } from './entry-name.ts';
import type { Data, FieldDef, Store, TypeRecord } from './store.ts';

// Kinds whose cells are text, so a formula guard goes on them and paste takes it off again.
const TEXT_KINDS = new Set(['text', 'long_text', 'choice', 'reference']);

// Text that a spreadsheet would run as a formula: a leading = or @; a sign that isn't a plain number or phone number,
// a sign with digits and phone punctuation only left alone. Any quote in front of one of those counts too, so that
// guard and unguard undo each other: "'=x" is written "''=x", and "'-5" is written "''-5".
const FORMULA = /^(?:'*[=@]|'+[+-]|[+-](?![\d\s().-]*$))/;

// The one ' a spreadsheet hides, in front of text that would otherwise run as a formula.
export function guard(text: string): string {
  return FORMULA.test(text) ? `'${text}` : text;
}

// What paste does with a text cell: one ' taken off in front of a run of quotes and a formula sign, the way guard put it.
export function unguard(kind: string, text: string): string {
  return TEXT_KINDS.has(kind) && /^'(?='*[=+\-@])/.test(text) ? text.slice(1) : text;
}

// Starts with a byte order mark, so a spreadsheet that opens the file reads the Korean in it as UTF-8. Excel is not
// tried yet, and the admin says so.
const BOM = '﻿';

function csvCell(text: string): string {
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

export type Exported = { ok: true; text: string } | { ok: false; problem: string };

// What a reference's cells say: the name of the entry, by the first text field of the type it points at.
type Names = { by: FieldDef | undefined; named: Map<string, string> };

export function entriesAsCsv(store: Store, type: TypeRecord): Exported {
  const fields = type.fields.filter((field) => !field.hidden);
  const names = new Map<string, Names>();
  for (const field of fields) {
    if (field.kind !== 'reference') continue;
    const target = store.getType(field.target!)!;
    const by = target.fields.find((f) => !f.hidden && f.kind === 'text');
    const named = new Map<string, string>();
    if (by) for (const entry of store.allEntries(target.key)) named.set(entry.id, textIn(entry.data, by.key));
    names.set(field.key, { by, named });
  }

  // Refused, not written with the cells empty: a reference with no name to write would be lost in the file.
  const unnamed = new Set<string>();
  const lines = [fields.map((field) => csvCell(field.label)).join(',')];
  for (const entry of store.allEntries(type.key)) {
    lines.push(
      fields
        .map((field) => {
          const cell = cellOf(field, entry.data, names.get(field.key));
          if (cell === undefined) {
            unnamed.add(field.label);
            return '';
          }
          return csvCell(cell);
        })
        .join(','),
    );
  }
  if (unnamed.size > 0) {
    const field = [...unnamed][0];
    return {
      ok: false,
      problem:
        `"${type.label}" can't be written to a file yet: "${field}" points at entries that have no text field to name them by. ` +
        'Add a text field to the type they point at, then download again.',
    };
  }
  return { ok: true, text: `${BOM}${lines.join('\r\n')}\r\n` };
}

// The cell of one field for one entry, or undefined when a reference can't be named.
function cellOf(field: FieldDef, data: Data, names: Names | undefined): string | undefined {
  const value = Object.hasOwn(data, field.key) ? data[field.key] : null;
  if (value === null || value === undefined) return '';
  switch (field.kind) {
    case 'text':
    case 'long_text':
      return guard(String(value));
    case 'number':
    case 'date':
      return String(value);
    case 'yes_no':
      return value ? 'yes' : 'no';
    case 'choice': {
      // A removed choice is still written, by its label. Paste refuses it, since it's no longer one of the choices.
      const choice = field.choices?.find((c) => c.key === value);
      if (!choice) throw new Error(`entry holds choice "${String(value)}" that "${field.key}" never offered`);
      return guard(choice.label);
    }
    case 'reference': {
      if (!names?.by) return undefined;
      const name = names.named.get(String(value));
      if (name === undefined) throw new Error(`entry points at "${String(value)}", which is not an entry of its type`);
      return guard(name);
    }
    default:
      throw new Error(`field "${field.key}" has a kind a file can't hold: "${field.kind}"`);
  }
}

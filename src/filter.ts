// Asking the API for some of a type's entries, ?data.course=soup&data.day.from=2026-12-24, in an order, ?sort=data.day.
// Agreed in issue #72.
// A filter that was ignored would hand a script every entry there is without a word, so anything that can't be meant is
// refused. What's refused today can be allowed later, not the other way round.

import { createHash } from 'node:crypto';
import { isRealDay } from './day-time.ts';
import type { FieldDef, Filter, Sort, TypeRecord } from './store.ts';
import { problemWith } from './validate.ts';

const PREFIX = 'data.';

type Refused = { ok: false; message: string };

export function isFilter(name: string): boolean {
  return name.startsWith(PREFIX);
}

// `query` is the whole query of the request; names that don't start with "data." are somebody else's.
export function filtersOf(type: TypeRecord, query: Record<string, unknown>): { ok: true; filters: Filter[] } | Refused {
  const filters: Filter[] = [];
  for (const [name, sent] of Object.entries(query)) {
    if (!isFilter(name)) continue;
    // No key has a dot in it, so what's after one can only be ours.
    const [, key, end] = /^(.*?)(?:\.(from|to))?$/s.exec(name.slice(PREFIX.length))!;
    const found = fieldNamed(type, key!, `?${name}=`);
    if (!found.ok) return found;
    const { field } = found;
    // A name that's repeated comes in as a list. Taking one of the two would ignore the other.
    if (typeof sent !== 'string') return { ok: false, message: `?${name}= is there more than once. Send it once.` };
    if (sent.trim() === '') return { ok: false, message: `?${name}= is empty. Give it a value, or leave it out to get every entry.` };
    if (end !== undefined && !ordered(field)) {
      return { ok: false, message: `?${name}= can't be used: only a number or a date has a from and a to, and ${field.label} is neither.` };
    }
    const read = valueOf(field, sent, end);
    if (!read.ok) return { ok: false, message: `?${name}= can't be used: ${read.message}` };
    filters.push({ key: field.key, is: end === 'from' || end === 'to' ? end : 'exactly', value: read.value });
  }
  return { ok: true, filters };
}

// ?sort=data.day, or -data.day for the other way round. Only numbers and dates: an order for text is one we could never
// change once a script pages by it.
export function sortOf(type: TypeRecord, sent: unknown): { ok: true; sort: Sort | undefined } | Refused {
  if (sent === undefined) return { ok: true, sort: undefined };
  const match = typeof sent === 'string' ? /^(-?)data\.(.+)$/s.exec(sent) : null;
  if (!match) return { ok: false, message: '?sort= takes one field after "data.", like ?sort=data.day, or ?sort=-data.day for the other way round.' };
  const found = fieldNamed(type, match[2]!, '?sort=');
  if (!found.ok) return found;
  if (!ordered(found.field)) {
    return { ok: false, message: `?sort= can't be used: entries can be sorted by a number or a date, and ${found.field.label} is neither.` };
  }
  return { ok: true, sort: { key: found.field.key, descending: match[1] === '-' } };
}

// The value a "next" carries, where the sorted page before ended. Empty is an entry with nothing in that field.
export function sortValueOf(type: TypeRecord, sort: Sort, text: string): string | number | null | undefined {
  if (text === '') return null;
  const read = valueOf(type.fields.find((field) => field.key === sort.key)!, text);
  return read.ok ? (read.value as string | number) : undefined;
}

// Which filters and sort a "next" belongs to. In any order and however a number was written, the same ones give the same mark.
export function markOf(filters: readonly Filter[], sort: Sort | undefined): string {
  const all = filters.map(({ key, is, value }) => JSON.stringify([key, is, value])).sort();
  return createHash('sha256').update(JSON.stringify([all, sort?.key, sort?.descending])).digest('hex').slice(0, 12);
}

function ordered(field: FieldDef): boolean {
  return field.kind === 'number' || field.kind === 'date' || field.kind === 'date_time';
}

type Read = { ok: true; value: Filter['value'] } | Refused;

// The text in a URL as the kind of value the field stores.
function valueOf(field: FieldDef, text: string, end?: string): Read {
  switch (field.kind) {
    case 'text':
      return { ok: true, value: text };
    case 'number':
      // As JSON writes one. Number() alone reads "0x10" as 16.
      return checked(field, /^-?(0|[1-9]\d*)(\.\d+)?([eE][+-]?\d+)?$/.test(text) ? Number(text) : text);
    case 'date':
      return checked(field, text);
    case 'date_time':
      // Both ends are included, so a bare day is all of it: compared as text, 2026-12-24 comes before anything that evening.
      if (isRealDay(text)) {
        if (end !== undefined) return { ok: true, value: `${text}T${end === 'from' ? '00:00' : '23:59'}` };
        return {
          ok: false,
          message: `${field.label} has a time too. For all of that day, use ?data.${field.key}.from=${text}&data.${field.key}.to=${text}.`,
        };
      }
      return checked(field, text);
    case 'yes_no':
      return checked(field, text === 'true' ? true : text === 'false' ? false : text);
    case 'choice':
      // A removed choice is an empty list, not an error: a website shouldn't fall over because somebody tidied up.
      if (field.choices?.some((choice) => choice.key === text)) return { ok: true, value: text };
      return checked(field, text);
    case 'reference':
      // An entry that was deleted can't be told from one that never was, so any id will do and may find nothing.
      if (/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(text)) return { ok: true, value: text };
      return { ok: false, message: `${field.label} has to be the id of an entry, as the API gives it, not ${JSON.stringify(text)}.` };
    case 'picture':
      return { ok: false, message: `${field.label} is a picture, and entries can't be looked up by that.` };
    case 'long_text':
      // Line breaks are stored as they arrived, so two texts that look the same may not be.
      return { ok: false, message: `${field.label} is long text, and entries can't be looked up by that.` };
    case 'rich_text':
      return { ok: false, message: `${field.label} is formatted text, and entries can't be looked up by that.` };
    default:
      throw new Error(`field "${field.key}" has a kind this version can't filter: "${field.kind}"`);
  }
}

// The validator decides what a value of this kind is, as it does for a save.
function checked(field: FieldDef, value: Filter['value']): Read {
  const message = problemWith(field, value, undefined);
  return message === undefined ? { ok: true, value } : { ok: false, message };
}

function fieldNamed(type: TypeRecord, key: string, where: string): { ok: true; field: FieldDef } | Refused {
  const field = type.fields.find((f) => f.key === key);
  if (field && !field.hidden) return { ok: true, field };
  if (field) {
    return { ok: false, message: `${where} can't be used: "${key}" was removed from this type. Leave it out, or bring the field back first.` };
  }
  const known = type.fields.filter((f) => !f.hidden).map((f) => f.key);
  const list = known.length > 0 ? `The fields are: ${known.join(', ')}.` : 'This type has no fields.';
  return { ok: false, message: `There is no field "${key}" for ${where}. Check the spelling. ${list}` };
}

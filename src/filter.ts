// Asking the API for some of a type's entries: ?data.course=soup. Agreed in issue #72.
// A filter that was ignored would hand a script every entry there is without a word, so anything that can't be meant is
// refused. What's refused today can be allowed later, not the other way round.

import { createHash } from 'node:crypto';
import type { FieldDef, TypeRecord } from './store.ts';
import { problemWith } from './validate.ts';

const PREFIX = 'data.';

export type Filter = { key: string; value: string | number | boolean };

export type Filters = { ok: true; filters: Filter[] } | { ok: false; message: string };

export function isFilter(name: string): boolean {
  return name.startsWith(PREFIX);
}

// `query` is the whole query of the request; names that don't start with "data." are somebody else's.
export function filtersOf(type: TypeRecord, query: Record<string, unknown>): Filters {
  const filters: Filter[] = [];
  for (const [name, sent] of Object.entries(query)) {
    if (!isFilter(name)) continue;
    const key = name.slice(PREFIX.length);
    const field = type.fields.find((f) => f.key === key);
    if (!field || field.hidden) return { ok: false, message: noField(type, key, field) };
    // A name that's repeated comes in as a list. Taking one of the two would ignore the other.
    if (typeof sent !== 'string') return { ok: false, message: `?${name}= is there more than once. Send it once.` };
    if (sent.trim() === '') return { ok: false, message: `?${name}= is empty. Give it a value, or leave it out to get every entry.` };
    const read = valueOf(field, sent);
    if (!read.ok) return { ok: false, message: `?${name}= can't be used: ${read.message}` };
    filters.push({ key, value: read.value });
  }
  return { ok: true, filters };
}

// Which filters a "next" belongs to. In any order and however a number was written, the same filters give the same mark.
export function markOf(filters: readonly Filter[]): string {
  const sorted = filters.map(({ key, value }) => [key, value] as const).sort(([a], [b]) => (a < b ? -1 : 1));
  return createHash('sha256').update(JSON.stringify(sorted)).digest('hex').slice(0, 12);
}

type Read = { ok: true; value: Filter['value'] } | { ok: false; message: string };

// The text in a URL as the kind of value the field stores.
function valueOf(field: FieldDef, text: string): Read {
  switch (field.kind) {
    case 'text':
      return { ok: true, value: text };
    case 'number':
      // As JSON writes one. Number() alone reads "0x10" as 16.
      return checked(field, /^-?(0|[1-9]\d*)(\.\d+)?([eE][+-]?\d+)?$/.test(text) ? Number(text) : text);
    case 'date':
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
    case 'long_text':
      // Line breaks are stored as they arrived, so two texts that look the same may not be.
      return { ok: false, message: `${field.label} is long text, and entries can't be looked up by that.` };
    default:
      throw new Error(`field "${field.key}" has a kind this version can't filter: "${field.kind}"`);
  }
}

// The validator decides what a value of this kind is, as it does for a save.
function checked(field: FieldDef, value: Filter['value']): Read {
  const message = problemWith(field, value, undefined);
  return message === undefined ? { ok: true, value } : { ok: false, message };
}

function noField(type: TypeRecord, key: string, removed: FieldDef | undefined): string {
  if (removed) return `?data.${key}= can't be used: "${key}" was removed from this type. Leave it out, or bring the field back first.`;
  const known = type.fields.filter((field) => !field.hidden).map((field) => field.key);
  return `There is no field "${key}" for ?data.${key}=. Check the spelling. ${known.length > 0 ? `The fields are: ${known.join(', ')}.` : 'This type has no fields.'}`;
}

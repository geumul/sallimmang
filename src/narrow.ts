// A list that's narrowed (#236): by what an entry points at, by a choice, or from one day to another. What's on is in the page's
// address, in the API's names (?data.writer=…&data.day.from=2026-12-01), so it can be kept and sent to somebody.
//
// Somebody can have an address from before something was deleted or removed, or one typed by hand. A part that can't be done is left
// out and said, and the rest still counts: this is for reading, not for a script (filter.ts), where a filter that's ignored would be dangerous.

import { isRealDay } from './day-time.ts';
import type { FieldDef, Filter, Store, TypeRecord } from './store.ts';

export type Narrowing = {
  // What to look for, and the field with days in it that the list is in order of.
  where: Filter[];
  by?: FieldDef;
  // By field key: the entry or the choice that's picked.
  picked: Map<string, string>;
  // As they were typed, also when that isn't a day.
  days?: Days;
  // What was asked for and isn't done, a sentence for each.
  left: string[];
  // Why there's nothing to show, and at which box.
  wrong?: { message: string; at: readonly ('from' | 'to')[] };
};

export type Days = { field: FieldDef; from: string; to: string };

const dated = ({ kind }: FieldDef): boolean => kind === 'date' || kind === 'date_time';
const pickable = ({ kind }: FieldDef): boolean => kind === 'reference' || kind === 'choice';

// The fields a list can be narrowed by, in the order of the type.
export function narrowable(type: TypeRecord): FieldDef[] {
  return type.fields.filter((field) => !field.hidden && (dated(field) || pickable(field)));
}

export function datedFields(type: TypeRecord): FieldDef[] {
  return narrowable(type).filter(dated);
}

// Or was meant to be, by something that's gone.
export function isNarrowed({ picked, days, left }: Narrowing): boolean {
  return picked.size > 0 || days !== undefined || left.length > 0;
}

export function narrowingIn(store: Store, type: TypeRecord, sent: URLSearchParams): Narrowing {
  const found: Narrowing = { where: [], picked: new Map(), left: [] };
  const typed = new Map<string, Days>();
  for (const [name, value] of sent) {
    const match = /^data\.([^.]+)(?:\.(from|to))?$/.exec(name);
    if (!match || value.trim() === '') continue;
    const [, key, end] = match;
    const field = narrowable(type).find((one) => one.key === key);
    if (field && end !== undefined && dated(field)) {
      const days = typed.get(field.key) ?? { field, from: '', to: '' };
      typed.set(field.key, { ...days, [end]: value.trim() });
    } else if (field && end === undefined && isThere(store, type, field, value)) {
      found.picked.set(field.key, value);
    } else {
      found.left.push(`${type.fields.find((one) => one.key === key)?.label ?? key!} isn't narrowed: what was picked isn't there any more.`);
    }
  }
  for (const [key, value] of found.picked) found.where.push({ key, is: 'exactly', value });
  // One field has days at a time: the list can only be in order of one.
  const [days, ...others] = typed.values();
  found.days = days;
  for (const { field } of others) found.left.push(`${field.label} isn't narrowed: a list has the days of one field at a time, and this one has ${days!.field.label}.`);
  if (found.days) readDays(found, found.days);
  return found;
}

function isThere(store: Store, type: TypeRecord, field: FieldDef, value: string): boolean {
  // No entry has a removed one.
  if (field.kind === 'choice') return field.choices?.some((choice) => choice.key === value && !choice.hidden) === true;
  if (field.kind !== 'reference') return false;
  // Something that isn't published can only be pointed at by what isn't either.
  return (store.getEntry(field.target!, value) ?? (type.publishing ? store.getNewEntry(field.target!, value) : undefined)) !== undefined;
}

function readDays(found: Narrowing, { field, from, to }: Days): void {
  const bad = (['from', 'to'] as const).filter((end) => ({ from, to })[end] !== '' && !isRealDay({ from, to }[end]));
  if (bad.length > 0) {
    const said = [...new Set(bad.map((end) => `"${{ from, to }[end]}"`))];
    found.wrong = {
      message: `${said.join(' and ')} ${said.length === 1 ? "isn't a day. Write it" : "aren't days. Write them"} year-month-day, like 2026-12-28.`,
      at: bad,
    };
  } else if (from !== '' && to !== '' && from > to) {
    found.wrong = { message: `From ${from} to ${to} has no days in it.`, at: ['from', 'to'] };
  } else {
    // Both days are in it, all of them.
    const [first, last] = field.kind === 'date_time' ? [`${from}T00:00`, `${to}T23:59`] : [from, to];
    if (from !== '') found.where.push({ key: field.key, is: 'from', value: first });
    if (to !== '') found.where.push({ key: field.key, is: 'to', value: last });
    found.by = field;
  }
}

// The address for some words and what's on, as names and values. Without what's left out.
export function addressOf(words: string, { picked, days }: Pick<Narrowing, 'picked' | 'days'>): URLSearchParams {
  return new URLSearchParams([
    ...(words === '' ? [] : [['q', words]]),
    ...[...picked].map(([key, value]) => [`data.${key}`, value]),
    ...(days ? (['from', 'to'] as const).flatMap((end) => (days[end] === '' ? [] : [[`data.${days.field.key}.${end}`, days[end]]])) : []),
  ]);
}

// What the form on the page sends, in the names of an address. It has one from and one to, and `of` says which field they're for.
export function askedIn(type: TypeRecord, sent: URLSearchParams): URLSearchParams {
  const picked = new Map<string, string>();
  for (const { key } of narrowable(type).filter(pickable)) {
    const value = sent.get(`f_${key}`)?.trim();
    if (value) picked.set(key, value);
  }
  const field = datedFields(type).find(({ key }) => key === sent.get('of'));
  const [from, to] = [sent.get('from')?.trim() ?? '', sent.get('to')?.trim() ?? ''];
  return addressOf(sent.get('q')?.trim() ?? '', { picked, days: field && (from !== '' || to !== '') ? { field, from, to } : undefined });
}

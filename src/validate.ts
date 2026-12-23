// The one validator. Every write goes through here, form or API, and the type rules run their
// "would every entry still pass" check through it too. No database: it takes values and returns values.

import { dayTimeFrom, isDayTime, isRealDay } from './day-time.ts';
import { richToKeep } from './rich-text.ts';
import type { Data, FieldDef } from './store.ts';

export const FIELD_KINDS = ['text', 'long_text', 'rich_text', 'number', 'yes_no', 'date', 'date_time', 'choice', 'reference', 'picture'] as const;

export type FieldKind = (typeof FIELD_KINDS)[number];

export type FieldError = { key: string; message: string };

// The most letters a "No two the same" value can have (#219).
export const UNIQUE_LETTERS = 200;

// What an entry holds in a picture field (rule 14). The bytes are kept apart, under `id`.
export type PictureRef = { id: string; description: string };

export function isPicture(value: unknown): value is PictureRef {
  if (typeof value !== 'object' || value === null) return false;
  const { id, description, ...more } = value as Record<string, unknown>;
  return typeof id === 'string' && id !== '' && typeof description === 'string' && Object.keys(more).length === 0;
}

// How the validator asks about the entry a reference names, without a database of its own: is there an entry of this
// type with this id, and what is the type called?
export type Lookup = (type: string, id: string) => { label: string; found: boolean };

export type Validation =
  // `data` is the whole entry to store: what was there, with what was sent on top.
  | { ok: true; data: Data }
  // `fields` is empty when the problem isn't about one field.
  | { ok: false; message: string; fields: FieldError[] };

// `sent` holds only the fields being changed; the rest keep their stored value, hidden ones included,
// and `null` clears one. `stored` is empty for a new entry.
//
// Every visible field of the result is checked, not only the sent ones. So to ask whether a saved entry
// would pass a changed field list: validateEntry(wouldBeFields, {}, entry.data).
//
// Nothing is converted, a form turns its text into numbers before calling this. The one exception is formatted text: what's
// kept is the one way to write it (rule 17), so `data` can have it spelled differently from what was sent.
export function validateEntry(fields: readonly FieldDef[], sent: unknown, stored: Data = {}, lookup?: Lookup): Validation {
  if (typeof sent !== 'object' || sent === null || Array.isArray(sent)) {
    return { ok: false, message: 'Not saved: send the fields as an object, like { "title": "Soup" }.', fields: [] };
  }

  const visible = fields.filter((field) => !field.hidden);
  // Maps, so a field keyed "constructor" or "__proto__" is an ordinary field.
  const byKey = new Map(fields.map((field) => [field.key, field]));
  const data = new Map(Object.entries(stored));
  const refused: FieldError[] = [];
  // Formatted text that can't be read, by key. Only what's sent is read: what's stored was read when it came.
  const unreadable = new Map<string, string>();

  for (const [key, value] of Object.entries(sent)) {
    if (value === undefined) continue;
    const field = byKey.get(key);
    if (!field) {
      refused.push({ key, message: unknownField(key, visible) });
    } else if (field.hidden) {
      refused.push({ key, message: `"${key}" was removed from this type. Stop sending it, or bring the field back first.` });
    } else if (field.kind === 'rich_text' && typeof value === 'string') {
      const read = richToKeep(value);
      data.set(key, read.ok ? read.text : value);
      if (!read.ok) unreadable.set(key, `${field.label}, line ${read.line}: ${read.problem}`);
    } else if (field.unique && typeof value === 'string' && !isBlank(value)) {
      // "No two the same" compares what's stored, so the ends go before it is (#219): `budget ` is `budget`.
      data.set(key, value.trim());
    } else {
      data.set(key, isBlank(value) ? null : value);
    }
  }

  const invalid: FieldError[] = [];
  for (const field of visible) {
    const message = unreadable.get(field.key) ?? problemWith(field, data.get(field.key) ?? null, lookup);
    if (message) invalid.push({ key: field.key, message });
  }

  const errors = [...invalid, ...refused];
  if (errors.length > 0) {
    const count = errors.length === 1 ? '1 field needs' : `${errors.length} fields need`;
    return { ok: false, message: `Not saved: ${count} fixing.`, fields: errors };
  }
  return { ok: true, data: Object.fromEntries(data) };
}

// One kind of empty: blank text is stored as null.
function isBlank(value: unknown): boolean {
  return typeof value === 'string' && value.trim() === '';
}

// What's wrong with one value, or undefined. Also what a filter in the API's address goes through (filter.ts).
export function problemWith(field: FieldDef, value: unknown, lookup: Lookup | undefined): string | undefined {
  if (value === null || isBlank(value)) {
    return field.required ? `${field.label} is required. Fill it in.` : undefined;
  }
  // A "No two the same" value is looked up whole, and only text up to this long has a row to look up (store.ts, field_item).
  // A half of a surrogate pair can't be looked up as what was stored, so it's refused rather than let in twice (#219).
  if (field.unique && typeof value === 'string' && !value.isWellFormed()) {
    return `${field.label} is "No two the same", and has a character that can't be read. Take it out, and type it again.`;
  }
  if (field.unique && typeof value === 'string' && [...value].length > UNIQUE_LETTERS) {
    return (
      `${field.label} is "No two the same", so it can be ${UNIQUE_LETTERS} letters at most. ` +
      `This one is ${[...value].length}. Make it shorter.`
    );
  }
  switch (field.kind) {
    case 'text':
    case 'long_text':
    // Whether it can be read is asked where it comes in: validateEntry, and a paste (paste.ts).
    case 'rich_text':
      return typeof value === 'string' ? undefined : `${field.label} has to be text. A script has to send it in quotes.`;
    case 'number':
      if (typeof value !== 'number' || !Number.isFinite(value)) {
        return `${field.label} has to be a number, like 12 or 2.5.`;
      }
      // JSON has already rounded a whole number this big, so storing it would store the wrong one.
      if (Number.isInteger(value) && !Number.isSafeInteger(value)) {
        return (
          `${field.label} is too big to keep exactly. The largest whole number, above or below zero, is 9007199254740991. ` +
          'Keep longer ones, like serial numbers, in a text field.'
        );
      }
      return undefined;
    case 'yes_no':
      // A script sends true or false. "yes", "Yes" and 1 are not answers here, so they are refused, not guessed at.
      return typeof value === 'boolean' ? undefined : `${field.label} has to be true or false, not ${JSON.stringify(value)}.`;
    case 'choice': {
      // An entry stores the key of a choice, never its label. Only a choice that is on the type now is an answer.
      const offered = (field.choices ?? []).filter((choice) => !choice.hidden);
      if (typeof value === 'string' && offered.some((choice) => choice.key === value)) return undefined;
      // A script sends the key, so the message names the keys. A label is shown next to its key only where it differs.
      const list = offered.map((choice) => (choice.label === choice.key ? `"${choice.key}"` : `"${choice.key}" (${choice.label})`));
      return `${field.label} has to be one of the choices: ${list.join(', ') || 'none yet'}. ${JSON.stringify(value)} isn't one of them.`;
    }
    case 'reference': {
      // Not being able to ask is a bug in the caller, and passing the value would store a pointer nobody checked.
      if (!lookup) throw new Error(`field "${field.key}" is a reference, and there is no way to look its entry up`);
      const { label, found } = lookup(field.target!, typeof value === 'string' ? value : '');
      if (typeof value !== 'string') return `${field.label} has to be the id of a "${label}" entry, in quotes.`;
      return found ? undefined : `${field.label} has to be a "${label}" entry, and there's none with the id "${value}". Check the id.`;
    }
    case 'picture':
      // Whether there is such a picture is for whoever has the database to ask (entries.ts).
      if (isPicture(value)) return undefined;
      // The form's: a description typed, and no file picked.
      if ((value as Partial<PictureRef>).id === '') {
        return `You described a picture for "${field.label}" but didn't pick one. Pick it, or empty the description.`;
      }
      return (
        `"${field.label}" is a picture, and a script can't upload one yet. Send it back as you read it, to keep it, ` +
        'change its "description", or send null to remove it. New pictures are added in the admin.'
      );
    case 'date':
      // Stored as the text the person or script wrote, so it is checked as a whole day, not as a point in time.
      return typeof value === 'string' && isRealDay(value)
        ? undefined
        : `${field.label} has to be a real date, written year-month-day like 2026-12-24, not ${JSON.stringify(value)}.`;
    case 'date_time':
      if (typeof value === 'string' && isDayTime(value)) return undefined;
      return (
        `${field.label} has to be a real day and time, written like 2026-12-24 19:00, not ${JSON.stringify(value)}.` +
        // Only when it can't be from the form, which has made what a person typed into this by now.
        (typeof value !== 'string' || /\dT\d/.test(value) || dayTimeFrom(value) !== value
          ? ' A script writes 2026-12-24T19:00, without seconds or a time zone.'
          : '')
      );
    default:
      throw new Error(`field "${field.key}" has a kind this version doesn't know: "${field.kind}"`);
  }
}

function unknownField(key: string, visible: readonly FieldDef[]): string {
  const known = visible.length > 0 ? `The fields are: ${visible.map((f) => f.key).join(', ')}.` : 'This type has no fields.';
  return `There is no field "${key}". Check the spelling. ${known}`;
}

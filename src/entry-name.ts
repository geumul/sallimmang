// What an entry is called: on the admin's pages, and in a refusal that names it.

import type { Data, Entry, TypeRecord } from './store.ts';

// What an entry has in a field, as text. hasOwn, because every object has a "constructor", and that's a fine key.
export function textIn(data: Data | undefined, key: string): string {
  const value = data && Object.hasOwn(data, key) ? data[key] : null;
  if (value === null || value === undefined) return '';
  return typeof value === 'string' ? value : String(value);
}

export function entryName(type: TypeRecord, entry: Entry): string {
  return namesIn(type, entry)[0] ?? 'Untitled entry';
}

// The text of every filled field that could name an entry, the best name first.
export function namesIn(type: TypeRecord, entry: Entry): string[] {
  // A yes or no is an answer, not a name: an entry called "false" would tell nobody anything. A reference is an id.
  const named = type.fields.filter((f) => !f.hidden && f.kind !== 'yes_no' && f.kind !== 'reference');
  // A choice is an answer too: it names the entry only when no other field has text, and then by its label.
  const ordered = [...named.filter((f) => f.kind !== 'choice'), ...named.filter((f) => f.kind === 'choice')];
  return ordered.flatMap((field) => {
    const stored = textIn(entry.data, field.key).trim();
    const text = field.kind === 'choice' ? (field.choices?.find((choice) => choice.key === stored)?.label ?? stored) : stored;
    if (text === '') return [];
    return [text.length > 80 ? `${text.slice(0, 80)}…` : text];
  });
}

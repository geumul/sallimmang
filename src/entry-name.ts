// What an entry is called: on the admin's pages, and in a refusal that names it.

import type { Data, Entry, TypeRecord } from './store.ts';

// What an entry has in a field, as text. hasOwn, because every object has a "constructor", and that's a fine key.
export function textIn(data: Data | undefined, key: string): string {
  const value = data && Object.hasOwn(data, key) ? data[key] : null;
  if (value === null || value === undefined) return '';
  return typeof value === 'string' ? value : String(value);
}

export function entryName(type: TypeRecord, entry: Entry): string {
  // A yes or no is an answer, not a name: an entry called "false" would tell nobody anything. A reference is an id.
  for (const field of type.fields.filter((f) => !f.hidden && f.kind !== 'yes_no' && f.kind !== 'reference')) {
    const text = textIn(entry.data, field.key).trim();
    if (text !== '') return text.length > 80 ? `${text.slice(0, 80)}…` : text;
  }
  return 'Untitled entry';
}

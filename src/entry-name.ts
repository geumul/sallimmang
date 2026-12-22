// What an entry is called: on the admin's pages, and in a refusal that names it.

import type { Data, Entry, Store, TypeRecord } from './store.ts';

// What an entry has in a field, as text. hasOwn, because every object has a "constructor", and that's a fine key.
export function textIn(data: Data | undefined, key: string): string {
  const value = data && Object.hasOwn(data, key) ? data[key] : null;
  if (value === null || value === undefined) return '';
  return typeof value === 'string' ? value : String(value);
}

export function entryName(store: Store, type: TypeRecord, entry: Entry): string {
  return namesOf(store, type, [entry])[0]![0] ?? 'Untitled entry';
}

// The name each gets in a list of links. Where two would read the same, each of those also gets its next filled field,
// as in a dropdown. If that matches too, it's left at that: nothing here tells them apart. `join` puts the two together.
export function listNames(
  store: Store,
  type: TypeRecord,
  entries: readonly Entry[],
  join = (name: string, next: string): string => `${name}, ${next}`,
): string[] {
  const names = namesOf(store, type, entries).map(([name = 'Untitled entry', next]) => ({ name, next }));
  const count = new Map<string, number>();
  for (const { name } of names) count.set(name, (count.get(name) ?? 0) + 1);
  return names.map(({ name, next }) => (count.get(name)! > 1 && next !== undefined ? join(name, next) : name));
}

// For each entry, what it could be called, the best name first. All of one type, so that what they point at is read in
// one go: a dropdown can have thousands.
//
// An entry with a reference filled in is called, in this order: its text, what it points at, its numbers and dates, its
// choices. "Ana – Blue" says more about a booking than its date does. Without one the fields go in their own order,
// choices last.
export function namesOf(store: Store, type: TypeRecord, entries: readonly Entry[]): string[][] {
  const references = type.fields.filter((f) => !f.hidden && f.kind === 'reference');
  const targets = references.length === 0 ? new Map<string, Entry>() : store.targetsOf(entries.map((entry) => entry.id));
  const types = new Map<string, TypeRecord>();
  const nameOfTarget = (id: string): string | undefined => {
    const target = targets.get(id);
    if (!target) return undefined;
    let targetType = types.get(target.type);
    if (!targetType) types.set(target.type, (targetType = store.getType(target.type)!));
    // Its own name only, never from what it points at in turn: one level, and no going round in circles.
    return ownNames(targetType, target)[0]?.text;
  };
  return entries.map((entry) => {
    const own = ownNames(type, entry);
    const filled = references.filter((field) => textIn(entry.data, field.key) !== '');
    if (filled.length === 0) return own.map((name) => name.text);
    // The first two that have a name. Not a comma between: a refusal puts commas between entries.
    const pointed = filled.flatMap((field) => nameOfTarget(textIn(entry.data, field.key)) ?? []).slice(0, 2);
    const ofKind = (test: (kind: string) => boolean): string[] => own.filter((name) => test(name.kind)).map((name) => name.text);
    const measured = (kind: string): boolean => kind === 'number' || kind === 'date';
    return [
      ...ofKind((kind) => !measured(kind) && kind !== 'choice'),
      ...(pointed.length === 0 ? [] : [pointed.join(' – ')]),
      ...ofKind(measured),
      ...ofKind((kind) => kind === 'choice'),
    ];
  });
}

// The text of every filled field of its own that could name an entry, in field order, choices last.
function ownNames(type: TypeRecord, entry: Entry): { kind: string; text: string }[] {
  // A yes or no is an answer, not a name: an entry called "false" would tell nobody anything. A reference is an id.
  const named = type.fields.filter((f) => !f.hidden && f.kind !== 'yes_no' && f.kind !== 'reference');
  // A choice is an answer too: it names the entry only when nothing else does, and then by its label.
  const ordered = [...named.filter((f) => f.kind !== 'choice'), ...named.filter((f) => f.kind === 'choice')];
  return ordered.flatMap((field) => {
    const stored = textIn(entry.data, field.key).trim();
    const text = field.kind === 'choice' ? (field.choices?.find((choice) => choice.key === stored)?.label ?? stored) : stored;
    if (text === '') return [];
    return [{ kind: field.kind, text: text.length > 80 ? `${text.slice(0, 80)}…` : text }];
  });
}

// Finding an entry in the admin's list by words somebody remembers from it (#109). An entry is found when every word is
// somewhere in what a person reads on it: text of any length, numbers and dates, a choice by its label, what a
// reference points at by its name, and a picture's description. Half a word counts, and capitals don't matter.
//
// Not a yes or no: that's an answer, and "no" is in half the words there are. Not a removed field either: nobody could
// see why the entry was found.

import { dayTimeShown } from './day-time.ts';
import { namesOf, textIn } from './entry-name.ts';
import type { Entry, EntryPage, FieldDef, Store, TypeRecord } from './store.ts';
import type { PictureRef } from './validate.ts';

// The box on the page stops here too.
export const SEARCH_LONGEST = 200;

// The words of a search as they were typed, each once. None means there's nothing to search for.
export function wordsOf(text: string): string[] {
  // People type "lemon tart" with the quotes, and onions, salt with the comma. Without what's around it a word is still in
  // every entry it was in before.
  const bare = (word: string) => word.replace(/^["'“”‘’(,;:.!?]+|["'“”‘’),;:.!?]+$/g, '');
  const words = text.slice(0, SEARCH_LONGEST).split(/\s+/).map(bare).filter((word) => word !== '');
  return [...new Map(words.map((word) => [folded(word), word])).values()];
}

// Korean can be stored as whole syllables or as their letters. They look the same, so they're found the same.
export function folded(text: string): string {
  return text.normalize('NFC').toLowerCase();
}

// How many entries are read at a time. What they point at is read along with them, and only that: a search that's done
// after twenty entries shouldn't read the hundred thousand people somebody could have booked.
const TOGETHER = 200;

// One page, newest saved first, like the list without a search. Reads entries only until the page is full, so a common
// word is quick; a word that's nowhere reads them all.
export function searchEntries(
  store: Store,
  type: TypeRecord,
  words: readonly string[],
  options: { limit: number; before?: number },
): EntryPage {
  const wanted = words.map(folded);
  const fields = type.fields.filter((field) => !field.hidden && field.kind !== 'yes_no');
  const entries: Entry[] = [];
  let last: number | undefined;
  for (const some of inGroups(store.entriesBySaved(type.key, options.before), TOGETHER)) {
    const names = fields.some((field) => field.kind === 'reference') ? pointedNames(store, some.map(({ entry }) => entry)) : new Map<string, string>();
    for (const { entry, seq } of some) {
      // A line break between two fields: no word has one in it, so none is found half in one field and half in the next.
      const text = folded(fields.map((field) => readAs(field, entry, names)).join('\n'));
      if (!wanted.every((word) => text.includes(word))) continue;
      // One more than fits: there is a next page, and it starts after the last one shown.
      if (entries.length === options.limit) return { entries, next: last! };
      entries.push(entry);
      last = seq;
    }
  }
  return { entries, next: null };
}

// What a person reads in a field.
function readAs(field: FieldDef, { data }: Entry, names: ReadonlyMap<string, string>): string {
  const stored = textIn(data, field.key);
  if (field.kind === 'choice') return field.choices?.find((choice) => choice.key === stored)?.label ?? '';
  if (field.kind === 'picture') return (data[field.key] as PictureRef | null | undefined)?.description ?? '';
  if (field.kind === 'reference') return names.get(stored) ?? '';
  return field.kind === 'date_time' ? dayTimeShown(stored) : stored;
}

// The name of everything these entries point at, by id.
function pointedNames(store: Store, entries: readonly Entry[]): Map<string, string> {
  const names = new Map<string, string>();
  const byType = Map.groupBy(store.targetsOf(entries.map((entry) => entry.id)).values(), (target) => target.type);
  for (const [key, targets] of byType) {
    namesOf(store, store.getType(key)!, targets, 'every').forEach(([name], i) => names.set(targets[i]!.id, name ?? ''));
  }
  return names;
}

function* inGroups<T>(all: Iterable<T>, size: number): Generator<T[]> {
  let group: T[] = [];
  for (const one of all) {
    group.push(one);
    if (group.length < size) continue;
    yield group;
    group = [];
  }
  if (group.length > 0) yield group;
}

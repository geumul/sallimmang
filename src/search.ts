// Finding an entry in the admin's list by words somebody remembers from it (#109). An entry is found when every word is
// somewhere in what a person reads on it: text of any length, numbers and dates, a choice by its label, and what a
// reference points at by its name. Half a word counts, and capitals don't matter.
//
// Not a yes or no: that's an answer, and "no" is in half the words there are. Not a removed field either: nobody could
// see why the entry was found.

import { namesOf, textIn } from './entry-name.ts';
import type { Entry, EntryPage, FieldDef, Store, TypeRecord } from './store.ts';

// The box on the page stops here too.
export const SEARCH_LONGEST = 200;

// The words of a search as they were typed, each once. None means there's nothing to search for.
export function wordsOf(text: string): string[] {
  const words = text.slice(0, SEARCH_LONGEST).split(/\s+/).filter((word) => word !== '');
  return [...new Map(words.map((word) => [folded(word), word])).values()];
}

// Korean can be stored as whole syllables or as their letters. They look the same, so they're found the same.
function folded(text: string): string {
  return text.normalize('NFC').toLowerCase();
}

// One page, newest saved first, like the list without a search. Reads entries only until the page is full, so a common
// word is quick; a word that's nowhere reads them all.
export function searchEntries(
  store: Store,
  type: TypeRecord,
  words: readonly string[],
  options: { limit: number; before?: number },
): EntryPage {
  const wanted = words.map(folded);
  const read = type.fields.filter((field) => !field.hidden && field.kind !== 'yes_no').map((field) => readerOf(store, field));
  const entries: Entry[] = [];
  let last: number | undefined;
  for (const { entry, seq } of store.entriesBySaved(type.key, options.before)) {
    // A line break between two fields: no word has one in it, so none is found half in one field and half in the next.
    const text = folded(read.map((of) => of(entry)).join('\n'));
    if (!wanted.every((word) => text.includes(word))) continue;
    // One more than fits: there is a next page, and it starts after the last one shown.
    if (entries.length === options.limit) return { entries, next: last! };
    entries.push(entry);
    last = seq;
  }
  return { entries, next: null };
}

function readerOf(store: Store, field: FieldDef): (entry: Entry) => string {
  if (field.kind === 'choice') {
    const labels = new Map((field.choices ?? []).map((choice) => [choice.key, choice.label]));
    return ({ data }) => labels.get(textIn(data, field.key)) ?? '';
  }
  if (field.kind === 'reference') {
    // Every name at once, as for a dropdown: one at a time would be a query for each entry.
    const target = store.getType(field.target!)!;
    const pointed = Array.from(store.allEntries(target.key));
    const names = namesOf(store, target, pointed, 'every');
    const byId = new Map(pointed.map(({ id }, i) => [id, names[i]![0] ?? '']));
    return ({ data }) => byId.get(textIn(data, field.key)) ?? '';
  }
  return ({ data }) => textIn(data, field.key);
}

// Finding an entry in the admin's list by words somebody remembers from it (#109). An entry is found when every word is
// somewhere in what a person reads on it: text of any length, numbers and dates, a choice by its label, what a
// reference points at by its name, and a picture's description. Half a word counts, and capitals don't matter.
//
// Not a yes or no: that's an answer, and "no" is in half the words there are. Not a removed field either: nobody could
// see why the entry was found.

import { dayTimeShown } from './day-time.ts';
import { namesOf, textIn } from './entry-name.ts';
import { wordsOfRich } from './rich-text.ts';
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

// How much is read before the others get a turn, whichever comes first: a word that's nowhere in 60,000 articles held
// everybody up for most of a second (#171). What they point at is read along with them, and only that: a search that's
// done after twenty entries shouldn't read the hundred thousand people somebody could have booked.
const ROWS_AT_ONCE = 200;
const TEXT_AT_ONCE = 512 * 1024;

type Found = { entry: Entry; seq: number };

// One page, newest saved first, like the list without a search. Reads entries only until the page is full, so a common
// word is quick; a word that's nowhere reads them all.
//
// People go on saving while it runs. What it comes to is right for when it's done: "No entry has it" must not be said
// about the one that was saved a moment ago. Undefined when `gone` says nobody is waiting for it any more.
export async function searchEntries(
  store: Store,
  type: TypeRecord,
  words: readonly string[],
  options: { limit: number; before?: number; gone?: () => boolean },
): Promise<EntryPage | undefined> {
  const { limit, gone } = options;
  const wanted = words.map(folded);
  const fields = type.fields.filter((field) => !field.hidden && field.kind !== 'yes_no');
  // More than fit: then there is a next page.
  const found: Found[] = [];
  let newest = 0;
  let before = options.before;
  for (;;) {
    const some = readSome(store, type.key, fields, before);
    if (some.length === 0) break;
    newest ||= some[0]!.seq;
    found.push(...matching(store, fields, wanted, some));
    if (found.length > limit) break;
    before = some.at(-1)!.seq;
    await new Promise((resolve) => setImmediate(resolve));
    if (gone?.()) return undefined;
  }

  // Nobody gets in between from here on. An entry saved meanwhile has moved to the top, which is the first page's.
  const since: Found[] = [];
  if (options.before === undefined) {
    for (const one of store.entriesBySaved(type.key)) {
      if (one.seq <= newest) break;
      since.push(...matching(store, fields, wanted, [one]));
    }
  }
  const all = [...since, ...found.filter(({ entry }) => store.getEntry(type.key, entry.id)?.version === entry.version)];
  const shown = all.slice(0, limit);
  const last = all.length > limit ? shown.at(-1) : found.length > limit ? found.at(-1) : undefined;
  return { entries: shown.map(({ entry }) => entry), next: last?.seq ?? null };
}

// The next few, going down from `before`. `fields` are the ones whose text is going to be read. Find uses it too.
export function readSome(store: Store, typeKey: string, fields: readonly FieldDef[], before: number | undefined): Found[] {
  const some: Found[] = [];
  let size = 0;
  for (const one of store.entriesBySaved(typeKey, before)) {
    some.push(one);
    for (const { key } of fields) size += textIn(one.entry.data, key).length;
    if (some.length >= ROWS_AT_ONCE || size >= TEXT_AT_ONCE) break;
  }
  return some;
}

function matching(store: Store, fields: readonly FieldDef[], wanted: readonly string[], some: readonly Found[]): Found[] {
  const names = fields.some((field) => field.kind === 'reference') ? pointedNames(store, some.map(({ entry }) => entry)) : new Map<string, string>();
  return some.filter(({ entry }) => {
    // A line break between two fields: no word has one in it, so none is found half in one field and half in the next.
    const text = folded(fields.map((field) => readAs(field, entry, names)).join('\n'));
    return wanted.every((word) => text.includes(word));
  });
}

// What a person reads in a field.
function readAs(field: FieldDef, { data }: Entry, names: ReadonlyMap<string, string>): string {
  const stored = textIn(data, field.key);
  if (field.kind === 'choice') return field.choices?.find((choice) => choice.key === stored)?.label ?? '';
  if (field.kind === 'picture') return (data[field.key] as PictureRef | null | undefined)?.description ?? '';
  if (field.kind === 'reference') return names.get(stored) ?? '';
  // The words, not the marks: "the very best" is in "the **very** best".
  if (field.kind === 'rich_text') return wordsOfRich(stored);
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

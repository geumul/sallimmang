// Finding the entry a reference should point at, by words in its name (#171). A type with more entries than a dropdown can
// hold gets a box and a Find button on the form instead.

import { namesOf, textIn } from './entry-name.ts';
import { folded, wordsOf } from './search.ts';
import type { Entry, Store, TypeRecord } from './store.ts';

// How many matches the form shows.
export const FOUND_SHOWN = 20;

export type Found = { entries: Entry[]; more: boolean };

// How much is read before everybody else gets a turn, whichever comes first.
const ROWS_AT_ONCE = 200;
const TEXT_AT_ONCE = 512 * 1024;

type Seen = { entry: Entry; seq: number };

// The entries whose name has every word in it, newest saved first. One whose name is exactly what was typed comes ahead of
// them however old it is: "Whitby" can't be narrowed down from "Whitby Library". That takes reading every name, so it
// reads a few hundred at a time and lets other requests in between. People go on saving meanwhile, so at the end it looks at
// what moved: what's offered is right for when it's handed over. No words is the newest entries.
export async function findByName(store: Store, type: TypeRecord, typed: string): Promise<Found> {
  const wanted = wordsOf(typed).map(folded);
  if (wanted.length === 0) {
    const page = store.listEntries(type.key, { limit: FOUND_SHOWN });
    return { entries: page.entries, more: page.next !== null };
  }
  const whole = folded(typed.trim());
  // An entry with words of its own is called by them, and what it points at needn't be read: that's most of the work.
  const own = { ...type, fields: type.fields.filter((field) => field.kind !== 'reference') };
  const texts = type.fields.filter((field) => !field.hidden && (field.kind === 'text' || field.kind === 'long_text'));
  const worded = (entry: Entry): boolean => texts.some((field) => textIn(entry.data, field.key).trim() !== '');
  // Which of these are meant, and whether by their whole name.
  const matching = (some: readonly Entry[]): { entry: Entry; exact: boolean }[] => {
    // The whole name, not the 80 letters of it that a list shows.
    const named = (as: TypeRecord, these: readonly Entry[]) => namesOf(store, as, these, 'every', Number.POSITIVE_INFINITY);
    const bare = some.filter((entry) => !worded(entry));
    const pointed = new Map(named(type, bare).map((names, i) => [bare[i]!, names[0]]));
    const said = named(own, some);
    return some.flatMap((entry, i) => {
      const name = folded((pointed.has(entry) ? pointed.get(entry) : said[i]![0]) ?? 'Untitled entry');
      return wanted.every((word) => name.includes(word)) ? [{ entry, exact: name === whole }] : [];
    });
  };

  // No more are kept than could be shown, and one to tell there are more: the exact ones, and the others.
  const exact: Entry[] = [];
  const others: Entry[] = [];
  let dropped = false;
  let newest = 0;
  let before: number | undefined;
  for (;;) {
    const some = readSome(store, type, before);
    if (some.length === 0) break;
    newest ||= some[0]!.seq;
    for (const match of matching(some.map(({ entry }) => entry))) {
      const kept = match.exact ? exact : others;
      if (kept.length <= FOUND_SHOWN) kept.push(match.entry);
      else dropped = true;
    }
    before = some.at(-1)!.seq;
    await new Promise<void>((resume) => setImmediate(resume));
  }

  // Nobody gets in between from here on. What was saved meanwhile has moved to the top, and what was deleted is gone.
  const moved: Entry[] = [];
  for (const { entry, seq } of store.entriesBySaved(type.key)) {
    if (seq <= newest) break;
    moved.push(entry);
  }
  const since = matching(moved);
  const still = (entry: Entry): boolean => store.getEntry(type.key, entry.id)?.version === entry.version;
  const all = [
    ...since.filter((match) => match.exact).map((match) => match.entry),
    ...exact.filter(still),
    ...since.filter((match) => !match.exact).map((match) => match.entry),
    ...others.filter(still),
  ];
  return { entries: all.slice(0, FOUND_SHOWN), more: dropped || all.length > FOUND_SHOWN };
}

function readSome(store: Store, type: TypeRecord, before: number | undefined): Seen[] {
  const some: Seen[] = [];
  let size = 0;
  for (const one of store.entriesBySaved(type.key, before)) {
    some.push(one);
    for (const { key } of type.fields) size += textIn(one.entry.data, key).length;
    if (some.length >= ROWS_AT_ONCE || size >= TEXT_AT_ONCE) break;
  }
  return some;
}

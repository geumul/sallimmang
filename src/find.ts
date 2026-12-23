// Finding the entry a reference should point at, by words in its name (#171). A type with more entries than a dropdown can
// hold gets a box and a Find button on the form instead.

import { namesOf, textIn } from './entry-name.ts';
import { folded, wordsOf } from './search.ts';
import type { Entry, Store, TypeRecord } from './store.ts';

// How many matches the form shows.
export const FOUND_SHOWN = 20;

export type Found = { entries: Entry[]; more: boolean };

// How many entries are read before everybody else gets a turn.
const TOGETHER = 200;

// The entries whose name has every word in it, newest saved first. One whose name is exactly what was typed comes ahead of
// them however old it is: "Whitby" can't be narrowed down from "Whitby Library". That takes reading every name, so it
// reads a few hundred at a time and lets other requests in between. No words is the newest entries.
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
  const exact: Entry[] = [];
  const others: Entry[] = [];
  let count = 0;
  let before: number | undefined;
  for (;;) {
    const page = store.listEntries(type.key, { limit: TOGETHER, before });
    // The whole name, not the 80 letters of it that a list shows.
    const named = (as: TypeRecord, some: Entry[]) => namesOf(store, as, some, 'every', Number.POSITIVE_INFINITY);
    const bare = page.entries.filter((entry) => !worded(entry));
    const pointed = new Map(named(type, bare).map((names, i) => [bare[i]!, names[0]]));
    const said = named(own, page.entries);
    page.entries.forEach((entry, i) => {
      const name = folded((pointed.has(entry) ? pointed.get(entry) : said[i]![0]) ?? 'Untitled entry');
      if (!wanted.every((word) => name.includes(word))) return;
      count += 1;
      if (name === whole) {
        if (exact.length < FOUND_SHOWN) exact.push(entry);
      } else if (others.length < FOUND_SHOWN) others.push(entry);
    });
    if (page.next === null) break;
    before = page.next;
    await new Promise<void>((resume) => setImmediate(resume));
  }
  const entries = [...exact, ...others].slice(0, FOUND_SHOWN);
  return { entries, more: count > entries.length };
}

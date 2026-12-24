// Finding the entry a reference should point at, by words in its name (#171). A type with more entries than a dropdown can
// hold gets a box and a Find button on the form instead.

import { namesOf, textIn } from './entry-name.ts';
import { folded, readSome, wordsOf } from './search.ts';
import type { Entry, Placed, Store, TypeRecord } from './store.ts';
import type { Asking, WordIndex } from './word-index.ts';

// How many matches the form shows.
export const FOUND_SHOWN = 20;

// Nearly all that the index gives have the words in their name.
const INDEXED_AT_ONCE = 50;
// Numbers are asked for many at once: each time of asking goes through all that came before.
const NUMBERS_AT_ONCE = 5000;

export type Found = { entries: Entry[]; more: boolean };
type Kept = { exact: Placed[]; others: Placed[] };

// The entries whose name has every word in it, newest saved first. One whose name is exactly what was typed comes ahead of
// them however old it is: "Whitby" can't be narrowed down from "Whitby Library". With an index that takes reading a page or
// so (#238). Without one, or when it can't say, it takes reading every name, a few hundred at a time with other requests in between.
//
// People go on saving meanwhile, so at the end it looks at what moved: what's offered is right for when it's handed over. No
// words is the newest entries. Undefined when `gone` says nobody is waiting for it any more.
export async function findByName(
  store: Store,
  type: TypeRecord,
  typed: string,
  gone?: () => boolean,
  // Also new ones that aren't published: for a form where one can be picked (#201).
  unpublished = false,
  index?: WordIndex,
): Promise<Found | undefined> {
  const wanted = wordsOf(typed).map(folded);
  if (wanted.length === 0) {
    const page = unpublished ? store.listWithNew(type.key, { limit: FOUND_SHOWN }) : store.listEntries(type.key, { limit: FOUND_SHOWN });
    return { entries: page.entries, more: page.next !== null };
  }
  const whole = folded(typed.trim());
  // An entry with words of its own is called by them, and what it points at needn't be read: that's most of the work.
  const own = { ...type, fields: type.fields.filter((field) => field.kind !== 'reference') };
  const texts = type.fields.filter((field) => !field.hidden && (field.kind === 'text' || field.kind === 'long_text' || field.kind === 'rich_text'));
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

  const newest = store.lastSave();
  // Reads what `next` gives, the last saved first, a few at a time and the others go in between. No more are kept than could be shown,
  // and one to tell there are more: the exact ones, and the others. It stops early once it has enough of `enough`.
  const read = async (next: (before: number) => Placed[] | undefined, enough?: keyof Kept): Promise<Kept | undefined> => {
    const kept: Kept = { exact: [], others: [] };
    for (let before = newest + 1; ; ) {
      const some = next(before);
      if (!some) return undefined;
      if (some.length === 0) return kept;
      const places = new Map(some.map((one) => [one.entry, one]));
      for (const { entry, exact } of matching(some.map((one) => one.entry))) {
        const list = kept[exact ? 'exact' : 'others'];
        if (list.length <= FOUND_SHOWN) list.push(places.get(entry)!);
      }
      if (enough && kept[enough].length > FOUND_SHOWN) return kept;
      before = some.at(-1)!.seq;
      await new Promise<void>((resume) => setImmediate(resume));
      if (gone?.()) return undefined;
    }
  };

  // The index knows who could be called this, so only those are read. It may stop knowing halfway.
  const asked = index?.named(type, wanted, typed);
  const readThese = (ask: Asking) => {
    let seqs: number[] = [];
    let below = newest + 1;
    return (): Placed[] | undefined => {
      for (;;) {
        if (seqs.length === 0) {
          const more = ask(below, NUMBERS_AT_ONCE);
          if (!more) return undefined;
          if (more.length === 0) return [];
          below = more.at(-1)!;
          seqs = more;
        }
        // They may all have been saved again since the index last looked, and there's still more below.
        const some = store.entriesAt(seqs.splice(0, INDEXED_AT_ONCE));
        if (some.length > 0) return some;
      }
    };
  };
  let lists: Kept[] = [];
  if (asked) {
    for (const [ask, enough] of [[asked.whole, 'exact'], [asked.some, 'others'], [asked.nameless]] as const) {
      const list = await read(readThese(ask), enough);
      if (!list) break;
      lists.push(list);
    }
  }
  if (gone?.()) return undefined;
  if (lists.length < 3) {
    const all = await read((before) => readSome(store, type.key, type.fields, before));
    if (!all) return undefined;
    lists = [all];
  }
  const newestOf = (which: keyof Kept): Entry[] => {
    const all = new Map(lists.flatMap((list) => list[which]).map((one) => [one.entry.id, one]));
    return [...all.values()].sort((a, b) => b.seq - a.seq).slice(0, FOUND_SHOWN + 1).map(({ entry }) => entry);
  };
  const [exact, others] = [newestOf('exact'), newestOf('others')];
  const dropped = exact.length > FOUND_SHOWN || others.length > FOUND_SHOWN;

  // Nobody gets in between from here on. What was saved meanwhile has moved to the top, and what was deleted is gone.
  const moved: Entry[] = [];
  for (const { entry, seq } of store.entriesBySaved(type.key)) {
    if (seq <= newest) break;
    moved.push(entry);
  }
  const since = matching(moved);
  const news = unpublished ? matching(store.newEntries(type.key).map((one) => one.entry)) : [];
  const still = (entry: Entry): boolean => store.getEntry(type.key, entry.id)?.version === entry.version;
  const all = [
    ...[...news, ...since].filter((match) => match.exact).map((match) => match.entry),
    ...exact.filter(still),
    ...[...news, ...since].filter((match) => !match.exact).map((match) => match.entry),
    ...others.filter(still),
  ];
  return { entries: all.slice(0, FOUND_SHOWN), more: dropped || all.length > FOUND_SHOWN };
}

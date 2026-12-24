// Finding an entry in the admin's list by words somebody remembers from it (#109). An entry is found when every word is
// somewhere in what a person reads on it: text of any length, numbers and dates, a choice by its label, what a
// reference points at by its name, and a picture's description. Half a word counts, and capitals don't matter. An English
// plural also finds the one, and the other way round (#236).
//
// Not a yes or no: that's an answer, and "no" is in half the words there are. Not a removed field either: nobody could
// see why the entry was found.

import { dayTimeShown } from './day-time.ts';
import { namesOf, textIn } from './entry-name.ts';
import { MARKS_BETWEEN, wordsOfRich } from './rich-text.ts';
import type { Entry, EntryPage, FieldDef, Store, TypeRecord } from './store.ts';
import type { PictureRef } from './validate.ts';
import type { WordIndex } from './word-index.ts';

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

// What else a word is called when there's one of it, or more: "storms" is also "storm", "stories" is "story", "story" is
// "stories". Worked out from the letters alone, so some come out as no word at all ("viru"), which finds nothing. Only
// English: anything with another letter in it is left as it is.
export function otherForms(word: string): string[] {
  if (!/^[a-z-]+$/.test(word)) return [];
  const forms = [
    /ies$/.test(word) && `${word.slice(0, -3)}y`,
    /(?:s|x|z|ch|sh|o)es$/.test(word) && word.slice(0, -2),
    /[^s]s$/.test(word) && word.slice(0, -1),
    /[^aeiou]y$/.test(word) && `${word.slice(0, -1)}ies`,
  ];
  // Two letters are in everything: "is" doesn't look for "i".
  return forms.filter((form): form is string => typeof form === 'string' && form.length >= 3);
}

// What an entry has to have for one word of a search. The word counts anywhere, half a word too. Another form of it counts
// only where a word ends, or "cats" would find every "catalogue".
function wantedFor(word: string): Wanted {
  const wanted = { could: couldHave(word), couldMarked: couldHaveMarked(word), isIn: (text: string) => text.includes(word) };
  // Nobody types a plural this long, and looking for one in a megabyte of one letter takes seconds.
  const forms = word.length <= 30 ? otherForms(word) : [];
  if (forms.length === 0) return wanted;
  const ending = (between: string, flags: string) =>
    new RegExp(`(?:${forms.map((form) => [...form].join(between)).join('|')})(?![\\p{L}\\p{M}])`, flags);
  // Where it ends is looked at before folding too: "cat" is in the middle of words that are in every article.
  const [plain, marked, folds] = [ending('', 'iu'), ending(MARKS_BETWEEN, 'iu'), ending('', 'u')];
  return {
    could: (text) => wanted.could(text) || plain.test(text),
    couldMarked: (text) => wanted.couldMarked(text) || marked.test(text),
    isIn: (text) => wanted.isIn(text) || folds.test(text),
  };
}

// Korean can be stored as whole syllables or as their letters. They look the same, so they're found the same.
export function folded(text: string): string {
  return text.normalize('NFC').toLowerCase();
}

// Folding every text there is takes longer than reading it, and nearly all of it is folded to find nothing. So a text is
// looked at as it is first, and only one that could have the word is folded and really searched (#210). This may say yes
// too often, never no.
//
// What a pattern can't see is a letter that's written another way and folds into one of the word's. A text with anything
// like that in it is folded. For English and Korean words there's little to look for, which is what makes it quick.
//
// `between` is a pattern of what may stand between two letters of a word in the text, for one that still has its marks in it.
export function couldHave(word: string, between = ''): (text: string) => boolean {
  // The start of it will do: a megabyte of one letter and a word of two hundred of them would take seconds.
  const letters = (word.match(/i\u0307|./gsu) ?? []).slice(0, 12);
  const pattern = letters.map((letter, i) => {
    // The one capital that folds to two letters. A pattern that ignores capitals doesn't know it.
    if (letter === 'i\u0307') return `(?:i${between}\u0307|\u0130)`;
    if ((letter === 'i' && i === letters.length - 1) || (letter === '\u0307' && i === 0)) return `[${letter}\u0130]`;
    return letter.replace(/[\\^$.*+?()[\]{}|/]/, '\\$&');
  });
  const seen = new RegExp(pattern.join(between), 'iu');
  // Two marks in Unicode that are a ; and a ` by another number.
  const otherwise = /^[^\u0080-\uffff;`]*$/.test(word) ? undefined : /^[\u0000-\u007f\uac00-\ud7a3]*$/.test(word) && !/[;`]/.test(word) ? JAMO : LOOSE;
  return (text) => seen.test(text) || otherwise?.test(text) === true;
}

// The same for formatted text as it's kept, with its marks still in it. Never for a plain field: there anybody can write eighty
// stars in a row, and looking past them takes seconds. Nor for a word with a mark of its own.
export function couldHaveMarked(word: string): (text: string) => boolean {
  return /[*[\]\\]/.test(word) ? () => true : couldHave(word, MARKS_BETWEEN);
}

// The pieces of a Korean syllable.
const JAMO = /[\u1100-\u11ff]/;

// Anything that isn't surely one whole letter by itself: an accent that joins the letter before it, or a letter with a
// second way to write it. Not in here: Latin, quotes and dashes, kana, Chinese characters and Korean syllables.
const LOOSE = /[^\u0000-\u02ff\u2010-\u2027\u3041-\u3096\u30a1-\u30fa\u4e00-\u9fff\uac00-\ud7a3]/;

// How much is read before the others get a turn, whichever comes first: a word that's nowhere in 60,000 articles held
// everybody up for most of a second (#171). What they point at is read along with them, and only that: a search that's
// done after twenty entries shouldn't read the hundred thousand people somebody could have booked.
const ROWS_AT_ONCE = 200;
const TEXT_AT_ONCE = 512 * 1024;
// Of the ones the index gives nearly all have the words, so a page's worth is read first. When they turn out not to, there's more
// at a time, and past so many it's quicker to read them all from there.
const INDEXED_AT_ONCE = 200;
const INDEXED_AT_MOST = 2000;

type Wanted = { could: (text: string) => boolean; couldMarked: (text: string) => boolean; isIn: (text: string) => boolean };
type Found = { entry: Entry; seq: number };

// One page, newest saved first, like the list without a search. Reads entries only until the page is full, so a common
// word is quick; a word that's nowhere reads them all. With an index it reads only those that could have the words, as long as
// the index can say.
//
// People go on saving while it runs. What it comes to is right for when it's done: "No entry has it" must not be said
// about the one that was saved a moment ago. Undefined when `gone` says nobody is waiting for it any more.
export async function searchEntries(
  store: Store,
  type: TypeRecord,
  words: readonly string[],
  options: { limit: number; before?: number; gone?: () => boolean; index?: WordIndex },
): Promise<EntryPage | undefined> {
  const { limit, gone } = options;
  const fields = type.fields.filter((field) => !field.hidden && field.kind !== 'yes_no');
  const wanted = words.map(folded).map(wantedFor);
  let asked = 0;
  let could = options.index?.could(type, words.map(folded));
  // More than fit: then there is a next page.
  const found: Found[] = [];
  const newest = store.lastSave();
  let before = options.before;
  for (;;) {
    const seqs: number[] | undefined = could?.(before ?? Number.MAX_SAFE_INTEGER, Math.min(asked + limit + 1, INDEXED_AT_ONCE));
    asked += seqs?.length ?? 0;
    // From here on it reads, down from where it is.
    if (!seqs || asked > INDEXED_AT_MOST) could = undefined;
    const some = seqs ? store.entriesAt(seqs) : readSome(store, type.key, fields, before);
    // The index's may all have been saved again since it last looked. They're at the top then, and there's more below.
    if ((seqs ?? some).length === 0) break;
    found.push(...matching(store, fields, wanted, some));
    if (found.length > limit) break;
    before = seqs ? seqs.at(-1)! : some.at(-1)!.seq;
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
  // New ones that aren't published go in by their numbers, as far down as this page has read (#201).
  const read = found.length > limit ? found.at(-1)!.seq : 0;
  const news = type.publishing
    ? matching(store, fields, wanted, store.newEntries(type.key).filter(({ seq }) => seq >= read && (options.before === undefined || seq < options.before)))
    : [];
  const all = [...since, ...found.filter(({ entry }) => store.getEntry(type.key, entry.id)?.version === entry.version), ...news];
  if (news.length > 0) all.sort((a, b) => b.seq - a.seq);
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

function matching(store: Store, fields: readonly FieldDef[], wanted: readonly Wanted[], some: readonly Found[]): Found[] {
  const names = fields.some((field) => field.kind === 'reference') ? pointedNames(store, fields, some.map(({ entry }) => entry)) : new Map<string, string>();
  const [formatted, plain] = [fields.filter((field) => field.kind === 'rich_text'), fields.filter((field) => field.kind !== 'rich_text')];
  return some.filter(({ entry }) => {
    // A line break between two fields: no word has one in it, so none is found half in one field and half in the next.
    const text = plain.map((field) => readAs(field, entry, names)).join('\n');
    // With its marks in it first: taking them out of every article is slower than looking past them.
    const marked = formatted.map((field) => textIn(entry.data, field.key)).join('\n');
    if (!wanted.every(({ could, couldMarked }) => could(text) || (marked !== '' && couldMarked(marked)))) return false;
    // The words, not the marks: "the very best" is in "the **very** best".
    const whole = folded(`${text}\n${wordsOfRich(marked)}`);
    return wanted.every(({ isIn }) => isIn(whole));
  });
}

// What a person reads in a field, for any kind but formatted text.
function readAs(field: FieldDef, { data }: Entry, names: ReadonlyMap<string, string>): string {
  const stored = textIn(data, field.key);
  if (field.kind === 'choice') return field.choices?.find((choice) => choice.key === stored)?.label ?? '';
  if (field.kind === 'picture') return (data[field.key] as PictureRef | null | undefined)?.description ?? '';
  if (field.kind === 'reference') return names.get(stored) ?? '';
  return field.kind === 'date_time' ? dayTimeShown(stored) : stored;
}

// The name of everything these entries point at, by id. A new one that isn't published has no rows that say what it
// points at, so that's read from its boxes.
function pointedNames(store: Store, fields: readonly FieldDef[], entries: readonly Entry[]): Map<string, string> {
  const names = new Map<string, string>();
  const targets = [...store.targetsOf(entries.map((entry) => entry.id)).values()];
  const unpublished = entries.filter((entry) => entry.version === 0);
  if (unpublished.length > 0) {
    const ids = unpublished.flatMap((entry) => fields.filter((field) => field.kind === 'reference').map((field) => textIn(entry.data, field.key)));
    targets.push(...store.entriesWithIds(ids).values());
  }
  const byType = Map.groupBy(targets, (target) => target.type);
  for (const [key, targets] of byType) {
    namesOf(store, store.getType(key)!, targets, 'every').forEach(([name], i) => names.set(targets[i]!.id, name ?? ''));
  }
  return names;
}

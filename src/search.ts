// Finding an entry in the admin's list by words somebody remembers from it (#109). An entry is found when every word is
// somewhere in what a person reads on it: text of any length, numbers and dates, a choice by its label, what a
// reference points at by its name, and a picture's description. Half a word counts, and capitals don't matter. An English
// plural also finds the one, and the other way round (#236).
//
// Not a yes or no: that's an answer, and "no" is in half the words there are. Not a removed field either: nobody could
// see why the entry was found.

import { dayTimeShown } from './day-time.ts';
import { namesOf, textFields, textIn, titleIn } from './entry-name.ts';
import { LOWERED, MARKS_BETWEEN, ORDINARY, RAISED, wordsOfRich } from './rich-text.ts';
import type { Data, Entry, EntryPage, FieldDef, Filter, Placed, Store, TypeRecord } from './store.ts';
import type { PictureRef } from './validate.ts';
import type { Asking, WordIndex } from './word-index.ts';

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

// Letters of writing that has no spaces between words.
export const NO_SPACES = ['Han', 'Hiragana', 'Katakana', 'Thai', 'Lao', 'Khmer', 'Myanmar'].map((script) => `\\p{sc=${script}}`).join('');
const IN_A_WORD = `[[\\p{L}\\p{M}\\p{N}]--[${NO_SPACES}]]`;

// Whether each of these words starts a word in a title (#272), folded both: "bert" does in "Storm Bert" and doesn't in "Gilberto". In
// writing without spaces nobody can tell where a word starts, so there anywhere will do. The other forms of a word count as they do above.
function startingIn(words: readonly string[]): (title: string) => boolean {
  const wanted = words.map((word) => {
    const forms = (word.length <= 30 ? otherForms(word) : []).map((form) => `${form}(?![\\p{L}\\p{M}])`);
    const start = new RegExp(`^${IN_A_WORD}`, 'v').test(word) ? `(?<!${IN_A_WORD})` : '';
    return new RegExp(`${start}(?:${[word.replace(/[\\^$.*+?()[\]{}|/]/g, '\\$&'), ...forms].join('|')})`, 'v');
  });
  return (title) => wanted.every((one) => one.test(title));
}

// Whether entries of this type can have a title for words to be in. Without one a search is in the order they were saved.
export function titlesFirst(type: TypeRecord): boolean {
  return textFields(type).length > 0;
}

// Korean can be stored as whole syllables or as their letters. They look the same, so they're found the same.
// A curly apostrophe is the straight one: a title pasted from a document and a desktop keyboard write "ferry’s" and "ferry's".
// And km² is km2, which is what a keyboard can write (#389).
export function folded(text: string): string {
  return text.normalize('NFC').toLowerCase().replace(OTHERWISE, (one) => ORDINARY[RAISED.indexOf(one)] ?? ORDINARY[LOWERED.indexOf(one)] ?? "'");
}
const OTHERWISE = new RegExp(`[\u2018\u2019${RAISED}${LOWERED}]`, 'g');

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
    // Folded to a straight one, so a text may have either.
    if (letter === "'") return "['\u2018\u2019]";
    const digit = ORDINARY.indexOf(letter);
    if (digit >= 0) return `[${letter}${RAISED[digit]}${LOWERED[digit]}]`;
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
// Numbers only, nothing is read for them. Asking the index goes through all that came before each time, so many at once.
const NUMBERS_AT_ONCE = 5000;
// Of the ones the index says are called something, nearly all are.
const NAMED_AT_ONCE = 50;
// The two halves of a list with words in it: those that have them in their title, and the rest.
const TITLED = '1';
const REST = '2';

type Wanted = { could: (text: string) => boolean; couldMarked: (text: string) => boolean; isIn: (text: string) => boolean };

// One page of the entries that have all the words and fit all of `where` (#236), newest saved first, or with `by` the lowest value
// in that field first. With words and no `by`, those with every word at the start of a word in their title come before the rest (#272): the
// first text they have. That's their name, except that a name can also be a day or what an entry points at, and most that have the words
// there would come first anyway.
// Either can be none. It reads entries only until the page is full, so a common word is quick; a word that's
// nowhere reads them all. With an index it reads only those that could have the words, as long as the index can say.
//
// On a type with publishing on, an entry is in it when what's published fits, or when it would with what's waiting on it. Then
// it's in its own place, or in order of a value that only waits, in that one's. What's shown is always the published one.
//
// People go on saving while it runs. What it comes to is right for when it's done: "No entry has it" must not be said
// about the one that was saved a moment ago. Undefined when `gone` says nobody is waiting for it any more.
//
// `where` takes only what `fitting…` in the store can: exactly a choice or a reference, and from and to a day. `by` is a field
// that has one of those.
export async function searchEntries(
  store: Store,
  type: TypeRecord,
  words: readonly string[],
  options: { limit: number; before?: number; at?: string; gone?: () => boolean; index?: WordIndex; where?: readonly Filter[]; by?: string },
): Promise<SearchPage | undefined> {
  const { limit, gone, where = [], by } = options;
  const fields = type.fields.filter((field) => !field.hidden && field.kind !== 'yes_no');
  const wanted = words.map(folded).map(wantedFor);
  const texts = textFields(type);
  const inTitle = by === undefined && words.length > 0 && titlesFirst(type) ? startingIn(words.map(folded)) : undefined;
  const titleOf = (entry: Entry) => texts.map((field) => titleIn(field, entry.data)).find((title) => title !== '') ?? '';
  // Those that fit, each with its place.
  const thatFit = (some: readonly Placed[]): Found[] => {
    const these = some.filter(({ entry }) => fits(entry.data, where));
    const fit = wanted.length === 0 ? these : matching(store, fields, wanted, these);
    return fit.map(({ entry, seq, created }) => {
      if (by !== undefined) return { entry, place: { at: textIn(entry.data, by), n: created } };
      return { entry, place: { at: inTitle ? (inTitle(folded(titleOf(entry))) ? TITLED : REST) : '', n: seq } };
    });
  };
  const at = inTitle && options.at !== TITLED ? REST : (options.at ?? '');
  const start: Place | undefined = options.before === undefined ? undefined : { at: by === undefined && !inTitle ? '' : at, n: options.before };

  const newest = store.lastSave();
  // Reads these until there are more than a page of those at `half`, no more of either than that, or 'gone' or 'unknown'. What's
  // before this page's start doesn't count.
  const read = async (turns: Iterable<Placed[] | undefined>, half?: string): Promise<Found[] | 'gone' | 'unknown'> => {
    const kept = new Map<string | undefined, Found[]>();
    for (const some of turns) {
      if (!some) return 'unknown';
      // What's saved since then is for later: it may be somewhere else by now, and the next page would start there.
      for (const one of thatFit(some.filter(({ seq }) => seq <= newest))) {
        if (start && inOrder(start, one.place) >= 0) continue;
        const which = inTitle && one.place.at;
        const list = kept.get(which) ?? [];
        if (list.length <= limit) kept.set(which, [...list, one]);
      }
      if ((kept.get(half)?.length ?? 0) > limit) break;
      await new Promise((resolve) => setImmediate(resolve));
      if (gone?.()) return 'gone';
    }
    return [...kept.values()].flat();
  };
  const turns = (from?: Place) => inTurn(store, type, fields, words.map(folded), { start: from, limit, index: options.index, where, by });

  let found: Found[] | undefined;
  if (inTitle && start?.at !== REST) {
    // The index knows which could have them in their title. Then the rest is only looked at if those don't fill the page.
    found = [];
    for (const ask of options.index?.titled(type, words.map(folded), where) ?? [() => undefined]) {
      const list = await read(untilNone(readAsked(store, ask, start?.n ?? newest + 1)), TITLED);
      if (list === 'gone') return undefined;
      found = list === 'unknown' ? undefined : [...found, ...list];
      if (!found) break;
    }
    if (found && found.filter(({ place }) => place.at === TITLED).length <= limit) {
      const rest = await read(turns(), REST);
      if (typeof rest === 'string') return undefined;
      found.push(...rest);
    }
  }
  // Going down through all that have the words finds both halves. The first one isn't complete until the end.
  if (!found) {
    const all = await read(turns(start?.at === TITLED ? undefined : start), inTitle && (start?.at ?? TITLED));
    if (typeof all === 'string') return undefined;
    found = all;
  }
  const inPlace = [...new Map(found.map((one) => [one.entry.id, one])).values()].sort((a, b) => inOrder(a.place, b.place));

  // Nobody gets in between from here on. An entry saved meanwhile may have moved up, or be one of these now.
  const since: Found[] = [];
  for (const one of store.entriesBySaved(type.key)) {
    if (one.seq <= newest) break;
    since.push(...thatFit([one]));
  }
  const still = inPlace.filter(({ entry }) => store.getEntry(type.key, entry.id)?.version === entry.version);
  // What isn't published goes in by its place, as far down as this page has read (#201).
  const unpublished = type.publishing ? waitingThatFit(store, type, thatFit) : [];
  const moved = new Set(unpublished.map(({ entry }) => entry.id));
  // More than fit: then there is a next page.
  const last = inPlace[limit]?.place;
  const here = ({ place }: Found) => (!start || inOrder(start, place) < 0) && (!last || inOrder(place, last) <= 0);
  const published = [...still, ...since].filter(({ entry }) => !moved.has(entry.id));
  const all = [...published, ...unpublished].filter(here).sort((a, b) => inOrder(a.place, b.place));
  const shown = all.slice(0, limit);
  const next = all.length > limit ? shown.at(-1)!.place : last;
  return {
    entries: shown.map(({ entry }) => entry),
    next: next?.n ?? null,
    at: next && (by !== undefined || inTitle) ? next.at : undefined,
    // With words in it, that would take reading them all.
    total: wanted.length > 0 || where.length === 0 ? undefined : store.countFitting(type.key, where) + unpublished.length,
  };
}

function* untilNone(next: () => Placed[] | undefined): Generator<Placed[] | undefined> {
  for (let some = next(); some?.length !== 0; some = next()) yield some;
}

// The entries of the numbers the index gives, a few at a time, going down from `below`. None is the end, undefined that it can't say.
export function readAsked(store: Store, ask: Asking, below: number): () => Placed[] | undefined {
  let seqs: number[] = [];
  return () => {
    for (;;) {
      if (seqs.length === 0) {
        const more = ask(below, NUMBERS_AT_ONCE);
        if (!more) return undefined;
        if (more.length === 0) return [];
        below = more.at(-1)!;
        seqs = more;
      }
      // They may all have been saved again since the index last looked, and there's still more below.
      const some = store.entriesAt(seqs.splice(0, NAMED_AT_ONCE));
      if (some.length > 0) return some;
    }
  };
}

// `next` and `at` are the `before` and `at` of the page after this one. `total` is how many fit, on every page together.
export type SearchPage = EntryPage & { at?: string; total?: number };

// Where an entry is in the list: by its last save, or by a value and then by when it was made.
type Place = { at: string; n: number };
type Found = { entry: Entry; place: Place };
const inOrder = (a: Place, b: Place): number => (a.at === b.at ? b.n - a.n : a.at < b.at ? -1 : 1);

// Whether an entry with this in it is one that `where` asks for. The store says the same from its own rows.
export function fits(data: Data, where: readonly Filter[]): boolean {
  return where.every(({ key, is, value }) => {
    const has = textIn(data, key);
    return is === 'exactly' ? has === value : has !== '' && (is === 'from' ? has >= String(value) : has <= String(value));
  });
}

// What's waiting that fits, where nothing published does or only further down: new entries, and what others would be. It's the published
// one that's shown, in the place of what waits.
function waitingThatFit(store: Store, type: TypeRecord, thatFit: (some: readonly Placed[]) => Found[]): Found[] {
  const changed = store.waitingOnEntries(type.key).flatMap(({ over, data }) => {
    // Version 0, like a new one: the table of what points where doesn't have what it points at.
    const [then] = thatFit([{ ...over, entry: { ...over.entry, version: 0, data: { ...over.entry.data, ...data } } }]);
    const [now] = then ? thatFit([over]) : [];
    // In order of a day it stays at the one that's published, also when it moves to an earlier one.
    return then && (!now || (now.place.n === then.place.n && now.place.at === REST && then.place.at === TITLED)) ? [{ entry: over.entry, place: then.place }] : [];
  });
  return [...thatFit(store.newEntries(type.key)), ...changed];
}

// How many entries fit `where` and aren't in a list in order of `by`, because they have nothing in it: neither what's published
// that fits, nor what it would be with what's waiting.
export function countWithout(store: Store, type: TypeRecord, by: string, where: readonly Filter[]): number {
  const published = where.length === 0 ? store.countEntries(type.key) : store.countFitting(type.key, where);
  const count = published - store.countFitting(type.key, [...where, { key: by, is: 'from', value: '' }]);
  if (!type.publishing) return count;
  const without = (...either: Data[]): number => {
    const these = either.filter((data) => fits(data, where));
    return these.length > 0 && these.every((data) => textIn(data, by) === '') ? 1 : 0;
  };
  const news = store.newEntries(type.key).map(({ entry }) => without(entry.data));
  // The published one is counted already.
  const changed = store.waitingOnEntries(type.key).map(({ over: { entry }, data }) => without(entry.data, { ...entry.data, ...data }) - without(entry.data));
  return [...news, ...changed].reduce((sum, one) => sum + one, count);
}

// The entries that could be on the page, in its order, a few at a time. Whoever asks for the next few lets the others go first.
function* inTurn(
  store: Store,
  type: TypeRecord,
  fields: readonly FieldDef[],
  words: readonly string[],
  { start, limit, index, where, by }: { start?: Place; limit: number; index?: WordIndex; where: readonly Filter[]; by?: string },
): Generator<Placed[]> {
  let could = words.length === 0 ? undefined : index?.could(type, words, where);
  const atOnce = words.length === 0 ? limit + 1 : ROWS_AT_ONCE;
  if (by !== undefined) {
    // The index knows no days. When it knows of few entries only those are read, and of many the page is soon full.
    const few = could?.(Number.MAX_SAFE_INTEGER, INDEXED_AT_MOST + 1);
    const made = few && few.length <= INDEXED_AT_MOST ? new Set(store.madeAt(few)) : undefined;
    if (made?.size === 0) return;
    for (let after = start; ; ) {
      const some = store.fittingByItem(type.key, by, where, after, made ? NUMBERS_AT_ONCE : atOnce);
      if (some.length === 0) return;
      after = { at: some.at(-1)!.at, n: some.at(-1)!.created };
      const these = some.map(({ created }) => created).filter((created) => !made || made.has(created));
      if (these.length === 0) yield [];
      for (let i = 0; i < these.length; i += atOnce) {
        const read = new Map(store.entriesMadeAt(these.slice(i, i + atOnce)).map((one) => [one.created, one]));
        yield these.slice(i, i + atOnce).flatMap((created) => read.get(created) ?? []);
      }
    }
  }
  let before = start?.n;
  for (let asked = 0; ; ) {
    let seqs = could?.(before ?? Number.MAX_SAFE_INTEGER, Math.min(asked + limit + 1, INDEXED_AT_ONCE));
    asked += seqs?.length ?? 0;
    // From here on it reads, down from where it is.
    if (!seqs || asked > INDEXED_AT_MOST) could = undefined;
    if (!seqs && where.length > 0) seqs = store.fittingBySaved(type.key, where, before ?? Number.MAX_SAFE_INTEGER, atOnce);
    // They may all have been saved again since the index last looked. They're at the top then, and there's more below.
    const some = seqs ? store.entriesAt(seqs) : readSome(store, type.key, fields, before);
    if ((seqs ?? some).length === 0) return;
    before = seqs ? seqs.at(-1)! : some.at(-1)!.seq;
    yield some;
  }
}

// The next few, going down from `before`. `fields` are the ones whose text is going to be read. Find uses it too.
export function readSome(store: Store, typeKey: string, fields: readonly FieldDef[], before: number | undefined): Placed[] {
  const some: Placed[] = [];
  let size = 0;
  for (const one of store.entriesBySaved(typeKey, before)) {
    some.push(one);
    for (const { key } of fields) size += textIn(one.entry.data, key).length;
    if (some.length >= ROWS_AT_ONCE || size >= TEXT_AT_ONCE) break;
  }
  return some;
}

// Whether a word of a search is in this one field.
export function hasWord(store: Store, field: FieldDef, entry: Entry, word: string): boolean {
  if (field.kind === 'yes_no') return false;
  return matching(store, [field], [wantedFor(folded(word))], [{ entry, seq: 0, created: 0 }]).length > 0;
}

function matching(store: Store, fields: readonly FieldDef[], wanted: readonly Wanted[], some: readonly Placed[]): Placed[] {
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

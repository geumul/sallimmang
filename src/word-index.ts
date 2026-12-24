// The words of every entry, so that a search asks for them and doesn't read every article (#236). It says which entries could
// have what's looked for. search.ts still reads those before it shows them, so this may say one too many and never one too few.
//
// It's filled in the background after a start and kept up in the background after every save. Whenever it isn't up to date, or
// anything at all goes wrong with it, `could` says so and the search reads everything, as it does without an index. Nobody's
// save ever waits for it.
//
// Not in here: the name of what an entry points at, and the label of a choice, because a new name would change the words of
// entries nobody saved. An entry has the id and the key, and a search looks up whose name or label it is first.

import { createHash } from 'node:crypto';
import { dayTimeShown } from './day-time.ts';
import { namingFields, textIn } from './entry-name.ts';
import { wordsOfRich } from './rich-text.ts';
import { folded, NO_SPACES, otherForms } from './search.ts';
import type { Entry, FieldDef, Filter, Store, TypeRecord } from './store.ts';
import { StoreWords, type Way } from './store-words.ts';
import type { PictureRef } from './validate.ts';

// What a word is, in a text and in what's looked for: a run of letters and numbers. Everything else is between words. What's
// looked for is cut up the same way, so each piece of it is in one word of any text that has it.
//
// Writing without spaces has no words to see, and a whole sentence as one would make every sentence a new word. So there each letter
// is one: 東京 asks for 東 and for 京, and search.ts sees if they're next to each other.
const WORD = new RegExp(`[[\\p{L}\\p{M}\\p{N}]--[${NO_SPACES}]]+|[${NO_SPACES}]`, 'gv');
const piecesOf = (text: string): string[] => text.match(WORD) ?? [];

// Some things that aren't words but are looked up the same way. They start with a letter that's in no word.
// A key can have a _ in it, which the index would split at.
const keyed = (key: string) => key.replaceAll('_', '\ue001');
const typeMark = (type: string) => `\ue000t${keyed(type)}`;
const choiceMark = (field: string, choice: string) => `\ue000c${keyed(field)}\ue000${keyed(choice)}`;
// On an entry with something longer than a word gets, like a picture pasted as text. That isn't kept, so such an entry could have anything.
const LONG_MARK = '\ue000l';
// What an entry may be called by (#238): the words of each of its short fields once more, a whole one of them, and which text fields
// are filled.
const nameMark = (field: string, word: string) => `\ue000n${keyed(field)}\ue000${word}`;
const LONG_NAME_MARK = '\ue000m';
const wholeMark = (name: string) => `\ue000e${createHash('sha256').update(folded(name.trim())).digest('hex').slice(0, 16)}`;
const filledMark = (field: string) => `\ue000f${keyed(field)}`;
const pointsMark = (id: string) => `\ue000r${id.replaceAll('-', '')}`;

const LONGEST_WORD = 60;
// All the different words are in memory. 60,000 long articles in English have 170,000. This many take 100 MB or so, and with
// more it does without an index.
const MOST_KNOWN = 1_000_000;

const ROWS_AT_ONCE = 20;
const TICK_MS = 1000;
// After something went wrong with it. On a full disk it would only fill that again.
const RETRY_MS = 60_000;
// Past this many different words to ask for, or things with a fitting name, that part of a search isn't asked for: nearly every
// entry has it. If nothing else is left of it, reading is quicker, it finds its page soon.
const MOST_WORDS = 1000;
const MOST_NAMES = 1000;

// Numbers going down from `before`. Undefined when it can't say any more.
export type Asking = (before: number, limit: number) => number[] | undefined;

export class WordIndex {
  readonly #store: Store;
  #words: StoreWords | undefined;
  // Everything from this number up is in it. 0 is all of it.
  #low = 0;
  // Every word there has been, between line breaks: half a word is looked for in this.
  #all = '\n';
  #known = new Set<string>();
  // The same of names alone. Half a word is in too many of the words there are in articles, and in few names.
  #allNamed = '\n';
  #knownNamed = new Set<string>();
  #timer: NodeJS.Timeout | undefined;
  #stopped = false;

  readonly #most: number;

  constructor(store: Store, most = MOST_KNOWN) {
    this.#store = store;
    this.#most = most;
    store.watchSaves();
    this.#again();
  }

  // Fills it and keeps it up, until `stop`. It rests as long as it worked, so the others get at least half of the time.
  start(): void {
    const step = () => {
      if (this.#stopped) return;
      const began = performance.now();
      const more = this.work();
      const took = performance.now() - began;
      this.#timer = setTimeout(step, more ? took : this.#words ? TICK_MS : RETRY_MS).unref();
    };
    step();
  }

  stop(): void {
    this.#stopped = true;
    clearTimeout(this.#timer);
    this.#drop();
    this.#store.unwatchSaves();
  }

  // One small piece of what's to be done. Says whether there's more.
  work(): boolean {
    if (this.#stopped) return false;
    try {
      if (this.#known.size + this.#knownNamed.size > this.#most) {
        this.stop();
        this.#forget();
        return false;
      }
      if (!this.#words) this.#again();
      if (this.#keepUp()) return true;
      if (this.#low === 0) return false;
      const some = this.#store.entriesBelow(this.#low, ROWS_AT_ONCE);
      this.#words!.change([], some.map((one) => this.#asWords(one)));
      this.#low = some.length < ROWS_AT_ONCE ? 0 : some.at(-1)!.seq;
      return true;
    } catch {
      // A full disk, most likely. Searches read everything until it works again.
      this.#drop();
      return false;
    }
  }

  // The numbers of the entries of a type that could have all these words, folded already, the last saved first. Undefined when
  // it can't say.
  // A choice or a reference in `where` has to be in it too. The days in it aren't in here.
  could(type: TypeRecord, words: readonly string[], where: readonly Filter[] = []): Asking | undefined {
    try {
      if (!this.#ready()) return undefined;
      const every = this.#everyWord(type, words);
      return every.length === 0 ? undefined : this.#asking([...this.#ofThese(type, where), ...every]);
    } catch {
      this.#drop();
      return undefined;
    }
  }

  // Of those, the ones that could have every word where a word of their name starts (#272). `nameless` don't have the field that would
  // name them, so those could be called anything. Undefined also for a type that's called by something long, or has no text.
  called(type: TypeRecord, words: readonly string[], where: readonly Filter[] = []): { some: Asking; nameless: Asking } | undefined {
    try {
      const by = namingFields(type);
      if (!by || !this.#ready()) return undefined;
      const these = this.#ofThese(type, where);
      const starting = words.flatMap((word) =>
        this.#nameHas(by.all, [word, ...(word.length <= 30 ? otherForms(word) : [])].map((one) => {
          const pieces = piecesOf(one);
          // A word that has more after it is all of a word there too.
          return pieces.map((piece, i) => (i < pieces.length - 1 ? (this.#knownNamed.has(piece) ? [piece] : []) : this.#startingWith(piece)));
        })),
      );
      return {
        some: this.#asking([...these, [[[filledMark(by.text.key)]]], ...starting]),
        nameless: this.#asking([...these, ...this.#everyWord(type, words)], filledMark(by.text.key)),
      };
    } catch {
      this.#drop();
      return undefined;
    }
  }

  #everyWord(type: TypeRecord, words: readonly string[]): Way[][] {
    return words.map((word) => this.#waysTo(type, word, 0)).filter((ways) => ways !== 'any');
  }

  #ofThese(type: TypeRecord, where: readonly Filter[]): Way[][] {
    const marks = where.filter(({ is }) => is === 'exactly').map(({ key, value }) => {
      const choice = type.fields.find((field) => field.key === key)!.kind === 'choice';
      return choice ? choiceMark(key, String(value)) : pointsMark(String(value));
    });
    return [typeMark(type.key), ...marks].map((mark) => [[[mark]]]);
  }

  // One word of what's looked for, in one of these fields: any of `ways`, and each is the words there are for its pieces. None when
  // nearly every name could have it, and then it's not asked for.
  #nameHas(fields: readonly FieldDef[], ways: readonly string[][][]): Way[][] {
    const asked = ways.map((parts) => parts.filter((some) => some.length <= MOST_WORDS));
    if (asked.some((parts) => parts.length === 0)) return [];
    const there = asked.filter((parts) => parts.every((some) => some.length > 0));
    return [[
      ...there.flatMap((parts) => fields.map(({ key }) => parts.map((some) => some.map((word) => nameMark(key, word))))),
      [[LONG_NAME_MARK]],
    ]];
  }

  // The same for finding one by its name (find.ts), and `name` is all that was typed. `whole` could be called exactly that and `some`
  // could have the words in their name. `nameless` don't have the field that would name them, so those could be called anything.
  // Undefined also for a type that's called by something long.
  named(type: TypeRecord, words: readonly string[], name: string): { whole: Asking; some: Asking; nameless: Asking } | undefined {
    try {
      const by = namingFields(type);
      if (!by || !this.#ready()) return undefined;
      const filled = [[[typeMark(type.key)]], [[filledMark(by.text.key)]]].map((way) => [way]);
      const every = words.flatMap((word) => this.#nameHas(by.all, [piecesOf(word).map((piece) => this.#with(piece, false, this.#allNamed))]));
      return {
        whole: this.#asking([...filled, [[[wholeMark(name)]]]]),
        some: this.#asking([...filled, ...every]),
        nameless: this.#asking([[[[typeMark(type.key)]]]], filledMark(by.text.key)),
      };
    } catch {
      this.#drop();
      return undefined;
    }
  }

  // What was saved a moment ago is put in first. If that's a lot, it's for the background.
  #ready(): boolean {
    for (let tries = 0; this.#words && this.#keepUp(); tries++) if (tries === 3) return false;
    return this.#words !== undefined && this.#low === 0;
  }

  #asking(every: readonly (readonly Way[])[], lacking?: string): Asking {
    return (before, limit) => {
      try {
        // Closed or emptied while the search was letting others go first.
        return this.#words && this.#low === 0 ? this.#words.find(every, before, limit, lacking) : undefined;
      } catch {
        this.#drop();
        return undefined;
      }
    };
  }

  #drop(): void {
    try {
      this.#words?.close();
    } catch {}
    this.#words = undefined;
  }

  #again(): void {
    this.#drop();
    this.#store.savesSeen();
    this.#words = new StoreWords();
    this.#low = Number.MAX_SAFE_INTEGER;
    this.#forget();
  }

  #forget(): void {
    this.#all = this.#allNamed = '\n';
    this.#known = new Set();
    this.#knownNamed = new Set();
  }

  // Puts in what was saved, and takes out what's gone. Says whether there's more to do.
  #keepUp(): boolean {
    const saves = this.#store.savesSince(ROWS_AT_ONCE);
    // Somebody else wrote in the file, and we don't know what.
    if (saves === 'unknown') {
      this.#again();
      return true;
    }
    if (saves.length === 0) return false;
    // What it hasn't got to yet is read as it is by then.
    const ours = saves.filter((seq) => seq >= this.#low);
    this.#words!.change(ours, this.#store.entriesAt(ours).map((one) => this.#asWords(one)));
    this.#store.savesSeen(saves);
    return true;
  }

  // Every field, also one that's removed or that a search doesn't look in: then nothing has to be done here when a type changes.
  #asWords({ entry, seq }: { entry: Entry; seq: number }): { seq: number; words: Set<string> } {
    const type = this.#store.getType(entry.type)!;
    const texts: string[] = [];
    const formatted: string[] = [];
    const marks = [typeMark(type.key)];
    const names: { key: string; name: string }[] = [];
    for (const { key, kind } of type.fields) {
      const stored = textIn(entry.data, key);
      if (stored === '') continue;
      if (kind === 'choice') marks.push(choiceMark(key, stored));
      else if (kind === 'reference') marks.push(pointsMark(stored));
      else if (kind === 'rich_text') formatted.push(stored);
      else if (kind === 'picture') texts.push((entry.data[key] as PictureRef).description ?? '');
      else if (kind !== 'yes_no') texts.push(kind === 'date_time' ? dayTimeShown(stored) : stored);
      if (kind !== 'text' && kind !== 'number' && kind !== 'date' && kind !== 'date_time') continue;
      if (kind === 'text') marks.push(filledMark(key));
      names.push({ key, name: texts.at(-1)! });
    }
    const words = new Set(piecesOf(folded(`${texts.join('\n')}\n${wordsOfRich(formatted.join('\n'))}`)));
    let fresh = '';
    for (const word of words) {
      if (word.length > LONGEST_WORD) {
        words.delete(word);
        words.add(LONG_MARK);
        continue;
      }
      if (this.#known.has(word) || word === LONG_MARK) continue;
      // A copy: a word that's cut out of an article keeps all of the article in memory.
      this.#known.add(Buffer.from(word).toString());
      fresh += `${word}\n`;
    }
    this.#all += fresh;
    for (const { key, name } of names) {
      marks.push(wholeMark(name));
      for (const word of piecesOf(folded(name))) {
        marks.push(word.length > LONGEST_WORD ? LONG_NAME_MARK : nameMark(key, word));
        if (word.length > LONGEST_WORD || this.#knownNamed.has(word)) continue;
        const own = Buffer.from(word).toString();
        this.#knownNamed.add(own);
        this.#allNamed += `${own}\n`;
      }
    }
    for (const mark of marks) words.add(mark);
    return { seq, words };
  }

  // Every way an entry can have one word of a search. 'any' when there's no letter in it to look for, or when too many entries
  // could have it. `level` 0 is the entry, 1 what it points at, by name, and 2 what that points at: a booking that's called after a
  // person. A name goes no further than that (namesOf).
  #waysTo(type: TypeRecord, word: string, level: number): Way[] | 'any' {
    const ways: Way[] = [];
    let any = false;
    const add = (parts: string[][]) => {
      // The o of o'brien is in half of the words there are, and brien will do.
      const way = parts.filter((some) => some.length <= MOST_WORDS);
      if (way.length === 0) any = true;
      else if (way.every((some) => some.length > 0)) ways.push(way);
    };
    add(piecesOf(word).map((piece) => this.#with(piece)));
    for (const form of word.length <= 30 ? otherForms(word) : []) {
      const parts = piecesOf(form);
      add(parts.map((part, i) => this.#with(part, i === parts.length - 1)));
    }
    if (any) return 'any';
    const fields = type.fields.filter((field) => !field.hidden);
    const could = (text: string) => [word, ...otherForms(word)].some((one) => folded(text).includes(one));
    const marks = fields.filter(({ kind }) => kind === 'choice').flatMap(({ key, choices }) => (choices ?? []).filter(({ label }) => could(label)).map((choice) => choiceMark(key, choice.key)));
    if (level < 2) {
      for (const target of new Set(fields.flatMap(({ kind, target }) => (kind === 'reference' ? [target!] : [])))) {
        const named = this.#waysTo(this.#store.getType(target)!, word, level + 1);
        if (named === 'any') return 'any';
        const found = this.#words!.find([[[[typeMark(target)]]], named], Number.MAX_SAFE_INTEGER, MOST_NAMES + 1);
        if (found.length > MOST_NAMES) return 'any';
        marks.push(...this.#store.idsAt(found).map(pointsMark));
      }
    }
    ways.push([[...marks, LONG_MARK]]);
    return ways;
  }

  // The words there are in names that start with this.
  #startingWith(piece: string): string[] {
    const found: string[] = [];
    for (let at = this.#allNamed.indexOf(`\n${piece}`); at >= 0 && found.length <= MOST_WORDS; ) {
      const end = this.#allNamed.indexOf('\n', at + 1);
      found.push(this.#allNamed.slice(at + 1, end));
      at = this.#allNamed.indexOf(`\n${piece}`, end);
    }
    return found;
  }

  // The words there are with this in them, or that have it where a word ends: before a number counts too, see wantedFor.
  #with(piece: string, ending = false, all = this.#all): string[] {
    const found = new Set<string>();
    for (let at = all.indexOf(piece); at >= 0 && found.size <= MOST_WORDS; ) {
      const end = all.indexOf('\n', at);
      if (ending && /^[\p{L}\p{M}]/u.test(all.slice(at + piece.length, at + piece.length + 2))) {
        at = all.indexOf(piece, at + 1);
        continue;
      }
      found.add(all.slice(all.lastIndexOf('\n', at) + 1, end));
      at = all.indexOf(piece, end);
    }
    return [...found];
  }
}

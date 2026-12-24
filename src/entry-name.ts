// What an entry is called: on the admin's pages, and in a refusal that names it.

import { dayTimeShown } from './day-time.ts';
import { wordsOfRich } from './rich-text.ts';
import { canOpen, type Data, type Entry, type FieldDef, type Opens, type Store, type TypeRecord } from './store.ts';

// What an entry has in a field, as text. hasOwn, because every object has a "constructor", and that's a fine key.
export function textIn(data: Data | undefined, key: string): string {
  const value = data && Object.hasOwn(data, key) ? data[key] : null;
  if (value === null || value === undefined) return '';
  // A picture, which is an object. As JSON it can be compared; nobody is shown it like this.
  if (typeof value === 'object') return JSON.stringify(value);
  return typeof value === 'string' ? value : String(value);
}

export function entryName(store: Store, type: TypeRecord, entry: Entry, opens: Opens): string {
  return namesOf(store, type, [entry], opens)[0]![0] ?? 'Untitled entry';
}

// The name each gets in a list of links. Where two would read the same, each of those also gets the field that tells them
// apart, as in a dropdown. If there is none, the name is all it gets. `join` puts the two together.
export function listNames(
  store: Store,
  type: TypeRecord,
  entries: readonly Entry[],
  opens: Opens,
  join = (name: string, more: string): string => `${name}, ${more}`,
): string[] {
  const names = namesOf(store, type, entries, opens);
  const more = tellingApart(names);
  return names.map(([name = 'Untitled entry'], i) => (more[i] === undefined ? name : join(name, more[i])));
}

// For each entry that shares its first name, its next filled field. A field that says the same for all who share the name
// is skipped: two drills that Ana has are told apart by their dates, not by Ana. Takes what namesOf gives.
export function tellingApart(names: readonly string[][]): (string | undefined)[] {
  const sharing = new Map<string | undefined, number[]>();
  names.forEach(([first], i) => {
    const group = sharing.get(first);
    if (group) group.push(i);
    else sharing.set(first, [i]);
  });
  const more = names.map((): string | undefined => undefined);
  for (const group of sharing.values()) {
    const longest = group.reduce((most, i) => Math.max(most, names[i]!.length), 0);
    for (let n = 1; n < longest; n++) {
      if (group.every((i) => names[i]![n] === names[group[0]!]![n])) continue;
      for (const i of group) more[i] = names[i]![n];
      break;
    }
  }
  return more;
}

// For each entry, what it could be called, the best name first. All of one type, so that what they point at is read in
// one go: a dropdown can have thousands.
//
// An entry with a reference filled in is called, in this order: its text, what it points at, its numbers and dates, its
// choices. "Ana – Blue" says more about a booking than its date does. Without one the fields go in their own order,
// choices last.
//
// `opens` is who is being told. What they can't open counts as having no name: a name is borrowed here and nowhere else.
// `most` is where a name is cut off. Finding an entry by its name reads all of it.
export function namesOf(store: Store, type: TypeRecord, entries: readonly Entry[], opens: Opens, most = 80): string[][] {
  const references = type.fields.filter((f) => !f.hidden && f.kind === 'reference');
  // Read from the data, not from the `ref` table: a deleted entry has a name too, and no rows there.
  const pointedIds = entries.flatMap((entry) => references.map((field) => textIn(entry.data, field.key)));
  const targets = references.length === 0 ? new Map<string, Entry>() : store.entriesWithIds(pointedIds);
  const types = new Map<string, TypeRecord>();
  const nameOfTarget = (id: string): string | undefined => {
    const target = targets.get(id);
    if (!target || !canOpen(opens, target.type)) return undefined;
    let targetType = types.get(target.type);
    if (!targetType) types.set(target.type, (targetType = store.getType(target.type)!));
    // Its own name only, never from what it points at in turn: one level, and no going round in circles.
    return ownNames(targetType, target, most)[0]?.text;
  };
  return entries.map((entry) => {
    const own = ownNames(type, entry, most);
    const filled = references.filter((field) => textIn(entry.data, field.key) !== '');
    if (filled.length === 0) return own.map((name) => name.text);
    // The first two that have a name. Not a comma between: a refusal puts commas between entries.
    const pointed = filled.flatMap((field) => nameOfTarget(textIn(entry.data, field.key)) ?? []).slice(0, 2);
    const ofKind = (test: (kind: string) => boolean): string[] => own.filter((name) => test(name.kind)).map((name) => name.text);
    return [
      ...ofKind((kind) => !MEASURED.has(kind) && kind !== 'choice'),
      ...(pointed.length === 0 ? [] : [pointed.join(' – ')]),
      ...ofKind((kind) => MEASURED.has(kind)),
      ...ofKind((kind) => kind === 'choice'),
    ];
  });
}

const TEXTS = new Set(['text', 'long_text', 'rich_text']);
const MEASURED = new Set(['number', 'date', 'date_time']);

// The field that names an entry of this type when it's filled, as `namesOf` picks it. Undefined when none can, or when what an
// entry points at names it first.
export function calledAfter(type: TypeRecord): FieldDef | undefined {
  const there = type.fields.filter((field) => !field.hidden);
  const text = there.find((field) => TEXTS.has(field.kind));
  if (there.some((field) => field.kind === 'reference')) return text;
  return there.find((field) => TEXTS.has(field.kind) || MEASURED.has(field.kind));
}

// The fields that name an entry of this type when `text` is filled: it does itself, or a number or a date before it does. Undefined
// when a longer text comes first, and that may be all of an article.
export function namingFields(type: TypeRecord): { text: FieldDef; all: FieldDef[] } | undefined {
  const there = type.fields.filter((field) => !field.hidden);
  const text = there.find((field) => TEXTS.has(field.kind));
  if (text?.kind !== 'text') return undefined;
  return { text, all: [...there.slice(0, there.indexOf(text)).filter((field) => MEASURED.has(field.kind)), text] };
}

// The fields with words, one of which is what somebody remembers an entry by.
export function textFields(type: TypeRecord): FieldDef[] {
  return type.fields.filter((field) => !field.hidden && hasWords(field));
}

export function hasWords(field: FieldDef): boolean {
  return TEXTS.has(field.kind);
}

// How far into one of those is looked. It can be all of an article.
const TITLE_LONGEST = 300;

// What an entry has in one of those, as far as a title goes.
export function titleIn(field: FieldDef, data: Data): string {
  return cut(calledBy(field, textIn(data, field.key).trim()), TITLE_LONGEST);
}

// The text of every filled field of its own that could name an entry, in field order, choices last.
function ownNames(type: TypeRecord, entry: Entry, most: number): { kind: string; text: string }[] {
  // A yes or no is an answer, not a name: an entry called "false" would tell nobody anything. A reference is an id, and
  // a picture isn't words.
  const named = type.fields.filter((f) => !f.hidden && f.kind !== 'yes_no' && f.kind !== 'reference' && f.kind !== 'picture');
  // A choice is an answer too: it names the entry only when nothing else does, and then by its label.
  const ordered = [...named.filter((f) => f.kind !== 'choice'), ...named.filter((f) => f.kind === 'choice')];
  return ordered.flatMap((field) => {
    const stored = textIn(entry.data, field.key).trim();
    const text = calledBy(field, stored);
    if (text === '') return [];
    return [{ kind: field.kind, text: cut(text, most) }];
  });
}

function calledBy(field: FieldDef, stored: string): string {
  if (field.kind === 'choice') return field.choices?.find((choice) => choice.key === stored)?.label ?? stored;
  if (field.kind === 'date_time') return dayTimeShown(stored);
  // The first line of it, a heading for one. Taking the marks off all of it takes long, and Find asks for every name there is.
  // A picture at the top isn't what it's called (#180): the first line of words is.
  if (field.kind === 'rich_text') return wordsOfRich((stored.startsWith('![') ? stored.split('\n').find((line) => line !== '' && !line.startsWith('![')) : stored.split('\n', 1)[0]) ?? '');
  return stored;
}

export function cut(text: string, most: number): string {
  if (text.length <= most) return text;
  // Not between the two halves of an emoji, which would print as a �.
  const end = /[\uD800-\uDBFF]/.test(text[most - 1]!) ? most - 1 : most;
  return `${text.slice(0, end)}…`;
}

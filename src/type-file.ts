// Types as a file: written on one sallimmang, loaded on another. Only the types, never entries or tokens.
//
// Loading goes through the type rules, the same as the type form, so a file can't do anything a person couldn't do by
// hand. A type is matched by its key, and the file says all of it: a field that isn't in the file is removed here, which
// hides it and keeps its values. All of the file is loaded or none of it.
//
// People have these files in git and in chats, so an old one has to stay readable. What a file may hold is only
// changed together with FILE_VERSION, below.

import { SETTINGS, settingsFolded, settingsOf, settingsTurned, type FieldSettings } from './field-settings.ts';
import type { FieldDef, Store, TypeRecord } from './store.ts';
import {
  changeType,
  createType,
  kindName,
  referenceProblem,
  type FieldChange,
  type Refusal,
  type RuleResult,
} from './types.ts';

// The lowest file version that can hold each kind. A kind added later gets its version here, and FILE_VERSION goes up.
const VERSION_OF_KIND: Record<string, number> = { text: 1, long_text: 1, number: 1, yes_no: 2, date: 3, choice: 4, reference: 5, picture: 6, date_time: 7, rich_text: 8 };

// And what can hold a type with publishing on. A field's settings say it themselves (field-settings.ts). Absent is off, as in every older file.
const VERSION_OF_PUBLISHING = 8;

// Anything new in a file raises this: a new name, and also a new kind of field, or an older sallimmang says the kind
// is wrong instead of "update this one". `writeTypeFile` puts the lowest version that covers what is in the file, so a
// plain recipe from a newer staging still loads on an older prod, and `readTypeFile` reads every version up to this one.
export const FILE_VERSION = Math.max(...Object.values(VERSION_OF_KIND), VERSION_OF_PUBLISHING, ...SETTINGS.map((setting) => setting.fileVersion));

function versionFor(types: readonly TypeRecord[]): number {
  let version = 1;
  for (const type of types) {
    if (type.publishing) version = Math.max(version, VERSION_OF_PUBLISHING);
    for (const field of type.fields) {
      version = Math.max(version, VERSION_OF_KIND[field.kind] ?? FILE_VERSION);
      for (const setting of SETTINGS) if (field[setting.name]) version = Math.max(version, setting.fileVersion);
    }
  }
  return version;
}

export type FileChoice = { key: string; label: string; removed: boolean };
export type FileField = FieldSettings & {
  key: string;
  label: string;
  kind: string;
  required: boolean;
  removed: boolean;
  // Only a reference field has a target: the key of the type it points at.
  target?: string;
  // Only a choice field has choices. Removed ones are in the file too, so their keys stay taken.
  choices?: FileChoice[];
};
export type FileType = { key: string; label: string; fields: FileField[]; publishing?: boolean };

export type TypeFile = { ok: true; types: FileType[] } | { ok: false; message: string };

export type LoadedType = {
  key: string;
  label: string;
  // Whether the type is made, changed, or already the same here. The same is not written, so its version stays.
  what: 'new' | 'changed' | 'same';
  // What happens to it, a sentence each, for a person to read before saying yes.
  changes: TypeLoadChange[];
};

// `entries` holds the ids of the entries that have something in a field that goes away. Empty for any other change.
export type TypeLoadChange = { message: string; entries: string[] };

export type RefusedType = {
  key: string;
  label: string;
  message: string;
  entries: string[];
  // The doubled values, as `doubledValues` gives them, so the page can name them.
  groups?: Refusal['groups'];
  moreGroups?: number;
};

// The version each type in the file had here when the person was shown what would happen, 0 for one that wasn't there.
export type Seen = Record<string, number>;

export type LoadResult =
  | { ok: true; types: LoadedType[]; seen: Seen }
  | { ok: false; reason: 'refused'; refused: RefusedType[] }
  | { ok: false; reason: 'stale' };

export function writeTypeFile(types: readonly TypeRecord[]): string {
  // Removed fields are in it. Without them their keys look free on the next machine.
  const file = {
    sallimmang: versionFor(types),
    types: types.map(({ key, label, fields, publishing }) => ({
      key,
      label,
      ...(publishing ? { publishing: true } : {}),
      fields: fields.map((field) => ({
        key: field.key,
        label: field.label,
        kind: field.kind,
        required: field.required,
        ...(field.hidden ? { removed: true } : {}),
        ...settingsOf(field),
        ...(field.target === undefined ? {} : { target: field.target }),
        ...(field.choices === undefined
          ? {}
          : {
              choices: field.choices.map((choice) => ({
                key: choice.key,
                label: choice.label,
                ...(choice.hidden ? { removed: true } : {}),
              })),
            }),
      })),
    })),
  };
  return `${JSON.stringify(file, null, 2)}\n`;
}

class NotReadable extends Error {}

// Strict on purpose. People edit these by hand, and a misspelled "required" that was skipped would load as a field that
// can be left empty.
//
// Whether the bytes are UTF-8 is for whoever has the bytes to check, before this (see notUtf8). The text can't tell: a
// label may really have a U+FFFD in it.
export function readTypeFile(text: string): TypeFile {
  let file: unknown;
  try {
    file = JSON.parse(text.replace(/^﻿/, ''));
  } catch {
    return unreadable("It isn't JSON. If you changed it by hand, check the quotes and commas.");
  }
  if (!isObject(file) || !('sallimmang' in file)) {
    return unreadable('There is no "sallimmang" at the top, so it\'s some other file. Pick one that was saved from a sallimmang.');
  }
  if (typeof file.sallimmang === 'number' && file.sallimmang > FILE_VERSION) {
    return unreadable('It was saved by a newer sallimmang. Update this one, then load the file again.');
  }
  if (typeof file.sallimmang !== 'number' || !Number.isInteger(file.sallimmang) || file.sallimmang < 1) {
    return unreadable(`"sallimmang" at the top has to be a number from 1 to ${FILE_VERSION}.`);
  }
  try {
    onlyNames(file, ['sallimmang', 'types'], 'The top of the file');
    if (!Array.isArray(file.types)) throw new NotReadable('"types" has to be a list.');
    if (file.types.length === 0) throw new NotReadable('There are no types in it.');
    const types = file.types.map(readType);
    refuseTwice(types.map((type) => type.key), 'The file');
    // A kind the file's own version doesn't have yet is refused here, not left for the type rules to call "not a kind".
    for (const type of types) {
      if (type.publishing && file.sallimmang < VERSION_OF_PUBLISHING) {
        throw new NotReadable(
          `Type "${type.key}" has publishing on, which a file saved as version ${file.sallimmang} can't hold. ` +
            `If you wrote it by hand, change "sallimmang" at the top to ${VERSION_OF_PUBLISHING} and load it again. ` +
            'Otherwise, save the file again from a sallimmang that has publishing.',
        );
      }
      for (const field of type.fields) {
        const needs = VERSION_OF_KIND[field.kind];
        // A kind that isn't known at all is not this check's business: the type rules say it isn't one of the kinds.
        if (needs !== undefined && needs > file.sallimmang) {
          throw new NotReadable(
            `Field "${field.key}" of "${type.key}" is ${kindName(field.kind)}, which a file saved as version ${file.sallimmang} can't hold. ` +
              `If you wrote it by hand, change "sallimmang" at the top to ${needs} and load it again. ` +
              'Otherwise, save the file again from a sallimmang that has this kind, or change the field.',
          );
        }
        for (const { name, fileVersion, words } of SETTINGS) {
          if (!field[name] || fileVersion <= file.sallimmang) continue;
          throw new NotReadable(
            `Field "${field.key}" of "${type.key}" ${words.has}, which a file saved as version ${file.sallimmang} can't hold. ` +
              `If you wrote it by hand, change "sallimmang" at the top to ${fileVersion} and load it again. ` +
              `Otherwise, save the file again from a sallimmang that has ${words.called}, or ${words.undo}.`,
          );
        }
      }
    }
    return { ok: true, types };
  } catch (error) {
    if (error instanceof NotReadable) return unreadable(error.message);
    throw error;
  }
}

// The answer for a file in another encoding. Loaded anyway, its letters would be gone.
export function notUtf8(): { ok: false; message: string } {
  return unreadable("Some letters in it can't be read. Save it as UTF-8 and load it again.");
}

function unreadable(why: string): { ok: false; message: string } {
  return { ok: false, message: `Nothing was loaded, because this file can't be read as types. ${why}` };
}

function readType(value: unknown, i: number): FileType {
  const where = `Type ${i + 1}`;
  if (!isObject(value)) throw new NotReadable(`${where} has to be an object, in { }.`);
  onlyNames(value, ['key', 'label', 'fields', 'publishing'], where);
  const key = textIn(value, 'key', where);
  const label = textIn(value, 'label', where);
  if (!Array.isArray(value.fields)) throw new NotReadable(`${where} ("${key}") needs "fields", a list.`);
  const fields = value.fields.map((field: unknown, n): FileField => {
    const spot = `Field ${n + 1} of "${key}"`;
    if (!isObject(field)) throw new NotReadable(`${spot} has to be an object, in { }.`);
    onlyNames(field, ['key', 'label', 'kind', 'required', 'removed', 'target', 'choices', ...SETTINGS.map((setting) => setting.name)], spot);
    const choices = 'choices' in field ? readChoices(field.choices, spot) : undefined;
    return {
      key: textIn(field, 'key', spot),
      label: textIn(field, 'label', spot),
      kind: textIn(field, 'kind', spot),
      required: yesNoIn(field, 'required', spot),
      removed: yesNoIn(field, 'removed', spot),
      ...readSettings(field, spot),
      ...('target' in field ? { target: textIn(field, 'target', spot) } : {}),
      ...(choices === undefined ? {} : { choices }),
    };
  });
  refuseTwice(fields.map((field) => field.key), `"${key}"`);
  return { key, label, fields, ...(yesNoIn(value, 'publishing', where) ? { publishing: true } : {}) };
}

function readSettings(field: Record<string, unknown>, spot: string): FieldSettings {
  const read = SETTINGS.map(({ name, takes }) => [name, takes === 'tick' ? yesNoIn(field, name, spot) : name in field ? textIn(field, name, spot) : '']);
  return settingsOf(Object.fromEntries(read) as FieldSettings);
}

function readChoices(value: unknown, spot: string): FileChoice[] {
  const where = `The choices of ${spot.charAt(0).toLowerCase()}${spot.slice(1)}`;
  if (!Array.isArray(value)) throw new NotReadable(`${where} have to be a list.`);
  const choices = value.map((choice: unknown, n): FileChoice => {
    const one = `Choice ${n + 1} of ${spot.charAt(0).toLowerCase()}${spot.slice(1)}`;
    if (!isObject(choice)) throw new NotReadable(`${one} has to be an object, in { }.`);
    onlyNames(choice, ['key', 'label', 'removed'], one);
    return {
      key: textIn(choice, 'key', one),
      label: textIn(choice, 'label', one),
      removed: yesNoIn(choice, 'removed', one),
    };
  });
  refuseTwice(choices.map((choice) => choice.key), where);
  return choices;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function onlyNames(value: Record<string, unknown>, names: string[], where: string): void {
  const extra = Object.keys(value).find((name) => !names.includes(name));
  if (extra === undefined) return;
  throw new NotReadable(`${where} has "${extra}", which doesn't belong there. It can have ${names.join(', ')}.`);
}

function textIn(value: Record<string, unknown>, name: string, where: string): string {
  const text = value[name];
  if (typeof text !== 'string' || text.trim() === '') throw new NotReadable(`${where} needs a "${name}", as text in quotes.`);
  return text.trim();
}

function yesNoIn(value: Record<string, unknown>, name: string, where: string): boolean {
  const given = value[name] ?? false;
  if (typeof given !== 'boolean') throw new NotReadable(`"${name}" in ${where.toLowerCase()} has to be true or false, without quotes.`);
  return given;
}

function refuseTwice(keys: string[], where: string): void {
  const seen = new Set<string>();
  const twice = keys.find((key) => seen.size === seen.add(key).size);
  if (twice !== undefined) throw new NotReadable(`${where} has the key "${twice}" twice. Take one out.`);
}

// Thrown to undo a try. Never leaves this module.
class Undo extends Error {}

// What loading would do. It really loads the file and then takes it back, so this can't promise anything the load won't do.
export function tryTypes(store: Store, types: readonly FileType[]): LoadResult {
  let result: LoadResult | undefined;
  try {
    store.transaction(() => {
      result = load(store, types);
      throw new Undo();
    });
  } catch (error) {
    if (!(error instanceof Undo)) throw error;
  }
  return result!;
}

// Loads all of it or nothing. `seen` is what the person said yes to: if a type here changed since, it's refused.
export function loadTypes(store: Store, types: readonly FileType[], seen: Seen): LoadResult {
  let result: LoadResult | undefined;
  try {
    store.transaction(() => {
      const stale = types.some((type) => !Object.hasOwn(seen, type.key) || seen[type.key] !== (store.getType(type.key)?.version ?? 0));
      result = stale ? { ok: false, reason: 'stale' } : load(store, types);
      if (!result.ok) throw new Undo();
    });
  } catch (error) {
    if (!(error instanceof Undo)) throw error;
  }
  return result!;
}

function load(store: Store, types: readonly FileType[]): LoadResult {
  const loaded: LoadedType[] = [];
  const refused: RefusedType[] = [];
  const seen: [string, number][] = [];
  for (const type of types) {
    const before = store.getType(type.key);
    seen.push([type.key, before?.version ?? 0]);
    if (before && isSame(before, type)) {
      loaded.push({ key: type.key, label: type.label, what: 'same', changes: [] });
      continue;
    }
    const result = write(store, type, before);
    if (!result.ok) {
      refused.push({
        key: type.key,
        label: before?.label ?? type.label,
        message: result.message,
        entries: result.entries,
        groups: result.groups,
        moreGroups: result.moreGroups,
      });
    }
    else if (before) loaded.push({ key: type.key, label: type.label, what: 'changed', changes: changesTo(store, before, result.type) });
    else {
      const changes = visible(result.type.fields).map(newField);
      if (result.type.publishing) changes.push(publishingChange(result.type));
      loaded.push({ key: type.key, label: type.label, what: 'new', changes });
    }
  }
  // Now that they're all in. Two types may point at each other, so neither could be checked while it was alone. Only
  // the ones that were written: the rest are as they were.
  if (refused.length === 0) {
    for (const { key, what } of loaded) {
      if (what === 'same') continue;
      const stored = store.getType(key)!;
      const problem = referenceProblem(store, stored);
      if (problem) refused.push({ key, label: stored.label, message: problem.message, entries: [] });
    }
  }
  if (refused.length > 0) return { ok: false, reason: 'refused', refused };
  return { ok: true, types: loaded, seen: Object.fromEntries(seen) };
}

function write(store: Store, type: FileType, before: TypeRecord | undefined): RuleResult {
  const has = new Set(before?.fields.map((field) => field.key));
  const fields = type.fields
    .filter((field) => !field.removed)
    .map((field): FieldChange => {
      const change: FieldChange = {
        key: field.key,
        label: field.label,
        kind: field.kind,
        required: field.required,
        ...(has.has(field.key) ? { from: field.key } : {}),
        ...(field.target === undefined ? {} : { target: field.target }),
        // Absent from the file is off, so a file that leaves a setting out turns it off, as `publishing` does.
        ...Object.fromEntries(SETTINGS.map(({ name, takes }) => [name, field[name] ?? (takes === 'tick' ? false : '')])),
      };
      if (field.choices !== undefined) {
        const had = new Set(before?.fields.find((f) => f.key === field.key)?.choices?.map((choice) => choice.key));
        change.choices = field.choices
          .filter((choice) => !choice.removed)
          .map((choice) => ({ label: choice.label, key: choice.key, ...(had.has(choice.key) ? { from: choice.key } : {}) }));
        change.removedChoices = field.choices.filter((choice) => choice.removed).map(({ key, label }) => ({ key, label }));
      }
      return change;
    });
  const removed = type.fields
    .filter((field) => field.removed)
    .map(({ key, label, kind, required, target, choices, ...more }) => ({
      key,
      label,
      kind,
      required,
      ...settingsOf(more),
      ...(target === undefined ? {} : { target }),
      ...(choices === undefined ? {} : { choices: choices.map(({ key, label, removed }) => ({ key, label, hidden: removed })) }),
    }));
  const publishing = type.publishing === true;
  // References are checked once every type in the file is in, because two of them may point at each other.
  return before
    ? changeType(store, type.key, { version: before.version, label: type.label, fields, removed, publishing }, true)
    : createType(store, { key: type.key, label: type.label, fields, removed, publishing }, true);
}

function visible(fields: readonly FieldDef[]): FieldDef[] {
  return fields.filter((field) => !field.hidden);
}

// The same name, the same fields in the same order, and every field removed there is removed here. One that was removed
// only here stays removed, and doesn't count as a difference.
function isSame(here: TypeRecord, there: FileType): boolean {
  // Choices are part of a field's shape: the visible ones, in order.
  const shape = (field: FieldSettings & { key: string; label: string; kind: string; required: boolean; target?: string; choices?: { key: string; label: string }[] }) =>
    JSON.stringify([field.key, field.label, field.kind, field.required, settingsOf(field), field.target, (field.choices ?? []).map((c) => [c.key, c.label])]);
  const mine = visible(here.fields).map((field) => shape({ ...field, choices: field.choices?.filter((c) => !c.hidden) }));
  const theirs = there.fields
    .filter((field) => !field.removed)
    .map((field) => shape({ ...field, choices: field.choices?.filter((c) => !c.removed) }));
  const hidden = new Set(here.fields.filter((field) => field.hidden).map((field) => field.key));
  const hiddenChoices = new Map(here.fields.map((field) => [field.key, new Set(field.choices?.filter((c) => c.hidden).map((c) => c.key))]));
  const removedChoicesHidden = there.fields.every(
    (field) =>
      field.removed ||
      (field.choices ?? []).every((choice) => !choice.removed || hiddenChoices.get(field.key)?.has(choice.key) === true),
  );
  return (
    here.label === there.label &&
    (here.publishing === true) === (there.publishing === true) &&
    mine.length === theirs.length &&
    mine.every((field, i) => field === theirs[i]) &&
    there.fields.every((field) => !field.removed || hidden.has(field.key)) &&
    removedChoicesHidden
  );
}

function publishingChange({ label, publishing }: TypeRecord): TypeLoadChange {
  return plain(
    publishing
      ? `Publishing is turned on for "${label}": a change can be saved without apps getting it.`
      : `Publishing is turned off for "${label}": what's saved is what apps get.`,
  );
}

function plain(message: string): TypeLoadChange {
  return { message, entries: [] };
}

// A reference's target is said too: this is the last look before it freezes.
function kindAndTarget(field: FieldDef): string {
  return field.kind === 'reference' ? `${kindName(field.kind)} to "${field.target}"` : kindName(field.kind);
}

function newField(field: FieldDef): TypeLoadChange {
  return plain(`New field "${field.label}": ${kindAndTarget(field)}${field.required ? ', has to be filled in' : ''}${settingsFolded(field)}.`);
}

// The visible choices of a choice field, compared by key. A choice that's new, back, or gone is said by its label.
function choiceChanges(old: FieldDef, field: FieldDef): TypeLoadChange[] {
  const was = (old.choices ?? []).filter((choice) => !choice.hidden);
  const is = (field.choices ?? []).filter((choice) => !choice.hidden);
  const changes: TypeLoadChange[] = [];
  for (const choice of is) {
    const before = was.find((c) => c.key === choice.key);
    if (!before) changes.push(plain(`"${field.label}" has a new choice: "${choice.label}".`));
    else if (before.label !== choice.label) changes.push(plain(`The choice "${before.label}" of "${field.label}" is called "${choice.label}" now.`));
  }
  for (const choice of was) {
    if (!is.some((c) => c.key === choice.key)) changes.push(plain(`The choice "${choice.label}" of "${field.label}" is removed.`));
  }
  return changes;
}

function changesTo(store: Store, before: TypeRecord, after: TypeRecord): TypeLoadChange[] {
  const changes: TypeLoadChange[] = [];
  if (before.label !== after.label) changes.push(plain(`"${before.label}" is called "${after.label}" now.`));
  if (before.publishing !== after.publishing) changes.push(publishingChange(after));

  const gone: FieldDef[] = [];
  for (const field of after.fields) {
    const old = before.fields.find((f) => f.key === field.key);
    if (field.hidden) {
      if (old && !old.hidden) gone.push(old);
      continue;
    }
    if (!old) {
      changes.push(newField(field));
      continue;
    }
    if (old.hidden) {
      const how = old.purged ? 'empty, because its values were removed here' : 'with the values it had';
      changes.push(plain(`"${field.label}" comes back, ${how}.`));
    }
    if (old.label !== field.label) changes.push(plain(`"${old.label}" is called "${field.label}" now.`));
    if (old.kind !== field.kind) changes.push(plain(`"${field.label}" was ${kindName(old.kind)} and is ${kindAndTarget(field)} now.`));
    if (old.required !== field.required) {
      changes.push(plain(`"${field.label}" ${field.required ? 'has to be filled in' : 'can be left empty'} now.`));
    }
    changes.push(...settingsTurned(field.label, old, field).map(plain));
    if (field.kind === 'reference' && old.kind === 'reference' && old.target !== field.target) {
      changes.push(plain(`"${field.label}" points at "${field.target}" now.`));
    }
    if (field.kind === 'choice') changes.push(...choiceChanges(old, field));
  }

  // Counted and named, because a field that was given another key on the other machine shows up as one removed and one
  // new, and that's the moment to notice.
  const filled = new Map<string, string[]>(gone.map((field) => [field.key, []]));
  if (gone.length > 0) {
    for (const entry of store.allEntries(after.key)) {
      for (const { key } of gone) {
        // hasOwn, because every object has a "constructor", and that's a fine key for a field.
        if (Object.hasOwn(entry.data, key) && entry.data[key] !== null) filled.get(key)!.push(entry.id);
      }
    }
  }
  for (const field of gone) {
    const entries = filled.get(field.key)!;
    const count = entries.length;
    const kept =
      count === 0
        ? 'No entry has anything in it.'
        : `${count === 1 ? '1 entry has' : `${count} entries have`} something in it. That's kept, but nobody sees it until the field is brought back.`;
    changes.push({ message: `"${field.label}" is removed. ${kept}`, entries });
  }

  const stayed = (fields: FieldDef[], other: FieldDef[]) =>
    fields.map((f) => f.key).filter((key) => other.some((f) => f.key === key)).join();
  const [was, is] = [visible(before.fields), visible(after.fields)];
  if (stayed(was, is) !== stayed(is, was)) changes.push(plain('The fields are in another order.'));
  // What's left is a key that is taken from now on, by a field that was removed on the other machine.
  if (changes.length === 0) changes.push(plain('Nothing you can see. Keys of fields removed on the other sallimmang are taken here too.'));
  return changes;
}

// What whoever makes a type can set on a field, next to its label, kind and Required (#241). A setting is one entry in
// SETTINGS and its line in FieldSettings. Its box on the type form, the type file, the sentence about it when a file is loaded,
// its check on a save and its line on the entry form all come from here. The other files go through the list and know none by name.
//
// What needs the database is not here: "No two the same" asks the other entries in entries.ts, types.ts and paste.ts.

import type { FieldKind } from './validate.ts';

// As a field has them. Absent is off, as on every field stored before the setting was there. A name is what's stored, what's
// in the type file and, with the field's key behind it, the box on the type form, so it never changes.
export type FieldSettings = {
  unique?: boolean;
  note?: string;
  example?: string;
};

export type SettingName = keyof FieldSettings;

type Shared = {
  // The kinds of field that can have it, and what to say about another kind.
  kinds: 'every' | { only: readonly FieldKind[]; refusal: (label: string) => string };
  // The first version of the type file that can hold it. FILE_VERSION is the highest of these.
  fileVersion: number;
  // How a refusal says it: Field "x" of "y" <has>, … from a sallimmang that has <called>, or <undo>.
  words: { has: string; called: string; undo: string };
  // The box on the type form, and a line that goes with it. `part` is what a refusal's link calls the box.
  box: { part: string; label: string; about?: string };
  // What a field's folded line on the type form, and the line about a new field in a file, say when it's on.
  folded?: string;
  // How a value is kept, and what's wrong with one. Only asked about a value that isn't empty.
  keep?: (value: unknown) => unknown;
  problem?: (label: string, value: unknown) => string | undefined;
};
type Tick = Shared & {
  takes: 'tick';
  // Said when a loaded file turns it on or off.
  turned: (label: string, on: boolean) => string;
};
type Words = Shared & {
  takes: 'words';
  longest: number;
  turned: (label: string, words: string | undefined) => string;
  // A line under the field's label on the entry form.
  line?: (words: string) => string;
  // The words are shown in the box while it's empty, and said to a screen reader.
  placeholder?: true;
};

type NamesOf<V> = { [K in SettingName]-?: Required<FieldSettings>[K] extends V ? K : never }[SettingName];
type Setting = { [K in NamesOf<boolean>]: Tick & { name: K } }[NamesOf<boolean>] | { [K in NamesOf<string>]: Words & { name: K } }[NamesOf<string>];

// A text field that's "No two the same" is looked up whole, and only text up to this long has a row to look up (store.ts,
// field_item).
export const UNIQUE_LETTERS = 200;

// In the order of their boxes on the type form.
export const SETTINGS: readonly Setting[] = [
  {
    name: 'unique',
    takes: 'tick',
    kinds: {
      only: ['text'],
      refusal: (label) => `"${label}" isn't a text field, so it can't be "No two the same". Take that off, or make it a text field.`,
    },
    fileVersion: 8,
    words: { has: 'is "No two the same"', called: '"No two the same"', undo: 'turn it off' },
    box: { part: 'No two the same', label: 'No two the same: each entry needs its own value here' },
    folded: ', no two the same',
    turned: (label, on) => (on ? `"${label}" is "No two the same" now.` : `Two entries can have the same "${label}" now.`),
    // It compares what's stored, so the ends go before it is (#219): `budget ` is `budget`.
    keep: (value) => (typeof value === 'string' ? value.trim() : value),
    problem: (label, value) => {
      if (typeof value !== 'string') return undefined;
      // A half of a surrogate pair can't be looked up as what was stored, so it's refused rather than let in twice (#219).
      if (!value.isWellFormed()) return `${label} is "No two the same", and has a character that can't be read. Take it out, and type it again.`;
      const letters = [...value].length;
      if (letters <= UNIQUE_LETTERS) return undefined;
      return `${label} is "No two the same", so it can be ${UNIQUE_LETTERS} letters at most. This one is ${letters}. Make it shorter.`;
    },
  },
  {
    name: 'note',
    takes: 'words',
    longest: 300,
    kinds: 'every',
    fileVersion: 9,
    words: { has: 'has a note', called: 'notes', undo: 'take it out' },
    box: { part: 'Note', label: 'Note', about: 'Shown under the label, for whoever fills it in.' },
    turned: (label, words) => (words === undefined ? `"${label}" has no note any more.` : `The note under "${label}" is "${words}" now.`),
    line: (words) => words,
  },
  {
    name: 'example',
    takes: 'words',
    longest: 200,
    kinds: {
      only: ['text', 'long_text'],
      refusal: (label) => `"${label}" isn't a text box, so it can't have an example. Take that off, or make it a text field.`,
    },
    fileVersion: 9,
    words: { has: 'has an example', called: 'examples', undo: 'take it out' },
    box: { part: 'Example', label: 'Example', about: 'Shown after “Example:” while the box is empty. It\'s never saved as the answer, and a long one gets cut off.' },
    turned: (label, words) => (words === undefined ? `"${label}" has no example any more.` : `The example for "${label}" is "${words}" now.`),
    placeholder: true,
  },
];

const fits = (setting: Setting, kind: string): boolean => setting.kinds === 'every' || setting.kinds.only.some((one) => one === kind);

// The ones a field of this kind can have.
export const settingsFor = (kind: string): readonly Setting[] => SETTINGS.filter((setting) => fits(setting, kind));

// The field as another kind, without the settings that kind can't have: a type file with one of those in it doesn't load.
export function asKind<F extends FieldSettings & { kind: string }>(field: F, kind: FieldKind): F {
  const turned = { ...field, kind };
  for (const setting of SETTINGS) if (!fits(setting, kind)) delete turned[setting.name];
  return turned;
}

// Those of a field that are on. Off is always left out, so two fields with the same settings give the same object.
export function settingsOf(field: FieldSettings): FieldSettings {
  const on: Record<string, unknown> = {};
  for (const { name } of SETTINGS) if (field[name]) on[name] = field[name];
  return on;
}

export type SettingProblem = { name: SettingName; message: string };

// The settings of a field after a change. One the change doesn't say keeps what it was, `false` or no words turns it off. A
// change of kind drops the ones the new kind can't have, unless the change asks for one: that's refused.
export function plannedSettings(label: string, kind: string, change: FieldSettings, before: FieldSettings = {}): { ok: true; settings: FieldSettings } | { ok: false; problem: SettingProblem } {
  const planned: Record<string, unknown> = {};
  for (const setting of SETTINGS) {
    const { name } = setting;
    const value = setting.takes === 'tick' ? (change[name] ?? before[name]) === true : oneLine(String(change[name] ?? before[name] ?? ''));
    if (!value) continue;
    if (setting.kinds !== 'every' && !fits(setting, kind)) {
      if (change[name]) return { ok: false, problem: { name, message: setting.kinds.refusal(label) } };
      continue;
    }
    if (setting.takes === 'words' && typeof value === 'string' && [...value].length > setting.longest) {
      const message = `The ${setting.box.part.toLowerCase()} for "${label}" can be ${setting.longest} letters at most. This one is ${[...value].length}. Make it shorter.`;
      return { ok: false, problem: { name, message } };
    }
    planned[name] = value;
  }
  return { ok: true, settings: planned };
}

// It's shown on one line, and a file somebody wrote by hand can have more.
const oneLine = (words: string): string => words.trim().replace(/\s+/g, ' ');

// What a loaded file changes, a sentence for each.
export function settingsTurned(label: string, before: FieldSettings, after: FieldSettings): string[] {
  return SETTINGS.flatMap((setting) => {
    if ((before[setting.name] || undefined) === (after[setting.name] || undefined)) return [];
    return [setting.takes === 'tick' ? setting.turned(label, after[setting.name] === true) : setting.turned(label, after[setting.name] || undefined)];
  });
}

// What a field's one-line description says about its settings.
export const settingsFolded = (field: FieldSettings): string =>
  SETTINGS.map((setting) => (field[setting.name] ? (setting.folded ?? '') : '')).join('');

// A value as the field's settings keep it, and what they have against it. Neither is asked about an empty one.
export function keptBy(field: FieldSettings, value: unknown): unknown {
  let kept = value;
  for (const setting of SETTINGS) if (field[setting.name] && setting.keep) kept = setting.keep(kept);
  return kept;
}

export function problemBy(field: FieldSettings & { label: string }, value: unknown): string | undefined {
  for (const setting of SETTINGS) {
    const problem = field[setting.name] ? setting.problem?.(field.label, value) : undefined;
    if (problem !== undefined) return problem;
  }
  return undefined;
}

// The words that go in a text box while it's empty, if its field has an example. Only one setting can say so.
export function placeholderBy(field: FieldSettings): string | undefined {
  for (const setting of SETTINGS) {
    if (setting.takes === 'words' && setting.placeholder && field[setting.name]) return field[setting.name];
  }
  return undefined;
}

// The lines under a field's label on the entry form.
export function linesUnder(field: FieldSettings): { name: SettingName; line: string }[] {
  return SETTINGS.flatMap((setting) => {
    const words = setting.takes === 'words' ? field[setting.name] : undefined;
    return setting.takes === 'words' && setting.line && words ? [{ name: setting.name, line: setting.line(words) }] : [];
  });
}

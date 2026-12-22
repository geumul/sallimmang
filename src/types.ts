// The type rules: what a change to a type may do. Pure decisions, made inside the same transaction as the
// write, so a refused change writes nothing and an allowed one sees the entries it is about to affect.
//
// A type change is described as the whole visible field list, in order. A field that already exists says
// where it came from (`from`); a field that is not listed any more is removed, which hides it. Hidden
// fields keep their keys reserved and their values, and can be brought back by listing them with `from`.

import { FIELD_KINDS, validateEntry } from './validate.ts';
import type { FieldDef, Store, TypeRecord } from './store.ts';

export type FieldChange = {
  // The key this field has now. Absent for a new field.
  from?: string;
  label: string;
  // The key it should have. Absent: keep `from`, or make one from the label for a new field.
  key?: string;
  kind: string;
  required: boolean;
};

// A field that was removed on another sallimmang, listed in a type file. Its key is taken here too, or a new field could
// get it, and later pick up the removed field's old values where the two meet.
export type RemovedField = { key: string; label: string; kind: string; required: boolean };

export type TypeChange = {
  // The version of the type the person was editing. Must be the type's current version, or the change is
  // refused: a save from an old copy of the form must not quietly undo a change made since.
  version: number;
  // The type's key, if it is being fixed. Refused once the type has an entry.
  key?: string;
  label: string;
  fields: FieldChange[];
  removed?: RemovedField[];
};

export type RuleResult =
  | { ok: true; type: TypeRecord }
  // `entries` holds the ids of the entries that stop the change, so a screen can link them. Empty
  // when the refusal is not about entries.
  | { ok: false; message: string; entries: string[] };

const KEY_PATTERN = /^[a-z][a-z0-9_]{0,63}$/;

// "Cook time" becomes cook_time. Returns undefined when that cannot be made, e.g. "살림" or "2 eggs",
// and the person has to type a key.
export function keyFromLabel(label: string): string | undefined {
  // Accents come off ("Café" is cafe). Any other letter left over ("살림", "Smørbrød") means we'd be guessing
  // at a key, so we give up and ask for one.
  const plain = label.normalize('NFKD').replace(/\p{M}/gu, '');
  if (/(?![a-z])\p{L}/iu.test(plain)) return undefined;
  const key = plain
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return KEY_PATTERN.test(key) ? key : undefined;
}

// A key box left empty arrives as "" from a form. That is the same as no key given, so the key is made from
// the label instead of refusing `"" can't be a key`.
function givenKey(key: string | undefined): string | undefined {
  return key === undefined || key.trim() === '' ? undefined : key.trim();
}

function keyProblem(key: string): string | undefined {
  if (KEY_PATTERN.test(key)) return undefined;
  return (
    `"${key}" can't be a key. Keys use lowercase letters, numbers and underscores, start with a letter, ` +
    'and are 64 characters at most, like cook_time.'
  );
}

export function createType(
  store: Store,
  input: { key?: string; label: string; fields: FieldChange[]; removed?: RemovedField[] },
): RuleResult {
  return store.transaction((): RuleResult => {
    const label = input.label.trim();
    if (label === '') return refuse('A type needs a name. Give it one, like Recipe.');
    const key = givenKey(input.key) ?? keyFromLabel(label);
    if (key === undefined) return refuse(needKey(label));
    const problem = keyProblem(key);
    if (problem) return refuse(problem);
    if (store.getType(key)) {
      return refuse(`There's already a type with the key "${key}". Pick another key for this one.`);
    }
    const planned = planFields([], false, input.fields, input.removed);
    if (!planned.ok) return planned;
    const type = store.createType({ key, label, fields: planned.fields });
    return { ok: true, type };
  });
}

export function changeType(store: Store, key: string, change: TypeChange): RuleResult {
  return store.transaction((): RuleResult => {
    const current = store.getType(key);
    if (!current) return refuse(`There's no type with the key "${key}".`);
    if (change.version !== current.version) {
      return refuse(`"${current.label}" changed since you opened it, so this change was not saved.`);
    }

    const label = change.label.trim();
    if (label === '') return refuse(`"${current.label}" needs a name. Give it one, like ${current.label}.`);

    let newKey = key;
    const wantedKey = givenKey(change.key);
    if (wantedKey !== undefined && wantedKey !== key) {
      if (current.hasEntries) {
        return refuse(
          `The key of "${current.label}" is "${key}" and is frozen, because the type already has entries. ` +
            'Keys can be changed only until a type gets its first entry. Keep the key and change the label instead.',
        );
      }
      const problem = keyProblem(wantedKey);
      if (problem) return refuse(problem);
      if (store.getType(wantedKey)) {
        return refuse(`There's already a type with the key "${wantedKey}". Pick another key.`);
      }
      newKey = wantedKey;
    }

    const planned = planFields(current.fields, current.hasEntries, change.fields, change.removed);
    if (!planned.ok) return planned;

    if (planned.tightens && current.hasEntries) {
      const blocked = entriesBlocking(store, key, planned.fields, current.fields, change.fields);
      if (blocked) return blocked;
    }

    if (newKey !== key) store.renameType(key, newKey);
    const type = store.updateType(newKey, { label, fields: planned.fields });
    return { ok: true, type };
  });
}

type Planned =
  | { ok: true; fields: FieldDef[]; tightens: boolean }
  | { ok: false; message: string; entries: string[] };

// Turns the requested field list into the stored one, refusing what the rules forbid. Does not look at
// entries; the caller decides whether a tightening needs that check.
function planFields(
  existing: readonly FieldDef[],
  hasEntries: boolean,
  changes: readonly FieldChange[],
  removed: readonly RemovedField[] = [],
): Planned {
  // Every key this type has ever used, removed fields included.
  const used = new Set(existing.map((field) => field.key));
  const fromSeen = new Set<string>();
  const keysSeen = new Set<string>();
  const kept: FieldDef[] = [];
  let tightens = false;

  for (const change of changes) {
    const label = change.label.trim();
    if (label === '') return refuse('A field needs a name. Give it one, like Title.');

    const before = change.from === undefined ? undefined : existing.find((field) => field.key === change.from);
    if (change.from !== undefined) {
      if (!before) return refuse(`There's no field "${change.from}" on this type to change.`);
      if (fromSeen.has(change.from)) return refuse(`The field "${before.label}" is listed twice. List it once.`);
      fromSeen.add(change.from);
    }

    const key = givenKey(change.key) ?? change.from ?? keyFromLabel(label);
    if (key === undefined) return refuse(needKey(label));
    const problem = keyProblem(key);
    if (problem) return refuse(problem);

    const renamed = before !== undefined && key !== before.key;
    if (renamed && hasEntries) {
      return refuse(
        `The key of "${before.label}" is "${before.key}" and is frozen, because the type already has entries. ` +
          `Keys can be changed only until a type gets its first entry. Keep "${before.key}" and change the label instead.`,
      );
    }
    if (before === undefined || renamed) {
      if (used.has(key)) {
        return refuse(
          `The key "${key}" is already used on this type, or was used by a removed field. Keys are never reused, ` +
            'so pick another key for this field.',
        );
      }
    }
    if (keysSeen.has(key)) return refuse(`The key "${key}" is used by two fields. Give one of them another key.`);
    keysSeen.add(key);

    if (!isKind(change.kind)) return refuse(notAKind(label, change.kind));
    if (before !== undefined && change.kind !== before.kind && hasEntries) {
      return refuse(
        `"${before.label}" is a ${kindName(before.kind)} field, and its kind is frozen, because the type already has entries. ` +
          `Add a new ${kindName(change.kind)} field for this, and remove "${before.label}".`,
      );
    }

    // What makes this stricter: a field that wasn't there, is back after being removed, or became required.
    const appears = before === undefined || before.hidden;
    const becomesRequired = change.required && (before === undefined || !before.required);
    if (appears || becomesRequired) tightens = true;

    kept.push({
      key,
      label,
      kind: change.kind,
      required: change.required,
      hidden: false,
    });
  }

  // Fields not listed any more are removed: hidden, values kept, key still reserved.
  for (const field of existing) {
    if (fromSeen.has(field.key)) continue;
    kept.push({ ...field, hidden: true });
  }
  for (const field of removed) {
    if (used.has(field.key)) continue;
    const problem = keyProblem(field.key);
    if (problem) return refuse(problem);
    if (keysSeen.has(field.key)) return refuse(`The key "${field.key}" is used by two fields. Give one of them another key.`);
    keysSeen.add(field.key);
    if (!isKind(field.kind)) return refuse(notAKind(field.label, field.kind));
    kept.push({ key: field.key, label: field.label, kind: field.kind, required: field.required, hidden: true });
  }
  return { ok: true, fields: kept, tightens };
}

// The tightening check: would every entry still pass with the new fields? Returns a refusal naming the
// entries, or undefined when all of them pass.
function entriesBlocking(
  store: Store,
  type: string,
  wouldBe: readonly FieldDef[],
  existing: readonly FieldDef[],
  changes: readonly FieldChange[],
): RuleResult | undefined {
  const entries = store.allEntries(type);
  const failing = new Map<string, { messages: string[]; ids: string[] }>();
  for (const entry of entries) {
    const result = validateEntry(wouldBe, {}, entry.data);
    if (result.ok) continue;
    for (const error of result.fields) {
      const found = failing.get(error.key) ?? { messages: [], ids: [] };
      found.messages.push(error.message);
      found.ids.push(entry.id);
      failing.set(error.key, found);
    }
  }
  if (failing.size === 0) return undefined;

  const sentences: string[] = [];
  const ids = new Set<string>();
  for (const [fieldKey, found] of failing) {
    const change = changes.find((c) => (givenKey(c.key) ?? c.from ?? keyFromLabel(c.label)) === fieldKey);
    const before = change?.from === undefined ? undefined : existing.find((f) => f.key === change.from);
    const label = change?.label.trim() ?? fieldKey;
    const count = new Set(found.ids).size;
    for (const id of found.ids) ids.add(id);
    const entriesPhrase = count === 1 ? '1 entry' : `${count} entries`;

    const newlyRequired = change?.required === true && (before === undefined || before.hidden || !before.required);
    if (newlyRequired && found.messages.every((message) => message === `${label} is required. Fill it in.`)) {
      const verb = count === 1 ? 'has' : 'have';
      // Only a field that is new or hidden can be added as optional first. An existing optional one is already there.
      const how =
        before === undefined
          ? 'Add it as optional, fill those entries in, then make it required.'
          : before.hidden
            ? 'Bring it back as optional, fill those entries in, then make it required.'
            : 'Fill those entries in, then make it required.';
      sentences.push(`"${label}" can't be required yet: ${entriesPhrase} ${verb} no value for it. ${how}`);
    } else if (before?.hidden) {
      const verb = count === 1 ? 'holds' : 'hold';
      sentences.push(
        `"${label}" can't come back yet: ${entriesPhrase} ${verb} a value in it that doesn't fit the new rules. ` +
          `${found.messages[0]} Fix those entries first, then bring the field back.`,
      );
    } else {
      sentences.push(
        `${entriesPhrase} wouldn't pass the new rule for "${label}". ${found.messages[0]} Fix those entries first.`,
      );
    }
  }
  return { ok: false, message: sentences.join(' '), entries: [...ids] };
}

function refuse(message: string): { ok: false; message: string; entries: string[] } {
  return { ok: false, message, entries: [] };
}

function needKey(label: string): string {
  return (
    `"${label}" needs a key, and one can't be made from it. Type one: lowercase letters, numbers and underscores, ` +
    'starting with a letter, like cook_time. You can change it until the type has its first entry.'
  );
}

function isKind(kind: string): boolean {
  return (FIELD_KINDS as readonly string[]).includes(kind);
}

function notAKind(label: string, kind: string): string {
  return `"${label}" has the kind "${kind}", which isn't one of text, long text or number.`;
}

export function kindName(kind: string): string {
  return kind === 'long_text' ? 'long text' : kind;
}

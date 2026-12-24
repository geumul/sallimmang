// The type rules: what a change to a type may do. Pure decisions, made inside the same transaction as the
// write, so a refused change writes nothing and an allowed one sees the entries it is about to affect.
//
// A type change is described as the whole visible field list, in order. A field that already exists says
// where it came from (`from`); a field that is not listed any more is removed, which hides it. Hidden
// fields keep their keys reserved and their values, and can be brought back by listing them with `from`.

import { lookupIn } from './entries.ts';
import { asKind, plannedSettings, UNIQUE_LETTERS, type FieldSettings, type SettingName } from './field-settings.ts';
import { previewAddressProblem } from './preview.ts';
import { plainAsRich } from './rich-text.ts';
import { FIELD_KINDS, validateEntry } from './validate.ts';
import type { ChoiceDef, FieldDef, Store, TypeRecord } from './store.ts';

// A choice of a choice field, as listed. `from` is the key it has now, absent for a new choice.
export type ChoiceChange = { from?: string; label: string; key?: string };

// A choice that was removed on another sallimmang. Its key is taken here too, like a removed field's.
export type RemovedChoice = { key: string; label: string };

// A setting (field-settings.ts) that's absent keeps what the field has now.
export type FieldChange = FieldSettings & {
  // The key this field has now. Absent for a new field.
  from?: string;
  label: string;
  // The key it should have. Absent: keep `from`, or make one from the label for a new field.
  key?: string;
  kind: string;
  required: boolean;
  // Only for a reference field: the key of the type it points at. Absent keeps what the field has now.
  target?: string;
  // Only for a choice field: the choices it offers, in order. Absent keeps what the field has now, so a form
  // that doesn't list choices can't wipe them.
  choices?: ChoiceChange[];
  // Only for a choice field: choices removed on another sallimmang, whose keys are reserved here.
  removedChoices?: RemovedChoice[];
};

// A field that was removed on another sallimmang, listed in a type file. Its key is taken here too, or a new field could
// get it, and later pick up the removed field's old values where the two meet.
export type RemovedField = FieldSettings & {
  key: string;
  label: string;
  kind: string;
  required: boolean;
  target?: string;
  // Each choice keeps whether it was taken off on its own, so a choice that was still on the list comes back on it.
  choices?: { key: string; label: string; hidden: boolean }[];
};

export type TypeChange = {
  // The version of the type the person was editing. Must be the type's current version, or the change is
  // refused: a save from an old copy of the form must not quietly undo a change made since.
  version: number;
  // The type's key, if it is being fixed. Refused once the type has an entry.
  key?: string;
  label: string;
  fields: FieldChange[];
  removed?: RemovedField[];
  // Whether a change can be saved without apps getting it (#160). Absent keeps what the type has.
  publishing?: boolean;
  // The preview page's address (#248). Absent keeps what the type has, '' takes it away.
  previewAddress?: string;
};

// A part of the form a refusal is about. `keep` is the box that keeps a field, or brings a removed one back.
// `preview` is the type's preview page address (#248), with no change.
export type FieldPart = 'label' | 'key' | 'kind' | 'required' | 'keep' | 'choices' | 'target' | 'preview' | SettingName;

// Where a refusal points on the form: one part of the field at `change`, the index in the list of fields that
// was sent, or, with no `change`, a part of the type itself. Which box that is on the page is the page's call.
// For a choice, `choice` is the index in that field's list of choices as sent. A removed choice has no place in
// that list, so it is named by `choiceKey`.
// `keyBox` is for a choice that needs a key typed: the page links to its key box, not its name.
export type Pointer = { part: FieldPart; change?: number; choice?: number; choiceKey?: string; keyBox?: boolean };

export type Refusal = {
  ok: false;
  message: string;
  // `entries` holds the ids of the entries that stop the change, so a screen can link them. Empty
  // when the refusal is not about entries.
  entries: string[];
  // A "No two the same" tick refused over values held by more than one entry: each value with the entries that hold it
  // (at most NOTICE_ENTRIES of them, the rest counted in `more`), and the values past the first twenty in `moreGroups`.
  groups?: { value: string; entries: string[]; more: number }[];
  moreGroups?: number;
  // The parts of the form the message is about. Empty when it is about the whole form, like a stale save.
  pointers: Pointer[];
  // Publishing can't be turned off yet: the entries are the ones with something waiting.
  waiting?: boolean;
};

export type RuleResult = { ok: true; type: TypeRecord } | Refusal;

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
  input: { key?: string; label: string; fields: FieldChange[]; removed?: RemovedField[]; publishing?: boolean },
  // For a type file, whose types may point at one that isn't written yet. The caller then asks referenceProblem about
  // each once they're all in, and undoes everything if there is one.
  checkReferencesLater = false,
): RuleResult {
  return store.transaction((): RuleResult => {
    const label = input.label.trim();
    if (label === '') return refuse('A type needs a name. Give it one, like Recipe.', [{ part: 'label' }]);
    const key = givenKey(input.key) ?? keyFromLabel(label);
    if (key === undefined) return refuse(needKey(label), [{ part: 'key' }]);
    const problem = keyProblem(key);
    if (problem) return refuse(problem, [{ part: 'key' }]);
    if (store.getType(key)) {
      return refuse(`There's already a type with the key "${key}". Pick another key for this one.`, [{ part: 'key' }]);
    }
    const planned = planFields([], false, input.fields, input.removed);
    if (!planned.ok) return planned;
    if (!checkReferencesLater) {
      const problem = referenceProblem(store, { key, label, fields: planned.fields }, input.fields);
      if (problem) return problem;
    }
    const type = store.createType({ key, label, fields: planned.fields, publishing: input.publishing });
    return { ok: true, type };
  });
}

export function changeType(store: Store, key: string, change: TypeChange, checkReferencesLater = false): RuleResult {
  return store.transaction((): RuleResult => {
    const current = store.getType(key);
    if (!current) return refuse(`There's no type with the key "${key}".`);
    if (change.version !== current.version) {
      return refuse(`"${current.label}" changed since you opened it, so this change was not saved.`);
    }

    const label = change.label.trim();
    if (label === '') {
      return refuse(`"${current.label}" needs a name. Give it one, like ${current.label}.`, [{ part: 'label' }]);
    }
    const addressProblem = change.previewAddress === undefined ? undefined : previewAddressProblem(change.previewAddress);
    if (addressProblem) return refuse(addressProblem, [{ part: 'preview' }]);

    let newKey = key;
    const wantedKey = givenKey(change.key);
    if (wantedKey !== undefined && wantedKey !== key) {
      if (current.hasEntries) {
        return refuse(
          `The key of "${current.label}" is "${key}" and is frozen, because the type already has entries. ` +
            'Keys can be changed only until a type gets its first entry. Keep the key and change the label instead.',
          [{ part: 'key' }],
        );
      }
      const problem = keyProblem(wantedKey);
      if (problem) return refuse(problem, [{ part: 'key' }]);
      if (store.getType(wantedKey)) {
        return refuse(`There's already a type with the key "${wantedKey}". Pick another key.`, [{ part: 'key' }]);
      }
      newKey = wantedKey;
    }

    // A field that points at its own type may name it by either key while the key is being changed.
    const sent = change.fields.map((field) => (field.target === key ? { ...field, target: newKey } : field));
    const before = newKey === key ? current.fields : retargeted(current.fields, key, newKey);
    const planned = planFields(before, current.hasEntries, sent, change.removed);
    if (!planned.ok) return planned;

    if (!checkReferencesLater) {
      const problem = referenceProblem(store, { key: newKey, label, fields: planned.fields }, sent, key);
      if (problem) return problem;
    }

    if (planned.stricter.length > 0 && current.hasEntries) {
      const blocked = entriesBlocking(store, key, planned.stricter, current.fields, change.fields);
      if (blocked) return blocked;
    }

    // Off with something waiting would be choosing between publishing it and losing it for them.
    const waiting = change.publishing === false && current.publishing ? store.waitingIds(key) : [];
    if (waiting.length > 0) {
      const one = waiting.length === 1;
      const message =
        `${one ? `1 entry of "${current.label}" has a change that isn't` : `${waiting.length} entries of "${current.label}" have changes that aren't`} ` +
        `published. Publish ${one ? 'it' : 'them'} or throw ${one ? 'it' : 'them'} away first.` +
        // A new one has nothing to throw away but all of it, and that's Delete (#201).
        (waiting.some((id) => store.getNewEntry(key, id)) ? ' One that was never published has nothing to throw away: publish it or delete it.' : '');
      return { ok: false, message, entries: waiting, pointers: [], waiting: true };
    }

    // Nor with something taken off the site (#295): with publishing off there's no Publish to put it back with.
    const down = change.publishing === false && current.publishing ? store.unpublishedIds(key) : [];
    if (down.length > 0) {
      const one = down.length === 1;
      const message =
        `${one ? `1 entry of "${current.label}" is` : `${down.length} entries of "${current.label}" are`} unpublished. ` +
        `Publish ${one ? 'it' : 'them'} or delete ${one ? 'it' : 'them'} first.`;
      return { ok: false, message, entries: down, pointers: [] };
    }

    // Ticking "No two the same" (#219) checks the values that are there, as a save would keep them (ends taken off). Nothing
    // is written until every field passes, so a refusal leaves the entries as they were.
    const ticking = planned.fields.filter((field) => {
      const was = current.fields.find((f) => f.key === field.key);
      return field.unique === true && !field.hidden && (was?.unique !== true || was.hidden === true);
    });
    for (const field of ticking) {
      const doubled = doubledValues(store, key, field);
      const sent = change.fields.findIndex((one) => one.from === field.key);
      if (doubled) return { ...doubled, pointers: sent < 0 ? [] : [{ part: 'unique', change: sent }] };
    }
    for (const field of ticking) {
      store.rewriteValues(key, field.key, (value) => (typeof value === 'string' ? value.trim() : value));
    }

    if (newKey !== key) store.renameType(key, newKey);
    const type = store.updateType(newKey, {
      label,
      fields: planned.fields,
      publishing: change.publishing,
      previewAddress: change.previewAddress?.trim(),
    });
    // Whoever pointed at the old key follows. Their version goes up, so a form that was open on one is stale.
    if (newKey !== key) {
      for (const other of store.listTypes()) {
        if (other.key === newKey || !other.fields.some((field) => field.target === key)) continue;
        store.updateType(other.key, { label: other.label, fields: retargeted(other.fields, key, newKey) });
      }
    }
    return { ok: true, type };
  });
}

// Takes a removed field's values out of every entry, for good. The field stays removed and its key stays taken. The type
// moves to its next version, so a form that was open is refused as stale.
export function purgeField(store: Store, typeKey: string, fieldKey: string, version: number): RuleResult {
  return store.transaction((): RuleResult => {
    const current = store.getType(typeKey);
    if (!current) return refuse(`There's no type with the key "${typeKey}".`);
    if (version !== current.version) {
      return refuse(`"${current.label}" changed since you opened this page, so no values were removed.`);
    }
    const field = current.fields.find((f) => f.key === fieldKey);
    if (!field) return refuse(`There's no field "${fieldKey}" on this type.`);
    if (!field.hidden) {
      return refuse(`"${field.label}" is still a field of this type, so its values stay. Remove the field first.`);
    }
    store.removeValues(typeKey, fieldKey);
    const fields = current.fields.map((f) => (f.key === fieldKey ? { ...f, purged: true } : f));
    return { ok: true, type: store.updateType(typeKey, { label: current.label, fields }) };
  });
}

// Moves a field one place up or down among the ones that are there (#237). A removed one keeps its place. No entry is touched, but
// what they're called can change: that's the first field that has a name in it (entry-name.ts).
export function moveField(store: Store, typeKey: string, fieldKey: string, way: 'up' | 'down', version: number): RuleResult {
  return store.transaction((): RuleResult => {
    const current = store.getType(typeKey);
    if (!current) return refuse(`There's no type with the key "${typeKey}".`);
    // Not only for somebody else's change: the button pressed twice would move it two places.
    if (version !== current.version) {
      return refuse(`"${current.label}" changed since you opened this page, so nothing was moved. This is the order now.`);
    }
    const places = current.fields.flatMap((field, i) => (field.hidden ? [] : [i]));
    const at = places.findIndex((i) => current.fields[i]!.key === fieldKey);
    const to = places[at + (way === 'up' ? -1 : 1)];
    if (at === -1 || to === undefined) return { ok: true, type: current };
    const fields = [...current.fields];
    const from = places[at]!;
    [fields[from], fields[to]] = [fields[to]!, fields[from]!];
    return { ok: true, type: store.updateType(typeKey, { label: current.label, fields }) };
  });
}

// Turns a long text field into formatted text where it is, under the same key (#212). The one way a kind changes once there
// are entries, and there's no way back. Every word stays as it was written: what only looks like a mark gets a \ in front
// of it, in earlier saves, deleted entries and what's waiting too, or bringing one back would turn an old star into bold.
// Spaces at the start of a line and extra empty lines go, formatted text has none.
export function turnFormatted(store: Store, typeKey: string, fieldKey: string, version: number): RuleResult {
  return store.transaction((): RuleResult => {
    const current = store.getType(typeKey);
    if (!current) return refuse(`There's no type with the key "${typeKey}".`);
    if (version !== current.version) {
      return refuse(`"${current.label}" changed since you opened this page, so nothing was turned into formatted text.`);
    }
    const field = current.fields.find((f) => f.key === fieldKey);
    if (!field) return refuse(`There's no field "${fieldKey}" on this type.`);
    if (field.hidden) return refuse(`"${field.label}" was removed from this type. Bring it back first, then turn it into formatted text.`);
    if (field.kind !== 'long_text') {
      return refuse(`"${field.label}" is a ${kindName(field.kind)} field. Only long text can be turned into formatted text.`);
    }
    store.rewriteValues(typeKey, fieldKey, (value) => plainAsRich(value as string));
    const fields = current.fields.map((f) => (f.key === fieldKey ? asKind(f, 'rich_text') : f));
    return { ok: true, type: store.updateType(typeKey, { label: current.label, fields }) };
  });
}

function retargeted(fields: readonly FieldDef[], from: string, to: string): FieldDef[] {
  return fields.map((field) => (field.target === from ? { ...field, target: to } : field));
}

// What's wrong with where a type's reference fields point, given every other type as it is stored: at a type that isn't
// there, or required in a circle, so that no first entry could ever be added. `changes` is the list that was sent, to
// point at the right box. `formerKey` is the type's key before a rename.
export function referenceProblem(
  store: Store,
  type: { key: string; label: string; fields: readonly FieldDef[] },
  changes: readonly FieldChange[] = [],
  formerKey?: string,
): Refusal | undefined {
  const typeAt = (key: string): { label: string; fields: readonly FieldDef[] } | undefined => {
    if (key === type.key) return type;
    if (key === formerKey) return undefined;
    const stored = store.getType(key);
    return stored && formerKey !== undefined ? { ...stored, fields: retargeted(stored.fields, formerKey, type.key) } : stored;
  };
  const demanded = (fields: readonly FieldDef[]) => fields.filter((field) => field.kind === 'reference' && field.required && !field.hidden);

  for (const field of type.fields) {
    if (field.kind !== 'reference' || field.hidden) continue;
    const index = changes.findIndex((c) => (givenKey(c.key) ?? c.from ?? keyFromLabel(c.label)) === field.key);
    const at = (part: FieldPart): Pointer[] => (index === -1 ? [] : [{ part, change: index }]);
    if (!typeAt(field.target!)) {
      return refuse(
        `"${field.label}" points at "${field.target}", and there's no type with that key. ` +
          'Make that type first, or load it from the same file.',
        at('target'),
      );
    }
    if (!field.required) continue;

    // The shortest way from this field's target back to this type, over required references only.
    const paths: string[][] = [[field.target!]];
    const seen = new Set<string>([field.target!]);
    for (const path of paths) {
      const last = path.at(-1)!;
      if (last === type.key) {
        if (path.length === 1) {
          return refuse(
            `"${field.label}" can't be required on "${type.label}": it points back at "${type.label}", ` +
              'and the first one would have nothing to point at. Untick Required.',
            at('required'),
          );
        }
        const labels = [type.key, ...path].map((key) => `"${typeAt(key)!.label}"`);
        const needs = labels.slice(1).map((label, i) => `${labels[i]} needs an entry from ${label}`);
        const chain = needs.length === 2 ? needs.join(' and ') : `${needs.slice(0, -1).join(', ')}, and ${needs.at(-1)}`;
        return refuse(
          `Required can't be on "${field.label}": ${chain}, so ${needs.length === 2 ? 'neither' : 'none of them'} ` +
            'could be added first. Untick Required on one of them.',
          at('required'),
        );
      }
      for (const next of demanded(typeAt(last)?.fields ?? [])) {
        if (seen.has(next.target!)) continue;
        seen.add(next.target!);
        paths.push([...path, next.target!]);
      }
    }
  }
  return undefined;
}

// `stricter` is those of `fields` that an entry which is fine now could fail.
type Planned = { ok: true; fields: FieldDef[]; stricter: FieldDef[] } | Refusal;

// Turns the requested field list into the stored one, refusing what the rules forbid. Does not look at
// entries; the caller decides whether the stricter fields need that check.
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
  const stricter: FieldDef[] = [];

  for (const [index, change] of changes.entries()) {
    const at = (part: FieldPart): Pointer[] => [{ part, change: index }];
    const label = change.label.trim();
    if (label === '') return refuse('A field needs a name. Give it one, like Title.', at('label'));

    const before = change.from === undefined ? undefined : existing.find((field) => field.key === change.from);
    if (change.from !== undefined) {
      if (!before) return refuse(`There's no field "${change.from}" on this type to change.`);
      if (fromSeen.has(change.from)) return refuse(`The field "${before.label}" is listed twice. List it once.`, at('label'));
      fromSeen.add(change.from);
    }

    const key = givenKey(change.key) ?? change.from ?? keyFromLabel(label);
    if (key === undefined) return refuse(needKey(label), at('key'));
    const problem = keyProblem(key);
    if (problem) return refuse(problem, at('key'));

    const renamed = before !== undefined && key !== before.key;
    if (renamed && hasEntries) {
      return refuse(
        `The key of "${before.label}" is "${before.key}" and is frozen, because the type already has entries. ` +
          `Keys can be changed only until a type gets its first entry. Keep "${before.key}" and change the label instead.`,
        at('key'),
      );
    }
    if (before === undefined || renamed) {
      if (used.has(key)) {
        return refuse(
          `The key "${key}" is already used on this type, or was used by a removed field. Keys are never reused, ` +
            'so pick another key for this field.',
          at('key'),
        );
      }
    }
    if (keysSeen.has(key)) return refuse(`The key "${key}" is used by two fields. Give one of them another key.`, at('key'));
    keysSeen.add(key);

    if (!isKind(change.kind)) return refuse(notAKind(label, change.kind), at('kind'));
    // So there's no type a script can't add to, or one nobody can paste into (#120). It can be allowed later.
    if (change.kind === 'picture' && change.required) {
      return refuse(`"${label}" is a picture, and a picture can't be required yet. Untick Required.`, at('required'));
    }
    if (before?.kind === 'long_text' && change.kind === 'rich_text' && hasEntries) {
      return refuse(
        `"${before.label}" is a long text field here, and a type with entries doesn't change its kind like this. It can be turned into ` +
          `formatted text first: open the type, then "${before.label}", and press "Turn into formatted text".`,
        at('kind'),
      );
    }
    // Mostly a type file saved before the turn. A new field here would leave the words behind in the one that's removed.
    if (before?.kind === 'rich_text' && change.kind === 'long_text' && hasEntries) {
      return refuse(
        `"${before.label}" is formatted text here and long text in what you're loading, and formatted text isn't turned back. ` +
          `If the file is from before "${before.label}" was turned, save a new one: on the sallimmang it came from, turn ` +
          `"${before.label}" into formatted text if it isn't yet, then save its types to a file again.`,
        at('kind'),
      );
    }
    if (before !== undefined && change.kind !== before.kind && hasEntries) {
      return refuse(
        `"${before.label}" is a ${kindName(before.kind)} field, and its kind is frozen, because the type already has entries. ` +
          `Add a new ${kindName(change.kind)} field for this, and remove "${before.label}".`,
        at('kind'),
      );
    }

    const target = givenKey(change.target) ?? (before?.kind === 'reference' ? before.target : undefined);
    if (change.kind !== 'reference') {
      if (givenKey(change.target) !== undefined) {
        return refuse(`"${label}" isn't a reference field, so it can't point at a type. Take "target" off, or make it a reference.`, at('kind'));
      }
    } else if (target === undefined) {
      return refuse(`"${label}" is a reference, so it needs a type to point at. Give it "target", the key of that type.`, at('target'));
    } else if (before?.kind === 'reference' && target !== before.target && hasEntries) {
      return refuse(
        `"${before.label}" points at "${before.target}", and that's frozen, because the type already has entries. ` +
          `Add a new reference field for "${target}", and remove "${before.label}".`,
        at('target'),
      );
    }

    const planned = planChoices(before, change, { label, index, hasEntries });
    if (!planned.ok) return planned;
    const set = plannedSettings(label, change.kind, change, before);
    if (!set.ok) return refuse(set.problem.message, at(set.problem.name));
    const field: FieldDef = {
      key,
      label,
      kind: change.kind,
      required: change.required,
      hidden: false,
      ...(change.kind === 'reference' ? { target: target! } : {}),
      ...(planned.choices === undefined ? {} : { choices: planned.choices }),
      ...set.settings,
    };
    kept.push(field);

    // What an entry could fail: a field that is back after being removed, with whatever was kept in it, one that became
    // required, or one that lost a choice. A new optional field is none of these: no entry holds anything under a key
    // that was never used, so a big type isn't read for it (#182).
    const returns = before?.hidden === true;
    const becomesRequired = change.required && before?.required !== true;
    if (returns || becomesRequired || planned.tightens) stricter.push(field);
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
    if (field.kind === 'reference' && field.target === undefined) {
      return refuse(`"${field.label}" is a reference, so it needs a type to point at. Give it "target", the key of that type.`);
    }
    // A removed field's choices are checked like the field's own key: a bad one would block bringing the field back.
    for (const choice of field.choices ?? []) {
      const choiceProblem = keyProblem(choice.key);
      if (choiceProblem) return refuse(choiceProblem);
    }
    const choices = field.choices?.map((choice): ChoiceDef => ({ key: choice.key, label: choice.label, hidden: choice.hidden }));
    const set = plannedSettings(field.label, field.kind, field);
    if (!set.ok) return refuse(set.problem.message);
    kept.push({
      key: field.key,
      label: field.label,
      kind: field.kind,
      required: field.required,
      hidden: true,
      ...(field.kind === 'reference' ? { target: field.target! } : {}),
      ...(choices === undefined ? {} : { choices }),
      ...set.settings,
    });
  }
  return { ok: true, fields: kept, stricter };
}

// The choices of one field, as the rules keep them. Only a choice field has any. The same key rules as fields:
// unique on the field, never reused (removed ones too), frozen once the type has entries. A choice that is
// taken off the list is hidden and keeps its key; that tightens, because an entry may hold it.
function planChoices(
  before: FieldDef | undefined,
  change: FieldChange,
  where: { label: string; index: number; hasEntries: boolean },
): { ok: true; choices?: ChoiceDef[]; tightens: boolean } | Refusal {
  const at = (choice?: number): Pointer[] => [
    { part: 'choices', change: where.index, ...(choice === undefined ? {} : { choice }) },
  ];
  if (change.kind !== 'choice') {
    if ((change.choices ?? []).length > 0) {
      return refuse(`"${where.label}" isn't a choice field, so it can't have choices. Remove them, or make it a choice field.`, [
        { part: 'kind', change: where.index },
      ]);
    }
    return { ok: true, tightens: false };
  }

  const existing = before?.choices ?? [];
  const listed: ChoiceChange[] =
    change.choices ?? existing.filter((choice) => !choice.hidden).map((choice) => ({ from: choice.key, label: choice.label }));
  // Every key this field has ever used, removed choices included.
  const used = new Set(existing.map((choice) => choice.key));
  const fromSeen = new Set<string>();
  const keysSeen = new Set<string>();
  const kept: ChoiceDef[] = [];
  // Every choice that can't make a key is named at once, so the person fixes them all in one save.
  const keyless: { label: string; choice: number }[] = [];
  let tightens = false;

  // The same name on two lines: the second one is named, so the person clears one of the two. A line with its own key
  // is a choice on purpose (Bread and bread_2), so it's let through, and so is a saved line (it carries `from`, and
  // its key comes from the list, not the box).
  const names = new Set<string>();
  for (const [choiceIndex, choice] of listed.entries()) {
    const name = choice.label.trim().toLowerCase();
    if (name === '') continue;
    if (names.has(name) && choice.from === undefined && givenKey(choice.key) === undefined) {
      return refuse(`"${choice.label.trim()}" is on the list twice. Clear one of the two.`, at(choiceIndex));
    }
    names.add(name);
  }

  for (const [choiceIndex, choice] of listed.entries()) {
    const label = choice.label.trim();
    if (label === '') {
      return refuse(`A choice of "${where.label}" needs a name. Give it one, like Soup, or remove the choice.`, at(choiceIndex));
    }
    const was = choice.from === undefined ? undefined : existing.find((c) => c.key === choice.from);
    if (choice.from !== undefined) {
      if (!was) return refuse(`There's no choice "${choice.from}" on "${where.label}" to change.`, at(choiceIndex));
      if (fromSeen.has(choice.from)) return refuse(`The choice "${was.label}" is listed twice. List it once.`, at(choiceIndex));
      fromSeen.add(choice.from);
    }

    const key = givenKey(choice.key) ?? choice.from ?? keyFromLabel(label);
    // A line typed with the name of a choice taken off the list, with the key it makes or with none it can make: the
    // person wants that choice back. This comes before the keyless list, so a removed 밥 is brought back, not re-keyed.
    const removed =
      was === undefined
        ? existing.find((c) => c.hidden && c.label.toLowerCase() === label.toLowerCase() && (key === undefined || c.key === key))
        : undefined;
    if (removed) {
      return refuse(
        `"${removed.label}" was removed from "${where.label}" earlier. Tick Bring back ${removed.label}, and clear the line.`,
        [{ part: 'choices', change: where.index, choiceKey: removed.key }],
      );
    }
    if (key === undefined) {
      keyless.push({ label, choice: choiceIndex });
      continue;
    }
    const problem = keyProblem(key);
    if (problem) return refuse(problem, at(choiceIndex));

    const renamed = was !== undefined && key !== was.key;
    if (renamed && where.hasEntries) {
      return refuse(
        `The key of the choice "${was.label}" is "${was.key}" and is frozen, because the type already has entries. ` +
          `Keys can be changed only until a type gets its first entry. Keep "${was.key}" and change the label instead.`,
        at(choiceIndex),
      );
    }
    if ((was === undefined || renamed) && used.has(key)) {
      return refuse(
        `The choice key "${key}" is already used on "${where.label}", or was used by a removed choice. Keys are never reused, ` +
          'so pick another key for this choice.',
        at(choiceIndex),
      );
    }
    if (keysSeen.has(key)) return refuse(`The choice key "${key}" is used by two choices. Give one of them another key.`, at(choiceIndex));
    keysSeen.add(key);
    kept.push({ key, label, hidden: false });
  }

  if (keyless.length === 1) {
    const only = keyless[0]!;
    return refuse(needChoiceKey(only.label), [{ part: 'choices', change: where.index, choice: only.choice, keyBox: true }]);
  }
  if (keyless.length > 1) {
    const names = keyless.map((c) => `"${c.label}"`).join(', ');
    return refuse(
      `${keyless.length} choices need a key, because one can't be made from these names: ${names}. ` +
        'Type one for each: lowercase letters, numbers and underscores, starting with a letter, like rice.',
      keyless.map((c) => ({ part: 'choices', change: where.index, choice: c.choice, keyBox: true })),
    );
  }

  // Choices not listed are taken off the list, so they're hidden. One that was on the list before tightens.
  for (const choice of existing) {
    if (fromSeen.has(choice.key)) continue;
    if (!choice.hidden) tightens = true;
    kept.push({ ...choice, hidden: true });
  }
  for (const removedChoice of change.removedChoices ?? []) {
    if (used.has(removedChoice.key)) continue;
    const problem = keyProblem(removedChoice.key);
    if (problem) return refuse(problem, at());
    if (keysSeen.has(removedChoice.key)) {
      return refuse(`The choice key "${removedChoice.key}" is used by two choices. Give one of them another key.`, at());
    }
    keysSeen.add(removedChoice.key);
    kept.push({ key: removedChoice.key, label: removedChoice.label, hidden: true });
  }

  if (!kept.some((choice) => !choice.hidden)) {
    return refuse(`"${where.label}" is a choice field with no choices. Add at least one, or remove the field.`, at());
  }
  return { ok: true, choices: kept, tightens };
}

function needChoiceKey(label: string): string {
  return (
    `The choice "${label}" needs a key, and one can't be made from it. Type one: lowercase letters, numbers and underscores, ` +
    'starting with a letter, like rice. You can change it until the type has its first entry.'
  );
}

// The tightening check: would every entry still pass? Only the fields that became stricter are asked, since every entry
// passes the rest as it is (rule 5), and looking up what 60,000 references point at is most of the wait. Returns a
// refusal naming the entries, or undefined when all of them pass.
function entriesBlocking(
  store: Store,
  type: string,
  stricter: readonly FieldDef[],
  existing: readonly FieldDef[],
  changes: readonly FieldChange[],
): RuleResult | undefined {
  // A choice this save takes off the list, by field key and choice key. An entry that still holds one is named
  // by the removal, not by the rule that stops it.
  const taken = new Map<string, Map<string, { label: string; ids: string[] }>>();
  for (const field of stricter) {
    const was = existing.find((f) => f.key === field.key);
    const gone = (field.choices ?? []).filter((choice) => choice.hidden && was?.choices?.some((c) => c.key === choice.key && !c.hidden));
    if (gone.length > 0) taken.set(field.key, new Map(gone.map((choice) => [choice.key, { label: choice.label, ids: [] }])));
  }

  const entries = store.allEntries(type);
  const failing = new Map<string, { messages: string[]; ids: string[] }>();
  for (const entry of entries) {
    for (const [fieldKey, choices] of taken) {
      const value = entry.data[fieldKey];
      const hit = typeof value === 'string' ? choices.get(value) : undefined;
      if (hit) hit.ids.push(entry.id);
    }
    const result = validateEntry(stricter, {}, entry.data, lookupIn(store));
    if (result.ok) continue;
    for (const error of result.fields) {
      const value = entry.data[error.key];
      if (typeof value === 'string' && taken.get(error.key)?.has(value)) continue;
      const found = failing.get(error.key) ?? { messages: [], ids: [] };
      found.messages.push(error.message);
      found.ids.push(entry.id);
      failing.set(error.key, found);
    }
  }
  if (failing.size === 0 && [...taken.values()].every((choices) => [...choices.values()].every((c) => c.ids.length === 0))) {
    return undefined;
  }

  const sentences: string[] = [];
  const ids = new Set<string>();
  const pointers: Pointer[] = [];
  for (const [fieldKey, choices] of taken) {
    const changeIndex = changes.findIndex((c) => (givenKey(c.key) ?? c.from ?? keyFromLabel(c.label)) === fieldKey);
    for (const [choiceKey, { label, ids: holders }] of choices) {
      if (holders.length === 0) continue;
      const count = new Set(holders).size;
      for (const id of holders) ids.add(id);
      if (changeIndex !== -1) pointers.push({ part: 'choices', change: changeIndex, choiceKey });
      const phrase = count === 1 ? '1 entry has it' : `${count} entries have it`;
      sentences.push(`"${label}" can't be removed yet: ${phrase}. Pick something else on those entries, then remove it.`);
    }
  }
  for (const [fieldKey, found] of failing) {
    const changeIndex = changes.findIndex((c) => (givenKey(c.key) ?? c.from ?? keyFromLabel(c.label)) === fieldKey);
    const change = changeIndex === -1 ? undefined : changes[changeIndex];
    const before = change?.from === undefined ? undefined : existing.find((f) => f.key === change.from);
    const label = change?.label.trim() ?? fieldKey;
    const count = new Set(found.ids).size;
    for (const id of found.ids) ids.add(id);
    const entriesPhrase = count === 1 ? '1 entry' : `${count} entries`;

    const newlyRequired = change?.required === true && (before === undefined || before.hidden || !before.required);
    const part: FieldPart =
      before?.hidden && !newlyRequired ? 'keep' : change?.kind === 'choice' && !newlyRequired ? 'choices' : 'required';
    if (changeIndex !== -1) pointers.push({ part, change: changeIndex });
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
  return { ok: false, message: sentences.join(' '), entries: [...ids], pointers };
}

// Ticking "No two the same" on a field with values (#219): each value is taken with its ends trimmed, as it will be kept.
// Refused if one is over 200 letters or can't be read (those have no row to look up, or can't be looked up whole), or if
// another entry holds the same one. Names up to 20 entries. Waiting changes aren't looked at here; publishing checks them.
function doubledValues(store: Store, type: string, field: FieldDef): Refusal | undefined {
  const groups = new Map<string, string[]>();
  const long: string[] = [];
  const unreadable: string[] = [];
  for (const { id, value } of store.textValues(type, field.key)) {
    const plain = value.trim();
    if (!plain.isWellFormed()) unreadable.push(id);
    else if ([...plain].length > UNIQUE_LETTERS) long.push(id);
    else {
      const ids = groups.get(plain);
      if (ids) ids.push(id);
      else groups.set(plain, [id]);
    }
  }
  const shown = (ids: string[]) => ids.slice(0, 20);
  for (const [ids, what] of [
    [long, `more than ${UNIQUE_LETTERS} letters in it`],
    [unreadable, `a character that can't be read`],
  ] as const) {
    if (ids.length === 0) continue;
    const one = ids.length === 1;
    return {
      ok: false,
      message:
        `"${field.label}" can't be "No two the same" yet: ${one ? '1 entry has' : `${ids.length} entries have`} ${what}. ` +
        `${one ? 'Change it' : 'Change them'}, then tick it.`,
      entries: shown(ids),
      pointers: [],
    };
  }
  const doubled = [...groups].filter(([, ids]) => ids.length > 1);
  if (doubled.length === 0) return undefined;
  const count = doubled.reduce((sum, [, ids]) => sum + ids.length, 0);
  // The page lists each value with its entries (`groups`), so the message doesn't repeat them.
  return {
    ok: false,
    message:
      `"${field.label}" can't be "No two the same" yet: ${count === 1 ? '1 entry has' : `${count} entries have`} a value that ` +
      'another one has too. Change them, then tick it.',
    entries: [],
    groups: doubled.slice(0, 20).map(([value, ids]) => ({ value, entries: shown(ids), more: Math.max(0, ids.length - 20) })),
    moreGroups: Math.max(0, doubled.length - 20),
    pointers: [],
  };
}

function refuse(message: string, pointers: Pointer[] = []): Refusal {
  return { ok: false, message, entries: [], pointers };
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
  const kinds = FIELD_KINDS.map(kindName);
  const list = kinds.length > 1 ? `${kinds.slice(0, -1).join(', ')}, or ${kinds[kinds.length - 1]}` : kinds.join('');
  return `"${label}" has the kind "${kind}", which isn't one of ${list}.`;
}

// What a person reads for a kind. The stored name is for scripts.
export function kindName(kind: string): string {
  if (kind === 'long_text') return 'long text';
  if (kind === 'rich_text') return 'formatted text';
  if (kind === 'yes_no') return 'yes/no';
  if (kind === 'date_time') return 'date and time';
  return kind;
}

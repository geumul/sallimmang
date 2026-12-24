// Writing entries, for the API and the admin forms alike, so there is one order of checks: the type,
// then the version, then the validator. The type and the entry are read in the same transaction as the write.

import { isDeepStrictEqual } from 'node:util';
import { entryName, listNames } from './entry-name.ts';
import { markOf } from './marks.ts';
import { picturesIn, withPictureIds } from './rich-text.ts';
import { canOpen, type Data, type Entry, type Opens, type Store, type TypeRecord, type Writer } from './store.ts';
import { isPicture, validateEntry, type FieldError, type Lookup, type Validation } from './validate.ts';

export type Refusal =
  | { ok: false; reason: 'no-type' }
  | { ok: false; reason: 'no-entry' }
  | { ok: false; reason: 'stale'; currentVersion: number }
  | { ok: false; reason: 'invalid'; message: string; fields: FieldError[] };

// The most entries a refusal names for one field. The rest are counted.
const NAMED = 50;

// The entries that point at the one somebody wants to delete through one field of one type.
export type PointingGroup = {
  // The whole line is `says`, then `lead` and the names. In pieces, so a page can link each name.
  says: string;
  lead: string;
  more: number;
  type: string;
  field: string;
  // They point at it in what isn't published yet.
  waiting: boolean;
  // The field was removed from its type, so the way out is to remove its values.
  removed: boolean;
  count: number;
  // The first of them, by name.
  entries: { id: string; name: string }[];
};

export type PointedAt = {
  ok: false;
  reason: 'pointed-at';
  // The one being deleted: its type, its id, and what it's called.
  type: string;
  id: string;
  name: string;
  groups: PointingGroup[];
  // How many entries point at it that the caller can't open: of other types, or never published. They're in no group: a count is
  // all that's said.
  unseen: number;
};

export function lookupIn(store: Store): Lookup {
  return (type, id) => ({ label: store.getType(type)?.label ?? type, found: store.getEntry(type, id) !== undefined });
}

// A picture somebody sends has to be one that's kept for this field. A held one is dropped after a day. One in formatted
// text (#180) can also be another entry's, to be copied, if whoever sends it can open the type it's in: `opens`. To
// somebody who can't, it's the same as one that isn't there. `entry` is the id the data is for, if it has one.
export function withPictures(store: Store, type: TypeRecord, checked: Validation, entry?: string, opens: Opens = 'every'): Validation {
  if (!checked.ok) return checked;
  const gone = type.fields.flatMap((field): FieldError[] => {
    if (field.hidden || !Object.hasOwn(checked.data, field.key)) return [];
    const value = checked.data[field.key];
    if (field.kind === 'rich_text' && typeof value === 'string') {
      const lost = picturesIn(value).find((id) => {
        const info = store.pictureInfo(id);
        if (info && canOpen(opens, info.type)) return false;
        return entry === undefined || store.pictureCopy(entry, field.key, id) === undefined;
      });
      return lost === undefined ? [] : [{ key: field.key, message: textPictureGone(field.label, lost) }];
    }
    if (field.kind !== 'picture' || !isPicture(value)) return [];
    const kept = store.pictureInfo(value.id);
    if (kept && kept.type === type.key && kept.field === field.key) return [];
    return [{ key: field.key, message: pictureGone(field.label) }];
  });
  if (gone.length === 0) return checked;
  const count = gone.length === 1 ? '1 field needs' : `${gone.length} fields need`;
  return { ok: false, message: `Not saved: ${count} fixing.`, fields: gone };
}

export function textPictureGone(label: string, id: string): string {
  return `"${label}" has a picture that isn't here. Take out the line with "picture:${id}" in it, or copy it again from where you got it.`;
}

// A text that was copied from another entry is sent again as it was, say by a second press. It means the copies that the
// first one made, and is compared as that.
export function copiedData(store: Store, type: TypeRecord, entry: string, sent: unknown): unknown {
  if (typeof sent !== 'object' || sent === null || Array.isArray(sent)) return sent;
  const rich = new Set(type.fields.filter((field) => field.kind === 'rich_text').map((field) => field.key));
  return Object.fromEntries(
    Object.entries(sent).map(([key, value]): [string, unknown] => [key, rich.has(key) ? copiedText(store, entry, key, value) : value]),
  );
}

export function copiedBoxes<B extends SentBox>(store: Store, type: TypeRecord, entry: string, boxes: readonly B[]): B[] {
  const rich = new Set(type.fields.filter((field) => field.kind === 'rich_text').map((field) => field.key));
  return boxes.map((box) =>
    rich.has(box.key) ? { ...box, text: copiedText(store, entry, box.key, box.text) as string, value: copiedText(store, entry, box.key, box.value) } : box,
  );
}

function copiedText(store: Store, entry: string, field: string, value: unknown): unknown {
  if (typeof value !== 'string') return value;
  const copies = new Map<string, string>();
  for (const id of picturesIn(value)) {
    const copy = store.pictureCopy(entry, field, id);
    if (copy !== undefined) copies.set(id, copy);
  }
  return withPictureIds(value, copies);
}

export function pictureGone(label: string): string {
  return `The picture you picked for "${label}" was only held for a day. Pick it again.`;
}

// "No two the same" (#219): a value another entry of this type already holds is refused, and that entry is named. The
// validator can't ask the database, so this runs in the caller's transaction, after it. Every write of this type is
// checked here, the form's, the API's, a paste's, a clash save's, a bringing back and a Publish's. A writer gets here
// only if the type is one it opens (api.ts), so naming the other entry is allowed.
// `back`: the data of a removed entry being brought back. A value that is the one it had says so ("was"); one typed
// instead gets the usual line.
export function doubledRefusal(store: Store, type: TypeRecord, data: Data, except?: string, back?: Data): Refusal | undefined {
  const fields = type.fields.flatMap((field): FieldError[] => {
    const value = data[field.key];
    if (!field.unique || field.hidden || typeof value !== 'string') return [];
    const other = store.holderOf(type.key, field.key, value, except);
    if (!other) return [];
    const name = entryName(store, type, other, 'every');
    const was = back !== undefined && back[field.key] === value;
    const before = was
      ? `"${field.label}" was "${value}", which another ${type.label} has now: `
      : `Another ${type.label} has the ${field.label} "${value}" already: `;
    const after = was ? '. Change it here, or change that one first.' : '. Change yours, or change that one first.';
    return [{ key: field.key, message: before + name + after, entry: { id: other.id, before, name, after } }];
  });
  if (fields.length === 0) return undefined;
  const count = fields.length === 1 ? '1 field needs' : `${fields.length} fields need`;
  return { ok: false, reason: 'invalid', message: `Not saved: ${count} fixing.`, fields };
}

// `unchanged`: a plain Save that had nothing of its own left to save. Nothing is written, and `entry` is what's there.
// Not set when what the person changed is already in (a second press): that one is saved, and is said so.
// `moved`: the fields the other person changed and were kept (#127 clause 9). `theirs` is the version their save made, when
// that was the one save since the form was opened; otherwise it's not set and the save is said to be someone's.
export type Moved = { keys: string[]; theirs?: number };
// Both changed a field, to different things, and the person hasn't said which one to keep (#127 clause 2). Nothing is saved.
// `clashes` are the fields; `kept` are the ones only the other person changed, which the screen shows as they are saved.
export type Clashed = { ok: false; reason: 'clash'; currentVersion: number; clashes: string[]; kept: string[] };
export type Saved = { ok: true; type: TypeRecord; entry: Entry; unchanged?: boolean; moved?: Moved } | Refusal;
// What a merge gives: a save, a refusal, or a clash the person has to answer first. Only the admin's form merges (#127).
export type Merged = Saved | Clashed;

// `id` is the one an add form carries. The same data under it again is Add pressed twice: nothing is written, and
// the entry that's there is the answer. Other data under it is somebody's typing, so it's saved as a new entry.
export function createEntry(store: Store, typeKey: string, sent: unknown, id?: string, by?: Writer, opens: Opens = 'every'): Saved {
  return store.transaction((): Saved => {
    const type = store.getType(typeKey);
    if (!type) return { ok: false, reason: 'no-type' };
    const meant = id === undefined ? sent : copiedData(store, type, id, sent);
    const checked = withPictures(store, type, validateEntry(type.fields, meant, {}, lookupIn(store)), id, opens);
    if (!checked.ok) return { ...checked, reason: 'invalid' };
    const there = id === undefined ? undefined : store.getEntry(typeKey, id);
    // Compared as it would be stored: JSON writes -0 as 0.
    if (there && isDeepStrictEqual(there.data, JSON.parse(JSON.stringify(checked.data)))) {
      return { ok: true, type, entry: there };
    }
    const twice = doubledRefusal(store, type, checked.data);
    if (twice) return twice;
    return { ok: true, type, entry: store.createEntry(typeKey, checked.data, id, by) };
  });
}

// `sent` holds only the fields being changed.
export function updateEntry(
  store: Store,
  typeKey: string,
  id: string,
  version: number,
  sent: unknown,
  by?: Writer,
  opens: Opens = 'every',
): Saved {
  return store.transaction((): Saved => {
    const type = store.getType(typeKey);
    if (!type) return { ok: false, reason: 'no-type' };
    const current = store.getEntry(typeKey, id);
    if (!current) return { ok: false, reason: 'no-entry' };
    // Before the validator: what a stale caller sent was written against values that are gone.
    if (current.version !== version) return { ok: false, reason: 'stale', currentVersion: current.version };
    const checked = withPictures(store, type, validateEntry(type.fields, sent, current.data, lookupIn(store)), id, opens);
    if (!checked.ok) return { ...checked, reason: 'invalid' };
    const twice = doubledRefusal(store, type, checked.data, id);
    if (twice) return twice;
    const written = store.updateEntry(typeKey, id, version, checked.data, by);
    if (!written.ok) {
      return written.reason === 'stale' ? written : { ok: false, reason: 'no-entry' };
    }
    return { ok: true, type, entry: written.entry };
  });
}

// One box the admin's form sent: what it says (`text`), what it was opened on (`opened`, its mark, absent if the
// form sent none), and the value the validator reads.
// `pick` is what the clash screen was answered with, and `shown` the mark of what's saved then (`shown` absent when the screen wasn't
// shown). A pick counts only while what's saved is still `shown`: if it has moved on, the question is asked again.
// `kept` is there when the clash screen put theirs in this box (`k_<key>`). `opened` is the mark of that by then. It only decides
// what the saved page says, never what's saved.
export type SentBox = { key: string; text: string; value: unknown; opened?: string; pick?: 'yours' | 'theirs'; shown?: string; kept?: string };

// A plain Save from a form that was opened on an older version (#127). Each box is compared by mark with what it was
// opened on and with what's saved now, in the same transaction as the write:
//   - saved now is what the form showed, and the box changed: mine, saved;
//   - saved now changed since, and the box is still what the form showed: theirs, kept;
//   - both changed it, to the same thing: nothing to do;
//   - both changed it, to different things: a clash. Nothing is saved; the clash screen asks which one to keep, unless it was
//     answered already for what's saved now (SentBox.pick).
// A box with no mark is refused as stale: nothing is guessed about it.
export function mergeEntry(
  store: Store,
  typeKey: string,
  id: string,
  // The version the form was opened at.
  version: number,
  boxes: readonly SentBox[],
  // What the form would show for an entry, so each mark is of what a person saw.
  shownOf: (entry: Entry) => Map<string, string>,
  by?: Writer,
): Merged {
  return store.transaction((): Merged => {
    const type = store.getType(typeKey);
    if (!type) return { ok: false, reason: 'no-type' };
    const current = store.getEntry(typeKey, id);
    if (!current) return { ok: false, reason: 'no-entry' };
    // A form with no boxes at all wasn't made by the admin's form: nothing is guessed, so it's refused.
    if (boxes.length === 0) return { ok: false, reason: 'stale', currentVersion: current.version };
    const shown = shownOf(current);
    const pairs: [string, unknown][] = [];
    const keys: string[] = [];
    const clashes: string[] = [];
    // Changed by them only, and kept: the screen shows these as they are saved.
    const theirsOnly: string[] = [];
    // Something of ours is in already (a second press): it's saved, so it's said so. Only a save with nothing of ours is quiet.
    let ours = false;
    for (const box of copiedBoxes(store, type, id, boxes)) {
      if (box.opened === undefined) return { ok: false, reason: 'stale', currentVersion: current.version };
      const there = markOf(shown.get(box.key) ?? '');
      const mine = markOf(box.text);
      // The clash screen asked about this one, so its answer decides, whatever the box was opened on. Nothing picked, or theirs
      // has moved on since it was shown: asked again.
      if (box.shown !== undefined && mine !== there) {
        if (box.shown !== there || box.pick === undefined) clashes.push(box.key);
        else if (box.pick === 'theirs') keys.push(box.key);
        else {
          pairs.push([box.key, box.value]);
          ours = true;
        }
        continue;
      }
      if (box.opened === there) {
        if (mine !== box.opened) {
          pairs.push([box.key, box.value]);
          ours = true;
        } else if (box.kept !== undefined) {
          // The clash screen put theirs in this box, and it was left at that: the saved page says so.
          keys.push(box.key);
          theirsOnly.push(box.key);
        }
        continue;
      }
      if (mine === box.opened) {
        keys.push(box.key);
        theirsOnly.push(box.key);
        continue;
      }
      if (mine === there) {
        ours = true;
        continue;
      }
      clashes.push(box.key);
    }
    if (clashes.length > 0) {
      return { ok: false, reason: 'clash', currentVersion: current.version, clashes, kept: theirsOnly };
    }
    // Only what's theirs was left: nothing of ours to save, so nothing is written (no new version, no name on it).
    const moved: Moved | undefined = keys.length === 0 ? undefined : { keys, theirs: current.version === version + 1 ? current.version : undefined };
    if (pairs.length === 0) return { ok: true, type, entry: current, unchanged: !ours, moved };
    const checked = withPictures(store, type, validateEntry(type.fields, Object.fromEntries(pairs), current.data, lookupIn(store)), id);
    if (!checked.ok) return { ...checked, reason: 'invalid' };
    const twice = doubledRefusal(store, type, checked.data, id);
    if (twice) return twice;
    const written = store.updateEntry(typeKey, id, current.version, checked.data, by);
    if (!written.ok) {
      return written.reason === 'stale' ? written : { ok: false, reason: 'no-entry' };
    }
    return { ok: true, type, entry: written.entry, moved };
  });
}

// `opens` is what the caller can open, and decides what a refusal may say. The admin's is 'every', and so is that of a token for every
// type. Only the admin gets `unpublished`: the names of entries that were never published.
export function deleteEntry(
  store: Store,
  typeKey: string,
  id: string,
  version: number,
  opens: Opens,
  by?: Writer,
  unpublished = false,
): { ok: true } | Refusal | PointedAt {
  return store.transaction((): { ok: true } | Refusal | PointedAt => {
    if (!store.getType(typeKey)) return { ok: false, reason: 'no-type' };
    const current = store.getEntry(typeKey, id);
    if (!current) return { ok: false, reason: 'no-entry' };
    // Before what points at it: someone working from an old copy is told to look again first.
    if (current.version !== version) return { ok: false, reason: 'stale', currentVersion: current.version };
    const pointed = pointingAt(store, current, opens, unpublished);
    if (pointed.groups.length > 0 || pointed.unseen > 0) return { ok: false, reason: 'pointed-at', ...pointed };
    const deleted = store.deleteEntry(typeKey, id, version, by);
    if (deleted.ok) return deleted;
    return deleted.reason === 'stale' ? deleted : { ok: false, reason: 'no-entry' };
  });
}

// Deletes a new entry that isn't published. Only what isn't either can point at it.
export function deleteNewEntry(store: Store, typeKey: string, id: string, version: number, by?: Writer): { ok: true } | Refusal | PointedAt {
  return store.transaction((): { ok: true } | Refusal | PointedAt => {
    const waiting = store.getWaiting(typeKey, id);
    const current = store.getNewEntry(typeKey, id);
    if (!waiting || !current) return { ok: false, reason: 'no-entry' };
    if (waiting.version !== version) return { ok: false, reason: 'stale', currentVersion: waiting.version };
    const pointed = pointingAt(store, current, 'every', true);
    if (pointed.groups.length > 0) return { ok: false, reason: 'pointed-at', ...pointed };
    return store.deleteNewEntry(typeKey, id, version, by).ok ? { ok: true } : { ok: false, reason: 'no-entry' };
  });
}

// Brings a deleted entry back as it was, with `sent` on top for what no longer fits. It goes through the validator
// like any save. `version` is the one it had when it was deleted.
export function restoreEntry(store: Store, typeKey: string, id: string, version: number, sent: unknown, by?: Writer): Saved {
  return store.transaction((): Saved => {
    const type = store.getType(typeKey);
    if (!type) return { ok: false, reason: 'no-type' };
    const deleted = store.getDeleted(typeKey, id);
    if (!deleted) return { ok: false, reason: 'no-entry' };
    if (deleted.entry.version !== version) return { ok: false, reason: 'stale', currentVersion: deleted.entry.version };
    const lookup = lookupIn(store);
    // It may point at itself, and it isn't there yet.
    const checked = withPictures(
      store,
      type,
      validateEntry(type.fields, sent, stillThere(store, type, deleted.entry), (target, at) =>
        target === typeKey && at === id ? { ...lookup(target, at), found: true } : lookup(target, at),
      ),
      id,
    );
    if (!checked.ok) return { ...checked, reason: 'invalid' };
    const twice = doubledRefusal(store, type, checked.data, id, deleted.entry.data);
    if (twice) return twice;
    const written = store.restoreEntry(typeKey, id, version, checked.data, by);
    if (!written.ok) {
      return written.reason === 'stale' ? written : { ok: false, reason: 'no-entry' };
    }
    return { ok: true, type, entry: written.entry };
  });
}

// What was deleted, without what removed fields pointed at that has gone since. Nobody sees those fields, so there's
// nobody to ask. A field the form shows is left as it was, for the validator to refuse.
function stillThere(store: Store, type: TypeRecord, entry: Entry): Data {
  const gone = type.fields.filter((field) => {
    if (!field.hidden || field.kind !== 'reference' || !Object.hasOwn(entry.data, field.key)) return false;
    const at = entry.data[field.key];
    return typeof at === 'string' && at !== entry.id && !store.getEntry(field.target!, at);
  });
  return Object.fromEntries(Object.entries(entry.data).filter(([key]) => !gone.some((field) => field.key === key)));
}

export function pointingSentence({ says, lead, entries, more }: PointingGroup): string {
  return `${says} ${lead} ${entries.map((entry) => entry.name).join(', ')}${more > 0 ? `, and ${more} more` : ''}.`;
}

// The whole refusal, for a caller that gets it as text.
export function pointedSentence({ type, id, name, groups, unseen }: PointedAt): string {
  const seen = groups.map(pointingSentence);
  if (unseen === 0) return seen.join(' ');
  const one = unseen === 1;
  const also = seen.length > 0;
  const rest =
    `${also ? '' : 'Not deleted: '}${one ? '1 entry' : `${unseen} entries`} this token can't see ` +
    `${also ? 'also ' : ''}${one ? 'points' : 'point'} at "${name}". ` +
    // By address, not by name: the admin may call it something else, when the token's name for it can't borrow (#95).
    `Try deleting it in the admin, at /admin/types/${type}/entries/${id}/delete: the page there says what to do.`;
  return [...seen, rest].join(' ');
}

// One group for each type and field that points at the entry, and a bare count of the entries the caller can't open.
function pointingAt(store: Store, target: Entry, opens: Opens, unpublished: boolean): Omit<PointedAt, 'ok' | 'reason'> {
  const found = new Map<string, { type: string; field: string; ids: string[]; waiting: boolean }>();
  // By id: an entry that points through two fields is one entry.
  const unseen = new Set<string>();
  for (const { type, field, id, waiting } of store.referrers(target.id)) {
    if (!canOpen(opens, type) || (waiting === 'new' && !unpublished)) {
      unseen.add(id);
      continue;
    }
    const at = JSON.stringify([type, field, waiting !== undefined]);
    const group = found.get(at) ?? { type, field, ids: [], waiting: waiting !== undefined };
    group.ids.push(id);
    found.set(at, group);
  }
  const name = entryName(store, store.getType(target.type)!, target, opens);
  const groups = [...found.values()].map(({ type: typeKey, field: fieldKey, ids, waiting }) => {
    const type = store.getType(typeKey)!;
    const field = type.fields.find((f) => f.key === fieldKey)!;
    const listed = ids.slice(0, NAMED).map((id) => store.getEntry(typeKey, id) ?? store.getNewEntry(typeKey, id)!);
    // In brackets, not after a comma: the sentence puts commas between entries.
    const names = listNames(store, type, listed, opens, (name, next) => `${name} (${next})`);
    const entries = listed.map(({ id }, i) => ({ id, name: names[i]! }));
    const count = ids.length;
    const more = count - entries.length;
    const one = count === 1;
    const found = `Not deleted: ${one ? '1 entry points' : `${count} entries point`} at "${name}" through "${field.label}"${field.hidden ? ', a removed field' : ''}${field.hidden && waiting ? ',' : ''}${waiting ? " in what isn't published yet" : ''}`;
    // What to do comes before the names: a screen reader reads each linked name twice, and there can be 50 (#57).
    // Nobody can change a removed field on the entry form, so its way out is to remove the values.
    const says = field.hidden
      ? `${found}. Remove the values of "${field.label}", then delete. ` +
        `That takes "${field.label}" out of every ${type.label} entry, not only ${one ? 'this one' : 'these'}, and can't be undone.`
      : // An app only writes what's published, so it can't do this by itself.
        `${found}. Change ${one ? 'it' : 'them'} ${waiting && !unpublished ? 'in the admin ' : ''}first, then delete.`;
    const lead = one ? 'It is:' : 'They are:';
    return { says, lead, more, type: typeKey, field: fieldKey, waiting, removed: field.hidden, count, entries };
  });
  return { type: target.type, id: target.id, name, groups, unseen: unseen.size };
}

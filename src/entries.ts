// Writing entries, for the API and the admin forms alike, so there is one order of checks: the type,
// then the version, then the validator. The type and the entry are read in the same transaction as the write.

import { entryName } from './entry-name.ts';
import type { Entry, Store, TypeRecord } from './store.ts';
import { validateEntry, type FieldError, type Lookup } from './validate.ts';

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
  // The field was removed from its type, so the way out is to remove its values.
  removed: boolean;
  count: number;
  // The first of them, by name.
  entries: { id: string; name: string }[];
};

export type PointedAt = { ok: false; reason: 'pointed-at'; groups: PointingGroup[] };

export function lookupIn(store: Store): Lookup {
  return (type, id) => ({ label: store.getType(type)?.label ?? type, found: store.getEntry(type, id) !== undefined });
}

export type Saved = { ok: true; type: TypeRecord; entry: Entry } | Refusal;

export function createEntry(store: Store, typeKey: string, sent: unknown): Saved {
  return store.transaction((): Saved => {
    const type = store.getType(typeKey);
    if (!type) return { ok: false, reason: 'no-type' };
    const checked = validateEntry(type.fields, sent, {}, lookupIn(store));
    if (!checked.ok) return { ...checked, reason: 'invalid' };
    return { ok: true, type, entry: store.createEntry(typeKey, checked.data) };
  });
}

// `sent` holds only the fields being changed.
export function updateEntry(store: Store, typeKey: string, id: string, version: number, sent: unknown): Saved {
  return store.transaction((): Saved => {
    const type = store.getType(typeKey);
    if (!type) return { ok: false, reason: 'no-type' };
    const current = store.getEntry(typeKey, id);
    if (!current) return { ok: false, reason: 'no-entry' };
    // Before the validator: what a stale caller sent was written against values that are gone.
    if (current.version !== version) return { ok: false, reason: 'stale', currentVersion: current.version };
    const checked = validateEntry(type.fields, sent, current.data, lookupIn(store));
    if (!checked.ok) return { ...checked, reason: 'invalid' };
    const written = store.updateEntry(typeKey, id, version, checked.data);
    if (!written.ok) {
      return written.reason === 'stale' ? written : { ok: false, reason: 'no-entry' };
    }
    return { ok: true, type, entry: written.entry };
  });
}

export function deleteEntry(store: Store, typeKey: string, id: string, version: number): { ok: true } | Refusal | PointedAt {
  return store.transaction((): { ok: true } | Refusal | PointedAt => {
    if (!store.getType(typeKey)) return { ok: false, reason: 'no-type' };
    const current = store.getEntry(typeKey, id);
    if (!current) return { ok: false, reason: 'no-entry' };
    // Before what points at it: someone working from an old copy is told to look again first.
    if (current.version !== version) return { ok: false, reason: 'stale', currentVersion: current.version };
    const groups = pointingAt(store, current);
    if (groups.length > 0) return { ok: false, reason: 'pointed-at', groups };
    const deleted = store.deleteEntry(typeKey, id, version);
    if (deleted.ok) return deleted;
    return deleted.reason === 'stale' ? deleted : { ok: false, reason: 'no-entry' };
  });
}

export function pointingSentence({ says, lead, entries, more }: PointingGroup): string {
  return `${says} ${lead} ${entries.map((entry) => entry.name).join(', ')}${more > 0 ? `, and ${more} more` : ''}.`;
}

// One group for each type and field that points at the entry.
function pointingAt(store: Store, target: Entry): PointingGroup[] {
  const found = new Map<string, { type: string; field: string; ids: string[] }>();
  for (const { type, field, id } of store.referrers(target.id)) {
    const at = JSON.stringify([type, field]);
    const group = found.get(at) ?? { type, field, ids: [] };
    group.ids.push(id);
    found.set(at, group);
  }
  const name = entryName(store.getType(target.type)!, target);
  return [...found.values()].map(({ type: typeKey, field: fieldKey, ids }) => {
    const type = store.getType(typeKey)!;
    const field = type.fields.find((f) => f.key === fieldKey)!;
    const entries = ids.slice(0, NAMED).map((id) => ({ id, name: entryName(type, store.getEntry(typeKey, id)!) }));
    const count = ids.length;
    const more = count - entries.length;
    const one = count === 1;
    const found = `Not deleted: ${one ? '1 entry points' : `${count} entries point`} at "${name}" through "${field.label}"`;
    // What to do comes before the names: a screen reader reads each linked name twice, and there can be 50 (#57).
    // Nobody can change a removed field on the entry form, so its way out is to remove the values.
    const says = field.hidden
      ? `${found}, a removed field. Remove the values of "${field.label}", then delete. ` +
        `That takes "${field.label}" out of every ${type.label} entry, not only ${one ? 'this one' : 'these'}, and can't be undone.`
      : `${found}. Change ${one ? 'it' : 'them'} first, then delete.`;
    const lead = one ? 'It is:' : 'They are:';
    return { says, lead, more, type: typeKey, field: fieldKey, removed: field.hidden, count, entries };
  });
}

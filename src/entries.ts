// Writing entries, for the API and the admin forms alike, so there is one order of checks: the type,
// then the version, then the validator. The type and the entry are read in the same transaction as the write.

import type { Entry, Store, TypeRecord } from './store.ts';
import { validateEntry, type FieldError } from './validate.ts';

export type Refusal =
  | { ok: false; reason: 'no-type' }
  | { ok: false; reason: 'no-entry' }
  | { ok: false; reason: 'stale'; currentVersion: number }
  | { ok: false; reason: 'invalid'; message: string; fields: FieldError[] };

export type Saved = { ok: true; type: TypeRecord; entry: Entry } | Refusal;

export function createEntry(store: Store, typeKey: string, sent: unknown): Saved {
  return store.transaction((): Saved => {
    const type = store.getType(typeKey);
    if (!type) return { ok: false, reason: 'no-type' };
    const checked = validateEntry(type.fields, sent);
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
    const checked = validateEntry(type.fields, sent, current.data);
    if (!checked.ok) return { ...checked, reason: 'invalid' };
    const written = store.updateEntry(typeKey, id, version, checked.data);
    if (!written.ok) {
      return written.reason === 'stale' ? written : { ok: false, reason: 'no-entry' };
    }
    return { ok: true, type, entry: written.entry };
  });
}

export function deleteEntry(store: Store, typeKey: string, id: string, version: number): { ok: true } | Refusal {
  return store.transaction((): { ok: true } | Refusal => {
    if (!store.getType(typeKey)) return { ok: false, reason: 'no-type' };
    const deleted = store.deleteEntry(typeKey, id, version);
    if (deleted.ok) return deleted;
    return deleted.reason === 'stale' ? deleted : { ok: false, reason: 'no-entry' };
  });
}

// Moving everything that uses one entry to another of its type (#278), so that two that are the same can become one. Only
// the pick changes. A published entry gets a normal save, with the one before in its earlier saves. What's waiting goes on
// waiting, with the new one in it, and nothing gets published. Earlier saves, deleted entries and thrown away changes stay
// as they were.
//
// It isn't put through the validator: the one new value is an entry that's there, looked up in the same transaction, and a
// whole entry checked again could refuse over something nobody asked to change.

import { followPublished } from './marks.ts';
import type { Box, Data, Store, Writer } from './store.ts';

// How many entries are moved before the others get a turn.
export const MOVE_LOT = 100;

export type User = { type: string; id: string };

export type MovedTo =
  // How many entries were changed, which needn't be how many used it when it started.
  | { ok: true; moved: number }
  // `gone`: the old one or the new one isn't there, or the new one was deleted on the way, with `moved` done before that.
  // `same`: they're one entry.
  // `stopped`: `stopping` said so between two lots, with `moved` done before that. Nothing is half a lot: what's left is still
  // under the link, and pressing again does the rest.
  | { ok: false; reason: 'gone' | 'same' | 'stopped'; moved: number };

// What would move from `from` to `to`, each entry once: published or waiting, through any field, removed ones too. Not `to`
// itself: it would point at itself.
export function usersOf(store: Store, from: string, to: string): User[] {
  const users = new Map(store.referrers(from).map(({ type, id }) => [id, { type, id }]));
  users.delete(to);
  return [...users.values()];
}

// `type` is the type of `from` and `to`. In lots, each its own transaction and each entry read as it is then. What comes to
// use `from` after it started stays, and another go takes it. `stopping` is asked before each lot: a stop waits for a lot, and
// docker kills after ten seconds, so a move of 20,000 can't be waited for.
export async function moveUses(
  store: Store,
  type: string,
  from: string,
  to: string,
  by: Writer | null = null,
  stopping: () => boolean = () => false,
): Promise<MovedTo> {
  if (from === to) return { ok: false, reason: 'same', moved: 0 };
  if (!store.getEntry(type, from) || !store.getEntry(type, to)) return { ok: false, reason: 'gone', moved: 0 };
  const users = usersOf(store, from, to);
  let moved = 0;
  for (let at = 0; at < users.length; at += MOVE_LOT) {
    if (stopping()) return { ok: false, reason: 'stopped', moved };
    if (at > 0) await new Promise((resolve) => setImmediate(resolve));
    const lot = store.transaction(() => {
      if (!store.getEntry(type, to)) return undefined;
      return users.slice(at, at + MOVE_LOT).filter((user) => moveOne(store, user, type, from, to, by)).length;
    });
    if (lot === undefined) return { ok: false, reason: 'gone', moved };
    moved += lot;
  }
  return { ok: true, moved };
}

// Whether there was anything to change. It may have been changed or deleted since it was listed.
function moveOne(store: Store, { type, id }: User, target: string, from: string, to: string, by: Writer | null): boolean {
  const entry = store.getEntry(type, id);
  const waiting = store.getWaiting(type, id);
  // Deleted: what waits on it comes back with it, as it was.
  if (!entry && !waiting?.isNew) return false;
  const keys = store
    .getType(type)!
    .fields.filter((field) => field.kind === 'reference' && field.target === target)
    .map((field) => field.key);
  // `hasOwn`, because `constructor` is a legal key.
  const published = (key: string): unknown => (entry && Object.hasOwn(entry.data, key) ? entry.data[key] : null);

  const out = keys.filter((key) => published(key) === from);
  const data: Data = { ...waiting?.data };
  const was: Record<string, Box> = { ...waiting?.was };
  let waits = false;
  for (const key of keys) {
    if (!Object.hasOwn(data, key)) continue;
    const before = published(key);
    if (before !== from && data[key] !== from) continue;
    if (data[key] === from) data[key] = to;
    followPublished(data, was, key, before, before === from ? to : before, entry !== undefined);
    waits = true;
  }

  if (out.length > 0) {
    const written = store.updateEntry(type, id, entry!.version, { ...entry!.data, ...Object.fromEntries(out.map((key) => [key, to])) }, by);
    // Read in this transaction, so it can't have moved.
    if (!written.ok) throw new Error(`entry ${id} moved while its pick was being moved`);
  }
  if (waits) {
    if (entry && Object.keys(data).length === 0) store.removeWaiting(id);
    // Not `changed`: each box keeps who changed it and when.
    else store.putWaiting({ type, id, isNew: !entry, data, was }, false);
  }
  return out.length > 0 || waits;
}

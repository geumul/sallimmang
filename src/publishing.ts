// Saving a change without publishing it, and publishing it (#160). `entry` is what apps get and nothing unpublished goes
// in there: what's waiting holds only the boxes that were changed, and publishing puts those on the entry as it is by
// then. A box that was published as something else meanwhile is refused, never overwritten.
//
// The entry forms call this (#200, #201). A new entry that isn't published is only what's waiting for it.

import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { copiedBoxes, copiedData, doubledRefusal, lookupIn, mergeEntry, withPictures, type Merged, type SentBox } from './entries.ts';
import { entryName } from './entry-name.ts';
import { markOf, valueMark } from './marks.ts';
import type { Box, Data, Entry, Store, Timed, TypeRecord, Waiting, Writer } from './store.ts';
import { validateEntry, type FieldError, type Lookup } from './validate.ts';

export type Refused =
  | { ok: false; reason: 'no-type' }
  | { ok: false; reason: 'no-entry' }
  // Publishing is off for this type.
  | { ok: false; reason: 'off' }
  // There's nothing to publish, throw away or bring back: somebody did already.
  | { ok: false; reason: 'nothing-waiting' }
  // Saved since the page was opened. Show it again.
  | { ok: false; reason: 'stale' }
  // These boxes were changed two ways, and nothing was written.
  | { ok: false; reason: 'clash'; keys: string[] }
  | { ok: false; reason: 'invalid'; message: string; fields: FieldError[] };

// `waiting` is what waits for the entry now, not there if nothing does.
export type Kept = { ok: true; id: string; waiting?: Waiting } | Refused;

// `hasOwn`, because `constructor` is a legal key.
const at = (data: Data, key: string): unknown => (Object.hasOwn(data, key) ? data[key] : null);
const same = (a: unknown, b: unknown): boolean => valueMark(a) === valueMark(b);

// The type, if publishing is on for it.
function publishingType(store: Store, typeKey: string): { ok: true; type: TypeRecord } | Refused {
  const type = store.getType(typeKey);
  if (!type) return { ok: false, reason: 'no-type' };
  return type.publishing ? { ok: true, type } : { ok: false, reason: 'off' };
}

// A new entry that's waiting can be pointed at by another one that's waiting. Publishing them is in order.
function lookupWaiting(store: Store): Lookup {
  const published = lookupIn(store);
  return (type, id) => {
    const found = published(type, id);
    return { ...found, found: found.found || store.getWaiting(type, id)?.isNew === true };
  };
}

// Saving without publishing refuses only what can't be kept at all. An empty required box is fine until it's published.
function checked(store: Store, type: TypeRecord, sent: Data, id: string | undefined): { ok: true; data: Data } | Refused {
  const lenient = type.fields.map((field) => ({ ...field, required: false }));
  const result = withPictures(store, type, validateEntry(lenient, sent, {}, lookupWaiting(store)), id);
  return result.ok ? result : { ...result, reason: 'invalid' };
}

// A new entry that isn't published. `id` is the one an add form carries: the same again under it is the button pressed
// twice, and anything else gets an id of its own.
export function addWaiting(store: Store, typeKey: string, sent: Data, id?: string, by: Writer | null = null): Kept {
  return store.transaction((): Kept => {
    const found = publishingType(store, typeKey);
    if (!found.ok) return found;
    const valid = checked(store, found.type, id === undefined ? sent : (copiedData(store, found.type, id, sent) as Data), id);
    if (!valid.ok) return valid;
    const data = Object.fromEntries(Object.entries(valid.data).filter(([, value]) => value !== null));
    const there = id === undefined ? undefined : store.getWaiting(typeKey, id);
    if (there?.isNew && same(there.data, data)) return { ok: true, id: there.id, waiting: there };
    // Published from this form already, and then sent again from a page that Back brought up.
    const out = id === undefined ? undefined : store.getEntry(typeKey, id);
    if (out && Object.keys({ ...out.data, ...data }).every((key) => same(at(out.data, key), at(data, key)))) return { ok: true, id: out.id };
    const wanted = id !== undefined && store.isFreeId(id) ? id : randomUUID();
    const now = new Date().toISOString();
    const was = Object.fromEntries(Object.keys(data).map((key): [string, Box] => [key, { mark: valueMark(null), by, at: now }]));
    const waiting = store.putWaiting({ type: typeKey, id: wanted, isNew: true, data, was }, true);
    return { ok: true, id: wanted, waiting };
  });
}

// Publish on the form of a new entry: kept and published, or neither. `later` is Publish later (#225): it's kept if it could be
// published, and waits. So it does if this form was sent before and has been given a time since.
export function addPublished(store: Store, typeKey: string, sent: Data, id?: string, by: Writer | null = null, later = false): Kept {
  try {
    return store.transaction((): Kept => {
      const kept = addWaiting(store, typeKey, sent, id, by);
      // Nothing waiting: it was published already.
      if (!kept.ok || !kept.waiting) return kept;
      const asking = later ? { by: SOME_TIME } : isTimed(store, kept.id) ? {} : undefined;
      const done = publish(store, typeKey, kept.id, { waiting: kept.waiting.version }, by, asking);
      if (!done.ok) throw new TakenBack(done);
      return done;
    });
  } catch (error) {
    if (error instanceof TakenBack) return error.refused as Refused;
    throw error;
  }
}

// Save, don't publish. The boxes are merged by their marks, as `mergeEntry` does, onto what the form shows: what's
// published with what's waiting on top. `shownOf` is what the form would show for an entry.
//
// A box is as for a plain Save (#127). `opened` is the mark of what it showed, which is what's waiting if anything is. `pick`
// and `shown` answer a refused Publish: the waiting one (`yours`) or what apps get (`theirs`), and the mark of what the
// screen said apps get.
export function saveWaiting(
  store: Store,
  typeKey: string,
  id: string,
  boxes: readonly SentBox[],
  shownOf: (entry: Entry) => Map<string, string>,
  by: Writer | null = null,
): Kept {
  return store.transaction((): Kept => {
    const found = publishingType(store, typeKey);
    if (!found.ok) return found;
    const entry = store.getEntry(typeKey, id);
    const waiting = store.getWaiting(typeKey, id);
    if (!entry && !waiting?.isNew) return { ok: false, reason: 'no-entry' };
    if (boxes.length === 0) return { ok: false, reason: 'stale' };

    const live = entry?.data ?? {};
    const page = entry ?? { id, type: typeKey, version: 0, data: {}, createdAt: waiting!.at, updatedAt: waiting!.at };
    const shown = shownOf({ ...page, data: { ...live, ...waiting?.data } });
    const published = shownOf({ ...page, data: live });
    const mine: [string, unknown][] = [];
    // The waiting boxes that were asked about, and are to stay.
    const picked = new Set<string>();
    // The boxes typed back to what's published. By the box's text: a script's line endings aren't a form's.
    const back = new Set<string>();
    const clashes: string[] = [];
    for (const box of copiedBoxes(store, found.type, id, boxes)) {
      if (box.opened === undefined) return { ok: false, reason: 'stale' };
      const there = markOf(shown.get(box.key) ?? '');
      const typed = markOf(box.text);
      const out = markOf(published.get(box.key) ?? '');
      // An answer counts only if the screen showed what's waiting now and what apps get now. Otherwise Publish asks again.
      const asked = waiting && Object.hasOwn(waiting.data, box.key) && box.opened === there && box.shown === out;
      if (asked && box.pick === 'theirs') {
        back.add(box.key);
        continue;
      }
      if (asked && box.pick === 'yours') picked.add(box.key);
      if (box.opened === there) {
        if (typed !== box.opened) {
          mine.push([box.key, box.value]);
          if (typed === out) back.add(box.key);
        }
      } else if (typed !== there && (typed !== box.opened || box.shown !== undefined)) {
        // Two people, one box (#127). An answer counts while what the screen showed as theirs is still there. Once it's been
        // asked, a box typed back to what it was opened on is a change too.
        if (box.shown !== there || box.pick === undefined) clashes.push(box.key);
        else if (box.pick === 'yours') {
          mine.push([box.key, box.value]);
          if (typed === out) back.add(box.key);
        }
      }
    }
    if (clashes.length > 0) return { ok: false, reason: 'clash', keys: clashes };
    const valid = checked(store, found.type, Object.fromEntries(mine), id);
    if (!valid.ok) return valid;

    const data: Data = { ...waiting?.data };
    const was: Record<string, Box> = { ...waiting?.was };
    for (const [key] of mine) data[key] = valid.data[key];
    const now = new Date().toISOString();
    for (const key of Object.keys(data)) {
      // Put back to what's published: nothing is waiting in this box any more.
      if (back.has(key) || same(data[key], at(live, key))) {
        delete data[key];
        delete was[key];
        continue;
      }
      const old = waiting && Object.hasOwn(waiting.data, key) ? waiting.was[key]! : undefined;
      const changed = !old || !same(data[key], waiting!.data[key]);
      // Only picking is an answer. Typing on in a box isn't: under a long text what apps get is folded shut, and a fix made
      // there meanwhile would go out undone with nobody asked.
      const mark = !old || picked.has(key) ? valueMark(at(live, key)) : old.mark;
      was[key] = changed ? { mark, by, at: now } : { ...old, mark };
    }

    if (entry && Object.keys(data).length === 0) {
      if (waiting) store.removeWaiting(id);
      return { ok: true, id };
    }
    // As for a save (#183): nothing different, so nothing is written, and the names and times on it stay.
    const values = waiting !== undefined && isDeepStrictEqual(data, waiting.data);
    if (values && isDeepStrictEqual(was, waiting.was)) return { ok: true, id, waiting };
    const kept = store.putWaiting({ type: typeKey, id, isNew: !entry, data, was }, !values);
    return { ok: true, id, waiting: kept };
  });
}

// Takes an entry off the site (#295): apps stop getting it, and it stays as it is, to edit. Nothing on it changes, and
// what points at it doesn't stop this. Only `publish` puts it back. `already`: somebody did, and `getUnpublished` says who.
// `lost` is the time it was set to go out at, or back on (#225), which it isn't any more.
export function unpublish(store: Store, typeKey: string, id: string, by: Writer | null = null): { ok: true; already: boolean; lost?: Timed } | Refused {
  return store.transaction((): { ok: true; already: boolean; lost?: Timed } | Refused => {
    const found = publishingType(store, typeKey);
    if (!found.ok) return found;
    if (!store.getEntry(typeKey, id)) return { ok: false, reason: 'no-entry' };
    const timed = store.getTimed(id);
    const already = !store.markUnpublished(id, by);
    return { ok: true, already, ...(timed && !timed.refused && timed.late === undefined && { lost: timed }) };
  });
}

// A fix to what's published while something waits (#356). It goes out at once and what's waiting stays, but for a box that says the same
// by then: nothing is waiting there any more. The marks stay as they are, so Publish asks about a box that was fixed under it.
// Publishing turned off meanwhile is no reason to refuse: a save goes to apps then too, which is what the page said.
export function fixPublished(
  store: Store,
  typeKey: string,
  id: string,
  version: number,
  boxes: readonly SentBox[],
  shownOf: (entry: Entry) => Map<string, string>,
  by: Writer,
): Merged | { ok: false; reason: 'unpublished' } {
  return store.transaction(() => {
    if (store.getUnpublished(id)) return { ok: false, reason: 'unpublished' };
    const fixed = mergeEntry(store, typeKey, id, version, boxes, shownOf, by);
    const waiting = store.getWaiting(typeKey, id);
    if (!fixed.ok || !waiting) return fixed;
    const left = Object.keys(waiting.data).filter((key) => !same(waiting.data[key], at(fixed.entry.data, key)));
    if (left.length === 0) store.removeWaiting(id);
    else if (left.length < Object.keys(waiting.data).length) {
      const data = Object.fromEntries(left.map((key) => [key, waiting.data[key]]));
      const was = Object.fromEntries(left.map((key) => [key, waiting.was[key]!]));
      store.putWaiting({ type: typeKey, id, isNew: false, data, was }, false);
    }
    return fixed;
  });
}

// What the page showed: the version of what's waiting, 0 for nothing, of the entry if it's been published before, and the
// `n` of its mark if it showed that it's unpublished.
export type Seen = { waiting: number; entry?: number; unpublished?: number };

// `but` is to ask as if that one went at another time, or at none. `went` is what's been found out on the way, by id.
export type Asking = { by?: string; but?: { id: string; due?: string }; went?: Map<string, boolean> };

// So many new entries in a row, each pointing at the next, are looked at. After that one that's set to go out counts as going.
const IN_A_ROW = 100;

// Whether it would go once a time is set for it, before anybody has said which: whatever it points at has till then.
export const SOME_TIME = '9999-12-31T23:59:59.999Z';

// Whether it goes out by itself later than `now` (#225). Until then Publish asks first.
export function isTimed(store: Store, id: string, now = new Date()): boolean {
  const timed = store.getTimed(id);
  return timed !== undefined && !timed.late && !timed.refused && timed.due > now.toISOString();
}

// Stricter than a Save on purpose: if any of `seen` has moved, somebody would send out what they haven't looked at. An
// unpublished entry goes back by this and nothing else, with or without something waiting.
export function publish(
  store: Store,
  typeKey: string,
  id: string,
  seen: Seen,
  by: Writer | null = null,
  // Says whether it would go, and writes nothing, not even the start of a transaction: a page asks this while it's made, and has to
  // open while the file is in use. With `by`, whether it would at that moment (#225): a new entry it points at that goes out by then
  // counts as published.
  asking?: Asking,
  // The time it was set to go out at, when it goes by itself.
  due?: string,
): Kept {
  const go = (): Kept => {
    const found = publishingType(store, typeKey);
    if (!found.ok) return found;
    const { type } = found;
    const waiting = store.getWaiting(typeKey, id);
    const entry = store.getEntry(typeKey, id);
    const mark = store.getUnpublished(id);
    if (!waiting && !(entry && mark)) return { ok: false, reason: 'nothing-waiting' };
    if (!entry && !waiting?.isNew) return { ok: false, reason: 'no-entry' };
    if ((waiting?.version ?? 0) !== seen.waiting || entry?.version !== seen.entry || mark?.n !== seen.unpublished) {
      return { ok: false, reason: 'stale' };
    }

    const live = entry?.data ?? {};
    const sent: Data = {};
    // What waits for a removed field. Nobody sees it, so there's nobody to ask: it goes along (rule 4), or what's
    // published stays.
    const carried: Data = {};
    const clashes: string[] = [];
    for (const [key, value] of Object.entries(waiting?.data ?? {})) {
      if (same(value, at(live, key))) continue;
      const field = type.fields.find((one) => one.key === key)!;
      if (valueMark(at(live, key)) !== waiting!.was[key]!.mark) {
        if (!field.hidden) clashes.push(key);
      } else if (!field.hidden) sent[key] = value;
      else if (field.kind !== 'reference' || value === null || store.getEntry(field.target!, value as string)) carried[key] = value;
    }
    if (clashes.length > 0) return { ok: false, reason: 'clash', keys: clashes };

    // Set to go out by then isn't enough: if it can't, this one can't either. Two that point at each other wait for each other.
    const went = asking?.went ?? new Map([[id, false]]);
    const goesFirst = (kind: string, one: string): boolean => {
      if (asking?.by === undefined) return false;
      const timed = store.getTimed(one);
      const due = asking.but?.id === one ? asking.but.due : timed?.refused ? undefined : timed?.due;
      const other = store.getWaiting(kind, one);
      if (due === undefined || due > asking.by || !other?.isNew) return false;
      const known = went.get(one);
      if (known !== undefined) return known;
      if (went.size > IN_A_ROW) return true;
      went.set(one, false);
      const goes = publish(store, kind, one, { waiting: other.version }, null, { by: due, but: asking.but, went }).ok;
      went.set(one, goes);
      return goes;
    };
    const unpublished = type.fields.flatMap((field): FieldError[] => {
      const target = field.kind === 'reference' ? at(sent, field.key) : null;
      if (typeof target !== 'string' || target === id || store.getEntry(field.target!, target)) return [];
      const other = store.getWaiting(field.target!, target);
      if (!other?.isNew || goesFirst(field.target!, target)) return [];
      const shape = { id: target, type: other.type, version: 0, data: other.data, createdAt: other.at, updatedAt: other.at };
      return [{ key: field.key, message: `Publish "${entryName(store, store.getType(other.type)!, shape, 'every')}" first.` }];
    });
    if (unpublished.length > 0) {
      return { ok: false, reason: 'invalid', message: unpublished.map((one) => one.message).join(' '), fields: unpublished };
    }

    const lookup = lookupIn(store);
    const result = withPictures(
      store,
      type,
      // It may point at itself, and a new one isn't there yet.
      validateEntry(type.fields, sent, live, (target, to) => {
        const there = lookup(target, to);
        return (target === typeKey && to === id) || (!there.found && goesFirst(target, to)) ? { ...there, found: true } : there;
      }),
      id,
    );
    if (!result.ok) return { ...result, reason: 'invalid' };
    const twice = doubledRefusal(store, type, result.data, id);
    if (twice) return twice;
    if (asking) return { ok: true, id, waiting };

    // First, so that the id is free for a new one.
    store.removeWaiting(id);
    store.removeUnpublished(id, by, due);
    const data = { ...result.data, ...carried };
    if (!entry) return { ok: true, id: store.createEntry(typeKey, data, id, by).id };
    const written = store.updateEntry(typeKey, id, entry.version, data, by);
    // Read in this transaction, so it can't have moved.
    if (!written.ok) throw new Error(`entry ${id} moved while it was being published`);
    return { ok: true, id };
  };
  return asking ? go() : store.transaction(go);
}

// Puts an earlier save's values on an unpublished entry (#295). An ordinary save would put them in `entry`, so here they wait
// for Publish, like anything typed. A box where something else is waiting is refused, never overwritten.
export function putBackWaiting(store: Store, typeKey: string, id: string, sent: Data, by: Writer | null = null): Kept {
  return store.transaction((): Kept => {
    const found = publishingType(store, typeKey);
    if (!found.ok) return found;
    const entry = store.getEntry(typeKey, id);
    if (!entry) return { ok: false, reason: 'no-entry' };
    const valid = checked(store, found.type, sent, id);
    if (!valid.ok) return valid;
    const waiting = store.getWaiting(typeKey, id);
    const data: Data = { ...waiting?.data };
    const was: Record<string, Box> = { ...waiting?.was };
    const now = new Date().toISOString();
    const clashes: string[] = [];
    let changed = false;
    for (const key of Object.keys(sent)) {
      const value = at(valid.data, key);
      if (Object.hasOwn(data, key)) {
        if (!same(data[key], value)) clashes.push(key);
      } else if (!same(value, at(entry.data, key))) {
        data[key] = value;
        was[key] = { mark: valueMark(at(entry.data, key)), by, at: now };
        changed = true;
      }
    }
    if (clashes.length > 0) return { ok: false, reason: 'clash', keys: clashes };
    if (!changed) return { ok: true, id, waiting };
    return { ok: true, id, waiting: store.putWaiting({ type: typeKey, id, isNew: false, data, was }, true) };
  });
}

// What the form's Publish came to. `already`: nothing differs from what apps get, so there was nothing to send out.
// `asks`: it's unpublished (#295), it has a time it goes out at (#225), or Publish later was pressed. So what was typed is saved and
// nothing went out. It would have: `publish` with this is what the page that asks sends. `again`: the page said it was unpublished and it's been published since, so what was typed is saved,
// and `waiting` says whether that left anything to publish.
// `stale`: somebody saved since the page was opened. `apps-clash`: what apps get has been changed under a waiting box.
export type Sent =
  | { ok: true; already: boolean }
  | { ok: true; asks: Seen }
  | { ok: true; again: true; waiting: boolean }
  | Refused
  | { ok: false; reason: 'apps-clash'; keys: string[] };

// Thrown to take back what was saved on the way to a Publish that's refused.
class TakenBack {
  readonly refused: Sent;
  constructor(refused: Sent) {
    this.refused = refused;
  }
}

// Publish on the form is what was typed saved, and then published, or neither. `seen` is what the page came with. It's compared before the save moves it: publishing the version a save hands back would send out what
// somebody else saved while the page was open. An unpublished entry is never put back by this, whatever the page showed.
export function saveAndPublish(
  store: Store,
  typeKey: string,
  id: string,
  boxes: readonly SentBox[],
  shownOf: (entry: Entry) => Map<string, string>,
  // No `entry` for a new one, which has never been published.
  seen: Seen,
  by: Writer | null = null,
  // Publish later: saved, if it could be published.
  later = false,
): Sent {
  try {
    return store.transaction((): Sent => {
      const mark = store.getUnpublished(id);
      const moved = (store.getWaiting(typeKey, id)?.version ?? 0) !== seen.waiting || store.getEntry(typeKey, id)?.version !== seen.entry;
      const saved = saveWaiting(store, typeKey, id, boxes, shownOf, by);
      if (!saved.ok) return saved;
      if (!mark && seen.unpublished !== undefined) return { ok: true, again: true, waiting: saved.waiting !== undefined };
      // Published already, say by a second press: nothing to look over.
      if (!saved.waiting && !mark) return { ok: true, already: true };
      if (moved) throw new TakenBack({ ok: false, reason: 'stale' });
      const asks = { entry: seen.entry, waiting: saved.waiting?.version ?? 0, unpublished: mark?.n };
      // Only asked then, so that nobody gets the question about what can't go out.
      const asking = later ? { by: SOME_TIME } : mark || isTimed(store, id) ? {} : undefined;
      const done = publish(store, typeKey, id, asks, by, asking);
      if (!done.ok) throw new TakenBack(done.reason === 'clash' ? { ...done, reason: 'apps-clash' } : done);
      return asking ? { ok: true, asks } : { ok: true, already: false };
    });
  } catch (error) {
    if (error instanceof TakenBack) return error.refused;
    throw error;
  }
}

// `version` is of what's waiting, as the page showed it. It's kept 30 days. A new entry goes with it.
export function throwAway(store: Store, typeKey: string, id: string, version: number, by: Writer | null = null): Kept {
  return store.transaction((): Kept => {
    const found = publishingType(store, typeKey);
    if (!found.ok) return found;
    const waiting = store.getWaiting(typeKey, id);
    if (!waiting) return { ok: false, reason: 'nothing-waiting' };
    if (!waiting.isNew && !store.getEntry(typeKey, id)) return { ok: false, reason: 'no-entry' };
    if (waiting.version !== version) return { ok: false, reason: 'stale' };
    store.throwWaiting(typeKey, id, by);
    return { ok: true, id };
  });
}

// What was thrown away waits again. It's never published by this. If something else is waiting by now, the two are put
// together, unless a box was changed two ways.
export function bringBack(store: Store, typeKey: string, version: number): Kept {
  return store.transaction((): Kept => {
    const found = publishingType(store, typeKey);
    if (!found.ok) return found;
    const thrown = store.getThrown(typeKey, version);
    if (!thrown) return { ok: false, reason: 'nothing-waiting' };
    const { id, isNew } = thrown;
    const entry = store.getEntry(typeKey, id);
    if (!entry && !isNew) return { ok: false, reason: 'no-entry' };
    const current = store.getWaiting(typeKey, id);

    const data: Data = { ...current?.data };
    const was: Record<string, Box> = { ...current?.was };
    const clashes: string[] = [];
    for (const [key, value] of Object.entries(thrown.data)) {
      if (Object.hasOwn(data, key)) {
        if (!same(data[key], value)) clashes.push(key);
      } else if (!entry || !same(value, at(entry.data, key))) {
        data[key] = value;
        was[key] = thrown.was[key]!;
      }
    }
    if (clashes.length > 0) return { ok: false, reason: 'clash', keys: clashes };

    // Somebody published all of it since: there's nothing left to wait.
    if (entry && Object.keys(data).length === 0) {
      store.forgetThrown(version);
      return { ok: true, id };
    }
    if (current) store.forgetThrown(version);
    else store.unthrow(version);
    // A new version either way, so a page from before it was thrown away is stale. Each box keeps who changed it.
    const added = current !== undefined && !isDeepStrictEqual(data, current.data);
    const kept = store.putWaiting({ type: typeKey, id, isNew, data, was }, added);
    return { ok: true, id, waiting: kept };
  });
}

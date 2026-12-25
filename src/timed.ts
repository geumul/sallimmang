// Publishing at a time (#225): a story that has to be out at six, with nobody there. The time is on the entry and not on
// what was typed, so whatever is saved by then goes along. When it's time this calls the `publish` that the button calls, in
// the name of whoever set it.
//
// Never early. After the server was off it goes at the start, and says it was late. If `publish` says no, nothing goes out,
// that's kept with the time, and it isn't tried again: somebody would find it out at 14:20 because of something else that
// was saved. Only Publish or a new time gets it out then. A file that's in use or a full disk is no answer, so that's tried again.

import { setImmediate as breathe } from 'node:timers/promises';
import { momentOf } from './day-time.ts';
import { publish, SOME_TIME, type Refused, type Seen } from './publishing.ts';
import { whyNotWritten, type Store, type Timed, type Writer } from './store.ts';

const EVERY = 10_000;
// Up to this it was on time. A page shows minutes.
export const LATE = 60_000;

// `n` is of the time the page showed, not there if it showed none.
export type SeenTime = Seen & { n?: number };

// `when` is a day with a time as it's stored (day-time.ts), on this machine's clock. Kept as the moment that is: when the clocks change or the
// server moves, it goes when it was meant to. It's refused if Publish would be, so nobody finds that out at six. A new entry it
// points at that goes out by then is fine: that one goes first. `told` is as for `takeTimeOff`.
export function setTime(
  store: Store,
  typeKey: string,
  id: string,
  when: string,
  seen: SeenTime,
  by: Writer | null = null,
  now = new Date(),
  told: readonly string[] = [],
): { ok: true; timed: Timed } | Refused | { ok: false; reason: 'passed' } | { ok: false; reason: 'too-far' } | Needed {
  return store.transaction(() => {
    const due = momentOf(when);
    if (due <= now) return { ok: false, reason: 'passed' };
    // Moments are compared as text, and one in the year 10000 sorts before today. Typed as 9999, it's that already west of UTC.
    if (due.getUTCFullYear() > 9999) return { ok: false, reason: 'too-far' };
    const result = publish(store, typeKey, id, seen, by, { by: due.toISOString() });
    if (!result.ok) return result;
    if (store.getTimed(id)?.n !== seen.n) return { ok: false, reason: 'stale' };
    const needed = neededBy(store, typeKey, id, told, due.toISOString());
    if (needed) return needed;
    store.putTimed({ id, type: typeKey, due: due.toISOString(), by });
    return { ok: true, timed: store.getTimed(id)! };
  });
}

// What waits goes on waiting. Also how a no is put away. `stale` if the time isn't the one the page showed any more. `told` are the
// ones that somebody has read won't go out after this.
export function takeTimeOff(store: Store, id: string, n: number, told: readonly string[] = []): { ok: true } | { ok: false; reason: 'stale' } | Needed {
  return store.transaction(() => {
    const timed = store.getTimed(id);
    if (timed?.n !== n) return { ok: false, reason: 'stale' };
    const needed = neededBy(store, timed.type, id, told);
    if (needed) return needed;
    store.removeTimed(id);
    return { ok: true };
  });
}

// Others go out only if this one does: a story by a writer who's new too. `those` are all of them, the first to go first.
export type Needed = { ok: false; reason: 'needed'; those: Timed[] };

// The ones that go out as things are now, and wouldn't if this one went at `due`, or not at all. Undefined if there are none, or
// all of them are in `told`. Publish says which, and what one of these is needed for in turn is looked at too.
function neededBy(store: Store, type: string, id: string, told: readonly string[], due?: string): Needed | undefined {
  // What's published already can be pointed at whenever it goes. And with no time on this one yet, what needs it can't go as things are.
  if (!store.getTimed(id) || !store.getWaiting(type, id)?.isNew) return undefined;
  const all = new Map(store.dueBy(SOME_TIME).map((timed) => [timed.id, timed]));
  const needing = new Map<string, Timed[]>();
  for (const timed of all.values()) {
    for (const target of pointsAt(store, timed, all)) {
      const those = needing.get(target.id);
      if (those) those.push(timed);
      else needing.set(target.id, [timed]);
    }
  }
  const those = new Map<string, Timed>();
  const left = [id];
  while (left.length > 0) {
    for (const timed of needing.get(left.pop()!) ?? []) {
      if (timed.id === id || those.has(timed.id)) continue;
      const goes = (but?: { id: string; due?: string }) => publish(store, timed.type, timed.id, seenNow(store, timed), timed.by, { by: timed.due, but }).ok;
      if (!goes() || goes({ id, due })) continue;
      those.set(timed.id, timed);
      left.push(timed.id);
    }
  }
  if ([...those.keys()].every((one) => told.includes(one))) return undefined;
  return { ok: false, reason: 'needed', those: [...those.values()].sort((a, b) => a.due.localeCompare(b.due) || a.n - b.n) };
}

// As if somebody had just looked at it.
const seenNow = (store: Store, { id, type }: Timed): Seen => ({
  waiting: store.getWaiting(type, id)?.version ?? 0,
  entry: store.getEntry(type, id)?.version,
  unpublished: store.getUnpublished(id)?.n,
});

// How it is with a time, for a page. `going`: it goes out then, as things are now. `stuck`: it won't, and `why` is Publish's no by now.
// `due`: it should be out and isn't yet. `late`: it went out, at `late`. `refused`: it couldn't, and `why` is what's still in the way,
// if anything is. Writes nothing.
export type TimeNow = { timed: Timed } & (
  | { how: 'going' }
  | { how: 'stuck'; why: Refused }
  | { how: 'due' }
  | { how: 'late'; late: string }
  | { how: 'refused'; keys: string[]; why?: Refused }
);

export function timeNow(store: Store, id: string, now = new Date()): TimeNow | undefined {
  const timed = store.getTimed(id);
  if (!timed) return undefined;
  if (timed.late) return { timed, how: 'late', late: timed.late };
  const { type, due } = timed;
  const seen = seenNow(store, timed);
  if (timed.refused) {
    const result = publish(store, type, id, seen, timed.by, {});
    return { timed, how: 'refused', keys: timed.refused.keys, ...(result.ok ? {} : { why: result }) };
  }
  if (due <= now.toISOString()) return { timed, how: 'due' };
  const result = publish(store, type, id, seen, timed.by, { by: due });
  return result.ok ? { timed, how: 'going' } : { timed, how: 'stuck', why: result };
}

// What came of one. Undefined when there was nothing to do any more.
type Came = 'out' | 'late' | 'refused' | undefined;

// One that's due, if it's still the same time. What waits is published as it is now, with nobody looking at it: that's what
// was asked for when the time was set.
function goOut(store: Store, { id, type, n }: Timed, now: Date): Came {
  return store.transaction((): Came => {
    const timed = store.getTimed(id);
    if (timed?.n !== n) return undefined;
    const result = publish(store, type, id, seenNow(store, timed), timed.by, undefined, timed.due);
    if (result.ok) {
      if (now.getTime() - Date.parse(timed.due) < LATE) return 'out';
      store.putTimed({ id, type, due: timed.due, by: timed.by, late: now.toISOString() });
      return 'late';
    }
    const { reason } = result;
    const keys = reason === 'clash' ? result.keys : reason === 'invalid' ? result.fields.map((field) => field.key) : [];
    store.putTimed({ id, type, due: timed.due, by: timed.by, refused: { at: now.toISOString(), reason, keys } });
    return 'refused';
  });
}

// The ones in `due` that were never out, and that this one points at.
function pointsAt(store: Store, { id, type }: Timed, due: ReadonlyMap<string, Timed>): Timed[] {
  const data = store.getWaiting(type, id)?.data ?? {};
  return store.getType(type)!.fields.flatMap((field) => {
    const target = field.kind === 'reference' && Object.hasOwn(data, field.key) ? due.get(String(data[field.key])) : undefined;
    return target && target.id !== id && store.getWaiting(target.type, target.id)?.isNew ? [target] : [];
  });
}

// What's pointed at comes before what points at it: a new writer, then their first story. Two that point at each other come
// in any order, and Publish refuses the first.
function inOrder(store: Store, all: readonly Timed[]): { timed: Timed; first: string[] }[] {
  const due = new Map(all.map((timed) => [timed.id, timed]));
  const seen = new Set<string>();
  const order: { timed: Timed; first: string[] }[] = [];
  for (const one of all) {
    // A list and not a function that calls itself: a chain of them can be as long as somebody made it.
    const path: { timed: Timed; first: string[]; left: Timed[] }[] = [];
    const enter = (timed: Timed): void => {
      if (seen.has(timed.id)) return;
      seen.add(timed.id);
      const left = pointsAt(store, timed, due);
      path.push({ timed, first: left.map(({ id }) => id), left });
    };
    enter(one);
    while (path.length > 0) {
      const { timed, first, left } = path.at(-1)!;
      const next = left.pop();
      if (next) enter(next);
      else {
        path.pop();
        order.push({ timed, first });
      }
    }
  }
  return order;
}

// Looks a few times a minute at what's due. There's no timer for each, so there's none to lose.
export class TimedPublishing {
  readonly #store: Store;
  readonly #say: (line: string) => void;
  // Said once each, not every ten seconds.
  readonly #stuck = new Set<string>();
  #timer: NodeJS.Timeout | undefined;
  #looking = false;
  #stopped = false;

  constructor(store: Store, say: (line: string) => void) {
    this.#store = store;
    this.#say = say;
  }

  start(): void {
    this.#timer = setInterval(() => void this.look(), EVERY).unref();
    void this.look();
  }

  stop(): void {
    this.#stopped = true;
    clearInterval(this.#timer);
  }

  // Never throws. Each goes by itself, with whoever else wants something from the server in between.
  async look(clock = () => new Date()): Promise<void> {
    if (this.#looking || this.#stopped) return;
    this.#looking = true;
    try {
      // The ones that weren't tried to the end. What points at one of them has to wait too, or it'd be refused for good
      // because the disk was full.
      const held = new Set<string>();
      for (const { timed, first } of inOrder(this.#store, this.#store.dueBy(clock().toISOString()))) {
        const went = first.some((id) => held.has(id)) ? 'again' : this.#try(timed, clock());
        // It'd be the same for all of them, and each would keep everybody waiting two seconds for the file.
        if (went === 'none can') return;
        if (went === 'again') held.add(timed.id);
        await breathe();
        if (this.#stopped) return;
      }
      this.#stuck.delete('');
    } catch (error) {
      this.#sayOnce('', `couldn't look what's set to go out: ${whyNotWritten(error) ?? String(error)}. It's tried again.`);
    } finally {
      this.#looking = false;
    }
  }

  #try(timed: Timed, now: Date): 'done' | 'again' | 'none can' {
    const what = `the entry ${timed.id} of "${timed.type}", set for ${timed.due},`;
    try {
      const came = goOut(this.#store, timed, now);
      if (came) this.#say(`${what} ${came === 'refused' ? "couldn't be published. Its page says why." : came === 'late' ? 'went out late.' : 'went out.'}`);
      this.#stuck.delete(timed.id);
      return 'done';
    } catch (error) {
      const why = whyNotWritten(error);
      this.#sayOnce(timed.id, `${what} didn't go out yet: ${why ?? String(error)}. It's tried again.`);
      return why === undefined ? 'again' : 'none can';
    }
  }

  #sayOnce(id: string, line: string): void {
    if (this.#stuck.has(id)) return;
    this.#stuck.add(id);
    this.#say(line);
  }
}

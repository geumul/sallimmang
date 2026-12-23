// A copy of the database every night, in a folder somebody chose, without anybody remembering to (#135). What the admin
// says about them comes from the files that are there, not from a note that one was made: a copy somebody threw away
// doesn't count.
//
// The one minute timer asks "is there a copy since the last time there should have been one?". So a server that was off
// or asleep at the hour makes it as soon as it's back, and the clock going forward or back changes nothing.

import { readdir, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { messageOf } from './store-copy.ts';

// `beside` is the folder the database is in, where a copy is begun (see store-copy.ts).
export type CopyPlan = { folder: string; hour: number; beside: string };

// What the admin shows. `last` is when the newest copy that's there was made, on this machine's clock. While the folder
// can't be read it's what was last seen in it, and `unread` says so when nothing ever was. `stuck` is a folder that gives
// no answer at all, not even a no: a network disk whose other end is gone does that.
export type CopyNotes = { on: boolean; last?: Date; unread?: boolean; failed?: { at: Date; why: string }; stuck?: { since: Date; folder: string } };

export const COPIES_KEPT = 7;
const MINUTE = 60_000;
const TRY_AGAIN = 60 * MINUTE;
// Longer than any copy should take. Nothing's begun next to a stuck one: each would hold a thread, and there are four.
const STUCK = 60 * MINUTE;
const ANSWER = 1000;

const NIGHTLY = /^sallimmang-(\d{4})-(\d\d)-(\d\d)-(\d\d)(\d\d)\.sqlite$/;
const BEFORE = /^sallimmang-before-layout-\d+-(\d{4})-(\d\d)-(\d\d)-(\d\d)(\d\d)\.sqlite$/;
const PART = /^sallimmang-(before-layout-\d+-)?\d{4}-\d\d-\d\d-\d{4}\.sqlite\.\d\.part(-journal)?$/;

export function nightlyName(at: Date): string {
  return `sallimmang-${stamp(at)}.sqlite`;
}

// Made before a new version changes the file's layout, see openStore. It goes when the nightly copies from then do.
export function beforeName(layout: number, at: Date): string {
  return `sallimmang-before-layout-${layout}-${stamp(at)}.sqlite`;
}

function stamp(at: Date): string {
  const two = (n: number) => String(n).padStart(2, '0');
  return `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())}-${two(at.getHours())}${two(at.getMinutes())}`;
}

function madeAt(name: string, kind: RegExp): Date | undefined {
  const found = name.match(kind)?.slice(1).map(Number) as [number, number, number, number, number] | undefined;
  return found && new Date(found[0], found[1] - 1, found[2], found[3], found[4]);
}

// The last time it was this hour.
export function lastTurn(now: Date, hour: number): Date {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate(), hour);
  return today <= now ? today : new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1, hour);
}

export class Copies {
  readonly #plan: CopyPlan;
  readonly #copyTo: (file: string) => Promise<void>;
  readonly #say: (line: string) => void;
  #notes: CopyNotes = { on: true, unread: true };
  #since: Date | undefined;
  #timer: NodeJS.Timeout | undefined;

  constructor(plan: CopyPlan, copyTo: (file: string) => Promise<void>, say: (line: string) => void) {
    this.#plan = plan;
    this.#copyTo = copyTo;
    this.#say = say;
  }

  get notes(): CopyNotes {
    return this.#notes;
  }

  start(): void {
    this.#timer = setInterval(() => void this.look(), MINUTE).unref();
    void this.look();
  }

  stop(): void {
    clearInterval(this.#timer);
  }

  // False when we're in the middle of something and the folder has stopped answering. Exiting would wait for it. After an
  // hour nobody asks the folder: a disk that's back may answer while the old call never does.
  async canExit(): Promise<boolean> {
    if (!this.#since) return true;
    if (this.#notes.stuck) return false;
    const answered = readdir(this.#plan.folder).then(() => true, () => true);
    return Promise.race([answered, sleep(ANSWER, false)]);
  }

  // Sees which copies are there, and makes one if it's time. Never throws.
  async look(now = new Date()): Promise<void> {
    if (this.#since) {
      if (!this.#notes.stuck && now.getTime() - this.#since.getTime() >= STUCK) this.#stuck(this.#since);
      return;
    }
    this.#since = now;
    try {
      const names = await readdir(this.#plan.folder).catch(() => undefined);
      const { last: seen, failed, stuck } = this.#notes;
      const last = names ? newest(names, now) : seen;
      this.#notes = { on: true, last, ...(names || last ? {} : { unread: true }), ...(failed ? { failed } : {}) };
      // It answers again, but `now` is from before. The next minute's look goes on from here.
      if (stuck) return;
      // A disk that was away and is back, with the copy it should have: nothing's wrong any more.
      if (names && last && last >= lastTurn(now, this.#plan.hour)) return void (this.#notes = { on: true, last });
      if (failed && Math.abs(now.getTime() - failed.at.getTime()) < TRY_AGAIN) return;
      await this.#make(now);
      this.#notes = { on: true, last: newest(await readdir(this.#plan.folder), now) };
      this.#say(`copied the database to ${join(this.#plan.folder, nightlyName(now))}`);
    } catch (error) {
      const { stuck: _, ...notes } = this.#notes;
      this.#notes = { ...notes, failed: { at: now, why: sentence(messageOf(error)) } };
      this.#say(`no copy was made. ${sentence(messageOf(error))}`);
    } finally {
      this.#since = undefined;
    }
  }

  #stuck(since: Date): void {
    const { folder } = this.#plan;
    const { failed: _, ...notes } = this.#notes;
    this.#notes = { ...notes, stuck: { since, folder } };
    this.#say(`copying has been stuck for an hour. Check the disk that ${folder} is on, it may have stopped answering.`);
  }

  async #make(now: Date): Promise<void> {
    const { folder, beside } = this.#plan;
    // Not made when it's missing: it may be a disk that isn't plugged in, and then the copies would pile up on this one.
    if (!(await stat(folder).catch(() => undefined))?.isDirectory()) throw new Error(`There's no folder ${folder}.`);
    for (const at of new Set([folder, beside])) {
      for (const name of await readdir(at)) if (PART.test(name)) await this.#throwAway(join(at, name));
    }
    await this.#copyTo(join(folder, nightlyName(now)));

    // Only now there's a new one, the oldest can go. One from the future was made with the clock wrong. It isn't counted
    // and isn't touched, or a handful of those would push out every new one.
    const names = await readdir(folder);
    const ours = names.filter((name) => (madeAt(name, NIGHTLY) ?? Infinity) <= now).sort();
    const kept = ours.slice(-COPIES_KEPT);
    const oldest = madeAt(kept[0]!, NIGHTLY)!;
    const before = names.filter((name) => ours.length > COPIES_KEPT && (madeAt(name, BEFORE) ?? Infinity) < oldest);
    for (const name of [...ours.slice(0, -COPIES_KEPT), ...before]) await this.#throwAway(join(folder, name));
  }

  // One that can't go is no reason to say the copy failed. The next night tries it again.
  async #throwAway(file: string): Promise<void> {
    await rm(file, { force: true }).catch((error: unknown) => this.#say(`couldn't throw away ${file}. ${sentence(messageOf(error))}`));
  }
}

function newest(names: readonly string[], now: Date): Date | undefined {
  const times = names.map((name) => madeAt(name, NIGHTLY)).filter((at) => at !== undefined && at <= now) as Date[];
  return times.sort((a, b) => a.getTime() - b.getTime()).at(-1);
}

function sentence(text: string): string {
  return /[.!?]$/.test(text) ? text : `${text}.`;
}

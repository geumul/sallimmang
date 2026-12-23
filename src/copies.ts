// A copy of the database every night, in a folder somebody chose, without anybody remembering to (#135). What the admin
// says about them comes from the files that are there, not from a note that one was made: a copy somebody threw away
// doesn't count.
//
// The one minute timer asks "is there a copy since the last time there should have been one?". So a server that was off
// or asleep at the hour makes it as soon as it's back, and the clock going forward or back changes nothing.

import { readdir, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { messageOf } from './store-copy.ts';

export type CopyPlan = { folder: string; hour: number };

// What the admin shows. `last` is when the newest copy that's there was made, on this machine's clock.
export type CopyNotes = { on: boolean; last?: Date; failed?: { at: Date; why: string } };

export const COPIES_KEPT = 7;
const MINUTE = 60_000;
const TRY_AGAIN = 60 * MINUTE;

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
  #notes: CopyNotes = { on: true };
  #running = false;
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

  // Sees which copies are there, and makes one if it's time. Never throws.
  async look(now = new Date()): Promise<void> {
    if (this.#running) return;
    this.#running = true;
    try {
      const last = await this.#newest(now);
      this.#notes = { ...this.#notes, last };
      if (last && last >= lastTurn(now, this.#plan.hour)) return;
      const { failed } = this.#notes;
      if (failed && Math.abs(now.getTime() - failed.at.getTime()) < TRY_AGAIN) return;
      await this.#make(now);
      this.#notes = { on: true, last: await this.#newest(now) };
      this.#say(`copied the database to ${join(this.#plan.folder, nightlyName(now))}`);
    } catch (error) {
      this.#notes = { ...this.#notes, failed: { at: now, why: sentence(messageOf(error)) } };
      this.#say(`no copy was made. ${sentence(messageOf(error))}`);
    } finally {
      this.#running = false;
    }
  }

  async #make(now: Date): Promise<void> {
    const { folder } = this.#plan;
    // Not made when it's missing: it may be a disk that isn't plugged in, and then the copies would pile up on this one.
    if (!(await stat(folder).catch(() => undefined))?.isDirectory()) throw new Error(`There's no folder ${folder}.`);
    for (const name of await readdir(folder)) if (PART.test(name)) await rm(join(folder, name), { force: true });
    await this.#copyTo(join(folder, nightlyName(now)));

    // Only now there's a new one, the oldest can go. One from the future was made with the clock wrong. It isn't counted
    // and isn't touched, or a handful of those would push out every new one.
    const names = await readdir(folder);
    const ours = names.filter((name) => (madeAt(name, NIGHTLY) ?? Infinity) <= now).sort();
    const kept = ours.slice(-COPIES_KEPT);
    const oldest = madeAt(kept[0]!, NIGHTLY)!;
    const before = names.filter((name) => ours.length > COPIES_KEPT && (madeAt(name, BEFORE) ?? Infinity) < oldest);
    for (const name of [...ours.slice(0, -COPIES_KEPT), ...before]) await rm(join(folder, name), { force: true });
  }

  async #newest(now: Date): Promise<Date | undefined> {
    const names = await readdir(this.#plan.folder).catch(() => []);
    const times = names.map((name) => madeAt(name, NIGHTLY)).filter((at) => at !== undefined && at <= now) as Date[];
    return times.sort((a, b) => a.getTime() - b.getTime()).at(-1);
  }
}

function sentence(text: string): string {
  return /[.!?]$/.test(text) ? text : `${text}.`;
}

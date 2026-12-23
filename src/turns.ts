// What stands between a flood of logins and the rest of the server (#132). Checking a password is slow on purpose: 32 MB
// and one of Node's four helper threads, which shrinking pictures and the nightly copy need as well.

import { hashOf } from './tokens.ts';

// Two at a time leaves them the other half.
const AT_ONCE = 2;
// About 4 seconds of checking. Whoever comes after that is told to try again.
const MOST_WAITING = 50;

type Job = { name: string; go: () => Promise<void>; giveUp: () => void };

export class Turns {
  readonly #running = new Set<string>();
  readonly #waiting: Job[] = [];
  #stopped = false;

  // Undefined when too many are waiting, or the server is stopping. One at a time under the same name: otherwise a hundred guesses sent at once are
  // all checked before the first wrong one makes anybody wait.
  async take<T>(name: string, work: () => Promise<T>): Promise<T | undefined> {
    if (this.#stopped || this.#waiting.length >= MOST_WAITING) return undefined;
    return new Promise((resolve, reject) => {
      const go = async () => {
        try {
          resolve(await work());
        } catch (error) {
          reject(error);
        }
      };
      this.#waiting.push({ name, go, giveUp: () => resolve(undefined) });
      this.#next();
    });
  }

  // What's being checked is finished, nobody else gets a turn: under a flood a stop would take as long as the line is.
  stop(): void {
    this.#stopped = true;
    for (const job of this.#waiting.splice(0)) job.giveUp();
  }

  #next(): void {
    while (this.#running.size < AT_ONCE) {
      const at = this.#waiting.findIndex((job) => !this.#running.has(job.name));
      if (at === -1) return;
      const job = this.#waiting.splice(at, 1)[0]!;
      this.#running.add(job.name);
      void job.go().then(() => {
        this.#running.delete(job.name);
        this.#next();
      });
    }
  }
}

// Enough names that nobody gets rid of a wait by guessing at others. Kept as hashes, all the same size: a stranger picks
// the names, and a few letters can fold into thousands. About 2 MB when it's full.
const MOST_NAMES = 10_000;

// After a wrong password, nothing is checked under that name for a while: longer each time in a row, up to ten times. The
// same for a name nobody has, or the wait would tell which ones there are.
export class WrongGuesses {
  readonly #delayMs: number;
  readonly #names = new Map<string, { inARow: number; until: number }>();

  constructor(delayMs: number) {
    this.#delayMs = delayMs;
  }

  mustWait(name: string): boolean {
    return Date.now() < (this.#names.get(hashOf(name))?.until ?? 0);
  }

  wrong(name: string): void {
    const key = hashOf(name);
    const inARow = (this.#names.get(key)?.inARow ?? 0) + 1;
    // Out and in again, so the first in the map is the one that was longest ago.
    this.#names.delete(key);
    this.#names.set(key, { inARow, until: Date.now() + this.#delayMs * Math.min(inARow, 10) });
    if (this.#names.size > MOST_NAMES) this.#names.delete(this.#names.keys().next().value!);
  }

  right(name: string): void {
    this.#names.delete(hashOf(name));
  }
}

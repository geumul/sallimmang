// Makes a copy of a database that may be in use. With store.ts, the only code that knows SQLite exists.
//
// Two steps, because neither is enough alone. `backup()` gets a whole copy without holding up a save, but it copies
// SQLite's leftovers too: a few values that were deleted for good. `VACUUM INTO` writes only what's really there, and
// would hold up every save while it does. So the first makes a rough copy, and the second works on that, in a process
// of its own. The copy gets its name last: half a copy never looks like one, and an empty file would open as a brand
// new sallimmang. The rough one stays next to the database and never touches the disk the copy goes to: that may be a
// stick somebody gives away, and a file that's been deleted from it can be read back.

import { spawn, spawnSync } from 'node:child_process';
import { existsSync, fdatasync, openSync, closeSync, renameSync, rmSync } from 'node:fs';
import { open, rename, rm, stat } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { backup, DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

// "SLMG" in ASCII.
export const APPLICATION_ID = 0x534c4d47;

export class CopyError extends Error {}

const cleaner = fileURLToPath(new URL('./store-copy-clean.ts', import.meta.url));

// Pages of 4 KB. How much is read in one go, which is how long a save may have to wait for it.
const STEP = 1000;
const FLUSH_EVERY = 4000;
// SQLite starts over when another process saves in between. Saves through `db` itself don't do that. This is how long it
// may go on without getting further than it already was.
const GIVE_UP_MS = 30_000;

export const BUSY =
  'New saves keep coming in, and every one makes it start over. Stop sallimmang, copy again, and start it. Nothing was copied.';

const roughOf = (from: string, to: string) => join(dirname(from), `${basename(to)}.1.part`);
const cleanOf = (to: string) => `${to}.2.part`;

const partsOf = (from: string, to: string) => [roughOf(from, to), cleanOf(to)].flatMap((part) => [part, `${part}-journal`]);

// One that can't go is held by something, on Windows. It isn't a copy and doesn't look like one.
export function dropParts(from: string, to: string): void {
  for (const file of partsOf(from, to)) {
    try {
      rmSync(file, { force: true });
    } catch {}
  }
}

async function dropPartsMeanwhile(from: string, to: string): Promise<void> {
  for (const file of partsOf(from, to)) await rm(file, { force: true }).catch(() => {});
}

// The server does this while people work, and `to` may be on a network disk that stops answering. So nothing here waits for
// that folder with everybody else standing behind it: no `Sync` on `to`.
export async function copyDatabase(db: DatabaseSync, to: string, giveUpMs = GIVE_UP_MS): Promise<void> {
  if (await stat(to).catch(() => undefined)) throw new CopyError(`There's already a file called ${to}. Pick another name, nothing was copied.`);
  const from = db.location()!;
  const rough = roughOf(from, to);
  await dropPartsMeanwhile(from, to);
  try {
    // A folder that isn't there or can't be written in is known now, not after the first step. SQLite fills an empty file.
    try {
      await (await open(cleanOf(to), 'wx')).close();
    } catch {
      throw new Error(`can't write in ${dirname(to)}`);
    }
    await roughCopy(db, rough, giveUpMs);
    await clean(rough, cleanOf(to));
    await rename(cleanOf(to), to);
  } catch (error) {
    if (error instanceof CopyError) throw error;
    throw new CopyError(`Couldn't make the copy ${to}: ${messageOf(error)}. Check that its folder is there, that you can write in it, and that there's room for a copy there and for another one next to ${from}.`);
  } finally {
    await dropPartsMeanwhile(from, to);
  }
}

// The file as it is, its layout untouched, also when this sallimmang would change that at a start.
export async function copyFileOf(path: string, to: string, giveUpMs?: number): Promise<void> {
  if (!existsSync(path)) throw new CopyError(`There's no ${path} here to copy. Go to the folder your sallimmang.sqlite is in, or set SALLIMMANG_DB to where it is.`);
  let db: DatabaseSync | undefined;
  try {
    let id: unknown;
    try {
      db = new DatabaseSync(path, { timeout: 2000 });
      id = db.prepare('PRAGMA application_id').get()?.application_id;
    } catch (error) {
      throw new CopyError(`Couldn't read ${path}: ${messageOf(error)}. Nothing was copied.`);
    }
    if (id !== APPLICATION_ID) throw new CopyError(`${path} is not a sallimmang database. Set SALLIMMANG_DB to the one you want a copy of.`);
    await copyDatabase(db, to, giveUpMs);
  } finally {
    db?.close();
  }
}

// Before anybody's connected, so nobody waits for it and one step is enough. `path` isn't written to.
export function copyBeforeStart(path: string, to: string): void {
  dropParts(path, to);
  try {
    const run = spawnSync(process.execPath, [cleaner, path, cleanOf(to)], { encoding: 'utf8' });
    if (run.status !== 0) throw new CopyError(run.stderr.trim() || 'it was stopped halfway');
    renameSync(cleanOf(to), to);
  } finally {
    dropParts(path, to);
  }
}

async function roughCopy(db: DatabaseSync, to: string, giveUpMs: number): Promise<void> {
  // Pushed to the disk as it grows. Left to the end, that's one long push with the database held.
  let file: number | undefined;
  let flushing: Promise<void> | undefined;
  let flushed = 0;
  let most = 0;
  let further = Date.now();
  const progress = ({ totalPages, remainingPages }: { totalPages: number; remainingPages: number }): void => {
    const done = totalPages - remainingPages;
    if (done > most) [most, further] = [done, Date.now()];
    else if (Date.now() - further > giveUpMs) throw new CopyError(BUSY);
    if (flushing || Math.abs(done - flushed) < FLUSH_EVERY) return;
    flushed = done;
    file ??= openSync(to, 'r+');
    const fd = file;
    flushing = new Promise<void>((resolve) => fdatasync(fd, () => resolve())).then(() => void (flushing = undefined));
  };
  try {
    try {
      await backup(db, to, { rate: STEP, progress });
    } catch (error) {
      // Its first step can land in the middle of a save, and then it gives up with these words. Once more is enough.
      if (messageOf(error) !== 'not an error') throw error;
      rmSync(to, { force: true });
      await backup(db, to, { rate: STEP, progress });
    }
  } finally {
    // Only now: closing a file lets go of every lock this process has on it, SQLite's own too.
    await flushing;
    if (file !== undefined) closeSync(file);
  }
}

async function clean(from: string, to: string): Promise<void> {
  const child = spawn(process.execPath, [cleaner, from, to], { stdio: ['ignore', 'ignore', 'pipe'] });
  const stop = () => void child.kill();
  process.once('exit', stop);
  let said = '';
  child.stderr.setEncoding('utf8').on('data', (chunk: string) => (said += chunk));
  const code = await new Promise<number | null>((resolve, reject) => child.once('error', reject).once('close', resolve));
  process.off('exit', stop);
  if (code !== 0) throw new Error(said.trim() || 'it was stopped halfway');
}

export function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

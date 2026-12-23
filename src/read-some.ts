// Reading a big type without everybody else standing there (#171, #172): some entries, then the others get a turn, then the
// next ones. People save in between, so whoever uses this looks again at the end, or says what they made is from a while.

import { setImmediate as nextTurn } from 'node:timers/promises';
import { textIn } from './entry-name.ts';
import type { Entry, FieldDef } from './store.ts';

// Whichever comes first, so that neither many small entries nor a few huge ones hold everybody up.
const ROWS_AT_ONCE = 200;
const TEXT_AT_ONCE = 512 * 1024;

// `seq` is where to go on from.
export type Placed = { entry: Entry; seq: number };

export function readSome(entries: Iterable<Placed>, fields: readonly FieldDef[]): Placed[] {
  const some: Placed[] = [];
  let size = 0;
  for (const one of entries) {
    some.push(one);
    for (const { key } of fields) size += textIn(one.entry.data, key).length;
    if (some.length >= ROWS_AT_ONCE || size >= TEXT_AT_ONCE) break;
  }
  return some;
}

export async function letOthersIn(): Promise<void> {
  await nextTurn();
}

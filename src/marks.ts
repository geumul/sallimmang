// A mark says what a box showed, without the box's text (#127). The form carries one per field, so a save that's
// refused for a stale version can still tell which fields the person changed and which somebody else did. A mark
// is the first 16 letters of the SHA-256 of the text, with line endings read as LF, the way the form reads them.

import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import type { Box, Data } from './store.ts';

export function markOf(text: string): string {
  return createHash('sha256')
    .update(text.replace(/\r\n?/g, '\n'))
    .digest('base64url')
    .slice(0, 16);
}

// What a box is published as, or was when it was changed. The value and not the text of a form, so that a later version
// that shows a value another way doesn't find everything changed. An empty box is the same whether it's there or not.
export function valueMark(value: unknown): string {
  const sorted = (_: string, part: unknown): unknown =>
    typeof part === 'object' && part !== null && !Array.isArray(part) ? Object.fromEntries(Object.entries(part).sort()) : part;
  return markOf(JSON.stringify(value ?? null, sorted));
}

// What waits follows a published value that's written another way (`rewriteValues`), or a pick that's moved to another
// entry (move.ts), so that publishing doesn't ask about a change nobody made. `before` and `after` are what's published,
// and `data` holds the box as it is after. `there`: the entry is out, so a box that says what's out by now waits for
// nothing and goes.
export function followPublished(data: Data, was: Record<string, Box>, key: string, before: unknown, after: unknown, there: boolean): void {
  const box = was[key]!;
  if (box.mark === valueMark(before)) box.mark = valueMark(after);
  // Published as something else meanwhile, so publishing asks. It has to go on asking.
  else if (box.mark === valueMark(after)) box.mark = '';
  if (there && isDeepStrictEqual(data[key] ?? null, after)) {
    delete data[key];
    delete was[key];
  }
}

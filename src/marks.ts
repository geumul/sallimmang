// A mark says what a box showed, without the box's text (#127). The form carries one per field, so a save that's
// refused for a stale version can still tell which fields the person changed and which somebody else did. A mark
// is the first 16 letters of the SHA-256 of the text, with line endings read as LF, the way the form reads them.

import { createHash } from 'node:crypto';

export function markOf(text: string): string {
  return createHash('sha256')
    .update(text.replace(/\r\n?/g, '\n'))
    .digest('base64url')
    .slice(0, 16);
}

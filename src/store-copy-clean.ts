// The second step of a copy (see store-copy.ts), a process of its own because SQLite does it in one go and the server
// would stand still for that long: `node store-copy-clean.ts <rough copy> <clean copy>`.

import { closeSync, fsyncSync, openSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

const [from, to] = process.argv.slice(2) as [string, string];
try {
  // Read only, or one that was just cleared away by a Ctrl+C is made again, empty.
  const rough = new DatabaseSync(from, { readOnly: true });
  rough.prepare('VACUUM INTO ?').run(to);
  rough.close();

  const copy = new DatabaseSync(to, { readOnly: true });
  const found = Object.values(copy.prepare('PRAGMA quick_check(1)').get()!)[0];
  copy.close();
  if (found !== 'ok') throw new Error(`the copy came out damaged (${String(found)})`);

  const file = openSync(to, 'r+');
  fsyncSync(file);
  closeSync(file);
} catch (error) {
  process.stderr.write(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}

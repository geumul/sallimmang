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

  // Logins and links stay out, or putting a copy back lets somebody in again who was taken out since (#132). Done here and
  // not in the rough copy, because before a new layout there is none. The journal stays off the disk: it would have
  // them all in it. Dropped and made again, because after a DELETE some can still be read in the page the table starts on.
  // An older file doesn't have these tables.
  const copy = new DatabaseSync(to);
  copy.exec('PRAGMA journal_mode = MEMORY; PRAGMA secure_delete = ON');
  for (const table of ['invite', 'session']) {
    const made = copy.prepare('SELECT sql FROM sqlite_schema WHERE tbl_name = ? AND sql IS NOT NULL ORDER BY rowid').all(table);
    if (made.length > 0) copy.exec(`BEGIN; DROP TABLE ${table}; ${made.map(({ sql }) => `${String(sql)};`).join(' ')} COMMIT`);
  }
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

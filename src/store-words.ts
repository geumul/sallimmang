// Which entries have a word, looked up instead of read (#236). With store.ts and store-copy.ts, the only code that knows SQLite
// exists. This is a database of its own, in a temporary file that SQLite deletes as soon as nobody has it open. So nothing in here
// is ever in somebody's sqlite file or in a copy of it, and it's made again at every start (word-index.ts).

import { DatabaseSync, type StatementSync } from 'node:sqlite';

// An entry's words, each once, under the number of its last save: so the last saved first is how they're kept. Only whether a
// word is in there (`detail=none`), not where. `ascii` splits at spaces and leaves everything past ASCII alone: what a word is, is
// decided in word-index.ts, for what goes in and what's looked for alike.
const TABLE = `
PRAGMA journal_mode = MEMORY; PRAGMA synchronous = OFF; PRAGMA cache_size = -16000;
CREATE VIRTUAL TABLE words USING fts5(word, content='', contentless_delete=1, detail=none, tokenize='ascii');
`;

// One of `some` for each of a way's parts, and any of the ways will do.
export type Way = readonly (readonly string[])[];

export class StoreWords {
  readonly #db = new DatabaseSync('');
  readonly #put: StatementSync;
  readonly #drop: StatementSync;
  readonly #find: StatementSync;

  constructor() {
    this.#db.exec(TABLE);
    this.#put = this.#db.prepare('INSERT INTO words (rowid, word) VALUES (?, ?)');
    this.#drop = this.#db.prepare('DELETE FROM words WHERE rowid = ?');
    this.#find = this.#db.prepare('SELECT rowid AS seq FROM words WHERE words MATCH ? AND rowid < ? ORDER BY rowid DESC LIMIT ?');
  }

  // Takes these numbers out, then puts these in. All of it or nothing.
  change(gone: Iterable<number>, there: Iterable<{ seq: number; words: Iterable<string> }>): void {
    this.#db.exec('BEGIN');
    try {
      for (const seq of gone) this.#drop.run(seq);
      for (const { seq, words } of there) this.#put.run(seq, [...words].join(' '));
      this.#db.exec('COMMIT');
    } catch (error) {
      if (this.#db.isTransaction) this.#db.exec('ROLLBACK');
      throw error;
    }
  }

  // The numbers of the entries that have `every` one of these and none of `lacking`, below `before`, the highest first. A word with
  // a * after it is the start of one.
  find(every: readonly (readonly Way[])[], before: number, limit: number, lacking: readonly string[] = []): number[] {
    const quoted = (word: string) => (word.endsWith('*') ? `"${word.slice(0, -1)}" *` : `"${word}"`);
    const any = (parts: readonly string[], between: string) => (parts.length === 1 ? parts[0]! : `(${parts.join(between)})`);
    const query = every.map((ways) => any(ways.map((way) => any(way.map((some) => any(some.map(quoted), ' OR ')), ' AND ')), ' OR ')).join(' AND ');
    return (this.#find.all(lacking.length === 0 ? query : `(${query}) NOT (${lacking.map(quoted).join(' OR ')})`, before, limit) as { seq: number }[]).map(({ seq }) => seq);
  }

  close(): void {
    this.#db.close();
  }
}

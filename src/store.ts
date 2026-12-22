// The only module that knows SQLite exists. Everything else talks to the database through this file.
//
// The database file is the export, so it is kept in rollback-journal mode (`delete`), not WAL: after a
// commit the main file holds everything, and copying that one file is a full backup.
//
// Rules this module does not enforce (they live in the type rules and the validator): which schema
// changes are allowed, what a valid entry looks like, and whether a key may change. It stores what it
// is given, and it makes the version check and the "has ever had an entry" flag atomic.

import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';

export const SCHEMA_VERSION = 1;

export class StoreError extends Error {}

export type FieldDef = {
  key: string;
  label: string;
  kind: string;
  required: boolean;
  hidden: boolean;
};

export type TypeRecord = {
  key: string;
  label: string;
  fields: FieldDef[];
  // True once the type has ever had an entry. Deleting the last entry does not clear it.
  hasEntries: boolean;
  created: string;
};

export type Data = Record<string, unknown>;

export type Entry = {
  id: string;
  type: string;
  version: number;
  data: Data;
  createdAt: string;
  updatedAt: string;
};

export type TokenAccess = 'read' | 'read+write';

export type Token = {
  id: number;
  name: string;
  hash: string;
  access: TokenAccess;
  created: string;
};

// A write either lands or says why not. Nothing is written in the refused cases.
export type WriteResult =
  | { ok: true; entry: Entry }
  | { ok: false; reason: 'not-found' }
  | { ok: false; reason: 'stale'; currentVersion: number };

export type DeleteResult =
  | { ok: true }
  | { ok: false; reason: 'not-found' }
  | { ok: false; reason: 'stale'; currentVersion: number };

export type EntryPage = {
  entries: Entry[];
  // Pass this back as `before` to get the next page. Null when there is nothing after this page.
  next: number | null;
};

const SCHEMA = `
CREATE TABLE type (
  key TEXT PRIMARY KEY,
  label TEXT NOT NULL,
  fields TEXT NOT NULL,
  has_entries INTEGER NOT NULL DEFAULT 0,
  created TEXT NOT NULL
);
CREATE TABLE entry (
  id TEXT PRIMARY KEY,
  type TEXT NOT NULL REFERENCES type(key) ON DELETE RESTRICT,
  version INTEGER NOT NULL,
  seq INTEGER NOT NULL UNIQUE,
  data TEXT NOT NULL,
  created TEXT NOT NULL,
  updated TEXT NOT NULL
);
CREATE INDEX entry_type_seq ON entry (type, seq);
CREATE TABLE token (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  hash TEXT NOT NULL UNIQUE,
  access TEXT NOT NULL CHECK (access IN ('read', 'read+write')),
  created TEXT NOT NULL
);
CREATE TABLE counter (
  name TEXT PRIMARY KEY,
  value INTEGER NOT NULL
);
INSERT INTO counter (name, value) VALUES ('save', 0);
`;

type TypeRow = { key: string; label: string; fields: string; has_entries: number; created: string };
type EntryRow = {
  id: string;
  type: string;
  version: number;
  seq: number;
  data: string;
  created: string;
  updated: string;
};
type TokenRow = { id: number; name: string; hash: string; access: TokenAccess; created: string };

function toType(row: TypeRow): TypeRecord {
  return {
    key: row.key,
    label: row.label,
    fields: JSON.parse(row.fields) as FieldDef[],
    hasEntries: row.has_entries === 1,
    created: row.created,
  };
}

function toEntry(row: EntryRow): Entry {
  return {
    id: row.id,
    type: row.type,
    version: row.version,
    data: JSON.parse(row.data) as Data,
    createdAt: row.created,
    updatedAt: row.updated,
  };
}

function toToken(row: TokenRow): Token {
  return { id: row.id, name: row.name, hash: row.hash, access: row.access, created: row.created };
}

export class Store {
  readonly #db: DatabaseSync;
  #depth = 0;

  constructor(db: DatabaseSync) {
    this.#db = db;
  }

  close(): void {
    this.#db.close();
  }

  // Runs fn in one transaction. Nested calls join the outer transaction, so a rule check and the
  // write it guards can share one.
  transaction<T>(fn: () => T): T {
    if (this.#depth > 0) return fn();
    this.#db.exec('BEGIN IMMEDIATE');
    this.#depth = 1;
    try {
      const result = fn();
      this.#db.exec('COMMIT');
      return result;
    } catch (error) {
      this.#db.exec('ROLLBACK');
      throw error;
    } finally {
      this.#depth = 0;
    }
  }

  // Types

  createType(type: { key: string; label: string; fields: FieldDef[] }): TypeRecord {
    if (this.getType(type.key)) throw new StoreError(`a type with key "${type.key}" already exists`);
    const created = now();
    this.#db
      .prepare('INSERT INTO type (key, label, fields, has_entries, created) VALUES (?, ?, ?, 0, ?)')
      .run(type.key, type.label, JSON.stringify(type.fields), created);
    return { key: type.key, label: type.label, fields: type.fields, hasEntries: false, created };
  }

  getType(key: string): TypeRecord | undefined {
    const row = this.#db.prepare('SELECT * FROM type WHERE key = ?').get(key) as TypeRow | undefined;
    return row && toType(row);
  }

  listTypes(): TypeRecord[] {
    const rows = this.#db.prepare('SELECT * FROM type ORDER BY created, key').all() as TypeRow[];
    return rows.map(toType);
  }

  // Replaces the label and the field list. The key is not changed here.
  updateType(key: string, patch: { label: string; fields: FieldDef[] }): TypeRecord {
    const result = this.#db
      .prepare('UPDATE type SET label = ?, fields = ? WHERE key = ?')
      .run(patch.label, JSON.stringify(patch.fields), key);
    if (result.changes !== 1) throw new StoreError(`no type "${key}"`);
    return this.getType(key)!;
  }

  // Entries

  getEntry(type: string, id: string): Entry | undefined {
    const row = this.#db
      .prepare('SELECT * FROM entry WHERE type = ? AND id = ?')
      .get(type, id) as EntryRow | undefined;
    return row && toEntry(row);
  }

  // Stores the data it is given, as a whole. Merging with the saved values (so hidden fields survive)
  // is the caller's job, and so is validation.
  createEntry(type: string, data: Data): Entry {
    return this.transaction(() => {
      const record = this.getType(type);
      if (!record) throw new StoreError(`no type "${type}"`);
      const id = randomUUID();
      const stamp = now();
      this.#db
        .prepare(
          'INSERT INTO entry (id, type, version, seq, data, created, updated) VALUES (?, ?, 1, ?, ?, ?, ?)',
        )
        .run(id, type, this.#nextSeq(), JSON.stringify(data), stamp, stamp);
      if (!record.hasEntries) {
        this.#db.prepare('UPDATE type SET has_entries = 1 WHERE key = ?').run(type);
      }
      return this.getEntry(type, id)!;
    });
  }

  // Writes only if the entry is still at expectedVersion. The check and the write are one statement.
  updateEntry(type: string, id: string, expectedVersion: number, data: Data): WriteResult {
    return this.transaction((): WriteResult => {
      const result = this.#db
        .prepare(
          'UPDATE entry SET version = version + 1, seq = ?, data = ?, updated = ? ' +
            'WHERE type = ? AND id = ? AND version = ?',
        )
        .run(this.#nextSeq(), JSON.stringify(data), now(), type, id, expectedVersion);
      if (result.changes === 1) return { ok: true, entry: this.getEntry(type, id)! };
      return this.#refusal(type, id);
    });
  }

  deleteEntry(type: string, id: string, expectedVersion: number): DeleteResult {
    return this.transaction((): DeleteResult => {
      const result = this.#db
        .prepare('DELETE FROM entry WHERE type = ? AND id = ? AND version = ?')
        .run(type, id, expectedVersion);
      if (result.changes === 1) return { ok: true };
      return this.#refusal(type, id);
    });
  }

  // Newest saved first. `before` is the `next` of the previous page; limit is capped at 200.
  listEntries(type: string, options: { limit?: number; before?: number } = {}): EntryPage {
    const limit = Math.min(Math.max(1, Math.trunc(options.limit ?? 50)), 200);
    const rows = this.#db
      .prepare(
        'SELECT * FROM entry WHERE type = ? AND (? IS NULL OR seq < ?) ORDER BY seq DESC LIMIT ?',
      )
      .all(type, options.before ?? null, options.before ?? null, limit + 1) as EntryRow[];
    const page = rows.slice(0, limit);
    const last = page.at(-1);
    return {
      entries: page.map(toEntry),
      next: rows.length > limit && last ? last.seq : null,
    };
  }

  // Tokens. The caller makes the secret and passes its hash; only the hash is stored.

  createToken(token: { name: string; hash: string; access: TokenAccess }): Token {
    const created = now();
    const result = this.#db
      .prepare('INSERT INTO token (name, hash, access, created) VALUES (?, ?, ?, ?)')
      .run(token.name, token.hash, token.access, created);
    return {
      id: Number(result.lastInsertRowid),
      name: token.name,
      hash: token.hash,
      access: token.access,
      created,
    };
  }

  listTokens(): Token[] {
    const rows = this.#db.prepare('SELECT * FROM token ORDER BY created, id').all() as TokenRow[];
    return rows.map(toToken);
  }

  findTokenByHash(hash: string): Token | undefined {
    const row = this.#db.prepare('SELECT * FROM token WHERE hash = ?').get(hash) as TokenRow | undefined;
    return row && toToken(row);
  }

  deleteToken(id: number): boolean {
    return this.#db.prepare('DELETE FROM token WHERE id = ?').run(id).changes === 1;
  }

  // Internals

  // A counter that only goes up, so the order of saves is never reused, even after a delete.
  // A gap left by a refused write is harmless.
  #nextSeq(): number {
    const row = this.#db
      .prepare("UPDATE counter SET value = value + 1 WHERE name = 'save' RETURNING value")
      .get() as { value: number };
    return row.value;
  }

  #refusal(type: string, id: string): Exclude<WriteResult, { ok: true }> {
    const row = this.#db
      .prepare('SELECT version FROM entry WHERE type = ? AND id = ?')
      .get(type, id) as { version: number } | undefined;
    if (!row) return { ok: false, reason: 'not-found' };
    return { ok: false, reason: 'stale', currentVersion: row.version };
  }
}

function now(): string {
  return new Date().toISOString();
}

// Opens the file, or creates it. Refuses a file written by a newer release, so an old release never
// writes to a layout it does not understand.
export function openStore(path: string): Store {
  const db = new DatabaseSync(path);
  try {
    db.exec('PRAGMA foreign_keys = ON');
    const mode = db.prepare('PRAGMA journal_mode = delete').get() as { journal_mode: string };
    if (mode.journal_mode !== 'delete') {
      throw new StoreError(`could not switch ${path} to rollback-journal mode (it is ${mode.journal_mode})`);
    }

    const { user_version: version } = db.prepare('PRAGMA user_version').get() as { user_version: number };
    if (version === 0) {
      db.exec(`BEGIN IMMEDIATE;${SCHEMA}PRAGMA user_version = ${SCHEMA_VERSION};COMMIT;`);
    } else if (version > SCHEMA_VERSION) {
      throw new StoreError(
        `${path} was written by a newer sallimmang (schema ${version}); this one understands schema ${SCHEMA_VERSION}. ` +
          'Start the newer version on this file, or point SALLIMMANG_DB at a different file.',
      );
    } else if (version !== SCHEMA_VERSION) {
      throw new StoreError(`${path} has schema ${version}, which this version cannot open`);
    }
    return new Store(db);
  } catch (error) {
    db.close();
    throw error;
  }
}

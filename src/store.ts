// The only module that knows SQLite exists, with store-copy.ts next to it. Everything else talks to the database through
// this file.
//
// The database file is the export, so it is kept in rollback-journal mode (`delete`), not WAL: after a
// commit the main file holds everything, so stop the server, then copy that one file: that is a full backup.
//
// Rules this module does not enforce (they live in the type rules and the validator): which schema
// changes are allowed, what a valid entry looks like, and whether a key may change. It stores what it
// is given, and it makes the version check and the "has ever had an entry" flag atomic.

import { randomBytes, randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { isDeepStrictEqual } from 'node:util';
import type { FieldSettings } from './field-settings.ts';
import { followPublished } from './marks.ts';
import { picturesIn, withPictureIds } from './rich-text.ts';
import { APPLICATION_ID, copyBeforeStart, copyDatabase, messageOf } from './store-copy.ts';

export class StoreError extends Error {}

export type FieldDef = FieldSettings & {
  key: string;
  label: string;
  kind: string;
  required: boolean;
  hidden: boolean;
  // A removed field whose values were taken out of every entry. Bringing the field back drops the mark.
  purged?: boolean;
  // On a field added to a type that had entries, or brought back after its values were removed: the save counter then.
  // An earlier save from before it has nothing to say about this field, which is not the same as saying it was empty.
  since?: number;
  // Kind `reference` only: the key of the type it points at.
  target?: string;
  // Only a choice field has these. Absent on every other kind, and on stored types from before choices.
  choices?: ChoiceDef[];
};

// One of the choices a choice field offers. An entry stores the key, never the label. A removed choice is hidden and
// keeps its key, as a removed field does.
export type ChoiceDef = {
  key: string;
  label: string;
  hidden: boolean;
};

export type TypeRecord = {
  key: string;
  label: string;
  fields: FieldDef[];
  // Starts at 1 and goes up by one on every change to the label or fields. A change that was made against
  // an older version is refused, as a stale save is for entries.
  version: number;
  // True once the type has ever had an entry. Deleting the last entry does not clear it.
  hasEntries: boolean;
  created: string;
  // Editors can save a change without apps getting it, and publish it later (#160). Only there when it's on.
  publishing?: boolean;
  // Where the type's preview page is, with `{id}` for the entry's id (#248). Only there when it's set.
  previewAddress?: string;
};

// What's saved for an entry and not published (#160): only the boxes that were changed. `data` is like an entry's, null
// for an emptied box. `was` has the same keys. `version` is from the save counter, so none comes twice. `isNew`: the entry
// has never been published, and this is all there is of it.
export type Waiting = {
  id: string;
  type: string;
  isNew: boolean;
  data: Data;
  was: Record<string, Box>;
  version: number;
  // When what's in any box last changed. Who did is per box.
  at: string;
  // Set once it's thrown away. It's kept DAYS_KEPT days, to be brought back.
  thrown?: { at: string; by: Writer | null };
};

// One box that's waiting. `mark` is of what was published when somebody last changed the box, or was asked and picked,
// with that on the screen (publishing.ts). `by` and `at` are who last changed what's in it, and when.
export type Box = { mark: string; by: Writer | null; at: string };

export type Data = Record<string, unknown>;

// On an entry somebody took off the site (#295): it's still in `entry`, and apps don't get it until it's published. No two
// marks get the same `n`, so a page can say which one it showed. Who is by is null when nobody said.
export type Unpublished = { n: number; at: string; by: Writer | null };
// Each time an entry was off the site (#369), and when it was put back. `due` is the time it was set to go back at, if it went by itself.
export type TakenOff = { at: string; by: Writer | null; deleted: boolean; back?: { at: string; by: Writer | null; due?: string } };

// When an entry goes out by itself (#225), by whom it was set. `n` is new whenever anything here changes. `due` is a moment, in
// UTC. `late` is when it did go out, if that was well after. `refused`: it couldn't, and won't be tried again. One of these
// two at most. `keys` are the boxes it was about.
export type Timed = {
  id: string;
  type: string;
  n: number;
  due: string;
  by: Writer | null;
  late?: string;
  refused?: { at: string; reason: string; keys: string[] };
};

// Where a page of what's waiting ended: how far up its kind is, and what the last one was sorted by in it.
export type WaitingPlace = { rank: number; before: number; tie: number };

// One save for Writing's "You saved last" (#240): an entry, or what's waiting on one. `counter` is the save counter, so newer is bigger.
export type RecentSave = { id: string; type: string; at: string; by: Writer | null; counter: number };

export type Entry = {
  id: string;
  type: string;
  version: number;
  data: Data;
  createdAt: string;
  updatedAt: string;
};

export type TokenAccess = 'read' | 'read+write';

// Who made a write: the admin (whoever had the server password), a person, or a token. A token goes by its name and when it
// was made, because names aren't unique and a deleted token's id is given out again. A person is never deleted, so it's
// the id that's stored, and the name is the one they have now.
export type Writer = 'admin' | { person: number; name: string } | { token: string; made: string };

// An editor adds and changes entries, an owner everything else too. Not 'admin', which is what `saved_by` calls whoever
// has the server password. 'editor' is also what a kind we don't know counts as: less, never more.
export type PersonKind = 'owner' | 'editor';

// Somebody with a login of their own (#132). `out` is since when they can't log in any more. `password` is null until
// they've set one.
export type Person = {
  id: number;
  name: string;
  kind: PersonKind;
  made: string;
  out: string | null;
  password: { set: string } | null;
};

// A link somebody set a password with, for whom and by whom, null for the server password.
export type UsedLink = { person: number; by: number | null };

// A link that still works, for whom and by whom, null for the server password.
export type Invite = { person: number; hash: string; by: number | null; made: string };

// An entry that was deleted and can still be brought back: what it was at that moment. `by` is null when nobody said.
// `neverOut`: it was never published, so bringing it back doesn't make it an entry apps get (#201).
export type Deleted = { entry: Entry; at: string; by: Writer | null; neverOut: boolean };

// How long a deleted entry is kept. After that it's gone, from the pages and then from the file.
export const DAYS_KEPT = 30;
// The versions of an entry that saves replaced: this many of the newest are kept, however old, and for DAYS_KEPT days
// the first one replaced on each UTC day, so a script saving in a loop can't push out what was there before it.
export const SAVES_KEPT = 20;
// A login ends this long after its last click, and a link to set a password with this long after it was made.
export const LOGIN_DAYS = 30;
export const LINK_DAYS = 7;
const DAY = 24 * 60 * 60 * 1000;

// The types whose entries somebody gets to see: every type there is and ever will be (the admin, and tokens made before
// there was a choice), or the ones listed. An empty list is nothing.
export type Opens = 'every' | readonly string[];

export function canOpen(opens: Opens, type: string): boolean {
  return opens === 'every' || opens.includes(type);
}

export type Token = {
  id: number;
  name: string;
  hash: string;
  access: TokenAccess;
  // Reads entries as they'd be if everything saved were published (#248). Its `access` is 'read'.
  preview: boolean;
  // In the order the types were made.
  types: Opens;
  created: string;
  // Who made it. Null when nobody knows, as on every token from before people had logins.
  by: Writer | null;
};

// A version of an entry that a save replaced: what it held, when it was saved and by whom.
// `seq` is the save counter when this version was saved, 0 if that isn't known.
export type Save = { version: number; data: Data; at: string; by: Writer | null; seq: number };

// A write either lands or says why not. Nothing is written in the refused cases.
export type WriteResult =
  | { ok: true; entry: Entry }
  | { ok: false; reason: 'not-found' }
  | { ok: false; reason: 'stale'; currentVersion: number };

export type DeleteResult =
  | { ok: true }
  | { ok: false; reason: 'not-found' }
  | { ok: false; reason: 'stale'; currentVersion: number };

// `waiting`: in what isn't published yet, of an entry that's out or of a new one. Not set for what's saved.
export type Referrer = { type: string; field: string; id: string; waiting?: 'changed' | 'new' };

// One thing an entry has to have to be listed. `from` and `to` take the value itself too.
export type Filter = { key: string; is: 'exactly' | 'from' | 'to'; value: string | number | boolean };

// An entry with the number of its last save and the number it was made under, both from one counter.
export type Placed = { entry: Entry; seq: number; created: number };

// By one field, a number or a date. Entries with nothing in it come last, both ways, and the same value goes newest
// created first, both ways.
export type Sort = { key: string; descending: boolean };

export type EntryPage = {
  entries: Entry[];
  // Pass this back as `before` to get the next page. Null when there is nothing after this page.
  next: number | null;
};

// One entry somebody saved, and when they last did.
export type PersonSave = { id: string; type: string; at: string; unpublished?: true };

const SCHEMA_1 = `
CREATE TABLE type (
  key TEXT PRIMARY KEY,
  label TEXT NOT NULL,
  fields TEXT NOT NULL,
  version INTEGER NOT NULL,
  has_entries INTEGER NOT NULL DEFAULT 0,
  created TEXT NOT NULL
);
CREATE TABLE entry (
  id TEXT PRIMARY KEY,
  type TEXT NOT NULL REFERENCES type(key) ON DELETE RESTRICT,
  version INTEGER NOT NULL,
  seq INTEGER NOT NULL UNIQUE,
  created_seq INTEGER NOT NULL UNIQUE,
  data TEXT NOT NULL,
  created TEXT NOT NULL,
  updated TEXT NOT NULL
);
CREATE INDEX entry_type_seq ON entry (type, seq);
CREATE INDEX entry_type_created_seq ON entry (type, created_seq);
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

// Which entry points at which, so the database itself refuses an id that isn't there and the delete of one that's
// pointed at. `data` is what everybody reads; these rows can be made again from it. NO ACTION rather than RESTRICT:
// with RESTRICT an entry that points at itself could never be deleted.
const SCHEMA_2 = `
CREATE TABLE ref (
  source TEXT NOT NULL REFERENCES entry(id) ON DELETE CASCADE,
  field TEXT NOT NULL,
  target TEXT NOT NULL REFERENCES entry(id) ON DELETE NO ACTION,
  PRIMARY KEY (source, field)
) WITHOUT ROWID;
CREATE INDEX ref_target ON ref (target);
`;

// A token opens the types listed for it. `every_type` is apart from the list so that no rows means nothing, not
// everything; the tokens there were already keep every type. A type's key can change before its first entry, hence the
// cascade. No type is ever deleted, and this leans on that.
const SCHEMA_3 = `
ALTER TABLE token ADD COLUMN every_type INTEGER NOT NULL DEFAULT 0 CHECK (every_type IN (0, 1));
UPDATE token SET every_type = 1;
CREATE TABLE token_type (
  token INTEGER NOT NULL REFERENCES token(id) ON DELETE CASCADE,
  type TEXT NOT NULL REFERENCES type(key) ON UPDATE CASCADE,
  PRIMARY KEY (token, type)
) WITHOUT ROWID;
`;

// What entries were before. In this step only deleted ones have rows here. `n` orders
// the deletes: times can tie. No foreign key to entry, which may be gone, and none to what it pointed at, so a deleted
// entry holds nobody back. `saved_by` is null when nobody knows, as on every entry saved before this.
const SCHEMA_4 = `
ALTER TABLE entry ADD COLUMN saved_by TEXT;
ALTER TABLE entry ADD COLUMN saved_by_made TEXT;
CREATE TABLE past (
  n INTEGER PRIMARY KEY,
  entry TEXT NOT NULL,
  type TEXT NOT NULL REFERENCES type(key),
  version INTEGER NOT NULL,
  data TEXT NOT NULL,
  created TEXT NOT NULL,
  created_seq INTEGER NOT NULL,
  updated TEXT NOT NULL,
  saved_by TEXT,
  saved_by_made TEXT,
  gone TEXT NOT NULL,
  deleted INTEGER NOT NULL CHECK (deleted IN (0, 1)),
  gone_by TEXT,
  gone_by_made TEXT,
  UNIQUE (entry, version)
);
CREATE INDEX past_deleted ON past (type, n, gone) WHERE deleted = 1;
CREATE INDEX past_gone ON past (gone);
`;

// Earlier saves. `daily` is on the first version of an entry replaced on a UTC day, for as long as that may be what
// keeps it. The indexes are for the sweep, which every write runs: it must not read all the saves there are.
const SCHEMA_5 = `
ALTER TABLE past ADD COLUMN daily INTEGER NOT NULL DEFAULT 0 CHECK (daily IN (0, 1));
ALTER TABLE past ADD COLUMN seq INTEGER NOT NULL DEFAULT 0;
DROP INDEX past_gone;
CREATE INDEX past_expiring ON past (gone) WHERE deleted = 1;
CREATE INDEX past_daily ON past (gone) WHERE daily = 1;
`;

// Pictures, their bytes apart from the entries. An entry holds `{ id, description }` under the field's key, and so do
// its rows in `past`. `entry` is the one entry the picture belongs to, null while it's only held for a form. No foreign
// key: that entry may be deleted and still kept. `bytes` stays last, or reading a column behind it reads the whole
// photo. `picture_entry` leaves out the held ones, so the sweep can't pick it over `picture_held`.
const SCHEMA_6 = `
CREATE TABLE picture (
  id TEXT PRIMARY KEY,
  type TEXT NOT NULL REFERENCES type(key) ON UPDATE CASCADE,
  entry TEXT,
  field TEXT NOT NULL,
  mime TEXT NOT NULL,
  width INTEGER NOT NULL,
  height INTEGER NOT NULL,
  picked TEXT NOT NULL,
  bytes BLOB NOT NULL
);
CREATE INDEX picture_entry ON picture (entry) WHERE entry IS NOT NULL;
CREATE INDEX picture_held ON picture (picked) WHERE entry IS NULL;
`;

// People, their logins, and the links they set a password with (#132). `folded` is the name as it's compared, see people.ts:
// unique for good, people taken out included. A login or link is only here as a hash. `used` is a login's last click, to
// the day. A copy leaves out what's in `invite` and `session`, see store-copy-clean.ts. `used_link` only grows, and says who
// can have been in as whom, see mayBeInAs. The person columns stand next to
// `saved_by`, which goes on saying 'admin'; empty is the server password, or from before.
const SCHEMA_7 = `
CREATE TABLE person (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  folded TEXT NOT NULL UNIQUE,
  kind TEXT NOT NULL,
  made TEXT NOT NULL,
  out TEXT,
  password TEXT,
  password_set TEXT
);
CREATE TABLE invite (
  person INTEGER PRIMARY KEY REFERENCES person(id),
  hash TEXT NOT NULL UNIQUE,
  made_by INTEGER REFERENCES person(id),
  made TEXT NOT NULL
);
CREATE TABLE used_link (
  id INTEGER PRIMARY KEY,
  person INTEGER NOT NULL REFERENCES person(id),
  made_by INTEGER REFERENCES person(id),
  used TEXT NOT NULL
);
CREATE TABLE session (
  hash TEXT PRIMARY KEY,
  person INTEGER NOT NULL REFERENCES person(id),
  used TEXT NOT NULL
) WITHOUT ROWID;
CREATE INDEX session_used ON session (used);
ALTER TABLE entry ADD COLUMN saved_by_person INTEGER REFERENCES person(id);
ALTER TABLE past ADD COLUMN saved_by_person INTEGER REFERENCES person(id);
ALTER TABLE past ADD COLUMN gone_by_person INTEGER REFERENCES person(id);
ALTER TABLE token ADD COLUMN made_by TEXT;
ALTER TABLE token ADD COLUMN made_by_person INTEGER REFERENCES person(id);
`;

// A picture is let go of in many places: a save, a delete, the sweep, a removed field's values. So they don't each
// remember to look: whatever touches an entry or what's kept of it is noted, and looked at before the commit.
const PICTURE_WATCH = `
CREATE TEMP TABLE picture_check (entry TEXT PRIMARY KEY);
CREATE TEMP TRIGGER picture_entry_new AFTER INSERT ON main.entry BEGIN INSERT OR IGNORE INTO picture_check VALUES (NEW.id); END;
CREATE TEMP TRIGGER picture_entry_saved AFTER UPDATE OF data ON main.entry BEGIN INSERT OR IGNORE INTO picture_check VALUES (NEW.id); END;
CREATE TEMP TRIGGER picture_entry_gone AFTER DELETE ON main.entry BEGIN INSERT OR IGNORE INTO picture_check VALUES (OLD.id); END;
CREATE TEMP TRIGGER picture_past_changed AFTER UPDATE OF data ON main.past BEGIN INSERT OR IGNORE INTO picture_check VALUES (OLD.entry); END;
CREATE TEMP TRIGGER picture_past_gone AFTER DELETE ON main.past BEGIN INSERT OR IGNORE INTO picture_check VALUES (OLD.entry); END;
CREATE TEMP TRIGGER picture_waiting_new AFTER INSERT ON main.waiting BEGIN INSERT OR IGNORE INTO picture_check VALUES (NEW.entry); END;
CREATE TEMP TRIGGER picture_waiting_saved AFTER UPDATE OF data ON main.waiting BEGIN INSERT OR IGNORE INTO picture_check VALUES (NEW.entry); END;
CREATE TEMP TRIGGER picture_waiting_gone AFTER DELETE ON main.waiting BEGIN INSERT OR IGNORE INTO picture_check VALUES (OLD.entry); END;
`;

// For the index of words (word-index.ts): the numbers of the entries that were written, as they were and as they are.
const SAVE_WATCH = `
CREATE TEMP TABLE IF NOT EXISTS save_seen (seq INTEGER PRIMARY KEY);
CREATE TEMP TRIGGER IF NOT EXISTS save_new AFTER INSERT ON main.entry BEGIN INSERT OR IGNORE INTO save_seen VALUES (NEW.seq); END;
CREATE TEMP TRIGGER IF NOT EXISTS save_saved AFTER UPDATE OF data, seq ON main.entry BEGIN INSERT OR IGNORE INTO save_seen VALUES (OLD.seq), (NEW.seq); END;
CREATE TEMP TRIGGER IF NOT EXISTS save_gone AFTER DELETE ON main.entry BEGIN INSERT OR IGNORE INTO save_seen VALUES (OLD.seq); END;
`;

// Whether a row's data holds the picture being asked about, under its field: as a picture field's, or in a picture line
// of formatted text (#180). The id anywhere else in the data doesn't count, and most rows don't have it anywhere, which
// `instr` says without reading the JSON. Keys are letters, numbers and underscores, so one is safe inside a quoted JSON path.
const HOLDS = (data: string): string => {
  const value = (more: string): string => `json_extract(${data}, '$."' || picture.field || '"${more}')`;
  return `instr(${data}, picture.id) > 0 AND (${value('.id')} IS picture.id OR picture_line(${value('')}, picture.id))`;
};

// Changes that are saved and not published (#160), next to `entry`: nothing unpublished goes in there, so whatever reads
// it can't give one away. One row for each entry that has any, and one for each that was thrown away, until it's swept.
// `entry` has no foreign key: a new one isn't there yet, and a deleted one keeps its row. No `ref` rows either: a delete looks
// in here by itself (`referrers`), and a type change doesn't. A type has `publishing` off until somebody turns it on.
const SCHEMA_8 = `
ALTER TABLE type ADD COLUMN publishing INTEGER NOT NULL DEFAULT 0 CHECK (publishing IN (0, 1));
CREATE TABLE waiting (
  n INTEGER PRIMARY KEY,
  entry TEXT NOT NULL,
  type TEXT NOT NULL REFERENCES type(key),
  new INTEGER NOT NULL CHECK (new IN (0, 1)),
  data TEXT NOT NULL,
  was TEXT NOT NULL,
  version INTEGER NOT NULL UNIQUE,
  saved TEXT NOT NULL,
  thrown TEXT,
  thrown_by TEXT,
  thrown_by_made TEXT,
  thrown_by_person INTEGER REFERENCES person(id)
);
CREATE INDEX waiting_entry ON waiting (entry);
CREATE UNIQUE INDEX waiting_one ON waiting (entry) WHERE thrown IS NULL;
CREATE INDEX waiting_type ON waiting (type) WHERE thrown IS NULL;
CREATE INDEX waiting_thrown ON waiting (thrown) WHERE thrown IS NOT NULL;
`;

// What a listing looks up by, one row for each scalar field of each entry: a filter or a sort walks these rows, not every
// entry's JSON (#217). `item` is what `->>` gives for the field, so the same values compare the same way. Numbers are
// REAL, whatever JSON wrote, as a bound number is. Text longer than 200 letters has no row: nearly all of it is articles, which
// no filter takes, and the few that are looked up by something that long are found the way they were before. The whole entry
// is still checked. Text has no from, to or sort (filter.ts refuses them), so nothing orders it from these rows. Whoever gives
// text an order one day needs its rows first: a long text would have none. Nothing here is kept as the truth: the triggers make these rows from `data` on every write of it, and
// removing a field's values changes `data` too, so they follow it.
// Objects and arrays aren't looked up by any filter, so they have no rows. `created_seq` is the entry, and is unique.
// The `json_each` row `j` of a field, as an item. Used by the triggers and the one-off fill below, so they can't disagree.
const ITEM_OF_J = `CASE j.type WHEN 'integer' THEN CAST(j.value AS REAL) ELSE j.value END`;
const HAS_ITEM = `(j.type IN ('integer', 'real', 'true', 'false') OR (j.type = 'text' AND length(j.value) <= 200))`;
const ITEM_ROWS = (type: string, created: string, from: string): string =>
  `INSERT INTO field_item (type, field, item, created_seq) SELECT ${type}, j.key, ${ITEM_OF_J}, ${created} ` +
  `FROM ${from} WHERE ${HAS_ITEM}`;
// By what it held, so it needs no index of its own to find them.
const ITEMS_GONE =
  `DELETE FROM field_item WHERE (type, field, item, created_seq) IN ` +
  `(SELECT OLD.type, j.key, ${ITEM_OF_J}, OLD.created_seq FROM json_each(OLD.data) AS j WHERE ${HAS_ITEM});`;
const SCHEMA_9 = `
CREATE TABLE field_item (
  type TEXT NOT NULL,
  field TEXT NOT NULL,
  item,
  created_seq INTEGER NOT NULL,
  PRIMARY KEY (type, field, item, created_seq)
) WITHOUT ROWID;
${ITEM_ROWS('e.type', 'e.created_seq', 'entry AS e, json_each(e.data) AS j')};
CREATE TRIGGER field_item_new AFTER INSERT ON entry BEGIN
  ${ITEM_ROWS('NEW.type', 'NEW.created_seq', 'json_each(NEW.data) AS j')};
END;
CREATE TRIGGER field_item_saved AFTER UPDATE OF data ON entry BEGIN
  ${ITEMS_GONE}
  ${ITEM_ROWS('NEW.type', 'NEW.created_seq', 'json_each(NEW.data) AS j')};
END;
CREATE TRIGGER field_item_gone AFTER DELETE ON entry BEGIN
  ${ITEMS_GONE}
END;
`;

// A preview token (#248) reads what isn't published. It's a column of its own because `access` has a CHECK on its two
// values that SQLite can't change. Never one that writes.
const SCHEMA_10 = `
ALTER TABLE token ADD COLUMN preview INTEGER NOT NULL DEFAULT 0 CHECK (preview = 0 OR (preview = 1 AND access = 'read'));
`;

// The address of a type's preview page (#248), with `{id}` where an entry's id goes. Not in the type file: it's this copy's.
const SCHEMA_11 = `
ALTER TABLE type ADD COLUMN preview_address TEXT CHECK (preview_address IS NULL OR length(preview_address) <= 2048);
`;

// Who saved an entry last, newest first: Writing's "You saved last" (#240) reads five of them for one person.
const SCHEMA_12 = `
CREATE INDEX entry_saved_by_person ON entry (saved_by_person, seq);
`;

// Earlier saves by who made them, for a person's page (#317). It holds all the query reads, so no save's data is touched.
const SCHEMA_13 = `
CREATE INDEX past_saved_by_person ON past (saved_by_person, updated, entry, type);
`;

// Formatted text holds pictures too (#180), and pasted into another entry it gets a copy. What a copy was made from is kept,
// so the same text sent again gets the copy it got. It goes when the copy goes. Not a column of `picture`: `bytes` stays
// last there.
const SCHEMA_14 = `
CREATE TABLE picture_copy (
  picture TEXT PRIMARY KEY REFERENCES picture(id) ON DELETE CASCADE,
  source TEXT NOT NULL
) WITHOUT ROWID;
`;

// Entries that are taken off the site (#295). A table of its own, so that asking never reads an entry's `data`. AUTOINCREMENT:
// a page that showed one mark mustn't match the next.
const SCHEMA_15 = `
CREATE TABLE unpublished (
  n INTEGER PRIMARY KEY AUTOINCREMENT,
  entry TEXT NOT NULL UNIQUE REFERENCES entry(id) ON DELETE CASCADE,
  at TEXT NOT NULL,
  by_name TEXT,
  by_made TEXT,
  by_person INTEGER REFERENCES person(id)
);
`;

// When what's waiting goes out by itself (#225), and what came of it. One row for an entry, `n` new with every change to it, so
// a page can say which one it showed. `due` is a moment, as every other time in here. Once it went out late, `late` is when,
// until somebody saves. Once it was refused, `refused` is when, and `why` says over what, by key: no words, they can have
// names and values in them that nobody would find again.
// The triggers take the time off, so that no way of throwing away, deleting or publishing has to remember to. Unpublishing does it
// in markUnpublished, because it has to also when the entry was off already.
const SCHEMA_16 = `
CREATE TABLE timed (
  n INTEGER PRIMARY KEY AUTOINCREMENT,
  entry TEXT NOT NULL UNIQUE,
  type TEXT NOT NULL REFERENCES type(key),
  due TEXT NOT NULL,
  by_name TEXT,
  by_made TEXT,
  by_person INTEGER REFERENCES person(id),
  late TEXT,
  refused TEXT,
  why TEXT
);
CREATE INDEX timed_due ON timed (due) WHERE late IS NULL AND refused IS NULL;
CREATE TRIGGER timed_waiting_thrown AFTER UPDATE OF thrown ON waiting WHEN NEW.thrown IS NOT NULL BEGIN
  DELETE FROM timed WHERE entry = NEW.entry;
END;
CREATE TRIGGER timed_waiting_gone AFTER DELETE ON waiting
  WHEN OLD.thrown IS NULL AND NOT EXISTS (SELECT 1 FROM unpublished WHERE entry = OLD.entry) BEGIN
  DELETE FROM timed WHERE entry = OLD.entry;
END;
CREATE TRIGGER timed_published AFTER DELETE ON unpublished BEGIN
  DELETE FROM timed WHERE entry = OLD.entry;
END;
CREATE TRIGGER timed_entry_gone AFTER DELETE ON entry BEGIN
  DELETE FROM timed WHERE entry = OLD.id;
END;
CREATE TRIGGER timed_late_waiting AFTER INSERT ON waiting BEGIN
  DELETE FROM timed WHERE entry = NEW.entry AND late IS NOT NULL;
END;
CREATE TRIGGER timed_late_saved AFTER UPDATE OF data ON entry BEGIN
  DELETE FROM timed WHERE entry = NEW.id AND late IS NOT NULL;
END;
`;

// When an entry was off the site and who did it (#369), for whoever has to say later what the site was showing. `unpublished` is
// how it is now and this is what was, one row for each time, `back` empty while it's off. One that was deleted and brought back is off
// from when it was deleted. No words from the entry are in here, so it stays when earlier saves are deleted. It goes with the entry:
// the trigger is for when nothing's left of a deleted one, whichever way that comes.
const SCHEMA_17 = `
CREATE TABLE taken_off (
  n INTEGER PRIMARY KEY AUTOINCREMENT,
  entry TEXT NOT NULL,
  at TEXT NOT NULL,
  by_name TEXT,
  by_made TEXT,
  by_person INTEGER REFERENCES person(id),
  deleted INTEGER NOT NULL DEFAULT 0,
  back TEXT,
  back_name TEXT,
  back_made TEXT,
  back_person INTEGER REFERENCES person(id),
  due TEXT
);
CREATE INDEX taken_off_entry ON taken_off (entry);
CREATE UNIQUE INDEX taken_off_now ON taken_off (entry) WHERE back IS NULL;
INSERT INTO taken_off (entry, at, by_name, by_made, by_person) SELECT entry, at, by_name, by_made, by_person FROM unpublished ORDER BY n;
CREATE TRIGGER taken_off_gone AFTER DELETE ON past WHEN OLD.deleted = 1 AND NOT EXISTS (SELECT 1 FROM entry WHERE id = OLD.entry) BEGIN
  DELETE FROM taken_off WHERE entry = OLD.entry;
END;
`;

// Step n takes a file from schema n to n + 1. A new file goes through all of them, so there is one path. A step that
// has been released is never edited.
const MIGRATIONS = [SCHEMA_1, SCHEMA_2, SCHEMA_3, SCHEMA_4, SCHEMA_5, SCHEMA_6, SCHEMA_7, SCHEMA_8, SCHEMA_9, SCHEMA_10, SCHEMA_11, SCHEMA_12, SCHEMA_13, SCHEMA_14, SCHEMA_15, SCHEMA_16, SCHEMA_17];
export const SCHEMA_VERSION = MIGRATIONS.length;

type TakenOffRow = {
  at: string;
  by_name: string | null;
  by_made: string | null;
  by_person: number | null;
  deleted: number;
  back: string | null;
  back_name: string | null;
  back_made: string | null;
  back_person: number | null;
  due: string | null;
};

type TypeRow = {
  key: string;
  label: string;
  fields: string;
  version: number;
  has_entries: number;
  created: string;
  publishing: number;
  preview_address: string | null;
};
type EntryRow = {
  id: string;
  type: string;
  version: number;
  seq: number;
  created_seq: number;
  data: string;
  created: string;
  updated: string;
  saved_by: string | null;
  saved_by_made: string | null;
  saved_by_person: number | null;
};
type PastRow = Omit<EntryRow, 'id'> & {
  n: number;
  entry: string;
  gone: string;
  gone_by: string | null;
  gone_by_made: string | null;
  gone_by_person: number | null;
};
type WaitingRow = {
  n: number;
  entry: string;
  type: string;
  new: number;
  data: string;
  was: string;
  version: number;
  saved: string;
  thrown: string | null;
  thrown_by: string | null;
  thrown_by_made: string | null;
  thrown_by_person: number | null;
};
type TimedRow = {
  n: number;
  entry: string;
  type: string;
  due: string;
  by_name: string | null;
  by_made: string | null;
  by_person: number | null;
  late: string | null;
  refused: string | null;
  why: string | null;
};
type TokenRow = {
  id: number;
  name: string;
  hash: string;
  access: TokenAccess;
  preview: number;
  every_type: number;
  created: string;
  made_by: string | null;
  made_by_person: number | null;
};
type PersonRow = {
  id: number;
  name: string;
  kind: string;
  made: string;
  out: string | null;
  password: string | null;
  password_set: string | null;
};

function toType(row: TypeRow): TypeRecord {
  return {
    key: row.key,
    label: row.label,
    fields: JSON.parse(row.fields) as FieldDef[],
    version: row.version,
    hasEntries: row.has_entries === 1,
    created: row.created,
    ...(row.publishing === 1 ? { publishing: true } : {}),
    ...(row.preview_address !== null ? { previewAddress: row.preview_address } : {}),
  };
}

function toPerson(row: PersonRow): Person {
  return {
    id: row.id,
    name: row.name,
    kind: row.kind === 'owner' ? 'owner' : 'editor',
    made: row.made,
    out: row.out,
    password: row.password === null ? null : { set: row.password_set! },
  };
}

// As it would be stored, and an empty field the same whether it's there as null or not at all.
function sameData(stored: string, data: Data): boolean {
  const filled = (json: string): Data => Object.fromEntries(Object.entries(JSON.parse(json) as Data).filter(([, value]) => value !== null));
  return isDeepStrictEqual(filled(stored), filled(JSON.stringify(data)));
}

function columnsOf(by: Writer | null): [name: string | null, made: string | null, person: number | null] {
  if (by === null) return [null, null, null];
  if (by === 'admin') return ['admin', null, null];
  return 'person' in by ? ['admin', null, by.person] : [by.token, by.made, null];
}

// Nothing if it's off already: the first time is when it went.
const TAKE_OFF = 'INSERT INTO taken_off (entry, at, by_name, by_made, by_person, deleted) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING';

// Deleted entries of one type that are still kept. An id has one such row at most, and none while it's an entry.
const DELETED = 'FROM past WHERE type = ? AND deleted = 1 AND gone >= ?';

// Deleted before this, and it's gone.
function cutoff(): string {
  return daysAgo(DAYS_KEPT);
}

function daysAgo(days: number): string {
  return new Date(Date.now() - days * DAY).toISOString();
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

function placed(row: EntryRow): Placed {
  return { entry: toEntry(row), seq: row.seq, created: row.created_seq };
}

// Up to this many entries it's quicker to list them than to go looking.
const FEW = 5000;

// The entries that fit one filter by themselves, from an index that has nothing else to read.
function itemsOf(type: string, { key, is, value }: Filter): { sql: string; values: string[] } {
  const op = is === 'exactly' ? '=' : is === 'from' ? '>=' : '<=';
  return { sql: `SELECT created_seq FROM field_item WHERE type = ? AND field = ? AND item ${op} ?`, values: [type, key, value as string] };
}

function entryOf(row: PastRow): Entry {
  return toEntry({ ...row, id: row.entry, seq: 0 });
}

// A new entry that isn't published, shaped like one that is. It has no version: that's how a form tells them apart.
function newEntryOf(row: WaitingRow): Entry {
  return { id: row.entry, type: row.type, version: 0, data: JSON.parse(row.data) as Data, createdAt: row.saved, updatedAt: row.saved };
}

export class Store {
  readonly #db: DatabaseSync;
  #depth = 0;
  // The schema the file had, when opening it changed that. Undefined for a new file and for one that was up to date.
  readonly layoutBefore: number | undefined;

  #dataVersion: unknown;

  constructor(db: DatabaseSync, layoutBefore?: number) {
    this.#db = db;
    this.layoutBefore = layoutBefore;
    db.function('picture_line', { deterministic: true }, (text, id) => (typeof text === 'string' && picturesIn(text).includes(id as string) ? 1 : 0));
    db.exec(PICTURE_WATCH);
  }

  // Quick, however big the file: whoever stops us may not wait (docker kills after 10 seconds). `secure_delete` misses
  // what SQLite moved from one page to another, a few values in a thousand, and those stay in here. A copy never has them,
  // see store-copy.ts.
  close(): void {
    this.#db.close();
  }

  // A whole copy, while everything goes on. See store-copy.ts.
  copyTo(file: string): Promise<void> {
    return copyDatabase(this.#db, file);
  }

  // Runs fn in one transaction. Nested calls join the outer transaction, so a rule check and the
  // write it guards can share one. fn must be synchronous: a returned promise would commit before
  // its work ran, so it is refused and rolled back.
  transaction<T>(fn: () => T): T {
    if (this.#depth > 0) return fn();
    this.#db.exec('BEGIN IMMEDIATE');
    this.#depth = 1;
    try {
      this.#sweep();
      const result = fn();
      if (result instanceof Promise) {
        result.catch(() => {});
        throw new StoreError('a transaction callback must be synchronous; it cannot return a promise');
      }
      this.#settlePictures();
      this.#db.exec('COMMIT');
      return result;
    } catch (error) {
      // SQLite may have rolled back already (a full disk does that). Only roll back what is still open,
      // so the real error is the one that gets thrown.
      if (this.#db.isTransaction) this.#db.exec('ROLLBACK');
      throw error;
    } finally {
      this.#depth = 0;
    }
  }

  // Drops what's past its date. Every write does it on the way, and opening the file does; there's no timer.
  sweep(): void {
    this.transaction(() => {});
  }

  #sweep(): void {
    const old = cutoff();
    // A deleted entry goes with its earlier saves, and what was waiting on it. That first, while `past` still says which.
    this.#db.prepare('DELETE FROM waiting WHERE entry IN (SELECT entry FROM past WHERE deleted = 1 AND gone < ?)').run(old);
    this.#db.prepare('DELETE FROM waiting WHERE thrown < ?').run(old);
    // A deleted entry goes with its earlier saves.
    this.#db.prepare('DELETE FROM past WHERE entry IN (SELECT entry FROM past WHERE deleted = 1 AND gone < ?)').run(old);
    // A day's first that's past its 30 days stays only as one of the newest. Each is looked at once.
    this.#db
      .prepare(
        'DELETE FROM past WHERE daily = 1 AND gone < ? AND ' +
          '(SELECT count(*) FROM past AS newer WHERE newer.entry = past.entry AND newer.deleted = 0 AND newer.version > past.version) >= ?',
      )
      .run(old, SAVES_KEPT);
    this.#db.prepare('UPDATE past SET daily = 0 WHERE daily = 1 AND gone < ?').run(old);
    // A picture that was picked and never saved.
    this.#db.prepare('DELETE FROM picture WHERE entry IS NULL AND picked < ?').run(daysAgo(1));
    this.#db.prepare('DELETE FROM session WHERE used < ?').run(daysAgo(LOGIN_DAYS));
    this.#db.prepare('DELETE FROM invite WHERE made < ?').run(daysAgo(LINK_DAYS));
  }

  // For the entries this write touched: a held picture that one of them has now is its own, and one of theirs that
  // neither the entry nor anything kept of it holds is gone for good.
  #settlePictures(): void {
    if (!this.#db.prepare('SELECT 1 FROM picture_check LIMIT 1').get()) return;
    // Taken one by one, by id, from what the touched entries hold. As one UPDATE, SQLite started from the held pictures
    // and walked every entry of their type on every save.
    const held = (table: string, id: string): string =>
      `SELECT e.${id} AS entry, e.type AS type, value.key AS field, ` +
      "CASE value.type WHEN 'object' THEN value.value ->> 'id' END AS id, CASE value.type WHEN 'text' THEN value.value END AS text " +
      `FROM picture_check CROSS JOIN ${table} AS e ON e.${id} = picture_check.entry CROSS JOIN json_each(e.data) AS value ` +
      "WHERE value.type = 'object' OR (value.type = 'text' AND instr(value.value, '](picture:') > 0)";
    const has = this.#db
      .prepare(`${held('entry', 'id')} UNION ALL ${held('waiting', 'entry')}`)
      .all() as { entry: string; type: string; field: string; id: string | null; text: string | null }[];
    const take = this.#db.prepare('UPDATE picture SET entry = ? WHERE id = ? AND entry IS NULL AND type = ? AND field = ?');
    for (const one of has) {
      for (const id of one.text === null ? [one.id] : picturesIn(one.text)) take.run(one.entry, id, one.type, one.field);
    }
    this.#db.exec(
        'DELETE FROM picture WHERE entry IN (SELECT entry FROM picture_check) ' +
        `AND NOT EXISTS (SELECT 1 FROM entry AS e WHERE e.id = picture.entry AND ${HOLDS('e.data')}) ` +
        `AND NOT EXISTS (SELECT 1 FROM past AS p WHERE p.entry = picture.entry AND ${HOLDS('p.data')}) ` +
        `AND NOT EXISTS (SELECT 1 FROM waiting AS w WHERE w.entry = picture.entry AND ${HOLDS('w.data')});` +
        'DELETE FROM picture_check',
    );
  }

  // Pictures

  // Keeps a picture that was picked on a form, for a day, or for as long as the entry that saves it has it. The id is
  // the secret in its public address, so it isn't made from anything.
  holdPicture(type: string, field: string, picture: { mime: string; width: number; height: number; bytes: Buffer }): string {
    return this.transaction(() => {
      const id = randomBytes(24).toString('base64url');
      this.#db
        .prepare('INSERT INTO picture (id, type, field, mime, width, height, bytes, picked) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
        .run(id, type, field, picture.mime, picture.width, picture.height, picture.bytes, now());
      return id;
    });
  }

  // What anybody with the address gets: only while an entry that's out has it, in a field that isn't removed. Looked
  // up, not stored, so there's no flag to be wrong after a delete, a bring back or a removed field.
  publicPicture(id: string): { mime: string; bytes: Buffer } | undefined {
    const row = this.#db
      .prepare(
        'SELECT picture.field AS field, picture.mime AS mime, picture.bytes AS bytes, type.fields AS fields ' +
          'FROM picture JOIN entry AS e ON e.id = picture.entry AND e.type = picture.type ' +
          `JOIN type ON type.key = picture.type WHERE picture.id = ? AND ${HOLDS('e.data')} ` +
          'AND e.id NOT IN (SELECT entry FROM unpublished)',
      )
      .get(id) as { field: string; mime: string; bytes: Uint8Array; fields: string } | undefined;
    if (!row) return undefined;
    if (!(JSON.parse(row.fields) as FieldDef[]).some((field) => field.key === row.field && !field.hidden)) return undefined;
    return { mime: row.mime, bytes: Buffer.from(row.bytes) };
  }

  // A picture without its bytes. `entry` is null while it's only held for a form.
  pictureInfo(id: string): { type: string; field: string; entry: string | null; width: number; height: number } | undefined {
    const row = this.#db.prepare('SELECT type, field, entry, width, height FROM picture WHERE id = ?').get(id) as
      | { type: string; field: string; entry: string | null; width: number; height: number }
      | undefined;
    return row && { ...row };
  }

  // The copy this entry has, in this field, of the picture with this id.
  pictureCopy(entry: string, field: string, source: string): string | undefined {
    // From the entry's few pictures: a source can have a copy in a thousand entries.
    const row = this.#db
      .prepare('SELECT p.id AS id FROM picture AS p CROSS JOIN picture_copy AS c ON c.picture = p.id WHERE p.entry = ? AND p.field = ? AND c.source = ?')
      .get(entry, field, source) as { id: string } | undefined;
    return row?.id;
  }

  // For the admin, which sees held, deleted and earlier ones too. Everybody else gets publicPicture.
  pictureBytes(id: string): { mime: string; bytes: Buffer } | undefined {
    const row = this.#db.prepare('SELECT mime, bytes FROM picture WHERE id = ?').get(id) as { mime: string; bytes: Uint8Array } | undefined;
    return row && { mime: row.mime, bytes: Buffer.from(row.bytes) };
  }

  samePicture(id: string, bytes: Buffer): boolean {
    return this.#db.prepare('SELECT 1 FROM picture WHERE id = ? AND bytes = ?').get(id, bytes) !== undefined;
  }

  // Types

  createType(type: { key: string; label: string; fields: FieldDef[]; publishing?: boolean }): TypeRecord {
    if (this.getType(type.key)) throw new StoreError(`a type with key "${type.key}" already exists`);
    const created = now();
    this.#db
      .prepare('INSERT INTO type (key, label, fields, version, has_entries, created, publishing) VALUES (?, ?, ?, 1, 0, ?, ?)')
      .run(type.key, type.label, JSON.stringify(type.fields), created, type.publishing ? 1 : 0);
    return this.getType(type.key)!;
  }

  getType(key: string): TypeRecord | undefined {
    const row = this.#db.prepare('SELECT * FROM type WHERE key = ?').get(key) as TypeRow | undefined;
    return row && toType(row);
  }

  listTypes(): TypeRecord[] {
    const rows = this.#db.prepare('SELECT * FROM type ORDER BY created, key').all() as TypeRow[];
    return rows.map(toType);
  }

  // Replaces the label and the field list, and moves the type to its next version. The key is not changed
  // here. The version check is the caller's job, and it happens in the same transaction.
  // `previewAddress` absent keeps what the type has; '' clears it.
  updateType(key: string, patch: { label: string; fields: FieldDef[]; publishing?: boolean; previewAddress?: string }): TypeRecord {
    const current = this.getType(key);
    const fields = current?.hasEntries ? this.#stamped(current.fields, patch.fields) : patch.fields;
    const publishing = patch.publishing ?? current?.publishing === true;
    const address = patch.previewAddress === undefined ? (current?.previewAddress ?? null) : patch.previewAddress || null;
    const result = this.#db
      .prepare('UPDATE type SET label = ?, fields = ?, publishing = ?, preview_address = ?, version = version + 1 WHERE key = ?')
      .run(patch.label, JSON.stringify(fields), publishing ? 1 : 0, address, key);
    if (result.changes !== 1) throw new StoreError(`no type "${key}"`);
    return this.getType(key)!;
  }

  // Changes the type's key. The type rules only allow this before the type's first entry; with entries,
  // the foreign key from entry would refuse it anyway.
  renameType(oldKey: string, newKey: string): void {
    const result = this.#db.prepare('UPDATE type SET key = ? WHERE key = ?').run(newKey, oldKey);
    if (result.changes !== 1) throw new StoreError(`no type "${oldKey}"`);
  }

  // Entries

  // How many entries of a type have something under a field's key, now, waiting or in what's kept of them, deleted ones
  // included. Keys are letters, numbers and underscores, so one is safe inside a quoted JSON path.
  countValues(type: string, field: string): number {
    const path = `$."${field}"`;
    const row = this.#db
      .prepare(
        'WITH expired AS (SELECT entry FROM past WHERE deleted = 1 AND gone < ?3) ' +
          'SELECT count(*) AS n FROM (' +
          'SELECT id FROM entry WHERE type = ?1 AND json_extract(data, ?2) IS NOT NULL ' +
          'UNION SELECT entry FROM past WHERE type = ?1 AND json_extract(data, ?2) IS NOT NULL ' +
          'AND entry NOT IN (SELECT entry FROM expired) ' +
          'UNION SELECT entry FROM waiting WHERE type = ?1 AND json_extract(data, ?2) IS NOT NULL ' +
          'AND (thrown IS NULL OR thrown >= ?3) AND entry NOT IN (SELECT entry FROM expired))',
      )
      .get(type, path, cutoff()) as { n: number };
    return row.n;
  }

  // The deleted ones among those.
  countDeletedValues(type: string, field: string): number {
    const row = this.#db
      .prepare(
        `SELECT count(*) AS n ${DELETED} AND (EXISTS ` +
          '(SELECT 1 FROM past AS kept WHERE kept.entry = past.entry AND json_extract(kept.data, ?3) IS NOT NULL) ' +
          'OR EXISTS (SELECT 1 FROM waiting AS w WHERE w.entry = past.entry AND (w.thrown IS NULL OR w.thrown >= ?2) ' +
          'AND json_extract(w.data, ?3) IS NOT NULL))',
      )
      .get(type, cutoff(), `$."${field}"`) as { n: number };
    return row.n;
  }

  // Takes a field out of every entry of a type, out of what's kept of them and out of what's waiting, thrown away too.
  // Versions, times and the saved order stay as they are. Whether it may happen is the type rules' call.
  removeValues(type: string, field: string): void {
    const path = `$."${field}"`;
    this.transaction(() => {
      this.#db
        .prepare('UPDATE entry SET data = json_remove(data, ?) WHERE type = ? AND json_type(data, ?) IS NOT NULL')
        .run(path, type, path);
      this.#db
        .prepare('UPDATE past SET data = json_remove(data, ?) WHERE type = ? AND json_type(data, ?) IS NOT NULL')
        .run(path, type, path);
      this.#db
        .prepare('UPDATE waiting SET data = json_remove(data, ?1), was = json_remove(was, ?1) WHERE type = ?2 AND json_type(data, ?1) IS NOT NULL')
        .run(path, type);
      // A change with no box left isn't one. A new entry is still an entry.
      this.#db.prepare("DELETE FROM waiting WHERE type = ? AND new = 0 AND data = '{}'").run(type);
      this.#db.prepare('DELETE FROM ref WHERE field = ? AND source IN (SELECT id FROM entry WHERE type = ?)').run(field, type);
    });
  }

  // Writes a field's values another way, everywhere they're kept: entries, what's kept of them, deleted ones included, and
  // what's waiting or was thrown away. `rewrite` gets each value that's there and gives what to keep, the same one to leave
  // it. Whether it may happen, and that what comes out is valid, is the caller's to know.
  //
  // An entry that changes gets a new version, so a form or a script that has the old value can't save over it. Nothing
  // else on it moves: nobody saved it, so no day, no name, no place in the list, and no earlier save. A change that's waiting
  // remembers what its box was published as, and that follows, or publishing would ask about a change nobody made.
  //
  // One row at a time: an article can be megabytes, and all of them together are the whole file. By rowid, the order
  // they're in the file, which is several times quicker than by id. Returns how many entries changed.
  rewriteValues(type: string, field: string, rewrite: (value: unknown) => unknown): number {
    const of = (data: string): unknown => {
      const all = JSON.parse(data) as Data;
      return Object.hasOwn(all, field) ? (all[field] ?? null) : null;
    };
    const changed = (data: string): string | undefined => {
      const all = JSON.parse(data) as Data;
      if (!Object.hasOwn(all, field) || all[field] === null) return undefined;
      const value = rewrite(all[field]);
      if (isDeepStrictEqual(value, all[field])) return undefined;
      all[field] = value;
      return JSON.stringify(all);
    };
    return this.transaction(() => {
      // Before the entries, whose old values the marks are of. Of a deleted entry that's the version it was deleted at.
      const live = this.#db.prepare(
        'SELECT data FROM entry WHERE id = ?1 UNION ALL SELECT data FROM (SELECT data FROM past WHERE entry = ?1 AND deleted = 1 ORDER BY n DESC LIMIT 1) LIMIT 1',
      );
      const put = this.#db.prepare('UPDATE waiting SET data = ?, was = ? WHERE n = ?');
      const rows = this.#db.prepare('SELECT * FROM waiting WHERE type = ?').all(type) as (WaitingRow & { n: number })[];
      for (const row of rows) {
        const was = JSON.parse(row.was) as Record<string, Box>;
        if (!Object.hasOwn(was, field)) continue;
        // A new one was never published, so its marks are of nothing, also when it's deleted and has a row in `past`.
        const there = row.new === 1 ? undefined : (live.get(row.entry) as { data: string } | undefined);
        const before = there ? of(there.data) : null;
        const after = before === null ? null : rewrite(before);
        const data = JSON.parse(changed(row.data) ?? row.data) as Data;
        followPublished(data, was, field, before, after, there !== undefined);
        put.run(JSON.stringify(data), JSON.stringify(was), row.n);
      }
      this.#db.prepare("DELETE FROM waiting WHERE type = ? AND new = 0 AND data = '{}'").run(type);

      const rewriteAll = (table: 'entry' | 'past', set: string): number => {
        // This field alone first, as JSON. Reading a whole article to see that its address is fine takes ten times as long.
        const look = this.#db.prepare(`SELECT data -> ? AS value FROM ${table} WHERE rowid = ?`);
        const read = this.#db.prepare(`SELECT data FROM ${table} WHERE rowid = ?`);
        const write = this.#db.prepare(`UPDATE ${table} SET ${set} WHERE rowid = ?`);
        let count = 0;
        for (const { at } of this.#db.prepare(`SELECT rowid AS at FROM ${table} WHERE type = ? ORDER BY rowid`).all(type) as { at: number }[]) {
          const value = JSON.parse((look.get(field, at) as { value: string | null }).value ?? 'null') as unknown;
          if (value === null || isDeepStrictEqual(rewrite(value), value)) continue;
          const data = changed((read.get(at) as { data: string }).data);
          if (data === undefined) continue;
          write.run(data, at);
          count++;
        }
        return count;
      };
      rewriteAll('past', 'data = ?');
      return rewriteAll('entry', 'data = ?, version = version + 1');
    });
  }

  // What's waiting. The rules are in publishing.ts.

  getWaiting(type: string, id: string): Waiting | undefined {
    const row = this.#db.prepare('SELECT * FROM waiting WHERE entry = ? AND thrown IS NULL AND +type = ?').get(id, type) as
      | WaitingRow
      | undefined;
    return row && this.#toWaiting(row);
  }

  // The entries of a type that have something waiting, new ones too. Not deleted ones: what waits on those comes back
  // with them.
  waitingIds(type: string): string[] {
    const rows = this.#db
      .prepare(
        'SELECT entry FROM waiting WHERE type = ? AND thrown IS NULL ' +
          'AND (new = 1 OR EXISTS (SELECT 1 FROM entry WHERE entry.id = waiting.entry)) ORDER BY n',
      )
      .all(type) as { entry: string }[];
    return rows.map((row) => row.entry);
  }

  // New entries that aren't published (#201), shaped like entries, the last saved first. `seq` is from the same counter as
  // an entry's, so the two go in one list. For the admin only: the API reads `entry`.
  newEntries(type: string): Placed[] {
    const rows = this.#db
      .prepare('SELECT * FROM waiting WHERE type = ? AND thrown IS NULL AND new = 1 ORDER BY version DESC')
      .all(type) as WaitingRow[];
    return rows.map((row) => ({ entry: newEntryOf(row), seq: row.version, created: row.version }));
  }

  // What waits on entries that are out: the entry as it is, and the boxes that would change.
  waitingOnEntries(type: string): { over: Placed; data: Data }[] {
    const rows = this.#db
      .prepare('SELECT entry.*, waiting.data AS boxes FROM waiting JOIN entry ON entry.id = waiting.entry WHERE waiting.type = ? AND thrown IS NULL AND new = 0')
      .all(type) as (EntryRow & { boxes: string })[];
    return rows.map((row) => ({ over: placed(row), data: JSON.parse(row.boxes) as Data }));
  }

  getNewEntry(type: string, id: string): Entry | undefined {
    const row = this.#db.prepare('SELECT * FROM waiting WHERE entry = ? AND thrown IS NULL AND new = 1 AND +type = ?').get(id, type) as
      | WaitingRow
      | undefined;
    return row && newEntryOf(row);
  }

  countNewEntries(type: string): number {
    const row = this.#db.prepare('SELECT count(*) AS n FROM waiting WHERE type = ? AND thrown IS NULL AND new = 1').get(type) as { n: number };
    return row.n;
  }

  // Deletes one. It's kept like any deleted entry, and its boxes with it: the row in `past` is what the pages of deleted
  // entries show, and the one in `waiting` is marked thrown, so nothing reads it until it's brought back.
  deleteNewEntry(type: string, id: string, expectedVersion: number, by: Writer | null = null): DeleteResult {
    return this.transaction((): DeleteResult => {
      const row = this.#db.prepare('SELECT * FROM waiting WHERE entry = ? AND thrown IS NULL AND new = 1 AND +type = ?').get(id, type) as
        | WaitingRow
        | undefined;
      if (!row) return { ok: false, reason: 'not-found' };
      if (row.version !== expectedVersion) return { ok: false, reason: 'stale', currentVersion: row.version };
      const gone = now();
      this.#db
        .prepare(
          'INSERT INTO past (entry, type, version, data, created, created_seq, updated, gone, deleted, gone_by, gone_by_made, gone_by_person, seq) ' +
            'VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?)',
        )
        .run(id, type, row.version, row.data, row.saved, row.version, row.saved, gone, ...columnsOf(by), row.version);
      this.#db
        .prepare('UPDATE waiting SET thrown = ?, thrown_by = ?, thrown_by_made = ?, thrown_by_person = ? WHERE n = ?')
        .run(gone, ...columnsOf(by), row.n);
      return { ok: true };
    });
  }

  // A deleted one that was never published waits again, under a new version. `expectedVersion` is the deleted entry's.
  bringBackNewEntry(type: string, id: string, expectedVersion: number): boolean {
    return this.transaction(() => {
      const row = this.#deletedRow(type, id);
      if (!row || row.version !== expectedVersion) return false;
      const changed = this.#db
        .prepare(
          'UPDATE waiting SET thrown = NULL, thrown_by = NULL, thrown_by_made = NULL, thrown_by_person = NULL, version = ?, saved = ? ' +
            'WHERE entry = ? AND new = 1 AND thrown IS NOT NULL',
        )
        .run(this.#nextSeq(), now(), id).changes;
      if (changed === 0) return false;
      this.#db.prepare('DELETE FROM past WHERE n = ?').run(row.n);
      return true;
    });
  }

  // Entries and new ones that aren't published, together, newest saved first, a page like listEntries gives.
  listWithNew(type: string, options: { limit: number; before?: number }): EntryPage {
    const { limit, before } = options;
    const out: { entry: Entry; seq: number }[] = [];
    for (const one of this.entriesBySaved(type, before)) {
      out.push(one);
      if (out.length > limit) break;
    }
    const news = this.newEntries(type).filter((one) => before === undefined || one.seq < before);
    const all = [...out, ...news].sort((a, b) => b.seq - a.seq);
    const shown = all.slice(0, limit);
    return { entries: shown.map((one) => one.entry), next: all.length > limit ? shown.at(-1)!.seq : null };
  }

  // How many entries have something waiting: changes to one that's out, or all of a new one.
  countWaiting(type: string): number {
    const row = this.#db
      .prepare(
        'SELECT count(*) AS n FROM waiting WHERE type = ? AND thrown IS NULL ' +
          'AND (new = 1 OR EXISTS (SELECT 1 FROM entry WHERE entry.id = waiting.entry))',
      )
      .get(type) as { n: number };
    return row.n;
  }

  // What's waiting: first what couldn't go out at its time (#225), then what's set to go out, the first to go first (#397), then
  // the rest. The first and last of those are the last saved first. `after` is the `next` of the page before. Only the numbers are sorted, not what's typed.
  listWaiting(type: string, options: { limit: number; after?: WaitingPlace }): { waiting: Waiting[]; next: WaitingPlace | null } {
    // Sorted highest first, so a time is taken from a number past any it could be. `tie` puts the ones for the same time in
    // the order they were set, which is the order they go.
    const rows = this.#db
      .prepare(
        'SELECT waiting.*, place.rank AS rank, place.sort AS sort, place.tie AS tie FROM (' +
          'SELECT n, rank, CASE rank WHEN 1 THEN 1000000000000 - unixepoch(due) ELSE version END AS sort, CASE rank WHEN 1 THEN 1000000000000 - timed ELSE 0 END AS tie FROM (' +
          'SELECT w.n AS n, w.version AS version, t.n AS timed, t.due AS due, CASE WHEN t.refused IS NOT NULL THEN 2 WHEN t.n IS NOT NULL AND t.late IS NULL THEN 1 ELSE 0 END AS rank ' +
          'FROM waiting AS w LEFT JOIN timed AS t ON t.entry = w.entry WHERE w.type = ?1 AND w.thrown IS NULL ' +
          'AND (w.new = 1 OR EXISTS (SELECT 1 FROM entry WHERE entry.id = w.entry))' +
          ')) AS place JOIN waiting ON waiting.n = place.n WHERE (place.rank, place.sort, place.tie) < (?2, ?3, ?4) ORDER BY place.rank DESC, place.sort DESC, place.tie DESC LIMIT ?5',
      )
      .all(type, options.after?.rank ?? 2, options.after?.before ?? Number.MAX_SAFE_INTEGER, options.after?.tie ?? Number.MAX_SAFE_INTEGER, options.limit + 1) as (WaitingRow & {
      rank: number;
      sort: number;
      tie: number;
    })[];
    const shown = rows.slice(0, options.limit);
    const last = shown.at(-1);
    return { waiting: shown.map((row) => this.#toWaiting(row)), next: rows.length > options.limit && last ? { rank: last.rank, before: last.sort, tie: last.tie } : null };
  }

  // The newest changes waiting, of every type that publishes, the last changed first (#240's Writing page). Same rows as
  // listWaiting. Publishing off hides them, as the type's own list does.
  recentWaiting(limit: number): Waiting[] {
    const rows = this.#db
      .prepare(
        'SELECT * FROM waiting WHERE thrown IS NULL AND type IN (SELECT key FROM type WHERE publishing = 1) ' +
          'AND (new = 1 OR EXISTS (SELECT 1 FROM entry WHERE entry.id = waiting.entry)) ORDER BY version DESC LIMIT ?',
      )
      .all(limit) as WaitingRow[];
    return rows.map((row) => this.#toWaiting(row));
  }

  // The newest saves of every type, the last saved first, for Writing's "You saved last" (#240): one person's, or anyone's when
  // `person` is left out. An entry with something waiting is only there as what's waiting, since that's its last save. Both
  // are numbered by the save counter, so they sort together.
  recentSaves(limit: number, person?: number): RecentSave[] {
    const mine = (by: Writer | null) => person === undefined || (typeof by === 'object' && by !== null && 'person' in by && by.person === person);
    const entries = (
      person === undefined
        ? this.#db.prepare('SELECT * FROM entry WHERE id NOT IN (SELECT entry FROM waiting WHERE thrown IS NULL) ORDER BY seq DESC LIMIT ?').all(limit)
        : this.#db
            .prepare(
              'SELECT * FROM entry WHERE saved_by_person = ? AND id NOT IN (SELECT entry FROM waiting WHERE thrown IS NULL) ORDER BY seq DESC LIMIT ?',
            )
            .all(person, limit)
    ) as EntryRow[];
    const fromEntries: RecentSave[] = entries.map((row) => ({
      id: row.id,
      type: row.type,
      at: row.updated,
      by: this.#writer(row.saved_by, row.saved_by_made, row.saved_by_person),
      counter: row.seq,
    }));
    // No data here: only the saves are read, and it stops at the first `limit` that are this person's.
    const rows = this.#db
      .prepare(
        'SELECT entry, type, version, was FROM waiting WHERE thrown IS NULL AND (new = 1 OR EXISTS (SELECT 1 FROM entry WHERE entry.id = waiting.entry)) ORDER BY version DESC',
      )
      .iterate() as Iterable<Pick<WaitingRow, 'entry' | 'type' | 'version' | 'was'>>;
    const fromWaiting: RecentSave[] = [];
    for (const row of rows) {
      if (fromWaiting.length === limit) break;
      // A row with no box has no one who saved it, so it's no one's last save.
      const last = lastBox(JSON.parse(row.was) as Record<string, Box>);
      if (last === undefined || !mine(last.by)) continue;
      const by = typeof last.by === 'object' && last.by !== null && 'person' in last.by ? this.#writer(null, null, last.by.person) : last.by;
      fromWaiting.push({ id: row.entry, type: row.type, at: last.at, by, counter: row.version });
    }
    return [...fromEntries, ...fromWaiting].sort((a, b) => b.counter - a.counter).slice(0, limit);
  }

  // What one person saved since `cutoff()`, for their page under People (#317): one row for each entry, with their last
  // save of it, the newest first. Saves that were replaced count, and a deleted entry's, or what somebody has since saved
  // over would be the part that can't be found. A save that was trimmed out of `past` is not found.
  savesBy(person: number): PersonSave[] {
    const since = cutoff();
    const rows = this.#db
      .prepare(
        'SELECT entry AS id, type, max(updated) AS at FROM (' +
          'SELECT id AS entry, type, updated FROM entry WHERE saved_by_person = ?1 AND updated >= ?2 ' +
          'UNION ALL SELECT entry, type, updated FROM past WHERE saved_by_person = ?1 AND updated >= ?2' +
          ') GROUP BY entry',
      )
      .all(person, since) as unknown as PersonSave[];
    const last = new Map(rows.map((row) => [row.id, row]));
    // Saved without publishing is a save too. A new one that was deleted keeps its row here, and no name in `past`.
    // With publishing off nothing waits, but a deleted entry's row can outlive that.
    for (const row of this.#waitingRows('(thrown IS NULL OR new = 1) AND type IN (SELECT key FROM type WHERE publishing = 1)')) {
      for (const box of Object.values(row.was)) {
        const at = last.get(row.entry)?.at ?? since;
        if (isPerson(box.by, person) && box.at >= at) last.set(row.entry, { id: row.entry, type: row.type, at: box.at, unpublished: true });
      }
    }
    return [...last.values()].sort((a, b) => b.at.localeCompare(a.at) || b.id.localeCompare(a.id));
  }

  // What isn't published and was last saved by this person, however long ago (#289), the last saved first. The same rows as
  // recentWaiting, so what's hidden there is here.
  unpublishedBy(person: number): PersonSave[] {
    const theirs: PersonSave[] = [];
    for (const row of this.#waitingRows(
      'thrown IS NULL AND type IN (SELECT key FROM type WHERE publishing = 1) AND (new = 1 OR EXISTS (SELECT 1 FROM entry WHERE entry.id = waiting.entry))',
    )) {
      const box = lastBox(row.was);
      if (box && isPerson(box.by, person)) theirs.push({ id: row.entry, type: row.type, at: box.at });
    }
    return theirs;
  }

  // Who's on what and when, without the data. `where` is ours, never anybody's words.
  *#waitingRows(where: string): Iterable<{ entry: string; type: string; was: Record<string, Box> }> {
    const rows = this.#db.prepare(`SELECT entry, type, was FROM waiting WHERE ${where} ORDER BY version DESC`).iterate() as Iterable<
      Pick<WaitingRow, 'entry' | 'type' | 'was'>
    >;
    for (const row of rows) yield { entry: row.entry, type: row.type, was: JSON.parse(row.was) as Record<string, Box> };
  }

  // No entry has this id, or had it and is still kept, and none that's waiting.
  isFreeId(id: string): boolean {
    return (
      this.#db
        .prepare('SELECT 1 FROM entry WHERE id = ?1 UNION ALL SELECT 1 FROM past WHERE entry = ?1 UNION ALL SELECT 1 FROM waiting WHERE entry = ?1')
        .get(id) === undefined
    );
  }

  // Keeps what's waiting for an entry, instead of what was. `changed` is false when no box holds anything else than
  // before, so the time on it stays. Returns the row as it is then, under a new version.
  putWaiting(
    waiting: { type: string; id: string; isNew: boolean; data: Data; was: Record<string, Box> },
    changed: boolean,
  ): Waiting {
    const { type, id, isNew } = waiting;
    return this.transaction(() => {
      const record = this.getType(type);
      if (!record) throw new StoreError(`no type "${type}"`);
      const data = JSON.stringify(this.#ownPictures(record, id, waiting.data));
      // A person by id only, so a new name is new here too (rule 15).
      const was = JSON.stringify(waiting.was, (key, part: Writer | unknown) =>
        key === 'by' && typeof part === 'object' && part !== null && 'person' in part ? { person: part.person } : part,
      );
      const version = this.#nextSeq();
      const row = this.#db.prepare('SELECT n FROM waiting WHERE entry = ? AND thrown IS NULL').get(id) as { n: number } | undefined;
      if (row) {
        this.#db
          .prepare('UPDATE waiting SET data = ?, was = ?, version = ?, saved = coalesce(?, saved) WHERE n = ?')
          .run(data, was, version, changed ? now() : null, row.n);
      } else {
        this.#db
          .prepare('INSERT INTO waiting (entry, type, new, data, was, version, saved) VALUES (?, ?, ?, ?, ?, ?, ?)')
          .run(id, type, isNew ? 1 : 0, data, was, version, now());
      }
      // A new entry freezes the type's keys like a published one does, or its boxes would lose their fields.
      if (!record.hasEntries) this.#db.prepare('UPDATE type SET has_entries = 1 WHERE key = ?').run(type);
      return this.getWaiting(type, id)!;
    });
  }

  // For good: it was published, or every box was put back.
  removeWaiting(id: string): void {
    this.transaction(() => {
      this.#db.prepare('DELETE FROM waiting WHERE entry = ? AND thrown IS NULL').run(id);
    });
  }

  throwWaiting(type: string, id: string, by: Writer | null): void {
    this.transaction(() => {
      this.#db
        .prepare(
          'UPDATE waiting SET thrown = ?, thrown_by = ?, thrown_by_made = ?, thrown_by_person = ? ' +
            'WHERE entry = ? AND thrown IS NULL AND +type = ?',
        )
        .run(now(), ...columnsOf(by), id, type);
    });
  }

  // One that was thrown away and is still kept, by its version.
  getThrown(type: string, version: number): Waiting | undefined {
    const row = this.#db.prepare('SELECT * FROM waiting WHERE version = ? AND thrown >= ? AND +type = ?').get(version, cutoff(), type) as
      | WaitingRow
      | undefined;
    return row && this.#toWaiting(row);
  }

  // What was thrown away of one entry and is still kept, the last thrown first.
  listThrown(type: string, id: string): Waiting[] {
    const rows = this.#db
      .prepare('SELECT * FROM waiting WHERE entry = ? AND thrown >= ? AND +type = ? ORDER BY thrown DESC, n DESC')
      .all(id, cutoff(), type) as WaitingRow[];
    return rows.map((row) => this.#toWaiting(row));
  }

  // Waits again. The entry mustn't have another one waiting.
  unthrow(version: number): void {
    this.transaction(() => {
      this.#db
        .prepare('UPDATE waiting SET thrown = NULL, thrown_by = NULL, thrown_by_made = NULL, thrown_by_person = NULL WHERE version = ?')
        .run(version);
    });
  }

  forgetThrown(version: number): void {
    this.transaction(() => {
      this.#db.prepare('DELETE FROM waiting WHERE version = ? AND thrown IS NOT NULL').run(version);
    });
  }

  #toWaiting(row: WaitingRow): Waiting {
    const was = JSON.parse(row.was) as Record<string, Box>;
    for (const box of Object.values(was)) {
      const by = box.by;
      if (typeof by === 'object' && by !== null && 'person' in by) box.by = { person: by.person, name: this.getPerson(by.person)!.name };
    }
    return {
      id: row.entry,
      type: row.type,
      isNew: row.new === 1,
      data: JSON.parse(row.data) as Data,
      was,
      version: row.version,
      at: row.saved,
      ...(row.thrown === null
        ? {}
        : { thrown: { at: row.thrown, by: this.#writer(row.thrown_by, row.thrown_by_made, row.thrown_by_person) } }),
    };
  }

  // Taken off the site (#295). The rules are in publishing.ts, and `entry` has it as before: whatever lets something
  // out has to ask here.

  getUnpublished(id: string): Unpublished | undefined {
    const row = this.#db.prepare('SELECT * FROM unpublished WHERE entry = ?').get(id) as
      | { n: number; at: string; by_name: string | null; by_made: string | null; by_person: number | null }
      | undefined;
    return row && { n: row.n, at: row.at, by: this.#writer(row.by_name, row.by_made, row.by_person) };
  }

  // The unpublished entries of a type, the first taken off first.
  unpublishedIds(type: string): string[] {
    const rows = this.#db
      .prepare('SELECT u.entry AS entry FROM unpublished AS u JOIN entry AS e ON e.id = u.entry WHERE e.type = ? ORDER BY u.n')
      .all(type) as { entry: string }[];
    return rows.map((row) => row.entry);
  }

  countUnpublished(type: string): number {
    const row = this.#db.prepare('SELECT count(*) AS n FROM unpublished AS u JOIN entry AS e ON e.id = u.entry WHERE e.type = ?').get(type) as { n: number };
    return row.n;
  }

  // The same with their marks, a page at a time. `after` is the `next` of the page before.
  listUnpublished(type: string, options: { limit: number; after?: number }): { unpublished: { entry: Entry; mark: Unpublished }[]; next: number | null } {
    const rows = this.#db
      .prepare('SELECT u.entry AS id, u.n AS n FROM unpublished AS u JOIN entry AS e ON e.id = u.entry WHERE e.type = ? AND u.n > ? ORDER BY u.n LIMIT ?')
      .all(type, options.after ?? 0, options.limit + 1) as { id: string; n: number }[];
    const shown = rows.slice(0, options.limit);
    return {
      unpublished: shown.map(({ id }) => ({ entry: this.getEntry(type, id)!, mark: this.getUnpublished(id)! })),
      next: rows.length > options.limit ? shown.at(-1)!.n : null,
    };
  }

  // False if it was off already, and then the mark that's there stays, with its name and time. A time to go out (#225) is taken
  // off either way: whoever says so wants it off the site, also at six.
  markUnpublished(id: string, by: Writer | null): boolean {
    return this.transaction(() => {
      this.removeTimed(id);
      const added = this.#db
        .prepare('INSERT INTO unpublished (entry, at, by_name, by_made, by_person) VALUES (?, ?, ?, ?, ?) ON CONFLICT (entry) DO NOTHING')
        .run(id, now(), ...columnsOf(by)).changes;
      if (added > 0) this.#db.prepare(TAKE_OFF).run(id, now(), ...columnsOf(by), 0);
      return added > 0;
    });
  }

  // Newest first.
  listTakenOff(id: string): TakenOff[] {
    const rows = this.#db.prepare('SELECT * FROM taken_off WHERE entry = ? ORDER BY n DESC').all(id) as TakenOffRow[];
    return rows.map((row) => ({
      at: row.at,
      by: this.#writer(row.by_name, row.by_made, row.by_person),
      deleted: row.deleted === 1,
      ...(row.back !== null && {
        back: { at: row.back, by: this.#writer(row.back_name, row.back_made, row.back_person), ...(row.due !== null && { due: row.due }) },
      }),
    }));
  }

  #putBack(id: string, by: Writer | null, due?: string): void {
    this.#db
      .prepare('UPDATE taken_off SET back = ?, back_name = ?, back_made = ?, back_person = ?, due = ? WHERE entry = ? AND back IS NULL')
      .run(now(), ...columnsOf(by), due ?? null, id);
  }

  // Back on the site. What points at it read as empty there and doesn't any more, so it gets a new version: a script that
  // read it in between would otherwise save that empty box over the pick. No day, name or place: nobody saved it.
  removeUnpublished(id: string, by: Writer | null = null, due?: string): void {
    this.transaction(() => {
      if (this.#db.prepare('DELETE FROM unpublished WHERE entry = ?').run(id).changes === 0) return;
      this.#putBack(id, by, due);
      this.#db.prepare('UPDATE entry SET version = version + 1 WHERE id IN (SELECT source FROM ref WHERE target = ?1) AND id != ?1').run(id);
    });
  }

  // When something goes out by itself (#225). The rules are in timed.ts. Taking the time off when what waits is gone, one way or
  // another, is the file's own to do: see SCHEMA_16.

  getTimed(id: string): Timed | undefined {
    const row = this.#db.prepare('SELECT * FROM timed WHERE entry = ?').get(id) as TimedRow | undefined;
    return row && this.#toTimed(row);
  }

  // What should be out by then and wasn't tried yet, the one that's due first first.
  dueBy(moment: string): Timed[] {
    const rows = this.#db.prepare('SELECT * FROM timed WHERE late IS NULL AND refused IS NULL AND due <= ? ORDER BY due, n').all(moment) as TimedRow[];
    return rows.map((row) => this.#toTimed(row));
  }

  // How many of a type are set to go out, and how many couldn't. One that's out, late, is neither.
  countTimed(type: string): { set: number; refused: number } {
    return this.#db
      .prepare('SELECT count(*) FILTER (WHERE late IS NULL AND refused IS NULL) AS "set", count(refused) AS refused FROM timed WHERE type = ?')
      .get(type) as { set: number; refused: number };
  }

  // The ones that couldn't go out, of every type, the last that was due first.
  refusedTimed(): Timed[] {
    const rows = this.#db.prepare('SELECT * FROM timed WHERE refused IS NOT NULL ORDER BY due DESC, n DESC').all() as TimedRow[];
    return rows.map((row) => this.#toTimed(row));
  }

  // What this person has set to go out, the first to go first.
  timedBy(person: number): Timed[] {
    const rows = this.#db.prepare('SELECT * FROM timed WHERE by_person = ? AND late IS NULL AND refused IS NULL ORDER BY due, n').all(person) as TimedRow[];
    return rows.map((row) => this.#toTimed(row));
  }

  // Instead of what was there.
  putTimed(timed: Omit<Timed, 'n'>): void {
    const { id, type, due, by, late, refused } = timed;
    this.transaction(() => {
      this.removeTimed(id);
      this.#db
        .prepare('INSERT INTO timed (entry, type, due, by_name, by_made, by_person, late, refused, why) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
        .run(id, type, due, ...columnsOf(by), late ?? null, refused?.at ?? null, refused ? JSON.stringify({ reason: refused.reason, keys: refused.keys }) : null);
    });
  }

  removeTimed(id: string): void {
    this.transaction(() => {
      this.#db.prepare('DELETE FROM timed WHERE entry = ?').run(id);
    });
  }

  #toTimed(row: TimedRow): Timed {
    return {
      id: row.entry,
      type: row.type,
      n: row.n,
      due: row.due,
      by: this.#writer(row.by_name, row.by_made, row.by_person),
      ...(row.late === null ? {} : { late: row.late }),
      ...(row.refused === null ? {} : { refused: { at: row.refused, ...(JSON.parse(row.why!) as { reason: string; keys: string[] }) } }),
    };
  }

  getEntry(type: string, id: string): Entry | undefined {
    const row = this.#db
      .prepare('SELECT * FROM entry WHERE type = ? AND id = ?')
      .get(type, id) as EntryRow | undefined;
    return row && toEntry(row);
  }

  // The entry of this type, other than `except`, that holds this exact text in this field (#219). Looked up in `field_item`,
  // so a text longer than 200 letters, which has no row, is never found here: the caller refuses it before asking.
  // CROSS JOIN, not JOIN: SQLite would otherwise start at `entry` and read every entry of the type on each save (#219).
  holderOf(type: string, field: string, value: string, except?: string): Entry | undefined {
    const row = this.#db
      .prepare(
        'SELECT e.* FROM field_item AS f CROSS JOIN entry AS e ON e.created_seq = f.created_seq AND e.type = f.type ' +
          'WHERE f.type = ? AND f.field = ? AND f.item = ? AND e.id <> ? LIMIT 1',
      )
      .get(type, field, value, except ?? '') as EntryRow | undefined;
    return row && toEntry(row);
  }

  // Every entry of this type that holds a text in this field, as it's stored, for ticking "No two the same" (#219). Most come
  // from `field_item`. The rest (a text over 200 letters has no row) are read from their JSON here, the only place that
  // reads it, and only those, so a type with short values is not parsed.
  textValues(type: string, field: string): { id: string; value: string }[] {
    const rows = this.#db
      .prepare(
        'SELECT e.id AS id, f.item AS value FROM field_item AS f CROSS JOIN entry AS e ON e.created_seq = f.created_seq AND e.type = f.type ' +
          'WHERE f.type = ? AND f.field = ?',
      )
      .all(type, field) as { id: string; value: string }[];
    const long = this.#db
      .prepare(
        'SELECT id, json_extract(data, ?) AS value FROM entry WHERE type = ? ' +
          'AND created_seq NOT IN (SELECT created_seq FROM field_item WHERE type = ? AND field = ?) ' +
          'AND json_type(data, ?) = \'text\'',
      )
      .all(`$."${field}"`, type, type, field, `$."${field}"`) as { id: string; value: string }[];
    // SQLite keeps a half of an emoji as U+FFFD, both in `field_item` and in json_extract, so an entry with one is read
    // from its JSON, which keeps it exactly (#219). Only those are read so.
    const json = this.#db.prepare('SELECT data FROM entry WHERE id = ?');
    return [...rows, ...long].map((row) => {
      if (!row.value.includes('\ufffd')) return row;
      const all = JSON.parse((json.get(row.id) as { data: string }).data) as Data;
      return { id: row.id, value: typeof all[field] === 'string' ? all[field] : '' };
    });
  }

  // Stores the data it is given, as a whole. Merging with the saved values (so hidden fields survive)
  // is the caller's job, and so is validation. `wanted` is the new entry's id, unless an entry already has it, or a
  // deleted one with other data: that copy stays to be brought back. With the same data, this is it coming back: its
  // row goes, and the versions go on from there, so a page left open since before the delete can't save over it.
  createEntry(type: string, data: Data, wanted?: string, by: Writer | null = null): Entry {
    return this.transaction(() => {
      const record = this.getType(type);
      if (!record) throw new StoreError(`no type "${type}"`);
      const had = this.#db.prepare('SELECT * FROM past WHERE entry = ? AND deleted = 1').get(wanted ?? '') as PastRow | undefined;
      const same = had?.type === type && isDeepStrictEqual(JSON.parse(had.data), JSON.parse(JSON.stringify(data)));
      const free =
        wanted !== undefined &&
        (!had || same) &&
        !this.#db.prepare('SELECT 1 FROM entry WHERE id = ?').get(wanted) &&
        // A new entry that's waiting has its id, published or not.
        !this.#db.prepare('SELECT 1 FROM waiting WHERE entry = ? AND new = 1').get(wanted);
      const id = free ? wanted : randomUUID();
      const version = free && had ? had.version + 1 : 1;
      if (free && had) this.#db.prepare('DELETE FROM past WHERE n = ?').run(had.n);
      const stamp = now();
      data = this.#ownPictures(record, id, data);
      // A new entry is both the newest saved and the newest created, so one counter value serves both.
      const seq = this.#nextSeq();
      this.#db
        .prepare(
          'INSERT INTO entry (id, type, version, seq, created_seq, data, created, updated, saved_by, saved_by_made, saved_by_person) ' +
            'VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
        )
        .run(id, type, version, seq, seq, JSON.stringify(data), stamp, stamp, ...columnsOf(by));
      this.#writeRefs(record, id, data);
      if (!record.hasEntries) {
        this.#db.prepare('UPDATE type SET has_entries = 1 WHERE key = ?').run(type);
      }
      return this.getEntry(type, id)!;
    });
  }

  // Writes only if the entry is still at expectedVersion. The version is checked before the save
  // counter moves, so a refused write leaves no trace.
  updateEntry(type: string, id: string, expectedVersion: number, data: Data, by: Writer | null = null): WriteResult {
    return this.transaction((): WriteResult => {
      const row = this.#db.prepare('SELECT * FROM entry WHERE type = ? AND id = ?').get(type, id) as EntryRow | undefined;
      if (!row) return { ok: false, reason: 'not-found' };
      if (row.version !== expectedVersion) return { ok: false, reason: 'stale', currentVersion: row.version };
      data = this.#ownPictures(this.getType(type)!, id, data);
      // A save that changes nothing isn't one (#183): the version, the day and the name on it stay, and so does its place in
      // the list. A script that sends everything again every night would shuffle all of it.
      if (sameData(row.data, data)) return { ok: true, entry: toEntry(row) };
      this.#keepSave(row, by);
      this.#db
        .prepare(
          'UPDATE entry SET version = version + 1, seq = ?, data = ?, updated = ?, saved_by = ?, saved_by_made = ?, saved_by_person = ? ' +
            'WHERE type = ? AND id = ? AND version = ?',
        )
        .run(this.#nextSeq(), JSON.stringify(data), now(), ...columnsOf(by), type, id, expectedVersion);
      this.#writeRefs(this.getType(type)!, id, data);
      return { ok: true, entry: this.getEntry(type, id)! };
    });
  }

  // Throws, and deletes nothing, while another entry points at this one. What it was is kept for DAYS_KEPT days.
  deleteEntry(type: string, id: string, expectedVersion: number, by: Writer | null = null): DeleteResult {
    return this.transaction((): DeleteResult => {
      const current = this.#versionOf(type, id);
      if (current === undefined) return { ok: false, reason: 'not-found' };
      if (current !== expectedVersion) return { ok: false, reason: 'stale', currentVersion: current };
      this.#db
        .prepare(
          'INSERT INTO past (entry, type, version, data, created, created_seq, updated, saved_by, saved_by_made, saved_by_person, ' +
            'gone, deleted, gone_by, gone_by_made, gone_by_person, seq) ' +
            'SELECT id, type, version, data, created, created_seq, updated, saved_by, saved_by_made, saved_by_person, ?, 1, ?, ?, ?, seq ' +
            'FROM entry WHERE type = ? AND id = ?',
        )
        .run(now(), ...columnsOf(by), type, id);
      this.#db.prepare('DELETE FROM entry WHERE type = ? AND id = ? AND version = ?').run(type, id, expectedVersion);
      return { ok: true };
    });
  }

  // Deleted entries. What's past its date isn't handed out, swept or not.

  getDeleted(type: string, id: string): Deleted | undefined {
    const row = this.#deletedRow(type, id);
    return row && this.#toDeleted(row);
  }

  countDeleted(type: string): number {
    const row = this.#db.prepare(`SELECT count(*) AS n ${DELETED}`).get(type, cutoff()) as { n: number };
    return row.n;
  }

  // Newest deleted first. `before` is the `next` of the page before.
  listDeleted(type: string, options: { limit: number; before?: number }): { deleted: Deleted[]; next: number | null } {
    const rows = this.#db
      .prepare(`SELECT * ${DELETED} AND n < ? ORDER BY n DESC LIMIT ?`)
      .all(type, cutoff(), options.before ?? Number.MAX_SAFE_INTEGER, options.limit + 1) as PastRow[];
    const page = rows.slice(0, options.limit);
    return { deleted: page.map((row) => this.#toDeleted(row)), next: rows.length > options.limit ? page.at(-1)!.n : null };
  }

  // Makes a deleted entry an entry again, under its id, one version on, in its old place in the created order. `data`
  // is what to store, checked by the caller. `expectedVersion` is the version it had when it was deleted.
  restoreEntry(type: string, id: string, expectedVersion: number, data: Data, by: Writer | null = null): WriteResult {
    return this.transaction((): WriteResult => {
      const row = this.#deletedRow(type, id);
      if (!row) return { ok: false, reason: 'not-found' };
      if (row.version !== expectedVersion) return { ok: false, reason: 'stale', currentVersion: row.version };
      data = this.#ownPictures(this.getType(type)!, id, data);
      // One that was never published, brought back with publishing off: it's an entry now, so nothing of it waits.
      this.#db.prepare('DELETE FROM waiting WHERE entry = ? AND new = 1').run(id);
      this.#db
        .prepare(
          'INSERT INTO entry (id, type, version, seq, created_seq, data, created, updated, saved_by, saved_by_made, saved_by_person) ' +
            'VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
        )
        .run(id, type, row.version + 1, this.#nextSeq(), row.created_seq, JSON.stringify(data), row.created, now(), ...columnsOf(by));
      this.#writeRefs(this.getType(type)!, id, data);
      // Where publishing is on, only Publish puts something on the site, whoever deleted it and whenever (#295).
      if (this.getType(type)!.publishing) {
        // Off since it was deleted, or since before that if it was off already.
        this.#db.prepare(TAKE_OFF).run(id, row.gone, row.gone_by, row.gone_by_made, row.gone_by_person, 1);
        this.markUnpublished(id, by);
      } else this.#putBack(id, by);
      // Changed on the way back, what it was is an earlier save from now on. Unchanged, there's nothing to keep.
      if (sameData(row.data, data)) this.#db.prepare('DELETE FROM past WHERE n = ?').run(row.n);
      else {
        this.#db
          .prepare(
            'UPDATE past SET deleted = 0, daily = NOT EXISTS (SELECT 1 FROM past AS other WHERE other.entry = ? ' +
              'AND other.deleted = 0 AND substr(other.gone, 1, 10) = substr(?, 1, 10)) WHERE n = ?',
          )
          .run(id, row.gone, row.n);
        this.#trimSaves(id);
      }
      return { ok: true, entry: this.getEntry(type, id)! };
    });
  }

  // Earlier saves of an entry that's there, newest first.
  listSaves(type: string, id: string): Save[] {
    const rows = this.#db
      .prepare('SELECT * FROM past WHERE entry = ? AND +type = ? AND deleted = 0 ORDER BY version DESC')
      .all(id, type) as PastRow[];
    const old = cutoff();
    return rows
      .filter((row, i) => i < SAVES_KEPT || row.gone >= old)
      .map((row) => ({
        version: row.version,
        data: JSON.parse(row.data) as Data,
        at: row.updated,
        by: this.#writer(row.saved_by, row.saved_by_made, row.saved_by_person),
        seq: row.seq,
      }));
  }

  removeSaves(type: string, id: string): void {
    this.transaction(() => {
      this.#db.prepare('DELETE FROM past WHERE entry = ? AND +type = ? AND deleted = 0').run(id, type);
    });
  }

  // Who saved an entry as it is now. Null when nobody knows.
  savedBy(type: string, id: string): Writer | null {
    const row = this.#db.prepare('SELECT saved_by, saved_by_made, saved_by_person FROM entry WHERE type = ? AND id = ?').get(type, id) as
      | EntryRow
      | undefined;
    return row ? this.#writer(row.saved_by, row.saved_by_made, row.saved_by_person) : null;
  }

  // Takes everything kept of a deleted entry out, for good.
  removeDeleted(type: string, id: string): void {
    this.transaction(() => {
      this.#db.prepare('DELETE FROM waiting WHERE entry = ? AND +type = ? AND NOT EXISTS (SELECT 1 FROM entry WHERE id = ?)').run(id, type, id);
      this.#db.prepare('DELETE FROM past WHERE type = ? AND entry = ?').run(type, id);
    });
  }

  // By id. The `+` keeps SQLite off the index on type, which would walk every deleted entry of the type to find one.
  #deletedRow(type: string, id: string): PastRow | undefined {
    return this.#db
      .prepare('SELECT * FROM past WHERE entry = ? AND deleted = 1 AND +type = ? AND gone >= ?')
      .get(id, type, cutoff()) as PastRow | undefined;
  }

  // What points at an entry, oldest created first: which entry, of which type, through which field. An entry that points
  // at itself isn't listed, because that doesn't stop its delete. After those, what isn't published yet and points at it (#276).
  referrers(id: string): Referrer[] {
    const published = this.#db
      .prepare(
        'SELECT entry.type AS type, ref.field AS field, entry.id AS id FROM ref JOIN entry ON entry.id = ref.source ' +
          'WHERE ref.target = ? AND ref.source != ? ORDER BY entry.created_seq, ref.field',
      )
      .all(id, id)
      .map((row) => ({ ...(row as Referrer) }));
    return [...published, ...this.#waitingReferrers(id)];
  }

  // What's waiting has no rows in `ref`, so this reads all of it that has the id anywhere. A deleted entry's comes back with it,
  // and holds nobody until then.
  #waitingReferrers(id: string): Referrer[] {
    const rows = this.#db
      .prepare(
        'SELECT * FROM waiting WHERE thrown IS NULL AND instr(data, ?1) > 0 AND entry != ?1 ' +
          'AND (new = 1 OR EXISTS (SELECT 1 FROM entry WHERE entry.id = waiting.entry)) ORDER BY n',
      )
      .all(id) as WaitingRow[];
    return rows.flatMap((row) => {
      const data = JSON.parse(row.data) as Data;
      const through = this.getType(row.type)!.fields.filter(({ kind, key }) => kind === 'reference' && Object.hasOwn(data, key) && data[key] === id);
      return through.map(({ key }): Referrer => ({ type: row.type, field: key, id: row.entry, waiting: row.new === 1 ? 'new' : 'changed' }));
    });
  }

  // Every entry that any of these points at, by id, in one query however many there are.
  targetsOf(sources: readonly string[]): Map<string, Entry> {
    const rows = this.#db
      .prepare('SELECT * FROM entry WHERE id IN (SELECT target FROM ref WHERE source IN (SELECT value FROM json_each(?)))')
      .all(JSON.stringify(sources)) as EntryRow[];
    return new Map(rows.map((row) => [row.id, toEntry(row)]));
  }

  // The entries with these ids, whatever their types, deleted ones that are still kept too: this is for names, and
  // deleted entries point at each other. An id that's neither is left out.
  entriesWithIds(ids: readonly string[]): Map<string, Entry> {
    const rows = this.#db
      .prepare('SELECT * FROM entry WHERE id IN (SELECT value FROM json_each(?))')
      .all(JSON.stringify(ids)) as EntryRow[];
    const deleted = this.#db
      .prepare('SELECT * FROM past WHERE deleted = 1 AND gone >= ? AND entry IN (SELECT value FROM json_each(?))')
      .all(cutoff(), JSON.stringify(ids)) as PastRow[];
    // New ones that aren't published have names too, for another that's waiting and points at one. No entry that's out can.
    const news = this.#db
      .prepare('SELECT * FROM waiting WHERE thrown IS NULL AND new = 1 AND entry IN (SELECT value FROM json_each(?))')
      .all(JSON.stringify(ids)) as WaitingRow[];
    const found = [...rows.map(toEntry), ...deleted.map(entryOf), ...news.map(newEntryOf)];
    return new Map(found.map((entry) => [entry.id, entry]));
  }

  // Every entry of a type, oldest created first, one at a time, so a check over a big type does not hold
  // them all in memory. Used by the type rules; nothing may write while it runs.
  *allEntries(type: string): Generator<Entry> {
    const rows = this.#db
      .prepare('SELECT * FROM entry WHERE type = ? ORDER BY created_seq')
      .iterate(type);
    for (const row of rows) yield toEntry(row as EntryRow);
  }

  // Entries of a type one at a time, oldest created first, each with the number to go on from (`after`), so a reader can
  // stop, let others at the file, and carry on with a new one. Nothing may write between two entries of the same one.
  *entriesByCreated(type: string, after = 0): Generator<{ entry: Entry; seq: number }> {
    const rows = this.#db
      .prepare('SELECT * FROM entry WHERE type = ? AND created_seq > ? ORDER BY created_seq')
      .iterate(type, after);
    for (const row of rows) yield { entry: toEntry(row as EntryRow), seq: (row as EntryRow).created_seq };
  }

  // An entry that this field of some entry points at, with nothing in its field `by`. Without `by`, any it points at.
  // Asks about what's pointed at first, since that's usually far fewer than what points.
  pointedWithout(type: string, field: string, target: string, by?: string): string | undefined {
    const row = this.#db
      .prepare(
        `SELECT id FROM entry AS pointed WHERE type = ? AND (? IS NULL OR coalesce(data ->> ?, '') = '') AND EXISTS (` +
          'SELECT 1 FROM ref JOIN entry AS pointing ON pointing.id = ref.source ' +
          'WHERE ref.target = pointed.id AND ref.field = ? AND pointing.type = ?) ORDER BY created_seq LIMIT 1',
      )
      .get(target, by ?? null, `$."${by ?? ''}"`, field, type) as { id: string } | undefined;
    return row?.id;
  }

  // Entries of a type one at a time, newest saved first, each with the number a next page starts from (`before`).
  // Nothing may write while it runs.
  //
  // `data` comes as bytes: node:sqlite makes a string of text four times slower than Buffer does as soon as there's a
  // curly quote in it, and that was half of a search (#210).
  *entriesBySaved(type: string, before?: number): Generator<Placed> {
    const rows = this.#db
      .prepare('SELECT id, type, version, seq, created_seq, created, updated, CAST(data AS BLOB) AS bytes FROM entry WHERE type = ? AND seq < ? ORDER BY seq DESC')
      .iterate(type, before ?? Number.MAX_SAFE_INTEGER);
    for (const row of rows) {
      const { bytes, ...rest } = row as Omit<EntryRow, 'data'> & { bytes: Uint8Array };
      const data = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString();
      yield { entry: toEntry({ ...rest, data } as EntryRow), seq: rest.seq, created: rest.created_seq };
    }
  }

  // The number of the last save there was, of any type.
  lastSave(): number {
    return scalar(this.#db, 'SELECT max(seq) FROM entry') ?? 0;
  }

  // The next entries of any type, going down from this number, and the ones with these numbers, the last saved first.
  entriesBelow(seq: number, limit: number): Placed[] {
    const rows = this.#db.prepare('SELECT * FROM entry WHERE seq < ? ORDER BY seq DESC LIMIT ?').all(seq, limit) as EntryRow[];
    return rows.map(placed);
  }

  entriesAt(seqs: readonly number[]): Placed[] {
    const rows = this.#db.prepare('SELECT * FROM entry WHERE seq IN (SELECT value FROM json_each(?)) ORDER BY seq DESC').all(JSON.stringify(seqs)) as EntryRow[];
    return rows.map(placed);
  }

  // The same by when they were made, in no order. Of these numbers, `seqs` are saves.
  entriesMadeAt(created: readonly number[]): Placed[] {
    const rows = this.#db.prepare('SELECT * FROM entry WHERE created_seq IN (SELECT value FROM json_each(?))').all(JSON.stringify(created)) as EntryRow[];
    return rows.map(placed);
  }

  madeAt(seqs: readonly number[]): number[] {
    const rows = this.#db.prepare('SELECT created_seq AS n FROM entry WHERE seq IN (SELECT value FROM json_each(?))').all(JSON.stringify(seqs));
    return (rows as { n: number }[]).map(({ n }) => n);
  }

  idsAt(seqs: readonly number[]): string[] {
    return (this.#db.prepare('SELECT id FROM entry WHERE seq IN (SELECT value FROM json_each(?))').all(JSON.stringify(seqs)) as { id: string }[]).map(({ id }) => id);
  }

  // Notes from now on which entries are written, by whatever way: nobody has to remember to say so. `savesSince` gives some of
  // them, and `savesSeen` says they're dealt with, or all of them. 'unknown' when another process wrote in the file.
  watchSaves(): void {
    this.#db.exec(SAVE_WATCH);
  }

  unwatchSaves(): void {
    this.#db.exec('DROP TRIGGER IF EXISTS save_new; DROP TRIGGER IF EXISTS save_saved; DROP TRIGGER IF EXISTS save_gone; DROP TABLE IF EXISTS save_seen');
  }

  savesSince(limit: number): number[] | 'unknown' {
    if (scalar(this.#db, 'PRAGMA data_version') !== this.#dataVersion) return 'unknown';
    return (this.#db.prepare('SELECT seq FROM save_seen ORDER BY seq LIMIT ?').all(limit) as { seq: number }[]).map(({ seq }) => seq);
  }

  savesSeen(seqs?: readonly number[]): void {
    if (seqs) this.#db.prepare('DELETE FROM save_seen WHERE seq IN (SELECT value FROM json_each(?))').run(JSON.stringify(seqs));
    else {
      this.#db.exec('DELETE FROM save_seen');
      this.#dataVersion = scalar(this.#db, 'PRAGMA data_version');
    }
  }

  // Newest first, by the order given: 'saved' (the last save; the default) or 'created'. `before` is
  // the `next` of the previous page and only means something in the order it came from; limit is
  // capped at 200. A limit or cursor that is not a whole number is refused, not guessed at.
  listEntries(
    type: string,
    options: {
      limit?: number;
      before?: number;
      order?: 'saved' | 'created';
      // An entry has to fit all of them.
      where?: readonly Filter[];
      // Instead of `order`. A next page then takes both: `before` is the `next` of the page before, and `beforeValue` is
      // what its last entry had in the field, as it was then. That entry may have been changed or deleted since.
      sort?: Sort;
      beforeValue?: string | number | null;
      // Leave out the ones that are unpublished (#295): what apps ask for. The admin lists them all.
      out?: boolean;
    } = {},
  ): EntryPage {
    const requested = options.limit ?? 50;
    if (!Number.isInteger(requested)) throw new StoreError('limit must be a whole number');
    if (options.before !== undefined && !Number.isInteger(options.before)) {
      throw new StoreError('before must be a whole number, the next value from a previous page');
    }
    const { sort } = options;
    const byCreated = options.order === 'created' || sort !== undefined;
    const column = byCreated ? 'created_seq' : 'seq';
    const limit = Math.min(Math.max(1, requested), 200);
    // A key is a-z, 0-9 and _, so it can't end a path early.
    const path = (key: string): string => `$."${key}"`;
    // Each filter is still checked on the entry, as it always was. Before that, `field_item` narrows the entries down to
    // those it could match, so a filter never walks every entry's JSON.
    const narrowed = (alias: string): { sql: string[]; values: (string | number)[] } => {
      const sql: string[] = [];
      const values: (string | number)[] = [];
      if (options.out) sql.push(`${alias}.id NOT IN (SELECT entry FROM unpublished)`);
      for (const { key, is, value } of options.where ?? []) {
        if (is === 'exactly') {
          // Compared as JSON text (`->`, not `->>`), so a true isn't a 1 and every kind goes the same way.
          sql.push(`${alias}.data -> ? = ?`);
          values.push(path(key), JSON.stringify(value));
        } else {
          sql.push(`${alias}.data ->> ? ${is === 'from' ? '>=' : '<='} ?`);
          values.push(path(key), value as string | number);
        }
        const op = is === 'exactly' ? '=' : is === 'from' ? '>=' : '<=';
        const plain = typeof value === 'boolean' ? Number(value) : value;
        // Longer text has no rows, so it's looked for as if there were none of this.
        if (typeof plain === 'string' && [...plain].length > 200) continue;
        sql.push(`${alias}.created_seq IN (SELECT created_seq FROM field_item WHERE type = ? AND field = ? AND item ${op} ?)`);
        values.push(type, key, plain);
      }
      return { sql, values };
    };
    const pageOf = (rows: EntryRow[]): EntryPage => {
      const page = rows.slice(0, limit);
      const last = page.at(-1);
      return {
        entries: page.map(toEntry),
        next: rows.length > limit && last ? (byCreated ? last.created_seq : last.seq) : null,
      };
    };
    if (!sort) {
      const mine = narrowed('e');
      const conditions = ['e.type = ?', ...mine.sql];
      const values: (string | number)[] = [type, ...mine.values];
      if (options.before !== undefined) {
        conditions.push(`e.${column} < ?`);
        values.push(options.before);
      }
      const rows = this.#db
        .prepare(`SELECT e.* FROM entry AS e WHERE ${conditions.join(' AND ')} ORDER BY e.${column} DESC LIMIT ?`)
        .all(...values, limit + 1) as EntryRow[];
      return pageOf(rows);
    }
    // Sorted: the entries that have a value, in the order of the value and then newest created first, and after them the
    // ones with nothing in the field, newest created first. A "next" that ended among the empty ones has no value to go by.
    const cursorIsEmpty = options.before !== undefined && (options.beforeValue ?? null) === null;
    const last = options.beforeValue ?? null;
    const rows: EntryRow[] = [];
    if (!cursorIsEmpty) {
      const mine = narrowed('e');
      const conditions = ['f.type = ?', 'f.field = ?', ...mine.sql];
      const values: (string | number)[] = [type, sort.key, ...mine.values];
      if (options.before !== undefined) {
        const past = sort.descending ? '<' : '>';
        // The first half says the same as the second does, and is what SQLite can start from. Without it, page two of a list
        // is put in order from all there is.
        conditions.push(`f.item ${past}= ? AND (f.item ${past} ? OR f.created_seq < ?)`);
        values.push(last as string | number, last as string | number, options.before);
      }
      rows.push(
        ...(this.#db
          .prepare(
            'SELECT e.* FROM field_item AS f JOIN entry AS e ON e.created_seq = f.created_seq ' +
              `WHERE ${conditions.join(' AND ')} ORDER BY f.item ${sort.descending ? 'DESC' : 'ASC'}, f.created_seq DESC LIMIT ?`,
          )
          .all(...values, limit + 1 - rows.length) as EntryRow[]),
      );
    }
    // The empty ones come after. Counting first means a field that every entry has never reads them.
    if (rows.length <= limit) {
      const counts = this.#db
        .prepare(
          'SELECT (SELECT count(*) FROM entry WHERE type = ?) > (SELECT count(*) FROM field_item WHERE type = ? AND field = ?) AS missing',
        )
        .get(type, type, sort.key) as { missing: number };
      if (counts.missing) {
        const mine = narrowed('e');
        const conditions = [
          'e.type = ?',
          'e.created_seq NOT IN (SELECT created_seq FROM field_item WHERE type = ? AND field = ?)',
          ...mine.sql,
        ];
        const values: (string | number)[] = [type, type, sort.key, ...mine.values];
        if (cursorIsEmpty) {
          conditions.push('e.created_seq < ?');
          values.push(options.before!);
        }
        rows.push(
          ...(this.#db
            .prepare(`SELECT e.* FROM entry AS e WHERE ${conditions.join(' AND ')} ORDER BY e.created_seq DESC LIMIT ?`)
            .all(...values, limit + 1 - rows.length) as EntryRow[]),
        );
      }
    }
    return pageOf(rows);
  }

  // Which entries fit all of `where`, as numbers (#236). Asked of `field_item` alone, no entry is read: so only for kinds whose
  // every value has a row there, a date, a choice or a reference, never a text. What's waiting isn't in it.

  countFitting(type: string, where: readonly Filter[]): number {
    const [first, ...rest] = this.#fewestFirst(type, where);
    const probes = rest.map(({ filter }) => itemsOf(type, filter));
    const mine = itemsOf(type, first!.filter);
    const sql = `SELECT count(*) AS n FROM (${mine.sql}) AS f WHERE 1${probes.map(({ sql }) => ` AND f.created_seq IN (${sql})`).join('')}`;
    return (this.#db.prepare(sql).get(...mine.values, ...probes.flatMap(({ values }) => values)) as { n: number }).n;
  }

  // The last saved first, going down from `before`.
  fittingBySaved(type: string, where: readonly Filter[], before: number, limit: number): number[] {
    const [first, ...rest] = this.#fewestFirst(type, where);
    // A few are put in order. Of many, the next ones are near the top of the list, so it goes down that.
    const few = first!.count <= FEW;
    const probes = (few ? rest : [first!, ...rest]).map((one) => this.#probe(type, one, 'e'));
    const mine = few ? itemsOf(type, first!.filter) : { sql: '', values: [] };
    // The + keeps SQLite from looking for each of the few along the whole list.
    const own = few ? '+' : '';
    const from = few ? `(${mine.sql}) AS f CROSS JOIN entry AS e ON e.created_seq = f.created_seq` : 'entry AS e';
    const rows = this.#db
      .prepare(`SELECT e.seq AS seq FROM ${from} WHERE ${own}e.type = ? AND ${own}e.seq < ?${probes.map(({ sql }) => ` AND ${sql}`).join('')} ORDER BY e.seq DESC LIMIT ?`)
      .all(...mine.values, type, before, ...probes.flatMap(({ values }) => values), limit) as { seq: number }[];
    return rows.map(({ seq }) => seq);
  }

  // The lowest value in the field `by` first, and of the same value the newest made first, going on from `after`. An entry with
  // nothing in that field isn't in it.
  fittingByItem(type: string, by: string, where: readonly Filter[], after: { at: string; n: number } | undefined, limit: number): { at: string; created: number }[] {
    const range = where.filter(({ key, is }) => key === by && is !== 'exactly');
    const probes = this.#fewestFirst(type, where.filter((filter) => !range.includes(filter))).map((one) => this.#probe(type, one, 'f'));
    const conditions = [...range.map(({ is }) => `f.item ${is === 'from' ? '>=' : '<='} ?`), ...probes.map(({ sql }) => sql)];
    const values: (string | number)[] = [...range.map(({ value }) => value as string), ...probes.flatMap(({ values }) => values)];
    if (after) {
      conditions.push('f.item >= ? AND (f.item > ? OR f.created_seq < ?)');
      values.push(after.at, after.at, after.n);
    }
    return this.#db
      .prepare(
        `SELECT f.item AS at, f.created_seq AS created FROM field_item AS f WHERE f.type = ? AND f.field = ?${conditions.map((one) => ` AND ${one}`).join('')} ` +
          'ORDER BY f.item, f.created_seq DESC LIMIT ?',
      )
      .all(type, by, ...values, limit) as { at: string; created: number }[];
  }

  // Each filter with how many fit it by itself, the fewest first. Counting them is a walk along the index.
  #fewestFirst(type: string, where: readonly Filter[]): { filter: Filter; count: number }[] {
    const count = (filter: Filter) => {
      const { sql, values } = itemsOf(type, filter);
      return (this.#db.prepare(`SELECT count(*) AS n FROM (${sql})`).get(...values) as { n: number }).n;
    };
    return where.map((filter) => ({ filter, count: count(filter) })).sort((a, b) => a.count - b.count);
  }

  // Whether the entry `alias` is on fits this too. A few are listed once, of many each is looked up. A from or a to can't be
  // looked up for one entry.
  #probe(type: string, { filter, count }: { filter: Filter; count: number }, alias: string): { sql: string; values: string[] } {
    const { sql, values } = itemsOf(type, filter);
    if (count <= FEW || filter.is !== 'exactly') return { sql: `${alias}.created_seq IN (${sql})`, values };
    return { sql: `EXISTS (${sql} AND created_seq = ${alias}.created_seq)`, values };
  }

  // How many entries a type has, so a list can say how many it isn't showing.
  countEntries(type: string): number {
    const row = this.#db.prepare('SELECT COUNT(*) AS n FROM entry WHERE type = ?').get(type) as { n: number };
    return row.n;
  }

  // Tokens. The caller makes the secret and passes its hash; only the hash is stored.

  createToken(token: { name: string; hash: string; access: TokenAccess; preview?: boolean; types: Opens; by?: Writer }): Token {
    const [by, , person] = columnsOf(token.by ?? null);
    return this.transaction(() => {
      const result = this.#db
        .prepare('INSERT INTO token (name, hash, access, preview, every_type, created, made_by, made_by_person) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
        .run(token.name, token.hash, token.access, token.preview ? 1 : 0, token.types === 'every' ? 1 : 0, now(), by, person);
      const id = Number(result.lastInsertRowid);
      if (token.types !== 'every') {
        const insert = this.#db.prepare('INSERT INTO token_type (token, type) VALUES (?, ?)');
        for (const type of new Set(token.types)) insert.run(id, type);
      }
      return this.#toToken(this.#db.prepare('SELECT * FROM token WHERE id = ?').get(id) as TokenRow);
    });
  }

  listTokens(): Token[] {
    const rows = this.#db.prepare('SELECT * FROM token ORDER BY created, id').all() as TokenRow[];
    return rows.map((row) => this.#toToken(row));
  }

  findTokenByHash(hash: string): Token | undefined {
    const row = this.#db.prepare('SELECT * FROM token WHERE hash = ?').get(hash) as TokenRow | undefined;
    return row && this.#toToken(row);
  }

  deleteToken(id: number): boolean {
    return this.#db.prepare('DELETE FROM token WHERE id = ?').run(id).changes === 1;
  }

  // People. The rules are in people.ts: how a name is folded, how a password is hashed. Every secret comes in as a hash.

  // Undefined when the name is taken, by somebody who's out too.
  addPerson(person: { name: string; folded: string; kind: PersonKind }): Person | undefined {
    const row = this.transaction(() =>
      this.#db
        .prepare('INSERT INTO person (name, folded, kind, made) VALUES (?, ?, ?, ?) ON CONFLICT (folded) DO NOTHING RETURNING *')
        .get(person.name, person.folded, person.kind, now()),
    ) as PersonRow | undefined;
    return row && toPerson(row);
  }

  getPerson(id: number): Person | undefined {
    const row = this.#personRow('id = ?', id);
    return row && toPerson(row);
  }

  hasPeople(): boolean {
    return this.#db.prepare('SELECT 1 FROM person LIMIT 1').get() !== undefined;
  }

  listPeople(): Person[] {
    return (this.#db.prepare('SELECT * FROM person ORDER BY folded').all() as PersonRow[]).map(toPerson);
  }

  // By the name as it's compared, somebody who's out too.
  personNamed(folded: string): Person | undefined {
    const row = this.#personRow('folded = ?', folded);
    return row && toPerson(row);
  }

  // Undefined when somebody else has the name, or they're out.
  renamePerson(id: number, name: string, folded: string): Person | undefined {
    const row = this.transaction(() =>
      this.#db
        .prepare(
          'UPDATE person SET name = ?, folded = ? WHERE id = ? AND out IS NULL ' +
            'AND NOT EXISTS (SELECT 1 FROM person AS other WHERE other.folded = ? AND other.id <> person.id) RETURNING *',
        )
        .get(name, folded, id, folded),
    ) as PersonRow | undefined;
    return row && toPerson(row);
  }

  // Undefined when they're out. Links an owner made stop working when they're made an editor: whoever made one can open it,
  // and it may be an owner's.
  changeKind(id: number, kind: PersonKind): Person | undefined {
    return this.transaction(() => {
      const row = this.#db.prepare('UPDATE person SET kind = ? WHERE id = ? AND out IS NULL RETURNING *').get(kind, id) as PersonRow | undefined;
      if (row && kind !== 'owner') this.#db.prepare('DELETE FROM invite WHERE made_by = ? AND person <> ?').run(id, id);
      return row && toPerson(row);
    });
  }

  // The links that work now, one for each person at most.
  listInvites(): Invite[] {
    return this.#db
      .prepare('SELECT person, hash, made_by AS by, made FROM invite WHERE made >= ? ORDER BY person')
      .all(daysAgo(LINK_DAYS)) as Invite[];
  }

  // For a login: somebody who's in and has a password.
  passwordOf(folded: string): { person: number; password: string } | undefined {
    const row = this.#personRow('folded = ? AND out IS NULL', folded);
    return row && row.password !== null ? { person: row.id, password: row.password } : undefined;
  }

  // From now on they can't get in, and neither can anybody with a link they made. Their password goes too: whoever comes
  // back sets a new one. Tokens they made, and people who used a link of theirs, are for a person to decide about.
  takeOut(id: number): void {
    this.transaction(() => {
      this.#db
        .prepare('UPDATE person SET out = ?, password = NULL, password_set = NULL WHERE id = ? AND out IS NULL')
        .run(now(), id);
      this.#db.prepare('DELETE FROM invite WHERE person = ? OR made_by = ?').run(id, id);
      this.#db.prepare('DELETE FROM session WHERE person = ?').run(id);
    });
  }

  // The way back for somebody who's out, with the first link in the same go. False when they aren't out, or `by` is.
  letBackIn(id: number, kind: PersonKind, hash: string, by: number | null): boolean {
    return this.transaction(() => {
      if (!this.#personRow('id = ? AND out IS NOT NULL', id)) return false;
      if (by !== null && !this.#personRow('id = ? AND out IS NULL', by)) return false;
      this.#db.prepare('UPDATE person SET out = NULL, kind = ? WHERE id = ?').run(kind, id);
      return this.invite(id, hash, by);
    });
  }

  // A link to set a password with, instead of the one there was. Changes nothing for the person until it's used. `by` is
  // who made it, null for the server password. False when there's nobody to make it for, or `by` was taken out before the
  // form they sent had arrived.
  invite(person: number, hash: string, by: number | null): boolean {
    return this.transaction(() => {
      if (!this.#personRow('id = ? AND out IS NULL', person)) return false;
      if (by !== null && !this.#personRow('id = ? AND out IS NULL', by)) return false;
      this.#db
        .prepare(
          'INSERT INTO invite (person, hash, made_by, made) VALUES (?, ?, ?, ?) ' +
            'ON CONFLICT (person) DO UPDATE SET hash = excluded.hash, made_by = excluded.made_by, made = excluded.made',
        )
        .run(person, hash, by, now());
      return true;
    });
  }

  // Who a link is for, while it works. Looking doesn't use it up.
  invited(hash: string): Person | undefined {
    const row = this.#personRow('id = (SELECT person FROM invite WHERE hash = ? AND made >= ?)', hash, daysAgo(LINK_DAYS));
    return row && toPerson(row);
  }

  // Uses a link up. The password there was ends here, and so does what it was good for: the logins, and the links they made
  // that nobody has used. Somebody else may have had that password, and made one to come back with.
  acceptInvite(hash: string, password: string): Person | undefined {
    return this.transaction(() => {
      const person = this.invited(hash);
      if (!person) return undefined;
      this.#db
        .prepare('INSERT INTO used_link (person, made_by, used) SELECT person, made_by, ? FROM invite WHERE hash = ?')
        .run(now(), hash);
      this.#db.prepare('UPDATE person SET password = ?, password_set = ? WHERE id = ?').run(password, now(), person.id);
      this.#db.prepare('DELETE FROM invite WHERE hash = ? OR made_by = ?').run(hash, person.id);
      this.#db.prepare('DELETE FROM session WHERE person = ?').run(person.id);
      return this.getPerson(person.id);
    });
  }

  // Every link that was ever used, the first one first.
  usedLinks(): UsedLink[] {
    return this.#db.prepare('SELECT person, made_by AS by FROM used_link ORDER BY id').all() as UsedLink[];
  }

  // `password` is the hash that was checked. Checking takes a moment, and by now they may be out or have another one.
  startSession(hash: string, person: number, password: string): boolean {
    return this.transaction(() => {
      if (!this.#personRow('id = ? AND out IS NULL AND password = ?', person, password)) return false;
      this.#db.prepare('INSERT INTO session (hash, person, used) VALUES (?, ?, ?)').run(hash, person, now());
      return true;
    });
  }

  // Whose login this is, looked up on every click, so out is out. The click is noted once a day.
  sessionPerson(hash: string): Person | undefined {
    const found = this.#db.prepare('SELECT person, used FROM session WHERE hash = ? AND used >= ?').get(hash, daysAgo(LOGIN_DAYS)) as
      | { person: number; used: string }
      | undefined;
    if (!found) return undefined;
    if (found.used < daysAgo(1)) {
      // Somebody else has the file for a moment: no reason to refuse a page, the next click notes it.
      try {
        this.transaction(() => this.#db.prepare('UPDATE session SET used = ? WHERE hash = ?').run(now(), hash));
      } catch {}
    }
    return this.getPerson(found.person);
  }

  endSession(hash: string): void {
    this.transaction(() => this.#db.prepare('DELETE FROM session WHERE hash = ?').run(hash));
  }

  // Internals

  #personRow(where: string, ...values: (string | number)[]): PersonRow | undefined {
    return this.#db.prepare(`SELECT * FROM person WHERE ${where}`).get(...values) as PersonRow | undefined;
  }

  #writer(name: string | null, made: string | null, person: number | null): Writer | null {
    if (person !== null) return { person, name: this.getPerson(person)!.name };
    return name === null ? null : made === null ? 'admin' : { token: name, made };
  }

  #toDeleted(row: PastRow): Deleted {
    const neverOut = this.#db.prepare('SELECT 1 FROM waiting WHERE entry = ? AND new = 1').get(row.entry) !== undefined;
    return { entry: entryOf(row), at: row.gone, by: this.#writer(row.gone_by, row.gone_by_made, row.gone_by_person), neverOut };
  }

  #toToken(row: TokenRow): Token {
    const types =
      row.every_type === 1
        ? 'every'
        : this.#db
            .prepare(
              'SELECT type.key AS key FROM token_type JOIN type ON type.key = token_type.type ' +
                'WHERE token_type.token = ? ORDER BY type.created, type.key',
            )
            .all(row.id)
            .map((found) => (found as { key: string }).key);
    const by = this.#writer(row.made_by, null, row.made_by_person);
    return { id: row.id, name: row.name, hash: row.hash, access: row.access, preview: row.preview === 1, types, created: row.created, by };
  }

  // A counter that only goes up, so the order of saves is never reused, even after a delete.
  // Callers check the version first, so a refused write does not take a number.
  #nextSeq(): number {
    const row = this.#db
      .prepare("UPDATE counter SET value = value + 1 WHERE name = 'save' RETURNING value")
      .get() as { value: number };
    return row.value;
  }

  // Makes an entry's rows in `ref` again from what was just saved, so every write of `data` ends here. Removed fields
  // count too: their values are kept, so what they point at has to stay.
  #writeRefs(type: TypeRecord, id: string, data: Data): void {
    this.#db.prepare('DELETE FROM ref WHERE source = ?').run(id);
    const insert = this.#db.prepare('INSERT INTO ref (source, field, target) VALUES (?, ?, ?)');
    for (const { key, kind } of type.fields) {
      // `hasOwn`, because `constructor` is a legal key.
      if (kind !== 'reference' || !Object.hasOwn(data, key)) continue;
      const target = data[key];
      if (target !== null && target !== undefined) insert.run(id, key, String(target));
    }
  }

  // One picture belongs to one field of one entry. Saved to a second one, say by Add on a form that was open on a deleted
  // entry, or in formatted text that was copied from one article into another, that one gets a copy of its own. Returns
  // the data to store.
  #ownPictures(type: TypeRecord, entry: string, data: Data): Data {
    let own = data;
    for (const { key, kind } of type.fields) {
      if (!Object.hasOwn(data, key)) continue;
      const value = data[key];
      if (kind === 'picture' && value !== null) {
        const picture = value as { id: string };
        const id = this.#ownPicture(type.key, key, entry, picture.id);
        if (id !== picture.id) own = { ...own, [key]: { ...picture, id } };
      } else if (kind === 'rich_text' && typeof value === 'string') {
        const copies = new Map<string, string>();
        for (const id of picturesIn(value)) {
          const mine = this.#ownPicture(type.key, key, entry, id);
          if (mine !== id) copies.set(id, mine);
        }
        if (copies.size > 0) own = { ...own, [key]: withPictureIds(value, copies) };
      }
    }
    return own;
  }

  // The id this entry holds it by: the same one if it's this field's already, or held for it, and otherwise a copy's. A
  // copy that was made before comes first, so sending the same again gets the same, also when what it was made from is
  // gone by now. One that isn't there at all comes back as it is: whether that will do is the caller's to ask.
  #ownPicture(type: string, field: string, entry: string, id: string): string {
    const row = this.#db.prepare('SELECT type, field, entry FROM picture WHERE id = ?').get(id) as
      | { type: string; field: string; entry: string | null }
      | undefined;
    if (row && row.type === type && row.field === field && (row.entry === entry || row.entry === null)) return id;
    const made = this.pictureCopy(entry, field, id);
    if (made !== undefined) return made;
    if (!row) return id;
    const copy = randomBytes(24).toString('base64url');
    this.#db
      .prepare(
        'INSERT INTO picture (id, type, entry, field, mime, width, height, picked, bytes) ' +
          'SELECT ?, ?, ?, ?, mime, width, height, ?, bytes FROM picture WHERE id = ?',
      )
      .run(copy, type, entry, field, now(), id);
    this.#db.prepare('INSERT INTO picture_copy (picture, source) VALUES (?, ?)').run(copy, id);
    return copy;
  }

  // Keeps an entry as it is, just before a save replaces it.
  #keepSave(row: EntryRow, by: Writer | null): void {
    const stamp = now();
    this.#db
      .prepare(
        'INSERT INTO past (entry, type, version, data, created, created_seq, updated, saved_by, saved_by_made, saved_by_person, ' +
          'gone, deleted, gone_by, gone_by_made, gone_by_person, seq, daily) ' +
          'VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ' +
          'NOT EXISTS (SELECT 1 FROM past WHERE entry = ? AND deleted = 0 AND substr(gone, 1, 10) = substr(?, 1, 10)))',
      )
      .run(
        row.id,
        row.type,
        row.version,
        row.data,
        row.created,
        row.created_seq,
        row.updated,
        row.saved_by,
        row.saved_by_made,
        row.saved_by_person,
        stamp,
        ...columnsOf(by),
        row.seq,
        row.id,
        stamp,
      );
    this.#trimSaves(row.id);
  }

  // Drops the saves that neither their place among the newest nor their day keeps.
  #trimSaves(id: string): void {
    this.#db
      .prepare(
        'DELETE FROM past WHERE entry = ? AND deleted = 0 AND daily = 0 AND n NOT IN ' +
          '(SELECT n FROM past WHERE entry = ? AND deleted = 0 ORDER BY version DESC LIMIT ?)',
      )
      .run(id, id, SAVES_KEPT);
  }

  // Marks the fields that are new, or back with nothing in them, and keeps the marks there were.
  #stamped(before: FieldDef[], after: FieldDef[]): FieldDef[] {
    const was = new Map(before.map((field) => [field.key, field]));
    return after.map((field) => {
      const old = was.get(field.key);
      const fresh = !old || (old.purged === true && !field.purged);
      const since = fresh ? this.#nextSeq() : old.since;
      return since === undefined ? field : { ...field, since };
    });
  }

  #versionOf(type: string, id: string): number | undefined {
    const row = this.#db
      .prepare('SELECT version FROM entry WHERE type = ? AND id = ?')
      .get(type, id) as { version: number } | undefined;
    return row?.version;
  }
}

function now(): string {
  return new Date().toISOString();
}

// Who saved something waiting last is whoever changed a box of it last.
const lastBox = (was: Record<string, Box>): Box | undefined => Object.values(was).sort((a, b) => b.at.localeCompare(a.at))[0];

const isPerson = (by: Writer | null, person: number): boolean => typeof by === 'object' && by !== null && 'person' in by && by.person === person;

// Identifies our files, so a SQLite file that belongs to something else is never given our tables.
// Opens the file, or creates it in an empty file. Refuses a file written by a newer release, so an old
// release never writes to a layout it does not understand, and refuses any file that is not ours
// before it writes anything to it.
//
// `copyTo` says where a copy goes before an older file gets a new layout. If that can't be made, the file is left alone.
export function openStore(path: string, copyTo?: (layout: number) => string): Store {
  let db: DatabaseSync;
  try {
    // Waits out a reader (a backup script, a SQLite viewer) instead of failing with "database is locked".
    db = new DatabaseSync(path, { timeout: 2000 });
  } catch (error) {
    throw cannotOpen(path, error);
  }
  try {
    db.exec('PRAGMA foreign_keys = ON');
    // SQLite leaves what's deleted or saved over lying in the file until something else needs the space. People hand
    // this file around, so it gets wiped instead. A copy we make (store-copy.ts) leaves the rest behind.
    db.exec('PRAGMA secure_delete = ON');
    const version = scalar(db, 'PRAGMA user_version');

    // Identity before version: a stranger's database with a high user_version must not be told
    // that a newer sallimmang wrote it.
    if (version === 0) {
      const tables = scalar(db, 'SELECT count(*) FROM sqlite_schema');
      if (tables !== 0) {
        throw new StoreError(
          `${path} already has tables but is not a sallimmang database. ` +
            'Point SALLIMMANG_DB at a new file, or at the file this sallimmang wrote.',
        );
      }
    } else if (scalar(db, 'PRAGMA application_id') !== APPLICATION_ID) {
      throw new StoreError(`${path} is not a sallimmang database. Point SALLIMMANG_DB at a different file.`);
    } else if (version > SCHEMA_VERSION) {
      throw new StoreError(
        `${path} was written by a newer sallimmang (schema ${version}); this one understands schema ${SCHEMA_VERSION}. ` +
          'Start the newer version on this file, or point SALLIMMANG_DB at a different file.',
      );
    } else if (version < 0) {
      throw new StoreError(`${path} has schema ${version}, which this version cannot open`);
    }

    const mode = db.prepare('PRAGMA journal_mode = delete').get() as { journal_mode: string };
    if (mode.journal_mode !== 'delete') {
      throw new StoreError(`could not switch ${path} to rollback-journal mode (it is ${mode.journal_mode})`);
    }
    if (version < SCHEMA_VERSION) {
      if (version > 0 && copyTo) copyFirst(path, copyTo(version));
      // One transaction, so a start that dies halfway leaves the file as it was.
      db.exec(
        `BEGIN IMMEDIATE;${MIGRATIONS.slice(version).join('')}` +
          `PRAGMA application_id = ${APPLICATION_ID};PRAGMA user_version = ${SCHEMA_VERSION};COMMIT;`,
      );
    }
    const store = new Store(db, version > 0 && version < SCHEMA_VERSION ? version : undefined);
    store.sweep();
    return store;
  } catch (error) {
    db.close();
    if (error instanceof StoreError) throw error;
    throw cannotOpen(path, error);
  }
}

function copyFirst(path: string, to: string): void {
  try {
    copyBeforeStart(path, to);
  } catch (error) {
    throw new StoreError(
      `this version changes the layout of ${path}, and the copy that comes first couldn't be made at ${to}: ${messageOf(error)}. ` +
        'Nothing was changed. Check that the folder is there and the disk has room, then start again. ' +
        'To go on without a copy, start once without SALLIMMANG_COPY_TO.',
    );
  }
}

// Why a write didn't happen, for the person who pressed the button. Undefined when it's nothing they'd know what to do about.
export function whyNotWritten(error: unknown): string | undefined {
  const code = ((error as { errcode?: number } | null)?.errcode ?? 0) & 0xff;
  if (code === 5) return 'another program was using the file';
  if (code === 13) return 'the disk is full';
  return undefined;
}

// SQLite's own words, then what the person starting the server can do about it.
function cannotOpen(path: string, error: unknown): StoreError {
  return new StoreError(`could not open ${path}: ${messageOf(error)}. ${nextStep(error)}`);
}

function nextStep(error: unknown): string {
  // The low byte is SQLite's primary result code; the rest only narrows it down.
  const code = ((error as { errcode?: number }).errcode ?? 0) & 0xff;
  switch (code) {
    case 5: // busy
      return 'Another program is using the file. Close it (another sallimmang, or a database viewer) and start again.';
    case 11: // corrupt
    case 26: // not a database
      return (
        'If your data is in this file, it is damaged: put a copy you saved earlier in its place. ' +
        'If not, point SALLIMMANG_DB at a different file.'
      );
    case 14: // cannot open
      return 'Check that the folder exists and that you can read and write in it, or point SALLIMMANG_DB at a different file.';
    default:
      return 'Check that SALLIMMANG_DB names the file you meant, then start again.';
  }
}

function scalar(db: DatabaseSync, sql: string): number {
  const row = db.prepare(sql).get() as Record<string, number>;
  return Object.values(row)[0]!;
}

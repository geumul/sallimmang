// The admin's entry pages: a list per type, a form to add or change one, and a page that asks before a delete.
// They go through the same entry code as the API (see entries.ts), so the forms get the same refusals.
//
// Each field is a box named f_<key>. A box that isn't on the form isn't sent, so the validator keeps what is
// stored for it, and a field the person never saw is never cleared by saving.
//
// A reference is a dropdown of the other type's entries, by name. It's filled when the page is made, so the form has
// a second button that brings it back with fresh lists and saves nothing.

import { html, type Html } from './html.ts';
import { layout, status } from './admin-pages.ts';
import { dayTimeFrom, dayTimeShown } from './day-time.ts';
import type { PointingGroup, SentBox } from './entries.ts';
import { markOf } from './marks.ts';
import { changesHtml } from './clash-changes.ts';
import { previewLinkOf } from './preview.ts';
import { cut, entryName, namesOf, tellingApart, textIn } from './entry-name.ts';
import { keptBy, linesUnder, placeholderBy } from './field-settings.ts';
import { findByName } from './find.ts';
import type { Pasted } from './paste.ts';
import { clockDayTime, clockTime, personTime } from './person-time.ts';
import { formattedOf, picturesIn, plainAsRich, richToKeep, wordsOfRich } from './rich-text.ts';
import { BOX_SCRIPT, CALENDAR_SCRIPT, NAMES_SCRIPT, UNSAVED_SCRIPT } from './script.ts';
import { DAYS_KEPT, type Data, type Entry, type FieldDef, type Store, type Timed, type TypeRecord, type Writer } from './store.ts';
import { timedLost } from './timed-words.ts';
import { SEARCH_LONGEST, titlesFirst, type SearchPage } from './search.ts';
import { deletedList } from './admin-deleted.ts';
import { savesList, appsLine, type Apps } from './admin-saves.ts';
import { bringBackForm, waitingList } from './admin-waiting.ts';
import { listed, offersLater, savedLine, timeLines, type TimeShown } from './admin-timed.ts';
import { unpublishedList, type Off } from './admin-unpublish.ts';
import { boxText, boxValue, pictureBox, pictureIn, pictureShown, sentBox, storedBox, underLabel, type Shot } from './admin-picture.ts';
import { narrowedLine, narrowedTitle, narrowForm, dayOf, pointingLines, type Narrowed, type Pointing } from './admin-narrow.ts';
import { everywhere } from './admin-everything.ts';
import { addressOf, isNarrowed } from './narrow.ts';
import type { FieldError } from './validate.ts';
import type { WordIndex } from './word-index.ts';

// The most entries a list shows. The rest are counted, and reached through the API.
export const LIST_SHOWN = 20;

export type EntryFailure = {
  message: string;
  fields: FieldError[];
  // The entry changed since the form was opened. The form stays as it is, and the saved values are shown.
  stale?: boolean;
  current?: Entry;
  // Text typed into a field that was removed from the type while the form was open. There is no box for it
  // any more, so the text is shown here, and it is not saved.
  lost?: Lost[];
};

// `target` is there for a reference: the text is the id of an entry of that type.
export type Lost = { label: string; text: string; target?: string };

// Over this many entries, a reference has no dropdown: it has a box to find one by its name (#171). A dropdown of 60,000 was
// 8.7 MB, and nobody else got an answer while it was made.
export const DROPDOWN_MOST = 200;
// With more than this to pick from, names.ts puts a box to type a name in where the dropdown is, or Find (#238).
export const TYPED_OVER = 20;
// How many matches that box shows.
const TYPED_SHOWN = 8;

// What a reference field offers. A dropdown: every entry of the type it points at. With `find`, only the entries the page
// shows: the one picked, what was found, and what someone else saved there.
export type Picker = {
  target: TypeRecord;
  options: { id: string; name: string }[];
  // The address names.ts asks for matches at. Not set where the form stays as it is without a script.
  names?: string;
  // `words` is what was looked for, undefined before anybody pressed Find. `found` is in the order it's shown.
  find?: { words: string | undefined; found: string[]; more: boolean };
};

// The clash screen. `fields` are the fields both changed, with the pick so far and the mark of what was saved when the screen
// showed it (`shown`, sent back as t_<key>). `by` is set only on the screen that's just been shown: who saved over the box,
// for the alert. `kept` are the fields only the other person changed, which the boxes showed as they were saved, each
// with the mark of what was shown (sent back as k_<key>).
// `apps` is a box Publish was refused over: theirs is then what apps get, and yours is what's waiting.
export type Clashed = { pick?: 'yours' | 'theirs'; shown: string; apps?: boolean };
export type ClashShown = {
  fields: ReadonlyMap<string, Clashed>;
  by?: Saver;
  kept?: ReadonlyMap<string, string>;
};

// What apps get in a waiting box is something else than when it began to wait (#356). Who changed it and when, not there
// if the save that did isn't kept.
export type Moved = { last?: { by: Saver; at: string } };

// The form of an entry that's out, on a type with publishing on (#160).
export type Publishing = {
  // The version of what's waiting when the page was made, 0 for nothing. Sent back as `w`.
  waiting: number;
  // What apps get, all of it.
  apps: Data;
  // By key, the boxes that are waiting, and who changed each.
  boxes: ReadonlyMap<string, { by: Saver; own: boolean; moved?: Moved }>;
  // Set for an entry that's saved and was never published: apps get nothing of it (#201). Who changed it last.
  neverOut?: { by: string };
  // Set while it's unpublished (#295): apps get nothing of it, and `apps` is what they got last.
  off?: Off;
  // The mark the page was opened on, sent back as `u`. It can be another than `off`'s on a page that's handed back.
  saw?: string;
};

// The clash screen as a form sent it back, so a pick survives whatever hands the form back (clause 7). Undefined when no
// field was asked about.
export function clashedIn(type: TypeRecord, sent: URLSearchParams): ClashShown | undefined {
  const fields = new Map<string, Clashed>();
  const kept = new Map<string, string>();
  for (const field of visibleFieldsOf(type)) {
    const theirs = sent.get(`k_${field.key}`);
    if (theirs !== null) kept.set(field.key, theirs);
    const answer = clashAnswer(sent, field.key);
    if (answer.shown !== undefined) fields.set(field.key, { pick: answer.pick, shown: answer.shown, apps: sent.has(`a_${field.key}`) });
  }
  return fields.size === 0 ? undefined : { fields, kept };
}

// What a form said about finding.
export type Finding = {
  // By field key: the words to show matches for.
  words: Map<string, string>;
  // The field whose Find was pressed.
  pressed?: string;
  // Fields with new words that nobody pressed Find for. Nothing is saved until the matches have been seen.
  unseen: string[];
};

export function findingIn(sent: URLSearchParams): Finding {
  const words = new Map<string, string>();
  const unseen: string[] = [];
  const pressed = sent.get('find') ?? undefined;
  for (const [name, typed] of sent) {
    if (!name.startsWith('q_')) continue;
    const key = name.slice(2);
    // The words the matches on the page were found with.
    const was = sent.get(`was_${key}`);
    // Something else is ticked than when they were shown: one was picked, so the rest are put away.
    const picked = (sent.get(`f_${key}`) ?? '') !== (sent.get(`had_${key}`) ?? '');
    const fresh = typed.trim() !== '' && typed !== was;
    if (fresh && pressed === undefined && !sent.has('lists')) unseen.push(key);
    if (pressed === key || fresh) words.set(key, typed.slice(0, SEARCH_LONGEST));
    else if (was !== null && !picked) words.set(key, was.slice(0, SEARCH_LONGEST));
  }
  return { words, pressed, unseen };
}

// Whether the form is to be handed back with nothing saved.
export function handedBack(sent: URLSearchParams): boolean {
  return sent.has('lists') || sent.has('restore') || sent.has('find') || findingIn(sent).unseen.length > 0;
}

// Browsers send a textarea's line breaks as CRLF, and a stored value may have either. Compared as LF.
export function lineEndings(text: string): string {
  return text.replace(/\r\n?/g, '\n');
}

export type EntryForm = {
  type: TypeRecord;
  // The entry being changed. Absent for a new one.
  entry?: Entry;
  // What each visible field shows, as text: what was typed, or what is stored.
  values: Map<string, string>;
  // The version the form was opened at. Sent back unchanged.
  version: number;
  // What each visible field showed when the form was opened, as a mark, sent back as m_<key>. The merge needs them (#127).
  marks?: Map<string, string>;
  // For a new entry, the id it will get. Sent back unchanged, so a second press of Add is known for what it is.
  newId?: string;
  failure?: EntryFailure;
  saved?: boolean;
  // What the other person changed and was kept, said after a save (movedLines).
  moved?: Html;
  // The entry just added, named above the blank form for the next one.
  added?: { id: string; name: string };
  // How many entries the type has, said next to that name: somebody typing in a stack of them counts.
  count?: number;
  // The lists were updated: the page says so, and that nothing is saved.
  updated?: boolean;
  // By field key, one for each visible reference field.
  pickers: ReadonlyMap<string, Picker>;
  finding?: Finding;
  // By field key, one for each picture field that has a picture in its box.
  shots?: ReadonlyMap<string, Shot>;
  // The clash screen (#127 clauses 2-9): the fields both of us changed, and the screen's answers so far.
  clash?: ClashShown;
  // Only on the own page of an entry whose type has publishing on.
  publishing?: Publishing;
  // On that page and the one that fixes what's published: when it goes out by itself (#225), or what came of that.
  time?: TimeShown;
  // Said on the way back to it: when it went out, by a page from before then.
  went?: Date;
  // Only on a page that puts an earlier save back, on such a type.
  apps?: Apps;
  // Bringing back one that was never published, with publishing off now: it goes to apps, and the page says so.
  sendsOut?: boolean;
  // The version of what was just thrown away, for the button that brings it back.
  bringable?: number;
  // This page was made from what's there now, not handed back, so what it was opened on is now.
  fresh?: boolean;
  // Said instead of saving or publishing, above the form, with nothing wrong in any box.
  refusal?: string | Html;
  // The add form's id, once its person has been told it made an entry already (#379): the next press adds another.
  second?: string;
  // The page was drawn from what was sent, and nothing from it is saved: a refusal, a clash, Update the lists (#308). Its
  // words are a change to whoever leaves, however they look like what was saved.
  unsaved?: boolean;
  // The person whose words the browser may keep (#308, part 2). Only a login with a person has one.
  keep?: string;
  // Drawn from the words the browser kept, and handed back: nothing is saved yet.
  restored?: boolean;
  // `entry` is a deleted one that doesn't fit its type as it is, and this form brings it back.
  bringing?: boolean;
  // By field key: why what a deleted entry had there can't stay.
  why?: ReadonlyMap<string, string>;
  // This form puts an earlier save back, one that no longer fits the type as it is. It's that save's version.
  putting?: number;
  // This form changes what's published while something waits (#356): `entry` is what apps get, and pressing its button sends it out.
  fixing?: boolean;
  // On that form, the boxes that have a change waiting.
  under?: Publishing['boxes'];
  // The entry has earlier saves to look at.
  earlier?: boolean;
  // Somebody else threw away changes of the reader's, and they're still there to bring back (#357).
  threwYours?: { name: string; at: string };
  // Only on an entry's own page: what points at it.
  pointing?: readonly Pointing[];
  // Where to move what points here, when there's another published entry of this type to move it to (#278).
  moveLink?: string;
  // Said on the way back from a move: what it did and what's left (#278).
  moveDone?: string;
  // Said once, on the way back: a deleted entry came back just now, it was back already, or it was back and so wasn't
  // deleted for good; an earlier save was put back; the earlier saves were deleted.
  back?: keyof typeof BACK;
  // Unpublishing it took a time off that the page hadn't said (#225): when it was set for, and by whom.
  lost?: { due: string; by: Saver };
};

export async function pickersOf(
  store: Store,
  type: TypeRecord,
  // What each box holds, the words to find with, the entry as someone else saved it, and what apps get where something's
  // waiting. Over DROPDOWN_MOST only what's named here has a name on the page. `gone` says nobody is waiting for
  // the page any more: then there's no point in finding, and there are no pickers.
  // `unpublished`: the form can be saved without publishing, so it can point at a new entry that isn't out either (#201).
  {
    values,
    finding,
    current,
    apps,
    gone,
    unpublished = false,
    index,
  }: { values: ReadonlyMap<string, string>; finding?: Finding; current?: Entry; apps?: Data; gone?: () => boolean; unpublished?: boolean; index?: WordIndex },
): Promise<Map<string, Picker> | undefined> {
  // Two fields may point at the same type, so each type's list is made once.
  const made = new Map<string, Picker>();
  const pickers = new Map<string, Picker>();
  for (const field of visibleFieldsOf(type)) {
    if (field.kind !== 'reference') continue;
    const target = store.getType(field.target!)!;
    const news = unpublished ? store.newEntries(target.key).map((one) => one.entry) : [];
    const notOut = new Set(news.map((entry) => entry.id));
    const names = `/admin/types/${target.key}/names?${unpublished ? 'new=1&' : ''}`;
    if (store.countEntries(target.key) + news.length <= DROPDOWN_MOST) {
      let picker = made.get(target.key);
      if (!picker) {
        const options = pickerOptions(store, target, [...store.allEntries(target.key), ...news], notOut);
        picker = { target, options, names: options.length > TYPED_OVER ? names : undefined };
        made.set(target.key, picker);
      }
      pickers.set(field.key, picker);
      continue;
    }
    const words = finding?.words.get(field.key);
    const result = words === undefined ? { entries: [], more: false } : await findByName(store, target, words, gone, unpublished, index);
    if (!result) return undefined;
    const found = result.entries.map((entry) => entry.id);
    const named = [values.get(field.key)?.trim() ?? '', textIn(current?.data, field.key), textIn(apps, field.key), ...found];
    const shown = [...new Set(named)].flatMap((id) => store.getEntry(target.key, id) ?? (unpublished ? store.getNewEntry(target.key, id) : undefined) ?? []);
    // A page that Find made shows what it found, so it's left as it is: that's also the way when asking doesn't work.
    pickers.set(field.key, { target, options: pickerOptions(store, target, shown, notOut), names: words === undefined ? names : undefined, find: { words, found, more: result.more } });
  }
  return pickers;
}

// The matches for what's been typed in the box of names.ts, matched and ordered as Find does it. Undefined when `gone` says
// nobody is waiting any more.
export async function namesToPick(
  store: Store,
  type: TypeRecord,
  typed: string,
  { gone, unpublished, index }: { gone?: () => boolean; unpublished: boolean; index?: WordIndex },
): Promise<{ found: { id: string; name: string }[]; more: boolean } | undefined> {
  const result = await findByName(store, type, typed, gone, unpublished, index);
  if (!result) return undefined;
  const shown = result.entries.slice(0, TYPED_SHOWN);
  const notOut = new Set(shown.filter((entry) => entry.version === 0).map((entry) => entry.id));
  const names = new Map(pickerOptions(store, type, shown, notOut).map(({ id, name }) => [id, name]));
  return { found: shown.map(({ id }) => ({ id, name: names.get(id)! })), more: result.more || result.entries.length > TYPED_SHOWN };
}

const byName = new Intl.Collator('en', { numeric: true });

// Every entry by name, A to Z. Only entries with the same name get more: the next field that isn't the same for all of
// them, or if that doesn't tell them apart, when they were added. Those added in the same minute with nothing else to
// go by are numbered, oldest first. No ids: they tell the person choosing nothing.
export function pickerOptions(
  store: Store,
  type: TypeRecord,
  entries: Iterable<Entry>,
  // The new ones that aren't published, which each option says.
  notOut: ReadonlySet<string> = new Set(),
): { id: string; name: string }[] {
  const all = Array.from(entries);
  const names = namesOf(store, type, all, 'every');
  const more = tellingApart(names);
  const rows = all.map((entry, i) => {
    const [first = 'Untitled entry'] = names[i]!;
    return { id: entry.id, first, second: more[i], added: `${first}, added ${personTime(entry.createdAt)}`, name: first };
  });
  const firsts = countOf(rows.map((row) => row.first));
  for (const row of rows) {
    if (firsts.get(row.first)! > 1) row.name = row.second === undefined ? row.added : `${row.first}, ${row.second}`;
  }
  const seconds = countOf(rows.map((row) => row.name));
  for (const row of rows) {
    if (seconds.get(row.name)! > 1) row.name = row.added;
  }
  const last = countOf(rows.map((row) => row.name));
  const numbered = new Map<string, number>();
  for (const row of rows) {
    if (last.get(row.name)! === 1) continue;
    const n = (numbered.get(row.name) ?? 0) + 1;
    numbered.set(row.name, n);
    row.name = `${row.name} (${n})`;
  }
  return rows
    .sort((a, b) => byName.compare(a.name, b.name))
    .map(({ id, name }) => ({ id, name: notOut.has(id) ? `${name} (not published)` : name }));
}

function countOf(texts: string[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const text of texts) counts.set(text, (counts.get(text) ?? 0) + 1);
  return counts;
}

export function visibleFieldsOf(type: TypeRecord): FieldDef[] {
  return type.fields.filter((field) => !field.hidden);
}

// What an entry holds, for a person about to delete it: each filled field under its label, then the time its row in
// the list shows. Two entries can share a name. Reads this entry and what it points at, never the whole type.
// Removed fields too: their values are still stored (rule 4), and deleting the entry takes them.
export function contentsOf(store: Store, type: TypeRecord, entry: Entry): [label: string, text: string | Html][] {
  // Removed ones last, after what the form shows.
  const all = [...visibleFieldsOf(type), ...type.fields.filter((field) => field.hidden)];
  const fields = all.flatMap((field): [string, string | Html][] => {
    const label = field.hidden ? `${field.label} (removed field)` : field.label;
    if (field.kind === 'picture') {
      const picture = pictureIn(entry.data, field.key);
      return picture ? [[label, pictureShown(store, picture)]] : [];
    }
    const text = filledAs(store, field, entry.data);
    // An entry's name is cut where it's made.
    return text === undefined ? [] : [[label, field.kind === 'reference' ? text : cut(text.trim(), 80)]];
  });
  return [...fields, ['Saved', personTime(entry.updatedAt)]];
}

// Who made a save the page says changed a field: a name (`the admin`, a person, `the token website`, or `someone` when
// it isn't known), or `you`, the person reading the page, whose own save is said as `your own save`.
export type Saver = { name: string } | 'you';

export function writtenBy(by: Writer | null, you?: number): Saver {
  if (by === null) return { name: 'someone' };
  if (by === 'admin') return { name: 'the admin' };
  if ('person' in by) return by.person === you ? 'you' : { name: by.name };
  return { name: `the token ${by.token}` };
}

// Text that is the field's own words is in quotes: a text, a choice's label, a reference's name. A number, yes or no
// and a date are not. Line breaks stay line breaks.
const QUOTED = ['text', 'long_text', 'rich_text', 'choice', 'reference'];
function linesOf(text: string): Html {
  return html`${text.split(/\r?\n/).map((line, i) => (i === 0 ? line : html`<br>${line}`))}`;
}
function said(field: FieldDef, text: string): Html {
  return QUOTED.includes(field.kind) ? html`“${linesOf(text)}”` : linesOf(text);
}

// What the other person changed, and was kept, said on the entry's page after a save (#127 clauses 9, 13 and 14). One
// line each. Long text is a short line, with the new text closed under it. A field that's gone since is not named.
// Undefined when none of the fields is one the form shows.
export function movedLines(store: Store, type: TypeRecord, entry: Entry, keys: readonly string[], who: Saver): Html | undefined {
  const fields = visibleFieldsOf(type).filter((field) => keys.includes(field.key));
  if (fields.length === 0) return undefined;
  const own = who === 'you';
  const by = own ? 'your own save' : who.name;
  const ago = own ? 'after you opened this' : 'while you had this open';
  const tail = own ? `from ${by} ${ago}.` : `changed by ${by} ${ago}.`;
  return html`${fields.map((field) => {
    if (field.kind === 'rich_text') {
      const shown = formattedIn(field, entry.data, true);
      if (shown === undefined) return html`<p>${field.label} is empty now, ${tail}</p>`;
      return html`<p>${field.label} was changed by ${by} ${ago}.</p>
<details><summary>Show the new ${field.label}</summary><div class="formatted">${shown}</div></details>`;
    }
    const text = field.kind === 'picture' ? undefined : filledAs(store, field, entry.data)?.trim();
    if (field.kind === 'picture') return html`<p>${field.label} was changed by ${by} ${ago}.</p>`;
    if (text === undefined) return html`<p>${field.label} is empty now, ${tail}</p>`;
    if (text.length <= 80) return html`<p>${field.label} is ${said(field, text)} now, ${tail}</p>`;
    return html`<p>${field.label} was changed by ${by} ${ago}.</p>
<details><summary>Show the new ${field.label}</summary><p>${linesOf(text)}</p></details>`;
  })}`;
}

// What a person reads for one filled field: a choice by its label, a reference by name. Nothing for an empty one. A
// picture isn't words: see pictureShown.
export function filledAs(store: Store, field: FieldDef, data: Data): string | undefined {
  const stored = textIn(data, field.key).trim();
  if (stored === '') return undefined;
  // Formatted text is only its words here (a row, a search); a page that shows it formatted asks formattedIn.
  if (field.kind === 'rich_text') return wordsOfRich(stored);
  if (field.kind !== 'reference') return shownAs(field, textIn(data, field.key));
  const type = store.getType(field.target!)!;
  const target = store.getEntry(type.key, stored) ?? store.getNewEntry(type.key, stored);
  if (target) return entryName(store, type, target, 'every');
  // Only a deleted entry can point at what isn't there.
  const deleted = store.getDeleted(type.key, stored);
  return deleted ? `${entryName(store, type, deleted.entry, 'every')} (deleted)` : 'an entry that has been removed';
}

// Formatted text as a page shows it (#208): the words in bold and links, the headings and lists, not the marks. Undefined
// when it's empty, and for any other kind of field. `compared` is for where it's set beside another version: a link's
// address is written after it, or two that only go to different places look the same.
export function formattedIn(field: FieldDef, data: Data, compared = false): Html | undefined {
  if (field.kind !== 'rich_text') return undefined;
  const stored = textIn(data, field.key).trim();
  return stored === '' ? undefined : formattedOf(stored, compared);
}

// The most fields a row of the list shows under its name.
const ROW_FIELDS = 3;

// What the list says about each entry under its name: its first few filled fields, leaving out what the name already
// says. Long text never: a row is for telling entries apart, not for reading them. Reads the page's entries and what
// they point at, never the whole type. `without` is a field the row says already.
export function rowDetails(store: Store, type: TypeRecord, entries: readonly Entry[], without?: FieldDef): [label: string, text: string][][] {
  const names = namesOf(store, type, entries, 'every');
  const more = tellingApart(names);
  const fields = visibleFieldsOf(type).filter((field) => field.kind !== 'long_text' && field.kind !== 'rich_text' && field.kind !== 'picture');
  const references = fields.filter((field) => field.kind === 'reference');
  const targets = store.entriesWithIds(entries.flatMap((entry) => references.map((field) => textIn(entry.data, field.key))));
  const called = new Map<string, string>();
  const nameOf = (id: string): string => {
    const target = targets.get(id);
    if (!target) return '';
    let name = called.get(id);
    if (name === undefined) called.set(id, (name = entryName(store, store.getType(target.type)!, target, 'every')));
    return name;
  };
  return entries.map((entry, i) => {
    const said = [names[i]![0], more[i]].filter((name) => name !== undefined);
    // A name of two references, "Ana – Blue", says each of them too. Only a reference counts as said by half a name: a
    // Season of "Winter" isn't in a title "Soup – Winter".
    const halves = said.flatMap((name) => name.split(' – '));
    const details: [string, string][] = [];
    for (const field of fields) {
      if (field.key === without?.key) continue;
      if (details.length === ROW_FIELDS) break;
      const stored = textIn(entry.data, field.key).trim();
      const text = stored === '' ? '' : field.kind === 'reference' ? nameOf(stored) : shownAs(field, stored);
      // A name is cut at 80 characters, so the same is compared with it.
      const repeats = field.kind === 'reference' ? [...said, ...halves] : said;
      if (text === '' || repeats.includes(cut(text, 80))) continue;
      details.push([field.label, cut(text, 60)]);
    }
    return details;
  });
}

// The form as a person opens it: each visible field as it is stored.
export function valuesOf(type: TypeRecord, entry: Entry): Map<string, string> {
  return new Map(visibleFieldsOf(type).map((field) => [field.key, storedText(field, entry.data)]));
}

// What a box holds for what's stored.
function storedText(field: FieldDef, data: Data): string {
  if (field.kind === 'picture') return boxText(storedBox(data, field.key));
  return field.kind === 'date_time' ? dayTimeShown(textIn(data, field.key)) : textIn(data, field.key);
}

// The mark of each visible field as the form showed it at `entry`, sent back as m_<key> (#127).
export function marksOf(type: TypeRecord, entry: Entry): Map<string, string> {
  return new Map([...valuesOf(type, entry)].map(([key, text]) => [key, markOf(text)]));
}

// A form that was opened while a field was long text, sent after it was turned into formatted text (#212). What's in its box is
// plain words: read as marks, a `2*3*4` would quietly get an italic 3. A box with marks in it says so (r_<key>), and one that
// doesn't is put into marks here, before anything else reads the form.
//
// Its marks (#127) are of plain words too, and those are gone. A box nobody typed in is told by its own words, any other
// by the words of what's there now: `shown` is every version of the entry the page may have had on it. Where only spaces were
// dropped in the turning, neither fits, and then it's asked about like any box that two people changed.
export function inMarks(type: TypeRecord, sent: URLSearchParams, shown: readonly Data[] = []): URLSearchParams {
  const turned = visibleFieldsOf(type).filter(({ kind, key }) => kind === 'rich_text' && sent.has(`f_${key}`) && !sent.has(`r_${key}`));
  if (turned.length === 0) return sent;
  const now = new URLSearchParams(sent);
  for (const { key } of turned) {
    const typed = sent.get(`f_${key}`)!;
    now.set(`f_${key}`, plainAsRich(typed));
    const known = new Map([typed, ...shown.map((data) => wordsOfRich(textIn(data, key)))].map((words) => [markOf(words), markOf(plainAsRich(words))]));
    for (const mark of ['m', 'k', 'l', 't']) {
      const was = sent.get(`${mark}_${key}`);
      if (was !== null && known.has(was)) now.set(`${mark}_${key}`, known.get(was)!);
    }
  }
  return now;
}

// The marks a form sent back, as they were. They're carried, never made again from what's in the boxes now. A field
// that wasn't on the form (added since it was opened) is filled from what's stored, so its mark is of what's stored (#127).
export function marksSent(type: TypeRecord, sent: URLSearchParams, entry?: Entry): Map<string, string> {
  const shown = entry ? valuesOf(type, entry) : undefined;
  return new Map(
    visibleFieldsOf(type).flatMap((field): [string, string][] => {
      if (sent.has(`m_${field.key}`)) return [[field.key, sent.get(`m_${field.key}`)!]];
      if (!sent.has(`f_${field.key}`) && shown) return [[field.key, markOf(shown.get(field.key) ?? '')]];
      return [];
    }),
  );
}

// Each visible box that was sent, as the merge reads it: what it says, its mark as it was opened, and its value.
export function sentBoxes(type: TypeRecord, sent: URLSearchParams): SentBox[] {
  return visibleFieldsOf(type).flatMap((field) => {
    const name = `f_${field.key}`;
    if (!sent.has(name)) return [];
    const box = field.kind === 'picture' ? sentBox(sent, field.key) : undefined;
    // A picture ticked to be removed says what's stored for a removed one, so the same removal by both is the same change.
    // Anything else says what the form would show once it's saved: 9:30 typed and 09:30 saved are the same, so Save pressed
    // twice isn't two people.
    const value = box ? boxValue(box) : keptBy(field, valueOf(field.kind, sent.get(name) ?? ''));
    const text = box ? boxText(box.remove ? { id: '', description: '' } : box) : storedText(field, { [field.key]: value });
    return [{ key: field.key, text, value, opened: sent.get(`m_${field.key}`) ?? undefined, kept: sent.get(`k_${field.key}`) ?? undefined, ...clashAnswer(sent, field.key) }];
  });
}

// The clash screen's answer for a field, as sent: which one was picked, and the mark of what was saved when the screen was
// shown (`t_<key>`). Nothing is sent for a field the screen didn't ask about.
export function clashAnswer(sent: URLSearchParams, key: string): { pick?: 'yours' | 'theirs'; shown?: string } {
  const shown = sent.get(`t_${key}`);
  if (shown === null) return {};
  const pick = sent.get(`pick_${key}`);
  return { shown, ...(pick === 'yours' || pick === 'theirs' ? { pick } : {}) };
}

export function blankValues(type: TypeRecord): Map<string, string> {
  return new Map(visibleFieldsOf(type).map((field) => [field.key, '']));
}

// The form as it was sent: text per field, and the data for the validator. A number box is turned into a number
// here if it reads as one; anything else is passed on as text and the validator says what's wrong with it.
//
// For a change, a box whose text is what the form showed is not sent at all, so an untouched field keeps exactly
// what is stored. A box for a field the type no longer shows is not saved; if it holds something other than what
// is stored, it comes back in `lost` and the save is refused.
export function readEntryForm(
  type: TypeRecord,
  sent: URLSearchParams,
  entry?: Entry,
): { values: Map<string, string>; data: Data; lost: Lost[] } {
  const values = new Map<string, string>();
  // Object.fromEntries, not assignment: a field named "__proto__" is an ordinary field, not the prototype.
  const pairs: [string, unknown][] = [];
  const shown = entry ? valuesOf(type, entry) : undefined;
  for (const field of visibleFieldsOf(type)) {
    const name = `f_${field.key}`;
    // No box was on the form: the field was added or brought back since it was opened. If the form is shown
    // again, its box holds what is stored, so that saving from that page doesn't clear it.
    if (!sent.has(name)) {
      if (shown) values.set(field.key, shown.get(field.key) ?? '');
      continue;
    }
    const box = field.kind === 'picture' ? sentBox(sent, field.key) : undefined;
    const text = box ? boxText(box) : (sent.get(name) ?? '');
    values.set(field.key, text);
    if (shown && lineEndings(text) === lineEndings(shown.get(field.key) ?? '')) continue;
    pairs.push([field.key, box ? boxValue(box) : keptBy(field, valueOf(field.kind, text))]);
  }

  const lost: Lost[] = [];
  for (const [name, raw] of sent.entries()) {
    if (!name.startsWith('f_')) continue;
    const key = name.slice(2);
    if (visibleFieldsOf(type).some((field) => field.key === key)) continue;
    const removed = type.fields.find((f) => f.key === key);
    if (removed?.kind === 'picture') {
      const box = sentBox(sent, key);
      const stored = storedBox(entry?.data, key);
      // Only a description somebody typed here is there to copy.
      const typed = box.description === stored.description ? '' : box.description;
      if (boxText(box) !== boxText(stored) || sent.has(`u_${key}`)) lost.push({ label: removed.label, text: typed });
      continue;
    }
    const text = lineEndings(raw);
    const field = type.fields.find((f) => f.key === key);
    const stored = field && entry ? lineEndings(storedText(field, entry.data)) : '';
    if (text === stored) continue;
    lost.push({ label: field?.label ?? key, text: shownAs(field, raw), target: field?.target });
  }
  return { values, data: Object.fromEntries(pairs), lost };
}

// What a person reads for a stored or sent value. The form needs true and false, and a choice is stored as its key;
// a person needs Yes and No, and the label of the choice, removed ones included. A key the field has no choice for is shown as it is.
function shownAs(field: FieldDef | undefined, text: string): string {
  if (field?.kind === 'yes_no') return text === 'true' ? 'Yes' : text === 'false' ? 'No' : text;
  if (field?.kind === 'choice') return field.choices?.find((choice) => choice.key === text)?.label ?? text;
  if (field?.kind === 'date_time') return dayTimeShown(text);
  return text;
}

function valueOf(kind: string, text: string): unknown {
  // The dropdown sends "true" or "false", or blank for no answer. Anything else is passed on as text and refused.
  if (kind === 'yes_no') return text === 'true' ? true : text === 'false' ? false : text;
  // A date box is plain text. Spaces around the day are not part of it; anything else is for the validator to refuse.
  if (kind === 'date') return text.trim();
  if (kind === 'date_time') return dayTimeFrom(text);
  // An id, so spaces picked up with a paste are not part of it.
  if (kind === 'reference') return text.trim();
  // As it's kept, or pressing Save twice looks like two people who wrote the same thing differently (#127). What can't be
  // read stays as it was typed, and the validator says why.
  if (kind === 'rich_text') {
    const read = richToKeep(text);
    return read.ok ? (read.text ?? '') : lineEndings(text);
  }
  // Typed text is stored with LF, like the values a script writes. A browser's CRLF would change every line.
  if (kind !== 'number') return lineEndings(text);
  const trimmed = text.trim();
  if (trimmed === '') return '';
  return /^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i.test(trimmed) ? Number(trimmed) : trimmed;
}

// An add form's id, from what it sent or from its address, if it's one we could have made. Anything else is ignored.
export function ourId(text: unknown): string | undefined {
  return typeof text === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(text)
    ? text
    : undefined;
}

// The version a form sent, or NaN if it's missing, blank or not a number. NaN never matches, so it's refused as stale.
export function versionSent(sent: URLSearchParams): number {
  const text = sent.get('version');
  return text === null || text.trim() === '' ? Number.NaN : Number(text);
}

// Some entries of a type, as a list shows them: what each is called and what's said under the name, in the same order.
export type Listed = {
  entries: readonly Entry[];
  names: readonly string[];
  details: readonly (readonly [string, string][])[];
  // On a type with publishing on: which of these have changes that aren't published, and what's waiting where somebody looked. A new
  // one that was never published has no version.
  // `off` are the unpublished ones (#295).
  waiting: { here: ReadonlySet<string>; lines: ReadonlyMap<string, string>; off: ReadonlySet<string> };
};

// `by` is the field with a day that they're in order of.
export function entryRows(type: TypeRecord, { entries, names, details, waiting }: Listed, by?: FieldDef): Html {
  return html`<ul class="rows" role="list">${entries.map(
    (entry, i) => html`<li><a href="/admin/types/${type.key}/entries/${entry.id}"><b>${names[i]!}</b><span class="hush">, </span><span class="when">${by ? dayOf(by, entry.data) : html`saved <time datetime="${entry.updatedAt}">${personTime(entry.updatedAt)}</time>`}${entry.version === 0 ? ', not published' : waiting.off.has(entry.id) ? ', unpublished' : waiting.here.has(entry.id) ? ', changes not published' : ''}</span></a>${
      details[i]!.length === 0 ? '' : html`<p>${details[i]!.map(([label, text], j) => html`${j > 0 ? ' · ' : ''}${label}: ${text}`)}</p>`
    }${waiting.lines.has(entry.id) ? html`<p>${waiting.lines.get(entry.id)!}</p>` : ''}</li>`,
  )}</ul>`;
}

// Of a type, how many go out by themselves. They're all on one of the lists above it, what waits or what's unpublished.
function timedLine(timed: { set: number; refused: number } | undefined): Html | '' {
  if (!timed || timed.set + timed.refused === 0) return '';
  const many = (n: number, one: string, more: string) => (n === 0 ? [] : [n === 1 ? `1 entry ${one}.` : `${n} entries ${more}.`]);
  return html`<p>${[...many(timed.refused, "didn't go out", "didn't go out"), ...many(timed.set, 'is set to go out', 'are set to go out')].join(' ')}</p>`;
}

// One page of the list, newest saved first. `next` is the cursor for the older entries, or null on the last page.
export function entryListPage(
  type: TypeRecord,
  page: SearchPage,
  { names, details, waiting }: Omit<Listed, 'entries'>,
  total: number,
  // `words` are the ones searched for, none for the whole list. `first` is false after following "Older entries".
  // `kept` is whether there are deleted entries to bring back. `waiting` is how many have changes that aren't published,
  // `unpublished` how many are off the site.
  // `timed` is how many are set to go out, and how many couldn't (#225). `others`: there are other types to look in.
  notes: { deleted?: boolean; kept?: boolean; added?: number; already?: boolean; words?: readonly string[]; first?: boolean; waiting?: number; unpublished?: number; timed?: { set: number; refused: number }; others?: boolean },
  // On a type with something to narrow by, when there's a form for it.
  narrowed?: Narrowed,
): Html {
  const list = `/admin/types/${type.key}/entries`;
  const { words = [], first = true } = notes;
  const searching = words.length > 0;
  const looked = words.join(' ');
  const on = narrowed && isNarrowed(narrowed.on) ? narrowed : undefined;
  const by = on?.on.by;
  const elsewhere = searching && notes.others ? html` <a href="${everywhere(words)}">Look in everything</a>` : html``;
  const older = addressOf(looked, on?.on ?? { picked: new Map() });
  older.set('before', String(page.next));
  if (page.at !== undefined) older.set('at', page.at);
  return layout(
    on ? narrowedTitle(type, looked, on) : searching ? `${looked} - ${type.label} entries` : `${type.label} entries`,
    ({ owner }) => html`<h1>${type.label} entries</h1>
${notes.deleted ? status(html`Deleted. It's kept for ${DAYS_KEPT} days under <a href="${deletedList(type.key)}">Deleted entries</a>.`) : ''}
${notes.added ? status(`Added ${entries(notes.added)}.`) : ''}
${
  notes.already
    ? status(
        "Rows from that paste page were added before, so nothing was added now. Look through the entries, and change one here if it needs fixing. To add other rows, choose Paste from a spreadsheet.",
      )
    : ''
}
<p class="actions"><a href="${list}/new" class="button main">Add an entry</a> ${
      // With no field there is no column a sheet could have.
      visibleFieldsOf(type).every((field) => field.kind === 'picture')
        ? ''
        : html`<a href="${list}/paste">Paste from a spreadsheet</a> <a href="/admin/types/${type.key}/export.csv">Download all as CSV</a> `
    }${owner ? html`<a href="/admin/types/${type.key}">Change this type</a>` : ''}</p>
${
  !notes.waiting
    ? ''
    : html`<p>${notes.waiting === 1 ? '1 entry has' : `${notes.waiting} entries have`} changes that aren't published. <a href="${waitingList(type.key)}">Show them</a></p>`
}
${notes.unpublished ? html`<p>${notes.unpublished === 1 ? '1 entry is' : `${notes.unpublished} entries are`} unpublished. <a href="${unpublishedList(type.key)}">Show ${notes.unpublished === 1 ? 'it' : 'them'}</a></p>` : ''}
${timedLine(notes.timed)}
${
  // With one page of entries there is nothing to look for that isn't on it.
  total <= LIST_SHOWN && !searching && !on
    ? ''
    : narrowed
      ? narrowForm(type, list, looked, narrowed)
      : html`<form method="get" action="${list}" role="search" class="find">
<label for="q">Find an entry by words in it</label>
<input id="q" name="q" type="text" value="${looked}" maxlength="${SEARCH_LONGEST}" enterkeyhint="search"> <button>Find</button>
</form>`
}
${
  total === 0 && !searching && !on
    ? html`<p>${notes.kept ? 'No entries.' : 'No entries yet.'}</p>`
    : html`${on ? narrowedLine(type, list, looked, on, page, first, elsewhere) : searching ? foundLine(type, list, words, page, first, total, elsewhere) : html`<p class="quiet">${total} in all, newest saved first.</p>`}
${
  // An "Older entries" link followed after those entries were deleted.
  page.entries.length === 0
    ? searching || on
      ? ''
      : html`<p>Nothing older than this. <a href="${list}">Back to the newest</a></p>`
    : entryRows(type, { entries: page.entries, names, details, waiting }, by)
}
${page.next === null ? '' : html`<p><a href="${list}?${older}">${by ? 'Later' : searching ? 'More' : 'Older'} entries</a></p>`}`
}
<p class="actions"><a href="/admin">Back to Writing</a>${
      notes.kept ? html` <a href="${deletedList(type.key)}">Deleted entries</a>` : ''
    }</p>`,
    true,
  );
}

// What a search came to. It takes the keyboard: a line that's on the page when it loads isn't announced (#36), and Tab
// goes on to the way back and the first entry found.
function foundLine(type: TypeRecord, list: string, words: readonly string[], page: { entries: readonly Entry[]; next: number | null }, first: boolean, total: number, elsewhere: Html): Html {
  const said = words.map((word) => `"${word}"`).join(' and ');
  const count = page.entries.length;
  const line =
    count === 0
      ? first
        ? `No entry has ${said} in it. ${words.length > 1 ? 'Try fewer words.' : 'Try only part of the word, or another one.'}`
        : `No more entries have ${said} in them.`
      : first && page.next === null
        ? `${count} of ${total} entries ${count === 1 ? 'has' : 'have'} ${said} in ${count === 1 ? 'it' : 'them'}.`
        : `${first ? 'Entries' : 'More entries'} with ${said} in them, ${titlesFirst(type) ? 'matching names' : 'newest saved'} first.${page.next === null ? '' : ' Add a word to see fewer.'}`;
  return html`<p id="found" tabindex="-1" autofocus>${line}</p>
<p class="actions"><a href="${list}">Show all entries</a>${elsewhere}</p>`;
}

function entries(n: number): string {
  return n === 1 ? '1 entry' : `${n} entries`;
}

// Rows from a spreadsheet, in three steps: paste, see what will be added, add. See paste.ts.
//
// `id` is made when the paste page is opened, and goes along to the button that adds, so that button pressed twice
// is known for what it is, also when the browser made the page in between a second time.
//
// A refused paste comes back with the box empty: pasting into a box that still holds the last try adds to it, and the
// second row of names would be read as an entry.
export function pastePage(type: TypeRecord, id: string, problems: readonly string[] = []): Html {
  const list = `/admin/types/${type.key}/entries`;
  const names = visibleFieldsOf(type)
    .filter((field) => field.kind !== 'picture')
    .map((field) => (field.required ? `${field.label} (required)` : field.label));
  const refused = problems.length > 0;
  const things = problems.length === 1 ? '1 thing' : `${problems.length} things`;
  return layout(
    `Paste rows into ${type.label}`,
    ({ owner }) => html`<h1>Paste rows into ${type.label}</h1>
${
  refused
    ? html`<div role="alert" tabindex="-1" autofocus>
<p>Nothing was added. ${things} to put right, then copy and paste again. Row 1 is the row of names.</p>
<ul>${problems.map((problem) => html`<li>${problem}</li>`)}</ul>
</div>`
    : ''
}
<p>In your spreadsheet, select the cells, with a row of field names at the top, and copy. Paste them here. Nothing is added until you've seen them.</p>
<p>${names.length === 0 ? owner ? 'This type has no fields yet: add one to the type first.' : `There's nothing to fill in for ${type.label} yet. An owner adds it.` : `The names to use: ${names.join(', ')}.`}</p>
<form method="post" action="${list}/paste" class="sheet">
<input type="hidden" name="id" value="${id}">
<p><label for="cells">Cells</label><br><textarea id="cells" name="text" rows="10" cols="60" wrap="off" spellcheck="false"${refused ? '' : html` autofocus`}></textarea></p>
<p><button class="main">Check these rows</button></p>
</form>
<p><a href="${list}">Back to entries</a></p>`,
    true,
  );
}

// What will be added, before anything is: every value as it will be stored. The text goes back as it was pasted and
// is read again when it's added. `turned` names the fields that became formatted text since these rows were shown.
export function pastePreviewPage(
  store: Store,
  type: TypeRecord,
  id: string,
  text: string,
  read: Extract<Pasted, { ok: true }>,
  turned: readonly string[] = [],
): Html {
  const list = `/admin/types/${type.key}/entries`;
  const n = read.rows.length;
  // Pasted rows are published at once, also where a form can save without publishing, so the page says so (#201).
  const question = `Add ${type.publishing ? 'and publish ' : ''}${entries(n)} to ${type.label}?`;
  const without = visibleFieldsOf(type).filter((field) => !read.fields.some((f) => f.key === field.key));
  // A long text column without one line break in it may have lost them on the way.
  const flattened = read.fields.some(
    (field) => (field.kind === 'long_text' || field.kind === 'rich_text') && read.rows.every((row) => !/[\r\n]/.test(textIn(row.data, field.key))),
  );
  return layout(
    question,
    html`<h1>${question}</h1>
${status(
  turned.length === 0
    ? 'Nothing has been added yet.'
    : `Nothing has been added yet. ${turned.join(' and ')} ${turned.length === 1 ? 'was' : 'were'} turned into formatted text after you saw these rows, so look at them again.`,
)}
${flattened ? html`<p>Some spreadsheets, LibreOffice for one, copy a cell's lines as one line. Look through the long ones below.</p>` : ''}
${without.length === 0 ? '' : html`<p>No column for ${without.map((field) => field.label).join(', ')}, so ${without.length === 1 ? 'it stays' : 'they stay'} empty.</p>`}
<form method="post" action="${list}/paste/yes">
<input type="hidden" name="id" value="${id}">
<input type="hidden" name="text" value="${text}">
<input type="hidden" name="formatted" value="${formattedKeys(type)}">
<p class="actions"><button class="main">${type.publishing ? 'Publish' : 'Add'} ${entries(n)}</button> <a href="${list}">Cancel, add nothing</a></p>
</form>
${read.rows.map(
  ({ row, data }) => html`<h2>Row ${row}</h2>
<dl class="sheet">${read.fields.map((field) => {
    const shown = formattedIn(field, data) ?? filledAs(store, field, data);
    return shown === undefined ? '' : html`<dt>${field.label}</dt><dd>${shown}</dd>`;
  })}</dl>`,
)}`,
    true,
  );
}

export const BACK = {
  now: 'Brought back.',
  already: 'This entry was already back.',
  kept: "This entry had been brought back, so it wasn't deleted for good.",
  put: 'Put back. What was there before is under Earlier saves.',
  putOut: 'Put back. Apps get it now. What was there before is under Earlier saves.',
  // After a fix (#356).
  fixed: 'Published. Apps get it now.',
  fixedUnder: 'Published. Apps get it now. A box with a waiting change still shows that change.',
  putUnder: 'Put back. Apps get it now. A box with a waiting change still shows that change.',
  thrown: 'Waiting changes thrown away.',
  brought: 'Brought back, not published.',
  nothing: 'Nothing to bring back. Apps already get all of it.',
  cleared: 'Earlier saves deleted.',
  unpublished: 'Saved, not published.',
  published: 'Published.',
  // A time to go out (#225).
  timeSet: "Time set. Apps don't get it until then.",
  timeOff: 'No time set now. The changes are still waiting.',
  same: 'Nothing to publish. Apps already get what you see.',
  // For an unpublished entry (#295). `already` has the mark in it, and is said in notice().
  off: "Unpublished. Apps don't get it now. Check your site, in case it kept a copy.",
  offAlready: 'It was unpublished already.',
  nowOff: "Brought back. Apps don't get it until you publish it.",
  putOff: "Put back, not published. Apps don't get it until you press Publish.",
  nothingOff: "Nothing to bring back. It's all here already.",
  sameOff: "Nothing new to save. Apps still don't get it.",
  timeOffOff: 'No time set now. It stays unpublished.',
  again: 'It was published again after you opened this page, so apps get it now.',
  againSaved: 'It was published again after you opened this page, so apps get it now. Your changes are saved, not published.',
};

// What's said on the way back to an entry, as it is by then: the address stays when somebody reloads the page.
const WHILE_OFF: Partial<Record<keyof typeof BACK, keyof typeof BACK>> = { now: 'nowOff', put: 'putOff', nothing: 'nothingOff', same: 'sameOff', timeOff: 'timeOffOff' };
export function backSaid(back: string | undefined, { off, waiting }: { off: boolean; waiting: boolean }): keyof typeof BACK | undefined {
  if (back === undefined || !Object.hasOwn(BACK, back)) return undefined;
  const said = back as keyof typeof BACK;
  if (off) return WHILE_OFF[said] ?? (['again', 'againSaved', 'fixed', 'fixedUnder'].includes(said) ? undefined : said);
  if (said === 'off' || said === 'offAlready' || said === 'nowOff' || said === 'putOff' || said === 'nothingOff' || said === 'sameOff' || said === 'timeOffOff') return undefined;
  if (said === 'timeOff' && !waiting) return undefined;
  if (said === 'fixed' || said === 'fixedUnder') return waiting ? 'fixedUnder' : 'fixed';
  return said === 'againSaved' && !waiting ? 'again' : said;
}

function lostSaid(lost: EntryForm['lost'], way: 'out' | 'back'): string {
  if (!lost) return '';
  const who = lost.by === 'you' ? 'You' : `${lost.by.name.charAt(0).toUpperCase()}${lost.by.name.slice(1)}`;
  return ` ${who} had set it to go ${way} ${clockDayTime(new Date(lost.due))}. It won't now.`;
}

// The one box at the top after a save, a Back or a merge. The other person's lines are inside it, after what was said,
// so a screen reader hears them with it (#179). With nothing saved from this page, it says so first.
function notice(form: EntryForm): Html | '' {
  if (form.moveDone) return html`<div role="status" tabindex="-1" autofocus><p>${form.moveDone}</p></div>`;
  const off = form.publishing?.off;
  const said = form.went
    ? `It went out at ${clockTime(form.went)} while you had this open.`
    : form.saved
      ? 'Saved.'
      : form.back === 'offAlready' && off
        ? `It was already unpublished, since ${off.since}.${lostSaid(form.lost, 'back')}`
        : form.back
          ? ((form.back === 'unpublished' && form.time && savedLine(form.time)) || `${BACK[form.back]}${form.back === 'off' ? lostSaid(form.lost, 'out') : ''}`)
          : form.moved
            ? 'Nothing was saved from this page.'
            : undefined;
  if (said === undefined) return '';
  const back =
    form.back === 'thrown' && form.entry && form.bringable !== undefined
      ? bringBackForm(form.type.key, form.entry.id, form.bringable, 'Bring them back')
      : '';
  // Seeing it on the site is what comes next after a save that isn't published, and the other link is below the whole form.
  const preview = form.back === 'unpublished' && form.entry ? previewLine(form.type, form.entry) : '';
  return html`<div role="status" tabindex="-1" autofocus><p>${said}</p>${form.moved ?? ''}${back}${preview}</div>`;
}

// Which columns were read as marks when the pasted rows were shown. Turned into formatted text since (#212), a column that was
// shown as plain words would be added as something else.
export function formattedKeys(type: TypeRecord): string {
  return visibleFieldsOf(type).filter((field) => field.kind === 'rich_text').map((field) => field.key).sort().join(' ');
}

// The scripts an entry form of this type has on it: the box for formatted text (#209), the calendar under a date, the box
// a name is typed in (#238), and the question before leaving with changes unsaved (#308), which every entry form has.
export function scriptsOf(type: TypeRecord, pickers: ReadonlyMap<string, Picker>): string[] {
  const has = (...kinds: string[]) => visibleFieldsOf(type).some((field) => kinds.includes(field.kind));
  const typed = [...pickers.values()].some((picker) => picker.names !== undefined);
  return [
    UNSAVED_SCRIPT,
    ...(has('rich_text') ? [BOX_SCRIPT] : []),
    ...(has('date', 'date_time') ? [CALENDAR_SCRIPT] : []),
    ...(typed ? [NAMES_SCRIPT] : []),
  ];
}

export function entryFormPage(store: Store, form: EntryForm): Html {
  const { type, entry, failure, bringing = false, putting, fixing = false } = form;
  const fields = visibleFieldsOf(type);
  const heading = bringing
    ? `Bring back this ${type.label} entry`
    : putting !== undefined
      ? `Put back an earlier ${type.label} save`
      : fixing
        ? "Fix what's published"
      : entry
        ? `Change this ${type.label} entry`
        : `New ${type.label} entry`;
  const list = `/admin/types/${type.key}/entries`;
  const action = !entry
    ? list
    : putting !== undefined
      ? `${savesList(type.key, entry.id)}/${putting}`
      : `${list}/${bringing ? 'deleted/' : ''}${entry.id}${fixing ? '/published' : ''}`;
  // A picked entry that isn't in the list any more was deleted. The validator's words for that are for a script. It stays picked, so
  // that only a person takes it out: with No answer in its place the next press would empty the box (#276).
  const pickers = new Map(form.pickers);
  const gone = new Map(
    fields.flatMap((field): [string, string][] => {
      const picker = form.pickers.get(field.key);
      const value = form.values.get(field.key)?.trim() ?? '';
      if (!picker || value === '' || picker.options.some((option) => option.id === value)) return [];
      if (!form.why?.has(field.key)) {
        const deleted = store.getDeleted(picker.target.key, value);
        const name = deleted ? `${entryName(store, picker.target, deleted.entry, 'every')}, deleted` : "The one that isn't there any more";
        pickers.set(field.key, { ...picker, options: [{ id: value, name }, ...picker.options] });
      }
      return [[field.key, `The one you picked for "${field.label}" isn't in "${picker.target.label}" any more. Pick another${field.required ? '' : ', or No answer yet'}.`]];
    }),
  );
  for (const [key, sentence] of form.why ?? []) gone.set(key, sentence);
  // A message that a pick being gone replaces is replaced for the summary and the box alike.
  const shown = failure && {
    ...failure,
    fields: failure.fields.map((error) => (gone.has(error.key) ? { key: error.key, message: gone.get(error.key)! } : error)),
  };
  const errorOf = new Map<string, Html>([
    ...(shown?.fields ?? []).map((error): [string, Html] => [error.key, errorHtml(type, error)]),
    ...[...gone].map(([key, sentence]): [string, Html] => [key, html`${sentence}`]),
  ]);
  // Where the keyboard starts, and the line at the top that's tied to that box, because a line that's on the page
  // when it loads is not announced (#36). After an add it's the first box. After updating the lists it's a dropdown
  // whose pick is gone, else the first one still at no answer, else the first one.
  const dropdowns = fields.filter((field) => form.pickers.get(field.key)?.find === undefined && form.pickers.has(field.key));
  const finds = fields.filter((field) => form.pickers.get(field.key)?.find !== undefined);
  // After Find, or words that nobody pressed Find for, the keyboard starts on that field's box.
  const unseen = finds.filter((field) => form.finding?.unseen.includes(field.key));
  const sought = finds.find((field) => field.key === form.finding?.pressed) ?? unseen[0];
  const unpicked = dropdowns.find((field) => {
    const value = form.values.get(field.key)?.trim();
    return !form.pickers.get(field.key)!.options.some((option) => option.id === value);
  });
  const landing = form.updated ? (dropdowns.find((field) => gone.has(field.key)) ?? unpicked ?? dropdowns[0]) : sought ?? (form.added ? fields[0] : undefined);
  const line = form.updated ? 'updated' : sought === undefined ? 'added' : unseen.length > 0 ? 'notyet' : `field-${fields.indexOf(sought)}-found`;
  const { publishing } = form;
  // A pick that's gone is said here as it is at its box.
  const time = form.time && { ...form.time, why: form.time.why.map((error) => ({ ...error, message: gone.get(error.key) ?? error.message })) };
  // The time what waits goes out at, while there's still one to come.
  const until = time && ['going', 'stuck'].includes(time.how) ? time.due : undefined;
  const save = publishing ? "Save, don't publish" : fixing ? 'Publish the fix' : 'Save';
  // A new entry that's been saved and never published: apps have nothing of it.
  const neverOut = entry && publishing?.neverOut;
  const also = alsoLine(fields, publishing);
  const off = publishing?.off;
  // Unpublished while the page was open, a fix goes nowhere, and apps get nothing.
  const goesOut = fixing && !store.getUnpublished(entry!.id);
  // Apps get the box of a pick that's unpublished empty (#295), now or once this is what they get.
  const pickOff = (field: FieldDef, value: string): string | undefined => {
    if (field.kind !== 'reference' || value === '' || !store.getUnpublished(value)) return undefined;
    const out = entry && !off && !neverOut && !bringing && putting === undefined && textIn(publishing?.apps ?? entry.data, field.key) === value;
    return `Unpublished: apps ${out ? 'get' : 'will get'} this box empty.`;
  };
  return layout(
    heading,
    ({ owner }) => html`<h1>${heading}</h1>
${notice(form)}
${neverOut ? html`<p>Not published: apps don't have this entry yet. Last changed by ${neverOut.by}.</p>` : ''}
${
  !entry || !publishing || neverOut
    ? ''
    : off
      ? html`<p>Unpublished since ${off.since}. Apps don't get it.</p>`
      : html`<p>Published: apps get it. <a href="${list}/${entry.id}/unpublish">Unpublish</a></p>${
          publishing.waiting > 0
            ? html`
<p>Only a correction to send out? You can <a href="${list}/${entry.id}/published">fix what's published</a>, and the waiting changes stay waiting.</p>`
            : ''
        }`
}
${entry && publishing && time ? timeLines(`${list}/${entry.id}`, time, { entry: form.version || undefined, waiting: publishing.waiting, unpublished: publishing.saw === undefined ? undefined : Number(publishing.saw), n: time.n }) : ''}
${goesOut ? html`<p id="at-once">This is what apps get now. What you change here goes to them at once. Changes that aren't published stay waiting.</p>` : ''}
${entry && form.threwYours ? html`<p>${form.threwYours.name} threw away your changes, <time datetime="${form.threwYours.at}">${personTime(form.threwYours.at)}</time>. You can bring them back from <a href="${savesList(type.key, entry.id)}">Earlier saves</a>.</p>` : ''}
${form.refusal === undefined ? '' : html`<div role="alert" tabindex="-1" autofocus><p>${form.refusal}</p></div>`}
${form.added ? addedLine(type, form.added, form.count!) : ''}
${form.updated ? updatedLine([...gone.values()], landing !== undefined) : ''}
${form.restored ? html`<div role="status" tabindex="-1" autofocus><p>Your words from before are back. Nothing is saved yet.</p></div>` : ''}
${shown ? failureBox(store, type, entry, shown, form.pickers) : ''}
${form.clash?.by !== undefined ? clashAlert(type, form.clash) : ''}
${unseen.length > 0 ? notYetLine(unseen) : ''}
<form method="post" action="${action}" class="sheet" novalidate${
    fields.some((field) => field.kind === 'picture') ? html` enctype="multipart/form-data"` : ''
  }${form.unsaved ? html` data-unsaved` : ''}${form.keep === undefined ? '' : html` data-keep="${form.keep}"`}>
${
  // Enter in a box presses the first button of a form. That has to be Save, and the Find buttons come before the one you see.
  finds.length === 0 ? '' : html`<button class="hush" tabindex="-1" aria-hidden="true">${save}</button>`
}
${entry ? html`<input type="hidden" name="version" value="${form.version}">` : html`<input type="hidden" name="id" value="${form.newId ?? ''}">`}
${form.second === undefined ? '' : html`<input type="hidden" name="second" value="${form.second}">`}
${publishing ? html`<input type="hidden" name="w" value="${publishing.waiting}">${publishing.saw === undefined ? '' : html`<input type="hidden" name="u" value="${publishing.saw}">`}` : ''}
${
  entry && form.marks
    ? fields.flatMap((field) => {
        const mark = form.marks!.get(field.key);
        return mark === undefined ? [] : [html`<input type="hidden" name="m_${field.key}" value="${mark}">`];
      })
    : ''
}
${
  fields.length === 0
    ? html`<p>${owner ? 'This type has no fields to fill in. Add one to the type first.' : `There's nothing to fill in for ${type.label} yet. An owner adds it.`}</p>`
    : fields.map((field, i) => {
        const value = form.values.get(field.key) ?? '';
        const error = errorOf.get(field.key);
        const at = field === landing ? line : undefined;
        const clashed = form.clash?.fields.get(field.key);
        const kept = form.clash?.by !== undefined && form.clash.kept?.has(field.key);
        // Changed by them only: the box shows what's saved, and says who changed it.
        const who = form.clash?.by;
        const changed = kept && who !== undefined ? html`Changed by ${who === 'you' ? 'your own save' : who.name} while you had this open.` : undefined;
        const waits = publishing?.boxes.get(field.key);
        const still =
          waits && appsStill(store, form.pickers, field, publishing!.apps, waits.by, off !== undefined, waits.moved, clashed !== undefined ? '' : until ? ` It won't go out at ${clockTime(until)} until somebody picks.` : ' Publish will ask which one to keep.');
        const waiter = goesOut ? form.under?.get(field.key) : undefined;
        const lines = [changed, still?.line, waiter && underLine(waiter, until), pickOff(field, value.trim())].filter((one) => one !== undefined);
        const note = lines.length === 0 ? undefined : html`${lines.map((one, j) => html`${j > 0 ? ' ' : ''}${one}`)}`;
        const box =
          field.kind === 'picture'
            ? pictureBox(field, `field-${i}`, value, form.shots?.get(field.key), error, at, note)
            : fieldBox(field, i, value, error, at, pickers.get(field.key), note, clashed !== undefined, `/admin/types/${type.key}/fields/${field.key}/picture`);
        // What somebody else changed in a long text, above the answers (#213). Only for what was saved, not for what apps get.
        const changes =
          clashed === undefined || clashed.apps || entry === undefined || (field.kind !== 'rich_text' && field.kind !== 'long_text')
            ? undefined
            : changesHtml({
                rich: field.kind === 'rich_text',
                theirs: valuesOf(type, entry).get(field.key) ?? '',
                yours: value,
                start: startOf(store, type, entry, field.key, form.marks?.get(field.key)),
                who: form.clash?.by === undefined ? undefined : form.clash.by === 'you' ? 'You' : `${form.clash.by.name.charAt(0).toUpperCase()}${form.clash.by.name.slice(1)}`,
              });
        // The mark of what was shown as theirs, sent back as k_<key>: a box still holding it is theirs, not a change of ours.
        // It goes along with every page that hands the form back, a refusal too.
        const theirMark = form.clash?.kept?.get(field.key);
        const keptMark = theirMark === undefined ? '' : html`<input type="hidden" name="k_${field.key}" value="${theirMark}">`;
        // What a clashed box is set beside: the entry as it's saved, or as apps get it.
        const beside = clashed?.apps ? { ...entry!, data: publishing!.apps } : entry;
        return html`${box}${still?.more ?? ''}${clashed === undefined ? '' : clashPicks(store, form.pickers, field, i, clashed, beside, off !== undefined, changes)}${keptMark}`;
      })
}
${also}
${form.apps ? appsLine(form.apps) : ''}
${bringing && type.publishing ? html`<p>Brought back, it isn't published.</p><input type="hidden" name="off" value="1">` : ''}
${form.sendsOut ? html`<p id="at-once">This was never published, and publishing is off for ${type.label} now, so bringing it back sends it to apps.</p><input type="hidden" name="live" value="1">` : ''}
<p><button class="main"${form.apps || form.sendsOut || goesOut ? html` aria-describedby="at-once"` : ''}>${bringing ? 'Save and bring back' : putting !== undefined ? 'Save and put back' : publishing || fixing ? save : entry ? 'Save entry' : 'Add entry'}</button>${
      publishing ? html` <button name="publish" value="1"${also ? html` aria-describedby="also"` : ''}>Publish</button>${offersLater(time) ? html` <button name="later" value="1">Publish later</button>` : ''}` : ''
    }${
      // After the main button, so that Enter in a box still saves.
      dropdowns.length === 0 ? '' : html` <button name="lists" value="update">Update the lists</button>`
    }${publishing && publishing.waiting > 0 && !publishing.neverOut ? html` <a href="${list}/${entry!.id}/throw-away">Throw away waiting changes</a>` : ''}</p>
</form>
${
  bringing
    ? html`<p><a href="${action}">Cancel, leave it deleted</a></p>`
    : putting !== undefined
      ? html`<p><a href="${list}/${entry!.id}">Cancel, keep it as it is</a></p>`
      : fixing
        ? html`<p><a href="${list}/${entry!.id}">Cancel, change nothing</a></p>`
      : html`${entry && form.pointing ? pointingLines(entry, entryName(store, type, entry, 'every'), form.pointing) : ''}${
          form.moveLink ? html`<p><a href="${form.moveLink}">Move them to another ${type.label}</a></p>` : ''
        }${previewLine(type, entry)}<p class="actions">${entry ? html`<a href="${list}/new">Add another entry</a> ` : ''}<a href="${list}">Back to entries</a>${
          entry && form.earlier ? html` <a href="${savesList(type.key, entry.id)}">Earlier saves</a>` : ''
        }${entry ? html` <a href="${list}/${entry.id}/delete">Delete this entry</a>` : ''}</p>`
}${scriptsOf(type, form.pickers).map((src) => html`
<script type="module" src="${src}"></script>`)}`,
    true,
  );
}

// The preview page's link for this entry, when the type has an address for it (#248). It shows what's saved, not what's typed,
// and a new entry isn't saved yet, so it has no link.
function previewLine(type: TypeRecord, entry: Entry | undefined): Html {
  if (!type.publishing || !type.previewAddress) return html``;
  if (!entry) return html`<p class="quiet">You can preview it once it's saved.</p>`;
  return html`<p><a href="${previewLinkOf(type.previewAddress, entry.id)}" target="_blank" rel="noopener">Preview what's saved (opens in a new tab)</a></p>`;
}

// On a type with publishing on it says Published, never only that it's saved (#201).
function addedLine(type: TypeRecord, entry: { id: string; name: string }, count: number): Html {
  const total = `${type.label} has ${count} ${count === 1 ? 'entry' : 'entries'} now.`;
  const stop = /[.!?…]$/.test(entry.name) ? '' : '.';
  const said = `${type.publishing ? 'Published' : 'Added'} ${entry.name}${stop}`;
  return html`<div role="status" id="added"><p>${said} ${total} <a href="/admin/types/${type.key}/entries/${entry.id}">Open it</a></p></div>`;
}

// Words were typed to find something with, and Save or Enter pressed instead of Find.
function notYetLine(fields: readonly FieldDef[]): Html {
  const what = fields.map((field) => `${/^[aeio]/i.test(field.label) ? 'an' : 'a'} ${field.label}`).join(' and ');
  return html`<div role="status"><p id="notyet">Not saved yet. Pick ${what} or leave ${fields.length === 1 ? 'it as it is' : 'them as they are'}, then save.</p></div>`;
}

// Says the button did something. The keyboard goes to a dropdown, which carries the first sentence only: a pick
// that's gone is under its own box already, and would be read twice. With no dropdown left on the form, the line takes the keyboard itself.
function updatedLine(gone: string[], tied: boolean): Html {
  const focus = tied ? '' : html` tabindex="-1" autofocus`;
  return html`<div role="status"${focus}><p id="updated">Lists updated. Nothing is saved yet.</p>${gone.map((sentence) => html`<p>${sentence}</p>`)}</div>`;
}

// The refusal, above the form. Each field message links to its box; a message about no one field is only text.
function failureBox(store: Store, type: TypeRecord, entry: Entry | undefined, failure: EntryFailure, pickers: EntryForm['pickers']): Html {
  const fields = visibleFieldsOf(type);
  if (failure.stale && entry) {
    const saved = (field: FieldDef): string | Html => {
      if (field.kind === 'picture') {
        const picture = pictureIn(failure.current?.data, field.key);
        return picture ? pictureShown(store, picture) : '';
      }
      if (field.kind === 'rich_text') return formattedIn(field, failure.current?.data ?? {}, true) ?? '';
      const text = textIn(failure.current?.data, field.key);
      return pickers.get(field.key)?.options.find((option) => option.id === text)?.name ?? shownAs(field, text);
    };
    return html`<div role="alert" tabindex="-1" autofocus>
<p>Someone saved this entry after you opened it, so your change was not saved. What you typed is still in the form.</p>
<p><a href="/admin/types/${type.key}/entries/${entry.id}" target="_blank" rel="noopener">Open the entry as it is now (opens in a new tab)</a>, then make the change again there.</p>
<p>The saved values now:</p>
<dl>${fields.map((field) => html`<dt>${field.label}</dt><dd>${saved(field) || 'empty'}</dd>`)}</dl>
</div>`;
  }
  return html`<div role="alert" tabindex="-1" autofocus>
<p>${failure.message}</p>
${
  failure.fields.length === 0
    ? ''
    : html`<ul>${failure.fields.map((error) => {
        // The line is the whole sentence in plain words, and goes to the box. The link to the other entry is on the box (#219).
        const i = fields.findIndex((field) => field.key === error.key);
        return html`<li>${i >= 0 ? html`<a href="#field-${i}">${error.message}</a>` : error.message}</li>`;
      })}</ul>`
}
${(failure.lost ?? []).map(
  (item) =>
    // Nothing to copy: a file was picked for a picture field, with no description.
    item.text === ''
      ? ''
      : html`<p><label>What you typed for ${item.label}, which is no longer a field of this type. Copy it if you want to keep it.
<textarea readonly rows="4" cols="60">\n${item.text}</textarea></label></p>`,
)}
</div>`;
}

// Kinds that are typed as text in one form only, and how to write it.
const WRITTEN = 'Write **bold**, *italic* and [words](address) for a link. At the start of a line: ## for a heading, ### for a smaller one, - for a list, 1. for a numbered list, > for a quote. To show a *, [, ] or \\ itself, put a \\ in front of it.';
const MARKS = `Links and formatting in a paste are lost here. Turn on JavaScript to keep them. ${WRITTEN}`;
// Under a text with a picture in it (#180), which box.ts leaves as it is, with a script or without one.
const WITH_PICTURE = `A line starting with ![ is a picture. You can move it or delete it, but leave the rest of the line as it is. Adding one needs JavaScript. ${WRITTEN}`;
const FORMATS: Record<string, string | undefined> = {
  date: 'Write it year-month-day, like 2026-12-24.',
  date_time: 'Write it year-month-day hour:minute, like 2026-12-24 19:00.',
};

// One box per visible field. Its error, if any, is tied to it for a screen reader. A required box says so
// inside its label and carries the attribute, so a screen reader announces it on the box.
// `compared`: theirs is under it, so a link says where it goes.
// `note` is a line under the box that says something about it (the other person's change, kept). It's tied to the box.
// A refusal's words. A name of another entry is a link that opens in a new tab, as the other links to entries do (#219).
function errorHtml(type: TypeRecord, error: FieldError): Html {
  if (error.entry === undefined) return html`${error.message}`;
  const { before, id, name, after } = error.entry;
  return html`${before}<a href="/admin/types/${type.key}/entries/${id}" target="_blank" rel="noopener">${name} (opens in a new tab)</a>${after}`;
}

function fieldBox(field: FieldDef, i: number, value: string, error: Html | undefined, line: string | undefined, picker?: Picker, note?: Html, compared = false, route = ''): Html {
  const id = `field-${i}`;
  const errorId = `${id}-error`;
  const noteId = `${id}-kept`;
  const noteHtml = note === undefined ? html`` : html`<br><span id="${noteId}">${note}</span>`;
  const invalid = error === undefined && line !== 'refusal' ? html`` : html` aria-invalid="true"`;
  // A date's format is said in words beside the box, and the box is tied to it, so a screen reader reads it too.
  const formatId = `${id}-format`;
  const format = FORMATS[field.kind];
  // `line` is set on the one box the keyboard starts on: it's the id of the line at the top that's tied to it. `refusal` is one about this box.
  const start = line === undefined ? html`` : html` autofocus`;
  const emptyId = `${id}-empty`;
  const empty = picker !== undefined && picker.options.length === 0;
  // What whoever made the type says about it, under the label. The box is tied to it, so a screen reader reads it too.
  const under = underLabel(field, id);
  // An example is the box's placeholder, and a screen reader reads it from there once. Saying it again in the description read it twice.
  const example = placeholderBy(field);
  const shownIn = example === undefined ? html`` : html` placeholder="Example: ${example}"`;
  const required = field.required ? html` required` : '';
  const requiredNote = field.required ? html` <span>(required)</span>` : '';
  // What names.ts goes by, on what holds the plain way. The two hidden boxes keep what it picked: a browser fills them in again
  // on Back, and it would not do that for boxes the script had made.
  const typed = picker?.names === undefined ? undefined : html` data-names="${picker.names}" data-key="${field.key}" data-label="${field.label}" data-target="${picker.target.label}"`;
  const kept = html`<input type="text" name="p_${field.key}" hidden><input type="text" name="pn_${field.key}" hidden>`;
  if (picker?.find) {
    const found = picker.find;
    const radio = (option: { id: string; name: string }, checked: boolean): Html =>
      html`<p><label><input type="radio" name="f_${field.key}" value="${option.id}"${checked ? html` checked` : ''}> ${option.name}</label></p>`;
    const picked = picker.options.find((option) => option.id === value.trim());
    const matches = found.found.flatMap((match) => (match === picked?.id ? [] : (picker.options.find((option) => option.id === match) ?? [])));
    // Only on the box the keyboard was sent to by Find.
    const foundId = `${id}-found`;
    // Enter in the box gets there by way of Save, whose line says nothing about what was found, so the box says that too.
    const said = (line === foundId || line === 'notyet') && found.words !== undefined;
    const none = found.words !== undefined && found.found.length === 0 ? `No ${picker.target.label} has "${found.words.trim()}" in its name.` : undefined;
    // Nothing was looked for in an empty box, so nothing was "found".
    const count = found.words?.trim() === '' ? `The ${found.found.length} newest.` : `${found.more ? 'More than ' : ''}${found.found.length} found.`;
    // All the radios sit together under the box, the checked one first. Tab goes into a group of radios once, at the
    // checked one, so a match above or below the box from it could only be reached with the mouse.
    const noAnswer = radio({ id: '', name: 'No answer yet' }, !picked);
    const described = [line ?? '', ...under.ids, said && line === 'notyet' ? foundId : '', error === undefined ? '' : errorId, note === undefined ? '' : noteId].filter((s) => s !== '');
    return html`<fieldset class="picks"><legend>${field.label}${requiredNote}</legend>
${under.lines.map((one) => html`<p>${one}</p>`)}
${typed ? html`<div${typed}>${kept}<div data-plain>` : ''}
<p><label for="${id}">Find by words in its name</label><br><span class="find"><input id="${id}" name="q_${field.key}" type="text" value="${found.words ?? ''}" maxlength="${SEARCH_LONGEST}" enterkeyhint="search"${
      described.length === 0 ? '' : html` aria-describedby="${described.join(' ')}"`
    }${invalid}${start}> <button name="find" value="${field.key}">Find</button></span>${
      said ? html`<span id="${foundId}">${none ?? count}${line === foundId ? ' Nothing is saved yet.' : ''}</span>` : ''
    }${error === undefined ? '' : html`<br><span id="${errorId}">${error}</span>`}</p>
${found.words === undefined ? '' : html`<input type="hidden" name="was_${field.key}" value="${found.words}"><input type="hidden" name="had_${field.key}" value="${value.trim()}">`}
${none !== undefined && !said ? html`<p>${none}</p>` : ''}
${picked ? radio(picked, true) : noAnswer}
${matches.map((option) => radio(option, false))}
${picked ? noAnswer : ''}
${found.more ? html`<p>Showing ${found.found.length}. Add a word to narrow it.</p>` : ''}
${typed ? html`</div></div>` : ''}
<p><a href="/admin/types/${picker.target.key}/entries/new" target="_blank" rel="noopener">Add to ${picker.target.label} (opens in a new tab)</a>${noteHtml}</p>
</fieldset>`;
  }
  const described = [line ?? '', ...under.ids, format === undefined ? '' : formatId, empty ? emptyId : '', field.kind === 'rich_text' ? `${id}-marks` : '', error === undefined ? '' : errorId, note === undefined ? '' : noteId].filter((s) => s !== '');
  const describedBy = described.length === 0 ? html`` : html` aria-describedby="${described.join(' ')}"`;
  const above = under.lines.map((one) => html`${one}<br>`);
  if (field.kind === 'yes_no' || field.kind === 'choice') {
    // A dropdown, not a tick box: an unticked box is not sent at all, so it could never say no, or no answer yet.
    // A choice is sent as its key and shown as its label.
    const choices: [string, string][] =
      field.kind === 'yes_no'
        ? [['', 'No answer yet'], ['true', 'Yes'], ['false', 'No']]
        : [['', 'No answer yet'], ...(field.choices ?? []).filter((choice) => !choice.hidden).map((choice): [string, string] => [choice.key, choice.label])];
    // A value the list doesn't have (sent by hand) stays on the page, so the refusal names what was sent.
    if (field.kind === 'choice' && value !== '' && !choices.some(([v]) => v === value)) choices.push([value, shownAs(field, value)]);
    return html`<p><label for="${id}">${field.label}${requiredNote}</label><br>${above}<select id="${id}" name="f_${field.key}"${required}${describedBy}${invalid}${start}>${choices.map(
      ([v, text]) => html`<option value="${v}"${v === value ? html` selected` : ''}>${text}</option>`,
    )}</select>${error === undefined ? '' : html`<br><span id="${errorId}">${error}</span>`}${noteHtml}</p>`;
  }
  if (picker) {
    const { target, options } = picker;
    const select = html`<select id="${id}" name="f_${field.key}"${required}${describedBy}${invalid}${start}><option value="">No answer yet</option>${options.map(
      (option) => html`<option value="${option.id}"${option.id === value.trim() ? html` selected` : ''}>${option.name}</option>`,
    )}</select>`;
    const rest = html`${error === undefined ? '' : html`<br><span id="${errorId}">${error}</span>`}${
      empty ? html`<br><span id="${emptyId}">Nothing in "${target.label}" yet.</span>` : ''
    }<br><a href="/admin/types/${target.key}/entries/new" target="_blank" rel="noopener">Add to ${target.label} (opens in a new tab)</a>${noteHtml}`;
    const label = html`<label for="${id}">${field.label}${requiredNote}</label><br>${above}`;
    // What names.ts makes has a list in it, and there's no room for one in a <p>.
    return typed ? html`<div class="named">${label}<span${typed}>${kept}${select}</span>${rest}</div>` : html`<p>${label}${select}${rest}</p>`;
  }
  if (format !== undefined) {
    // Not <input type="date">: a browser sends an empty box for a day it refuses, and the saved date is wiped without a word.
    // calendar.ts puts a button and a month under it, which there's no room for in a <p>.
    return html`<div class="dated" data-calendar="${field.kind}" data-label="${field.label}"><label for="${id}">${field.label}${requiredNote}</label><br>${above}<span id="${formatId}">${format}</span><br><input id="${id}" name="f_${field.key}" type="text" value="${value}"${required}${describedBy}${invalid}${start}>${
      error === undefined ? '' : html`<br><span id="${errorId}">${error}</span>`
    }${noteHtml}</div>`;
  }
  // A textarea keeps line breaks; a text box would drop them. A leading line break is dropped by the browser,
  // so one is added after the tag to keep a value that starts with one.
  const multiline = field.kind === 'long_text' || /[\r\n]/.test(value);
  if (field.kind === 'rich_text') {
    // With marks, and a line that says how they're written. box.ts puts the box with buttons in its place, and that needs a
    // <div>: there are no blocks in a <p>.
    return html`<div class="rich${compared ? ' compared' : ''}"><label for="${id}">${field.label}${requiredNote}</label><br>${above}<textarea id="${id}" name="f_${field.key}" rows="12" cols="60" data-picture-route="${route}" data-label="${field.label}"${required}${describedBy}${invalid}${start}>\n${value}</textarea><input type="hidden" name="r_${field.key}" value="1"><span id="${id}-marks">${picturesIn(value).length > 0 ? WITH_PICTURE : MARKS}</span>${
      error === undefined ? '' : html`<span id="${errorId}">${error}</span>`
    }${noteHtml}</div>`;
  }
  const box = multiline
    ? html`<textarea id="${id}" name="f_${field.key}" rows="12" cols="60"${required}${describedBy}${shownIn}${invalid}${start}>\n${value}</textarea>`
    : html`<input id="${id}" name="f_${field.key}" type="text" value="${value}"${required}${describedBy}${shownIn}${invalid}${start}>`;
  return html`<p><label for="${id}">${field.label}${requiredNote}</label><br>${above}${box}${
    error === undefined ? '' : html`<br><span id="${errorId}">${error}</span>`
  }${noteHtml}</p>`;
}

// The box on the page that asks when an entry goes out (#225): a date field's, named f_when. `clock` is the line under it that says what
// time it is there. `line` as in fieldBox.
export function timeBox(value: string, { line, clock }: { line?: string; clock?: string }): Html {
  const field = { key: 'when', label: 'Day and time', kind: 'date_time', required: false, hidden: false };
  return fieldBox(field, 0, value, undefined, line, undefined, clock === undefined ? undefined : html`${clock}`);
}

// Under a box of what's published that has a change waiting on top (#356). `until` is when that goes out, if it has a time: nobody's
// there then to be asked.
function underLine({ by: saver, own }: { by: Saver; own: boolean }, until: Date | undefined): Html {
  const by = own ? 'you' : saver;
  const who = by === 'you' ? 'You have' : `${by.name.charAt(0).toUpperCase()}${by.name.slice(1)} has`;
  const theirs = by === 'you' ? 'yours' : `${by.name}'s`;
  if (until) return html`${who} a change waiting in this box, set to go out ${clockDayTime(until)}. If you change it here too, none of it goes out then, until somebody picks which to keep.`;
  return html`${who} a change waiting in this box. If you change it here too, publishing ${theirs} will ask which to keep.`;
}

// Somebody else's waiting changes go out with Publish, so the page with that button says whose, and ties the button to it (id "also").
export function alsoLine(fields: readonly FieldDef[], publishing: Publishing | undefined): Html | '' {
  const theirs = new Map<string, string[]>();
  for (const field of fields) {
    const box = publishing?.boxes.get(field.key);
    if (box && !box.own && box.by !== 'you') theirs.set(box.by.name, [...(theirs.get(box.by.name) ?? []), field.label]);
  }
  if (theirs.size === 0) return '';
  const others = [...theirs].map(([name, labels]) => `${name}'s ${labels.length === 1 ? 'change' : 'changes'} to ${listed(labels)}`);
  return html`<p id="also">Publishing also sends out ${listed(others)}.</p>`;
}

// Under a box that's waiting: what apps get instead, or got last from one that's unpublished (`off`). A long text is too much for one line, so it's closed under the box.
function appsStill(
  store: Store,
  pickers: EntryForm['pickers'],
  field: FieldDef,
  apps: Data,
  by: Saver,
  off: boolean,
  moved: Moved | undefined,
  // What comes of it, said last. Nothing where Publish is asking about this box on this page.
  ask: string,
): { line: Html; more?: Html } {
  const who = by === 'you' ? 'you' : by.name;
  // To apps a pick that's unpublished is an empty box.
  const pick = field.kind === 'reference' && !off && store.getUnpublished(textIn(apps, field.key)) !== undefined;
  const said = pick ? 'empty' : savedText(store, pickers, field, apps);
  const changed = `Changed by ${who}.`;
  const stop = /[.!?…]$/.test(String(said)) ? '' : '.';
  const long = field.kind === 'rich_text' || (typeof said === 'string' && (said.length > 80 || said.includes('\n')));
  const closed = (): Html => {
    const text = formattedIn(field, apps) ?? linesOf(String(said));
    return html`<details><summary>Show the ${field.label} ${off ? 'last published' : 'apps get'}</summary><div class="formatted">${text}</div></details>`;
  };
  if (moved) {
    const since = `after ${by === 'you' ? 'your' : `${by.name}'s`} change here was started.`;
    const what = long && said !== 'empty' ? 'the published text' : 'that';
    const { last } = moved;
    const who = last === undefined ? '' : last.by === 'you' ? 'You' : `${last.by.name.charAt(0).toUpperCase()}${last.by.name.slice(1)}`;
    const when = last === undefined ? '' : html`${who} changed ${what} on <time datetime="${last.at}">${personTime(last.at)}</time>, ${since}`;
    const told = last === undefined ? `${what === 'that' ? 'That' : 'The published text'} changed ${since}` : when;
    if (said === 'empty') return { line: html`Apps now get nothing here. ${told}${ask}` };
    if (field.kind === 'picture') return { line: html`${told}${ask} Apps get this now:<br>${said}` };
    if (long) return { line: html`${told}${ask}`, more: closed() };
    return { line: html`Apps now get ${said}${stop} ${told}${ask}` };
  }
  if (said === 'empty') return { line: html`${off ? 'Last published empty.' : 'Apps still get nothing here.'} ${changed}` };
  if (field.kind === 'picture') return { line: html`${changed} ${off ? 'Last published as this:' : 'Apps still get this:'}<br>${said}` };
  if (long) return { line: html`${off ? '' : 'Apps still get the published text. '}${changed}`, more: closed() };
  return { line: html`${off ? 'Last published as' : 'Apps still get'} ${said}${stop} ${changed}` };
}

// What a field says as it's saved: a picture, a reference by name, a choice by its label, `empty` for nothing (as the
// earlier saves show it).
function savedText(store: Store, pickers: EntryForm['pickers'], field: FieldDef, data: Data): string | Html {
  if (field.kind === 'picture') {
    const picture = pictureIn(data, field.key);
    return picture ? pictureShown(store, picture) : 'empty';
  }
  const text = textIn(data, field.key);
  if (text.trim() === '') return 'empty';
  return pickers.get(field.key)?.options.find((option) => option.id === text)?.name ?? shownAs(field, text);
}

// The save both of us started from (#213): the newest kept one whose box has the mark the form was opened on. Undefined once
// it's no longer kept.
function startOf(store: Store, type: TypeRecord, entry: Entry, key: string, mark: string | undefined): string | undefined {
  if (mark === undefined) return undefined;
  for (const save of store.listSaves(type.key, entry.id)) {
    const text = valuesOf(type, { ...entry, data: save.data, version: save.version }).get(key) ?? '';
    if (markOf(text) === mark) return text;
  }
  return undefined;
}

// The two answers under a clashed box: yours (the box, above) and theirs, as saved. Neither is picked until somebody picks.
// Long text is read in a box above the answers, the answer says "the text above" (clause 3).
function clashPicks(store: Store, pickers: EntryForm['pickers'], field: FieldDef, i: number, clashed: Clashed, saved: Entry | undefined, off: boolean, changes?: Html): Html {
  const id = `field-${i}`;
  const theirs = saved ? savedText(store, pickers, field, saved.data) : 'empty';
  // Formatted text is sent as marks, like the box above, and box.ts makes both formatted: what's copied from it keeps its links.
  const rich = field.kind === 'rich_text' && theirs !== 'empty';
  const long = rich || (typeof theirs === 'string' && (theirs.length > 80 || theirs.includes('\n')));
  const picture = field.kind === 'picture';
  // Each answer's words sit in one span, so the radio stays beside them (a flex label would split a picture into columns).
  const { apps } = clashed;
  const yours = apps ? "The waiting one, what's in the box" : picture ? 'Yours' : "Yours, what's in the box";
  const published = off ? 'What was last published' : 'What apps get';
  const whose = apps ? published : 'Theirs';
  const theirsWords = long
    ? `${whose}: the text above`
    : picture && typeof theirs !== 'string'
      ? html`${whose}<br>${theirs}`
      : html`${whose}: ${theirs}`;
  const label = apps ? published : "Theirs, as it's saved";
  const both = `To keep both, copy what you need into your box above, then pick ${apps ? 'the waiting one' : 'Yours'}.`;
  return html`${changes ?? ''}<fieldset class="picks"><legend>Which ${field.label} should be ${apps ? 'kept' : 'saved'}?</legend>
<input type="hidden" name="t_${field.key}" value="${clashed.shown}">${apps ? html`<input type="hidden" name="a_${field.key}" value="1">` : ''}
${
  rich
    ? html`<div class="rich compared"><label for="${id}-theirs">${label}</label><br><textarea id="${id}-theirs" readonly rows="6" cols="60">\n${theirs}</textarea></div><p>${both}</p>`
    : long
    ? html`<p><label for="${id}-theirs">${label}</label><br><textarea id="${id}-theirs" readonly rows="6" cols="60">\n${theirs}</textarea><br>${both}</p>`
    : ''
}
<p><label><input type="radio" name="pick_${field.key}" value="yours"${clashed.pick === 'yours' ? html` checked` : ''}> <span>${yours}</span></label><br>
<label><input type="radio" name="pick_${field.key}" value="theirs"${clashed.pick === 'theirs' ? html` checked` : ''}> <span>${theirsWords}</span></label></p>
</fieldset>`;
}

// The alert at the top of the clash screen: each field still to answer is named, and links to its box.
function clashAlert(type: TypeRecord, clash: ClashShown): Html {
  const fields = visibleFieldsOf(type);
  const open = [...clash.fields].flatMap(([key, { pick }]) => {
    if (pick !== undefined) return [];
    const i = fields.findIndex((field) => field.key === key);
    return i < 0 ? [] : [html`<a href="#field-${i}">${fields[i]!.label}</a>`];
  });
  const by = clash.by;
  const who = by === undefined || by === 'you' ? 'in another window' : `by ${by.name}`;
  const single = open.length === 1;
  // Steps, Meal and Photo: a comma between, and "and" before the last one.
  const names = open.map((name, i) => html`${i === 0 ? '' : i === open.length - 1 ? ' and ' : ', '}${name}`);
  return html`<div role="alert" tabindex="-1" autofocus>
<p>Not saved. While you had this open, ${names} ${single ? 'was' : 'were'} changed ${who}, and you changed ${single ? 'it' : 'them'} too. ${
    single ? 'Pick which one to save.' : 'Pick one for each.'
  }</p>
</div>`;
}

// Why an entry can't be deleted: every entry in the way, by name and linked. For a removed field, a link to remove its
// values, ahead of the names so that the way out isn't behind 50 other links.
function pointedBox(groups: readonly PointingGroup[], owner: boolean): Html {
  return html`<div role="alert" tabindex="-1" autofocus>
${groups.map((group) => {
  const names = html`${group.lead} ${group.entries.map(
    (entry, i) => html`${i > 0 ? ', ' : ''}<a href="/admin/types/${group.type}/entries/${entry.id}">${entry.name}</a>`,
  )}${group.more > 0 ? `, and ${group.more} more` : ''}.`;
  return group.removed
    ? html`<p>${group.says}</p>
<p>${owner ? html`<a href="/admin/types/${group.type}/fields/${group.field}/purge">Remove its values</a>` : 'Only an owner can remove its values.'}</p>
<p>${names}</p>`
    : html`<p>${group.says} ${names}</p>`;
})}
</div>`;
}

export function entryDeletePage(
  type: TypeRecord,
  entry: Entry,
  version: number,
  // What to ask about, or why nothing was deleted.
  state:
    | { name: string; contents: readonly [string, string | Html][]; waiting?: boolean; neverOut?: boolean; timed?: Timed }
    | { stale: true }
    | { pointed: readonly PointingGroup[]; moveLink?: string },
): Html {
  const stale = 'stale' in state;
  const pointed = 'pointed' in state ? state.pointed : undefined;
  const moveLink = 'pointed' in state ? state.moveLink : undefined;
  return layout(
    'Delete this entry?',
    ({ owner }) => html`<h1>Delete this entry?</h1>
${
  stale
    ? html`<div role="alert" tabindex="-1" autofocus>
<p>Someone saved this entry after you opened this page, so nothing was deleted.</p>
<p><a href="/admin/types/${type.key}/entries/${entry.id}" target="_blank" rel="noopener">Open the entry as it is now (opens in a new tab)</a>, then decide again there.</p>
</div>`
    : ''
}
${pointed ? pointedBox(pointed, owner) : ''}
${moveLink ? html`<p><a href="${moveLink}">Move them to another ${type.label}</a></p>` : ''}
${
  // A stale page has no button, and nor has a refused one: sending it again could only be refused. Neither says
  // the entry will be gone, because it won't.
  'name' in state
    ? html`<p>"${state.name}" will be kept for ${DAYS_KEPT} days under Deleted entries, then deleted for good.</p>
${state.waiting ? html`<p>Changes that aren't published are deleted with it, and come back if it does.</p>` : ''}
${state.neverOut ? html`<p>It was never published. Brought back, it still isn't.</p>` : ''}
${timedLost(state.timed)}
<dl class="sheet">${state.contents.map(([label, text]) => html`<dt>${label}</dt><dd>${text}</dd>`)}</dl>
<form method="post" action="/admin/types/${type.key}/entries/${entry.id}/delete">
<input type="hidden" name="${state.neverOut ? 'w' : 'version'}" value="${version}">
<p><button>Delete entry</button></p>
</form>`
    : ''
}
<p><a href="/admin/types/${type.key}/entries/${entry.id}">${stale || pointed ? 'Back to the entry' : 'Cancel, keep it'}</a></p>`,
    true,
  );
}

// `deleted` is its id, if it can still be brought back.
export function entryGonePage(typeKey: string, deleted?: string): Html {
  return layout(
    'Not found',
    html`<h1>This entry isn't there any more</h1>
${
  deleted === undefined
    ? html`<p>It may have been deleted. <a href="/admin/types/${typeKey}/entries">Back to the entries</a>.</p>`
    : html`<p>This entry was deleted. <a href="${deletedList(typeKey)}/${deleted}">Look at it, or bring it back</a>.</p>
<p><a href="/admin/types/${typeKey}/entries">Back to the entries</a></p>`
}`,
    true,
  );
}

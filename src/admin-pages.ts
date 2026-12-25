// The admin's pages. Every one is server-rendered through the html helper, so nothing typed by a person
// reaches the page unescaped. Works without JavaScript: only the box for formatted text
// has any (box.ts), and there's a plain one under it.

import { ICONS, MARK } from './admin-icons.ts';
import { SETTINGS, settingsFolded, settingsFor, type FieldSettings, type SettingName } from './field-settings.ts';
import { html, LatePage, type Html } from './html.ts';
import { personTime } from './person-time.ts';
import { who as savedBy } from './admin-deleted.ts';
import type { FieldDef, Opens, Token, TypeRecord, Writer } from './store.ts';
import { timedRow, type RowTime } from './timed-words.ts';
import type { LoadedType } from './type-file.ts';
import type { FieldPart } from './types.ts';
import { FIELD_KINDS } from './validate.ts';
import { VERSION } from './version.ts';
import { COPIES_KEPT, type CopyNotes } from './copies.ts';
import { MONTHS } from './person-time.ts';

// One row of the type form: an existing field (visible or removed) or a new one.
export type FieldRow = {
  // The key the field has now. Absent for a new field.
  from?: string;
  key: string;
  label: string;
  kind: string;
  required: boolean;
  // What's ticked and typed in the boxes of field-settings.ts.
  settings?: FieldSettings;
  // Removed earlier: shown as a field to bring back, not one to keep.
  hidden: boolean;
  // Removed, and its values removed too.
  purged?: boolean;
  // Keep (a visible field) or bring back (a removed one). New fields are always listed.
  checked: boolean;
  // Only for a choice field: its choices, saved ones first, then the typed ones.
  choices?: ChoiceRow[];
  // Only for a reference field: the key of the type it points at. Absent until one is picked.
  target?: string;
};

// A type a reference can point at, as the Points at list shows it.
type Target = { key: string; label: string };

// One choice of a choice field. A saved one has `from`, the key it has now; a typed one has none yet.
export type ChoiceRow = {
  from?: string;
  key: string;
  label: string;
  // Taken off the list earlier: shown as a choice to bring back.
  hidden: boolean;
  // Keep (a visible choice) or bring back (a removed one). Typed choices are always listed.
  checked: boolean;
};

export type TypeDraft = {
  // The type being edited. Absent for a new type.
  current?: TypeRecord;
  typeKey: string;
  label: string;
  // The version the form was opened at. Sent back unchanged.
  version: number;
  rows: FieldRow[];
  // Whether changes can be saved without publishing. Only an existing type's page has the box.
  publishing?: boolean;
  // The preview page's address as typed (#248). Only an existing type's page has the box.
  previewAddress?: string;
  // Keys of removed fields that entries still have values for.
  filled?: ReadonlySet<string>;
};

export type Notice = {
  message: string;
  // Entries that stop the change, linked from the message by name. At most NOTICE_ENTRIES are given; the rest are
  // counted in `moreEntries`.
  entries?: { id: string; name: string }[];
  moreEntries?: number;
  // A "No two the same" tick refused over values several entries hold (#219): each value with its entries, by name,
  // each a link. `moreEntries` counts the rest of a value's; `moreGroups` the values past the first ones given.
  groups?: { value: string; entries: { id: string; name: string }[]; moreEntries: number }[];
  moreGroups?: number;
  // The type changed since the form was opened, so this form can't be saved as it is.
  stale?: boolean;
  // Publishing can't be turned off yet, so there's a way to the entries with something waiting.
  waiting?: boolean;
  // The boxes the refusal is about. `row` is an index into the draft's rows; absent, the part is the type's own.
  fields?: BoxPointer[];
};

// A box a refusal is about. For a choice: `choice` is its place in the field's list as sent, `choiceKey` a removed one,
// and `keyBox` says the key box rather than the name.
export type BoxPointer = { part: FieldPart; row?: number; choice?: number; choiceKey?: string; keyBox?: boolean };

// A link from the refusal to a box on the page, and the words it has.
type BoxLink = { box: string; text: string };

const PART_NAMES: Record<FieldPart, string> = {
  label: 'Label',
  preview: 'Preview page address',
  key: 'Key',
  kind: 'Kind',
  required: 'Required',
  keep: 'Keep or bring back',
  choices: 'Choices',
  target: 'Points at',
  ...(Object.fromEntries(SETTINGS.map(({ name, box }) => [name, box.part])) as Record<SettingName, string>),
};

// Hides the box of a setting that the picked kind can't have. Made from the list, like the box: `name` and the kinds are ours.
const KIND_RULES = html`${SETTINGS.map((setting) =>
  setting.kinds === 'every'
    ? ''
    : html`fieldset:has(> p > select.kind):not(:has(> p > select.kind > option:is(${setting.kinds.only.map((kind, i) => html`${i === 0 ? '' : ', '}[value=${kind}]`)}):checked)) .set-${setting.name} { display: none }
`,
)}`;

// The one place a stylesheet is written. It's a constant, so it's marked as already-safe markup.
// Colours are named once, at the top: a rule below never writes one of its own, or dark mode misses it.
const CSS = html`
:root { color-scheme: light dark; --ground: #f5f4ef; --surface: #fff; --ink: #1c2324; --muted: #556062; --line: #d8dcd7; --edge: #737e80; --accent: #0d5c63; --on-accent: #fff; --danger: #a40000; --ok: #1c6b1c; --water: #0d5c63; --on-water: #fff; }
@media (prefers-color-scheme: dark) {
:root { --ground: #121718; --surface: #1b2223; --ink: #e7ecea; --muted: #a6b1b1; --line: #333e3f; --edge: #758486; --accent: #7fcfcf; --on-accent: #062628; --danger: #ff8f85; --ok: #85d18f; --water: #0f3438; --on-water: #e7ecea; }
}
body { overflow-wrap: anywhere; font-family: system-ui, sans-serif; line-height: 1.5; margin: 0; background: var(--ground); color: var(--ink); }
header { position: relative; background: var(--water); color: var(--on-water); --behind: var(--water); }
/* The net: a scalloped edge under the water. */
header::after { content: ""; position: absolute; top: 100%; left: 0; right: 0; height: 7px; background: radial-gradient(circle at 50% 0, var(--water) 6px, transparent 7px) 0 0 / 16px 7px repeat-x; pointer-events: none; }
header > div, main, footer { box-sizing: border-box; max-width: 42rem; margin: 0 auto; padding: 0.5rem 1rem; }
header > div { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 0 1.5rem; }
header p { margin: 0.25rem 0; }
header a { color: var(--on-water); }
header p a { display: inline-flex; align-items: center; gap: 0.4rem; min-height: 2.75rem; font: 700 1.3rem/1 ui-serif, Georgia, serif; text-decoration: none; }
header nav a { display: inline-flex; align-items: center; gap: 0.35rem; min-height: 2.75rem; text-decoration: none; }
header nav a:hover { text-decoration: underline; }
header nav a[aria-current] { font-weight: 700; text-decoration: underline; text-decoration-thickness: 3px; }
header button { gap: 0.35rem; background: transparent; border-color: color-mix(in srgb, var(--on-water) 60%, transparent); color: var(--on-water); font-weight: 400; }
header :focus-visible { outline-color: var(--on-water); }
.icon { width: 1.15em; height: 1.15em; flex: none; }
/* On a phone the words and Log out need the one line. */
@media (max-width: 30rem) { header nav ul { gap: 0 1.1rem; } header nav .icon { display: none; } }
main { padding-top: 1rem; padding-bottom: 3rem; }
footer { color: var(--muted); font-size: 0.9rem; }
h1, h2, .rows b { font-family: ui-serif, Georgia, serif; }
h1 { font-size: 1.75rem; line-height: 1.25; margin: 0.5rem 0 1rem; }
h2 { font-size: 1.25rem; margin: 2rem 0 0.5rem; }
a { color: var(--accent); text-underline-offset: 0.2em; }
fieldset { margin: 1rem 0; min-width: 0; padding: 0.25rem 1rem; background: var(--surface); border: 1px solid var(--line); border-radius: 8px; }
legend { font-weight: 700; padding: 0 0.5rem; background: var(--surface); border: 1px solid var(--line); border-radius: 6px; }
nav ul { display: flex; flex-wrap: wrap; align-items: center; gap: 0 1.5rem; margin: 0; padding: 0; list-style: none; }
nav form { margin: 0; }
input, select, textarea, button { font: inherit; }
/* Long text grows with what is in it, so nobody writes through a slot (#177). Where field-sizing is unknown it is rows. */
textarea[name^=f_] { field-sizing: content; min-height: 8lh; }
input[type=checkbox], input[type=radio] { accent-color: var(--accent); }
input[type=text], input:not([type]), input[type=password], input[type=file], select, textarea { box-sizing: border-box; width: 100%; min-height: 2.75rem; padding: 0.4rem 0.6rem; background: var(--surface); color: var(--ink); border: 1px solid var(--edge); border-radius: 6px; }
::placeholder { color: var(--muted); }
[aria-invalid=true] { outline: 2px solid var(--danger); }
button, .button { display: inline-flex; align-items: center; gap: 0.35rem; box-sizing: border-box; min-height: 2.75rem; padding: 0.25rem 1rem; border: 2px solid var(--accent); border-radius: 6px; background: var(--surface); color: var(--accent); font-weight: 600; text-decoration: none; cursor: pointer; }
button.main, .button.main { background: var(--accent); color: var(--on-accent); }
:focus-visible { outline: 3px solid var(--accent); outline-offset: 2px; }
dt { color: var(--muted); }
dd { margin: 0 0 0.75rem; white-space: pre-wrap; }
img.shot { max-width: 100%; max-height: 12rem; width: auto; height: auto; }
.actions { display: flex; flex-wrap: wrap; align-items: center; gap: 0.5rem 1.5rem; }
.quiet { color: var(--muted); }
/* The fields of a type with a way to move each, see admin-order.ts. */
.order { padding-left: 2rem; }
.order li { padding: 0.5rem 0; border-top: 1px solid var(--edge); }
.order li::marker { color: var(--muted); }
.order li > div:last-child { display: grid; grid-template-columns: minmax(0, 1fr) 4rem 5.75rem; align-items: center; gap: 0.5rem; overflow-wrap: anywhere; }
.order button { justify-content: center; padding: 0.25rem 0; }
.order [name=down] { grid-column: 3; }
.find { display: flex; flex-wrap: wrap; gap: 0.25rem 0.5rem; margin: 1.5rem 0 1rem; }
.find label { flex-basis: 100%; font-weight: 600; }
.find input { flex: 1; width: auto; min-width: 0; }
/* The same with what a list can be narrowed by, see admin-narrow.ts. */
.narrow { margin: 1.5rem 0 1rem; }
.narrow label, .narrow summary { font-weight: 600; }
.narrow details { margin: 1rem 0; }
.narrow summary { padding: 0.6rem 0; cursor: pointer; }
#days, .narrow span[id$=-found] { color: var(--muted); font-size: 0.9rem; }
#days { margin-bottom: 0.25rem; }
.on { display: flex; flex-wrap: wrap; gap: 0.5rem; margin: 1rem 0; padding: 0; list-style: none; }
.on a { display: inline-flex; align-items: center; gap: 0.4rem; box-sizing: border-box; min-height: 2.75rem; padding: 0.25rem 1rem; border: 1px solid var(--accent); border-radius: 1.4rem; text-decoration: none; }
/* It has the keyboard only so that it's read out. There's nothing to press, and a ring makes it look like a second box. */
#found:focus-visible { outline: none; }
.formatted { margin: 0.5rem 0; padding: 0.5rem 0.75rem; border: 1px solid var(--line); border-radius: 6px; }
figure { margin: 1rem 0; }
/* The box for formatted text, see box.ts. A browser writes the size and colour of a heading into words that come out of one,
   and none of that is saved: so it doesn't show either. */
.rich { margin: 1em 0; }
.rich [hidden] { display: none !important; }
.box { box-sizing: border-box; min-height: 8lh; padding: 0.4rem 0.6rem; background: var(--surface); border: 1px solid var(--edge); border-radius: 6px; white-space: pre-wrap; }
.box > :first-child { margin-top: 0; }
.box > :last-child { margin-bottom: 0; }
.box * { color: inherit !important; background: none !important; font-family: inherit !important; }
.box :is(span, b, strong, i, em, font, a) { font-size: inherit !important; line-height: inherit !important; }
.box a { color: var(--accent) !important; }
.box figure { margin: 0.75rem 0; padding: 0.5rem; border: 1px dashed var(--edge); border-radius: 6px; }
.box figure.picked { outline: 3px solid var(--accent); outline-offset: 1px; border-color: transparent; }
.box figure.picked::selection, .box figure.picked *::selection { background: transparent; color: inherit; }
.box figure img { display: block; max-width: 100%; max-height: 12rem; width: auto; height: auto; }
.box figcaption { min-height: 2.25lh; padding: 0.4rem 0.6rem; border: 1px solid var(--edge); border-radius: 6px; }
.box figcaption:is(:empty, :has(> br:only-child))::before { content: "Caption, shown under the picture"; color: var(--muted); }
.box figure p { margin: 0.4rem 0 0; font-size: 0.95em; }
.box figure input { font-weight: 400; }
.box blockquote, .formatted blockquote { margin: 1rem 0; padding-left: 0.75rem; border-left: 4px solid var(--edge); }
.box blockquote + blockquote { margin-top: -1rem; padding-top: 1rem; }
.compared .box a::after { content: " (" attr(href) ")"; }
.tools { position: sticky; top: 0; z-index: 1; padding: 0.5rem 0; background: var(--surface); }
.tools [role=toolbar] { display: flex; flex-wrap: wrap; gap: 0.25rem; }
.tools button { min-height: 2.25rem; padding: 0 0.4rem; border: 1px solid var(--edge); color: var(--ink); font-weight: 400; }
.tools button[aria-pressed=true], .tools button[aria-expanded=true] { background: var(--ink); color: var(--surface); text-decoration: underline; }
.tools button[aria-disabled=true] { color: var(--muted); border-style: dashed; cursor: default; }
.tools .address { display: flex; flex-wrap: wrap; align-items: center; gap: 0.25rem 0.5rem; margin-top: 0.25rem; }
.tools .address input { flex: 1; width: auto; min-width: 10rem; min-height: 2.25rem; }
.tools .address [role=alert] { flex-basis: 100%; border: 0; padding: 0; margin: 0; color: var(--danger); }
.rich .pasted { margin: 0; padding: 0; border: 0; }
.rich .pasted:not(:empty) { margin-top: 0.25rem; }
.rich .picture-wrong { display: block; margin: 0; padding: 0; border: 0; color: var(--danger); }
.rich .picture-wrong:not(:empty) { margin-top: 0.25rem; }
.rich .picture-adding { display: block; margin: 0; padding: 0; border: 0; color: var(--muted); }
.rich .picture-adding:not(:empty) { margin-top: 0.25rem; }
.rich .originals { color: var(--muted); font-size: 0.9rem; }
.sheet .rich span[id$=-error] { display: block; }
.rich span[id$=-marks] { color: var(--muted); font-size: 0.9rem; }
/* A date box, and the month that calendar.ts puts under it. */
.dated { margin: 1em 0; }
.dated .opener { margin-top: 0.35rem; }
.dated .picked { display: block; color: var(--muted); font-size: 0.9rem; }
.calendar { max-width: 19.25rem; margin-top: 0.5rem; }
.calendar .month { display: flex; align-items: center; justify-content: space-between; }
.calendar .month button { justify-content: center; min-width: 2.75rem; padding: 0; }
.calendar table { width: 100%; margin-top: 0.25rem; table-layout: fixed; border-spacing: 0; }
.calendar th { padding: 0.25rem 0; color: var(--muted); font-size: 0.9rem; font-weight: 400; }
.calendar td { padding: 0; }
.calendar td[data-day] { box-sizing: border-box; height: 2.75rem; border: 2px solid transparent; border-radius: 6px; text-align: center; cursor: pointer; }
/* Above its neighbours, or the next day paints over the ring. */
.calendar td:focus-visible { position: relative; }
.calendar td[aria-current=date] { border-color: var(--edge); font-weight: 700; text-decoration: underline; }
.calendar td[aria-selected=true] { background: var(--accent); border-color: var(--accent); color: var(--on-accent); font-weight: 700; }
/* The box a name is typed in, see names.ts. */
.named { margin: 1em 0; }
.named a { display: inline-block; margin-top: 0.35rem; }
.names [hidden], [data-plain][hidden] { display: none !important; }
.names ul { list-style: none; margin: 0.35rem 0 0; padding: 0; border: 1px solid var(--line); border-radius: 6px; }
.names li + li { border-top: 1px solid var(--line); }
.names li button { width: 100%; text-align: left; border: 0; color: var(--ink); font-weight: 400; }
.names li button:focus-visible { outline-offset: -3px; }
.names .said { margin: 0.25rem 0 0; padding: 0; border: 0; background: none; color: var(--muted); font-size: 0.9rem; }
.names .chosen { display: flex; flex-wrap: wrap; align-items: center; gap: 0.5rem; }
.names .chosen > span { min-width: 0; }
.names .keep { margin: 0.5rem 0 0; }
/* A white sheet for what a person fills in or reads through. */
.sheet { margin: 1rem 0; padding: 0.25rem 1rem; background: var(--surface); border: 1px solid var(--line); border-radius: 8px; }
dl.sheet { padding-top: 0.75rem; }
.sheet label { display: inline-block; margin-bottom: 0.25rem; font-weight: 600; }
:is(.sheet, .narrow) .picks label { font-weight: 400; }
:is(.sheet, .narrow) .picks label:has(> input[type=radio]) { display: flex; align-items: baseline; gap: 0.25rem; }
:is(.sheet, .narrow) .picks label[for] { font-weight: 600; }
:is(.sheet, .narrow) .picks span.find { margin: 0; }
.changes h3 { margin: 1rem 0 0.5rem; font-size: 1rem; }
.changes ul { list-style: none; margin: 0.5rem 0; padding: 0; }
.changes > ul > li { margin: 0.75rem 0; padding-left: 0.75rem; border-left: 4px solid var(--edge); }
.changes > ul > li > * { margin-block: 0.25rem; }
.changes li ul, .changes li ol { list-style: revert; margin: 0.25rem 0; padding-left: 1.5rem; }
.changes li blockquote { margin-inline: 0; padding-left: 0.75rem; font-style: italic; }
.changes .where { color: var(--muted); font-size: 0.9rem; }
.sheet label span { color: var(--muted); font-weight: 400; }
.sheet span[id$=-format], .sheet span[id$=-empty] { color: var(--muted); font-size: 0.9rem; }
#preview-about { display: inline-block; margin-top: 0.25rem; color: var(--muted); font-size: 0.9rem; }
.sheet span[id$=-error], .sheet span[id$=-kept] { display: inline-block; margin-top: 0.25rem; }
.sheet span[id$=-error] { color: var(--danger); }
.sheet select ~ a { display: inline-block; margin-top: 0.35rem; }
.sheet p:has(> button) { display: flex; flex-wrap: wrap; gap: 0.5rem; }
.rows { list-style: none; margin: 1rem 0; padding: 0; background: var(--surface); border: 1px solid var(--line); border-radius: 8px; }
.rows li { position: relative; padding: 0.75rem 1rem; border-top: 1px solid var(--line); }
.rows li:first-child { border-top: 0; }
/* Only a row that opens something lights up. */
.rows li:has(> a):hover { background: color-mix(in srgb, var(--accent) 8%, transparent); }
/* Not flex: NVDA reads each flex item as a line of its own, so a row took two presses to get past. */
.rows a { display: block; text-decoration: none; }
/* A phone's tap target is 44px tall. Padding makes it, not the line, so the words stay one item for NVDA. */
.rows a.new { position: relative; display: inline-block; margin-top: 0.25rem; padding: 0.6rem 0; min-height: 44px; box-sizing: border-box; }
.rows a.new .icon { margin-right: 0.35rem; vertical-align: -0.2em; }
.types li > a.new:last-child { margin-left: auto; }
.types li > .fields { flex-basis: 100%; }
.rows li > a:first-child::after { content: ""; position: absolute; inset: 0; }
.rows li > a:first-child:focus-visible { outline: none; }
.rows li > a:first-child:focus-visible::after { outline: 3px solid var(--accent); outline-offset: -3px; border-radius: 7px; }
.rows b { margin-right: 1rem; font-size: 1.1rem; }
.rows .when { display: inline-block; }
.rows .when, .rows p { color: var(--muted); font-size: 0.9rem; }
.rows p { margin: 0.15rem 0 0; }
.rows form { margin: 0.5rem 0 0; }
.types li { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 0 1.5rem; }
.types li > a:first-child { font-size: 1.1rem; font-weight: 700; }
.types li > a + a { position: relative; padding: 0.25rem 0; text-decoration: underline; }
.sheet h2 { margin-top: 0.75rem; }
.field { margin: 0.5rem 0; background: var(--surface); border: 1px solid var(--line); border-radius: 8px; }
.field > summary { padding: 0.75rem 1rem; cursor: pointer; }
.field > summary b { margin-right: 0.75rem; font-size: 1.1rem; }
.field > fieldset { margin: 0; border: 0; border-top: 1px solid var(--line); border-radius: 0 0 7px 7px; }
.field:has(> fieldset > p > input:is([name^=keep_], [name^=back_]):checked) > summary .if-unticked { display: none }
.field:not(:has(> fieldset > p > input:is([name^=keep_], [name^=back_]):checked)) > summary .if-ticked { display: none }
.more { margin: 1rem 0; }
.hush { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
fieldset:has(> p > select.kind):not(:has(> p > select.kind > option[value=choice]:checked)) > .choices { display: none }
fieldset:has(> p > select.kind):not(:has(> p > select.kind > option[value=reference]:checked)) > .points-at { display: none }
${KIND_RULES}fieldset:has(> p > input[name^=back_]:not(:checked)) > :is(.choices, .points-at) { display: none }
[role=alert], [role=status], .missed { border: 2px solid var(--danger); border-left-width: 6px; border-radius: 6px; background: var(--surface); padding: 0.25rem 1rem; margin: 1rem 0; }
[role=status] { border-color: var(--ok); }
/* Words kept from before aren't good news: the offer is neutral, not green. */
#kept-offer { border-color: var(--line); }
/* A new token's secret: one click takes all of it. */
[role=status] p > code { user-select: all; font-size: 1.1rem; }
[role=status] details { margin: 1rem 0 0.75rem; }
[tabindex]:focus { outline-offset: 2px; }
`;

const KIND_NAMES: Record<string, string> = {
  text: 'Text',
  long_text: 'Long text',
  rich_text: 'Formatted text',
  number: 'Number',
  yes_no: 'Yes/no',
  date: 'Date',
  date_time: 'Date and time',
  choice: 'Choice',
  reference: 'Reference',
  picture: 'Picture',
};

// What a page only knows when it's sent, see sendHtml: the nightly copies, and whose login it is. `who` is a person's name,
// 'server password', or absent as long as there are no people to tell apart.
// `owner` is whether to show what only an owner can do.
// `here` is the route the page answers, absent when there's none.
export type Late = { copies: CopyNotes; who?: { person: string } | 'server password'; owner: boolean; here?: string };

export function layout(title: string, body: Html | ((late: Late) => Html), signedIn: boolean): Html {
  const write = (late: Late) => html`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title} · sallimmang admin</title>
<link rel="icon" href="/admin/icon.svg" type="image/svg+xml">
<style>${CSS}</style>
</head>
<body>
<header>
<div>
<p><a href="/admin">${MARK}sallimmang</a></p>
${signedIn ? nav(late) : ''}
</div>
</header>
<main>
${signedIn ? copyFailed(late.copies) : ''}
${typeof body === 'function' ? body(late) : body}
</main>
${signedIn ? footer(late.copies) : ''}
</body>
</html>`;
  return new LatePage<Late>(write, { copies: { on: false }, owner: false });
}

// Only for somebody who's logged in: a stranger doesn't need to know which version this is.
function footer(copies: CopyNotes): Html {
  return html`<footer>
<p>${copyLine(copies)}</p>
<p>sallimmang ${VERSION}. Something wrong or missing? <a href="https://github.com/geumul/sallimmang/issues" rel="noreferrer">Tell us on GitHub</a>, where anyone can read it.</p>
</footer>`;
}

function copyLine({ on, last, unread, failed, stuck }: CopyNotes): string {
  if (!on) return 'No copies are being made.';
  if (last) return `Last copy: ${dayAndTime(last)}.`;
  if (unread) return 'No copy found.';
  return failed || stuck ? "There's no copy yet." : 'The first copy is being made.';
}

function copyFailed({ last, unread, failed, stuck }: CopyNotes): Html {
  if (!failed && !stuck) return html``;
  return html`<div role="alert">
${stuck
    ? html`<p>Copying your data has been stuck since ${dayAndTime(stuck.since)}. Check the disk that ${stuck.folder} is on, it may have stopped answering. Copying goes on by itself once it answers. If the disk is fine and this stays, stop sallimmang and start it again.</p>`
    : html`<p>Copying your data failed, ${dayAndTime(failed!.at)}. ${failed!.why} It's tried again every hour.</p>`}
${unread ? '' : html`<p>${last ? `The last good copy is from ${dayAndTime(last)}.` : "There's no good copy yet."}</p>`}
</div>`;
}

// For the pages that take something out for good.
export function inCopiesToo({ on, failed, stuck }: CopyNotes, it = 'it'): Html {
  if (failed || stuck) return html`<p>The copies made before now still have ${it}. They're only thrown away once new ones work.</p>`;
  return on ? html`<p>The copies made before now still have ${it}, for up to ${COPIES_KEPT} days more.</p>` : html``;
}

// On the server's clock, like the hour they set for it.
function dayAndTime(at: Date): string {
  const two = (n: number) => String(n).padStart(2, '0');
  const time = `${two(at.getHours())}:${two(at.getMinutes())}`;
  const now = new Date();
  const daysAgo = (n: number) => new Date(now.getFullYear(), now.getMonth(), now.getDate() - n).toDateString();
  if (at.toDateString() === daysAgo(0)) return `today ${time}`;
  if (at.toDateString() === daysAgo(1)) return `yesterday ${time}`;
  return `${at.getDate()} ${MONTHS[at.getMonth()]} ${at.getFullYear()}, ${time}`;
}

// Setup is what an owner goes to on purpose: the types, their form and fields, loading and saving them, and who gets in (#240).
// `here` is the route, so a type's own pages are `/admin/types/:key` and what's under it, except its entries, names and CSV.
export function inSetup(here: string): boolean {
  return (
    /^\/admin\/(setup|new-type|load-types|type-file|tokens|people)(\/|$)/.test(here) ||
    (/^\/admin\/types\/:key(\/|$)/.test(here) && !/^\/admin\/types\/:key\/(entries|names|export)/.test(here))
  );
}

function nav({ who, owner, here }: Late): Html {
  // Which of the places somebody is in. The page itself, or something under it: a screen reader says which.
  const link = (to: string, name: string, icon: Html, inside: boolean): Html => {
    const current = here === to ? html` aria-current="page"` : inside ? html` aria-current="true"` : '';
    return html`<li><a href="${to}"${current}>${icon}${name}</a></li>`;
  };
  const setup = here !== undefined && inSetup(here);
  return html`<nav aria-label="Admin">
<ul role="list">
${link('/admin', 'Writing', ICONS.writing, here !== undefined && !setup)}
${owner ? link('/admin/setup', 'Setup', ICONS.setup, setup) : ''}
${who === undefined ? '' : who === 'server password' ? html`<li><span class="hush">Logged in with: </span>Server password</li>` : html`<li><span class="hush">Logged in as </span>${who.person}</li>`}
<li>
<form method="post" action="/admin/logout"><button>${ICONS.out}Log out</button></form>
</li>
</ul>
</nav>`;
}

// A change that isn't published, for the Writing page: its entry by what it's called, its type, and who changed it last and when.
// `off`: it's unpublished (#295).
export type WritingNote = { id: string; name: string; type: TypeRecord; at: string; by: Writer | null; off?: boolean; timed?: RowTime };

// What was set to go out and didn't (#225), of every type, with nobody there when it happened: the first few, and how many in all.
// `stuck` is how many should be out by now and are still tried.
export type Undone = { refused: readonly { id: string; name: string; type: TypeRecord }[]; total: number; stuck: number };

function undoneLines({ refused, total, stuck }: Undone): Html {
  const link = ({ id, type }: { id: string; type: TypeRecord }, words: string) => html`<a href="/admin/types/${type.key}/entries/${id}">${words}</a>`;
  return html`${
    total === 0
      ? ''
      : total === 1
        ? html`<p>${link(refused[0]!, '1 entry')} didn't go out.</p>`
        : html`<p>${total} entries didn't go out.</p>
<ul>${refused.map((one) => html`<li>${link(one, one.name)} (${one.type.label})</li>`)}${total > refused.length ? html`<li>and ${total - refused.length} more</li>` : ''}</ul>`
  }${stuck === 0 ? '' : html`<p>${stuck === 1 ? '1 entry is' : `${stuck} entries are`} late going out.</p>`}`;
}

const goesLine = (timed: RowTime | undefined): Html | '' => {
  const goes = timedRow(timed);
  return goes ? html`<p>${goes}.</p>` : '';
};

// Writing is everyone's home (#240): a New button for each kind, then the kinds to open. An owner sets them up under Setup.
// The box that finds words in every kind is `find`. With more than four kinds there are no buttons up here: each row has its own New.
export function writingPage(
  types: TypeRecord[],
  notes: { passwordSet?: boolean } = {},
  find: Html | '' = '',
  waiting: readonly WritingNote[] = [],
  counts: ReadonlyMap<string, number> = new Map(),
  saved: readonly WritingNote[] = [],
  savedHeading = 'You saved last',
  undone: Undone = { refused: [], total: 0, stuck: 0 },
): Html {
  return layout(
    'Writing',
    ({ owner, who }) => html`<h1>Writing</h1>
${notes.passwordSet ? status('Your password is set.') : ''}
${owner && who === undefined ? html`<p>Everyone who edits shares this password. Give each of them their own under <a href="/admin/people">People</a>.</p>` : ''}
${
  types.length === 0
    ? owner
      ? html`<div class="sheet"><p>Nothing to write yet. A type is a kind of thing you keep, like a recipe or a person. You say what gets written down about each one, then start writing.</p>
<p class="actions"><a href="/admin/setup" class="button main">Go to setup</a></p></div>`
      : html`<p>Nothing to write yet. An owner sets it up.</p>`
    : html`${undoneLines(undone)}${types.length <= 4 ? html`<p class="actions">${types.map((type) => html`<a href="/admin/types/${type.key}/entries/new" class="button">${ICONS.plus}New ${type.label}</a>`)}</p>` : ''}
${find}
${waiting.length === 0 ? '' : html`<h2>Not published yet</h2>
<ul class="rows" role="list">${waiting.map(
        (one) => html`<li><a href="/admin/types/${one.type.key}/entries/${one.id}"><b>${one.name}</b><span class="hush">, </span><span class="when">${one.type.label}${one.off ? ', unpublished' : ''}, changed <time datetime="${one.at}">${personTime(one.at)}</time>${one.by === null ? '' : ` ${savedBy(one.by)}`}</span></a>${goesLine(one.timed)}</li>`,
      )}</ul>`}
${saved.length === 0 ? '' : html`<h2>${savedHeading}</h2>
<ul class="rows" role="list">${saved.map(
        (one) => html`<li><a href="/admin/types/${one.type.key}/entries/${one.id}"><b>${one.name}</b><span class="hush">, </span><span class="when">${one.type.label}${one.off ? ', unpublished' : ''}, saved <time datetime="${one.at}">${personTime(one.at)}</time>${one.by === null ? '' : ` ${savedBy(one.by)}`}</span></a>${goesLine(one.timed)}</li>`,
      )}</ul>`}
<h2>Everything</h2>
<ul class="rows types" role="list">${types.map(
        (type) => html`<li><a href="/admin/types/${type.key}/entries">${type.label}</a><span class="when"> ${counts.get(type.key) ?? 0}</span>${types.length > 4 ? html` <a class="new" href="/admin/types/${type.key}/entries/new">${ICONS.plus}New<span class="hush"> ${type.label}</span></a>` : ''}</li>`,
      )}</ul>`
}`,
    true,
  );
}

// Setup is the owner's (#240): what's kept, making and loading types, and who gets in. Nothing here is for an editor.
export function setupPage(types: TypeRecord[], notes: { loaded?: boolean } = {}): Html {
  return layout(
    'Setup',
    ({ who }) => html`<h1>Setup</h1>
${notes.loaded ? status('Loaded.') : ''}
${who === undefined ? html`<p>Everyone who edits shares this password. Give each of them their own under <a href="/admin/people">People</a>.</p>` : ''}
<h2>What you keep</h2>
<p class="actions"><a href="/admin/new-type" class="button main">Make a type</a> <a href="/admin/load-types">Load types from a file</a></p>
${
  types.length === 0
    ? html`<p>No types yet. A type is a kind of thing you keep, like a recipe or a person. You say what gets written down about each one, then add them.</p>`
    : html`<ul class="rows types" role="list">${types.map((type) => {
        const visible = type.fields.filter((field) => !field.hidden);
        const more = visible.length > 3 ? ` and ${visible.length - 3} more` : '';
        return html`<li><a href="/admin/types/${type.key}">${type.label}</a>${
          visible.length === 0
            ? html`<p class="fields">No fields yet</p>`
            : html`<p class="fields">Fields: ${visible.slice(0, 3).map((field) => field.label).join(', ')}${more}</p>`
        }</li>`;
      })}</ul>
<p><a href="/admin/type-file">Save all types to a file</a>, to load them into another sallimmang. Entries aren't in it.</p>`
}
<h2>Who gets in</h2>
<ul class="rows" role="list">
<li><a href="/admin/people"><b>People</b> <span class="quiet">Everyone who logs in</span></a></li>
<li><a href="/admin/tokens"><b>Tokens</b> <span class="quiet">For apps and scripts</span></a></li>
</ul>`,
    true,
  );
}

// The form for a new type (draft.current absent) or for changing one.
export function typeFormPage(draft: TypeDraft, targets: readonly Target[], failure?: Notice, notes: { saved?: boolean; purged?: boolean; formatted?: string } = {}): Html {
  const current = draft.current;
  const title = current ? current.label : 'New type';
  const action = current ? `/admin/types/${current.key}` : '/admin/types';
  const frozen = current?.hasEntries === true;
  const links = failure ? linksOf(draft, failure) : [];
  const flagged = new Set(links.map((link) => link.box));
  // A frozen type shows its stored key and kind, not whatever was typed into a form that was opened earlier.
  const existing = draft.rows
    .filter((row) => row.from !== undefined)
    .map((row) => {
      const stored = frozen ? current?.fields.find((field) => field.key === row.from) : undefined;
      return stored ? { ...row, key: stored.key, kind: stored.kind, target: stored.target } : row;
    });
  const added = draft.rows.filter((row) => row.from === undefined);
  // A saved field is folded to one line. It opens for a refusal about it. A refusal that points at no box, or a form
  // too old to save, opens them all: what was typed has to be findable.
  const pointed = failure?.fields ?? [];
  const all = failure !== undefined && (failure.stale === true || pointed.length === 0);
  const refused = new Set(pointed.map((pointer) => (pointer.row === undefined ? undefined : draft.rows[pointer.row]?.from)));
  const opened = (row: FieldRow) => all || refused.has(row.from);
  // Blank new fields after whatever was typed in: five when making a type, so a usual one takes one go, two when changing one.
  const blanks: FieldRow[] = Array.from({ length: current ? 2 : 5 }, () => ({
    key: '',
    label: '',
    kind: 'text',
    required: false,
    hidden: false,
    checked: true,
  }));
  return layout(
    title,
    html`<h1>${title}</h1>
${current ? html`<p><a href="/admin/types/${current.key}/entries">Entries of this type</a></p>` : ''}
${notes.saved ? status('Saved.') : ''}
${notes.purged ? status('Values removed.') : ''}
${notes.formatted === undefined ? '' : status(`"${notes.formatted}" is formatted text now.`)}
${notice(failure, current?.key, links)}
<form method="post" action="${action}">
${current ? html`<input type="hidden" name="version" value="${draft.version}">` : ''}
<p><label for="type_label">Name</label><br><input id="type_label" name="type_label" type="text" value="${draft.label}" required${flag(flagged, 'type_label')}></p>
${typeKeyBox(draft, frozen, flagged)}
<h2>Fields</h2>
${current && current.fields.filter((field) => !field.hidden).length > 1 ? html`<p><a href="/admin/types/${current.key}/order">Change the order of fields</a></p>` : ''}
${existing.map((row) => foldedField(row, targets, opened(row), fieldRow(row, targets, frozen, flagged, draft)))}
${[...added, ...blanks].map((row, i) => newFieldRow(i, row, targets, frozen, flagged))}
${
  current
    ? html`<p><input type="checkbox" id="publishing" name="publishing" aria-describedby="publishing-about" ${draft.publishing ? html`checked` : ''}> <label for="publishing">Let people save without publishing</label><br><span id="publishing-about">Scripts and pasted rows still publish at once.</span></p>`
    : ''
}
${
  current
    ? html`<p><label for="preview_address">Preview page address</label><br><input id="preview_address" name="preview_address" type="text" inputmode="url" value="${draft.previewAddress ?? ''}" aria-describedby="preview-about"${flag(flagged, 'preview_address')}><br><span id="preview-about">The address of your page that shows what isn't published yet, with {id} where the entry's id goes, like https://preview.example.com/preview?id={id}. Anyone who can open the page sees what isn't published, so have it ask for a login. If you use a secret instead, change it when somebody leaves.</span></p>`
    : ''
}
<p><button class="main">${current ? 'Save changes' : 'Make type'}</button></p>
</form>
${
  current
    ? html`<p><a href="/admin/type-file?type=${current.key}">Save this type to a file</a>, to load it into another sallimmang. Entries aren't in it.</p>
<p><a href="/admin/setup">Back to Setup</a></p>`
    : ''
}`,
    true,
  );
}

function typeKeyBox(draft: TypeDraft, frozen: boolean, flagged: ReadonlySet<string>): Html {
  if (frozen && draft.current) return fixedKey(draft.current.key);
  return keyBox('type_key', draft.typeKey, 'name', 'type', flagged);
}

// A key is for programs, so it's a closed line until somebody wants it, and open when a refusal is about it.
function keyBox(box: string, value: string, from: 'name' | 'label', what: 'type' | 'field', flagged: ReadonlySet<string>, open = false): Html {
  return html`<details${open || flagged.has(box) ? html` open` : ''}>
<summary>Key: ${value === '' ? `made from the ${from}` : html`<code>${value}</code>`}</summary>
<p><label for="${box}">Key</label><br><input id="${box}" name="${box}" type="text" value="${value}"${flag(flagged, box)}>
<br><span>Programs use the key to ask for this ${what}. Leave it empty to make it from the ${from}. It can't change once the type has its first entry.</span></p>
</details>`;
}

function fixedKey(key: string): Html {
  return html`<details>
<summary>Key: <code>${key}</code></summary>
<p>Programs use the key, so it's fixed once the type has entries.</p>
</details>`;
}

function fieldRow(row: FieldRow, targets: readonly Target[], frozen: boolean, flagged: ReadonlySet<string>, draft: TypeDraft): Html {
  const slot = row.from ?? '';
  const from = row.from ?? '';
  const name = (part: string) => `${part}_${from}`;
  const legend = row.label.trim() === '' ? row.key : row.label;
  const check = row.checked ? html`checked` : '';
  const filled = draft.filled?.has(from) ?? false;
  const emptied = row.purged && !filled;
  // The line it folds to says the name already, so the group's own name is for screen readers only.
  return html`<fieldset>
<legend class="hush">${legend}</legend>
${
  row.hidden
    ? html`<p>Removed. ${emptied ? 'Its' : 'Its values are kept, and its'} key stays taken.</p>
<p><input type="checkbox" id="${name('back')}" name="${name('back')}" ${check}${flag(flagged, name('back'))}> <label for="${name('back')}">${
        emptied ? 'Bring it back. It comes back empty, because its values were removed.' : 'Bring this field back'
      }</label></p>
${filled ? html`<p><a href="/admin/types/${draft.current?.key ?? ''}/fields/${from}/purge">Remove its values</a></p>` : ''}`
    : html`<p><input type="checkbox" id="${name('keep')}" name="${name('keep')}" ${check}${flag(flagged, name('keep'))}> <label for="${name('keep')}">Keep this field. Untick it to remove the field; its values are kept.</label></p>`
}
${fieldInputs(row, targets, frozen, name, flagged, slot, row.hidden ? undefined : `/admin/types/${draft.current?.key ?? ''}/fields/${from}/format`)}
</fieldset>`;
}

// A native <details>, so it opens with no JavaScript. The line says what the boxes inside say now, not what was saved:
// a folded field must not hide that it's about to be removed. The tick can change after the page is drawn (by hand, or
// put back by Back), so the line carries both endings and CSS shows the one that's true.
function foldedField(row: FieldRow, targets: readonly Target[], open: boolean, inside: Html): Html {
  const target = targets.find((type) => type.key === row.target);
  const kind = row.kind === 'reference' && target ? `Reference to ${targetName(target, targets)}` : (KIND_NAMES[row.kind] ?? row.kind);
  const ticked = row.hidden ? ', coming back when you save' : `${row.required ? ', required' : ''}${settingsFolded(row.settings ?? {})}`;
  const unticked = row.hidden ? ', removed' : ', will be removed when you save';
  return html`<details class="field"${open ? html` open` : ''}>
<summary><b>${row.label.trim() === '' ? row.key : row.label}</b> <span class="quiet">${kind}<span class="if-ticked">${ticked}</span><span class="if-unticked">${unticked}</span></span></summary>
${inside}
</details>`;
}

function newFieldRow(n: number, row: FieldRow, targets: readonly Target[], frozen: boolean, flagged: ReadonlySet<string>): Html {
  const legend = row.label.trim() === '' ? 'New field' : row.label;
  return html`<fieldset>
<legend>${legend}</legend>
${fieldInputs(row, targets, frozen, (part) => `new_${part}_${n}`, flagged, `new-${n}`)}
</fieldset>`;
}

// `slot` names the field's choices in the form: its key, or new-<n> for a new one.
function fieldInputs(row: FieldRow, targets: readonly Target[], frozen: boolean, name: (part: string) => string, flagged: ReadonlySet<string>, slot: string, format?: string): Html {
  const isNew = row.from === undefined;
  // A new field with only a key typed looks like an empty Text field while its key box is folded away.
  const onlyKey = isNew && row.key.trim() !== '' && row.label.trim() === '';
  const key = frozen && !isNew ? fixedKey(row.key) : keyBox(name('key'), row.key, 'label', 'field', flagged, onlyKey);
  const kindBox =
    frozen && !isNew
      ? html`<p>Kind: ${KIND_NAMES[row.kind] ?? row.kind}. Fixed, because the type already has entries.</p>${row.kind === 'long_text' && format !== undefined ? html`
<p><a href="${format}">Turn into formatted text</a></p>` : ''}`
      : html`<p><label for="${name('kind')}">Kind</label><br><select class="kind" id="${name('kind')}" name="${name('kind')}"${flag(flagged, name('kind'))}>${FIELD_KINDS.filter(
          // With no type to point at, as when the first one is being made, Reference would lead nowhere.
          (kind) => kind !== 'reference' || row.kind === kind || targets.length > 0,
        ).map((kind) => html`<option value="${kind}"${kind === row.kind ? html` selected` : ''}>${KIND_NAMES[kind]}</option>`)}</select></p>`;
  return html`<p><label for="${name('label')}">Label</label><br><input id="${name('label')}" name="${name('label')}" type="text" value="${row.label}"${flag(flagged, name('label'))}></p>
${key}
${kindBox}
${frozen && !isNew ? fixedTarget(row, targets) : targetBox(row, targets, name('target'), flagged)}
<p><input type="checkbox" id="${name('required')}" name="${name('required')}" ${row.required ? html`checked` : ''}${flag(flagged, name('required'))}> <label for="${name('required')}">Required: every entry needs a value here</label></p>
${settingBoxes(row, frozen && !isNew, name, flagged)}
${frozen && !isNew && row.kind !== 'choice' ? '' : choicesBlock(slot, row, frozen && !isNew, flagged)}`;
}

// A box for each setting. Of the ones only some kinds can have, a kind that's still open gets them all, and the CSS rules
// from KIND_RULES show the ones that go with what Kind says. Behind one line, or five blank fields go on for ever, and open when
// there's something in it.
function settingBoxes(row: FieldRow, frozen: boolean, name: (part: string) => string, flagged: ReadonlySet<string>): Html {
  const open = SETTINGS.some((setting) => row.settings?.[setting.name] || flagged.has(name(setting.name)));
  const boxes = (frozen ? settingsFor(row.kind) : SETTINGS).map((setting) => {
    const box = name(setting.name);
    const { label, about } = setting.box;
    const more = about === undefined ? '' : html`<br><span id="${box}-about">${about}</span>`;
    const tied = about === undefined ? '' : html` aria-describedby="${box}-about"`;
    const value = row.settings?.[setting.name];
    return html`<div class="set-${setting.name}"><p>${
      setting.takes === 'tick'
        ? html`<input type="checkbox" id="${box}" name="${box}"${value === true ? html` checked` : ''}${tied}${flag(flagged, box)}> <label for="${box}">${label}</label>${more}`
        : html`<label for="${box}">${label}</label>${more}<br><textarea id="${box}" name="${box}" rows="3"${tied}${flag(flagged, box)}>${typeof value === 'string' ? value : ''}</textarea>`
    }</p></div>`;
  });
  return html`<details class="more"${open ? html` open` : ''}>
<summary>More settings</summary>
${boxes}
</details>`;
}

// What a reference field points at, under its kind. Hidden by the CSS rule above unless Kind says Reference.
function targetBox(row: FieldRow, targets: readonly Target[], box: string, flagged: ReadonlySet<string>): Html {
  if (targets.length === 0) return html``;
  // No blank once a type is picked: a box sent empty leaves the old target in place, and the page would say Saved.
  const blank = targets.some((type) => type.key === row.target) ? '' : html`<option value="">Pick a type</option>`;
  return html`<div class="points-at">
<p><label for="${box}">Points at</label><br><select id="${box}" name="${box}"${flag(flagged, box)}>${blank}${targets.map(
    (type) => html`<option value="${type.key}"${type.key === row.target ? html` selected` : ''}>${targetName(type, targets)}</option>`,
  )}</select></p>
</div>`;
}

// Once the type has entries, what an existing reference points at can't change, like its kind.
function fixedTarget(row: FieldRow, targets: readonly Target[]): Html {
  if (row.kind !== 'reference') return html``;
  const type = targets.find((candidate) => candidate.key === row.target);
  return html`<p>Points at: ${type ? targetName(type, targets) : (row.target ?? '')}. Fixed, because the type already has entries.</p>`;
}

// Two types may share a name. Only then is the key said too.
function targetName(type: Target, targets: readonly Target[]): string {
  return targets.some((other) => other.key !== type.key && other.label === type.label) ? `${type.label} (${type.key})` : type.label;
}

// The choices of a choice field, under its kind. The CSS rule above hides the block unless Kind says Choice, so a browser
// without :has shows every block: cluttered, and it still works.
function choicesBlock(slot: string, row: FieldRow, frozen: boolean, flagged: ReadonlySet<string>): Html {
  const choices = row.choices ?? [];
  const saved = choices.filter((choice) => choice.from !== undefined);
  const typed = choices.filter((choice) => choice.from === undefined);
  const isNew = row.from === undefined;
  // Each visible choice is numbered in the list, so screen reader users can tell the boxes apart: Choice 1, Choice 2.
  const numbers = new Map(choices.filter((choice) => !choice.hidden).map((choice, i) => [choice, i + 1]));
  return html`<div class="choices" id="choices-${slot}">
${isNew ? '' : html`<p>${frozen ? 'Keys are fixed, because the type already has entries.' : 'Unticking Keep removes a choice. Keys can be changed until the type gets its first entry.'}</p>`}
${saved.map((choice) => savedChoice(row.from ?? '', choice, numbers.get(choice), frozen, flagged))}
${typed.map((choice, j) => typedChoice(slot, choice, j, numbers.get(choice), flagged))}
<p><label for="choice-lines-${slot}">${isNew ? 'Choices, one per line' : 'New choices, one per line'}</label><br><textarea id="choice-lines-${slot}" name="choice-lines-${slot}" rows="4"></textarea></p>
</div>`;
}

// A choice the field already has. A removed one is a line to bring back; a visible one has a name, a key and Keep.
function savedChoice(field: string, choice: ChoiceRow, number: number | undefined, frozen: boolean, flagged: ReadonlySet<string>): Html {
  const id = choice.from ?? '';
  // A name cleared on the page still has a key to say which choice it is.
  const name = choice.label.trim() || id;
  const labelBox = `choice-label-${field}-${id}`;
  const keyBox = `choice-key-${field}-${id}`;
  if (choice.hidden) {
    const back = `choice-back-${field}-${id}`;
    return html`<p>Removed: ${choice.label}.</p>
<p><input type="checkbox" id="${back}" name="${back}"${choice.checked ? html` checked` : ''}${flag(flagged, back)}> <label for="${back}">Bring back ${choice.label}</label></p>`;
  }
  const keep = `choice-keep-${field}-${id}`;
  return html`<p><label for="${labelBox}">Choice${number === undefined ? '' : ` ${number}`}</label><br><input id="${labelBox}" name="${labelBox}" type="text" value="${choice.label}"${flag(flagged, labelBox)}></p>
${
  frozen
    ? html`<p>Key: <code>${id}</code>. Fixed, because the type already has entries.</p>`
    : html`<p><label for="${keyBox}">Key of ${name}</label><br><input id="${keyBox}" name="${keyBox}" type="text" value="${choice.key}"${flag(flagged, keyBox)}></p>`
}
<p><input type="checkbox" id="${keep}" name="${keep}"${choice.checked ? html` checked` : ''}${flag(flagged, keep)}> <label for="${keep}">Keep ${name}</label></p>`;
}

// A choice typed in, from the lines box or a refusal that turned the line into a row. Its key may be left empty.
function typedChoice(slot: string, choice: ChoiceRow, j: number, number: number | undefined, flagged: ReadonlySet<string>): Html {
  const labelBox = `choice-addlabel-${slot}-${j}`;
  const keyBox = `choice-addkey-${slot}-${j}`;
  return html`<p><label for="${labelBox}">Choice${number === undefined ? '' : ` ${number}`}</label><br><input id="${labelBox}" name="${labelBox}" type="text" value="${choice.label}"${flag(flagged, labelBox)}></p>
<p><label for="${keyBox}">${choice.label.trim() === '' ? 'Key' : html`Key of ${choice.label}`}</label><br><input id="${keyBox}" name="${keyBox}" type="text" value="${choice.key}"${flag(flagged, keyBox)}></p>`;
}

// Asks before a removed field's values are removed. With a refusal there is no button: the page was out of date.
// `deleted` of the `count` are deleted entries that are still kept.
export function purgePage(type: TypeRecord, field: FieldDef, count: number, refusal?: string, deleted = 0): Html {
  const title = `Remove the values of "${field.label}"`;
  const back = `/admin/types/${type.key}`;
  return layout(
    title,
    ({ copies }) => refusal === undefined
      ? html`<h1>${title} from ${count === 1 ? '1 entry' : `${count} entries`}?</h1>
<p>This can't be undone. The field stays removed. Nothing else in the entries changes.</p>
${inCopiesToo(copies)}
${
  deleted === 0
    ? ''
    : html`<p>${deleted === 1 ? '1 of them is a deleted entry' : `${deleted} of them are deleted entries`} that can still be brought back.</p>`
}
<form method="post" action="${back}/fields/${field.key}/purge">
<input type="hidden" name="version" value="${type.version}">
<p><button>Remove its values</button></p>
</form>
<p><a href="${back}">Cancel, keep them</a></p>`
      : html`<h1>${title}</h1>
<div role="alert" tabindex="-1" autofocus>
<p>${refusal}</p>
<p><a href="${back}">Open the type as it is now</a>, then decide again there.</p>
</div>`,
    true,
  );
}

// Asks before long text is turned into formatted text (Yusra's page, #212). With a refusal there is no button: the page was
// out of date.
export function formatPage(
  type: TypeRecord,
  field: FieldDef,
  found?: { filled: number; tags: Pick<Notice, 'entries' | 'moreEntries'>; spaces: number },
  refusal?: string,
): Html {
  const name = field.label;
  const title = `Turn "${name}" into formatted text`;
  const back = `/admin/types/${type.key}`;
  if (!found) {
    return layout(
      title,
      html`<h1>${title}</h1>
<div role="alert" tabindex="-1" autofocus>
<p>${refusal}</p>
<p><a href="${back}">Open the type as it is now</a>, then decide again there.</p>
</div>`,
      true,
    );
  }
  const { filled, tags, spaces } = found;
  const tagged = (tags.entries?.length ?? 0) + (tags.moreEntries ?? 0);
  return layout(
    title,
    ({ copies }) => html`<h1>${title}?</h1>
<p>${filled === 0 ? `No entry has anything in ${name}.` : `${filled === 1 ? '1 entry has' : `${filled} entries have`} something in ${name}.`}</p>
${
  tagged === 0
    ? ''
    : entriesLinked(
        tags,
        type.key,
        html`${tagged === 1 ? '1 of them has' : `${tagged} of them have`} HTML in it, like <code>&lt;p&gt;</code> or <code>&lt;a&gt;</code>. It will show as words, tags and all (each opens in a new tab):`,
        true,
      )
}
${spaces === 0 ? '' : html`<p>${spaces === 1 ? '1 has' : `${spaces} have`} spaces at the start of a line, or more than one empty line in a row. Those go. The words stay.</p>`}
<p>Does a website or a script read or write ${name}? Change it first. It should show <code>html.${field.key}</code>. <code>data.${field.key}</code> gets marks in it, like <code>**</code> round bold words and <code>\\</code> before a real <code>*</code>. A script that writes ${name} has to write marks too, or a <code>*</code> in its words is read as one.</p>
${filled < MANY ? '' : html`<p>With this many entries it can take up to a minute, and nobody can use sallimmang until it's done. Pick a quiet moment.</p>`}
${inCopiesToo(copies, 'it as long text')}
<p>This can't be turned back.</p>
<form method="post" action="${back}/fields/${field.key}/format">
<input type="hidden" name="version" value="${type.version}">
<p><button>Turn ${name} into formatted text</button></p>
</form>
<p><a href="${back}">Cancel, keep it as long text</a></p>`,
    true,
  );
}

// From here on, turning them is long enough to be noticed: 60,000 long articles with an earlier save each took 8 seconds.
const MANY = 5000;

// Picking a file of types. The next page says what it would do; nothing is loaded from here.
export function loadTypesPage(message?: string): Html {
  return layout(
    'Load types from a file',
    html`<h1>Load types from a file</h1>
${notice(message === undefined ? undefined : { message })}
<p>Pick a file that was saved from a sallimmang. You'll see what it changes here before anything happens.</p>
<form method="post" action="/admin/load-types" enctype="multipart/form-data">
<div class="sheet"><p><label for="file">File</label><br><input id="file" name="file" type="file" accept=".json,application/json" required></p></div>
<p><button class="main">See what it changes</button></p>
</form>
<p><a href="/admin/setup">Back to Setup</a></p>`,
    true,
  );
}

// What a file would do, before it does it. The file and what was seen go along in the form.
export type TypePreview = { key: string; label: string; what: LoadedType['what']; changes: Notice[] };

export function loadTypesPreviewPage(file: string, seen: string, types: TypePreview[], stale = false): Html {
  const nothing = types.every((type) => type.what === 'same');
  return layout(
    'Load these types?',
    html`<h1>${nothing ? 'Nothing to load' : 'Load these types?'}</h1>
${
  stale
    ? notice({ message: 'A type here changed after you opened this page, so nothing was loaded. Below is what the file changes now. Read it again, then load.' })
    : ''
}
<p>${nothing ? 'Everything in this file is already the same here.' : 'Nothing has changed yet. This is what the file does here:'}</p>
${types.map(
  (type) => html`<div class="sheet">
<h2>${type.label} (<code>${type.key}</code>)</h2>
<p>${type.what === 'new' ? 'A new type.' : type.what === 'changed' ? 'This type is here already, and changes:' : 'Already the same here.'}</p>
${type.changes.length === 0 ? '' : html`<ul>${type.changes.map((change) => html`<li>${change.message}${entriesLinked(change, type.key, 'These, as they are now (each opens in a new tab):', true)}</li>`)}</ul>`}
</div>`,
)}
${
  nothing
    ? ''
    : html`<form method="post" action="/admin/load-types/yes">
<input type="hidden" name="file" value="${file}">
<input type="hidden" name="seen" value="${seen}">
<p><button class="main">Load</button></p>
</form>`
}
<p><a href="/admin/setup">${nothing ? 'Back to Setup' : 'Cancel, change nothing'}</a></p>`,
    true,
  );
}

// The rules said no to at least one type, so none of them were loaded. Every one that was refused is listed.
export function loadTypesRefusedPage(refused: { typeKey: string; label: string; notice: Notice }[]): Html {
  return layout(
    'Not loaded',
    html`<h1>Not loaded</h1>
<p>Nothing was loaded and nothing changed, because the file asks for something that can't be done here.</p>
${refused.map((type) => html`<h2>${type.label}</h2>${notice(type.notice, type.typeKey)}`)}
<p>Once that's put right, <a href="/admin/load-types">load the file again</a>.</p>
<p><a href="/admin/setup">Back to Setup</a></p>`,
    true,
  );
}

// The attributes that mark a box the refusal is about. The message it points at has the id `refusal`.
function flag(flagged: ReadonlySet<string>, box: string): Html {
  return flagged.has(box) ? html` aria-invalid="true" aria-describedby="refusal"` : html``;
}

// The links from a refusal to the boxes it is about, as the page draws them. A pointer to a box the page doesn't
// draw (a frozen key or kind, shown as text) gets no link: the message says what's wrong, and that's all.
function linksOf(draft: TypeDraft, failure: Notice): BoxLink[] {
  const links: BoxLink[] = [];
  for (const pointer of failure.fields ?? []) {
    const box = boxOf(draft, pointer);
    if (box === undefined) continue;
    const row = pointer.row === undefined ? undefined : draft.rows[pointer.row];
    const who = row === undefined ? undefined : row.label.trim() === '' ? row.key || 'New field' : row.label;
    const text =
      who === undefined
        ? pointer.part === 'label'
          ? 'Type name'
          : pointer.part === 'preview'
            ? 'Preview page address'
            : 'Type key'
        : choiceText(row!, pointer) ?? `${PART_NAMES[pointer.part]} of "${who}"`;
    if (!links.some((link) => link.box === box)) links.push({ box, text });
  }
  return links;
}

// The link text for a refusal about one choice, by name, or undefined when it's about the whole list.
function choiceText(row: FieldRow, pointer: BoxPointer): string | undefined {
  const who = row.label.trim() === '' ? row.key || 'New field' : row.label;
  if (pointer.choiceKey !== undefined) {
    // A choice still on the list is named by its Keep box; one taken off is named by its Bring back line.
    const choice = (row.choices ?? []).find((c) => c.from === pointer.choiceKey);
    if (choice !== undefined && !choice.hidden) return `Choice "${choice.label.trim() || pointer.choiceKey}" of "${who}"`;
    return `A removed choice of "${who}"`;
  }
  const sent = (row.choices ?? []).filter((choice) => choice.from === undefined || choice.checked);
  const choice = pointer.choice === undefined ? undefined : sent[pointer.choice];
  if (choice === undefined) return undefined;
  const name = choice.label.trim() === '' ? choice.key || 'New choice' : choice.label.trim();
  return pointer.keyBox ? `Key of "${name}"` : `Choice "${name}" of "${who}"`;
}

// The box a refusal about a choice points at: its name, its key, or its Keep or Bring back line. A refusal about the
// whole list, or about a choice that has no box of its own, points at the choices block.
function choiceBox(draft: TypeDraft, row: FieldRow, pointer: BoxPointer, newIndex: number): string | undefined {
  const frozen = draft.current?.hasEntries === true;
  const field = row.from;
  const slot = field ?? `new-${newIndex}`;
  const choices = row.choices ?? [];
  if (pointer.choiceKey !== undefined) {
    if (field === undefined) return undefined;
    const choice = choices.find((c) => c.from === pointer.choiceKey);
    // Still on the list: the Keep box is the one to untick. Taken off: the Bring back line.
    return choice !== undefined && !choice.hidden ? `choice-keep-${field}-${pointer.choiceKey}` : `choice-back-${field}-${pointer.choiceKey}`;
  }
  const sent = choices.filter((choice) => choice.from === undefined || choice.checked);
  const choice = pointer.choice === undefined ? undefined : sent[pointer.choice];
  if (choice === undefined) return `choices-${slot}`;
  if (choice.from !== undefined) {
    if (pointer.keyBox) return frozen ? undefined : `choice-key-${field}-${choice.from}`;
    return choice.hidden ? `choice-back-${field}-${choice.from}` : `choice-label-${field}-${choice.from}`;
  }
  const typed = choices.filter((c) => c.from === undefined).indexOf(choice);
  return `choice-${pointer.keyBox ? 'addkey' : 'addlabel'}-${slot}-${typed}`;
}

// The id the page draws for one part of a row, or undefined when it draws no box for it.
function boxOf(draft: TypeDraft, pointer: BoxPointer): string | undefined {
  const frozen = draft.current?.hasEntries === true;
  if (pointer.row === undefined) {
    if (pointer.part === 'label') return 'type_label';
    if (pointer.part === 'key') return frozen ? undefined : 'type_key';
    if (pointer.part === 'preview') return 'preview_address';
    return undefined;
  }
  const row = draft.rows[pointer.row];
  if (row === undefined) return undefined;
  if (pointer.part === 'choices') return choiceBox(draft, row, pointer, draft.rows.slice(0, pointer.row).filter((r) => r.from === undefined).length);
  if (row.from !== undefined) {
    if (pointer.part === 'keep') return `${row.hidden ? 'back' : 'keep'}_${row.from}`;
    if (frozen && (pointer.part === 'key' || pointer.part === 'kind' || pointer.part === 'target')) return undefined;
    return `${pointer.part}_${row.from}`;
  }
  // New rows are numbered among themselves, the way the page draws them.
  if (pointer.part === 'keep') return undefined;
  const n = draft.rows.slice(0, pointer.row).filter((r) => r.from === undefined).length;
  return `new_${pointer.part}_${n}`;
}


export function tokensPage(
  tokens: Token[],
  types: TypeRecord[],
  options: {
    notice?: Notice;
    created?: { name: string; secret: string; types: Opens };
    // A refused form, as it was sent.
    sent?: { name: string; access: string | null; types: readonly string[] };
    deleted?: boolean;
  },
): Html {
  const { sent } = options;
  const labels = new Map(types.map((type) => [type.key, type.label]));
  const named = (opens: Opens): string => typesOpened(opens, labels);
  const publishing = types.some((type) => type.publishing);
  const previewing = publishing && sent?.access === 'preview';
  return layout(
    'Tokens',
    html`<h1>Tokens</h1>
<p>A token is a password for a program. With one it can see the entries of the types you tick, or also change them, without your password.</p>
${options.created ? created(options.created, named(options.created.types)) : ''}
${options.deleted ? status("Token deleted. A program that used it can't get in with it any more.") : ''}
${notice(options.notice)}
<h2>Make a token</h2>
${
  types.length === 0
    ? html`<p>There are no types yet. <a href="/admin/new-type">Make a type</a> first, then a token for it.</p>`
    : html`<form method="post" action="/admin/tokens">
<div class="sheet"><p><label for="token_name">Name</label><br><input id="token_name" name="name" type="text" value="${sent?.name ?? ''}" required></p></div>
<fieldset>
<legend>Access</legend>
<p><input type="radio" id="access_read" name="access" value="read"${sent?.access === 'read+write' || previewing ? '' : html` checked`}> <label for="access_read">Read: see entries</label></p>
<p><input type="radio" id="access_write" name="access" value="read+write"${sent?.access === 'read+write' ? html` checked` : ''}> <label for="access_write">Read and write: see, add, change and delete entries</label></p>
${
  publishing
    ? html`<p><input type="radio" id="access_preview" name="access" value="preview"${previewing ? html` checked` : ''} aria-describedby="access_preview_note"> <label for="access_preview">Preview: see entries with everything saved, published or not</label><br><span class="quiet" id="access_preview_note">One entry at a time, by its id: it can't list yet. Only for a server, never put it in a web page.</span></p>`
    : ''
}
</fieldset>
<fieldset>
<legend>Types</legend>
<p>The program gets the entries of the types you tick, and no others. A type you make later isn't one of them. Ticking a type doesn't tick the ones it points at.</p>
<p>Putting the token in a web page? Only a Read token works there, and it's public: anyone who opens the page can copy it and read everything in the ticked types, not only what the page shows.</p>
${types.map((type) => typeBox(type, labels, sent?.types.includes(type.key) === true))}
</fieldset>
<p><button class="main">Make token</button></p>
</form>`
}
<h2>Existing tokens</h2>
${
  tokens.length === 0
    ? html`<p>No tokens yet.</p>`
    : html`<p>A token's types can't be changed. For other types, make a new token, give it to the program, then delete the old one.</p>
<ul class="rows" role="list">${tokens.map(
        (token) => html`<li>
<b>${token.name}</b> <span class="when">${token.preview ? 'preview' : token.access === 'read' ? 'read only' : 'read and write'}, made <time datetime="${token.created}">${personTime(token.created)}</time>${madeBy(token)}</span>
<p>Types: ${named(token.types)}</p>
<form method="get" action="/admin/tokens/${token.id}/revoke"><button>Delete ${token.name}</button></form>
</li>`,
      )}</ul>`
}`,
    true,
  );
}

// Nothing for a token from before people had names.
function madeBy({ by }: Token): string {
  if (by === null) return '';
  return typeof by === 'object' && 'person' in by ? ` by ${by.name}` : ' with the server password';
}

// Asks before a token goes. `made` says which token was asked about: a new one can get a deleted one's id, and a page
// left open must not delete that one instead.
export function tokenDeletePage(token: Token, types: TypeRecord[]): Html {
  const labels = new Map(types.map((type) => [type.key, type.label]));
  return layout(
    'Delete this token?',
    html`<h1>Delete this token?</h1>
<p>"${token.name}" will be gone for good. A program that uses it stops working. This can't be undone.</p>
<dl class="sheet"><dt>Access</dt><dd>${token.preview ? 'Preview' : token.access === 'read' ? 'Read only' : 'Read and write'}</dd><dt>Types</dt><dd>${typesOpened(token.types, labels)}</dd><dt>Made</dt><dd><time datetime="${token.created}">${personTime(token.created)}</time>${madeBy(token)}</dd></dl>
<form method="post" action="/admin/tokens/${token.id}/revoke">
<input type="hidden" name="made" value="${token.created}">
<p><button>Delete token</button></p>
</form>
<p><a href="/admin/tokens">Cancel, keep it</a></p>`,
    true,
  );
}

function typesOpened(opens: Opens, labels: ReadonlyMap<string, string>): string {
  if (opens === 'every') return 'every type, also ones added later';
  return opens.map((key) => labels.get(key) ?? key).join(', ') || 'none, so it opens nothing';
}

// One type to tick, saying which others it points at: without them the program gets ids it can't look up.
function typeBox(type: TypeRecord, labels: ReadonlyMap<string, string>, ticked: boolean): Html {
  const targets = new Set(
    type.fields.flatMap((field) => (!field.hidden && field.target && field.target !== type.key ? [field.target] : [])),
  );
  const points = targets.size === 0 ? '' : ` (points at ${[...targets].map((key) => labels.get(key) ?? key).join(', ')})`;
  const id = `type_${type.key}`;
  return html`<p><input type="checkbox" id="${id}" name="types" value="${type.key}"${ticked ? html` checked` : ''}> <label for="${id}">${type.label}${points}</label></p>`;
}

function created(token: { name: string; secret: string }, types: string): Html {
  return html`<div role="status" tabindex="-1" autofocus>
<p>Token "${token.name}" is made. It is shown only this once, so copy it now and paste it into the program that will use it.</p>
<p><code>${token.secret}</code></p>
<p>Types: ${types}</p>
</div>`;
}

// An error page for a form that came from another site.
export function refusedOriginPage(): Html {
  return layout(
    'Not saved',
    html`<h1>Not saved</h1>
${notice({ message: 'This form was sent from another site, so nothing was saved. Open the admin from its own address and try again.' })}`,
    false,
  );
}

// A form with a picture box in it, sent after its session ended. Nothing is read from a stranger, so nothing can be
// handed back: the typing and the picked file are on the page before.
export function loggedOutPicturePage(): Html {
  return layout(
    'Not saved yet',
    html`<h1>Not saved yet</h1>
<div role="alert" tabindex="-1" autofocus>
<p>You were logged out, so nothing was saved or changed. Don't close this tab: what you typed and picked is on the page before this one.</p>
<ol>
<li><a href="/admin/login" target="_blank" rel="noopener">Log in (opens in a new tab)</a>.</li>
<li>Come back here and press your browser's Back button.</li>
<li>If you picked a picture, check it's still there. Then save.</li>
</ol>
</div>`,
    false,
  );
}

export function picturesTooBigPage(signedIn: boolean): Html {
  return layout(
    'Not saved',
    html`<h1>Not saved</h1>
${notice({ message: 'What you picked is more than 60 MB, so nothing was saved. Press Back and pick smaller pictures.' })}`,
    signedIn,
  );
}

// A form that was sent after its session ended. What was sent goes back into the page, so logging in in another tab and
// pressing the button is enough. Only a form from this site gets here, so nobody else can fill this page in.
export function loggedOutPage(action: string, sent: string): Html {
  return layout(
    'Not saved yet',
    html`<h1>Not saved yet</h1>
<div role="alert" tabindex="-1" autofocus>
<p>You were logged out, so nothing was saved or changed. What you sent is kept in this page, so don't close it.</p>
<p><a href="/admin/login" target="_blank" rel="noopener">Log in (opens in a new tab)</a>, then come back here and press Send again.</p>
</div>
${sendAgain(action, sent)}`,
    false,
  );
}

// The whole form goes back as one box. One box per box sent would let a stranger's megabyte make a page twenty times
// its size. base64url keeps it the same bytes through the page and back.
function sendAgain(action: string, sent: string): Html {
  return html`<form method="post" action="${action}">
<input type="hidden" name="again" value="${Buffer.from(sent).toString('base64url')}">
<p><button class="main">Send again</button></p>
</form>`;
}

// Something failed that isn't the person's doing, a full disk for one. `again` is the form they sent, if it was one.
// `back` is for a form with a picture box, which can't be kept in the page.
export function brokenPage(signedIn: boolean, again?: { action: string; sent: string }, back = false): Html {
  return layout(
    'Something went wrong',
    html`<h1>Something went wrong</h1>
<div role="alert" tabindex="-1" autofocus>
${
  back
    ? html`<p>Something went wrong on the server, so nothing was saved or changed. Don't close this tab: what you typed and picked is on the page before this one.</p>
<p>Tell whoever runs sallimmang. Once they've fixed it, press your browser's Back button and save again.</p>`
    : again
    ? html`<p>Something went wrong on the server, so nothing was saved or changed. What you sent is kept in this page, so don't close it.</p>
<p>Tell whoever runs sallimmang. Once they've fixed it, press Send again.</p>`
    : html`<p>Something went wrong on the server, so this page can't be shown. Tell whoever runs sallimmang. Once they've fixed it, load this page again.</p>`
}
</div>
${again ? sendAgain(again.action, again.sent) : ''}`,
    signedIn,
  );
}

export function tooBigPage(signedIn: boolean): Html {
  return layout(
    'Not saved',
    html`<h1>Not saved</h1>
${notice({ message: "That's too much text for one save, so nothing was saved. It can be 1 MB at most, all the boxes together. Go back in your browser, make it shorter, and save again." })}`,
    signedIn,
  );
}

export function pasteTooBigPage(signedIn: boolean): Html {
  return layout(
    'Not added',
    html`<h1>Not added</h1>
${notice({ message: "Nothing was added. That's too much for one paste, so copy fewer rows at a time." })}`,
    signedIn,
  );
}

// A download that can't be written: nothing is downloaded, and the reason is said in words.
// Where a refused download can go next: the entry with no name, or else the entries of the type pointed at, and back to
// the type it came from.
export function exportRefusedPage(problem: string, from: TypeRecord, target: TypeRecord, blank?: string): Html {
  return layout(
    'Not downloaded',
    html`<h1>Not downloaded</h1><p>${problem}</p>
<p>${
      blank === undefined
        ? html`<a href="/admin/types/${target.key}/entries">${target.label} entries</a>`
        : html`<a href="/admin/types/${target.key}/entries/${blank}">Open that ${target.label} entry</a>`
    }</p>
<p><a href="/admin/types/${from.key}/entries">Back to ${from.label} entries</a></p>`,
    true,
  );
}

// For an editor, at a page of an owner's.
export function ownersOnlyPage(): Html {
  return layout(
    'Only an owner can do this',
    html`<h1>Only an owner can do this</h1>
<p>Nothing was changed. <a href="/admin">Back to Writing</a></p>`,
    true,
  );
}

export function notFoundPage(): Html {
  return layout('Not found', html`<h1>Not found</h1><p>There is no such page here. Check the address.</p>`, false);
}

export const NOTICE_ENTRIES = 20;

function notice(n: Notice | undefined, typeKey?: string, links: BoxLink[] = [], focus = true): Html {
  if (n === undefined) return html``;
  // A stale form stays stale: reloading a refused POST sends it again. So the way out is a link to the type as it is
  // now, in a new tab: what was typed stays in this one, and the new tab says so for people using a screen reader.
  // Any other refusal can be put right in the form it came back in.
  const reload =
    !n.stale || typeKey === undefined
      ? ''
      : html`<p><a href="/admin/types/${typeKey}" target="_blank" rel="noopener">Open the type as it is now (opens in a new tab)</a>, then make the change again there.</p>`;
  return html`<div role="alert"${focus ? html` tabindex="-1" autofocus` : ''}>
<p${links.length > 0 ? html` id="refusal"` : html``}>${n.message}</p>
${links.length === 0 ? '' : html`<p>Go to:</p><ul>${links.map((link) => html`<li><a href="#${link.box}">${link.text}</a></li>`)}</ul>`}
${reload}
${entriesLinked(n, typeKey, 'These entries are in the way (each opens in a new tab):', true)}
${groupsLinked(n, typeKey)}
${n.waiting && typeKey !== undefined ? html`<p><a href="/admin/types/${typeKey}/entries?waiting=1" target="_blank" rel="noopener">Show them (opens in a new tab)</a></p>` : ''}
</div>`;
}

// The entries a message is about, by name, with the rest counted. In a new tab where leaving the page would lose it.
function entriesLinked(n: Pick<Notice, 'entries' | 'moreEntries'>, typeKey: string | undefined, intro: string | Html, newTab: boolean): Html {
  const named = n.entries ?? [];
  const more = n.moreEntries ?? 0;
  if (named.length === 0) return html``;
  const target = newTab ? html` target="_blank" rel="noopener"` : '';
  return html`<p>${intro}</p><ul>${named.map(
    (entry) => html`<li><a href="/admin/types/${typeKey ?? ''}/entries/${entry.id}"${target}>${entry.name}</a></li>`,
  )}</ul>
${
  more === 0
    ? ''
    : html`<p>and ${more} more. <a href="/admin/types/${typeKey ?? ''}/entries"${target}>See all the entries of this type</a>${newTab ? ' (opens in a new tab)' : ''}.</p>`
}`;
}

// A value that several entries hold, with each entry by name (#219), one line a value.
function groupsLinked(n: Pick<Notice, 'groups' | 'moreGroups'>, typeKey: string | undefined): Html {
  const groups = n.groups ?? [];
  if (groups.length === 0) return html``;
  const more = n.moreGroups ?? 0;
  return html`<p>Held by more than one entry (each opens in a new tab):</p><ul>${groups.map(
    (group) =>
      html`<li>"${group.value}"<ul>${group.entries.map(
        (entry) =>
          html`<li><a href="/admin/types/${typeKey ?? ''}/entries/${entry.id}" target="_blank" rel="noopener">${entry.name}</a></li>`,
      )}${group.moreEntries === 0 ? '' : html`<li>and ${group.moreEntries} more</li>`}</ul></li>`,
  )}</ul>${more === 0 ? '' : html`<p>and ${more} more ${more === 1 ? 'value' : 'values'}.</p>`}`;
}

// The keyboard starts on it: a page that loads with a status in it is not announced, a focused one is read (#36).
export function status(message: string | Html): Html {
  return html`<div role="status" tabindex="-1" autofocus><p>${message}</p></div>`;
}

// The admin's entry pages: a list per type, a form to add or change one, and a page that asks before a delete.
// They go through the same entry code as the API (see entries.ts), so the forms get the same refusals.
//
// Each field is a box named f_<key>. A box that isn't on the form isn't sent, so the validator keeps what is
// stored for it, and a field the person never saw is never cleared by saving.

import { html, type Html } from './html.ts';
import { layout, status } from './admin-pages.ts';
import type { Data, Entry, FieldDef, TypeRecord } from './store.ts';
import type { FieldError } from './validate.ts';

// The most entries a list shows. The rest are counted, and reached through the API.
export const LIST_SHOWN = 20;

export type EntryFailure = {
  message: string;
  fields: FieldError[];
  // The entry changed since the form was opened. The form stays as it is, and the saved values are shown.
  stale?: boolean;
  current?: Entry;
};

export type EntryForm = {
  type: TypeRecord;
  // The entry being changed. Absent for a new one.
  entry?: Entry;
  // What each visible field shows, as text: what was typed, or what is stored.
  values: Map<string, string>;
  // The version the form was opened at. Sent back unchanged.
  version: number;
  failure?: EntryFailure;
  saved?: boolean;
};

export function visibleFieldsOf(type: TypeRecord): FieldDef[] {
  return type.fields.filter((field) => !field.hidden);
}

// The form as a person opens it: each visible field as it is stored.
export function valuesOf(type: TypeRecord, entry: Entry): Map<string, string> {
  return new Map(
    visibleFieldsOf(type).map((field) => [field.key, textOf(entry.data[field.key])]),
  );
}

export function blankValues(type: TypeRecord): Map<string, string> {
  return new Map(visibleFieldsOf(type).map((field) => [field.key, '']));
}

function textOf(value: unknown): string {
  if (value === null || value === undefined) return '';
  return typeof value === 'string' ? value : String(value);
}

// The form as it was sent: text per field, and the data for the validator. A number box is turned into a number
// here if it reads as one; anything else is passed on as text and the validator says what's wrong with it.
export function readEntryForm(type: TypeRecord, sent: URLSearchParams): { values: Map<string, string>; data: Data } {
  const values = new Map<string, string>();
  // Object.fromEntries, not assignment: a field named "__proto__" is an ordinary field, not the prototype.
  const pairs: [string, unknown][] = [];
  for (const field of visibleFieldsOf(type)) {
    const name = `f_${field.key}`;
    if (!sent.has(name)) continue;
    const text = sent.get(name) ?? '';
    values.set(field.key, text);
    pairs.push([field.key, valueOf(field.kind, text)]);
  }
  return { values, data: Object.fromEntries(pairs) };
}

function valueOf(kind: string, text: string): unknown {
  if (kind !== 'number') return text;
  const trimmed = text.trim();
  if (trimmed === '') return '';
  return /^[+-]?(\d+\.?\d*|\.\d+)$/.test(trimmed) ? Number(trimmed) : trimmed;
}

// The version a form sent, or NaN if it's missing or not a number. NaN never matches, so it's refused as stale.
export function versionSent(sent: URLSearchParams): number {
  const text = sent.get('version');
  return text === null ? Number.NaN : Number(text);
}

export function entryName(type: TypeRecord, entry: Entry): string {
  for (const field of visibleFieldsOf(type)) {
    const text = textOf(entry.data[field.key]).trim();
    if (text !== '') return text.length > 80 ? `${text.slice(0, 80)}…` : text;
  }
  return 'Untitled entry';
}

export function entryListPage(type: TypeRecord, entries: Entry[], total: number, notes: { deleted?: boolean }): Html {
  const shown = entries.length;
  return layout(
    `${type.label} entries`,
    html`<h1>${type.label} entries</h1>
${notes.deleted ? status('Deleted.') : ''}
<p><a href="/admin/types/${type.key}/entries/new">Add an entry</a> · <a href="/admin/types/${type.key}">Change this type</a></p>
${
  total === 0
    ? html`<p>No entries yet.</p>`
    : html`<ol>${entries.map(
        (entry) => html`<li><a href="/admin/types/${type.key}/entries/${entry.id}">${entryName(type, entry)}</a>,
saved <time datetime="${entry.updatedAt}">${entry.updatedAt}</time></li>`,
      )}</ol>
${total > shown ? html`<p>and ${total - shown} more. Only the first ${shown} are shown here, newest saved first. The rest are in the JSON API.</p>` : ''}`
}
<p><a href="/admin">Back to types</a></p>`,
    true,
  );
}

export function entryFormPage(form: EntryForm): Html {
  const { type, entry, failure } = form;
  const fields = visibleFieldsOf(type);
  const heading = entry ? `Change a ${type.label} entry` : `New ${type.label} entry`;
  const action = entry ? `/admin/types/${type.key}/entries/${entry.id}` : `/admin/types/${type.key}/entries`;
  const errorOf = new Map((failure?.fields ?? []).map((error) => [error.key, error.message]));
  return layout(
    heading,
    html`<h1>${heading}</h1>
${form.saved ? status('Saved.') : ''}
${failure ? failureBox(type, entry, failure) : ''}
<form method="post" action="${action}" novalidate>
${entry ? html`<input type="hidden" name="version" value="${form.version}">` : ''}
${
  fields.length === 0
    ? html`<p>This type has no fields to fill in. Add one to the type first.</p>`
    : fields.map((field, i) => fieldBox(field, i, form.values.get(field.key) ?? '', errorOf.get(field.key)))
}
<p><button>${entry ? 'Save entry' : 'Add entry'}</button></p>
</form>
<p>${entry ? html`<a href="/admin/types/${type.key}/entries/${entry.id}/delete">Delete this entry</a> · ` : ''}<a href="/admin/types/${type.key}/entries">Back to entries</a></p>`,
    true,
  );
}

// The refusal, above the form. Each field message links to its box; a message about no one field is only text.
function failureBox(type: TypeRecord, entry: Entry | undefined, failure: EntryFailure): Html {
  const fields = visibleFieldsOf(type);
  if (failure.stale && entry) {
    return html`<div role="alert">
<p>Someone saved this entry after you opened it, so your change was not saved. What you typed is still in the form.</p>
<p><a href="/admin/types/${type.key}/entries/${entry.id}" target="_blank" rel="noopener">Open the entry as it is now (opens in a new tab)</a>, then make the change again there.</p>
<p>The saved values now:</p>
<dl>${fields.map((field) => html`<dt>${field.label}</dt><dd>${textOf(failure.current?.data[field.key]) || 'empty'}</dd>`)}</dl>
</div>`;
  }
  return html`<div role="alert">
<p>${failure.message}</p>
${
  failure.fields.length === 0
    ? ''
    : html`<ul>${failure.fields.map((error) => {
        const i = fields.findIndex((field) => field.key === error.key);
        return html`<li>${i >= 0 ? html`<a href="#field-${i}">${error.message}</a>` : error.message}</li>`;
      })}</ul>`
}
</div>`;
}

// One box per visible field. Its error, if any, is tied to it for a screen reader.
function fieldBox(field: FieldDef, i: number, value: string, error: string | undefined): Html {
  const id = `field-${i}`;
  const errorId = `${id}-error`;
  const describedBy = error === undefined ? html`` : html` aria-describedby="${errorId}" aria-invalid="true"`;
  const requiredNote = field.required ? html` <span>(required)</span>` : '';
  const box =
    field.kind === 'long_text'
      ? html`<textarea id="${id}" name="f_${field.key}" rows="6" cols="60"${describedBy}>${value}</textarea>`
      : html`<input id="${id}" name="f_${field.key}" type="text" value="${value}"${field.kind === 'number' ? html` inputmode="decimal"` : ''}${describedBy}>`;
  return html`<p><label for="${id}">${field.label}</label>${requiredNote}<br>${box}${
    error === undefined ? '' : html`<br><span id="${errorId}">${error}</span>`
  }</p>`;
}

export function entryDeletePage(type: TypeRecord, entry: Entry, version: number, stale: boolean): Html {
  const name = entryName(type, entry);
  return layout(
    'Delete this entry?',
    html`<h1>Delete this entry?</h1>
${
  stale
    ? html`<div role="alert">
<p>Someone saved this entry after you opened this page, so nothing was deleted.</p>
<p><a href="/admin/types/${type.key}/entries/${entry.id}" target="_blank" rel="noopener">Open the entry as it is now (opens in a new tab)</a>, then decide again there.</p>
</div>`
    : ''
}
<p>${name} will be gone for good. This can't be undone.</p>
<form method="post" action="/admin/types/${type.key}/entries/${entry.id}/delete">
<input type="hidden" name="version" value="${version}">
<p><button>Delete entry</button></p>
</form>
<p><a href="/admin/types/${type.key}/entries/${entry.id}">Cancel, keep it</a></p>`,
    true,
  );
}

export function entryGonePage(typeKey: string): Html {
  return layout(
    'Not found',
    html`<h1>This entry isn't there any more</h1>
<p>It may have been deleted. <a href="/admin/types/${typeKey}/entries">Back to the entries</a>.</p>`,
    true,
  );
}

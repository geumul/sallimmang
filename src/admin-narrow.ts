// The form over a list of entries, for looking for words and narrowing by fields, and what it came to (#236). What can be asked
// and how it's kept in the address is in narrow.ts.

import { filledAs, type Finding, type Picker } from './admin-entries.ts';
import { cut, textIn } from './entry-name.ts';
import { html, type Html } from './html.ts';
import { addressOf, datedFields, narrowable, type Narrowing } from './narrow.ts';
import { CALENDAR_SCRIPT } from './script.ts';
import { hasWord, searchEntries, SEARCH_LONGEST, titlesFirst } from './search.ts';
import type { Data, Entry, FieldDef, Store, TypeRecord } from './store.ts';

const CHOSEN_LONGEST = 60;

export type Narrowed = {
  on: Narrowing;
  pickers: ReadonlyMap<string, Picker>;
  // Find was pressed at one of the references, or there are words at one that nobody has looked for yet.
  finding?: Finding;
  // How many fit, when that can be told.
  total?: number;
  // How many aren't in it because they have nothing in the field it's in order of.
  undated?: number;
};

export function narrowForm(type: TypeRecord, list: string, words: string, { on, pickers, finding }: Narrowed): Html {
  const fields = narrowable(type);
  const picks = fields.filter(({ kind }) => kind === 'reference' || kind === 'choice');
  const dates = datedFields(type);
  const sought = soughtIn(finding);
  const labels = fields.map((field) => field.label);
  // Enter in a box presses the first button of a form, and that shouldn't be one that finds a name.
  const finds = picks.some(({ key }) => pickers.get(key)?.find);
  return html`<form method="get" action="${list}" role="search" class="narrow">
${finds ? html`<button class="hush" tabindex="-1" aria-hidden="true">Find</button>` : ''}
<input type="hidden" name="narrow" value="1">
<p><label for="q">Find an entry by words in it</label><br><input id="q" name="q" type="text" value="${words}" maxlength="${SEARCH_LONGEST}" enterkeyhint="search"></p>
<details${sought !== undefined || on.wrong ? html` open` : ''}><summary>Narrow by ${labels.join(', ')}</summary>
${picks.map((field) => (pickers.get(field.key)?.find ? nameBox(field, on, pickers.get(field.key)!, sought === field.key) : dropdown(field, on, pickers.get(field.key))))}
${dates.length === 0 ? '' : dayBoxes(dates, on)}
</details>
<p><button class="main">Find</button></p>
</form>${narrowScripts(type).map((src) => html`
<script type="module" src="${src}"></script>`)}`;
}

// The field somebody is looking for a name for.
export function soughtIn(finding: Finding | undefined): string | undefined {
  return finding?.pressed ?? finding?.unseen[0];
}

function dropdown(field: FieldDef, { picked }: Narrowing, picker: Picker | undefined): Html {
  const id = `by-${field.key}`;
  const value = picked.get(field.key);
  const options = picker?.options ?? (field.choices ?? []).filter((choice) => !choice.hidden).map((choice) => ({ id: choice.key, name: choice.label }));
  return html`<p><label for="${id}">${field.label}</label><br><select id="${id}" name="f_${field.key}"><option value="">Any</option>${options.map(
    (option) => html`<option value="${option.id}"${option.id === value ? html` selected` : ''}>${option.name}</option>`,
  )}</select></p>`;
}

// For a reference to too many to list: a box to find one by its name, as on an entry's form.
function nameBox(field: FieldDef, { picked }: Narrowing, picker: Picker, sought: boolean): Html {
  const id = `by-${field.key}`;
  const { words, found, more } = picker.find!;
  const radio = (value: string, name: string, checked: boolean): Html =>
    html`<p><label><input type="radio" name="f_${field.key}" value="${value}"${checked ? html` checked` : ''}> ${name}</label></p>`;
  const on = picker.options.find((option) => option.id === picked.get(field.key));
  const matches = found.flatMap((match) => (match === on?.id ? [] : (picker.options.find((option) => option.id === match) ?? [])));
  // One match and nothing picked: it's ticked, or the next Find would leave Any on without a word.
  const only = !on && matches.length === 1 ? matches[0]!.id : undefined;
  const said =
    words === undefined
      ? undefined
      : found.length === 0
        ? `No ${picker.target.label} has "${words.trim()}" in its name.`
        : `${words.trim() === '' ? `The ${found.length} newest` : `${more ? 'More than ' : ''}${found.length} found`}. ${only ? '' : 'Pick one, then '}${only ? 'Press' : 'press'} Find below.${more ? ' Or add a word to see fewer.' : ''}`;
  return html`<fieldset class="picks"><legend>${field.label}</legend>
<p><label for="${id}">Find by words in its name</label><br><span class="find"><input id="${id}" name="q_${field.key}" type="text" value="${words ?? ''}" maxlength="${SEARCH_LONGEST}" enterkeyhint="search"${
    said === undefined ? '' : html` aria-describedby="${id}-found"`
  }${sought ? html` autofocus` : ''}> <button name="find" value="${field.key}">Find ${field.label}</button></span>${
    said === undefined ? '' : html`<span id="${id}-found">${said}</span>`
  }</p>
${words === undefined ? '' : html`<input type="hidden" name="was_${field.key}" value="${words}"><input type="hidden" name="had_${field.key}" value="${on?.id ?? ''}">`}
${only ? html`<input type="hidden" name="one_${field.key}" value="${only}">` : ''}
${on ? radio(on.id, on.name, true) : radio('', 'Any', only === undefined)}
${matches.map((option) => radio(option.id, option.name, option.id === only))}
${on ? radio('', 'Any', false) : ''}
</fieldset>`;
}

function dayBoxes(dates: readonly FieldDef[], { days, wrong }: Narrowing): Html {
  const box = (end: 'from' | 'to', label: string): Html =>
    // Its days are whole ones, also of a field with a time. calendar.ts puts a button and a month under it.
    html`<div class="dated" data-calendar="date" data-label="${label}"><label for="${end}">${label}</label><br><input id="${end}" name="${end}" type="text" value="${days?.[end] ?? ''}" aria-describedby="days"${wrong?.at.includes(end) ? html` aria-invalid="true"` : ''}></div>`;
  const of = days?.field ?? dates[0]!;
  return html`${
    dates.length === 1
      ? html`<input type="hidden" name="of" value="${of.key}"><p id="days">${of.label}, like 2026-12-28</p>`
      : html`<p><label for="of">Dates of</label><br><select id="of" name="of">${dates.map(
          (field) => html`<option value="${field.key}"${field.key === of.key ? html` selected` : ''}>${field.label}</option>`,
        )}</select></p><p id="days">Like 2026-12-28</p>`
  }
${box('from', 'From')}${box('to', 'To')}`;
}

// The scripts the form of this type has with it.
export function narrowScripts(type: TypeRecord): string[] {
  return datedFields(type).length > 0 ? [CALENDAR_SCRIPT] : [];
}

// What's on, one after the other: what it's called, and the address without it.
function whatsOn(type: TypeRecord, words: string, { on, pickers }: Narrowed): { said: string; stop: string; without: URLSearchParams }[] {
  const { picked, days } = on;
  const nameOf = (key: string, value: string): string => {
    const field = type.fields.find((one) => one.key === key)!;
    if (field.kind === 'choice') return field.choices!.find((choice) => choice.key === value)!.label;
    return pickers.get(key)?.options.find((option) => option.id === value)?.name ?? '';
  };
  // Two fields with a date: then a from doesn't say of what.
  const of = days && datedFields(type).length > 1 ? `${days.field.label} from` : 'From';
  const to = days && datedFields(type).length > 1 ? `${days.field.label} to` : 'To';
  return [
    ...(words === '' ? [] : [{ said: `“${words}”`, stop: 'looking for', without: addressOf('', on) }]),
    ...[...picked].map(([key, value]) => ({
      said: `${type.fields.find((one) => one.key === key)!.label}: ${cut(nameOf(key, value), CHOSEN_LONGEST)}`,
      stop: 'narrowing by',
      without: addressOf(words, { picked: new Map([...picked].filter(([one]) => one !== key)), days }),
    })),
    ...(days?.from ? [{ said: `${of} ${days.from}`, stop: 'narrowing by', without: addressOf(words, { picked, days: { ...days, from: '' } }) }] : []),
    ...(days?.to ? [{ said: `${to} ${days.to}`, stop: 'narrowing by', without: addressOf(words, { picked, days: { ...days, to: '' } }) }] : []),
  ];
}

export function narrowedTitle(type: TypeRecord, words: string, narrowed: Narrowed): string {
  return [whatsOn(type, words, narrowed).map(({ said }) => said).join(', '), `${type.label} entries`].filter((part) => part !== '').join(' - ');
}

// What it came to. The line takes the keyboard, as after a search without any of this.
export function narrowedLine(
  type: TypeRecord,
  list: string,
  words: string,
  narrowed: Narrowed,
  page: { entries: readonly Entry[]; next: number | null },
  first: boolean,
  elsewhere: Html,
): Html {
  const { on, total, undated = 0, finding } = narrowed;
  const all = whatsOn(type, words, narrowed);
  const order = on.by ? `soonest ${on.by.label} first` : words !== '' && titlesFirst(type) ? 'matching names first' : 'newest saved first';
  // With words in it nobody counts them, unless they're all here.
  const count = total ?? (first && page.next === null ? page.entries.length : undefined);
  const nothing = page.entries.length === 0;
  const line = on.wrong
    ? on.wrong.message
    : nothing && first
      ? all.length === 1 ? 'No entry matches that. Take it off:' : 'No entry matches all of that. Take one of these off:'
      : nothing
        ? on.by || words === '' ? `Nothing ${on.by ? 'later' : 'older'} than this.` : 'No more entries.'
        : count === undefined
          ? `${order.charAt(0).toUpperCase()}${order.slice(1)}.`
          : `${count} ${count === 1 ? 'entry' : 'entries'}, ${order}.`;
  const start = addressOf(words, on);
  return html`<p id="found" tabindex="-1"${soughtIn(finding) === undefined ? html` autofocus` : ''}>${line}</p>
${on.left.map((said) => html`<p>${said}</p>`)}
${
  all.length === 0
    ? ''
    : html`<ul class="on" role="list">${all.map(
        ({ said, stop, without }) =>
          html`<li><a href="${list}${without.size === 0 ? '' : html`?${without}`}"><span class="hush">Stop ${stop} </span>${said} <span aria-hidden="true">×</span></a></li>`,
      )}</ul>`
}
${undated > 0 && on.by ? html`<p>${undated === 1 ? '1 entry has' : `${undated} entries have`} no ${on.by.label}, so ${undated === 1 ? "it isn't" : "they aren't"} here.</p>` : ''}
<p class="actions">${nothing && !first ? html`<a href="${list}?${start}">Back to the first</a> ` : ''}<a href="${list}">Show all entries</a>${elsewhere}</p>`;
}

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

// What a row says instead of when it was saved, in a list that's in order of a day: with the weekday, to see where a week ends.
export function dayOf(field: FieldDef, data: Data): string {
  const stored = textIn(data, field.key);
  if (stored === '') return `no ${field.label}`;
  return `${field.label} ${WEEKDAYS[new Date(`${stored.slice(0, 10)}T00:00Z`).getUTCDay()]} ${stored.replace('T', ' ')}`;
}

// What an entry has waiting in what was asked for, when that's another thing than what its row says: it's in the list for the one
// or for the other. Undefined when there's none of that.
export function notYet(store: Store, type: TypeRecord, entry: Entry, waiting: Data, words: readonly string[], { where }: Pick<Narrowing, 'where'>): string | undefined {
  const then: Entry = { ...entry, version: 0, data: { ...entry.data, ...waiting } };
  const said = type.fields.flatMap((field): string[] => {
    if (field.hidden || !Object.hasOwn(waiting, field.key)) return [];
    const differs = words.filter((word) => hasWord(store, field, entry, word) !== hasWord(store, field, then, word));
    if (differs.length === 0 && !where.some(({ key }) => key === field.key)) return [];
    const is = field.kind === 'picture' ? undefined : filledAs(store, field, then.data)?.trim();
    if (is === undefined) return field.kind === 'picture' ? [`${field.label} has another description`] : [`${field.label} is empty`];
    const worded = field.kind === 'text' || field.kind === 'long_text' || field.kind === 'rich_text';
    if (!worded) return [`${field.label} is ${cut(is, CHOSEN_LONGEST)}`];
    if (is.length <= CHOSEN_LONGEST && !is.includes('\n')) return [`${field.label} is “${is}”`];
    return differs.map((word) => `${field.label} ${hasWord(store, field, then, word) ? 'has' : "doesn't have"} “${word}”`);
  });
  return said.length === 0 ? undefined : `Not published yet: ${said.join(', ')}.`;
}

// What points at an entry, a line for each field that can, with a way to the list of it.
export type Pointing = { type: TypeRecord; field: FieldDef; count: number };

export async function pointingHere(store: Store, target: Entry): Promise<Pointing[]> {
  const all: Pointing[] = [];
  for (const type of store.listTypes()) {
    for (const field of narrowable(type)) {
      if (field.kind !== 'reference' || field.target !== target.type) continue;
      // The number that list says, so what isn't published counts here too.
      const page = await searchEntries(store, type, [], { limit: 1, where: [{ key: field.key, is: 'exactly', value: target.id }] });
      if (page?.total) all.push({ type, field, count: page.total });
    }
  }
  return all;
}

export function pointingLines(target: Entry, name: string, pointing: readonly Pointing[]): Html {
  return html`${pointing.map(({ type, field, count }) => {
    const one = count === 1;
    const list = `/admin/types/${type.key}/entries?${addressOf('', { picked: new Map([[field.key, target.id]]) })}`;
    return html`<p>${count} ${type.label} ${one ? 'entry has' : 'entries have'} ${name} under ${field.label}. <a href="${list}">Show ${one ? 'it' : 'them'}</a></p>`;
  })}`;
}

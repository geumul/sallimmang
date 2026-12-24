// The pages for moving everything that uses one entry to another of its type (#278): pick, then look before pressing. The
// move itself is move.ts. Only published entries can be picked, for editors too.

import { html, type Html } from './html.ts';
import { layout } from './admin-pages.ts';
import { contentsOf, pickerOptions } from './admin-entries.ts';
import { pointingHere, pointingLines, type Pointing } from './admin-narrow.ts';
import { entryName } from './entry-name.ts';
import { usersOf, type User } from './move.ts';
import type { Entry, Store, TypeRecord } from './store.ts';

// A link on the entry's page, and where a delete is refused, when there's another published entry of its type to move to.
// A draft has none: nothing that's out points at it.
export function moveLinkOf(store: Store, type: TypeRecord, entry: Entry): string | undefined {
  if (entry.version === 0) return undefined;
  for (const other of store.allEntries(type.key)) {
    if (other.id !== entry.id) return `/admin/types/${type.key}/entries/${entry.id}/move`;
  }
  return undefined;
}

// Every published entry of the type by the name it's listed under, with the same tellings-apart as a picker.
export function labelsOf(store: Store, type: TypeRecord): Map<string, string> {
  return new Map(pickerOptions(store, type, store.allEntries(type.key)).map(({ id, name }) => [id, name]));
}

// A user's entry is out now, so the move changes what apps get.
function isOut(store: Store, user: User): boolean {
  return store.getEntry(user.type, user.id) !== undefined;
}

// Its waiting boxes point at the entry being moved, so they stay waiting with the new one in them.
function waitsOn(store: Store, user: User, from: string): boolean {
  const waiting = store.getWaiting(user.type, user.id);
  return waiting !== undefined && !waiting.isNew && Object.values(waiting.data).includes(from);
}

function alert(message: string): Html {
  return html`<div role="alert" tabindex="-1" autofocus><p>${message}</p></div>`;
}

// Step one: pick the other one. `selected` is what the page was asked to start with, from Back.
export async function movePickPage(
  store: Store,
  type: TypeRecord,
  entry: Entry,
  { selected, problem }: { selected?: string; problem?: string },
): Promise<Html> {
  const pointing: Pointing[] = await pointingHere(store, entry);
  const options = pickerOptions(store, type, store.allEntries(type.key)).filter(({ id }) => id !== entry.id);
  const name = entryName(store, type, entry, 'every');
  const base = `/admin/types/${type.key}/entries/${entry.id}`;
  return layout(
    `Move to another ${type.label}`,
    html`<h1>Move to another ${type.label}</h1>
${problem ? alert(problem) : ''}
<p>What uses ${name}:</p>
${pointingLines(entry, name, pointing)}
${
  options.length === 0
    ? html`<p>There's no other ${type.label} that's published to move them to. Publish one first, then come back.</p>`
    : html`<form method="post" action="${base}/move">
<p><label for="to">Move them to</label></p>
<p><select id="to" name="to">${options.map(
        (option) => html`<option value="${option.id}"${option.id === selected ? ' selected' : ''}>${option.name}</option>`,
      )}</select></p>
<p><button>Next</button></p>
</form>`
}
<p class="actions"><a href="${base}">Cancel, keep it as it is</a></p>`,
    true,
  );
}

// Step two: nothing has moved yet. `users` is what would move now, which the press checks again.
export function moveLookPage(store: Store, type: TypeRecord, from: Entry, to: Entry, users: readonly User[], problem?: string): Html {
  const labels = labelsOf(store, type);
  const count = users.length;
  const noun = count === 1 ? '1 entry' : `${count} entries`;
  const waiting = users.filter((user) => waitsOn(store, user, from.id)).length;
  const out = users.some((user) => isOut(store, user));
  const side = (entry: Entry, title: string) => {
    const shown = contentsOf(store, type, entry).slice(0, 3);
    const label = labels.get(entry.id) ?? entryName(store, type, entry, 'every');
    return html`<h2>${title}</h2>
<p><a href="/admin/types/${type.key}/entries/${entry.id}" target="_blank" rel="noopener">${label} (opens in a new tab)</a></p>
<dl class="sheet">${shown.map(([text, value]) => html`<dt>${text}</dt><dd>${value}</dd>`)}</dl>`;
  };
  return layout(
    count === 1 ? 'Move 1 entry?' : `Move ${count} entries?`,
    html`<h1>${count === 1 ? 'Move 1 entry?' : `Move ${count} entries?`}</h1>
${problem ? alert(problem) : ''}
${side(from, 'From')}
${side(to, 'To')}
${out ? html`<p>Apps get the new one as soon as you press.</p>` : ''}
${
  waiting === 0
    ? ''
    : html`<p>${waiting === 1 ? '1 has changes waiting. That stays waiting.' : `${waiting} have changes waiting. Those stay waiting.`}</p>`
}
<p>There's no one press to move them back. Each one keeps this in its earlier saves.</p>
<form method="post" action="/admin/types/${type.key}/entries/${from.id}/move/yes">
<input type="hidden" name="to" value="${to.id}">
<input type="hidden" name="count" value="${count}">
<p><button>${count === 1 ? 'Move it' : `Move ${noun}`}</button></p>
</form>
<p class="actions"><a href="/admin/types/${type.key}/entries/${from.id}/move?to=${to.id}">Back</a></p>`,
    true,
  );
}

// What the entry's page says after a move that was asked for, read from what's true now. `moved` is what the press did,
// which may be less than the number on the second page.
export function movedLine(store: Store, type: TypeRecord, from: Entry, to: Entry, moved: number): string {
  const labels = labelsOf(store, type);
  const label = labels.get(to.id) ?? entryName(store, type, to, 'every');
  const left = usersOf(store, from.id, to.id).length;
  const start = moved === 0 ? 'Nothing moved.' : `${moved === 1 ? 'The entry' : `${moved} entries`} moved to ${label}.`;
  const rest =
    left === 0
      ? 'Nothing uses this one now.'
      : `${left === 1 ? '1 entry still uses' : `${left} entries still use`} this one.`;
  const loops = store.referrers(from.id).some((referrer) => referrer.id === to.id);
  return loops ? `${start} ${label} still uses ${labels.get(from.id) ?? entryName(store, type, from, 'every')}.` : `${start} ${rest}`;
}

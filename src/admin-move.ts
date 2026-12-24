// The pages for moving everything that uses one entry to another of its type (#278): pick, then look before pressing. The
// move itself is move.ts. Only published entries can be picked, for editors too.

import { html, type Html } from './html.ts';
import { layout } from './admin-pages.ts';
import { contentsOf, DROPDOWN_MOST, namesToPick, pickerOptions } from './admin-entries.ts';
import { pointingHere, pointingLines, type Pointing } from './admin-narrow.ts';
import { entryName } from './entry-name.ts';
import { usersOf, type User } from './move.ts';
import type { Entry, Store, TypeRecord } from './store.ts';
import type { WordIndex } from './word-index.ts';

// A link on the entry's page, and where a delete is refused, when there's another published entry of its type to move to.
// A draft has none: nothing that's out points at it.
export function moveLinkOf(store: Store, type: TypeRecord, entry: Entry): string | undefined {
  if (entry.version === 0) return undefined;
  const off = new Set(store.unpublishedIds(type.key));
  for (const other of store.allEntries(type.key)) {
    if (other.id !== entry.id && !off.has(other.id)) return `/admin/types/${type.key}/entries/${entry.id}/move`;
  }
  return undefined;
}

// The two entries of a move by the name they're listed under. Only the two are named: with thousands of entries of the type,
// naming all of them on every page is slow, and the names of two only have to tell these two apart.
export function labelsOf(store: Store, type: TypeRecord, from: Entry, to: Entry): Map<string, string> {
  return new Map(pickerOptions(store, type, [from, to]).map(({ id, name }) => [id, name]));
}

// A user's entry is out now, so the move changes what apps get.
function isOut(store: Store, user: User): boolean {
  return store.getEntry(user.type, user.id) !== undefined && store.getUnpublished(user.id) === undefined;
}

// Changes waiting on a user, whatever they are: a title nobody has published yet won't go out with the move either, and
// whoever reads the page wants to know that.
function hasWaiting(store: Store, user: User): boolean {
  return store.getWaiting(user.type, user.id) !== undefined;
}

function alert(message: string): Html {
  return html`<div role="alert" tabindex="-1" autofocus><p>${message}</p></div>`;
}

// Step one: pick the other one. `selected` is what the page was asked to start with, from Back. With more published entries
// of the type than a dropdown holds, the same as a reference field (#238): a Find box by name, and what it finds to pick from.
export async function movePickPage(
  store: Store,
  type: TypeRecord,
  entry: Entry,
  { selected, problem, typed, index }: { selected?: string; problem?: string; typed?: string; index?: WordIndex },
): Promise<Html> {
  const pointing: Pointing[] = await pointingHere(store, entry);
  const name = entryName(store, type, entry, 'every');
  const base = `/admin/types/${type.key}/entries/${entry.id}`;
  const many = store.countEntries(type.key) > DROPDOWN_MOST;
  const find = typed?.trim() ?? '';
  // Apps would get every box that's moved to an unpublished one empty (#295).
  const off = new Set(store.unpublishedIds(type.key));
  let options: { id: string; name: string }[] = [];
  let more = false;
  if (!many) {
    options = pickerOptions(store, type, store.allEntries(type.key)).filter(({ id }) => id !== entry.id && !off.has(id));
  } else if (find !== '') {
    const result = await namesToPick(store, type, find, { unpublished: false, index });
    options = (result?.found ?? []).filter(({ id }) => id !== entry.id && !off.has(id));
    more = result?.more ?? false;
  }
  const choose =
    options.length === 0
      ? many && find !== ''
        ? html`<p>No other ${type.label} that's published is called “${find}”. Try other words.</p>`
        : html`<p>There's no other ${type.label} that's published to move them to. Publish one first, then come back.</p>`
      : html`<form method="post" action="${base}/move">
<p><label for="to">Move them to</label></p>
<p><select id="to" name="to">${options.map(
          (option) => html`<option value="${option.id}"${option.id === selected ? ' selected' : ''}>${option.name}</option>`,
        )}</select></p>
${more ? html`<p>Only the first few are shown. Type more of the name to narrow it.</p>` : ''}
<p><button>Next</button></p>
</form>`;
  return layout(
    `Move to another ${type.label}`,
    html`<h1>Move to another ${type.label}</h1>
${problem ? alert(problem) : ''}
<p>What uses ${name}:</p>
${pointingLines(entry, name, pointing)}
${
  many
    ? html`<form method="get" action="${base}/move">
<p><label for="find">Find ${type.label} by name</label></p>
<p><input id="find" name="find" value="${find}"> <button>Find</button></p>
</form>
${find === '' ? html`<p>Type part of the name, then press Find.</p>` : choose}`
    : choose
}
<p class="actions"><a href="${base}">Cancel, keep it as it is</a></p>`,
    true,
  );
}

// Step two: nothing has moved yet. `users` is what would move now, which the press checks again.
export function moveLookPage(store: Store, type: TypeRecord, from: Entry, to: Entry, users: readonly User[], problem?: string): Html {
  const labels = labelsOf(store, type, from, to);
  const count = users.length;
  const noun = count === 1 ? '1 entry' : `${count} entries`;
  const waiting = users.filter((user) => hasWaiting(store, user)).length;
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
<p>${
  count === 1
    ? html`There's no one press to move it back. The old one stays in its earlier saves.`
    : html`There's no one press to move them back. The old one stays in each one's earlier saves.`
}</p>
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
  const labels = labelsOf(store, type, from, to);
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

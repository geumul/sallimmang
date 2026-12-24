// The admin's pages for deleted entries: a list per type, a page per entry to bring it back from, and a question before
// it's deleted for good. Bringing back one that no longer fits its type uses the entry form (see admin-entries.ts).

import { html, type Html } from './html.ts';
import { inCopiesToo, layout, status } from './admin-pages.ts';
import { DAYS_KEPT, type Deleted, type TypeRecord, type Writer } from './store.ts';
import { personTime } from './person-time.ts';

export const deletedList = (typeKey: string): string => `/admin/types/${typeKey}/entries/deleted`;

// When, and who if anybody said.
function when({ at, by }: Deleted): Html {
  return html`<time datetime="${at}">${personTime(at)}</time>${by === null ? '' : ` ${who(by)}`}`;
}

export function who(by: Writer): string {
  if (by === 'admin') return 'in the admin';
  return 'person' in by ? `by ${by.name}` : `by the token ${by.token}`;
}

function lastDay({ at }: Deleted): string {
  return personTime(new Date(Date.parse(at) + DAYS_KEPT * 24 * 60 * 60 * 1000).toISOString());
}

export function deletedListPage(
  type: TypeRecord,
  deleted: readonly Deleted[],
  // What each is called, and what's said under the name, in the same order.
  names: readonly string[],
  details: readonly (readonly [string, string][])[],
  total: number,
  next: number | null,
  notes: { removed?: boolean; first?: boolean },
): Html {
  const list = deletedList(type.key);
  return layout(
    `Deleted ${type.label} entries`,
    html`<h1>Deleted ${type.label} entries</h1>
${notes.removed ? status('Deleted for good.') : ''}
${
  total === 0
    ? html`<p>Nothing deleted in the last ${DAYS_KEPT} days.</p>`
    : html`<p class="quiet">${total} in all, last deleted first. Each is kept for ${DAYS_KEPT} days.</p>`
}
${
  deleted.length === 0
    ? total === 0 || notes.first !== false
      ? ''
      : html`<p>Nothing older than this. <a href="${list}">Back to the last deleted</a></p>`
    : html`<ul class="rows" role="list">${deleted.map(
        (one, i) => html`<li><a href="${list}/${one.entry.id}"><b>${names[i]!}</b><span class="hush">, </span><span class="when">deleted ${when(one)}${one.neverOut ? ', never published' : ''}</span></a>${
          details[i]!.length === 0 ? '' : html`<p>${details[i]!.map(([label, text], j) => html`${j > 0 ? ' · ' : ''}${label}: ${text}`)}</p>`
        }</li>`,
      )}</ul>`
}
${next === null ? '' : html`<p><a href="${list}?before=${next}">Older entries</a></p>`}
<p><a href="/admin/types/${type.key}/entries">Back to entries</a></p>`,
    true,
  );
}

export type DeletedShown = { deleted: Deleted; name: string; contents: readonly [string, string | Html][] };

// The page was opened on an earlier delete of this entry: it has been brought back and deleted again since.
const movedOn = html`<div role="alert" tabindex="-1" autofocus>
<p>This entry was brought back and deleted again after you opened this page, so nothing was done. Here it is as it was last deleted.</p>
</div>`;

// Where publishing is on, what's brought back isn't on the site until somebody publishes it (#295), and the page says so (`off` in
// its form). `unsaid`: Bring back was pressed on a page that said that, or said nothing, and with publishing off now it goes out.
export function deletedEntryPage(type: TypeRecord, { deleted, name, contents }: DeletedShown, stale = false, unsaid = false): Html {
  const list = deletedList(type.key);
  const at = `${list}/${deleted.entry.id}`;
  const goesOut = deleted.neverOut && !type.publishing;
  return layout(
    `Deleted: ${name}`,
    ({ owner }) => html`<h1>Deleted entry</h1>
${stale ? movedOn : ''}
${
  unsaid
    ? html`<div role="alert" tabindex="-1" autofocus><p>Not brought back. ${deleted.neverOut ? 'This was never published, and publishing is' : 'Publishing was turned'} off for ${type.label}${deleted.neverOut ? ' now' : ' while you had this open'}, so bringing it back sends it to apps. Press Bring back again if that's what you want.</p></div>`
    : ''
}
<p>"${name}" was deleted ${when(deleted)}. It will be gone for good after ${lastDay(deleted)}.</p>
<dl class="sheet">${contents.map(([label, text]) => html`<dt>${label}</dt><dd>${text}</dd>`)}</dl>
${
  !deleted.neverOut
    ? type.publishing
      ? html`<p>Brought back, it isn't published.</p>`
      : ''
    : type.publishing
      ? html`<p>It was never published. Brought back, it still isn't.</p>`
      : html`<p id="at-once">This was never published, and publishing is off for ${type.label} now, so bringing it back sends it to apps.</p>`
}
<form method="post" action="${at}">
<input type="hidden" name="version" value="${deleted.entry.version}">
${goesOut ? html`<input type="hidden" name="live" value="1">` : ''}${type.publishing ? html`<input type="hidden" name="off" value="1">` : ''}
<p><button class="main"${goesOut ? html` aria-describedby="at-once"` : ''}>Bring back</button></p>
</form>
<p class="actions"><a href="${list}">Back to deleted entries</a>${owner ? html` <a href="${at}/remove">Delete for good</a>` : ''}</p>`,
    true,
  );
}

export function removeEntryPage(type: TypeRecord, { deleted, name, contents }: DeletedShown, stale = false): Html {
  const at = `${deletedList(type.key)}/${deleted.entry.id}`;
  return layout(
    'Delete this entry for good?',
    ({ copies }) => html`<h1>Delete this entry for good?</h1>
${stale ? movedOn : ''}
<p>"${name}" and everything saved in it will be gone. This can't be undone.</p>
${inCopiesToo(copies)}
<dl class="sheet">${contents.map(([label, text]) => html`<dt>${label}</dt><dd>${text}</dd>`)}</dl>
<form method="post" action="${at}/remove">
<input type="hidden" name="version" value="${deleted.entry.version}">
<p><button>Delete for good</button></p>
</form>
<p><a href="${at}">Cancel, keep it</a></p>`,
    true,
  );
}

export function deletedGonePage(typeKey: string): Html {
  return layout(
    'Not found',
    html`<h1>This entry isn't there any more</h1>
<p>It was deleted for good, or more than ${DAYS_KEPT} days ago. <a href="${deletedList(typeKey)}">Back to deleted entries</a>.</p>`,
    true,
  );
}

// The admin's pages for an entry's earlier saves: the list of them, one of them next to what's there now, with a button
// to put it back, and a question before they're all deleted. Putting one back that no longer fits the type uses the
// entry form (see admin-entries.ts).

import { html, type Html } from './html.ts';
import { inCopiesToo, layout } from './admin-pages.ts';
import { who } from './admin-deleted.ts';
import { bringBackForm } from './admin-waiting.ts';
import { DAYS_KEPT, SAVES_KEPT, type Entry, type TakenOff, type TypeRecord, type Writer } from './store.ts';
import { personTime } from './person-time.ts';
import { LATE } from './timed.ts';

export const savesList = (typeKey: string, id: string): string => `/admin/types/${typeKey}/entries/${id}/saves`;

// One save: when it was made, and by whom.
export type Saved = { at: string; by: Writer | null };

// A row of the list. `changes` are the first few fields that differ from what's there now, each with what it held then.
export type SaveRow = Saved & { version: number; changes: readonly [string, string][]; more: number };

// What was thrown away without having been published (#160): when, by whom, and the first few boxes it had.
export type ThrownRow = { version: number; at: string; by: Writer | null; boxes: readonly [string, string][] };

// On a type with publishing on, putting back reaches apps at once, and the page has to say so. `waiting`: something
// is waiting for the entry, and stays. `off`: it's unpublished (#295), so putting back waits for Publish too. The number is
// its mark's, sent back so that a page that said so doesn't put anything on the site.
export type Apps = { waiting: boolean; off?: number };

export function appsLine({ waiting, off }: Apps): Html {
  if (off !== undefined) {
    return html`<p id="at-once">It's unpublished, so apps don't get these until you press Publish.</p><input type="hidden" name="u" value="${off}">`;
  }
  return html`<p id="at-once">Apps get these values as soon as you put them back.${waiting ? html` Changes that aren't published stay waiting.` : ''}</p>`;
}

// A field that differs, both ways, in full.
export type Change = { label: string; then: string | Html; now: string | Html };

function saved({ at, by }: Saved): Html {
  return html`saved <time datetime="${at}">${personTime(at)}</time>, ${by === null ? 'not known who' : who(by)}`;
}

const entryPath = (typeKey: string, id: string): string => `/admin/types/${typeKey}/entries/${id}`;

function thrownRows(typeKey: string, id: string, thrown: readonly ThrownRow[]): Html | '' {
  if (thrown.length === 0) return '';
  return html`<h2>Thrown away, never published</h2>
<ul class="rows" role="list">${thrown.map(
    (row, i) => html`<li><p id="thrown-${i}"><b>Thrown away <time datetime="${row.at}">${personTime(row.at)}</time></b>${row.by === null ? '' : ` ${who(row.by)}`}${
      row.boxes.map(([label, text]) => html` · ${label}: ${text}`)
    }</p>${bringBackForm(typeKey, id, row.version, 'Bring back', `thrown-${i}`)}</li>`,
  )}</ul>`;
}

// When it was off the site (#369). The second time is without its day if that's the same one.
function takenOffRows(rows: readonly TakenOff[]): Html | '' {
  if (rows.length === 0) return '';
  const whose = (by: Writer | null): string => (by === null ? '' : ` ${who(by)}`);
  const time = (at: string, before?: string): Html => {
    const text = personTime(at);
    return html`<time datetime="${at}">${before !== undefined && before.slice(0, 10) === at.slice(0, 10) ? text.slice(text.indexOf(', ') + 2) : text}</time>`;
  };
  const back = ({ at, back }: TakenOff): Html | string => {
    if (!back) return 'still unpublished';
    const again = html`published again ${time(back.at, at)}`;
    if (back.due === undefined) return html`${again}${whose(back.by)}`;
    if (Date.parse(back.at) - Date.parse(back.due) >= LATE) return html`${again}, set for ${time(back.due, back.at)}${whose(back.by)}`;
    return html`${again}, at the time ${back.by !== null && typeof back.by === 'object' && 'person' in back.by ? `${back.by.name} set` : `set${whose(back.by)}`}`;
  };
  return html`<h2>Unpublished</h2>
<ul class="rows" role="list">${rows.map((row) => html`<li><p><b>${row.deleted ? 'Deleted ' : ''}${time(row.at)}</b>${whose(row.by)}, ${back(row)}</p></li>`)}</ul>`;
}

export function savesListPage(
  type: TypeRecord,
  entry: Entry,
  name: string,
  now: Saved,
  rows: readonly SaveRow[],
  thrown: readonly ThrownRow[] = [],
  off: readonly TakenOff[] = [],
): Html {
  const list = savesList(type.key, entry.id);
  return layout(
    `Earlier saves: ${name}`,
    ({ owner }) => html`<h1>Earlier saves</h1>
<p><a href="${entryPath(type.key, entry.id)}">${name}</a></p>
${takenOffRows(off)}
${thrownRows(type.key, entry.id, thrown)}
${off.length + thrown.length > 0 ? html`<h2>Saves</h2>` : ''}
<p>Now: ${saved(now)}.</p>
${
  rows.length === 0
    ? html`<p>No earlier saves.</p>`
    : html`<p class="quiet">The last ${SAVES_KEPT} are kept, and for ${DAYS_KEPT} days what was there at the start of each day.</p>
<ul class="rows" role="list">${rows.map(
        (row) => html`<li><a href="${list}/${row.version}"><b>Saved <time datetime="${row.at}">${personTime(row.at)}</time></b><span class="hush">, </span><span class="when">${row.by === null ? 'not known who' : who(row.by)}</span></a><p>${
          row.changes.length === 0 ? 'Same as now.' : row.changes.map(([label, text], i) => html`${i > 0 ? ' · ' : ''}${label}: ${text}`)
        }${row.more > 0 ? ` · and ${row.more} more` : ''}</p></li>`,
      )}</ul>
${owner ? html`<p><a href="${list}/remove?version=${entry.version}">Delete earlier saves</a></p>` : ''}`
}`,
    true,
  );
}

// Why the button did nothing. `saved`: someone saved the entry after the page was opened. `out`: it was unpublished, and has
// been published since. `waiting`: these fields have something else waiting.
export type NotPut = 'saved' | 'out' | { waiting: readonly string[] };
export function notPut(why: NotPut): string {
  if (why === 'saved') return 'Someone saved this entry after you opened this page, so nothing was put back.';
  if (why === 'out') return 'It was published again after you opened this page, so nothing was put back.';
  const { waiting } = why;
  const names = waiting.length < 2 ? waiting.join('') : `${waiting.slice(0, -1).join(', ')} and ${waiting.at(-1)}`;
  return `Nothing was put back. ${names} ${waiting.length === 1 ? 'has a newer change' : 'have newer changes'} that isn't published. Throw the waiting changes away first, on the entry's page.`;
}

export function savePage(
  type: TypeRecord,
  entry: Entry,
  name: string,
  version: number,
  save: Saved,
  changes: readonly Change[],
  why?: NotPut,
  apps?: Apps,
): Html {
  const list = savesList(type.key, entry.id);
  return layout(
    `Earlier save: ${name}`,
    html`<h1>Earlier save</h1>
${
  why === undefined
    ? ''
    : html`<div role="alert" tabindex="-1" autofocus>
<p>${notPut(why)}</p>
</div>`
}
<p><a href="${entryPath(type.key, entry.id)}">${name}</a></p>
<p>Then: ${saved(save)}.</p>
${
  changes.length === 0
    ? html`<p>Same as now.</p>`
    : html`${changes.map(
        (change) => html`<h2>${change.label}</h2>
<dl class="sheet"><dt>Then</dt><dd>${change.then}</dd><dt>Now</dt><dd>${change.now}</dd></dl>`,
      )}
<form method="post" action="${list}/${version}">
<input type="hidden" name="version" value="${entry.version}">
${apps ? appsLine(apps) : ''}
<p><button class="main"${apps ? html` aria-describedby="at-once"` : ''}>Put these values back</button></p>
</form>`
}
<p><a href="${list}">Back to earlier saves</a></p>`,
    true,
  );
}

export function removeSavesPage(type: TypeRecord, entry: Entry, name: string, count: number, stale = false): Html {
  const list = savesList(type.key, entry.id);
  const all = count === 1 ? 'The earlier save' : `All ${count} earlier saves`;
  return layout(
    'Delete earlier saves?',
    ({ copies }) => html`<h1>Delete earlier saves?</h1>
${
  stale
    ? html`<div role="alert" tabindex="-1" autofocus>
<p>Someone saved this entry after you opened this page, so nothing was deleted.</p>
<p><a href="${list}">Look at the earlier saves again</a>, then decide.</p>
</div>`
    : html`<p>${all} of "${name}" will be gone. The entry stays as it is now. This can't be undone.</p>
${inCopiesToo(copies)}
<form method="post" action="${list}/remove">
<input type="hidden" name="version" value="${entry.version}">
<p><button>Delete earlier saves</button></p>
</form>
<p><a href="${list}">Cancel, keep them</a></p>`
}`,
    true,
  );
}

// `left` is whether there are others to go to.
export function saveGonePage(typeKey: string, id: string, left: boolean): Html {
  return layout(
    'Not found',
    html`<h1>This earlier save isn't there any more</h1>
<p>${left ? html`<a href="${savesList(typeKey, id)}">Back to earlier saves</a>` : html`<a href="${entryPath(typeKey, id)}">Back to the entry</a>`}.</p>`,
    true,
  );
}

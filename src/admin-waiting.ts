// The admin's pages for what's saved and not published (#160): the list of the entries that have some, and the question
// before it's thrown away. The boxes themselves are on the entry's form (admin-entries.ts).

import { html, type Html } from './html.ts';
import { layout } from './admin-pages.ts';
import { who } from './admin-deleted.ts';
import { DAYS_KEPT, type Timed, type TypeRecord, type WaitingPlace, type Writer } from './store.ts';
import { personTime } from './person-time.ts';
import { timedLost, timedRow, type RowTime } from './timed-words.ts';

export const waitingList = (typeKey: string): string => `/admin/types/${typeKey}/entries?waiting=1`;

// A row of the list: the entry by what apps call it, when it was last changed and by whom, and in which fields.
export type WaitingRow = { id: string; name: string; at: string; by: Writer | null; fields: readonly string[]; neverOut: boolean; off: boolean; timed?: RowTime };

// `timed`: some of them are set to go out, or couldn't (#225). Those come first, so that they're found among all the others.
export function waitingListPage(type: TypeRecord, rows: readonly WaitingRow[], total: number, timed: boolean, next: WaitingPlace | null): Html {
  const list = `/admin/types/${type.key}/entries`;
  return layout(
    `Not published: ${type.label} entries`,
    html`<h1>${type.label} entries with changes that aren't published</h1>
${
  total === 0
    ? html`<p>Nothing is waiting to be published.</p>`
    : html`<p class="quiet">${total} in all, ${timed ? "the ones that didn't go out first, then what's set to go out, soonest first, then the rest, last changed first" : 'last changed first'}. Apps don't get these changes until somebody publishes them.</p>
<ul class="rows" role="list">${rows.map(
        (row) => {
          const goes = timedRow(row.timed);
          return html`<li><a href="${list}/${row.id}"><b>${row.name}</b><span class="hush">, </span><span class="when">changed <time datetime="${row.at}">${personTime(row.at)}</time>${row.by === null ? '' : ` ${who(row.by)}`}${row.off ? ', unpublished' : ''}</span></a>${goes ? html`<p>${goes}.</p>` : ''}${
          row.neverOut ? html`<p>Never published.</p>` : row.fields.length === 0 ? '' : html`<p>Changed: ${row.fields.join(', ')}</p>`
        }</li>`;
        },
      )}</ul>
${next === null ? '' : html`<p><a href="${waitingList(type.key)}&before=${next.before}&rank=${next.rank}&tie=${next.tie}">${next.rank > 0 ? 'More' : 'Older changes'}</a></p>`}`
}
<p><a href="${list}">Back to all entries</a></p>`,
    true,
  );
}

// A box that's waiting, as it would be thrown away: what's in it, what apps get there, and who changed it.
export type ThrownBox = { label: string; waiting: string | Html; apps: string | Html; by: string };

// One line where both are short, one above the other where they aren't.
// `off`: it's unpublished (#295), so apps get none of it.
export function boxLine({ label, waiting, apps, by }: ThrownBox, off: boolean): Html {
  const short = (value: string | Html): value is string => typeof value === 'string' && value.length <= 80 && !value.includes('\n');
  const stop = (value: string) => (/[.!?…]$/.test(value) ? '' : '.');
  if (short(waiting) && short(apps)) {
    return html`<p><b>${label}</b>: ${waiting}${stop(waiting)} ${off ? 'Last published as' : 'Apps get'} ${apps}${stop(apps)} Changed by ${by}.</p>`;
  }
  return html`<h2>${label}</h2>
<p>Changed by ${by}.</p>
<dl class="sheet"><dt>Waiting</dt><dd>${waiting}</dd><dt>${off ? 'Last published' : 'Apps get'}</dt><dd>${apps}</dd></dl>`;
}

// `version` is of what's waiting. `stale`: it's been changed since the page was opened, so the button did nothing.
export function throwAwayPage(
  type: TypeRecord,
  id: string,
  name: string,
  version: number,
  boxes: readonly ThrownBox[],
  { stale = false, off = false, timed }: { stale?: boolean; off?: boolean; timed?: Timed } = {},
): Html {
  const entry = `/admin/types/${type.key}/entries/${id}`;
  return layout(
    `Throw away: ${name}`,
    html`<h1>Throw away the changes that aren't published?</h1>
${
  stale
    ? html`<div role="alert" tabindex="-1" autofocus>
<p>What's waiting was changed after you opened this page, so nothing was thrown away. Look at it again, then decide.</p>
</div>`
    : ''
}
<p><a href="${entry}">${name}</a></p>
${boxes.length === 0 ? html`<p>What's waiting is in fields that have been removed.</p>` : boxes.map((box) => boxLine(box, off))}
<p>They're kept for ${DAYS_KEPT} days. ${off ? 'It stays unpublished.' : 'Apps see no difference.'}</p>
${timedLost(timed)}
<form method="post" action="${entry}/throw-away">
<input type="hidden" name="w" value="${version}">
<p><button>Throw them away</button></p>
</form>
<p><a href="${entry}">Keep them</a></p>`,
    true,
  );
}

// The button that brings one set of thrown away changes back. `about` is the id of the words that say which.
export function bringBackForm(typeKey: string, id: string, version: number, label: string, about?: string): Html {
  return html`<form method="post" action="/admin/types/${typeKey}/entries/${id}/bring-back">
<input type="hidden" name="v" value="${version}">
<p><button${about === undefined ? '' : html` aria-describedby="${about}"`}>${label}</button></p>
</form>`;
}

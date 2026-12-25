// What the admin says about an entry that goes out at a time (#225): the lines on its own page, the page that asks when, and the
// one that asks before Publish sends it out earlier. The rules are in timed.ts. All of it on the server's clock, and it says so.

import { html, type Html } from './html.ts';
import { layout } from './admin-pages.ts';
import { boxLine, type ThrownBox } from './admin-waiting.ts';
import { clockDay, clockDayTime, clockTime } from './person-time.ts';
import { CALENDAR_SCRIPT } from './script.ts';
import type { SeenTime, TimeNow } from './timed.ts';
import type { TypeRecord } from './store.ts';
import type { FieldError } from './validate.ts';

// What a page says of the time. `by` is who set it: "Ana", "you", or not there. `why` is what's wrong with its boxes by now, `boxes` the labels of
// what's in the way or was, and `clash` says they were changed two ways, which is asked about.
export type TimeShown = { how: TimeNow['how']; n: number; due: Date; by?: string; late?: Date; why: readonly FieldError[]; boxes: readonly string[]; clash: boolean };

// The page's own address says what it's about, and its form sends the same: what the page before showed.
export function seenQuery(seen: SeenTime): string {
  const all = { version: seen.entry, w: seen.waiting, u: seen.unpublished, n: seen.n };
  return String(new URLSearchParams(Object.entries(all).flatMap(([name, value]) => (value === undefined ? [] : [[name, String(value)]]))));
}

const seenBoxes = (seen: SeenTime): Html =>
  html`${[...new URLSearchParams(seenQuery(seen))].map(([name, value]) => html`<input type="hidden" name="${name}" value="${value}">\n`)}`;

const stamp = (at: Date): Html => html`<time datetime="${at.toISOString()}">${clockDayTime(at)}</time>`;
const capital = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);
export const listed = (names: readonly string[]): string => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`);

// The entry's form has a third button, but for one that's going out as it is: that one has a link to change the time.
export const offersLater = (time: TimeShown | undefined): boolean => time === undefined || time.how === 'late' || time.how === 'refused' || (time.how === 'stuck' && time.clash);

// What didn't happen with nobody there. It's what somebody opened the entry for, so it has a refusal's border, and no role: it's not new.
const missed = (line: Html): Html => html`<div class="missed"><p>${line}</p></div>`;

const offForm = (own: string, seen: SeenTime, first: Html | ''): Html => html`<form method="post" action="${own}/time/off">
${seenBoxes(seen)}<p class="actions">${first}<button>Take the time off</button></p>
</form>`;

// Over the entry's form. `seen` is what this page shows.
export function timeLines(own: string, time: TimeShown, seen: SeenTime): Html {
  const wrong = time.why.map(({ message }) => message).join(' ');
  const at = stamp(time.due);
  const changed = `${listed(time.boxes)} ${time.boxes.length === 1 ? 'was' : 'were'} changed since the waiting ${time.boxes.length === 1 ? 'one was' : 'ones were'} written.`;
  if (time.how === 'late') {
    const late = time.late!;
    return html`<p>Set for ${at}, went out <time datetime="${late.toISOString()}">${clockDay(late) === clockDay(time.due) ? clockTime(late) : clockDayTime(late)}</time>.</p>`;
  }
  if (time.how === 'refused') {
    const why = time.clash ? changed : wrong || undefined;
    // Whatever it was has gone away by itself. It still doesn't go out until somebody says so.
    const over = `${time.boxes.length === 0 ? "Something was in the way then, and it isn't" : `${listed(time.boxes)} needed fixing then, and ${time.boxes.length === 1 ? "doesn't" : "don't"}`} any more.`;
    const then = why === undefined ? 'Press Publish or Publish later.' : time.clash ? 'Press Publish or Publish later to pick which to keep.' : 'Fix it, then press Publish or Publish later.';
    // Nothing else puts it away but publishing or deleting it, and somebody may have decided on neither.
    return html`${missed(html`This didn't go out on ${at}. ${why ?? over} Nothing was published. ${then}`)}
${offForm(own, seen, '')}`;
  }
  const line =
    time.how === 'due'
      ? html`Due out ${at}, and not out yet. sallimmang keeps trying. If this is still here in a few minutes, tell whoever runs sallimmang.`
      : time.how === 'stuck'
        ? time.clash
          ? html`This won't go out ${at}: ${changed} Press Publish later to pick which to keep.`
          : html`As it is, this won't go out ${at}. ${wrong} Put that right before then, and it goes out.`
        : html`Goes out ${at}, by sallimmang's clock.${time.by === undefined ? '' : ` Set by ${time.by}.`} Whatever is saved here by then goes with it.`;
  return html`${time.how === 'going' ? html`<p>${line}</p>` : missed(line)}
${offForm(own, seen, html`<a href="${own}/time?${seenQuery(seen)}">Change the time</a> `)}`;
}

// Said over the form after a save: a time that's there still counts, and one that's over doesn't.
export function savedLine(time: TimeShown): string | undefined {
  if (time.how === 'going') return `Saved. It still goes out ${clockDayTime(time.due)}.`;
  return time.how === 'refused' ? 'Saved. It has no time set: press Publish or Publish later.' : undefined;
}

export const clockLine = (now: Date): string => `It's ${clockTime(now)} on ${clockDay(now)} on sallimmang's clock.`;

// `box` is a date field's, the same as on an entry's form. `wrong` is what's the matter with it, and `moved` why nothing was set over it. `off` is since when it's unpublished: it goes back on the site then.
export function timePage(
  type: TypeRecord,
  id: string,
  name: string,
  box: Html,
  seen: SeenTime,
  { time, off, also, wrong, moved }: { time?: TimeShown; off?: string; also: Html | ''; wrong?: string; moved?: string },
): Html {
  const own = `/admin/types/${type.key}/entries/${id}`;
  return layout(
    'When should it go out?',
    html`<h1>When should it go out?</h1>
${wrong === undefined ? '' : html`<div role="alert"><p id="refusal">${wrong}</p></div>`}
${moved === undefined ? '' : html`<div role="alert" tabindex="-1" autofocus><p>${moved}</p></div>`}
<p><a href="${own}">${name}</a></p>
${off === undefined ? '' : html`<p>Unpublished since ${off}. It goes back on the site then.</p>`}
${time && !offersLater(time) && time.how !== 'due' ? html`<p>Set to go out ${stamp(time.due)} now${time.by === undefined ? '' : `, by ${time.by}`}.</p>` : ''}
${also}
<form method="post" action="${own}/time" class="sheet" novalidate>
${seenBoxes(seen)}${box}
<p class="actions"><button class="main"${also ? html` aria-describedby="also"` : ''}>Set the time</button> <a href="${own}">Cancel</a></p>
</form>
<script type="module" src="${CALENDAR_SCRIPT}"></script>`,
    true,
  );
}

// Its time was taken off or moved, and others that go out need it there by then. `those` are they, and `when` is the time it'd get, as it was
// typed, or not there. Pressed here, the form says which ones it named.
export type NeededRow = { id: string; type: string; name: string; due: Date };

export function neededPage(type: TypeRecord, id: string, name: string, due: Date, seen: SeenTime, those: readonly NeededRow[], when?: { typed: string; at: Date }): Html {
  const own = `/admin/types/${type.key}/entries/${id}`;
  const question = when ? `Set it to ${clockDayTime(when.at)}?` : 'Take the time off?';
  const one = those.length === 1;
  return layout(
    question,
    html`<h1>${question}</h1>
<p><a href="${own}">${name}</a></p>
<p id="needed">${one ? 'One entry is set to go out and needs' : 'These are set to go out and need'} "${name}". ${one ? "It won't" : "They won't"} after this.</p>
<ul>${those.map((row) => html`<li><a href="/admin/types/${row.type}/entries/${row.id}">${row.name}</a>, ${stamp(row.due)}</li>`)}</ul>
<form method="post" action="${own}/time${when ? '' : '/off'}">
${seenBoxes(seen)}${when ? html`<input type="hidden" name="f_when" value="${when.typed}">\n` : ''}${those.map((row) => html`<input type="hidden" name="told" value="${row.id}">\n`)}<p class="actions"><a href="${own}" class="button">Leave it for ${clockTime(due)}</a> <button aria-describedby="needed">${when ? 'Set the time' : 'Take the time off'}</button></p>
</form>`,
    true,
  );
}

// Publish was pressed on one that goes out later. What was typed is saved by now. `boxes` is what waits, undefined for one that was
// never published: with who changed each, so there's no line about whose go along. `off` is as above.
export function publishNowPage(
  type: TypeRecord,
  id: string,
  name: string,
  time: TimeShown,
  seen: SeenTime,
  { boxes, off, moved }: { boxes?: readonly ThrownBox[]; off?: string; moved?: string },
): Html {
  const own = `/admin/types/${type.key}/entries/${id}`;
  const question = `Publish now instead of ${clockDayTime(time.due)}?`;
  return layout(
    question,
    html`<h1>${question}</h1>
${moved === undefined ? '' : html`<div role="alert" tabindex="-1" autofocus><p>${moved}</p></div>`}
<p><a href="${own}">${name}</a></p>
<p>Your changes are saved. ${time.by === undefined ? 'They were set' : `${capital(time.by)} set them`} to go out then.</p>
${off === undefined ? '' : html`<p>Unpublished since ${off}. Publish now puts it back on the site.</p>`}
${boxes === undefined ? html`<p>Apps don't have this entry yet.</p>` : boxes.map((box) => boxLine(box, off !== undefined))}
<form method="post" action="${own}/publish">
${seenBoxes(seen)}<p class="actions"><a href="${own}?back=unpublished" class="button">Leave it for ${clockTime(time.due)}</a> <button>Publish now</button></p>
</form>`,
    true,
  );
}

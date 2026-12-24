// How the admin's pages say when an entry goes out by itself (#225). On this machine's clock, which is what the time was picked on,
// and not in UTC like the other times on a page: those are when something happened, this is when somebody wants it.

import { html, type Html } from './html.ts';
import { clockDay, clockDayTime, clockTime } from './person-time.ts';
import type { Timed } from './store.ts';
import { LATE } from './timed.ts';

// For a row: "24 Dec, 06:00", with the year if it's another one.
export function clockShort(moment: string | Date, now = new Date()): string {
  const d = new Date(moment);
  const day = d.getFullYear() === now.getFullYear() ? clockDay(d).replace(/ \d+$/, '') : clockDay(d);
  return `${day}, ${clockTime(d)}`;
}

// What a row is told of a time. `stuck`: as it is now it won't go, so nobody has to open it to find out.
export type RowTime = Timed & { stuck?: boolean };

// The same words as `timeNow` in timed.ts has for it, but a row only calls it `due` once it's over a minute late.
export function stateOf(timed: Timed, now = new Date()): 'going' | 'due' | 'refused' | 'late' {
  if (timed.refused) return 'refused';
  if (timed.late !== undefined) return 'late';
  return now.getTime() - Date.parse(timed.due) < LATE ? 'going' : 'due';
}

// In a list. Nothing for one that's out: that's the entry's own page to say.
export function timedRow(timed: RowTime | undefined, now = new Date()): Html | undefined {
  if (!timed) return undefined;
  const state = stateOf(timed, now);
  if (state === 'late') return undefined;
  if (state === 'refused') return html`Didn't go out`;
  const when = html`<time datetime="${timed.due}">${clockShort(timed.due, now)}</time>`;
  if (state === 'due') return html`Late, due ${when}`;
  return timed.stuck ? html`Won't go out ${when} as it is` : html`Goes out ${when}`;
}

// On a page that asks before something that takes the time off.
export function timedLost(timed: Timed | undefined): Html | '' {
  if (!timed || timed.refused || timed.late !== undefined) return '';
  return html`<p>It's set to go out <time datetime="${timed.due}">${clockDayTime(new Date(timed.due))}</time>. It won't after this.</p>`;
}

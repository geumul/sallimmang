// How the admin's pages say when an entry goes out by itself (#225). On this machine's clock, which is what the time was picked on,
// and not in UTC like the other times on a page: those are when something happened, this is when somebody wants it.

import { html, type Html } from './html.ts';
import { MONTHS } from './person-time.ts';
import type { Timed } from './store.ts';
import { LATE } from './timed.ts';

const hour = (d: Date): string => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;

// "24 Dec 2026, 06:00".
export function clockTime(moment: string | Date): string {
  const d = new Date(moment);
  return `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}, ${hour(d)}`;
}

// For a row: "24 Dec, 06:00", with the year if it's another one.
export function clockShort(moment: string | Date, now = new Date()): string {
  const d = new Date(moment);
  const year = d.getFullYear() === now.getFullYear() ? '' : ` ${d.getFullYear()}`;
  return `${d.getDate()} ${MONTHS[d.getMonth()]}${year}, ${hour(d)}`;
}

// `set`: it goes when it's time. `stuck`: the time has passed and it's still tried, so something is in the way. `refused`: it
// couldn't go, and won't by itself. `went`: it's out, later than it was meant to be.
export function stateOf(timed: Timed, now = new Date()): 'set' | 'stuck' | 'refused' | 'went' {
  if (timed.refused) return 'refused';
  if (timed.late !== undefined) return 'went';
  return now.getTime() - Date.parse(timed.due) < LATE ? 'set' : 'stuck';
}

// In a list. Nothing for one that's out: that's the entry's own page to say.
export function timedRow(timed: Timed | undefined, now = new Date()): Html | undefined {
  if (!timed) return undefined;
  const state = stateOf(timed, now);
  if (state === 'went') return undefined;
  if (state === 'refused') return html`Didn't go out`;
  const when = html`<time datetime="${timed.due}">${clockShort(timed.due, now)}</time>`;
  return state === 'stuck' ? html`Late, due ${when}` : html`Goes out ${when}`;
}

// On a page that asks before something that takes the time off.
export function timedLost(timed: Timed | undefined): Html | '' {
  if (!timed || timed.refused || timed.late !== undefined) return '';
  return html`<p>It's set to go out <time datetime="${timed.due}">${clockTime(timed.due)}</time>. It won't after this.</p>`;
}

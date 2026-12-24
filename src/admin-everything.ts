// Looking for words in entries of every type at once (#236): the box on the home page and what it finds, a few of each type with
// a way into its own list. Narrowing is there, not here.

import { entryRows, type Listed } from './admin-entries.ts';
import { layout } from './admin-pages.ts';
import { html, type Html } from './html.ts';
import { SEARCH_LONGEST } from './search.ts';
import type { TypeRecord } from './store.ts';

// How many of each type.
export const OF_EACH = 5;

export const everywhere = (words: readonly string[]): string => `/admin/search?${new URLSearchParams({ q: words.join(' ') })}`;

export function everythingForm(words = ''): Html {
  return html`<form method="get" action="/admin/search" role="search" class="find">
<label for="q">Find anything by words in it</label>
<input id="q" name="q" type="text" value="${words}" maxlength="${SEARCH_LONGEST}" enterkeyhint="search"> <button>Find</button>
</form>`;
}

// `found` has every type, in the order of the home page. `more` is whether it has more than are here.
export function everythingPage(words: readonly string[], found: readonly { type: TypeRecord; listed: Listed; more: boolean }[]): Html {
  const typed = words.join(' ');
  const said = words.map((word) => `"${word}"`).join(' and ');
  const some = found.filter(({ listed }) => listed.entries.length > 0);
  const none = found.filter(({ listed }) => listed.entries.length === 0).map(({ type }) => type.label);
  const line =
    some.length === 0
      ? `Nothing has ${said} in it. ${words.length > 1 ? 'Try fewer words.' : 'Try only part of the word, or another one.'}`
      : `Found ${said} in ${inWords(some.map(({ type }) => type.label), 'and')}.`;
  return layout(
    `${typed} - Find`,
    html`<h1>Find</h1>
${everythingForm(typed)}
<p id="found" tabindex="-1" autofocus>${line}</p>
${some.map(
  ({ type, listed, more }) => html`<h2>${type.label}</h2>
${entryRows(type, listed)}
${more ? html`<p><a href="/admin/types/${type.key}/entries?${new URLSearchParams({ q: typed })}">All ${type.label} entries with ${said}</a></p>` : ''}`,
)}
${some.length === 0 || none.length === 0 ? '' : html`<p class="quiet">Nothing in ${inWords(none, 'or')}.</p>`}
<p class="actions"><a href="/admin">Back to Writing</a></p>`,
    true,
  );
}

function inWords(labels: readonly string[], last: 'and' | 'or'): string {
  return labels.length === 1 ? labels[0]! : `${labels.slice(0, -1).join(', ')} ${last} ${labels.at(-1)!}`;
}

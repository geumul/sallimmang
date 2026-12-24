// The admin's pages for taking an entry off the site and putting it back (#295): the question before Unpublish, and the one
// Publish asks on an entry that's unpublished, so that nobody puts it back by fixing a typo. The rules are in publishing.ts.

import { html, type Html } from './html.ts';
import { layout } from './admin-pages.ts';
import { listNames } from './entry-name.ts';
import type { Seen } from './publishing.ts';
import type { Store, Timed, TypeRecord } from './store.ts';
import { timedLost } from './timed-words.ts';

// An unpublished entry's mark, as a page says it. `n` goes along with a form, and `since` is when and who:
// "24 Dec 2026, 16:12 UTC (Ana)".
export type Off = { n: number; since: string };

// A box that apps get empty while what it points at is unpublished.
export type Emptied = { type: string; id: string; name: string; field: string };

const EMPTIED_SHOWN = 10;

// Only what apps get now: not what's waiting, not a removed field, and not an entry that's unpublished itself.
export function emptiedBy(store: Store, id: string): { boxes: Emptied[]; more: number } {
  const types = new Map(store.listTypes().map((type) => [type.key, { type, off: new Set(store.unpublishedIds(type.key)) }]));
  const all = store.referrers(id).filter(({ type, field, id: source, waiting }) => {
    const from = types.get(type)!;
    return waiting === undefined && !from.off.has(source) && from.type.fields.some(({ key, hidden }) => key === field && !hidden);
  });
  const shown = all.slice(0, EMPTIED_SHOWN);
  const names = new Map<string, string>();
  for (const { type } of types.values()) {
    const ids = [...new Set(shown.filter((one) => one.type === type.key).map((one) => one.id))];
    const entries = ids.map((one) => store.getEntry(type.key, one)!);
    listNames(store, type, entries, 'every').forEach((name, i) => names.set(ids[i]!, name));
  }
  const boxes = shown.map(({ type, field, id: source }) => ({
    type,
    id: source,
    name: names.get(source)!,
    field: types.get(type)!.type.fields.find(({ key }) => key === field)!.label,
  }));
  return { boxes, more: all.length - shown.length };
}

// `timed` is when it's set to go out (#225), which the form sends along, so that a time set since is told of after. `failed` is why it's still published: the button was pressed and it didn't happen.
export function unpublishPage(type: TypeRecord, id: string, name: string, { boxes, more }: { boxes: readonly Emptied[]; more: number }, timed?: Timed, failed?: string): Html {
  const entry = `/admin/types/${type.key}/entries/${id}`;
  return layout(
    'Unpublish this entry?',
    html`<h1>Unpublish this entry?</h1>
${failed === undefined ? '' : html`<div role="alert" tabindex="-1" autofocus><p>It's still published: ${failed}. Press Unpublish again.</p></div>`}
<p><a href="${entry}">${name}</a></p>
<p>Apps stop getting it, and its pictures, as soon as you do. It all stays here to edit, and goes back only on Publish.</p>
<p>A page your site has already built or saved may still show it. Check the site.</p>
${timedLost(timed)}
${
  boxes.length === 0
    ? ''
    : html`<p>Apps will get these boxes empty until it's published again:</p>
<ul>${boxes.map((box) => html`<li><a href="/admin/types/${box.type}/entries/${box.id}">${box.name}</a> (${box.field})</li>`)}${more > 0 ? html`<li>and ${more} more</li>` : ''}</ul>`
}
<form method="post" action="${entry}/unpublish">
${timed ? html`<input type="hidden" name="n" value="${timed.n}">` : ''}
<p><button>Unpublish</button></p>
</form>
<p><a href="${entry}">Cancel</a></p>`,
    true,
  );
}

// What was typed is saved by now. `seen` is what Publish would put back, as whoever pressed it saw it. `again`: it was put back
// and taken off again since, so the button did nothing. `also` says whose unfinished changes would go back with it.
export function publishAgainPage(type: TypeRecord, id: string, name: string, off: Off, seen: Seen, also: Html | '', again = false): Html {
  const entry = `/admin/types/${type.key}/entries/${id}`;
  return layout(
    'Publish it again?',
    html`<h1>Publish it again?</h1>
${again ? html`<div role="alert" tabindex="-1" autofocus><p>Not published. It was published and unpublished again after you opened this page.</p></div>` : ''}
<p><a href="${entry}">${name}</a></p>
<p>Unpublished since ${off.since}.</p>
${also}
<form method="post" action="${entry}/publish">
<input type="hidden" name="version" value="${seen.entry ?? 0}">
<input type="hidden" name="w" value="${seen.waiting}">
<input type="hidden" name="u" value="${off.n}">
<p class="actions"><a href="${entry}${seen.waiting > 0 ? '?back=unpublished' : ''}" class="button">Leave it unpublished</a> <button${also ? html` aria-describedby="also"` : ''}>Publish</button></p>
</form>`,
    true,
  );
}

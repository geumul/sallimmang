// The page that moves a type's fields up and down (#237). A page of its own: a press saves at once and is undone by the other
// button, and nothing half typed on the type's form is in the way.

import { calledAfter } from './entry-name.ts';
import { html, type Html } from './html.ts';
import { layout, status } from './admin-pages.ts';
import type { TypeRecord } from './store.ts';

// `moved` is the field that was just moved, by key, and `before` the one that named an entry until then. `refusal` is why nothing was.
export function orderPage(type: TypeRecord, notes: { moved?: string; before?: string; refusal?: string } = {}): Html {
  const fields = type.fields.filter((field) => !field.hidden);
  const named = calledAfter(type);
  const before = fields.find((field) => field.key === notes.before);
  const title = `Order of ${type.label} fields`;
  return layout(
    title,
    html`<h1>${title}</h1>
${notes.refusal === undefined ? '' : html`<div role="alert" tabindex="-1" autofocus><p>${notes.refusal}</p></div>`}
<p>The form shows them in this order. The list shows the first few under each name.</p>
${named ? html`<p>An entry is called by its "${named.label}".</p>` : ''}
<form method="post" action="/admin/types/${type.key}/order">
<input type="hidden" name="version" value="${type.version}">
<ol class="order">${fields.map(
      (field, i) => html`
<li><span>${field.label}</span>${
        // In the row, so that its buttons are the next thing for the keyboard.
        field.key === notes.moved && notes.refusal === undefined
          ? status(
              `"${field.label}" is ${ordinal(i + 1)} of ${fields.length} now.${
                named && before && before !== named ? ` Entries are called by "${named.label}" now, not "${before.label}".` : ''
              }`,
            )
          : ''
      }<span class="ways">${i === 0 ? '' : way('up', 'Up', field)}${i === fields.length - 1 ? '' : way('down', 'Down', field)}</span></li>`,
    )}
</ol>
</form>
<p><a href="/admin/types/${type.key}">Back to ${type.label}</a></p>`,
    true,
  );
}

const way = (name: 'up' | 'down', text: string, field: { key: string; label: string }): Html =>
  html`<button name="${name}" value="${field.key}" aria-label="Move ${field.label} ${name}">${text}</button>`;

function ordinal(number: number): string {
  const ten = number % 100 > 10 && number % 100 < 14 ? 0 : number % 10;
  return `${number}${ten === 1 ? 'st' : ten === 2 ? 'nd' : ten === 3 ? 'rd' : 'th'}`;
}

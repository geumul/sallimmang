// The mark and the few icons of the admin (#239), drawn here so nothing is fetched from elsewhere. Every one sits
// beside its words and is hidden from a screen reader.

import { html, type Html } from './html.ts';

// A keepnet with one fish in it, which is what sallimmang means: a rim, a bag of net hanging from it.
const BAG = 'M5 7c0 14 2 22 11 22s11-8 11-22';
const FISH = 'M9 19c3-4.5 8-4.5 10.5-.5l4-3v7l-4-3c-2.5 4-7.5 4-10.5-.5z';

// The colour behind the fish's outline is --behind: it keeps the fish apart from the net.
export const MARK: Html = html`<svg class="mark" width="30" height="30" viewBox="0 0 32 32" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><clipPath id="bag"><path d="${BAG}z"/></clipPath><path clip-path="url(#bag)" stroke-width="0.8" opacity=".55" d="M0 10l24 24M8 10l24 24M32 10L8 34M24 10L0 34"/><ellipse cx="16" cy="7" rx="11" ry="3.5"/><path d="${BAG}"/><path d="${FISH}" fill="currentColor" stroke="var(--behind)" stroke-width="1.2" stroke-linejoin="round"/></svg>`;

// The tab's icon: the mark without its mesh, which muddies at 16px. It's a file of its own, so it names its colours.
export const TAB_ICON = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" fill="none" stroke="#0d5c63" stroke-width="2.2" stroke-linecap="round"><style>@media (prefers-color-scheme: dark) { svg { stroke: #7fcfcf } .fish { fill: #7fcfcf } }</style><ellipse cx="16" cy="7" rx="11" ry="3.5"/><path d="${BAG}"/><path class="fish" d="${FISH}" fill="#0d5c63" stroke="none"/></svg>`;

const icon = (shape: Html): Html =>
  html`<svg class="icon" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${shape}</svg>`;

export const ICONS = {
  types: icon(html`<path d="M6 3h8l4 4v14H6z"/><path d="M14 3v4h4"/>`),
  writing: icon(html`<path d="M4 20l4-1L19 8l-3-3L5 16z"/><path d="M14 7l3 3"/>`),
  setup: icon(html`<path d="M4 7h10M18 7h2M4 17h2M10 17h10"/><circle cx="16" cy="7" r="2"/><circle cx="8" cy="17" r="2"/>`),
  tokens: icon(html`<circle cx="8" cy="15" r="4"/><path d="M11 12l8-8M16 7l3 3"/>`),
  people: icon(html`<circle cx="12" cy="8" r="4"/><path d="M4 20c1-5 15-5 16 0"/>`),
  plus: icon(html`<path d="M12 5v14M5 12h14"/>`),
  out: icon(html`<path d="M10 5H5v14h5M14 8l4 4-4 4M18 12H9"/>`),
};

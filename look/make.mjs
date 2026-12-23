import { readFileSync, writeFileSync } from 'node:fs';
import { chromium } from '../sallimmang/node_modules/playwright-core/index.mjs';
const here = new URL('.', import.meta.url).pathname;
const base = readFileSync(here + 'base.css', 'utf8');

// The mark: a keepnet. A rim, a bag of net hanging from it, one fish alive inside.
const bag = 'M5 7c0 14 2 22 11 22s11-8 11-22';
const fish = 'M9 19c3-4.5 8-4.5 10.5-.5l4-3v7l-4-3c-2.5 4-7.5 4-10.5-.5z';
const rim = '<ellipse cx="16" cy="7" rx="11" ry="3.5"/>';
const svg = (size, inner) => `<svg class="mark" width="${size}" height="${size}" viewBox="0 0 32 32" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round">${inner}</svg>`;
const mark = (size) => svg(size, `<clipPath id="bag${size}"><path d="${bag}z"/></clipPath><path clip-path="url(#bag${size})" stroke-width="0.8" opacity=".55" d="M0 10l24 24M8 10l24 24M32 10L8 34M24 10L0 34"/>${rim}<path d="${bag}"/><path d="${fish}" fill="currentColor" stroke="var(--behind, #f5f4ef)" stroke-width="1.2" stroke-linejoin="round"/>`);
const small = (size) => svg(size, `${rim}<path d="${bag}"/><path d="${fish}" fill="currentColor" stroke="none"/>`);
const icon = (d) => `<svg class="icon" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
const I = {
  write: icon('<path d="M4 20l1-5L16 4l4 4L9 19z"/><path d="M14 6l4 4"/>'),
  setup: icon('<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/>'),
  plus: icon('<path d="M12 5v14M5 12h14"/>'),
  out: icon('<path d="M10 5H5v14h5M14 8l4 4-4 4M18 12H9"/>'),
  person: icon('<circle cx="12" cy="8" r="4"/><path d="M4 20c1-5 15-5 16 0"/>'),
  key: icon('<circle cx="8" cy="15" r="4"/><path d="M11 12l8-8M16 7l3 3"/>'),
  file: icon('<path d="M6 3h8l4 4v14H6z"/><path d="M14 3v4h4"/>'),
};

const css = base + `
:root { --water: #0d5c63; --on-water: #fff; }
@media (prefers-color-scheme: dark) { :root { --water: #0f3438; --on-water: #e7ecea; } }
header { background: var(--water); color: var(--on-water); border: 0; --behind: var(--water); }
/* The net: a scalloped edge under the water band. */
header { position: relative; }
header::after { content: ""; position: absolute; top: 100%; left: 0; right: 0; height: 7px; background: radial-gradient(circle at 50% 0, var(--water) 6px, transparent 7px) 0 0 / 16px 7px repeat-x; pointer-events: none; }
header p a { display: inline-flex; align-items: center; gap: 0.4rem; min-height: 2.75rem; color: var(--on-water); font: 700 1.3rem/1 ui-serif, Georgia, serif; }
header a, header li { color: var(--on-water); }
header nav a { display: inline-flex; align-items: center; gap: 0.35rem; min-height: 2.75rem; }
header nav a[aria-current=page] { font-weight: 700; text-decoration-thickness: 3px; }
header nav a:not([aria-current]) { text-decoration: none; }
header button { gap: 0.35rem; background: transparent; border-color: color-mix(in srgb, var(--on-water) 60%, transparent); color: var(--on-water); }
header :focus-visible { outline-color: var(--on-water); }
h1, h2, .rows b { font-family: ui-serif, Georgia, serif; }
.icon { width: 1.15em; height: 1.15em; flex: none; vertical-align: -0.2em; }
a.button, button { gap: 0.4rem; }
.new { display: flex; flex-wrap: wrap; gap: 0.5rem; margin: 0; padding: 0; list-style: none; }
h2 .icon { margin-right: 0.35rem; }
.setup li > a:first-child { font-size: 1.1rem; font-weight: 700; }
`;

const nav = (owner, on) => `<nav aria-label="Admin"><ul role="list">
<li><a href="#" ${on === 'writing' ? 'aria-current="page"' : ''}>${I.write}Writing</a></li>
${owner ? `<li><a href="#" ${on === 'setup' ? 'aria-current="page"' : ''}>${I.setup}Setup</a></li>` : ''}
<li><span class="hush">Logged in as </span>${owner ? 'Hana' : 'Priya'}</li>
<li><form><button>${I.out}Log out</button></form></li></ul></nav>`;
const page = (owner, on, body) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>sallimmang</title><style>${css}</style></head><body>
<header><div><p><a href="#">${mark(30)}sallimmang</a></p>${nav(owner, on)}</div></header><main>${body}</main>
<footer><p>Last copy: today 03:00.</p><p>sallimmang 0.6.0. Something wrong or missing? <a href="#">Tell us on GitHub</a>, where anyone can read it.</p></footer></body></html>`;
const row = (name, say) => `<li><a href="#"><b>${name}</b> <span class="when">${say}</span></a></li>`;
const news = (list) => `<ul class="new" role="list">${list.map((l, i) => `<li><a class="button${i ? '' : ' main'}" href="#">${I.plus}New ${l}</a></li>`).join('')}</ul>`;

const pages = {
  home: page(false, 'writing', `<h1>Writing</h1>
${news(['Article', 'Event', 'Writer'])}
<h2>Not published yet</h2>
<ul class="rows" role="list">
${row('Storm Arwen: what reopened and what did not', 'Article · changes waiting · you, today 16:40')}
${row('Harbour lights switch-on', 'Event · never published · Sam, yesterday 09:12')}
</ul>
<h2>You saved last</h2>
<ul class="rows" role="list">
${row('Ferry timetable to change from January', 'Article · today 14:02')}
${row('Quiz night at the Lobster Pot', 'Event · yesterday 17:30')}
${row('Priya Raman', 'Writer · 18 December 2026, 11:05')}
</ul>
<h2>Everything</h2>
<ul class="rows" role="list">${row('Article', '60,000 entries')}${row('Event', '212 entries')}${row('Writer', '1,500 entries')}</ul>`),
  first: page(false, 'writing', `<h1>Writing</h1>
${news(['Article', 'Event', 'Writer'])}
<h2>Everything</h2>
<ul class="rows" role="list">${row('Article', '60,000 entries')}${row('Event', '212 entries')}${row('Writer', '1,500 entries')}</ul>`),
  empty: page(true, 'writing', `<h1>Writing</h1>
<div class="sheet"><p>Nothing to write yet. First say what you keep, like recipes or people, and what gets written down about each one.</p>
<p class="actions"><a class="button main" href="#">${I.setup}Go to setup</a></p></div>`),
  setup: page(true, 'setup', `<h1>Setup</h1>
<h2>What you keep</h2>
<p class="actions"><a href="#" class="button main">${I.plus}Make a type</a> <a href="#">Load types from a file</a></p>
<ul class="rows setup" role="list">
<li><a href="#">Article</a><p>Title, Standfirst, Body and 4 more</p></li>
<li><a href="#">Event</a><p>Name, Starts, Where and 1 more</p></li>
<li><a href="#">Writer</a><p>Name, Photo</p></li>
</ul>
<p><a href="#">Save all types to a file</a>, to load them into another sallimmang. Entries aren't in it.</p>
<h2>Who gets in</h2>
<ul class="rows setup" role="list">
<li><a href="#">${I.person} People</a><p>Everyone who logs in</p></li>
<li><a href="#">${I.key} Tokens</a><p>For apps and scripts</p></li>
</ul>`),
};
const browser = await chromium.launch({ channel: 'chrome' });
for (const [name, html] of Object.entries(pages)) {
  writeFileSync(here + name + '.html', html);
  for (const [tag, width, scheme] of [['phone', 375, 'light'], ['wide', 1000, 'light'], ['dark', 375, 'dark']]) {
    const p = await browser.newPage({ viewport: { width, height: 700 }, colorScheme: scheme });
    await p.goto('file://' + here + name + '.html');
    console.log(name, tag, await p.evaluate(() => document.documentElement.scrollWidth));
    await p.screenshot({ path: here + `${name}-${tag}.png`, fullPage: true });
    await p.close();
  }
}
const big = await browser.newPage({ viewport: { width: 340, height: 100 } });
await big.setContent(`<body style="margin:0;display:flex;gap:24px;align-items:center;padding:16px;background:#f5f4ef;color:#0d5c63">${mark(64)}${mark(32)}${small(16)}<span style="background:#0d5c63;color:#fff;border-radius:6px;padding:4px;display:flex;--behind:#0d5c63">${mark(32)}</span></body>`);
await big.screenshot({ path: here + 'mark.png' });
await browser.close();

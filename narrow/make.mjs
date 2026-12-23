// The drawing for sallimmang#236 slice 2. Run from here: node make.mjs (needs ../../sallimmang with npm ci).
import { readFileSync, writeFileSync } from 'node:fs';
import { chromium } from '../../sallimmang/node_modules/playwright-core/index.mjs';
const here = new URL('.', import.meta.url).pathname;
const home = readFileSync(here + '../look/home.html', 'utf8');
const css = /<style>([\s\S]*)<\/style>/.exec(home)[1] + `
details { margin: .75rem 0; } summary { min-height: 2.75rem; display: flex; align-items: center; gap: .4rem; cursor: pointer; }
summary::before { content: "▸"; } details[open] summary::before { content: "▾"; }
.on { list-style: none; padding: 0; display: flex; flex-wrap: wrap; gap: .5rem; }
.on a { display: block; border: 1px solid currentColor; border-radius: 999px; padding: .5rem .9rem; text-decoration: none; }
.days { display: grid; grid-template-columns: 1fr 1fr; gap: .75rem; } .days input { width: 100%; box-sizing: border-box; }
input[type=text], select { width: 100%; box-sizing: border-box; font: inherit; min-height: 2.75rem; }
`;
const header = /<header>[\s\S]*<\/header>/.exec(home)[0];
const page = (body) => `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><style>${css}</style>${header}<main>${body}</main>`;
const select = (label, value) => `<p><label>${label}<br><select><option>${value}</option></select></label></p>`;
const form = (open, q, writer, section, from, to) => `<form role="search">
<p><label>Find an entry by words in it<br><input type="text" value="${q}"></label></p>
<details${open ? ' open' : ''}><summary>Narrow by Writer, Section, Date</summary>
${select('Writer', writer)}${select('Section', section)}
<p>Date, like 2026-12-28</p>
<div class="days"><label>From<input type="text" value="${from}"></label><label>To<input type="text" value="${to}"></label></div>
</details>
<p><button class="main">Find</button></p></form>`;
const row = (name, say) => `<li><a href="#"><b>${name}</b> <span class="when">${say}</span></a></li>`;
const chip = (text) => `<li><a href="#">${text} <span aria-hidden="true">×</span></a></li>`;
const pages = {
  open: page(`<h1>Article entries</h1><p class="actions"><a class="button main" href="#">Add an entry</a></p>${form(true, 'storm', 'Priya Raman', 'Any', '2026-12-01', '')}<p class="quiet">60,000 in all, newest saved first.</p>`),
  found: page(`<h1>Article entries</h1><p class="actions"><a class="button main" href="#">Add an entry</a></p>${form(false, 'storm', 'Priya Raman', 'Any', '2026-12-01', '')}
<p>3 entries, soonest Date first.</p>
<ul class="on" role="list">${chip('“storm”')}${chip('Writer: Priya Raman')}${chip('From 2026-12-01')}</ul>
<p><a href="#">Show all entries</a></p>
<ul class="rows" role="list">${row('Storm Arwen: what reopened', 'Date Wednesday 2026-12-02')}${row('Ferries stay in as storms build', 'Date Monday 2026-12-14')}${row('After the storm, the sandbags', 'Date Tuesday 2026-12-22')}</ul>`),
};
const browser = await chromium.launch({ channel: 'chrome' });
const tab = await browser.newPage({ viewport: { width: 375, height: 800 }, deviceScaleFactor: 1 });
const shots = [];
for (const [name, html] of Object.entries(pages)) {
  writeFileSync(here + name + '.html', html);
  await tab.setContent(html);
  const wide = await tab.evaluate(() => document.documentElement.scrollWidth);
  console.log(name, wide);
  shots.push((await tab.screenshot({ fullPage: true })).toString('base64'));
}
await tab.setViewportSize({ width: 790, height: 400 });
await tab.setContent(`<body style="margin:0;display:flex;gap:40px;align-items:flex-start;background:#999">${shots.map((s) => `<img width="375" src="data:image/png;base64,${s}">`).join('')}`);
await tab.screenshot({ path: here + 'phones.png', fullPage: true });
await browser.close();

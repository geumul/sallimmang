// The drawing for sallimmang#236 slice 3. Run from here: node make.mjs (needs ../../sallimmang with npm ci).
import { readFileSync, writeFileSync } from 'node:fs';
import { chromium } from '../../sallimmang/node_modules/playwright-core/index.mjs';
const here = new URL('.', import.meta.url).pathname;
const home = readFileSync(here + '../look/home.html', 'utf8');
const css = /<style>([\s\S]*)<\/style>/.exec(home)[1] + `
input[type=text] { width: 100%; box-sizing: border-box; font: inherit; min-height: 2.75rem; }
`;
const header = /<header>[\s\S]*<\/header>/.exec(home)[0];
const page = (body) => `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><style>${css}</style>${header}<main>${body}</main>`;
const box = (q) => `<form role="search"><p><label>Find anything by words in it<br><input type="text" value="${q}"></label></p><p><button>Find</button></p></form>`;
const row = (name, say) => `<li><a href="#"><b>${name}</b> <span class="when">${say}</span></a></li>`;
const rows = (list) => `<ul class="rows" role="list">${list.map(([n, s]) => row(n, s)).join('')}</ul>`;
const pages = {
  home: page(`<h1>Writing</h1>${box('')}
<ul class="new" role="list"><li><a class="button main" href="#">New Article</a></li><li><a class="button" href="#">New Event</a></li><li><a class="button" href="#">New Writer</a></li></ul>
<h2>Not published yet</h2>${rows([['Harbour lights switch-on', 'Event · never published · Sam, yesterday 09:12']])}`),
  found: page(`<h1>Find</h1>${box('storms')}
<p>Found “storms” in Article and Event.</p>
<h2>Article</h2>
${rows([
    ['Storm Arwen: what reopened and what did not', 'saved today 16:40, changes not published'],
    ['Ferries stay in as storms build', 'saved today 14:02'],
    ['After the storm, the sandbags', 'saved yesterday 17:30'],
    ['Lifeboat crew thank the town', 'saved 22 December 2026, 09:15'],
    ['Council meeting moves to May', 'saved 21 December 2026, 18:02'],
  ])}
<p><a href="#">All Article entries with “storms”</a></p>
<h2>Event</h2>
${rows([['Storm clean-up on the beach', 'saved 20 December 2026, 10:00']])}
<p class="quiet">Nothing in Writer.</p>`),
};
const browser = await chromium.launch({ channel: 'chrome' });
const tab = await browser.newPage({ viewport: { width: 375, height: 800 } });
const shots = [];
for (const [name, html] of Object.entries(pages)) {
  writeFileSync(here + name + '.html', html);
  await tab.setContent(html);
  console.log(name, await tab.evaluate(() => document.documentElement.scrollWidth));
  shots.push((await tab.screenshot({ fullPage: true })).toString('base64'));
}
await tab.setViewportSize({ width: 790, height: 400 });
await tab.setContent(`<body style="margin:0;display:flex;gap:40px;align-items:flex-start;background:#999">${shots.map((s) => `<img width="375" src="data:image/png;base64,${s}">`).join('')}`);
await tab.screenshot({ path: here + 'phones.png', fullPage: true });
await browser.close();

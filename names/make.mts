// Pictures of mock.js on the real entry form. From a clone with npm ci: copy this folder into it and `node names/make.mts`.
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { buildApp } from '../src/app.ts';
import { openStore } from '../src/store.ts';
import { createType } from '../src/types.ts';
import { createEntry } from '../src/entries.ts';

const store = openStore(join(mkdtempSync(join(tmpdir(), 'names-')), 'd.sqlite'));
createType(store, { label: 'Writer', fields: [{ label: 'Name', kind: 'text', required: true }] });
createType(store, { label: 'Article', fields: [
  { label: 'Title', kind: 'text', required: true },
  { label: 'Writer', kind: 'reference', target: 'writer', required: false },
  { label: 'Standfirst', kind: 'text', required: false },
] });
const first = ['Priya', 'Ana', 'Ben', 'Mei', 'Tomas', 'Priscilla', 'Joon', 'Fatima'];
const last = ['Raman', 'Okafor', 'Lindqvist', 'Park', 'Moreau', 'Silva', 'Haddad', 'Novak'];
const names: string[] = [];
for (let i = 0; i < 256; i++) names.push(`${first[i % 8]} ${last[Math.floor(i / 8) % 8]}${i >= 64 ? ` ${'BCDEFG'[Math.floor(i / 64) % 6]}.` : ''}`);
names.unshift('Priyamvada Venkataraghavan-Castellanos of the Harbour Desk');
for (const name of [...names].reverse()) createEntry(store, 'writer', { name });
const app = buildApp({ password: 'pw', store } as any);
const base = await app.listen({ port: 0, host: '127.0.0.1' });
const browser = await chromium.launch({ channel: 'chrome' });
const script = readFileSync(new URL('mock.js', import.meta.url), 'utf8');

async function phone(width: number, scheme: 'light' | 'dark' = 'light') {
  const page = await (await browser.newContext({ viewport: { width, height: 700 }, baseURL: base, bypassCSP: true, colorScheme: scheme })).newPage();
  await page.goto('/admin/login');
  await page.fill('[type=password]', 'pw');
  await Promise.all([page.waitForURL(/admin\/?$/), page.locator('button.main').click()]);
  await page.goto('/admin/types/article/entries/new');
  await page.evaluate(`window.NAMES=${JSON.stringify(names)}`);
  await page.evaluate(script);
  return page;
}
const page = await phone(375);
const state = () => page.evaluate(`(()=>{const a=document.activeElement;return (a.getAttribute('aria-label')||a.textContent||a.id||a.tagName).slice(0,60)+' | '+(document.querySelector('.pk .said')?.textContent??'')+' | w='+document.documentElement.scrollWidth})()`);
const key = async (k: string) => { await page.keyboard.press(k); console.log(k.padEnd(10), await state()); };
const shots: string[] = [];
const shot = async (p = page) => shots.push((await p.screenshot()).toString('base64'));

await page.locator('#pk').fill('pri');
await shot();
await key('ArrowDown');
await key('Tab');
await key('Enter');
await shot();
await key('Enter');
await key('Escape');
await key('Enter');
await page.locator('#pk').fill('zz');
await shot();
const dark = await phone(360, 'dark');
await dark.locator('#pk').click();
console.log('360 w', await dark.evaluate('document.documentElement.scrollWidth'));
await shot(dark);

const sheet = await browser.newPage({ viewport: { width: 1570, height: 700 } });
await sheet.setContent(`<body style="margin:0;display:flex;gap:23px;align-items:flex-start;background:#999">${shots.map((s) => `<img src="data:image/png;base64,${s}">`).join('')}`);
await sheet.screenshot({ path: new URL('phones.png', import.meta.url).pathname, fullPage: true });
await browser.close();
await app.close();

// Pictures of mock.js on the real entry form. From a clone with npm ci: copy this folder into it and `node calendar/make.mts`.
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { buildApp } from '../src/app.ts';
import { openStore } from '../src/store.ts';
import { createType } from '../src/types.ts';

const store = openStore(join(mkdtempSync(join(tmpdir(), 'cal-')), 'd.sqlite'));
createType(store, { label: 'Event', fields: [
  { label: 'Name', kind: 'text', required: true },
  { label: 'Date', kind: 'date', required: false },
  { label: 'Doors open', kind: 'date_time', required: false },
] });
const app = buildApp({ password: 'pw', store } as any);
const base = await app.listen({ port: 0, host: '127.0.0.1' });
const browser = await chromium.launch({ channel: 'chrome' });
const script = readFileSync(new URL('mock.js', import.meta.url), 'utf8');

async function phone(width: number, scheme: 'light' | 'dark' = 'light') {
  const page = await (await browser.newContext({ viewport: { width, height: 760 }, baseURL: base, bypassCSP: true, colorScheme: scheme })).newPage();
  await page.clock.setFixedTime(new Date('2026-12-24T10:00:00'));
  await page.goto('/admin/login');
  await page.fill('[type=password]', 'pw');
  await Promise.all([page.waitForURL(/admin\/?$/), page.locator('button.main').click()]);
  await page.goto('/admin/types/event/entries/new');
  await page.evaluate(script);
  return page;
}
const page = await phone(375);
const state = () => page.evaluate(`(()=>{const a=document.activeElement;return (a.getAttribute('aria-label')||a.id||a.tagName)+' | date='+JSON.stringify(document.querySelector('#field-1').value)+' doors='+JSON.stringify(document.querySelector('#field-2').value)+' | '+[...document.querySelectorAll('.cal-said')].map(e=>e.textContent).join(' / ')+' | w='+document.documentElement.scrollWidth})()`);
const key = async (k: string) => { await page.keyboard.press(k); console.log(k.padEnd(14), await state()); };
const shots: string[] = [];
const shot = async () => shots.push((await page.screenshot()).toString('base64'));

await page.locator('#field-1').focus();
await key('Tab');
await key('Enter');
await page.locator('.cal:visible').scrollIntoViewIfNeeded();
await shot();
for (const k of ['ArrowRight', 'ArrowDown', 'PageDown', 'Home', 'End', 'Shift+PageUp', 'Escape', 'Enter', 'ArrowDown', 'Enter']) await key(k);
await shot();
// Date and time: nothing there, then a time that's there already.
await page.getByRole('button', { name: 'Pick a day for Doors open' }).click();
await key('Enter');
await page.keyboard.type('19:00');
console.log('typed', await state());
await page.getByRole('button', { name: 'Pick a day for Doors open' }).click();
await key('ArrowRight');
await key('Enter');
// Text it can't read is left alone until a day is pressed.
await page.fill('#field-1', 'next friday');
await page.getByRole('button', { name: 'Pick a day for Date' }).click();
await key('Escape');
await page.fill('#field-1', '1984-03');
await page.getByRole('button', { name: 'Pick a day for Date' }).click();
console.log('month', await page.locator('.cal:visible strong').innerText(), await state());
const cell = await page.locator('.cal:visible td button').first().boundingBox();
console.log('cell', cell?.width, cell?.height);

const narrow = await phone(360, 'dark');
await narrow.getByRole('button', { name: 'Pick a day for Doors open' }).click();
await narrow.locator('.cal:visible').scrollIntoViewIfNeeded();
const small = await narrow.locator('.cal:visible td button').first().boundingBox();
console.log('360 w', await narrow.evaluate('document.documentElement.scrollWidth'), 'cell', small?.width, small?.height);
shots.push((await narrow.screenshot()).toString('base64'));

const sheet = await browser.newPage({ viewport: { width: 1190, height: 760 } });
await sheet.setContent(`<body style="margin:0;display:flex;gap:25px;align-items:flex-start;background:#999">${shots.map((s) => `<img src="data:image/png;base64,${s}">`).join('')}`);
await sheet.screenshot({ path: new URL('phones.png', import.meta.url).pathname, fullPage: true });
await browser.close();
await app.close();

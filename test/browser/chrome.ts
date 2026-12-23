// The installed Google Chrome on the real server, for what only a browser can break. `npm run test:browser`.
// A walk of your own can import this too.

import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import type { TestContext } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { chromium, type Page } from 'playwright-core';
import { start } from '../server.ts';

export const PHONE = { width: 375, height: 800 };

// A server on `dbPath` and a phone-sized Chrome, not logged in yet. Playwright turns the back/forward cache off unless
// told not to, and people have it on. With it off, Back fetches the page again and Chrome puts the typing back, which
// people get too. So a test about Back runs both ways.
export async function open(t: TestContext, dbPath: string, { backForwardCache = true } = {}) {
  const server = await start(t, dbPath);
  const browser = await chromium.launch({
    channel: 'chrome',
    ignoreDefaultArgs: backForwardCache ? ['--disable-back-forward-cache'] : [],
  });
  t.after(() => browser.close());
  const context = await browser.newContext({ viewport: PHONE, baseURL: server.base });
  context.setDefaultTimeout(10_000);
  const page = await context.newPage();
  return { ...server, context, page };
}

export async function logIn(page: Page): Promise<void> {
  await page.goto('/admin/login');
  await page.fill('input[type=password]', 'pw');
  await press(page, 'Log in');
}

// Presses a button that sends a form, and waits for the page that comes back.
export async function press(page: Page, button: string): Promise<void> {
  // A mark on the page being left, for `back` to look for.
  await page.evaluate('window.leftBehind = true');
  const loaded = page.waitForEvent('load');
  await page.getByRole('button', { name: button, exact: true }).click();
  await loaded;
}

// The browser's Back button. Says whether the page came out of the back/forward cache, as it was left.
export async function back(page: Page): Promise<boolean> {
  // Not waiting for 'load': a page out of the cache never fires it again.
  await page.goBack({ waitUntil: 'commit' });
  await until(async () => (await page.evaluate('document.readyState')) === 'complete');
  return (await page.evaluate('window.leftBehind')) === true;
}

export async function until(done: () => Promise<boolean>): Promise<void> {
  for (let tries = 0; tries < 200; tries++) {
    if (await done().catch(() => false)) return;
    await sleep(50);
  }
  throw new Error('still not there after 10s');
}

// axe-core on the page as it is now (#138). Its WCAG 2.0 and 2.1 A and AA rules only, so a best-practice opinion can't
// turn a walk red. It can't see reading order, what's announced after a save, or where focus goes: NVDA and a person do.
const AXE = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8');
const WCAG = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'];

export async function accessibilityProblems(page: Page): Promise<string[]> {
  await page.evaluate(AXE);
  const found = (await page.evaluate(
    `axe.run(document, { runOnly: { type: 'tag', values: ${JSON.stringify(WCAG)} } }).then((r) =>
       r.violations.map((v) => v.id + ' (' + v.impact + '): ' + v.help + ' at ' + v.nodes.map((n) => n.target.join(' ')).slice(0, 3).join(', ')))`,
  )) as string[];
  return found.map((line) => `${new URL(page.url()).pathname}: ${line}`);
}

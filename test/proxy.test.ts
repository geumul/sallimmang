// Staging and prod: the real server with a proxy in front that does the https. The proxy here is the unhelpful kind, it
// puts its own Host on every request and says nothing about https, which is what nginx does until it's told otherwise. The
// https itself is left out, because the server never sees it: what reaches it is what the browser says in its headers.

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtempSync } from 'node:fs';
import { createServer, request } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createType } from '../src/types.ts';
import { start, withStore } from './server.ts';

const SITE = 'https://recipes.example.com';

async function setUp(t: TestContext) {
  const file = join(mkdtempSync(join(tmpdir(), 'sallimmang-proxy-')), 'data.sqlite');
  withStore(file, (store) => {
    assert.ok(createType(store, { label: 'Recipe', fields: [{ label: 'Title', kind: 'text', required: true }] }).ok);
  });
  const server = await start(t, file);
  const behind = new URL(server.base);

  const proxy = createServer((req, res) => {
    const headers = { ...req.headers, host: behind.host };
    const onward = request({ host: behind.hostname, port: behind.port, method: req.method, path: req.url, headers }, (back) => {
      res.writeHead(back.statusCode!, back.headers);
      back.pipe(res);
    });
    req.pipe(onward);
  }).listen(0, '127.0.0.1');
  await once(proxy, 'listening');
  t.after(() => void proxy.close());
  const base = `http://127.0.0.1:${(proxy.address() as AddressInfo).port}`;

  let cookie = '';
  const send = async (path: string, form?: Record<string, string>, headers: Record<string, string> = {}) => {
    const res = await fetch(base + path, {
      method: form ? 'POST' : 'GET',
      headers: { ...(form ? { origin: SITE, 'sec-fetch-site': 'same-origin' } : {}), cookie, ...headers },
      body: form && new URLSearchParams(form),
      redirect: 'manual',
    });
    const set = res.headers.getSetCookie()[0];
    if (set !== undefined) cookie = set.split(';')[0]!;
    return { status: res.status, set, html: await res.text() };
  };
  return { send };
}

test('behind an https proxy: from logging in to a saved entry and out again, with a cookie that stays on https', async (t) => {
  const { send } = await setUp(t);
  const login = await send('/admin/login', { password: 'pw' });
  assert.equal(login.status, 303);
  assert.match(login.set!, /; Secure$/);
  assert.equal((await send('/admin/types/recipe/entries', { f_title: 'Soup' })).status, 303);
  assert.match((await send('/admin/types/recipe/entries')).html, /Soup/);
  assert.match((await send('/admin/logout', {})).set!, /; Secure; Max-Age=0$/);
});

test('behind an https proxy, a form from anywhere else is refused, whatever the request says about where it came from', async (t) => {
  const { send } = await setUp(t);
  const forwarded = { 'x-forwarded-host': 'evil.example', 'x-forwarded-proto': 'https' };
  for (const [origin, site] of [['https://evil.example', 'cross-site'], ['https://shop.example.com', 'same-site'], ['null', 'cross-site'], ['https://evil.example', '']]) {
    const res = await send('/admin/login', { password: 'pw' }, { origin: origin!, 'sec-fetch-site': site!, ...forwarded });
    assert.equal(res.status, 403, `${origin} ${site}`);
    assert.equal(res.set, undefined);
  }
});

test('over plain http the cookie is not Secure, or a browser could drop it', async (t) => {
  const file = join(mkdtempSync(join(tmpdir(), 'sallimmang-proxy-')), 'data.sqlite');
  const { base } = await start(t, file);
  const res = await fetch(`${base}/admin/login`, { method: 'POST', headers: { origin: base }, body: new URLSearchParams({ password: 'pw' }), redirect: 'manual' });
  assert.equal(res.status, 303);
  assert.doesNotMatch(res.headers.getSetCookie()[0]!, /Secure/);
});

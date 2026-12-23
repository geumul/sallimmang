// The real server, for the end to end tests: `node src/main.ts` on a port of its own, reached over HTTP. And the same
// file opened from the test, for what has no screen yet.

import type { TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { openStore, type Store } from '../src/store.ts';

const main = fileURLToPath(new URL('../src/main.ts', import.meta.url));

export async function start(t: TestContext, dbPath: string) {
  const env = { ...process.env, SALLIMMANG_PASSWORD: 'pw', PORT: '0', SALLIMMANG_HOST: '', SALLIMMANG_DB: dbPath };
  const child = spawn(process.execPath, [main], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  t.after(() => void child.kill('SIGKILL'));
  let output = '';

  const base = await new Promise<string>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`no listen line within 10s:\n${output}`)), 10_000);
    const read = (chunk: Buffer): void => {
      output += chunk;
      const found = output.match(/Server listening at (http:\/\/[^\s"]+)/);
      if (found) {
        clearTimeout(timer);
        resolve(found[1]!);
      }
    };
    child.stdout.on('data', read);
    child.stderr.on('data', read);
    child.once('exit', () => reject(new Error(`exited early:\n${output}`)));
  });

  async function call(secret: string, method: string, path: string, body?: unknown) {
    const headers: Record<string, string> = { authorization: `Bearer ${secret}` };
    if (body !== undefined) headers['content-type'] = 'application/json';
    const res = await fetch(base + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await res.text();
    return { status: res.status, body: text === '' ? undefined : JSON.parse(text) };
  }

  async function stop(): Promise<void> {
    const exit = once(child, 'exit');
    child.kill('SIGTERM');
    const [code] = await exit;
    assert.equal(code, 0, output);
  }

  // Everything it has said, the request log included.
  return { base, call, stop, output: () => output };
}

export function withStore<T>(dbPath: string, fn: (store: Store) => T): T {
  const store = openStore(dbPath);
  try {
    return fn(store);
  } finally {
    store.close();
  }
}

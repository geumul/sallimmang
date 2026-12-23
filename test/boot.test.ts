import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { start } from './server.ts';

const main = fileURLToPath(new URL('../src/main.ts', import.meta.url));

test('no password: the server does not boot and says why', async () => {
  const env = { ...process.env, SALLIMMANG_PASSWORD: '' };
  const child = spawn(process.execPath, [main], { env, stdio: ['ignore', 'ignore', 'pipe'] });
  let stderr = '';
  child.stderr.on('data', (chunk: Buffer) => (stderr += chunk));
  const [code] = await once(child, 'exit');
  assert.equal(code, 1);
  assert.match(stderr, /sallimmang: SALLIMMANG_PASSWORD is not set/);
});

test('boots on a free port, answers /health, and exits cleanly on SIGTERM', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'sallimmang-boot-'));
  const env = { ...process.env, SALLIMMANG_PASSWORD: 'pw', PORT: '0', SALLIMMANG_DB: join(dir, 'boot.sqlite') };
  const child = spawn(process.execPath, [main], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  let output = '';
  child.stdout.on('data', (chunk: Buffer) => (output += chunk));
  child.stderr.on('data', (chunk: Buffer) => (output += chunk));

  const match = await new Promise<RegExpMatchArray>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`no listen line within 10s:\n${output}`)), 10_000);
    const check = (): void => {
      const found = output.match(/Server listening at http:\/\/[^\s"]+/);
      if (found) {
        clearTimeout(timer);
        resolve(found);
      }
    };
    child.stdout.on('data', check);
    child.stderr.on('data', check);
    child.once('exit', () => reject(new Error(`exited early:\n${output}`)));
  });

  const res = await fetch(`${match[0].replace('Server listening at ', '')}/health`);
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { ok: true });

  child.kill('SIGTERM');
  const [code, signal] = await once(child, 'exit');
  assert.equal(signal, null);
  assert.equal(code, 0);
  assert.match(output, /SIGTERM received, shutting down/);
});

// `docker stop` kills after ten seconds. A browser keeps its connection for a minute, and the one that was being answered
// when the stop came isn't idle yet when the server closes the idle ones.
test('a stop does not wait for the connection of somebody it was still answering', async (t) => {
  const server = await start(t, join(mkdtempSync(join(tmpdir(), 'sallimmang-boot-')), 'boot.sqlite'));
  const answer = fetch(`${server.base}/admin/login`, { method: 'POST', headers: { origin: server.base }, body: new URLSearchParams({ name: 'Ana', password: 'wrong' }) });
  while (!server.output().includes('/admin/login')) await sleep(1);
  const stopped = await Promise.race([server.stop().then(() => true), sleep(9_000, false, { ref: false })]);
  assert.ok(stopped, 'still there after 9 seconds');
  assert.equal((await answer).status, 401);
});

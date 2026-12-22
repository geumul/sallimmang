import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync } from 'node:fs';
import { createServer, type AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const main = fileURLToPath(new URL('../src/main.ts', import.meta.url));

async function bootAndFail(settings: Record<string, string>): Promise<{ code: number; stderr: string }> {
  const dir = mkdtempSync(join(tmpdir(), 'sallimmang-listen-'));
  const env = { ...process.env, SALLIMMANG_PASSWORD: 'pw', SALLIMMANG_DB: join(dir, 'boot.sqlite'), ...settings };
  const child = spawn(process.execPath, [main], { env, stdio: ['ignore', 'ignore', 'pipe'], timeout: 10_000 });
  let stderr = '';
  child.stderr.on('data', (chunk: Buffer) => (stderr += chunk));
  const [code] = await once(child, 'close');
  return { code, stderr };
}

test('port taken: one line that names the port and says to set PORT', async () => {
  const other = createServer();
  other.listen(0, '127.0.0.1');
  await once(other, 'listening');
  const { port } = other.address() as AddressInfo;
  try {
    const { code, stderr } = await bootAndFail({ PORT: String(port) });
    assert.equal(code, 1);
    assert.equal(
      stderr,
      `sallimmang: port ${port} is already in use. Set PORT to another one and start again, for example PORT=3001.\n`,
    );
  } finally {
    other.close();
  }
});

// 192.0.2.1 is reserved for documentation, so no machine has it. This also proves the setting reaches listen.
test('a host that is not this machine: one line that names it and says to set SALLIMMANG_HOST', async () => {
  const { code, stderr } = await bootAndFail({ PORT: '0', SALLIMMANG_HOST: '192.0.2.1' });
  assert.equal(code, 1);
  assert.equal(
    stderr,
    'sallimmang: cannot listen on "192.0.2.1", it is not an address of this machine. ' +
      'Set SALLIMMANG_HOST to one that is, to 0.0.0.0 for all of them, or leave it out for this machine only.\n',
  );
});

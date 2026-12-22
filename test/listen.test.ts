import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer, type AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { listenErrorMessage } from '../src/listen.ts';

const main = fileURLToPath(new URL('../src/main.ts', import.meta.url));

// Starts the real server. `output` collects everything it prints.
function boot(t: TestContext, extra: Record<string, string>) {
  const dir = mkdtempSync(join(tmpdir(), 'sallimmang-'));
  const env = { ...process.env, SALLIMMANG_PASSWORD: 'pw', SALLIMMANG_DB: join(dir, 'db.sqlite'), ...extra };
  const child = spawn(process.execPath, [main], { env, stdio: ['ignore', 'pipe', 'pipe'], timeout: 10_000 });
  const output = { text: '' };
  child.stdout.on('data', (chunk: Buffer) => (output.text += chunk));
  child.stderr.on('data', (chunk: Buffer) => (output.text += chunk));
  t.after(() => {
    child.kill('SIGKILL');
    rmSync(dir, { recursive: true, force: true });
  });
  return { child, output };
}

test('a taken port: one line saying which and what to do, exit 1', async (t) => {
  const holder = createServer();
  holder.listen(0, 'localhost');
  await once(holder, 'listening');
  t.after(() => holder.close());
  const { port } = holder.address() as AddressInfo;

  const { child, output } = boot(t, { PORT: String(port) });
  const [code] = await once(child, 'close');

  assert.equal(code, 1);
  assert.equal(
    output.text,
    `sallimmang: port ${port} is already in use. Set PORT to another one, for example PORT=3001, and start again.\n`,
  );
});

test('a HOST that is not this machine: one line saying so, exit 1', async (t) => {
  // 192.0.2.0/24 is reserved for documentation, so no machine has it.
  const { child, output } = boot(t, { PORT: '0', HOST: '192.0.2.1' });
  const [code] = await once(child, 'close');

  assert.equal(code, 1);
  assert.equal(
    output.text,
    'sallimmang: can\'t listen on HOST "192.0.2.1": it isn\'t an address of this machine. ' +
      'Leave HOST unset to serve this machine only, or set HOST=0.0.0.0 to serve the network.\n',
  );
});

test('HOST decides where the server listens', async (t) => {
  const { child, output } = boot(t, { PORT: '0', HOST: '0.0.0.0' });
  const port = await new Promise<string>((resolve, reject) => {
    child.stdout.on('data', () => {
      // Listening on every address logs one line per address. 127.0.0.1 is always one of them.
      const found = output.text.match(/Server listening at http:\/\/127\.0\.0\.1:(\d+)/);
      if (found) resolve(found[1]!);
    });
    child.once('exit', () => reject(new Error(`exited early:\n${output.text}`)));
  });
  const res = await fetch(`http://127.0.0.1:${port}/health`);
  assert.equal(res.status, 200);
});

// Not a boot test: whether port 80 is refused depends on the machine running the tests.
test('a port we are not allowed to use says which, and what to set instead', () => {
  assert.equal(
    listenErrorMessage({ code: 'EACCES' }, 'localhost', 80),
    'not allowed to use port 80. Set PORT to a number from 1024 up, for example PORT=3000, and start again.',
  );
});

test('an error we do not recognise is left alone', () => {
  assert.equal(listenErrorMessage(new Error('something else'), 'localhost', 3000), undefined);
});

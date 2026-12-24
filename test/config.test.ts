import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ConfigError, loadConfig } from '../src/config.ts';

test('a password is required, and the refusal says why', () => {
  assert.throws(() => loadConfig({}), (error: unknown) => {
    assert.ok(error instanceof ConfigError);
    assert.match(error.message, /SALLIMMANG_PASSWORD is not set/);
    assert.match(error.message, /does not start without one/);
    return true;
  });
});

test('a blank password is refused like a missing one', () => {
  assert.throws(() => loadConfig({ SALLIMMANG_PASSWORD: '   ' }), ConfigError);
});

test('defaults: this machine only, port 3000 and a database file in the working directory', () => {
  assert.deepEqual(loadConfig({ SALLIMMANG_PASSWORD: 'pw' }), {
    password: 'pw',
    host: '127.0.0.1',
    port: 3000,
    dbPath: 'sallimmang.sqlite',
    copies: undefined,
    url: undefined,
  });
});

test('port and database path come from the environment', () => {
  assert.deepEqual(loadConfig({ SALLIMMANG_PASSWORD: 'pw', PORT: '8080', SALLIMMANG_DB: '/data/x.sqlite' }), {
    password: 'pw',
    host: '127.0.0.1',
    port: 8080,
    dbPath: '/data/x.sqlite',
    copies: undefined,
    url: undefined,
  });
});

test('a port that is not a number from 0 to 65535 is refused, and the message shows what was set', () => {
  for (const bad of ['abc', '80.5', '-1', '70000', '']) {
    assert.throws(
      () => loadConfig({ SALLIMMANG_PASSWORD: 'pw', PORT: bad }),
      (error: unknown) => error instanceof ConfigError && error.message.includes(`"${bad}"`),
      `PORT=${JSON.stringify(bad)}`,
    );
  }
});

test('the host comes from SALLIMMANG_HOST, and blank counts as not set', () => {
  const host = (env: Record<string, string>): string => loadConfig({ SALLIMMANG_PASSWORD: 'pw', ...env }).host;
  assert.equal(host({ SALLIMMANG_HOST: '0.0.0.0' }), '0.0.0.0');
  assert.equal(host({ SALLIMMANG_HOST: '' }), '127.0.0.1');
  assert.equal(host({ SALLIMMANG_HOST: '  ' }), '127.0.0.1');
});

test('a HOST the shell set on its own does not open the server to the network', () => {
  assert.equal(loadConfig({ SALLIMMANG_PASSWORD: 'pw', HOST: 'my-laptop.local' }).host, '127.0.0.1');
});

test('a folder for the copies, at 3 unless it says another hour', () => {
  const copies = (env: Record<string, string>) => loadConfig({ SALLIMMANG_PASSWORD: 'pw', ...env }).copies;
  assert.deepEqual(copies({ SALLIMMANG_COPY_TO: '/mnt/backup' }), { folder: '/mnt/backup', hour: 3, beside: '.' });
  assert.deepEqual(copies({ SALLIMMANG_COPY_TO: '/mnt/backup', SALLIMMANG_COPY_HOUR: '0', SALLIMMANG_DB: '/data/a.sqlite' }), { folder: '/mnt/backup', hour: 0, beside: '/data' });
  assert.equal(copies({ SALLIMMANG_COPY_TO: ' ' }), undefined);
  for (const bad of ['24', '3:30', 'night', '-1']) {
    assert.throws(() => copies({ SALLIMMANG_COPY_TO: '/mnt', SALLIMMANG_COPY_HOUR: bad }), ConfigError, bad);
  }
});

test("the address for a website's visitors is the start of one, and anything else is refused in words", () => {
  const url = (set: string) => loadConfig({ SALLIMMANG_PASSWORD: 'pw', SALLIMMANG_URL: set }).url;
  assert.equal(url('https://cms.example.org'), 'https://cms.example.org');
  assert.equal(url(' https://CMS.example.org/ '), 'https://cms.example.org');
  assert.equal(url('http://192.168.0.7:3000'), 'http://192.168.0.7:3000');
  assert.equal(url('  '), undefined);
  for (const wrong of ['cms.example.org', 'localhost:3000', 'ftp://cms.example.org', 'https://example.org/cms', 'https://example.org/?a=b', 'https://ana:pw@example.org', 'https://']) {
    assert.throws(() => url(wrong), (error: unknown) => {
      assert.ok(error instanceof ConfigError, wrong);
      assert.equal(error.message, `SALLIMMANG_URL must start with https:// or http:// and have nothing after the name, like https://cms.example.org. It is set to "${wrong}".`);
      return true;
    });
  }
});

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

test('defaults: port 3000 and a database file in the working directory', () => {
  assert.deepEqual(loadConfig({ SALLIMMANG_PASSWORD: 'pw' }), {
    password: 'pw',
    port: 3000,
    host: 'localhost',
    dbPath: 'sallimmang.sqlite',
  });
});

test('port and database path come from the environment', () => {
  assert.deepEqual(loadConfig({ SALLIMMANG_PASSWORD: 'pw', PORT: '8080', SALLIMMANG_DB: '/data/x.sqlite' }), {
    password: 'pw',
    port: 8080,
    host: 'localhost',
    dbPath: '/data/x.sqlite',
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

test('HOST is taken from the environment, and a blank one counts as not set', () => {
  assert.equal(loadConfig({ SALLIMMANG_PASSWORD: 'pw', HOST: '0.0.0.0' }).host, '0.0.0.0');
  assert.equal(loadConfig({ SALLIMMANG_PASSWORD: 'pw', HOST: '  ' }).host, 'localhost');
});

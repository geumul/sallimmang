import { test } from 'node:test';
import assert from 'node:assert/strict';
import { listenErrorMessage } from '../src/listen-error.ts';

const at = { host: '127.0.0.1', port: 80 };

// Not a boot test: whether port 80 is allowed depends on the machine running the tests.
test('a port we may not use: names it and suggests one that works', () => {
  assert.equal(
    listenErrorMessage({ code: 'EACCES' }, at),
    'not allowed to use port 80. Ports below 1024 often need extra rights. ' +
      'Set PORT to a higher one and start again, for example PORT=3000.',
  );
});

test('3001 taken: does not suggest 3001', () => {
  assert.match(listenErrorMessage({ code: 'EADDRINUSE' }, { ...at, port: 3001 })!, /PORT=3002\.$/);
});

test('an error we do not know is left alone', () => {
  assert.equal(listenErrorMessage(new Error('something else'), at), undefined);
  assert.equal(listenErrorMessage(undefined, at), undefined);
});

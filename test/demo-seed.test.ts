import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { seedDemo } from '../src/demo-seed.ts';
import { openStore } from '../src/store.ts';

test('the demo seed makes a Story type with published and waiting stories, and does nothing twice', () => {
  const path = join(mkdtempSync(join(tmpdir(), 'sallimmang-demo-')), 'demo.sqlite');
  const store = openStore(path);
  try {
    assert.deepEqual(seedDemo(store), { made: true, entries: 10, waiting: 2 });
    assert.equal(store.listEntries('story', { limit: 50 }).entries.length, 10);
    assert.equal(store.countWaiting('story'), 2);
    assert.deepEqual(seedDemo(store), { made: false, entries: 0, waiting: 0 });
    assert.equal(store.listEntries('story', { limit: 50 }).entries.length, 10);
  } finally {
    store.close();
  }
});

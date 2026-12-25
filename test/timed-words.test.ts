import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clockDayTime } from '../src/person-time.ts';
import type { Timed } from '../src/store.ts';
import { clockShort, stateOf, timedLost, timedRow } from '../src/timed-words.ts';

const due = new Date(2031, 0, 16, 6, 0);
const timed = (more: Partial<Timed> = {}): Timed => ({ id: 'x', type: 'story', n: 1, due: due.toISOString(), by: 'admin', ...more });
const after = (seconds: number) => new Date(due.getTime() + seconds * 1000);
const words = (said: unknown) => String(said).replace(/<[^>]+>/g, '').replaceAll('&#39;', "'");

test("a time is said on the server's clock, wherever that is", () => {
  assert.equal(clockDayTime(due), '16 Jan 2031, 06:00');
  assert.equal(clockShort(due.toISOString(), after(-3600)), '16 Jan, 06:00');
  assert.equal(clockShort(due.toISOString(), new Date(2030, 11, 31)), '16 Jan 2031, 06:00');
});

test('a row says when it goes, that it could not, or that it is late', () => {
  assert.equal(words(timedRow(timed(), after(-3600))), 'Goes out 16 Jan, 06:00');
  // It's looked at every ten seconds, so a few after it's still on time.
  assert.equal(stateOf(timed(), after(30)), 'going');
  assert.equal(words(timedRow(timed(), after(61))), 'Late, due 16 Jan, 06:00');
  assert.equal(words(timedRow({ ...timed(), stuck: true }, after(-3600))), "Won't go out 16 Jan, 06:00 as it is");
  const refused = { at: due.toISOString(), reason: 'clash', keys: ['title'] };
  assert.equal(words(timedRow(timed({ refused }), after(-3600))), "Didn't go out");
  assert.equal(timedRow(timed({ late: after(4000).toISOString() })), undefined);
  assert.equal(timedRow(undefined), undefined);
});

test('a page that takes the time off says so, only while there is one to lose', () => {
  assert.equal(words(timedLost(timed())), "It's set to go out 16 Jan 2031, 06:00. It won't after this.");
  assert.equal(timedLost(timed({ late: due.toISOString() })), '');
  assert.equal(timedLost(undefined), '');
});

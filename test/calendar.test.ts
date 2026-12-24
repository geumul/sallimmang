// The calendar under a date box (#238). What only a browser does is walked in test/browser.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { afterPick, dayOf, inBox, saidAs, stepped, written } from '../src/calendar.ts';
import { isRealDay } from '../src/day-time.ts';

const day = (text: string) => inBox(text)!.date;

test('every day it can pick is one the validator takes, and the next one is the next one', () => {
  // Years that break date code: before 100, the leap rules, and the ends.
  for (const year of [0, 4, 99, 100, 1900, 2000, 2024, 2026, 9999]) {
    let date = dayOf(year, 0, 1);
    let days = 0;
    while (date.getUTCFullYear() === year) {
      assert.ok(isRealDay(written(date)), written(date));
      assert.equal(written(inBox(written(date))!.date), written(date));
      days++;
      const next = stepped(date, 'ArrowRight', false)!;
      if (written(next) === written(date)) break;
      date = next;
    }
    assert.equal(days, isRealDay(`${String(year).padStart(4, '0')}-02-29`) ? 366 : 365, String(year));
  }
});

test('it opens on the day in the box, on the month when that is all there is, and on neither for other words', () => {
  assert.deepEqual(inBox('2026-12-24'), { date: dayOf(2026, 11, 24), whole: true });
  assert.deepEqual(inBox(' 2026-3-5 19:00'), { date: dayOf(2026, 2, 5), whole: true });
  assert.deepEqual(inBox('2026-12-24T19:00'), { date: dayOf(2026, 11, 24), whole: true });
  for (const [text, month] of [['1984-03', '1984-03-01'], ['1984-03-', '1984-03-01'], ['2026-02-31', '2026-02-01'], ['2026-04-0', '2026-04-01']]) {
    const found = inBox(text!)!;
    assert.deepEqual([written(found.date), found.whole], [month, false], text);
  }
  for (const text of ['', 'next friday', '24/12/2026', '2026', '2026-13-01', '2026-00', '12026-01-01']) assert.equal(inBox(text), undefined, text);
});

test('picking a day keeps a time that is there and guesses none', () => {
  const date = dayOf(2026, 11, 31);
  assert.equal(afterPick('junk 19:00', date, false), '2026-12-31');
  for (const [typed, held] of [['', '2026-12-31 '], ['2026-12-24', '2026-12-31 '], ['2026-12-24 ', '2026-12-31 '], ['2026-12-24 19:00', '2026-12-31 19:00'], ['2026-12-24T19:00', '2026-12-31 19:00'], ['7:30', '2026-12-31 7:30'], ['soon 19:00 ', '2026-12-31 19:00']]) {
    assert.equal(afterPick(typed!, date, true), held, typed);
  }
});

test('the keys move by a day, a week, a month and a year, and a short month takes its last day', () => {
  // A Thursday.
  const from = day('2026-12-24');
  const to = (key: string, shift = false, start = from) => written(stepped(start, key, shift)!);
  assert.equal(saidAs(from), 'Thursday 24 December 2026');
  assert.deepEqual(['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].map((key) => to(key)), ['2026-12-23', '2026-12-25', '2026-12-17', '2026-12-31', '2026-12-21', '2026-12-27']);
  assert.deepEqual([to('PageUp'), to('PageDown'), to('PageUp', true), to('PageDown', true)], ['2026-11-24', '2027-01-24', '2025-12-24', '2027-12-24']);
  assert.equal(to('PageDown', false, day('2027-01-31')), '2027-02-28');
  assert.equal(to('PageDown', true, day('2028-02-29')), '2029-02-28');
  assert.equal(to('PageUp', false, day('0000-01-15')), '0000-01-15');
  assert.equal(to('PageDown', true, day('9999-06-15')), '9999-06-15');
  for (const key of ['Enter', 'Tab', ' ', 'a', 'Escape']) assert.equal(stepped(from, key, false), undefined, key);
});

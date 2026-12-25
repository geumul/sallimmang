import { test } from 'node:test';
import assert from 'node:assert/strict';
import { changesHtml } from '../src/clash-changes.ts';
import { plainAsRich } from '../src/rich-text.ts';

// What somebody else changed in a long text, shown on the clash screen (#213): only what's theirs and not yours.

const lines = Array.from({ length: 12 }, (_, i) => `Line ${i + 1} is here`);
const text = (xs: string[]) => xs.join('\n');
const shown = (html: { toString(): string } | undefined) => (html === undefined ? undefined : html.toString());

test('with the start kept: a changed line is listed with where it is, and nothing else', () => {
  const start = text(lines);
  const theirs = text(lines.map((line, i) => (i === 4 ? 'Line 5 is changed' : line)));
  const out = shown(changesHtml({ rich: false, theirs, yours: start, start, who: 'Ben' }))!;
  assert.match(out, /Ben changed 1 line/);
  assert.match(out, /After “Line 4 is here”/);
  assert.match(out, /Line 5 is changed/);
  assert.doesNotMatch(out, /You changed this one too/);
  assert.doesNotMatch(out, /Line 6/);
});

test('a line yours already has is not listed', () => {
  const start = text(lines);
  const theirs = text(lines.map((line, i) => (i === 4 ? 'Line 5 is changed' : line)));
  const yours = text(lines.map((line, i) => (i === 4 ? 'Line 5 is changed' : line)));
  assert.match(shown(changesHtml({ rich: false, theirs, yours, start, who: 'Ben' }))!, /Everything Ben changed is in yours already\./);
  const yoursOther = text(lines.map((line, i) => (i === 9 ? 'Line 10 is mine' : line)));
  const out = shown(changesHtml({ rich: false, theirs, yours: yoursOther, start, who: 'Ben' }))!;
  assert.match(out, /Ben changed 1 line/);
});

test('when yours changed the same line too, it says so', () => {
  const start = text(lines);
  const theirs = text(lines.map((line, i) => (i === 4 ? 'Line 5 is theirs' : line)));
  const yours = text(lines.map((line, i) => (i === 4 ? 'Line 5 is mine' : line)));
  const out = shown(changesHtml({ rich: false, theirs, yours, start, who: 'Ben' }))!;
  assert.match(out, /You changed this one too\./);
});

test('a line taken out, that yours still has, is listed as taken out', () => {
  const start = text(lines);
  const theirs = text(lines.filter((_, i) => i !== 3));
  const yours = start;
  const out = shown(changesHtml({ rich: false, theirs, yours, start, who: 'Ben' }))!;
  assert.match(out, /Ben took out “Line 4 is here”/);
});

test('without the start save, only what isn’t in yours is said', () => {
  const theirs = text(lines);
  const yours = text(lines.slice(0, 9));
  const out = shown(changesHtml({ rich: false, theirs, yours, who: undefined }))!;
  assert.match(out, /3 lines of theirs aren't in yours/);
  assert.doesNotMatch(out, /You changed this one too/);
  assert.match(out, /Someone|At the start|After/);
});

test('more than ten changes, or more than half the text: no list, the words say most of it', () => {
  const start = text(lines);
  const theirs = text(lines.map((line) => `${line} (changed)`));
  const out = shown(changesHtml({ rich: false, theirs, yours: start, start, who: 'Ben' }))!;
  assert.match(out, /Ben changed most of it\. Read theirs below\./);
  assert.doesNotMatch(out, /<li>/);
});

test('formatted text: each paragraph is compared as a block, and shown formatted', () => {
  const middle = Array.from({ length: 8 }, (_, i) => `Paragraph ${i + 1} stays as it is.`);
  const start = plainAsRich(['The harbour master said on Tuesday.', 'A single is £4.50.', 'The café on the quay.', ...middle, 'End of it.'].join('\n\n'));
  const theirs = plainAsRich(['The harbour master said on Tuesday.', 'A single is £5.00 from January.', ...middle, 'End of it.'].join('\n\n'));
  const yours = plainAsRich(['The harbour master said on Tuesday.', 'A single is £4.75.', 'The café on the quay.', ...middle, 'End of it.'].join('\n\n'));
  const out = shown(changesHtml({ rich: true, theirs, yours, start, who: 'Ben' }))!;
  assert.match(out, /Ben changed 2 paragraphs/);
  assert.match(out, /Ben took out “The café on the quay\.”/, 'the one taken out is said, not listed as a change');
  assert.match(out, /£5\.00 from January/);
  assert.match(out, /After “The harbour master said on Tuesday\.”/);
  assert.match(out, /You changed this one too\./);
});

test('a paragraph taken out far from a new one is still said as taken out, and nothing is paired across the text', () => {
  const start = text(lines);
  // Ben takes out line 3 and adds one after line 12: the new one is not a change of line 3.
  const theirs = text([...lines.slice(0, 2), ...lines.slice(3), 'Line 13 is new']);
  const out = shown(changesHtml({ rich: false, theirs, yours: start, start, who: 'Ben' }))!;
  assert.match(out, /Ben changed 2 lines/);
  assert.match(out, /Ben took out “Line 3 is here”/);
  assert.match(out, /Line 13 is new/);
  assert.doesNotMatch(out, /You changed this one too/);
});

test('one line changed in a long text is listed as a change, not as most of it', () => {
  const long = Array.from({ length: 2100 }, (_, i) => `Paragraph ${i} has some words in it`);
  const start = text(long);
  const theirs = text(long.map((line, i) => (i === 1000 ? 'Paragraph 1000 has other words in it' : line)));
  const out = shown(changesHtml({ rich: false, theirs, yours: start, start, who: 'Ben' }))!;
  assert.match(out, /Ben changed 1 line/);
  assert.match(out, /Paragraph 1000 has other words/);
});

test("one they took out and yours reworded is said, and not when yours took it out too", () => {
  const start = text(lines);
  const theirs = text(lines.filter((_, i) => i !== 3));
  const reworded = text(lines.map((line, i) => (i === 3 ? 'Line 4 is here, with the new figures' : line)));
  const out = shown(changesHtml({ rich: false, theirs, yours: reworded, start, who: 'Ben' }))!;
  assert.match(out, /Ben changed 1 line</);
  assert.match(out, /Ben took out “Line 4 is here”<p><b>You changed this one too\.<\/b>/);
  const outToo = text(lines.filter((_, i) => i !== 3 && i !== 8));
  assert.match(shown(changesHtml({ rich: false, theirs, yours: outToo, start, who: 'Ben' }))!, /Everything Ben changed is in yours already\./);
});

test('a change right after a paragraph yours reworded is not said to be at the start', () => {
  const start = text(lines);
  const theirs = text(lines.map((line, i) => (i === 1 ? 'Line 2 is theirs' : line)));
  const yours = text(lines.map((line, i) => (i === 0 ? 'Line 1 is mine' : line)));
  const out = shown(changesHtml({ rich: false, theirs, yours, start, who: 'Ben' }))!;
  assert.match(out, /After “Line 1 is here”/);
  assert.doesNotMatch(out, /At the start/);
});

test('another of a line that is already in the text once is not said to be in yours', () => {
  const start = text([...lines.slice(0, 3), '* * *', ...lines.slice(3)]);
  const theirs = text([...lines.slice(0, 3), '* * *', ...lines.slice(3, 8), '* * *', ...lines.slice(8)]);
  const out = shown(changesHtml({ rich: false, theirs, yours: start, start, who: 'Ben' }))!;
  assert.match(out, /Ben changed 1 line</);
  assert.match(out, /After “Line 8 is here”/);
  assert.match(shown(changesHtml({ rich: false, theirs, yours: theirs, start, who: 'Ben' }))!, /Everything Ben changed is in yours already\./);
  // Without the start save, only the one yours is short of.
  assert.match(shown(changesHtml({ rich: false, theirs, yours: start, who: 'Ben' }))!, /1 line of theirs isn't in yours/);
});

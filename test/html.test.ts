import { test } from 'node:test';
import assert from 'node:assert/strict';
import { escapeHtml, html } from '../src/html.ts';

test('a script in a value comes out as text', () => {
  const value = '<script>alert("hi")</script>';
  const out = html`<p>${value}</p>`.toString();
  assert.equal(out, '<p>&lt;script&gt;alert(&quot;hi&quot;)&lt;/script&gt;</p>');
  assert.ok(!out.includes('<script'));
});

test('quotes and ampersands are escaped, so attributes stay closed', () => {
  const out = html`<input value="${'" onfocus="x'}">`.toString();
  assert.equal(out, '<input value="&quot; onfocus=&quot;x">');
  assert.equal(escapeHtml(`a & b's "c"`), 'a &amp; b&#39;s &quot;c&quot;');
});

test('nested html is not escaped twice', () => {
  const inner = html`<b>${'x < y'}</b>`;
  assert.equal(html`<div>${inner}</div>`.toString(), '<div><b>x &lt; y</b></div>');
});

test('arrays render each item, null and false render nothing', () => {
  const items = ['<a>', '<b>'].map((s) => html`<li>${s}</li>`);
  assert.equal(html`<ul>${items}${null}${undefined}${false}</ul>`.toString(), '<ul><li>&lt;a&gt;</li><li>&lt;b&gt;</li></ul>');
});

test('numbers are written as text', () => {
  assert.equal(html`<span>${12}</span>`.toString(), '<span>12</span>');
});

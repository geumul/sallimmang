// What the page that turns long text into formatted text says it found (#212). It reads every entry of the type, a few at a
// time with the others in between, like a search.

import { textIn } from './entry-name.ts';
import { readSome } from './search.ts';
import type { Entry, FieldDef, Store, TypeRecord } from './store.ts';

// Something somebody would see as HTML: `<p>`, `</a>`, `<img src=...>`. Not `a < b` or `<ana@a.example>`.
const TAG = /<\/?(?:a|b|blockquote|br|code|del|div|em|figcaption|figure|font|h[1-6]|hr|i|iframe|img|li|ol|p|pre|s|script|span|strike|strong|style|sub|sup|table|tbody|td|th|thead|tr|u|ul|video)(?:\s[^<>]*)?\/?>/i;
// Spaces a line starts with, or two empty lines in a row. Formatted text has neither.
const SPACES = /^[^\S\n]+\S/m;
const EMPTY_LINES = /\S[^\S\n]*\n[^\S\n]*\n[^\S\n]*\n\s*\S/;

// `filled` is how many entries have something in the field, `tags` the ids of the ones with HTML in it, `spaces` how many lose
// spaces or empty lines. Undefined when `gone` says nobody is waiting for it any more.
export async function beforeFormatting(
  store: Store,
  type: TypeRecord,
  field: FieldDef,
  gone: () => boolean,
): Promise<{ filled: number; tags: string[]; spaces: number } | undefined> {
  const found = { filled: 0, tags: [] as string[], spaces: 0 };
  const look = (entry: Entry): void => {
    const text = textIn(entry.data, field.key).replace(/\r\n?/g, '\n');
    if (text.trim() === '') return;
    found.filled++;
    if (TAG.test(text)) found.tags.push(entry.id);
    if (SPACES.test(text) || EMPTY_LINES.test(text)) found.spaces++;
  };
  // New ones that aren't published are turned as well.
  for (const { entry } of store.newEntries(type.key)) look(entry);
  let before: number | undefined;
  for (;;) {
    const some = readSome(store, type.key, [field], before);
    if (some.length === 0) return found;
    for (const { entry } of some) look(entry);
    before = some.at(-1)!.seq;
    await new Promise<void>((resume) => setImmediate(resume));
    if (gone()) return undefined;
  }
}

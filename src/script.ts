// The scripts the admin has, as they're sent to a browser: box.ts (#209) and what it imports, calendar.ts and names.ts (#238), with the
// types taken off. They're
// made once and kept in src/served, because what Node has for it still calls itself experimental, in the log, at every start.
// A test says when they're behind; `node src/script.ts` makes them again.

import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';

const SERVED = ['box', 'read-html', 'rich-text', 'html', 'calendar', 'names', 'unsaved'] as const;

const file = (name: string) => new URL(`./served/${name}.js`, import.meta.url);

export const files: ReadonlyMap<string, string> = new Map(SERVED.map((name) => [`${name}.js`, readFileSync(file(name), 'utf8')]));

// It's in the address, so a browser can keep them for good and still gets the new ones after an update.
export const SCRIPT_MARK = createHash('sha256').update([...files.values()].join('\n')).digest('hex').slice(0, 12);
export const BOX_SCRIPT = `/admin/script/${SCRIPT_MARK}/box.js`;
export const CALENDAR_SCRIPT = `/admin/script/${SCRIPT_MARK}/calendar.js`;
export const NAMES_SCRIPT = `/admin/script/${SCRIPT_MARK}/names.js`;
export const UNSAVED_SCRIPT = `/admin/script/${SCRIPT_MARK}/unsaved.js`;

export function made(name: string): string {
  const source = readFileSync(new URL(`./${name.replace(/\.js$/, '.ts')}`, import.meta.url), 'utf8');
  const plain = stripTypeScriptTypes(source).replace(/^(import .* from '\.\/[\w-]+)\.ts';/gm, "$1.js';");
  return `// Made from ../${name.replace(/\.js$/, '.ts')}, see ../script.ts. Change it there.\n${plain.replace(/[ \t]+$/gm, '')}`;
}

if (import.meta.main) for (const name of files.keys()) writeFileSync(file(name.replace(/\.js$/, '')), made(name));

// `npm run copy`, or `npm run copy <file or folder>`: a clean copy of the database, also while sallimmang is running.

import { statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { dbPathOf } from './config.ts';
import { copyFileOf, CopyError, dropParts } from './store-copy.ts';

const from = dbPathOf(process.env);
const asked = process.argv[2] ?? '.';
const isFolder = statSync(asked, { throwIfNoEntry: false })?.isDirectory() === true;
const to = isFolder ? join(asked, `sallimmang-copy-${stamp(new Date())}.sqlite`) : asked;

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    dropParts(from, to);
    console.error('sallimmang: stopped, there is no copy.');
    process.exit(1);
  });
}

try {
  await copyFileOf(from, to);
  console.log(`Copied ${from} to ${resolve(to)}`);
} catch (error) {
  if (!(error instanceof CopyError)) throw error;
  console.error(`sallimmang: ${error.message}`);
  process.exit(1);
}

// The time where you are, to the second: 2026-12-23-064812.
function stamp(now: Date): string {
  const two = (n: number) => String(n).padStart(2, '0');
  const day = `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`;
  return `${day}-${two(now.getHours())}${two(now.getMinutes())}${two(now.getSeconds())}`;
}

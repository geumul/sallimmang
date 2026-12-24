// Everything the server needs from its environment, checked once at boot.
// A missing or broken setting stops the boot with a reason a person can act on.

import { dirname } from 'node:path';
import type { CopyPlan } from './copies.ts';

export type Config = {
  password: string;
  host: string;
  port: number;
  dbPath: string;
  // Where a copy goes every night, and when. Undefined: none are made.
  copies: CopyPlan | undefined;
  // Where a website's visitors reach us, for the pictures in formatted text (#330). Undefined: wherever the script asked.
  url: string | undefined;
};

export class ConfigError extends Error {}

// This machine only. Being reachable from elsewhere is something you ask for.
// Not 'localhost': that is two addresses, and with a taken port on one of them Fastify starts on the other and
// says nothing, so the browser may open somebody else's app.
const DEFAULT_HOST = '127.0.0.1';
const DEFAULT_PORT = 3000;
const DEFAULT_COPY_HOUR = 3;
const DEFAULT_DB_PATH = 'sallimmang.sqlite';

export function loadConfig(env: Readonly<Record<string, string | undefined>>): Config {
  const password = env.SALLIMMANG_PASSWORD;
  if (password === undefined || password.trim() === '') {
    throw new ConfigError(
      'SALLIMMANG_PASSWORD is not set. Set it to the admin password and start again. ' +
        'The server does not start without one.',
    );
  }

  const rawPort = env.PORT ?? String(DEFAULT_PORT);
  const port = Number(rawPort);
  if (!/^\d+$/.test(rawPort) || !Number.isInteger(port) || port > 65535) {
    throw new ConfigError(`PORT must be a whole number from 0 to 65535. It is set to "${rawPort}".`);
  }

  // Not plain HOST: some shells (tcsh) set that to the machine's name, which would open the server to the
  // network for somebody who never asked.
  const host = env.SALLIMMANG_HOST?.trim() || DEFAULT_HOST;

  return { password, host, port, dbPath: dbPathOf(env), copies: copyPlan(env), url: urlOf(env) };
}

// Only the start of it: every path we have begins at the /, so one that's under a folder of a site doesn't work anyway.
function urlOf(env: Readonly<Record<string, string | undefined>>): string | undefined {
  const set = env.SALLIMMANG_URL?.trim();
  if (!set) return undefined;
  const url = URL.parse(set);
  if (!url || !/^https?:$/.test(url.protocol) || url.href !== `${url.origin}/`) {
    throw new ConfigError(
      `SALLIMMANG_URL must start with https:// or http:// and have nothing after the name, like https://cms.example.org. It is set to "${set}".`,
    );
  }
  return url.origin;
}

function copyPlan(env: Readonly<Record<string, string | undefined>>): CopyPlan | undefined {
  const folder = env.SALLIMMANG_COPY_TO;
  if (!folder?.trim()) return undefined;
  const hour = env.SALLIMMANG_COPY_HOUR?.trim() || String(DEFAULT_COPY_HOUR);
  if (!/^\d{1,2}$/.test(hour) || Number(hour) > 23) {
    throw new ConfigError(`SALLIMMANG_COPY_HOUR must be a whole number from 0 to 23, like 3 for three at night. It is set to "${hour}".`);
  }
  return { folder, hour: Number(hour), beside: dirname(dbPathOf(env)) };
}

export function dbPathOf(env: Readonly<Record<string, string | undefined>>): string {
  return env.SALLIMMANG_DB?.trim() ? env.SALLIMMANG_DB : DEFAULT_DB_PATH;
}

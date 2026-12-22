// Everything the server needs from its environment, checked once at boot.
// A missing or broken setting stops the boot with a reason a person can act on.

export type Config = {
  password: string;
  port: number;
  dbPath: string;
};

export class ConfigError extends Error {}

const DEFAULT_PORT = 3000;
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

  const dbPath = env.SALLIMMANG_DB?.trim() ? env.SALLIMMANG_DB : DEFAULT_DB_PATH;

  return { password, port, dbPath };
}

import { buildApp } from './app.ts';
import { ConfigError, loadConfig } from './config.ts';
import { listenErrorMessage } from './listen.ts';

let config;
try {
  config = loadConfig(process.env);
} catch (error) {
  if (error instanceof ConfigError) {
    console.error(`sallimmang: ${error.message}`);
    process.exit(1);
  }
  throw error;
}

const app = buildApp({ logger: true });

async function shutdown(signal: string): Promise<void> {
  app.log.info(`${signal} received, shutting down`);
  await app.close();
  process.exit(0);
}

process.once('SIGTERM', () => void shutdown('SIGTERM'));
process.once('SIGINT', () => void shutdown('SIGINT'));

try {
  await app.listen({ port: config.port, host: config.host });
} catch (error) {
  const message = listenErrorMessage(error, config.host, config.port);
  if (message === undefined) throw error;
  console.error(`sallimmang: ${message}`);
  process.exit(1);
}

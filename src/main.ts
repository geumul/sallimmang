import { buildApp } from './app.ts';
import { listenErrorMessage } from './listen-error.ts';
import { ConfigError, loadConfig, type Config } from './config.ts';
import { openStore, StoreError, type Store } from './store.ts';

let config: Config;
try {
  config = loadConfig(process.env);
} catch (error) {
  if (error instanceof ConfigError) {
    console.error(`sallimmang: ${error.message}`);
    process.exit(1);
  }
  throw error;
}

// Opening the file is the boot check: a file this version can't read stops the boot here, not on the first request.
let store: Store;
try {
  store = openStore(config.dbPath);
} catch (error) {
  if (error instanceof StoreError) {
    console.error(`sallimmang: ${error.message}`);
    process.exit(1);
  }
  throw error;
}

const app = buildApp({ store, password: config.password, logger: true });

async function shutdown(signal: string): Promise<void> {
  app.log.info(`${signal} received, shutting down`);
  await app.close();
  if (!store.close()) {
    console.error(
      `sallimmang: everything is saved, but some of what you deleted may still be in ${config.dbPath}. ` +
        'Close anything else that has it open and check the disk has room, then start sallimmang and stop it once before you give the file to anybody.',
    );
  }
  process.exit(0);
}

process.once('SIGTERM', () => void shutdown('SIGTERM'));
process.once('SIGINT', () => void shutdown('SIGINT'));

try {
  await app.listen({ host: config.host, port: config.port });
} catch (error) {
  const message = listenErrorMessage(error, config);
  if (message === undefined) throw error;
  console.error(`sallimmang: ${message}`);
  process.exit(1);
}

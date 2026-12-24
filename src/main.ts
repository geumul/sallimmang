import { join } from 'node:path';
import { buildApp } from './app.ts';
import { beforeName, Copies } from './copies.ts';
import { listenErrorMessage } from './listen-error.ts';
import { ConfigError, loadConfig, type Config } from './config.ts';
import { openStore, SCHEMA_VERSION, StoreError, type Store } from './store.ts';
import { TimedPublishing } from './timed.ts';
import { VERSION } from './version.ts';
import { WordIndex } from './word-index.ts';

// Before anything can stop the start, so whoever asks for help can say which one it is.
console.log(`sallimmang ${VERSION}`);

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
  const folder = config.copies?.folder;
  store = openStore(config.dbPath, folder === undefined ? undefined : (layout) => {
    const to = join(folder, beforeName(layout, new Date()));
    // Said first: with a big file, or a disk that doesn't answer, this is what the start is waiting for.
    console.log(`sallimmang: copying ${config.dbPath} to ${to} before its layout changes.`);
    return to;
  });
} catch (error) {
  if (error instanceof StoreError) {
    console.error(`sallimmang: ${error.message}`);
    process.exit(1);
  }
  throw error;
}

if (store.layoutBefore !== undefined) {
  console.log(
    `sallimmang: ${config.dbPath} has a new layout now (schema ${store.layoutBefore} before, ${SCHEMA_VERSION} now). ` +
      "Everything's still in it, but an older sallimmang won't open it any more.",
  );
}

const copies = config.copies && new Copies(config.copies, (file) => store.copyTo(file), (line) => console.log(`sallimmang: ${line}`));
const index = new WordIndex(store);
const timed = new TimedPublishing(store, (line) => console.log(`sallimmang: ${line}`));
const app = buildApp({ store, index, password: config.password, url: config.url, logger: true, copies: () => copies?.notes ?? { on: false } });

async function shutdown(signal: string): Promise<void> {
  app.log.info(`${signal} received, shutting down`);
  copies?.stop();
  timed.stop();
  index.stop();
  await app.close();
  store.close();
  // process.exit waits for whatever is still reading a folder, and one that stopped answering never lets it go. The
  // database is closed, so there's nothing to lose.
  if (copies && !(await copies.canExit())) {
    console.log("sallimmang: the folder for the copies isn't answering, stopping without it.");
    process.kill(process.pid, 'SIGKILL');
  }
  process.exit(0);
}

process.once('SIGTERM', () => void shutdown('SIGTERM'));
process.once('SIGINT', () => void shutdown('SIGINT'));

try {
  await app.listen({ host: config.host, port: config.port });
  copies?.start();
  timed.start();
  index.start();
} catch (error) {
  const message = listenErrorMessage(error, config);
  if (message === undefined) throw error;
  console.error(`sallimmang: ${message}`);
  process.exit(1);
}

import Fastify, { type FastifyInstance } from 'fastify';
import { admin } from './admin.ts';
import { api } from './api.ts';
import type { Store } from './store.ts';

export type AppOptions = {
  store: Store;
  // The admin password, from config. The admin is the only way to make types and tokens in the browser.
  password: string;
  logger?: boolean;
  // Test-only: how long a wrong admin password waits. See admin.ts.
  wrongGuessDelayMs?: number;
};

export function buildApp(options: AppOptions): FastifyInstance {
  const app = Fastify({ logger: options.logger ?? false });

  app.get('/health', async () => ({ ok: true }));
  app.register(api, { prefix: '/api', store: options.store });
  app.register(admin, {
    prefix: '/admin',
    store: options.store,
    password: options.password,
    wrongGuessDelayMs: options.wrongGuessDelayMs,
  });

  return app;
}

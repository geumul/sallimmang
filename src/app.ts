import Fastify, { type FastifyInstance } from 'fastify';
import { api } from './api.ts';
import type { Store } from './store.ts';

export type AppOptions = {
  store: Store;
  logger?: boolean;
};

export function buildApp(options: AppOptions): FastifyInstance {
  const app = Fastify({ logger: options.logger ?? false });

  app.get('/health', async () => ({ ok: true }));
  app.register(api, { prefix: '/api', store: options.store });

  return app;
}

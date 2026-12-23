import Fastify, { type FastifyInstance } from 'fastify';
import { admin } from './admin.ts';
import { api } from './api.ts';
import { pictures } from './pictures.ts';
import type { CopyNotes } from './copies.ts';
import type { Store } from './store.ts';

export type AppOptions = {
  store: Store;
  // The admin password, from config. The admin is the only way to make types and tokens in the browser.
  password: string;
  logger?: boolean;
  // What the admin says about the nightly copies.
  copies?: () => CopyNotes;
  // Test-only: how long a wrong admin password waits. See admin.ts.
  wrongGuessDelayMs?: number;
};

export function buildApp(options: AppOptions): FastifyInstance {
  const app = Fastify({ logger: options.logger ?? false });

  app.get('/health', async () => ({ ok: true }));
  // The address in the log is the one people open first, and there's nothing at it but the way in.
  app.get('/', async (_request, reply) => reply.redirect('/admin', 303));
  app.register(api, { prefix: '/api', store: options.store });
  app.register(pictures, { prefix: '/pictures', store: options.store });
  app.register(admin, {
    prefix: '/admin',
    store: options.store,
    password: options.password,
    copies: options.copies,
    wrongGuessDelayMs: options.wrongGuessDelayMs,
  });

  return app;
}

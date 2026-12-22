import Fastify, { type FastifyInstance } from 'fastify';

export type AppOptions = {
  logger?: boolean;
};

export function buildApp(options: AppOptions = {}): FastifyInstance {
  const app = Fastify({ logger: options.logger ?? false });

  app.get('/health', async () => ({ ok: true }));

  return app;
}

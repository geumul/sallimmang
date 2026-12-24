import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify';
import { admin } from './admin.ts';
import { LINK_PATH } from './admin-login.ts';
import { api } from './api.ts';
import { pictures } from './pictures.ts';
import type { CopyNotes } from './copies.ts';
import type { Store } from './store.ts';
import type { WordIndex } from './word-index.ts';

export type AppOptions = {
  store: Store;
  // The admin password, from config. The admin is the only way to make types and tokens in the browser.
  password: string;
  logger?: boolean;
  // Where a website's visitors reach us, from config.
  url?: string | undefined;
  // Makes a search quick. Without it, one reads every entry.
  index?: WordIndex;
  // What the admin says about the nightly copies.
  copies?: () => CopyNotes;
  // Test-only: how long a wrong admin password waits. See admin.ts.
  wrongGuessDelayMs?: number;
};

export function buildApp(options: AppOptions): FastifyInstance {
  const app = Fastify({ logger: options.logger === true && { serializers: { req: loggedRequest } } });

  // Whoever is still being answered at a stop has a browser that keeps the connection for the next click, and the server
  // would wait 72 seconds for that. 1 ms and not 0, because 0 is no limit. What was idle already is closed by the stop itself.
  app.addHook('preClose', async () => {
    app.server.keepAliveTimeout = 1;
  });

  app.get('/health', async () => ({ ok: true }));
  // The address in the log is the one people open first, and there's nothing at it but the way in.
  app.get('/', async (_request, reply) => reply.redirect('/admin', 303));
  // Fastify's own writes the address into the log, and that can be a link with a typo in front of its secret.
  app.setNotFoundHandler((_request, reply) => reply.code(404).send({ message: 'Not found', error: 'Not Found', statusCode: 404 }));
  app.register(api, { prefix: '/api', store: options.store, url: options.url });
  app.register(pictures, { prefix: '/pictures', store: options.store });
  app.register(admin, {
    prefix: '/admin',
    store: options.store,
    password: options.password,
    index: options.index,
    copies: options.copies,
    wrongGuessDelayMs: options.wrongGuessDelayMs,
  });

  return app;
}

// What Fastify logs of a request, but without the secret of a link to set a password with: whoever reads the log could use
// it first. Whatever comes after the path goes. And a link that's slightly off doesn't use it up, so anything as long as a
// secret goes too, wherever it is in the address.
function loggedRequest(request: FastifyRequest) {
  const at = request.url.toLowerCase().indexOf(LINK_PATH);
  const url = at === -1 ? request.url : `${request.url.slice(0, at + LINK_PATH.length)}[left out]`;
  return {
    method: request.method,
    url: url.replace(LONG, '[left out]'),
    host: request.host,
    remoteAddress: request.ip,
    remotePort: request.socket?.remotePort,
  };
}

// A secret is 43 of these. Any of them can be written as a % and two digits.
const LONG = /(?:[\w-]|%[\da-f]{2}){40,}/gi;

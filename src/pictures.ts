// The public address of a picture (#120). No token: a plain <img> can't send one, so the address is the secret, long and
// random. It answers only while the picture is on an entry that's there, in a field that isn't removed, and that's looked
// up every time. The path is for keeps, like the API's (rule 13).
//
// A preview token (#248) gets the ones that aren't published too, for a server to pass on. Never from a web page.

import type { FastifyInstance, FastifyRequest } from 'fastify';
import { fromThisSite } from './from-this-site.ts';
import { previewPicture } from './preview.ts';
import { canOpen, type Store } from './store.ts';
import { findToken } from './tokens.ts';

// Where one is, under whatever this sallimmang is called.
export const pictureUrl = (id: string): string => `/pictures/${id}`;

export async function pictures(app: FastifyInstance, { store }: { store: Store }): Promise<void> {
  app.get<{ Params: { id: string } }>('/:id', async (request, reply) => {
    // Kept by a browser, but asked about every time: the entry may be deleted by now, or brought back.
    reply.header('cache-control', 'no-cache').header('x-content-type-options', 'nosniff');
    // As in the API: a name that was ignored could be given a meaning later.
    const unknown = Object.keys(request.query as object)[0];
    if (unknown !== undefined) {
      return reply.code(400).type('text/plain; charset=utf-8').send(`There is no "?${unknown}=" here. Take it out of the address.`);
    }
    const { id } = request.params;
    const picture = store.publicPicture(id);
    if (!picture) {
      const unpublished = forPreview(store, request, id);
      if (unpublished) return reply.header('cache-control', 'no-store').type(unpublished.mime).send(unpublished.bytes);
      return reply
        .code(404)
        .type('text/plain; charset=utf-8')
        .send('There is no picture at this address. It may have been replaced or removed, or its entry deleted. Read the entry again for the address it has now.');
    }
    // A picture's bytes never change under its address, so having the address is having them.
    const etag = `"${id}"`;
    reply.header('etag', etag);
    if (request.headers['if-none-match']?.includes(etag)) return reply.code(304).send();
    return reply.type(picture.mime).send(picture.bytes);
  });
}

// What isn't public, to a server with a preview token that opens the type.
function forPreview(store: Store, request: FastifyRequest, id: string): { mime: string; bytes: Buffer } | undefined {
  const secret = /^Bearer +(\S+) *$/i.exec(request.headers.authorization ?? '')?.[1];
  const token = secret === undefined ? undefined : findToken(store, secret);
  if (!token?.preview || (request.headers.origin !== undefined && !fromThisSite(request))) return undefined;
  return previewPicture(store, id, (type) => canOpen(token.types, type));
}

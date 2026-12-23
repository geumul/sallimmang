// The public address of a picture (#120). No token: a plain <img> can't send one, so the address is the secret, long and
// random. It answers only while the picture is on an entry that's there, in a field that isn't removed, and that's looked
// up every time. The path is for keeps, like the API's (rule 13).

import type { FastifyInstance } from 'fastify';
import type { Store } from './store.ts';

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

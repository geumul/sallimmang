import type { FastifyRequest } from 'fastify';

// Sec-Fetch-Site is the browser's own word on where a form came from, and a page can't change it. It's also the only one
// that holds behind an https proxy: Origin says https and we only see http, and some proxies put another Host on it.
//
// Not every browser sends it: old ones, and any over plain http to another machine. Then Origin has to be our address.
// Neither present means the request didn't come from a browser form, so it's refused too.
export function fromThisSite(request: FastifyRequest): boolean {
  if (request.headers['sec-fetch-site'] === 'same-origin') return true;
  const origin = request.headers.origin;
  if (origin !== undefined) return origin === `${request.protocol}://${request.headers.host}`;
  return request.headers['sec-fetch-site'] === 'none';
}

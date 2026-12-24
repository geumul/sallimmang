import type { FastifyRequest } from 'fastify';

// This sallimmang's address as the person's browser has it, for what we hand them to use somewhere else (#120). The page
// their link was on says it, also behind a proxy that puts another Host on what it passes on. Only one of our own pages is
// believed: another site's link sends no path, unless it goes out of its way to, and then Sec-Fetch-Site gives it away.
export function ownAddress(request: FastifyRequest): string {
  const from = URL.parse(request.headers.referer ?? '');
  const site = request.headers['sec-fetch-site'];
  if (from?.pathname.startsWith('/admin/') && (site === undefined || site === 'same-origin')) return from.origin;
  return `${request.protocol}://${request.headers.host}`;
}

// The address a script reached us at, for the HTML it puts in a website (#180). Behind a proxy that does the https we only
// see http, and the proxy says which it was. Only the answer to whoever said so is made with it.
export function apiAddress(request: FastifyRequest): string {
  const https = String(request.headers['x-forwarded-proto'] ?? '').split(',', 1)[0]!.trim() === 'https';
  return `${https ? 'https' : request.protocol}://${request.headers.host}`;
}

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

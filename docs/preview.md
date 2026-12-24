# A preview page

To see on your own site what's saved and not published, the site needs a page that reads with a preview token. Here is one for
the recipe from the [Quickstart](../README.md#quickstart). It asks for a login before it shows anything, pictures included, because
whoever gets past that sees what you haven't published.

First, in the admin: under **Setup**, open **Recipe**, tick **Let people save without publishing**, and in **Preview page
address** type `http://127.0.0.1:4000/preview?id={id}`, the address of the page below. Save. Then under **Tokens** make one
with **Preview** and Recipe ticked, and copy it. Once the page is on a server, change the address to that one.

Save this as `preview.mjs`:

```js
import { createHash, timingSafeEqual } from 'node:crypto';
import { createServer } from 'node:http';

const { SALLIMMANG = 'http://127.0.0.1:3000', PREVIEW_TOKEN, PREVIEW_LOGIN = '', PREVIEW_PORT = 4000 } = process.env;
if (!PREVIEW_TOKEN || !/^[^:]+:.{12,}$/.test(PREVIEW_LOGIN)) {
  throw new Error('Set PREVIEW_TOKEN, and PREVIEW_LOGIN as name:password with 12 or more characters in the password.');
}

const hash = (text) => createHash('sha256').update(text).digest();
const loggedIn = hash(`Basic ${Buffer.from(PREVIEW_LOGIN).toString('base64')}`);
const escape = (text) => String(text ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const ask = (path) => fetch(SALLIMMANG + path, { headers: { authorization: `Bearer ${PREVIEW_TOKEN}` } });

// Your site's own layout goes here. Anything can be empty, a required field too.
const page = ({ data, html, unpublished }) => `<!doctype html>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width">
<title>Preview</title>
${unpublished ? '<p><strong>Preview: not published</strong></p>' : ''}
<h1>${escape(data.title ?? 'No title yet')}</h1>
${data.cook_time == null ? '' : `<p>${escape(data.cook_time)} minutes</p>`}
${data.photo ? `<img src="/preview${escape(data.photo.url)}" alt="${escape(data.photo.description)}" style="max-width: 100%">` : ''}
${html?.method?.replace(/src="[^"]*(\/pictures\/[\w-]+)"/g, 'src="/preview$1"') ?? `<p style="white-space: pre-wrap">${escape(data.method)}</p>`}`;

createServer(async (request, response) => {
  const send = (status, body, type = 'text/html; charset=utf-8', more = {}) => {
    // Nothing may keep a copy, and search engines are told to stay out.
    response.writeHead(status, { 'content-type': type, 'cache-control': 'no-store', 'x-robots-tag': 'noindex', ...more });
    response.end(body);
  };
  // The login comes first, before anything else is looked at.
  if (!timingSafeEqual(hash(request.headers.authorization ?? ''), loggedIn)) {
    return send(401, 'Log in to see this.', 'text/plain', { 'www-authenticate': 'Basic realm="preview", charset="UTF-8"' });
  }
  try {
    const { pathname, searchParams } = new URL(request.url, 'http://preview');
    // Pictures, and only pictures: an unpublished one is there only for whoever has the token.
    const picture = /^\/preview(\/pictures\/[\w-]+)$/.exec(pathname);
    if (picture) {
      const got = await ask(picture[1]);
      return send(got.status, Buffer.from(await got.arrayBuffer()), got.headers.get('content-type'));
    }
    const id = searchParams.get('id') ?? '';
    if (pathname !== '/preview' || !/^[0-9a-f-]{36}$/.test(id)) return send(404, 'Nothing here.');
    const got = await ask(`/api/types/recipe/entries/${id}`);
    const entry = await got.json();
    return send(got.status, got.ok ? page(entry) : escape(entry.error.message));
  } catch (error) {
    console.error(error);
    return send(502, "Can't read from sallimmang. Is it running?");
  }
}).listen(PREVIEW_PORT, '127.0.0.1', () => console.log(`Preview on http://127.0.0.1:${PREVIEW_PORT}/preview`));
```

Start it in a second terminal, with your token, and a password of your own where it says `change-me`. It has to be 12
characters or more: `change-me` is too short on purpose, so it can't be left in.

Mac and Linux:

```
PREVIEW_TOKEN=paste-it-here PREVIEW_LOGIN=editors:change-me node preview.mjs
```

Windows, in PowerShell:

```
$env:PREVIEW_TOKEN='paste-it-here'; $env:PREVIEW_LOGIN='editors:change-me'; node preview.mjs
```

Change something on a recipe and press **Save, don't publish**. On that recipe's page, **Preview what's saved** opens the
page in a new tab. Log in as `editors` with your password.

**For other people to open it**, it has to be on `https`, like anything with a password. Behind the Caddy from
[Put it on a server](server.md), give it a name of its own that points at the server, such as
`preview.example.com`, add this to `/etc/caddy/Caddyfile` and run `sudo systemctl reload caddy`:

```
preview.example.com {
    reverse_proxy 127.0.0.1:4000
}
```

Keep `preview.mjs` running the way you keep the rest of your site running. When somebody leaves who knew the password,
change it and start it again.

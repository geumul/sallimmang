// The preview page in docs/preview.md (#248) is code somebody runs as it stands, so it's run here as it stands.

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer, type AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { addWaiting } from '../src/publishing.ts';
import { issueToken } from '../src/tokens.ts';
import { createType } from '../src/types.ts';
import { world } from './world.ts';

async function freePort(): Promise<number> {
  const server = createServer().listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address() as AddressInfo;
  server.close();
  return port;
}

// The first block of JavaScript after the line that says where to save it.
function fromReadme(): string {
  const readme = readFileSync(new URL('../docs/preview.md', import.meta.url), 'utf8').replaceAll('\r\n', '\n');
  const code = /Save this as `preview\.mjs`:\n\n```js\n(.*?)\n```/s.exec(readme)?.[1];
  assert.ok(code, 'docs/preview.md has no preview.mjs');
  return code;
}

async function preview(t: TestContext) {
  const { store, app } = await world(t);
  assert.ok(
    createType(store, {
      label: 'Dinner',
      key: 'dinner',
      publishing: true,
      fields: [
        { label: 'Title', kind: 'text', required: true },
        { label: 'Cook time', kind: 'number', required: false },
        { label: 'Method', kind: 'long_text', required: false },
        { label: 'Photo', kind: 'picture', required: false },
        { label: 'Story', kind: 'rich_text', required: false },
      ],
    }).ok,
  );
  const sallimmang = await app.listen({ host: '127.0.0.1', port: 0 });
  const file = join(mkdtempSync(join(tmpdir(), 'sallimmang-preview-')), 'preview.mjs');
  // The world has a Recipe type already, without these fields.
  // And its `method` is long text: the line that shows formatted text is tried on `story`.
  writeFileSync(file, fromReadme().replace('/types/recipe/', '/types/dinner/').replace('html?.method?.', 'html?.story?.'));
  const port = await freePort();
  const token = issueToken(store, { name: 'preview', access: 'read', preview: true, types: ['dinner'] }).secret;
  const child = spawn(process.execPath, [file], {
    env: { ...process.env, SALLIMMANG: sallimmang, PREVIEW_TOKEN: token, PREVIEW_LOGIN: 'editors:a-long-password', PREVIEW_PORT: String(port) },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  t.after(() => child.kill());
  await once(child.stdout, 'data');

  const get = async (path: string, login: string | null = 'editors:a-long-password') => {
    const headers: Record<string, string> = login === null ? {} : { authorization: `Basic ${Buffer.from(login).toString('base64')}` };
    const res = await fetch(`http://127.0.0.1:${port}${path}`, { headers });
    return { status: res.status, headers: res.headers, body: await res.text() };
  };
  return { store, get };
}

test("the README's preview page shows what isn't published, pictures too, and only after a login", async (t) => {
  const { store, get } = await preview(t);
  const photo = store.holdPicture('dinner', 'photo', { mime: 'image/jpeg', width: 4, height: 3, bytes: Buffer.from('draft') });
  // No title: a required box can be empty before it's published.
  const made = addWaiting(store, 'dinner', { method: 'Stir <well> & "wait"', photo: { id: photo, description: 'Dal' } });
  assert.ok(made.ok, JSON.stringify(made));

  const page = await get(`/preview?id=${made.id}`);
  assert.equal(page.status, 200);
  assert.equal(page.headers.get('cache-control'), 'no-store');
  assert.equal(page.headers.get('x-robots-tag'), 'noindex');
  assert.match(page.body, /Preview: not published/);
  assert.match(page.body, /<h1>No title yet<\/h1>/);
  assert.match(page.body, /Stir &#60;well&#62; &#38; &#34;wait&#34;/);
  const picture = /src="(\/preview\/pictures\/[^"]+)"/.exec(page.body)?.[1];
  assert.ok(picture, page.body);
  const got = await get(picture);
  assert.deepEqual([got.status, got.body, got.headers.get('cache-control')], [200, 'draft', 'no-store']);

  const shut: string[] = [`/preview?id=${made.id}`, picture, '/preview'];
  for (const login of [null, 'editors:a-long-passwore', 'a-long-password']) {
    for (const path of shut) {
      const refused = await get(path, login);
      assert.deepEqual([refused.status, refused.body], [401, 'Log in to see this.'], `${login} ${path}`);
    }
  }
  // A picture in formatted text comes with sallimmang's own address, which wants the token. It goes through the page too.
  const inText = store.holdPicture('dinner', 'story', { mime: 'image/jpeg', width: 4, height: 3, bytes: Buffer.from('in the text') });
  const told = addWaiting(store, 'dinner', { story: `![Dal](picture:${inText}) Tonight.` });
  assert.ok(told.ok, JSON.stringify(told));
  const story = await get(`/preview?id=${told.id}`);
  assert.ok(story.body.includes(`<img src="/preview/pictures/${inText}" alt="Dal"`), story.body);
  assert.equal((await get(`/preview/pictures/${inText}`)).body, 'in the text');

  // It passes on pictures and one kind of entry, not whatever it's asked for.
  const others: string[] = ['/preview/api/types', '/preview/pictures/../api/types', '/preview?id=..%2F..%2Ftypes'];
  for (const path of others) assert.equal((await get(path)).status, 404, path);
});

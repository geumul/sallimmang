// Done check 5 of the first slice (issue #9): two saves on the same version. On the real server, over HTTP: the second
// is refused, the first is intact, and in the form the second person's text is still there.

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { issueToken } from '../src/tokens.ts';
import { createType } from '../src/types.ts';
import { start, withStore } from './server.ts';

const api = '/api/types/recipe/entries';
const admin = '/admin/types/recipe/entries';

async function setUp(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'sallimmang-stale-save-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'data.sqlite');
  const secret = withStore(file, (store) => {
    const made = createType(store, {
      label: 'Recipe',
      fields: [
        { label: 'Title', kind: 'text', required: true },
        { label: 'Steps', kind: 'long_text', required: false },
      ],
    });
    assert.ok(made.ok);
    return issueToken(store, { name: 'script', access: 'read+write', types: 'every' }).secret;
  });
  const server = await start(t, file);
  const made = await server.call(secret, 'POST', api, { data: { title: 'Dal', steps: 'Boil.' } });
  assert.equal(made.status, 201);
  const id: string = made.body.id;
  const stored = async () => (await server.call(secret, 'GET', `${api}/${id}`)).body;
  const patch = (version: number, data: Record<string, unknown>) =>
    server.call(secret, 'PATCH', `${api}/${id}`, { version, data });

  // One person in one browser: logs in, and sends forms the way a browser does.
  async function person() {
    let cookie = '';
    const send = async (path: string, form?: Record<string, string>) => {
      const res = await fetch(server.base + path, {
        method: form ? 'POST' : 'GET',
        headers: { origin: server.base, cookie },
        body: form && new URLSearchParams(form),
        redirect: 'manual',
      });
      return { status: res.status, headers: res.headers, html: await res.text() };
    };
    const login = await send('/admin/login', { password: 'pw' });
    cookie = login.headers.getSetCookie()[0]?.split(';')[0] ?? '';
    assert.match(cookie, /^sallimmang_admin=/);
    return { send };
  }

  return { id, stored, patch, person };
}

// What the form on a page would send if its button were pressed now.
function formOn(html: string): Record<string, string> {
  const version = html.match(/name="version" value="([^"]*)"/)?.[1];
  const title = html.match(/name="f_title"[^>]* value="([^"]*)"/)?.[1];
  const steps = html.match(/<textarea[^>]*name="f_steps"[^>]*>\n([^<]*)<\/textarea>/)?.[1];
  assert.ok(version !== undefined && title !== undefined && steps !== undefined, html);
  return { version, f_title: title, f_steps: steps };
}

test('two people save the same entry from the form: the second is refused and keeps their text', async (t) => {
  const { id, stored, person } = await setUp(t);
  const page = `${admin}/${id}`;
  const first = await person();
  const second = await person();
  const firstForm = formOn((await first.send(page)).html);
  const secondForm = formOn((await second.send(page)).html);
  assert.deepEqual(firstForm, secondForm);

  const saved = await first.send(page, { ...firstForm, f_steps: 'Boil. Stir.' });
  assert.equal(saved.status, 303);
  const afterFirst = await stored();
  assert.deepEqual(afterFirst.data, { title: 'Dal', steps: 'Boil. Stir.' });

  const typed = { ...secondForm, f_title: 'Dal, my way', f_steps: 'Fry the cumin first.' };
  const refused = await second.send(page, typed);
  assert.equal(refused.status, 422);
  assert.match(refused.html, /<div role="alert" tabindex="-1" autofocus>/);
  assert.match(refused.html, /Someone saved this entry after you opened it, so your change was not saved\./);
  assert.match(refused.html, /<dd>Boil\. Stir\.<\/dd>/, 'what the first one saved is shown');
  // Everything they typed is still in the form, and so is the old version: pressing Save again is refused again.
  assert.deepEqual(formOn(refused.html), typed);
  const again = await second.send(page, formOn(refused.html));
  assert.equal(again.status, 422);
  assert.deepEqual(formOn(again.html), typed);
  assert.deepEqual(await stored(), afterFirst, 'the first save is intact, version and time included');

  // What the refusal says to do: open the entry as it is now, make the change again there.
  const link = refused.html.match(/<a href="([^"]+)"[^>]*>Open the entry as it is now/)?.[1];
  assert.ok(link, 'a link to the entry as it is now');
  const now = formOn((await second.send(link)).html);
  assert.equal(now.f_steps, 'Boil. Stir.');
  assert.equal((await second.send(link, { ...now, f_steps: 'Fry the cumin. Boil. Stir.' })).status, 303);
  assert.deepEqual((await stored()).data, { title: 'Dal', steps: 'Fry the cumin. Boil. Stir.' });
});

test('a script and a person save the same entry: whoever is second is refused', async (t) => {
  const { id, stored, patch, person } = await setUp(t);
  const page = `${admin}/${id}`;
  const { send } = await person();

  const opened = formOn((await send(page)).html);
  assert.equal((await patch(Number(opened.version), { steps: 'From the script.' })).status, 200);
  const afterScript = await stored();
  const typed = { ...opened, f_steps: 'From the form.' };
  const form = await send(page, typed);
  assert.equal(form.status, 422);
  assert.deepEqual(formOn(form.html), typed);
  assert.deepEqual(await stored(), afterScript);

  const fresh = formOn((await send(page)).html);
  assert.equal((await send(page, { ...fresh, f_steps: 'From the form.' })).status, 303);
  const afterForm = await stored();
  const script = await patch(Number(fresh.version), { title: 'From the script' });
  assert.equal(script.status, 409);
  assert.match(script.body.error.message, /^Not saved: /);
  assert.deepEqual(await stored(), afterForm);
});

test('twenty saves on one version at the same moment: one goes in, nineteen are refused', async (t) => {
  const { stored, patch } = await setUp(t);
  const { version } = await stored();
  const results = await Promise.all(Array.from({ length: 20 }, (_, i) => patch(version, { steps: `Cook ${i}.` })));
  assert.deepEqual(results.map((res) => res.status).sort(), [200, ...Array(19).fill(409)]);
  const now = await stored();
  assert.deepEqual(now, results.find((res) => res.status === 200)?.body);
  assert.equal(now.version, version + 1);
});

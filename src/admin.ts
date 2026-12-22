// The admin: log in with the one password, describe types, make and revoke tokens. It's a set of HTML forms
// that work without JavaScript. It writes through the same type rules and token code as the API, so the
// admin gets no private door.
//
// Sessions live in memory: a restart logs everyone out, which is fine for one admin on one machine. A form sent after
// that isn't saved, but it isn't lost either: the answer holds what was sent (see loggedOutPage).

import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type { FastifyError, FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import {
  brokenPage,
  homePage,
  loadTypesPage,
  loadTypesPreviewPage,
  loadTypesRefusedPage,
  loggedOutPage,
  loginPage,
  notFoundPage,
  refusedOriginPage,
  tokensPage,
  tooBigPage,
  NOTICE_ENTRIES,
  typeFormPage,
  type FieldRow,
  type Notice,
  type TypeDraft,
} from './admin-pages.ts';
import {
  LIST_SHOWN,
  blankValues,
  entryDeletePage,
  entryFormPage,
  entryGonePage,
  entryListPage,
  entryName,
  readEntryForm,
  valuesOf,
  versionSent,
  type EntryFailure,
} from './admin-entries.ts';
import { createEntry, deleteEntry, updateEntry } from './entries.ts';
import type { Html } from './html.ts';
import type { Store, TypeRecord } from './store.ts';
import { issueToken } from './tokens.ts';
import { loadTypes, readTypeFile, tryTypes, writeTypeFile, type LoadResult, type Seen } from './type-file.ts';
import { changeType, createType, type FieldChange, type RuleResult } from './types.ts';

const SESSION_COOKIE = 'sallimmang_admin';
const LOGIN_PATH = '/admin/login';
const LOGOUT_PATH = '/admin/logout';
const LOAD_PATH = '/admin/load-types';

export type AdminOptions = {
  store: Store;
  password: string;
  // After a wrong password, every login attempt is refused without being checked for this many milliseconds
  // times how many wrong ones in a row there have been, up to ten. Tests set it to 0.
  wrongGuessDelayMs?: number;
};

export async function admin(app: FastifyInstance, options: AdminOptions): Promise<void> {
  const { store } = options;
  const expected = digest(options.password);
  const guessDelayMs = options.wrongGuessDelayMs ?? 1000;
  const sessions = new Set<string>();
  let wrongInARow = 0;
  let lockedUntil = 0;

  // Forms are plain URL-encoded text, read into URLSearchParams.
  app.addContentTypeParser('application/x-www-form-urlencoded', { parseAs: 'string' }, (_request, body, done) => {
    done(null, new URLSearchParams(String(body)));
  });

  // The one form with a file in it. It becomes an ordinary form with the file's text in the box, so everything that
  // handles forms handles this one, being logged out halfway included.
  app.addContentTypeParser('multipart/form-data', { parseAs: 'buffer' }, async (request: FastifyRequest, body: Buffer) => {
    if (pathOf(request) !== LOAD_PATH) return new URLSearchParams();
    return fileForm(request.headers['content-type'] ?? '', body);
  });

  app.addHook('onRequest', async (request, reply) => {
    reply.header('cache-control', 'no-store');
    reply.header(
      'content-security-policy',
      "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'",
    );
    reply.header('x-content-type-options', 'nosniff');

    // A form posted from another site is refused before anything else looks at it.
    if (request.method === 'POST' && !fromThisSite(request)) {
      return sendHtml(reply, 403, refusedOriginPage());
    }
    if (pathOf(request) === LOGIN_PATH || request.method === 'POST') return;
    if (!sessionOf(request)) return reply.redirect(LOGIN_PATH, 303);
  });

  // A POST is checked here and not above, because its body has been read by now and can be handed back.
  app.addHook('preHandler', async (request, reply) => {
    const path = pathOf(request);
    if (path === LOGIN_PATH || sessionOf(request)) return;
    if (path === LOGOUT_PATH) return reply.redirect(LOGIN_PATH, 303);
    return sendHtml(reply, 401, loggedOutPage(path, formOf(request)));
  });

  // A person is reading, so these are pages too, not the web server's JSON.
  app.setNotFoundHandler(async (_request, reply) => sendHtml(reply, 404, notFoundPage()));

  app.setErrorHandler<FastifyError>((error, request, reply) => {
    const signedIn = sessionOf(request) !== undefined;
    const status = error.statusCode ?? 500;
    if (status === 413) return sendHtml(reply, 413, tooBigPage(signedIn));
    if (status < 500) return reply.send(error);
    request.log.error(error);
    // What was typed is handed back, except a password.
    const path = pathOf(request);
    const again = request.method === 'POST' && path !== LOGIN_PATH ? { action: path, sent: formOf(request) } : undefined;
    return sendHtml(reply, 500, brokenPage(signedIn, again));
  });

  // Login

  app.get('/login', async (request, reply) => {
    if (sessionOf(request)) return reply.redirect('/admin', 303);
    return sendHtml(reply, 200, loginPage());
  });

  app.post('/login', async (request, reply) => {
    // While the wait after a wrong password runs, nothing is checked. A guesser gets one try per wait.
    if (Date.now() < lockedUntil) {
      return sendHtml(reply, 429, loginPage('Too many wrong passwords. Wait a few seconds and try again.'));
    }
    const given = formOf(request).get('password') ?? '';
    if (!passwordMatches(given)) {
      wrongInARow++;
      lockedUntil = Date.now() + guessDelayMs * Math.min(wrongInARow, 10);
      return sendHtml(reply, 401, loginPage("That password isn't right. Check it and try again."));
    }
    wrongInARow = 0;
    lockedUntil = 0;
    const session = randomBytes(32).toString('base64url');
    sessions.add(session);
    reply.header('set-cookie', `${SESSION_COOKIE}=${session}; HttpOnly; SameSite=Lax; Path=/admin`);
    return reply.redirect('/admin', 303);
  });

  app.post('/logout', async (request, reply) => {
    const session = sessionOf(request);
    if (session !== undefined) sessions.delete(session);
    reply.header('set-cookie', `${SESSION_COOKIE}=; HttpOnly; SameSite=Lax; Path=/admin; Max-Age=0`);
    return reply.redirect(LOGIN_PATH, 303);
  });

  function sessionOf(request: FastifyRequest): string | undefined {
    for (const part of (request.headers.cookie ?? '').split(';')) {
      const eq = part.indexOf('=');
      if (eq === -1 || part.slice(0, eq).trim() !== SESSION_COOKIE) continue;
      const value = part.slice(eq + 1).trim();
      return sessions.has(value) ? value : undefined;
    }
    return undefined;
  }

  function passwordMatches(given: string): boolean {
    return timingSafeEqual(digest(given), expected);
  }

  // Home and types

  app.get<{ Querystring: { loaded?: string } }>('/', async (request, reply) =>
    sendHtml(reply, 200, homePage(store.listTypes(), request.query.loaded === '1')),
  );

  app.get('/new-type', async (_request, reply) => sendHtml(reply, 200, typeFormPage(draftOfNew())));

  app.post('/types', async (request, reply) => {
    const sent = formOf(request);
    const draft = draftFromForm(undefined, sent);
    const result = createType(store, { key: sent.get('type_key') ?? undefined, label: draft.label, fields: changesOf(draft.rows) });
    return showOutcome(reply, result, draft);
  });

  app.get<{ Params: { key: string }; Querystring: { saved?: string } }>('/types/:key', async (request, reply) => {
    const current = store.getType(request.params.key);
    if (!current) return sendHtml(reply, 404, notFoundPage());
    return sendHtml(reply, 200, typeFormPage(draftOf(current), undefined, request.query.saved === '1'));
  });

  app.post<{ Params: { key: string } }>('/types/:key', async (request, reply) => {
    const current = store.getType(request.params.key);
    if (!current) return sendHtml(reply, 404, notFoundPage());
    const sent = formOf(request);
    const draft = draftFromForm(current, sent);
    const result = changeType(store, current.key, {
      version: draft.version,
      // A frozen type's form doesn't send its key, so this is undefined and the key stays put. If the form was
      // opened before the first entry, the typed key is sent and the rules refuse it.
      key: sent.get('type_key') ?? undefined,
      label: draft.label,
      fields: changesOf(draft.rows),
    });
    return showOutcome(reply, result, draft);
  });

  // Turns a rule result into a page: the saved type, or the same form again with what was typed and why.
  function showOutcome(reply: FastifyReply, result: RuleResult, draft: TypeDraft) {
    if (result.ok) return reply.redirect(`/admin/types/${result.type.key}?saved=1`, 303);
    const stale = draft.current !== undefined && draft.version !== draft.current.version;
    const failure: Notice = { message: result.message, stale, ...namedEntries(store, draft.current, result.entries) };
    return sendHtml(reply, 422, typeFormPage(draft, failure));
  }

  // Types as a file, to take to another sallimmang. See type-file.ts.

  app.get<{ Querystring: { type?: string } }>('/type-file', async (request, reply) => {
    const key = request.query.type;
    const types = key === undefined ? store.listTypes() : [store.getType(String(key))].filter((type) => type !== undefined);
    if (types.length === 0) return sendHtml(reply, 404, notFoundPage());
    // A type's key is only letters, numbers and underscores, so it's safe in a file name.
    const name = key === undefined ? 'types' : types[0]!.key;
    return reply
      .type('application/json; charset=utf-8')
      .header('content-disposition', `attachment; filename="${name}.sallimmang.json"`)
      .send(writeTypeFile(types));
  });

  app.get('/load-types', async (_request, reply) => sendHtml(reply, 200, loadTypesPage()));

  app.post('/load-types', async (request, reply) => {
    const text = formOf(request).get('file') ?? '';
    if (text.trim() === '') return sendHtml(reply, 422, loadTypesPage('No file was picked, or it was empty. Pick one, then press the button again.'));
    const file = readTypeFile(text);
    if (!file.ok) return sendHtml(reply, 422, loadTypesPage(file.message));
    return showLoad(reply, 200, text, tryTypes(store, file.types));
  });

  app.post('/load-types/yes', async (request, reply) => {
    const sent = formOf(request);
    const text = sent.get('file') ?? '';
    const file = readTypeFile(text);
    if (!file.ok) return sendHtml(reply, 422, loadTypesPage(file.message));
    const result = loadTypes(store, file.types, seenIn(sent.get('seen')));
    if (result.ok) return reply.redirect('/admin?loaded=1', 303);
    if (result.reason === 'stale') return showLoad(reply, 422, text, tryTypes(store, file.types), true);
    return showLoad(reply, 422, text, result);
  });

  // What a file would do, or why it can't.
  function showLoad(reply: FastifyReply, status: number, text: string, result: LoadResult, stale = false) {
    if (result.ok) return sendHtml(reply, status, loadTypesPreviewPage(text, JSON.stringify(result.seen), result.types, stale));
    const refused = result.reason === 'refused' ? result.refused : [];
    return sendHtml(
      reply,
      422,
      loadTypesRefusedPage(
        refused.map((type) => ({
          typeKey: type.key,
          label: type.label,
          notice: { message: type.message, ...namedEntries(store, store.getType(type.key), type.entries) },
        })),
      ),
    );
  }

  // Entries. Each write goes through entries.ts, the same code the API uses.

  app.get<{ Params: { key: string }; Querystring: { deleted?: string; before?: string } }>(
    '/types/:key/entries',
    async (request, reply) => {
      const type = store.getType(request.params.key);
      if (!type) return sendHtml(reply, 404, notFoundPage());
      // The cursor is the `next` of the page before; anything else is not a cursor, so the newest page is shown.
      const before = /^\d+$/.test(request.query.before ?? '') ? Number(request.query.before) : undefined;
      const safe = before !== undefined && Number.isSafeInteger(before) ? before : undefined;
      const page = store.listEntries(type.key, { limit: LIST_SHOWN, before: safe });
      const notes = { deleted: request.query.deleted === '1' };
      return sendHtml(reply, 200, entryListPage(type, page, store.countEntries(type.key), notes));
    },
  );

  app.get<{ Params: { key: string } }>('/types/:key/entries/new', async (request, reply) => {
    const type = store.getType(request.params.key);
    if (!type) return sendHtml(reply, 404, notFoundPage());
    return sendHtml(reply, 200, entryFormPage({ type, values: blankValues(type), version: 0 }));
  });

  app.post<{ Params: { key: string } }>('/types/:key/entries', async (request, reply) => {
    const type = store.getType(request.params.key);
    if (!type) return sendHtml(reply, 404, notFoundPage());
    const { values, data, lost } = readEntryForm(type, formOf(request));
    if (lost.length > 0) return sendHtml(reply, 422, entryFormPage({ type, values, version: 0, failure: lostFailure(lost) }));
    const result = createEntry(store, type.key, data);
    if (result.ok) return reply.redirect(`/admin/types/${type.key}/entries/${result.entry.id}?saved=1`, 303);
    if (result.reason !== 'invalid') return sendHtml(reply, 404, notFoundPage());
    const failure = { message: result.message, fields: result.fields };
    return sendHtml(reply, 422, entryFormPage({ type, values, version: 0, failure }));
  });

  app.get<{ Params: { key: string; id: string }; Querystring: { saved?: string } }>(
    '/types/:key/entries/:id',
    async (request, reply) => {
      const type = store.getType(request.params.key);
      if (!type) return sendHtml(reply, 404, notFoundPage());
      const entry = store.getEntry(type.key, request.params.id);
      if (!entry) return sendHtml(reply, 404, entryGonePage(type.key));
      const form = { type, entry, values: valuesOf(type, entry), version: entry.version, saved: request.query.saved === '1' };
      return sendHtml(reply, 200, entryFormPage(form));
    },
  );

  app.post<{ Params: { key: string; id: string } }>('/types/:key/entries/:id', async (request, reply) => {
    const type = store.getType(request.params.key);
    if (!type) return sendHtml(reply, 404, notFoundPage());
    const sent = formOf(request);
    const version = versionSent(sent);
    const stored = store.getEntry(type.key, request.params.id);
    // Gone since the form was opened: the typed text stays on the page, so it can be copied into a new entry.
    if (!stored) {
      const { values } = readEntryForm(type, sent);
      const failure: EntryFailure = {
        message: 'This entry was deleted while you were editing it, so nothing was saved. What you typed is still here. To keep it, press Add entry: it\'s saved as a new entry.',
        fields: [],
      };
      return sendHtml(reply, 422, entryFormPage({ type, values, version: 0, failure }));
    }
    const { values, data, lost } = readEntryForm(type, sent, stored);
    if (lost.length > 0) {
      return sendHtml(reply, 422, entryFormPage({ type, entry: stored, values, version, failure: lostFailure(lost) }));
    }
    const result = updateEntry(store, type.key, request.params.id, version, data);
    if (result.ok) return reply.redirect(`/admin/types/${type.key}/entries/${result.entry.id}?saved=1`, 303);
    if (result.reason === 'no-type') return sendHtml(reply, 404, notFoundPage());
    if (result.reason === 'no-entry') return sendHtml(reply, 404, entryGonePage(type.key));
    // The entry as it is now, so a stale form can show what someone else saved.
    const entry = store.getEntry(type.key, request.params.id);
    const failure: EntryFailure =
      result.reason === 'stale'
        ? { message: '', fields: [], stale: true, current: entry }
        : { message: result.message, fields: result.fields };
    return sendHtml(reply, 422, entryFormPage({ type, entry, values, version, failure }));
  });

  app.get<{ Params: { key: string; id: string } }>('/types/:key/entries/:id/delete', async (request, reply) => {
    const type = store.getType(request.params.key);
    if (!type) return sendHtml(reply, 404, notFoundPage());
    const entry = store.getEntry(type.key, request.params.id);
    if (!entry) return sendHtml(reply, 404, entryGonePage(type.key));
    return sendHtml(reply, 200, entryDeletePage(type, entry, entry.version, false));
  });

  app.post<{ Params: { key: string; id: string } }>('/types/:key/entries/:id/delete', async (request, reply) => {
    const type = store.getType(request.params.key);
    if (!type) return sendHtml(reply, 404, notFoundPage());
    const version = versionSent(formOf(request));
    const result = deleteEntry(store, type.key, request.params.id, version);
    if (result.ok) return reply.redirect(`/admin/types/${type.key}/entries?deleted=1`, 303);
    if (result.reason === 'no-type') return sendHtml(reply, 404, notFoundPage());
    const entry = store.getEntry(type.key, request.params.id);
    if (result.reason === 'no-entry' || !entry) return sendHtml(reply, 404, entryGonePage(type.key));
    return sendHtml(reply, 422, entryDeletePage(type, entry, version, true));
  });

  // Tokens

  app.get('/tokens', async (_request, reply) => sendHtml(reply, 200, tokensPage(store.listTokens(), {})));

  app.post('/tokens', async (request, reply) => {
    const sent = formOf(request);
    const name = (sent.get('name') ?? '').trim();
    const access = sent.get('access');
    if (name === '') {
      const message = 'A token needs a name, so you can tell it apart later. Give it one, like recipe site.';
      return sendHtml(reply, 422, tokensPage(store.listTokens(), { notice: { message } }));
    }
    if (access !== 'read' && access !== 'read+write') {
      const message = 'Choose read or read and write for this token.';
      return sendHtml(reply, 422, tokensPage(store.listTokens(), { notice: { message } }));
    }
    const { secret } = issueToken(store, { name, access });
    return sendHtml(reply, 200, tokensPage(store.listTokens(), { created: { name, secret } }));
  });

  app.post<{ Params: { id: string } }>('/tokens/:id/revoke', async (request, reply) => {
    const id = Number(request.params.id);
    if (Number.isSafeInteger(id)) store.deleteToken(id);
    return reply.redirect('/admin/tokens', 303);
  });
}

// Requests

function pathOf(request: FastifyRequest): string {
  return request.url.split('?')[0] ?? '';
}

// A browser sends Origin on every form post; Sec-Fetch-Site is the fallback. Neither present means the
// request didn't come from a browser form, so it's refused too.
function fromThisSite(request: FastifyRequest): boolean {
  const origin = request.headers.origin;
  if (origin !== undefined) return origin === `${request.protocol}://${request.headers.host}`;
  const site = request.headers['sec-fetch-site'];
  return site === 'same-origin' || site === 'none';
}

function formOf(request: FastifyRequest): URLSearchParams {
  return request.body instanceof URLSearchParams ? request.body : new URLSearchParams();
}

// The text of the file in an upload, as a form with one box. Anything we can't read comes out as an empty box, and the
// page asks for a file again. Response is Node's own multipart reader, so there's no package for it.
async function fileForm(contentType: string, body: Buffer): Promise<URLSearchParams> {
  try {
    const form = await new Response(new Uint8Array(body), { headers: { 'content-type': contentType } }).formData();
    const file = form.get('file');
    return new URLSearchParams({ file: typeof file === 'string' ? file : ((await file?.text()) ?? '') });
  } catch {
    return new URLSearchParams();
  }
}

// What the preview page noted about the types here. Anything else is nothing seen, which is refused as stale.
function seenIn(text: string | null): Seen {
  try {
    const seen: unknown = JSON.parse(text ?? '');
    return typeof seen === 'object' && seen !== null ? (seen as Seen) : {};
  } catch {
    return {};
  }
}

function sendHtml(reply: FastifyReply, status: number, page: Html) {
  return reply.code(status).type('text/html; charset=utf-8').send(page.value);
}

function digest(text: string): Buffer {
  return createHash('sha256').update(text).digest();
}

// Form reading

// A new type's form: no rows yet.
function draftOfNew(): TypeDraft {
  return { typeKey: '', label: '', version: 0, rows: [] };
}

// The form as a person opens it: every field as it is stored, visible ones kept, removed ones not brought back.
export function draftOf(current: TypeRecord): TypeDraft {
  return {
    current,
    typeKey: current.key,
    label: current.label,
    version: current.version,
    rows: current.fields.map((field) => ({
      from: field.key,
      key: field.key,
      label: field.label,
      kind: field.kind,
      required: field.required,
      hidden: field.hidden,
      checked: !field.hidden,
    })),
  };
}

// The form as it was sent: what was ticked and typed, so a refused change comes back as the person left it.
// Existing fields are read by their key. New fields come from the numbered `new_*` boxes; a new field with
// nothing typed in it is a blank row and is dropped.
export function draftFromForm(current: TypeRecord | undefined, sent: URLSearchParams): TypeDraft {
  const rows: FieldRow[] = [];
  for (const field of current?.fields ?? []) {
    const k = field.key;
    // What was typed, whatever the type is now. The rules refuse a key or kind change on a frozen type.
    rows.push({
      from: k,
      key: sent.get(`key_${k}`) ?? k,
      label: sent.get(`label_${k}`) ?? field.label,
      kind: sent.get(`kind_${k}`) ?? field.kind,
      required: sent.has(`required_${k}`),
      hidden: field.hidden,
      checked: sent.has(field.hidden ? `back_${k}` : `keep_${k}`),
    });
  }
  const numbers = new Set<number>();
  for (const name of sent.keys()) {
    const match = /^new_(?:label|key|kind|required)_(\d+)$/.exec(name);
    if (match) numbers.add(Number(match[1]));
  }
  for (const n of [...numbers].sort((a, b) => a - b)) {
    const label = sent.get(`new_label_${n}`) ?? '';
    const key = sent.get(`new_key_${n}`) ?? '';
    if (label.trim() === '' && key.trim() === '') continue;
    rows.push({
      key,
      label,
      kind: sent.get(`new_kind_${n}`) ?? 'text',
      required: sent.has(`new_required_${n}`),
      hidden: false,
      checked: true,
    });
  }
  // A version that is missing or isn't a number is NaN: the type rules refuse it as stale, which is the safe answer.
  const versionText = sent.get('version');
  return {
    current,
    typeKey: sent.get('type_key') ?? current?.key ?? '',
    label: sent.get('type_label') ?? current?.label ?? '',
    version: current === undefined ? 0 : versionText === null ? Number.NaN : Number(versionText),
    rows,
  };
}

// The field list the type rules read: kept or brought-back fields in form order, then new ones.
// A removed field is simply not listed.
export function changesOf(rows: readonly FieldRow[]): FieldChange[] {
  return rows
    .filter((row) => row.from === undefined || row.checked)
    .map((row) => {
      const change: FieldChange = { label: row.label, key: row.key, kind: row.kind, required: row.required };
      if (row.from !== undefined) change.from = row.from;
      return change;
    });
}

// A refusal for text typed into a field the type no longer has. The save is refused as a whole; pressing Save again
// sends the rest, since the form no longer has a box for that field.
function lostFailure(lost: { label: string; text: string }[]): EntryFailure {
  const names = lost.map((item) => `"${item.label}"`).join(', ');
  return {
    message:
      `Not saved: ${names} was removed from this type while this form was open, so there is nowhere to save what you typed for it. ` +
      'Copy that text if you want to keep it, then press Save again to save the rest.',
    fields: [],
    lost,
  };
}

// The entries that stop a type change, by name, at most NOTICE_ENTRIES of them. The rest are counted.
function namedEntries(store: Store, current: TypeRecord | undefined, ids: string[]): { entries: { id: string; name: string }[]; moreEntries: number } {
  const type = current ? store.getType(current.key) : undefined;
  const shown = ids.slice(0, NOTICE_ENTRIES).map((id) => {
    const entry = type ? store.getEntry(type.key, id) : undefined;
    return { id, name: type && entry ? entryName(type, entry) : id };
  });
  return { entries: shown, moreEntries: Math.max(0, ids.length - shown.length) };
}

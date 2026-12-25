// The JSON API. Its shape is agreed in issue #6, and other people's scripts depend on it, so it only grows (#126,
// rule 13 in CLAUDE.md).
// A refusal is { error: { message, fields } }, whether it comes from here or from Fastify reading the request.
// Where a script would do something different for two refusals with one status, there's an error.code too.
// The one exception is a URL so broken that Fastify can't route it.

import type { FastifyError, FastifyInstance, FastifyRequest } from 'fastify';
import { createEntry, deleteEntry, pointedSentence, updateEntry, type PointedAt, type Refusal } from './entries.ts';
import { textIn } from './entry-name.ts';
import { fromHtml, MOST_NESTED, MOST_TAGS, type How } from './from-html.ts';
import { apiAddress, fromThisSite } from './from-this-site.ts';
import { canOpen, type Data, type Entry, type Opens, type Store, type TypeRecord, type Writer } from './store.ts';
import { filtersOf, isFilter, markOf, sortOf, sortValueOf } from './filter.ts';
import { pictureUrl } from './pictures.ts';
import { htmlOfRich, isAddress } from './rich-text.ts';
import { previewOf } from './preview.ts';
import { PICTURE_MAX_BYTES, shrink, type Shrunk } from './shrink.ts';
import { findToken } from './tokens.ts';
import { isPicture, type FieldError } from './validate.ts';

const PAGE_SIZE = 50;
const PAGE_SIZE_MAX = 200;

// A code is for good once it's sent. Add one only where a script would act on it.
type Code = 'stale' | 'pointed_at' | 'unpublished' | 'busy';

class ApiError extends Error {
  readonly statusCode: number;
  readonly fields: FieldError[];
  // Not `code`: Fastify's own errors have one of those, and it stays ours to say which we send.
  readonly refusalCode: Code | undefined;

  constructor(statusCode: number, message: string, fields: FieldError[] = [], refusalCode?: Code) {
    super(message);
    this.statusCode = statusCode;
    this.fields = fields;
    this.refusalCode = refusalCode;
  }
}

// What a route takes after the "?", set in its config. Nothing, unless it says. 'its own' is a route that checks the
// names itself.
declare module 'fastify' {
  interface FastifyContextConfig {
    query?: readonly string[] | 'its own';
    // The body is a file and not JSON (#173).
    file?: boolean;
  }
}

type TypeParams = { type: string };
type EntryParams = { type: string; id: string };

export async function api(app: FastifyInstance, { store, url }: { store: Store; url?: string | undefined }): Promise<void> {
  // Where a website's visitors get pictures (#330): what whoever runs this says, or else wherever the script asked.
  const siteOf = (request: FastifyRequest): string => url ?? apiAddress(request);

  // JSON and nothing else. An empty body is no body, so a DELETE that says it sends JSON still works.
  const parseJson = app.getDefaultJsonParser('error', 'error');
  app.removeAllContentTypeParsers();
  // Taken as bytes: read as a string, anything that isn't UTF-8 turns into U+FFFD and would be saved like that.
  const utf8 = new TextDecoder('utf-8', { fatal: true });
  app.addContentTypeParser('application/json', { parseAs: 'buffer' }, (request, body, done) => {
    let text: string;
    try {
      text = utf8.decode(body as Buffer);
    } catch {
      done(new ApiError(400, "Not saved: the body isn't UTF-8, so some letters would be lost. Send it as UTF-8."));
      return;
    }
    if (text === '') done(null, undefined);
    else parseJson(request, text, done);
  });
  app.addContentTypeParser('*', { parseAs: 'string' }, (_request, body, done) => {
    if (body === '') done(null, undefined);
    else done(new ApiError(400, 'Send the body as JSON, with the header Content-Type: application/json.'));
  });

  // What each request's token opens. A request that somehow got no answer here opens nothing.
  const opened = new WeakMap<FastifyRequest, Opens>();
  const opensOf = (request: FastifyRequest): Opens => opened.get(request) ?? [];
  // The requests whose token reads what isn't published (#248).
  const previews = new WeakSet<FastifyRequest>();
  // The requests whose token can write. It's told that an entry is unpublished (#295), and no other is.
  const writable = new WeakSet<FastifyRequest>();
  // And who it writes as, for what's kept of an entry.
  const writers = new WeakMap<FastifyRequest, Writer>();

  // Before the body is read, so a caller without a token learns nothing else.
  app.addHook('onRequest', async (request, reply) => {
    // Any web page may ask, and read the answer, refusals too. The token is what lets it in: there's no cookie here that a
    // browser would send along by itself, so a list of allowed sites would keep nobody out.
    reply.header('access-control-allow-origin', '*');
    // Before a page's request the browser asks if it may, without the token. Everything may, so that a page that
    // can't do something is told why by us, and not blocked by the browser without a word.
    if (request.method === 'OPTIONS' && request.headers['access-control-request-method'] !== undefined) {
      reply.header('access-control-allow-methods', '*');
      reply.header('access-control-allow-headers', 'authorization, *');
      reply.header('access-control-max-age', '7200');
      return reply.code(204).send();
    }

    const secret = /^Bearer +(\S+) *$/i.exec(request.headers.authorization ?? '')?.[1];
    const token = secret === undefined ? undefined : findToken(store, secret);
    if (!token) {
      reply.header('www-authenticate', 'Bearer');
      throw new ApiError(
        401,
        secret === undefined
          ? 'Send a token, in the header: Authorization: Bearer <your token>.'
          : "This token isn't known here. It may have been revoked. Make a new one in the admin.",
      );
    }
    // Browsers say with Origin that a page is asking. A server that passes its own page's requests on sends that along too,
    // and there the token isn't in the page, so it counts as a server.
    const fromPage = request.headers.origin !== undefined && !fromThisSite(request);
    if (token.access === 'read+write' && fromPage) {
      throw new ApiError(
        403,
        "A read+write token doesn't work in a web page, because anyone who opens the page can copy it and change everything it opens. " +
          'In the page, use a read token. To change things, send them through a server of your own that keeps the read+write token. ' +
          'If it was your server that sent this, have it leave out the Origin header.',
      );
    }
    if (token.preview) {
      if (fromPage) {
        throw new ApiError(
          403,
          "A preview token doesn't work in a web page, because anyone who opens the page can copy it and read what isn't published. " +
            'Have your preview page\'s server read with it. If it was your server that sent this, have it leave out the Origin header.',
        );
      }
      // Nobody may keep what isn't published and hand it on.
      reply.header('cache-control', 'no-store');
      previews.add(request);
    }
    if (token.access !== 'read+write' && request.method !== 'GET' && request.method !== 'HEAD') {
      throw new ApiError(
        403,
        fromPage
          ? 'This token can only read. To change things from a web page, send them through a server of your own, with a read+write token that stays there.'
          : 'This token can only read. To change things, use a read+write token.',
      );
    }
    opened.set(request, token.types);
    if (token.access === 'read+write') writable.add(request);
    writers.set(request, { token: token.name, made: token.created });
    // Where a token is kept to its types, for every route with a :type, ones added later too. The router has already
    // decoded it. A type that isn't there is answered here as well, not passed on: it could be made while the body is
    // still arriving.
    const { type } = request.params as { type?: string };
    if (type !== undefined && !canOpen(token.types, type)) {
      if (!store.getType(type)) throw new ApiError(404, noType(type));
      throw new ApiError(403, `This token can't open "${type}". Make a token with that type ticked.`);
    }
    // A name that was ignored could be given a meaning later, and ?dry_run=true would save for real. Routes added later
    // are covered too. An address with nothing at it says that instead.
    const takes = request.routeOptions.config.query ?? [];
    if (!request.is404 && takes !== 'its own') {
      const unknown = Object.keys(request.query as object).find((name) => !takes.includes(name));
      if (unknown !== undefined) throw unknownName(unknown, request.method);
    }
  });

  app.setErrorHandler((error: FastifyError | ApiError, request, reply) => {
    const status = error.statusCode ?? 500;
    if (error instanceof ApiError) return reply.code(status).send(refusal(error.message, error.fields, error.refusalCode));
    if (status >= 500) {
      request.log.error(error);
      return reply.code(500).send(refusal('Something went wrong on the server. Its log says what.'));
    }
    const { file } = request.routeOptions.config;
    if (file && status === 400) return reply.code(400).send(refusal("The picture didn't arrive whole. Send it again."));
    if (file && status === 413) return reply.code(413).send(refusal('A picture can be 25 MB at most. Make it smaller first.'));
    if (status === 400) {
      return reply.code(400).send(refusal("The body isn't JSON we can read. Check the quotes and commas."));
    }
    if (status === 413) {
      return reply.code(413).send(refusal('The body is too big. It can be 1 MB at most.'));
    }
    return reply.code(status).send(refusal(error.message));
  });

  app.setNotFoundHandler((request, reply) => {
    const hint = request.method === 'PUT' ? ' To change an entry, use PATCH.' : '';
    reply.code(404).send(refusal(`There is nothing at ${request.method} ${request.url}. Check the address.${hint}`));
  });

  app.get('/types', async (request) => ({
    // A reference keeps its `target` when that isn't one of these. Type names aren't secret; what's in them is.
    types: store.listTypes().filter((type) => canOpen(opensOf(request), type.key)).map((type) => ({
      key: type.key,
      label: type.label,
      fields: visibleFields(type).map(({ key, label, kind, required, target, choices }) => ({
        key,
        label,
        kind,
        required,
        // Only a reference field has a target: its value is the id of an entry of that type.
        ...(kind === 'reference' ? { target } : {}),
        // Only a choice field has choices; a script picks one of these keys.
        ...(kind === 'choice' ? { choices: (choices ?? []).filter((choice) => !choice.hidden).map(({ key, label }) => ({ key, label })) } : {}),
      })),
    })),
  }));

  app.get<{ Params: TypeParams }>('/types/:type/entries', { config: { query: 'its own' } }, async (request) => {
    // Refused rather than answered with only what's published, which a list could never stop doing (rule 13).
    if (previews.has(request)) {
      throw new ApiError(403, "A preview token reads one entry at a time, by its id. It can't list yet: for lists, use a read token.");
    }
    const { limit, cursor } = pageOf(request);
    const type = typeNamed(store, request.params.type);
    const query = request.query as Record<string, unknown>;
    const fields = fieldsOf(type, query.fields);
    const asked = filtersOf(type, query);
    if (!asked.ok) throw new ApiError(400, asked.message);
    const { filters } = asked;
    const sorted = sortOf(type, query.sort);
    if (!sorted.ok) throw new ApiError(400, sorted.message);
    const { sort } = sorted;
    // A "next" remembers its filters and sort. Dropping one on page 2 would hand back other entries, without a word.
    const mark = filters.length === 0 && !sort ? undefined : markOf(filters, sort);
    if (cursor && cursor.mark !== mark) {
      throw new ApiError(
        400,
        'This ?cursor= is from a list with other filters or another sort. Send the same ones as for the page before, or leave the cursor out to start over.',
      );
    }
    const beforeValue = sort && cursor ? sortValueOf(type, sort, cursor.value ?? '') : undefined;
    // With a sort a "next" always carries a value, without one it never does.
    if (cursor && (cursor.value !== undefined) !== (sort !== undefined)) throw badCursor();
    if (sort && cursor && beforeValue === undefined) throw badCursor();
    // An unpublished entry isn't listed, and nothing is listed as pointing at one: its box reads as empty.
    const atUnpublished = filters.some(
      ({ key, value }) => type.fields.find((field) => field.key === key)!.kind === 'reference' && store.getUnpublished(String(value)) !== undefined,
    );
    const page = atUnpublished
      ? { entries: [], next: null }
      : store.listEntries(type.key, { order: 'created', limit, before: cursor?.before, where: filters, sort, beforeValue, out: true });
    const last = page.entries.at(-1);
    return {
      entries: await presentAll(store, type, page.entries, siteOf(request), fields),
      next: page.next === null || !last ? null : nextOf(page.next, mark, sort && last.data, sort?.key),
    };
  });

  app.get<{ Params: EntryParams }>('/types/:type/entries/:id', { config: { query: ['fields'] } }, async (request) => {
    const type = typeNamed(store, request.params.type);
    const fields = fieldsOf(type, (request.query as Record<string, unknown>).fields);
    const { id } = request.params;
    const preview = previews.has(request) ? previewOf(store, type, id) : undefined;
    const entry = previews.has(request) ? preview?.entry : store.getEntry(type.key, id);
    if (!entry) throw refused({ ok: false, reason: 'no-entry' }, request.params, 'Not found');
    if (!previews.has(request) && store.getUnpublished(id)) {
      // To a token that only reads it's like anything else that isn't out.
      throw writable.has(request) ? unpublished(request.params, 'Not read') : refused({ ok: false, reason: 'no-entry' }, request.params, 'Not found');
    }
    // Only a preview token is ever told, and only when it's so.
    return {
      ...present(store, type, entry, siteOf(request), fields, previews.has(request)),
      ...(preview?.unpublished ? { unpublished: true } : {}),
    };
  });

  app.post<{ Params: TypeParams }>('/types/:type/entries', async (request, reply) => {
    const body = bodyOf(request);
    const sent = fromScript(store, store.getType(request.params.type), dataOf(body, ['data']));
    const result = createEntry(store, request.params.type, sent, undefined, writers.get(request), opensOf(request));
    if (!result.ok) throw refused(result, request.params, 'Not saved');
    reply.code(201);
    return present(store, result.type, result.entry, siteOf(request));
  });

  app.register(async (files) => uploads(files, store));

  // Only turns one into the other (#211). It reads and saves nothing, so any token that writes may.
  app.post('/html', async (request) => {
    const { html, ...how } = articleOf(bodyOf(request));
    const made = fromHtml(html, how);
    if (made.ok) return { text: made.text, lost: made.lost, pictures: made.pictures };
    throw new ApiError(422, UNREAD[made.reason]);
  });

  app.patch<{ Params: EntryParams }>('/types/:type/entries/:id', async (request) => {
    const body = bodyOf(request);
    const version = body.version;
    if (typeof version !== 'number' || !Number.isSafeInteger(version)) {
      throw new ApiError(
        400,
        'Not saved: send "version", the whole number from the entry you read, like { "version": 3, "data": { … } }.',
      );
    }
    const sent = dataOf(body, ['version', 'data']);
    const { type: typeKey, id } = request.params;
    const result = store.transaction(() => {
      if (store.getEntry(typeKey, id) && store.getUnpublished(id)) throw unpublished(request.params, 'Not saved');
      const read = fromScript(store, store.getType(typeKey), sent, store.getEntry(typeKey, id)?.data);
      return updateEntry(store, typeKey, id, version, read, writers.get(request), opensOf(request));
    });
    if (!result.ok) throw refused(result, request.params, 'Not saved');
    return present(store, result.type, result.entry, siteOf(request));
  });

  app.delete<{ Params: EntryParams }>('/types/:type/entries/:id', { config: { query: ['version'] } }, async (request, reply) => {
    // A body that was ignored could be given a meaning later, as with a name after the "?". {} says nothing, and some
    // clients send it without being asked.
    const { body } = request;
    if (body !== undefined && JSON.stringify(body) !== '{}') {
      throw new ApiError(400, 'Not deleted: delete takes no body. Leave it out, and send the version in the address, like ?version=3.');
    }
    const version = wholeNumber((request.query as Record<string, unknown>).version);
    if (version === undefined) {
      throw new ApiError(
        400,
        'Not deleted: add ?version=, the whole number from the entry you read, like ?version=3.',
      );
    }
    const { type: typeKey, id } = request.params;
    const result = store.transaction(() => {
      // A script that tidies up what it doesn't know mustn't take the one that was just pulled.
      if (store.getEntry(typeKey, id) && store.getUnpublished(id)) throw unpublished(request.params, 'Not deleted');
      return deleteEntry(store, typeKey, id, version, opensOf(request), writers.get(request));
    });
    if (!result.ok) throw refused(result, request.params, 'Not deleted');
    return reply.code(204).send();
  });
}

// How many files from scripts are here at once, being received or waiting to be shrunk. Each takes its 25 MB of memory.
const UPLOADS_AT_ONCE = 2;
// Without a byte for this long, whoever was sending has gone, and mustn't keep a place.
const SILENT_FOR = 60_000;

// A picture by itself, before the entry that will have it (#173): held for a day like one picked on a form (rule 14). In a place
// of its own, so that nowhere else takes a body that isn't JSON.
function uploads(app: FastifyInstance, store: Store): void {
  // Whatever it's called: what it is comes from its first bytes.
  app.removeAllContentTypeParsers();
  app.addContentTypeParser('*', { parseAs: 'buffer' }, (_request, body, done) => done(null, body));

  let here = 0;
  // Those with a place, and whether their file is being shrunk. That goes on when the script hangs up, and so does what it takes.
  const places = new WeakMap<FastifyRequest, { gone: boolean; shrinking: boolean }>();
  const leave = (place: { gone: boolean; shrinking: boolean }): void => {
    if (place.gone && !place.shrinking) here--;
  };

  app.post<{ Params: { type: string; field: string } }>(
    '/types/:type/fields/:field/pictures',
    {
      bodyLimit: PICTURE_MAX_BYTES,
      config: { file: true },
      // After the token's been looked at, and before the body's read.
      onRequest: async (request, reply) => {
        fieldFor(store, request.params);
        if (here >= UPLOADS_AT_ONCE) {
          reply.header('retry-after', '1');
          throw new ApiError(429, 'Two pictures are being taken in already. Send one at a time, and wait for the answer before the next.', [], 'busy');
        }
        here++;
        const place = { gone: false, shrinking: false };
        places.set(request, place);
        // Comes once, after the answer or when the script hangs up before it.
        reply.raw.once('close', () => {
          place.gone = true;
          leave(place);
        });
        // Not there on a request that a test makes up.
        request.raw.socket.setTimeout?.(SILENT_FOR);
      },
    },
    async (request, reply) => {
      request.raw.socket.setTimeout?.(0);
      const { body } = request;
      if (!Buffer.isBuffer(body) || body.length === 0) throw new ApiError(400, 'There is no picture in this. Send the file itself as the body.');
      const place = places.get(request)!;
      place.shrinking = true;
      let picture: Shrunk;
      try {
        picture = await shrink(body, 'script');
      } finally {
        place.shrinking = false;
        leave(place);
      }
      if (!picture.ok) throw new ApiError(422, whyNot(picture, request.headers['content-type']));
      // It may have been removed while the picture was on its way.
      const { type, field } = fieldFor(store, request.params);
      const id = store.holdPicture(type.key, field.key, picture);
      return reply.code(201).send({ id, url: pictureUrl(id), width: picture.width, height: picture.height });
    },
  );
}

function fieldFor(store: Store, params: { type: string; field: string }): { type: TypeRecord; field: TypeRecord['fields'][number] } {
  const type = typeNamed(store, params.type);
  const takes = visibleFields(type).filter(({ kind }) => kind === 'picture' || kind === 'rich_text');
  const field = visibleFields(type).find(({ key }) => key === params.field);
  const which = takes.length > 0 ? `The ones that do: ${takes.map(({ key }) => key).join(', ')}.` : 'No field of this type does.';
  if (!field) throw new ApiError(404, `There is no field "${params.field}" that takes a picture. Check the spelling. ${which}`);
  if (!takes.includes(field)) throw new ApiError(422, `"${field.label}" doesn't take pictures. ${which}`);
  return { type, field };
}

function whyNot(picture: Extract<Shrunk, { ok: false }>, sentAs: string | undefined): string {
  switch (picture.reason) {
    case 'too-big':
      return 'A picture can be 25 MB at most. Make it smaller first.';
    case 'too-many-pixels':
      return `A picture can have 50 megapixels at most, and this one has ${Math.round((picture.width * picture.height) / 1_000_000)}. Make it smaller first.`;
    case 'heic':
      return "This is an HEIC picture, and most browsers can't show one. Turn it into a JPEG first.";
    case 'unreadable':
      return /^(multipart\/|application\/json)/i.test(sentAs ?? '')
        ? 'Send the file itself as the body, not in a form or in JSON.'
        : "This can't be read as a picture. Send a JPEG, PNG or WebP, the file itself as the body.";
  }
}

// The API sends a field's key and message. `entry` is for our page's link, so it stays out (#219).
function refusal(message: string, fields: FieldError[] = [], code?: Code): { error: { code?: Code; message: string; fields: Pick<FieldError, 'key' | 'message'>[] } } {
  return { error: { ...(code === undefined ? {} : { code }), message, fields: fields.map(({ key, message }) => ({ key, message })) } };
}

function unknownName(name: string, method: string): ApiError {
  const what = method === 'DELETE' ? 'Not deleted: there' : method === 'GET' || method === 'HEAD' ? 'There' : 'Not saved: there';
  const takes = method === 'DELETE' ? 'Delete takes ?version= and nothing else.' : 'Take it out of the address.';
  return new ApiError(400, `${what} is no "?${name}=" here. ${takes}`);
}

function refused(result: Refusal | PointedAt, params: { type: string; id?: string }, what: string): ApiError {
  switch (result.reason) {
    case 'no-type':
      return new ApiError(404, noType(params.type));
    case 'no-entry':
      return new ApiError(404, `${what}: there is no "${params.type}" entry with id "${params.id}". It may have been deleted.`);
    case 'stale':
      return new ApiError(
        409,
        `${what}: this entry changed since you read it, and is at version ${result.currentVersion} now. ` +
          'Read it again, then send that version.',
        [],
        'stale',
      );
    case 'invalid':
      return new ApiError(422, result.message, result.fields);
    // 409, like stale: the request is fine, what's stored is in the way. `fields` is about what was sent, so it's empty.
    case 'pointed-at':
      return new ApiError(409, pointedSentence(result), [], 'pointed_at');
  }
}

// 409, and never "may have been deleted": a sync that takes it for gone would add it again, under a new id.
function unpublished(params: { type: string; id?: string }, what: string): ApiError {
  return new ApiError(
    409,
    `${what}: the "${params.type}" entry with id "${params.id}" is unpublished. It's still there, so don't add it again. ` +
      'Once somebody publishes it in the admin, a script can read and change it as before.',
    [],
    'unpublished',
  );
}

function noType(key: string): string {
  return `There is no type "${key}". GET /api/types lists the ones this token can open.`;
}

function typeNamed(store: Store, key: string): TypeRecord {
  const type = store.getType(key);
  if (!type) throw new ApiError(404, noType(key));
  return type;
}

function visibleFields(type: TypeRecord): TypeRecord['fields'] {
  return type.fields.filter((field) => !field.hidden);
}

// Every visible field, empty ones as null. Hidden ones stay in the file and never leave through here.
// Named one by one: what goes out here can't be taken back, so a new property of Entry isn't sent until it's added.
type Presented = Entry & { html?: Record<string, string | null> };

// `site` is where the request came in, for the pictures in formatted text.
// `?fields=title,day` (#230): which fields a read brings. Not asked is all of them. One that was removed is left out and
// not refused, or removing it in the admin would stop every site that names it.
function fieldsOf(type: TypeRecord, asked: unknown): TypeRecord['fields'] {
  const all = visibleFields(type);
  if (asked === undefined) return all;
  const names = typeof asked === 'string' ? asked.split(',').map((name) => name.trim()) : [''];
  if (names.includes('')) {
    throw new ApiError(400, '?fields= goes in the address once, with field names and commas between them, like ?fields=title,day.');
  }
  const unknown = names.find((name) => !type.fields.some((field) => field.key === name));
  if (unknown !== undefined) {
    const known = all.length > 0 ? `The fields are: ${all.map((field) => field.key).join(', ')}.` : 'This type has no fields.';
    throw new ApiError(400, `There is no field "${unknown}" for ?fields=. Check the spelling. ${known}`);
  }
  return all.filter((field) => names.includes(field.key));
}

function present(store: Store, type: TypeRecord, entry: Entry, site: string, fields = visibleFields(type), preview = false): Presented {
  return { ...withoutHtml(store, entry, fields, preview), ...htmlOf(store, type, entry, site, fields) };
}

// `preview`: to a preview token a pick that's unpublished is its id, as it will be once that's published. To anybody
// else it's empty, so no id goes out that reading would not answer.
function withoutHtml(store: Store, entry: Entry, fields: TypeRecord['fields'], preview = false): Entry {
  const data = Object.fromEntries(
    fields.map(({ key, kind }) => {
      const value = Object.hasOwn(entry.data, key) ? entry.data[key] : null;
      if (kind === 'reference' && !preview && typeof value === 'string' && store.getUnpublished(value)) return [key, null];
      return [key, kind === 'picture' && isPicture(value) ? picture(store, value.id, value.description) : value];
    }),
  );
  return { id: entry.id, type: entry.type, version: entry.version, createdAt: entry.createdAt, updatedAt: entry.updatedAt, data };
}

// `html` is there only on a type with formatted text (#170): the same keys as in `data`, and only those fields, made into HTML.
// It stays, empty, when `?fields=` names none of them.
function htmlOf(store: Store, type: TypeRecord, entry: Entry, site: string, fields: TypeRecord['fields']): { html?: Record<string, string | null> } {
  if (!visibleFields(type).some((field) => field.kind === 'rich_text')) return {};
  const rich = fields.filter((field) => field.kind === 'rich_text');
  const shown = (id: string) => {
    const info = store.pictureInfo(id);
    return info && { src: `${site}${pictureUrl(id)}`, width: info.width, height: info.height };
  };
  return { html: Object.fromEntries(rich.map(({ key }) => [key, textIn(entry.data, key) === '' ? null : htmlOfRich(textIn(entry.data, key), shown)])) };
}

// How much HTML is made before the others get a turn: 200 long articles are most of a second's work.
const HTML_AT_ONCE = 256 * 1024;

// A page of them. Everything that has to be looked up is, before anybody else gets in.
async function presentAll(store: Store, type: TypeRecord, entries: readonly Entry[], site: string, fields: TypeRecord['fields']): Promise<Presented[]> {
  const all: Presented[] = entries.map((entry) => withoutHtml(store, entry, fields));
  let size = 0;
  for (const [i, entry] of entries.entries()) {
    const { html } = htmlOf(store, type, entry, site, fields);
    if (html === undefined) break;
    all[i]!.html = html;
    for (const made of Object.values(html)) size += made?.length ?? 0;
    if (size < HTML_AT_ONCE) continue;
    size = 0;
    await new Promise((resolve) => setImmediate(resolve));
  }
  return all;
}

// A picture as a script reads it (#120). The address is a path: the server can't know what it's called from outside.
function picture(store: Store, id: string, description: string): Record<string, unknown> | null {
  const info = store.pictureInfo(id);
  return info ? { url: pictureUrl(id), description, width: info.width, height: info.height } : null;
}


// What a script sent, without the empty boxes that are only how an unpublished pick reads (#295), and with each picture
// turned back into what's stored. A picture is sent by its address, with any description: the one the field has, or one that was
// uploaded for it and that no entry has yet (#173). Anything else is left as something the
// validator refuses, `{ id }` too, or a script could take a picture from another entry.
function fromScript(store: Store, type: TypeRecord | undefined, sent: unknown, stored: Data = {}): unknown {
  if (!type || typeof sent !== 'object' || sent === null) return sent;
  const kinds = new Map(visibleFields(type).map((field) => [field.key, field.kind]));
  return Object.fromEntries(
    Object.entries(sent).flatMap(([key, value]): [string, unknown][] => {
      const kind = kinds.get(key);
      const has = Object.hasOwn(stored, key) ? stored[key] : null;
      const empty = value === null || (typeof value === 'string' && value.trim() === '');
      // Read as empty and sent back as empty: the pick stays.
      if (kind === 'reference' && empty && typeof has === 'string' && store.getUnpublished(has)) return [];
      if (kind !== 'picture' || empty) return [[key, value]];
      const held = heldFor(store, type.key, key, value);
      return [[key, (isPicture(has) ? sameAs(store, has.id, value) : undefined) ?? (held === undefined ? undefined : sameAs(store, held, value)) ?? false]];
    }),
  );
}

// The id in what a script sent, if that's a picture that was uploaded for this field and isn't on an entry.
function heldFor(store: Store, type: string, field: string, sent: unknown): string | undefined {
  const url = (sent as { url?: unknown }).url;
  if (typeof url !== 'string' || !url.startsWith(pictureUrl(''))) return undefined;
  const id = url.slice(pictureUrl('').length);
  const info = store.pictureInfo(id);
  return info?.entry === null && info.type === type && info.field === field ? id : undefined;
}

// `sent` as the stored picture, if it's the one with this id. A width or height that was changed would be ignored, so
// it's refused instead.
function sameAs(store: Store, id: string, sent: unknown): { id: string; description: string } | undefined {
  if (typeof sent !== 'object' || sent === null) return undefined;
  const { url, description, width, height, ...more } = sent as Record<string, unknown>;
  if (url !== pictureUrl(id) || typeof description !== 'string' || Object.keys(more).length > 0) return undefined;
  const info = store.pictureInfo(id);
  if ((width !== undefined && width !== info?.width) || (height !== undefined && height !== info?.height)) return undefined;
  return { id, description };
}

// A body that isn't an object counts as empty, and is refused for what it lacks.
function bodyOf(request: FastifyRequest): Record<string, unknown> {
  const body = request.body;
  return typeof body === 'object' && body !== null && !Array.isArray(body) ? (body as Record<string, unknown>) : {};
}

// A field sent next to "data" instead of inside it would otherwise be dropped without a word.
function dataOf(body: Record<string, unknown>, allowed: string[]): unknown {
  const extra = Object.keys(body).filter((key) => !allowed.includes(key));
  if (extra.length > 0) {
    const names = extra.map((key) => `"${key}"`).join(', ');
    throw new ApiError(422, `Not saved: fields go inside "data". Move or remove ${names}.`);
  }
  if (typeof body.data !== 'object' || body.data === null || Array.isArray(body.data)) {
    throw new ApiError(422, 'Not saved: put the fields inside "data", like { "data": { "title": "Soup" } }.');
  }
  return body.data;
}

const UNREAD = {
  'too-deep': `This HTML has tags inside each other more than ${MOST_NESTED} deep, so it can't be read. Look for tags that are opened again and again and never closed.`,
  'too-many': `This HTML has more than ${MOST_TAGS.toLocaleString('en')} tags or lines in it, so it can't be read. Send one article at a time.`,
  'too-long': "This HTML has a tag with a lot written in it, like a long style or a long address, and it's there again for every line it goes around, so it can't be read. Close the tag, or take out what's in it.",
};

// What's sent to be made into formatted text. A name that was ignored could be given a meaning later.
function articleOf(body: Record<string, unknown>): { html: string } & How {
  const { html, site, newlines, pictures: sent, ...more } = body;
  const extra = Object.keys(more).map((key) => `"${key}"`).join(', ');
  if (extra !== '') throw new ApiError(422, `This takes "html", "site", "newlines" and "pictures" and nothing else. Remove ${extra}.`);
  if (typeof html !== 'string') throw new ApiError(422, 'Send the article\'s HTML as "html", like { "html": "<p>Soup</p>" }.');
  if (newlines !== undefined && typeof newlines !== 'boolean') {
    throw new ApiError(422, '"newlines" is true if a blank line in the HTML starts a new paragraph, as in a WordPress database. Leave it out if not.');
  }
  const pictures = sent === undefined ? undefined : picturesSent(sent);
  if (site === undefined) return { html, newlines, pictures };
  if (typeof site !== 'string' || !/^https?:/i.test(site) || !isAddress(site) || !URL.canParse(site)) {
    throw new ApiError(422, '"site" is the address the article was at, whole, like "https://www.example.com/2024/05/soup". Leave it out if there was none.');
  }
  return { html, site, newlines, pictures };
}

// Only how an id looks. Whether there's such a picture is said when the entry's saved.
function picturesSent(sent: unknown): Map<string, string> {
  const like = '"pictures" is each "url" you got from here with the "id" of the picture you uploaded for it, like { "https://www.example.com/quay.jpg": "Vq3…" }.';
  if (typeof sent !== 'object' || sent === null || Array.isArray(sent)) throw new ApiError(422, like);
  return new Map(
    Object.entries(sent).map(([url, id]: [string, unknown]) => {
      if (typeof id === 'string' && /^[\w-]{32}$/.test(id)) return [url, id];
      throw new ApiError(422, `${like} What's at "${url.length > 100 ? `${url.slice(0, 100)}…` : url}" isn't an id. Leave out the ones you have none for.`);
    }),
  );
}

// Query values are text, or a list of texts when a name is repeated. Only plain digits count.
function wholeNumber(value: unknown): number | undefined {
  if (typeof value !== 'string' || !/^\d+$/.test(value)) return undefined;
  const number = Number(value);
  return Number.isSafeInteger(number) ? number : undefined;
}

// Where the page before ended: 12, or 12-<mark> with filters, or 12-<mark>-<value> with a sort. The value is what the last
// entry had in the sorted field, nothing if it had none, because by the next page that entry may be changed or gone.
type Cursor = { before: number; mark: string | undefined; value: string | undefined };

function nextOf(before: number, mark: string | undefined, last: Data | undefined, key: string | undefined): string {
  if (mark === undefined) return String(before);
  return last === undefined ? `${before}-${mark}` : `${before}-${mark}-${textIn(last, key!)}`;
}

function cursorOf(value: unknown): Cursor | undefined {
  const match = typeof value === 'string' ? /^(\d+)(?:-([0-9a-f]{12})(?:-(.*))?)?$/.exec(value) : null;
  const before = wholeNumber(match?.[1]);
  return before === undefined ? undefined : { before, mark: match![2], value: match![3] };
}

function badCursor(): ApiError {
  return new ApiError(400, '?cursor= has to be the "next" of the page before, as it came. Leave it out to start over.');
}

// A misspelled ?cursor= that was ignored would hand a script page 1 for ever, so unknown names are refused.
function pageOf(request: FastifyRequest): { limit: number; cursor: Cursor | undefined } {
  const query = request.query as Record<string, unknown>;
  const unknown = Object.keys(query).find((key) => key !== 'limit' && key !== 'cursor' && key !== 'sort' && key !== 'fields' && !isFilter(key));
  if (unknown !== undefined) {
    throw new ApiError(400, `There is no "?${unknown}=". A list takes ?limit=, ?cursor=, ?sort=, ?fields= and a field after "data.", like ?data.title=Soup.`);
  }

  const limit = query.limit === undefined ? PAGE_SIZE : wholeNumber(query.limit);
  if (limit === undefined || limit < 1 || limit > PAGE_SIZE_MAX) {
    throw new ApiError(400, `?limit= has to be a whole number from 1 to ${PAGE_SIZE_MAX}.`);
  }

  const cursor = query.cursor === undefined ? undefined : cursorOf(query.cursor);
  if (query.cursor !== undefined && cursor === undefined) {
    throw badCursor();
  }
  return { limit, cursor };
}

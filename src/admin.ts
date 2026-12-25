// The admin: log in, describe types, make and revoke tokens. It's a set of HTML forms that work without JavaScript. It
// writes through the same type rules and token code as the API, so the admin gets no private door.
//
// A person's login is in the file. The server password's are in memory, so a restart ends them, and with it whatever the
// old password let in. A form sent after that isn't saved, but it isn't lost either: the answer holds what was sent (see
// loggedOutPage).

import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import type { ServerResponse } from 'node:http';
import { Readable } from 'node:stream';
import type { FastifyError, FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import {
  brokenPage,
  setupPage,
  writingPage,
  type Undone,
  type WritingNote,
  loadTypesPage,
  loadTypesPreviewPage,
  loadTypesRefusedPage,
  loggedOutPage,
  exportRefusedPage,
  notFoundPage,
  ownersOnlyPage,
  pasteTooBigPage,
  loggedOutPicturePage,
  picturesTooBigPage,
  refusedOriginPage,
  tokenDeletePage,
  tokensPage,
  tooBigPage,
  purgePage,
  formatPage,
  NOTICE_ENTRIES,
  typeFormPage,
  type BoxPointer,
  type ChoiceRow,
  type FieldRow,
  type Late,
  type Notice,
  type TypeDraft,
} from './admin-pages.ts';
import {
  backSaid,
  LIST_SHOWN,
  blankValues,
  contentsOf,
  entryDeletePage,
  entryFormPage,
  entryGonePage,
  entryListPage,
  filledAs,
  formattedIn,
  formattedKeys,
  inMarks,
  lineEndings,
  ourId,
  pastePage,
  pastePreviewPage,
  findingIn,
  type Finding,
  type Listed,
  handedBack,
  namesToPick,
  pickersOf,
  scriptsOf,
  marksOf,
  clashedIn,
  type Publishing,
  type Saver,
  marksSent,
  readEntryForm,
  rowDetails,
  sentBoxes,
  valuesOf,
  versionSent,
  visibleFieldsOf,
  type EntryFailure,
  type EntryForm,
  type Moved,
  type Lost,
  type Picker,
  alsoLine,
  timeBox,
  movedLines,
  pickerOptions,
  writtenBy,
} from './admin-entries.ts';
import {
  deletedEntryPage,
  deletedGonePage,
  deletedList,
  deletedListPage,
  removeEntryPage,
  type DeletedShown,
  who,
} from './admin-deleted.ts';
import { PICTURES_MAX_BYTES, pictureIn, pictureShown, shotsOf, shrinkAll, takePictures, whyNot as pictureWhyNot, type Upload } from './admin-picture.ts';
import { PICTURE_MAX_BYTES } from './shrink.ts';
import { notPut, removeSavesPage, saveGonePage, savePage, savesListPage, type Apps, type Change, type NotPut } from './admin-saves.ts';
import { createEntry, deleteEntry, deleteNewEntry, mergeEntry, pictureGone, restoreEntry, updateEntry, type Merged, type SentBox } from './entries.ts';
import { markOf, valueMark } from './marks.ts';
import { addPublished, addWaiting, bringBack, fixPublished, isTimed, publish, putBackWaiting, saveAndPublish, saveWaiting, throwAway, unpublish } from './publishing.ts';
import type { RowTime } from './timed-words.ts';
import { LATE, setTime, takeTimeOff, timeNow, type SeenTime } from './timed.ts';
import { emptiedBy, publishAgainPage, unpublishedListPage, unpublishPage, type Off } from './admin-unpublish.ts';
import { clockLine, neededPage, publishNowPage, seenQuery, timePage, type TimeShown } from './admin-timed.ts';
import { throwAwayPage, waitingListPage, type ThrownBox } from './admin-waiting.ts';
import { entriesAsCsv } from './export-csv.ts';
import { calledAfter, cut, entryName, listNames, textIn } from './entry-name.ts';
import { orderPage } from './admin-order.ts';
import { fromThisSite, ownAddress } from './from-this-site.ts';
import type { CopyNotes } from './copies.ts';
import { deadLinkPage, LINK_PATH, linkPage, LOGIN_PATH, loginPage } from './admin-login.ts';
import { linkMadePage, peoplePage, personPage, takeOutPage, tokenMark, type Left, type PersonNotes, type PersonShown, type Theirs } from './admin-people.ts';
import { SETTINGS, settingsFor, settingsOf, type FieldSettings } from './field-settings.ts';
import { html, LatePage, type Html } from './html.ts';
import { addPaste, readPaste } from './paste.ts';
import {
  addPerson,
  foldName,
  letBackIn,
  linkFor,
  linkMark,
  logIn,
  logOut,
  makeLink,
  mayBeInAs,
  NAME_MAX,
  PASSWORD_MIN,
  passwordLength,
  renamePerson,
  secretFor,
  setPassword,
  wasLink,
  whoIs,
  type Named,
} from './people.ts';
import { dayTimeAt, dayTimeFrom, dayTimeShown, isDayTime, momentOf } from './day-time.ts';
import { clockDayTime, personTime } from './person-time.ts';
import { whyNotWritten, type Data, type Deleted, type Entry, type FieldDef, type Person, type PersonSave, type Save, type Store, type Timed, type Token, type TypeRecord, type Writer, type Waiting, type WaitingPlace } from './store.ts';
import { files, SCRIPT_MARK } from './script.ts';
import { TAB_ICON } from './admin-icons.ts';
import { countWithout, searchEntries, wordsOf, type SearchPage } from './search.ts';
import { everythingForm, everythingPage, OF_EACH } from './admin-everything.ts';
import { narrowScripts, notYet, pointingHere } from './admin-narrow.ts';
import { moveLinkOf, moveLookPage, movePickPage, movedLine } from './admin-move.ts';
import { moveUses, usersOf } from './move.ts';
import { askedIn, isNarrowed, narrowable, narrowingIn, type Narrowing } from './narrow.ts';
import { issueToken } from './tokens.ts';
import { Turns, WrongGuesses } from './turns.ts';
import type { WordIndex } from './word-index.ts';
import { SEARCH_LONGEST } from './search.ts';
import { loadTypes, notUtf8, readTypeFile, tryTypes, writeTypeFile, type LoadResult, type Seen } from './type-file.ts';
import { beforeFormatting } from './before-formatting.ts';
import { changeType, createType, keyFromLabel, moveField, purgeField, turnFormatted, type FieldChange, type FieldPart, type Pointer, type RuleResult } from './types.ts';

// What a page may load. No script, but on a form with formatted text (#209) or a date (#238) in it, an entry's, the one over a list or the one that asks when,
// and on an entry's with many to pick a name from (#238), and then only ours.
const POLICY = "default-src 'none'; style-src 'unsafe-inline'; img-src 'self'; form-action 'self'; frame-ancestors 'none'";
// connect-src is for names.ts, which asks us for matches.
const SCRIPT_POLICY = `${POLICY}; script-src 'self'; connect-src 'self'`;

const SESSION_COOKIE = 'sallimmang_admin';
const LOGOUT_PATH = '/admin/logout';
const LOAD_PATH = '/admin/load-types';
const NOT_UTF8 = 'not_utf8';

// Who a page is for, said at every route: whoever's that or more may open it. An editor's an owner without types, tokens,
// people and deleting for good. A route that doesn't say it stops the server from starting.
declare module 'fastify' {
  interface FastifyContextConfig {
    for?: 'stranger' | 'editor' | 'owner';
  }
}
const STRANGER = { config: { for: 'stranger' } } as const;
const EDITOR = { config: { for: 'editor' } } as const;
const OWNER = { config: { for: 'owner' } } as const;

// The most form text the admin reads, in bytes. A page that hands a form back holds it as one base64url box named
// `again`, which is a third longer on the way in, so the web server's limit is that much higher.
const MAX_FORM_BYTES = 1024 * 1024;
const AGAIN = 'again=';
const bodyBytes = (formBytes: number) => AGAIN.length + Math.ceil((formBytes * 4) / 3);
const MAX_BODY_BYTES = bodyBytes(MAX_FORM_BYTES);

// Pasting rows is measured by the text that was pasted, not by what the browser makes of it on the way: a Korean
// character is 3 bytes of text and 9 in a form. So the two paste routes read more form than the rest.
const MAX_PASTE_BYTES = 1024 * 1024;
const MAX_PASTE_FORM_BYTES = 4 * 1024 * 1024;
const PASTE_ROUTE = { bodyLimit: bodyBytes(MAX_PASTE_FORM_BYTES), config: { for: 'editor', formBytes: MAX_PASTE_FORM_BYTES } } as const;

// The routes the entry form is sent to. With a picture field it's sent as multipart, the files in it, and only from
// somebody logged in: see onRequest. The room on top of the pictures is for the rest of the form.
const PICTURE_ROUTE = { bodyLimit: PICTURES_MAX_BYTES + MAX_BODY_BYTES, config: { for: 'editor', pictures: true } } as const;

// One picture added to a formatted text's box, held before the form is saved (rule 14). A script's page reads its answer, so
// every answer on this route is JSON, never a page.
const HELD_PICTURE_ROUTE = { bodyLimit: PICTURE_MAX_BYTES + 64 * 1024, config: { for: 'editor', pictures: true, json: true } } as const;
const NO_FIELD = "There's no such field here that takes a picture. It may have been removed: reload the entry.";
const LOGGED_OUT_HELD = 'You are logged out, so nothing was kept. Log in again and pick the picture again.';
const FROM_ELSEWHERE = 'This was sent from another site, so nothing was kept.';
const NOT_A_PICTURE = "The picture didn't arrive as one file in a form. Pick it again.";
const BROKEN_HELD = 'Something broke on the server, so nothing was kept. Pick the picture again.';
const TOO_BIG_HELD = 'A picture takes up to 25 MB. Pick a smaller one.';
const NO_PICTURE = 'No picture came with that. Pick a JPEG, PNG or WebP.';
const notFormatted = (label: string) =>
  `"${label}" isn't formatted text, so a picture can't be added to it here. Pictures go in formatted text.`;

function wantsJson(request: FastifyRequest): boolean {
  return (request.routeOptions.config as { json?: boolean } | undefined)?.json === true;
}

function answerJson(reply: FastifyReply, status: number, error: string) {
  return reply.code(status).send({ error });
}

// The text of a form as sent. A class of its own, so a JSON or plain text body is never taken for one.
class FormBody {
  readonly text: string;
  // By field key: the files of picture boxes, and after preHandler what they were shrunk to.
  readonly files: ReadonlyMap<string, File>;
  uploads: ReadonlyMap<string, Upload> = new Map();

  constructor(text: string, files: ReadonlyMap<string, File> = new Map()) {
    this.text = text;
    this.files = files;
  }
}

export type AdminOptions = {
  store: Store;
  password: string;
  // What every page says about the nightly copies.
  copies?: () => CopyNotes;
  // After a wrong password, every login attempt under that name is refused without being checked for this many
  // milliseconds times how many wrong ones in a row there have been, up to ten. Tests set it to 0.
  wrongGuessDelayMs?: number;
  // Makes a search quick (word-index.ts).
  index?: WordIndex;
};

// The query of the entry page's address after a plain Save (see movedOn). A parameter that came more than once is no answer.
type MovedQuery = { moved?: string | string[]; to?: string | string[]; theirs?: string | string[] };
const one = (value: string | string[] | undefined): string | undefined => (typeof value === 'string' ? value : undefined);

export async function admin(app: FastifyInstance, options: AdminOptions): Promise<void> {
  const { store, index } = options;
  const copies = options.copies ?? (() => ({ on: false }));
  const late = (request: FastifyRequest): Late => ({ copies: copies(), who: whoFor(request), owner: ownerHere(request), here: request.routeOptions.url?.replace(/\/$/, '') });
  app.decorate('late', late);
  const expected = digest(options.password);
  const guesses = new WrongGuesses(options.wrongGuessDelayMs ?? 1000);
  const turns = new Turns();
  app.addHook('preClose', async () => turns.stop());
  // The server password's logins.
  const sessions = new Set<string>();

  // Forms are plain URL-encoded text. It's kept as text here and only read into boxes where one is needed, so a
  // logged-out form is never parsed. One that was handed back and sent again is unwrapped first.
  const formType = 'application/x-www-form-urlencoded';
  app.addContentTypeParser(formType, { parseAs: 'string', bodyLimit: MAX_BODY_BYTES }, (request, body, done) => {
    const sent = String(body);
    const text = sent.startsWith(AGAIN) ? Buffer.from(sent.slice(AGAIN.length), 'base64url').toString() : sent;
    const most = (request.routeOptions.config as { formBytes?: number }).formBytes ?? MAX_FORM_BYTES;
    if (Buffer.byteLength(text) > most) return done(Object.assign(new Error('too big'), { statusCode: 413 }));
    done(null, new FormBody(text));
  });

  // The forms with files in them: the entry form with picture boxes, and the types file. That one becomes an ordinary form with the file's text in the box, so everything that
  // handles forms handles this one, being logged out halfway included.
  app.addContentTypeParser('multipart/form-data', { parseAs: 'buffer' }, async (request: FastifyRequest, body: Buffer) => {
    if (takesPictures(request)) return pictureForm(request.headers['content-type'] ?? '', body);
    if (pathOf(request) !== LOAD_PATH) throw Object.assign(new Error('Unsupported Media Type'), { statusCode: 415 });
    const text = await fileForm(request.headers['content-type'] ?? '', body);
    if (text.length > MAX_FORM_BYTES) throw Object.assign(new Error('too big'), { statusCode: 413 });
    return new FormBody(text);
  });

  app.addHook('onRoute', ({ method, url, config }) => {
    if (config?.for === undefined) throw new Error(`${String(method)} ${url} doesn't say who it's for`);
  });

  app.addHook('onRequest', async (request, reply) => {
    reply.header('cache-control', 'no-store');
    reply.header('content-security-policy', POLICY);
    reply.header('x-content-type-options', 'nosniff');

    // A form posted from another site is refused before anything else looks at it.
    if (request.method === 'POST' && !fromThisSite(request)) {
      if (wantsJson(request)) return answerJson(reply, 403, FROM_ELSEWHERE);
      return sendHtml(reply, 403, refusedOriginPage());
    }
    // Megabytes of pictures aren't read from a stranger: answered before the body is.
    if (request.method === 'POST' && takesPictures(request) && !maybeLoggedIn(request)) {
      const small = Number(request.headers['content-length']) <= MAX_BODY_BYTES;
      if (isMultipart(request) || !small) {
        if (wantsJson(request)) return answerJson(reply, 401, LOGGED_OUT_HELD);
        return sendHtml(reply, 401, loggedOutPicturePage());
      }
    }
    if (isWayIn(request) || request.method === 'POST') return;
    if (!loginOf(request)) return reply.redirect(LOGIN_PATH, 303);
  });

  // Whether this login may open it, for all of them. And whether there is one, for a POST: its body has been read by now and
  // can be handed back.
  app.addHook('preHandler', async (request, reply) => {
    if (isWayIn(request)) return;
    let login = loginOf(request);
    // Shrunk here, so that nothing in a handler waits between looking something up and saving it.
    if (login && request.body instanceof FormBody && request.body.files.size > 0) {
      request.body.uploads = await shrinkAll(request.body.files);
      // That takes a moment, and they may be out by now.
      login = loginOf(request);
    }
    if (login) return mayOpen(request, login) ? undefined : sendHtml(reply, 403, ownersOnlyPage());
    const path = pathOf(request);
    if (path === LOGOUT_PATH) return reply.redirect(LOGIN_PATH, 303);
    // Logged out while the form was on its way.
    if (wantsJson(request)) return answerJson(reply, 401, LOGGED_OUT_HELD);
    if (takesPictures(request) && isMultipart(request)) return sendHtml(reply, 401, loggedOutPicturePage());
    return sendHtml(reply, 401, loggedOutPage(path, textOf(request)));
  });

  // A person is reading, so these are pages too, not the web server's JSON.
  app.setNotFoundHandler(async (_request, reply) => sendHtml(reply, 404, notFoundPage()));

  app.setErrorHandler<FastifyError>((error, request, reply) => {
    const status = error.statusCode ?? 500;
    if (wantsJson(request)) {
      if (status === 413) return answerJson(reply, 413, TOO_BIG_HELD);
      if (status < 500) return answerJson(reply, status, NOT_A_PICTURE);
      request.log.error(error);
      return answerJson(reply, 500, BROKEN_HELD);
    }
    const signedIn = maybeLoggedIn(request);
    if (status === 413) {
      // Too big to read at all, or read and found to be. The text of a form that's too long says its own.
      if (takesPictures(request) && isMultipart(request) && error.code !== 'TEXT_TOO_BIG') {
        return sendHtml(reply, 413, picturesTooBigPage(signedIn));
      }
      const pasting = request.routeOptions.url?.includes('/entries/paste') === true;
      return sendHtml(reply, 413, pasting ? pasteTooBigPage(signedIn) : tooBigPage(signedIn));
    }
    if (status < 500) return reply.send(error);
    request.log.error(error);
    // What was typed is handed back, except a password.
    const path = pathOf(request);
    const pictures = request.method === 'POST' && takesPictures(request) && isMultipart(request);
    const again = request.method === 'POST' && !isWayIn(request) && !pictures ? { action: path, sent: textOf(request) } : undefined;
    return sendHtml(reply, 500, brokenPage(signedIn, again, pictures));
  });

  // Login

  const LOGIN_FORM = { bodyLimit: 16 * 1024, config: { for: 'stranger' } } as const;
  const TOO_MANY = 'Too many people are logging in right now. Wait a few seconds and try again.';

  app.get('/login', STRANGER, async (request, reply) => {
    if (loginOf(request)) return reply.redirect('/admin', 303);
    return sendHtml(reply, 200, loginPage(store.hasPeople()));
  });

  app.post('/login', LOGIN_FORM, async (request, reply) => {
    const form = formOf(request);
    const typed = form.get('name') ?? '';
    const password = form.get('password') ?? '';
    const people = store.hasPeople();
    const refuse = (status: number, message: string) => sendHtml(reply, status, loginPage(people, message, typed));
    const wait = () => refuse(429, 'Too many wrong passwords. Wait a few seconds and try again.');

    // The empty name is the server password's. Nobody can have it. One this long is nobody's, and isn't folded: that can
    // make it eighteen times as long.
    const name = typed.length > 10 * NAME_MAX ? undefined : foldName(typed);
    if (name === undefined) return refuse(401, "That name and password don't go together. Check both.");
    // While the wait after a wrong password runs, nothing is checked. A guesser gets one try per wait.
    if (guesses.mustWait(name)) return wait();

    if (name === '') {
      if (!passwordMatches(password)) {
        guesses.wrong(name);
        const message = people
          ? "That isn't the server password. If you have your own, put your name in too."
          : "That password isn't right. Check it and try again.";
        return refuse(401, message);
      }
      guesses.right(name);
      const session = randomBytes(32).toString('base64url');
      endLogin(request);
      sessions.add(session);
      reply.header('set-cookie', `${SESSION_COOKIE}=${session}; ${cookieRules(request)}`);
      return reply.redirect('/admin', 303);
    }

    const checked = await turns.take(name, async () => {
      // Asked again: one that was sent at the same moment may have been wrong.
      if (guesses.mustWait(name)) return 'wait';
      const session = await logIn(store, typed, password);
      if (session === undefined) guesses.wrong(name);
      else guesses.right(name);
      return { session };
    });
    if (checked === undefined) return refuse(503, TOO_MANY);
    if (checked === 'wait') return wait();
    if (checked.session === undefined) return refuse(401, "That name and password don't go together. Check both.");
    startLogin(request, reply, checked.session);
    return reply.redirect('/admin', 303);
  });

  app.post('/logout', EDITOR, async (request, reply) => {
    // First, so the browser forgets it even if the file can't be written to.
    reply.header('set-cookie', `${SESSION_COOKIE}=; ${cookieRules(request)}; Max-Age=0`);
    endLogin(request);
    return reply.redirect(LOGIN_PATH, 303);
  });

  // The page a link opens. Opening it changes nothing: chat apps do that to draw a preview.

  // Links used in the last minute, and by whom. Set password pressed twice sends the same password again, and the second
  // one is the answer they see, so it logs them in with it.
  const justUsed = new Map<string, Person>();

  app.get<{ Params: { secret: string } }>('/link/:secret', STRANGER, async (request, reply) => {
    const person = linkFor(store, request.params.secret);
    if (!person) return sendHtml(reply, 404, deadLinkPage());
    return sendHtml(reply, 200, linkPage(linkShown(request, person)));
  });

  app.post<{ Params: { secret: string } }>('/link/:secret', LOGIN_FORM, async (request, reply) => {
    const { secret } = request.params;
    const person = linkFor(store, secret) ?? justUsed.get(secret);
    if (!person) return sendHtml(reply, 404, deadLinkPage());
    const refuse = (status: number, message: string) => sendHtml(reply, status, linkPage(linkShown(request, person), message));
    const form = formOf(request);
    const password = form.get('password') ?? '';
    const length = passwordLength(password);
    if (length < PASSWORD_MIN) {
      return refuse(422, `That's ${length} ${length === 1 ? 'character' : 'characters'}. It needs ${PASSWORD_MIN} or more.`);
    }
    if (password !== form.get('same')) return refuse(422, "The two don't match. Type both again.");

    const name = foldName(person.name);
    const session = await turns.take(name, async () => {
      const set = await setPassword(store, secret, password);
      if (set.ok) {
        justUsed.set(secret, set.person);
        setTimeout(() => justUsed.delete(secret), 60_000).unref();
      } else if (!justUsed.has(secret) || guesses.mustWait(name)) {
        return undefined;
      }
      const session = await logIn(store, person.name, password);
      // No way around the wait: with a used link this is a login like any other.
      if (session === undefined) guesses.wrong(name);
      return session;
    });
    // One wait for both: nobody gets their password set and then hears that there are too many people.
    if (session === undefined) return linkFor(store, secret) ? refuse(503, TOO_MANY) : sendHtml(reply, 404, deadLinkPage());
    guesses.right(name);
    startLogin(request, reply, session);
    return reply.redirect('/admin?password=set', 303);
  });

  function linkShown(request: FastifyRequest<{ Params: { secret: string } }>, { id, name }: Person) {
    const login = loginOf(request);
    const same = login !== undefined && login !== 'server password' && login.id === id;
    const instead = login === undefined || same ? undefined : login === 'server password' ? login : { person: login.name };
    return { secret: request.params.secret, name, instead };
  }

  // Whose login a request came with. Looked up each time, so being taken out counts from the next look.
  function loginOf(request: FastifyRequest): Person | 'server password' | undefined {
    const session = sessionIn(request);
    if (session === undefined) return undefined;
    return sessions.has(session) ? 'server password' : whoIs(store, session);
  }

  // What the browser may keep words under for this request's login (#308, part 2): the person's id. Nothing for the server password,
  // which isn't a person. Logins of the same person share it, so a new login is offered what an earlier one typed.
  function keepOf(request: FastifyRequest): string | undefined {
    const login = loginOf(request);
    if (login === undefined || login === 'server password') return undefined;
    return String(login.id);
  }

  // The one place that says who's an owner.
  const isOwner = (login: Person | 'server password' | undefined) => login === 'server password' || login?.kind === 'owner';

  // An address with nothing at it is for whoever's logged in: it's the page that says so.
  function mayOpen(request: FastifyRequest, login: Person | 'server password'): boolean {
    return request.is404 || request.routeOptions.config.for === 'editor' || isOwner(login);
  }

  // Whether a page shows what only owners can do.
  function ownerHere(request: FastifyRequest): boolean {
    try {
      return isOwner(loginOf(request));
    } catch {
      return false;
    }
  }

  // For before anything's decided: when the file can't be read just now, a login counts, and what comes after finds out.
  function maybeLoggedIn(request: FastifyRequest): boolean {
    try {
      return loginOf(request) !== undefined;
    } catch {
      return true;
    }
  }

  function writerOf(request: FastifyRequest): Writer {
    const login = loginOf(request);
    if (login === undefined) throw new Error('a write without a login');
    return login === 'server password' ? 'admin' : { person: login.id, name: login.name };
  }

  // Said beside Log out, once there are people to tell apart.
  function whoFor(request: FastifyRequest): Late['who'] {
    try {
      const login = loginOf(request);
      if (login === 'server password') return store.hasPeople() ? login : undefined;
      return login && { person: login.name };
    } catch {
      return undefined;
    }
  }

  // The cookie outlives the browser being closed, as long as any browser lets it: when the login ends is up to the file.
  function startLogin(request: FastifyRequest, reply: FastifyReply, session: string): void {
    endLogin(request);
    reply.header('set-cookie', `${SESSION_COOKIE}=${session}; ${cookieRules(request)}; Max-Age=${400 * 24 * 60 * 60}`);
  }

  function endLogin(request: FastifyRequest): void {
    const session = sessionIn(request);
    if (session !== undefined && !sessions.delete(session) && whoIs(store, session)) logOut(store, session);
  }

  function passwordMatches(given: string): boolean {
    return timingSafeEqual(digest(given), expected);
  }

  // Home and types

  app.get<{ Querystring: { loaded?: string; password?: string } }>('/', EDITOR, async (request, reply) =>
    sendHtml(reply, 200, writingHome({ passwordSet: request.query.password === 'set' }, anyEntries() ? everythingForm() : '', loginOf(request))),
  );

  app.get<{ Querystring: { loaded?: string } }>('/setup', OWNER, async (request, reply) =>
    sendHtml(reply, 200, setupPage(store.listTypes(), { loaded: request.query.loaded === '1' })),
  );

  app.get('/new-type', OWNER, async (_request, reply) => sendHtml(reply, 200, typeFormPage(draftOfNew(), store.listTypes())));

  app.post('/types', OWNER, async (request, reply) => {
    const sent = formOf(request);
    const draft = draftFromForm(undefined, sent);
    const keys = makeUpKeys(store, draft);
    if (keys) return showKeys(reply, keys);
    const result = createType(store, { key: sent.get('type_key') ?? undefined, label: draft.label, fields: changesOf(draft.rows) });
    return showOutcome(reply, result, draft);
  });

  app.get<{ Params: { key: string }; Querystring: { saved?: string; purged?: string; formatted?: string } }>('/types/:key', OWNER, async (request, reply) => {
    const current = store.getType(request.params.key);
    if (!current) return sendHtml(reply, 404, notFoundPage());
    const formatted = current.fields.find((field) => field.key === request.query.formatted && field.kind === 'rich_text' && !field.hidden)?.label;
    const notes = { saved: request.query.saved === '1', purged: request.query.purged === '1', formatted };
    return sendHtml(reply, 200, typeFormPage(withFilled(draftOf(current)), store.listTypes(), undefined, notes));
  });

  app.post<{ Params: { key: string } }>('/types/:key', OWNER, async (request, reply) => {
    const current = store.getType(request.params.key);
    if (!current) return sendHtml(reply, 404, notFoundPage());
    const sent = formOf(request);
    const draft = draftFromForm(current, sent);
    const keys = makeUpKeys(store, draft);
    if (keys) return showKeys(reply, keys);
    const result = changeType(store, current.key, {
      version: draft.version,
      // A frozen type's form doesn't send its key, so this is undefined and the key stays put. If the form was
      // opened before the first entry, the typed key is sent and the rules refuse it.
      key: sent.get('type_key') ?? undefined,
      label: draft.label,
      fields: changesOf(draft.rows),
      publishing: draft.publishing,
      previewAddress: draft.previewAddress,
    });
    return showOutcome(reply, result, draft);
  });

  // Turns a rule result into a page: the saved type, or the same form again with what was typed and why.
  function showOutcome(reply: FastifyReply, result: RuleResult, draft: TypeDraft) {
    if (result.ok) return reply.redirect(`/admin/types/${result.type.key}?saved=1`, 303);
    const stale = draft.current !== undefined && draft.version !== draft.current.version;
    const fields = boxesOf(draft, result.pointers);
    const rowsAt = (part: FieldPart) => fields.flatMap((box) => (box.part === part && box.row !== undefined ? [draft.rows[box.row]!] : []));
    // A new field with no Label may be one nobody meant to add, so the way out is said too.
    const unnamed = rowsAt('label').some((row) => row.from === undefined && row.label.trim() === '');
    // The rules say how a program names the type to point at. On this page it's a list to pick from.
    const unpicked = rowsAt('target').find((row) => !row.target);
    const message = unnamed
      ? 'A new field is filled in but has no Label. Give it one, or set it back to an empty Text field.'
      : unpicked
        ? `"${unpicked.label.trim()}" needs a type to point at. Pick one under Points at.`
        : result.message;
    const failure: Notice = {
      message,
      stale,
      fields,
      waiting: result.waiting,
      ...namedEntries(store, draft.current, result.entries),
      ...namedGroups(store, draft.current, result.groups, result.moreGroups),
    };
    return sendHtml(reply, 422, typeFormPage(withFilled(draft), store.listTypes(), failure));
  }

  // The same form, with a key filled in for every name none could be made from. Nothing's saved: the next press does that.
  function showKeys(reply: FastifyReply, { draft, names, fields }: MadeUpKeys) {
    const shown = names.slice(0, 6).map((name) => `"${name}"`).join(', ') + (names.length > 6 ? ` and ${names.length - 6} more` : '');
    const one = names.length === 1;
    const message =
      `Not saved yet. Programs use keys, which start with a letter from a to z, and none can be made from ${shown}. ` +
      `${one ? 'Its' : 'Each'} Key box has one filled in: press ${draft.current ? 'Save changes' : 'Make type'} again to keep ${one ? 'it' : 'them'}, or type your own first. ` +
      (draft.current?.hasEntries
        ? `${one ? "It can't" : "They can't"} change after that.`
        : `${one ? 'It' : 'They'} can't change once the type has its first entry.`);
    return sendHtml(reply, 422, typeFormPage(withFilled(draft), store.listTypes(), { message, fields }));
  }

  // Which removed fields still have values, so the form can offer to remove them.
  function withFilled(draft: TypeDraft): TypeDraft {
    const type = draft.current;
    if (!type) return draft;
    const filled = type.fields.filter((field) => field.hidden && store.countValues(type.key, field.key) > 0);
    return { ...draft, filled: new Set(filled.map((field) => field.key)) };
  }

  app.get<{ Params: { key: string }; Querystring: { moved?: string; before?: string } }>('/types/:key/order', OWNER, async (request, reply) => {
    const type = store.getType(request.params.key);
    if (!type) return sendHtml(reply, 404, notFoundPage());
    return sendHtml(reply, 200, orderPage(type, { moved: request.query.moved, before: request.query.before }));
  });

  app.post<{ Params: { key: string } }>('/types/:key/order', OWNER, async (request, reply) => {
    const type = store.getType(request.params.key);
    if (!type) return sendHtml(reply, 404, notFoundPage());
    const sent = formOf(request);
    const way = sent.has('up') ? 'up' : 'down';
    const key = sent.get(way) ?? '';
    const result = moveField(store, type.key, key, way, versionSent(sent));
    if (!result.ok) return sendHtml(reply, 422, orderPage(type, { refusal: result.message }));
    const before = calledAfter(type)?.key;
    return reply.redirect(`/admin/types/${type.key}/order?${new URLSearchParams({ moved: key, ...(before !== calledAfter(result.type)?.key && before !== undefined && { before }) })}`, 303);
  });

  // Removing the values of a removed field. It asks first, like deleting an entry.

  app.get<{ Params: { key: string; field: string } }>('/types/:key/fields/:field/purge', OWNER, async (request, reply) => {
    const type = store.getType(request.params.key);
    const field = type?.fields.find((f) => f.key === request.params.field);
    if (!type || !field) return sendHtml(reply, 404, notFoundPage());
    const count = field.hidden ? store.countValues(type.key, field.key) : 0;
    if (count === 0) return reply.redirect(`/admin/types/${type.key}`, 303);
    return sendHtml(reply, 200, purgePage(type, field, count, undefined, store.countDeletedValues(type.key, field.key)));
  });

  app.post<{ Params: { key: string; field: string } }>('/types/:key/fields/:field/purge', OWNER, async (request, reply) => {
    const type = store.getType(request.params.key);
    const field = type?.fields.find((f) => f.key === request.params.field);
    if (!type || !field) return sendHtml(reply, 404, notFoundPage());
    // Nothing left to remove: the button was pressed twice, and the first press did it.
    if (field.hidden && store.countValues(type.key, field.key) === 0) {
      return reply.redirect(`/admin/types/${type.key}`, 303);
    }
    const result = purgeField(store, type.key, field.key, versionSent(formOf(request)));
    if (result.ok) return reply.redirect(`/admin/types/${type.key}?purged=1`, 303);
    return sendHtml(reply, 422, purgePage(type, field, 0, result.message));
  });

  // Turning long text into formatted text (#212). It asks first, and says what it found.

  app.get<{ Params: { key: string; field: string } }>('/types/:key/fields/:field/format', OWNER, async (request, reply) => {
    const type = store.getType(request.params.key);
    const field = type?.fields.find((f) => f.key === request.params.field);
    if (!type || !field) return sendHtml(reply, 404, notFoundPage());
    // Before the first entry its Kind can just be changed.
    if (field.kind !== 'long_text' || field.hidden || !type.hasEntries) return reply.redirect(`/admin/types/${type.key}`, 303);
    cutOffAtStop(reply.raw);
    const found = await beforeFormatting(store, type, field, () => reply.raw.destroyed);
    if (!found) return reply;
    return sendHtml(reply, 200, formatPage(type, field, { ...found, tags: namedEntries(store, type, found.tags) }));
  });

  app.post<{ Params: { key: string; field: string } }>('/types/:key/fields/:field/format', OWNER, async (request, reply) => {
    const type = store.getType(request.params.key);
    const field = type?.fields.find((f) => f.key === request.params.field);
    if (!type || !field) return sendHtml(reply, 404, notFoundPage());
    const done = `/admin/types/${type.key}?formatted=${field.key}`;
    // The button was pressed twice, and the first press did it.
    if (field.kind === 'rich_text' && !field.hidden) return reply.redirect(done, 303);
    const result = turnFormatted(store, type.key, field.key, versionSent(formOf(request)));
    if (result.ok) return reply.redirect(done, 303);
    return sendHtml(reply, 422, formatPage(type, field, undefined, result.message));
  });

  // Types as a file, to take to another sallimmang. See type-file.ts.

  app.get<{ Querystring: { type?: string } }>('/type-file', OWNER, async (request, reply) => {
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

  app.get('/load-types', OWNER, async (_request, reply) => sendHtml(reply, 200, loadTypesPage()));

  app.post('/load-types', OWNER, async (request, reply) => {
    const sent = formOf(request);
    if (sent.has(NOT_UTF8)) return sendHtml(reply, 422, loadTypesPage(notUtf8().message));
    const text = sent.get('file') ?? '';
    if (text.trim() === '') return sendHtml(reply, 422, loadTypesPage('No file was picked, or it was empty. Pick one, then press the button again.'));
    const file = readTypeFile(text);
    if (!file.ok) return sendHtml(reply, 422, loadTypesPage(file.message));
    return showLoad(reply, text, tryTypes(store, file.types));
  });

  app.post('/load-types/yes', OWNER, async (request, reply) => {
    const sent = formOf(request);
    const text = sent.get('file') ?? '';
    const file = readTypeFile(text);
    if (!file.ok) return sendHtml(reply, 422, loadTypesPage(file.message));
    const result = loadTypes(store, file.types, seenIn(sent.get('seen')));
    if (result.ok) return reply.redirect('/admin/setup?loaded=1', 303);
    if (result.reason === 'stale') return showLoad(reply, text, tryTypes(store, file.types), true);
    return showLoad(reply, text, result);
  });

  // What a file would do, or why it can't. `changedSince` is after pressing Load, when a type here isn't what the person
  // saw. If the file has nothing left to do, that's no problem: it's also what pressing Load twice comes to.
  function showLoad(reply: FastifyReply, text: string, result: LoadResult, changedSince = false) {
    if (result.ok) {
      const stale = changedSince && result.types.some((type) => type.what !== 'same');
      const types = result.types.map((type) => ({
        ...type,
        changes: type.changes.map((change) => ({ message: change.message, ...namedEntries(store, store.getType(type.key), change.entries) })),
      }));
      return sendHtml(reply, stale ? 422 : 200, loadTypesPreviewPage(text, JSON.stringify(result.seen), types, stale));
    }
    const refused = result.reason === 'refused' ? result.refused : [];
    return sendHtml(
      reply,
      422,
      loadTypesRefusedPage(
        refused.map((type) => ({
          typeKey: type.key,
          label: type.label,
          notice: {
            message: type.message,
            ...namedEntries(store, store.getType(type.key), type.entries),
            ...namedGroups(store, store.getType(type.key), type.groups, type.moreGroups),
          },
        })),
      ),
    );
  }

  // Entries. Each write goes through entries.ts, the same code the API uses.

  // Holds the files a form came with and puts their ids into what was sent. `current` is what the entry being saved has
  // now. Has to come before the form is read.
  function withPictures(request: FastifyRequest, type: TypeRecord, sent: URLSearchParams, current: Data | undefined) {
    const uploads = request.body instanceof FormBody ? request.body.uploads : new Map<string, Upload>();
    return takePictures(store, type, sent, uploads, current, pictureGone);
  }

  // The answer when a picture can't be taken: nothing is saved, and what was typed stays.
  function pictureFailure(type: TypeRecord, failed: ReadonlyMap<string, string>): EntryFailure {
    const fields = visibleFieldsOf(type).flatMap(({ key }) => (failed.has(key) ? [{ key, message: failed.get(key)! }] : []));
    const count = fields.length === 1 ? '1 field needs' : `${fields.length} fields need`;
    return { message: `Not saved: ${count} fixing.`, fields };
  }

  // Files on their way out, and searches and finds still going. A slow line takes a file for minutes, ten searches at once in a
  // big type take longer than the ten seconds docker gives us. So a stop cuts them off, and the browser says it failed.
  const underWay = new Set<Readable | ServerResponse>();
  app.addHook('preClose', async () => {
    for (const one of underWay) one.destroy();
  });
  // A move that's going stops between its lots once the server is stopping (#278).
  let stopping = false;
  app.addHook('preClose', async () => {
    stopping = true;
  });
  const cutOffAtStop = (one: Readable | ServerResponse) => {
    underWay.add(one);
    one.once('close', () => underWay.delete(one));
  };

  // Every entry form is made here, so each one gets the reference lists as they are now.
  async function sendForm(reply: FastifyReply, status: number, form: Omit<EntryForm, 'pickers' | 'why' | 'shots' | 'finding' | 'time'>) {
    const newId = form.entry ? undefined : (form.newId ?? randomUUID());
    const sent = reply.request.body === undefined ? undefined : formOf(reply.request);
    const finding = sent && findingIn(sent);
    // A find reads every name. Nothing has been saved when one is on its way, so it can be cut off like a search.
    if (finding?.words.size) cutOffAtStop(reply.raw);
    const gone = () => reply.raw.destroyed;
    // The clash screen's answers come back with the form, whatever hands it back (#127 clause 7).
    const clash = form.clash ?? (sent && clashedIn(form.type, sent));
    // A form that saves to apps at once can't point at what isn't out.
    const unpublished = form.type.publishing === true && !form.bringing && form.putting === undefined && !form.fixing;
    const current = form.failure?.current ?? (clash ? form.entry : undefined);
    const putting = form.putting !== undefined;
    // Only the entry's own page leads to them.
    const own = form.entry && !form.bringing && !putting && !form.fixing;
    // Without marks there's nothing to merge by, so no buttons that would.
    let publishing =
      own && form.marks
        ? publishingOf(reply.request, form.type, form.entry!.id)
        : !form.entry && form.type.publishing
          ? { waiting: 0, apps: {}, boxes: new Map() }
          : undefined;
    const pickers = await pickersOf(store, form.type, { values: form.values, finding, current, apps: publishing?.apps, gone, unpublished, index });
    // Whoever asked has left, or we're stopping.
    if (!pickers) return reply.hijack();
    const under = form.fixing && form.entry ? publishingOf(reply.request, form.type, form.entry.id)?.boxes : undefined;
    const time = publishing || under ? timeOf(reply.request, form.type, form.entry?.id) : undefined;
    const why = form.bringing || putting ? whyNot(form, pickers) : undefined;
    const earlier = own
      ? store.listSaves(form.type.key, form.entry!.id).length > 0 ||
        (form.type.publishing === true && store.listThrown(form.type.key, form.entry!.id).length > 0) ||
        store.listTakenOff(form.entry!.id).length > 0
      : false;
    const pointing = own ? await pointingHere(store, form.entry!) : undefined;
    const moveLink = pointing && pointing.length > 0 && form.entry ? moveLinkOf(store, form.type, form.entry) : undefined;
    const apps = putting && form.entry ? appsOf(form.type, form.entry.id) : undefined;
    const shots = shotsOf(store, visibleFieldsOf(form.type), form.values);
    if (scriptsOf(form.type, pickers).length > 0) reply.header('content-security-policy', SCRIPT_POLICY);
    // What's waiting, as the page was opened on it, goes along with a form that's handed back, as the version does.
    // Publish would otherwise send out what was saved meanwhile and isn't on the screen.
    // A form from before publishing was on came with nothing waiting.
    const carried = form.fresh || !sent ? undefined : (sent.get('w') ?? '0');
    // A new entry's form has nothing waiting, whatever the page it came from had: that entry is gone.
    if (publishing && form.entry && carried !== undefined) publishing = { ...publishing, waiting: Number(carried), saw: sent!.get('u') ?? undefined };
    // A page made from what was sent is never a save: what it shows is a change to whoever leaves it (#308).
    const unsaved = sent !== undefined;
    const keep = keepOf(reply.request);
    const restored = sent?.has('restore') === true;
    return sendHtml(reply, status, entryFormPage(store, { ...form, clash, newId, pickers, finding, why, earlier, pointing, moveLink, shots, publishing, time, apps, under, unsaved, keep, restored }));
  }

  // For a form that brings a deleted entry back or puts an earlier save back: what it had that can't stay, in words about the entry, not about
  // something the person picked or a script sent. An entry that points at itself is offered itself.
  function whyNot({ type, entry, values, putting }: Omit<EntryForm, 'pickers' | 'why'>, pickers: Map<string, Picker>): Map<string, string> {
    const then = putting === undefined ? 'this one' : 'put this back';
    const why = new Map<string, string>();
    for (const field of type.fields.filter((f) => !f.hidden)) {
      const value = values.get(field.key)?.trim() ?? '';
      if (value === '') continue;
      const rest = field.required ? 'Pick another.' : 'Pick another, or leave it at No answer yet.';
      if (field.kind === 'choice') {
        const choice = field.choices?.find((c) => c.key === value);
        if (!choice || choice.hidden) why.set(field.key, `"${choice?.label ?? value}" isn't a choice for "${field.label}" any more. ${rest}`);
      }
      const picker = pickers.get(field.key);
      if (!picker || picker.options.some((option) => option.id === value)) continue;
      if (value === entry!.id && picker.target.key === type.key) {
        pickers.set(field.key, { ...picker, options: [{ id: value, name: 'This entry' }, ...picker.options] });
        continue;
      }
      const target = store.getDeleted(picker.target.key, value);
      why.set(
        field.key,
        target
          ? `"${field.label}" was "${entryName(store, picker.target, target.entry, 'every')}", which is deleted${putting === undefined ? ' too' : ''}. ` +
              `Bring that back first, from the deleted ${picker.target.label} entries, then ${then}. ` +
              `Or ${rest.charAt(0).toLowerCase()}${rest.slice(1)}`
          : `What "${field.label}" pointed at isn't in "${picker.target.label}" any more. ${rest}`,
      );
    }
    return why;
  }

  app.get<{ Params: { key: string }; Querystring: { deleted?: string; added?: string; already?: string; before?: string; at?: string; waiting?: string; rank?: string; tie?: string; unpublished?: string; after?: string } }>(
    '/types/:key/entries',
    EDITOR,
    async (request, reply) => {
      const type = store.getType(request.params.key);
      if (!type) return sendHtml(reply, 404, notFoundPage());
      // The cursor is the `next` of the page before; anything else is not a cursor, so the newest page is shown.
      const cursor = (text: string | undefined) => (/^\d+$/.test(text ?? '') && Number.isSafeInteger(Number(text)) ? Number(text) : undefined);
      const safe = cursor(request.query.before);
      const rank = Math.min(cursor(request.query.rank) ?? 0, 2);
      if (type.publishing && request.query.waiting === '1') return sendHtml(reply, 200, shownWaiting(type, safe === undefined ? undefined : { rank, before: safe, tie: cursor(request.query.tie) ?? 0 }));
      if (type.publishing && request.query.unpublished === '1') return sendHtml(reply, 200, shownUnpublished(type, cursor(request.query.after)));
      // The form over the list says what to look for in its own names. That's an address to keep, once nothing's left to pick.
      let sent = new URLSearchParams(request.url.split('?').slice(1).join('?'));
      let finding: Finding | undefined;
      if (sent.has('narrow')) {
        if (!handedBack(sent)) {
          const asked = askedIn(type, sent);
          return reply.redirect(`/admin/types/${type.key}/entries${asked.size === 0 ? '' : `?${asked}`}`, 303);
        }
        // An only match was ticked for them, and they're looking again, not finding with it: that tick doesn't count.
        for (const [name, only] of [...sent]) {
          if (name.startsWith('one_') && sent.get(`f_${name.slice(4)}`) === only) sent.delete(`f_${name.slice(4)}`);
        }
        finding = findingIn(sent);
        sent = askedIn(type, sent);
      }
      // An address with two of them, nobody typed that into the box.
      const words = sent.getAll('q').length === 1 ? wordsOf(sent.get('q')!) : [];
      const on = narrowingIn(store, type, sent);
      if (words.length > 0 || finding) cutOffAtStop(reply.raw);
      const gone = () => reply.raw.destroyed;
      const options = { limit: LIST_SHOWN, before: safe };
      const page: SearchPage | undefined = on.wrong
        ? { entries: [], next: null }
        : words.length > 0 || on.where.length > 0
          ? await searchEntries(store, type, words, { ...options, at: typeof request.query.at === 'string' ? request.query.at : undefined, gone, index, where: on.where, by: on.by?.key })
          : type.publishing
            ? store.listWithNew(type.key, options)
            : store.listEntries(type.key, options);
      const total = countAll(type);
      // With one page of entries there's nothing to look for that isn't on it.
      const formed = narrowable(type).length > 0 && (total > LIST_SHOWN || words.length > 0 || isNarrowed(on));
      const pickers = page && formed ? await pickersOf(store, type, { values: on.picked, finding, gone, unpublished: type.publishing, index }) : new Map();
      // Whoever asked has left, or we're stopping.
      if (!page || !pickers) return reply.hijack();
      const added = /^[1-9]\d{0,5}$/.test(request.query.added ?? '') ? Number(request.query.added) : undefined;
      const notes = {
        deleted: request.query.deleted === '1',
        kept: store.countDeleted(type.key) > 0,
        added,
        already: request.query.already === '1',
        words,
        first: safe === undefined,
        waiting: type.publishing ? store.countWaiting(type.key) : 0,
        unpublished: type.publishing ? store.countUnpublished(type.key) : 0,
        timed: type.publishing ? store.countTimed(type.key) : undefined,
        others: store.listTypes().length > 1,
      };
      const undated = on.by && words.length === 0 ? countWithout(store, type, on.by.key, on.where.filter(({ key }) => key !== on.by!.key)) : 0;
      const narrowed = formed ? { on, pickers, finding, total: words.length > 0 || on.where.length > 0 ? page.total : total, undated } : undefined;
      if (formed && narrowScripts(type).length > 0) reply.header('content-security-policy', SCRIPT_POLICY);
      return sendHtml(reply, 200, entryListPage(type, page, listed(type, page.entries, words, on), total, notes, narrowed));
    },
  );

  // What a list says about these. `words` and `on` are what somebody looked for.
  function listed(type: TypeRecord, entries: readonly Entry[], words: readonly string[], on: Pick<Narrowing, 'where' | 'by'> = { where: [] }): Listed {
    const changes = type.publishing ? entries.flatMap((entry) => (entry.version === 0 ? [] : [[entry, store.getWaiting(type.key, entry.id)] as const])) : [];
    const lines = changes.map(([entry, one]) => [entry.id, one && notYet(store, type, entry, one.data, words, on)] as const);
    return {
      entries,
      names: listNames(store, type, entries, 'every'),
      details: rowDetails(store, type, entries, on.by),
      waiting: {
        here: new Set(changes.flatMap(([entry, one]) => (one ? [entry.id] : []))),
        off: new Set(changes.flatMap(([entry]) => (store.getUnpublished(entry.id) ? [entry.id] : []))),
        lines: new Map(lines.filter((line): line is [string, string] => line[1] !== undefined)),
      },
    };
  }

  // Writing (#240): what's not published yet, newest five of every type, what this person saved last, and how many entries each kind has.
  const WRITING_WAITING = 5;
  function writingHome(notes: { passwordSet?: boolean }, find: Html | '', login: Person | 'server password' | undefined): Html {
    const types = store.listTypes();
    const noteOf = (one: { id: string; type: string; at: string; by: Writer | null }): WritingNote => {
      const type = types.find(({ key }) => key === one.type)!;
      const entry = entryOrNew(type, one.id)!;
      const name = listNames(store, type, [entry], 'every')[0]!;
      return { id: one.id, name, type, at: one.at, by: one.by, off: store.getUnpublished(one.id) !== undefined, timed: rowTime(one.id) };
    };
    const waiting = store.recentWaiting(WRITING_WAITING).map((one) => {
      const last = Object.values(one.was).sort((a, b) => b.at.localeCompare(a.at))[0];
      return noteOf({ id: one.id, type: one.type, at: one.at, by: last?.by ?? null });
    });
    // Someone with a login sees their own saves; the server password sees everyone's, as it sees everything else.
    // What's under Not published yet isn't said twice. Asked for that many more, so the list still fills.
    const above = new Set(waiting.map((one) => one.id));
    const saved = store
      .recentSaves(WRITING_WAITING + above.size, login === undefined || login === 'server password' ? undefined : login.id)
      .filter((one) => !above.has(one.id))
      .slice(0, WRITING_WAITING)
      .map(noteOf);
    const counts = new Map(types.map((type) => [type.key, countAll(type)]));
    return writingPage(types, notes, find, waiting, counts, saved, login === 'server password' ? 'Saved last' : 'You saved last', undone(types));
  }

  // What was set to go out and didn't, and what should have by now (#225).
  const UNDONE_SHOWN = 5;
  function undone(types: readonly TypeRecord[]): Undone {
    const all = store.refusedTimed();
    const shown = all.slice(0, UNDONE_SHOWN).map(({ id, type: key }) => {
      const type = types.find((one) => one.key === key)!;
      return { id, type, name: listNames(store, type, [entryOrNew(type, id)!], 'every')[0]! };
    });
    return { refused: shown, total: all.length, stuck: store.dueBy(new Date(Date.now() - LATE).toISOString()).length };
  }

  // From the first one, though a few are all on the page: with no box anywhere it looks like nothing can be searched.
  const anyEntries = (): boolean => store.listTypes().some((type) => countAll(type) > 0);

  app.get<{ Querystring: { q?: string } }>('/search', EDITOR, async (request, reply) => {
    const words = typeof request.query.q === 'string' ? wordsOf(request.query.q) : [];
    if (words.length === 0) return reply.redirect('/admin', 303);
    cutOffAtStop(reply.raw);
    const found = [];
    for (const type of store.listTypes()) {
      const page = await searchEntries(store, type, words, { limit: OF_EACH, gone: () => reply.raw.destroyed, index });
      // Whoever asked has left, or we're stopping.
      if (!page) return reply.hijack();
      found.push({ type, listed: listed(type, page.entries, words), more: page.next !== null });
    }
    return sendHtml(reply, 200, everythingPage(words, found));
  });

  // Every entry of a type as a csv file, in the shape paste reads back (#121). A download, so nothing is changed by it.
  app.get<{ Params: { key: string } }>('/types/:key/export.csv', EDITOR, async (request, reply) => {
    const type = store.getType(request.params.key);
    if (!type) return sendHtml(reply, 404, notFoundPage());
    if (type.fields.every((field) => field.hidden)) return reply.redirect(`/admin/types/${type.key}/entries`, 303);
    const exported = entriesAsCsv(store, type, ownAddress(request));
    if (!exported.ok) return sendHtml(reply, 422, exportRefusedPage(exported.problem, exported.from, exported.target, exported.blank));
    const file = Readable.from(exported.pieces, { objectMode: false });
    cutOffAtStop(file);
    return reply
      .code(200)
      .type('text/csv; charset=utf-8')
      .header('content-disposition', `attachment; filename="${type.key}.csv"`)
      .send(file);
  });

  // A blank form's address carries the id its entry will get. After Back a browser can fetch the form again and put the
  // old typing into it, and the same address makes it the same form, so pressing Add saves nothing twice (#70).
  const blankForm = (typeKey: string, added?: string) =>
    `/admin/types/${typeKey}/entries/new?${new URLSearchParams({ ...(added !== undefined && { added }), id: randomUUID() })}`;

  app.get<{ Params: { key: string }; Querystring: { added?: string; id?: string } }>(
    '/types/:key/entries/new',
    EDITOR,
    async (request, reply) => {
      const type = store.getType(request.params.key);
      if (!type) return sendHtml(reply, 404, notFoundPage());
      const text = request.query.added === undefined ? undefined : String(request.query.added);
      const newId = ourId(request.query.id);
      if (newId === undefined) return reply.redirect(blankForm(type.key, text), 303);
      const entry = text ? store.getEntry(type.key, text) : undefined;
      const added = entry && { id: entry.id, name: entryName(store, type, entry, 'every') };
      const count = countAll(type);
      return sendForm(reply, 200, { type, values: blankValues(type), version: 0, newId, added, count });
    },
  );

  app.post<{ Params: { key: string; field: string } }>('/types/:key/fields/:field/picture', HELD_PICTURE_ROUTE, async (request, reply) => {
    const type = store.getType(request.params.key);
    const field = type?.fields.find((one) => one.key === request.params.field && !one.hidden);
    if (!type || !field) return answerJson(reply, 404, NO_FIELD);
    if (field.kind !== 'rich_text') return answerJson(reply, 422, notFormatted(field.label));
    const body = request.body instanceof FormBody ? request.body : undefined;
    const upload = body?.uploads.get(field.key);
    if (!body || body.files.size !== 1 || upload === undefined) return answerJson(reply, 400, NO_PICTURE);
    if (!upload.ok) return answerJson(reply, 422, pictureWhyNot(field.label, upload));
    return reply.code(201).send({ id: store.holdPicture(type.key, field.key, upload) });
  });

  app.post<{ Params: { key: string } }>('/types/:key/entries', PICTURE_ROUTE, async (request, reply) => {
    const type = store.getType(request.params.key);
    if (!type) return sendHtml(reply, 404, notFoundPage());
    const sent = inMarks(type, formOf(request));
    // The form keeps its id however often it comes back.
    const newId = ourId(sent.get('id'));
    const failed = withPictures(request, type, sent, newId === undefined ? undefined : entryOrNew(type, newId)?.data);
    const { values, data, lost } = readEntryForm(type, sent);
    const form = { type, values, version: 0, newId };
    if (lost.length > 0) return sendForm(reply, 422, { ...form, failure: lostFailure(store, lost) });
    if (failed.size > 0) return sendForm(reply, 422, { ...form, failure: pictureFailure(type, failed) });
    if (handedBack(sent)) return sendForm(reply, 200, { ...form, updated: sent.has('lists') });
    if (type.publishing) {
      // Enter, and a page from before publishing was on, save without publishing.
      const [out, later] = [sent.has('publish'), sent.has('later')];
      const kept = onlyOnce(type, sent, newId, () =>
        out || later ? addPublished(store, type.key, data, newId, writerOf(request), later) : addWaiting(store, type.key, data, newId, writerOf(request)),
      );
      if (kept === 'made') return sendMade(reply, type, form);
      if (kept.ok) {
        const own = `/admin/types/${type.key}/entries/${kept.id}`;
        // The page that asks when, or whether now, if this form was sent before and has a time by now.
        if ((out || later) && kept.waiting) return reply.redirect(`${own}/${later ? 'time' : 'publish'}?${seenQuery(seenNow(type, kept.id))}`, 303);
        // Not published is not finished, so they stay on it (#288). Nothing waiting: this form published it before.
        if (sent.has('publish')) return reply.redirect(blankForm(type.key, kept.id), 303);
        const said = kept.waiting ? 'unpublished' : 'published';
        return reply.redirect(`${own}?back=${said}`, 303);
      }
      if (kept.reason !== 'invalid') return sendHtml(reply, 404, notFoundPage());
      const message = out || later ? notPublished(kept.fields) : kept.message;
      return sendForm(reply, 422, { ...form, failure: { message, fields: kept.fields } });
    }
    // A page from when publishing was on has a button that says it won't publish. Saving now would.
    if (sent.has('w') && !sent.has('publish')) {
      const refusal = `Not saved. Publishing was turned off for ${type.label} while you had this open, so saving now goes straight to apps. Press Add entry if that's what you want.`;
      return sendForm(reply, 422, { ...form, refusal });
    }
    const result = onlyOnce(type, sent, newId, () => createEntry(store, type.key, data, newId, writerOf(request)));
    if (result === 'made') return sendMade(reply, type, form);
    // On to a blank form, not the new entry's own: typing the next one there would save over this one.
    if (result.ok) return reply.redirect(blankForm(type.key, result.entry.id), 303);
    if (result.reason !== 'invalid') return sendHtml(reply, 404, notFoundPage());
    const failure = { message: result.message, fields: result.fields };
    return sendForm(reply, 422, { ...form, failure });
  });

  // One add form makes one entry without asking (#379). Sent again with something else in it, it's Back to fix a typo or Back to
  // type the next one, and only the person knows which: so whatever `save` wrote is taken back and they're told. `second` is what
  // the page that told them sends, and then it's added. A refusal is taken back too, since `save`'s own transaction is inside
  // this one and can't.
  function onlyOnce<T extends { ok: boolean; id?: string; entry?: Entry }>(type: TypeRecord, sent: URLSearchParams, id: string | undefined, save: () => T): T | 'made' {
    if (id === undefined || sent.get('second') === id || !entryOrNew(type, id)) return save();
    const back = new Error('taken back');
    let result: T | undefined;
    try {
      return store.transaction(() => {
        result = save();
        if (result.ok && (result.id ?? result.entry?.id) === id) return result;
        throw back;
      });
    } catch (error) {
      if (error !== back) throw error;
      return result!.ok ? 'made' : result!;
    }
  }

  function sendMade(reply: FastifyReply, type: TypeRecord, form: Parameters<typeof sendForm>[2] & { newId?: string }) {
    const first = entryOrNew(type, form.newId!)!;
    const name = entryName(store, type, withWaiting(type, first), 'every');
    const refusal = html`Nothing was saved this time. This form already made <a href="/admin/types/${type.key}/entries/${first.id}" target="_blank" rel="noopener">${name}</a> (opens in a new tab). To change that one, open it. To add this as well, as a second one, press the button again.`;
    return sendForm(reply, 422, { ...form, refusal, second: form.newId });
  }

  const needFixing = (fields: readonly unknown[]): string => `${fields.length === 1 ? '1 field needs' : `${fields.length} fields need`} fixing.`;
  const notPublished = (fields: readonly unknown[]): string => `Not published: ${needFixing(fields)}`;

  // Boxes that apps get something else in than when what's waiting there was started.
  function pickOne(type: TypeRecord, keys: readonly string[]): string {
    const names = visibleFieldsOf(type).filter((field) => keys.includes(field.key)).map((field) => field.label);
    return `${names.join(' and ')} ${names.length === 1 ? 'was' : 'were'} changed since ${names.length === 1 ? 'this change was' : 'these changes were'} made. ${names.length === 1 ? 'Pick which one to keep' : 'Pick one for each'}.`;
  }

  // An entry, or a new one that isn't published: that one has no version.
  const entryOrNew = (type: TypeRecord, id: string): Entry | undefined =>
    store.getEntry(type.key, id) ?? (type.publishing ? store.getNewEntry(type.key, id) : undefined);

  const countAll = (type: TypeRecord): number => store.countEntries(type.key) + (type.publishing ? store.countNewEntries(type.key) : 0);

  // Rows from a spreadsheet. The paste page's address carries the id of this paste, like a blank entry form's.
  const pasteStart = (typeKey: string) => `/admin/types/${typeKey}/entries/paste?${new URLSearchParams({ id: randomUUID() })}`;

  app.get<{ Params: { key: string }; Querystring: { id?: string } }>('/types/:key/entries/paste', EDITOR, async (request, reply) => {
    const type = store.getType(request.params.key);
    if (!type) return sendHtml(reply, 404, notFoundPage());
    const id = ourId(request.query.id);
    if (id === undefined) return reply.redirect(pasteStart(type.key), 303);
    return sendHtml(reply, 200, pastePage(type, id));
  });

  // The type, the id and the text of a form from the paste pages, or the answer if there's nothing to work with.
  function pasteSent(request: FastifyRequest<{ Params: { key: string } }>, reply: FastifyReply) {
    const type = store.getType(request.params.key);
    if (!type) return void sendHtml(reply, 404, notFoundPage());
    const sent = formOf(request);
    const id = ourId(sent.get('id'));
    if (id === undefined) return void reply.redirect(pasteStart(type.key), 303);
    const text = sent.get('text') ?? '';
    // A browser sends each line break as two bytes; the person pasted one.
    if (Buffer.byteLength(lineEndings(text)) > MAX_PASTE_BYTES) return void sendHtml(reply, 413, pasteTooBigPage(true));
    return { type, id, text, formatted: sent.get('formatted') ?? '' };
  }

  app.post<{ Params: { key: string } }>('/types/:key/entries/paste', PASTE_ROUTE, async (request, reply) => {
    const sent = pasteSent(request, reply);
    if (!sent) return reply;
    const { type, id, text } = sent;
    const read = readPaste(store, type, text);
    if (!read.ok) return sendHtml(reply, 422, pastePage(type, id, read.problems));
    return sendHtml(reply, 200, pastePreviewPage(store, type, id, text, read));
  });

  app.post<{ Params: { key: string } }>('/types/:key/entries/paste/yes', PASTE_ROUTE, async (request, reply) => {
    const sent = pasteSent(request, reply);
    if (!sent) return reply;
    const { type, id, text, formatted } = sent;
    if (formatted !== formattedKeys(type)) {
      const read = readPaste(store, type, text);
      if (!read.ok) return sendHtml(reply, 422, pastePage(type, id, read.problems));
      const before = formatted.split(' ');
      const turned = read.fields.filter((field) => field.kind === 'rich_text' && !before.includes(field.key)).map((field) => field.label);
      return sendHtml(reply, 422, pastePreviewPage(store, type, id, text, read, turned));
    }
    // One paste page adds once, whatever is in the box by then. Back, one cell fixed and Add would otherwise add every
    // row a second time, and they can only be taken out one by one.
    const result = addPaste(store, type.key, text, id, writerOf(request));
    if (result.ok) return reply.redirect(`/admin/types/${type.key}/entries?added=${result.added}`, 303);
    if (result.reason === 'no-type') return sendHtml(reply, 404, notFoundPage());
    // Back to the list, not to a refusal: mostly it's the button pressed twice, and what was asked for is there.
    if (result.reason === 'already') return reply.redirect(`/admin/types/${type.key}/entries?already=1`, 303);
    return sendHtml(reply, 422, pastePage(type, id, result.problems));
  });

  // An entry that isn't there, with the way back to it if it was deleted lately.
  const gone = (typeKey: string, id: string) => entryGonePage(typeKey, store.getDeleted(typeKey, id) ? id : undefined);

  // What the other person changed and was kept, from the address a plain Save leaves (#127 clause 9). The address carries
  // versions and field keys, never names: who made the save is looked up here. Nothing is said once the entry has moved
  // on from the version the address names, and a parameter that came more than once is ignored.
  function movedOn(request: FastifyRequest<{ Querystring: MovedQuery }>, type: TypeRecord, entry: Entry): Html | undefined {
    const keys = one(request.query.moved);
    const to = one(request.query.to);
    if (keys === undefined || to === undefined || !/^\d+$/.test(to) || Number(to) !== entry.version) return undefined;
    const theirsAt = one(request.query.theirs);
    const theirs = theirsAt !== undefined && /^\d+$/.test(theirsAt) ? Number(theirsAt) : undefined;
    const by =
      theirs === undefined
        ? null
        : theirs === entry.version
          ? store.savedBy(type.key, entry.id)
          : (store.listSaves(type.key, entry.id).find((save) => save.version === theirs)?.by ?? null);
    const login = loginOf(request);
    const you = login !== undefined && login !== 'server password' ? login.id : undefined;
    return movedLines(store, type, entry, keys.split(','), writtenBy(by, you));
  }

  app.get<{ Params: { key: string; id: string }; Querystring: MovedQuery & { saved?: string; back?: string; w?: string; moved?: string; to?: string; went?: string; due?: string; by?: string } }>(
    '/types/:key/entries/:id',
    EDITOR,
    async (request, reply) => {
      const type = store.getType(request.params.key);
      if (!type) return sendHtml(reply, 404, notFoundPage());
      const entry = entryOrNew(type, request.params.id);
      if (!entry) return sendHtml(reply, 404, gone(type.key, request.params.id));
      const apps = appsOf(type, entry.id);
      let said = backSaid(one(request.query.back), { off: apps?.off !== undefined, waiting: apps?.waiting === true });
      if (said === 'put' && apps) said = apps.waiting ? 'putUnder' : 'putOut';
      // Nothing to say once what was thrown away has been brought back.
      const thrown = said === 'thrown' && /^\d{1,15}$/.test(request.query.w ?? '') ? store.getThrown(type.key, Number(request.query.w)) : undefined;
      const bringable = thrown?.id === entry.id ? thrown.version : undefined;
      if (said === 'thrown' && bringable === undefined) said = undefined;
      // Not once it's been saved again: then that's not when it went out.
      const went = one(request.query.went) === String(entry.version) ? new Date(entry.updatedAt) : undefined;
      // Not once somebody has set it again: the page says when it goes, and "It won't now" over that would be a lie.
      const lost = pending(entry.id) ? undefined : lostTime(request, request.query);
      const notes = { saved: request.query.saved === '1', back: said, bringable, went, lost };
      const moved = movedOn(request, type, entry);
      // Back from a move: how many it moved, to whom. Asked for a target that's there, or nothing's said.
      const target = /^[0-9a-f-]{36}$/.test(request.query.to ?? '') ? store.getEntry(type.key, request.query.to!) : undefined;
      const movedCount = /^\d{1,6}$/.test(request.query.moved ?? '') ? Number(request.query.moved) : undefined;
      const moveDone = target && movedCount !== undefined ? movedLine(store, type, entry, target, movedCount) : undefined;
      return sendForm(reply, 200, { ...ownForm(type, entry), ...notes, moved, moveDone, threwYours: threwYours(request, type, withWaiting(type, entry)) });
    },
  );

  // From the address after Unpublish: the time it took off, and whose that was. Only a moment and somebody who's there, so an address
  // that somebody made up can't put words on the page.
  function lostTime(request: FastifyRequest, { due, by }: { due?: unknown; by?: unknown }): { due: string; by: Saver } | undefined {
    if (typeof due !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(due) || Number.isNaN(Date.parse(due))) return undefined;
    const person = typeof by === 'string' ? personAt(by) : undefined;
    if (!person && by !== 'admin') return undefined;
    return { due, by: writtenBy(person ? { person: person.id, name: person.name } : 'admin', youOf(request)) };
  }

  // Gone since the form was opened: the typed text stays on the page, so it can be copied into a new entry.
  function deletedMeanwhile(request: FastifyRequest<{ Params: { key: string; id: string } }>, reply: FastifyReply, type: TypeRecord, sent: URLSearchParams) {
    // What's kept of the deleted one has its pictures, and Add makes copies of them.
    const failed = withPictures(request, type, sent, store.getDeleted(type.key, request.params.id)?.entry.data);
    const { values } = readEntryForm(type, sent);
    const back = store.getDeleted(type.key, request.params.id)
      ? ' To have the old one back instead, open Deleted entries at the end of the list.'
      : '';
    const failure: EntryFailure = {
      message: `This entry was deleted while you were editing it, so nothing was saved. What you typed is still here. To keep it, press ${type.publishing ? "Save, don't publish: it's saved as a new entry, not published" : "Add entry: it's saved as a new entry"}.${back}`,
      fields: pictureFailure(type, failed).fields,
    };
    return sendForm(reply, 422, { type, values, version: 0, failure });
  }

  app.post<{ Params: { key: string; id: string } }>('/types/:key/entries/:id', PICTURE_ROUTE, async (request, reply) => {
    const type = store.getType(request.params.key);
    if (!type) return sendHtml(reply, 404, notFoundPage());
    const stored = entryOrNew(type, request.params.id);
    const sent = inMarks(type, formOf(request), stored && [stored.data, withWaiting(type, stored).data]);
    const version = versionSent(sent);
    if (!stored) return deletedMeanwhile(request, reply, type, sent);
    // With publishing on, the boxes show what's waiting on top of what apps get, and are read against that.
    const shown = withWaiting(type, stored);
    const failed = withPictures(request, type, sent, shown.data);
    const { values, data, lost } = readEntryForm(type, sent, shown);
    // The marks are carried as they came, so a page handed back here still says what the form was opened on (#127).
    const marks = marksSent(type, sent, shown);
    if (lost.length > 0) {
      return sendForm(reply, 422, { type, entry: shown, values, version, marks, failure: lostFailure(store, lost) });
    }
    if (failed.size > 0) {
      return sendForm(reply, 422, { type, entry: shown, values, version, marks, failure: pictureFailure(type, failed) });
    }
    // The version stays the one the form was opened at, so saving after this is still refused if someone saved first.
    if (handedBack(sent)) return sendForm(reply, 200, { type, entry: shown, values, version, marks, updated: sent.has('lists') });
    if (type.publishing) return saveUnpublished(request, reply, type, stored, { sent, values, version, marks });
    // A page from when publishing was on has a button that says it won't publish. Saving now would.
    if (sent.has('w')) {
      const refusal = `Not saved. Publishing was turned off for ${type.label} while you had this open, so saving now goes straight to apps. Press Save entry if that's what you want.`;
      return sendForm(reply, 422, { type, entry: stored, values, version, marks, refusal });
    }
    // An older version than the one there is now: the boxes are merged by their marks. No version at all is refused.
    const result =
      version === stored.version || Number.isNaN(version)
        ? updateEntry(store, type.key, request.params.id, version, data, writerOf(request))
        : mergeEntry(store, type.key, request.params.id, version, sentBoxes(type, sent), (entry) => valuesOf(type, entry), writerOf(request));
    if (result.ok) {
      const after = afterMerge(result, { saved: '1' });
      const query = after.size > 0 ? `?${after}` : '';
      return reply.redirect(`/admin/types/${type.key}/entries/${result.entry.id}${query}`, 303);
    }
    if (result.reason === 'no-type') return sendHtml(reply, 404, notFoundPage());
    if (result.reason === 'no-entry') return sendHtml(reply, 404, gone(type.key, request.params.id));
    if (result.reason === 'clash') {
      return askWhich(request, reply, type, { sent, values, version, marks }, result);
    }
    // The entry as it is now, so a stale form can show what someone else saved.
    const entry = store.getEntry(type.key, request.params.id);
    const failure: EntryFailure =
      result.reason === 'stale'
        ? { message: '', fields: [], stale: true, current: entry }
        : { message: result.message, fields: result.fields };
    return sendForm(reply, 422, { type, entry, values, version, marks, failure });
  });

  // What the address says after a save: `done` if something of ours was saved, and what somebody else changed meanwhile, for `movedOn`.
  function afterMerge({ moved, entry, unchanged }: Extract<Merged, { ok: true }>, done: Record<string, string>): URLSearchParams {
    const after = new URLSearchParams(unchanged ? {} : done);
    if (!moved) return after;
    after.set('moved', moved.keys.join(','));
    after.set('to', String(entry.version));
    if (moved.theirs !== undefined) after.set('theirs', String(moved.theirs));
    return after;
  }

  function askWhich(
    request: FastifyRequest<{ Params: { key: string; id: string } }>,
    reply: FastifyReply,
    type: TypeRecord,
    { sent, values, version, marks }: { sent: URLSearchParams; values: Map<string, string>; version: number; marks: Map<string, string> },
    result: Extract<Merged, { reason: 'clash' }>,
    more: { fixing?: boolean } = {},
  ) {
    // Both of us changed a box, to different things: the screen asks which one to keep (#127 clause 2). What only they
    // changed is shown as it's saved, with a mark of that, so saving from here merges it as theirs.
    const now = store.getEntry(type.key, request.params.id);
    if (!now) return sendHtml(reply, 404, gone(type.key, request.params.id));
    const saved = valuesOf(type, now);
    // Theirs is in the box now, so that's what the box is marked with: what's typed over it from here is a change of ours.
    for (const key of result.kept) {
      values.set(key, saved.get(key) ?? '');
      marks.set(key, markOf(saved.get(key) ?? ''));
    }
    const login = loginOf(request);
    const you = login !== undefined && login !== 'server password' ? login.id : undefined;
    const by = result.currentVersion === version + 1 ? store.savedBy(type.key, now.id) : null;
    // What was answered stays on the screen with its answer, until every clash is answered (#127 clause 7).
    const fields = new Map(clashedIn(type, sent)?.fields);
    for (const key of result.clashes) fields.set(key, { shown: markOf(saved.get(key) ?? '') });
    return sendForm(reply, 422, { type, entry: now, values, version, marks, ...more, clash: { fields, by: writtenBy(by, you), kept: new Map(result.kept.map((key) => [key, markOf(saved.get(key) ?? '')])) } });
  }

  const sameWriter = (one: Writer | null, other: Writer) =>
    one === 'admin' || other === 'admin' ? one === other : one !== null && 'person' in one && 'person' in other && one.person === other.person;

  // What an entry's own form shows: with publishing on, what's waiting on top of what apps get.
  function withWaiting(type: TypeRecord, entry: Entry): Entry {
    const waiting = type.publishing ? store.getWaiting(type.key, entry.id) : undefined;
    return waiting ? { ...entry, data: { ...entry.data, ...waiting.data } } : entry;
  }

  // An entry's own form as it's opened.
  function ownForm(type: TypeRecord, entry: Entry) {
    const shown = withWaiting(type, entry);
    return { type, entry: shown, values: valuesOf(type, shown), version: entry.version, marks: marksOf(type, shown) };
  }

  // What a page that changes what apps get has to know, on a type with publishing on.
  function appsOf(type: TypeRecord, id: string): Apps | undefined {
    return type.publishing ? { waiting: store.getWaiting(type.key, id) !== undefined, off: store.getUnpublished(id)?.n } : undefined;
  }

  // The entries with something waiting (#160).
  function shownWaiting(type: TypeRecord, after: WaitingPlace | undefined): Html {
    const { waiting, next } = store.listWaiting(type.key, { limit: LIST_SHOWN, after });
    const entries = waiting.map(({ id }) => entryOrNew(type, id)!);
    const names = listNames(store, type, entries, 'every');
    const fields = visibleFieldsOf(type);
    const rows = waiting.map((one, i) => {
      const last = Object.values(one.was).sort((a, b) => b.at.localeCompare(a.at))[0];
      const changed = fields.filter(({ key }) => Object.hasOwn(one.data, key)).map((field) => field.label);
      return { id: one.id, name: names[i]!, at: one.at, by: last?.by ?? null, fields: changed, neverOut: entries[i]!.version === 0, off: store.getUnpublished(one.id) !== undefined, timed: rowTime(one.id) };
    });
    const { set, refused } = store.countTimed(type.key);
    return waitingListPage(type, rows, store.countWaiting(type.key), set + refused > 0, next);
  }

  // The ones that are off the site (#365), by the name they were last out with, as in the list of all.
  function shownUnpublished(type: TypeRecord, after: number | undefined): Html {
    const { unpublished, next } = store.listUnpublished(type.key, { limit: LIST_SHOWN, after });
    const names = listNames(store, type, unpublished.map(({ entry }) => entry), 'every');
    const rows = unpublished.map(({ entry, mark }, i) => ({ id: entry.id, name: names[i]!, mark, waiting: store.getWaiting(type.key, entry.id) !== undefined, timed: rowTime(entry.id) }));
    return unpublishedListPage(type, rows, store.countUnpublished(type.key), next);
  }

  // The fields with something waiting, and the entry with that on top.
  function waitingOver(type: TypeRecord, entry: Entry, waiting: Waiting) {
    const then: Data = { ...entry.data, ...waiting.data };
    return { then, fields: visibleFieldsOf(type).filter(({ key }) => Object.hasOwn(waiting.data, key)) };
  }

  // Each box that's waiting, what apps get there, and who changed it.
  function waitingBoxes(request: FastifyRequest, type: TypeRecord, entry: Entry, waiting: Waiting): ThrownBox[] {
    const { then, fields } = waitingOver(type, entry, waiting);
    const you = youOf(request);
    return fields.map((field) => {
      const change = changeOf(field, then, entry.data);
      const by = writtenBy(waiting.was[field.key]!.by, you);
      return { label: change.label, waiting: change.then, apps: change.now, by: by === 'you' ? 'you' : by.name };
    });
  }

  function shownThrowAway(request: FastifyRequest, type: TypeRecord, entry: Entry, waiting: Waiting, stale = false): Html {
    return throwAwayPage(type, entry.id, entryName(store, type, entry, 'every'), waiting.version, waitingBoxes(request, type, entry, waiting), { stale, off: store.getUnpublished(entry.id) !== undefined, timed: store.getTimed(entry.id) });
  }

  // Thrown away changes are only asked about where publishing is on: the address of one that's off leads to the entry.
  function waitingAt(request: FastifyRequest<{ Params: { key: string; id: string } }>, reply: FastifyReply) {
    const type = store.getType(request.params.key);
    if (!type) return void sendHtml(reply, 404, notFoundPage());
    const entry = store.getEntry(type.key, request.params.id);
    if (!entry) return void sendHtml(reply, 404, gone(type.key, request.params.id));
    if (!type.publishing) return void reply.redirect(`/admin/types/${type.key}/entries/${entry.id}`, 303);
    return { type, entry, own: `/admin/types/${type.key}/entries/${entry.id}` };
  }

  app.get<{ Params: { key: string; id: string } }>('/types/:key/entries/:id/throw-away', EDITOR, async (request, reply) => {
    const found = waitingAt(request, reply);
    if (!found) return reply;
    const waiting = store.getWaiting(found.type.key, found.entry.id);
    if (!waiting) return reply.redirect(found.own, 303);
    return sendHtml(reply, 200, shownThrowAway(request, found.type, found.entry, waiting));
  });

  app.post<{ Params: { key: string; id: string } }>('/types/:key/entries/:id/throw-away', EDITOR, async (request, reply) => {
    const found = waitingAt(request, reply);
    if (!found) return reply;
    const { type, entry, own } = found;
    const sent = formOf(request).get('w') ?? '';
    const version = /^\d{1,15}$/.test(sent) ? Number(sent) : Number.NaN;
    const result = throwAway(store, type.key, entry.id, version, writerOf(request));
    // By a second press, this one's first press is what threw it away.
    if (result.ok || (result.reason === 'nothing-waiting' && store.getThrown(type.key, version)?.id === entry.id)) {
      return reply.redirect(`${own}?back=thrown&w=${version}`, 303);
    }
    const waiting = store.getWaiting(type.key, entry.id);
    if (result.reason !== 'stale' || !waiting) return reply.redirect(own, 303);
    return sendHtml(reply, 422, shownThrowAway(request, type, entry, waiting, true));
  });

  app.post<{ Params: { key: string; id: string } }>('/types/:key/entries/:id/bring-back', EDITOR, async (request, reply) => {
    const found = waitingAt(request, reply);
    if (!found) return reply;
    const { type, entry, own } = found;
    const sent = formOf(request).get('v') ?? '';
    const version = /^\d{1,15}$/.test(sent) ? Number(sent) : Number.NaN;
    // Another entry's isn't brought back from here.
    const thrown = store.getThrown(type.key, version);
    if (thrown?.id !== entry.id) return reply.redirect(store.getWaiting(type.key, entry.id) ? `${own}?back=brought` : own, 303);
    const result = bringBack(store, type.key, version);
    if (result.ok) return reply.redirect(`${own}?back=${result.waiting ? 'brought' : 'nothing'}`, 303);
    if (result.reason !== 'clash') return reply.redirect(own, 303);
    // This button's form says nothing about what's waiting. The page has to, or Publish and Throw away on it don't work.
    return sendForm(reply, 422, { ...ownForm(type, entry), fresh: true, refusal: 'Publish or throw away the newer changes first.' });
  });

  // Taking it off the site, and putting it back (#295).

  // Its mark, as a page says it.
  function offOf(request: FastifyRequest, id: string): Off | undefined {
    const mark = store.getUnpublished(id);
    if (!mark) return undefined;
    const by = writtenBy(mark.by, youOf(request));
    return { n: mark.n, since: `${personTime(mark.at)}${mark.by === null ? '' : ` (${by === 'you' ? 'you' : by.name})`}` };
  }

  // When it's set to go out, if it still is (#225).
  const pending = (id: string): Timed | undefined => {
    const timed = store.getTimed(id);
    return timed && !timed.refused && timed.late === undefined ? timed : undefined;
  };

  // For a list. It asks Publish about each, which writes nothing.
  const rowTime = (id: string): RowTime | undefined => {
    const timed = store.getTimed(id);
    return timed && { ...timed, stuck: pending(id) !== undefined && timeNow(store, id)?.how === 'stuck' };
  };

  const shownUnpublish = (type: TypeRecord, entry: Entry, failed?: string): Html =>
    unpublishPage(type, entry.id, entryName(store, type, entry, 'every'), emptiedBy(store, entry.id), pending(entry.id), failed);

  app.get<{ Params: { key: string; id: string } }>('/types/:key/entries/:id/unpublish', EDITOR, async (request, reply) => {
    const found = waitingAt(request, reply);
    if (!found) return reply;
    if (store.getUnpublished(found.entry.id)) return reply.redirect(`${found.own}?back=offAlready`, 303);
    return sendHtml(reply, 200, shownUnpublish(found.type, found.entry));
  });

  // Whatever was saved since the page was opened: it writes over nothing, and whoever pressed it wants it off now.
  app.post<{ Params: { key: string; id: string } }>('/types/:key/entries/:id/unpublish', EDITOR, async (request, reply) => {
    const found = waitingAt(request, reply);
    if (!found) return reply;
    const { type, entry, own } = found;
    const by = writerOf(request);
    try {
      const result = unpublish(store, type.key, entry.id, by);
      if (!result.ok) return reply.redirect(own, 303);
      // By a second press, this one's first press is what did it.
      const mine = !result.already || sameWriter(store.getUnpublished(entry.id)!.by, by);
      // A time to go out that the page didn't say is gone too. One that was off already was set to go back.
      const { lost } = result;
      const untold = lost && (result.already || formOf(request).get('n') !== String(lost.n)) ? lost : undefined;
      const setBy = untold?.by && (untold.by === 'admin' ? 'admin' : 'person' in untold.by ? String(untold.by.person) : undefined);
      const more = untold && setBy ? `&${new URLSearchParams({ due: untold.due, by: setBy })}` : '';
      return reply.redirect(`${own}?back=${mine && !(untold && result.already) ? 'off' : 'offAlready'}${more}`, 303);
    } catch (error) {
      request.log.error(error);
      const why = whyNotWritten(error) ?? 'something went wrong on the server, so tell whoever runs sallimmang';
      return sendHtml(reply, 500, shownUnpublish(type, entry, why));
    }
  });

  // A fix to what's published while something waits (#356): the form shows what apps get, and its one button sends it out.
  app.get<{ Params: { key: string; id: string } }>('/types/:key/entries/:id/published', EDITOR, async (request, reply) => {
    const found = waitingAt(request, reply);
    if (!found) return reply;
    const { type, entry, own } = found;
    // With nothing waiting, the entry's own form does this.
    if (!store.getWaiting(type.key, entry.id) || store.getUnpublished(entry.id)) return reply.redirect(own, 303);
    return sendForm(reply, 200, { type, entry, values: valuesOf(type, entry), version: entry.version, marks: marksOf(type, entry), fixing: true });
  });

  app.post<{ Params: { key: string; id: string } }>('/types/:key/entries/:id/published', PICTURE_ROUTE, async (request, reply) => {
    const type = store.getType(request.params.key);
    if (!type) return sendHtml(reply, 404, notFoundPage());
    const entry = store.getEntry(type.key, request.params.id);
    const sent = inMarks(type, formOf(request), entry && [entry.data]);
    if (!entry) return deletedMeanwhile(request, reply, type, sent);
    const failed = withPictures(request, type, sent, entry.data);
    const { values, lost } = readEntryForm(type, sent, entry);
    const version = versionSent(sent);
    const marks = marksSent(type, sent, entry);
    const form = { type, entry, values, version, marks, fixing: true };
    if (lost.length > 0) return sendForm(reply, 422, { ...form, failure: lostFailure(store, lost) });
    if (failed.size > 0) return sendForm(reply, 422, { ...form, failure: pictureFailure(type, failed) });
    if (handedBack(sent)) return sendForm(reply, 200, { ...form, updated: sent.has('lists') });
    const result = fixPublished(store, type.key, entry.id, version, sentBoxes(type, sent), (one) => valuesOf(type, one), writerOf(request));
    if (result.ok) {
      const after = afterMerge(result, { back: 'fixed' });
      return reply.redirect(`/admin/types/${type.key}/entries/${entry.id}${after.size > 0 ? `?${after}` : ''}`, 303);
    }
    if (result.reason === 'no-type') return sendHtml(reply, 404, notFoundPage());
    if (result.reason === 'no-entry') return sendHtml(reply, 404, gone(type.key, entry.id));
    if (result.reason === 'clash') return askWhich(request, reply, type, { sent, values, version, marks }, result, { fixing: true });
    if (result.reason === 'unpublished') {
      const refusal = "Not published. This entry was unpublished while you had this open, so there's nothing out to fix. What you typed is still here: copy it to the entry's own page.";
      return sendForm(reply, 422, { ...form, refusal });
    }
    const failure: EntryFailure =
      result.reason === 'stale'
        ? { message: '', fields: [], stale: true, current: entry }
        : { message: notPublished(result.fields), fields: result.fields };
    return sendForm(reply, 422, { ...form, failure });
  });

  // What the page asks about is in its address, as it was when the button was pressed on the form: loaded again later, it mustn't
  // turn into a question about what somebody else saved meanwhile. What isn't a number is NaN, which nothing is the same as.
  function askedAbout(sent: URLSearchParams): SeenTime {
    const number = (name: string) => (!sent.has(name) ? undefined : /^\d{1,15}$/.test(sent.get(name)!) ? Number(sent.get(name)) : Number.NaN);
    return { entry: number('version'), waiting: number('w') ?? Number.NaN, unpublished: number('u'), n: number('n') };
  }
  const addressed = (request: FastifyRequest): SeenTime | undefined => {
    const seen = askedAbout(new URLSearchParams(request.url.split('?').slice(1).join('?')));
    return Object.values(seen).some((one) => Number.isNaN(one)) ? undefined : seen;
  };

  // The same as things are now.
  const seenNow = (type: TypeRecord, id: string): SeenTime => ({
    entry: store.getEntry(type.key, id)?.version,
    waiting: store.getWaiting(type.key, id)?.version ?? 0,
    unpublished: store.getUnpublished(id)?.n,
    n: store.getTimed(id)?.n,
  });

  const shownAgain = (request: FastifyRequest, type: TypeRecord, entry: Entry, off: Off, seen: SeenTime, again = false): Html => {
    const also = alsoLine(visibleFieldsOf(type), publishingOf(request, type, entry.id));
    return publishAgainPage(type, entry.id, entryName(store, type, withWaiting(type, entry), 'every'), { ...off, n: seen.unpublished! }, seen, also, again);
  };

  // A time to go out (#225), as a page says it.
  function timeOf(request: FastifyRequest, type: TypeRecord, id: string | undefined): TimeShown | undefined {
    const now = id === undefined ? undefined : timeNow(store, id);
    if (!now) return undefined;
    const by = writtenBy(now.timed.by, youOf(request));
    const why = now.how === 'stuck' || now.how === 'refused' ? now.why : undefined;
    const keys = why?.reason === 'clash' ? why.keys : now.how === 'refused' ? now.keys : [];
    return {
      how: now.how,
      n: now.timed.n,
      due: new Date(now.timed.due),
      by: now.timed.by === null ? undefined : by === 'you' ? 'you' : by.name,
      late: now.how === 'late' ? new Date(now.late) : undefined,
      why: why?.reason === 'invalid' ? why.fields : [],
      boxes: visibleFieldsOf(type).filter(({ key }) => keys.includes(key)).map(({ label }) => label),
      clash: why?.reason === 'clash',
    };
  }

  // Where a page from before leads once what it was about is out: its entry, which says when it went.
  function wentOut(type: TypeRecord, id: string, seen: SeenTime): string | undefined {
    const entry = store.getEntry(type.key, id);
    if (!entry || entry.version === seen.entry || store.getWaiting(type.key, id) || store.getUnpublished(id)) return undefined;
    // Thrown away, that or a later one. A script that saved after it isn't it going out.
    if (seen.waiting === 0 || store.listThrown(type.key, id).some(({ version }) => version >= seen.waiting)) return undefined;
    return `/admin/types/${type.key}/entries/${id}?went=${entry.version}`;
  }

  // An entry with something to publish, new ones too. The address of one that has nothing leads to the entry.
  function publishableAt(request: FastifyRequest<{ Params: { key: string; id: string } }>, reply: FastifyReply) {
    const type = store.getType(request.params.key);
    if (!type) return void sendHtml(reply, 404, notFoundPage());
    const entry = entryOrNew(type, request.params.id);
    if (!entry) return void sendHtml(reply, 404, gone(type.key, request.params.id));
    const own = `/admin/types/${type.key}/entries/${entry.id}`;
    if (!type.publishing) return void reply.redirect(own, 303);
    return { type, entry, own };
  }

  function shownNow(request: FastifyRequest, type: TypeRecord, entry: Entry, seen: SeenTime, moved?: string): Html {
    const waiting = store.getWaiting(type.key, entry.id);
    return publishNowPage(type, entry.id, entryName(store, type, withWaiting(type, entry), 'every'), timeOf(request, type, entry.id)!, seen, {
      boxes: entry.version === 0 ? undefined : waiting ? waitingBoxes(request, type, entry, waiting) : [],
      off: offOf(request, entry.id)?.since,
      moved,
    });
  }

  app.get<{ Params: { key: string; id: string } }>('/types/:key/entries/:id/publish', EDITOR, async (request, reply) => {
    const found = publishableAt(request, reply);
    if (!found) return reply;
    const { type, entry, own } = found;
    const seen = addressed(request);
    if (!seen) return reply.redirect(own, 303);
    if (isTimed(store, entry.id)) return sendHtml(reply, 200, shownNow(request, type, entry, seen));
    const off = offOf(request, entry.id);
    if (!off || seen.unpublished === undefined) return reply.redirect(wentOut(type, entry.id, seen) ?? own, 303);
    return sendHtml(reply, 200, shownAgain(request, type, entry, off, seen));
  });

  app.post<{ Params: { key: string; id: string } }>('/types/:key/entries/:id/publish', EDITOR, async (request, reply) => {
    const found = publishableAt(request, reply);
    if (!found) return reply;
    const { type, entry, own } = found;
    const seen = askedAbout(formOf(request));
    const timed = store.getTimed(entry.id);
    // Somebody set a time, or another one, since the page was made: it asked about something else.
    if (timed && isTimed(store, entry.id) && timed.n !== seen.n) {
      const moved = `Not published. After you opened this page it was set to go out ${clockDayTime(new Date(timed.due))}.`;
      return sendHtml(reply, 422, shownNow(request, type, entry, { ...seen, n: timed.n }, moved));
    }
    const off = offOf(request, entry.id);
    // Published already, by a second press, by somebody else or at its time. What's been saved since stays waiting.
    if (!off && seen.unpublished !== undefined) return reply.redirect(`${own}?back=${store.getWaiting(type.key, entry.id) ? 'againSaved' : 'published'}`, 303);
    const by = writerOf(request);
    const result = publish(store, type.key, entry.id, seen, by);
    if (result.ok) return reply.redirect(`${own}?back=published`, 303);
    if (result.reason === 'nothing-waiting') {
      return reply.redirect(sameWriter(store.savedBy(type.key, entry.id), by) ? `${own}?back=published` : (wentOut(type, entry.id, seen) ?? own), 303);
    }
    if (off && result.reason === 'stale' && seen.entry === entry.version && seen.waiting === (store.getWaiting(type.key, entry.id)?.version ?? 0)) {
      return sendHtml(reply, 422, shownAgain(request, type, entry, off, { ...seen, unpublished: off.n }, true));
    }
    return notNow(reply, type, entry, result, 'Not published', 'press Publish again');
  });

  // Publish's no to one of the pages that ask, on the entry's form as it is now.
  function notNow(reply: FastifyReply, type: TypeRecord, entry: Entry, result: Extract<ReturnType<typeof publish>, { ok: false }>, not: string, again: string) {
    const form = { ...ownForm(type, entry), fresh: true };
    if (result.reason === 'invalid') {
      return sendForm(reply, 422, { ...form, failure: { message: `${not}: ${needFixing(result.fields)}`, fields: result.fields } });
    }
    if (result.reason === 'clash') {
      const published = valuesOf(type, entry);
      const fields = new Map(result.keys.map((key) => [key, { shown: markOf(published.get(key) ?? ''), apps: true }]));
      return sendForm(reply, 422, { ...form, clash: { fields }, refusal: `${not}. ${pickOne(type, result.keys)}` });
    }
    // Not who: a version can move with nobody saving, when what it points at is published again.
    return sendForm(reply, 422, { ...form, refusal: `${not}. It was updated while you had this open. Look it over and ${again}.` });
  }

  // When it goes out (#225): the page Publish later leads to, and Change the time.
  function shownTime(request: FastifyRequest, type: TypeRecord, entry: Entry, seen: SeenTime, { typed, wrong, moved }: { typed?: string; wrong?: string; moved?: string } = {}): Html {
    const time = timeOf(request, type, entry.id);
    const now = new Date();
    const set = time && (time.how === 'going' || time.how === 'stuck') ? dayTimeShown(dayTimeAt(time.due)) : '';
    const clock = clockLine(now);
    const box = timeBox(typed ?? set, { line: wrong !== undefined ? 'refusal' : moved === undefined ? '' : undefined, clock: wrong?.includes(clock) ? undefined : clock });
    return timePage(type, entry.id, entryName(store, type, withWaiting(type, entry), 'every'), box, seen, {
      time,
      off: offOf(request, entry.id)?.since,
      also: alsoLine(visibleFieldsOf(type), publishingOf(request, type, entry.id)),
      wrong,
      moved,
    });
  }

  // Others that go out need this one there first, and nobody's at a desk when they don't.
  function shownNeeded(type: TypeRecord, entry: Entry, seen: SeenTime, those: readonly Timed[], typed?: string): Html {
    const rows = those.map(({ id, type: key, due }) => {
      const kind = store.getType(key)!;
      return { id, type: key, name: entryName(store, kind, withWaiting(kind, entryOrNew(kind, id)!), 'every'), due: new Date(due) };
    });
    const when = typed === undefined ? undefined : { typed, at: momentOf(dayTimeFrom(typed)) };
    return neededPage(type, entry.id, entryName(store, type, withWaiting(type, entry), 'every'), new Date(store.getTimed(entry.id)!.due), seen, rows, when);
  }

  app.get<{ Params: { key: string; id: string } }>('/types/:key/entries/:id/time', EDITOR, async (request, reply) => {
    const found = publishableAt(request, reply);
    if (!found) return reply;
    const { type, entry, own } = found;
    const seen = addressed(request);
    if (!seen) return reply.redirect(own, 303);
    if (!store.getWaiting(type.key, entry.id) && !store.getUnpublished(entry.id)) return reply.redirect(wentOut(type, entry.id, seen) ?? own, 303);
    reply.header('content-security-policy', SCRIPT_POLICY);
    return sendHtml(reply, 200, shownTime(request, type, entry, seen));
  });

  app.post<{ Params: { key: string; id: string } }>('/types/:key/entries/:id/time', EDITOR, async (request, reply) => {
    const found = publishableAt(request, reply);
    if (!found) return reply;
    const { type, entry, own } = found;
    const sent = formOf(request);
    const seen = askedAbout(sent);
    const typed = sent.get('f_when') ?? '';
    const when = dayTimeFrom(typed);
    const ask = (more: { wrong?: string; moved?: string }, about = seen) => {
      reply.header('content-security-policy', SCRIPT_POLICY);
      return sendHtml(reply, 422, shownTime(request, type, entry, about, { typed, ...more }));
    };
    if (typed.trim() === '') return ask({ wrong: 'Pick a day and a time.' });
    if (!isDayTime(when)) return ask({ wrong: `"${cut(typed.trim(), 80)}" isn't a day and a time. Write it like 2026-12-24 06:00.` });
    const now = new Date();
    const result = setTime(store, type.key, entry.id, when, seen, writerOf(request), now, sent.getAll('told'));
    if (result.ok) return reply.redirect(`${own}?back=timeSet`, 303);
    if (result.reason === 'passed' || result.reason === 'too-far') {
      return ask({ wrong: result.reason === 'passed' ? `That time has passed. ${clockLine(now)}` : "That's too far off. Pick an earlier day." });
    }
    if (result.reason === 'nothing-waiting') return reply.redirect(wentOut(type, entry.id, seen) ?? own, 303);
    if (result.reason === 'needed') return sendHtml(reply, 422, shownNeeded(type, entry, seen, result.those, typed));
    const there = seenNow(type, entry.id);
    if (result.reason === 'stale' && there.entry === seen.entry && there.waiting === seen.waiting && there.unpublished === seen.unpublished) {
      // Only the time is another one. A second press of the same is no news.
      const timed = store.getTimed(entry.id);
      if (timed && isTimed(store, entry.id)) {
        if (dayTimeAt(new Date(timed.due)) === when && sameWriter(timed.by, writerOf(request))) return reply.redirect(`${own}?back=timeSet`, 303);
        return ask({ moved: `Nothing was changed. After you opened this page it was set to go out ${clockDayTime(new Date(timed.due))}.` }, there);
      }
      return ask({ moved: `Nothing was changed. After you opened this page ${timed ? "its time came, and it couldn't go out" : 'its time was taken off'}.` }, there);
    }
    return notNow(reply, type, entry, result, "The time wasn't set", 'set it again');
  });

  app.post<{ Params: { key: string; id: string } }>('/types/:key/entries/:id/time/off', EDITOR, async (request, reply) => {
    const found = publishableAt(request, reply);
    if (!found) return reply;
    const { type, entry, own } = found;
    const sent = formOf(request);
    const seen = askedAbout(sent);
    const result = seen.n === undefined ? undefined : takeTimeOff(store, entry.id, seen.n, sent.getAll('told'));
    if (result?.ok) return reply.redirect(`${own}?back=timeOff`, 303);
    if (result?.reason === 'needed') return sendHtml(reply, 422, shownNeeded(type, entry, seen, result.those));
    const timed = store.getTimed(entry.id);
    // It's off already, by a second press or somebody else, or it went out.
    if (!timed) return reply.redirect(wentOut(type, entry.id, seen) ?? `${own}?back=timeOff`, 303);
    // It couldn't go or went late meanwhile, and the entry says so.
    if (!isTimed(store, entry.id)) return reply.redirect(own, 303);
    const refusal = `The time wasn't taken off. After you opened this page it was set to go out ${clockDayTime(new Date(timed.due))}.`;
    return sendForm(reply, 422, { ...ownForm(type, entry), fresh: true, refusal });
  });

  // Who's reading the page, if it's a person.
  function youOf(request: FastifyRequest): number | undefined {
    const login = loginOf(request);
    return login !== undefined && login !== 'server password' ? login.id : undefined;
  }

  // The last time somebody else threw away changes of the reader's. Brought back, they're not thrown any more, and written again
  // by hand there's nothing to bring back. `now` is the entry with what's waiting on top.
  function threwYours(request: FastifyRequest, type: TypeRecord, now: Entry): EntryForm['threwYours'] {
    if (!type.publishing) return undefined;
    const you = youOf(request);
    const yours = (writer: Writer | null) =>
      you === undefined ? writer === 'admin' : writer !== null && writer !== 'admin' && 'person' in writer && writer.person === you;
    const found = store
      .listThrown(type.key, now.id)
      .find(
        (one) =>
          !yours(one.thrown!.by) &&
          differing(type, { ...now.data, ...one.data }, now.data).some(({ key }) => yours(one.was[key]!.by)),
      );
    if (!found) return undefined;
    const by = writtenBy(found.thrown!.by, you);
    const name = by === 'you' ? 'You' : by.name;
    return { name: name.charAt(0).toUpperCase() + name.slice(1), at: found.thrown!.at };
  }

  // `hasOwn`, because `constructor` is a legal key.
  const boxIn = (data: Entry['data'], key: string): unknown => (Object.hasOwn(data, key) ? data[key] : null);

  // Who last changed what apps get in a box, from the kept saves: the oldest one in the run that says what it says now. Not
  // known once the one before that run isn't kept.
  function movedSince(type: TypeRecord, entry: Entry, saves: ReturnType<Store['listSaves']>, key: string, you: number | undefined): Moved {
    const value = valueMark(boxIn(entry.data, key));
    let since = { version: entry.version, at: entry.updatedAt, by: store.savedBy(type.key, entry.id) };
    for (const older of saves) {
      if (older.version !== since.version - 1) break;
      if (valueMark(boxIn(older.data, key)) !== value) return since.by === null ? {} : { last: { by: writtenBy(since.by, you), at: since.at } };
      since = older;
    }
    return {};
  }

  // What the form says about publishing, as things are now.
  function publishingOf(request: FastifyRequest, type: TypeRecord, id: string): Publishing | undefined {
    if (!type.publishing) return undefined;
    const apps = store.getEntry(type.key, id);
    const waiting = store.getWaiting(type.key, id);
    if (!apps) {
      if (!waiting?.isNew) return undefined;
      const last = Object.values(waiting.was).sort((a, b) => b.at.localeCompare(a.at))[0];
      const by = writtenBy(last?.by ?? null, youOf(request));
      return { waiting: waiting.version, apps: {}, boxes: new Map(), neverOut: { by: by === 'you' ? 'you' : by.name } };
    }
    const you = youOf(request);
    // With nobody added yet, the server password is one person: what it changed is the reader's own.
    const alone = loginOf(request) === 'server password' && !store.hasPeople();
    const off = offOf(request, id);
    // All the kept saves, read once for the page, and only if a box has moved.
    let saves: ReturnType<Store['listSaves']> | undefined;
    const boxes = visibleFieldsOf(type).flatMap(({ key }): [string, { by: Saver; own: boolean; moved?: Moved }][] => {
      if (!waiting || !Object.hasOwn(waiting.data, key)) return [];
      const { by: writer, mark } = waiting.was[key]!;
      const by = writtenBy(writer, you);
      // The same question Publish asks. Nothing gets an unpublished entry, so there's nothing to say about one.
      const now = valueMark(boxIn(apps.data, key));
      const moved = off || now === mark || now === valueMark(boxIn(waiting.data, key)) ? undefined : movedSince(type, apps, (saves ??= store.listSaves(type.key, id)), key, you);
      return [[key, { by, own: by === 'you' || (alone && writer === 'admin'), moved }]];
    });
    return { waiting: waiting?.version ?? 0, apps: apps.data, boxes: new Map(boxes), off, saw: off && String(off.n) };
  }

  // The form's buttons on a type with publishing on: "Save, don't publish", "Publish" (#160) and "Publish later" (#225).
  async function saveUnpublished(
    request: FastifyRequest<{ Params: { key: string; id: string } }>,
    reply: FastifyReply,
    type: TypeRecord,
    stored: Entry,
    { sent, values, version, marks }: { sent: URLSearchParams; values: Map<string, string>; version: number; marks: Map<string, string> },
  ) {
    const { id } = request.params;
    const own = `/admin/types/${type.key}/entries/${id}`;
    const boxes = sentBoxes(type, sent);
    const shownOf = (entry: Entry) => valuesOf(type, entry);
    const seenWaiting = sent.get('w') === null ? Number.NaN : Number(sent.get('w'));
    const later = sent.has('later');
    const out = later || sent.has('publish');
    const result = out
      ? // A new one's form came with no version.
        saveAndPublish(store, type.key, id, boxes, shownOf, { waiting: seenWaiting, entry: version === 0 ? undefined : version, unpublished: sent.has('u') ? Number(sent.get('u')) : undefined }, writerOf(request), later)
      : saveWaiting(store, type.key, id, boxes, shownOf, writerOf(request));

    if (result.ok) {
      if ('asks' in result) return reply.redirect(`${own}/${later ? 'time' : 'publish'}?${seenQuery({ ...result.asks, n: store.getTimed(id)?.n })}`, 303);
      if ('again' in result) return reply.redirect(`${own}?back=${result.waiting ? 'againSaved' : 'again'}`, 303);
      const said =
        'already' in result
          ? result.already
            ? // By a second press, this one's first press is what published it.
              store.getEntry(type.key, id)!.version === version + 1 && sameWriter(store.savedBy(type.key, id), writerOf(request))
              ? 'published'
              : 'same'
            : 'published'
          : result.waiting
            ? 'unpublished'
            : 'same';
      return reply.redirect(`${own}?back=${said}`, 303);
    }
    if (result.reason === 'no-type') return sendHtml(reply, 404, notFoundPage());
    if (result.reason === 'no-entry') return sendHtml(reply, 404, gone(type.key, id));
    const now = entryOrNew(type, id);
    if (!now) return sendHtml(reply, 404, gone(type.key, id));
    const shown = withWaiting(type, now);
    const saved = valuesOf(type, shown);
    const form = { type, entry: shown, values, version, marks };
    // These show what's there now, so they carry the versions there are now.
    const fresh = { ...form, version: now.version, fresh: true };

    if (result.reason === 'clash' || result.reason === 'apps-clash') {
      const fields = new Map(clashedIn(type, sent)?.fields);
      const apps = result.reason === 'apps-clash';
      const published = valuesOf(type, now);
      for (const key of result.keys) fields.set(key, { shown: markOf((apps ? published : saved).get(key) ?? ''), apps });
      if (apps) {
        return sendForm(reply, 422, { ...fresh, clash: { fields }, refusal: `Not published. ${pickOne(type, result.keys)}` });
      }
      catchUp(values, marks, saved, boxes);
      const by = writtenBy(lastWriter(type.key, now, version), youOf(request));
      return sendForm(reply, 422, { ...fresh, clash: { fields, by } });
    }

    // Save is only stale on a form without marks: the same answer as with publishing off.
    if (result.reason === 'stale' && !out) {
      return sendForm(reply, 422, { ...form, failure: { message: '', fields: [], stale: true, current: now } });
    }
    if (result.reason === 'stale') {
      // A version can move with nobody saving: what it points at was published again (#295).
      const same = visibleFieldsOf(type).every(({ key }) => markOf(saved.get(key) ?? '') === marks.get(key));
      const button = later ? 'Publish later' : 'Publish';
      // Nothing was written, and what was typed here stays.
      catchUp(values, marks, saved, boxes);
      const who = writtenBy(lastWriter(type.key, now, version), youOf(request));
      const name = who === 'you' ? 'You' : who.name.charAt(0).toUpperCase() + who.name.slice(1);
      const refusal = same
        ? `Not published yet. It was updated while you had it open, but nothing in its boxes changed. Press ${button} again.`
        : `Not published. ${name} saved this while you had it open. Look it over and press ${button} again.`;
      return sendForm(reply, 422, { ...fresh, refusal });
    }
    // Publishing was turned off between the two lines above and here, or there's nothing left to publish.
    if (result.reason !== 'invalid') return reply.redirect(own, 303);
    const message = out ? notPublished(result.fields) : result.message;
    return sendForm(reply, 422, { ...form, failure: { message, fields: result.fields } });
  }

  // What only somebody else changed is put in its box, and marked as that (#127).
  function catchUp(values: Map<string, string>, marks: Map<string, string>, saved: ReadonlyMap<string, string>, boxes: readonly SentBox[]): void {
    // As the save reads them, so 15.0 is still the 15 it was opened on.
    const typed = new Map(boxes.map((box) => [box.key, box.text]));
    for (const [key, text] of saved) {
      const box = markOf(typed.get(key) ?? '');
      // Both typed the same: from here on, typing over that is a change of ours.
      if (box !== marks.get(key) && box !== markOf(text)) continue;
      values.set(key, text);
      marks.set(key, markOf(text));
    }
  }

  // Who saved last: apps' copy if it has moved since the form was opened, else whoever changed a waiting box last.
  function lastWriter(typeKey: string, entry: Entry, opened: number): Writer | null {
    if (entry.version !== opened) return store.savedBy(typeKey, entry.id);
    const boxes = Object.values(store.getWaiting(typeKey, entry.id)?.was ?? {});
    return boxes.sort((a, b) => b.at.localeCompare(a.at))[0]?.by ?? null;
  }

  app.get<{ Params: { key: string; id: string } }>('/types/:key/entries/:id/delete', EDITOR, async (request, reply) => {
    const type = store.getType(request.params.key);
    if (!type) return sendHtml(reply, 404, notFoundPage());
    const entry = entryOrNew(type, request.params.id);
    if (!entry) return sendHtml(reply, 404, gone(type.key, request.params.id));
    const about = { name: entryName(store, type, entry, 'every'), contents: contentsOf(store, type, entry) };
    if (entry.version === 0) {
      const { version } = store.getWaiting(type.key, entry.id)!;
      return sendHtml(reply, 200, entryDeletePage(type, entry, version, { ...about, neverOut: true, timed: pending(entry.id) }));
    }
    return sendHtml(reply, 200, entryDeletePage(type, entry, entry.version, { ...about, waiting: appsOf(type, entry.id)?.waiting, timed: pending(entry.id) }));
  });

  app.post<{ Params: { key: string; id: string } }>('/types/:key/entries/:id/delete', EDITOR, async (request, reply) => {
    const type = store.getType(request.params.key);
    if (!type) return sendHtml(reply, 404, notFoundPage());
    const sent = formOf(request);
    const version = versionSent(sent);
    const unpublished = type.publishing ? store.getNewEntry(type.key, request.params.id) : undefined;
    const deleted = `/admin/types/${type.key}/entries?deleted=1`;
    if (unpublished) {
      // A new one's page sends `w`. With a version, it's a page from when this was published, and that's another entry's.
      const w = sent.get('w');
      const result = deleteNewEntry(store, type.key, unpublished.id, w === null ? Number.NaN : Number(w), writerOf(request));
      if (result.ok) return reply.redirect(deleted, 303);
      const about = result.reason === 'pointed-at' ? { pointed: result.groups } : { stale: true as const };
      return sendHtml(reply, 422, entryDeletePage(type, unpublished, 0, about));
    }
    const result = deleteEntry(store, type.key, request.params.id, version, 'every', writerOf(request), true);
    if (result.ok) return reply.redirect(deleted, 303);
    if (result.reason === 'no-type') return sendHtml(reply, 404, notFoundPage());
    const entry = store.getEntry(type.key, request.params.id);
    if (result.reason === 'no-entry' || !entry) return sendHtml(reply, 404, gone(type.key, request.params.id));
    const why =
      result.reason === 'pointed-at' ? { pointed: result.groups, moveLink: moveLinkOf(store, type, entry) } : { stale: true as const };
    return sendHtml(reply, 422, entryDeletePage(type, entry, version, why));
  });

  // Moving what uses an entry to another one of its type (#278). Pick, then look, then press: the press checks the number
  // again, and says so when it's changed. Only published entries, for editors too.

  function publishedEntry(type: TypeRecord, id: string): Entry | undefined {
    const entry = store.getEntry(type.key, id);
    return entry && entry.version > 0 ? entry : undefined;
  }
  // Not one that's unpublished (#295): apps would get every box that's moved to it empty.
  const publishedTarget = (type: TypeRecord, id: string): Entry | undefined => (store.getUnpublished(id) ? undefined : publishedEntry(type, id));

  app.get<{ Params: { key: string; id: string }; Querystring: { to?: string; find?: string } }>('/types/:key/entries/:id/move', EDITOR, async (request, reply) => {
    const type = store.getType(request.params.key);
    if (!type) return sendHtml(reply, 404, notFoundPage());
    const entry = publishedEntry(type, request.params.id);
    if (!entry) return sendHtml(reply, 404, gone(type.key, request.params.id));
    const selected = /^[0-9a-f-]{36}$/.test(request.query.to ?? '') ? request.query.to : undefined;
    const typed = typeof request.query.find === 'string' ? request.query.find.slice(0, SEARCH_LONGEST) : undefined;
    return sendHtml(reply, 200, await movePickPage(store, type, entry, { selected, typed, index }));
  });

  app.post<{ Params: { key: string; id: string } }>('/types/:key/entries/:id/move', EDITOR, async (request, reply) => {
    const type = store.getType(request.params.key);
    if (!type) return sendHtml(reply, 404, notFoundPage());
    const entry = publishedEntry(type, request.params.id);
    if (!entry) return sendHtml(reply, 404, gone(type.key, request.params.id));
    const to = formOf(request).get('to') ?? '';
    const target = to === entry.id ? undefined : publishedTarget(type, to);
    if (!target) {
      return sendHtml(reply, 422, await movePickPage(store, type, entry, { problem: `Pick another ${type.label} from the list. Only published ones can be picked, and not this one.` }));
    }
    const users = usersOf(store, entry.id, target.id);
    // Nothing to move, so no page with Move 0 on it: the entry's page says what's left, and what still uses what.
    if (users.length === 0) return reply.redirect(`/admin/types/${type.key}/entries/${entry.id}?moved=0&to=${target.id}`, 303);
    return sendHtml(reply, 200, moveLookPage(store, type, entry, target, users));
  });

  app.post<{ Params: { key: string; id: string } }>('/types/:key/entries/:id/move/yes', EDITOR, async (request, reply) => {
    const type = store.getType(request.params.key);
    if (!type) return sendHtml(reply, 404, notFoundPage());
    const entry = publishedEntry(type, request.params.id);
    if (!entry) return sendHtml(reply, 404, gone(type.key, request.params.id));
    const sent = formOf(request);
    const to = sent.get('to') ?? '';
    const count = Number(sent.get('count'));
    const target = to === entry.id ? undefined : publishedTarget(type, to);
    if (!target) {
      return sendHtml(reply, 422, await movePickPage(store, type, entry, { problem: `Pick another ${type.label} from the list. Only published ones can be picked, and not this one.` }));
    }
    const now = usersOf(store, entry.id, target.id);
    // Nothing moves on a page that's out of date. A second press finds none left, and the entry's page says so.
    if (now.length === 0) return reply.redirect(`/admin/types/${type.key}/entries/${entry.id}?moved=0&to=${target.id}`, 303);
    if (now.length !== count) {
      const problem = `It's ${now.length} ${now.length === 1 ? 'entry' : 'entries'} now, not ${count}. Press again to move them.`;
      return sendHtml(reply, 422, moveLookPage(store, type, entry, target, now, problem));
    }
    const result = await moveUses(store, type.key, entry.id, target.id, writerOf(request), () => stopping);
    if (!store.getEntry(type.key, entry.id)) return sendHtml(reply, 404, gone(type.key, entry.id));
    // Halfway or stopped, what did move is said on the entry's page, and pressing again does the rest.
    if (result.ok || result.moved > 0 || result.reason === 'stopped') {
      return reply.redirect(`/admin/types/${type.key}/entries/${entry.id}?moved=${result.moved}&to=${target.id}`, 303);
    }
    return sendHtml(reply, 422, await movePickPage(store, type, entry, { problem: 'Nothing moved: the one you picked isn\'t there any more. Pick again.' }));
  });

  // Deleted entries

  function deletedShown(type: TypeRecord, deleted: Deleted): DeletedShown {
    return { deleted, name: entryName(store, type, deleted.entry, 'every'), contents: contentsOf(store, type, deleted.entry) };
  }

  // Asked for a deleted entry that isn't one: it's an entry again, or it's gone.
  function notDeleted(reply: FastifyReply, typeKey: string, id: string) {
    if (store.getEntry(typeKey, id)) return reply.redirect(`/admin/types/${typeKey}/entries/${id}`, 303);
    return sendHtml(reply, 404, deletedGonePage(typeKey));
  }

  app.get<{ Params: { key: string }; Querystring: { before?: string; removed?: string } }>(
    '/types/:key/entries/deleted',
    EDITOR,
    async (request, reply) => {
      const type = store.getType(request.params.key);
      if (!type) return sendHtml(reply, 404, notFoundPage());
      const before = /^\d{1,15}$/.test(request.query.before ?? '') ? Number(request.query.before) : undefined;
      const { deleted, next } = store.listDeleted(type.key, { limit: LIST_SHOWN, before });
      const entries = deleted.map((one) => one.entry);
      const names = listNames(store, type, entries, 'every');
      const notes = { removed: request.query.removed === '1', first: before === undefined };
      const total = store.countDeleted(type.key);
      return sendHtml(reply, 200, deletedListPage(type, deleted, names, rowDetails(store, type, entries), total, next, notes));
    },
  );

  app.get<{ Params: { key: string; id: string } }>('/types/:key/entries/deleted/:id', EDITOR, async (request, reply) => {
    const type = store.getType(request.params.key);
    if (!type) return sendHtml(reply, 404, notFoundPage());
    const deleted = store.getDeleted(type.key, request.params.id);
    if (!deleted) return notDeleted(reply, type.key, request.params.id);
    return sendHtml(reply, 200, deletedEntryPage(type, deletedShown(type, deleted)));
  });

  // Bring back. From the entry's own page only the version is sent; if it doesn't fit its type, the answer is the
  // entry form, and that sends its boxes here too.
  app.post<{ Params: { key: string; id: string } }>('/types/:key/entries/deleted/:id', PICTURE_ROUTE, async (request, reply) => {
    const type = store.getType(request.params.key);
    if (!type) return sendHtml(reply, 404, notFoundPage());
    const { id } = request.params;
    const sent = inMarks(type, formOf(request));
    const version = versionSent(sent);
    const there = `/admin/types/${type.key}/entries/${id}?back=`;
    const deleted = store.getDeleted(type.key, id);
    if (!deleted) {
      // Pressed twice, for one that waits again.
      if (type.publishing && store.getNewEntry(type.key, id)) return reply.redirect(`${there}already`, 303);
      const live = store.getEntry(type.key, id);
      if (!live) return sendHtml(reply, 404, deletedGonePage(type.key));
      // Brought back already: the button pressed twice. Something typed since isn't dropped without a word.
      withPictures(request, type, sent, live.data);
      const { values, data, lost } = readEntryForm(type, sent, live);
      if (Object.keys(data).length === 0 && lost.length === 0) return reply.redirect(`${there}already`, 303);
      const failure: EntryFailure = { message: '', fields: [], stale: true, current: live };
      return sendForm(reply, 422, { type, entry: live, values, version, failure });
    }
    if (deleted.entry.version !== version) {
      return sendHtml(reply, 422, deletedEntryPage(type, deletedShown(type, deleted), true));
    }
    // Never published: it waits again, as it was. Publishing has the say on whether it still fits its type.
    if (deleted.neverOut && type.publishing) {
      store.bringBackNewEntry(type.key, id, version);
      return reply.redirect(`${there}brought`, 303);
    }
    // With publishing off it would go straight to apps, so the page it's pressed on has to have said so.
    const sendsOut = deleted.neverOut;
    const typed = [...sent.keys()].some((name) => name.startsWith('f_'));
    const turnedOff = !type.publishing && sent.has('off');
    if (turnedOff && !typed) return sendHtml(reply, 422, deletedEntryPage(type, deletedShown(type, deleted), false, true));
    if (sendsOut && !sent.has('live')) return sendHtml(reply, 422, deletedEntryPage(type, deletedShown(type, deleted), false, true));
    const failed = withPictures(request, type, sent, deleted.entry.data);
    const { values, data, lost } = readEntryForm(type, sent, deleted.entry);
    const form = { type, entry: deleted.entry, values, version, bringing: true, sendsOut };
    if (lost.length > 0) return sendForm(reply, 422, { ...form, failure: lostFailure(store, lost, 'Save and bring back', 'bring back the rest') });
    if (failed.size > 0) return sendForm(reply, 422, { ...form, failure: pictureFailure(type, failed) });
    if (handedBack(sent)) return sendForm(reply, 200, { ...form, updated: sent.has('lists') });
    if (turnedOff) {
      const refusal = `Not brought back. Publishing was turned off for ${type.label} while you had this open, so bringing it back sends it to apps. Press Save and bring back again if that's what you want.`;
      return sendForm(reply, 422, { ...form, refusal });
    }
    const result = restoreEntry(store, type.key, id, version, data, writerOf(request));
    if (result.ok) return reply.redirect(`${there}now`, 303);
    if (result.reason !== 'invalid') return notDeleted(reply, type.key, id);
    const things = result.fields.length === 1 ? '1 thing' : `${result.fields.length} things`;
    const failure = { message: `Not brought back yet. ${things} to put right.`, fields: result.fields };
    return sendForm(reply, 422, { ...form, failure });
  });

  app.get<{ Params: { key: string; id: string } }>('/types/:key/entries/deleted/:id/remove', OWNER, async (request, reply) => {
    const type = store.getType(request.params.key);
    if (!type) return sendHtml(reply, 404, notFoundPage());
    const deleted = store.getDeleted(type.key, request.params.id);
    if (!deleted) return notDeleted(reply, type.key, request.params.id);
    return sendHtml(reply, 200, removeEntryPage(type, deletedShown(type, deleted)));
  });

  app.post<{ Params: { key: string; id: string } }>('/types/:key/entries/deleted/:id/remove', OWNER, async (request, reply) => {
    const type = store.getType(request.params.key);
    if (!type) return sendHtml(reply, 404, notFoundPage());
    const { id } = request.params;
    const version = versionSent(formOf(request));
    const deleted = store.getDeleted(type.key, id);
    const removed = `${deletedList(type.key)}?removed=1`;
    if (!deleted) {
      // An entry again: it was brought back meanwhile, and it stays.
      if (store.getEntry(type.key, id)) return reply.redirect(`/admin/types/${type.key}/entries/${id}?back=kept`, 303);
      // Pressed twice, or left open past the 30 days: it's gone either way.
      return reply.redirect(removed, 303);
    }
    if (deleted.entry.version !== version) {
      return sendHtml(reply, 422, removeEntryPage(type, deletedShown(type, deleted), true));
    }
    store.removeDeleted(type.key, id);
    return reply.redirect(removed, 303);
  });

  // Earlier saves

  // The visible fields that hold something else in one than in the other. Removed fields never count.
  const differing = (type: TypeRecord, then: Data, now: Data): FieldDef[] =>
    visibleFieldsOf(type).filter((field) => lineEndings(textIn(then, field.key)) !== lineEndings(textIn(now, field.key)));

  // What a save says each field held. One added since, with nothing in the save, reads as what the entry has now: it
  // never differs, and putting back leaves it alone.
  function thenData(type: TypeRecord, save: Save, now: Data): Data {
    const later = type.fields.filter(
      ({ key, since }) => since !== undefined && since > save.seq && !Object.hasOwn(save.data, key) && Object.hasOwn(now, key),
    );
    return { ...save.data, ...Object.fromEntries(later.map(({ key }) => [key, now[key]])) };
  }

  // What a person reads for a field that differs, on both sides. Two entries picked by the same name are told apart.
  function changeOf(field: FieldDef, then: Data, now: Data): Change {
    if (field.kind === 'picture') {
      const shown = (data: Data) => {
        const picture = pictureIn(data, field.key);
        return picture ? pictureShown(store, picture) : '(empty)';
      };
      return { label: field.label, then: shown(then), now: shown(now) };
    }
    const read = (data: Data): string | Html => formattedIn(field, data, true) ?? filledAs(store, field, data) ?? '(empty)';
    const change = { label: field.label, then: read(then), now: read(now) };
    if (field.kind !== 'reference' || change.then !== change.now) return change;
    const target = store.getType(field.target!)!;
    const both = [then, now].flatMap((data) => store.getEntry(target.key, textIn(data, field.key)) ?? []);
    if (both.length < 2) return change;
    const [first, second] = listNames(store, target, both, 'every');
    return { label: field.label, then: first!, now: second! };
  }

  // What a row of the list of saves says a differing field held then. A picture isn't words, so it's only said that
  // there was another.
  function rowText(field: FieldDef, then: Data, now: Data): string {
    if (field.kind !== 'picture') return filledAs(store, field, then) ?? '(empty)';
    const [was, is] = [pictureIn(then, field.key), pictureIn(now, field.key)];
    if (!was) return '(empty)';
    if (!is) return 'a picture';
    return was.id === is.id ? 'another description' : 'another picture';
  }

  // The entry and one of its earlier saves, or the answer if either isn't there.
  function saveAt(request: FastifyRequest<{ Params: { key: string; id: string; version: string } }>, reply: FastifyReply) {
    const type = store.getType(request.params.key);
    if (!type) return void sendHtml(reply, 404, notFoundPage());
    const entry = store.getEntry(type.key, request.params.id);
    if (!entry) return void sendHtml(reply, 404, gone(type.key, request.params.id));
    const saves = store.listSaves(type.key, entry.id);
    const save = saves.find((one) => String(one.version) === request.params.version);
    if (!save) return void sendHtml(reply, 404, saveGonePage(type.key, entry.id, saves.length > 0));
    return { type, entry, save: { ...save, data: thenData(type, save, entry.data) } };
  }

  function shownSave(type: TypeRecord, entry: Entry, save: Save, why?: NotPut): Html {
    const changes = differing(type, save.data, entry.data).map((field) => changeOf(field, save.data, entry.data));
    return savePage(type, entry, entryName(store, type, entry, 'every'), save.version, save, changes, why, appsOf(type, entry.id));
  }

  app.get<{ Params: { key: string; id: string } }>('/types/:key/entries/:id/saves', EDITOR, async (request, reply) => {
    const type = store.getType(request.params.key);
    if (!type) return sendHtml(reply, 404, notFoundPage());
    const entry = store.getEntry(type.key, request.params.id);
    if (!entry) return sendHtml(reply, 404, gone(type.key, request.params.id));
    const rows = store.listSaves(type.key, entry.id).map((save) => {
      const { version, at, by } = save;
      const data = thenData(type, save, entry.data);
      const changed = differing(type, data, entry.data);
      const changes = changed
        .slice(0, 3)
        .map((field): [string, string] => [field.label, cut(rowText(field, data, entry.data), 60)]);
      return { version, at, by, changes, more: changed.length - changes.length };
    });
    const now = { at: entry.updatedAt, by: store.savedBy(type.key, entry.id) };
    const thrown = (type.publishing ? store.listThrown(type.key, entry.id) : []).map((one) => {
      const { then, fields } = waitingOver(type, entry, one);
      const boxes = fields.slice(0, 3).map((field): [string, string] => [field.label, cut(rowText(field, then, entry.data), 60)]);
      return { version: one.version, at: one.thrown!.at, by: one.thrown!.by, boxes };
    });
    return sendHtml(reply, 200, savesListPage(type, entry, entryName(store, type, entry, 'every'), now, rows, thrown, store.listTakenOff(entry.id)));
  });

  app.get<{ Params: { key: string; id: string; version: string } }>(
    '/types/:key/entries/:id/saves/:version',
    EDITOR,
    async (request, reply) => {
      const found = saveAt(request, reply);
      if (!found) return reply;
      return sendHtml(reply, 200, shownSave(found.type, found.entry, found.save));
    },
  );

  // Put back. It's an ordinary save: every field on the form becomes what it was. From the save's own page only the
  // version is sent; if that doesn't fit the type, the answer is the entry form, and that sends its boxes here too.
  app.post<{ Params: { key: string; id: string; version: string } }>(
    '/types/:key/entries/:id/saves/:version',
    PICTURE_ROUTE,
    async (request, reply) => {
      const found = saveAt(request, reply);
      if (!found) return reply;
      const { type, entry, save } = found;
      const sent = inMarks(type, formOf(request));
      const version = versionSent(sent);
      const back = Object.fromEntries(
        differing(type, save.data, entry.data).map(({ key }) => [key, Object.hasOwn(save.data, key) ? save.data[key] : null]),
      );
      const failed = withPictures(request, type, sent, save.data);
      // What the form showed is what was there then, so that's what its boxes are read against.
      const { values, data: typed, lost } = readEntryForm(type, sent, { ...entry, data: save.data });
      const data: Data = Object.fromEntries([...Object.entries(back), ...Object.entries(typed)]);
      const done = `/admin/types/${type.key}/entries/${entry.id}?back=put`;
      const form = { type, entry, values, version, putting: save.version };
      const typedIn = [...sent.keys()].some((name) => name.startsWith('f_'));
      const refuse = (why: NotPut) =>
        typedIn ? sendForm(reply, 422, { ...form, refusal: notPut(why) }) : sendHtml(reply, 422, shownSave(type, entry, save, why));
      const off = store.getUnpublished(entry.id) !== undefined;
      if (entry.version !== version) {
        // The button pressed twice: it's all there already.
        const there = Object.keys(data).every((key) => textIn(entry.data, key) === textIn(data, key));
        if (there && lost.length === 0) return reply.redirect(done, 303);
        // What was typed into the form stays on the page.
        if (typedIn) {
          return sendForm(reply, 422, { ...form, failure: { message: '', fields: [], stale: true, current: entry } });
        }
        return sendHtml(reply, 422, shownSave(type, entry, save, 'saved'));
      }
      if (lost.length > 0) {
        return sendForm(reply, 422, { ...form, failure: lostFailure(store, lost, 'Save and put back', 'put back the rest') });
      }
      if (failed.size > 0) return sendForm(reply, 422, { ...form, failure: pictureFailure(type, failed) });
      if (handedBack(sent)) return sendForm(reply, 200, { ...form, updated: sent.has('lists') });
      // The page said apps don't get it, and now they would.
      if (sent.has('u') && !off) return refuse('out');
      const result = off
        ? putBackWaiting(store, type.key, entry.id, data, writerOf(request))
        : updateEntry(store, type.key, entry.id, version, data, writerOf(request));
      if (result.ok) return reply.redirect(done, 303);
      if (result.reason === 'clash') {
        return refuse({ waiting: visibleFieldsOf(type).filter(({ key }) => result.keys.includes(key)).map((field) => field.label) });
      }
      if (result.reason !== 'invalid') return sendHtml(reply, 404, gone(type.key, entry.id));
      const things = result.fields.length === 1 ? '1 thing' : `${result.fields.length} things`;
      const failure = { message: `Not put back yet. ${things} to put right.`, fields: result.fields };
      return sendForm(reply, 422, { ...form, failure });
    },
  );

  // The version is the one the entry had on the list of saves, so that a save made while it was being read keeps them.
  app.get<{ Params: { key: string; id: string }; Querystring: { version?: string } }>(
    '/types/:key/entries/:id/saves/remove',
    OWNER,
    async (request, reply) => {
      const type = store.getType(request.params.key);
      if (!type) return sendHtml(reply, 404, notFoundPage());
      const entry = store.getEntry(type.key, request.params.id);
      if (!entry) return sendHtml(reply, 404, gone(type.key, request.params.id));
      const count = store.listSaves(type.key, entry.id).length;
      if (count === 0) return reply.redirect(`/admin/types/${type.key}/entries/${entry.id}`, 303);
      const seen = request.query.version;
      const stale = seen !== undefined && seen !== String(entry.version);
      const name = entryName(store, type, entry, 'every');
      return sendHtml(reply, stale ? 422 : 200, removeSavesPage(type, entry, name, count, stale));
    },
  );

  app.post<{ Params: { key: string; id: string } }>('/types/:key/entries/:id/saves/remove', OWNER, async (request, reply) => {
    const type = store.getType(request.params.key);
    if (!type) return sendHtml(reply, 404, notFoundPage());
    const entry = store.getEntry(type.key, request.params.id);
    if (!entry) return sendHtml(reply, 404, gone(type.key, request.params.id));
    // Saved over since the question was asked: what was good a moment ago may be only in the earlier saves now.
    if (versionSent(formOf(request)) !== entry.version) {
      const count = store.listSaves(type.key, entry.id).length;
      return sendHtml(reply, 422, removeSavesPage(type, entry, entryName(store, type, entry, 'every'), count, true));
    }
    store.removeSaves(type.key, entry.id);
    return reply.redirect(`/admin/types/${type.key}/entries/${entry.id}?back=cleared`, 303);
  });

  // The icon in a browser's tab (#239). The login page has it too.
  app.get('/icon.svg', STRANGER, async (_request, reply) => reply.header('cache-control', 'public, max-age=86400').type('image/svg+xml').send(TAB_ICON));

  // The matches for what's typed in a reference field's box, for names.ts (#238). The form's own: it isn't part of the API.
  app.get<{ Params: { key: string }; Querystring: { q?: unknown; new?: string } }>('/types/:key/names', EDITOR, async (request, reply) => {
    const type = store.getType(request.params.key);
    if (!type) return reply.code(404).send({});
    // Until the index is filled this reads every name, and the next key that's pressed gives up on it.
    cutOffAtStop(reply.raw);
    const typed = typeof request.query.q === 'string' ? request.query.q.slice(0, SEARCH_LONGEST) : '';
    const found = await namesToPick(store, type, typed, { gone: () => reply.raw.destroyed, unpublished: type.publishing === true && request.query.new === '1', index });
    if (!found) return reply.hijack();
    return reply.send(found);
  });

  // The scripts of an entry form. Their address changes with what's in them.
  app.get<{ Params: { mark: string; file: string } }>('/script/:mark/:file', EDITOR, async (request, reply) => {
    const { mark, file } = request.params;
    const script = mark === SCRIPT_MARK ? files.get(file) : undefined;
    if (script === undefined) return sendHtml(reply, 404, notFoundPage());
    return reply.header('cache-control', 'private, max-age=31536000, immutable').type('text/javascript; charset=utf-8').send(script);
  });

  // Pictures. Held, deleted and earlier ones too, which the public address doesn't answer for.
  app.get<{ Params: { id: string } }>('/pictures/:id', EDITOR, async (request, reply) => {
    const picture = store.pictureBytes(request.params.id);
    if (!picture) return sendHtml(reply, 404, notFoundPage());
    return reply.type(picture.mime).send(picture.bytes);
  });

  // Tokens

  const tokens = (options: Parameters<typeof tokensPage>[2] = {}) => tokensPage(store.listTokens(), store.listTypes(), options);

  app.get<{ Querystring: { deleted?: string } }>('/tokens', OWNER, async (request, reply) =>
    sendHtml(reply, 200, tokens({ deleted: request.query.deleted !== undefined })),
  );

  app.post('/tokens', OWNER, async (request, reply) => {
    const form = formOf(request);
    const name = (form.get('name') ?? '').trim();
    // The third choice reads, and no more, so it's kept apart from the two that say what may be done (#248).
    const access = form.get('access');
    const preview = access === 'preview';
    const types = form.getAll('types');
    const refuse = (message: string) =>
      sendHtml(reply, 422, tokens({ notice: { message }, sent: { name: form.get('name') ?? '', access, types } }));
    if (name === '') return refuse('A token needs a name, so you can tell it apart later. Give it one, like recipe site.');
    // Only offered while some type has publishing on. A page from before it was turned off still sends it.
    if (preview && !store.listTypes().some((type) => type.publishing)) {
      return refuse('A preview token is for types that let people save without publishing, and none does now. Choose read or read and write.');
    }
    if (access !== 'read' && access !== 'read+write' && !preview) return refuse('Choose read or read and write for this token.');
    // A type's key can change until it has an entry, so a box ticked on an older page may name none.
    if (!types.every((key) => store.getType(key))) {
      return refuse('The types changed after you opened this page, so no token was made. Check the ticks under Types, then press Make token again.');
    }
    if (types.length === 0) return refuse('Tick at least one type for this token.');
    const { secret, token } = issueToken(store, { name, access: preview ? 'read' : access, preview, types, by: writerOf(request) });
    return sendHtml(reply, 200, tokens({ created: { name, secret, types: token.types } }));
  });

  const tokenAt = (id: string) => store.listTokens().find((token) => String(token.id) === id);

  app.get<{ Params: { id: string } }>('/tokens/:id/revoke', OWNER, async (request, reply) => {
    const token = tokenAt(request.params.id);
    // Gone already, from another tab or by Back: the list says what there is.
    if (!token) return reply.redirect('/admin/tokens', 303);
    return sendHtml(reply, 200, tokenDeletePage(token, store.listTypes()));
  });

  app.post<{ Params: { id: string } }>('/tokens/:id/revoke', OWNER, async (request, reply) => {
    const token = tokenAt(request.params.id);
    if (token) {
      const made = formOf(request).get('made');
      // Sent by a page that didn't ask, like a list left open from before there was a question: ask now.
      if (made === null) return sendHtml(reply, 409, tokenDeletePage(token, store.listTypes()));
      // Another `made` means the token that was asked about is gone and this one got its id. It stays.
      if (made === token.created) store.deleteToken(token.id);
    }
    return reply.redirect('/admin/tokens?deleted=1', 303);
  });

  // People

  const newForm = () => randomBytes(16).toString('base64url');
  const people = (options: Omit<Parameters<typeof peoplePage>[2], 'form'> = {}) =>
    peoplePage(store.listPeople(), store.listInvites(), { ...options, form: newForm() });

  app.get('/people', OWNER, async (_request, reply) => sendHtml(reply, 200, people()));

  app.post('/people', OWNER, async (request, reply) => {
    const form = formOf(request);
    const typed = form.get('name') ?? '';
    const kind = form.get('kind') === 'owner' ? 'owner' : 'editor';
    const refuse = (message: string) => sendHtml(reply, 422, people({ message, sent: { name: typed, kind } }));
    const secret = secretFor(form.get('form') ?? '', `new ${foldName(typed)}`);
    // This very form was sent before: the same link again, not a refusal of the name it took.
    const before = linkFor(store, secret);
    if (before?.kind === kind) return linkMade(request, reply, before, secret);
    // Sent before, and since then the link was used or the person got another name.
    if (wasLink(secret) && !store.personNamed(foldName(typed))) {
      return refuse('This form was sent before, so nobody was added. If they still have to be, press the button again.');
    }
    const added = addPerson(store, { name: typed, kind });
    if (!added.ok) return refuse(nameRefused(added, typed));
    makeLink(store, added.person.id, byWhom(request), secret);
    return linkMade(request, reply, added.person, secret);
  });

  type PersonQuery = { saved?: string; out?: string; also?: string; still?: string; before?: string };
  app.get<{ Params: { id: string }; Querystring: PersonQuery }>('/people/:id', OWNER, async (request, reply) => {
    const person = personAt(request.params.id);
    if (!person) return sendHtml(reply, 404, notFoundPage());
    const { query } = request;
    // The address only says who. Whether they're in is looked up.
    const also = peopleIn(String(query.also ?? '').split(',')).filter((other) => other.out !== null);
    const still = peopleIn(String(query.still ?? '').split(',')).filter((other) => other.out === null);
    const notes = { saved: query.saved === '1', out: query.out === '1', also, still };
    return sendHtml(reply, 200, personPage(personShown(request, person), notes));
  });

  // Each button sends only what it changes, so a page left open doesn't undo what another owner did meanwhile.
  app.post<{ Params: { id: string } }>('/people/:id', OWNER, async (request, reply) => {
    const person = personAt(request.params.id);
    if (!person) return sendHtml(reply, 404, notFoundPage());
    const form = formOf(request);
    const refuse = (message: string, sent: PersonNotes = {}) => sendHtml(reply, 422, personPage(personShown(request, person), { message, ...sent }));
    const saved = () => reply.redirect(`/admin/people/${person.id}?saved=1`, 303);
    if (form.get('back') !== null) {
      const kind = form.get('kind') === 'owner' ? 'owner' : 'editor';
      const secret = secretFor(form.get('form') ?? '', `back ${person.id}`);
      if (linkFor(store, secret)?.id === person.id && person.kind === kind) return linkMade(request, reply, person, secret);
      if (person.out === null) return refuse(`${person.name} is in already, so nothing was changed.`);
      if (form.get('seen') !== linkMark(store, person) || letBackIn(store, person.id, { kind, by: byWhom(request), secret }) === undefined) {
        return refuse(`${person.name} wasn't let back in. Since this page was opened, they were in and taken out again. If they should be in, press the button again.`, { kind });
      }
      return linkMade(request, reply, person, secret);
    }
    if (person.out !== null) return refuse(`${person.name} was taken out, so nothing was changed.`);

    const name = form.get('name');
    if (name !== null) {
      const renamed = renamePerson(store, person.id, name);
      return renamed.ok ? saved() : refuse(nameRefused(renamed, name), { name });
    }
    const kind = form.get('kind');
    if (kind === 'owner' || kind === 'editor') {
      if (byWhom(request) === person.id) return refuse('Another owner has to do that. Nothing was changed.');
      store.changeKind(person.id, kind);
      return saved();
    }
    const secret = secretFor(form.get('form') ?? '', `person ${person.id}`);
    // Sent twice, or the page with the link loaded again.
    if (linkFor(store, secret)?.id === person.id) return linkMade(request, reply, person, secret);
    if (form.get('seen') !== linkMark(store, person) || makeLink(store, person.id, byWhom(request), secret) === undefined) {
      return refuse(`No new link was made. Since this page was opened, ${person.name} set a password or got another link. If a new one is still needed, press the button again.`);
    }
    return linkMade(request, reply, person, secret);
  });

  app.get<{ Params: { id: string } }>('/people/:id/out', OWNER, async (request, reply) => {
    const person = personAt(request.params.id);
    if (!person) return sendHtml(reply, 404, notFoundPage());
    // Out already, or it's their own page, which says who can.
    if (person.out !== null || byWhom(request) === person.id) return reply.redirect(`/admin/people/${person.id}`, 303);
    return sendHtml(reply, 200, takeOutPage(personShown(request, person)));
  });

  // From the page that asks, and from the page of somebody who's out, for what they left. Only the first one says `out`, so
  // the other, left open, doesn't take out somebody who's back in. A second press does nothing and lands on the same page.
  app.post<{ Params: { id: string } }>('/people/:id/out', OWNER, async (request, reply) => {
    const person = personAt(request.params.id);
    if (!person) return sendHtml(reply, 404, notFoundPage());
    const refuse = (message: string) => sendHtml(reply, 422, personPage(personShown(request, person), { message }));
    if (byWhom(request) === person.id) return refuse('Another owner has to do that. Nothing was changed.');
    const form = formOf(request);
    const out = form.get('out') !== null;
    const [tokens, people] = [form.getAll('token'), form.getAll('person')];
    if (!out && tokens.length + people.length === 0) return refuse('Nothing was ticked, so nothing was changed. Tick what should go, then press the button again.');
    // Only what's on their list now. Somebody ticked who has had another link since isn't.
    const left = leftBy(request, person);
    store.transaction(() => {
      if (out) store.takeOut(person.id);
      for (const token of left.tokens) if (tokens.includes(tokenMark(token))) store.deleteToken(token.id);
      for (const other of left.people) if (people.includes(String(other.id))) store.takeOut(other.id);
    });
    const ticked = peopleIn(people);
    const ids = (name: string, them: Person[]) => (them.length > 0 ? `&${name}=${them.map((other) => other.id).join(',')}` : '');
    const names = ids('also', ticked.filter((other) => other.out !== null)) + ids('still', ticked.filter((other) => other.out === null));
    return reply.redirect(`/admin/people/${person.id}?${out ? 'out' : 'saved'}=1${names}`, 303);
  });

  const peopleIn = (ids: string[]): Person[] => ids.flatMap((id) => personAt(id) ?? []);

  // What somebody made, and who they may be in as. One of those who's out may have made a token: that one's named, and it's on
  // their page.
  function leftBy(request: FastifyRequest, person: Person): Left {
    const [all, me, reached, unused] = [store.listTokens(), byWhom(request), mayBeInAs(store, person.id), unusedLinks()];
    const tokensOf = ({ id }: Person) => all.filter(({ by }) => by !== null && typeof by === 'object' && 'person' in by && by.person === id);
    const others = store.listPeople().filter((other) => reached.has(other.id));
    const people = others
      .filter((other) => other.password !== null)
      .map((other) => ({ ...other, via: reached.get(other.id) === person.id ? undefined : store.getPerson(reached.get(other.id)!)!.name, madeFor: unused.get(other.id) ?? [] }))
      .sort((a, b) => Number(a.via !== undefined) - Number(b.via !== undefined) || (a.password!.set < b.password!.set ? 1 : -1));
    return {
      tokens: tokensOf(person),
      people: people.filter((other) => other.id !== me),
      gone: others.filter((other) => other.password === null && tokensOf(other).length > 0),
      made: people.map((other) => ({ name: other.name, tokens: tokensOf(other) })).filter(({ tokens }) => tokens.length > 0),
      you: people.find((other) => other.id === me),
      unknown: all.some((token) => token.by === null),
    };
  }

  // For everybody who made a link for somebody else that nobody has used: the names it's for.
  function unusedLinks(): Map<number | null, string[]> {
    const links = store.listInvites().filter((invite) => invite.by !== invite.person);
    return new Map([...Map.groupBy(links, (invite) => invite.by)].map(([by, theirs]) => [by, theirs.map((invite) => store.getPerson(invite.person)!.name)]));
  }

  function personAt(id: string): Person | undefined {
    return /^\d{1,15}$/.test(id) ? store.getPerson(Number(id)) : undefined;
  }

  // Who's asking, as a link has it: null is the server password.
  function byWhom(request: FastifyRequest): number | null {
    const login = loginOf(request);
    if (login === undefined) throw new Error('a write without a login');
    return login === 'server password' ? null : login.id;
  }

  function linkMade(request: FastifyRequest, reply: FastifyReply, person: Person, secret: string) {
    return sendHtml(reply, 200, linkMadePage(person, `${ownAddress(request)}${LINK_PATH}${secret}`));
  }

  // Their entries, named as the lists name them. Only what's shown gets read.
  function theirs(ones: readonly PersonSave[], note: (one: PersonSave, type: TypeRecord) => { note: string; deleted?: true }): Theirs[] {
    const rows = ones.map((one) => {
      const type = store.getType(one.type)!;
      const state = note(one, type);
      const entry = state.deleted ? store.getDeleted(one.type, one.id)?.entry : entryOrNew(type, one.id);
      return { one, type, state, entry };
    });
    const names = new Map<string, string>();
    for (const [type, some] of Map.groupBy(rows.filter((row) => row.entry), (row) => row.type.key)) {
      const listed = listNames(store, store.getType(type)!, some.map((row) => row.entry!), 'every');
      some.forEach((row, i) => names.set(row.one.id, listed[i]!));
    }
    return rows.flatMap(({ one, type, state }) => {
      const name = names.get(one.id);
      const href = `/admin/types/${type.key}/entries/${state.deleted ? 'deleted/' : ''}${one.id}`;
      return name === undefined ? [] : [{ href, name, type: type.label, at: one.at, note: state.note }];
    });
  }

  // A page of what they saved. `before` is the last row of the page before, as `<time> <id>`: times can tie.
  const SAVES_SHOWN = 100;
  function savesShown(person: Person, before: unknown): PersonShown['saves'] {
    const all = store.savesBy(person.id);
    const [at, id] = typeof before === 'string' ? before.split(' ') : [];
    const from = at === undefined || id === undefined ? 0 : all.findIndex((one) => one.at < at || (one.at === at && one.id < id));
    const page = from < 0 ? [] : all.slice(from, from + SAVES_SHOWN);
    const last = page.at(-1);
    const more = from >= 0 && from + SAVES_SHOWN < all.length;
    const rows = theirs(page, (one, type) => {
      if (one.unpublished) return entryOrNew(type, one.id) ? { note: 'not published' } : { note: 'deleted since', deleted: true };
      if (!store.getEntry(type.key, one.id)) return { note: 'deleted since', deleted: true };
      const by = store.savedBy(type.key, one.id);
      if (typeof by === 'object' && by !== null && 'person' in by && by.person === person.id) return { note: '' };
      return { note: by === null ? 'saved again since' : `saved again since ${who(by)}` };
    });
    const earlier = more && last ? `/admin/people/${person.id}?${new URLSearchParams({ before: `${last.at} ${last.id}` })}#saved` : undefined;
    return { rows, total: all.length, earlier, later: from !== 0 };
  }

  function personShown(request: FastifyRequest, person: Person): PersonShown {
    return {
      unpublished: theirs(store.unpublishedBy(person.id), (one) => ({ note: store.getEntry(one.type, one.id) ? '' : 'never published' })),
      timed: theirs(store.timedBy(person.id).map(({ id, type, due }) => ({ id, type, at: due })), () => ({ note: '' })),
      saves: savesShown(person, (request.query as { before?: unknown }).before),
      preview: store.listTypes().some((type) => type.previewAddress !== undefined),
      person,
      you: byWhom(request) === person.id,
      link: store.listInvites().find((invite) => invite.person === person.id),
      madeFor: unusedLinks().get(person.id) ?? [],
      left: leftBy(request, person),
      form: newForm(),
      seen: linkMark(store, person),
    };
  }

  function nameRefused(refused: Extract<Named, { ok: false }>, typed: string): string {
    if (refused.reason === 'blank') return 'A person needs a name. Type one.';
    if (refused.reason === 'long') return `A name takes up to ${NAME_MAX} characters.`;
    if (refused.reason === 'reserved') return 'The pages already use that for something else. Pick another name.';
    const other = store.personNamed(foldName(typed))!;
    if (other.out === null) return `There's already someone called ${other.name}. Add something to tell them apart.`;
    return `${other.name} was taken out. Let them back in from their page. If it's somebody else, add something to tell them apart.`;
  }
}

// Requests

function takesPictures(request: FastifyRequest): boolean {
  return (request.routeOptions.config as { pictures?: boolean } | undefined)?.pictures === true;
}

function isMultipart(request: FastifyRequest): boolean {
  return /^multipart\/form-data\b/i.test(request.headers['content-type'] ?? '');
}

// The entry form with files in it, as the same text an ordinary form is, and the files apart. A file box that nothing
// was picked in is sent as a file with no name and nothing in it, and is left out.
async function pictureForm(contentType: string, body: Buffer): Promise<FormBody> {
  const form = await new Response(new Uint8Array(body), { headers: { 'content-type': contentType } }).formData().catch(() => {
    throw Object.assign(new Error('not a form'), { statusCode: 400 });
  });
  const text = new URLSearchParams();
  const files = new Map<string, File>();
  let bytes = 0;
  for (const [name, value] of form) {
    if (typeof value === 'string') text.append(name, value);
    else if (name.startsWith('file_') && (value.name !== '' || value.size > 0)) {
      files.set(name.slice('file_'.length), value);
      bytes += value.size;
    }
  }
  if (bytes > PICTURES_MAX_BYTES) throw Object.assign(new Error('too big'), { statusCode: 413 });
  const sent = text.toString();
  if (Buffer.byteLength(sent) > MAX_FORM_BYTES) throw Object.assign(new Error('too big'), { statusCode: 413, code: 'TEXT_TOO_BIG' });
  return new FormBody(sent, files);
}

// The pages for somebody who isn't logged in. Their forms have passwords in them, which are never handed back.
function isWayIn(request: FastifyRequest): boolean {
  return request.routeOptions.config?.for === 'stranger';
}

function sessionIn(request: FastifyRequest): string | undefined {
  for (const part of (request.headers.cookie ?? '').split(';')) {
    const eq = part.indexOf('=');
    if (eq !== -1 && part.slice(0, eq).trim() === SESSION_COOKIE) return part.slice(eq + 1).trim();
  }
  return undefined;
}

function pathOf(request: FastifyRequest): string {
  return request.url.split('?')[0] ?? '';
}

// Secure keeps the session off plain http. Only when the form came over https, because over http a browser may drop such a
// cookie and nobody could log in. Origin is what knows: the proxy does the https, so the request itself looks like http.
function cookieRules(request: FastifyRequest): string {
  const https = request.headers.origin?.startsWith('https:') === true;
  return `HttpOnly; SameSite=Lax; Path=/admin${https ? '; Secure' : ''}`;
}

function textOf(request: FastifyRequest): string {
  return request.body instanceof FormBody ? request.body.text : '';
}

// URLSearchParams takes seconds over a megabyte of boxes that have no `=`. No browser sends one, and `a` reads the
// same as `a=`, so the `=` is put back first.
function formOf(request: FastifyRequest): URLSearchParams {
  const boxes = textOf(request).split('&');
  return new URLSearchParams(boxes.map((box) => (box && !box.includes('=') ? `${box}=` : box)).join('&'));
}

// The text of the file in an upload, as a form with one box. A file that isn't UTF-8 comes out as the box NOT_UTF8
// instead, and anything else we can't read as an empty form, so the page asks for a file again. Response is Node's own
// multipart reader, so there's no package for it.
async function fileForm(contentType: string, body: Buffer): Promise<string> {
  try {
    const form = await new Response(new Uint8Array(body), { headers: { 'content-type': contentType } }).formData();
    const file = form.get('file');
    if (!(file instanceof File)) return '';
    const bytes = await file.arrayBuffer();
    try {
      return new URLSearchParams({ file: new TextDecoder('utf-8', { fatal: true }).decode(bytes) }).toString();
    } catch {
      return `${NOT_UTF8}=1`;
    }
  } catch {
    return '';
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
  const { late } = reply.server as unknown as { late: (request: FastifyRequest) => Late };
  const written = page instanceof LatePage ? (page as LatePage<Late>).with(late(reply.request)) : page;
  return reply.code(status).type('text/html; charset=utf-8').send(written.value);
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
    publishing: current.publishing === true,
    previewAddress: current.previewAddress ?? '',
    rows: current.fields.map((field) => ({
      from: field.key,
      key: field.key,
      label: field.label,
      kind: field.kind,
      required: field.required,
      settings: settingsOf(field),
      hidden: field.hidden,
      purged: field.purged,
      checked: !field.hidden,
      target: field.target,
      choices: (field.choices ?? []).map((choice) => ({
        from: choice.key,
        key: choice.key,
        label: choice.label,
        hidden: choice.hidden,
        checked: !choice.hidden,
      })),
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
      settings: settingsFromForm(sent, (part) => `${part}_${k}`),
      hidden: field.hidden,
      purged: field.purged,
      checked: sent.has(field.hidden ? `back_${k}` : `keep_${k}`),
      target: sent.get(`target_${k}`) ?? field.target,
      choices: [...savedChoicesFromForm(k, field.choices ?? [], sent), ...typedChoicesFromForm(k, sent)],
    });
  }
  const numbers = new Set<number>();
  for (const name of sent.keys()) {
    const match = NEW_BOX.exec(name);
    if (match) numbers.add(Number(match[1]));
  }
  for (const n of [...numbers].sort((a, b) => a - b)) {
    const label = sent.get(`new_label_${n}`) ?? '';
    const key = sent.get(`new_key_${n}`) ?? '';
    const kind = sent.get(`new_kind_${n}`) ?? 'text';
    const required = sent.has(`new_required_${n}`);
    const settings = settingsFromForm(sent, (part) => `new_${part}_${n}`);
    // Only a box left as it came is skipped. Without a Label but with anything else set, it's refused, not dropped.
    if (label.trim() === '' && key.trim() === '' && kind === 'text' && !required && Object.keys(settings).length === 0) continue;
    rows.push({
      key,
      label,
      kind,
      required,
      settings,
      hidden: false,
      checked: true,
      target: sent.get(`new_target_${n}`) ?? undefined,
      choices: typedChoicesFromForm(`new-${n}`, sent),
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
    publishing: sent.has('publishing'),
    previewAddress: sent.get('preview_address') ?? undefined,
  };
}

const NEW_BOX = new RegExp(`^new_(?:${['label', 'key', 'kind', 'required', ...SETTINGS.map((setting) => setting.name)].join('|')})_(\\d+)$`);

// The settings that were ticked or typed. The boxes a kind can't have are only hidden, so they're sent too: see changesOf.
function settingsFromForm(sent: URLSearchParams, box: (part: string) => string): FieldSettings {
  const typed = SETTINGS.map(({ name, takes }) => [name, takes === 'tick' ? sent.has(box(name)) : (sent.get(box(name)) ?? '').trim()]);
  return settingsOf(Object.fromEntries(typed) as FieldSettings);
}

// A field's choices as the form had them: each saved one by the key it had, kept or brought back by its box. The key
// box is only sent where the type has no entries yet, so a frozen key stays the one stored.
function savedChoicesFromForm(field: string, stored: readonly { key: string; label: string; hidden: boolean }[], sent: URLSearchParams): ChoiceRow[] {
  return stored.map((choice) => {
    const id = `${field}-${choice.key}`;
    return {
      from: choice.key,
      key: sent.get(`choice-key-${id}`) ?? choice.key,
      label: sent.get(`choice-label-${id}`) ?? choice.label,
      hidden: choice.hidden,
      checked: sent.has(choice.hidden ? `choice-back-${id}` : `choice-keep-${id}`),
    };
  });
}

// The choices typed in: the rows a refusal turned a line into, then the lines box, so the order on the page is kept. A line with no name
// is a blank row and is dropped.
function typedChoicesFromForm(slot: string, sent: URLSearchParams): ChoiceRow[] {
  const rows: ChoiceRow[] = [];
  for (const j of numbersAfter(sent, `choice-addlabel-${slot}-`)) {
    const label = sent.get(`choice-addlabel-${slot}-${j}`) ?? '';
    const key = sent.get(`choice-addkey-${slot}-${j}`) ?? '';
    if (label.trim() === '' && key.trim() === '') continue;
    rows.push({ key, label, hidden: false, checked: true });
  }
  for (const line of (sent.get(`choice-lines-${slot}`) ?? '').split(/\r?\n/)) {
    if (line.trim() !== '') rows.push({ key: '', label: line.trim(), hidden: false, checked: true });
  }
  return rows;
}

// The numbers that come after a name prefix in the form, in order: the rows of a list that were sent.
function numbersAfter(sent: URLSearchParams, prefix: string): number[] {
  const found = new Set<number>();
  for (const name of sent.keys()) {
    const rest = name.startsWith(prefix) ? name.slice(prefix.length) : '';
    if (/^\d+$/.test(rest)) found.add(Number(rest));
  }
  return [...found].sort((a, b) => a - b);
}

type MadeUpKeys = { draft: TypeDraft; names: string[]; fields: BoxPointer[] };

// A name like "살림" or "2 eggs" makes no key, and the rules refuse it (the API and type files too). On the form, one
// is filled in for each such name at once (#304). Not saved without being shown: a key is for good after the first entry.
// A choice that's on the list twice, or was removed earlier, is left alone, so the rules still say so.
export function makeUpKeys(store: Store, draft: TypeDraft): MadeUpKeys | undefined {
  const names: string[] = [];
  const fields: BoxPointer[] = [];
  const keyless = (label: string, key: string) => key.trim() === '' && label.trim() !== '' && keyFromLabel(label.trim()) === undefined;
  const keyOf = (item: { key: string; label: string; from?: string }) => item.key.trim() || item.from || keyFromLabel(item.label.trim());
  const free = (word: string, taken: Set<string | undefined>) => {
    let n = 1;
    while (taken.has(`${word}_${n}`)) n++;
    taken.add(`${word}_${n}`);
    return `${word}_${n}`;
  };

  let { typeKey } = draft;
  if (draft.current === undefined && keyless(draft.label, typeKey)) {
    typeKey = free('type', new Set(store.listTypes().map((type) => type.key)));
    names.push(draft.label.trim());
    fields.push({ part: 'key' });
  }

  const stored = draft.current?.fields ?? [];
  const taken = new Set([...stored.map((field) => field.key), ...draft.rows.map(keyOf)]);
  const rows = draft.rows.map((row, index) => {
    if (!isSent(row)) return row;
    let { key, choices } = row;
    if (row.from === undefined && keyless(row.label, key)) {
      key = free('field', taken);
      names.push(row.label.trim());
      fields.push({ part: 'key', row: index });
    }
    if (row.kind === 'choice' && choices) {
      const before = stored.find((field) => field.key === row.from)?.choices ?? [];
      const used = new Set([...before.map((choice) => choice.key), ...choices.map(keyOf)]);
      const seen = new Set(before.filter((choice) => choice.hidden).map((choice) => choice.label.toLowerCase()));
      let sent = -1;
      choices = choices.map((choice) => {
        if (!isSentChoice(choice)) return choice;
        sent++;
        const name = choice.label.trim().toLowerCase();
        const again = seen.has(name);
        seen.add(name);
        if (choice.from !== undefined || again || !keyless(choice.label, choice.key)) return choice;
        names.push(choice.label.trim());
        fields.push({ part: 'choices', row: index, choice: sent, keyBox: true });
        return { ...choice, key: free('choice', used) };
      });
    }
    return { ...row, key, choices };
  });
  return names.length === 0 ? undefined : { draft: { ...draft, typeKey, rows }, names, fields };
}

// The field list the type rules read: kept or brought-back fields in form order, then new ones.
// A removed field is simply not listed.
export function changesOf(rows: readonly FieldRow[]): FieldChange[] {
  return rows
    .filter(isSent)
    .map((row) => {
      const change: FieldChange = { label: row.label, key: row.key, kind: row.kind, required: row.required };
      if (row.from !== undefined) change.from = row.from;
      // Every box this kind has, an empty one too: that turns it off. The other kinds' boxes were hidden.
      const settings = settingsFor(row.kind).map(({ name, takes }) => [name, row.settings?.[name] ?? (takes === 'tick' ? false : '')]);
      Object.assign(change, Object.fromEntries(settings));
      // A choice field's list is sent whole, even an empty one (the rules refuse that). Other kinds send none: the choice
      // lines and boxes are hidden for them, so whatever is in them is not for this field.
      const choices = (row.choices ?? []).filter(isSentChoice).map((choice) => ({
        label: choice.label,
        key: choice.key,
        ...(choice.from === undefined ? {} : { from: choice.from }),
      }));
      if (row.kind === 'choice') change.choices = choices;
      // Likewise the Points at list: only a reference has one.
      if (row.kind === 'reference' && row.target) change.target = row.target;
      return change;
    });
}

// Whether a row is part of the field list the rules read: a removed field is only sent when it is brought back.
function isSent(row: FieldRow): boolean {
  return row.from === undefined || row.checked;
}

function isSentChoice(choice: ChoiceRow): boolean {
  return choice.from === undefined || choice.checked;
}

// Turns the rules' pointers, which count the fields that were sent, into rows of the draft. Only the rows sent
// are counted, the same way changesOf counts them, so a pointer lands on the box the person filled in.
function boxesOf(draft: TypeDraft, pointers: readonly Pointer[]): BoxPointer[] {
  const sent = draft.rows.flatMap((row, index) => (isSent(row) ? [index] : []));
  return pointers.flatMap((pointer) => {
    const { change, ...about } = pointer;
    if (change === undefined) return [about];
    const index = sent[change];
    return index === undefined ? [] : [{ ...about, row: index }];
  });
}

// A refusal for text typed into a field the type no longer has. The save is refused as a whole; pressing Save again
// sends the rest, since the form no longer has a box for that field.
function lostFailure(store: Store, sent: Lost[], button = 'Save', rest = 'save the rest'): EntryFailure {
  // A picked entry is given back by its name, not its id.
  const lost = sent.map((item) => {
    const type = item.target === undefined ? undefined : store.getType(item.target);
    const entry = type && store.getEntry(type.key, item.text.trim());
    return type && entry ? { ...item, text: entryName(store, type, entry, 'every') } : item;
  });
  const names = lost.map((item) => `"${item.label}"`).join(', ');
  // A picked file or an emptied box leaves no text to copy.
  const why = lost.some((item) => item.text !== '')
    ? `so there is nowhere to save what you typed for it. Copy that text if you want to keep it, then press ${button} again to ${rest}.`
    : `so your change to it can't be saved. Press ${button} again to ${rest}.`;
  return {
    message: `Not saved: ${names} was removed from this type while this form was open, ${why}`,
    fields: [],
    lost,
  };
}

// The values several entries hold (#219), each with its entries by name. Each value's list is already at most NOTICE_ENTRIES.
function namedGroups(
  store: Store,
  current: TypeRecord | undefined,
  groups: { value: string; entries: string[]; more: number }[] | undefined,
  moreGroups: number | undefined,
): { groups?: { value: string; entries: { id: string; name: string }[]; moreEntries: number }[]; moreGroups?: number } {
  const type = current ? store.getType(current.key) : undefined;
  if (!groups || !type) return {};
  const found = groups.flatMap((group) => group.entries.flatMap((id) => store.getEntry(type.key, id) ?? []));
  // The same names the reference picker shows, so two entries with one title can be told apart.
  const names = new Map(pickerOptions(store, type, found).map((option) => [option.id, option.name]));
  return {
    groups: groups.map((group) => ({
      value: group.value,
      entries: group.entries.map((id) => ({ id, name: names.get(id) ?? id })),
      moreEntries: group.more,
    })),
    moreGroups,
  };
}

// The entries that stop a type change, by name, at most NOTICE_ENTRIES of them. The rest are counted.
function namedEntries(store: Store, current: TypeRecord | undefined, ids: string[]): { entries: { id: string; name: string }[]; moreEntries: number } {
  const type = current ? store.getType(current.key) : undefined;
  const listed = ids.slice(0, NOTICE_ENTRIES);
  // A new one that isn't published has something waiting, so it's one that can stop publishing being turned off (#201).
  const found = type ? listed.flatMap((id) => store.getEntry(type.key, id) ?? store.getNewEntry(type.key, id) ?? []) : [];
  const names = new Map(type ? listNames(store, type, found, 'every').map((name, i) => [found[i]!.id, name]) : []);
  const shown = listed.map((id) => ({ id, name: names.get(id) ?? id }));
  return { entries: shown, moreEntries: Math.max(0, ids.length - shown.length) };
}

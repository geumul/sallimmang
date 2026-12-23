// People with a login of their own (#132): names, passwords, links and logins. The admin password isn't one of them, it
// stays with whoever runs the server and is never in the file.
//
// A password is something a person made up and may use elsewhere, so its hash is a slow one. A link and a login are 32
// random bytes, like a token, so a fast one does.

import { createHmac, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import type { Person, PersonKind, Store } from './store.ts';
import { hashOf } from './tokens.ts';

export const PASSWORD_MIN = 12;
export const NAME_MAX = 60;

// What the pages say for the server password, a script and nobody we know. A person called that would pass for one.
const RESERVED = new Set(['admin', 'the admin', 'someone', 'server password']);

export type Named = { ok: true; person: Person } | { ok: false; reason: 'blank' | 'long' | 'reserved' | 'taken' };

export function addPerson(store: Store, options: { name: string; kind: PersonKind }): Named {
  return named(options.name, (name, folded) => store.addPerson({ name, folded, kind: options.kind }));
}

// 'taken' for somebody who's out too: ask first.
export function renamePerson(store: Store, id: number, name: string): Named {
  return named(name, (tidy, folded) => store.renamePerson(id, tidy, folded));
}

function named(typed: string, write: (name: string, folded: string) => Person | undefined): Named {
  const name = typed.normalize('NFC').trim().replace(/\s+/g, ' ');
  const folded = foldName(name);
  if (folded === '') return { ok: false, reason: 'blank' };
  if ([...name].length > NAME_MAX) return { ok: false, reason: 'long' };
  if (RESERVED.has(folded)) return { ok: false, reason: 'reserved' };
  const person = write(name, folded);
  return person ? { ok: true, person } : { ok: false, reason: 'taken' };
}

// The name as it's compared, so two people never read alike in a list, and a login doesn't care about capitals. Not left to
// SQLite, which only knows A to Z. It's stored, so changing it means doing every name in the file again.
export function foldName(name: string): string {
  // Down, up and down again: `ß` and `SS`, or the two small sigmas, only meet by going up, and the capital `ẞ` only gets
  // there from the small one. What can't be seen doesn't count.
  const plain = name.normalize('NFKC').replace(/\p{Default_Ignorable_Code_Point}/gu, '');
  return plain.toLowerCase().toUpperCase().toLowerCase().normalize('NFKC').trim().replace(/\s+/g, ' ');
}

// The secret for a link somebody sets a password with. Undefined for somebody who's out, or when whoever makes it is, or
// when it was a link before. `by`
// is who that is, null for the admin password. It must never be in an address we log.
export function makeLink(store: Store, person: number, by: number | null, secret = randomBytes(32).toString('base64url')): string | undefined {
  return handOut(secret, () => store.invite(person, hashOf(secret), by));
}

// Somebody who was taken out is in again, once they've used the link this makes. Their old password stays dead. Undefined
// when they aren't out.
export function letBackIn(store: Store, person: number, options: { kind: PersonKind; by: number | null; secret: string }): string | undefined {
  const { kind, by, secret } = options;
  return handOut(secret, () => store.letBackIn(person, kind, hashOf(secret), by));
}

function handOut(secret: string, write: () => boolean): string | undefined {
  if (wasLink(secret) || !write()) return undefined;
  handedOut.add(hashOf(secret));
  return secret;
}

// Every link made since the start. One that was used, replaced or ran out is never made again, whatever became of the
// person and the name it was for: whoever has it would set somebody's password.
const handedOut = new Set<string>();
export function wasLink(secret: string): boolean {
  return handedOut.has(hashOf(secret));
}

// The same form sent twice, or its answer loaded again, is the same link: a second one would end the first, and that one may
// have been sent already. We only keep a hash, so the secret has to come out of the form again. The key is what a page left
// open on a shared computer doesn't give away. After a restart there's another key, and the form gets a refusal instead.
const LINK_KEY = randomBytes(32);
export function secretFor(form: string, whom: string): string {
  return createHmac('sha256', LINK_KEY).update(JSON.stringify([form, whom])).digest('base64url');
}

// How things stand for somebody's password. Another one than on the page that was open: a link was used or made meanwhile,
// or they were taken out or let back in.
export function linkMark(store: Store, person: Person): string {
  const link = store.listInvites().find((invite) => invite.person === person.id);
  return hashOf(JSON.stringify([person.password?.set, link?.hash, person.out])).slice(0, 16);
}

// Who somebody may be in as, with who made the link that person's password came from. Whoever makes a link can open it
// themselves, and then make links as that person. So it goes on from link to link in the order they were used, and stops
// for a person once their password comes from somebody it hadn't reached when they made the link. A link you make yourself
// changes nothing. Only the last link of each isn't enough: Ana sets a password as Zed for Bo, Zed gets a new link from
// Kim, and nothing leads from Ana to Bo any more.
export function mayBeInAs(store: Store, id: number): Map<number, number> {
  const reached = new Map<number, number>();
  // For each person, whether they were reached from the used link with that number on.
  const since = new Map<number, { link: number; reached: boolean }[]>();
  for (const link of store.usedLinks()) {
    const { person, by } = link;
    if (person === id || person === by) continue;
    const through = by === id || (by !== null && since.get(by)?.findLast((then) => then.link <= link.after)?.reached === true);
    if (through) reached.set(person, by);
    else reached.delete(person);
    const then = since.get(person);
    if (then) then.push({ link: link.id, reached: through });
    else since.set(person, [{ link: link.id, reached: through }]);
  }
  return reached;
}

// Who a link is for. Chat apps open links to draw a preview, so looking doesn't use it up.
export function linkFor(store: Store, secret: string): Person | undefined {
  return store.invited(hashOf(secret));
}

export type PasswordSet = { ok: true; person: Person } | { ok: false; reason: 'short' | 'gone' };

export function passwordLength(password: string): number {
  return [...plainPassword(password)].length;
}

// 'gone' is a link that was used, replaced, is too old, or never was one.
export async function setPassword(store: Store, secret: string, password: string): Promise<PasswordSet> {
  if (!linkFor(store, secret)) return { ok: false, reason: 'gone' };
  if (passwordLength(password) < PASSWORD_MIN) return { ok: false, reason: 'short' };
  // Asked again after the hashing: the link may have been used meanwhile.
  const person = store.acceptInvite(hashOf(secret), await hashPassword(password));
  return person ? { ok: true, person } : { ok: false, reason: 'gone' };
}

// The secret for the cookie, or undefined. It doesn't say which of the two was wrong, and takes as long for a name nobody
// has.
export async function logIn(store: Store, name: string, password: string): Promise<string | undefined> {
  const found = store.passwordOf(foldName(name));
  const right = await passwordFits(password, found?.password ?? NOBODY);
  if (!found || !right) return undefined;
  const secret = randomBytes(32).toString('base64url');
  return store.startSession(hashOf(secret), found.person, found.password) ? secret : undefined;
}

export function whoIs(store: Store, session: string): Person | undefined {
  return store.sessionPerson(hashOf(session));
}

export function logOut(store: Store, session: string): void {
  store.endSession(hashOf(session));
}

// About 0.13 s and 32 MB each, off the main thread. The settings go with every hash, so they can go up for new ones.
const SETTINGS = { N: 2 ** 15, r: 8, p: 3 };
const KEY_BYTES = 32;

// A hash nothing fits: its salt is there, and a key of zeros doesn't come out of anything.
const NOBODY = written(SETTINGS, Buffer.alloc(16), Buffer.alloc(KEY_BYTES));

type Settings = typeof SETTINGS;

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  return written(SETTINGS, salt, await derive(password, salt, SETTINGS));
}

export async function passwordFits(password: string, stored: string): Promise<boolean> {
  const [how, N, r, p, salt, key] = stored.split('$');
  if (how !== 'scrypt' || !salt || !key) throw new Error('a password in the file is hashed in a way this sallimmang does not know');
  const given = await derive(password, Buffer.from(salt, 'base64url'), { N: Number(N), r: Number(r), p: Number(p) });
  return timingSafeEqual(given, Buffer.from(key, 'base64url'));
}

function written({ N, r, p }: Settings, salt: Buffer, key: Buffer): string {
  return ['scrypt', N, r, p, salt.toString('base64url'), key.toString('base64url')].join('$');
}

// One keyboard sends é as one character and another as two.
function plainPassword(password: string): string {
  return password.normalize('NFKC');
}

function derive(password: string, salt: Buffer, settings: Settings): Promise<Buffer> {
  // Node's own limit is just under what these settings take.
  const maxmem = 256 * settings.N * settings.r;
  return new Promise((resolve, reject) =>
    scrypt(plainPassword(password), salt, KEY_BYTES, { ...settings, maxmem }, (error, key) => (error ? reject(error) : resolve(key))),
  );
}

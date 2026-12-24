// People in the admin (#132), for owners: who has a login of their own, adding somebody, one person's page, and the page
// with the link they choose a password with.

import { html, type Html } from './html.ts';
import { layout, status } from './admin-pages.ts';
import { personDay, personTime } from './person-time.ts';
import { DAYS_KEPT, LINK_DAYS, SAVES_KEPT, type Invite, type Person, type PersonKind, type Token } from './store.ts';
import { LATE } from './timed.ts';
import { clockShort } from './timed-words.ts';

const KIND = { owner: 'Owner', editor: 'Editor' } as const;
const MAY = {
  editor: 'adds and changes entries',
  owner: 'also types, tokens, people and deleting for good',
} as const;

// `focus` for a refusal that no box can take the keyboard for.
const alert = (message: string | undefined, focus = false) =>
  message === undefined ? '' : html`<div role="alert"${focus ? html` tabindex="-1" autofocus` : ''}><p id="refusal">${message}</p></div>`;
const about = (message: string | undefined) => (message === undefined ? '' : html` aria-describedby="refusal" aria-invalid="true" autofocus`);

const until = ({ made }: Invite): string => personDay(new Date(Date.parse(made) + LINK_DAYS * 24 * 60 * 60 * 1000).toISOString());

function standing(person: Person, link: Invite | undefined): string {
  if (person.out !== null) return `${KIND[person.kind]}. Taken out ${personDay(person.out)}`;
  if (person.password !== null) return KIND[person.kind];
  return `${KIND[person.kind]}. No password yet, ${link ? `link good until ${until(link)}` : 'no working link'}`;
}

function kinds(picked: PersonKind = 'editor'): Html {
  const radio = (kind: PersonKind) =>
    html`<p><input type="radio" id="kind_${kind}" name="kind" value="${kind}"${picked === kind ? html` checked` : ''}> <label for="kind_${kind}">${KIND[kind]}: ${MAY[kind]}</label></p>`;
  return html`<fieldset>
<legend>They are</legend>
${radio('editor')}
${radio('owner')}
</fieldset>`;
}

export function peoplePage(
  people: readonly Person[],
  links: readonly Invite[],
  // `form` is new on every page, see secretFor. `sent` is a refused form, as it was sent.
  options: { form: string; message?: string; sent?: { name: string; kind: PersonKind } },
): Html {
  const { message, sent } = options;
  const linkOf = new Map(links.map((link) => [link.person, link]));
  const rows = [...people.filter((person) => person.out === null), ...people.filter((person) => person.out !== null)];
  return layout(
    'People',
    html`<h1>People</h1>
<p>Everyone who edits can have a login of their own, so what they save has their name on it.</p>
${alert(message)}
<h2>Add a person</h2>
<form method="post" action="/admin/people">
<input type="hidden" name="form" value="${options.form}">
<div class="sheet"><p><label for="name">Name</label><br><input id="name" name="name" type="text" value="${sent?.name ?? ''}" autocomplete="off" required${about(message)}></p></div>
${kinds(sent?.kind)}
<p><button class="main">Add and make a link</button></p>
</form>
<h2>Who's here</h2>
${
  rows.length === 0
    ? html`<p>Nobody yet.</p>`
    : html`<ul class="rows" role="list">${rows.map(
        (person) => html`<li><a href="/admin/people/${person.id}"><b>${person.name}</b><span class="hush">, </span><span class="when">${standing(person, linkOf.get(person.id))}</span></a></li>`,
      )}</ul>`
}`,
    true,
  );
}

// `via` is who made the link, when it was somebody else. `madeFor` is as on PersonShown.
export type LetIn = Person & { via: string | undefined; madeFor: readonly string[] };

// What somebody made that goes on working without them, so a person has to look at it.
export type Left = {
  tokens: readonly Token[];
  // Who they may be in as, see mayBeInAs. The ones with a password from a link of theirs first, then the newest first.
  people: readonly LetIn[];
  // The same, but without a password by now, and they made tokens.
  gone: readonly Person[];
  // The same with a password. The tokens may have been made by whoever this is about.
  made: readonly { name: string; tokens: readonly Token[] }[];
  // Whoever's looking, if they're one of those. They can't take themselves out.
  you: LetIn | undefined;
  // There are tokens nobody knows the maker of.
  unknown: boolean;
};

// An entry somebody saved. `note` is where it stands now, empty when their save is what's there.
export type Theirs = { href: string; name: string; type: string; at: string; note: string };

export type PersonShown = {
  // What isn't published and they saved last (#289), however old.
  unpublished: readonly Theirs[];
  // What they set to go out and hasn't yet (#225), the first to go first. `at` is when.
  timed: readonly Theirs[];
  // What they saved lately (#317), a page of it. `earlier` is the address of the next page, `later` says this isn't the first.
  saves: { rows: readonly Theirs[]; total: number; earlier: string | undefined; later: boolean };
  // A type has a preview page, and editors get its address (#248).
  preview: boolean;
  person: Person;
  // It's their own page.
  you: boolean;
  // The one they have now, if it still works.
  link: Invite | undefined;
  // Names: whose links they made that nobody has used, and the tokens they made.
  madeFor: readonly string[];
  left: Left;
  form: string;
  seen: string;
};

export type PersonNotes = {
  saved?: boolean;
  // They were taken out just now.
  out?: boolean;
  // Ticked, and out now.
  also?: readonly Person[];
  // Ticked, and still in: their password has come from somebody else's link since.
  still?: readonly Person[];
  message?: string;
  // A refused form, as it was sent.
  name?: string;
  kind?: PersonKind;
};

const theirRows = (rows: readonly Theirs[], did: string) => html`<ul class="rows" role="list">${rows.map(
  (row) => html`<li><a href="${row.href}"><b>${row.name}</b><span class="hush">, </span><span class="when">${row.type}, ${did} <time datetime="${row.at}">${personTime(row.at)}</time>${row.note === '' ? '' : `, ${row.note}`}</span></a></li>`,
)}</ul>`;

// Everything they saved lately, one line for each entry. It's long, so it goes last on a page. Somebody may only have
// deleted things, so it's there with nothing in it too, and says where those are.
function savedList({ person, you, saves }: PersonShown): Html {
  const { rows, total, earlier, later } = saves;
  const who = you ? 'you' : person.name;
  const heading = html`<h2 id="saved">What ${who} saved in the last ${DAYS_KEPT} days</h2>`;
  const deleted = html`What ${who} deleted is under each type's Deleted entries.`;
  if (total === 0) return html`${heading}
<p>Nothing to list. ${deleted}</p>`;
  return html`${heading}
<p>${total} ${total === 1 ? 'entry' : 'entries'}, each with the time of ${you ? 'your' : 'their'} last save. An entry saved more than ${SAVES_KEPT} times since may not be listed. ${deleted}</p>
${theirRows(rows, 'saved')}
${later ? html`<p><a href="/admin/people/${person.id}#saved">Newest ones</a></p>` : ''}
${earlier === undefined ? '' : html`<p><a href="${earlier}">Earlier ones</a></p>`}`;
}

function unpublishedList({ person, unpublished }: PersonShown): Html | '' {
  if (unpublished.length === 0) return '';
  return html`<h2>Not published yet</h2>
<p id="unpublished">${person.name} saved ${unpublished.length === 1 ? 'this one' : `these ${unpublished.length}`} last, and ${unpublished.length === 1 ? "it isn't" : "they aren't"} published. Any editor can open and finish ${unpublished.length === 1 ? 'it' : 'them'}.</p>
${theirRows(unpublished, 'changed')}`;
}

// It goes out whether they're in or not: an embargoed story that quietly didn't would be worse.
function timedList({ person, timed }: PersonShown): Html | '' {
  if (timed.length === 0) return '';
  const one = timed.length === 1;
  return html`<h2>Set to go out</h2>
<p id="timed">${person.name} set ${one ? 'this one' : `these ${timed.length}`} to go out, and ${one ? 'it still will' : 'they still will'}, unless somebody takes the time off.</p>
<ul class="rows" role="list">${timed.map(
    (row) => html`<li><a href="${row.href}"><b>${row.name}</b><span class="hush">, </span><span class="when">${row.type}, ${Date.now() - Date.parse(row.at) < LATE ? 'goes out' : 'late, due'} <time datetime="${row.at}">${clockShort(row.at)}</time></span></a></li>`,
  )}</ul>`;
}

const previewLink = (name: string, preview: boolean) =>
  preview ? html`<p id="preview-link">${name} may have the preview link. If it has a secret in it, change it.</p>` : '';

export function personPage(shown: PersonShown, notes: PersonNotes = {}): Html {
  if (shown.person.out !== null) return outPage(shown, notes);
  const { person, you, link, left } = shown;
  const { name } = person;
  const action = `/admin/people/${person.id}`;
  const other = person.kind === 'owner' ? 'editor' : 'owner';
  // What they are now, then what the button would make them. The other kind's words alone read as theirs.
  const now = person.kind === 'owner' ? 'an owner. An editor only adds and changes entries' : 'an editor. An owner also does types, tokens, people and deleting for good';
  const works = you ? 'Your password works until you use it.' : 'Their password works until they use it.';
  return layout(
    name,
    html`<h1>${name}</h1>
<p><a href="/admin/people">People</a></p>
${notes.saved ? done(notes, 'Saved.') : ''}
${alert(notes.message, notes.name === undefined)}
<p>${standing(person, link)}.</p>
<form method="post" action="${action}">
<div class="sheet"><p><label for="name">Name</label><br><input id="name" name="name" type="text" value="${notes.name ?? name}" autocomplete="off" required${notes.name === undefined ? '' : about(notes.message)}></p>
<p><button>Save name</button></p></div>
</form>
<h2>A new link</h2>
<p>${you ? 'You choose' : `${name} chooses`} a password with it.${person.password ? ` ${works}` : ''}${link ? ` It takes the place of the link made ${personDay(link.made)}, which stops working.` : ''}</p>
${shown.madeFor.length > 0 ? html`<p>Once ${you ? "you've" : "they've"} chosen it, links ${you ? 'you' : 'they'} made that nobody has used stop working: ${shown.madeFor.join(', ')}.</p>` : ''}
<form method="post" action="${action}">
<input type="hidden" name="form" value="${shown.form}">
<input type="hidden" name="seen" value="${shown.seen}">
<p><button>Make a new link for ${name}</button></p>
</form>
<h2>What ${you ? 'you' : 'they'} can do</h2>
${
  you
    ? html`<p>You're an owner. Another owner can make you an editor or take you out.</p>`
    : html`<p>${name} is ${now}.</p>
${other === 'editor' && shown.madeFor.length > 0 ? html`<p>If you make them an editor, links they made that nobody has used stop working: ${shown.madeFor.join(', ')}.</p>` : ''}
${other === 'editor' && left.tokens.length > 0 ? html`<p>Tokens they made keep working: ${left.tokens.map((token) => token.name).join(', ')}. You can delete them under <a href="/admin/tokens">Tokens</a>.</p>` : ''}
<form method="post" action="${action}">
<input type="hidden" name="kind" value="${other}">
<p><button>Make ${name} ${other === 'owner' ? 'an owner' : 'an editor'}</button></p>
</form>
<h2>Take them out</h2>
<p>For somebody who shouldn't get in any more. You see what that does first.</p>
<form method="get" action="${action}/out"><button>Take out ${name}</button></form>`
}
${savedList(shown)}`,
    true,
  );
}

const madeToo = (whom: string, { gone, made }: Left) => html`${gone.map(({ id, name }) => html`<p>${name} made things too. Check <a href="/admin/people/${id}">${name}'s page</a>.</p>`)}
${made.map(({ name, tokens }) => html`<p>${name} made tokens too, and it may have been ${whom}: ${tokens.map((token) => token.name).join(', ')}. Check them under <a href="/admin/tokens">Tokens</a>.</p>`)}`;

function done({ out, also = [], still = [] }: PersonNotes, said: string, left: Html | string = ''): Html | string {
  if (said === '') return '';
  return html`<div role="status" tabindex="-1" autofocus><p>${said}</p>
${also.length > 0 ? html`<p>${out ? 'Also taken out' : 'Taken out'}: ${also.map(({ id, name }, at) => html`${at > 0 ? ', ' : ''}<a href="/admin/people/${id}">${name}</a>`)}. Whoever's staying can be let back in from their page.</p>` : ''}
${left}
${still.map(({ id, name }) => html`<p>${name} is still in: since you opened that page, their password came from somebody else's link. If they should be out, do it on <a href="/admin/people/${id}">${name}'s page</a>.</p>`)}</div>`;
}

// The page of somebody who's out: what they left, and the way back in.
function outPage(shown: PersonShown, notes: PersonNotes): Html {
  const { person, left, form, seen } = shown;
  const { id, name } = person;
  const { tokens, people } = left;
  const said = notes.out ? `${name} is taken out.` : notes.saved ? 'Done.' : '';
  const go = tokens.length === 0 ? 'Take out the ones I ticked' : people.length === 0 ? 'Delete the ones I ticked' : 'Delete and take out what I ticked';
  return layout(
    name,
    html`<h1>${name}</h1>
<p><a href="/admin/people">People</a></p>
${done(notes, said, madeToo(name, left))}
${alert(notes.message, true)}
<p>${standing(person, undefined)}.</p>
${notes.out ? serverPassword(name) : ''}
${notes.out ? previewLink(name, shown.preview) : ''}
${unpublishedList(shown)}
${timedList(shown)}
${
  tokens.length + people.length === 0 && !left.you
    ? ''
    : html`<h2>What ${name} left</h2>
<form method="post" action="/admin/people/${id}/out">
${leftBoxes(name, left)}
${tokens.length + people.length === 0 ? '' : html`<p><button>${go}</button></p>`}
</form>`
}
${said === '' ? madeToo(name, left) : ''}
${unknownTokens(left)}
<h2>Let ${name} back in</h2>
<p>You get a new link for them, and they choose a new password with it. The old one stays dead.</p>
<form method="post" action="/admin/people/${id}">
<input type="hidden" name="back" value="yes">
<input type="hidden" name="form" value="${form}">
<input type="hidden" name="seen" value="${seen}">
${kinds(notes.kind)}
<p><button>Let ${name} back in</button></p>
</form>
${savedList(shown)}`,
    true,
  );
}

// Asks before somebody's taken out.
export function takeOutPage(shown: PersonShown): Html {
  const { person, madeFor, left, unpublished, timed, preview } = shown;
  const { id, name } = person;
  // By Tab you go from the boxes straight to the button, so it says the lines in between.
  const about = [
    madeFor.length > 0 ? 'unused-links' : '',
    left.you ? 'your-own' : '',
    left.gone.length + left.made.length > 0 ? 'made-too' : '',
    left.unknown ? 'old-tokens' : '',
    unpublished.length > 0 ? 'unpublished' : '',
    timed.length > 0 ? 'timed' : '',
    'server-password',
    preview ? 'preview-link' : '',
  ]
    .filter(Boolean)
    .join(' ');
  return layout(
    `Take out ${name}?`,
    html`<h1>Take out ${name}?</h1>
<p>${name} is logged out on their next click and can't log in. Their name stays on what they saved.</p>
${madeFor.length > 0 ? html`<p id="unused-links">Their unused links stop working: ${madeFor.join(', ')}.</p>` : ''}
${unpublishedList(shown)}
${timedList(shown)}
<form method="post" action="/admin/people/${id}/out">
<input type="hidden" name="out" value="yes">
${leftBoxes(name, left)}
${left.gone.length + left.made.length > 0 ? html`<div id="made-too">${madeToo(name, left)}</div>` : ''}
${unknownTokens(left)}
${serverPassword(name)}
${previewLink(name, preview)}
<p><button aria-describedby="${about}">Take out ${name}</button></p>
</form>
<p><a href="/admin/people/${id}">Cancel, keep them in</a></p>
${savedList(shown)}`,
    true,
  );
}

const serverPassword = (name: string) => html`<p id="server-password">If ${name} knows the server password, change that too, and check the tokens and links made with it.</p>`;

const unknownTokens = ({ unknown }: Left) =>
  unknown ? html`<p id="old-tokens">Some tokens were made before people had names. Check them under <a href="/admin/tokens">Tokens</a>.</p>` : '';

// None is ticked: the website may run on one of the tokens. A token's box says when it was made too, because a new one can
// get a deleted one's id, and a page left open must not delete that one instead.
function leftBoxes(name: string, { tokens, people, you }: Left): Html {
  return html`${
    tokens.length === 0
      ? ''
      : html`<fieldset>
<legend>Tokens ${name} made</legend>
${tokens.map((token) => html`<p><input type="checkbox" id="token_${token.id}" name="token" value="${tokenMark(token)}"> <label for="token_${token.id}">Delete ${token.name}, made ${personDay(token.created)}. Whatever uses it stops working.</label></p>`)}
</fieldset>`
  }
${
  people.length === 0
    ? ''
    : html`<fieldset aria-describedby="may-stay">
<legend>People whose password ${name} may know</legend>
<p id="may-stay">Tick people even if they're staying, and let them back in after. A new link alone leaves the old password working until it's used.</p>
${people.map((other) => html`<p><input type="checkbox" id="person_${other.id}" name="person" value="${other.id}"> <label for="person_${other.id}">Take out ${other.name} too, ${other.via === undefined ? '' : `link made by ${other.via}, `}password set ${personDay(other.password!.set)}${other.madeFor.length > 0 ? `. Their unused links stop working: ${other.madeFor.join(', ')}` : ''}</label></p>`)}
</fieldset>`
}
${you ? html`<p id="your-own">Your own password came from a link ${you.via === undefined ? `${name} made` : `${you.via} made, and ${name} may have been in as ${you.via}`}. If they may have used it themselves, ask another owner for a new link.</p>` : ''}`;
}

export const tokenMark = (token: Token): string => `${token.id} ${token.created}`;

// The only page with the link on it: we keep a hash.
export function linkMadePage({ id, name }: Person, address: string): Html {
  const hostname = URL.parse(address)?.hostname ?? '';
  const onlyHere = hostname === 'localhost' || hostname === '[::1]' || hostname.startsWith('127.');
  return layout(
    `A link for ${name}`,
    html`<h1>A link for ${name}</h1>
<div role="status"><p id="link-about">Send this to ${name}. It works once, for ${LINK_DAYS} days, and anyone who has it can set ${name}'s password. Leave this page and it can't be shown again.</p></div>
${onlyHere ? html`<p id="link-here">This address only works on this computer. Open the admin at the address others use and make a new link.</p>` : ''}
<div class="sheet"><p><label for="link">Link for ${name}</label><br><input id="link" type="text" value="${address}" readonly autofocus aria-describedby="link-about${onlyHere ? ' link-here' : ''}"></p></div>
<p><a href="/admin/people/${id}">${name}</a> · <a href="/admin/people">People</a></p>`,
    true,
  );
}

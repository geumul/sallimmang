// People in the admin (#132), for owners: who has a login of their own, adding somebody, one person's page, and the page
// with the link they choose a password with.

import { html, type Html } from './html.ts';
import { layout, status } from './admin-pages.ts';
import { personDay } from './person-time.ts';
import { LINK_DAYS, type Invite, type Person, type PersonKind } from './store.ts';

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
  return `${KIND[person.kind]}. No password yet, ${link ? `link good until ${until(link)}` : 'link ran out'}`;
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
  const radio = (kind: PersonKind) =>
    html`<p><input type="radio" id="kind_${kind}" name="kind" value="${kind}"${(sent?.kind ?? 'editor') === kind ? html` checked` : ''}> <label for="kind_${kind}">${KIND[kind]}: ${MAY[kind]}</label></p>`;
  return layout(
    'People',
    html`<h1>People</h1>
<p>Everyone who edits can have a login of their own, so what they save has their name on it.</p>
${alert(message)}
<h2>Add a person</h2>
<form method="post" action="/admin/people">
<input type="hidden" name="form" value="${options.form}">
<div class="sheet"><p><label for="name">Name</label><br><input id="name" name="name" type="text" value="${sent?.name ?? ''}" autocomplete="off" required${about(message)}></p></div>
<fieldset>
<legend>They are</legend>
${radio('editor')}
${radio('owner')}
</fieldset>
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

export type PersonShown = {
  person: Person;
  // It's their own page.
  you: boolean;
  // The one they have now, if it still works.
  link: Invite | undefined;
  // Names: whose links they made that nobody has used, and the tokens they made.
  madeFor: readonly string[];
  tokens: readonly string[];
  form: string;
  seen: string;
};

export function personPage(shown: PersonShown, notes: { saved?: boolean; message?: string; name?: string } = {}): Html {
  const { person, you, link } = shown;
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
${notes.saved ? status('Saved.') : ''}
${alert(notes.message, notes.name === undefined)}
<p>${standing(person, link)}.</p>
${
  person.out !== null
    ? ''
    : html`<form method="post" action="${action}">
<div class="sheet"><p><label for="name">Name</label><br><input id="name" name="name" type="text" value="${notes.name ?? name}" autocomplete="off" required${notes.name === undefined ? '' : about(notes.message)}></p>
<p><button>Save name</button></p></div>
</form>
<h2>A new link</h2>
<p>${you ? 'You choose' : `${name} chooses`} a password with it.${person.password ? ` ${works}` : ''}${link ? ` It takes the place of the link made ${personDay(link.made)}, which stops working.` : ''}</p>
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
${other === 'editor' && shown.madeFor.length > 0 ? html`<p>Links they made that nobody has used stop working: ${shown.madeFor.join(', ')}.</p>` : ''}
${other === 'editor' && shown.tokens.length > 0 ? html`<p>Tokens they made keep working: ${shown.tokens.join(', ')}. You can delete them under <a href="/admin/tokens">Tokens</a>.</p>` : ''}
<form method="post" action="${action}">
<input type="hidden" name="kind" value="${other}">
<p><button>Make ${name} ${other === 'owner' ? 'an owner' : 'an editor'}</button></p>
</form>`
}`
}`,
    true,
  );
}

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

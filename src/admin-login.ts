// The way in (#132): the login page, and the page a link opens to choose a password. As long as nobody has a login of their
// own there's only the admin password, and the page asks for nothing else.

import { html, type Html } from './html.ts';
import { layout } from './admin-pages.ts';
import { PASSWORD_MIN } from './people.ts';

export const LOGIN_PATH = '/admin/login';
// A link's secret comes after it. The request log leaves it out, see app.ts.
export const LINK_PATH = '/admin/link/';

// The keyboard is in the box to fill in, not on the message, so the box says it.
const refusal = (message: string | undefined) => (message === undefined ? '' : html`<div role="alert"><p id="refusal">${message}</p></div>`);
const refused = (message: string | undefined) => (message === undefined ? '' : html` aria-describedby="refusal"`);

export function loginPage(people: boolean, message?: string, name = ''): Html {
  // The name's there already after a wrong password.
  const start = name === '' && message === undefined ? 'name' : 'password';
  return layout(
    'Log in',
    html`<h1>Log in</h1>
${refusal(message)}
<form method="post" action="${LOGIN_PATH}">
${
  people
    ? html`<p><label for="name">Name</label><br><input id="name" name="name" type="text" value="${name}" autocomplete="username" autocapitalize="words" spellcheck="false" aria-describedby="name-format"${start === 'name' ? html` autofocus` : ''}><br><span id="name-format" class="quiet">Leave it empty to use the server password.</span></p>
<p><label for="password">Password</label><br><input id="password" name="password" type="password" autocomplete="current-password" required${refused(message)}${start === 'password' ? html` autofocus` : ''}></p>`
    : html`<p><label for="password">Admin password</label><br><input id="password" name="password" type="password" autocomplete="current-password" required${refused(message)} autofocus></p>`
}
<p><button class="main">Log in</button></p>
</form>
${people ? html`<p>Forgot your password? Ask an owner for a new link.</p>` : ''}`,
    false,
  );
}

export type LinkFor = {
  secret: string;
  name: string;
  // Who's logged in here already, if it's somebody else.
  instead?: { person: string } | 'server password';
};

export function linkPage({ secret, name, instead }: LinkFor, message?: string): Html {
  const now = instead === undefined ? undefined : instead === 'server password' ? 'with the server password' : `as ${instead.person}`;
  // The keyboard starts below these, so the box says them.
  const about = [message === undefined ? '' : 'refusal', now === undefined ? '' : 'instead', 'password-format'].filter(Boolean).join(' ');
  return layout(
    `Choose a password for ${name}`,
    html`<h1>Choose a password for ${name}</h1>
${refusal(message)}
${now === undefined ? '' : html`<p id="instead">You're logged in ${now}. This link is for ${name}. If you set a password here, you'll be logged in as ${name}.</p>`}
<form method="post" action="${LINK_PATH}${secret}">
<p><label for="name">Name</label><br><input id="name" type="text" value="${name}" autocomplete="username" readonly></p>
<p><label for="password">New password</label><br><input id="password" name="password" type="password" autocomplete="new-password" required aria-describedby="${about}" autofocus><br><span id="password-format" class="quiet">At least ${PASSWORD_MIN} characters.</span></p>
<p><label for="same">The same again</label><br><input id="same" name="same" type="password" autocomplete="new-password" required></p>
<p><button class="main">Set password</button></p>
</form>`,
    false,
  );
}

export function deadLinkPage(): Html {
  return layout(
    "This link doesn't work any more",
    html`<h1>This link doesn't work any more</h1>
<p>If you've set your password, <a href="${LOGIN_PATH}">log in</a>. If not, ask an owner for a new link.</p>`,
    false,
  );
}

# sallimmang

살림망, the keepnet you hang off the boat so the catch stays alive. 살림 is also housekeeping.

A home for structured data that you run yourself. Describe a kind of thing in the browser, fill it in, read and
write it from any app with a token. One process, one file on disk. To leave, take a
copy of the file.

For when you set it up and somebody else fills it in. They get their own login and can't change the setup, and what
they delete or save over can be got back.

![The admin: a list of articles in a harbour magazine, and beside it one article open for changing, with its headline, its story under formatting buttons, and a photo of a fishing boat.](docs/admin.png)

## Quickstart

From nothing to your own recipe on your own page.

**1. Get Node 24 or newer.** Node is the free program that sallimmang runs on. To see if you have it, open a terminal (on
Windows, PowerShell), type `node --version` and press Enter. If the number is below 24, or you're told there's
no such command, install it from [nodejs.org](https://nodejs.org), then open a new terminal.

**2. Get sallimmang.** Type these one by one. It lands in a new folder called `sallimmang`, inside the one your terminal
is in.

Mac and Linux:

```
curl -LO https://github.com/geumul/sallimmang/releases/latest/download/sallimmang.tar.gz
tar -xf sallimmang.tar.gz
cd sallimmang
npm install
```

Windows, in PowerShell:

```
curl.exe -LO https://github.com/geumul/sallimmang/releases/latest/download/sallimmang.tar.gz
tar -xf sallimmang.tar.gz
cd sallimmang
npm install
```

If PowerShell says running scripts is disabled, type `npm.cmd` instead of `npm`, here and in the next step.

**3. Start it,** with a password you pick. It's the one for the admin.

Mac and Linux:

```
SALLIMMANG_PASSWORD=pick-one npm start
```

Windows, in PowerShell:

```
$env:SALLIMMANG_PASSWORD='pick-one'; npm start
```

It's up when it says `Server listening at http://127.0.0.1:3000`. Leave it running. If it stops instead, the last lines say
what to change. Same place if a page ever says something went wrong on the server: the last lines there say what it was.

**4. Make a type.** Open <http://127.0.0.1:3000/admin>, log in, go to **Setup**, and choose **Make a type**. Name it `Recipe` and give it
these fields. Leave the Key lines closed.

| Label | Kind | Required |
| --- | --- | --- |
| Title | Text | yes |
| Cook time | Number | |
| Method | Long text | |

Press **Make type**. Each field now has a key: `title`, `cook_time`, `method`. Scripts use the keys, people see the labels.
To see a key later, as you will for a type of your own, go to **Setup**, choose **Recipe** (or whatever yours is
called) and open the field.

**5. Add a recipe.** On the page you're on, choose **Entries of this type**, then **Add an entry**. Fill in the title and
the cook time, in minutes, just the number. Press **Add entry**.

**6. Make a token.** Go to **Setup**, then **Tokens**, name it `my script`, keep **Read**, tick **Recipe**, press **Make token**. Copy it
now, it's shown once.

**7. Read it.** In a second terminal, in any folder, save this as `recipes.mjs` with your token pasted in:

```js
const response = await fetch('http://127.0.0.1:3000/api/types/recipe/entries', {
  headers: { authorization: 'Bearer PASTE-YOUR-TOKEN-HERE' },
});
const body = await response.json();
if (!response.ok) throw new Error(body.error.message);

for (const { data } of body.entries) {
  console.log(`${data.title}, ${data.cook_time} minutes`);
}
```

```
node recipes.mjs
```

That's your recipe.

**8. Put it on a page.** Save this as `recipes.html`, with the same token pasted in, and double-click it:

```html
<!doctype html>
<meta charset="utf-8">
<title>Recipes</title>
<h1>Recipes</h1>
<ul></ul>
<script type="module">
  const sallimmang = 'http://127.0.0.1:3000';
  const token = 'PASTE-YOUR-TOKEN-HERE';

  const response = await fetch(`${sallimmang}/api/types/recipe/entries`, {
    headers: { authorization: `Bearer ${token}` },
  }).catch((error) => {
    document.body.append("Can't reach sallimmang. Is it still running?");
    throw error;
  });
  const body = await response.json();
  if (!response.ok) document.body.append(body.error.message);

  for (const { data } of body.entries ?? []) {
    const item = document.createElement('li');
    item.textContent = data.title;
    if (data.cook_time !== null) item.textContent += `, ${data.cook_time} minutes`;
    // Shows a picture if you give Recipe a field called Photo, of kind Picture.
    if (data.photo) {
      const picture = new Image(240);
      picture.src = sallimmang + data.photo.url;
      picture.alt = data.photo.description ?? '';
      item.append(document.createElement('br'), picture);
    }
    document.querySelector('ul').append(item);
  }
</script>
```

Anybody who gets that file gets the token too. Read [From a web page](#from-a-web-page) before you put it anywhere.

## API

Every request needs a token, sent as `Authorization: Bearer <token>`. A read token can only read.

A token gets the entries of the types you ticked when you made it, and no others:

- `GET /api/types` lists only those. Asking for another type's entries is a 403.
- A reference still says its `target` and holds an id, also when you didn't tick that type. To read what it points at,
  make a token with both ticked.
- If entries of other types stop a delete, the 409 says how many, not what they are, and where in the admin to look.
- You can't change a token's types, and a type made later isn't added. Make a new token and delete the old one. Tokens
  made before there was a choice still open every type.

A **preview** token is for showing what's saved and not published on your own site. It's offered once a type lets people save without
publishing. It reads an entry by its id as it would be if everything saved on it were published, a new one too, with `"unpublished": true`
next to `data` when that isn't what apps get. A required field can be `null`. A picture that isn't published is at its `url` only for a
request that sends the token. It can't write or list, and it's refused from a web page: keep it on a server, as in
[A preview page](#a-preview-page).

```
GET    /api/types
GET    /api/types/:type/entries                 50 at a time, ?limit= up to 200, then ?cursor=<next>
POST   /api/types/:type/entries                 { "data": { … } }
GET    /api/types/:type/entries/:id
PATCH  /api/types/:type/entries/:id             { "version": 3, "data": { only what changes } }
DELETE /api/types/:type/entries/:id?version=3
```

A deleted entry isn't in the API any more. For 30 days it can be brought back in the admin.

An entry is `{ "id", "type", "version", "createdAt", "updatedAt", "data" }`. Send back the version you read when you change or delete
one. If somebody saved in between, that's a 409 and nothing is lost: read the entry again, and if you still want the change,
send it with the version you just got.

Sending what's already there changes nothing: `version` and `updatedAt` stay as they were. So a script can send everything again
every night, and only what's different counts as saved.

In `data` is every field the type has now, `null` when there's nothing in it. A field somebody removed from the type isn't
`null`, it's not there at all. If empty means something in your app, like "nobody has it", check that the field is there first.

The API lists entries newest **created** first and the admin newest **saved** first, so that an edit can't make a script
that is paging skip an entry.

**Only some of them.** Put `data.` and the field's key in the address, and you get the entries that have exactly that:

```
GET /api/types/recipe/entries?data.course=soup&data.cook=5f0c…
```

- With several, an entry has to fit all of them.
- Works on every kind of field but long and formatted text. A choice goes by its key, a reference by the other entry's id, a yes or no is
  `true` or `false`.
- Upper and lower case count: `soup` doesn't find `Soup`.
- A number or a date also has `.from` and `.to`, both ends included. For a date and time each takes a minute,
  `2026-12-24T19:00`, or a day, which is all of it: `.to=2026-12-24` has that evening in it.
- A field that isn't there or a value that can't be right is refused, so a typo can't hand you everything. A choice that was
  removed, or an entry that was deleted, is an empty list.

**In an order.** `sort=data.day` is smallest or earliest first, `sort=-data.day` the other way round, for a number or a date.
Entries with nothing in that field come last, and the same value goes newest created first, both ways. So what's on from
today, the next five, is:

```
GET /api/types/event/entries?data.day.from=2026-12-22&sort=data.day&limit=5
```

**A date and time** is `2026-12-24T19:00`, and there's no time zone in it: it's what the clock says where the thing happens,
and everybody reads the same. Send it like that too, without seconds. Don't give it to `new Date()` as it is. That reads it as
the time where your script runs, so a server in another country shows another hour. In JavaScript, call it UTC on the way in and
on the way out. An empty one is `null`, so look first:

```js
data.starts && new Date(`${data.starts}Z`).toLocaleString('en-GB', { timeZone: 'UTC', dateStyle: 'medium', timeStyle: 'short' });
// 24 Dec 2026, 19:00
```

For what's still to come, ask from the time it is there:

```js
const now = new Date().toLocaleString('sv', { timeZone: 'Asia/Seoul' }).slice(0, 16).replace(' ', 'T');
const address = `/api/types/event/entries?data.starts.from=${now}&sort=data.starts`;
```

For the next page, send the same address again with the cursor. Don't sort when you want every entry there is: one whose day
changes while you're paging can move past you.

**Formatted text**, with headings, bold, links and lists, is in the entry twice. `html` is what a page shows. It's there only on types
that have such a field, and holds only those fields:

```
"data": { "title": "The pier", "body": "The pier is **new**.\n\n- one\n- two" },
"html": { "body": "<p>The pier is <strong>new</strong>.</p><ul><li>one</li><li>two</li></ul>" }
```

Put `html.body` in your page as it is. Whatever somebody typed, there are no scripts or styles in it, only `p`, `h2`, `h3`,
`strong`, `em`, `a`, `ul`, `ol`, `li`, `blockquote` and `br`, and links to `http`, `https` and `mailto`. An empty one is `null` in both.

To change it, send the text in `data`. It looks like Markdown, but it isn't, so don't put it through a Markdown library:

- `**bold**`, `*italic*`, `[words](https://example.com)`
- at the start of a line, `## ` is a heading, `### ` a smaller one, `- ` or `1. ` an item in a list, `> ` a quote
- an empty line starts a new paragraph, a single line break stays one
- a real `*`, `[`, `]` or `\` has a `\` in front, and so does a real `#`, `>`, `|`, `-` or `1.` at the start of a line: `5 \* 3`, `1986\. A good year`
- a line can't start with `* `, or it would look like a list. If you turn HTML into this, move a space at the start of an `<em>` in front of it

What can't be read is refused, with the line. Empty lines and spaces that do nothing are tidied, so `data` may come back spelled a
little differently from what you sent.

A refusal is `{ "error": { "message", "fields": [{ "key", "message" }] } }`. The two kinds of 409 have an `error.code` as
well, because a script should do different things about them:

- `stale`: somebody saved in between. Read the entry again.
- `pointed_at`: something points at the entry you're deleting. Trying again won't help until that's changed.

Anything after the `?` that a request doesn't take is refused, so a `?dry_run=true` can't save for real by being ignored.
The same goes for a body on a delete: send none.

A **reference** field holds the id of one entry of another type, the one `GET /api/types` gives as its `target`. An entry
that something points at, published or not, can't be deleted: that's a 409, and the message names what points at it. In the admin, pick
**Reference** as the field's kind, then the other type under **Points at**; in a [type file](#the-same-type-on-another-sallimmang)
it's `"kind": "reference"` and `"target": "person"`, the other type's key. On the entry form the field is a dropdown of
those entries by name. When there are more than 200 of them, it's a box instead: type words from the name and press
**Find**.

To take what points at an entry and give it to another of its type, open the entry in the admin and follow **Move them to
another** (the same link is where a delete is refused). You pick the other one, look at what it will change, and press. It
says how many will move before anything does. Each one keeps what it was in its earlier saves, and there's no button to move
them back. Apps get the new one as soon as you press, and what's waiting stays waiting.

A **picture** field reads as an object, or `null` when there's none:

```
{ "url": "/pictures/Vq3…", "description": "A blue bowl of dal", "width": 1500, "height": 2000 }
```

The `url` starts at `/pictures/`, so put the address of your sallimmang in front of it:
`<img src="https://recipes.example.com/pictures/Vq3…">`. The one your script uses to reach it may be no use in somebody
else's browser, `http://127.0.0.1:3000` for one. No token is needed for it, so anyone who has it can see the picture. It
works only while the picture is on an entry. It stops when the picture is replaced or removed, its field removed, or the
entry deleted, and works again if that's brought back. A new picture gets a new address.

A script can't upload a picture yet. Send the object back as you got it, or leave the field out, to keep it. You can
change its `description`, or send `null` to take the picture off.

**What won't change.** We only add to the API. There's no `/v2` coming: a path, a name or what a request does isn't
renamed, taken away or given another meaning.

- **Expect more than you see today:** new properties, new kinds of field, new choices, new codes. Have your script skip
  what it doesn't know.
- **The words of a refusal do change.** They're for a person to read. In a script, go by the status and `error.code`.
- **`next` is for the pages you're reading now.** Don't keep it for another day.
- **We may close a hole.** If something we accept turns out to be unsafe, we'll start refusing it.
- **This is our side only.** Your types are yours: remove a field in the admin, or tick Required, and a script can break
  that same minute.

### From a web page

A page on any site can read the API with `fetch`, the same way as in step 8, with a **read** token.

- **A token in a page is public.** Anybody who opens the page can copy it and read everything it opens, not just what the
  page shows. Tick only the types you'd put on the page whole. To close it again, delete the token.
- A read+write token is refused there. To change things from a page, send them through a server of your own that keeps
  the token, a dev server that passes `/api` on for instance. If that one gets refused too, have it leave out the
  `Origin` header.
- A page on `https` can't read a sallimmang on `http`, the browser blocks it. See [Put it on a server](#put-it-on-a-server).

### A preview page

To see on your own site what's saved and not published, the site needs a page that reads with a preview token. Here is one for
the recipe from the [Quickstart](#quickstart). It asks for a login before it shows anything, pictures included, because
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
${html?.method ?? `<p style="white-space: pre-wrap">${escape(data.method)}</p>`}`;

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
[Put it on a server](#put-it-on-a-server), give it a name of its own that points at the server, such as
`preview.example.com`, add this to `/etc/caddy/Caddyfile` and run `sudo systemctl reload caddy`:

```
preview.example.com {
    reverse_proxy 127.0.0.1:4000
}
```

Keep `preview.mjs` running the way you keep the rest of your site running. When somebody leaves who knew the password,
change it and start it again.

## Settings

Set these the same way as the password, before you start it.

| Setting | Without it | What it does |
| --- | --- | --- |
| `SALLIMMANG_PASSWORD` | doesn't start | The admin's password. |
| `PORT` | `3000` | The port it listens on. |
| `SALLIMMANG_HOST` | `127.0.0.1` | Who can reach it. As it is, only this machine. `0.0.0.0` is every machine that can reach yours. |
| `SALLIMMANG_DB` | `sallimmang.sqlite` in this folder | The file with everything in it. |
| `SALLIMMANG_COPY_TO` | no copies | A folder that's there already. Every night a copy of the file goes into it, see [Your data is one file](#your-data-is-one-file). |
| `SALLIMMANG_COPY_HOUR` | `3` | The hour for that, from 0 to 23, on this machine's clock. |

**On a server,** see [Put it on a server](#put-it-on-a-server).

## Put it on a server

So that other people can reach it, and it stays up when you're not there. You need:

- a server of its own running Ubuntu or Debian, and a login on it that can use `sudo`
- a domain name that already points at the server, such as `recipes.example.com`. A path under a site you have, like
  `https://example.com/recipes`, doesn't work
- ports 80 and 443 open to the internet. If the server's own firewall is on (`sudo ufw status` says so), open them with
  `sudo ufw allow 80,443/tcp`

Log in to the server and paste one block at a time. Look for errors before the next one.

**1. Get Node and Caddy.** Node runs sallimmang. Caddy stands in front of it and does https, certificate included.

```
sudo apt update
sudo apt install -y curl gpg nano openssl debian-keyring debian-archive-keyring apt-transport-https
curl -fsSL https://deb.nodesource.com/setup_24.x -o nodesource_setup.sh
sudo bash nodesource_setup.sh
sudo apt install -y nodejs
```

```
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | sudo gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' | sudo tee /etc/apt/sources.list.d/caddy-stable.list
sudo chmod o+r /usr/share/keyrings/caddy-stable-archive-keyring.gpg /etc/apt/sources.list.d/caddy-stable.list
sudo apt update
sudo apt install -y caddy
```

Those are [NodeSource's](https://github.com/nodesource/distributions) and [Caddy's](https://caddyserver.com/docs/install)
own packages, so `sudo apt upgrade` keeps both up to date.

**2. Get sallimmang** into `/opt/sallimmang`, with a user of its own to run it and a folder for the nightly copies.

```
curl -LO https://github.com/geumul/sallimmang/releases/latest/download/sallimmang.tar.gz
sudo useradd --system --user-group --no-create-home --shell /usr/sbin/nologin sallimmang
sudo install -d -o "$USER" /opt/sallimmang
sudo install -d -o sallimmang -g sallimmang -m 700 /var/backups/sallimmang
tar -xf sallimmang.tar.gz -C /opt/sallimmang --strip-components=1
(cd /opt/sallimmang && npm install --omit=dev)
```

**3. Make the admin password.** This writes a random one to a file only `root` can read, and shows it. Keep it
somewhere safe.

```
sudo sh -c 'umask 077; echo "SALLIMMANG_PASSWORD=$(openssl rand -base64 18)" > /etc/sallimmang.env'
sudo cat /etc/sallimmang.env
```

**4. Keep it running.** This starts it now and after every reboot, and again 5 seconds after it stops by itself.

```
sudo tee /etc/systemd/system/sallimmang.service > /dev/null <<'END'
[Unit]
Description=sallimmang
After=network.target

[Service]
User=sallimmang
WorkingDirectory=/opt/sallimmang
ExecStart=/usr/bin/node src/main.ts
EnvironmentFile=/etc/sallimmang.env
Environment=SALLIMMANG_DB=/var/lib/sallimmang/sallimmang.sqlite
Environment=SALLIMMANG_COPY_TO=/var/backups/sallimmang
StateDirectory=sallimmang
StateDirectoryMode=0700
Restart=always
RestartSec=5

[Install]
WantedBy=multi-user.target
END
sudo systemctl daemon-reload
sudo systemctl enable --now sallimmang
```

**5. Open it to the world.** First type this line, with your own domain name in place of `recipes.example.com`, and
press Enter:

```
DOMAIN=recipes.example.com
```

Then paste this, as it is:

```
sudo tee /etc/caddy/Caddyfile > /dev/null <<END
${DOMAIN:?type the DOMAIN= line first} {
    encode zstd gzip
    reverse_proxy 127.0.0.1:3000
}
END
sudo mkdir -p /etc/systemd/system/caddy.service.d
printf '[Service]\nRestart=always\nRestartSec=5\n' | sudo tee /etc/systemd/system/caddy.service.d/restart.conf
sudo systemctl daemon-reload
sudo systemctl reload caddy
```

The lines after `END` bring Caddy back if it stops by itself too, which its package doesn't do.

Now open `https://recipes.example.com/admin`, with your domain in it, from your own computer. Log in with the password
from step 3. The first time can take a
minute while Caddy gets the certificate. If the page doesn't come, the reason is in the last lines of one of these:

```
sudo journalctl -u caddy -n 30
sudo journalctl -u sallimmang -n 30
```

Your editors don't need that password. Add each of them [under **People**](#a-login-for-everybody), from that address, and
send them the link you get.

### Change the password or a setting

```
sudo nano /etc/sallimmang.env
```

The password is what comes after `SALLIMMANG_PASSWORD=`. Letters, numbers and dashes are safe in it. Other
[settings](#settings) go in the same file, one per line. Save, then:

```
sudo systemctl restart sallimmang
```

If you're changing the password because somebody left who knew it, take them out [under **People**](#a-login-for-everybody)
too, and look at what was made with the server password under **Tokens**. A token they copied still works until you delete it.

### The copies on a server

A copy goes into `/var/backups/sallimmang` when it first starts and every night after, the last seven, at 3 by the
server's clock. **They're on the same disk as your data,** so take one somewhere else now and then:

```
sudo ls /var/backups/sallimmang
sudo install -o "$USER" -m 600 /var/backups/sallimmang/sallimmang-2026-12-24-0300.sqlite .
```

with a name from the list. Then fetch it from your own computer:
`scp you@recipes.example.com:sallimmang-2026-12-24-0300.sqlite .`

To put a copy back, or to bring the file you already have on your own computer (make it with `npm run copy` there, and
send it over with `scp`), call it `back.sqlite` and run this where it is:

```
sudo systemctl stop sallimmang
sudo rm -f /var/lib/sallimmang/sallimmang.sqlite-journal
sudo install -o sallimmang -g sallimmang -m 600 back.sqlite /var/lib/sallimmang/sallimmang.sqlite
sudo systemctl start sallimmang
```

Then look under **People** and **Tokens** before you do anything else:
[what a copy brings back](#your-data-is-one-file).

### Update it on a server

**To hear there's a new one,** sign in to GitHub and press **Watch**, **Custom**, **Releases** on [sallimmang's page](https://github.com/geumul/sallimmang).
Without an account, give a feed reader `https://github.com/geumul/sallimmang/releases.atom`. sallimmang doesn't check by itself.

Read [CHANGES.md](CHANGES.md) first. This stops it, makes a copy, puts the newest release over the old one and starts
it again:

```
curl -LO https://github.com/geumul/sallimmang/releases/latest/download/sallimmang.tar.gz
sudo systemctl stop sallimmang
sudo -u sallimmang SALLIMMANG_DB=/var/lib/sallimmang/sallimmang.sqlite node /opt/sallimmang/src/copy.ts /var/backups/sallimmang
tar -xf sallimmang.tar.gz -C /opt/sallimmang --strip-components=1
(cd /opt/sallimmang && npm install --omit=dev)
sudo systemctl start sallimmang
```

The copy it made is called `sallimmang-copy-…` and is never thrown away for you. If CHANGES.md says your file gets a
new layout, that copy is your way back.

### Another proxy

nginx or anything else does too. It has to do https, send everything on to `http://127.0.0.1:3000` with the `Host` it
got, and let 62 MB through for pictures (nginx stops at 1 MB unless you set `client_max_body_size`).

## A login for everybody

The password you start sallimmang with, the server password, opens everything. Keep it for whoever runs the server, and
under **People** add everybody else. You get a link to send them: it works once, for 7 days, and they choose their own password
with it. Earlier saves then say who it was.

- **An editor** adds, changes and deletes entries. What they delete can be brought back for 30 days, and they can't delete
  anything for good.
- **An owner** also does types, tokens, people and deleting for good.

There's no mail in sallimmang. Somebody who forgot their password asks an owner for a new link. Once they've used it, links
they made themselves that nobody has used stop working.

**When somebody leaves,** open their page under **People** and choose **Take out**. They're out on their next click. The page
lists the tokens they made, and everybody whose password they may know because of a link they made. Nothing happens to those
unless you tick them. If one of them should stay, tick them too and let them back in from their page: they choose a new password,
and nobody gets in with the old one meanwhile. If they knew the server password, change that too.

**What did they do?** The same page, and their page under **People**, lists everything they saved in the last 30 days, newest
first, also what somebody else has saved since or deleted. Before you take them out it says what they saved last that isn't
published yet. Open each entry's **Earlier saves** to put back what it was.

## Bring in a spreadsheet

Make the type first, with a field for each column you want. Then open its entries, choose **Paste from a
spreadsheet**, and paste the cells with the row of field names on top. You see what will be added before anything is
saved, and it's all of the rows or none. It only adds: it doesn't update what's there.

Pictures can't be pasted: leave a picture field's column empty, or out, and add each picture on its entry.

A cell with several lines may arrive as one long line. LibreOffice copies it that way; Excel hasn't been tried.

To take a type's entries out, use **Download all as CSV** at the top of its entries. The file has the same row of field names on top, so it can be opened in a spreadsheet and pasted back here.
A picture is in it as its address, to open in a browser: the picture itself and the words about it aren't, and the address
only works while this sallimmang runs. No login is needed for it, so whoever you give the file to can see the pictures.
Empty that column before you paste.
Text a spreadsheet would change (a formula, or digits and marks such as `01012345678` or `3/4`) has one `'` in front in
the file, and paste takes it off again. A phone number with dashes, such as `010-1234-5678`, is left as it is. Words such
as `Jan 5` and `true` a spreadsheet still changes. Excel hasn't been tried with the file either.

## Find an entry

The first page of the admin has a box that looks in every type at once, by words that are in an entry. A type with more
than 20 entries has a box on its list too. What has the words in its title comes first, then the rest. There you can also narrow the list, if the type has something to narrow by:
to everything by one writer, say, to one choice, or from one day to another.

## Get a deleted entry back

A deleted entry is kept for 30 days, whether a person or a script deleted it. At the end of its type's list of entries,
choose **Deleted entries**, open it, and press **Bring back**. If the type has changed since and the entry doesn't
fit any more, you get its form with what to put right. **Delete for good** takes it out at once.

## Go back to an earlier save

When a person or a script saves over an entry, what was there is kept. On the entry's page choose **Earlier saves**, open
one to see what has changed since, and press **Put these values back**. That's a save like any other, so you can go back
from it too.

The last 20 are kept, however old they are, and for 30 days what was there at the start of each day (days are UTC), so a
script saving in a loop doesn't push out what was there before it. It's one entry at a time: there is no button to undo
everything a script did.

## The same type on another sallimmang

For a staging and a prod, or to hand a type to somebody. On a type's page choose **Save this type to a file**, or on the
first page **Save all types to a file**. On the other sallimmang choose **Load types from a file** and pick it. You're told
what it changes there before it does anything.

- Only types are in the file. Entries and tokens stay where they are.
- Types and fields are matched by their keys. If the type is there already it becomes what the file says, so a field that
  isn't in the file is removed. Its values are kept, until you choose **Remove its values** on that type's page.
- If the entries over there don't fit, you're told which ones and nothing is loaded.
- A type with a reference needs the type it points at, in the same file or already there. **Save all types** has both.

The file is plain JSON, so it can live in git next to the app that uses it.

## Your data is one file

Everything is in `sallimmang.sqlite`: types, entries, pictures, tokens, earlier saves, and the entries deleted in the last
30 days. A phone photo takes a few hundred KB of it, and of every copy.

**A copy every night:** make a folder, put its name in `SALLIMMANG_COPY_TO` and start sallimmang. It keeps the last seven, called
`sallimmang-2026-12-24-0300.sqlite` and so on, and everybody can keep working while it makes one. The bottom of every admin page says
when the last one was made, and if one fails or gets stuck, every page says so.

- Make the folder on another disk, and name that folder, not the disk itself: `/mnt/backup/sallimmang`, not `/mnt/backup`. If the
  disk isn't there, the folder isn't either, and the admin tells you. A copy next to the file dies with it. It needs room for nine times the file, and one more next to the file while it copies.
- Give each sallimmang a folder of its own, or they throw away each other's copies.
- Something you delete for good is still in the copies made before that, for up to 7 days.
- Before a new version changes the layout of your file, it puts a copy there too.

**A copy right now,** to move it or give it to somebody: open a terminal in the `sallimmang` folder and type:

```
npm run copy
```

The last line says where the copy is. Start another sallimmang on it and everything's there. To put it somewhere else, on another
disk say, name that folder: `npm run copy /media/usb`. If you start sallimmang with `SALLIMMANG_DB`, set that here too. If PowerShell
says running scripts is disabled, it's `npm.cmd` again.

sallimmang can keep running while you do this. With a big file and saves coming in all the time it may not get through, and then
it tells you to stop sallimmang first. The one every night does get through. While it's copying it needs room for one more, next to
your file.

**Don't copy `sallimmang.sqlite` by hand while sallimmang runs,** or when there's a `sallimmang.sqlite-journal` next to it. That
copy can be broken, and you'd find out the day you need it. `npm run copy` is fine with either.

Giving the copy to somebody else? **Deleted entries are in it for 30 days.** To leave one out, open it under Deleted
entries and choose **Delete for good** before you copy.

**What was saved over is in it too,** and the last 20 saves of an entry don't run out. A phone number you replaced is
still there: open the entry, then **Earlier saves**, and choose **Delete earlier saves**. What was in a field you removed
from a type stays until you choose **Remove its values** on that type's page.

After any of these, give them what `npm run copy` makes and not `sallimmang.sqlite` itself: a little of what you deleted can stay
behind in there, and the copy leaves it out.

**People's passwords are in it too,** scrambled so nobody can read them, but somebody with the file can keep guessing at a
short one. So a copy is for people you'd trust with that.

**After you put a copy back, look under People and Tokens.** Both are as they were that day, so:

- Somebody you took out since is in again, with their old password. Take them out again.
- Somebody who chose a new password since has the old one back. If they changed it because somebody else knew it, take
  them out and let them back in.
- A token you deleted since works again. Delete it again.
- A person or a token you added since is gone. Add them again, and give whatever used the token a new one.

Copies sallimmang made have no links and no logins in them, and everybody logs in again. A file you copied yourself,
with sallimmang stopped, still has both.

**To hear there's a new one,** sign in to GitHub and press **Watch**, **Custom**, **Releases** on [sallimmang's page](https://github.com/geumul/sallimmang).
Without an account, give a feed reader `https://github.com/geumul/sallimmang/releases.atom`. sallimmang doesn't check by itself.

**To update sallimmang** (on a server set up as above, do [this](#update-it-on-a-server) instead):

1. Read [CHANGES.md](CHANGES.md): what's different, and if your file gets a new layout. The number of yours is at the
   bottom of every admin page, and the first line it prints.
2. Stop it and copy the file. Once a newer version has changed the layout, an older one won't open it, so that copy is
   your way back.
3. Go to the folder that has the `sallimmang` folder in it (`cd ..` if you're inside) and do step 2 of the quickstart
   again. It writes over the program and leaves your `sallimmang.sqlite` alone.
4. Start it like you always do. If it comes up with nothing in it, step 3 ran in the wrong folder, and your data is
   still where it was. Stop it and do step 3 again, from the folder that holds the `sallimmang` you used before.

To put a copy back, stop it, delete that `-journal` file if there is one, then replace `sallimmang.sqlite` with the copy, under that name. An old journal
left next to a copy scrambles it, and nothing warns you.

Built by [geumul](https://github.com/geumul/byeori).

## License

[MIT](LICENSE).

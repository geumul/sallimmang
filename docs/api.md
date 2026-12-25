# API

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
[A preview page](preview.md).

```
GET    /api/types
GET    /api/types/:type/entries                 50 at a time, ?limit= up to 200, then ?cursor=<next>
POST   /api/types/:type/entries                 { "data": { … } }
GET    /api/types/:type/entries/:id
PATCH  /api/types/:type/entries/:id             { "version": 3, "data": { only what changes } }
DELETE /api/types/:type/entries/:id?version=3
POST   /api/types/:type/fields/:field/pictures  the file itself
```

A deleted entry isn't in the API any more. For 30 days it can be brought back in the admin. If its type lets people save without
publishing, it's back as an unpublished one (below) until somebody publishes it.

An entry saved and never published isn't in it yet: it's in no list, and by id it's a 404, with a read and write token too.
So a script that changes everything pointing at something, to split a section in two say, can't see or move these, and isn't
told they're there. Nor can it move unpublished ones (below). When it's done, narrow the list in the admin to the old one and
see what's left.

An **unpublished** entry, one taken off the site to be fixed, isn't in it either, until it's published again:

- A read token gets the same 404 as for a deleted one, and it isn't in any list. Its pictures' addresses stop answering.
- A read and write token is told: reading, changing or deleting it is a 409 with the code `unpublished`. It's still there,
  so don't add it again. (**No two the same** on a field you look entries up by makes sure you can't.)
- A reference that points at it reads as `null`, **also one that's Required**, and `?data.<key>=<its id>` finds nothing.
  Send that `null` back and the reference stays as it was. So you can't empty one while what it points at is unpublished.
- Unpublishing is nobody's save: `updatedAt` doesn't move, on it or on what points at it. A script that only fetches what's
  newer won't notice. When it's published again, what points at it gets a new `version`.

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

**Only some fields.** A list of headlines doesn't need the stories. Name the keys you want, on a list or on one entry:

```
GET /api/types/article/entries?fields=title,day&limit=20
```

`data` then holds those, and `html` only the formatted ones among them. `id`, `type`, `version` and the two times always
come. A field that's since been removed from the type is left out, so your site goes on. A name that never was a field is
refused. Filters and `sort` can use a field you didn't name, and `next` works the same: send `fields` again with it, or you
get every field from there on. A change still takes only the fields you send.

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
`strong`, `em`, `a`, `ul`, `ol`, `li`, `blockquote`, `br`, `figure`, `img` and `figcaption`, and links to `http`, `https` and
`mailto`. An empty one is `null` in both. Give your page `img { max-width: 100%; height: auto }`, or one photo pushes a phone
page sideways.

To change it, send the text in `data`. It looks like Markdown, but it isn't, so don't put it through a Markdown library:

- `**bold**`, `*italic*`, `[words](https://example.com)`
- at the start of a line, `## ` is a heading, `### ` a smaller one, `- ` or `1. ` an item in a list, `> ` a quote
- an empty line starts a new paragraph, a single line break stays one
- a real `*`, `[`, `]` or `\` has a `\` in front, and so does a real `#`, `>`, `|`, `-` or `1.` at the start of a line: `5 \* 3`, `1986\. A good year`
- a line can't start with `* `, or it would look like a list. If you turn HTML into this, move a space at the start of an `<em>` in front of it

**A picture** in the text is a line of its own, `![what's in it](picture:Vq3…) The caption.`, both plain words, and either
can be left out. `html` makes it `<figure>`, `<img>` and `<figcaption>`, with a whole address in `src`: the one your script
asked at, or [`SALLIMMANG_URL`](server.md#settings) if that's set, for a site that asks at one its visitors can't reach. To add
a new one, [upload it](#upload-a-picture) and use the `id` you get. One that's in
sallimmang already can be used again: send a line with its id, from another entry's text or the end of a picture field's `url`,
and this entry gets a copy of its own, under a new id. A token can take one only from a type it opens. A text has 200
pictures at most.

What can't be read is refused, with the line. Empty lines and spaces that do nothing are tidied, so `data` may come back spelled a
little differently from what you sent.

A refusal is `{ "error": { "message", "fields": [{ "key", "message" }] } }`. A 409 has an `error.code` as well, because a
script should do different things about each:

- `stale`: somebody saved in between. Read the entry again.
- `pointed_at`: something points at the entry you're deleting. Trying again won't help until that's changed.
- `unpublished`: the entry is taken off the site. Leave it alone until it's published.

A 429 has one too, `busy`: wait a second and send it again.

Anything after the `?` that a request doesn't take is refused, so a `?dry_run=true` can't save for real by being ignored.
The same goes for a body on a delete: send none.

A **reference** field holds the id of one entry of another type, the one `GET /api/types` gives as its `target`. An entry
that something points at, published or not, can't be deleted: that's a 409, and the message names what points at it. In the admin, pick
**Reference** as the field's kind, then the other type under **Points at**; in a [type file](using.md#the-same-type-on-another-sallimmang)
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

Send the object back as you got it, or leave the field out, to keep it. You can change its `description`, or send `null` to take
the picture off. For another picture, upload that first.

### Upload a picture

First the file, to the field it's for, a picture field or one with formatted text:

```
curl -H "Authorization: Bearer $TOKEN" --data-binary @dal.jpg \
  http://127.0.0.1:3000/api/types/recipe/fields/photo/pictures
```

```
{ "id": "Vq3…", "url": "/pictures/Vq3…", "width": 1500, "height": 2000 }
```

Then the entry that has it. In a picture field that's `"photo": { "url": "/pictures/Vq3…", "description": "A blue bowl of dal" }`, in
formatted text a line `![A blue bowl of dal](picture:Vq3…)`.

- The body is the file itself, not a form: a JPEG, PNG or WebP of 25 MB and 50 megapixels at most. What's kept is at most 2000
  pixels on its longest side, without where it was taken.
- Not saved in an entry within a day, it's gone. Until then it takes room in your file, so upload the pictures of one entry, save
  that entry, and go on to the next, not all the pictures first.
- Send one at a time and wait for the answer. With two on their way already, the next gets a 429 with `busy`. Somebody who adds a
  picture in the admin goes first.
- A picture in a picture field is for one entry. To use it on another, upload it again.

### Bring in HTML

Formatted text is sent with our own marks, and an old system hands its articles over as HTML. This turns one into the
other. It saves nothing: put `text` in your entry yourself.

```
curl -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{"html": "<p>Low <a href=\"/tide\">tide</a></p><img src=\"quay.jpg\">", "site": "https://old.example.com/2024/05/quay"}' \
  http://127.0.0.1:3000/api/html
```

```
{ "text": "Low [tide](https://old.example.com/tide)", "lost": [{ "kind": "picture", "count": 1 }],
  "pictures": [{ "url": "https://old.example.com/2024/05/quay.jpg", "description": "", "caption": "" }] }
```

`site` is where the article was, so that a link like `/tide` goes there. Leave it out if there was no such place. `text` is `null` when
nothing's left. The words are what you'd get by copying the article from a browser and pasting it in the admin.

A database often has no `<p>` in it, only a blank line between two paragraphs. WordPress's does (`post_content`), and it puts the tags in
when it shows the page. Send `"newlines": true` for those: a blank line starts a paragraph then, and a newline is a line break. Without
it they're spaces, as in a browser. What's in square brackets there, like `[caption]`, comes through as words, so take that out first.

**To bring its pictures too,** ask twice. `pictures` says where each one in the HTML is, the biggest there is of it, once if it's in there
more often. Get the file from its `url`, [upload it](#upload-a-picture), and send the same HTML again with the `id` you got:

```
{ "html": "…", "site": "…", "pictures": { "https://old.example.com/2024/05/quay.jpg": "Vq3…" } }
```

Each one that's in there is in `text` now, where it was in the article, with its `description` (the `alt` in the HTML) and its `caption`.
One that was in a list, a quote, a heading or a table comes right after it. Leave out those you couldn't get: they stay counted in `lost`.
`pictures` is the same both times. Use the `url` exactly as it came. Without `site`, one that isn't a whole address comes as it is in the
HTML. A caption is plain words, so bold and links in it are gone. A text holds 200 pictures at most, and what's over that is left out.

`lost` is what the text can't hold, each kind once, and empty when everything came across. Run it over all of your articles and add these
up before you save any, and you know what to look at.

| `kind` | what `count` counts |
| --- | --- |
| `blank_line` | blank lines between words that were read as a space. You most likely want `"newlines": true` |
| `picture` | pictures left out: you sent no `id` for them, or they have no address |
| `caption` | captions that are an ordinary paragraph now, because their picture or video was left out, or they were for more than one |
| `picture_link` | pictures that were a link and came without it. One to the picture itself isn't counted |
| `caption_link` | links in a caption. The words are there |
| `embed` | videos, sound, and other pages shown in this one, left out |
| `table` | tables that came in as plain lines, `|` between the cells |
| `nested_list` | lists inside a list that became part of it |
| `underline` | underlined places, there without the line |
| `crossed_out` | words that were crossed out and are ordinary words now, so check them |
| `superscript` | raised or lowered bits with a number that has no raised digits, like `2.5`, and are ordinary text now, so check them. `10<sup>5</sup>` isn't one: it comes across as `10⁵` |
| `link_local` | links that go nowhere outside the old page or system. The words are there |
| `comment` | comments from Word, left out |
| `deleted_word` | words that somebody had deleted with changes tracked, left out |

It takes 1 MB at a time and any token that can write.

**What won't change.** We only add to the API. There's no `/v2` coming: a path, a name or what a request does isn't
renamed, taken away or given another meaning.

- **Expect more than you see today:** new properties, new kinds of field, new kinds of `lost`, new choices, new codes. Have your script skip
  what it doesn't know.
- **The words of a refusal do change.** They're for a person to read. In a script, go by the status and `error.code`.
- **`next` is for the pages you're reading now.** Don't keep it for another day.
- **We may close a hole.** If something we accept turns out to be unsafe, we'll start refusing it.
- **This is our side only.** Your types are yours: remove a field in the admin, or tick Required, and a script can break
  that same minute.

## From a web page

A page on any site can read the API with `fetch`, the same way as in step 8 of the [Quickstart](../README.md#quickstart), with a **read** token.

- **A token in a page is public.** Anybody who opens the page can copy it and read everything it opens, not just what the
  page shows. Tick only the types you'd put on the page whole. To close it again, delete the token.
- A read+write token is refused there. To change things from a page, send them through a server of your own that keeps
  the token, a dev server that passes `/api` on for instance. If that one gets refused too, have it leave out the
  `Origin` header.
- A page on `https` can't read a sallimmang on `http`, the browser blocks it. See [Put it on a server](server.md).

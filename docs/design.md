# How the admin looks

It's for somebody who doesn't code, adding one thing after another. Calm, and ours: a warm ground, white sheets on it,
one deep water colour for what you can press, and the same water across the top of every page with a net's edge under
it. Light and dark follow the computer.

The styles are one constant, `CSS` in `src/admin-pages.ts`. Use what's there before adding to it. No framework, nothing
fetched from elsewhere, and the computer's own fonts: its serif for headings and the names of things. Every page works without JavaScript. Three things have a script on top (`src/box.ts`,
`src/calendar.ts`, `src/names.ts`): the box formatted text is written in, the calendar under a date, and typing a name where there
are many to pick from.

- **Colours** are the named ones on `:root`, set twice: light and dark. A rule that writes its own colour is wrong in
  one of them.
- **The mark** is a keepnet with one fish in it (`src/admin-icons.ts`): in the header beside the name, and without its
  mesh in the browser's tab.
- **Icons** are few, drawn in `src/admin-icons.ts`, and always beside their words, never instead of them.
- **Two places.** **Writing** is everybody's first page: a New button for each kind, then the box that looks in everything.
  **Setup** is the owners': types, loading and saving them, people and tokens. A new admin page belongs to one of them, and the
  header marks which (`inSetup`).
- **Where you are** is underlined and bold in the header, and said with `aria-current`.
- **Buttons** are outlined unless marked `class="main"`, which fills them. `main` is for the one button that carries the
  page's task on: save, make, load, log in, send again. Deleting, removing, logging out and anything that
  saves nothing stay outlined. At most one filled button in a form. A link that starts the page's main task
  (**Add an entry**) is `class="button main"`, inside `class="actions"`.
- **A list of things** is `class="rows"`: the name in `<b>`, what else there is to say under it. Where a row opens
  something, the name is inside the link, the whole row is that link's to click and it lights up under the pointer; a second
  link (**Change**) sits above it. A row that opens nothing (a token) has its button at the bottom and doesn't light up.
- **Boxes** (text, password, file, dropdown, long text) fill the column and are at least 44px tall. Buttons too. The
  column is 40rem at most. A refused box is outlined in the refusal's colour.
- **A saved field** on the type form is folded to one line (`.field`): its name, its kind, and whether it's required,
  removed or about to be. A refusal about it opens it; one that points at no box opens them all. New fields aren't folded.
- **A red border** (`role="alert"`) is a refusal. **A green one** (`role="status"`) says something happened. A red one
  with no role (`.missed`) is something that didn't happen, or won't, with nobody there, like an entry that couldn't go out at
  its time.
- **What a person fills in or reads through** sits on a sheet (`class="sheet"`). In a form there, the label is bold, how
  to write something is muted, and what's wrong with a box is under it in the refusal's colour.
- **Finding an entry** is one box over the list (`class="find"`), there once the entries take more than one page. What it
  came to is a line under it that takes the keyboard, without a ring.
- **Looking in every type** is the same box on **Writing**, never in the header. It shows a few of each type, and the rest is in that
  type's own list (`admin-everything.ts`).
- **Narrowing a list** (`admin-narrow.ts`) is one form with that box and one `Find`. What it can be narrowed by is in a closed fold under
  the box. What's on is under the line, each a link that takes it off (`class="on"`), and all of it is in the address.
- **Words** are for somebody who doesn't code. What only a program needs (a key) goes in a closed `<details>` whose
  summary shows the value, open when a refusal is about it (`keyBox`).
- **Check a change** at 375px wide, in light and dark, and with the keyboard alone.

## Done so far

Every page under `/admin` has had its pass. The two apps have their own looks.

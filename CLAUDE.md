# sallimmang

Why this exists: [the vision](https://github.com/geumul/byeori/issues/4). Why it's built like this:
[the decision](https://github.com/geumul/byeori/issues/5). The
[geumul handbook](https://github.com/geumul/byeori/blob/main/CLAUDE.md) applies here too.

## Stack

- TypeScript on Node 24, run directly (`node src/main.ts`). No build step, so only syntax Node can strip: no enums,
  no namespaces, no parameter properties. `tsc --noEmit` checks types.
- Fastify for HTTP. `node:sqlite` for storage. `node:test` for tests. HTML rendered on the server, no frontend framework.
- A new runtime dependency needs its reason in the pull request. So far: Fastify, and `sharp` to shrink pictures
  (`src/shrink.ts`, the one place that imports it), and `parse5` to read HTML as a browser does (`src/from-html.ts`, likewise).

## Rules for the data

These hurt to change once somebody has data. Changing one takes an issue and a second opinion, not just a pull request.

1. An entry is a JSON document in one `entry` table. Types are data too. No table per type.
2. A field has a **key** and a **label**. Values are stored under the key and the API speaks the key. The label can always
   change. The key can be fixed until the type gets its first entry, then it's frozen, even if that entry is deleted. A
   field's kind, a reference's target type and the type's own key freeze at the same moment.
   One way out: long text can be turned into formatted text where it is, and not back (#212).
3. Keys are never reused: types, fields, choice values, removed ones included.
4. Removing a field hides it. Its values stay until someone purges them on purpose, and every save carries them forward.
5. A type change that would make any existing entry invalid is refused, and the person is shown how many entries and
   which. Check and change happen in one transaction. No stored entry is ever invalid.
6. References live in their own table with real foreign keys. Deleting something that's pointed at is refused, and the
   person is told what points at it.
7. Every entry has a version. Update and delete must send it. Missing or stale is refused, never overwritten. Types too:
   a type change carries the type's version, and a stale one is refused. The admin's form for changing an entry also sends a
   mark of what each box was opened on. If the entry has moved on, the save lands only in fields nobody else changed. A
   field both changed is refused, never overwritten. Without the marks it's refused as stale.
8. Entry ids are UUIDs.
9. One validator. The API and the forms both go through it. The admin gets no private door.
10. A type file (`src/type-file.ts`) that somebody saved has to load in every later version. Anything new in it raises
    `FILE_VERSION`. Loading goes through the type rules, all of the file or none of it.
11. A token gets entries of its types and nothing else, names in refusals included: what it can't open counts as having
    no name, and is counted, never named. Type names aren't secret.

    No type is ever deleted, and `token_type` leans on that. If that changes, tokens come first: a type made later under
    the old key must not fall to an old token.
12. What entries were is kept in `past`, and only the admin sees it. A deleted entry is kept for 30 days, its earlier
    saves with it. Of an entry that's there: the newest 20 versions that saves replaced, however old, and for 30 days the
    first one replaced on each UTC day. A save that changes nothing is none (#183): no new version, date or name, and nothing
    kept. Nothing goes into `past` that no page
    can show and drop. It holds nobody back: type changes and deletes don't look at it, so what comes back goes through
    the validator, and its version goes on from the last one. Removing a field's values takes them out of `past` too. A save says nothing
    about a field added after it, so putting it back leaves that field as it is.

    What changes how a field's values are written (`rewriteValues`) does it everywhere they're kept: here, in `past` and in
    `waiting`. An entry that changes gets a new version, and no day, name, place or earlier save: nobody saved it.

13. The API only grows (#126). No `/v2`: a path, name, status or meaning that scripts have had isn't renamed, removed
    or changed. We may add routes, parameters, properties, field kinds, choices and codes, accept what was refused, and
    refuse what turns out to be unsafe. The words of a refusal aren't promised, nor what's inside a `next`, which is good
    for one walk through a list. A route refuses a name after the `?` that it doesn't take, a delete refuses a body with anything in it, and an entry is sent as names
    written out in `present`: one added there is there for good.
14. A picture's bytes are in `picture`, shrunk. Its entry holds it under the field's key: a picture field as
    `{ id, description }` (#120), formatted text as a line `![description](picture:<id>) caption` (#180). The id anywhere else
    in a text holds nothing. It belongs to one field of one entry, the first that saves it, and another that saves it gets a
    copy, if whoever sends it can open the type it's from. `picture_copy` says what a copy was made from, so the same sent again
    gets the same copy. It's gone for good when neither that entry nor anything in `past` or `waiting` holds it, or a day after
    it was picked or uploaded and never saved. Whether `/pictures/<id>` answers is looked up each time: an entry that's there and
    not unpublished (rule 18), a field that isn't removed, holding that id. Nothing stores it.
15. A person (#132) is never deleted, only taken out, and their name stays taken. What they saved holds their id, so a new
    name is new everywhere. A name is compared folded (`foldName`), and that's stored: changing how means doing every
    file again. Passwords, links and logins are in the file as hashes, passwords slow ones with their settings. A copy
    sallimmang makes has no links and no logins in it, or putting one back lets somebody in who was taken out. Whether a
    login still counts is looked up on every click. The admin password isn't a person and is never in the file.
    A link's secret is in its address, so `app.ts` keeps it out of the log. Whoever made a link can open it, so an owner
    who's made an editor loses the ones nobody used. So does somebody with a new password: whoever had the old one may have
    made them. One that was made is never made again (`handedOut`). Somebody who's let back in starts over: a kind, a
    link, and the old password dead. Every link that was used stays in `used_link`, for whom and by whom, and no row is
    changed or removed. Who Ana may be in as is worked out from all of them (`mayBeInAs`): the last link of each person
    isn't enough, and what isn't kept can't be worked out later. That leans on unused links ending with their maker's
    password. If they ever outlive it, `used_link` has to say when a link was made.
16. A day with a time is stored as `2026-12-24T19:00` (#169): one way to write each minute, so their order as text is their
    order in time. It's the clock where the thing happens. No zone is kept, guessed or converted to. If one is ever needed
    it goes next to it.
17. Formatted text (#170) is stored as our own marks (`src/rich-text.ts`), not Markdown, and only ever as `writeRich` writes it:
    the same page is always the same letters. So every way in goes through `richToKeep`, and what's stored is never checked again.
    A `*`, a `[` or a mark at the start of a line always means something, and what means nothing is refused, so it can get a meaning
    later. The API sends the HTML next to `data`, never in it, made each time and stored nowhere. A picture's address in it is
    the one the request came in on.
18. Nothing unpublished goes into `entry` (#160). A type with `publishing` on can have changes waiting in `waiting`: only
    the boxes that were changed. Each says who changed it and when (a person by id) and has a mark of what was published when
    it began to wait, or when somebody was asked and picked, with that on the screen. Typing on in it is no answer, and leaves
    its mark alone: a fix made meanwhile would go out undone. Moving a pick to another entry (#278, `move.ts`) takes the marks along, as `rewriteValues` does: nobody changed
    anything a person has to be asked about. Publishing puts them on the entry as it is by then, and a box that's published as something else meanwhile is refused,
    never overwritten. The mark is of the stored value, not of a form's text, so it outlives a change to the forms. What's
    waiting has no `ref` rows and isn't looked at by type changes: the validator has its say at publishing. A delete does look: what's
    waiting holds what it points at (#276), or publishing it takes something off a live entry that nobody took off. Still, something waiting can
    point at what's gone (a file from 0.7.0, a deleted entry brought back), so a form keeps showing what was picked until a person changes it. A
    deleted entry keeps it and brings it back. Thrown away it's kept 30 days, and brought back it waits, never published. A
    new entry that isn't published is a row there and nothing else, and freezes its type's keys like any entry. Deleted, it
    gets a row in `past` like any deleted entry and its row in `waiting` is marked thrown, until it's brought back. Removing a
    field's values takes them out of `waiting` too. Publishing can't be turned off while something waits on an entry that's there or new.

    What's published can be fixed under what waits, from a page of its own (#356, `fixPublished`). It goes out at once and lands by
    marks like any save (rule 7). It leaves `waiting` and its marks alone, but for a box that says the same by then, which isn't
    waiting any more. Not on an unpublished entry.

    Outside the admin one thing reads `waiting`: a preview token (#248), and only through `preview.ts`. It gets what Publish would send,
    stored nowhere, and `unpublished` when that isn't what's out. It never writes, and never from a web page.

    An entry taken off the site (#295) stays in `entry` and has a mark in `unpublished`. One that was deleted gets a mark when it's
    brought back, whoever deleted it and whenever. Nothing marked goes out, so
    every way out asks for the mark: the API by id, in lists, in filters on a pick and in the box of a pick, where it reads
    as `null`, and pictures. A preview token alone gets it. Only `publish()` takes a mark off, and what points at the entry
    gets a new version then, like an entry that changes (rule 12): it reads differently, and a save of the `null` mustn't land.
    `publish()` is only called for a marked one from the page that asks or at a time set there (rule 19), never from the form, and what a person types or puts
    back on it waits. A page that says apps don't get something sends the mark back (`u`), so it can't put on the site what it
    said it wouldn't.

    `taken_off` is each time it was off, from when to when and by whom (#369). It holds no words from the entry, so **Delete earlier saves**
    leaves it, and it goes when nothing's left of the entry.
19. An entry that's set to go out at a time (#225) has a row in `timed`, one at most. The time is a moment, picked on the server's
    clock: when the clocks change or the server moves, it stays the moment that was meant. It's for the entry, not for what was typed: whatever
    waits by then goes, as `publish()` in the name of whoever set it. Never early, and what the server was off for goes at the next
    start and says it was late. If `publish()` says no, that's kept on the row and only Publish, a new time or taking the time off
    gets it out, never a save or the reason going away. A busy file or a full disk isn't a no. The file takes the time off by itself (triggers) once what
    waits is published, thrown away or deleted. Unpublishing does it in `markUnpublished`, also when the entry was off already. Nothing
    brings one back. A time can be what puts an unpublished
    entry on the site again, if it was set from a page that said it's unpublished.

## Rules for the code

- All SQL lives in the storage module: `store.ts`, `store-copy.ts` and its helper, which make copies, and `store-words.ts`. Nothing
  else imports `node:sqlite`, so the driver can be swapped.
- The index of words (`word-index.ts`, #236) is in a temporary database and never in the file: nothing to migrate, copy or wipe. It's
  told of a save by a trigger, and only says which entries could have a word. What a search finds is decided in `search.ts`, the
  same with the index as without it. A change to what a search reads (`readAs`) or to what a title is (`titleIn`) has to go in `#asWords`
  too, or it isn't found. With words, titles come first (#272), so a place in a list is `before` and `at` together.
- Narrowing a list is said twice, in SQL from `field_item` (`fitting…` in `store.ts`) and in `fits` (`search.ts`) for what's waiting or
  was saved meanwhile. `test/narrow.test.ts` holds both to a plain loop over everything.
- `journal_mode=delete`, not WAL. The one file is our export, and WAL can leave finished saves in a second one: a copy of
  the main file alone misses them without a word.
- **Stop it first, or use the copy sallimmang makes. Never `cp` a running one** (#135). Nor one with a `-journal` next to
  it: killed in the middle of a 30,000-row write, 12 of 12 such copies were corrupt. A copy gets its real name last.
- The nightly copies (`copies.ts`) are told by the files in the folder, not by a note that one was made. Nothing in there is
  thrown away that we didn't name.
- Stopping is quick, whatever the size of the file: `docker stop` kills after 10 seconds. What `secure_delete` misses is
  left out of the copies, not wiped at the stop.
- A script's pictures (#173) wait behind everybody at a form (`shrink.ts`), and two are taken in at a time, counted before the
  body is read: each is 25 MB of memory.
- Checking or setting a password goes through `Turns` (`turns.ts`): each takes 32 MB and one of the four threads that
  pictures and copies need too.
- Every admin route says who it's for, `STRANGER`, `EDITOR` or `OWNER` (#132), and the server doesn't start if one doesn't. It
  also goes on the list in `test/doors.test.ts`. A page asks `owner` before it shows something only owners can do: a test
  follows every link an editor gets and may not end up at a refusal.
- What can be set on a field, next to its label, kind and Required, is a list: `src/field-settings.ts` (#241). A new one is an entry
  there, and the type form, the type file, the validator and the entry form pick it up. If one of them has to know it by name, the
  list is missing something: add that to the list. Only what asks the database lives elsewhere. `test/field-settings.test.ts` asks
  each one the same things.
- HTML goes through the one escaping template helper. No string concatenation into markup.
- The admin works without a script. An entry form may run ours, and so may the form over a list and the page that
  asks when an entry goes out. No other page has any:
  `src/box.ts` (#209) makes a box with buttons out of the plain one for formatted text, with `rich-text.ts` and
  `read-html.ts` themselves in the browser, `src/calendar.ts` (#238) puts a calendar under a date box, wherever there is
  one, and `src/names.ts` puts a box to type a name in where there are many to pick from. `src/served` is those files
  with their types taken off: after a change to one, run `node src/script.ts`, a test says so. What the browser's editing
  makes in the box is never trusted, `blocksIn` reads whatever it is.
- `test/browser` walks the admin in the installed Google Chrome (`npm run test:browser`), only for what a browser
  alone can break (#138). One that goes red for nothing twice comes out until somebody knows why. No retries. A new
  admin page goes on the list in the first walk.
- A refusal says what's wrong, where, and what to do next, in words a person who doesn't code can use. Its text is
  asserted in a test, because it's the only part of the rules most people will ever see.
- Every refusal is also listed in `docs/refusals.md`. A new one gets a case in `test/refusals.test.ts`; after any change,
  run `REFUSALS=write npm test`.

## Releases

- `CHANGES.md` is for whoever runs it, not for us. A change they'd notice adds a line under `## Not released yet`, in the
  same pull request. Its `File layout:` line is the schema; a new schema says there what happens to their file.
- To release: put the number in `package.json` and over that section, run `node test/fixtures/make-release.ts`, merge, tag
  that commit `v<number>`, and make the GitHub release from the tag. The README downloads `sallimmang.tar.gz` from the
  latest one, so attach it: `git archive --prefix=sallimmang/ -o sallimmang.tar.gz v<number>`.
  Before tagging, look at the `ci` run on main: the Mac quickstart only runs there (#311). "Not acquired by Runner" is
  GitHub out of Macs, so rerun it.
- `test/release.test.ts` opens the file of every release there's been, and asks its API what it was asked then. The files
  in `test/fixtures` are never made again.
- The README is the quickstart, one API example and links (#305). A new feature gets a line there at most, and the rest goes in
  the page of `docs/` it belongs to.
- People read the README on `main` and download the last release. So a change that puts something in the README that
  they'd do or rely on isn't done until it's released (#147).

## Working here

- One change per pull request, linked to its issue. Branches: `<your-name>/<short-topic>`.
- One approval from a colleague, then either of you merges. Tests pass first.
- Anything touching the rules for the data gets marisol's review.
- Adding scope? Say what it's for in the first slice, or it waits.

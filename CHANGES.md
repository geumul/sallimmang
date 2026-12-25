# Changes

What's different in each version, for whoever runs it. If the file's layout changed, that's the first line: once the
new version has opened your file, an older one won't. So stop sallimmang and copy the file before you update.

## Not released yet

File layout: 17. It's changed to when the new version first opens your file: a table for when entries were off the site is added, and
nothing else changes. A copy is made first only if `SALLIMMANG_COPY_TO` is set, so otherwise make your own. 0.14.1 won't open it after.

- On a type that lets people save without publishing, an entry's **Earlier saves** says each time it was unpublished: from when to when, and
  who did it. It starts with this version. One that's unpublished now is in it, what was off and is back isn't.
- **A script can bring in articles that are HTML**: `POST /api/html` gives back the formatted text for one, and what the text can't
  hold, each kind with a count ([how](docs/api.md#bring-in-html)).
- Pasted into formatted text, a table inside a table no longer comes in more than once, and what a table is called comes with it.
  Videos and other embeds are counted apart from pictures. Two paragraphs in one cell no longer run into one word.
- A raised or lowered number that's pasted stays one: `10⁵`, `km²` and `H₂O` came in as `105`, `km2` and `H2O` before. One that can't be
  written that way, like a raised `2.5`, is said under the text, so you can check it. Search finds `km²` when you type `km2`.
- An entry that didn't go out at its time has **Take the time off** too, so one you've decided to hold stops being listed as
  not gone out.
- When two people changed one long text, the screen lists only what the other person changed that yours doesn't have, and where it is.
  Nothing else on it changes, and nothing is saved until somebody picks.

## 0.14.1

File layout: 16. Nothing changes from 0.14.0: the file opens as it did.

- While a picture goes up in formatted text, what's typed goes on into the text and isn't lost. The picture goes where the
  caret was when it was picked, or after that paragraph if you typed on, and pictures picked together go in in the order picked.
  Ctrl+Z takes one out. Save's "still being added" line is brought into view when Save is pressed.

## 0.14.0

File layout: 16. It's changed to when the new version first opens your file: a table for the times that entries are set to go out
is added, and nothing else changes. A copy is made first only if `SALLIMMANG_COPY_TO` is set, so otherwise make your own. 0.13.0
won't open it after.

- **Publish later**, next to **Publish**, asks for a day and a time, and the entry goes out then with nobody there. What's saved
  meanwhile goes with it, and **Publish** asks first. The time is on the clock of the machine sallimmang runs on, so look at that
  one first: a server is often on UTC ([how](docs/server.md#the-clock)). If it was off, the entry goes out when it starts. If it can't
  be published by then, it doesn't go, and its page says why.
- **A script can add pictures**, to a picture field and to formatted text: it uploads the file with its token, then saves the entry
  that has it ([how](docs/api.md#upload-a-picture)). People at a form don't wait for more than one of a script's.
- A mistake in what's published can be corrected while somebody's changes to the same entry wait: **fix what's published**, on
  the entry's page. Only the correction goes out, and the changes stay waiting ([how](docs/using.md)).
- Under a box with a change that isn't published, when what apps get has changed since that change was started, the entry now says
  who changed it and when. Before, you found out on pressing **Publish**.
- A type's list of entries says how many are unpublished, and **Show them** lists those, the longest unpublished first.
- On a new entry's page, going Back after saving, changing something and saving again made a second entry without a word. Now it
  says which entry the page already made and saves nothing. Pressing the button once more adds the second one.

## 0.13.0

File layout: 15. Nothing changes from 0.12.0: the file opens as it did.

- **Unpublish**, on a type that lets people save without publishing: apps stop getting an entry and its pictures at once, and it all
  stays in the admin to edit. Only **Publish** puts it back, and it asks first, naming whose unfinished
  changes would go with it ([how](docs/using.md)). A site that keeps its own copy of
  a page has to be looked at. What points at it reads as `null` meanwhile, also where it's Required, so check that your site
  can take that. A script gets the code `unpublished` ([the API's docs](docs/api.md)).
- On such a type, **Bring back** on a deleted entry no longer puts it on the site. It's unpublished until somebody presses
  **Publish**. And **Put these values back** on an unpublished entry waits for **Publish** too.
- In the admin, a picture in formatted text is a card in the box: its caption and what's in it are typed in the card, and
  **Remove picture** takes it out. **Add picture** in the box puts one in where the cursor is. It's sent when it's picked and
  held until Save; Save waits while it's still going up, and a picture held for 20 hours is sent again. A text has 200
  pictures at most, and a picture is 25 MB at most.
  A selection with a picture in it can't be cut, deleted or typed over. Typing over it with an input method, as for Korean,
  still replaces it, and Ctrl+Z brings it back.
- If somebody else throws away changes you saved without publishing, the entry says who did, with the way to get them back.
- If a script fixed what apps get in a box while a change waited there, typing on in that box and pressing **Publish** put the old
  text back without a word. Now Publish asks which one to keep.
- In formatted text, Ctrl+Z brings your words back after you've deleted them all, also if Backspace was pressed once too often.

## 0.12.0

File layout: 15. It's changed to when the new version first opens your file: a table for unpublished entries is added, and
nothing else changes. A copy is made first only if `SALLIMMANG_COPY_TO` is set, so otherwise make your own. 0.11.0 won't open it after.

- **`SALLIMMANG_URL`** says where your website's visitors reach sallimmang, for the addresses of pictures in formatted text.
  Set it if your site reads the API at another one, such as `http://127.0.0.1:3000`.
- Nothing in the admin unpublishes an entry yet. The new table, and `unpublished` in [the API's docs](docs/api.md), are ready
  for when there's a button.

## 0.11.0

File layout: 14. It's changed to when the new version first opens your file: an index on earlier saves and a table for
copied pictures are added, and nothing else changes. A copy is made first only if `SALLIMMANG_COPY_TO` is set, so otherwise
make your own. 0.10.0 won't open it after.

- A person's page under **People** lists what they saved in the last 30 days, also what has been saved over or deleted since.
  **Take out** first says what they saved last that isn't published.
- Formatted text can have pictures in it, so far only by a script, with one that's already here
  ([how](docs/api.md)). `html` in the API then has `<figure>` and `<img>`: give your pages `img { max-width: 100%; height: auto }`.
  Behind a proxy other than Caddy, have it send `X-Forwarded-Proto`, or the pictures' addresses start with `http://`.
  In the admin such a text opens in a plain box without buttons, with the picture as a line, `![…](picture:…)`.
- After **Save, don't publish** on a type with a preview page, **Preview what's saved** is right there under **Saved, not published.**
- The API can send only the fields a script names, on a list or one entry: `?fields=title,day`. A list of headlines no longer
  carries the stories.
- An entry form keeps the words typed in it, in this browser, for the person who typed them. They're gone once a save of the entry has
  gone through, on publish, when they're thrown away, after a week, and on **Log out** pressed on an entry's form. **Log out** on
  any other page leaves them in the browser, offered to nobody else. A save that didn't reach the server keeps them.
  Opening the form again offers them back: **Get them back** puts them in the form, still not saved, and changes only what was
  typed, so what someone else saved meanwhile stays; **Throw them away** drops them. It needs JavaScript on, as the box and the calendar do.

## 0.10.0

File layout: 12. It's changed to when the new version first opens your file: one column is added to the table of types and an index on
entries, and nothing else changes. A copy is made first only if `SALLIMMANG_COPY_TO` is set, so otherwise make your own. 0.9.0 won't open it after.

- A publishing type can have the address of its preview page (**Preview page address** on its Setup page, with `{id}` where
  the entry's id goes). Its entry form then has **Preview what's saved**, which opens that entry's page in a new tab.
- On an entry that other entries point at, **Move them to another** moves all of them to another of its type. You pick the other
  one, look at the count, then press. Each one keeps its earlier saves. A move stopped halfway can be pressed again to finish it.
  Only published entries can be picked.
- An entry form asks before it's left with something typed or picked on it: a reload, a closed tab or a link like **Writing**. Saving
  doesn't ask, and a form nobody typed in doesn't either. A form that's back after a refused save, or **Update the lists**, always asks. It needs JavaScript on, as the box and the calendar do.
- **Writing** lists **Not published yet**: the five newest changes that aren't published, of every kind, with who changed them and when. It's not there when nothing is waiting. Each kind shows how many entries it has.
- **Writing** lists **You saved last**: your five newest saves, of every kind, with what's not published yet counted as a save. What's already under **Not published yet** isn't listed again. On the server password it's **Saved last**, everyone's. It's not there when nothing was saved.

## 0.9.0

File layout: 10. It's changed to when the new version first opens your file. A copy is made first only if `SALLIMMANG_COPY_TO` is set. 0.8.0 won't open it after.

- A new kind of token, **Preview**, for your site's server: by an entry's id it reads what's saved and not published, pictures too. See
  [API](docs/api.md). It's there once a type lets people save without publishing. There's
  [a preview page](docs/preview.md) to start from, with a login.
- Names in Korean, or anything else a key can't be made from (`Smørbrød`, `2 eggs`), no longer mean making up a key in English for each, one refusal at
  a time. **Make type** and **Save changes** ask once for all of them, with a key already filled in (`field_1`): press again, or type your own.

## 0.8.0

File layout: 9, the same as 0.7.1.

- The admin's first page is **Writing**: what you write, with a New button for each kind. **Setup** (owners) is where types are made, changed and
  loaded, and where People and Tokens are.
- **Save, don't publish** on a new entry leaves you on it, so you can carry on writing. It used to give you an empty form.
- A search puts the entries first that have the words in their title, the first text on their form: `storm bert` finds **Storm Bert shuts the
  quay** before anything that only mentions it, and before anything with an Albert in it. A word counts there from its start. In a list in
  order of a day that order stays. In the minute or two after a start, a search with few titles in it is as slow as one for a word that's
  nowhere.
- On a type with publishing on, the page for a deleted entry that was published says apps get it as soon as you bring it back.

## 0.7.1

File layout: 9, the same as 0.7.0.

- An entry can't be deleted while something that isn't published yet points at it, the same as for what's published. It could, and then the
  next **Publish** took the writer, say, off a story that was out. If that happened before you updated, the story says so when you open it,
  and doesn't publish until somebody picks another or No answer yet.
- With more than 200 to pick from, `Apps still get` under a changed box says the name, not a long id.
- Finding a writer, or anything else an entry points at, by name takes a few milliseconds with 60,000 to pick from, not a second and a half.
- Where there are more than 20 writers, or anything else, to pick from, you type part of a name and press the one you mean. Without
  JavaScript it's the list or Find, as before.
- When **No two the same** can't be ticked yet, the page lists each doubled value with links to the entries that have it. Bringing back a
  deleted entry says which other entry has its value now.
- The fields of a type can be moved up and down, from its page. The form and the list have them in that order, and it decides what
  entries are called, which the page says.
- A search for `ferry's` finds `ferry’s`, and the other way round. A title pasted from a document has the second, a keyboard
  types the first.

## 0.7.0

File layout: 9, the same as 0.6.0.

- A search takes a few milliseconds, also for a word that's nowhere: with 60,000 long articles that was 2 seconds. After a start it's
  as slow as before for a while, a minute or two with that many, while sallimmang makes a list of the words. That list is in a temporary
  file, about a fifteenth of the size of yours, and it's gone when sallimmang stops.
- The admin has a look of its own: a mark, deep water across the top, and it shows which part you're in.
- The first page has a box that looks in every type at once.
- A list of entries can be narrowed: by what they point at (everything by one writer), by a choice, and from one day to another, soonest
  first. With words or without. What you're looking at is in the page's address, so it can be bookmarked or sent.
- An entry's page says how many point at it and leads to the list of them.
- With publishing on, a search also finds what's saved and not published yet.
- A date box has a **Pick a day** button under it, which opens a calendar, and so do From and To over a list. Typing works as before.
- A field can have a note, on its type's page. It's shown under the label to whoever fills it in.
- A text field can have an example, on its type's page. It's shown in the box while the box is empty, and is never saved as the answer.
- A text field can be **No two the same**, on its type's page: a save, a paste or a script with a value that another entry has is
  refused, and told which entry. Ticking it takes spaces off the ends of the values that are there, and is refused if two are the same.
- A type file with a note, an example or a **No two the same** field in it doesn't load in 0.6.0.

## 0.6.0

File layout: 9. It's changed to when the new version first opens your file. A copy is made first only if `SALLIMMANG_COPY_TO` is set. 0.5.0 won't
open it afterwards.

- Searching a type with a lot of long or formatted text is quicker.
- A search for `storms` also finds `storm`, `stories` finds `story`, and `story` finds `stories`. English plurals only.
- Looking an entry up by a field, or listing entries sorted by a number or a date, no longer reads every entry in the type. On 60,000
  articles an article by its web address takes under a millisecond, the front page and a section 5 to 7 ms. The first start
  after the update makes a small table for this, about a second for 60,000 entries.
- A field can be formatted text: headings, bold, italic, links, lists and quotes. It's written with buttons, and a paste from a
  document keeps what fits. A website gets it as HTML, in `html` next to `data`.
- A long text field can be turned into formatted text where it is, from its type's page. Every word stays, and it can't be turned
  back. Your website has to show `html` from then on, the page says so first. With 60,000 long articles nobody can use
  sallimmang for ten seconds or more while it's done, once.
- A type's page has `Let people save without publishing`. With it ticked, the form of an entry that's already there has
  `Save, don't publish` and `Publish`: what's only saved, apps don't get. The list says which entries have something
  waiting, and it can be thrown away and brought back for 30 days. A new entry has the same two buttons, and until it's
  published no app hears of it. Pasted rows and scripts still publish at once.
- The README's Caddyfile has a new line, `encode zstd gzip`: Caddy compresses what it sends, and a website's list of 20 long
  articles is about a fifth of the size. To get it on a server you've set up, add that line above `reverse_proxy` in
  `/etc/caddy/Caddyfile`, then `sudo systemctl reload caddy`. It doesn't need this version.

## 0.5.0

File layout: 7, the same as 0.4.0.

- When you and someone else changed the same box to different things, the entry form now asks which one to keep: yours, what's in
  the box, or theirs, as it's saved. Nothing is saved until you pick. Before, it was refused and you opened the entry again.
- Saving an entry without changing anything, by a script or in the admin, no longer counts as a save. Its date, version and
  place in the list stay. A script that sends everything again used to put all of it on top.
- When the admin refuses to save an entry, the keyboard now starts on the message that says why, so a screen reader reads it.

## 0.4.0

File layout: 7, the same as 0.3.0.

- A plain Save from an entry form that was open while someone else saved no longer throws the whole save away. A field only
  one of you changed is saved, and a field you both changed to different things is refused, with nothing saved. Put back and
  bring back are as they were.
- A long text box grows with what you write, so an article isn't read through a six-line window.
- After a save, the entry's page says what the other person changed and was kept, one line per field, with who did it when
  that's known: `Price is 12 now, changed by the token website while you had this open.` It's there even when nothing of
  yours was saved, so an undo after Back doesn't go quiet.
- A field can be a date and time, `2026-12-24 19:00`. No time zone: what you type is what everybody sees. A date field
  that has entries can't be turned into one, add a new field next to it. Once a type has one, 0.3.0 can still show its
  entries but not save them or download them.
- Stopping takes a second or so when somebody's click is still being answered. It could take over a minute, and Docker kills it
  after ten seconds.
- Finding an entry by a word no longer holds everybody else up while it looks. In a type with 60,000 long entries that was
  most of a second for each search, one after the other.
- **Download all as CSV** no longer needs memory for the whole file, and nobody waits while it's made. Somebody may save while it
  runs: an entry is in the file as it was when its turn came.
- A reference to a type with more than 200 entries has no dropdown any more. You type words from the name and press Find.
  A dropdown of 60,000 made a form of megabytes, and everybody else waited while it was made.
- Adding an optional field to a big type no longer makes everybody wait, and making a field required or taking a choice
  off makes them wait a good deal less.

## 0.3.0

File layout: 7.

It makes room for people and changes nothing else that's in your file.

- Everybody can have a login of their own. Under **People**, add somebody and send them the link you get: they choose a
  password with it. An editor adds and changes entries, an owner does everything else too. Earlier saves then say who
  it was. The password you start it with goes on working, the pages call it the server password now. Until you add
  somebody the login page looks the same as before.
- When somebody leaves, take them out on their page. It lists the tokens they made, and everybody whose password they may know
  because of a link they made. If they knew the server password, change that too.
- **Put a copy back, and somebody you took out since is in again.** Look under People after. People's passwords are in the
  file, scrambled.

## 0.2.1

File layout: 6.

- The CSV download has each picture's address. Empty that column before you paste the file back. Anyone you give the file
  to can open the pictures.

## 0.2.0

File layout: 6.

It adds a table for pictures and changes nothing that's in your file.

- A type can have picture fields. Pick a JPEG, PNG or WebP on an entry: it's made smaller, where it was taken is
  removed, and the original isn't kept. A script reads it as an address under `/pictures/`, which anyone who has it can
  open. A script can't upload one yet. Pictures can't be pasted, and aren't in the CSV yet.
- A copy every night: put a folder in `SALLIMMANG_COPY_TO`. It keeps the last seven, and the admin says when the last one was
  made or why it failed. Before a new version changes your file's layout, it puts a copy there first.
- `npm run copy` makes a copy of your file, also while sallimmang is running. That's the copy to keep, and the one to give
  to somebody.
- Stopping is quick now, also with a big file. It used to write the whole file new, to wipe the last bits of what you
  deleted. The copies leave those out instead.

## 0.1.0

File layout: 5.

The first one with a number. If you ran sallimmang before this from a copy of `main`, start this one on your file and it
carries on.

- Describe types in the browser and fill them in. Fields can be text, long text, numbers, yes/no, dates, a choice from a
  list, or a reference to another entry.
- Read and write entries from a script, with a token that opens only the types you tick. What works for a script today
  keeps working in later versions: the API only grows.
- Paste rows from a spreadsheet, download a type's entries as CSV.
- Deleted entries stay 30 days, and an entry keeps its last 20 saves.
- Move types to another sallimmang in a file.

Not in it: pictures, and a login each. There's one password for everybody who edits.

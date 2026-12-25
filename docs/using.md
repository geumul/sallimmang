# Using the admin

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
published yet. Open each entry's **Earlier saves** to put back what it was. What they
deleted is under each type's **Deleted entries**, with who did it.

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

## Correct something while changes to it wait

This is for a type that lets people save without publishing. Somebody is halfway through a rewrite, and there's a wrong number in
what's on the site. On the entry's page choose **fix what's published**. The form shows what apps get, without the rewrite,
and **Publish the fix** sends out only what you change there. The rewrite stays waiting. If it changes the same box, whoever
publishes it is asked which one to keep.

## Publish at a time

This is for a type that lets people save without publishing. On the entry's page press **Publish later** and pick a day and a time.
It goes out then with nobody there, within about ten seconds and never early. The time is on sallimmang's own clock, and the page says what that
says now ([how to set it](server.md#the-clock)).

Until then the entry's page says when it goes and who set it. What anybody saves there goes along, so a typo is fixed as always.
**Change the time** and **Take the time off** are there too, and **Publish** asks whether it should go now instead. **Unpublish**,
and throwing the changes away, take the time off.

Something new can point at something else that's new, like a first story by a new writer. Give both a time, the writer's the same or
earlier, and the writer goes first. If you take the writer's time off, or move it past the story's, you're told first that the story won't go.

Pressing **Publish later** already says no to what couldn't be published, like a required box that's empty. If something gets in the way after
that, the page says that it won't go out as it is. At the time nothing goes out then, not even a part, and it isn't tried again: the
page says why until somebody presses **Publish**, picks a new time or takes the time off. If sallimmang was off, it goes out when it's started, and the page says when that was.

## Take something off the site

This is for a type that lets people save without publishing. On the entry's page choose **Unpublish**. Apps stop getting it and
its pictures at once, and nothing is lost: it's all still there to edit. A page your site has already built or saved may still
show it, so look.

What points at it stays as it is, but apps get that box empty until it's back. The page that asks lists those first.

What you change on it is saved and not published, like any change. **Publish** puts it back, with those changes, and asks
first, so nobody does it by fixing a typo.

The type's list of entries says how many are unpublished. **Show them** lists those, the longest unpublished first,
with since when and who took it off.

An entry's **Earlier saves** says each time it was off the site: from when to when, and who took it off and put it back. That's written
down from 0.15.0 on, for as long as the entry is there. **Delete earlier saves** leaves it. One that was deleted and brought back was off from
when it was deleted.

## Get a deleted entry back

A deleted entry is kept for 30 days, whether a person or a script deleted it. At the end of its type's list of entries,
choose **Deleted entries**, open it, and press **Bring back**. If the type has changed since and the entry doesn't
fit any more, you get its form with what to put right. **Delete for good** takes it out at once.

On a type that lets people save without publishing, it's not published when it's back: apps don't get it until you press
**Publish**.

## Go back to an earlier save

When a person or a script saves over an entry, what was there is kept. On the entry's page choose **Earlier saves**, open
one to see what has changed since, and press **Put these values back**. That's a save like any other, so you can go back
from it too. On an unpublished entry they wait for **Publish**.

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

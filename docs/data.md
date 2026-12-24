# Your data is one file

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

## After you put a copy back

To put a copy back, stop it, delete that `-journal` file if there is one, then replace `sallimmang.sqlite` with the copy, under that name. An old journal
left next to a copy scrambles it, and nothing warns you.

**Look under People and Tokens.** Both are as they were that day, so:

- Somebody you took out since is in again, with their old password. Take them out again.
- Somebody who chose a new password since has the old one back. If they changed it because somebody else knew it, take
  them out and let them back in.
- A token you deleted since works again. Delete it again.
- A person or a token you added since is gone. Add them again, and give whatever used the token a new one.

Copies sallimmang made have no links and no logins in them, and everybody logs in again. A file you copied yourself,
with sallimmang stopped, still has both.

## Update sallimmang

**To hear there's a new one,** sign in to GitHub and press **Watch**, **Custom**, **Releases** on [sallimmang's page](https://github.com/geumul/sallimmang).
Without an account, give a feed reader `https://github.com/geumul/sallimmang/releases.atom`. sallimmang doesn't check by itself.

On a server set up as in [Put it on a server](server.md), do [this](server.md#update-it-on-a-server) instead.

1. Read [CHANGES.md](../CHANGES.md): what's different, and if your file gets a new layout. The number of yours is at the
   bottom of every admin page, and the first line it prints.
2. Stop it and copy the file. Once a newer version has changed the layout, an older one won't open it, so that copy is
   your way back.
3. Go to the folder that has the `sallimmang` folder in it (`cd ..` if you're inside) and do step 2 of the quickstart
   again. It writes over the program and leaves your `sallimmang.sqlite` alone.
4. Start it like you always do. If it comes up with nothing in it, step 3 ran in the wrong folder, and your data is
   still where it was. Stop it and do step 3 again, from the folder that holds the `sallimmang` you used before.

# Every refusal

Written by `test/refusals.test.ts`, so don't edit it here. After changing or adding a message, run
`REFUSALS=write npm test`. Names, numbers and ids are the ones the test happened to use.

## Admin: logging in and getting around

**A form sent from another site**

> This form was sent from another site, so nothing was saved. Open the admin from its own address and try again.

**A form sent after being logged out**

> You were logged out, so nothing was saved or changed. What you sent is kept in this page, so don't close it.
>
> Log in (opens in a new tab), then come back here and press Send again.

**A page that does not exist**

> Not found
>
> There is no such page here. Check the address.

**A wrong password**

> That password isn't right. Check it and try again.

**Something broke on the server, opening a page**

> Something went wrong on the server, so this page can't be shown. Tell whoever runs sallimmang. Once they've fixed it, load this page again.

**Something broke on the server, sending a form**

> Something went wrong on the server, so nothing was saved or changed. What you sent is kept in this page, so don't close it.
>
> Tell whoever runs sallimmang. Once they've fixed it, press Send again.

**Another try straight after a wrong password**

> Too many wrong passwords. Wait a few seconds and try again.

## Admin: logging in, once there are people

**A name and a password that do not go together**

> That name and password don't go together. Check both.

**No name, and not the server password**

> That isn't the server password. If you have your own, put your name in too.

**More logins at once than can be checked**

> Too many people are logging in right now. Wait a few seconds and try again.

**A new password that is too short**

> That's 9 characters. It needs 12 or more.

**The same again is something else**

> The two don't match. Type both again.

**A link that was used, replaced, ran out or never was one**

> This link doesn't work any more
>
> If you've set your password, log in. If not, ask an owner for a new link.

**An editor at an owner's page**

> Only an owner can do this
>
> Nothing was changed. Back to Writing

## Admin: people

**No name**

> A person needs a name. Type one.

**A name that is too long**

> A name takes up to 60 characters.

**A name the pages use for something else**

> The pages already use that for something else. Pick another name.

**A name somebody has**

> There's already someone called Bo. Add something to tell them apart.

**The form for somebody new, sent a second time when they have another name by now**

> This form was sent before, so nobody was added. If they still have to be, press the button again.

**A new link from a page that is too old**

> No new link was made. Since this page was opened, Bo set a password or got another link. If a new one is still needed, press the button again.

**An owner making themselves an editor (only a hand-made request can do this)**

> Another owner has to do that. Nothing was changed.

**The name of somebody who was taken out**

> Dee was taken out. Let them back in from their page. If it's somebody else, add something to tell them apart.

**Changing somebody who was taken out**

> Dee was taken out, so nothing was changed.

**Nothing ticked under what somebody left**

> Nothing was ticked, so nothing was changed. Tick what should go, then press the button again.

**Letting somebody back in from a page that is too old**

> Dee wasn't let back in. Since this page was opened, they were in and taken out again. If they should be in, press the button again.

**Letting somebody back in who is in**

> Bo is in already, so nothing was changed.

## Admin: tokens

**No name**

> A token needs a name, so you can tell it apart later. Give it one, like recipe site.

**No access chosen (only a hand-made request can do this)**

> Choose read or read and write for this token.

**No type ticked**

> Tick at least one type for this token.

**A ticked type's key changed after the page was opened**

> The types changed after you opened this page, so no token was made. Check the ticks under Types, then press Make token again.

**A preview token when no type can be saved without publishing**

> A preview token is for types that let people save without publishing, and none does now. Choose read or read and write.

## Admin: making a type

**No name**

> A type needs a name. Give it one, like Recipe.
>
> Go to:
>
> - Type name

**A name no key can be made from**

> Not saved yet. Programs use keys, which start with a letter from a to z, and none can be made from "살림". Its Key box has one filled in: press Make type again to keep it, or type your own first. It can't change once the type has its first entry.
>
> Go to:
>
> - Type key

**A key with characters it cannot have**

> "My Recipes" can't be a key. Keys use lowercase letters, numbers and underscores, start with a letter, and are 64 characters at most, like cook\_time.
>
> Go to:
>
> - Type key

**A field label no key can be made from**

> Not saved yet. Programs use keys, which start with a letter from a to z, and none can be made from "2 eggs". Its Key box has one filled in: press Make type again to keep it, or type your own first. It can't change once the type has its first entry.
>
> Go to:
>
> - Key of "2 eggs"

**A new field with a kind picked and no Label**

> A new field is filled in but has no Label. Give it one, or set it back to an empty Text field.
>
> Go to:
>
> - Label of "New field"

**Two fields with one key**

> The key "title" is used by two fields. Give one of them another key.
>
> Go to:
>
> - Key of "title"

**A kind that is not on the menu (only a hand-made request can do this)**

> "Colour" has the kind "colour", which isn't one of text, long text, formatted text, number, yes/no, date, date and time, choice, reference, or picture.
>
> Go to:
>
> - Kind of "Colour"

**A reference with nothing picked under Points at**

> "Cook" needs a type to point at. Pick one under Points at.
>
> Go to:
>
> - Points at of "Cook"

**A key another type has**

> There's already a type with the key "recipe". Pick another key for this one.
>
> Go to:
>
> - Type key

## Admin: changing a type

**Somebody changed the type since this form was opened**

> "Recipe" changed since you opened it, so this change was not saved.
>
> Open the type as it is now (opens in a new tab), then make the change again there.

**No name**

> "Recipe" needs a name. Give it one, like Recipe.
>
> Go to:
>
> - Type name

**No name on a field**

> A field needs a name. Give it one, like Title.
>
> Go to:
>
> - Label of "minutes"

**A key another type has**

> There's already a type with the key "book". Pick another key.
>
> Go to:
>
> - Type key

**A new field with the key of a removed one**

> The key "minutes" is already used on this type, or was used by a removed field. Keys are never reused, so pick another key for this field.
>
> Go to:
>
> - Key of "Minutes"

**A new key for the type, after its first entry**

> The key of "Recipe" is "recipe" and is frozen, because the type already has entries. Keys can be changed only until a type gets its first entry. Keep the key and change the label instead.

**A new key for a field, after the first entry**

> The key of "Minutes" is "minutes" and is frozen, because the type already has entries. Keys can be changed only until a type gets its first entry. Keep "minutes" and change the label instead.

**A new kind for a field, after the first entry**

> "Minutes" is a number field, and its kind is frozen, because the type already has entries. Add a new text field for this, and remove "Minutes".

**Making a field required while entries have it empty**

> "Minutes" can't be required yet: 2 entries have no value for it. Fill those entries in, then make it required.
>
> Go to:
>
> - Required of "Minutes"
>
> These entries are in the way (each opens in a new tab):
>
> \[the entries, by name, as links\]

**Adding a required field to a type with entries**

> "Source" can't be required yet: 2 entries have no value for it. Add it as optional, fill those entries in, then make it required.
>
> Go to:
>
> - Required of "Source"
>
> These entries are in the way (each opens in a new tab):
>
> \[the entries, by name, as links\]

**The same with more than twenty entries in the way**

> "Minutes" can't be required yet: 21 entries have no value for it. Fill those entries in, then make it required.
>
> Go to:
>
> - Required of "Minutes"
>
> These entries are in the way (each opens in a new tab):
>
> \[the entries, by name, as links\]
>
> and 1 more. See all the entries of this type (opens in a new tab).

**Bringing a removed field back as required**

> "Minutes" can't be required yet: 1 entry has no value for it. Bring it back as optional, fill those entries in, then make it required.
>
> Go to:
>
> - Required of "Minutes"
>
> These entries are in the way (each opens in a new tab):
>
> \[the entries, by name, as links\]

**Required on a reference back to its own type (from a type file)**

> "Part of" can't be required on "Category": it points back at "Category", and the first one would have nothing to point at. Untick Required.

**Required on both of two types that point at each other (from a type file)**

> Required can't be on "Signature dish": "Person" needs an entry from "Recipe" and "Recipe" needs an entry from "Person", so neither could be added first. Untick Required on one of them.

**A reference to a type that is nowhere (from a type file)**

> "Owner" points at "household", and there's no type with that key. Make that type first, or load it from the same file.

## Admin: ticking "No two the same" over values that are there

**Ticking it where two entries have the same value, once the ends are taken off**

> "Web address" can't be "No two the same" yet: 2 entries have a value that another one has too. Change them, then tick it.

**Bringing back an entry whose web address another one holds now**

> "Web address" was "budget", which another Article has now: Budget. Change it here, or change that one first.

## Admin: the settings of a field

**A note that goes on too long**

> The note for "Title" can be 300 letters at most. This one is 301. Make it shorter.

## Admin: the order of fields

**The type changed since the page was opened, or a button was pressed twice**

> "Recipe" changed since you opened this page, so nothing was moved. This is the order now.

## Admin: turning long text into formatted text

**A field that isn't long text (only a hand-made request can do this)**

> "Title" is a text field. Only long text can be turned into formatted text.
>
> Open the type as it is now, then decide again there.

**The type changed since the page asking was opened**

> "Article" changed since you opened this page, so nothing was turned into formatted text.
>
> Open the type as it is now, then decide again there.

**A type file from a sallimmang where it's formatted text already**

> "Body" is a long text field here, and a type with entries doesn't change its kind like this. It can be turned into formatted text first: open the type, then "Body", and press "Turn into formatted text".

**The field was removed since**

> "Body" was removed from this type. Bring it back first, then turn it into formatted text.
>
> Open the type as it is now, then decide again there.

**A type file saved before the field was turned into formatted text**

> "Body" is formatted text here and long text in what you're loading, and formatted text isn't turned back. If the file is from before "Body" was turned, save a new one: on the sallimmang it came from, turn "Body" into formatted text if it isn't yet, then save its types to a file again.

## Admin: removing a removed field's values

**A field that was never removed (only a hand-made request can do this)**

> "Minutes" is still a field of this type, so its values stay. Remove the field first.
>
> Open the type as it is now, then decide again there.

**The type changed since the page asking was opened**

> "Recipe" changed since you opened this page, so no values were removed.
>
> Open the type as it is now, then decide again there.

## Admin: loading types from a file

**No file picked, or an empty one**

> No file was picked, or it was empty. Pick one, then press the button again.

**Not JSON**

> Nothing was loaded, because this file can't be read as types. It isn't JSON. If you changed it by hand, check the quotes and commas.

**Some other file**

> Nothing was loaded, because this file can't be read as types. There is no "sallimmang" at the top, so it's some other file. Pick one that was saved from a sallimmang.

**Not UTF-8**

> Nothing was loaded, because this file can't be read as types. Some letters in it can't be read. Save it as UTF-8 and load it again.

**From a newer sallimmang**

> Nothing was loaded, because this file can't be read as types. It was saved by a newer sallimmang. Update this one, then load the file again.

**Changed by hand: the number at the top**

> Nothing was loaded, because this file can't be read as types. "sallimmang" at the top has to be a number from 1 to 9.

**Changed by hand: no list of types**

> Nothing was loaded, because this file can't be read as types. "types" has to be a list.

**Changed by hand: an empty list**

> Nothing was loaded, because this file can't be read as types. There are no types in it.

**Changed by hand: a type that is not an object**

> Nothing was loaded, because this file can't be read as types. Type 1 has to be an object, in { }.

**Changed by hand: a type with no fields list**

> Nothing was loaded, because this file can't be read as types. Type 1 ("recipe") needs "fields", a list.

**Changed by hand: a field that is not an object**

> Nothing was loaded, because this file can't be read as types. Field 1 of "recipe" has to be an object, in { }.

**Changed by hand: a misspelled name**

> Nothing was loaded, because this file can't be read as types. Field 1 of "recipe" has "requierd", which doesn't belong there. It can have key, label, kind, required, removed, target, choices, unique, note, example.

**Changed by hand: something missing**

> Nothing was loaded, because this file can't be read as types. Field 1 of "recipe" needs a "label", as text in quotes.

**Changed by hand: "true" in quotes**

> Nothing was loaded, because this file can't be read as types. "required" in field 1 of "recipe" has to be true or false, without quotes.

**Changed by hand: the same key twice**

> Nothing was loaded, because this file can't be read as types. "recipe" has the key "title" twice. Take one out.

**Asks for something the type rules refuse**

> "Title" has the kind "colour", which isn't one of text, long text, formatted text, number, yes/no, date, date and time, choice, reference, or picture.

**A yes or no in a file that says version 1 (changed by hand)**

> Nothing was loaded, because this file can't be read as types. Field "title" of "recipe" is yes/no, which a file saved as version 1 can't hold. If you wrote it by hand, change "sallimmang" at the top to 2 and load it again. Otherwise, save the file again from a sallimmang that has this kind, or change the field.

**A date in a file that says version 2 (changed by hand)**

> Nothing was loaded, because this file can't be read as types. Field "title" of "recipe" is date, which a file saved as version 2 can't hold. If you wrote it by hand, change "sallimmang" at the top to 3 and load it again. Otherwise, save the file again from a sallimmang that has this kind, or change the field.

**A choice field with no choices in the file**

> "Title" is a choice field with no choices. Add at least one, or remove the field.

**A choice with no name in the file**

> Nothing was loaded, because this file can't be read as types. Choice 1 of field 1 of "recipe" needs a "label", as text in quotes.

**A choice key that is not a key, in the file**

> "Soup Bowl" can't be a key. Keys use lowercase letters, numbers and underscores, start with a letter, and are 64 characters at most, like cook\_time.

**A removed choice field whose choice key is not a key, in the file**

> "Soup Bowl" can't be a key. Keys use lowercase letters, numbers and underscores, start with a letter, and are 64 characters at most, like cook\_time.

**Publishing in a file that says version 7 (changed by hand)**

> Nothing was loaded, because this file can't be read as types. Type "recipe" has publishing on, which a file saved as version 7 can't hold. If you wrote it by hand, change "sallimmang" at the top to 8 and load it again. Otherwise, save the file again from a sallimmang that has publishing.

**"No two the same" in a file that says version 7 (changed by hand)**

> Nothing was loaded, because this file can't be read as types. Field "title" of "recipe" is "No two the same", which a file saved as version 7 can't hold. If you wrote it by hand, change "sallimmang" at the top to 8 and load it again. Otherwise, save the file again from a sallimmang that has "No two the same", or turn it off.

**Asks for something the entries here don't meet**

> "Minutes" can't be required yet: 1 entry has no value for it. Fill those entries in, then make it required.
>
> These entries are in the way (each opens in a new tab):
>
> \[the entries, by name, as links\]

**The type here changed after the preview**

> A type here changed after you opened this page, so nothing was loaded. Below is what the file changes now. Read it again, then load.

**A file that turns publishing off while something waits**

> 1 entry of "Recipe" has a change that isn't published. Publish it or throw it away first.
>
> These entries are in the way (each opens in a new tab):
>
> \[the entries, by name, as links\]

**Unticking publishing while something waits**

> 1 entry of "Recipe" has a change that isn't published. Publish it or throw it away first.
>
> These entries are in the way (each opens in a new tab):
>
> \[the entries, by name, as links\]
>
> Show them (opens in a new tab)

**A preview page address with no {id} in it**

> The preview page address needs {id} once, where the entry's id goes, like https://preview.example.com/preview?id={id}.
>
> Go to:
>
> - Preview page address

**A preview page address that is not a web address**

> The preview page address isn't a web address. Start it with https://, like https://preview.example.com/preview?id={id}.
>
> Go to:
>
> - Preview page address

**A preview page address that is not http or https**

> The preview page address has to start with https:// (or http:// on this computer), like https://preview.example.com/preview?id={id}.
>
> Go to:
>
> - Preview page address

**A preview page address with one slash after https:**

> The preview page address isn't a web address. Start it with https://, like https://preview.example.com/preview?id={id}.
>
> Go to:
>
> - Preview page address

**A preview page address over 2048 letters**

> The preview page address is over 2048 letters. Make it shorter, like https://preview.example.com/preview?id={id}.
>
> Go to:
>
> - Preview page address

## Admin: entries

**A required box left empty, and a number box with words in it**

> Not saved: 2 fields need fixing.
>
> - Title is required. Fill it in.
> - Minutes has to be a number, like 12 or 2.5.

**A whole number too big to keep exactly**

> Not saved: 1 field needs fixing.
>
> - Minutes is too big to keep exactly. The largest whole number, above or below zero, is 9007199254740991. Keep longer ones, like serial numbers, in a text field.

**A date that is not a real day**

> Not saved: 1 field needs fixing.
>
> - Day has to be a real date, written year-month-day like 2026-12-24, not "2026-02-31".

**A day and time that is not one**

> Not saved: 1 field needs fixing.
>
> - Starts has to be a real day and time, written like 2026-12-24 19:00, not "2026-12-24 7pm".

**Formatted text with a real star in it**

> Not saved: 1 field needs fixing.
>
> - Body, line 3: a \* is never closed. A real \* is written \\\*.

**Formatted text with bold that never ends**

> Not saved: 1 field needs fixing.
>
> - Body, line 1: a \*\* is never closed. A real \* is written \\\*.

**Formatted text with too many stars**

> Not saved: 1 field needs fixing.
>
> - Body, line 1: there are 4 \* in a row, which doesn't mean anything. A real \* is written \\\*.

**Formatted text with a list written with stars**

> Not saved: 1 field needs fixing.
>
> - Body, line 1: a list is written with - and not with \*. A real \* is written \\\*.

**Formatted text with a heading of the wrong size**

> Not saved: 1 field needs fixing.
>
> - Body, line 1: a heading is written ## and a space, a smaller one ### and a space. A line that really starts with # is written \\#.

**Formatted text with a table**

> Not saved: 1 field needs fixing.
>
> - Body, line 1: there's a table here, and a table can't be in this text. A line that really starts with | is written \\|.

**Formatted text with a picture from somewhere else**

> Not saved: 1 field needs fixing.
>
> - Body, line 1: there's a picture here that can't be read. A picture in a text is one of this sallimmang's, written !\[what's in it\](picture:…) with the caption after it, and a real \* \[ or \] in either has a \\ in front. A real ! in front of a link is written \\!.

**Formatted text with a picture in a list**

> Not saved: 1 field needs fixing.
>
> - Body, line 1: a picture has to be on a line of its own, not in a list or a quote. A real ! in front of a link is written \\!.

**Formatted text with a picture that is not here**

> Not saved: 1 field needs fixing.
>
> - "Body" has a picture that isn't here. Take out the line with "picture:abc" in it, or copy it again from where you got it.

**Formatted text with more pictures than a text can have**

> Not saved: 1 field needs fixing.
>
> - Body, line 201: a text can have 200 pictures at most, and this is one more. Take some out, or put them in another field.

**Formatted text with a list in a list**

> Not saved: 1 field needs fixing.
>
> - Body, line 2: there's a list inside a list, and lists only go one deep.

**Formatted text with a heading in a list**

> Not saved: 1 field needs fixing.
>
> - Body, line 2: a list item can't be a heading, a quote or another list. If the words really start that way, put a \\ in front.

**Formatted text with an empty item**

> Not saved: 1 field needs fixing.
>
> - Body, line 2: there's an item here with nothing in it. A line that's only - is written \\-.

**Formatted text with a year that reads as a list**

> Not saved: 1 field needs fixing.
>
> - Body, line 1: a numbered list counts 1, 2, 3, so this would have to be 1. If it isn't a list, write 1986\\.

**Formatted text with a list in a quote**

> Not saved: 1 field needs fixing.
>
> - Body, line 2: a quote can't hold a heading, a list or another quote. If the words really start that way, put a \\ in front.

**Formatted text with a \ that does nothing**

> Not saved: 1 field needs fixing.
>
> - Body, line 1: there's a \\ in front of something that needs none. A real \\ is written \\\\.

**Formatted text with a real ] in it**

> Not saved: 1 field needs fixing.
>
> - Body, line 1: a link is written \[words\](https://example.com). A real \] is written \\\].

**Formatted text with a [ that never ends**

> Not saved: 1 field needs fixing.
>
> - Body, line 1: a \[ is never closed. A link is written \[words\](https://example.com), a real \[ is written \\\[.

**Formatted text with a [ in the words of a link**

> Not saved: 1 field needs fixing.
>
> - Body, line 1: there's a \[ inside the words of a link. A real \[ is written \\\[.

**Formatted text with a link with no words**

> Not saved: 1 field needs fixing.
>
> - Body, line 1: the link to https://example.com has no words to press.

**Formatted text with a link to somewhere else than the web or a mail address**

> Not saved: 1 field needs fixing.
>
> - Body, line 1: a link can't go to "www.example.com". It goes to a whole address that starts with https://, http:// or mailto:, with no spaces, and ( and ) in it written %28 and %29.

**Pasting a row with a picture that is not here**

> Nothing was added. 1 thing to put right, then copy and paste again. Row 1 is the row of names.
>
> - Row 2, "Body": it says "!\[The pier\](picture:abc)". There's a picture line for a picture that isn't here. Take that line out of the cell.

**Saving an entry somebody else saved in the meantime**

> Someone saved this entry after you opened it, so your change was not saved. What you typed is still in the form.
>
> Open the entry as it is now (opens in a new tab), then make the change again there.
>
> The saved values now:
>
> \[each field and its saved value\]

**Deleting an entry somebody else saved in the meantime**

> Someone saved this entry after you opened this page, so nothing was deleted.
>
> Open the entry as it is now (opens in a new tab), then decide again there.

**Saving text typed into a field that was removed in the meantime**

> Not saved: "Minutes" was removed from this type while this form was open, so there is nowhere to save what you typed for it. Copy that text if you want to keep it, then press Save again to save the rest.
>
> What you typed for Minutes, which is no longer a field of this type. Copy it if you want to keep it. \[the typed text, in a box to copy from\]

**Saving an entry somebody deleted in the meantime**

> This entry was deleted while you were editing it, so nothing was saved. What you typed is still here. To keep it, press Add entry: it's saved as a new entry. To have the old one back instead, open Deleted entries at the end of the list.

**Opening an entry that was deleted**

> This entry isn't there any more
>
> This entry was deleted. Look at it, or bring it back.
>
> Back to the entries

**A form with more than 1 MB of text**

> That's too much text for one save, so nothing was saved. It can be 1 MB at most, all the boxes together. Go back in your browser, make it shorter, and save again.

**Back after adding an entry, something changed, and Add pressed again**

> Nothing was saved this time. This form already made Harbuor (opens in a new tab). To change that one, open it. To add this as well, as a second one, press the button again.

**A picked entry that was deleted before the form was sent**

> Not saved: 1 field needs fixing.
>
> - The one you picked for "Cook" isn't in "Person" any more. Pick another, or No answer yet.

**A reference sent as a number**

> Not saved: 1 field needs fixing.
>
> - Cook has to be the id of a "Person" entry, in quotes.

**Deleting an entry something points at**

> Not deleted: 1 entry points at "Ana" through "Cook". Change it first, then delete. It is: Soup.

**The same from a script**

> Not deleted: 2 entries point at "Ana" through "Cook". Change them first, then delete. They are: Soup, Bread.

**Deleting an entry that a removed field points at**

> Not deleted: 2 entries point at "Ana" through "Cook", a removed field. Remove the values of "Cook", then delete. That takes "Cook" out of every Recipe entry, not only these, and can't be undone.
>
> Remove its values
>
> They are: Soup, Bread.

**Deleting an entry that only entries the token can't see point at**

> Not deleted: 2 entries this token can't see point at "Ana". Try deleting it in the admin, at /admin/types/person/entries/ID/delete: the page there says what to do.

**The same, with some the token can see too**

> Not deleted: 1 entry points at "Ana" through "Owner". Change it first, then delete. It is: Rex. 2 entries this token can't see also point at "Ana". Try deleting it in the admin, at /admin/types/person/entries/ID/delete: the page there says what to do.

## Admin: publishing a change

**Publishing a change that is not fit to publish**

> Not published: 1 field needs fixing.
>
> - Title is required. Fill it in.

**Publishing from a page somebody has saved since**

> Not published. Someone saved this while you had it open. Look it over and press Publish again.

**Publishing over a box that was changed for apps since**

> Not published. Minutes was changed since this change was made. Pick which one to keep.

**Throwing away what has changed since the page asked**

> What's waiting was changed after you opened this page, so nothing was thrown away. Look at it again, then decide.

**Bringing back over a newer change to the same box**

> Publish or throw away the newer changes first.

**Unticking publishing while something is unpublished**

> 1 entry of "Recipe" is unpublished. Publish it or delete it first.
>
> These entries are in the way (each opens in a new tab):
>
> \[the entries, by name, as links\]

**Saving from a page opened before publishing was turned off**

> Not saved. Publishing was turned off for Recipe while you had this open, so saving now goes straight to apps. Press Save entry if that's what you want.

## Admin: an entry that goes out at a time

**No time picked for an entry to go out**

> Pick a day and a time.

**Something else than a day and a time**

> "tomorrow" isn't a day and a time. Write it like 2026-12-24 06:00.

**A time that has passed**

> That time has passed. It's 14:20 on 23 Dec 2026 on sallimmang's clock.

**A time after somebody has saved**

> The time wasn't set. It was updated while you had this open. Look it over and set it again.

**Changing a time that somebody has changed**

> Nothing was changed. After you opened this page it was set to go out 2 Jan 9000, 07:00.

**Taking off a time that somebody has changed**

> The time wasn't taken off. After you opened this page it was set to go out 2 Jan 9000, 07:00.

**Publishing now instead of a time that somebody has changed**

> Not published. After you opened this page it was set to go out 2 Jan 9000, 07:00.

**Changing a time that somebody has taken off**

> Nothing was changed. After you opened this page its time was taken off.

**A time for a change that is not fit to publish**

> The time wasn't set: 1 field needs fixing.
>
> - Title is required. Fill it in.

**A time for a box that was changed for apps since**

> The time wasn't set. Title was changed since this change was made. Pick which one to keep.

## Admin: an entry taken off the site

**Fixing what's published after it was unpublished**

> Not published. This entry was unpublished while you had this open, so there's nothing out to fix. What you typed is still here: copy it to the entry's own page.

**Fixing what's published, with a required box empty**

> Not published: 1 field needs fixing.
>
> - Title is required. Fill it in.

**Unpublishing while another program is using the file**

> It's still published: another program was using the file. Press Unpublish again.

**Publishing it again after somebody has saved**

> Not published. It was updated while you had this open. Look it over and press Publish again.

**Publishing it again after it was published and unpublished**

> Not published. It was published and unpublished again after you opened this page.

**Putting an earlier save back over a change that waits**

> Nothing was put back. Title has a newer change that isn't published. Throw the waiting changes away first, on the entry's page.

**Putting an earlier save back from a page that said apps would not get it**

> It was published again after you opened this page, so nothing was put back.

**Publishing from a page where only the version has moved since**

> Not published yet. It was updated while you had it open, but nothing in its boxes changed. Press Publish again.

**Bringing one back from a page opened before publishing was turned off**

> Not brought back. Publishing was turned off for Recipe while you had this open, so bringing it back sends it to apps. Press Bring back again if that's what you want.

## Admin: an entry that was never published

**Publishing one that points at it**

> Not published: 1 field needs fixing.
>
> - Publish "Dal" first.

**Deleting it while another one that is not published points at it**

> Not deleted: 1 entry points at "Dal" through "Dish" in what isn't published yet. Change it first, then delete. It is: Lunch.

**Publishing one that points at something deleted in the meantime**

> Not published: 1 field needs fixing.
>
> - The one you picked for "Dish" isn't in "Dish" any more. Pick another, or No answer yet.

**Pasting a row that points at it**

> Nothing was added. 1 thing to put right, then copy and paste again. Row 1 is the row of names.
>
> - Row 2, "Dish": it says "Dal". Publish "Dal" first.

**Unticking publishing while it waits**

> 1 entry of "Dish" has a change that isn't published. Publish it or throw it away first. One that was never published has nothing to throw away: publish it or delete it.
>
> These entries are in the way (each opens in a new tab):
>
> \[the entries, by name, as links\]
>
> Show them (opens in a new tab)

**Saving a form of it after it was deleted**

> This entry was deleted while you were editing it, so nothing was saved. What you typed is still here. To keep it, press Save, don't publish: it's saved as a new entry, not published. To have the old one back instead, open Deleted entries at the end of the list.

**Bringing it back after publishing was turned off, from a page that did not say**

> Not brought back. This was never published, and publishing is off for Dish now, so bringing it back sends it to apps. Press Bring back again if that's what you want.

**Adding from a page opened before publishing was turned off**

> Not saved. Publishing was turned off for Dish while you had this open, so saving now goes straight to apps. Press Add entry if that's what you want.

## Deleted entries

**Bringing back an entry whose choice is gone, and what it points at is deleted too**

> Not brought back yet. 2 things to put right.
>
> - "Cook" was "Ana", which is deleted too. Bring that back first, from the deleted Person entries, then this one. Or pick another, or leave it at No answer yet.
> - "Soup" isn't a choice for "Course" any more. Pick another, or leave it at No answer yet.

**Bringing back an entry that pointed at one deleted for good**

> Not brought back yet. 1 thing to put right.
>
> - What "Cook" pointed at isn't in "Person" any more. Pick another, or leave it at No answer yet.

**A page from before the entry was brought back and deleted again**

> This entry was brought back and deleted again after you opened this page, so nothing was done. Here it is as it was last deleted.

**A deleted entry that has since been deleted for good**

> This entry isn't there any more
>
> It was deleted for good, or more than 30 days ago. Back to deleted entries.

## Earlier saves

**Putting back a save that points at an entry deleted since**

> Not put back yet. 1 thing to put right.
>
> - "Cook" was "Ana", which is deleted. Bring that back first, from the deleted Person entries, then put this back. Or pick another, or leave it at No answer yet.

**Putting back after someone else saved**

> Someone saved this entry after you opened this page, so nothing was put back.

**Deleting earlier saves after someone else saved**

> Someone saved this entry after you opened this page, so nothing was deleted.
>
> Look at the earlier saves again, then decide.

**A save that is not there any more**

> This earlier save isn't there any more
>
> Back to earlier saves.

## Admin: moving what uses an entry to another

**Moving to the same one**

> Pick another Person from the list. Only published ones can be picked, and not this one.

**Pressing after the number changed**

> It's 1 entry now, not 3. Press again to move them.

## Admin: pasting rows from a spreadsheet

**Nothing pasted**

> Nothing was added. 1 thing to put right, then copy and paste again. Row 1 is the row of names.
>
> - Nothing was pasted. Select the cells in your spreadsheet, the row of names too, copy, and paste them into the box.

**Only the row of names**

> Nothing was added. 1 thing to put right, then copy and paste again. Row 1 is the row of names.
>
> - Only the row of names was pasted. Select the rows under it too, then copy and paste again.

**No row of names**

> Nothing was added. 1 thing to put right, then copy and paste again. Row 1 is the row of names.
>
> - The first row has to be the names of the fields, and none of it matches. Copy that row too. The fields of "Recipe" are: Title, Minutes, Made on, Taken out, Vegan, Season, Cook, Tester, Kept in.

**A column with no name, one that is no field, one twice, and a required field left out**

> Nothing was added. 4 things to put right, then copy and paste again. Row 1 is the row of names.
>
> - Column 2 has no name in the first row. Name it after a field of "Recipe" (Title, Minutes, Made on, Taken out, Vegan, Season, Cook, Tester, Kept in), or copy without it.
> - Two columns are called "Title". Copy only one of them.
> - "Recipe" has no field called "Cost". The fields are: Title, Minutes, Made on, Taken out, Vegan, Season, Cook, Tester, Kept in. Rename the column in your spreadsheet, or copy without it.
> - "Tester" is required, and no column is called that. Add the column to your spreadsheet.

**More rows than one paste takes**

> Nothing was added. 1 thing to put right, then copy and paste again. Row 1 is the row of names.
>
> - That's 1001 rows, and 1000 can be pasted at a time. Paste them in parts, each with the row of field names on top.

**A number that is not one, on two rows**

> Nothing was added. 1 thing to put right, then copy and paste again. Row 1 is the row of names.
>
> - Rows 2 and 3, "Minutes": they say "ten" and "a few". Write a number, like 12, 12,000 or 2.5.

**A number the spreadsheet rounded**

> Nothing was added. 1 thing to put right, then copy and paste again. Row 1 is the row of names.
>
> - Row 2, "Minutes": it says "1.2E+15". The spreadsheet shows this number rounded. Set the format of the column to Number, then copy again.

**A percent**

> Nothing was added. 1 thing to put right, then copy and paste again. Row 1 is the row of names.
>
> - Row 2, "Minutes": it says "25%". A percent can be read two ways. Write 25 or 0.25, whichever you mean.

**A number too big to keep**

> Nothing was added. 1 thing to put right, then copy and paste again. Row 1 is the row of names.
>
> - Row 2, "Minutes": it says "9007199254740993". A number this big would not be kept exactly. Keep long ones, like serial numbers, in a text field.

**A date with the day first**

> Nothing was added. 1 thing to put right, then copy and paste again. Row 1 is the row of names.
>
> - Row 2, "Made on": it says "24/12/2026". Write the date year-month-day, like 2026-12-24: set the format of the column to that, then copy again.

**A day and time that is only a day**

> Nothing was added. 1 thing to put right, then copy and paste again. Row 1 is the row of names.
>
> - Row 2, "Taken out": it says "2026-12-24". Write the day and the time like 2026-12-24 19:00: set the format of the column to that, then copy again.

**A day and time that does not exist**

> Nothing was added. 1 thing to put right, then copy and paste again. Row 1 is the row of names.
>
> - Row 2, "Taken out": it says "2026-12-24 25:00". There is no such day or time.

**A day that does not exist**

> Nothing was added. 1 thing to put right, then copy and paste again. Row 1 is the row of names.
>
> - Row 2, "Made on": it says "2026-02-30". There is no such day.

**A yes or no that is neither**

> Nothing was added. 1 thing to put right, then copy and paste again. Row 1 is the row of names.
>
> - Row 2, "Vegan": it says "maybe". Write yes or no.

**A choice that is not on the list**

> Nothing was added. 1 thing to put right, then copy and paste again. Row 1 is the row of names.
>
> - Row 2, "Season": it says "Fall". The choices are: Spring, Winter. Write one of them.

**A name nothing has**

> Nothing was added. 1 thing to put right, then copy and paste again. Row 1 is the row of names.
>
> - Row 2, "Cook": it says "Lee". No "Person" has that as its "Name". Fix it in your spreadsheet, or leave the cell empty and pick it afterwards.

**A name two entries have**

> Nothing was added. 1 thing to put right, then copy and paste again. Row 1 is the row of names.
>
> - Row 2, "Cook": it says "Ana". More than one "Person" has that as its "Name", so there's no telling which you mean. Leave the cell empty and pick it afterwards.

**A name in a type with no text field**

> Nothing was added. 1 thing to put right, then copy and paste again. Row 1 is the row of names.
>
> - Row 2, "Kept in": it says "Blue". "Box" has no text field, so nothing in it can be found by name. Leave these cells empty and pick them afterwards.

**A required cell left empty, and a required name nothing has**

> Nothing was added. 2 things to put right, then copy and paste again. Row 1 is the row of names.
>
> - Row 2, "Title": it's empty. "Title" is required. Fill it in.
> - Row 3, "Tester": it says "Lee". No "Person" has that as its "Name". Fix it in your spreadsheet, or add it to "Person" first.

**A required name two entries have**

> Nothing was added. 1 thing to put right, then copy and paste again. Row 1 is the row of names.
>
> - Row 2, "Tester": it says "Ana". More than one "Person" has that as its "Name", so there's no telling which you mean. Rename one of them in "Person" first.

**The button that adds, pressed again**

> Rows from that paste page were added before, so nothing was added now. Look through the entries, and change one here if it needs fixing. To add other rows, choose Paste from a spreadsheet.

**Too much text in one paste**

> Nothing was added. That's too much for one paste, so copy fewer rows at a time.

**Two fields with one name**

> Nothing was added. 1 thing to put right, then copy and paste again. Row 1 is the row of names.
>
> - Two fields of "Twins" are called "Note", so there's no telling which the column is for. One of the labels on the type has to change before you can paste.

**A required name in a type with no text field**

> Nothing was added. 1 thing to put right, then copy and paste again. Row 1 is the row of names.
>
> - Row 2, "Spare": it says "Blue". "Box" has no text field, so nothing in it can be found by name. These rows can be pasted once "Box" has one, filled in.

**A download of a type with a reference to a type with no text field**

> Not downloaded
>
> "Shelf" can't be written to a file yet: "Holds" points at Box entries, and Box has no text field to name them by. Shelf can be downloaded once Box has one, filled in.
>
> Box entries
>
> Back to Shelf entries

## API

**No token**

> Send a token, in the header: Authorization: Bearer \<your token\>.

**A token that is not known**

> This token isn't known here. It may have been revoked. Make a new one in the admin.

**Writing with a read token**

> This token can only read. To change things, use a read+write token.

**The same from a web page**

> This token can only read. To change things from a web page, send them through a server of your own, with a read+write token that stays there.

**A read+write token in a web page**

> A read+write token doesn't work in a web page, because anyone who opens the page can copy it and change everything it opens. In the page, use a read token. To change things, send them through a server of your own that keeps the read+write token. If it was your server that sent this, have it leave out the Origin header.

**A preview token in a web page**

> A preview token doesn't work in a web page, because anyone who opens the page can copy it and read what isn't published. Have your preview page's server read with it. If it was your server that sent this, have it leave out the Origin header.

**A list with a preview token**

> A preview token reads one entry at a time, by its id. It can't list yet: for lists, use a read token.

**A type the token was not made for**

> This token can't open "member". Make a token with that type ticked.

**A path that does not exist**

> There is nothing at GET /api/nothing. Check the address.

**PUT**

> There is nothing at PUT /api/types/recipe/entries/ID. Check the address. To change an entry, use PATCH.

**A type that does not exist**

> There is no type "book". GET /api/types lists the ones this token can open.

**An entry that does not exist**

> Not found: there is no "recipe" entry with id "nope". It may have been deleted.

**Changing an entry that does not exist**

> Not saved: there is no "recipe" entry with id "nope". It may have been deleted.

**Deleting an entry that does not exist**

> Not deleted: there is no "recipe" entry with id "nope". It may have been deleted.

**A body that is not sent as JSON**

> Send the body as JSON, with the header Content-Type: application/json.

**A body that is not UTF-8**

> Not saved: the body isn't UTF-8, so some letters would be lost. Send it as UTF-8.

**Broken JSON**

> The body isn't JSON we can read. Check the quotes and commas.

**A body over 1 MB**

> The body is too big. It can be 1 MB at most.

**Fields next to "data" instead of inside it**

> Not saved: fields go inside "data". Move or remove "title".

**No "data"**

> Not saved: put the fields inside "data", like { "data": { "title": "Soup" } }.

**A required field left out**

> Not saved: 1 field needs fixing.
>
> - Title is required. Fill it in.

**Values of the wrong kind, and a field that is not there**

> Not saved: 3 fields need fixing.
>
> - Title has to be text. A script has to send it in quotes.
> - Minutes has to be a number, like 12 or 2.5.
> - There is no field "colour". Check the spelling. The fields are: title, minutes.

**A whole number too big to keep exactly**

> Not saved: 1 field needs fixing.
>
> - Minutes is too big to keep exactly. The largest whole number, above or below zero, is 9007199254740991. Keep longer ones, like serial numbers, in a text field.

**A yes or no sent as a word**

> Not saved: 1 field needs fixing.
>
> - Done has to be true or false, not "maybe".

**A choice that is not on the list (the answer names the keys)**

> Not saved: 1 field needs fixing.
>
> - Course has to be one of the choices: "soup" (Soup). "Soup" isn't one of them.

**Choices that can't make a key, named all at once**

> 3 choices need a key, because one can't be made from these names: "밥", "국", "반찬". Type one for each: lowercase letters, numbers and underscores, starting with a letter, like rice.

**A choice typed with the name of one taken off the list**

> "Bread" was removed from "Course" earlier. Tick Bring back Bread, and clear the line.

**Two choices taken off that entries still hold**

> "Soup" can't be removed yet: 2 entries have it. Pick something else on those entries, then remove it. "Bread" can't be removed yet: 1 entry has it. Pick something else on those entries, then remove it.

**A name on the list twice**

> "Soup" is on the list twice. Clear one of the two.

**A choice with its name cleared**

> A choice of "Course" needs a name. Give it one, like Soup, or remove the choice.

**Reading an unpublished entry**

> Not read: the "recipe" entry with id "ID" is unpublished. It's still there, so don't add it again. Once somebody publishes it in the admin, a script can read and change it as before.

**The same with a read token**

> Not found: there is no "recipe" entry with id "ID". It may have been deleted.

**Changing an unpublished entry**

> Not saved: the "recipe" entry with id "ID" is unpublished. It's still there, so don't add it again. Once somebody publishes it in the admin, a script can read and change it as before.

**Deleting an unpublished entry**

> Not deleted: the "recipe" entry with id "ID" is unpublished. It's still there, so don't add it again. Once somebody publishes it in the admin, a script can read and change it as before.

**A change without the version**

> Not saved: send "version", the whole number from the entry you read, like { "version": 3, "data": { … } }.

**A change with an old version**

> Not saved: this entry changed since you read it, and is at version 1 now. Read it again, then send that version.

**A delete without the version**

> Not deleted: add ?version=, the whole number from the entry you read, like ?version=3.

**A delete with an old version**

> Not deleted: this entry changed since you read it, and is at version 1 now. Read it again, then send that version.

**A list with a parameter it does not take**

> There is no "?page=". A list takes ?limit=, ?cursor=, ?sort=, ?fields= and a field after "data.", like ?data.title=Soup.

**A parameter where none is taken**

> There is no "?only=" here. Take it out of the address.

**A parameter on a new entry**

> Not saved: there is no "?dry\_run=" here. Take it out of the address.

**A parameter on a change**

> Not saved: there is no "?dry\_run=" here. Take it out of the address.

**A parameter on a delete**

> Not deleted: there is no "?force=" here. Delete takes ?version= and nothing else.

**A body on a delete**

> Not deleted: delete takes no body. Leave it out, and send the version in the address, like ?version=3.

**A limit out of range**

> ?limit= has to be a whole number from 1 to 200.

**A cursor that is not one**

> ?cursor= has to be the "next" of the page before, as it came. Leave it out to start over.

**Asking for a field that is not there**

> There is no field "tittle" for ?fields=. Check the spelling. The fields are: title, minutes.

**Asking for fields without naming any**

> ?fields= goes in the address once, with field names and commas between them, like ?fields=title,day.

**A list filtered by a field that is not there**

> There is no field "tittle" for ?data.tittle=. Check the spelling. The fields are: title, minutes.

**A list filtered by a value that can't be right**

> ?data.minutes= can't be used: Minutes has to be a number, like 12 or 2.5.

**A list filtered by nothing**

> ?data.title= is empty. Give it a value, or leave it out to get every entry.

**A list filtered by the same field twice**

> ?data.title= is there more than once. Send it once.

**A list filtered by a choice that never was**

> ?data.course= can't be used: Course has to be one of the choices: "soup" (Soup). "Soup" isn't one of them.

**A list filtered by a day, on a field that has a time too**

> ?data.starts= can't be used: Starts has a time too. For all of that day, use ?data.starts.from=2026-12-24&data.starts.to=2026-12-24.

**A list filtered by long text**

> ?data.body= can't be used: Body is long text, and entries can't be looked up by that.

**A list filtered by formatted text**

> ?data.story= can't be used: Story is formatted text, and entries can't be looked up by that.

**A list filtered by a reference that is not an id**

> ?data.about= can't be used: About has to be the id of an entry, as the API gives it, not "Soup".

**A list from a value on, for a field that has no order**

> ?data.title.from= can't be used: only a number or a date has a from and a to, and Title is neither.

**A list sorted by text**

> ?sort= can't be used: entries can be sorted by a number or a date, and Title is neither.

**A sort that is not one**

> ?sort= takes one field after "data.", like ?sort=data.day, or ?sort=-data.day for the other way round.

**A cursor from a list with other filters**

> This ?cursor= is from a list with other filters or another sort. Send the same ones as for the page before, or leave the cursor out to start over.

**A list filtered by a removed field**

> ?data.minutes= can't be used: "minutes" was removed from this type. Leave it out, or bring the field back first.

**Sending a removed field**

> Not saved: 1 field needs fixing.
>
> - "minutes" was removed from this type. Stop sending it, or bring the field back first.

**Something broke on the server**

> Something went wrong on the server. Its log says what.

## Pictures

**A required picture**

> "Cover" is a picture, and a picture can't be required yet. Untick Required.
>
> Go to:
>
> - Required of "Cover"

**An HEIC picture**

> Not saved: 1 field needs fixing.
>
> - "Photo" can't take an HEIC picture, because most browsers can't show it. Save it as JPEG and pick that.

**A file that is not a picture**

> Not saved: 1 field needs fixing.
>
> - "Photo" couldn't read that file as a picture. Pick a JPEG, PNG or WebP.

**A picture over 25 MB**

> Not saved: 1 field needs fixing.
>
> - "Photo" takes up to 25 MB, and this one is 31 MB. Pick a smaller one.

**A picture with too many pixels**

> Not saved: 1 field needs fixing.
>
> - "Photo" takes up to 50 megapixels, and this one is 200. Pick a smaller one, or take it again with your phone's high-resolution setting off.

**More than 60 MB of pictures in one save**

> What you picked is more than 60 MB, so nothing was saved. Press Back and pick smaller pictures.

**A description and no picture**

> Not saved: 1 field needs fixing.
>
> - You described a picture for "Photo" but didn't pick one. Pick it, or empty the description.

**A held picture that was dropped before the save**

> Not saved: 1 field needs fixing.
>
> - The picture you picked for "Photo" was only held for a day. Pick it again.

**A form with a picture box sent after being logged out**

> You were logged out, so nothing was saved or changed. Don't close this tab: what you typed and picked is on the page before this one.
>
> - Log in (opens in a new tab).
> - Come back here and press your browser's Back button.
> - If you picked a picture, check it's still there. Then save.

**A picture added to a field that is not formatted text**

> "Photo" isn't formatted text, so a picture can't be added to it here. Pictures go in formatted text.

**A picture added to a field that was removed or never was**

> There's no such field here that takes a picture. It may have been removed: reload the entry.

**A picture added to formatted text, logged out**

> You are logged out, so nothing was kept. Log in again and pick the picture again.

**A picture added to formatted text, from another site**

> This was sent from another site, so nothing was kept.

**A picture added with nothing picked**

> No picture came with that. Pick a JPEG, PNG or WebP.

**A picture added that is not a picture**

> "Body" couldn't read that file as a picture. Pick a JPEG, PNG or WebP.

**A picture added over 25 MB**

> A picture takes up to 25 MB. Pick a smaller one.

**A script sends a picture of its own**

> Not saved: 1 field needs fixing.
>
> - "Photo" is a picture. For a new one, upload the file to …/fields/photo/pictures first, then send { "url", "description" } here with the "url" you got. That works for a day, and for one entry. To keep the one that's there, send it back as you read it. To take it off, send null.

**A script uploads what is not a picture**

> This can't be read as a picture. Send a JPEG, PNG or WebP, the file itself as the body.

**A script uploads a form with the picture in it**

> Send the file itself as the body, not in a form or in JSON.

**A script uploads nothing**

> There is no picture in this. Send the file itself as the body.

**A script uploads an HEIC picture**

> This is an HEIC picture, and most browsers can't show one. Turn it into a JPEG first.

**A script uploads a picture over 25 MB**

> A picture can be 25 MB at most. Make it smaller first.

**A script uploads a picture with too many pixels**

> A picture can have 50 megapixels at most, and this one has 200. Make it smaller first.

**A script uploads three pictures at once**

> Two pictures are being taken in already. Send one at a time, and wait for the answer before the next.

**A script uploads a picture for a field that is not there**

> There is no field "nope" that takes a picture. Check the spelling. The ones that do: photo.

**A script uploads a picture for a field that takes none**

> "Title" doesn't take pictures. The ones that do: photo.

**A list filtered by a picture**

> ?data.photo= can't be used: Photo is a picture, and entries can't be looked up by that.

**A column of pictures pasted**

> Nothing was added. 1 thing to put right, then copy and paste again. Row 1 is the row of names.
>
> - Pictures can't be pasted. Empty the "Photo" column, paste, then add each picture on its entry.

**A picture picked for a field that was removed in the meantime**

> Not saved: "Photo" was removed from this type while this form was open, so your change to it can't be saved. Press Save again to save the rest.

**Something broke on the server, sending a form with a picture box**

> Something went wrong on the server, so nothing was saved or changed. Don't close this tab: what you typed and picked is on the page before this one.
>
> Tell whoever runs sallimmang. Once they've fixed it, press your browser's Back button and save again.

## HTML that a script sends

**No HTML in it**

> Send the article's HTML as "html", like { "html": "\<p\>Soup\</p\>" }.

**Something else next to the HTML**

> This takes "html", "site", "newlines" and "pictures" and nothing else. Remove "dry\_run".

**A site that is not a whole address**

> "site" is the address the article was at, whole, like "https://www.example.com/2024/05/soup". Leave it out if there was none.

**Newlines that are neither true nor false**

> "newlines" is true if a blank line in the HTML starts a new paragraph, as in a WordPress database. Leave it out if not.

**Pictures that are not a list of addresses**

> "pictures" is each "url" you got from here with the "id" of the picture you uploaded for it, like { "https://www.example.com/quay.jpg": "Vq3…" }.

**A picture without the id it has here**

> "pictures" is each "url" you got from here with the "id" of the picture you uploaded for it, like { "https://www.example.com/quay.jpg": "Vq3…" }. What's at "https://www.example.com/soup.jpg" isn't an id. Leave out the ones you have none for.

**Tags too deep in each other**

> This HTML has tags inside each other more than 500 deep, so it can't be read. Look for tags that are opened again and again and never closed.

**A long tag that is never closed**

> This HTML has a tag with a lot written in it, like a long style or a long address, and it's there again for every line it goes around, so it can't be read. Close the tag, or take out what's in it.

**Too many tags**

> This HTML has more than 100,000 tags or lines in it, so it can't be read. Send one article at a time.

## Picture addresses

**No picture there**

> There is no picture at this address. It may have been replaced or removed, or its entry deleted. Read the entry again for the address it has now.

**A parameter on a picture**

> There is no "?w=" here. Take it out of the address.

## Starting the server

**No password**

> sallimmang: SALLIMMANG\_PASSWORD is not set. Set it to the admin password and start again. The server does not start without one.

**A port that is not a number**

> sallimmang: PORT must be a whole number from 0 to 65535. It is set to "http".

**An address for the website that is not one**

> sallimmang: SALLIMMANG\_URL must start with https:// or http:// and have nothing after the name, like https://cms.example.org. It is set to "cms.example.org".

**An hour for the copies that is not one**

> sallimmang: SALLIMMANG\_COPY\_HOUR must be a whole number from 0 to 23, like 3 for three at night. It is set to "3:30".

**The port is taken**

> sallimmang: port 3000 is already in use. Set PORT to another one and start again, for example PORT=3001.

**A port this user may not use**

> sallimmang: not allowed to use port 80. Ports below 1024 often need extra rights. Set PORT to a higher one and start again, for example PORT=3000.

**An address this machine does not have**

> sallimmang: cannot listen on "10.1.2.3", it is not an address of this machine. Set SALLIMMANG\_HOST to one that is, to 0.0.0.0 for all of them, or leave it out for this machine only.

**The database is in a folder that does not exist**

> sallimmang: could not open /home/you/missing/data.sqlite: unable to open database file. Check that the folder exists and that you can read and write in it, or point SALLIMMANG\_DB at a different file.

**The database file is something else**

> sallimmang: could not open /home/you/notes.txt: file is not a database. If your data is in this file, it is damaged: put a copy you saved earlier in its place. If not, point SALLIMMANG\_DB at a different file.

**The database belongs to another program**

> sallimmang: /home/you/other.sqlite already has tables but is not a sallimmang database. Point SALLIMMANG\_DB at a new file, or at the file this sallimmang wrote.

**The same, from a program that numbers its files**

> sallimmang: /home/you/numbered.sqlite is not a sallimmang database. Point SALLIMMANG\_DB at a different file.

**The database file is cut short**

> sallimmang: could not open /home/you/cut.sqlite: database disk image is malformed. If your data is in this file, it is damaged: put a copy you saved earlier in its place. If not, point SALLIMMANG\_DB at a different file.

**The copy before a new layout cannot be made**

> sallimmang: this version changes the layout of /home/you/older.sqlite, and the copy that comes first couldn't be made at /home/you/missing/sallimmang-before-layout-5-2026-12-24-0300.sqlite: unable to open database: /home/you/missing/sallimmang-before-layout-5-2026-12-24-0300.sqlite.2.part. Nothing was changed. Check that the folder is there and the disk has room, then start again. To go on without a copy, start once without SALLIMMANG\_COPY\_TO.

**Another program is holding the database**

> sallimmang: could not open /home/you/whole.sqlite: database is locked. Another program is using the file. Close it (another sallimmang, or a database viewer) and start again.

**The database is from a newer sallimmang**

> sallimmang: /home/you/newer.sqlite was written by a newer sallimmang (schema 18); this one understands schema 17. Start the newer version on this file, or point SALLIMMANG\_DB at a different file.

## Copying the file

**There is a file with that name**

> sallimmang: There's already a file called /home/you/monday.sqlite. Pick another name, nothing was copied.

**A folder that does not exist**

> sallimmang: Couldn't make the copy /home/you/missing/tuesday.sqlite: can't write in /home/you/missing. Check that its folder is there, that you can write in it, and that there's room for a copy there and for another one next to /home/you/sallimmang.sqlite.

**There is nothing to copy**

> sallimmang: There's no /home/you/nothing.sqlite here to copy. Go to the folder your sallimmang.sqlite is in, or set SALLIMMANG\_DB to where it is.

**The file is something else**

> sallimmang: Couldn't read /home/you/notes.txt: file is not a database. Nothing was copied.

**The file belongs to another program**

> sallimmang: /home/you/other.sqlite is not a sallimmang database. Set SALLIMMANG\_DB to the one you want a copy of.

**Saves come in faster than it can copy**

> sallimmang: New saves keep coming in, and every one makes it start over. Stop sallimmang, copy again, and start it. Nothing was copied.

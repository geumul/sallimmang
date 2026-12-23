# Screen reader check for the admin

A person runs this on a real screen reader, with the admin open in a browser, and writes down what they hear.
Nothing here is automated. The tests check the markup; this checks what a person hears and finds. It comes from #36.

Nobody who relies on a screen reader has run it yet. We don't hold "done" for it, and we don't say the admin has been heard by a real user until one has.

## What you need

- A running admin: `SALLIMMANG_PASSWORD=<pick one> npm start`, then open <http://127.0.0.1:3000/admin>.
- A screen reader. NVDA with Chrome on Windows (free), or VoiceOver with Safari on a Mac.
- Something to keep notes in. Write down every place you stopped, even for a second.
- A file to load: save the types from the admin first, under **Save all types to a file**.

Pick one reader and say which one in the notes, with its version and browser.

## How to move, first

Do this for ten minutes before the tasks. If you can't do these, stop and write that down; the tasks will not tell you anything.

- Headings: jump between them (NVDA `H`, VoiceOver `VO` + `Cmd` + `H`). Every page has one `h1` that says where you are.
- Landmarks: the admin menu is a navigation landmark named "Admin". Find it, and the main content.
- Forms: move through the boxes with Tab. Each box says its label, and says "required" when it is.
- Buttons and links: each one says what it does. "Here" and "more" on their own are a fail.

## The tasks

Each one ends with a question. Write down the answer, and where it went wrong.

### 1. Log in

1. Open `/admin/login`. Read the page title and the heading.
2. Type a wrong password and press the button.
3. **Listen:** is the wrong password said out loud, and where does the cursor end up?

### 2. Make a type with a refusal

1. From the types page, choose **Make a type**. Name it `Recipe`. Add two fields, both called `Title`: the first one text, the second one number. Tick **Required** on the second one.
2. Press **Make type**.
3. **Listen:** is the refusal read out? Is it said which box is wrong, and is the box itself said to be invalid?
4. Use the **Go to** link in the message. **Listen:** does the cursor land in the box it names?
5. Name the second field `Minutes`, keep **Required** ticked, and press **Make type** again. The type is made now, so task 3 has a `Recipe` to add to.

### 3. Add entries, one after another

1. Open the type's entries and choose **Add entry**. Fill in `Title`, leave a required box empty, and submit.
2. **Listen:** is the refusal read out, and is the box named?
3. Fix it and submit again. Then add a second entry straight after, from the blank form.
4. **Listen:** is "Added … Open it" read out? Is there a way to tell the form is blank for the next one, without looking?

After a save or a refused type the keyboard starts on the message. After adding an entry it starts in the first box, which says the "Added" line along with its label. NVDA said all of these on a test machine (#36), so if you hear nothing, that's a fail. Write down too if you hear something twice and it gets in the way.

### 4. Delete an entry

1. Open an entry and choose **Delete**.
2. **Listen:** is the confirmation read, and does it say what will be lost? Does the page name the entry?

### 5. Save and load a type file

1. From the types page, choose **Save all types to a file**, then go back.
2. Add a field `Servings` to `Recipe`, and fill it in on one entry. Save the type.
3. Choose **Load types from a file**. Pick the file from step 1. The file has no `Servings`, so the page has a removal in it, with a link to the entry that has a value in it.
4. **Listen:** the page is called "Load these types?". Is the list of changes read in order? Is the removal said, and do you know the links open in a new tab before you press one? (They say so in the sentence above the list.)
5. Press **Cancel, change nothing**. Then load the same file again and press **Load**.
6. **Listen:** is "Loaded." read out on the types page?

### 6. Make a token

1. Open **Tokens** from the menu and make one.
2. **Listen:** is the token read out in full, and is it said that it's shown only once?

## Writing it up

For each task, one line: **passed**, **passed with a gap**, or **failed**, then what you heard in your own words. Quote the words the page said if you can. Open a new issue with it, headed with the reader and its version.

Do not fix things while you run this. Write them down, then open an issue for each one, with the page, the task number and what you expected to hear.

# How the admin looks

The styles are one constant, `CSS` in `src/admin-pages.ts`. Use what's there before adding to it.

- **Buttons** are outlined unless marked `class="main"`, which fills them. `main` is for the one button that carries the
  page's task on: save, make, load, log in, send again. Deleting, removing, logging out and anything that
  saves nothing stay outlined. At most one filled button in a form.
- **Boxes** (text, password, file, dropdown, long text) fill the column and are at least 44px tall. Buttons too. The
  column is 40rem at most.
- **A red border** (`role="alert"`) is a refusal. **A green one** (`role="status"`) says something happened.
- **Words** are for somebody who doesn't code. What only a program needs (a key) goes in a closed `<details>` whose
  summary shows the value, open when a refusal is about it (`keyBox`).
- **Check a change** at 375px wide and with the keyboard alone.

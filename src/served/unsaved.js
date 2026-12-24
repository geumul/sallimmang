// Made from ../unsaved.ts, see ../script.ts. Change it there.
// Asks before an entry form with something typed or picked on it that isn't saved is left: a reload, a closed tab, or a link like
// Writing (#308). Saving or publishing, or any other press that sends the form, doesn't ask. A page the server drew from what was
// sent and not saved (a refusal, Update the lists) is marked, and is asked about however it looks. Nothing is kept in the browser
// here: keeping a copy of the words is a later part. Without this script the form works as before, with no question.
// Served with the other scripts, see script.ts.

const form = document.querySelector                 ('form.sheet[method="post"]');

// What the form holds, as text: a picked file is its name and size, so picking another one counts as a change.
function contents(of                 )         {
  return JSON.stringify(
    [...new FormData(of)].map(([name, value]) => [name, typeof value === 'string' ? value : `file:${value.name}:${value.size}`]),
  );
}

if (form) {
  // Marked by the server: nothing in it is saved, so it's a change whatever it looks like.
  const unsavedFromServer = form.hasAttribute('data-unsaved');
  let saving = false;
  let start = '';
  const snapshot = () => {
    start = contents(form);
  };
  if (document.readyState === 'complete') snapshot();
  else window.addEventListener('load', snapshot, { once: true });

  // Any press that sends the form is the answer, so it isn't asked again. A form that's refused comes back as a new page anyway.
  // On window, so it runs after the form's own listeners: a script that stops the send (names.ts, with a name half typed) isn't a save.
  window.addEventListener('submit', (event) => {
    if (event.target === form && !event.defaultPrevented) saving = true;
  });

  // Back to a page the browser kept (Save, then Back): it's not a submit any more. The start stays what the page first loaded
  // with, not what it shows now, so words typed on a page that was left unsaved still ask on the next leave.
  window.addEventListener('pageshow', (event) => {
    if (!event.persisted) return;
    saving = false;
  });

  window.addEventListener('beforeunload', (event) => {
    if (saving || start === '') return;
    if (!unsavedFromServer && contents(form) === start) return;
    event.preventDefault();
    event.returnValue = '';
  });
}

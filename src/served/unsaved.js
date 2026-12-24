// Made from ../unsaved.ts, see ../script.ts. Change it there.
// Asks before an entry form with something typed or picked on it is left: a reload, a closed tab, or a link like Writing (#308).
// Saving or publishing, or any other press that sends the form, doesn't ask. Nothing is kept in the browser here: keeping a copy
// of the words is a later part. Without this script the form works as before, with no question.
// Served with the other scripts, see script.ts.

const form = document.querySelector                 ('form.sheet[method="post"]');

// What the form holds, as text: a picked file is its name and size, so picking another one counts as a change.
function contents(of                 )         {
  return JSON.stringify(
    [...new FormData(of)].map(([name, value]) => [name, typeof value === 'string' ? value : `file:${value.name}:${value.size}`]),
  );
}

if (form) {
  let saving = false;
  let start = '';
  const snapshot = () => {
    start = contents(form);
  };
  if (document.readyState === 'complete') snapshot();
  else window.addEventListener('load', snapshot, { once: true });

  // Any press that sends the form is the answer, so it isn't asked again. A form that's refused comes back as a new page anyway.
  form.addEventListener('submit', () => {
    saving = true;
  });

  window.addEventListener('beforeunload', (event) => {
    if (saving || start === '' || contents(form) === start) return;
    event.preventDefault();
    event.returnValue = '';
  });
}

// Made from ../unsaved.ts, see ../script.ts. Change it there.
// Asks before an entry form with something typed or picked on it that isn't saved is left: a reload, a closed tab, or a link like
// Writing (#308). Saving or publishing, or any other press that sends the form, doesn't ask. A page the server drew from what was
// sent and not saved (a refusal, Update the lists, Get them back) is marked, and is asked about however it looks.
//
// The words are also kept in this browser (#308, part 2), under the person who typed them and the address of the form. They're
// offered back when the form is opened again, and they're gone on save, publish, Log out, when they're turned down, and after a
// week. Each login has its own copy: somebody else's login doesn't see it. Only the words and the picks are kept, never a picture.
// The server decides what a restored page means: "Get them back" sends the words back as Update the lists does, so a clash is
// still refused on save. Without this script the form works as before: no question, and no copy.
// Served with the other scripts, see script.ts.

const form = document.querySelector                 ('form.sheet[method="post"]');

// Kept copies are `sallimmang-words:<person>.<session>|<address of the form>`. A session is one login: a new one never sees the
// copy of the last.
const KEPT = 'sallimmang-words:';
const WEEK = 7 * 24 * 60 * 60 * 1000;

// What the form holds, as text: a picked file is its name and size, so picking another one counts as a change.
function contents(of                 )         {
  return JSON.stringify(
    [...new FormData(of)].map(([name, value]) => [name, typeof value === 'string' ? value : `file:${value.name}:${value.size}`]),
  );
}

// Not words: what the server sends back as it was drawn, and the buttons. A picture's file is never a word.
function notWords(name        )          {
  return ['version', 'id', 'w', 'live', 'lists', 'find', 'publish', 'restore'].includes(name) || /^(was|had|k|l|m|r)_/.test(name);
}

function wordsOf(of                 )                     {
  return [...new FormData(of)].flatMap(([name, value])                     => (typeof value === 'string' && !notWords(name) ? [[name, value]] : []));
}



function keptKeys()           {
  try {
    return Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i) ?? '').filter((key) => key.startsWith(KEPT));
  } catch {
    return [];
  }
}

function readKept(key        )                   {
  try {
    const kept = JSON.parse(localStorage.getItem(key) ?? 'null')               ;
    return kept && typeof kept.at === 'number' && Array.isArray(kept.words) ? kept : undefined;
  } catch {
    return undefined;
  }
}

function writeKept(key        , kept      )       {
  try {
    localStorage.setItem(key, JSON.stringify(kept));
  } catch {
    // Full or not allowed: the form still works, without the copy.
  }
}

function removeKept(key        )       {
  try {
    localStorage.removeItem(key);
  } catch {
    // Nothing to remove.
  }
}

// The person and the login a key belongs to: everything before the address.
const ownerOf = (key        )         => key.slice(KEPT.length, key.indexOf('|'));

// Copies a week old, and the copies of an earlier login of the same person, go whenever a form opens.
function sweep(login        )       {
  const [person] = login.split('.');
  for (const key of keptKeys()) {
    const kept = readKept(key);
    const owner = ownerOf(key);
    if (kept === undefined || Date.now() - kept.at > WEEK || (owner.split('.')[0] === person && owner !== login)) removeKept(key);
  }
}

if (form) {
  // Marked by the server: nothing in it is saved, so it's a change whatever it looks like.
  const unsavedFromServer = form.hasAttribute('data-unsaved');
  // Who's logged in, and the login: absent for the server password, which isn't a person, so nothing is kept.
  const login = form.dataset.keep;
  const where = login === undefined ? undefined : `${KEPT}${login}|${form.getAttribute('action') ?? ''}`;
  let saving = false;
  let start = '';
  let startWords = '';
  // While the offer of kept words is up, the copy stays as it is until they answer: one stray letter shouldn't replace it.
  let offering = false;
  const snapshot = () => {
    start = contents(form);
    startWords = JSON.stringify(wordsOf(form));
  };

  // The copy is what's typed, while it differs from what was loaded. A page the server drew unsaved is always kept.
  const keepCopy = () => {
    if (where === undefined || offering) return;
    const words = wordsOf(form);
    if (!unsavedFromServer && JSON.stringify(words) === startWords) removeKept(where);
    else writeKept(where, { at: Date.now(), words });
  };
  // Every change, not after a pause: a page left a moment after typing keeps the last of it.
  form.addEventListener('input', keepCopy);
  form.addEventListener('change', keepCopy);

  // Fills the form with the kept words, as they were, for the server to draw again. Picks and choices come along with the words.
  const fill = (words                    ) => {
    const given = new Map                  ();
    for (const [name, value] of words) given.set(name, [...(given.get(name) ?? []), value]);
    for (const control of Array.from(form.elements)) {
      if (!(control instanceof HTMLInputElement || control instanceof HTMLTextAreaElement || control instanceof HTMLSelectElement)) continue;
      const name = control.name;
      if (name === '' || notWords(name) || control.type === 'file' || control.type === 'submit' || control.type === 'button') continue;
      const values = given.get(name);
      if (control instanceof HTMLInputElement && (control.type === 'checkbox' || control.type === 'radio')) {
        control.checked = values?.includes(control.value) ?? false;
      } else if (values !== undefined) {
        control.value = values[0] ?? '';
      }
    }
  };

  // Offered when there are words kept that the form doesn't have. Turning them down, or the first change, takes the question away.
  const offer = () => {
    if (where === undefined || unsavedFromServer) return;
    const kept = readKept(where);
    if (kept === undefined) return;
    if (Date.now() - kept.at > WEEK || JSON.stringify(kept.words) === JSON.stringify(wordsOf(form))) {
      removeKept(where);
      return;
    }
    // `form.id` is no good here: the form has a box named id, which is what that property finds.
    if (!form.getAttribute('id')) form.setAttribute('id', 'entry-form');
    const line = document.createElement('div');
    line.id = 'kept-offer';
    line.setAttribute('role', 'status');
    const said = document.createElement('p');
    said.textContent = `Words typed here on ${new Date(kept.at).toLocaleString()} weren't saved. Get them back?`;
    const back = document.createElement('button');
    back.type = 'submit';
    back.name = 'restore';
    back.value = '1';
    back.setAttribute('form', form.getAttribute('id') ?? '');
    back.textContent = 'Get them back';
    back.addEventListener('click', () => {
      offering = false;
      fill(kept.words);
    });
    const turn = document.createElement('button');
    turn.type = 'button';
    turn.textContent = 'Throw them away';
    turn.addEventListener('click', () => {
      offering = false;
      removeKept(where);
      line.remove();
    });
    line.append(said, back, ' ', turn);
    form.before(line);
    offering = true;
  };

  const begin = () => {
    snapshot();
    if (where === undefined) return;
    sweep(login );
    if (unsavedFromServer) keepCopy();
    else offer();
  };
  if (document.readyState === 'complete') begin();
  else window.addEventListener('load', begin, { once: true });

  // Any press that sends the form is the answer, so it isn't asked again. A form that's refused comes back as a new page anyway.
  // On window, so it runs after the form's own listeners: a script that stops the send (names.ts, with a name half typed) isn't a save.
  window.addEventListener('submit', (event) => {
    if (event.target === form && !event.defaultPrevented) {
      saving = true;
      // Saved, or about to be: the copy goes. Pressing Get them back, Update the lists or Find keeps it until the page says.
      const by = (event               ).submitter?.getAttribute('name') ?? '';
      if (where !== undefined && !['restore', 'lists', 'find'].includes(by)) removeKept(where);
    }
  });

  // Log out, from any page of the admin that has this form on it: this login's words go, and nothing is asked about.
  window.addEventListener('submit', (event) => {
    const target = event.target                          ;
    if (login === undefined || event.defaultPrevented || target?.getAttribute('action') !== '/admin/logout') return;
    saving = true;
    const person = login.split('.')[0];
    for (const key of keptKeys()) if (ownerOf(key).split('.')[0] === person) removeKept(key);
  });

  // Back to a page the browser kept (Save, then Back): it's not a submit any more. The start stays what the page first loaded
  // with, not what it shows now, so words typed on a page that was left unsaved still ask on the next leave.
  window.addEventListener('pageshow', (event) => {
    if (!event.persisted) return;
    saving = false;
  });

  window.addEventListener('beforeunload', (event) => {
    if (!saving) keepCopy();
    if (saving || start === '') return;
    if (!unsavedFromServer && contents(form) === start) return;
    event.preventDefault();
    event.returnValue = '';
  });
}

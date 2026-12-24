// Asks before an entry form with something typed or picked on it that isn't saved is left: a reload, a closed tab, or a link like
// Writing (#308). Saving or publishing, or any other press that sends the form, doesn't ask. A page the server drew from what was
// sent and not saved (a refusal, Update the lists, Get them back) is marked, and is asked about however it looks.
//
// The words are also kept in this browser (#308, part 2), under the person who typed them, the address of the form and the page.
// Each page writes and removes only its own copy. They're offered back when a form is opened, and they're gone once the form they
// were typed in holds them (saved or handed back), on Log out, when they're turned down, and after a week. A copy that was sent and
// may not have reached the server stays until the form holds it too. A new login of the same person is offered the copies, and
// somebody else never is. Only the words and the picks are kept, never a picture.
// A copy also keeps the marks the form was opened on, and the names of the boxes it had, so "Get them back" changes only the boxes
// that were opened, and a clash is still refused on save. Without this script the form works as before: no question, and no copy.
// Served with the other scripts, see script.ts.

const form = document.querySelector<HTMLFormElement>('form.sheet[method="post"]');

// Kept copies are `sallimmang-words:<person>|<address of the form>`.
const KEPT = 'sallimmang-words:';
const WEEK = 7 * 24 * 60 * 60 * 1000;

// What the form holds, as text: a picked file is its name and size, so picking another one counts as a change.
function contents(of: HTMLFormElement): string {
  return JSON.stringify(
    [...new FormData(of)].map(([name, value]) => [name, typeof value === 'string' ? value : `file:${value.name}:${value.size}`]),
  );
}

// Not kept at all: the buttons, and the two boxes names.ts fills in again.
function notKept(name: string): boolean {
  return ['lists', 'find', 'publish', 'restore'].includes(name) || /^(was|had)_/.test(name);
}

// What the server sent the form as it was drawn: the version, and the marks of what each box was opened on. Kept with a copy,
// so a restored page is saved against what was opened, not against what's there now. Never counted as words.
function isMark(name: string): boolean {
  return ['version', 'id', 'w', 'live'].includes(name) || /^(k|l|m|r)_/.test(name);
}

// The strings in the form, as a copy holds them: words, marks and the buttons' names left out.
function pairsOf(of: HTMLFormElement): [string, string][] {
  return [...new FormData(of)].flatMap(([name, value]): [string, string][] => (typeof value === 'string' && !notKept(name) ? [[name, value]] : []));
}

// What was typed or picked: the words, without the marks.
const wordsIn = (pairs: [string, string][]): [string, string][] => pairs.filter(([name]) => !isMark(name));
const wordsOf = (of: HTMLFormElement): [string, string][] => wordsIn(pairsOf(of));

// The version the form was opened on. A copy from an add form has none, and so never counts as saved by a later one.
const stampOf = (of: HTMLFormElement): string => {
  const sent = new FormData(of);
  return JSON.stringify([sent.get('version'), sent.get('w')]);
};

// The names of every box on the form, as it was drawn. A box added since the copy was made isn't touched by it.
function namesOf(of: HTMLFormElement): string[] {
  return [...new Set(Array.from(of.elements).map((control) => (control as HTMLInputElement).name ?? ''))].filter(
    (name) => name !== '' && !notKept(name),
  );
}

type Kept = {
  at: number;
  words: [string, string][];
  // What the form was opened on: its version and the boxes it had.
  stamp: string;
  names: string[];
  // Set when the form was sent with the copy in it. The send may not have reached the server.
  sent?: boolean;
};

function keptKeys(): string[] {
  try {
    return Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i) ?? '').filter((key) => key.startsWith(KEPT));
  } catch {
    return [];
  }
}

function readKept(key: string): Kept | undefined {
  try {
    const kept = JSON.parse(localStorage.getItem(key) ?? 'null') as Kept | null;
    return kept && typeof kept.at === 'number' && Array.isArray(kept.words) && typeof kept.stamp === 'string' && Array.isArray(kept.names)
      ? kept
      : undefined;
  } catch {
    return undefined;
  }
}

function writeKept(key: string, kept: Kept): void {
  try {
    localStorage.setItem(key, JSON.stringify(kept));
  } catch {
    // Full or not allowed: the form still works, without the copy.
  }
}

function removeKept(key: string): void {
  try {
    localStorage.removeItem(key);
  } catch {
    // Nothing to remove.
  }
}

// A key is `<person>|<address>|<page>`: the person is everything before the first bar, the page everything after the last.
const ownerOf = (key: string): string => key.slice(KEPT.length, key.indexOf('|'));
const addressOf = (key: string): string => key.slice(key.indexOf('|') + 1, key.lastIndexOf('|'));

// This page's own copy is named by a random id made when the page loads, so a page never writes another page's copy.
function pageId(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(8)), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

// Whether the form holds every word of a copy: then what the copy has is saved, or was handed back, and the copy has nothing to add.
function holds(kept: Kept, of: HTMLFormElement): boolean {
  const have = new Set(wordsOf(of).map((pair) => JSON.stringify(pair)));
  return wordsIn(kept.words).every((pair) => have.has(JSON.stringify(pair)));
}

// Copies a week old, or that can't be read, go whenever a form opens.
function sweep(): void {
  for (const key of keptKeys()) {
    const kept = readKept(key);
    if (kept === undefined || Date.now() - kept.at > WEEK) removeKept(key);
  }
}

// Which page's copy this tab sent last. The words can't tell: what's on the entry after a save may be somebody else's, in a box
// both have changed, and an older copy that never arrived may be the same but for that box.
const SENT = 'sallimmang-sent';

function lastSent(key?: string): string | null {
  try {
    if (key !== undefined) sessionStorage.setItem(SENT, key);
    return sessionStorage.getItem(SENT);
  } catch {
    return null;
  }
}

// The address after a save says so: `added` is the new entry, `saved` and `back` are said on the entry's own page. The copy this tab
// sent last is the one that landed, so it goes, and any other that was sent stays. Said once: a reload of the address isn't a save.
function landed(person: string): void {
  const here = new URL(location.href);
  const at = here.searchParams;
  const own = /\/entries\/([^/]+)$/.exec(here.pathname)?.[1];
  // A fix to what's published was typed on a page of its own (#356).
  const fixed = at.get('back') === 'fixed';
  const saved = at.get('added') ?? (at.has('saved') || fixed || ['unpublished', 'published', 'again', 'againSaved'].includes(at.get('back') ?? '') ? own : undefined);
  if (saved === undefined) return;
  for (const key of keptKeys()) {
    const kept = readKept(key);
    if (kept?.sent !== true || ownerOf(key) !== person) continue;
    // An add's copy has the id the entry was saved under: that save landed, whatever the form shows now.
    const added = kept.words.some(([name, value]) => name === 'id' && value === saved);
    const edited = addressOf(key).endsWith(`/entries/${saved}${fixed ? '/published' : ''}`) && key === lastSent();
    if (added || edited) removeKept(key);
  }
  for (const name of ['added', 'saved', 'back']) at.delete(name);
  history.replaceState(history.state, '', here);
}

if (form) {
  // Marked by the server: nothing in it is saved, so it's a change whatever it looks like.
  const unsavedFromServer = form.hasAttribute('data-unsaved');
  // The person, when there is one: the server password isn't a person, so nothing is kept.
  const person = form.dataset.keep;
  const address = form.getAttribute('action') ?? '';
  // This page's own copy. A new entry's form has the id it will be saved under, not a version.
  const where = person === undefined ? undefined : `${KEPT}${person}|${address}|${pageId()}`;
  const adding = form.querySelector('[name=id]') !== null;
  let saving = false;
  // The page's own copy was there when it was sent: if it is gone when the browser brings the page back, the send landed.
  let sentOwn = false;
  let start = '';
  let startWords = '';
  const snapshot = () => {
    start = contents(form);
    startWords = JSON.stringify(wordsOf(form));
  };

  const copyOf = (): Kept => ({ at: Date.now(), words: pairsOf(form), stamp: stampOf(form), names: namesOf(form) });

  // The page's copy is what's typed, while it differs from what was loaded. A page the server drew unsaved is always kept.
  const keepCopy = () => {
    if (where === undefined || saving) return;
    if (!unsavedFromServer && JSON.stringify(wordsOf(form)) === startWords) removeKept(where);
    else writeKept(where, copyOf());
  };
  // Every change, not after a pause: a page left a moment after typing keeps the last of it.
  form.addEventListener('input', keepCopy);
  form.addEventListener('change', keepCopy);

  // Other copies of this person's form at this address that the form already holds are saved or handed back: they go. The page's
  // own copy is never judged here, and an add's copy is judged by `landed`.
  const dropSaved = () => {
    if (where === undefined) return;
    for (const key of keptKeys()) {
      if (key === where || ownerOf(key) !== person || addressOf(key) !== address) continue;
      const kept = readKept(key);
      if (kept === undefined || holds(kept, form)) removeKept(key);
    }
  };

  // Fills the boxes the copy was opened with, from the copy, for the server to draw again. Picks and choices come along with the
  // words, and the marks of what was opened, so a box someone else changed since is only a change if the copy changed it.
  const fill = (kept: Kept) => {
    const given = new Map<string, string[]>();
    for (const [name, value] of kept.words) given.set(name, [...(given.get(name) ?? []), value]);
    for (const control of Array.from(form.elements)) {
      if (!(control instanceof HTMLInputElement || control instanceof HTMLTextAreaElement || control instanceof HTMLSelectElement)) continue;
      const name = control.name;
      if (name === '' || notKept(name) || !kept.names.includes(name)) continue;
      if (control.type === 'file' || control.type === 'submit' || control.type === 'button') continue;
      const values = given.get(name);
      if (control instanceof HTMLInputElement && (control.type === 'checkbox' || control.type === 'radio')) {
        control.checked = values?.includes(control.value) ?? false;
      } else if (values !== undefined) {
        control.value = values[0] ?? '';
      }
    }
  };

  // Offers one copy. Turning it down removes it and offers the next copy of this person's, if there is one.
  const offer = (key: string, kept: Kept) => {
    // `form.id` is no good here: the form has a box named id, which is what that property finds.
    if (!form.getAttribute('id')) form.setAttribute('id', 'entry-form');
    const line = document.createElement('div');
    line.id = 'kept-offer';
    line.setAttribute('role', 'status');
    const said = document.createElement('p');
    const when = new Date(kept.at).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
    if (kept.sent !== true) {
      said.textContent = `Words typed here on ${when} weren't saved. Get them back?`;
    } else if (adding) {
      // Sent, and the page that came back doesn't say it landed: it may be in Writing already, so the first thing is to look.
      said.append(`Words typed here on ${when} may not have been saved. Look in `);
      const writing = document.createElement('a');
      writing.href = '/admin';
      writing.target = '_blank';
      writing.rel = 'noopener';
      writing.textContent = 'Writing (opens in a new tab)';
      said.append(writing, ' first, so you don\'t add it twice.');
    } else {
      said.textContent = `Words typed here on ${when} may not have been saved. Get them back?`;
    }
    const actions = document.createElement('p');
    actions.className = 'actions';
    const back = document.createElement('button');
    back.type = 'submit';
    back.name = 'restore';
    back.value = '1';
    back.setAttribute('form', form.getAttribute('id') ?? '');
    back.textContent = 'Get them back';
    back.addEventListener('click', () => fill(kept));
    const turn = document.createElement('button');
    turn.type = 'button';
    turn.textContent = 'Throw them away';
    turn.addEventListener('click', () => {
      removeKept(key);
      line.remove();
      offerNext();
      // Focus goes to the form, so Tab reaches its first box and a phone keyboard doesn't jump.
      form.setAttribute('tabindex', '-1');
      form.focus();
    });
    actions.append(back, turn);
    line.append(said, actions);
    form.before(line);
  };

  // Offers the newest copy of this person's at this address, if the form doesn't hold it. Returns whether one was offered.
  function offerNext(): boolean {
    if (where === undefined) return false;
    dropSaved();
    const next = keptKeys()
      .filter((key) => key !== where && ownerOf(key) === person && addressOf(key) === address)
      .flatMap((key) => {
        const kept = readKept(key);
        return kept === undefined ? [] : [{ key, kept }];
      })
      .sort((a, b) => b.kept.at - a.kept.at)[0];
    if (next === undefined) return false;
    offer(next.key, next.kept);
    return true;
  }

  const begin = () => {
    snapshot();
    if (where === undefined) return;
    sweep();
    if (unsavedFromServer) keepCopy();
    landed(person ?? '');
    offerNext();
  };
  if (document.readyState === 'complete') begin();
  else window.addEventListener('load', begin, { once: true });

  // Any press that sends the form is the answer, so it isn't asked again. A form that's refused comes back as a new page anyway.
  // On window, so it runs after the form's own listeners: a script that stops the send (names.ts, with a name half typed) isn't a save.
  // A copy isn't removed here: the send may not reach the server (a dropped phone). It's marked sent, and dropped when the form that
  // comes back holds its words (`landed`, or the next page's check). Only the page's own copy is marked: an offer that's still up
  // isn't what was sent, and it stays as it was.
  window.addEventListener('submit', (event) => {
    if (event.target === form && !event.defaultPrevented) {
      saving = true;
      const by = (event as SubmitEvent).submitter?.getAttribute('name') ?? '';
      if (where === undefined || ['restore', 'lists', 'find'].includes(by)) return;
      lastSent(where);
      const kept = readKept(where);
      if (kept !== undefined) {
        writeKept(where, { ...kept, sent: true });
        sentOwn = true;
      }
    }
  });

  // Log out, from any page of the admin that has this form on it: this person's words go, and nothing is asked about.
  window.addEventListener('submit', (event) => {
    const target = event.target as HTMLFormElement | null;
    if (person === undefined || event.defaultPrevented || target?.getAttribute('action') !== '/admin/logout') return;
    saving = true;
    for (const key of keptKeys()) if (ownerOf(key) === person) removeKept(key);
  });

  // Back to a page the browser kept (Save, then Back): it's not a submit any more. If its own copy was sent and is gone, the save
  // landed and the page shows what was saved, so that is the start. Otherwise the start stays what the page first loaded with.
  window.addEventListener('pageshow', (event) => {
    if (!event.persisted) return;
    saving = false;
    if (sentOwn && (where === undefined || readKept(where) === undefined)) snapshot();
    sentOwn = false;
  });

  window.addEventListener('beforeunload', (event) => {
    keepCopy();
    if (saving || start === '') return;
    if (!unsavedFromServer && contents(form) === start) return;
    event.preventDefault();
    event.returnValue = '';
  });
}

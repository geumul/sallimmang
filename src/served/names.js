// Made from ../names.ts, see ../script.ts. Change it there.
// The box a name is typed in, where there's a lot to pick a reference from (#238). It takes the place of the dropdown or of
// Find, and is served as calendar.ts is, see script.ts.
//
// Only what's pressed is the answer, never what's typed. The dropdown or Find stays on the page underneath, hidden and
// switched off so that only one of the two is sent, and it's what's left when asking doesn't work.



// Said only when it takes this long: for a minute or two after a start every name is read.
const LOOKING_AFTER = 600;

export function matchesLine(words        , found        , more         , target        )         {
  if (words.trim() === '') return `The ${found} newest. Type to find another.`;
  if (found === 0) return `No ${target} has "${words.trim()}" in its name.`;
  return more ? `More than ${found}. Add a word to narrow it.` : `${found} found.`;
}

function make                                         (tag     , attributes                         = {}, ...children                   ) {
  const element = document.createElement(tag);
  for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value);
  element.append(...children);
  return element;
}

// A button that isn't type=button would send the form.
function button(attributes                        , text        , pressed            )                    {
  const made = make('button', { type: 'button', ...attributes }, text);
  made.addEventListener('click', pressed);
  return made;
}

const idOf = (element         , id                )       => {
  if (id === false) element.removeAttribute('id');
  else element.id = id;
};

function pickerFor(holder             )       {
  const { names: address, key, label, target } = holder.dataset                          ;
  const around = holder.closest             ('fieldset, .named') ;
  const form = holder.closest('form') ;
  const select = holder.querySelector('select');
  const plain = holder.querySelector             ('[data-plain]');
  const controls = select ? [select] : [...plain .querySelectorAll                                      ('input, button')];
  const first = select ?? plain .querySelector                  (`input[name="q_${key}"]`) ;
  const id = first.id;
  const [keptId, keptName] = [`p_${key}`, `pn_${key}`].map((name) => holder.querySelector                  (`input[name="${name}"]`) )                                        ;

  const answered = select ? select.selectedOptions[0] : plain .querySelector                  ('input[type=radio]:checked');
  let picked                    = answered?.value
    ? { id: answered.value, name: (select ? answered : answered.parentElement ).textContent .trim() }
    : undefined;
  let changing = false;

  // Without the line that says what Find found: there's none of that here.
  const described = (first.getAttribute('aria-describedby') ?? '').split(' ').filter((one) => one !== '' && one !== `${id}-found`);
  const tied                         = described.length === 0 ? {} : { 'aria-describedby': described.join(' ') };

  const who = make('span', { id: `${id}-who` });
  const change = button({ 'aria-label': `Change ${label}`, 'aria-describedby': [who.id, ...described].join(' ') }, 'Change', () => {
    changing = true;
    box.value = '';
    render();
    box.focus();
  });
  const chosen = make('div', { class: 'chosen' }, who, change);
  const box = make('input', { type: 'text', autocomplete: 'off', maxlength: '200', enterkeyhint: 'search', placeholder: 'Type part of a name', ...tied });
  // A dropdown has a label of its own. Find's box had other words.
  if (!select) box.setAttribute('aria-label', label );
  if (first.getAttribute('aria-invalid')) box.setAttribute('aria-invalid', 'true');
  const list = make('ul');
  list.hidden = true;
  // There from the start and only its words change, or a screen reader doesn't say them.
  const said = make('p', { class: 'said', role: 'status' });
  const retry = make('button', { type: 'submit', name: 'find', value: key  }, 'Find');
  retry.hidden = true;
  const keep = button({}, '', () => kept());
  const none = button({}, `No ${label}`, () => pick(undefined));
  const keeps = make('p', { class: 'keep' }, keep, none);
  const sent = make('input', { type: 'hidden', name: `f_${key}` });
  // Find's alone: there the form has its Save first. Without that, Enter in another box would press this one, hidden or not.
  const widget = make('div', { class: 'names' }, chosen, box, list, said, ...(select ? [] : [retry]), keeps, sent);

  const render = () => {
    const has = picked !== undefined && !changing;
    holder.hidden = true;
    for (const control of controls) control.disabled = true;
    idOf(first, false);
    sent.disabled = false;
    sent.value = picked?.id ?? '';
    chosen.hidden = !has;
    box.hidden = has;
    keeps.hidden = has || picked === undefined;
    who.textContent = picked?.name ?? '';
    keep.textContent = `Keep ${picked?.name ?? ''}`;
    idOf(box, !has && id);
    idOf(change, has && id);
    if (after) after.hidden = true;
  };

  // The words the list is for, and the ones being asked about.
  let shown                    ;
  let asking                    ;
  let asked = 0;
  let abort                             ;
  // Enter was pressed before the answer came: the keyboard goes to the first match when it does.
  let wantFirst = false;
  // Save was pressed with words in the box and nothing picked.
  let notYet = false;

  const say = (text        ) => {
    const line = notYet ? `Not saved yet. Pick one from the list, or empty the box. ${text}` : text;
    if (said.textContent !== line) said.textContent = line;
  };
  const close = () => {
    asked++;
    abort?.abort();
    shown = asking = undefined;
    wantFirst = notYet = false;
    list.hidden = true;
    list.replaceChildren();
    said.textContent = '';
    // What a failed look put up.
    retry.hidden = true;
    box.removeAttribute('name');
  };
  const kept = () => {
    changing = false;
    close();
    box.value = '';
    render();
    change.focus();
  };
  const pick = (now                   ) => {
    picked = now;
    changing = false;
    // For Back, when the browser has to fetch the page again.
    keptId.value = now?.id ?? 'none';
    keptName.value = now?.name ?? '';
    close();
    box.value = '';
    render();
    sent.dispatchEvent(new Event('change', { bubbles: true }));
    (now ? change : box).focus();
  };

  const failed = () => {
    close();
    if (!select) {
      // Find, the old way: the words are sent along, and the page comes back with what has them.
      box.name = `q_${key}`;
      retry.hidden = false;
      said.textContent = "Couldn't look just now. Press Find to try the other way.";
      return;
    }
    // The dropdown has every name.
    if (picked && ![...select.options].some((option) => option.value === picked .id)) select.add(new Option(picked.name, picked.id));
    select.value = picked?.id ?? '';
    select.disabled = false;
    select.id = id;
    sent.disabled = true;
    holder.hidden = false;
    for (const gone of [chosen, box, list, keeps]) gone.hidden = true;
    box.removeAttribute('id');
    change.removeAttribute('id');
    box.value = '';
    if (after) after.hidden = false;
    said.textContent = "Couldn't look just now. Pick from the list instead.";
    select.focus();
  };

  const look = async () => {
    const words = box.value;
    const mine = ++asked;
    abort?.abort();
    abort = new AbortController();
    asking = words;
    // A phone's keyboard would cover what's found.
    if (list.hidden && said.textContent === '' && matchMedia('(max-width: 30rem)').matches) around.scrollIntoView();
    const slow = setTimeout(() => {
      // What's there is for other words.
      list.hidden = true;
      say('Looking…');
    }, LOOKING_AFTER);
    try {
      // Logged out, it's sent to the login page, and that's no answer.
      const reply = await fetch(`${address}q=${encodeURIComponent(words)}`, { signal: abort.signal, redirect: 'error' });
      if (!reply.ok) throw new Error(String(reply.status));
      const { found, more } = (await reply.json())                                     ;
      if (mine !== asked) return;
      list.replaceChildren(...found.map((match) => make('li', {}, button({}, match.name, () => pick(match)))));
      list.hidden = found.length === 0;
      shown = words;
      asking = undefined;
      retry.hidden = true;
      box.removeAttribute('name');
      say(matchesLine(words, found.length, more, target ));
      if (wantFirst) list.querySelector('button')?.focus();
      wantFirst = false;
    } catch {
      if (mine === asked) failed();
    } finally {
      clearTimeout(slow);
    }
  };

  box.addEventListener('input', () => {
    notYet = false;
    void look();
  });
  box.addEventListener('click', () => {
    if (list.hidden) void look();
  });
  box.addEventListener('keydown', (event) => {
    // Enter that ends a Korean or Japanese word is for the keyboard, not for us.
    if (event.isComposing || (event.key !== 'Enter' && event.key !== 'ArrowDown')) return;
    // Enter here never saves the entry.
    event.preventDefault();
    const match = list.hidden || shown !== box.value ? null : list.querySelector('button');
    if (match) return match.focus();
    if (event.key === 'Enter') wantFirst = true;
    if (asking !== box.value) void look();
  });
  list.addEventListener('keydown', (event) => {
    // Held down in the box, Enter would get here and pick.
    if (event.key === 'Enter' && event.repeat) return event.preventDefault();
    if (event.altKey || event.ctrlKey || event.metaKey || (event.key !== 'ArrowDown' && event.key !== 'ArrowUp')) return;
    event.preventDefault();
    const matches = [...list.querySelectorAll('button')];
    const next = matches.indexOf(event.target                     ) + (event.key === 'ArrowDown' ? 1 : -1);
    if (next < 0) box.focus();
    else matches[next]?.focus();
  });
  widget.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || event.isComposing) return;
    if (changing) {
      event.preventDefault();
      kept();
    } else if (!list.hidden) {
      event.preventDefault();
      close();
      box.focus();
    }
  });
  // Words in the box look like an answer and aren't one, whether nothing is picked or another is about to be.
  form.addEventListener('submit', (event) => {
    const name = (event.submitter                            )?.name;
    if ((picked && !changing) || box.value.trim() === '' || box.name !== '' || name === 'find' || name === 'lists' || name === 'restore') return;
    event.preventDefault();
    notYet = true;
    box.focus();
    void look();
  });

  const autofocus = first.autofocus;
  holder.after(widget);
  // The line break under a dropdown would leave a gap under what's in its place.
  const after = widget.nextElementSibling?.tagName === 'BR' ? (widget.nextElementSibling               ) : undefined;
  const error = plain?.querySelector(`[id="${id}-error"]`);
  if (error) widget.after(error);
  render();
  if (autofocus) (picked ? change : box).focus();
  // By now the browser has put back what the two hidden boxes held, if this is Back.
  window.addEventListener('pageshow', () => {
    if (keptId.value === '' || keptId.value === (picked?.id ?? 'none')) return;
    picked = keptId.value === 'none' ? undefined : { id: keptId.value, name: keptName.value };
    changing = false;
    render();
  });
}

function start()       {
  for (const holder of document.querySelectorAll             ('[data-names]')) pickerFor(holder);
  // With no dropdown of names left there's nothing to update. One that's left has its "Add to" link next to it.
  const lists = document.querySelector                   ('button[name=lists]');
  // Taken off, not hidden: what a button looks like wins over `hidden`.
  if (lists && !lists.form .querySelector('select ~ a[target=_blank]')) lists.remove();
}

if (typeof document !== 'undefined') start();

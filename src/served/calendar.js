// Made from ../calendar.ts, see ../script.ts. Change it there.
// The calendar under a date box (#238). With box.ts, the only thing in the admin that runs in the browser: src/served has it
// with its types taken off, see script.ts.
//
// The box stays a plain text box and is what's sent. Not the browser's own date box: that sends nothing for a day it refuses,
// and the saved date is wiped without a word. So nothing is written in the box until a day is pressed.

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const WEEK = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

// A day is a midnight in UTC: a clock that skips or repeats an hour, or a whole day, has no part in which day comes next.
// The month and the day may be past their ends: month 12 is next January, and day 0 the last of the month before.
export function dayOf(year        , month        , day        )       {
  const date = new Date(0);
  // Not Date.UTC, which takes the year 84 for 1984.
  date.setUTCFullYear(year, month, day);
  return date;
}

// Monday is 0.
const weekday = (date      )         => (date.getUTCDay() + 6) % 7;

const daysIn = (year        , month        )         => dayOf(year, month + 1, 0).getUTCDate();

export function written(date      )         {
  const two = (number        ) => String(number).padStart(2, '0');
  return `${String(date.getUTCFullYear()).padStart(4, '0')}-${two(date.getUTCMonth() + 1)}-${two(date.getUTCDate())}`;
}

export function saidAs(date      )         {
  return `${WEEK[weekday(date)]} ${date.getUTCDate()} ${MONTHS[date.getUTCMonth()]} ${date.getUTCFullYear()}`;
}

// The day in a box, to open on. `whole` is false when only its month can be told: 1984-03, or 2026-02-31.
export function inBox(text        )                                             {
  const found = /^\s*(\d{4})-(\d{1,2})(?:-(\d{1,2}))?(?!\d)/.exec(text);
  if (!found) return undefined;
  const [year, month, day] = [Number(found[1]), Number(found[2]) - 1, Number(found[3] ?? 0)];
  if (month < 0 || month > 11) return undefined;
  const whole = day >= 1 && day <= daysIn(year, month);
  return { date: dayOf(year, month, whole ? day : 1), whole };
}

// What the box holds once a day is picked. A time that's in it stays, and none is guessed: then there's a space to write it after.
export function afterPick(text        , date      , withTime         )         {
  if (!withTime) return written(date);
  const time = /(?:^|\s|T)(\d{1,2}:\d{2})\s*$/.exec(text)?.[1];
  return `${written(date)} ${time ?? ''}`;
}

// Where a key takes the keyboard from a day. Undefined for a key that isn't for moving.
export function stepped(date      , key        , shift         )                   {
  const [year, month, day] = [date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()];
  const days = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7, Home: -weekday(date), End: 6 - weekday(date) }[key];
  const months = { PageUp: -1, PageDown: 1 }[key];
  let to      ;
  if (days !== undefined) to = dayOf(year, month, day + days);
  else if (months !== undefined) {
    const first = dayOf(year, month + months * (shift ? 12 : 1), 1);
    to = dayOf(first.getUTCFullYear(), first.getUTCMonth(), Math.min(day, daysIn(first.getUTCFullYear(), first.getUTCMonth())));
  } else return undefined;
  // A date has four digits for its year.
  return to.getUTCFullYear() < 0 || to.getUTCFullYear() > 9999 ? date : to;
}

// One open at a time.
let shut = () => {};

function calendarFor(field             )       {
  const input = field.querySelector('input') ;
  const withTime = field.dataset.calendar === 'date_time';
  const label = field.dataset.label ;
  const make =                                          (tag     , attributes                         = {}, ...children                   ) => {
    const element = document.createElement(tag);
    for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value);
    element.append(...children);
    return element;
  };
  // A button that isn't type=button would send the form.
  const button = (attributes                        , text        , pressed            ) => {
    const made = make('button', { type: 'button', ...attributes }, text);
    made.addEventListener('click', pressed);
    return made;
  };

  const opener = button({ class: 'opener', 'aria-expanded': 'false', 'aria-label': `Pick a day for ${label}` }, 'Pick a day', () => (calendar.hidden ? open() : close()));
  // These two are there from the start and only their words change, or a screen reader doesn't say them.
  const line = make('span', { class: 'picked', 'aria-live': 'polite' });
  const month = make('strong', { id: `${input.id}-month`, 'aria-live': 'polite' });
  const body = make('tbody');
  // The day the keyboard is on.
  let at      ;

  const arrow = (text        , name        , key        ) =>
    button({ 'aria-label': name }, text, () => {
      at = stepped(at, key, false) ;
      draw();
    });
  const head = make('tr', {}, ...WEEK.map((day) => make('th', { scope: 'col', abbr: day }, day.slice(0, 2))));
  const calendar = make(
    'div',
    { class: 'calendar', role: 'group', 'aria-label': `Calendar for ${label}` },
    make('div', { class: 'month' }, arrow('‹', 'Previous month', 'PageUp'), month, arrow('›', 'Next month', 'PageDown')),
    make('table', { role: 'grid', 'aria-labelledby': month.id }, make('thead', {}, head), body),
  );
  calendar.hidden = true;

  const draw = () => {
    const [year, shownMonth] = [at.getUTCFullYear(), at.getUTCMonth()];
    const title = `${MONTHS[shownMonth]} ${year}`;
    if (month.textContent !== title) month.textContent = title;
    const typed = inBox(input.value);
    const chosen = typed?.whole ? written(typed.date) : '';
    const now = new Date();
    const today = written(dayOf(now.getFullYear(), now.getMonth(), now.getDate()));
    const cells = Array.from({ length: weekday(dayOf(year, shownMonth, 1)) }, () => make('td'));
    for (let number = 1; number <= daysIn(year, shownMonth); number++) {
      const date = dayOf(year, shownMonth, number);
      // The cell is what takes the keyboard, not a button in it: on a button NVDA keeps the arrow keys for itself.
      const cell = make('td', { tabindex: number === at.getUTCDate() ? '0' : '-1', 'aria-label': saidAs(date), 'data-day': written(date) }, String(number));
      cell.addEventListener('click', () => pick(date));
      if (written(date) === chosen) cell.setAttribute('aria-selected', 'true');
      if (written(date) === today) cell.setAttribute('aria-current', 'date');
      cells.push(cell);
    }
    body.replaceChildren();
    while (cells.length > 0) body.append(make('tr', {}, ...cells.splice(0, 7)));
  };
  const onDay = () => body.querySelector                      ('td[tabindex="0"]') .focus();

  const close = () => {
    calendar.hidden = true;
    opener.setAttribute('aria-expanded', 'false');
  };
  const open = () => {
    shut();
    shut = close;
    const now = new Date();
    at = inBox(input.value)?.date ?? dayOf(now.getFullYear(), now.getMonth(), now.getDate());
    calendar.hidden = false;
    opener.setAttribute('aria-expanded', 'true');
    draw();
    onDay();
  };
  const pick = (date      ) => {
    input.value = afterPick(input.value, date, withTime);
    input.dispatchEvent(new Event('change', { bubbles: true }));
    close();
    const needsTime = input.value.endsWith(' ');
    line.textContent = `${saidAs(date)}${needsTime ? '. Now write the time after it, like 19:00.' : ''}`;
    if (!needsTime) return opener.focus();
    input.focus();
    input.setSelectionRange(input.value.length, input.value.length);
  };

  input.addEventListener('input', () => {
    line.textContent = '';
    if (calendar.hidden) return;
    at = inBox(input.value)?.date ?? at;
    draw();
  });
  body.addEventListener('keydown', (event) => {
    // Alt and an arrow is Back and Forward.
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    // A cell isn't a button: these press it.
    const cell = event.target               ;
    if ((event.key === 'Enter' || event.key === ' ') && cell.dataset.day) {
      event.preventDefault();
      // Held down on the button, Enter would open and pick in one go.
      if (!event.repeat) cell.click();
      return;
    }
    const to = stepped(at, event.key, event.shiftKey);
    if (!to) return;
    event.preventDefault();
    at = to;
    draw();
    onDay();
  });
  field.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || calendar.hidden) return;
    event.preventDefault();
    if (calendar.contains(document.activeElement)) opener.focus();
    close();
  });
  field.append(make('div', {}, opener, line, calendar));
}

function start()       {
  for (const field of document.querySelectorAll             ('[data-calendar]')) calendarFor(field);
}

if (typeof document !== 'undefined') start();

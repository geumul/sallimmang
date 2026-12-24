// A drawing of the calendar for sallimmang#238, run on the real entry form. Not the code to ship.
(() => {
  const css = `.sheet p:has(> .cal-open){display:block}.cal-open{margin-top:.35rem}.cal{margin-top:.5rem;max-width:19.25rem}.cal header{display:flex;align-items:center;justify-content:space-between;background:none;border:0}
.cal header button{min-width:2.75rem;justify-content:center;padding:0}.cal table{border-collapse:collapse;width:100%;table-layout:fixed;margin-top:.25rem}
.cal th{font-weight:400;color:var(--muted);font-size:.9rem;padding:.25rem 0}.cal td{padding:0;text-align:center}
.cal td button{width:100%;justify-content:center;padding:0;border-color:transparent;color:var(--ink);font-weight:400}
.cal td button[aria-current=date]{border-color:var(--edge);text-decoration:underline;font-weight:700}
.cal td[aria-selected=true] button{background:var(--accent);border-color:var(--accent);color:var(--on-accent);font-weight:700}
.cal-said{display:block;color:var(--muted);font-size:.9rem}`;
  document.head.appendChild(Object.assign(document.createElement('style'), { textContent: css }));
  const el = (tag, attrs = {}, ...kids) => {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
    e.append(...kids);
    return e;
  };
  const MONTHS = 'January February March April May June July August September October November December'.split(' ');
  const WEEK = 'Monday Tuesday Wednesday Thursday Friday Saturday Sunday'.split(' ');
  const day = (y, m, d) => { const t = new Date(2000, 0, 1); t.setFullYear(y, m, d); return t; };
  const iso = (t) => `${String(t.getFullYear()).padStart(4, '0')}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`;
  const said = (t) => `${WEEK[(t.getDay() + 6) % 7]} ${t.getDate()} ${MONTHS[t.getMonth()]} ${t.getFullYear()}`;
  // The day or the month typed in the box, if there's one to open on.
  const typed = (text) => {
    const m = /^\s*(\d{4})-(\d{1,2})(?:-(\d{1,2}))?/.exec(text);
    if (!m || +m[2] < 1 || +m[2] > 12) return undefined;
    const t = day(+m[1], +m[2] - 1, +(m[3] || 1));
    return t.getMonth() === +m[2] - 1 ? { t, whole: m[3] !== undefined } : { t: day(+m[1], +m[2] - 1, 1), whole: false };
  };
  let shut = () => {};
  for (const format of document.querySelectorAll('span[id$=-format]')) {
    const p = format.parentElement;
    const input = p.querySelector('input');
    if (!input || !/year-month-day/.test(format.textContent)) continue;
    const withTime = /hour:minute/.test(format.textContent);
    const label = p.querySelector('label').childNodes[0].textContent.trim();
    const open = el('button', { type: 'button', class: 'cal-open', 'aria-expanded': 'false', 'aria-label': `Pick a day for ${label}` }, 'Pick a day');
    const line = el('span', { class: 'cal-said', 'aria-live': 'polite' });
    const box = el('div', { class: 'cal', role: 'group', 'aria-label': `Calendar for ${label}` });
    box.hidden = true;
    const after = p.querySelector('span[id$=-error]') ?? input;
    after.after(el('br'), open, line, box);
    input.addEventListener('input', () => (line.textContent = ''));
    let at; // the day the keyboard is on
    const draw = (focus) => {
      const y = at.getFullYear(), m = at.getMonth();
      const picked = typed(input.value);
      const chosen = picked?.whole ? iso(picked.t) : '';
      const month = el('strong', { 'aria-live': 'polite' }, `${MONTHS[m]} ${y}`);
      const arrow = (text, name, by) => {
        const b = el('button', { type: 'button', 'aria-label': name }, text);
        b.onclick = () => { move(0, by); box.querySelector(`[aria-label="${name}"]`).focus(); };
        return b;
      };
      const head = el('tr', {}, ...WEEK.map((w) => el('th', { scope: 'col', abbr: w }, w.slice(0, 2))));
      const body = el('tbody');
      let row = el('tr');
      for (let i = 0; i < (day(y, m, 1).getDay() + 6) % 7; i++) row.append(el('td'));
      for (let d = 1; d <= day(y, m + 1, 0).getDate(); d++) {
        const t = day(y, m, d);
        const b = el('button', { type: 'button', tabindex: d === at.getDate() ? '0' : '-1', 'aria-label': said(t), 'data-day': iso(t) }, String(d));
        if (iso(t) === iso(new Date())) b.setAttribute('aria-current', 'date');
        b.onclick = () => pick(t);
        row.append(el('td', { 'aria-selected': String(iso(t) === chosen) }, b));
        if (row.children.length === 7) { body.append(row); row = el('tr'); }
      }
      if (row.children.length) body.append(row);
      box.replaceChildren(el('header', {}, arrow('‹', 'Previous month', -1), month, arrow('›', 'Next month', 1)), el('table', { role: 'grid' }, el('thead', {}, head), body));
      if (focus) box.querySelector('td button[tabindex="0"]').focus();
    };
    const move = (days, months = 0, focus = false) => {
      const d = at.getDate();
      if (months) {
        const first = day(at.getFullYear(), at.getMonth() + months, 1);
        at = day(first.getFullYear(), first.getMonth(), Math.min(d, day(first.getFullYear(), first.getMonth() + 1, 0).getDate()));
      } else at = day(at.getFullYear(), at.getMonth(), d + days);
      draw(focus);
    };
    const close = () => { box.hidden = true; open.setAttribute('aria-expanded', 'false'); };
    const pick = (t) => {
      // Only a press on a day writes anything. A time that's there stays.
      const time = withTime ? /(?:\s|T)(\d{1,2}:\d{2})\s*$/.exec(input.value)?.[1] : undefined;
      input.value = iso(t) + (withTime ? ' ' + (time ?? '') : '');
      input.dispatchEvent(new Event('change', { bubbles: true }));
      close();
      const needsTime = withTime && !time;
      line.textContent = said(t) + (needsTime ? '. Now write the time after it, like 19:00.' : '');
      if (needsTime) { input.focus(); input.setSelectionRange(input.value.length, input.value.length); }
      else open.focus();
    };
    open.onclick = () => {
      if (!box.hidden) return close();
      shut();
      shut = close;
      at = typed(input.value)?.t ?? day(new Date().getFullYear(), new Date().getMonth(), new Date().getDate());
      box.hidden = false;
      open.setAttribute('aria-expanded', 'true');
      draw(true);
    };
    box.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') { e.preventDefault(); close(); open.focus(); return; }
      if (!e.target.dataset.day) return;
      const w = (at.getDay() + 6) % 7;
      const step = { ArrowLeft: [-1], ArrowRight: [1], ArrowUp: [-7], ArrowDown: [7], Home: [-w], End: [6 - w], PageUp: [0, e.shiftKey ? -12 : -1], PageDown: [0, e.shiftKey ? 12 : 1] }[e.key];
      if (step) { e.preventDefault(); move(step[0], step[1] ?? 0, true); }
    });
  }
})();

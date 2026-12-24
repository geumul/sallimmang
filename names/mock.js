// A drawing of the name picker for sallimmang#238, run on the real entry form. Not the code to ship.
(() => {
  const css = `.pk{margin:1rem 0}.pk label{display:block;font-weight:600}.pk ul{list-style:none;margin:.35rem 0 0;padding:0;border:1px solid var(--line);border-radius:6px}
.pk li+li{border-top:1px solid var(--line)}.pk li button{width:100%;justify-content:flex-start;text-align:left;border:0;border-radius:6px;color:var(--ink);font-weight:400;padding:.4rem .6rem;overflow-wrap:anywhere}
.pk li button:focus-visible{outline:2px solid var(--accent);outline-offset:-2px}.pk .on{display:flex;gap:.5rem;align-items:center;flex-wrap:wrap}.pk .who{min-width:0;overflow-wrap:anywhere}
.sheet .pk .said{color:var(--muted);font-size:.9rem;margin:.25rem 0 0;padding:0;border:0;background:none}.pk .keep{margin-top:.5rem;display:flex;gap:.5rem;flex-wrap:wrap}`;
  document.head.appendChild(Object.assign(document.createElement('style'), { textContent: css }));
  const names = window.NAMES;
  const el = (tag, props = {}, ...kids) => { const n = Object.assign(document.createElement(tag), props); n.append(...kids); return n; };
  const old = document.querySelector('fieldset.picks');
  const add = old.querySelector('a[target=_blank]').closest('p');
  const wrap = el('div', { className: 'pk' });
  old.replaceWith(wrap);
  let picked = '';
  const draw = (changing, focus) => {
    wrap.textContent = '';
    if (picked && !changing) {
      const change = el('button', { type: 'button', textContent: 'Change' });
      change.setAttribute('aria-label', 'Change Writer');
      change.onclick = () => draw(true, true);
      wrap.append(el('label', { textContent: 'Writer' }), el('div', { className: 'on' }, el('span', { className: 'who', textContent: picked }), change), add);
      if (focus) change.focus();
      return;
    }
    const box = el('input', { type: 'text', id: 'pk', autocomplete: 'off', placeholder: 'Type part of a name' });
    const list = el('ul', { hidden: true });
    const said = el('p', { className: 'said' });
    said.setAttribute('role', 'status');
    const look = (all) => {
      const words = box.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
      const hits = names.filter((n) => words.every((w) => n.toLowerCase().includes(w)));
      const shown = hits.slice(0, 8);
      list.textContent = '';
      for (const n of shown) {
        const b = el('button', { type: 'button', textContent: n });
        b.onclick = () => { picked = n; draw(false, true); };
        list.append(el('li', {}, b));
      }
      list.hidden = shown.length === 0;
      said.textContent = !words.length ? 'The 8 newest. Type to find another.' : !hits.length ? `No Writer has "${box.value.trim()}" in its name.` : hits.length > 8 ? 'More than 8. Add a word to narrow it.' : `${hits.length} found.`;
    };
    box.oninput = () => look();
    box.onclick = () => look();
    box.onkeydown = (e) => {
      if (e.key === 'Enter') { e.preventDefault(); look(); list.querySelector('button')?.focus(); }
      if (e.key === 'ArrowDown') { e.preventDefault(); if (list.hidden) look(); else list.querySelector('button')?.focus(); }
      if (e.key === 'Escape' && picked) draw(false, true);
    };
    wrap.append(el('label', { htmlFor: 'pk', textContent: 'Writer' }), box, list, said);
    if (picked) {
      const keep = el('button', { type: 'button', textContent: `Keep ${picked}` });
      keep.onclick = () => draw(false, true);
      const none = el('button', { type: 'button', textContent: 'No Writer' });
      none.onclick = () => { picked = ''; draw(false); wrap.querySelector('#pk').focus(); };
      wrap.append(el('div', { className: 'keep' }, keep, none));
    }
    wrap.append(add);
    if (focus) box.focus();
  };
  draw(false);
})();

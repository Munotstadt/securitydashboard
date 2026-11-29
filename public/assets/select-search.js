// Text search for a long <select> (e.g. the security switcher on security.html).
// The <select> stays the source of truth (value + change event); it is hidden and a search field with a
// filtered list is shown instead. Words are matched in any order, case and accents ignored (name or ID).
//
//   SelectSearch.attach(selectEl, { placeholder })   – call again after the options or the value changed
//   <option data-status="inactive">  -> shown greyed out with a small status label (any value but 'active')
(function () {
  const CSS = `
  .ss{position:relative;display:inline-block;width:min(420px,100%);vertical-align:middle;}
  .ss-in{width:100%;box-sizing:border-box;font:inherit;font-size:14px;padding:8px 30px 8px 10px;border:1px solid var(--line,#dde1e6);border-radius:6px;background:#fff;color:var(--text,#1c2430);}
  .ss-in:focus{outline:none;border-color:var(--accent,#1f6feb);box-shadow:0 0 0 3px rgba(31,111,235,.15);}
  .ss-caret{position:absolute;right:10px;top:50%;transform:translateY(-50%);pointer-events:none;color:var(--muted,#6b7686);font-size:11px;}
  .ss-pop{position:absolute;z-index:1100;top:100%;left:0;right:0;margin-top:4px;background:#fff;border:1px solid var(--line,#dde1e6);border-radius:8px;box-shadow:0 6px 20px rgba(0,0,0,.12);max-height:min(360px,60vh);overflow:auto;padding:4px;}
  .ss-pop[hidden]{display:none;}
  .ss-opt{display:flex;gap:8px;align-items:baseline;padding:6px 8px;border-radius:6px;cursor:pointer;font-size:14px;color:var(--text,#1c2430);}
  .ss-opt small{margin-left:auto;color:var(--muted,#6b7686);font-variant-numeric:tabular-nums;white-space:nowrap;}
  .ss-opt.act{background:#f2f4f7;}
  .ss-opt.sel{font-weight:600;}
  .ss-tag{font-size:11px;font-weight:600;color:var(--muted,#6b7686);border:1px solid var(--line,#dde1e6);border-radius:4px;padding:0 5px;white-space:nowrap;background:#fff;}
  .ss-opt.off > span:first-child, .ss-opt.off small{opacity:.55;}
  .ss > .ss-tag{position:absolute;right:28px;top:50%;transform:translateY(-50%);pointer-events:none;}
  .ss.off .ss-in{color:var(--muted,#6b7686) !important;}
  .ss.has-tag .ss-in{padding-right:110px;}
  .ss-opt mark{background:#fff3bf;color:inherit;padding:0;border-radius:2px;}
  .ss-info{padding:6px 8px;font-size:13px;color:var(--muted,#6b7686);}
  @media (pointer:coarse){ .ss-in{font-size:16px;min-height:40px;} .ss-opt{padding:10px 8px;} }`;
  const MAX = 300;
  const norm = s => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  function injectCss() {
    if (document.getElementById('ss-css')) return;
    const st = document.createElement('style'); st.id = 'ss-css'; st.textContent = CSS; document.head.appendChild(st);
  }

  function attach(sel, opts) {
    opts = opts || {};
    if (sel._ss) { sel._ss.sync(); return sel._ss; }
    injectCss();
    const wrap = document.createElement('span'); wrap.className = 'ss';
    wrap.innerHTML = `<input type="text" class="ss-in" autocomplete="off" spellcheck="false" role="combobox" aria-expanded="false" aria-autocomplete="list">
      <span class="ss-caret">▼</span><span class="ss-tag" hidden></span><div class="ss-pop" role="listbox" hidden></div>`;
    sel.insertAdjacentElement('afterend', wrap);
    sel.hidden = true;
    const inp = wrap.querySelector('.ss-in'), pop = wrap.querySelector('.ss-pop'), tag = wrap.querySelector(':scope > .ss-tag');
    inp.placeholder = opts.placeholder || 'Suchen: Name oder ID';
    if (sel.title) inp.title = sel.title;
    let list = [], act = 0;

    const options = () => [...sel.options].map(o => ({ value: o.value, text: o.textContent.trim(), key: norm(o.textContent + ' ' + (o.dataset.status || '')), status: o.dataset.status || '' }));
    const current = () => sel.options[sel.selectedIndex];
    function sync() {
      const o = current(), st = o ? (o.dataset.status || '') : '';
      inp.value = o ? o.textContent.trim() : '';
      tag.textContent = st; tag.hidden = !st;
      wrap.classList.toggle('has-tag', !!st);
      wrap.classList.toggle('off', st === 'inactive' || st === 'terminated');
    }

    function render() {
      const q = inp.dataset.typed === '1' ? norm(inp.value).trim() : '';
      const words = q.split(/\s+/).filter(Boolean);
      const all = options();
      const hits = words.length ? all.filter(o => words.every(w => o.key.includes(w))) : all;
      list = hits.slice(0, MAX);
      if (act >= list.length) act = 0;
      const mark = t => { let h = esc(t); for (const w of words) { const re = new RegExp('(' + w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + ')', 'gi'); h = h.replace(re, '<mark>$1</mark>'); } return h; };
      pop.innerHTML = list.map((o, i) => {
        const m = o.text.match(/^(.*?)\s*·\s*(\S+)$/);   // "Name · ID" -> ID right aligned
        const name = m ? m[1] : o.text, id = m ? m[2] : '';
        const off = o.status === 'inactive' || o.status === 'terminated';
        return `<div class="ss-opt${i === act ? ' act' : ''}${o.value === sel.value ? ' sel' : ''}${off ? ' off' : ''}" role="option" data-i="${i}"><span>${words.length ? mark(name) : esc(name)}</span>${o.status ? `<span class="ss-tag">${esc(o.status)}</span>` : ''}${id ? `<small>${words.length ? mark(id) : esc(id)}</small>` : ''}</div>`;
      }).join('') + (hits.length > MAX ? `<div class="ss-info">${hits.length - MAX} weitere – Suche verfeinern</div>` : '')
        + (hits.length ? '' : '<div class="ss-info">Keine Treffer</div>');
    }
    function open() {
      if (!pop.hidden) return;
      inp.dataset.typed = ''; act = Math.max(0, options().findIndex(o => o.value === sel.value));
      render(); pop.hidden = false; inp.setAttribute('aria-expanded', 'true');
      const a = pop.querySelector('.ss-opt.act'); if (a) a.scrollIntoView({ block: 'nearest' });
    }
    function close(restore) { pop.hidden = true; inp.setAttribute('aria-expanded', 'false'); inp.dataset.typed = ''; if (restore) sync(); }
    function choose(i) {
      const o = list[i]; if (!o) return;
      close(false);
      if (o.value !== sel.value) { sel.value = o.value; sel.dispatchEvent(new Event('change', { bubbles: true })); }
      sync(); inp.blur();
    }
    function move(d) {
      if (!list.length) return;
      act = (act + d + list.length) % list.length;
      pop.querySelectorAll('.ss-opt').forEach((el, i) => el.classList.toggle('act', i === act));
      const a = pop.querySelector('.ss-opt.act'); if (a) a.scrollIntoView({ block: 'nearest' });
    }

    inp.addEventListener('focus', () => { open(); inp.select(); });
    inp.addEventListener('click', open);
    inp.addEventListener('input', () => { tag.hidden = true; wrap.classList.remove('has-tag', 'off'); inp.dataset.typed = '1'; act = 0; if (pop.hidden) { pop.hidden = false; inp.setAttribute('aria-expanded', 'true'); } render(); });
    inp.addEventListener('keydown', e => {
      if (e.key === 'ArrowDown') { e.preventDefault(); if (pop.hidden) open(); else move(1); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); move(-1); }
      else if (e.key === 'Enter') { e.preventDefault(); if (!pop.hidden) choose(act); }
      else if (e.key === 'Escape') { close(true); inp.blur(); }
      else if (e.key === 'Tab') close(true);
    });
    pop.addEventListener('mousedown', e => e.preventDefault()); // keep focus in the input
    pop.addEventListener('click', e => { const el = e.target.closest('.ss-opt'); if (el) choose(+el.dataset.i); });
    document.addEventListener('mousedown', e => { if (!wrap.contains(e.target)) close(true); });
    sel.addEventListener('change', sync);

    sel._ss = { sync, input: inp };
    sync();
    return sel._ss;
  }

  window.SelectSearch = { attach };
})();

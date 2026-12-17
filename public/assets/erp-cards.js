// ERP theme: card view (one card per security, like the FX cards of the Munotstadt ERP).
// Used by dashboard.html and index.html when <html class="theme-erp"> is set; styles in assets/theme-erp.css.
// Needs assets/db-data.js (fxBaseCurrency, currencyFactorFor, fxDisplayPrice, fmtDecimal, fmtShortDateTime,
// zurichParts, dailyCloses, latestOnOrBefore, nowZurichIsoDateString).
//
//   row = { name, currency, secId, groupName, last, prev, wtd, mtd, ytd, y12, closes, taskFlag }
//         (last/prev/... = close rows {Price, dt} as returned by periodReferences / dailyCloses)
//   row = { missing: true, label }   -> placeholder card ("nicht gefunden")
//   row.unit = 'rate' (interest.html): values are rates in %, changes are shown in basis points
//   (absolute difference) instead of relative %; row.decimals overrides the number of decimals.
(function () {
  const VIEW_KEY = 'SECURITYDASHBOARD_ERP_VIEW';

  function esc(v) { return String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
  function pct(now, ref) { return (ref === 0 || ref == null || now == null) ? null : ((now - ref) / ref) * 100; }
  function fmtPct1(v) {
    if (v === null || v === undefined || isNaN(v)) return { text: '—', dir: 'flat' };
    const r = Math.round(v * 10) / 10 || 0;
    return { text: `${r > 0 ? '+' : ''}${r.toFixed(1)}%`, dir: r > 0 ? 'up' : (r < 0 ? 'down' : 'flat') };
  }
  // change of a rate (percentage points) in basis points
  function fmtBp(v) {
    if (v === null || v === undefined || isNaN(v)) return { text: '—', dir: 'flat' };
    const r = Math.round(v * 100) || 0;
    return { text: `${r > 0 ? '+' : ''}${r} bp`, dir: r > 0 ? 'up' : (r < 0 ? 'down' : 'flat') };
  }
  function ddmmyy(d) { const p = zurichParts(d); return `${p.day}.${p.month}.${String(p.year).slice(2)}`; }

  // closes + 12-month reference for a security's price rows (adds what periodReferences does not give)
  function history(secRows, today) {
    const closes = dailyCloses(secRows || []);
    const t = today || new Date();
    return { closes, y12: latestOnOrBefore(closes, new Date(t.getFullYear() - 1, t.getMonth(), t.getDate(), 23, 59, 59)) };
  }

  function sparkSvg(pts, decimals) {
    // pts: [{dt, v}] ascending, last 12 months; price line + 60-day moving average
    const W = 400, H = 170, R = 6, T = 6, B = 20;
    if (pts.length < 2) return '<div class="empty">Zu wenig Kurse für einen Chart.</div>';
    const ma = pts.map((p, i) => { if (i < 59) return null; let s = 0; for (let k = i - 59; k <= i; k++) s += pts[k].v; return s / 60; });
    const vals = pts.map(p => p.v).concat(ma.filter(v => v != null));
    let lo = Math.min(...vals), hi = Math.max(...vals); if (hi === lo) { hi += 1; lo -= 1; }
    // left margin wide enough for the longest axis label (e.g. 23'888.28)
    const L = Math.max(40, 8 + 5.4 * Math.max(fmtDecimal(hi, decimals).length, fmtDecimal(lo, decimals).length));
    const t0 = pts[0].dt.getTime(), t1 = pts[pts.length - 1].dt.getTime() || t0 + 1;
    const x = t => L + (W - L - R) * (t - t0) / Math.max(1, t1 - t0);
    const y = v => T + (H - T - B) * (1 - (v - lo) / (hi - lo));
    const path = arr => arr.map((p, i) => p == null ? '' : `${i && arr[i - 1] != null ? 'L' : 'M'}${x(pts[i].dt.getTime()).toFixed(1)},${y(p).toFixed(1)}`).join('');
    let g = '';
    for (let k = 0; k < 4; k++) {
      const v = lo + (hi - lo) * (1 - k / 3), yy = y(v);
      g += `<line x1="${L}" x2="${W - R}" y1="${yy.toFixed(1)}" y2="${yy.toFixed(1)}" stroke="#eef0f3"/>`;
      g += `<text x="${L - 4}" y="${(yy + 3).toFixed(1)}" text-anchor="end" font-size="9" fill="#6b7686">${fmtDecimal(v, decimals)}</text>`;
    }
    for (let d = new Date(pts[0].dt.getFullYear(), pts[0].dt.getMonth() + 1, 1); d.getTime() <= t1; d = new Date(d.getFullYear(), d.getMonth() + 2, 1)) {
      g += `<text x="${x(d.getTime()).toFixed(1)}" y="${H - 5}" text-anchor="middle" font-size="9" fill="#6b7686">${String(d.getMonth() + 1).padStart(2, '0')}.${String(d.getFullYear()).slice(2)}</text>`;
    }
    return `<svg viewBox="0 0 ${W} ${H}" role="img">${g}
      <path d="${path(pts.map(p => p.v))}" fill="none" stroke="#1f6feb" stroke-width="1.3"/>
      <path d="${path(ma)}" fill="none" stroke="#e8a317" stroke-width="1.5"/></svg>`;
  }

  function cardHtml(r, factorMap) {
    if (r.missing) return `<div class="erp-card erp-missing"><div class="hd"><span class="t">${esc(r.label)}</span></div><div class="erp-asof">nicht gefunden (SecurityID ${esc(r.secId)})</div></div>`;
    const isRate = r.unit === 'rate';
    const base = isRate ? null : fxBaseCurrency(r.name);
    const factor = base ? currencyFactorFor(factorMap, base) : 1;
    const decimals = r.decimals != null ? r.decimals : ((r.groupName === 'Currency' || base) ? 4 : 2);
    const last = r.last ? r.last.Price : null;
    const fx = isRate ? { text: last == null ? '—' : fmtDecimal(last, decimals), suffix: '%' } : fxDisplayPrice(last, r.name, factorMap, decimals);
    const ccy = fx.suffix || r.currency || '';
    // change vs a reference value: relative % for prices, basis points for rates
    const chg = (now, ref) => isRate ? fmtBp(now == null || ref == null ? null : now - ref) : fmtPct1(pct(now, ref));
    const k = [['Day', r.prev], ['Week', r.wtd], ['Month', r.mtd], ['YtD', r.ytd], ['12M', r.y12]]
      .map(([lbl, ref]) => { const f = chg(last, ref ? ref.Price : null); return `<div><small>${lbl}</small><span class="${f.dir}">${f.text}</span></div>`; }).join('');
    const lastDt = r.last ? r.last.dt : new Date();
    const from = new Date(lastDt.getFullYear() - 1, lastDt.getMonth(), lastDt.getDate());
    const pts = (r.closes || []).filter(c => c.dt >= from && c.Price != null).map(c => ({ dt: c.dt, v: c.Price * factor }));
    let range = '', legend = '', sub = '';
    if (pts.length) {
      let lo = pts[0], hi = pts[0]; for (const p of pts) { if (p.v < lo.v) lo = p; if (p.v > hi.v) hi = p; }
      const cur = pts[pts.length - 1].v;
      const pos = hi.v === lo.v ? 50 : 100 * (cur - lo.v) / (hi.v - lo.v);
      const vh = chg(cur, hi.v), vl = chg(cur, lo.v);
      sub = `<span class="chg ${vh.dir}">${vh.text}</span> vs high · <span class="chg ${vl.dir}">${vl.text}</span> vs low`;
      range = `<div class="erp-range"><div class="track"><span class="mark" style="left:${pos.toFixed(1)}%"></span></div>
        <div class="lh"><div>Low <b>${fmtDecimal(lo.v, decimals)}</b><small>${ddmmyy(lo.dt)} · ${vl.text}</small></div>
        <div>High <b>${fmtDecimal(hi.v, decimals)}</b><small>${ddmmyy(hi.dt)} · ${vh.text}</small></div></div></div>`;
      const ma = pts.length >= 60 ? pts.slice(-60).reduce((s, p) => s + p.v, 0) / 60 : null;
      legend = `<span class="erp-legend"><span><i style="background:#1f6feb"></i>${isRate ? 'Rate' : 'Price'} ${fmtDecimal(cur, decimals)}</span>${ma != null ? `<span><i style="background:#e8a317"></i>MA 60 ${fmtDecimal(ma, decimals)}</span>` : ''}</span>`;
    }
    const href = `security.html?id=${encodeURIComponent(r.secId)}`;
    return `<div class="erp-card">
      <div class="hd"><a class="t" href="${href}" title="${esc(r.name)}">${esc(r.name)}</a><span class="c">${esc(r.currency || '')}</span><span class="sp"></span>
        ${r.taskFlag ? `<a href="${href}#securityTasksSection" class="task-label ${esc(r.taskFlag)}">Task</a>` : ''}<a class="lnk" href="${href}">Details ↗</a></div>
      <div class="px"><b>${fx.text}</b><span class="c">${esc(ccy)}</span><span class="sp"></span><span class="tm">${r.last ? fmtShortDateTime(r.last.dt) : '—'}</span></div>
      <div class="erp-kpis">${k}</div>
      <div class="erp-sub"><b>${isRate ? 'Rate' : 'Price'} 12M</b><span>MA 60 days</span></div>
      ${legend}
      <div class="erp-chart">${sparkSvg(pts, decimals)}</div>
      ${range ? `<div class="erp-sub"><b>12-Month Range</b><span>${sub}</span></div>${range}` : ''}
    </div>`;
  }

  // groups: { groupName: [row, ...] } in display order
  function render(box, groups, factorMap, filter) {
    const f = (filter || '').toLowerCase();
    let h = '';
    for (const groupName of Object.keys(groups)) {
      const rows = groups[groupName].filter(r => !f || String(r.name || r.label || '').toLowerCase().includes(f));
      if (!rows.length) continue;
      h += `<div class="erp-grp">${esc(groupName)}</div><div class="erp-cards">${rows.map(r => cardHtml(r, factorMap)).join('')}</div>`;
    }
    box.innerHTML = h || '<div class="empty">Keine Treffer.</div>';
  }

  // "Kacheln | Tabelle" switch: toggles body.erp-view-cards, remembered per browser (shared by all pages)
  function initViewToggle(seg) {
    let view = 'cards';
    try { view = localStorage.getItem(VIEW_KEY) === 'table' ? 'table' : 'cards'; } catch (e) {}
    function apply() {
      document.body.classList.toggle('erp-view-cards', view === 'cards');
      seg.querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.v === view));
    }
    seg.addEventListener('click', e => {
      const b = e.target.closest('button'); if (!b) return;
      view = b.dataset.v; try { localStorage.setItem(VIEW_KEY, view); } catch (e2) {}
      apply();
    });
    apply();
  }

  function asOfText() {
    return typeof nowZurichIsoDateString === 'function' ? 'as of ' + nowZurichIsoDateString().split('-').reverse().join('.') : '';
  }

  window.ErpCards = { esc, fmtBp, history, cardHtml, render, initViewToggle, asOfText, isOn: () => document.documentElement.classList.contains('theme-erp') };
})();

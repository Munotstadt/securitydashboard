// Technische Analyse: gleitende Durchschnitte (SMA/EMA), MACD, RSI und daraus abgeleitete Signale.
// Reine Rechenfunktionen ohne DOM/DB-Zugriff (getestet in tests/technicals.test.mjs).
// Eingabe sind aufsteigend sortierte Schlusskurse (Array von Zahlen); Ausgaben sind gleich lange
// Arrays, in denen Positionen ohne genügend Historie null sind.
//
//   Technicals.sma(values, n) / ema(values, n) / macd(values) / rsi(values, n)
//   Technicals.crosses(fast, slow)         -> [{ i, type: 'golden'|'death' }]
//   Technicals.weekly(closes)              -> letzter Schlusskurs je Kalenderwoche ({dt, Price})
//   Technicals.analyze(closes)             -> Signal-Übersicht (Trend, Cross, Steigung, Abstand, …)
(function (root) {
  'use strict';

  function sma(values, n) {
    const out = new Array(values.length).fill(null);
    let sum = 0;
    for (let i = 0; i < values.length; i++) {
      sum += values[i];
      if (i >= n) sum -= values[i - n];
      if (i >= n - 1) out[i] = sum / n;
    }
    return out;
  }

  // EMA, gestartet mit dem SMA der ersten n Werte (übliche Konvention). Akzeptiert führende nulls
  // (z. B. für die MACD-Signallinie, die auf der MACD-Reihe aufsetzt).
  function ema(values, n) {
    const out = new Array(values.length).fill(null);
    const k = 2 / (n + 1);
    let start = values.findIndex(v => v != null);
    if (start < 0 || values.length - start < n) return out;
    let prev = 0;
    for (let i = start; i < start + n; i++) prev += values[i];
    prev /= n;
    out[start + n - 1] = prev;
    for (let i = start + n; i < values.length; i++) {
      prev = values[i] * k + prev * (1 - k);
      out[i] = prev;
    }
    return out;
  }

  // MACD = EMA12 − EMA26, Signallinie = EMA9 des MACD, Histogramm = MACD − Signal
  function macd(values, fast = 12, slow = 26, signal = 9) {
    const ef = ema(values, fast), es = ema(values, slow);
    const line = values.map((_, i) => ef[i] != null && es[i] != null ? ef[i] - es[i] : null);
    const sig = ema(line, signal);
    const hist = line.map((v, i) => v != null && sig[i] != null ? v - sig[i] : null);
    return { line, signal: sig, hist };
  }

  // RSI nach Wilder (geglättete Durchschnitte der Gewinne/Verluste)
  function rsi(values, n = 14) {
    const out = new Array(values.length).fill(null);
    if (values.length <= n) return out;
    let gain = 0, loss = 0;
    for (let i = 1; i <= n; i++) {
      const d = values[i] - values[i - 1];
      if (d > 0) gain += d; else loss -= d;
    }
    gain /= n; loss /= n;
    const val = () => loss === 0 ? (gain === 0 ? 50 : 100) : 100 - 100 / (1 + gain / loss);
    out[n] = val();
    for (let i = n + 1; i < values.length; i++) {
      const d = values[i] - values[i - 1];
      gain = (gain * (n - 1) + (d > 0 ? d : 0)) / n;
      loss = (loss * (n - 1) + (d < 0 ? -d : 0)) / n;
      out[i] = val();
    }
    return out;
  }

  // Kreuzungen fast/slow: golden = fast kreuzt slow von unten nach oben, death = von oben nach unten.
  // Gleichstand zählt nicht als Kreuzung; die Seite wechselt erst, wenn fast echt darüber/darunter liegt.
  function crosses(fast, slow) {
    const out = [];
    let side = 0;
    for (let i = 0; i < fast.length; i++) {
      if (fast[i] == null || slow[i] == null) continue;
      const s = fast[i] > slow[i] ? 1 : fast[i] < slow[i] ? -1 : 0;
      if (!s) continue;
      if (side && s !== side) out.push({ i, type: s > 0 ? 'golden' : 'death' });
      side = s;
    }
    return out;
  }

  // Letzter Schlusskurs je Kalenderwoche (Montag–Sonntag)
  function weekly(closes) {
    const out = [];
    let key = null;
    for (const c of closes) {
      const d = new Date(c.dt.getFullYear(), c.dt.getMonth(), c.dt.getDate());
      d.setDate(d.getDate() - ((d.getDay() + 6) % 7));   // Montag der Woche
      const k = d.getTime();
      if (k === key) out[out.length - 1] = c; else { out.push(c); key = k; }
    }
    return out;
  }

  const last = arr => { for (let i = arr.length - 1; i >= 0; i--) if (arr[i] != null) return i; return -1; };
  const pct = (a, b) => a == null || b == null || !b ? null : (a / b - 1) * 100;

  // Stage-Analyse nach Weinstein auf Wochenbasis (30-Wochen-Linie):
  //   Stage 2 = Kurs über steigender Linie, Stage 4 = Kurs unter fallender Linie,
  //   flache Linie = Stage 1 (nach Abwärtstrend, Basis) oder Stage 3 (nach Aufwärtstrend, Top).
  function weinstein(weeklyCloses, flatPct = 1) {
    const px = weeklyCloses.map(c => c.Price);
    const ma = sma(px, 30);
    const i = px.length - 1;
    if (i < 0 || ma[i] == null || i < 34 || ma[i - 4] == null) return null;
    const slope = pct(ma[i], ma[i - 4]);           // Veränderung über 4 Wochen in %
    const above = px[i] > ma[i];
    const back = i - 13 >= 0 && ma[i - 13] != null && i - 17 >= 0 && ma[i - 17] != null ? pct(ma[i - 13], ma[i - 17]) : null;
    let stage;
    if (slope > flatPct && above) stage = 2;
    else if (slope < -flatPct && !above) stage = 4;
    else if (Math.abs(slope) <= flatPct) stage = back != null && back < 0 ? 1 : 3;
    else stage = slope > 0 ? 3 : 1;                // Kurs und Linie widersprechen sich: Übergang
    return { stage, ma30: ma[i], price: px[i], slope, above };
  }

  // Signal-Übersicht aus täglichen Schlusskursen [{dt, Price}] (aufsteigend).
  function analyze(closes, opts = {}) {
    const px = closes.map(c => c.Price);
    const n = px.length;
    const res = { n, last: n ? closes[n - 1] : null };
    if (!n) return res;
    const s20 = sma(px, 20), s50 = sma(px, 50), s200 = sma(px, 200);
    const m = macd(px), r = rsi(px, 14);
    const i = n - 1, p = px[i];
    res.price = p;
    res.sma20 = s20[i]; res.sma50 = s50[i]; res.sma200 = s200[i];
    res.dist20 = pct(p, s20[i]); res.dist50 = pct(p, s50[i]); res.dist200 = pct(p, s200[i]);

    // Golden/Death Cross (letzte Kreuzung im verfügbaren Fenster) und aktueller Zustand 50 vs 200
    const cx = crosses(s50, s200);
    const lc = cx[cx.length - 1];
    res.cross = lc ? { type: lc.type, dt: closes[lc.i].dt, barsAgo: i - lc.i, price: px[lc.i] } : null;
    res.goldenState = s50[i] != null && s200[i] != null ? s50[i] > s200[i] : null;
    const first200 = s200.findIndex(v => v != null);
    res.crossSearchFrom = first200 >= 0 ? closes[first200].dt : null;   // Crosses erst ab hier erkennbar

    // Steigung der Linien: Veränderung in % über 20 Handelstage (SMA 200) bzw. 10 Tage (SMA 50)
    res.slope200 = i >= 20 && s200[i - 20] != null ? pct(s200[i], s200[i - 20]) : null;
    res.slope50 = i >= 10 && s50[i - 10] != null ? pct(s50[i], s50[i - 10]) : null;
    const flat200 = opts.flat200 ?? 0.5;
    res.trend200 = res.slope200 == null ? null : res.slope200 > flat200 ? 'up' : res.slope200 < -flat200 ? 'down' : 'flat';

    // Überdehnung: Abstand zum SMA 50 im Vergleich zur eigenen Historie (Perzentil der |Abstände|)
    const dists = [];
    for (let k = 0; k < n; k++) if (s50[k] != null) dists.push(Math.abs(px[k] / s50[k] - 1) * 100);
    if (dists.length >= 60 && res.dist50 != null) {
      const cur = Math.abs(res.dist50);
      res.dist50Pctl = dists.filter(d => d <= cur).length / dists.length * 100;
      res.stretched = res.dist50Pctl >= (opts.stretchPctl ?? 90);
    }

    // MA-Bündelung: Spannweite von SMA 20/50/200 relativ zum Kurs
    if (s20[i] != null && s50[i] != null && s200[i] != null) {
      const hi = Math.max(s20[i], s50[i], s200[i]), lo = Math.min(s20[i], s50[i], s200[i]);
      res.bundle = (hi - lo) / p * 100;
      res.bundled = res.bundle <= (opts.bundlePct ?? 3);
    }

    // Pullback im Aufwärtstrend: Kurs über SMA 200, SMA 50 > SMA 200, SMA 50 steigt,
    // und einer der letzten 3 Schlusskurse lag nahe (±tol %) am SMA 20 bzw. SMA 50, ohne deutlich darunter zu schliessen
    res.uptrend = s200[i] != null && p > s200[i] && res.goldenState === true && (res.slope50 ?? 0) > 0;
    res.pullback = null;
    if (res.uptrend) {
      const tol = opts.pullbackTol ?? 1.5;
      for (const [key, arr] of [['SMA 20', s20], ['SMA 50', s50]]) {
        let touched = false;
        for (let k = Math.max(0, i - 2); k <= i; k++) {
          const d = pct(px[k], arr[k]);
          if (d != null && d <= tol && d >= -tol) touched = true;
        }
        if (touched && pct(p, arr[i]) >= -tol) { res.pullback = key; break; }
      }
    }

    // MACD: aktueller Stand und letzte Kreuzung MACD/Signal
    res.macd = m.line[i]; res.macdSignal = m.signal[i]; res.macdHist = m.hist[i];
    const mx = crosses(m.line, m.signal);
    const lm = mx[mx.length - 1];
    res.macdCross = lm ? { type: lm.type === 'golden' ? 'bull' : 'bear', dt: closes[lm.i].dt, barsAgo: i - lm.i } : null;
    res.rsi = r[i];

    // Trendampel: wie viele der fünf klassischen Trendkriterien sind erfüllt?
    const checks = [
      ['Kurs über SMA 200', s200[i] != null ? p > s200[i] : null],
      ['SMA 50 über SMA 200', res.goldenState],
      ['SMA 200 steigt', res.trend200 == null ? null : res.trend200 === 'up'],
      ['Kurs über SMA 50', s50[i] != null ? p > s50[i] : null],
      ['MACD über Signallinie', res.macd != null && res.macdSignal != null ? res.macd > res.macdSignal : null],
    ];
    res.checks = checks.map(([label, ok]) => ({ label, ok }));
    const known = res.checks.filter(c => c.ok != null);
    res.score = known.filter(c => c.ok).length;
    res.scoreOf = known.length;

    const wk = weekly(closes);
    res.weinstein = weinstein(wk);
    return res;
  }

  const api = { sma, ema, macd, rsi, crosses, weekly, weinstein, analyze };
  root.Technicals = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);

// OIS swap curves from rateindex.pages.dev (free, no key), served as GET /api/ois-rates.
//
// Upstream: https://rateindex.pages.dev/api/curves/all (all currencies) or /api/curves/<CCY>.
// Per currency it returns tenor, rate, discount factor, trade count and source. The exact
// JSON layout is not documented anywhere we could rely on, so normalizeCurves() accepts the
// usual shapes (object keyed by currency, array of curves, {curves|data: …} wrappers, rates in
// percent or decimal) and maps everything onto one stable format for the page:
//   { source, fetchedAt, currencies: [{ currency, index, asOf, points: [{ tenor, years, rate, df, trades, source }] }] }
// rate is always in percent (4.41 = 4.41 %). ?raw=1 passes the upstream JSON through unchanged,
// to check the mapping against the real response.

export const OIS_UPSTREAM = 'https://rateindex.pages.dev/api/curves';
export const OIS_CACHE_SECONDS = 3600;

// Overnight index per currency (fallback when upstream doesn't name it).
export const OIS_INDEX = { USD: 'SOFR', GBP: 'SONIA', EUR: '€STR', JPY: 'TONA', CHF: 'SARON', CAD: 'CORRA', AUD: 'AONIA', SGD: 'SORA' };

export async function handleOisRates(request, url, fetchImpl = fetch, cache = globalThis.caches && globalThis.caches.default) {
  const ccy = (url.searchParams.get('ccy') || 'all').toUpperCase();
  if (ccy !== 'ALL' && !/^[A-Z]{3}$/.test(ccy)) return jsonRes({ error: 'ccy must be a 3-letter currency code or "all"' }, 400);
  const raw = url.searchParams.get('raw') === '1';
  const upstream = `${OIS_UPSTREAM}/${ccy === 'ALL' ? 'all' : ccy}`;

  // Edge cache keyed on the upstream URL (not the user's request, which carries Access cookies).
  const cacheKey = new Request(upstream, { method: 'GET' });
  let body = null;
  if (cache && url.searchParams.get('refresh') !== '1') {
    const hit = await cache.match(cacheKey);
    if (hit) body = await hit.json();
  }
  if (!body) {
    const res = await fetchImpl(upstream, { headers: { Accept: 'application/json' } });
    if (!res.ok) return jsonRes({ error: `upstream ${res.status}`, upstream }, 502);
    try { body = await res.json(); } catch (e) { return jsonRes({ error: 'upstream returned no JSON', upstream }, 502); }
    if (cache) {
      await cache.put(cacheKey, new Response(JSON.stringify(body), {
        headers: { 'Content-Type': 'application/json', 'Cache-Control': `public, max-age=${OIS_CACHE_SECONDS}` },
      }));
    }
  }
  if (raw) return jsonRes(body);

  const currencies = normalizeCurves(body, ccy === 'ALL' ? null : ccy);
  return jsonRes({ source: upstream, fetchedAt: new Date().toISOString(), currencies });
}

// ------------------------------------------------------------ normalizing
const CURVE_LIST_KEYS = ['curves', 'data', 'results', 'items'];
const POINT_LIST_KEYS = ['points', 'curve', 'tenors', 'rates', 'data', 'nodes', 'quotes'];

export function normalizeCurves(body, onlyCcy = null) {
  let node = body;
  // unwrap {curves: …} / {data: …}
  for (let i = 0; i < 3 && node && typeof node === 'object' && !Array.isArray(node); i++) {
    const k = CURVE_LIST_KEYS.find((key) => node[key] && typeof node[key] === 'object');
    if (!k || looksLikeCurve(node)) break;
    node = node[k];
  }

  let curves = [];
  if (Array.isArray(node)) {
    if (node.length && isPoint(node[0])) curves = [toCurve(node, onlyCcy, body)];
    else curves = node.map((c) => toCurve(c, null, body));
  } else if (node && typeof node === 'object') {
    if (looksLikeCurve(node)) curves = [toCurve(node, onlyCcy, body)];
    else curves = Object.keys(node).filter((k) => /^[A-Z]{3}$/i.test(k)).map((k) => toCurve(node[k], k.toUpperCase(), body));
  }
  curves = curves.filter((c) => c && c.currency && c.points.length);
  if (onlyCcy) curves = curves.filter((c) => c.currency === onlyCcy);
  return curves.sort((a, b) => order(a.currency) - order(b.currency) || a.currency.localeCompare(b.currency));
}

function order(ccy) { const i = Object.keys(OIS_INDEX).indexOf(ccy); return i < 0 ? 99 : i; }

function looksLikeCurve(o) {
  return !!(o && typeof o === 'object' && !Array.isArray(o) &&
    (pick(o, ['currency', 'ccy']) || POINT_LIST_KEYS.some((k) => Array.isArray(o[k]) && o[k].length && isPoint(o[k][0]))));
}
function isPoint(p) { return !!(p && typeof p === 'object' && pick(p, ['tenor', 'maturity', 'term', 'label', 'years']) != null); }

function toCurve(c, ccyHint, root) {
  if (!c) return null;
  let pts = Array.isArray(c) ? c : null;
  if (!pts) { const k = POINT_LIST_KEYS.find((key) => Array.isArray(c[key])); pts = k ? c[k] : []; }
  if (!Array.isArray(c) && !pts.length) {
    // {"1Y": 4.41, "2Y": 4.43, …}
    const entries = Object.entries(c).filter(([k, v]) => tenorYears(k) != null && (typeof v === 'number' || (v && typeof v === 'object')));
    pts = entries.map(([k, v]) => (typeof v === 'number' ? { tenor: k, rate: v } : { tenor: k, ...v }));
  }
  const meta = Array.isArray(c) ? {} : c;
  const currency = String(pick(meta, ['currency', 'ccy']) || ccyHint || '').toUpperCase();
  const points = pts.map(toPoint).filter(Boolean).sort((a, b) => a.years - b.years);

  // decimal (0.0441) vs percent (4.41): OIS rates are never above 25 %, so a curve whose rates all
  // stay below 0.25 in absolute value is in decimal. A unit field, if present, wins.
  const unit = String(pick(meta, ['unit', 'units', 'rate_unit']) || '').toLowerCase();
  const isDecimal = unit ? /dec|frac/.test(unit) : points.length > 0 && points.every((p) => Math.abs(p.rate) < 0.25);
  if (isDecimal) points.forEach((p) => { p.rate = round(p.rate * 100, 6); });

  return {
    currency,
    index: String(pick(meta, ['index', 'benchmark', 'rfr', 'name']) || OIS_INDEX[currency] || ''),
    asOf: normDate(pick(meta, ['date', 'asOf', 'as_of', 'asof', 'curve_date', 'updated', 'updated_at', 'timestamp']) ||
      pick(root || {}, ['date', 'asOf', 'as_of', 'updated', 'updated_at', 'timestamp'])),
    points,
  };
}

function toPoint(p) {
  if (!p || typeof p !== 'object') return null;
  const t = pick(p, ['tenor', 'maturity', 'term', 'label', 'years']);
  const years = tenorYears(t);
  const rate = num(pick(p, ['rate', 'par_rate', 'parRate', 'swap_rate', 'swapRate', 'mid', 'value', 'yield', 'fixed_rate']));
  if (years == null || rate == null) return null;
  return {
    tenor: typeof t === 'number' ? `${t}Y` : String(t).toUpperCase().replace(/\s+/g, ''),
    years,
    rate,
    df: num(pick(p, ['df', 'discount_factor', 'discountFactor', 'discount'])),
    trades: num(pick(p, ['trades', 'trade_count', 'tradeCount', 'count', 'n'])),
    source: pick(p, ['source', 'src']) || null,
  };
}

// "1Y" / "18M" / "2W" / "ON" / "1 Year" / "10 years" / 5 → years
export function tenorYears(t) {
  if (typeof t === 'number') return Number.isFinite(t) && t > 0 ? t : null;
  if (typeof t !== 'string') return null;
  const s = t.trim().toUpperCase();
  if (s === 'ON' || s === 'O/N' || s === 'TN' || s === 'SN') return 1 / 360;
  const m = /^(\d+(?:\.\d+)?)\s*(D|DAYS?|W|WEEKS?|WK|M|MONTHS?|MO|Y|YEARS?|YR)?$/.exec(s);
  if (!m) return null;
  const n = parseFloat(m[1]);
  const u = (m[2] || 'Y')[0];
  return u === 'D' ? n / 360 : u === 'W' ? (n * 7) / 360 : u === 'M' ? n / 12 : n;
}

function pick(o, keys) {
  if (!o || typeof o !== 'object') return undefined;
  for (const k of keys) if (o[k] !== undefined && o[k] !== null && o[k] !== '') return o[k];
  return undefined;
}
function num(v) {
  if (v === undefined || v === null || v === '') return null;
  const n = typeof v === 'number' ? v : parseFloat(String(v).replace('%', ''));
  return Number.isFinite(n) ? n : null;
}
function round(n, d) { const f = 10 ** d; return Math.round(n * f) / f; }
function normDate(v) {
  if (v == null || v === '') return null;
  if (typeof v === 'number') return new Date(v < 1e12 ? v * 1000 : v).toISOString().slice(0, 10);
  const s = String(v);
  return /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : s;
}

function jsonRes(obj, status = 200) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
  });
}

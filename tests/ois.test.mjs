import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeCurves, tenorYears, handleOisRates, OIS_UPSTREAM } from '../src/ois.js';

test('tenorYears: Y/M/W/D/ON, words, numbers, garbage', () => {
  assert.equal(tenorYears('1Y'), 1);
  assert.equal(tenorYears('10 Years'), 10);
  assert.equal(tenorYears('18M'), 1.5);
  assert.equal(tenorYears('2W'), 14 / 360);
  assert.equal(tenorYears('ON'), 1 / 360);
  assert.equal(tenorYears(5), 5);
  assert.equal(tenorYears('30'), 30);
  assert.equal(tenorYears('foo'), null);
  assert.equal(tenorYears(null), null);
});

test('normalizeCurves: object keyed by currency, rates in percent, sorted by tenor', () => {
  const out = normalizeCurves({
    updated: '2026-11-26T22:00:00Z',
    curves: {
      CHF: { index: 'SARON', points: [{ tenor: '10Y', rate: 0.68 }, { tenor: '1Y', rate: 0.27, discount_factor: 0.9973, trade_count: 12, source: 'Eurex' }] },
      USD: [{ tenor: '2Y', rate: 4.43 }, { tenor: '1Y', rate: 4.41 }],
    },
  });
  assert.deepEqual(out.map((c) => c.currency), ['USD', 'CHF']);
  assert.equal(out[0].index, 'SOFR');
  assert.equal(out[0].asOf, '2026-11-26');
  assert.deepEqual(out[0].points.map((p) => p.tenor), ['1Y', '2Y']);
  assert.deepEqual(out[1].points[0], { tenor: '1Y', years: 1, rate: 0.27, df: 0.9973, trades: 12, source: 'Eurex' });
});

test('normalizeCurves: array of curves, decimal rates converted to percent, unknown ccy kept', () => {
  const out = normalizeCurves({ data: [
    { currency: 'eur', date: '2026-11-26', curve: [{ maturity: '5Y', par_rate: '0.0299' }, { maturity: '1Y', par_rate: 0.0292 }] },
    { currency: 'XYZ', rates: [{ term: '1Y', value: 1.5 }] },
    { currency: 'GBP', points: [] },
  ] });
  assert.deepEqual(out.map((c) => c.currency), ['EUR', 'XYZ']);
  assert.equal(out[0].index, '€STR');
  assert.deepEqual(out[0].points.map((p) => p.rate), [2.92, 2.99]);
  assert.equal(out[1].points[0].rate, 1.5);
});

test('normalizeCurves: single curve (per-currency endpoint) and tenor map', () => {
  const single = normalizeCurves({ currency: 'JPY', tenors: [{ tenor: '1Y', rate: 1.58 }] }, 'JPY');
  assert.equal(single.length, 1);
  assert.equal(single[0].index, 'TONA');
  const bare = normalizeCurves([{ tenor: '2Y', rate: 3.13 }], 'CAD');
  assert.equal(bare[0].currency, 'CAD');
  assert.equal(bare[0].index, 'CORRA');
  const map = normalizeCurves({ GBP: { '2Y': 4.64, '10Y': 4.73 } });
  assert.deepEqual(map[0].points.map((p) => [p.tenor, p.rate]), [['2Y', 4.64], ['10Y', 4.73]]);
});

test('handleOisRates: fetches upstream, caches, raw passthrough, upstream errors, ccy validation', async () => {
  const calls = [];
  const payload = { USD: [{ tenor: '1Y', rate: 4.41 }] };
  const fetchOk = async (u) => { calls.push(u); return new Response(JSON.stringify(payload)); };
  const store = new Map();
  const cache = { match: async (r) => store.get(r.url)?.clone(), put: async (r, res) => { store.set(r.url, res); } };
  const u = (q) => new URL('https://security.munot.app/api/ois-rates' + q);

  let r = await handleOisRates(null, u(''), fetchOk, cache);
  assert.equal(r.status, 200);
  const j = await r.json();
  assert.equal(j.source, `${OIS_UPSTREAM}/all`);
  assert.equal(j.currencies[0].points[0].rate, 4.41);
  await handleOisRates(null, u(''), fetchOk, cache);
  assert.equal(calls.length, 1, 'second call is served from cache');
  await handleOisRates(null, u('?refresh=1'), fetchOk, cache);
  assert.equal(calls.length, 2);

  r = await handleOisRates(null, u('?raw=1'), fetchOk, null);
  assert.deepEqual(await r.json(), payload);

  r = await handleOisRates(null, u('?ccy=chf'), async (x) => { calls.push(x); return new Response('{}'); }, null);
  assert.equal(calls.at(-1), `${OIS_UPSTREAM}/CHF`);
  assert.deepEqual((await r.json()).currencies, []);

  assert.equal((await handleOisRates(null, u('?ccy=../x'), fetchOk, null)).status, 400);
  assert.equal((await handleOisRates(null, u(''), async () => new Response('down', { status: 503 }), null)).status, 502);
  assert.equal((await handleOisRates(null, u(''), async () => new Response('<html>'), null)).status, 502);
});

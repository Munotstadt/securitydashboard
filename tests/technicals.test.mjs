import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const ctx = vm.createContext({});
vm.runInContext(fs.readFileSync(new URL('../public/assets/technicals.js', import.meta.url), 'utf8'), ctx);
const T = ctx.Technicals;
const plain = x => JSON.parse(JSON.stringify(x));   // arrays from the vm realm have another prototype

const close = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} != ${b}`);
const days = (prices, start = new Date(2025, 0, 6)) => prices.map((Price, i) => { const dt = new Date(start); dt.setDate(dt.getDate() + i); return { dt, Price }; });

test('sma: rolling mean, null until enough values', () => {
  assert.deepEqual(plain(T.sma([1, 2, 3, 4, 5], 3)), [null, null, 2, 3, 4]);
});

test('ema: seeded with SMA, then exponential weighting; tolerates leading nulls', () => {
  const e = T.ema([1, 2, 3, 4], 3);
  assert.deepEqual(plain(e.slice(0, 2)), [null, null]);
  close(e[2], 2); close(e[3], 4 * 0.5 + 2 * 0.5);
  const e2 = T.ema([null, null, 1, 2, 3], 3);
  assert.deepEqual(plain(e2.slice(0, 4)), [null, null, null, null]); close(e2[4], 2);
});

test('rsi: 100 for a pure uptrend, 0 for a pure downtrend', () => {
  const up = T.rsi(Array.from({ length: 30 }, (_, i) => 100 + i), 14);
  assert.equal(up[13], null); assert.equal(up[29], 100);
  const dn = T.rsi(Array.from({ length: 30 }, (_, i) => 100 - i), 14);
  assert.equal(dn[29], 0);
});

test('macd: line = EMA12 - EMA26, signal = EMA9 of line', () => {
  const px = Array.from({ length: 60 }, (_, i) => 100 + Math.sin(i / 5) * 10);
  const m = T.macd(px), e12 = T.ema(px, 12), e26 = T.ema(px, 26);
  close(m.line[59], e12[59] - e26[59]);
  assert.equal(m.signal[25 + 7], null);
  assert.ok(m.signal[25 + 8] != null);
  close(m.hist[59], m.line[59] - m.signal[59]);
});

test('crosses: golden/death, ties do not flip', () => {
  const c = T.crosses([1, 2, 3, 3, 1, 5], [2, 2, 2, 3, 2, 2]);
  assert.deepEqual(plain(c), [{ i: 2, type: 'golden' }, { i: 4, type: 'death' }, { i: 5, type: 'golden' }]);
});

test('weekly: last close per Monday-Sunday week', () => {
  const w = T.weekly(days([1, 2, 3, 4, 5, 6, 7, 8, 9]));   // 6.1.2025 is a Monday
  assert.deepEqual(plain(w.map(x => x.Price)), [7, 9]);
});

test('analyze: steady uptrend -> 5/5, golden state, rising SMA 200, Weinstein stage 2', () => {
  const a = T.analyze(days(Array.from({ length: 400 }, (_, i) => 100 * Math.pow(1.002, i))));
  assert.equal(a.goldenState, true);
  assert.equal(a.trend200, 'up');
  assert.ok(a.dist200 > 0);
  assert.equal(a.weinstein.stage, 2);
  assert.equal(a.cross, null);   // never crossed: 50 above 200 from the start
});

test('analyze: down then up produces a recent golden cross', () => {
  const px = [];
  for (let i = 0; i < 300; i++) px.push(200 - i * 0.3);
  for (let i = 0; i < 160; i++) px.push(px[px.length - 1] * 1.006);
  const a = T.analyze(days(px));
  assert.equal(a.cross.type, 'golden');
  assert.ok(a.cross.barsAgo < 160);
  assert.equal(a.goldenState, true);
});

test('analyze: flat series is bundled and not stretched', () => {
  const px = Array.from({ length: 260 }, (_, i) => 100 + (i % 2 ? 0.2 : -0.2));
  const a = T.analyze(days(px));
  assert.equal(a.bundled, true);
  assert.equal(a.trend200, 'flat');
});

test('analyze: short history leaves long-term values null', () => {
  const a = T.analyze(days(Array.from({ length: 60 }, (_, i) => 10 + i)));
  assert.equal(a.sma200, null); assert.equal(a.goldenState, null); assert.equal(a.weinstein, null);
  assert.ok(a.sma50 != null);
  assert.equal(a.scoreOf, 2);   // only "Kurs über SMA 50" and MACD are known
});

// Tests für collectors/others/worker.js: SNB-Zinssätze (R10, SARON) und onvista-CHF-Swapsätze.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { makeD1 } from './helpers.mjs';
import { parseSnbRate, runCollector, FETCHERS, ONVISTA_CHF_SWAP_IDS, chfSwapSecurityName, parseOnvistaQuote } from '../collectors/others/worker.js';

// Ausschnitt aus dem echten Feed vom 04.12.2026 (neueste Items zuerst, SARON = Vortag).
const FEED = readFileSync(new URL('./fixtures/snb-interest-rates.xml', import.meta.url), 'utf8');

test('SNB-Feed: R10 und SARON (SARH) werden gelesen, Komma als Dezimaltrenner', () => {
  assert.equal(parseSnbRate(FEED, 'R10'), 0.629);
  assert.equal(parseSnbRate(FEED, 'SARH'), -0.04);
  assert.equal(parseSnbRate(FEED, 'SNBGIRO2'), -0.25);
  assert.throws(() => parseSnbRate(FEED, 'GIBTSNICHT'), /nicht im SNB RSS-Feed/);
});

test('SARON ist registriert', () => {
  assert.ok(FETCHERS['SARON']);
  assert.equal(FETCHERS['SARON'].source, 'SNB');
});

test('runCollector speichert R10 und SARON, Feed wird nur einmal geladen', async () => {
  const db = new DatabaseSync(':memory:');
  db.exec(`
    CREATE TABLE security_master (SecurityID integer PRIMARY KEY, SecurityName text, Collector integer);
    CREATE TABLE security_prices (SecurityID integer, Price real, Price_adjusted real, Price_date text, source text, created_at text, modified_at text);
    CREATE UNIQUE INDEX u ON security_prices (SecurityID, Price_date, source);
    INSERT INTO security_master VALUES (31007,'Rendite Bundesobligationen Eidgenossenschaft 10 Jahre (%)',3),(4961368,'SARON',3),(9,'Andere',43);
  `);
  const realFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async (url) => {
    calls++;
    assert.match(String(url), /snb\.ch\/public\/rss\/de\/interestRates/);
    return new Response(FEED);
  };
  try {
    const r = await runCollector({ DB: makeD1(db) });
    assert.equal(r.added, 2);
    assert.equal(r.errors, 0);
    assert.equal(calls, 1);
    const row = db.prepare('SELECT Price, Price_adjusted, source FROM security_prices WHERE SecurityID=4961368').get();
    assert.equal(row.Price, -0.04);
    assert.equal(row.Price_adjusted, -0.04);
    assert.equal(row.source, 'Collector_Worker_others_2143_UTC / SNB');
  } finally {
    globalThis.fetch = realFetch;
  }
});

test('CHF-SARON-Swaps 1-30 Jahre sind registriert (onvista)', () => {
  const years = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 20, 25, 30];
  assert.deepEqual(Object.keys(ONVISTA_CHF_SWAP_IDS).map(Number), years);
  for (const y of years) {
    const entry = FETCHERS[chfSwapSecurityName(y)];
    assert.ok(entry, 'fehlt: ' + y);
    assert.equal(entry.source, 'onvista');
  }
  assert.equal(chfSwapSecurityName(5), 'OIS CHF 5 Year Act/360 Ann vs SARON (ICWO)');
});

test('onvista-Quote: Wert 0 ist gültig, fehlender oder veralteter Wert wirft', () => {
  const now = Date.parse('2026-12-17T10:00:00Z');
  assert.equal(parseOnvistaQuote({ last: 0.3013, datetimeLast: '2026-12-16T19:27:30.747+00:00' }, now), 0.3013);
  assert.equal(parseOnvistaQuote({ last: 0, datetimeLast: '2026-12-16T19:27:30Z' }, now), 0);
  assert.throws(() => parseOnvistaQuote({ datetimeLast: '2026-12-16T19:27:30Z' }, now), /Kein Wert/);
  assert.throws(() => parseOnvistaQuote({ last: 0.3, datetimeLast: '2026-11-01T12:00:00Z' }, now), /veraltet/);
});

test('runCollector speichert Swapsätze von onvista, wiederholt bei HTTP 429', async () => {
  const db = new DatabaseSync(':memory:');
  db.exec(`
    CREATE TABLE security_master (SecurityID integer PRIMARY KEY, SecurityName text, Collector integer);
    CREATE TABLE security_prices (SecurityID integer, Price real, Price_adjusted real, Price_date text, source text, created_at text, modified_at text);
    CREATE UNIQUE INDEX u ON security_prices (SecurityID, Price_date, source);
    INSERT INTO security_master VALUES (115188378,'OIS CHF 5 Year Act/360 Ann vs SARON (ICWO)',3),(14951534,'OIS CHF 2 Year Act/360 Ann vs SARON (ICWO)',3);
  `);
  const realFetch = globalThis.fetch;
  const urls = [];
  let first429 = true;
  globalThis.fetch = async (url) => {
    urls.push(String(url));
    if (String(url).includes('/14951534/') && first429) {
      first429 = false;
      return new Response('{"statusCode":429}', { status: 429 });
    }
    const last = String(url).includes('/14951537/') ? 0.3013 : 0.1637;
    return new Response(JSON.stringify({ last, datetimeLast: new Date().toISOString() }));
  };
  try {
    const r = await runCollector({ DB: makeD1(db) }, { onvistaPauseMs: 0 });
    assert.equal(r.errors, 0, JSON.stringify(r.errorDetails));
    assert.equal(r.added, 2);
    assert.ok(urls.every(u => /^https:\/\/api\.onvista\.de\/api\/v1\/instruments\/INTEREST\/\d+\/quote$/.test(u)));
    assert.equal(urls.length, 3);
    const rows = db.prepare('SELECT SecurityID, Price, source FROM security_prices ORDER BY SecurityID').all();
    assert.deepEqual(rows.map(x => [x.SecurityID, x.Price]), [[14951534, 0.1637], [115188378, 0.3013]]);
    assert.equal(rows[0].source, 'Collector_Worker_others_2143_UTC / onvista');
  } finally {
    globalThis.fetch = realFetch;
  }
});

test('Raiffeisen: XML statt JSON -> 3 Versuche, Fehler mit Status und Antwortanfang, nur einmal pro Lauf', async () => {
  const db = new DatabaseSync(':memory:');
  db.exec(`
    CREATE TABLE security_master (SecurityID integer PRIMARY KEY, SecurityName text, Collector integer);
    CREATE TABLE security_prices (SecurityID integer, Price real, Price_adjusted real, Price_date text, source text, created_at text, modified_at text);
    CREATE UNIQUE INDEX u ON security_prices (SecurityID, Price_date, source);
    INSERT INTO security_master VALUES (31009,'Raiffeisen Winterthur Hypothek 1 Jahr Zinssatz',3),(31010,'Raiffeisen Winterthur Hypothek 5 Jahr Zinssatz',3);
  `);
  const realFetch = globalThis.fetch;
  const realSetTimeout = globalThis.setTimeout;
  let calls = 0;
  globalThis.fetch = async () => { calls++; return new Response('<?xml version="1.0"?><error>Access denied</error>', { status: 403 }); };
  globalThis.setTimeout = (fn) => realSetTimeout(fn, 0);
  try {
    const r = await runCollector({ DB: makeD1(db) });
    assert.equal(r.errors, 2);
    assert.equal(calls, 3);
    assert.match(r.errorDetails[0].error, /HTTP 403, keine JSON-Antwort: <\?xml version="1.0"\?><error>Access denied/);
  } finally {
    globalThis.fetch = realFetch;
    globalThis.setTimeout = realSetTimeout;
  }
});

// Tests für collectors/others/worker.js: SNB-Zinssätze (R10, SARON) aus dem RSS-Feed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { makeD1 } from './helpers.mjs';
import { parseSnbRate, runCollector, FETCHERS } from '../collectors/others/worker.js';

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

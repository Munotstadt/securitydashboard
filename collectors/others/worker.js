// collector-worker-others-2143-utc: Kurse/Zinssätze aus verschiedenen Quellen (SNB, Raiffeisen, onvista inkl. CHF-SARON-Swaps).
// Welche Securities abgefragt werden: security_master.Collector = COLLECTOR_ID (3, "Collector_Other").
// Pro Security wählt FETCHERS (unten) über den SecurityName die Abruf-Funktion.
// Deploy: npx wrangler deploy -c collectors/others/wrangler.jsonc (siehe collectors/README.md).
export const COLLECTOR_ID = 3; // Collector_Other in security_parameter
const SOURCE_LABEL_FALLBACK = "Collector_Worker_others_2143_UTC";

export default {
	async scheduled(event, env, ctx) {
		ctx.waitUntil(runCollector(env));
	},
	async fetch(request, env) {
		try {
			const result = await runCollector(env);
			return new Response(JSON.stringify(result, null, 2), {
				headers: { "content-type": "application/json" }
			});
		} catch (e) {
			return new Response(JSON.stringify({ error: String(e), stack: e.stack }, null, 2), {
				status: 500,
				headers: { "content-type": "application/json" }
			});
		}
	}
};

const DEFAULT_HEADERS = {
	"User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36"
};

function stripHtml(html) {
	let text = html.replace(/<script[^>]*>.*?<\/script>/gis, " ");
	text = text.replace(/<style[^>]*>.*?<\/style>/gis, " ");
	text = text.replace(/<[^>]+>/g, "\n");
	text = text.replace(/&amp;/g, "&");
	text = text.replace(/[ \t]+/g, " ");
	return text;
}

// ---------------------------------------------------------------------------
// Quelle 1: SNB RSS-Feed Zinssätze (R10, SARON)
// ---------------------------------------------------------------------------
// Der Feed enthält pro Tag ein <item> je Zinssatz (neueste zuerst), erkennbar an
// <cb:rateName>: R10 = Rendite 10-jährige Bundesobligationen, SARH = SARON Fixing
// Handelsschluss (Vortag, 2 Nachkommastellen). Werte im Format "-0,04".
const SNB_INTEREST_RATES_URL = "https://www.snb.ch/public/rss/de/interestRates";

let snbFeedCache = null;

async function getSnbInterestRatesFeed() {
	if (snbFeedCache) return snbFeedCache;
	const res = await fetch(SNB_INTEREST_RATES_URL, { headers: { "User-Agent": "Mozilla/5.0" } });
	if (!res.ok) throw new Error("SNB RSS-Feed HTTP " + res.status);
	snbFeedCache = await res.text();
	return snbFeedCache;
}

// Liefert den neuesten Wert eines Zinssatzes (rateName) aus dem Feed-XML.
export function parseSnbRate(xml, rateName) {
	const items = xml.match(/<item[\s>][\s\S]*?<\/item>/g) || [];
	const nameRe = new RegExp("<cb:rateName>\\s*" + rateName + "\\s*</cb:rateName>");
	for (const item of items) {
		if (nameRe.test(item)) {
			const m = item.match(/<cb:value>\s*([\d,.\-]+)\s*<\/cb:value>/);
			if (m) return parseFloat(m[1].replace(",", "."));
		}
	}
	throw new Error(rateName + " nicht im SNB RSS-Feed gefunden");
}

function makeSnbRateFetcher(rateName) {
	return async function () {
		return parseSnbRate(await getSnbInterestRatesFeed(), rateName);
	};
}

// ---------------------------------------------------------------------------
// Quelle 2: Raiffeisen API (Hypothekarzinsen Winterthur)
// ---------------------------------------------------------------------------
const RAIFFEISEN_DURATION_MAP = {
	12: "Raiffeisen Winterthur Hypothek 1 Jahr Zinssatz",
	60: "Raiffeisen Winterthur Hypothek 5 Jahr Zinssatz",
	120: "Raiffeisen Winterthur Hypothek 10 Jahr Zinssatz",
	180: "Raiffeisen Winterthur Hypothek 15 Jahr Zinssatz"
};

let raiffeisenRatesCache = null;
let raiffeisenError = null; // Fehler des ersten Abrufs: die übrigen Laufzeiten nicht erneut versuchen

async function getRaiffeisenRates() {
	if (raiffeisenRatesCache) return raiffeisenRatesCache;
	if (raiffeisenError) throw raiffeisenError;
	// Die API antwortet zeitweise (Bot-Schutz?) mit einer XML-Seite statt JSON: bis zu 3 Versuche,
	// danach Fehler mit HTTP-Status und Anfang der Antwort, damit die Ursache im Run-Log steht.
	let data = null;
	let lastError = "";
	for (let attempt = 0; attempt < 3 && data === null; attempt++) {
		if (attempt > 0) await sleep(2000 * attempt);
		const res = await fetch("https://api.raiffeisen.ch/loan-product-service/v1/products", {
			headers: {
				"Accept": "application/json",
				"Content-Type": "application/json",
				"x-rai-bankcode": "1485",
				"x-rai-channel": "INFORMATION",
				"User-Agent": DEFAULT_HEADERS["User-Agent"],
				"Accept-Language": "de-CH,de;q=0.9",
				"Origin": "https://www.raiffeisen.ch",
				"Referer": "https://www.raiffeisen.ch/winterthur/de/privatkunden/wohnen-und-hypotheken/hypothekarzinsen.html"
			}
		});
		const body = await res.text();
		try {
			data = JSON.parse(body);
		} catch (e) {
			lastError = "Raiffeisen-API HTTP " + res.status + ", keine JSON-Antwort: " + body.replace(/\s+/g, " ").slice(0, 300);
		}
	}
	if (data === null) {
		raiffeisenError = new Error(lastError);
		throw raiffeisenError;
	}
	const fixed = data.find(function (p) { return p.type === "FIXED"; });
	const ratesByMonths = {};
	fixed.variants.forEach(function (v) {
		if (RAIFFEISEN_DURATION_MAP[v.durationInMonths]) {
			ratesByMonths[v.durationInMonths] = v.rate;
		}
	});
	const result = {};
	Object.keys(RAIFFEISEN_DURATION_MAP).forEach(function (months) {
		if (ratesByMonths[months] !== undefined) {
			result[RAIFFEISEN_DURATION_MAP[months]] = ratesByMonths[months];
		}
	});
	raiffeisenRatesCache = result;
	return result;
}

function makeRaiffeisenRateFetcher(securityName) {
	return async function () {
		const rates = await getRaiffeisenRates();
		if (!(securityName in rates)) {
			throw new Error("'" + securityName + "' nicht in Raiffeisen-API-Antwort enthalten");
		}
		return rates[securityName];
	};
}

// ---------------------------------------------------------------------------
// Quelle 3: onvista (STOXX Europe 600 EUR NR)
// ---------------------------------------------------------------------------
async function fetchOnvistaStoxx() {
	const res = await fetch(
		"https://api.onvista.de/api/v1/instruments/INDEX/1544657/quote?idNotation=&range=D1",
		{ headers: { "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36", "Accept": "application/json" } }
	);
	const d = await res.json();
	return parseFloat(d.last || d.previousLast);
}

// ---------------------------------------------------------------------------
// Quelle 3b: onvista CHF-SARON-Swapsätze (OIS, 1-30 Jahre)
// ---------------------------------------------------------------------------
// onvista "CHF INT RATE SWAP (ANN/6MO) CHF SARON n YEARS" (Quelle OTC Data Services).
// Schlüssel = Laufzeit in Jahren, Wert = onvista-Instrument-ID (entityValue, Typ INTEREST).
// Neu angelegte Securities verwenden diese ID auch als SecurityID; 1/5/10/15/20/30 Jahre
// existierten schon vorher (SecurityID = UBS-Valor 1151883xx).
export const ONVISTA_CHF_SWAP_IDS = {
	1: "108510487",
	2: "14951534",
	3: "14951535",
	4: "14951536",
	5: "14951537",
	6: "14951538",
	7: "14951539",
	8: "14951541",
	9: "14951542",
	10: "14951978",
	11: "108510486",
	12: "20928465",
	13: "108510488",
	14: "108510489",
	15: "20928464",
	20: "20928463",
	25: "108510490",
	30: "25830770"
};

export function chfSwapSecurityName(years) {
	return "OIS CHF " + years + " Year Act/360 Ann vs SARON (ICWO)";
}

const ONVISTA_MAX_AGE_DAYS = 7; // ältere Kurse gelten als veraltet und werden nicht gespeichert
const ONVISTA_PAUSE_MS = 400;   // Pause zwischen onvista-Abrufen (onvista antwortet sonst mit HTTP 429)
const ONVISTA_RETRIES = 3;

let onvistaLastCallAt = 0;

function sleep(ms) {
	return new Promise(function (resolve) { setTimeout(resolve, ms); });
}

// Liest den letzten Wert aus einer onvista-quote-Antwort und prüft dessen Alter.
export function parseOnvistaQuote(d, now) {
	const value = Number(d && d.last);
	if (!Number.isFinite(value)) throw new Error("Kein Wert (last) in der onvista-Antwort");
	const ts = Date.parse(d.datetimeLast);
	if (Number.isFinite(ts) && (now || Date.now()) - ts > ONVISTA_MAX_AGE_DAYS * 86400000) {
		throw new Error("onvista-Wert veraltet (" + d.datetimeLast + ")");
	}
	return value;
}

async function fetchOnvistaInterest(instrumentId, pauseMs) {
	const url = "https://api.onvista.de/api/v1/instruments/INTEREST/" + instrumentId + "/quote";
	for (let attempt = 0; ; attempt++) {
		const wait = onvistaLastCallAt + pauseMs - Date.now();
		if (wait > 0) await sleep(wait);
		onvistaLastCallAt = Date.now();
		const res = await fetch(url, { headers: Object.assign({ "Accept": "application/json" }, DEFAULT_HEADERS) });
		if (res.status === 429 && attempt < ONVISTA_RETRIES) {
			await sleep(pauseMs * 5 * Math.pow(2, attempt));
			continue;
		}
		if (!res.ok) throw new Error("onvista HTTP " + res.status + " (Instrument " + instrumentId + ")");
		return parseOnvistaQuote(await res.json());
	}
}

function makeOnvistaInterestFetcher(instrumentId) {
	return function (options) {
		const pauseMs = options && options.onvistaPauseMs !== undefined ? options.onvistaPauseMs : ONVISTA_PAUSE_MS;
		return fetchOnvistaInterest(instrumentId, pauseMs);
	};
}

// ---------------------------------------------------------------------------
// Quelle 4: Raiffeisen Futura II Fonds (HTML-Scraping)
// ---------------------------------------------------------------------------
function makeRaiffeisenFuturaFetcher(fundId) {
	return async function () {
		const url = "https://boerse.raiffeisen.ch/fonds/detail/" + fundId + "?exchangeid=393";
		const res = await fetch(url, { headers: DEFAULT_HEADERS });
		const html = await res.text();
		const text = stripHtml(html);
		const m = text.match(/\bCHF\s*\n+\s*([\d']+[.,]\d+)/);
		if (!m) {
			throw new Error("Preis-Muster auf der Raiffeisen-Fondsseite (fund_id=" + fundId + ") nicht gefunden");
		}
		const price = parseFloat(m[1].replace(/'/g, "").replace(",", "."));
		if (price <= 0) throw new Error("Unplausibler Preis für fund_id=" + fundId);
		return price;
	};
}

// ---------------------------------------------------------------------------
// Quelle 5: Raiffeisen Börse - Goldvreneli 20 Fr. (Ankaufspreis)
// ---------------------------------------------------------------------------
async function fetchRaiffeisenVreneliAnkauf() {
	const res = await fetch("https://boerse.raiffeisen.ch/edelmetalle", { headers: DEFAULT_HEADERS });
	const html = await res.text();
	const text = stripHtml(html);
	const m = text.match(/20 Fr\.\s*Vreneli[\s\S]*?([\d']+[.,]\d+)\s*\n+\s*([\d']+[.,]\d+)/);
	if (!m) {
		throw new Error("Preis-Muster für '20 Fr. Vreneli' nicht gefunden");
	}
	const ankauf = parseFloat(m[1].replace(/'/g, "").replace(",", "."));
	if (ankauf <= 0) throw new Error("Unplausibler Ankaufspreis");
	return ankauf;
}

// ---------------------------------------------------------------------------
// Registry: SecurityName -> { fetch, source }
// ---------------------------------------------------------------------------
export const FETCHERS = {
	"Rendite Bundesobligationen Eidgenossenschaft 10 Jahre (%)": { fetch: makeSnbRateFetcher("R10"), source: "SNB" },
	"SARON": { fetch: makeSnbRateFetcher("SARH"), source: "SNB" },
	"STOXX Europe 600 EUR NR": { fetch: fetchOnvistaStoxx, source: "onvista" },
	"Raiffeisen Winterthur Hypothek 1 Jahr Zinssatz": { fetch: makeRaiffeisenRateFetcher("Raiffeisen Winterthur Hypothek 1 Jahr Zinssatz"), source: "RB Winterthur" },
	"Raiffeisen Winterthur Hypothek 5 Jahr Zinssatz": { fetch: makeRaiffeisenRateFetcher("Raiffeisen Winterthur Hypothek 5 Jahr Zinssatz"), source: "RB Winterthur" },
	"Raiffeisen Winterthur Hypothek 10 Jahr Zinssatz": { fetch: makeRaiffeisenRateFetcher("Raiffeisen Winterthur Hypothek 10 Jahr Zinssatz"), source: "RB Winterthur" },
	"Raiffeisen Winterthur Hypothek 15 Jahr Zinssatz": { fetch: makeRaiffeisenRateFetcher("Raiffeisen Winterthur Hypothek 15 Jahr Zinssatz"), source: "RB Winterthur" },
	"Raiffeisen Futura II - Systematic Invest Equity (Vorsorge)": { fetch: makeRaiffeisenFuturaFetcher("114426954"), source: "Raiffeisen Börse" },
	"Raiffeisen Futura II - Systematic Invest Equity B (Samantha)": { fetch: makeRaiffeisenFuturaFetcher("114426952"), source: "Raiffeisen Börse" },
	"Gold Vreneli (CHF 20)": { fetch: fetchRaiffeisenVreneliAnkauf, source: "Raiffeisen Börse" }
};

Object.keys(ONVISTA_CHF_SWAP_IDS).forEach(function (years) {
	FETCHERS[chfSwapSecurityName(years)] = { fetch: makeOnvistaInterestFetcher(ONVISTA_CHF_SWAP_IDS[years]), source: "onvista" };
});

// ---------------------------------------------------------------------------
// Hauptlogik
// ---------------------------------------------------------------------------
export async function runCollector(env, options) {
	// Caches pro Lauf zurücksetzen (Worker-Isolate kann zwischen Läufen wiederverwendet werden).
	snbFeedCache = null;
	raiffeisenRatesCache = null;
	raiffeisenError = null;

	const securities = await fetchActiveSecurities(env);
	const priceDate = nowInZurich();

	let added = 0;
	let skipped = 0;
	let errors = 0;
	const errorDetails = [];
	const priceRecords = [];

	for (const item of securities) {
		const securityId = item.SecurityID;
		const name = item.SecurityName;
		const entry = FETCHERS[name];

		if (!entry) {
			errors++;
			errorDetails.push({ name: name, securityId: securityId, error: "Keine Fetch-Funktion registriert" });
			continue;
		}

		try {
			const price = await entry.fetch(options);
			priceRecords.push({
				securityId: securityId,
				price: Math.round(price * 100000) / 100000,
				priceDate: priceDate,
				source: SOURCE_LABEL_FALLBACK + " / " + entry.source
			});
		} catch (e) {
			errors++;
			errorDetails.push({ name: name, securityId: securityId, error: String(e) });
		}
	}

	let dbErrors = 0;
	if (priceRecords.length > 0) {
		try {
			const results = await insertPricesBatch(env, priceRecords);
			for (const r of results) {
				if (r) {
					added++;
				} else {
					skipped++;
				}
			}
		} catch (e) {
			dbErrors = priceRecords.length;
			errorDetails.push({ error: "Batch insert failed: " + String(e) });
		}
	}

	const status = (errors === 0 && dbErrors === 0) ? "OK" : "ERROR";
	let detail = (errors || dbErrors) ? (errors + " fetch/registry error(s), " + dbErrors + " db error(s)") : "";
	if (errorDetails.length) {
		detail += ": " + errorDetails.map(function (d) { return (d.name || "") + " " + d.error; }).join("; ");
	}
	await logRun(env, SOURCE_LABEL_FALLBACK, status, added, detail.slice(0, 2000));

	return {
		added: added,
		skipped: skipped,
		errors: errors,
		dbErrors: dbErrors,
		errorDetails: errorDetails,
		totalSecurities: securities.length,
		priceDate: priceDate,
		timestamp: new Date().toISOString()
	};
}

async function fetchActiveSecurities(env) {
	const query = 'SELECT "SecurityID", "SecurityName" FROM "security_master" WHERE "Collector" = ?';
	const stmt = env.DB.prepare(query).bind(COLLECTOR_ID);
	const response = await stmt.all();
	return response.results;
}

function nowInZurich() {
	const formatter = new Intl.DateTimeFormat("en-CA", {
		timeZone: "Europe/Zurich",
		year: "numeric",
		month: "2-digit",
		day: "2-digit",
		hour: "2-digit",
		minute: "2-digit",
		second: "2-digit",
		hour12: false
	});
	const parts = formatter.formatToParts(new Date());
	const values = {};
	for (let i = 0; i < parts.length; i++) {
		values[parts[i].type] = parts[i].value;
	}
	return values.year + "-" + values.month + "-" + values.day + " " + values.hour + ":" + values.minute + ":" + values.second;
}

async function insertPricesBatch(env, priceRecords) {
	const query = 'INSERT INTO "security_prices" ("SecurityID", "Price", "Price_adjusted", "Price_date", "source", "created_at", "modified_at") VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT("SecurityID", "Price_date", "source") DO UPDATE SET "Price" = excluded."Price", "Price_adjusted" = excluded."Price_adjusted", "modified_at" = excluded."modified_at"';

	const statements = priceRecords.map(function (r) {
		return env.DB.prepare(query).bind(r.securityId, r.price, r.price, r.priceDate, r.source, r.priceDate, r.priceDate);
	});

	const results = await env.DB.batch(statements);
	return results.map(function (res) {
		return res.meta.changes > 0;
	});
}

async function logRun(env, collectorType, status, dataPoints, detail) {
	try {
		const createTableSql = 'CREATE TABLE IF NOT EXISTS "security_collector_runs" ("id" INTEGER PRIMARY KEY AUTOINCREMENT, "collectortype" text, "runat" text, "status" text, "datapoints" text, "detail" text, "trigger" text, "runid" text, "runnumber" text, "created_at" text NOT NULL DEFAULT (datetime(\'now\')))';
		await env.DB.prepare(createTableSql).run();

		const insertSql = 'INSERT INTO "security_collector_runs" ("collectortype", "runat", "status", "datapoints", "detail", "trigger", "runid", "runnumber") VALUES (?, ?, ?, ?, ?, ?, ?, ?)';
		await env.DB.prepare(insertSql).bind(
			collectorType,
			nowInZurich(),
			status,
			String(dataPoints),
			detail || "",
			"Scheduled",
			"",
			""
		).run();
	} catch (e) {
		console.log("[run_log] Konnte security_collector_runs-Eintrag nicht schreiben (ignoriert): " + String(e));
	}
}

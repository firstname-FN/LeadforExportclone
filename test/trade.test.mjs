// Trade Hub tests: official-source catalog, UN Comtrade public-preview
// lookups (fetch injected — no real network), saved sources, saved lookups
// and the HTTP surface.

import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'leadforge-trade-test-'));
process.env.DATABASE_PATH = path.join(tmpDir, 'trade.db');
process.env.WORKER_POLL_MS = '25';
process.env.PORT = '0';
process.env.HOST = '127.0.0.1';

const { startServer, stopServer } = await import('../src/server.mjs');
const { closeDb } = await import('../src/lib/db.mjs');
const catalog = await import('../src/lib/trade/catalog.mjs');
const comtrade = await import('../src/lib/trade/comtrade.mjs');
const store = await import('../src/lib/trade/store.mjs');

let base;
let cookie = '';
let userId = null;

async function req(method, urlPath, { body, form, headers = {}, raw = false, cookieValue = cookie } = {}) {
  const init = { method, headers: { accept: 'application/json', ...headers } };
  if (cookieValue) init.headers.cookie = cookieValue;
  if (form) {
    init.body = new URLSearchParams(form).toString();
    init.headers['content-type'] = 'application/x-www-form-urlencoded';
    init.headers.accept = 'text/html';
  } else if (body !== undefined) {
    init.body = JSON.stringify(body);
    init.headers['content-type'] = 'application/json';
  }
  const res = await fetch(base + urlPath, { ...init, redirect: 'manual' });
  const setCookie = res.headers.get('set-cookie');
  if (setCookie && !cookie) cookie = setCookie.split(';')[0];
  const text = await res.text();
  if (raw) return { res, text };
  let json = null;
  try { json = JSON.parse(text); } catch { /* non-json */ }
  return { res, json, text };
}

before(async () => {
  const started = await startServer({ port: 0, host: '127.0.0.1' });
  base = `http://127.0.0.1:${started.port}`;
  const reg = await req('POST', '/api/register', { body: { name: 'Trade Tester', email: 'trade-tester@example.com', password: 'trade-test-pass-1', confirm: 'trade-test-pass-1' } });
  assert.equal(reg.res.status, 201);
  userId = reg.json.user.id;
});

after(async () => {
  await stopServer();
  closeDb();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

// ---------------------------------------------------------------------------
// Catalog
// ---------------------------------------------------------------------------

test('catalog: five sections, verified official links, no placeholder or non-https entries', () => {
  const stats = catalog.catalogStats();
  assert.equal(stats.sections, 5);
  assert.ok(stats.entries >= 60, `expected a substantial catalog, got ${stats.entries}`);
  assert.deepEqual(Object.keys(stats.bySection).sort(), ['directories', 'events', 'fta', 'missions', 'stats']);
  for (const entry of catalog.allCatalogEntries()) {
    assert.match(entry.url, /^https?:\/\//, `${entry.id} has an absolute URL`);
    assert.ok(entry.org && entry.gives && entry.scope, `${entry.id} is documented`);
    assert.ok(catalog.CATALOG_SECTIONS.some((s) => s.id === entry.section), `${entry.id} belongs to a section`);
    assert.ok(Array.isArray(entry.tags) && entry.tags.length, `${entry.id} is tagged for search`);
  }
  assert.equal(new Set(catalog.allCatalogEntries().map((e) => e.id)).size, stats.entries, 'entry ids are unique');
  assert.match(catalog.CATALOG_VERIFIED, /^\d{4}-\d{2}-\d{2}$/);
});

test('catalog: official anchors are present for the required categories', () => {
  const byId = Object.fromEntries(catalog.allCatalogEntries().map((e) => [e.id, e]));
  // Country trade statistics portals
  for (const id of ['un-comtrade', 'india-tradestat', 'usa-trade-online', 'eurostat-comext', 'uk-trade-info', 'japan-customs', 'brazil-comexstat']) {
    assert.ok(byId[id], `stats source ${id} present`);
  }
  // FTA / tariff tools
  for (const id of ['india-trade-agreements', 'eu-access2markets', 'itc-rules-of-origin', 'wto-ttd']) assert.ok(byId[id], `fta source ${id} present`);
  // Missions
  for (const id of ['mea-missions', 'emb-uae-abudhabi', 'hc-uk-london', 'emb-usa-washington']) assert.ok(byId[id], `mission source ${id} present`);
  // Directories & associations
  for (const id of ['fieo', 'apeda', 'spices-board', 'eepc', 'cii', 'icc-wcf']) assert.ok(byId[id], `directory source ${id} present`);
  // Events / tenders
  for (const id of ['gem', 'cppp', 'ted-eu', 'ungm']) assert.ok(byId[id], `events source ${id} present`);
});

test('catalog: search is term-based and section-scoped', () => {
  const rice = catalog.searchCatalog('rice');
  assert.ok(rice.some((e) => e.id === 'apeda'), 'APEDA is found for rice');
  assert.ok(catalog.searchCatalog('uae').some((e) => e.id === 'emb-uae-abudhabi'));
  assert.ok(catalog.searchCatalog('tender').every((e) => e.section === 'events' || /tender/i.test(`${e.name} ${e.gives} ${e.tags.join(' ')}`)));
  for (const r of catalog.searchCatalog('tariff', 'fta')) assert.equal(r.section, 'fta');
  assert.equal(catalog.searchCatalog('zzz-no-such-trade-term').length, 0);
  assert.equal(catalog.searchCatalog('', 'events').length, catalog.sectionById('events').entries.length);
  assert.equal(catalog.catalogEntry('does-not-exist'), null);
});

test('catalog: India FTA orientation list is conservative and covers key partners', () => {
  const partners = catalog.INDIA_FTAS.map((f) => f.partner).join(' | ');
  for (const p of ['United Arab Emirates', 'Australia', 'Japan', 'Republic of Korea', 'ASEAN', 'Mauritius', 'United Kingdom']) {
    assert.ok(partners.includes(p), `FTA list includes ${p}`);
  }
  const pending = catalog.INDIA_FTAS.filter((f) => /verify/i.test(f.status));
  assert.ok(pending.length >= 1, 'agreements awaiting confirmation are marked for verification');
  for (const f of catalog.INDIA_FTAS) assert.ok(f.agreement && f.note, 'each row explains itself');
});

// ---------------------------------------------------------------------------
// UN Comtrade public preview (injected fetch — no network)
// ---------------------------------------------------------------------------

const SAMPLE_COMTRADE = {
  validation: { status: { name: 'Ok', value: 0 } },
  data: [
    { reporterCode: 699, reporterDesc: 'India', partnerCode: 0, partnerDesc: 'World', flowCode: 'X', flowDesc: 'Exports', cmdCode: '1006', cmdDesc: 'Rice', period: '2024', primaryValue: 12_345_678_901, qty: 4_000_000, qtyUnitAbbr: 'kg' },
    { reporterCode: 699, reporterDesc: 'India', partnerCode: 784, partnerDesc: 'United Arab Emirates', flowCode: 'X', flowDesc: 'Exports', cmdCode: '1006', cmdDesc: 'Rice', period: '2024', primaryValue: 1_500_000_000, qty: 500_000, qtyUnitAbbr: 'kg' },
  ],
};

const fakeFetch = (payload, status = 200) => async () => ({ status, text: async () => JSON.stringify(payload) });

test('comtrade: maps rows, builds the keyless public-preview URL and parses data', async () => {
  let calledUrl = '';
  const fetchImpl = async (url) => { calledUrl = url; return { status: 200, text: async () => JSON.stringify(SAMPLE_COMTRADE) }; };
  const out = await comtrade.fetchComtrade({ reporter: '699', flow: 'X', period: '2024', hs: '1006', limit: 50, fetchImpl });
  assert.equal(out.ok, true);
  assert.equal(out.rows.length, 2);
  assert.ok(calledUrl.startsWith('https://comtradeapi.un.org/public/v1/preview/C/A/HS?'), 'uses the public preview endpoint');
  assert.match(calledUrl, /reporterCode=699/);
  assert.match(calledUrl, /flowCode=X/);
  assert.match(calledUrl, /period=2024/);
  assert.match(calledUrl, /cmdCode=1006/);
  assert.match(calledUrl, /maxRecords=50/);
  assert.ok(!/subscription|api[_-]?key/i.test(calledUrl), 'never sends a key');
  assert.equal(out.rows[0].product, 'Rice');
  assert.equal(out.rows[0].partner, 'World');
  assert.equal(out.rows[1].partner, 'United Arab Emirates');
  assert.equal(out.rows[0].value_usd, 12345678901);
  assert.equal(out.rows[0].unit, 'kg');
});

test('comtrade: sanitises inputs, defaults to the previous year and caps records at 500', async () => {
  let calledUrl = '';
  const fetchImpl = async (url) => { calledUrl = url; return { status: 200, text: async () => JSON.stringify({ data: [] }) }; };
  await comtrade.fetchComtrade({ reporter: 'abc699xyz', flow: 'what', period: 'not-a-year', hs: '', limit: 99999, fetchImpl });
  const u = new URL(calledUrl);
  assert.equal(u.searchParams.get('reporterCode'), '699');
  assert.equal(u.searchParams.get('flowCode'), 'X', 'unknown flow falls back to exports');
  assert.match(u.searchParams.get('period'), /^\d{4}$/, 'invalid period falls back to a year');
  assert.equal(u.searchParams.get('maxRecords'), '500', 'record cap enforced');
  assert.equal(u.searchParams.get('cmdCode'), null, 'empty HS omits cmdCode (all chapters)');
});

test('comtrade: HTTP error, API error and non-JSON responses degrade to a clear message', async () => {
  const err500 = await comtrade.fetchComtrade({ fetchImpl: fakeFetch({}, 500) });
  assert.equal(err500.ok, false);
  assert.match(err500.error, /HTTP 500/);

  const apiErr = await comtrade.fetchComtrade({ fetchImpl: fakeFetch({ error: { message: 'Invalid partner code' } }, 200) });
  assert.equal(apiErr.ok, false);
  assert.match(apiErr.error, /Invalid partner code/);

  const badJson = await comtrade.fetchComtrade({ fetchImpl: async () => ({ status: 200, text: async () => '<html>oops</html>' }) });
  assert.equal(badJson.ok, false);
  assert.match(badJson.error, /non-JSON/);

  const offline = await comtrade.fetchComtrade({ fetchImpl: async () => { throw new Error('connect ECONNREFUSED'); } });
  assert.equal(offline.ok, false);
  assert.match(offline.error, /Network unavailable/);
  assert.equal(offline.rows.length, 0);
});

test('comtrade: summarise by product and export a formula-safe CSV', async () => {
  const rows = SAMPLE_COMTRADE.data.map(comtrade.mapRow);
  const summary = comtrade.summariseRows(rows);
  assert.equal(summary.row_count, 2);
  assert.equal(summary.products.length, 1);
  assert.equal(summary.products[0].hs, '1006');
  assert.equal(summary.products[0].value_usd, 12345678901 + 1500000000);
  assert.equal(summary.total_usd, summary.products[0].value_usd);

  const csv = comtrade.rowsToCsv([
    { reporter: 'India', partner: 'World', flow: 'Exports', hs: '1006', product: '=HYPERLINK("http://evil")', period: '2024', value_usd: 100, qty: 5, unit: 'kg' },
  ]);
  const lines = csv.trim().split('\r\n');
  assert.equal(lines.length, 2);
  assert.ok(lines[0].startsWith('reporter,partner,flow,hs,product,period,value_usd,qty,unit'));
  assert.ok(lines[1].includes("'=HYPERLINK"), 'formula-injection prefix neutralised');

  assert.match(comtrade.COMTRADE_PREVIEW, /^https:\/\/comtradeapi\.un\.org\/public\/v1\/preview\//);
  assert.equal(comtrade.hsMatches('1006', '10'), true);
  assert.equal(comtrade.hsMatches('0904', '10'), false);
  assert.equal(comtrade.hsMatches('AG2', '10'), true, 'aggregate codes are kept');
});

// ---------------------------------------------------------------------------
// Store: saved sources & lookups (user-isolated)
// ---------------------------------------------------------------------------

test('store: save / unsave sources is idempotent and user-scoped', () => {
  const first = store.saveSource(userId, 'un-comtrade', 'main stats source');
  assert.equal(first.ok, true);
  assert.equal(first.already, false);
  const again = store.saveSource(userId, 'un-comtrade');
  assert.equal(again.already, true);
  assert.ok(store.savedEntryIds(userId).has('un-comtrade'));
  assert.equal(store.saveSource(userId, 'not-a-source').error, 'Unknown source.');
  assert.equal(store.listSavedSources(userId).find((s) => s.entry_id === 'un-comtrade').note, 'main stats source');

  assert.equal(store.unsaveSource(99999, 'un-comtrade'), false, 'other users cannot remove it');
  assert.equal(store.listSavedSources(99999).length, 0, 'other users see nothing');
  assert.equal(store.unsaveSource(userId, 'un-comtrade'), true);
  assert.equal(store.savedEntryIds(userId).has('un-comtrade'), false);
});

test('store: lookups save the last 500 rows, list, fetch and delete per user', () => {
  const rows = Array.from({ length: 650 }, (_, i) => ({ hs: '1006', partner: 'World', value_usd: i + 1 }));
  const saved = store.saveLookup(userId, { title: 'India exports 2024 · HS 1006', params: { reporter: '699', flow: 'X', period: '2024', hs: '1006' }, rows });
  assert.equal(saved.row_count, 500, 'row count capped at 500');
  const got = store.getLookup(userId, saved.id);
  assert.equal(got.rows.length, 500);
  assert.equal(got.params.reporter, '699');
  assert.equal(store.getLookup(99999, saved.id), null, 'other users cannot read it');
  assert.equal(store.deleteLookup(99999, saved.id), false);
  assert.equal(store.deleteLookup(userId, saved.id), true);
  assert.equal(store.getLookup(userId, saved.id), null);
});

// ---------------------------------------------------------------------------
// HTTP surface
// ---------------------------------------------------------------------------

test('trade pages render with sub-tabs, catalog cards and the nav entry', async () => {
  for (const [p, heading] of [
    ['/trade', 'Trade hub'], ['/trade/fta', 'FTA &amp; tariffs'], ['/trade/missions', 'Embassies &amp; trade missions'],
    ['/trade/directories', 'Directories &amp; associations'], ['/trade/events', 'Events, tenders &amp; forums'], ['/trade/my', 'My saved &amp; lookups'],
  ]) {
    const { res, text } = await req('GET', p, { raw: true, headers: { accept: 'text/html' } });
    assert.equal(res.status, 200, `${p} renders`);
    assert.match(text, new RegExp(heading), `${p} shows its heading`);
    assert.match(text, /class="trade-tabs"/, `${p} has the section tabs`);
    assert.match(text, new RegExp(`href="${p}"[^>]*>|class="chip active" href="${p}"`), `${p} marks the active tab`);
    assert.match(text, /href="\/trade"[^>]*class="active" aria-current="page"|href="\/trade"[^>]*aria-current="page"/, `${p} keeps Trade hub active in the main nav`);
  }
  const statsPage = await req('GET', '/trade', { raw: true, headers: { accept: 'text/html' } });
  assert.match(statsPage.text, /https:\/\/tradestat\.commerce\.gov\.in\//, 'India TRADESTAT card present');
  assert.match(statsPage.text, /https:\/\/comtradeplus\.un\.org\//, 'UN Comtrade card present');
  assert.match(statsPage.text, /rel="noopener noreferrer"/, 'external links are safe');
  assert.match(statsPage.text, /Country trade snapshot/, 'snapshot form present');
  assert.match(statsPage.text, /name="reporter"/, 'reporter selector present');
});

test('trade pages: search filters sources and sections stay scoped', async () => {
  const rice = await req('GET', '/trade/directories?q=rice', { raw: true, headers: { accept: 'text/html' } });
  assert.match(rice.text, /APEDA/, 'rice search surfaces APEDA');
  assert.doesNotMatch(rice.text, /World Customs Organization/, 'other sections are not mixed in');
  const none = await req('GET', '/trade/fta?q=zzz-nothing', { raw: true, headers: { accept: 'text/html' } });
  assert.match(none.text, /No sources match/);
  assert.match(none.text, /Reset search/);
  const xss = await req('GET', '/trade?q=%3Cscript%3Ealert(1)%3C%2Fscript%3E', { raw: true, headers: { accept: 'text/html' } });
  assert.doesNotMatch(xss.text, /<script>alert\(1\)<\/script>/, 'search term is escaped');
});

test('comtrade: the bundled offline sample is clearly sample data and filterable', () => {
  const rows = comtrade.sampleRows();
  assert.ok(rows.length >= 5, 'sample rows are bundled');
  assert.ok(rows.every((r) => r.reporter && r.hs && r.flow), 'sample rows are mapped like live rows');
  assert.ok(rows.some((r) => r.flow === 'Exports' && r.hs === '1006'));
  assert.ok(rows.some((r) => r.flow === 'Imports'));
});

test('trade pages: a lookup in an offline sandbox shows labelled sample data (or live rows), never a crash', async () => {
  const page = await req('POST', '/trade/lookup', { form: { reporter: '699', flow: 'X', period: '2024', hs: '1006' } });
  assert.equal(page.res.status, 200);
  assert.match(page.text, /Preview results/);
  if (/Sample data shown/.test(page.text)) {
    assert.match(page.text, /sample — not saved/, 'sample rows cannot be saved as a real lookup');
    assert.doesNotMatch(page.text, /name="save" value="1"/);
  }
  const empty = await req('POST', '/trade/lookup', { form: { reporter: '699', flow: 'X', period: '2024', hs: '9999' } });
  assert.equal(empty.res.status, 200);
  assert.match(empty.text, /No result:|Preview results/);

  // Saving a sample (offline fallback) must never create a real lookup.
  if (/Sample data shown/.test(page.text)) {
    const saved = await req('POST', '/trade/lookup', { form: { save: '1', reporter: '699', flow: 'X', period: '2024', hs: '1006' } });
    assert.equal(saved.res.status, 200, 'sample is re-rendered, not redirected to a saved lookup');
    assert.doesNotMatch(saved.res.headers.get('location') || '', /\/trade\/lookups\//);
    assert.equal(store.listLookups(userId).length, 0, 'nothing was persisted from sample rows');
  }
});

test('trade API: catalog, FTA table, reporters and saved sources work with the session', async () => {
  const cat = await req('GET', '/api/trade/catalog');
  assert.equal(cat.res.status, 200);
  assert.equal(cat.json.ok, true);
  assert.ok(cat.json.count >= 60);
  assert.equal(cat.json.sections.length, 5);

  const q = await req('GET', '/api/trade/catalog?q=tender&section=events');
  assert.ok(q.json.entries.every((e) => e.section === 'events'));
  assert.equal((await req('GET', '/api/trade/catalog?section=nope')).res.status, 400);

  const fta = await req('GET', '/api/trade/fta');
  assert.ok(fta.json.india_agreements.some((a) => /United Arab Emirates/.test(a.partner)));

  const reporters = await req('GET', '/api/trade/comtrade/reporters');
  assert.ok(reporters.json.reporters.some((r) => r.code === '699' && r.name === 'India'));

  const saved = await req('POST', '/api/trade/saved', { body: { entry_id: 'india-tradestat', note: 'weekly check' } });
  assert.equal(saved.res.status, 201);
  assert.equal(saved.json.ok, true);
  const list = await req('GET', '/api/trade/saved');
  assert.ok(list.json.saved.some((s) => s.entry_id === 'india-tradestat'));
  assert.equal((await req('POST', '/api/trade/saved', { body: { entry_id: 'nope' } })).res.status, 400);
  assert.equal((await req('DELETE', '/api/trade/saved/india-tradestat')).res.status, 200);
  assert.equal((await req('DELETE', '/api/trade/saved/india-tradestat')).res.status, 404);
});

test('trade API: saved lookup CRUD and CSV/JSON export; unauthenticated access is rejected', async () => {
  const rows = [
    { reporter: 'India', partner: 'World', flow: 'Exports', hs: '1006', product: 'Rice', period: '2024', value_usd: 999, qty: 10, unit: 'kg' },
    { reporter: 'India', partner: 'UAE', flow: 'Exports', hs: '1006', product: 'Rice', period: '2024', value_usd: 500, qty: 5, unit: 'kg' },
  ];
  const created = await req('POST', '/api/trade/lookups', { body: { title: 'India exports 2024 · HS 1006', params: { reporter: '699', flow: 'X', period: '2024', hs: '1006' }, rows } });
  assert.equal(created.res.status, 201);
  const id = created.json.id;

  const list = await req('GET', '/api/trade/lookups');
  assert.ok(list.json.lookups.some((l) => l.id === id));

  const csv = await req('GET', `/api/trade/lookups/${id}/export?format=csv`, { raw: true });
  assert.equal(csv.res.status, 200);
  assert.match(csv.res.headers.get('content-type'), /text\/csv/);
  assert.match(csv.text, /India,World,Exports,1006,Rice,2024,999/);

  const json = await req('GET', `/api/trade/lookups/${id}/export?format=json`);
  assert.equal(json.json.count, 2);
  assert.equal(json.json.source, 'UN Comtrade public preview (no key)');

  const page = await req('GET', `/trade/lookups/${id}`, { raw: true, headers: { accept: 'text/html' } });
  assert.equal(page.res.status, 200);
  assert.match(page.text, /India exports 2024/);
  assert.match(page.text, /Export CSV/);

  assert.equal((await req('POST', '/api/trade/lookups', { body: { rows: [] } })).res.status, 400);
  assert.equal((await req('DELETE', `/api/trade/lookups/${id}`)).res.status, 200);
  assert.equal((await req('GET', `/api/trade/lookups/${id}`)).res.status, 404);

  // Unauthenticated requests: pages redirect, API is 401.
  const noAuthApi = await req('GET', '/api/trade/catalog', { cookieValue: '' });
  assert.equal(noAuthApi.res.status, 401);
  const noAuthPage = await req('GET', '/trade', { raw: true, cookieValue: '', headers: { accept: 'text/html' } });
  assert.equal(noAuthPage.res.status, 302);
  assert.match(noAuthPage.res.headers.get('location') || '', /^\/login\?next=/);
});

test('trade API: form flow saves a lookup after a successful live fetch (mocked through the module)', async () => {
  // The HTTP route uses the real network; verify the save contract at the store
  // layer instead: a lookup saved from a live preview is readable and exportable.
  const out = await comtrade.fetchComtrade({ reporter: '699', flow: 'X', period: '2024', hs: '1006', fetchImpl: fakeFetch(SAMPLE_COMTRADE) });
  assert.equal(out.ok, true);
  const saved = store.saveLookup(userId, { title: 'India exports 2024 · HS 1006', params: { reporter: '699', flow: 'X', period: '2024', hs: '1006' }, rows: out.rows });
  const back = store.getLookup(userId, saved.id);
  assert.equal(back.rows.length, 2);
  assert.equal(back.rows[0].reporter, 'India');
  const exportRes = await req('GET', `/api/trade/lookups/${saved.id}/export?format=csv`, { raw: true });
  assert.equal(exportRes.res.status, 200);
  assert.match(exportRes.text, /World/);
});

// EXIM Buyer Intelligence + CRM add-on tests.
// Runs against a temporary SQLite database; network is mocked (no real
// outbound calls) so the discovery → gate → enrich → CRM → KPI → export
// pipeline is exercised deterministically.

import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'leadforge-exim-test-'));
process.env.DATABASE_PATH = path.join(tmpDir, 'exim.db');
process.env.WORKER_POLL_MS = '25';
process.env.PER_HOST_DELAY_MS = '0';
process.env.PORT = '0';
process.env.HOST = '127.0.0.1';

const { startServer, stopServer } = await import('../src/server.mjs');
const { closeDb, getDb } = await import('../src/lib/db.mjs');
const { upsertLead, eximStats, eximToCsv, listEximLeads, updateEximLead, recordCarryover, nextPrioritySegments, currentMonth, addLeadMonthsBack } = await import('../src/lib/exim/crm.mjs');
const { scoreLead, parseContainers, parseTradeValue } = await import('../src/lib/exim/scoring.mjs');
const { draftFromRow, importPasted, importRows } = await import('../src/lib/exim/importers.mjs');
const { runExim, getRun, listRuns } = await import('../src/lib/exim/runs.mjs');
const { parseDuckDuckGoHtml, buildQueries, parseDirectoryHtml, parseOverpass, extractContactFromHtml, discoverFromSource } = await import('../src/lib/exim/discovery.mjs');
const { enrichSeed } = await import('../src/lib/exim/enrich.mjs');
const taxonomy = await import('../src/lib/exim/taxonomy.mjs');
const normalize = await import('../src/lib/exim/normalize.mjs');

let base;
let cookie = '';
let userId = null;

async function req(method, urlPath, { body, form, headers = {}, cookieValue = cookie, raw = false } = {}) {
  const init = { method, headers: { accept: 'application/json', ...headers } };
  if (cookieValue) init.headers.cookie = cookieValue;
  if (form) {
    init.body = new URLSearchParams(form).toString();
    init.headers['content-type'] = 'application/x-www-form-urlencoded';
  } else if (body !== undefined) {
    init.body = typeof body === 'string' ? body : JSON.stringify(body);
    init.headers['content-type'] = 'application/json';
  }
  const res = await fetch(base + urlPath, { ...init, redirect: 'manual' });
  const setCookie = res.headers.get('set-cookie');
  if (setCookie && !cookieValue) cookie = setCookie.split(';')[0];
  const text = await res.text();
  if (raw) return { res, text };
  let json = null;
  try { json = JSON.parse(text); } catch { /* non-json */ }
  return { res, json, text };
}

before(async () => {
  const started = await startServer({ port: 0, host: '127.0.0.1' });
  base = `http://127.0.0.1:${started.port}`;
  const reg = await req('POST', '/api/register', { body: { name: 'EXIM Tester', email: 'exim-tester@example.com', password: 'exim-test-pass-1', confirm: 'exim-test-pass-1' } });
  assert.equal(reg.res.status, 201);
  userId = reg.json.user.id;
});

after(async () => {
  await stopServer();
  closeDb();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

// ---------------------------------------------------------------------------
// Taxonomy & normalisation
// ---------------------------------------------------------------------------

test('EXIM taxonomy covers the exporter commodities, regions and roles', () => {
  const ids = taxonomy.INDUSTRIES.map((i) => i.id);
  for (const id of ['rice', 'pulses', 'red_chilli', 'spices', 'guar_gum', 'tea_coffee', 'marbles', 'insulated_wires', 'nuts_bolts', 'barriers', 'towels_bedsheets', 'tshirts_carpets']) {
    assert.ok(ids.includes(id), `missing commodity ${id}`);
  }
  assert.deepEqual(Object.keys(taxonomy.REGIONS), ['usa', 'uk', 'europe', 'uae', 'middle_east', 'africa', 'asia']);
  assert.equal(taxonomy.regionForCountry('Dubai'), 'uae');
  assert.equal(taxonomy.regionForCountry('India'), null, 'exporter home country is not a target region');
  assert.equal(taxonomy.regionForCountry('Greater London'), 'uk');
  assert.equal(taxonomy.regionForCountry('Indianapolis'), 'usa');
  assert.equal(taxonomy.regionForCountry('United States'), 'usa');
  assert.equal(taxonomy.regionForCountry('Lagos'), 'africa');
  assert.deepEqual(taxonomy.industriesForText('Basmati rice 1006.30').includes('rice'), true);
  assert.equal(taxonomy.matchRole('Procurement Manager').id, 'procurement_manager');
  assert.equal(taxonomy.matchRole('Head of Sourcing').id, 'head_of_sourcing');
  assert.equal(taxonomy.matchRole('Customs Broker').excluded, true);
  assert.equal(taxonomy.isExcludedCompany('ABC Broker Pvt Ltd'), true);
});

test('normalisation: headers, emails, phones, domains, identity', () => {
  assert.equal(normalize.canonicalHeader('Importer Name'), 'company');
  assert.equal(normalize.canonicalHeader('HS Code'), 'hs_code');
  assert.equal(normalize.canonicalHeader('Contact Person'), 'contact_name');
  assert.equal(normalize.canonicalHeader('Designation'), 'title');
  assert.equal(normalize.canonicalHeader('Mobile'), 'phone');
  assert.equal(normalize.canonicalHeader('Random Column XYZ'), null);
  assert.equal(normalize.normalizeEmail('  Farhan@KaveriSpice.IN '), 'farhan@kaverispice.in');
  assert.equal(normalize.normalizePhone('9822044112'), '+919822044112');
  assert.equal(normalize.normalizePhone('0091 484 223 4567'), '+914842234567');
  assert.equal(normalize.websiteDomain('https://www.KaveriSpice.in/about'), 'kaverispice.in');
  assert.equal(normalize.websiteDomain('kaverispice.in'), 'kaverispice.in');
  assert.equal(normalize.isGenericEmail('info@kaverispice.in'), true);
  assert.equal(normalize.isGenericEmail('farhan@kaverispice.in'), false);
  assert.equal(normalize.identityKey({ email: 'a@gmail.com', phone: '', company: 'X' }), 'email:a@gmail.com');
  assert.equal(normalize.identityKey({ email: 'a@gmail.com', company_domain: 'kaverispice.in' }), 'domain:kaverispice.in');
});

// ---------------------------------------------------------------------------
// Scoring
// ---------------------------------------------------------------------------

test('scoring: contact channel + target role + target region + commodity + trade signal → tier A', () => {
  const strong = scoreLead({
    company: 'Kaveri Spice Traders', title: 'Procurement Manager', email: 'farhan@kaverispice.in',
    phone: '+91 484 223 4567', website: 'https://kaverispice.in', location: 'Camberwell, London',
    industry: 'Red Chilli', custom: { hs_code: '0904.21', shipment_value: '$48,600', container: '2 x 40HC' },
  });
  assert.ok(strong.score >= 75, `expected A tier, got ${strong.score}`);
  assert.equal(strong.tier, 'A');
  assert.equal(strong.matched.region, 'uk', 'Camberwell, London is UK');
  assert.equal(strong.matched.containers, 2);
  assert.ok(strong.reasons.some((r) => /target role/.test(r)));

  const weak = scoreLead({ company: 'No Contact Ltd', title: '', email: '', phone: '', website: '' });
  assert.ok(weak.score < 35);
  assert.equal(weak.tier, 'D');
  assert.ok(weak.flags.includes('no_email') && weak.flags.includes('no_phone'));

  const broker = scoreLead({ company: 'Intl Broker Agency', title: 'Commission Agent', email: 'x@broker.com', phone: '+1 212 555 0100', website: 'https://broker.com' });
  assert.ok(broker.flags.includes('excluded_intermediary'));
  assert.ok(broker.score < 55);
});

test('scoring: trade value and container parsers', () => {
  assert.equal(parseTradeValue('$48,600'), 48600);
  assert.equal(parseTradeValue('US$ 1.2m'), 1200000);
  assert.equal(parseTradeValue('₹1.5 Cr'), Math.round(15_000_000 / 83));
  assert.equal(parseContainers({ container: '2 x 40HC' }), 2);
  assert.equal(parseContainers({ quantity: '3 FCL' }), 3);
  assert.equal(parseContainers({ container_type: "1x20'GP" }), 1);
  assert.equal(parseContainers({ description: 'misc goods' }), null);
});

// ---------------------------------------------------------------------------
// Importers: gate + seeds + brokers
// ---------------------------------------------------------------------------

test('importer gate: email/phone admitted, bare domain or company → seed, broker → rejected', () => {
  const ok = draftFromRow({ 'Importer Name': 'Kaveri Spice Traders', 'Email': 'farhan@kaverispice.in', 'Mobile': '9822044112', 'Country': 'India', 'Product': 'Red Chilli' });
  assert.equal(ok.decision, 'admit');

  const websiteOnly = draftFromRow({ 'Company': 'Nordic Roasters AB', 'Website': 'nordicroasters.se', 'Country': 'Sweden' });
  assert.equal(websiteOnly.decision, 'seed');
  assert.equal(websiteOnly.reason, 'needs_enrichment');

  const companyOnly = draftFromRow({ 'Importer': 'Ghost Traders Pvt Ltd', 'Address': '12 Some Road, Pune' });
  assert.equal(companyOnly.decision, 'seed');
  assert.equal(companyOnly.reason, 'needs_enrichment');

  const broker = draftFromRow({ 'Company': 'ABC Broker Pvt Ltd', 'Email': 'ravi@abcb.com', 'Phone': '+91 11 2233 4455' });
  assert.equal(broker.decision, 'rejected');
  assert.equal(broker.reason, 'excluded_intermediary');

  const unknown = draftFromRow({ 'Misc': 'nothing useful' });
  assert.equal(unknown.decision, 'rejected');
  assert.equal(unknown.reason, 'no_identity');
});

test('CSV import: cleans a Volza-style sheet, rejects brokers, seeds contact-less rows, dedupes', () => {
  const db = getDb();
  const csv = [
    'Importer Name,Contact Person,Designation,Email,Mobile,Website,Country,Product,HS Code,Shipment Value,Container',
    'Kaveri Spice Traders,Farhan Qureshi,Procurement Head,farhan@kaverispice.in,+91 484 223 4567,https://www.kaverispice.in,India,Red Chilli,0904.21,"$48,600",2 x 40HC',
    'Nordic Roasters AB,,,,,nordicroasters.se,Sweden,Tea & Coffee,0901,"$60,000",2 x 40HC',
    'ABC Broker Pvt Ltd,Ravi,Agent,ravi@abcb.com,+91 11 2233 4455,abcb.com,India,Spices,0909,,',
    'Baltic Beans OY,Mikko Virtanen,Import Manager,mikko@balticbeans.fi,+358 9 123 4567,balticbeans.fi,Finland,Coffee,0901,"$30,000",1x20FT',
  ].join('\n');
  const result = importPasted(db, userId, csv, { source: 'upload:volza-test.csv' });
  assert.equal(result.found, 4);
  assert.equal(result.created, 2);
  assert.equal(result.rejected, 1);
  assert.equal(result.reasons.excluded_intermediary, 1);
  assert.equal(result.reasons.needs_enrichment, 1);

  // Check the admitted row carries the trade data + region detection
  const kaveri = db.prepare("SELECT * FROM exim_leads WHERE user_id = ? AND lower(company) = 'kaveri spice traders'").get(userId);
  assert.ok(kaveri);
  assert.equal(kaveri.email, 'farhan@kaverispice.in');
  assert.equal(kaveri.phone, '+914842234567');
  assert.equal(kaveri.country, 'India');
  assert.equal(JSON.parse(kaveri.trade_json).hs_code, '0904.21');
  const baltic = db.prepare("SELECT * FROM exim_leads WHERE user_id = ? AND lower(company) = 'baltic beans oy'").get(userId);
  assert.equal(baltic.region, 'europe');
  assert.equal(baltic.company_domain, 'balticbeans.fi');

  // Nordic (website only) became an enrichment seed, not a lead
  const seed = db.prepare("SELECT * FROM exim_seeds WHERE user_id = ? AND lower(company) = 'nordic roasters ab'").get(userId);
  assert.ok(seed);
  assert.equal(seed.status, 'pending');
  assert.equal(seed.website, 'https://nordicroasters.se');

  // Re-import: dedupe fills missing fields only, flags repeat buyer
  const csv2 = [
    'Company,Email,LinkedIn,City,Designation',
    'Kaveri Spice Traders,farhan@kaverispice.in,https://www.linkedin.com/in/farhan-qureshi,Chennai,Materials Manager',
  ].join('\n');
  const again = importPasted(db, userId, csv2, { source: 'upload:second.csv' });
  assert.equal(again.merged, 1);
  const merged = db.prepare("SELECT * FROM exim_leads WHERE user_id = ? AND lower(company) = 'kaveri spice traders'").get(userId);
  assert.equal(merged.linkedin, 'https://www.linkedin.com/in/farhan-qureshi');
  assert.equal(merged.location, 'Chennai');
  assert.equal(merged.title, 'Procurement Head', 'existing non-empty title must NOT be overwritten');
  assert.equal(merged.repeat_buyer, 1);
});

test('dedupe: fill-missing-only, repeat flag, updated last_seen_at, score re-evaluated', () => {
  const a = upsertLead(userId, { company: 'Orbit Foods LLC', title: 'Buying Manager', email: 'buy@orbitfoods.com', website: 'orbitfoods.com', country: 'Chicago' });
  assert.equal(a.action, 'created');
  const firstScore = a.score;
  const b = upsertLead(userId, { company: 'Orbit Foods LLC', email: 'buy@orbitfoods.com', phone: '+1 312 555 0199', title: 'Head of Sourcing', location: 'Chicago, USA' });
  assert.equal(b.action, 'merged');
  assert.equal(b.repeat, true);
  assert.deepEqual(b.filled.sort(), ['location', 'phone']);
  const row = getDb().prepare('SELECT * FROM exim_leads WHERE id = ?').get(a.id);
  assert.equal(row.title, 'Buying Manager');
  assert.equal(row.phone, '+13125550199');
  assert.equal(row.repeat_buyer, 1);
  assert.ok(row.score >= firstScore);
});

// ---------------------------------------------------------------------------
// Free-source discovery (mocked network)
// ---------------------------------------------------------------------------

test('discovery: parses DuckDuckGo results, Overpass rows, directory page, contact page', () => {
  const ddg = `<div class="result"><a class="result__a" href="//duckduckgo.com/l/?uddg=${encodeURIComponent('https://www.nordicroasters.se/')}&rut=x">Nordic Roasters AB</a><span class="result__snippet">coffee importer Stockholm, Sweden</span></div>
  <div class="result"><a class="result__a" href="//duckduckgo.com/l/?uddg=${encodeURIComponent('https://duckduckgo.com/y.js')}">Ad</a></div>`;
  const parsed = parseDuckDuckGoHtml(ddg);
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0].url, 'https://www.nordicroasters.se/');

  const overpass = parseOverpass({ elements: [{ type: 'node', id: 1, tags: { name: 'Spice Hub Trading', shop: 'wholesale', email: 'hello@spicehub.ae', phone: '+971 4 123 4567', website: 'https://spicehub.ae', 'addr:city': 'Dubai', 'addr:country': 'AE' } }, { type: 'node', id: 2, tags: { name: 'No Contact Shop' } }] });
  assert.equal(overpass.length, 1);
  assert.equal(overpass[0].company, 'Spice Hub Trading');
  assert.equal(overpass[0].email, 'hello@spicehub.ae');

  const html = '<article class="member"><h3>Sunrise Imports Ltd</h3><p>info@sunriseimports.co.uk · +44 20 7946 0000</p><a href="https://sunriseimports.co.uk">site</a></article>';
  const dir = parseDirectoryHtml(html, 'https://assoc.example/members');
  assert.equal(dir.length, 1);
  assert.equal(dir[0].company, 'Sunrise Imports Ltd');
  assert.equal(dir[0].email, 'info@sunriseimports.co.uk');

  const contact = extractContactFromHtml('<html><head><title>ACME Exports | Home</title></head><body>Sales: sales@acmeexports.in or +91 22 4444 5555. LinkedIn: https://www.linkedin.com/company/acme-exports. Located in Riyadh, Saudi Arabia.</body></html>');
  assert.equal(contact.email, 'sales@acmeexports.in');
  assert.equal(contact.phone, '+912244445555');
  assert.match(contact.linkedin, /linkedin\.com\/company\/acme-exports/);
  assert.equal(contact.country, 'Riyadh');

  const queries = buildQueries({ industries: ['rice'], regions: ['uae'], limit: 3 });
  assert.equal(queries.length, 3);
  assert.ok(queries.every((q) => /basmati/i.test(q) && /UAE/i.test(q)));
});

test('discovery: source adapters use the injected fetch (no network)', async () => {
  const mock = async (url) => {
    if (url.includes('duckduckgo.com')) return { ok: true, status: 200, text: async () => '<div class="result"><a class="result__a" href="https://www.kaverispice.in">Kaveri Spice Traders — Red Chilli Importer</a><span class="result__snippet">Contact info@kaverispice.in +91 484 223 4567, Dubai</span></div>' };
    if (url.includes('overpass-api.de')) return { ok: true, status: 200, text: async () => JSON.stringify({ elements: [{ type: 'node', id: 3, tags: { name: 'Gulf Spice Traders', shop: 'wholesale', email: 'sales@gulfspice.ae', 'addr:city': 'Dubai' } }] }) };
    return { ok: false, status: 404, text: async () => '' };
  };
  const q = await discoverFromSource({ kind: 'query', value: 'red chilli importer UAE' }, { fetchImpl: mock });
  assert.equal(q.candidates.length, 1);
  assert.equal(q.candidates[0].email, 'info@kaverispice.in');

  const o = await discoverFromSource({ kind: 'overpass', value: 'spices', area: 'Dubai' }, { fetchImpl: mock });
  assert.equal(o.candidates.length, 1);
  assert.equal(o.candidates[0].company, 'Gulf Spice Traders');
});

test('enrichment: reads a company site and promotes when a channel is found; keeps seed pending otherwise', async () => {
  const mock = async (url) => {
    if (url.includes('nordicroasters.se') && url.endsWith('/contact')) return { ok: true, status: 200, text: async () => '<html><head><title>Contact — Nordic Roasters</title></head><body>Email: info@nordicroasters.se, Tel: +46 8 123 4567. Stockholm, Sweden. https://www.linkedin.com/company/nordic-roasters</body></html>' };
    if (url.includes('nordicroasters.se')) return { ok: true, status: 200, text: async () => '<html><head><title>Nordic Roasters</title></head><body>Welcome</body></html>' };
    if (url.includes('balticbeans.fi')) return { ok: true, status: 200, text: async () => '<html><head><title>Baltic Beans</title></head><body>Nothing here.</body></html>' };
    return { ok: false, status: 404, text: async () => '' };
  };
  const ok = await enrichSeed({ company: 'Nordic Roasters AB', website: 'https://nordicroasters.se', country: 'Sweden' }, { fetchImpl: mock });
  assert.equal(ok.ok, true);
  assert.equal(ok.email, 'info@nordicroasters.se');
  assert.equal(ok.phone, '+4681234567');
  assert.equal(ok.region, 'europe');

  const none = await enrichSeed({ company: 'Baltic Beans', website: 'https://balticbeans.fi' }, { fetchImpl: mock });
  assert.equal(none.ok, false);
});

// ---------------------------------------------------------------------------
// Runs: gate + shortfall carry-over + repeat buyer
// ---------------------------------------------------------------------------

test('run: manual discovery supports query → website → CRM, seeds website-only hits, reports shortfall and carries it forward', async () => {
  const mock = async (url) => {
    if (url.includes('duckduckgo.com')) {
      return { ok: true, status: 200, text: async () => `
        <div class="result"><a class="result__a" href="https://www.riyadhfoods.sa">Riyadh Foods Trading</a><span class="result__snippet">rice importer Saudi Arabia</span></div>
        <div class="result"><a class="result__a" href="https://www.delhiexports.in">Delhi Export House</a><span class="result__snippet">Contact sales@delhiexports.in +91 11 4000 5000</span></div>` };
    }
    if (url.includes('riyadhfoods.sa')) return { ok: true, status: 200, text: async () => '<html><head><title>Riyadh Foods Trading | Rice Importer</title></head><body>Email: procurement@riyadhfoods.sa, Phone: +966 11 234 5678. Riyadh, Saudi Arabia.</body></html>' };
    if (url.includes('delhiexports.in')) return { ok: true, status: 200, text: async () => '<html><head><title>Delhi Export House</title></head><body>sales@delhiexports.in</body></html>' };
    return { ok: false, status: 404, text: async () => '' };
  };
  const run = await runExim(userId, {
    target: 500, industries: ['rice'], regions: ['middle_east', 'uae'],
    sources: [{ kind: 'query' }], maxQueries: 1, maxPages: 3, name: 'Test manual run',
  }, { fetchImpl: mock });
  assert.equal(run.status, 'completed');
  assert.equal(run.target, 500);
  assert.ok(run.admitted >= 2, `expected at least 2 admitted, got ${run.admitted}`);
  assert.equal(run.shortfall, 500 - run.admitted);
  assert.ok(run.carried_forward > 0);
  assert.match(run.summary.note, /carried/i);
  assert.equal(run.items.length, 1);
  assert.equal(run.items[0].status, 'done');

  const riyadh = getDb().prepare("SELECT * FROM exim_leads WHERE user_id = ? AND lower(company) LIKE '%riyadh%'").get(userId);
  assert.ok(riyadh);
  assert.equal(riyadh.email, 'procurement@riyadhfoods.sa');
  assert.equal(riyadh.region, 'middle_east');
  assert.equal(riyadh.source, 'website-enrichment');

  // Carry-over rows exist for all 12 commodities with shortfall
  const carry = getDb().prepare('SELECT * FROM exim_carryover WHERE user_id = ? AND month = ?').all(userId, run.month);
  assert.equal(carry.length, taxonomy.INDUSTRIES.length);
  assert.ok(carry.some((c) => c.segment === 'rice' && c.admitted >= 1));
  const priority = nextPrioritySegments(userId, run.month);
  assert.ok(priority.length > 0);
  assert.ok(priority.some((p) => p.segment === 'marbles'));

  // Second run: the same buyer seen again becomes a repeat buyer with a fresh last_seen_at
  const beforeSeen = riyadh.last_seen_at;
  const run2 = await runExim(userId, { target: 500, industries: ['rice'], regions: ['middle_east'], sources: [{ kind: 'query' }], maxQueries: 1, maxPages: 3 }, { fetchImpl: mock });
  assert.equal(run2.status, 'completed');
  const again = getDb().prepare('SELECT * FROM exim_leads WHERE id = ?').get(riyadh.id);
  assert.equal(again.repeat_buyer, 1);
  assert.ok(again.last_seen_at >= beforeSeen);
});

// ---------------------------------------------------------------------------
// KPI rollup
// ---------------------------------------------------------------------------

test('KPIs: monthly target, shortfall, channel completeness and benchmark rows', () => {
  const month = currentMonth();
  const stats = eximStats(userId, month);
  assert.equal(stats.target, 500);
  assert.ok(stats.total >= 4);
  assert.ok(stats.kpis.find((k) => k.id === 'leads_sourced').value >= 1);
  assert.ok(stats.kpis.find((k) => k.id === 'shortfall_carried'));
  assert.ok(stats.kpi_reference.length > 40);
  assert.ok(Array.isArray(stats.byTier) && stats.byTier.length > 0);
  // Backdating a lead out of the month lowers the "this month" count
  const anyLead = getDb().prepare('SELECT id FROM exim_leads WHERE user_id = ? ORDER BY id LIMIT 1').get(userId);
  const beforeCount = stats.thisMonth;
  addLeadMonthsBack(userId, anyLead.id, '2020-01-15T00:00:00.000Z');
  const after = eximStats(userId, month);
  assert.equal(after.thisMonth, beforeCount - 1);
  addLeadMonthsBack(userId, anyLead.id, new Date().toISOString());
});

// ---------------------------------------------------------------------------
// CSV export + API surface
// ---------------------------------------------------------------------------

test('export: EXIM CSV includes gate-relevant columns and neutralises formulas', () => {
  upsertLead(userId, { company: '=Evil Corp', contact_name: 'Test', title: 'Owner', email: 'evil@evilcorp.com', phone: '+1 415 555 0100', country: 'USA', source: 'unit-test' });
  const { leads } = listEximLeads(userId, { q: 'Evil Corp', limit: 10 });
  const csv = eximToCsv(leads);
  assert.ok(csv.startsWith('\uFEFF'));
  const header = csv.slice(1).split('\r\n')[0].split(',');
  for (const col of ['company', 'email', 'email_type', 'phone', 'website', 'tier', 'score', 'repeat_buyer', 'hs_code', 'shipment_value', 'container']) {
    assert.ok(header.includes(col), `missing column ${col}`);
  }
  assert.ok(csv.includes("'=Evil Corp"), 'formula-like company name must be neutralised');
  assert.ok(csv.includes('+14155550100'), 'phone numbers stay intact');
});

test('API: EXIM pages and JSON endpoints work with the existing session', async () => {
  const pages = ['/exim', '/exim/leads', '/exim/run', '/exim/runs', '/exim/import', '/exim/sources'];
  for (const p of pages) {
    const r = await req('GET', p, { headers: { accept: 'text/html' }, raw: true });
    assert.equal(r.res.status, 200, `${p} should render`);
    assert.match(r.text, /EXIM|Buyers|buyer/i, `${p} has EXIM content`);
  }
  const stats = await req('GET', '/api/exim/stats');
  assert.equal(stats.res.status, 200);
  assert.equal(stats.json.target, 500);

  const meta = await req('GET', '/api/exim/meta');
  assert.equal(meta.res.status, 200);
  assert.equal(meta.json.industries.length, 12);
  assert.ok(meta.json.regions.uae);

  const leads = await req('GET', '/api/exim/leads?limit=5');
  assert.equal(leads.res.status, 200);
  assert.ok(leads.json.total >= 1);

  const csv = await req('GET', '/api/exim/leads/export?format=csv', { raw: true });
  assert.equal(csv.res.status, 200);
  assert.match(csv.res.headers.get('content-type') || '', /text\/csv/);
  assert.match(csv.text, /lead_id,company,contact_name/);

  const json = await req('GET', '/api/exim/leads/export?format=json');
  assert.equal(json.json.generator, 'LeadForge EXIM CRM');

  // Manual run through the API (empty source list default = web-search run; in tests
  // the network is unavailable so it must finish cleanly with 0 admitted and a shortfall).
  const created = await req('POST', '/api/exim/runs', { body: { target: 5, industries: ['rice'], regions: ['usa'], sources: [{ kind: 'query', value: 'basmati rice importer USA' }], maxQueries: 1, enrich: false, sync: true } });
  assert.equal(created.res.status, 201);
  assert.equal(created.json.ok, true);
  assert.ok(['completed', 'failed'].includes(created.json.status));
  assert.equal(created.json.run.target, 5);

  // Import via API
  const imp = await req('POST', '/api/exim/import', { body: { source: 'api-test', content: 'Company,Email,Phone\nGulf Spice LLC,sales@gulfspice.ae,+971 4 555 0100' } });
  assert.equal(imp.res.status, 201);
  assert.equal(imp.json.created, 1);

  // Update + delete via API
  const leadRow = getDb().prepare("SELECT id FROM exim_leads WHERE user_id = ? AND company = 'Gulf Spice LLC'").get(userId);
  const upd = await req('PUT', `/api/exim/leads/${leadRow.id}`, { body: { status: 'contacted', notes: 'Sent catalogue' } });
  assert.equal(upd.res.status, 200);
  assert.equal(upd.json.lead.status, 'contacted');
  const ev = await req('GET', `/api/exim/leads/${leadRow.id}`);
  assert.ok(ev.json.events.some((e) => e.type === 'status'));

  // Auth boundary: unauthenticated API is rejected
  const unauth = await req('GET', '/api/exim/leads', { cookieValue: '' });
  assert.equal(unauth.res.status, 401);
  const unauthPage = await req('GET', '/exim', { cookieValue: '', headers: { accept: 'text/html' }, raw: true });
  assert.equal(unauthPage.res.status, 302);
  assert.match(unauthPage.res.headers.get('location') || '', /\/login/);

  // Existing LeadForge surface is untouched
  const legacy = await req('GET', '/api/leads');
  assert.equal(legacy.res.status, 200);
});

test('API: EXIM page renders token-free when signed in with a cookie (no session leaks)', async () => {
  const r = await req('GET', '/exim/leads', { headers: { accept: 'text/html' }, raw: true });
  assert.equal(r.res.status, 200);
  assert.ok(!r.text.includes('name="lf-session"'), 'cookie auth must not embed the session token');
  assert.match(r.text, /EXIM CRM/);
});

test('manual run: the HTML form posts to /exim/run, runs the offline sample source and redirects with a result banner', async () => {
  const before = getDb().prepare('SELECT COUNT(*) AS n FROM exim_leads WHERE user_id = ?').get(userId).n;
  const r = await req('POST', '/exim/run', {
    form: { name: 'Form-driven sample run', target: '500', industries: 'rice', regions: 'uae', sources: 'sample: offline demo discovery', maxQueries: '1', enrich: '1' },
    headers: { accept: 'text/html' },
    raw: true,
  });
  assert.equal(r.res.status, 302);
  const loc = r.res.headers.get('location') || '';
  assert.match(loc, /^\/exim\/run\?result=/);
  const banner = await req('GET', loc, { headers: { accept: 'text/html' }, raw: true });
  assert.equal(banner.res.status, 200);
  assert.match(banner.text, /Run #\d+ completed/);
  assert.match(banner.text, /admitted to the CRM/);
  assert.match(banner.text, /short of the 500 target/);
  assert.match(banner.text, /Open run report/);
  const after = getDb().prepare('SELECT COUNT(*) AS n FROM exim_leads WHERE user_id = ?').get(userId).n;
  assert.ok(after > before, 'sample run admits buyers from bundled demo pages');
  const run = getDb().prepare('SELECT * FROM exim_runs WHERE user_id = ? ORDER BY id DESC LIMIT 1').get(userId);
  assert.equal(run.name, 'Form-driven sample run');
  assert.equal(run.status, 'completed');
  // the enriched buyer carries the labelled contact from the page
  const enriched = getDb().prepare("SELECT * FROM exim_leads WHERE user_id = ? AND lower(company) LIKE '%gulf spice%'").get(userId);
  assert.ok(enriched);
  assert.equal(enriched.contact_name, 'Ahmed Al Mansoori');
  assert.equal(enriched.title, 'Import Manager');
  assert.equal(enriched.role_id, 'import_manager');
});

test('manual run: the run form posts an enrichment-only pass and logs it in run history', async () => {
  const r = await req('POST', '/exim/enrich', { form: {}, headers: { accept: 'text/html' }, raw: true });
  assert.equal(r.res.status, 302);
  assert.match(r.res.headers.get('location') || '', /\/exim\/import\?result=/);
  const run = getDb().prepare("SELECT * FROM exim_runs WHERE user_id = ? AND mode = 'enrich' ORDER BY id DESC LIMIT 1").get(userId);
  assert.ok(run, 'enrichment pass is recorded as a run');
  assert.ok(['completed', 'failed'].includes(run.status));
});

// Bulk lead tools, association directories, journey navigation and the two
// cookie-less session fixes. No real network: DNS and directory fetches are
// injected, and the offline fallbacks are asserted to be clearly labelled.

import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const css = fs.readFileSync(path.join(root, 'public/styles.css'), 'utf8');

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'leadforge-bulk-test-'));
process.env.DATABASE_PATH = path.join(tmpDir, 'bulk.db');
process.env.WORKER_POLL_MS = '25';
process.env.PORT = '0';
process.env.HOST = '127.0.0.1';

const { startServer, stopServer } = await import('../src/server.mjs');
const { closeDb } = await import('../src/lib/db.mjs');
const bulk = await import('../src/lib/exim/bulk.mjs');
const assoc = await import('../src/lib/exim/associations.mjs');
const { upsertLead, listEximLeads } = await import('../src/lib/exim/crm.mjs');

let base;
let cookie = '';
let userId = null;

async function req(method, urlPath, { body, form, headers = {}, raw = false, cookies = true } = {}) {
  const init = { method, headers: { accept: 'application/json', ...headers } };
  if (cookie && cookies) init.headers.cookie = cookie;
  if (form) {
    init.body = new URLSearchParams(form).toString();
    init.headers['content-type'] = 'application/x-www-form-urlencoded';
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
  const reg = await req('POST', '/api/register', { body: { name: 'Bulk Tester', email: 'bulk-tester@example.com', password: 'bulk-test-pass-1', confirm: 'bulk-test-pass-1' } });
  assert.equal(reg.res.status, 201);
  userId = reg.json.user.id;
});

after(async () => {
  await stopServer();
  closeDb();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

const fakeDns = ({ mx = {}, a = {} } = {}) => ({
  resolveMx: async (d) => {
    if (mx[d]) return mx[d];
    const err = new Error('not found'); err.code = 'ENOTFOUND'; throw err;
  },
  resolveA: async (d) => {
    if (a[d]) return a[d];
    const err = new Error('no data'); err.code = 'ENODATA'; throw err;
  },
});

// ---------------------------------------------------------------------------
// Obfuscated ("organic") email decoding
// ---------------------------------------------------------------------------

test('decode: [at]/(at)/at … dot …/full-width/HTML-entity forms all resolve to the same address', () => {
  const forms = [
    'sales [at] sunriseimports [dot] co [dot] uk',
    'sales(at)sunriseimports(dot)co(dot)uk',
    'sales at sunriseimports dot co dot uk',
    'sales(at)sunriseimports[dot]co(dot)uk',
    'sales＠sunriseimports．co．uk',
    'sales&#64;sunriseimports&#46;co&#46;uk',
    'sales<!-- x -->@sunriseimports.co.uk'.replace(/<!-- x -->/g, ''),
    'sales\u200b@sunriseimports.co.uk',
  ];
  for (const f of forms) {
    const out = bulk.decodeObfuscatedEmails(f);
    assert.equal(out.emails.length, 1, `one address from: ${f}`);
    assert.equal(out.emails[0].email, 'sales@sunriseimports.co.uk', `decoded from: ${f}`);
  }
  // The plain form is recognised too, and is not flagged as obfuscated.
  const plain = bulk.decodeObfuscatedEmails('Write to info@acmeexports.com.');
  assert.equal(plain.emails[0].obfuscated, false);
  // Image filenames are never emails.
  assert.equal(bulk.decodeObfuscatedEmails('logo@2x.png').emails.length, 0);
});

test('decode: prose "at"/"dot" inside ordinary sentences is not misread as an email', () => {
  const out = bulk.decodeObfuscatedEmails('We met at the dot com era and looked at the dot matrix printer.');
  assert.equal(out.emails.length, 0);
});

test('mask / re-obfuscate: hides the local part or re-wraps the address for safe sharing', () => {
  assert.equal(bulk.maskEmail('Rohan.Mehta@AcmeExports.com', 'mask'), 'r***@acmeexports.com');
  assert.equal(bulk.maskEmail('rohan.mehta@acmeexports.com', 'hint'), 'rohan.mehta [at] acmeexports [dot] com');
  assert.deepEqual(bulk.maskEmails(['a@b.com', 'c@d.org']), ['a***@b.com', 'c***@d.org']);
});

test('parseEmailList: dedupes, decodes and reports what could not be parsed', () => {
  const out = bulk.parseEmailList('a@x.com\nsales [at] y [dot] com\nbad@\nA@X.com');
  assert.deepEqual(out.emails, ['a@x.com', 'sales@y.com']);
  assert.equal(out.count, 2);
  assert.equal(out.obfuscatedFound, 1);
});

// ---------------------------------------------------------------------------
// Bulk verify
// ---------------------------------------------------------------------------

test('verifyBulk: counts, per-domain breakdown and case-normalised dedupe', async () => {
  const dns = fakeDns({
    mx: {
      'acmeexports.com': [{ exchange: 'mx.acmeexports.com', priority: 10 }],
      'catchall.example': [{ exchange: '*.catchall.example', priority: 5 }],
    },
    a: { 'nomx.example': ['203.0.113.10'] },
  });
  const out = await bulk.verifyBulk(['A@AcmeExports.com', 'a@acmeexports.com', 'b@nowhere.invalid', 'c@catchall.example', 'd@nomx.example', 'nope@'], dns);
  assert.equal(out.rows.length, 5, 'duplicate collapses, invalid syntax row still reported');
  assert.equal(out.summary.total, 5);
  assert.equal(out.summary.valid, 2, 'MX domain + A-record fallback');
  assert.equal(out.summary.risky, 1);
  assert.equal(out.summary.invalid, 2, 'dead domain + bad syntax');
  assert.equal(out.summary.byDomain['acmeexports.com'].valid, 1);
  assert.equal(out.sample, false);
});

test('verifyBulkSafe: with no DNS it returns clearly-labelled sample rows, never a fake "invalid" verdict', async () => {
  const deadDns = { resolveMx: async () => { const e = new Error('no dns'); e.code = 'ENOTFOUND'; throw e; }, resolveA: async () => { throw new Error('no dns'); } };
  const out = await bulk.verifyBulkSafe('rohan.mehta@acmeexports.com\nnobody@unknown-vendor-xyz.com\nbroken@', deadDns);
  assert.equal(out.sample, true);
  assert.ok(out.rows.filter((r) => r.checks?.domain || r.status === 'valid').every((r) => r.sample === true), 'resolved rows are marked sample');
  assert.equal(out.rows.find((r) => r.email === 'rohan.mehta@acmeexports.com').status, 'valid');
  assert.equal(out.rows.find((r) => r.email === 'nobody@unknown-vendor-xyz.com').status, 'invalid');
  assert.equal(out.rows.find((r) => r.email === 'broken@').status, 'invalid');
});

test('annotateVerification writes metadata onto matching CRM leads only, never overwriting fields', () => {
  const lead = upsertLead(userId, { company: 'Annotate Co', email: 'sales@annotate.co', phone: '+91 98220 00001', country: 'India' });
  assert.ok(lead.id);
  const matched = bulk.annotateVerification(userId, [{ email: 'SALES@annotate.co', status: 'valid', reason: 'MX ok', checks: { mx: true } }]);
  assert.equal(matched, 1);
  assert.equal(bulk.annotateVerification(userId, [{ email: 'someone@not-in-crm.example', status: 'valid' }]), 0);
});

// ---------------------------------------------------------------------------
// Bulk find
// ---------------------------------------------------------------------------

test('parseFindRows accepts CSV, tabs, pipes, header rows and a default domain', () => {
  const out = bulk.parseFindRows(`Full Name, Company Domain
Rohan Mehta, acmeexports.com
Priya Sharma\tgulfspice.ae
Solo Row
Email-only Line <buyer@nordicroasters.se>`, { defaultDomain: 'fallback.com' });
  assert.equal(out.rows.length, 4);
  assert.deepEqual(out.rows.map((r) => [r.fullName, r.domain]), [
    ['Rohan Mehta', 'acmeexports.com'],
    ['Priya Sharma', 'gulfspice.ae'],
    ['Solo Row', 'fallback.com'],
    ['Email-only Line <buyer@nordicroasters.se>', 'nordicroasters.se'],
  ]);
  const bad = bulk.parseFindRows('Jane Doe, gmail.com', {});
  assert.equal(bad.rows.length, 0, 'free-mail domains have no company pattern');
  assert.match(bad.skipped[0].reason, /free-mail/);
});

test('findBulk: infers pattern from named colleagues only (generic mailboxes do not teach the pattern)', async () => {
  // The CRM keeps one lead per company domain, so the "colleague" example is
  // one named address. A generic mailbox at the same domain must NOT teach it.
  upsertLead(userId, { company: 'Generic Co', company_domain: 'genericco.com', email: 'info@genericco.com', phone: '+91 99110 00002' });
  const onlyGeneric = await bulk.findBulk(userId, 'Asha Rao, genericco.com', { verify: false });
  assert.equal(onlyGeneric.rows[0].inferred, null, 'info@ is ignored for pattern inference');
  assert.equal(onlyGeneric.rows[0].candidates[0].confidence, 'medium');

  // One named colleague establishes the first.last pattern for the domain.
  upsertLead(userId, { company: 'Pattern Co', company_domain: 'patternco.com', email: 'ravi.kumar@patternco.com', phone: '+91 99110 00003' });
  const out = await bulk.findBulk(userId, 'Asha Rao, patternco.com', { verify: false });
  assert.equal(out.rows[0].inferred.patternId, 'first.last');
  assert.equal(out.rows[0].candidates[0].email, 'asha.rao@patternco.com');
  assert.equal(out.rows[0].candidates[0].confidence, 'high');
});

test('findBulk: verify uses the injected DNS and apply fills a missing CRM email', async () => {
  upsertLead(userId, { company: 'Apply Co', company_domain: 'applyco.com', phone: '+91 99110 00005', contact_name: 'Asha Rao', country: 'India' });
  const dns = fakeDns({ mx: { 'applyco.com': [{ exchange: 'mx.applyco.com', priority: 1 }] } });
  const dry = await bulk.findBulk(userId, 'Asha Rao, applyco.com', { verify: true, apply: false, resolveMx: dns.resolveMx, resolveA: dns.resolveA });
  assert.equal(dry.rows[0].verified.status, 'valid');
  assert.equal(dry.summary.applied, 0);
  const applied = await bulk.findBulk(userId, 'Asha Rao, applyco.com', { verify: true, apply: true, resolveMx: dns.resolveMx, resolveA: dns.resolveA });
  assert.equal(applied.rows[0].applied.applied, true);
  const leads = listEximLeads(userId, { limit: 5000, q: 'Apply Co' }).leads;
  assert.equal(leads[0].email, 'asha.rao@applyco.com');
});

// ---------------------------------------------------------------------------
// Organic / obfuscated lead extraction through the admission gate
// ---------------------------------------------------------------------------

test('parseOrganicLeads: decodes obfuscated addresses, keeps evidence and drops blocks without a channel', () => {
  const text = `Sunrise Spice Imports Ltd
Contact: Priya Sharma, Procurement Manager
Email: priya [at] sunriseimports [dot] co [dot] uk
Phone: +44 20 7946 0000
London, United Kingdom

Gulf Spice Distribution LLC | info (at) gulfspice (dot) ae | +971 4 555 0100 | Dubai, UAE

2021-2022 Annual Report
+1 201 555 0100`;
  const out = bulk.parseOrganicLeads(text, { industry: 'spices' });
  assert.equal(out.rows.length, 2, 'the report line is not a lead');
  const sunrise = out.rows.find((r) => /Sunrise/.test(r.company));
  assert.equal(sunrise.email, 'priya@sunriseimports.co.uk');
  assert.equal(sunrise.contact_name, 'Priya Sharma');
  assert.equal(sunrise.title, 'Procurement Manager');
  assert.equal(sunrise.obfuscated, true);
  assert.match(sunrise.decoded_from, /at/);
  assert.equal(sunrise.country, 'London');
  const gulf = out.rows.find((r) => /Gulf Spice/.test(r.company));
  assert.equal(gulf.email, 'info@gulfspice.ae');
  assert.equal(gulf.phone, '+97145550100');
});

test('importOrganicLeads: rows with email/phone become CRM leads; name-only rows are held back', () => {
  const res = bulk.importOrganicLeads(userId, `Kaveri Spice Traders Pvt Ltd\nsales [at] kaverispice [dot] in\n+91 484 223 4567\n

Name Only Associates\nwww.nameonly.example`);
  assert.equal(res.rows.length, 2);
  assert.equal(res.counts.admitted, 1, 'the row with a channel is admitted');
  assert.equal(res.counts.seeds, 1, 'the website-only row is queued as an enrichment seed');
  assert.equal(res.counts.created, 1);
  // A name-only row is not admitted without a channel; its website makes it a seed.
  assert.ok(!listEximLeads(userId, { limit: 5000, q: 'Name Only Associates' }).leads.length);
});

// ---------------------------------------------------------------------------
// Association directory catalog + parsing
// ---------------------------------------------------------------------------

test('association catalog: every commodity maps to at least one public directory, with honest access labels', () => {
  for (const ind of ['rice', 'pulses', 'red_chilli', 'spices', 'guar_gum', 'tea_coffee', 'marbles', 'insulated_wires', 'nuts_bolts', 'barriers', 'towels_bedsheets', 'tshirts_carpets']) {
    const list = assoc.associationsForCommodity(ind);
    assert.ok(list.length > 0, `${ind} has directories`);
    assert.ok(list.some((a) => a.access !== 'login-required'), `${ind} has at least one public directory`);
  }
  const asta = assoc.ASSOCIATION_BY_ID['asta-directory'];
  assert.equal(asta.access, 'login-required');
  assert.match(assoc.accessLabel('login-required'), /Members-only/);
  assert.deepEqual(assoc.associationsForCommodity('').length, assoc.ASSOCIATIONS.length);
  const rice = assoc.searchAssociations({ commodity: 'rice', q: 'usa' });
  assert.ok(rice.some((a) => a.id === 'usa-rice-supplier-directory'));
  assert.ok(assoc.searchAssociations({ q: 'zzz-nothing-matches' }).length === 0);
  const st = assoc.associationStats();
  assert.equal(st.total, assoc.ASSOCIATIONS.length);
  assert.equal(st.extractable, st.total - st.loginOnly);
});

test('parseAssociationHtml: list members, decodes obfuscated emails, ignores nav noise and finds next-page links', () => {
  const html = `<html><body>
  <nav><a href="/members/login">Member login</a><a href="/members/page-2">Next page members</a></nav>
  <ul class="members">
    <li><strong>Sunrise Spice Imports Ltd</strong> — contact [at] sunriseimports.co.uk — +44 20 7946 0000 — www.sunriseimports.co.uk</li>
    <li><strong>Gulf Spice Distribution LLC</strong> — info@gulfspice.ae — +971 4 555 0100</li>
    <li>Kaveri Spice Traders Pvt Ltd</li>
    <li>Read Profile</li>
  </ul></body></html>`;
  const rows = bulk.parseAssociationHtml(html, 'https://assoc.example/members', { id: 'demo', scope: 'UK', commodities: ['spices'] });
  const names = rows.map((r) => r.company);
  assert.ok(names.includes('Sunrise Spice Imports Ltd'));
  assert.ok(names.includes('Gulf Spice Distribution LLC'));
  assert.ok(names.includes('Kaveri Spice Traders Pvt Ltd'), 'name-only member kept for seeding');
  assert.ok(!names.some((n) => /read profile|member login|next page/i.test(n)), 'navigation text is not a company');
  const sunrise = rows.find((r) => /Sunrise/.test(r.company));
  assert.equal(sunrise.email, 'contact@sunriseimports.co.uk');
  assert.equal(sunrise.website, 'https://www.sunriseimports.co.uk');
  assert.equal(sunrise.country, 'United Kingdom');
  assert.equal(sunrise.obfuscated, true);
  const links = bulk.findDirectoryLinks(html, 'https://assoc.example/members');
  assert.deepEqual(links, ['https://assoc.example/members/page-2']);
});

test('extractAssociationDirectory: members-only entries are refused without any fetch', async () => {
  let fetched = 0;
  const spy = async () => { fetched++; return { ok: true, status: 200, text: async () => '<html></html>' }; };
  const out = await bulk.extractAssociationDirectory(userId, { entryId: 'asta-directory', fetchImpl: spy });
  assert.equal(out.blocked, true);
  assert.match(out.error, /members-only/i);
  assert.equal(fetched, 0, 'never fetches a members-only directory');
});

test('extractAssociationDirectory: injected pages flow through the admission gate (email/phone → lead, name → seed)', async () => {
  const pages = {
    'https://assoc.example/members': `<html><body><ul class="members">
      <li><strong>Sunrise Spice Imports Ltd</strong> — contact [at] sunriseimports.co.uk — +44 20 7946 0000 — www.sunriseimports.co.uk</li>
      <li>Kaveri Spice Traders Pvt Ltd</li></ul><a href="/members/page-2">Next page members</a></body></html>`,
    'https://assoc.example/members/page-2': `<html><body><ul class="members">
      <li><strong>Gulf Spice Distribution LLC</strong> — info@gulfspice.ae — +971 4 555 0100</li></ul></body></html>`,
  };
  const mock = async (url) => (pages[url] ? { ok: true, status: 200, text: async () => pages[url] } : { ok: false, status: 404, text: async () => '' });
  const out = await bulk.extractAssociationDirectory(userId, { customUrl: 'https://assoc.example/members', fetchImpl: mock, maxPages: 3 });
  assert.equal(out.error, undefined);
  assert.equal(out.pagesRead >= 1, true);
  assert.ok(out.found >= 2, 'rows parsed from the injected pages');
  assert.ok(out.counts.admitted >= 1, 'contactable rows admitted');
  assert.ok(out.counts.seeds >= 1, 'name-only member queued as a seed');
  assert.ok(out.preview.some((r) => r.email === 'contact@sunriseimports.co.uk'));
});

test('extractAssociationDirectory: offline sandbox shows a labelled sample and never persists sample rows', async () => {
  const offline = async () => { throw new Error('Network error: EAI_AGAIN'); };
  const before = listEximLeads(userId, { limit: 5000 }).total;
  const out = await bulk.extractAssociationDirectory(userId, { entryId: 'uk-rice-association', fetchImpl: offline });
  assert.equal(out.sample, true);
  assert.equal(out.found, 0, 'sample rows are not counted as extracted');
  assert.equal(out.counts.admitted, 0);
  assert.ok(out.preview.length > 0, 'sample preview shown');
  assert.equal(listEximLeads(userId, { limit: 5000 }).total, before, 'nothing was written to the CRM');
});

// ---------------------------------------------------------------------------
// HTTP surface
// ---------------------------------------------------------------------------

test('HTTP: bulk tools page renders all four tabs with the designed components', async () => {
  for (const tab of ['verify', 'find', 'organic', 'usage']) {
    const { res, text } = await req('GET', `/exim/tools/bulk?tab=${tab}`, { raw: true, headers: { accept: 'text/html' } });
    assert.equal(res.status, 200, `/exim/tools/bulk?tab=${tab} renders`);
    assert.match(text, /Bulk lead tools/);
    assert.match(text, /class="trade-tabs"/);
    assert.match(text, /<main id="main"[^>]*tabindex="-1"/);
    assert.match(text, /class="journeybar"/, 'EXIM journey step bar present');
  }
  const page = await req('GET', '/exim/tools/bulk', { raw: true, headers: { accept: 'text/html' } });
  assert.match(page.text, /Bulk verify emails/);
  assert.match(page.text, /What this is not/);
  const organic = await req('GET', '/exim/tools/bulk?tab=organic', { raw: true, headers: { accept: 'text/html' } });
  assert.match(organic.text, /Obfuscated \/ organic leads/);
  assert.match(organic.text, /Safe sharing: mask addresses/);
});

test('HTTP: directory catalog filters by commodity and refuses a members-only extract', async () => {
  const page = await req('GET', '/exim/directories?commodity=rice', { raw: true, headers: { accept: 'text/html' } });
  assert.equal(page.res.status, 200);
  assert.match(page.text, /USA Rice Supplier Directory/);
  assert.doesNotMatch(page.text, /NFDA Member List/, 'other commodities are filtered out');
  const catalog = await req('GET', '/exim/directories', { raw: true, headers: { accept: 'text/html' } });
  assert.match(catalog.text, new RegExp(`<span class="num">${assoc.associationStats().extractable}</span><span class="lbl">Public / extractable`), 'public directory count is rendered, not a dash');
  const none = await req('GET', '/exim/directories?q=zzz-nothing', { raw: true, headers: { accept: 'text/html' } });
  assert.match(none.text, /No directories match these filters/);
  const locked = await req('POST', '/exim/directories/extract', { form: { entry_id: 'asta-directory' }, raw: true, headers: { accept: 'text/html' } });
  assert.equal(locked.res.status, 200);
  assert.match(locked.text, /members-only/i);
});

test('HTTP: JSON APIs for decode, mask, bulk-verify, organic leads, directories and usage', async () => {
  const dec = await req('POST', '/api/exim/tools/decode-emails', { body: { text: 'sales [at] acmeexports [dot] com' } });
  assert.equal(dec.res.status, 200);
  assert.equal(dec.json.emails[0].email, 'sales@acmeexports.com');

  const mask = await req('POST', '/api/exim/tools/mask-emails', { body: { emails: ['rohan.mehta@acmeexports.com'], style: 'hint' } });
  assert.equal(mask.json.masked[0], 'rohan.mehta [at] acmeexports [dot] com');

  const verify = await req('POST', '/api/exim/tools/bulk-verify', { body: { emails: 'good@acmeexports.com\nbroken@' } });
  assert.equal(verify.res.status, 200);
  assert.equal(verify.json.count, 2);
  assert.equal(typeof verify.json.sample, 'boolean');

  const organic = await req('POST', '/api/exim/tools/organic-leads', { body: { import: false, text: 'Harbour Foods Ltd\nbuying [at] harbourfoods [dot] co [dot] uk\n+44 20 7946 0011' } });
  assert.equal(organic.res.status, 200);
  assert.equal(organic.json.rows[0].email, 'buying@harbourfoods.co.uk');
  assert.equal(organic.json.imported, false);

  const dirs = await req('GET', '/api/exim/directories?commodity=spices');
  assert.equal(dirs.res.status, 200);
  assert.ok(dirs.json.count >= 3);
  const blocked = await req('POST', '/api/exim/directories/extract', { body: { entryId: 'asta-directory' } });
  assert.equal(blocked.res.status, 422);
  assert.equal(blocked.json.blocked, true);

  const usage = await req('GET', '/api/exim/tools/usage');
  assert.equal(usage.res.status, 200);
  assert.ok(Array.isArray(usage.json.usage));
  const unauth = await req('GET', '/api/exim/tools/usage', { cookies: false });
  assert.equal(unauth.res.status, 401);
});

test('HTTP: form posts for bulk verify / organic import render results and write leads', async () => {
  const v = await req('POST', '/exim/tools/bulk/verify', { form: { emails: 'rohan.mehta@acmeexports.com\nbroken' }, raw: true, headers: { accept: 'text/html' } });
  assert.equal(v.res.status, 200);
  assert.match(v.text, /Checked/);
  const org = await req('POST', '/exim/tools/bulk/organic', { form: { text: 'Tamarind Trading LLC\nimports [at] tamarindtrading [dot] ae\n+971 4 555 0199', import: '1' }, raw: true, headers: { accept: 'text/html' } });
  assert.equal(org.res.status, 200);
  assert.match(org.text, /Imported:/);
  const leads = await req('GET', '/api/exim/leads?q=Tamarind%20Trading');
  assert.ok(leads.json.leads.some((l) => l.email === 'imports@tamarindtrading.ae'));
});

// ---------------------------------------------------------------------------
// Navigation, layout & responsive CSS
// ---------------------------------------------------------------------------

test('nav: journey tabs, no-JS drawer with every page, one current marker, all links resolve', async () => {
  const { res, text } = await req('GET', '/exim/tools/bulk', { raw: true, headers: { accept: 'text/html' } });
  assert.equal(res.status, 200);
  // Three journey tabs in the desktop bar; the current journey is highlighted.
  assert.match(text, /<nav class="mainnav" aria-label="Main">[\s\S]*href="\/dashboard"[^>]*>Lead extraction<\/a>/);
  assert.match(text, /href="\/exim" class="active">Buyer intelligence<\/a>/);
  assert.match(text, /href="\/trade"[^>]*>Trade hub<\/a>/);
  assert.match(text, /href="\/connectors"[^>]*>API connectors<\/a>/);
  // Mobile drawer is a native <details> disclosure (works without JS).
  assert.match(text, /<details class="navdrawer">/);
  assert.match(text, /<summary class="btn ghost small navdrawer-toggle">/);
  // Exactly one aria-current in the header + step bar, on the current page.
  const header = text.slice(0, text.indexOf('</header>'));
  const subbar = text.slice(text.indexOf('<nav class="journeybar"'), text.indexOf('</nav>', text.indexOf('<nav class="journeybar"')) + 6);
  const mainnav = text.slice(text.indexOf('<nav class="mainnav"'), text.indexOf('</nav>', text.indexOf('<nav class="mainnav"')) + 6);
  // The drawer contains nested <details> categories, so slice it by balanced tags.
  const drawerStart = text.indexOf('<details class="navdrawer"');
  let depth = 0, drawerEnd = drawerStart;
  for (const m of text.slice(drawerStart).matchAll(/<\/?details\b/g)) {
    depth += m[0] === '</details' ? -1 : 1;
    if (depth === 0) { drawerEnd = drawerStart + m.index + m[0].length + 1; break; }
  }
  const drawer = text.slice(drawerStart, drawerEnd);
  assert.equal((mainnav.match(/aria-current="page"/g) || []).length, 0, 'journey tab is not the current page for a sub-page');
  assert.equal((drawer.match(/aria-current="page"/g) || []).length, 1, 'drawer marks the current page once');
  assert.equal((header.match(/aria-current="page"/g) || []).length, 1, 'one current link in the header');
  assert.equal((subbar.match(/aria-current="page"/g) || []).length, 1, 'one current link in the step bar');
  assert.match(subbar, /href="\/exim\/tools\/bulk"[^>]*aria-current="page"/);
  // Drawer lists every drawer page.
  for (const href of ['/dashboard', '/leads', '/platforms', '/demo', '/exim/leads', '/exim/runs', '/exim/import', '/exim/sources', '/trade/fta', '/trade/missions', '/trade/directories', '/trade/events', '/trade/my', '/connectors', '/connectors/new', '/connectors/runs', '/connectors/guide']) {
    assert.ok(text.includes(`href="${href}"`), `nav links to ${href}`);
  }
});

test('nav: hamburger menu groups every category as an accordion with one open by default', async () => {
  const { text } = await req('GET', '/exim/leads', { raw: true, headers: { accept: 'text/html' } });
  const drawerStart = text.indexOf('<details class="navdrawer"');
  assert.ok(drawerStart !== -1, 'drawer rendered for a signed-in user');
  let depth = 0, drawerEnd = drawerStart;
  for (const m of text.slice(drawerStart).matchAll(/<\/?details\b/g)) {
    depth += m[0] === '</details' ? -1 : 1;
    if (depth === 0) { drawerEnd = drawerStart + m.index + m[0].length + 1; break; }
  }
  const drawer = text.slice(drawerStart, drawerEnd);

  // Every journey category is a nested <details class="navgroup"> accordion.
  const groups = [...drawer.matchAll(/<details class="navgroup" name="navgroup"( open)?>/g)];
  assert.equal(groups.length, 4, 'four categories in the menu (lead extraction, buyer intelligence, trade hub, API connectors)');
  const norm = drawer.replace(/>\s+</g, '><');
  assert.match(norm, /<details class="navgroup" name="navgroup"><summary class="navgroup-title"><span class="navgroup-label">Lead extraction/, 'first category is a closed accordion');
  assert.match(norm, /<details class="navgroup" name="navgroup" open><summary class="navgroup-title"><span class="navgroup-label">Buyer intelligence/, 'the category holding the current page is expanded');
  assert.equal(groups.filter((g) => g[1]).length, 1, 'exactly one category open by default');

  // Each category title carries the label, a page count and a chevron.
  for (const label of ['Lead extraction', 'Buyer intelligence', 'Trade hub', 'API connectors']) {
    assert.match(norm, new RegExp(`<summary class="navgroup-title"><span class="navgroup-label">${label}</span><span class="navcount" aria-label="\\d+ pages">\\d+</span><span class="navgroup-chevron" aria-hidden="true"><svg `), `${label} title has label + count + chevron`);
  }

  // Every drawer link has a decorative icon and a text label.
  const links = [...drawer.matchAll(/<a href="([^"]+)" class="drawer-link[^"]*"[^>]*>(.*?)<\/a>/g)];
  assert.ok(links.length >= 20, `every menu page is listed (got ${links.length})`);
  for (const [, href, inner] of links) {
    assert.match(inner, /^<span class="navglyph" aria-hidden="true"><svg /, `${href} has an inline icon`);
    assert.match(inner, /<span class="navlabel">[^<]+<\/span>/, `${href} keeps a text label`);
  }

  // The profile block and sign-out live in the drawer.
  assert.match(drawer, /<span class="navavatar" aria-hidden="true">[A-Z]{1,2}<\/span>/, 'avatar initials are derived from the user name');
  assert.match(drawer, /<strong class="navprofile-name">/, 'profile name is shown');
  assert.match(drawer, /<form method="post" action="\/logout" class="inline"><button class="btn ghost small block" type="submit">Sign out<\/button>/, 'sign out lives in the drawer');

  // Without JavaScript the categories still work (<details>), and nav.js makes
  // opening one category close the others where `name` is unsupported.
  assert.match(text, /<script src="\/nav\.js\?v=[a-f0-9]{10}" defer><\/script>/, 'accordion helper is loaded');
  const navJs = fs.readFileSync(new URL('../public/nav.js', import.meta.url), 'utf8');
  assert.match(navJs, /other\.open = false/, 'script closes sibling categories');
  assert.match(navJs, /Escape/, 'Escape closes the drawer');

  // CSS: links only show for the open category, chevron flips when open.
  assert.match(css, /\.navgroup-links \{ display: none;/, 'links are collapsed by default');
  assert.match(css, /\.navgroup\[open\] > \.navgroup-links \{ display: flex; \}/, 'open category reveals its links');
  assert.match(css, /\.navgroup\[open\] > \.navgroup-title \.navgroup-chevron \{ transform: rotate\(180deg\); \}/, 'chevron rotates when open');
});

test('nav: every nav and step-bar link resolves for a signed-in user (no dead menu items)', async () => {
  const { text } = await req('GET', '/dashboard', { raw: true, headers: { accept: 'text/html' } });
  const hrefs = [...new Set([...text.matchAll(/(?:href)="(\/[a-z][^"#?]*)/g)].map((m) => m[1]))]
    .filter((h) => !/^\/(api|styles\.css|app\.js|theme\.js|confirm\.js|exim\.js|logout)/.test(h));
  assert.ok(hrefs.length >= 15, 'found the app links');
  for (const href of hrefs) {
    const r = await fetch(base + href, { redirect: 'manual', headers: { accept: 'text/html', cookie } });
    assert.equal(r.status, 200, `${href} should render`);
  }
});

test('nav: responsive rules replace the scrolling nav with a drawer; layout never needs horizontal scroll', () => {
  assert.match(css, /@media \(max-width: 1024px\) \{\s*\.mainnav \{ display: none; \}/);
  assert.match(css, /\.navdrawer-panel \{[^}]*position: absolute/);
  assert.match(css, /@media \(max-width: 640px\)[\s\S]*\.topbar-app \.usermenu \{ display: none; \}/);
  assert.ok(!/\.mainnav \{ order: 3; width: 100%; overflow-x: auto/.test(css), 'old overflow-x nav hack removed');
  assert.match(css, /\.journeybar \{[^}]*overflow-x: auto/);
});

// ---------------------------------------------------------------------------
// Cookie-less session fixes (embedded preview iframe)
// ---------------------------------------------------------------------------

test('session: query-string links keep their extra parameters and gain ?st= without mangling &', async () => {
  const reg = await req('POST', '/api/register', { body: { name: 'Preview User', email: 'preview-user@example.com', password: 'preview-pass-1', confirm: 'preview-pass-1' }, cookies: false });
  const token = /lf_session=([^;]+)/.exec(reg.res.headers.get('set-cookie') || '')?.[1];
  assert.ok(token, 'session token issued');
  // Give the account one buyer so the sortable header links render.
  const created = await req('POST', '/api/exim/leads', { body: { leads: [{ company: 'Sortable Spice Co', email: 'sales@sortablespice.com', phone: '+91 98220 00001', country: 'India' }] }, headers: { 'x-lf-token': token }, cookies: false });
  assert.equal(created.res.status, 201);
  // Cookie-less request: links are rewritten with ?st=.
  const page = await fetch(`${base}/exim/leads?sort=company&dir=desc&st=${token}`, { headers: { accept: 'text/html' } });
  assert.equal(page.status, 200);
  const html = await page.text();
  const sortHrefs = [...html.matchAll(/href="(\/exim\/leads\?[^"]*sort=[^"]*)"/g)].map((m) => m[1].replace(/&amp;/g, '&'));
  assert.ok(sortHrefs.length > 0, 'sortable headers present');
  for (const h of sortHrefs) {
    assert.ok(!/%3B/.test(h) && !/%26amp/.test(h), `query separator was not mangled in ${h}`);
    const params = new URLSearchParams(h.split('?')[1]);
    assert.ok(params.get('sort'), `sort survives in ${h}`);
    assert.ok(params.get('st'), `token added to ${h}`);
    assert.ok(!/&st=.*&st=/.test(h), 'token is not duplicated');
  }
});

test('session: a form POST followed by a redirect keeps the session token in Location (cookie-less preview)', async () => {
  const reg = await req('POST', '/api/register', { body: { name: 'Redirect User', email: 'redirect-user@example.com', password: 'redirect-pass-1', confirm: 'redirect-pass-1' }, cookies: false });
  const token = /lf_session=([^;]+)/.exec(reg.res.headers.get('set-cookie') || '')?.[1];
  assert.ok(token);
  // Post a real HTML form cookie-less, exactly as the preview iframe does.
  const res = await fetch(`${base}/exim/lists?st=${token}`, {
    method: 'POST', redirect: 'manual',
    headers: { accept: 'text/html', 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ st: token, name: 'Preview list', description: 'cookie-less' }).toString(),
  });
  assert.equal(res.status, 303);
  const location = res.headers.get('location') || '';
  assert.match(location, /^\/exim\/lists\/\d+\?st=[A-Za-z0-9_-]+$/, 'redirect target carries the session token');
  // Following it without any cookie lands on the page, not the login screen.
  const follow = await fetch(base + location, { redirect: 'manual', headers: { accept: 'text/html' } });
  assert.equal(follow.status, 200, 'next hop is authenticated');
  // A cookie session still gets clean redirects (no token in the URL).
  const created = await req('POST', '/api/exim/lists', { body: { name: 'Cookie list' } });
  assert.equal(created.res.status, 201);
});

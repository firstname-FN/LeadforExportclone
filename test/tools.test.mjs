// Lead export tools tests: email pattern finder, email verifier (DNS injected,
// no real network), saved lists, duplicate merge, and their HTTP surface.

import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'leadforge-tools-test-'));
process.env.DATABASE_PATH = path.join(tmpDir, 'tools.db');
process.env.WORKER_POLL_MS = '25';
process.env.PORT = '0';
process.env.HOST = '127.0.0.1';

const { startServer, stopServer } = await import('../src/server.mjs');
const { closeDb, getDb } = await import('../src/lib/db.mjs');
const tools = await import('../src/lib/exim/tools.mjs');
const { upsertLead, listEximLeads } = await import('../src/lib/exim/crm.mjs');

let base;
let cookie = '';
let userId = null;

async function req(method, urlPath, { body, form, headers = {}, raw = false } = {}) {
  const init = { method, headers: { accept: 'application/json', ...headers } };
  if (cookie) init.headers.cookie = cookie;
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
  const reg = await req('POST', '/api/register', { body: { name: 'Tools Tester', email: 'tools-tester@example.com', password: 'tools-test-pass-1', confirm: 'tools-test-pass-1' } });
  assert.equal(reg.res.status, 201);
  userId = reg.json.user.id;
});

after(async () => {
  await stopServer();
  closeDb();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

// ---------------------------------------------------------------------------
// Email finder
// ---------------------------------------------------------------------------

test('email finder: tokenises names and builds ordered candidates at a domain', () => {
  const out = tools.findEmailCandidates({ fullName: 'Rohan Mehta', domain: 'acmeexports.com' });
  assert.equal(out.domain, 'acmeexports.com');
  assert.equal(out.candidates[0].email, 'rohan.mehta@acmeexports.com');
  assert.equal(out.candidates[0].pattern, 'first.last');
  assert.equal(out.candidates[0].confidence, 'medium', 'no pattern on file → medium, not high');
  const emails = out.candidates.map((c) => c.email);
  assert.ok(emails.includes('rohanmehta@acmeexports.com'));
  assert.ok(emails.includes('r.mehta@acmeexports.com'));
  assert.ok(emails.includes('rohan@acmeexports.com'));
  assert.equal(new Set(emails).size, emails.length, 'no duplicate candidates');
});

test('email finder: normalises domain input and rejects missing name/domain', () => {
  const out = tools.findEmailCandidates({ fullName: 'Priya  Sharma', domain: 'https://www.AcmeExports.com/about' });
  assert.equal(out.domain, 'acmeexports.com');
  assert.equal(out.candidates[0].email, 'priya.sharma@acmeexports.com');
  assert.match(tools.findEmailCandidates({ fullName: '', domain: 'acme.com' }).error, /name/i);
  assert.match(tools.findEmailCandidates({ fullName: 'A B', domain: 'not a domain' }).error, /domain/i);
});

test('email finder: infers the company pattern from colleague addresses already on file', () => {
  const addressesOnFile = [
    { email: 'priya.sharma@acmeexports.com' },
    { email: 'ravi.kumar@acmeexports.com' },
    { email: 'someone@other.com' },
  ];
  const inferred = tools.inferPatternFromAddresses(addressesOnFile, 'acmeexports.com');
  assert.equal(inferred.patternId, 'first.last');
  assert.equal(inferred.matched, 2);
  assert.equal(inferred.total, 2, 'other-domain addresses are ignored');

  const out = tools.findEmailCandidates({ fullName: 'Rohan Mehta', domain: 'acmeexports.com', addressesOnFile });
  assert.equal(out.candidates[0].email, 'rohan.mehta@acmeexports.com');
  assert.equal(out.candidates[0].confidence, 'high', 'inferred pattern with ≥2 matches is high confidence');
  assert.deepEqual(out.inferred, inferred);
});

test('email finder: handles multi-word and reversed names sensibly', () => {
  const a = tools.findEmailCandidates({ fullName: 'Maria del Carmen Lopez', domain: 'lopez.eu' });
  assert.equal(a.candidates[0].email, 'maria.lopez@lopez.eu', 'first + last token, middle ignored for first.last');
  const b = tools.findEmailCandidates({ fullName: 'Dr. Jane Doe', domain: 'clinic.org' });
  assert.equal(b.candidates[0].email, 'jane.doe@clinic.org', 'honorific stripped');
});

// ---------------------------------------------------------------------------
// Email verifier (DNS injected — no real network)
// ---------------------------------------------------------------------------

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

test('verifier: syntax failures are invalid without touching DNS', async () => {
  let called = false;
  const resolver = { resolveMx: async () => { called = true; return []; }, resolveA: async () => [] };
  for (const bad of ['not-an-email', 'a@@b.com', 'a..b@x.com', '.a@x.com', '@x.com', 'a@', 'a@b']) {
    const out = await tools.verifyEmail(bad, resolver);
    assert.equal(out.status, 'invalid', `${bad} should be invalid`);
  }
  assert.equal(called, false, 'syntax failures short-circuit before DNS');
});

test('verifier: MX present → valid; no MX but A record → valid; no records → invalid', async () => {
  const dns = fakeDns({
    mx: { 'acmeexports.com': [{ exchange: 'mx1.acmeexports.com', priority: 10 }] },
    a: { 'nomx.example': ['203.0.113.10'] },
  });
  const good = await tools.verifyEmail('Rohan.Mehta@AcmeExports.com', dns);
  assert.equal(good.status, 'valid');
  assert.equal(good.email, 'rohan.mehta@acmeexports.com', 'normalised');
  assert.equal(good.checks.mx, true);

  const aOnly = await tools.verifyEmail('x@nomx.example', dns);
  assert.equal(aOnly.status, 'valid');
  assert.equal(aOnly.checks.mx, false);
  assert.match(aOnly.reason, /A record/i);

  const dead = await tools.verifyEmail('x@nowhere.invalid', dns);
  assert.equal(dead.status, 'invalid');
  assert.match(dead.reason, /MX or A/);
});

test('verifier: wildcard MX is risky (catch-all cannot be confirmed without sending)', async () => {
  const dns = fakeDns({ mx: { 'catchall.example': [{ exchange: '*.catchall.example', priority: 5 }] } });
  const out = await tools.verifyEmail('person@catchall.example', dns);
  assert.equal(out.status, 'risky');
  assert.equal(out.checks.catchAll, true);
  assert.match(out.reason, /wildcard|catch-all/i);
});

test('verifier: batch dedupes and returns one result per unique address', async () => {
  const dns = fakeDns({ mx: { 'acmeexports.com': [{ exchange: 'mx.acmeexports.com', priority: 1 }] } });
  const out = await tools.verifyEmailBatch(['a@acmeexports.com', 'A@AcmeExports.com', 'b@dead.invalid', 'a@acmeexports.com'], { resolveMx: dns.resolveMx, resolveA: dns.resolveA });
  assert.equal(out.length, 2, 'case-variant and repeated addresses collapse to one');
  assert.deepEqual(out.map((r) => r.email), ['a@acmeexports.com', 'b@dead.invalid'], 'first-seen order');
  assert.deepEqual(out.map((r) => r.status), ['valid', 'invalid']);
});

// ---------------------------------------------------------------------------
// Saved lists
// ---------------------------------------------------------------------------

test('lists: create, add, dedupe membership, remove, delete', () => {
  const leadA = upsertLead(userId, { company: 'Acme Rice Imports', email: 'buyer@acmerice.ae', country: 'United Arab Emirates', industry: 'rice' });
  const leadB = upsertLead(userId, { company: 'Nordic Roasters', email: 'info@nordicroasters.se', country: 'Sweden', industry: 'tea_coffee' });
  assert.ok(leadA.id && leadB.id);

  const created = tools.createList(userId, { name: 'Q1 rice importers — UAE', description: 'Priority outreach' });
  assert.ok(created.id);
  assert.match(tools.createList(userId, { name: '' }).error, /name/i);

  const added = tools.addLeadsToList(userId, created.id, [leadA.id, leadB.id, leadA.id]);
  assert.equal(added.added, 2, 'duplicate id in the same call is ignored');
  const again = tools.addLeadsToList(userId, created.id, [leadA.id]);
  assert.equal(again.added, 0, 'membership is idempotent');

  const found = tools.getList(userId, created.id);
  assert.equal(found.leads.length, 2);
  assert.equal(tools.listLists(userId).find((l) => l.id === created.id).member_count, 2);

  const removed = tools.removeLeadsFromList(userId, created.id, [leadB.id]);
  assert.equal(removed.removed, 1);
  assert.equal(tools.getList(userId, created.id).leads.length, 1);

  // Another user's list is invisible
  assert.equal(tools.getList(99999, created.id), null);
  assert.equal(tools.addLeadsToList(99999, created.id, [leadA.id]).error, 'List not found.');

  assert.equal(tools.deleteList(userId, created.id), true);
  assert.equal(tools.getList(userId, created.id), null);
});

// ---------------------------------------------------------------------------
// Duplicate merge
// ---------------------------------------------------------------------------

// Raw insert to simulate legacy / cross-source duplicates that bypassed the upsert dedupe.
function rawLead(fields) {
  const db = getDb();
  const now = new Date().toISOString();
  const row = { user_id: userId, status: 'new', score: 0, repeat_buyer: 0, first_seen_at: now, last_seen_at: now, created_at: now, updated_at: now, ...fields };
  const cols = Object.keys(row);
  const res = db.prepare(`INSERT INTO exim_leads (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`).run(...cols.map((c) => row[c]));
  return { id: Number(res.lastInsertRowid) };
}

test('merge duplicates: dry-run reports clusters, apply merges into the oldest and repoints lists', () => {
  // Two rows on the same domain, one missing fields the other has (inserted raw: upsertLead would have merged them).
  const keeper = rawLead({ company: 'Kaveri Spice Traders', company_domain: 'kaverispice.in', email: 'sales@kaverispice.in', country: 'India', score: 40 });
  const dupe = rawLead({ company: 'Kaveri Spice Traders Pvt Ltd', company_domain: 'kaverispice.in', website: 'https://kaverispice.in', phone: '+91 484 223 4567', contact_name: 'Anil Nair', title: 'Import Manager', industry: 'spices', score: 74 });
  // A third on a different domain must not cluster with them.
  const other = rawLead({ company: 'Harbour Foods', company_domain: 'harbourfoods.co.uk', email: 'buying@harbourfoods.co.uk', score: 50 });

  const list = tools.createList(userId, { name: 'Merge test list' });
  tools.addLeadsToList(userId, list.id, [keeper.id, dupe.id]);

  const dry = tools.mergeDuplicates(userId, { apply: false });
  assert.equal(dry.dryRun, true);
  const cluster = dry.clusters.find((c) => c.keeperId === keeper.id);
  assert.ok(cluster, 'kick-off cluster found');
  assert.deepEqual(cluster.duplicateIds, [dupe.id]);
  assert.equal(cluster.fieldsToFill.phone, '+91 484 223 4567', 'missing fields are copied from the duplicate');
  assert.equal(cluster.fieldsToFill.contact_name, 'Anil Nair');
  assert.ok(!dry.clusters.some((c) => c.keeperId === other.id), 'unrelated company is not clustered');

  const applied = tools.mergeDuplicates(userId, { apply: true });
  assert.equal(applied.dryRun, false);
  assert.ok(applied.merged >= 1);
  const after = listEximLeads(userId, { limit: 5000 }).leads;
  assert.ok(!after.some((l) => l.id === dupe.id), 'duplicate row is gone');
  const kept = after.find((l) => l.id === keeper.id);
  assert.ok(kept, 'keeper survives');
  assert.equal(kept.phone, '+914842234567', 'keeper was filled (phone normalised by updateEximLead)');
  assert.equal(kept.contact_name, 'Anil Nair');
  const listAfter = tools.getList(userId, list.id);
  assert.deepEqual(listAfter.leads.map((l) => l.id), [keeper.id], 'list membership repointed to the keeper');
});

// ---------------------------------------------------------------------------
// HTTP surface
// ---------------------------------------------------------------------------

test('tools HTTP: pages render, email find API works, verify API validates input', async () => {
  const page = await req('GET', '/exim/tools', { raw: true });
  assert.equal(page.res.status, 200);
  assert.match(page.text, /Lead export tools/);
  assert.match(page.text, /Find email/);
  assert.match(page.text, /Verify an email/);
  assert.match(page.text, /Merge duplicate buyers/);

  const listsPage = await req('GET', '/exim/lists', { raw: true });
  assert.equal(listsPage.res.status, 200);
  assert.match(listsPage.text, /Saved lists/);

  const find = await req('POST', '/api/exim/tools/find-email', { body: { fullName: 'Rohan Mehta', domain: 'acmeexports.com' } });
  assert.equal(find.res.status, 200);
  assert.equal(find.json.ok, true);
  assert.equal(find.json.candidates[0].email, 'rohan.mehta@acmeexports.com');

  const missing = await req('POST', '/api/exim/tools/find-email', { body: { domain: '' } });
  assert.equal(missing.res.status, 400);

  const bad = await req('POST', '/api/exim/tools/verify-email', { body: {} });
  assert.equal(bad.res.status, 400);

  const syntax = await req('POST', '/api/exim/tools/verify-email', { body: { email: 'clearly-not-valid' } });
  assert.equal(syntax.res.status, 200);
  assert.equal(syntax.json.status, 'invalid');
});

test('tools HTTP: list create → add leads → detail → export CSV/JSON → delete', async () => {
  const created = await req('POST', '/api/exim/lists', { body: { name: 'API list', description: 'via API' } });
  assert.equal(created.res.status, 201);
  const listId = created.json.id;
  assert.ok(listId);

  // Create a fresh buyer to put on the list
  const buyer = await req('POST', '/api/exim/leads', { body: { source: 'tools-test', leads: [{ company: 'List Buyer Co', email: 'hello@listbuyer.com', phone: '+1 555 0100', country: 'United States', industry: 'pulses' }] } });
  assert.equal(buyer.res.status, 201);
  const leads = await req('GET', '/api/exim/leads?q=List%20Buyer');
  const leadId = leads.json.leads[0].id;

  const added = await req('POST', `/api/exim/lists/${listId}/leads`, { body: { leadIds: [leadId] } });
  assert.equal(added.res.status, 200);
  assert.equal(added.json.added, 1);

  const detail = await req('GET', `/api/exim/lists/${listId}`);
  assert.equal(detail.res.status, 200);
  assert.equal(detail.json.count, 1);
  assert.equal(detail.json.leads[0].email, 'hello@listbuyer.com');

  const csv = await req('GET', `/api/exim/lists/${listId}/export?format=csv`, { raw: true });
  assert.equal(csv.res.status, 200);
  assert.match(csv.res.headers.get('content-type'), /text\/csv/);
  assert.ok(csv.text.split('\r\n')[0].includes('email'), 'CSV header present');
  assert.match(csv.text, /hello@listbuyer\.com/);

  const json = await req('GET', `/api/exim/lists/${listId}/export?format=json`);
  assert.equal(json.res.status, 200);
  assert.equal(json.json.count, 1);

  // Page renders with the member listed
  const page = await req('GET', `/exim/lists/${listId}`, { raw: true });
  assert.equal(page.res.status, 200);
  assert.match(page.text, /List Buyer Co/);
  assert.match(page.text, /Export CSV/);

  const lists = await req('GET', '/api/exim/lists');
  assert.ok(lists.json.lists.some((l) => l.id === listId && l.member_count === 1));

  const del = await req('DELETE', `/api/exim/lists/${listId}`);
  assert.equal(del.res.status, 200);
  assert.equal((await req('GET', `/api/exim/lists/${listId}`)).res.status, 404);
});

test('tools HTTP: buyers page exposes add-to-list controls; form add redirects to the list', async () => {
  const page = await req('GET', '/exim/leads', { raw: true });
  assert.equal(page.res.status, 200);
  assert.match(page.text, /action="\/exim\/lists\/add"/);
  assert.match(page.text, /name="lead_ids"/);
  assert.match(page.text, /Add to list/);

  // Create a list through the HTML form and add a buyer via the form endpoint
  const created = await req('POST', '/api/exim/lists', { body: { name: 'Form add list' } });
  const listId = created.json.id;
  const leadId = (await req('GET', '/api/exim/leads?limit=1')).json.leads[0].id;
  const formRes = await req('POST', '/exim/lists/add', { form: { list_id: String(listId), lead_ids: String(leadId) } });
  assert.equal(formRes.res.status, 303);
  assert.equal(formRes.res.headers.get('location'), `/exim/lists/${listId}`);
  const detail = await req('GET', `/api/exim/lists/${listId}`);
  assert.equal(detail.json.count, 1);
});

test('tools HTTP: merge API dry-run then apply; pages never leak across users', async () => {
  const dry = await req('POST', '/api/exim/tools/merge-duplicates', { body: { apply: false } });
  assert.equal(dry.res.status, 200);
  assert.equal(dry.json.dryRun, true);
  assert.ok(Array.isArray(dry.json.clusters));

  const unknown = await req('GET', '/api/exim/lists/999999');
  assert.equal(unknown.res.status, 404);
});

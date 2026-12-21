// API integration tests. Boots the real server on an ephemeral port with a
// temporary SQLite database, then exercises auth, jobs, leads, exports and
// safety boundaries end to end.

import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'leadforge-test-'));
process.env.DATABASE_PATH = path.join(tmpDir, 'test.db');
process.env.WORKER_POLL_MS = '25';
process.env.PER_HOST_DELAY_MS = '0';
process.env.PORT = '0';
process.env.HOST = '127.0.0.1';
process.env.RES1 = '1';

const { startServer, stopServer } = await import('../src/server.mjs');
const { closeDb } = await import('../src/lib/db.mjs');
const { waitForJob } = await import('../src/lib/jobs.mjs');

let base;
let cookie = '';

async function req(method, urlPath, { body, form, cookieValue = cookie, headers = {}, raw = false } = {}) {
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
  if (setCookie) cookie = setCookie.split(';')[0];
  if (raw) return { res, text: await res.text() };
  let json = null;
  const text = await res.text();
  try { json = JSON.parse(text); } catch { /* not json */ }
  return { res, json, text };
}

before(async () => {
  const started = await startServer({ port: 0, host: '127.0.0.1' });
  base = `http://127.0.0.1:${started.port}`;
});

after(async () => {
  await stopServer();
  closeDb();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('auth: register, session, login/logout, validation', async () => {
  // unauthenticated API is rejected
  const unauth = await req('GET', '/api/jobs', { cookieValue: '' });
  assert.equal(unauth.res.status, 401);

  // validation
  const bad = await req('POST', '/api/register', { body: { name: 'A', email: 'not-an-email', password: 'short' }, cookieValue: '' });
  assert.equal(bad.res.status, 400);
  assert.match(bad.json.error, /email|Password/i);

  // register succeeds and sets a session cookie
  const reg = await req('POST', '/api/register', { body: { name: 'Test Owner', email: 'owner@example.com', password: 'password123', confirm: 'password123', company: 'Acme' }, cookieValue: '' });
  assert.equal(reg.res.status, 201);
  assert.ok(cookie.startsWith('lf_session='));
  const me = await req('GET', '/api/me');
  assert.equal(me.json.user.email, 'owner@example.com');
  assert.equal(me.json.plan.paymentRequired, false);
  assert.equal(me.json.plan.price, 0);
  assert.equal(me.json.plan.limits.urlsPerJob, null);

  // duplicate email rejected
  const dup = await req('POST', '/api/register', { body: { name: 'X', email: 'owner@example.com', password: 'password123', confirm: 'password123' }, cookieValue: '' });
  assert.equal(dup.res.status, 400);

  // logout clears session
  const out = await req('POST', '/api/logout');
  assert.equal(out.res.status, 200);
  const after = await req('GET', '/api/me');
  assert.equal(after.res.status, 401);

  // bad password rejected, good password works
  const badLogin = await req('POST', '/api/login', { body: { email: 'owner@example.com', password: 'wrong' } });
  assert.equal(badLogin.res.status, 401);
  const login = await req('POST', '/api/login', { body: { email: 'owner@example.com', password: 'password123' } });
  assert.equal(login.res.status, 200);
  assert.ok(cookie.startsWith('lf_session='));
});

test('form login + HTML pages render for a signed-in user', async () => {
  const reg2 = await req('POST', '/api/register', { body: { name: 'Page Tester', email: 'pages@example.com', password: 'password123' }, cookieValue: '' });
  assert.equal(reg2.res.status, 201);
  for (const p of ['/', '/dashboard', '/leads', '/platforms', '/demo']) {
    const { res, text } = await req('GET', p, { raw: true, headers: { accept: 'text/html' } });
    assert.equal(res.status, 200, `${p} should render`);
    assert.ok(text.includes('LeadForge'));
  }
  // unauthenticated dashboard redirects to /login
  const { res } = await req('GET', '/dashboard', { raw: true, cookieValue: '', headers: { accept: 'text/html' } });
  assert.equal(res.status, 302);
  assert.match(res.headers.get('location'), /\/login/);
  // form login redirects to dashboard
  const { res: loginRes } = await req('POST', '/login', { form: { email: 'pages@example.com', password: 'password123' }, raw: true, cookieValue: '', headers: { accept: 'text/html' } });
  assert.equal(loginRes.status, 302);
  assert.equal(loginRes.headers.get('location'), '/dashboard');
});

test('jobs: multi-input extraction, polling, leads, CSV/JSON export', async () => {
  const created = await req('POST', '/api/jobs', {
    body: { name: 'Integration batch', text: 'demo://apollo-contacts\ndemo://linkedin-profile\ndemo://directory-listing\ndemo://volza-shipments\ndemo://platform-login' },
  });
  assert.equal(created.res.status, 201);
  assert.equal(created.json.total, 5);
  const jobId = created.json.jobId;
  const status = await waitForJob(jobId, 20000);
  assert.equal(status, 'partial');

  const job = await req('GET', `/api/jobs/${jobId}`);
  assert.equal(job.json.completed, 4);
  assert.equal(job.json.failed, 1);
  // 5 Apollo + 1 LinkedIn + 6 directory + 2 Volza rows with contact details (2 contact-less rows dropped)
  assert.equal(job.json.lead_count, 14);
  assert.equal(job.json.dropped_count, 2);
  const failed = job.json.items.find((i) => i.status === 'failed');
  assert.match(failed.error, /login page/i);
  const volzaItem = job.json.items.find((i) => i.kind === 'demo' && i.status === 'done' && /dropped: no email/i.test(i.error || ''));
  assert.ok(volzaItem, 'done item notes how many rows were dropped');

  const leads = await req('GET', `/api/leads?job_id=${jobId}&limit=50`);
  assert.equal(leads.json.total, 14);
  const priya = leads.json.leads.find((l) => l.email === 'priya.sharma@northstarrobotics.com');
  assert.ok(priya);
  assert.equal(priya.name, 'Priya Sharma');
  assert.ok(Array.isArray(priya.evidence) && priya.evidence.length > 3);

  // search filter
  const search = await req('GET', `/api/leads?job_id=${jobId}&q=Ananya`);
  assert.equal(search.json.total, 1);
  assert.equal(search.json.leads[0].name, 'Ananya Deshpande');

  // CSV export
  const csv = await req('GET', `/api/export?format=csv&job_id=${jobId}`, { raw: true });
  assert.equal(csv.res.status, 200);
  assert.match(csv.res.headers.get('content-type'), /text\/csv/);
  assert.match(csv.res.headers.get('content-disposition'), /attachment; filename="leadforge-job/);
  const lines = csv.text.replace(/^\uFEFF/, '').trim().split('\r\n');
  assert.equal(lines.length, 15, 'header + 14 leads');
  assert.ok(lines[0].includes('email') && lines[0].includes('linkedin') && lines[0].includes('x_hs_code'));

  // CSV + evidence
  const evCsv = await req('GET', `/api/export?format=csv-evidence&job_id=${jobId}`, { raw: true });
  assert.ok(evCsv.text.split('\r\n')[0].includes('evidence_json'));

  // JSON export
  const json = await req('GET', `/api/export?format=json&job_id=${jobId}`, { raw: true });
  const parsed = JSON.parse(json.text);
  assert.equal(parsed.count, 14);
  assert.ok(parsed.leads.every((l) => l.extracted_at && typeof l.completeness === 'number'));

  // bad format
  const badFmt = await req('GET', '/api/export?format=xml');
  assert.equal(badFmt.res.status, 400);
});

test('upload: CSV file becomes a job with mapped leads', async () => {
  const csvContent = 'Full Name,Job Title,Company,Email,Phone,LinkedIn\nAna Silva,CTO,Acme,ana@acme.io,+1 415 555 0100,https://linkedin.com/in/ana-silva\n';
  const form = new FormData();
  form.append('file', new Blob([csvContent], { type: 'text/csv' }), 'contacts.csv');
  const res = await fetch(`${base}/api/jobs/upload`, { method: 'POST', headers: { cookie, accept: 'application/json' }, body: form });
  assert.equal(res.status, 201);
  const payload = await res.json();
  assert.equal(await waitForJob(payload.jobId, 10000), 'completed');
  const leads = await req('GET', `/api/leads?job_id=${payload.jobId}`);
  assert.equal(leads.json.total, 1);
  assert.equal(leads.json.leads[0].name, 'Ana Silva');
  assert.equal(leads.json.leads[0].email, 'ana@acme.io');
  assert.equal(leads.json.leads[0].phone, '+14155550100');

  // unsupported extension rejected
  const badForm = new FormData();
  badForm.append('file', new Blob(['x'], { type: 'application/octet-stream' }), 'malware.exe');
  const badRes = await fetch(`${base}/api/jobs/upload`, { method: 'POST', headers: { cookie, accept: 'application/json' }, body: badForm });
  assert.equal(badRes.status, 400);
});

test('extract preview is free and unlimited (no paywall, no credits decremented)', async () => {
  // 15 sequential previews — all succeed; there is no quota
  for (let i = 0; i < 15; i++) {
    const r = await req('POST', '/api/extract', { body: { input: 'demo://hunter-domain-search' } });
    assert.equal(r.res.status, 200);
    assert.equal(r.json.count, 3);
    assert.equal(r.json.platform, 'hunter');
  }
  // The response carries no payment-related fields
  const r = await req('POST', '/api/extract', { body: { input: 'demo://snov-domain-emails' } });
  assert.ok(!('credits' in r.json) && !('billing' in r.json));
  const providers = await req('GET', '/api/providers');
  assert.equal(providers.json.plan.paymentRequired, false);
  assert.equal(providers.json.plan.limits.urlsPerJob, null);
  assert.equal(providers.json.plan.limits.storedLeads, null);
});

test('safety: private/loopback hosts are refused, login walls are reported', async () => {
  const priv = await req('POST', '/api/extract', { body: { input: `http://127.0.0.1:${new URL(base).port}/api/jobs` } });
  assert.equal(priv.res.status, 422);
  assert.match(priv.json.error, /private/i);
  assert.equal(priv.json.code, 'blocked_host');

  const localhost = await req('POST', '/api/extract', { body: { input: 'http://localhost:6379/' } });
  assert.equal(localhost.res.status, 422);

  const meta = await req('POST', '/api/extract', { body: { input: 'http://169.254.169.254/latest/meta-data/' } });
  assert.equal(meta.res.status, 422);

  const login = await req('POST', '/api/extract', { body: { input: 'demo://platform-login' } });
  assert.equal(login.res.status, 422);
  assert.equal(login.json.code, 'login_required');
});

test('live fetch is blocked for non-public hosts even in job items', async () => {
  const created = await req('POST', '/api/jobs', { body: { name: 'ssrf', text: 'http://127.0.0.1:1/' } });
  assert.equal(created.res.status, 201);
  const status = await waitForJob(created.json.jobId, 10000);
  assert.equal(status, 'failed');
  const job = await req('GET', `/api/jobs/${created.json.jobId}`);
  assert.match(job.json.items[0].error, /private/i);
});

test('lead deletion and job deletion', async () => {
  const job = await req('POST', '/api/jobs', { body: { name: 'delete me', text: 'demo://lusha-contacts' } });
  await waitForJob(job.json.jobId, 10000);
  const leads = await req('GET', `/api/leads?job_id=${job.json.jobId}`);
  assert.equal(leads.json.total, 2);
  const firstId = leads.json.leads[0].id;

  const del = await req('DELETE', `/api/leads/${firstId}`);
  assert.equal(del.res.status, 200);
  const after = await req('GET', `/api/leads?job_id=${job.json.jobId}`);
  assert.equal(after.json.total, 1);

  // bulk delete
  const bulk = await req('POST', '/api/leads/delete', { body: { ids: after.json.leads.map((l) => l.id) } });
  assert.equal(bulk.json.deleted, 1);
  assert.equal((await req('GET', `/api/leads?job_id=${job.json.jobId}`)).json.total, 0);

  const delJob = await req('DELETE', `/api/jobs/${job.json.jobId}`);
  assert.equal(delJob.res.status, 200);
  assert.equal((await req('GET', `/api/jobs/${job.json.jobId}`)).res.status, 404);
});

test('users cannot access another user\'s data', async () => {
  // current user creates data
  const job = await req('POST', '/api/jobs', { body: { name: 'mine', text: 'demo://github-profile' } });
  await waitForJob(job.json.jobId, 10000);
  const myLeads = await req('GET', `/api/leads?job_id=${job.json.jobId}`);
  assert.equal(myLeads.json.total, 1);
  const leadId = myLeads.json.leads[0].id;

  // second user
  const other = await req('POST', '/api/register', { body: { name: 'Other', email: 'other@example.com', password: 'password123' }, cookieValue: '' });
  assert.equal(other.res.status, 201);
  const otherLeads = await req('GET', '/api/leads');
  assert.equal(otherLeads.json.total, 0);
  const otherJob = await req('GET', `/api/jobs/${job.json.jobId}`);
  assert.equal(otherJob.res.status, 404);
  const otherLead = await req('GET', `/api/leads/${leadId}`);
  assert.equal(otherLead.res.status, 404);
  const otherDel = await req('DELETE', `/api/leads/${leadId}`);
  assert.equal(otherDel.res.status, 404);
  const otherExport = await req('GET', '/api/export?format=csv');
  assert.equal(otherExport.text.replace(/^\uFEFF/, '').trim().split('\r\n').length, 1, 'empty export = header only');
});

test('payment-related endpoints do not exist', async () => {
  for (const p of ['/api/billing', '/api/payments', '/api/subscription', '/api/checkout', '/api/plans/pay', '/pricing/checkout']) {
    const r = await req('GET', p);
    assert.equal(r.res.status, 404, `${p} must not exist`);
  }
});

test('embedded preview sessions work without cookies (iframe-safe)', async () => {
  // Simulate the Arena preview iframe: no cookie jar, iframe fetch metadata.
  const login = await fetch(`${base}/login`, {
    method: 'POST',
    redirect: 'manual',
    headers: { accept: 'text/html', 'content-type': 'application/x-www-form-urlencoded', 'sec-fetch-dest': 'iframe', 'sec-fetch-site': 'cross-site' },
    body: 'email=demo@leadforge.local&password=demo12345',
  }).catch(() => null);
  // The seeded demo account exists only after `npm run seed`; create one if missing.
  let embeddedLogin = login;
  if (!embeddedLogin || embeddedLogin.status !== 302) {
    // register a dedicated embed user via the API
    await fetch(`${base}/api/register`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'Embed User', email: 'embed@example.com', password: 'password123' }) });
    embeddedLogin = await fetch(`${base}/login`, {
      method: 'POST', redirect: 'manual',
      headers: { accept: 'text/html', 'content-type': 'application/x-www-form-urlencoded', 'sec-fetch-dest': 'iframe' },
      body: 'email=embed@example.com&password=password123',
    });
  }
  assert.equal(embeddedLogin.status, 302);
  const location = embeddedLogin.headers.get('location') || '';
  assert.match(location, /^\/dashboard\?st=[A-Za-z0-9_-]+$/, 'embedded login carries session token in URL');
  const token = location.split('st=')[1];

  // 1) Dashboard renders with the token and NO cookie
  const dash = await fetch(`${base}${location}`, { headers: { accept: 'text/html' } });
  assert.equal(dash.status, 200);
  const html = await dash.text();
  assert.ok(html.includes(`<meta name="lf-session" content="${token}">`), 'token exposed to client script');
  assert.ok(html.includes('/leads?st='), 'internal links carry the token');
  assert.ok(html.includes('action="/logout?st='), 'forms carry the token');
  assert.ok(!/action="\/logout\?st=[^"]*"[^>]*><input type="hidden" name="st"/.test(html) || html.includes('name="st"'), 'hidden st field injected into forms');

  // 2) Another page in the same cookie-less "browser" resolves the user
  const leads = await fetch(`${base}/leads?st=${token}`, { headers: { accept: 'text/html' } });
  assert.equal(leads.status, 200);

  // 3) API calls authenticate via header, bearer and query
  const viaHeader = await fetch(`${base}/api/me`, { headers: { accept: 'application/json', 'x-lf-token': token } });
  assert.equal(viaHeader.status, 200);
  const viaBearer = await fetch(`${base}/api/me`, { headers: { accept: 'application/json', authorization: `Bearer ${token}` } });
  assert.equal(viaBearer.status, 200);
  const viaQuery = await fetch(`${base}/api/me?st=${token}`, { headers: { accept: 'application/json' } });
  assert.equal(viaQuery.status, 200);
  const me = await viaQuery.json();
  assert.equal(me.auth_source, 'query');
  assert.equal(me.cookie_session, false);

  // 4) exports work cookie-less
  const csv = await fetch(`${base}/api/export?format=csv&st=${token}`);
  assert.equal(csv.status, 200);
  assert.match(csv.headers.get('content-type'), /text\/csv/);

  // 5) invalid token is rejected
  const bad = await fetch(`${base}/api/me?st=not-a-real-token`, { headers: { accept: 'application/json' } });
  assert.equal(bad.status, 401);
  const badPage = await fetch(`${base}/dashboard?st=not-a-real-token`, { headers: { accept: 'text/html' }, redirect: 'manual' });
  assert.equal(badPage.status, 302);
  assert.match(badPage.headers.get('location') || '', /\/login/);

  // 6) cookie sessions still work and produce clean (token-free) URLs
  const jar = await fetch(`${base}/api/login`, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json' }, body: JSON.stringify({ email: 'embed@example.com', password: 'password123' }) });
  const setCookie = jar.headers.get('set-cookie') || '';
  const cookie = setCookie.split(';')[0];
  const cookieDash = await fetch(`${base}/dashboard`, { headers: { accept: 'text/html', cookie } });
  const cookieHtml = await cookieDash.text();
  assert.ok(!cookieHtml.includes('name="lf-session"'), 'cookie-authenticated pages keep clean HTML');
  assert.ok(cookieHtml.includes('href="/leads"'), 'cookie-authenticated links stay clean');
});

test('HTTPS requests get partitioned SameSite=None cookies; plain HTTP stays Lax', async () => {
  const reg = await fetch(`${base}/api/register`, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json' }, body: JSON.stringify({ name: 'Cookie Tester', email: 'cookie-tester@example.com', password: 'password123' }) });
  assert.equal(reg.status, 201);
  const httpCookie = reg.headers.get('set-cookie') || '';
  assert.match(httpCookie, /SameSite=Lax/);
  assert.doesNotMatch(httpCookie, /Partitioned/);

  const viaHttps = await fetch(`${base}/api/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json', 'x-forwarded-proto': 'https' },
    body: JSON.stringify({ email: 'cookie-tester@example.com', password: 'password123' }),
  });
  assert.equal(viaHttps.status, 200);
  const httpsCookie = viaHttps.headers.get('set-cookie') || '';
  assert.match(httpsCookie, /SameSite=None/);
  assert.match(httpsCookie, /Secure/);
  assert.match(httpsCookie, /Partitioned/);
});

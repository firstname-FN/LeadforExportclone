import http from 'node:http';
import { config } from './config.mjs';
import { getDb, audit } from './lib/db.mjs';
import {
  Router, HttpError, readJson, readForm, sendJson, sendHtml, sendText, redirect, serveStatic,
} from './lib/http.mjs';
import {
  currentUser, requireUser, requirePageUser, wantsHtml, setSessionCookie, clearSessionCookie,
  createSession, destroySession, registerUser, loginUser, throttleKey, isThrottled, recordFailure, clearFailures,
  isEmbedded, isSecureRequest, resolveAuth, withSessionParam, withSessionParamInHtml, withSessionParamIfMissing,
} from './lib/auth.mjs';
import {
  createJob, createJobFromFile, listJobs, getJob, deleteJob, listLeads, countLeads, getLead, deleteLead,
  dashboardStats, kickWorker, stopWorker,
} from './lib/jobs.mjs';
import { extractForInput, ExtractError } from './lib/extract/index.mjs';
import { FetchError } from './lib/fetch.mjs';
import { toCsv, toJsonExport, buildColumns, exportFilename } from './lib/export.mjs';
import { providerSummary, PROVIDERS } from './providers/index.mjs';
import { listFixtures } from './lib/fetch.mjs';
import { annotateTables } from './lib/tables.mjs';
import * as views from './views.mjs';
import { registerEximRoutes, registerEximAndTradeRoutes } from './exim-routes.mjs';
import { listConnectorPlatforms } from './lib/connectors.mjs';
import { processRun } from './lib/exim/runs.mjs';

const router = new Router();

function clientIp(req) {
  const fwd = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
  return fwd || req.socket?.remoteAddress || 'unknown';
}

function jsonError(res, status, message, code) {
  sendJson(res, status, { error: message, code: code || 'error' });
}

/**
 * Send an HTML page. When the session was authenticated without a cookie
 * (embedded preview iframe, bearer/query transport), internal links, forms and
 * the client script are rewritten to carry the session token so navigation
 * keeps working even when the browser blocks third-party cookies.
 */
function decorateHtml(html, auth) {
  let out = annotateTables(html);
  if (auth?.token && auth.source && auth.source !== 'cookie') {
    out = withSessionParamInHtml(out, auth.token);
  }
  return out;
}

function sendPage(res, status, html) {
  sendHtml(res, status, decorateHtml(html, res.locals?.auth));
}

// Auth and error pages render through the same decorator so every HTML
// response gets identical table semantics and asset revisions.
function sendAuthPage(res, status, html) {
  sendHtml(res, status, decorateHtml(html, res.locals?.auth));
}

// ---------- Public pages ----------

router.get('/', (req, res) => {
  const auth = resolveAuth(req);
  res.locals = { auth };
  sendPage(res, 200, views.landingPage(auth.user));
});

router.get('/login', (req, res, { query }) => {
  const auth = resolveAuth(req);
  res.locals = { auth };
  if (auth.user) {
    const next = query.get('next') || '/dashboard';
    return redirect(res, auth.source && auth.source !== 'cookie' ? withSessionParam(next, auth.token) : next);
  }
  const embedded = isEmbedded(req) ? '1' : '';
  sendAuthPage(res, 200, views.authPage({ mode: 'login', next: query.get('next') || '', embedded }));
});

router.post('/login', async (req, res) => {
  const wantsJson = !wantsHtml(req);
  try {
    const form = wantsJson ? await readJson(req) : await readForm(req);
    const key = throttleKey(clientIp(req), form.email);
    if (isThrottled(key)) {
      if (wantsJson) return jsonError(res, 429, 'Too many sign-in attempts. Try again in 15 minutes.', 'throttled');
      return sendAuthPage(res, 429, views.authPage({ mode: 'login', error: 'Too many sign-in attempts. Try again in 15 minutes.', embedded: isEmbedded(req) ? '1' : '' }));
    }
    const result = await loginUser({ email: form.email, password: form.password });
    if (result.error) {
      recordFailure(key);
      if (wantsJson) return jsonError(res, 401, result.error, 'invalid_credentials');
      return sendAuthPage(res, 401, views.authPage({ mode: 'login', error: result.error, next: form.next || '', embedded: isEmbedded(req) ? '1' : '' }));
    }
    clearFailures(key);
    const { token } = createSession(result.user.id, req);
    setSessionCookie(res, token, req);
    if (wantsJson) {
      return sendJson(res, 200, { ok: true, user: result.user, token, session_url: withSessionParam('/dashboard', token) });
    }
    let next = String(form.next || '/dashboard');
    if (!next.startsWith('/') || next.startsWith('//')) next = '/dashboard';
    // Embedded preview iframes frequently block cookies; carry the session in
    // the URL for the first hop so the dashboard is reachable either way.
    if (isEmbedded(req) || String(form.embedded || '') === '1') next = withSessionParam(next, token);
    return redirect(res, next);
  } catch (err) {
    if (wantsJson) return jsonError(res, err.status || 500, err.message);
    return sendAuthPage(res, err.status || 500, views.authPage({ mode: 'login', error: err.message }));
  }
});

router.get('/register', (req, res, { query }) => {
  const auth = resolveAuth(req);
  res.locals = { auth };
  if (auth.user) return redirect(res, '/dashboard');
  const embedded = isEmbedded(req) ? '1' : '';
  sendAuthPage(res, 200, views.authPage({ mode: 'register', next: query.get('next') || '', embedded }));
});

router.post('/register', async (req, res) => {
  const wantsJson = !wantsHtml(req);
  try {
    const form = wantsJson ? await readJson(req) : await readForm(req);
    const result = await registerUser({
      name: form.name, company: form.company, email: form.email, phone: form.phone,
      password: form.password, confirm: form.confirm,
    });
    if (result.error) {
      if (wantsJson) return jsonError(res, 400, result.error, 'registration_failed');
      return sendAuthPage(res, 400, views.authPage({ mode: 'register', error: result.error, next: form.next || '', embedded: isEmbedded(req) ? '1' : '' }));
    }
    const { token } = createSession(result.user.id, req);
    setSessionCookie(res, token, req);
    if (wantsJson) return sendJson(res, 201, { ok: true, user: result.user, token, session_url: withSessionParam('/dashboard', token) });
    const target = (isEmbedded(req) || String(form.embedded || '') === '1') ? withSessionParam('/dashboard', token) : '/dashboard';
    return redirect(res, target);
  } catch (err) {
    if (wantsJson) return jsonError(res, err.status || 500, err.message);
    return sendAuthPage(res, err.status || 500, views.authPage({ mode: 'register', error: err.message }));
  }
});

router.post('/logout', (req, res) => {
  destroySession(req);
  clearSessionCookie(res, req);
  if (!wantsHtml(req)) return sendJson(res, 200, { ok: true });
  return redirect(res, '/');
});

// ---------- Pages ----------

router.get('/dashboard', (req, res) => {
  const user = requirePageUser(req, res);
  if (!user) return;
  const stats = dashboardStats(user.id);
  sendPage(res, 200, views.dashboardPage({ user, stats, platforms: providerSummary() }));
});

router.get('/jobs/:id', (req, res, { params }) => {
  const user = requirePageUser(req, res);
  if (!user) return;
  const job = getJob(user.id, Number(params.id));
  if (!job) return sendPage(res, 404, views.layout({ title: 'Not found', user, body: '<section class="panel"><h1>Job not found</h1><p class="muted">It may have been deleted.</p></section>' }));
  sendPage(res, 200, views.jobPage({ user, job }));
});

router.get('/leads', (req, res, { query }) => {
  const user = requirePageUser(req, res);
  if (!user) return;
  const filters = { q: query.get('q') || '', platform: query.get('platform') || '', sort: query.get('sort') || '', dir: query.get('dir') === 'desc' ? 'desc' : 'asc' };
  const jobId = query.get('job_id') ? Number(query.get('job_id')) : null;
  const leads = listLeads(user.id, { jobId, search: filters.q, platform: filters.platform, limit: 500, sort: filters.sort, dir: filters.dir });
  const total = countLeads(user.id, { jobId, search: filters.q, platform: filters.platform });
  const connectorPlatforms = listConnectorPlatforms(user.id);
  sendPage(res, 200, views.leadsPage({ user, leads, total, filters, jobId, connectorPlatforms }));
});

router.get('/leads/:id', (req, res, { params }) => {
  const user = requirePageUser(req, res);
  if (!user) return;
  const lead = getLead(user.id, Number(params.id));
  if (!lead) return sendPage(res, 404, views.layout({ title: 'Not found', user, body: '<section class="panel"><h1>Lead not found</h1></section>' }));
  sendPage(res, 200, views.leadPage({ user, lead }));
});

router.get('/platforms', (req, res) => {
  const auth = resolveAuth(req);
  res.locals = { auth };
  sendPage(res, 200, views.platformsPage({ user: auth.user, providers: providerSummary() }));
});

router.get('/demo', (req, res) => {
  const auth = resolveAuth(req);
  res.locals = { auth };
  sendPage(res, 200, views.demoPage({ user: auth.user, fixtures: listFixtures() }));
});

// ---------- Auth / account API ----------

router.get('/api/me', (req, res) => {
  const auth = resolveAuth(req);
  if (!auth.user) return jsonError(res, 401, 'Not signed in', 'unauthenticated');
  sendJson(res, 200, { user: auth.user, plan: config.plan, auth_source: auth.source, cookie_session: auth.source === 'cookie' });
});

router.post('/api/register', async (req, res) => {
  const body = await readJson(req);
  const result = await registerUser(body);
  if (result.error) return jsonError(res, 400, result.error, 'registration_failed');
  const { token } = createSession(result.user.id, req);
  setSessionCookie(res, token, req);
  sendJson(res, 201, { ok: true, user: result.user, token, session_url: withSessionParam('/dashboard', token) });
});

router.post('/api/login', async (req, res) => {
  const body = await readJson(req);
  const key = throttleKey(clientIp(req), body.email);
  if (isThrottled(key)) return jsonError(res, 429, 'Too many sign-in attempts. Try again in 15 minutes.', 'throttled');
  const result = await loginUser(body);
  if (result.error) { recordFailure(key); return jsonError(res, 401, result.error, 'invalid_credentials'); }
  clearFailures(key);
  const { token } = createSession(result.user.id, req);
  setSessionCookie(res, token, req);
  sendJson(res, 200, { ok: true, user: result.user });
});

router.post('/api/logout', (req, res) => {
  destroySession(req);
  clearSessionCookie(res, req);
  sendJson(res, 200, { ok: true });
});

// ---------- Jobs API ----------

router.post('/api/jobs', async (req, res) => {
  const user = requireUser(req);
  const body = await readJson(req, 2_000_000);
  if (!body || typeof body.text !== 'string') return jsonError(res, 400, 'Field "text" is required', 'bad_request');
  const result = createJob(user.id, body.name, body.text);
  if (result.error) return jsonError(res, 400, result.error, 'bad_request');
  sendJson(res, 201, { ok: true, ...result });
});

router.post('/api/jobs/upload', async (req, res) => {
  const user = requireUser(req);
  const contentType = String(req.headers['content-type'] || '');
  if (!contentType.includes('multipart/form-data')) return jsonError(res, 400, 'Use multipart/form-data with a "file" field', 'bad_request');
  const file = await parseMultipartFile(req);
  if (!file) return jsonError(res, 400, 'No file was uploaded', 'bad_request');
  if (file.filename.length > 200) return jsonError(res, 400, 'Filename too long', 'bad_request');
  const allowedExt = /\.(json|csv|tsv|html?|vcf|txt)$/i;
  if (!allowedExt.test(file.filename)) return jsonError(res, 400, 'Supported upload types: .json, .csv, .tsv, .html, .vcf, .txt', 'bad_request');
  const result = createJobFromFile(user.id, file.filename, file.content);
  if (result.error) return jsonError(res, 400, result.error, 'bad_request');
  sendJson(res, 201, { ok: true, ...result });
});

router.get('/api/jobs', (req, res) => {
  const user = requireUser(req);
  sendJson(res, 200, { jobs: listJobs(user.id) });
});

router.get('/api/jobs/:id', (req, res, { params }) => {
  const user = requireUser(req);
  const job = getJob(user.id, Number(params.id));
  if (!job) return jsonError(res, 404, 'Job not found', 'not_found');
  sendJson(res, 200, job);
});

router.delete('/api/jobs/:id', (req, res, { params }) => {
  const user = requireUser(req);
  const ok = deleteJob(user.id, Number(params.id));
  if (!ok) return jsonError(res, 404, 'Job not found', 'not_found');
  sendJson(res, 200, { ok: true });
});

// ---------- Leads API ----------

router.get('/api/leads', (req, res, { query }) => {
  const user = requireUser(req);
  const jobId = query.get('job_id') ? Number(query.get('job_id')) : null;
  const search = query.get('q') || query.get('search') || '';
  const platform = query.get('platform') || '';
  const limit = Math.min(Number(query.get('limit') || 200) || 200, 5000);
  const offset = Math.max(Number(query.get('offset') || 0) || 0, 0);
  const leads = listLeads(user.id, { jobId, search, platform, limit, offset }).map((l) => ({
    id: l.id, job_id: l.job_id, source_url: l.source_url, platform: l.platform,
    name: l.name, title: l.title, company: l.company, company_domain: l.company_domain,
    email: l.email, phone: l.phone, linkedin: l.linkedin, location: l.location, industry: l.industry,
    created_at: l.created_at, data: JSON.parse(l.data), evidence: JSON.parse(l.evidence || '[]'),
  }));
  const total = countLeads(user.id, { jobId, search, platform });
  sendJson(res, 200, { total, count: leads.length, leads });
});

router.get('/api/leads/:id', (req, res, { params }) => {
  const user = requireUser(req);
  const lead = getLead(user.id, Number(params.id));
  if (!lead) return jsonError(res, 404, 'Lead not found', 'not_found');
  sendJson(res, 200, { ...lead, data: JSON.parse(lead.data), evidence: JSON.parse(lead.evidence || '[]'), warnings: JSON.parse(lead.warnings || '[]') });
});

router.delete('/api/leads/:id', (req, res, { params }) => {
  const user = requireUser(req);
  const ok = deleteLead(user.id, Number(params.id));
  if (!ok) return jsonError(res, 404, 'Lead not found', 'not_found');
  sendJson(res, 200, { ok: true });
});

router.post('/api/leads/delete', async (req, res) => {
  const user = requireUser(req);
  const body = await readJson(req);
  const ids = Array.isArray(body.ids) ? body.ids.map(Number).filter(Number.isFinite) : [];
  let deleted = 0;
  for (const id of ids) if (deleteLead(user.id, id)) deleted++;
  sendJson(res, 200, { ok: true, deleted });
});

// ---------- Export ----------

function loadLeadsForExport(user, query) {
  const jobId = query.get('job_id') ? Number(query.get('job_id')) : null;
  const search = query.get('q') || '';
  const platform = query.get('platform') || '';
  const limit = Math.min(Number(query.get('limit') || 5000) || 5000, 20000);
  return listLeads(user.id, { jobId, search, platform, limit: limit * 1, offset: 0 })
    .slice(0, limit)
    .sort((a, b) => a.id - b.id);
}

router.get('/api/export', (req, res, { query }) => {
  const user = requireUser(req);
  const format = (query.get('format') || 'csv').toLowerCase();
  const includeEvidence = format === 'csv-evidence' || query.get('evidence') === '1';
  const leads = loadLeadsForExport(user, query);

  const jobId = query.get('job_id') ? Number(query.get('job_id')) : null;
  const prefix = jobId ? `leadforge-job${jobId}` : 'leadforge-leads';

  if (format === 'json') {
    const body = toJsonExport(leads, { includeEvidence: query.get('evidence') !== '0' });
    audit(user.id, 'export.json', { jobId, count: leads.length });
    return sendText(res, 200, body, 'application/json; charset=utf-8', {
      'content-disposition': `attachment; filename="${exportFilename('json', prefix)}"`,
    });
  }
  if (format === 'csv' || format === 'csv-evidence') {
    const columns = buildColumns(leads);
    const csv = toCsv(leads, { columns, includeEvidence });
    audit(user.id, 'export.csv', { jobId, count: leads.length, evidence: includeEvidence });
    return sendText(res, 200, csv, 'text/csv; charset=utf-8', {
      'content-disposition': `attachment; filename="${exportFilename(includeEvidence ? 'csv-evidence' : 'csv', prefix)}"`,
    });
  }
  return jsonError(res, 400, 'Supported formats: csv, csv-evidence, json', 'bad_request');
});

// ---------- Providers / demo ----------

router.get('/api/providers', (req, res) => {
  sendJson(res, 200, { providers: providerSummary(), plan: config.plan, version: config.version });
});

router.get('/api/demo', (req, res) => {
  sendJson(res, 200, { fixtures: listFixtures() });
});

// ---------- Live extract preview (authenticated, does not store) ----------

router.post('/api/extract', async (req, res) => {
  const user = requireUser(req);
  const body = await readJson(req, 2_000_000);
  const input = typeof body.input === 'string' ? body.input : '';
  if (!input.trim()) return jsonError(res, 400, 'Field "input" is required', 'bad_request');
  const maxPages = Math.min(Math.max(Number(body.maxPages) || config.plan.limits.crawlPagesPerUrl, 1), 20);
  const result = await extractForInput(input, { maxPages });
  audit(user.id, 'extract.preview', { platform: result.platform, leads: result.leads.length });
  sendJson(res, 200, {
    input: result.input, kind: result.kind, platform: result.platform, source_url: result.sourceUrl,
    meta: result.meta, count: result.leads.length, leads: result.leads,
  });
});

// ---------- EXIM Buyer Intelligence + CRM add-on ----------
// Routes are registered here so the existing LeadForge surface stays untouched.
registerEximAndTradeRoutes(router, {
  sendPage,
  startRunInBackground: (runId) => {
    // Manual, on-demand runs only: executed right after the request is accepted
    // (no scheduler, no timer, no cron).
    setImmediate(() => {
      processRun(runId).catch((err) => console.error('[exim] run failed:', err.message));
    });
  },
});

// ---------- Upload parsing (multipart/form-data, minimal) ----------

async function parseMultipartFile(req) {
  const contentType = String(req.headers['content-type'] || '');
  const boundaryMatch = contentType.match(/boundary=(?:"([^"]+)"|([^;]+))/i);
  if (!boundaryMatch) return null;
  const boundary = boundaryMatch[1] || boundaryMatch[2];
  const limit = 3_000_000;
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw new HttpError(413, 'Upload too large (max 3 MB)');
    chunks.push(chunk);
  }
  const buffer = Buffer.concat(chunks);
  const boundaryBuf = Buffer.from('--' + boundary);
  const parts = [];
  let index = buffer.indexOf(boundaryBuf);
  while (index !== -1) {
    const next = buffer.indexOf(boundaryBuf, index + boundaryBuf.length);
    if (next === -1) break;
    parts.push(buffer.subarray(index + boundaryBuf.length, next));
    index = next;
  }
  for (const part of parts) {
    const headerEnd = part.indexOf('\r\n\r\n');
    if (headerEnd === -1) continue;
    const headers = part.subarray(0, headerEnd).toString('utf8');
    const body = part.subarray(headerEnd + 4);
    const nameMatch = headers.match(/name="([^"]*)"/i);
    if (!nameMatch || nameMatch[1] !== 'file') continue;
    const filenameMatch = headers.match(/filename="([^"]*)"/i);
    if (!filenameMatch) continue;
    let content = body.toString('utf8');
    if (content.endsWith('\r\n')) content = content.slice(0, -2);
    return { filename: filenameMatch[1], content };
  }
  return null;
}

// ---------- Error handling & dispatch ----------

function notFound(req, res) {
  if (String(req.url).startsWith('/api/')) return jsonError(res, 404, 'Not found', 'not_found');
  const user = currentUser(req);
  res.locals = { auth: resolveAuth(req) };
  return sendAuthPage(res, 404, views.layout({
    title: 'Not found', user,
    body: '<section class="panel"><h1>Page not found</h1><p class="muted">The page you requested does not exist. <a href="/">Go home</a></p></section>',
  }));
}

/**
 * Cookie-less preview sessions (iframe that blocks third-party cookies):
 * a form POST is followed by a 303 redirect. The browser will not send the
 * cookie, so unless the redirect target carries ?st= the next page bounces
 * back to /login. Wrapping writeHead keeps every redirect (existing and
 * add-on routes) working without touching individual handlers.
 */
function withSessionTokenOnRedirect(res) {
  const original = res.writeHead;
  res.writeHead = function (status, ...args) {
    try {
      if (status >= 300 && status < 400) {
        const auth = res.locals?.auth;
        if (auth?.token && auth.source && auth.source !== 'cookie') {
          // writeHead(status, headers) | writeHead(status, statusMessage, headers)
          for (let i = args.length - 1; i >= 0; i--) {
            const h = args[i];
            if (h && typeof h === 'object' && typeof h.location === 'string') {
              const fixed = withSessionParamIfMissing(h.location, auth.token);
              if (fixed !== h.location) args[i] = { ...h, location: fixed };
              break;
            }
          }
        }
      }
    } catch { /* never let a header rewrite break a response */ }
    return original.call(this, status, ...args);
  };
}

// Browsers always send Origin on a cross-site mutation; fetch/XHR from another
// origin also sends Sec-Fetch-Site. A form post from a foreign page is refused
// so a third-party site cannot make a signed-in browser change connectors or
// trigger runs without the user's intent (CSRF defence).
function isCrossSiteMutation(req) {
  const method = String(req.method || 'GET').toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') return false;
  const secFetch = String(req.headers['sec-fetch-site'] || '').toLowerCase();
  if (secFetch === 'cross-site') return true;
  const origin = req.headers.origin;
  if (!origin || origin === 'null') return false;
  const host = String(req.headers.host || '').toLowerCase();
  try {
    return new URL(origin).host.toLowerCase() !== host;
  } catch {
    return false;
  }
}

async function handle(req, res) {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  withSessionTokenOnRedirect(res);
  // Basic security headers (CSP allows no third-party scripts at all)
  res.setHeader('x-content-type-options', 'nosniff');
  res.setHeader('referrer-policy', 'same-origin');
  // Signed-in pages and POST results are never cached by a browser or proxy —
  // no connector form, key field or run banner can linger in a shared cache.
  res.setHeader('cache-control', 'no-store');
  // Ask search engines and AI crawlers to leave the app alone; every page is
  // private (signed-in) and nothing here should be indexed or archived.
  res.setHeader('x-robots-tag', 'noindex, nofollow, noarchive');
  // The app is designed to run inside the Arena preview iframe (cross-origin),
  // so framing by the preview host is allowed while everything else stays tight.
  res.setHeader('content-security-policy', "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; form-action 'self'; base-uri 'self'");

  if (req.method === 'GET' || req.method === 'HEAD') {
    if (serveStatic(req, res, url.pathname, { search: url.search })) return;
    // Crawlers that honour robots.txt are told there is nothing here for them.
    if (url.pathname === '/robots.txt') {
      return sendText(res, 200, 'User-agent: *\nDisallow: /\n');
    }
  }

  if (isCrossSiteMutation(req)) {
    if (url.pathname.startsWith('/api/')) return jsonError(res, 403, 'Cross-site request blocked', 'cross_site_blocked');
    return sendText(res, 403, 'Cross-site request blocked');
  }

  const matched = router.match(req.method === 'HEAD' ? 'GET' : req.method, url.pathname);
  if (matched) {
    await matched.route.handler(req, res, { params: matched.params, query: url.searchParams });
    return;
  }
  notFound(req, res);
}

const server = http.createServer((req, res) => {
  handle(req, res).catch((err) => {
    let status = 500;
    let message = 'Internal server error';
    let code = 'internal_error';
    if (err instanceof HttpError) { status = err.status; message = err.message; code = err.code || 'error'; }
    else if (err instanceof ExtractError) { status = 422; message = err.message; code = err.code || 'extract_error'; }
    else if (err instanceof FetchError) { status = 422; message = err.message; code = err.code || 'fetch_error'; }
    else console.error('[server] unhandled error:', err);
    if (res.headersSent) { try { res.end(); } catch { /* ignore */ } return; }
    if (String(req.url).startsWith('/api/')) return jsonError(res, status, message, code);
    return sendText(res, status, message);
  });
});

export function startServer({ port = config.port, host = config.host } = {}) {
  getDb();
  kickWorker();
  return new Promise((resolve) => {
    server.listen(port, host, () => {
      const addr = server.address();
      console.log(`LeadForge listening on http://${host}:${addr.port} (free unlimited plan — no payments)`);
      resolve({ server, port: addr.port });
    });
  });
}

export function stopServer() {
  stopWorker();
  return new Promise((resolve) => server.close(() => resolve()));
}

if (import.meta.url === `file://${process.argv[1]}`) {
  startServer().catch((err) => {
    console.error('Failed to start:', err);
    process.exit(1);
  });
}

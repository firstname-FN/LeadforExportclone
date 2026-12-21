// HTTP routes for the EXIM Buyer Intelligence + CRM add-on.
// Registered from server.mjs after the existing routes; nothing in the
// original LeadForge routes is modified.

import { getDb, audit } from './lib/db.mjs';
import {
  sendJson, readJson, readForm, sendText, redirect, HttpError,
} from './lib/http.mjs';
import { readBody } from './lib/http.mjs';
import { requireUser, requirePageUser } from './lib/auth.mjs';
import { listJobs } from './lib/jobs.mjs';
import * as eximViews from './exim-views.mjs';
import {
  eximStats, listEximLeads, getEximLead, updateEximLead, deleteEximLead, addEvent, eximToCsv, eximToJson,
  listCarryover, nextPrioritySegments, currentMonth,
} from './lib/exim/crm.mjs';
import { importPasted, importRows, extractFromUrlForCrm } from './lib/exim/importers.mjs';
import { createRun, processRun, getRun, listRuns, deleteRun, waitForRun } from './lib/exim/runs.mjs';
import { INDUSTRIES, REGIONS, TARGET_ROLES, KPI_BENCHMARKS, CRM_STATUSES } from './lib/exim/taxonomy.mjs';
import { buildQueries } from './lib/exim/discovery.mjs';
import * as tools from './lib/exim/tools.mjs';
import * as toolViews from './exim-tools-views.mjs';
import * as bulk from './lib/exim/bulk.mjs';
import * as bulkViews from './exim-bulk-views.mjs';
import { searchAssociations, ASSOCIATIONS, ASSOCIATION_BY_ID, associationStats } from './lib/exim/associations.mjs';
import { listEximLeads as listLeadsForTools } from './lib/exim/crm.mjs';
import { registerTradeRoutes } from './trade-routes.mjs';
import { registerConnectorRoutes } from './connector-routes.mjs';

/** Parse a multipart upload (single "file" field) and optional text fields. */
async function parseMultipart(req, limit = 5_000_000) {
  const contentType = String(req.headers['content-type'] || '');
  const boundaryMatch = contentType.match(/boundary=(?:"([^"]+)"|([^;]+))/i);
  if (!boundaryMatch) return null;
  const boundary = boundaryMatch[1] || boundaryMatch[2];
  const chunks = []; let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw new HttpError(413, 'Upload too large (max 5 MB)');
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
  const fields = {};
  let file = null;
  for (const part of parts) {
    const headerEnd = part.indexOf('\r\n\r\n');
    if (headerEnd === -1) continue;
    const headers = part.subarray(0, headerEnd).toString('utf8');
    let body = part.subarray(headerEnd + 4);
    const nameMatch = headers.match(/name="([^"]*)"/i);
    if (!nameMatch) continue;
    const filenameMatch = headers.match(/filename="([^"]*)"/i);
    if (filenameMatch) {
      let content = body.toString('utf8');
      if (content.endsWith('\r\n')) content = content.slice(0, -2);
      file = { filename: filenameMatch[1], content };
    } else {
      let val = body.toString('utf8');
      if (val.endsWith('\r\n')) val = val.slice(0, -2);
      fields[nameMatch[1]] = val;
    }
  }
  return { file, fields };
}


/** Parse the HTML run form (multi-value industries/regions + comma-free sources lines). */
function parseRunForm(raw) {
  const params = new URLSearchParams(String(raw || ''));
  const industries = params.getAll('industries').filter(Boolean);
  const regions = params.getAll('regions').filter(Boolean);
  const sourcesRaw = params.get('sources') || '';
  const sources = sourcesRaw.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).map((line) => {
    const m = line.match(/^(query|directory|url|domain|overpass|sample)\s*:\s*(.+)$/i);
    return m ? { kind: m[1].toLowerCase(), value: m[2].trim() } : { kind: 'query', value: line };
  });
  return {
    name: params.get('name') || '',
    target: Number(params.get('target')) || 500,
    industries, regions, sources,
    maxQueries: Number(params.get('maxQueries')) || 6,
    maxPages: Number(params.get('maxPages')) || 10,
    // Checkbox semantics: an unchecked box sends nothing, so explicit "enrich=0" is
    // the only way to disable; the default (no field) is also enrich-on.
    enrich: params.get('enrich') !== '0',
  };
}

export function registerEximRoutes(router, { sendPage, startRunInBackground }) {
  const withPage = (res, status, html) => sendPage(res, status, html);

  // ---------- Pages ----------

  router.get('/exim', (req, res) => {
    const user = requirePageUser(req, res);
    if (!user) return;
    const stats = eximStats(user.id);
    withPage(res, 200, eximViews.eximDashboardPage({ user, stats }));
  });

  router.get('/exim/leads', (req, res, { query }) => {
    const user = requirePageUser(req, res);
    if (!user) return;
    const filters = {
      q: query.get('q') || '', tier: query.get('tier') || '', region: query.get('region') || '',
      industry: query.get('industry') || '', status: query.get('status') || '', repeat: query.get('repeat') || '',
      sort: query.get('sort') || 'score',
      dir: query.get('dir') === 'asc' ? 'asc' : (query.get('dir') === 'desc' ? 'desc' : ''),
    };
    const { leads, total } = listEximLeads(user.id, { ...filters, limit: 300 });
    const stats = eximStats(user.id);
    withPage(res, 200, eximViews.eximLeadsPage({ user, leads, total, filters, stats, lists: tools.listLists(user.id) }));
  });

  router.get('/exim/leads/:id', (req, res, { params }) => {
    const user = requirePageUser(req, res);
    if (!user) return;
    const lead = getEximLead(user.id, Number(params.id));
    if (!lead) return withPage(res, 404, eximViews.eximLeadsPage({ user, leads: [], total: 0, filters: {}, stats: eximStats(user.id) }));
    withPage(res, 200, eximViews.eximLeadPage({ user, lead }));
  });

  router.post('/exim/leads/:id/update', async (req, res, { params }) => {
    const user = requirePageUser(req, res);
    if (!user) return;
    const form = await readForm(req);
    const patch = {};
    for (const k of ['status', 'title', 'email', 'phone', 'website', 'location', 'country', 'notes']) {
      if (form[k] !== undefined) patch[k] = form[k];
    }
    const result = updateEximLead(user.id, Number(params.id), patch);
    if (!result) throw new HttpError(404, 'Buyer not found', 'not_found');
    redirect(res, `/exim/leads/${params.id}`);
  });

  router.post('/exim/leads/:id/activity', async (req, res, { params }) => {
    const user = requirePageUser(req, res);
    if (!user) return;
    const form = await readForm(req);
    const lead = getEximLead(user.id, Number(params.id));
    if (!lead) throw new HttpError(404, 'Buyer not found', 'not_found');
    const channel = ['email', 'phone', 'whatsapp', 'linkedin', 'other'].includes(form.channel) ? form.channel : 'other';
    addEvent(user.id, lead.id, 'outreach', channel, String(form.body || '').slice(0, 300) || null);
    if (lead.status === 'new') updateEximLead(user.id, lead.id, { status: 'contacted' });
    redirect(res, `/exim/leads/${params.id}`);
  });

  router.post('/exim/run', async (req, res) => {
    const user = requirePageUser(req, res);
    if (!user) return;
    const ct = String(req.headers['content-type'] || '');
    let payload;
    if (ct.includes('application/json')) payload = await readJson(req, 1_000_000).catch(() => ({}));
    else payload = parseRunForm(await readBody(req, 500_000));
    const { runId, target, month } = createRun(user.id, payload);
    const finished = await processRun(runId);
    const summary = {
      runId, status: finished?.status, target, month,
      found: finished?.found ?? 0, admitted: finished?.admitted ?? 0, rejected: finished?.rejected ?? 0,
      shortfall: finished?.shortfall ?? 0, carried_forward: finished?.carried_forward ?? 0,
      error: finished?.error || null,
    };
    if (ct.includes('application/json')) return sendJson(res, 200, { ok: true, ...summary, run: finished });
    redirect(res, `/exim/run?result=${encodeURIComponent(JSON.stringify(summary))}`);
  });

  router.get('/exim/run', (req, res, { query }) => {
    const user = requirePageUser(req, res);
    if (!user) return;
    const month = currentMonth();
    const carryover = nextPrioritySegments(user.id, month);
    let result = null;
    const raw = query.get('result');
    if (raw) { try { result = JSON.parse(raw); } catch { result = null; } }
    withPage(res, 200, eximViews.eximRunPage({ user, carryover, result, searchProvider: process.env.EXIM_SEARCH_PROVIDER || 'ddg' }));
  });

  router.get('/exim/runs', (req, res) => {
    const user = requirePageUser(req, res);
    if (!user) return;
    const runs = listRuns(user.id);
    withPage(res, 200, eximViews.eximRunsPage({ user, runs }));
  });

  router.get('/exim/runs/:id', (req, res, { params }) => {
    const user = requirePageUser(req, res);
    if (!user) return;
    const run = getRun(user.id, Number(params.id));
    if (!run) return withPage(res, 404, eximViews.eximRunsPage({ user, runs: listRuns(user.id) }));
    withPage(res, 200, eximViews.eximRunDetailPage({ user, run }));
  });

  router.get('/exim/import', (req, res, { query }) => {
    const user = requirePageUser(req, res);
    if (!user) return;
    const db = getDb();
    const seeds = db.prepare('SELECT COUNT(*) AS n FROM exim_seeds WHERE user_id = ?').get(user.id).n;
    const pendingSeeds = db.prepare("SELECT COUNT(*) AS n FROM exim_seeds WHERE user_id = ? AND status = 'pending'").get(user.id).n;
    let result = null;
    const raw = query.get('result');
    if (raw) { try { result = JSON.parse(raw); } catch { result = null; } }
    withPage(res, 200, eximViews.eximImportPage({ user, seeds, pendingSeeds, jobs: listJobs(user.id), result }));
  });

  router.post('/exim/import', async (req, res) => {
    const user = requirePageUser(req, res);
    if (!user) return;
    const form = await readForm(req);
    const content = String(form.content || '');
    const source = String(form.source || 'paste').trim().slice(0, 80) || 'paste';
    const result = importPasted(getDb(), user.id, content, { source });
    audit(user.id, 'exim.import.web', { source, ...result });
    redirect(res, `/exim/import?result=${encodeURIComponent(JSON.stringify(result))}`);
  });

  router.post('/exim/import/upload', async (req, res) => {
    const user = requirePageUser(req, res);
    if (!user) return;
    const parsed = await parseMultipart(req);
    if (!parsed || !parsed.file) throw new HttpError(400, 'No file was uploaded', 'bad_request');
    const source = String(parsed.fields.source || parsed.file.filename || 'upload').trim().slice(0, 80);
    const result = importPasted(getDb(), user.id, parsed.file.content, { source: source.startsWith('upload:') ? source : `upload:${source}` });
    audit(user.id, 'exim.import.upload', { source, filename: parsed.file.filename, ...result });
    redirect(res, `/exim/import?result=${encodeURIComponent(JSON.stringify(result))}`);
  });

  router.post('/exim/import/leadforge', async (req, res) => {
    const user = requirePageUser(req, res);
    if (!user) return;
    const form = await readForm(req);
    const db = getDb();
    const jobId = form.job_id ? Number(form.job_id) : null;
    const rows = jobId
      ? db.prepare('SELECT * FROM leads WHERE user_id = ? AND job_id = ? ORDER BY id').all(user.id, jobId)
      : db.prepare('SELECT * FROM leads WHERE user_id = ? ORDER BY id').all(user.id);
    const rowsForImport = rows.map((row) => {
      let data = {};
      try { data = JSON.parse(row.data || '{}'); } catch { data = {}; }
      return {
        company: row.company || '', contact_name: row.name || '', title: row.title || '',
        email: row.email || '', phone: row.phone || '', website: data.website || '',
        company_domain: row.company_domain || '', location: row.location || '', country: '',
        industry: row.industry || '', linkedin: row.linkedin || '', products: '',
        source_url: row.source_url || '', socials: data.socials || {}, trade: data.custom || {},
      };
    });
    const result = importRows(db, user.id, rowsForImport, { source: jobId ? `leadforge:job#${jobId}` : 'leadforge:all' });
    audit(user.id, 'exim.import.leadforge', { jobId, ...result });
    redirect(res, `/exim/import?result=${encodeURIComponent(JSON.stringify(result))}`);
  });

  router.post('/exim/enrich', async (req, res) => {
    const user = requirePageUser(req, res);
    if (!user) return;
    // Persist the enrichment pass as a manual run so it shows in run history.
    const { runId } = createRun(user.id, { mode: 'enrich', name: `Enrichment pass — ${new Date().toISOString().slice(0, 16).replace('T', ' ')}`, sources: [] });
    const finished = await processRun(runId, { enrichLimit: 25 });
    audit(user.id, 'exim.enrich', { runId, promoted: finished?.admitted ?? 0 });
    redirect(res, `/exim/import?result=${encodeURIComponent(JSON.stringify({ enriched: finished?.admitted ?? 0, processed: finished?.found ?? 0, pending: finished?.summary?.seeds_pending ?? 0 }))}`);
  });

  router.get('/exim/sources', (req, res) => {
    const user = requirePageUser(req, res);
    if (!user) return;
    withPage(res, 200, eximViews.eximSourcesPage({ user }));
  });

  // ---------- API: runs ----------

  router.post('/api/exim/runs', async (req, res) => {
    const user = requireUser(req);
    const body = await readJson(req, 1_000_000).catch(() => ({}));
    const { runId, month, target } = createRun(user.id, body || {});
    if (body?.wait === true || body?.sync === true) {
      const run = await processRun(runId);
      return sendJson(res, 201, { ok: true, runId, status: run?.status, run });
    }
    if (startRunInBackground) startRunInBackground(runId);
    sendJson(res, 202, { ok: true, runId, month, target, status: 'pending', poll: `/api/exim/runs/${runId}` });
  });

  router.get('/api/exim/runs', (req, res) => {
    const user = requireUser(req);
    sendJson(res, 200, { runs: listRuns(user.id) });
  });

  router.get('/api/exim/runs/:id', (req, res, { params }) => {
    const user = requireUser(req);
    const run = getRun(user.id, Number(params.id));
    if (!run) return jsonNotFound(res, 'Run not found');
    sendJson(res, 200, run);
  });

  router.delete('/api/exim/runs/:id', (req, res, { params }) => {
    const user = requireUser(req);
    if (!deleteRun(user.id, Number(params.id))) return jsonNotFound(res, 'Run not found');
    sendJson(res, 200, { ok: true });
  });

  // ---------- API: leads ----------

  router.get('/api/exim/leads', (req, res, { query }) => {
    const user = requireUser(req);
    const filters = {
      q: query.get('q') || '', status: query.get('status') || '', tier: query.get('tier') || '',
      region: query.get('region') || '', industry: query.get('industry') || '', repeat: query.get('repeat') || '',
      minScore: query.get('min_score') || undefined,
      limit: query.get('limit') || 200, offset: query.get('offset') || 0, sort: query.get('sort') || 'score',
    };
    const { leads, total } = listEximLeads(user.id, filters);
    sendJson(res, 200, { total, count: leads.length, leads });
  });

  router.get('/api/exim/leads/export', (req, res, { query }) => {
    const user = requireUser(req);
    const format = (query.get('format') || 'csv').toLowerCase();
    const filters = {
      q: query.get('q') || '', status: query.get('status') || '', tier: query.get('tier') || '',
      region: query.get('region') || '', industry: query.get('industry') || '', repeat: query.get('repeat') || '',
      limit: 5000, sort: query.get('sort') || 'score',
    };
    const { leads } = listEximLeads(user.id, filters);
    if (format === 'json') {
      audit(user.id, 'exim.export.json', { count: leads.length });
      return sendText(res, 200, eximToJson(leads), 'application/json; charset=utf-8', {
        'content-disposition': `attachment; filename="leadforge-exim-buyers-${currentMonth()}.json"`,
      });
    }
    audit(user.id, 'exim.export.csv', { count: leads.length });
    return sendText(res, 200, eximToCsv(leads), 'text/csv; charset=utf-8', {
      'content-disposition': `attachment; filename="leadforge-exim-buyers-${currentMonth()}.csv"`,
    });
  });

  router.get('/api/exim/leads/:id', (req, res, { params }) => {
    const user = requireUser(req);
    const lead = getEximLead(user.id, Number(params.id));
    if (!lead) return jsonNotFound(res, 'Buyer not found');
    sendJson(res, 200, lead);
  });

  router.put('/api/exim/leads/:id', async (req, res, { params }) => {
    const user = requireUser(req);
    const body = await readJson(req, 500_000).catch(() => ({}));
    const result = updateEximLead(user.id, Number(params.id), body || {});
    if (!result) return jsonNotFound(res, 'Buyer not found');
    if (result.error) return sendJson(res, 400, { error: result.error, code: 'bad_request' });
    sendJson(res, 200, result);
  });

  router.delete('/api/exim/leads/:id', (req, res, { params }) => {
    const user = requireUser(req);
    if (!deleteEximLead(user.id, Number(params.id))) return jsonNotFound(res, 'Buyer not found');
    sendJson(res, 200, { ok: true });
  });

  router.post('/api/exim/leads', async (req, res) => {
    const user = requireUser(req);
    const body = await readJson(req, 1_000_000).catch(() => ({}));
    const db = getDb();
    const rows = Array.isArray(body?.leads) ? body.leads : Array.isArray(body) ? body : [body?.lead || body];
    const result = importRows(db, user.id, rows, { source: String(body?.source || 'manual').slice(0, 80), runId: null });
    if (!result.admitted) return sendJson(res, 422, { ok: false, error: 'No lead admitted: a row needs an email or phone (rows without a contact channel go to the enrichment queue).', ...result });
    sendJson(res, 201, { ok: true, ...result });
  });

  // ---------- API: imports & enrichment ----------

  router.post('/api/exim/import', async (req, res) => {
    const user = requireUser(req);
    const body = await readJson(req, 3_000_000).catch(() => ({}));
    const content = typeof body?.content === 'string' ? body.content : JSON.stringify(body?.rows || []);
    const result = importPasted(getDb(), user.id, content, { source: String(body?.source || 'api-import').slice(0, 80) });
    sendJson(res, 201, { ok: true, ...result });
  });

  router.post('/api/exim/import/url', async (req, res) => {
    const user = requireUser(req);
    const body = await readJson(req, 200_000).catch(() => ({}));
    const url = typeof body?.url === 'string' ? body.url.trim() : '';
    if (!url) return sendJson(res, 400, { error: 'Field "url" is required', code: 'bad_request' });
    const result = await extractFromUrlForCrm(getDb(), user.id, url, { source: 'api-import-url' });
    sendJson(res, 201, { ok: true, ...result });
  });

  router.post('/api/exim/enrich', async (req, res) => {
    const user = requireUser(req);
    const body = await readJson(req, 100_000).catch(() => ({}));
    const result = await enrichSeeds(user.id, { limit: Math.min(Number(body?.limit) || 25, 100) });
    sendJson(res, 200, { ok: true, ...result });
  });

  router.get('/api/exim/seeds', (req, res, { query }) => {
    const user = requireUser(req);
    const db = getDb();
    const status = query.get('status') || '';
    const limit = Math.min(Number(query.get('limit') || 200) || 200, 1000);
    const seeds = status
      ? db.prepare('SELECT * FROM exim_seeds WHERE user_id = ? AND status = ? ORDER BY id DESC LIMIT ?').all(user.id, status, limit)
      : db.prepare('SELECT * FROM exim_seeds WHERE user_id = ? ORDER BY id DESC LIMIT ?').all(user.id, limit);
    sendJson(res, 200, { count: seeds.length, seeds });
  });

  // ---------- API: stats & meta ----------

  router.get('/api/exim/stats', (req, res, { query }) => {
    const user = requireUser(req);
    sendJson(res, 200, eximStats(user.id, query.get('month') || currentMonth()));
  });

  router.get('/api/exim/carryover', (req, res, { query }) => {
    const user = requireUser(req);
    const month = query.get('month') || null;
    sendJson(res, 200, { month, carryover: listCarryover(user.id, month), priority: nextPrioritySegments(user.id, month || currentMonth()) });
  });

  router.get('/api/exim/meta', (req, res) => {
    sendJson(res, 200, {
      industries: INDUSTRIES,
      regions: REGIONS,
      target_roles: TARGET_ROLES,
      kpi_benchmarks: KPI_BENCHMARKS,
      statuses: CRM_STATUSES,
      search_provider: process.env.EXIM_SEARCH_PROVIDER || 'ddg',
      search_key_configured: Boolean(process.env.EXIM_SEARCH_API_KEY),
      sample_queries: buildQueries({ limit: 5 }),
    });
  });

  // =========================================================================
  // Lead export tools: email finder + verifier, saved lists, duplicate merge
  // =========================================================================

  // ---------- Pages ----------

  router.get('/exim/tools', (req, res) => {
    const user = requirePageUser(req, res);
    if (!user) return;
    withPage(res, 200, toolViews.eximToolsPage({ user, lists: tools.listLists(user.id) }));
  });

  router.post('/exim/tools/find', async (req, res) => {
    const user = requirePageUser(req, res);
    if (!user) return;
    const form = await readForm(req).catch(() => ({}));
    const fullName = String(form.fullName || '').trim();
    const domain = String(form.domain || '').trim();
    // Pull addresses already on file for this domain to infer the pattern.
    const { leads } = listLeadsForTools(user.id, { limit: 5000 });
    const domainLc = domain.toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '').replace(/^www\./, '');
    const addressesOnFile = leads
      .filter((l) => l.email && (l.email.toLowerCase().endsWith(`@${domainLc}`) || (l.company_domain || '').toLowerCase() === domainLc))
      .map((l) => ({ email: l.email }));
    // Fall back to scanning every CRM email for the domain (addresses on file may sit on other leads).
    if (!addressesOnFile.length) {
      for (const l of leads) if (l.email && l.email.toLowerCase().endsWith(`@${domainLc}`)) addressesOnFile.push({ email: l.email });
    }
    const find = tools.findEmailCandidates({ fullName, domain, addressesOnFile });
    withPage(res, 200, toolViews.eximToolsPage({ user, lists: tools.listLists(user.id), result: { find } }));
  });

  router.post('/exim/tools/verify', async (req, res) => {
    const user = requirePageUser(req, res);
    if (!user) return;
    const form = await readForm(req).catch(() => ({}));
    const email = String(form.email || '').trim();
    const verify = await tools.verifyEmail(email);
    withPage(res, 200, toolViews.eximToolsPage({ user, lists: tools.listLists(user.id), result: { verify } }));
  });

  router.post('/exim/tools/merge', async (req, res) => {
    const user = requirePageUser(req, res);
    if (!user) return;
    const form = await readForm(req).catch(() => ({}));
    const apply = String(form.apply || '') === '1';
    const merged = tools.mergeDuplicates(user.id, { apply });
    audit(user.id, apply ? 'exim.tools.merge' : 'exim.tools.merge.scan', { clusters: merged.clusters?.length ?? merged.clusters, merged: merged.merged });
    withPage(res, 200, toolViews.eximToolsPage({ user, lists: tools.listLists(user.id), merged }));
  });

  router.get('/exim/lists', (req, res) => {
    const user = requirePageUser(req, res);
    if (!user) return;
    withPage(res, 200, toolViews.eximListsPage({ user, lists: tools.listLists(user.id) }));
  });

  router.post('/exim/lists', async (req, res) => {
    const user = requirePageUser(req, res);
    if (!user) return;
    const form = await readForm(req).catch(() => ({}));
    const created = tools.createList(user.id, { name: form.name, description: form.description });
    if (created.error) return withPage(res, 400, toolViews.eximListsPage({ user, lists: tools.listLists(user.id) }));
    redirect(res, `/exim/lists/${created.id}`, 303);
  });

  router.get('/exim/lists/:id', (req, res, { params }) => {
    const user = requirePageUser(req, res);
    if (!user) return;
    const found = tools.getList(user.id, Number(params.id));
    if (!found) return withPage(res, 404, toolViews.eximListsPage({ user, lists: tools.listLists(user.id) }));
    withPage(res, 200, toolViews.eximListDetailPage({ user, list: found.list, leads: found.leads }));
  });

  router.post('/exim/lists/:id/delete', (req, res, { params }) => {
    const user = requirePageUser(req, res);
    if (!user) return;
    tools.deleteList(user.id, Number(params.id));
    redirect(res, '/exim/lists', 303);
  });

  router.post('/exim/lists/:id/remove', async (req, res, { params }) => {
    const user = requirePageUser(req, res);
    if (!user) return;
    const form = await readForm(req).catch(() => ({}));
    tools.removeLeadsFromList(user.id, Number(params.id), [Number(form.lead_id)]);
    redirect(res, `/exim/lists/${Number(params.id)}`, 303);
  });

  // Add selected buyers from the Buyers page: /exim/leads add-to-list form posts list_id + lead_ids.
  router.post('/exim/lists/add', async (req, res) => {
    const user = requirePageUser(req, res);
    if (!user) return;
    const raw = await readBody(req, 200_000).catch(() => '');
    const params = new URLSearchParams(String(raw || ''));
    let listId = Number(params.get('list_id'));
    const leadIds = params.getAll('lead_ids').map(Number).filter(Boolean);
    if (!listId && params.get('new_list_name')) {
      const created = tools.createList(user.id, { name: params.get('new_list_name') });
      if (created.id) listId = created.id;
    }
    if (listId && leadIds.length) tools.addLeadsToList(user.id, listId, leadIds);
    redirect(res, listId ? `/exim/lists/${listId}` : '/exim/lists', 303);
  });

  // =========================================================================
  // Bulk lead tools + association directories (add-on; see lib/exim/bulk.mjs)
  // =========================================================================

  // ---------- Pages ----------

  router.get('/exim/tools/bulk', (req, res, { query }) => {
    const user = requirePageUser(req, res);
    if (!user) return;
    const tab = ['verify', 'find', 'organic', 'usage'].includes(query.get('tab')) ? query.get('tab') : 'verify';
    withPage(res, 200, bulkViews.eximBulkToolsPage({ user, tab, usage: bulk.toolUsage(user.id) }));
  });

  router.post('/exim/tools/bulk/verify', async (req, res) => {
    const user = requirePageUser(req, res);
    if (!user) return;
    const form = await readForm(req).catch(() => ({}));
    const annotate = String(form.annotate || '') === '1';
    const verify = await bulk.verifyBulkSafe(String(form.emails || ''));
    if (!verify.empty && !verify.sample && annotate) {
      verify.matched = bulk.annotateVerification(user.id, verify.rows.filter((r) => r.status !== 'unknown'));
    }
    audit(user.id, 'exim.tools.bulk.verify', { count: verify.summary.total, valid: verify.summary.valid, risky: verify.summary.risky, invalid: verify.summary.invalid, sample: Boolean(verify.sample) });
    withPage(res, 200, bulkViews.eximBulkToolsPage({ user, tab: 'verify', verify, usage: bulk.toolUsage(user.id) }));
  });

  router.post('/exim/tools/bulk/find', async (req, res) => {
    const user = requirePageUser(req, res);
    if (!user) return;
    const form = await readForm(req).catch(() => ({}));
    const find = await bulk.findBulk(user.id, String(form.rows || ''), {
      defaultDomain: String(form.defaultDomain || ''),
      verify: String(form.verify || '') === '1',
      apply: String(form.apply || '') === '1',
    });
    audit(user.id, 'exim.tools.bulk.find', { rows: find.summary.rows, applied: find.summary.applied, valid: find.summary.valid });
    withPage(res, 200, bulkViews.eximBulkToolsPage({ user, tab: 'find', find, usage: bulk.toolUsage(user.id), defaults: { domain: String(form.defaultDomain || '') } }));
  });

  router.post('/exim/tools/bulk/organic', async (req, res) => {
    const user = requirePageUser(req, res);
    if (!user) return;
    const form = await readForm(req).catch(() => ({}));
    const text = String(form.text || '');
    const sourceUrl = String(form.sourceUrl || '');
    const industry = String(form.industry || '');
    const doImport = String(form.import || '') === '1';
    const organic = doImport
      ? bulk.importOrganicLeads(user.id, text, { sourceUrl, industry })
      : { ...bulk.parseOrganicLeads(text, { sourceUrl, industry }), imported: false, counts: null };
    withPage(res, 200, bulkViews.eximBulkToolsPage({ user, tab: 'organic', organic, usage: bulk.toolUsage(user.id), defaults: { industry } }));
  });

  router.post('/exim/tools/bulk/mask', async (req, res) => {
    const user = requirePageUser(req, res);
    if (!user) return;
    const form = await readForm(req).catch(() => ({}));
    const emails = bulk.parseEmailList(String(form.emails || '')).emails;
    const style = String(form.style || 'mask') === 'hint' ? 'hint' : 'mask';
    const masked = bulk.maskEmails(emails, style).join('\n');
    withPage(res, 200, bulkViews.eximBulkToolsPage({ user, tab: 'organic', usage: bulk.toolUsage(user.id), defaults: { masked } }));
  });

  router.get('/exim/directories', (req, res, { query }) => {
    const user = requirePageUser(req, res);
    if (!user) return;
    const filters = {
      q: query.get('q') || '',
      commodity: query.get('commodity') || '',
      scope: query.get('scope') || '',
      access: query.get('access') || '',
    };
    const entries = searchAssociations(filters);
    withPage(res, 200, bulkViews.eximDirectoriesPage({ user, entries, filters, stats: associationStats(), allCount: ASSOCIATIONS.length }));
  });

  router.get('/exim/directories/:id', (req, res, { params }) => {
    const user = requirePageUser(req, res);
    if (!user) return;
    const entry = ASSOCIATION_BY_ID[params.id];
    if (!entry) return withPage(res, 404, bulkViews.eximDirectoriesPage({ user, entries: ASSOCIATIONS, filters: {}, stats: associationStats(), allCount: ASSOCIATIONS.length }));
    withPage(res, 200, bulkViews.eximDirectoriesPage({ user, entries: [entry], filters: {}, stats: associationStats(), allCount: ASSOCIATIONS.length }));
  });

  router.post('/exim/directories/extract', async (req, res) => {
    const user = requirePageUser(req, res);
    if (!user) return;
    const form = await readForm(req).catch(() => ({}));
    const entryId = String(form.entry_id || '');
    const customUrl = String(form.custom_url || '');
    const maxPages = Math.min(10, Math.max(1, Number(form.max_pages) || 5));
    const result = await bulk.extractAssociationDirectory(user.id, { entryId, customUrl, maxPages });
    if (result.error && !result.entry) {
      return withPage(res, 400, bulkViews.eximDirectoriesPage({ user, entries: searchAssociations({ commodity: String(form.industry || '') }), filters: { commodity: String(form.industry || '') }, result, stats: associationStats(), allCount: ASSOCIATIONS.length }));
    }
    // Custom URL extraction: keep the catalog visible with the result banner.
    const entries = entryId ? ASSOCIATIONS : searchAssociations({ commodity: String(form.industry || '') });
    withPage(res, 200, bulkViews.eximDirectoriesPage({
      user, entries, filters: entryId ? {} : { commodity: String(form.industry || '') }, result,
      stats: associationStats(), allCount: ASSOCIATIONS.length,
    }));
  });

  // ---------- Association directory JSON API ----------

  router.get('/api/exim/directories', (req, res, { query }) => {
    requireUser(req);
    const entries = searchAssociations({
      q: query.get('q') || '', commodity: query.get('commodity') || '',
      scope: query.get('scope') || '', access: query.get('access') || '',
    });
    sendJson(res, 200, { ok: true, count: entries.length, directories: entries, stats: associationStats() });
  });

  router.post('/api/exim/directories/extract', async (req, res) => {
    const user = requireUser(req);
    const body = await readJson(req, 500_000).catch(() => ({}));
    const result = await bulk.extractAssociationDirectory(user.id, {
      entryId: String(body?.entryId || body?.id || ''),
      customUrl: String(body?.url || body?.customUrl || ''),
      maxPages: Math.min(10, Math.max(1, Number(body?.maxPages) || 5)),
    });
    if (result.error && !result.entry) return sendJson(res, 400, { ok: false, error: result.error });
    if (result.error && result.blocked) return sendJson(res, 422, { ok: false, error: result.error, blocked: true, entry: result.entry });
    sendJson(res, 200, { ok: true, ...result });
  });

  // ---------- Bulk tools JSON API ----------

  router.post('/api/exim/tools/bulk-verify', async (req, res) => {
    const user = requireUser(req);
    const body = await readJson(req, 1_000_000).catch(() => ({}));
    const input = Array.isArray(body?.emails) ? body.emails.join('\n') : String(body?.emails || body?.text || '');
    const verify = await bulk.verifyBulkSafe(input, { concurrency: Math.min(12, Math.max(1, Number(body?.concurrency) || 6)) });
    if (!verify.empty && !verify.sample && body?.annotate) {
      verify.matched = bulk.annotateVerification(user.id, verify.rows);
    }
    audit(user.id, 'exim.tools.bulk.verify', { count: verify.summary.total, valid: verify.summary.valid, sample: Boolean(verify.sample) });
    sendJson(res, 200, { ok: true, sample: Boolean(verify.sample), count: verify.rows.length, ...verify });
  });

  router.post('/api/exim/tools/bulk-find', async (req, res) => {
    const user = requireUser(req);
    const body = await readJson(req, 1_000_000).catch(() => ({}));
    const input = Array.isArray(body?.rows) ? body.rows : (body?.rows || body?.text || '');
    const out = await bulk.findBulk(user.id, input, {
      defaultDomain: String(body?.defaultDomain || body?.domain || ''),
      verify: Boolean(body?.verify),
      apply: Boolean(body?.apply),
      concurrency: Math.min(10, Math.max(1, Number(body?.concurrency) || 4)),
    });
    audit(user.id, 'exim.tools.bulk.find', { rows: out.summary.rows, applied: out.summary.applied });
    sendJson(res, 200, { ok: true, ...out });
  });

  router.post('/api/exim/tools/organic-leads', async (req, res) => {
    const user = requireUser(req);
    const body = await readJson(req, 2_000_000).catch(() => ({}));
    const text = String(body?.text || '');
    const opts = { sourceUrl: String(body?.sourceUrl || ''), industry: String(body?.industry || '') };
    const out = body?.import ? bulk.importOrganicLeads(user.id, text, opts) : { ...bulk.parseOrganicLeads(text, opts), imported: false };
    sendJson(res, 200, { ok: true, ...out });
  });

  router.post('/api/exim/tools/decode-emails', async (req, res) => {
    requireUser(req);
    const body = await readJson(req, 1_000_000).catch(() => ({}));
    const decoded = bulk.decodeObfuscatedEmails(String(body?.text || ''));
    sendJson(res, 200, { ok: true, count: decoded.emails.length, emails: decoded.emails });
  });

  router.post('/api/exim/tools/mask-emails', async (req, res) => {
    requireUser(req);
    const body = await readJson(req, 500_000).catch(() => ({}));
    const emails = Array.isArray(body?.emails) ? body.emails : bulk.parseEmailList(String(body?.emails || body?.text || '')).emails;
    const style = body?.style === 'hint' ? 'hint' : 'mask';
    sendJson(res, 200, { ok: true, count: emails.length, masked: bulk.maskEmails(emails, style) });
  });

  router.get('/api/exim/tools/usage', (req, res) => {
    const user = requireUser(req);
    sendJson(res, 200, { ok: true, usage: bulk.toolUsage(user.id) });
  });

  // ---------- JSON API ----------

  router.post('/api/exim/tools/find-email', async (req, res) => {
    const user = requireUser(req);
    const body = await readJson(req, 200_000).catch(() => ({}));
    const fullName = String(body?.fullName || body?.name || '').trim();
    const domain = String(body?.domain || body?.company || '').trim();
    const { leads } = listLeadsForTools(user.id, { limit: 5000 });
    const domainLc = domain.toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '').replace(/^www\./, '');
    const addressesOnFile = leads.filter((l) => l.email && l.email.toLowerCase().endsWith(`@${domainLc}`)).map((l) => ({ email: l.email }));
    const out = tools.findEmailCandidates({ fullName, domain, addressesOnFile });
    if (out.error) return sendJson(res, 400, { ok: false, error: out.error });
    sendJson(res, 200, { ok: true, ...out });
  });

  router.post('/api/exim/tools/verify-email', async (req, res) => {
    const user = requireUser(req);
    const body = await readJson(req, 200_000).catch(() => ({}));
    if (Array.isArray(body?.emails)) {
      const results = await tools.verifyEmailBatch(body.emails);
      return sendJson(res, 200, { ok: true, count: results.length, results });
    }
    const email = String(body?.email || '').trim();
    if (!email) return sendJson(res, 400, { ok: false, error: 'Field "email" is required (or "emails" array).' });
    const out = await tools.verifyEmail(email, body?.resolveMx ? {} : {});
    sendJson(res, 200, { ok: true, ...out });
  });

  router.post('/api/exim/tools/merge-duplicates', async (req, res) => {
    const user = requireUser(req);
    const body = await readJson(req, 200_000).catch(() => ({}));
    const out = tools.mergeDuplicates(user.id, { apply: Boolean(body?.apply) });
    audit(user.id, body?.apply ? 'exim.tools.merge' : 'exim.tools.merge.scan', { clusters: out.clusters?.length ?? out.clusters, merged: out.merged });
    sendJson(res, 200, { ok: true, ...out });
  });

  router.get('/api/exim/lists', (req, res) => {
    const user = requireUser(req);
    sendJson(res, 200, { ok: true, lists: tools.listLists(user.id) });
  });

  router.post('/api/exim/lists', async (req, res) => {
    const user = requireUser(req);
    const body = await readJson(req, 200_000).catch(() => ({}));
    const created = tools.createList(user.id, { name: body?.name, description: body?.description });
    if (created.error) return sendJson(res, 400, { ok: false, error: created.error });
    sendJson(res, 201, { ok: true, ...created });
  });

  router.get('/api/exim/lists/:id', (req, res, { params }) => {
    const user = requireUser(req);
    const found = tools.getList(user.id, Number(params.id));
    if (!found) return jsonNotFound(res, 'List not found');
    sendJson(res, 200, { ok: true, list: found.list, count: found.leads.length, leads: found.leads });
  });

  router.delete('/api/exim/lists/:id', (req, res, { params }) => {
    const user = requireUser(req);
    const ok = tools.deleteList(user.id, Number(params.id));
    if (!ok) return jsonNotFound(res, 'List not found');
    sendJson(res, 200, { ok: true });
  });

  router.post('/api/exim/lists/:id/leads', async (req, res, { params }) => {
    const user = requireUser(req);
    const body = await readJson(req, 200_000).catch(() => ({}));
    const ids = Array.isArray(body?.leadIds) ? body.leadIds : body?.leadId ? [body.leadId] : [];
    const out = tools.addLeadsToList(user.id, Number(params.id), ids);
    if (out.error) return sendJson(res, 404, { ok: false, error: out.error });
    sendJson(res, 200, { ok: true, ...out });
  });

  router.get('/api/exim/lists/:id/export', (req, res, { params, query }) => {
    const user = requireUser(req);
    const found = tools.getList(user.id, Number(params.id));
    if (!found) return jsonNotFound(res, 'List not found');
    const format = (query.get('format') || 'csv').toLowerCase();
    audit(user.id, 'exim.list.export', { listId: found.list.id, format, count: found.leads.length });
    if (format === 'json') {
      return sendText(res, 200, eximToJson(found.leads), 'application/json; charset=utf-8', {
        'content-disposition': `attachment; filename="leadforge-list-${found.list.id}.json"`,
      });
    }
    return sendText(res, 200, eximToCsv(found.leads), 'text/csv; charset=utf-8', {
      'content-disposition': `attachment; filename="leadforge-list-${found.list.id}.csv"`,
    });
  });
}

function jsonNotFound(res, message) {
  sendJson(res, 404, { error: message, code: 'not_found' });
}

export { waitForRun, processRun };

// The Trade Hub add-on is registered as part of the EXIM registration so the
// original LeadForge route table stays untouched. Callers that only need the
// EXIM routes are unaffected — the trade routes are additive /trade* paths.
export function registerEximAndTradeRoutes(router, opts) {
  registerEximRoutes(router, opts);
  registerTradeRoutes(router, { sendPage: opts.sendPage });
  registerConnectorRoutes(router, { sendPage: opts.sendPage, fetchImpl: opts.fetchImpl || null });
}

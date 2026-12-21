// HTTP routes for Custom API connectors ("bring your own API").
// Registered from the EXIM/trade route module, so the original LeadForge
// server routes stay untouched. Everything is free and unlimited.
//
// Pages:  /connectors  /connectors/new  /connectors/guide  /connectors/runs
//         /connectors/:id  /connectors/:id/edit
// API:    GET|POST /api/connectors  GET|PUT|DELETE /api/connectors/:id
//         POST /api/connectors/:id/run  POST /api/connectors/:id/test
//         GET /api/connectors/:id/runs  GET /api/connectors/runs
//
// The credential (api_key) is write-only: accepted on create/update, never
// returned by any response, view or error message.

import { audit, getDb } from './lib/db.mjs';
import { sendJson, readJson, readForm, HttpError } from './lib/http.mjs';
import { requireUser, requirePageUser } from './lib/auth.mjs';
import * as store from './lib/connectors.mjs';
import * as views from './connector-views.mjs';

function jsonError(res, status, message, code = 'error', extra = {}) {
  return sendJson(res, status, { error: message, code, ...extra });
}

function parseList(text, fallback = {}) {
  if (text === undefined || text === null) return fallback;
  const s = String(text).trim();
  if (!s) return {};
  if (s.startsWith('{')) {
    try { return JSON.parse(s); } catch { /* fall through */ }
  }
  return store.parseLines(s);
}

function formToInput(form = {}) {
  const head = form.preset ? store.presetById(form.preset) : null;
  // A preset's pre-filled header name travels with the form so the auth header
  // is set correctly unless the user typed their own.
  const authHeader = (form.auth_header && form.auth_header.trim())
    ? form.auth_header
    : (head ? head.auth_header : 'Authorization');
  return {
    name: form.name,
    base_url: form.base_url,
    method: form.method,
    path: form.path,
    auth_mode: form.auth_mode,
    auth_header: authHeader,
    api_key: form.api_key,
    clear_key: form.clear_key,
    headers: parseList(form.headers),
    query: parseList(form.query),
    body: parseList(form.body),
    records_path: form.records_path,
    field_map: parseList(form.field_map),
    pagination: {
      type: form.pagination_type,
      param: form.pagination_param,
      start: form.pagination_start,
      size_param: form.pagination_size_param,
      size: form.pagination_size,
      cursor_path: form.pagination_cursor_path,
      max_pages: form.max_pages,
    },
    platform_label: form.platform_label,
    allowed_hosts: form.allowed_hosts,
    is_active: form.is_active,
  };
}

/** Turn a stored row + form/body input back into form values (for re-render). */
function valuesFromInput(input = {}, connector = null) {
  const pagination = input.pagination || {};
  const existingPagination = connector?.pagination || {};
  return {
    name: input.name ?? connector?.name ?? '',
    base_url: input.base_url ?? connector?.base_url ?? '',
    method: String(input.method ?? connector?.method ?? 'GET').toUpperCase(),
    path: input.path ?? connector?.path ?? '',
    auth_mode: input.auth_mode ?? connector?.auth_mode ?? 'bearer',
    auth_header: input.auth_header ?? connector?.auth_header ?? 'Authorization',
    headers_text: store.linesFrom(input.headers ?? connector?.headers ?? {}),
    query_text: store.linesFrom(input.query ?? connector?.query ?? {}),
    body_text: JSON.stringify(input.body ?? connector?.body ?? {}, null, 2) === '{}' ? '' : JSON.stringify(input.body ?? connector?.body ?? {}, null, 2),
    records_path: input.records_path ?? connector?.records_path ?? '',
    field_map_text: store.linesFrom(input.field_map ?? connector?.field_map ?? {}),
    pagination_type: pagination.type ?? existingPagination.type ?? 'page',
    pagination_param: pagination.param ?? existingPagination.param ?? 'page',
    pagination_start: pagination.start ?? existingPagination.start ?? 1,
    pagination_size_param: pagination.size_param ?? existingPagination.size_param ?? '',
    pagination_size: pagination.size ?? existingPagination.size ?? 25,
    pagination_cursor_path: pagination.cursor_path ?? existingPagination.cursor_path ?? '',
    max_pages: pagination.max_pages ?? existingPagination.max_pages ?? 5,
    platform_label: input.platform_label ?? connector?.platform_label ?? '',
    allowed_hosts: input.allowed_hosts ?? connector?.allowed_hosts ?? '',
    is_active: String(input.is_active ?? (connector ? (connector.is_active ? '1' : '0') : '1')),
  };
}

export function registerConnectorRoutes(router, { sendPage, fetchImpl = null } = {}) {
  const withPage = (res, status, html) => sendPage(res, status, html);

  /** Leads imported per connector platform for this user. */
  const leadCounts = (userId) => {
    const rows = getDb().prepare(
      "SELECT platform, COUNT(*) AS n FROM leads WHERE user_id = ? AND platform LIKE 'connector:%' GROUP BY platform",
    ).all(userId);
    return Object.fromEntries(rows.map((r) => [r.platform, r.n]));
  };

  const connectorLeadCount = (userId, platform) => getDb().prepare(
    'SELECT COUNT(*) AS n FROM leads WHERE user_id = ? AND platform = ?',
  ).get(userId, platform).n;

  const runStats = (userId) => {
    const row = getDb().prepare('SELECT COUNT(*) AS runs, COALESCE(SUM(leads_imported), 0) AS leads FROM connector_runs WHERE user_id = ?').get(userId);
    return { runs: row?.runs || 0, leads: row?.leads || 0 };
  };

  // ---------- Pages ----------

  router.get('/connectors', (req, res) => {
    const user = requirePageUser(req, res);
    if (!user) return;
    const rows = store.listConnectors(user.id).map(store.publicConnector);
    const runs = store.listRuns(user.id, { limit: 5 }).map((r) => store.publicRun(r));
    const counts = leadCounts(user.id);
    const stats = runStats(user.id);
    // Show total connector leads (all platforms), not just the sum of runs.
    stats.leads = Object.values(counts).reduce((a, b) => a + b, 0);
    withPage(res, 200, views.connectorsPage({ user, connectors: rows, runs, stats, counts }));
  });

  router.get('/connectors/new', (req, res, { query }) => {
    const user = requirePageUser(req, res);
    if (!user) return;
    const preset = store.presetById(query.get('preset') || '');
    withPage(res, 200, views.connectorFormPage({ user, mode: 'new', preset, values: {}, errors: [] }));
  });

  router.get('/connectors/guide', (req, res) => {
    const user = requirePageUser(req, res);
    if (!user) return;
    withPage(res, 200, views.connectorGuidePage({ user }));
  });

  router.get('/connectors/runs', (req, res, { query }) => {
    const user = requirePageUser(req, res);
    if (!user) return;
    const connectors = store.listConnectors(user.id).map(store.publicConnector);
    const connectorParam = query.get('connector');
    const connectorId = connectorParam ? Number(connectorParam) : null;
    const runs = store.listRuns(user.id, { connectorId: connectorId || null, limit: 100 }).map((r) => store.publicRun(r));
    const runParam = query.get('run');
    const highlight = runParam ? store.getRun(user.id, runParam) : null;
    withPage(res, 200, views.connectorRunsPage({
      user, runs, connectors, connectorId: connectorId || null, highlightRun: highlight ? store.publicRun(highlight) : null,
    }));
  });

  router.get('/connectors/:id', (req, res, { params }) => {
    const user = requirePageUser(req, res);
    if (!user) return;
    const row = store.getConnector(user.id, params.id);
    if (!row) {
      return withPage(res, 404, views.connectorsPage({
        user, connectors: store.listConnectors(user.id).map(store.publicConnector), runs: [], stats: runStats(user.id), counts: leadCounts(user.id),
      }));
    }
    const connector = store.publicConnector(row);
    const runs = store.listRuns(user.id, { connectorId: row.id, limit: 25 }).map((r) => store.publicRun(r));
    withPage(res, 200, views.connectorDetailPage({
      user, connector, runs, result: null, leadCount: connectorLeadCount(user.id, connector.platform),
    }));
  });

  router.get('/connectors/:id/edit', (req, res, { params }) => {
    const user = requirePageUser(req, res);
    if (!user) return;
    const row = store.getConnector(user.id, params.id);
    if (!row) return withPage(res, 404, views.connectorsPage({
      user, connectors: store.listConnectors(user.id).map(store.publicConnector), runs: [], stats: runStats(user.id), counts: leadCounts(user.id),
    }));
    withPage(res, 200, views.connectorFormPage({
      user, mode: 'edit', connector: store.publicConnector(row), values: valuesFromInput({}, store.publicConnector(row)), errors: [],
    }));
  });

  // ---------- Page form posts ----------

  router.post('/connectors', async (req, res) => {
    const user = requirePageUser(req, res);
    if (!user) return;
    const form = await readForm(req).catch(() => ({}));
    const input = formToInput(form);
    const out = store.createConnector(user.id, input);
    if (out.error) {
      const preset = store.presetById(form.preset || '');
      return withPage(res, 400, views.connectorFormPage({
        user, mode: 'new', preset, values: valuesFromInput(input), errors: out.errors || [out.error],
      }));
    }
    res.writeHead(303, { location: `/connectors/${out.connector.id}` });
    res.end();
  });

  router.post('/connectors/:id', async (req, res, { params }) => {
    const user = requirePageUser(req, res);
    if (!user) return;
    const existing = store.getConnector(user.id, params.id);
    if (!existing) throw new HttpError(404, 'Connector not found', 'not_found');
    const form = await readForm(req).catch(() => ({}));
    const input = formToInput(form);
    const out = store.updateConnector(user.id, existing.id, input);
    if (out.error) {
      return withPage(res, 400, views.connectorFormPage({
        user, mode: 'edit', connector: store.publicConnector(existing), values: valuesFromInput(input, store.publicConnector(existing)), errors: out.errors || [out.error],
      }));
    }
    res.writeHead(303, { location: `/connectors/${existing.id}` });
    res.end();
  });

  router.post('/connectors/:id/run', async (req, res, { params }) => {
    const user = requirePageUser(req, res);
    if (!user) return;
    const existing = store.getConnector(user.id, params.id);
    if (!existing) throw new HttpError(404, 'Connector not found', 'not_found');
    const form = await readForm(req).catch(() => ({}));
    const maxPages = form.max_pages ? Number(form.max_pages) : null;
    const out = await store.executeConnectorRun(user.id, existing.id, {
      fetchImpl, maxPages: Number.isFinite(maxPages) && maxPages > 0 ? maxPages : null,
    });
    // Render the detail page inline with the run result banner (works with no JS).
    const connector = store.publicConnector(store.getConnector(user.id, existing.id));
    const runs = store.listRuns(user.id, { connectorId: existing.id, limit: 25 }).map((r) => store.publicRun(r));
    const result = out.run ? { ...out.run, platform: connector.platform } : null;
    withPage(res, 200, views.connectorDetailPage({
      user, connector, runs, result, leadCount: connectorLeadCount(user.id, connector.platform),
    }));
  });

  router.post('/connectors/:id/delete', async (req, res, { params }) => {
    const user = requirePageUser(req, res);
    if (!user) return;
    store.deleteConnector(user.id, params.id);
    res.writeHead(303, { location: '/connectors' });
    res.end();
  });

  // ---------- JSON API ----------

  const apiConnector = (req, res) => {
    const user = requireUser(req);
    return user;
  };

  router.get('/api/connectors', (req, res) => {
    const user = apiConnector(req, res);
    const rows = store.listConnectors(user.id).map(store.publicConnector);
    sendJson(res, 200, {
      ok: true, count: rows.length, connectors: rows,
      presets: store.CONNECTOR_PRESETS.map((p) => ({ id: p.id, name: p.name, notes: p.notes, base_url: p.base_url, method: p.method, path: p.path, records_path: p.records_path })),
      plan: { paymentRequired: false, limits: { connectorRuns: null, storedLeads: null, pagesPerRun: null } },
    });
  });

  router.post('/api/connectors', async (req, res) => {
    const user = apiConnector(req, res);
    const body = await readJson(req, 2_000_000).catch(() => null);
    if (!body || typeof body !== 'object') return jsonError(res, 400, 'Send a JSON object describing the connector.', 'bad_request');
    const out = store.createConnector(user.id, body);
    if (out.error) return jsonError(res, 400, out.error, 'validation_failed', { errors: out.errors || [out.error] });
    sendJson(res, 201, { ok: true, connector: store.publicConnector(out.connector) });
  });

  router.get('/api/connectors/runs', (req, res, { query }) => {
    const user = apiConnector(req, res);
    const connectorId = query.get('connector') ? Number(query.get('connector')) : null;
    const rows = store.listRuns(user.id, { connectorId: connectorId || null, limit: 100 }).map((r) => store.publicRun(r));
    sendJson(res, 200, { ok: true, count: rows.length, runs: rows });
  });

  router.get('/api/connectors/:id', (req, res, { params }) => {
    const user = apiConnector(req, res);
    const row = store.getConnector(user.id, params.id);
    if (!row) return jsonError(res, 404, 'Connector not found', 'not_found');
    sendJson(res, 200, { ok: true, connector: store.publicConnector(row), runs: store.listRuns(user.id, { connectorId: row.id, limit: 10 }).map((r) => store.publicRun(r)) });
  });

  router.put('/api/connectors/:id', async (req, res, { params }) => {
    const user = apiConnector(req, res);
    const existing = store.getConnector(user.id, params.id);
    if (!existing) return jsonError(res, 404, 'Connector not found', 'not_found');
    const body = await readJson(req, 2_000_000).catch(() => null);
    if (!body || typeof body !== 'object') return jsonError(res, 400, 'Send a JSON object with the fields to update.', 'bad_request');
    const out = store.updateConnector(user.id, existing.id, body);
    if (out.error) return jsonError(res, 400, out.error, 'validation_failed', { errors: out.errors || [out.error] });
    sendJson(res, 200, { ok: true, connector: store.publicConnector(out.connector) });
  });

  router.delete('/api/connectors/:id', (req, res, { params }) => {
    const user = apiConnector(req, res);
    const ok = store.deleteConnector(user.id, params.id);
    if (!ok) return jsonError(res, 404, 'Connector not found', 'not_found');
    sendJson(res, 200, { ok: true });
  });

  router.get('/api/connectors/:id/runs', (req, res, { params }) => {
    const user = apiConnector(req, res);
    const row = store.getConnector(user.id, params.id);
    if (!row) return jsonError(res, 404, 'Connector not found', 'not_found');
    const rows = store.listRuns(user.id, { connectorId: row.id, limit: 100 }).map((r) => store.publicRun(r));
    sendJson(res, 200, { ok: true, count: rows.length, runs: rows });
  });

  router.post('/api/connectors/:id/run', async (req, res, { params }) => {
    const user = apiConnector(req, res);
    const existing = store.getConnector(user.id, params.id);
    if (!existing) return jsonError(res, 404, 'Connector not found', 'not_found');
    const body = await readJson(req, 100_000).catch(() => ({}));
    const maxPages = body?.max_pages ?? body?.maxPages ?? body?.pages ?? null;
    const out = await store.executeConnectorRun(user.id, existing.id, {
      fetchImpl,
      maxPages: maxPages !== null && Number.isFinite(Number(maxPages)) ? Math.max(1, Number(maxPages)) : null,
    });
    const status = out.status === 'failed' ? 422 : 200;
    audit(user.id, 'connector.run.api', { connector_id: existing.id, run_id: out.run?.id, status: out.status, imported: out.imported });
    sendJson(res, status, {
      ok: out.status !== 'failed', status: out.status, run: out.run, error: out.error || null,
      pages: out.pages, records_seen: out.recordsSeen, imported: out.imported, duplicates: out.duplicates,
      dropped: out.dropped, dropped_reasons: out.droppedReasons, sample: out.sample,
    });
  });

  router.post('/api/connectors/:id/test', async (req, res, { params }) => {
    const user = apiConnector(req, res);
    const existing = store.getConnector(user.id, params.id);
    if (!existing) return jsonError(res, 404, 'Connector not found', 'not_found');
    const body = await readJson(req, 100_000).catch(() => ({}));
    const pages = body?.max_pages ?? body?.maxPages ?? 1;
    const out = await store.executeConnectorRun(user.id, existing.id, {
      fetchImpl, store: false, dryRun: true, maxPages: Math.max(1, Math.min(Number(pages) || 1, 5)),
    });
    sendJson(res, 200, {
      ok: !out.error, status: out.status || 'completed', error: out.error || null,
      pages: out.pages, records_seen: out.recordsSeen, would_import: out.leads?.length ?? 0,
      dropped: out.dropped, dropped_reasons: out.droppedReasons,
      preview: (out.leads || []).slice(0, 5).map((l) => ({ name: l.name, title: l.title, company: l.company, email: l.email, phone: l.phone, linkedin: l.linkedin })),
    });
  });
}

// HTTP routes for Connections ("bring your own lead source").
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

/** Accept "key: value" lines, or JSON. Returns {} when empty. */
function parseList(text, fallback = {}) {
  if (text === undefined || text === null) return fallback;
  const s = String(text).trim();
  if (!s) return {};
  if (s.startsWith('{')) {
    try { return JSON.parse(s); } catch { /* fall through */ }
  }
  return store.parseLines(s);
}

/** The full technical form (advanced options, custom providers, API callers). */
function fullToInput(form = {}) {
  const head = form.preset ? store.presetById(form.preset) : null;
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

/**
 * The simple form /add: pick a provider, paste the key, optionally say what
 * to look for and how many pages. Everything technical comes from the preset.
 * When the "Advanced options" details is opened, its fields overlay the preset.
 */
function simpleToInput(form = {}) {
  const providerId = String(form.provider || '').trim();
  // Sample connections arrive as a custom-shaped form with all fields filled in.
  if (String(form.sample_base || '').startsWith('demo://')) {
    return {
      ...fullToInput({
        ...form,
        base_url: form.sample_base,
        auth_mode: form.auth_mode || 'none',
        method: form.method || 'GET',
        path: form.path || '',
        pagination_type: form.pagination_type || 'none',
        is_active: form.is_active || '1',
      }),
      name: form.name || 'Sample connection',
      base_url: form.sample_base,
    };
  }
  const fromPreset = store.inputFromPreset(providerId, {
    api_key: form.api_key, value: form.value, name: form.name, pages: form.pages,
  });
  if (fromPreset.error) return { errors: [fromPreset.error] };
  const input = fromPreset.input;
  // Overlay any advanced field the user actually filled in.
  const adv = Boolean(form.advanced);
  if (adv) {
    if (form.base_url && form.base_url.trim()) input.base_url = form.base_url.trim();
    if (form.method) input.method = String(form.method).toUpperCase();
    if (form.path !== undefined) input.path = String(form.path).trim();
    if (form.auth_mode) input.auth_mode = form.auth_mode;
    if (form.auth_header && form.auth_header.trim()) input.auth_header = form.auth_header.trim();
    if (form.records_path !== undefined) input.records_path = String(form.records_path).trim();
    if (form.platform_label && form.platform_label.trim()) input.platform_label = form.platform_label.trim();
    if (form.headers && String(form.headers).trim()) Object.assign(input.headers = {}, parseList(form.headers));
    if (form.query && String(form.query).trim()) input.query = { ...input.query, ...parseList(form.query) };
    if (form.body && String(form.body).trim()) input.body = parseList(form.body);
    if (form.field_map && String(form.field_map).trim()) input.field_map = parseList(form.field_map);
    if (form.allowed_hosts !== undefined) input.allowed_hosts = form.allowed_hosts;
    if (form.is_active !== undefined) input.is_active = form.is_active;
    if (form.pagination_type) {
      input.pagination = {
        ...(input.pagination || {}),
        type: form.pagination_type,
        param: form.pagination_param || input.pagination?.param,
        start: form.pagination_start,
        size_param: form.pagination_size_param ?? input.pagination?.size_param,
        size: form.pagination_size ?? input.pagination?.size,
        cursor_path: form.pagination_cursor_path ?? input.pagination?.cursor_path,
        max_pages: form.max_pages !== undefined && form.max_pages !== '' ? form.max_pages : input.pagination?.max_pages,
      };
    }
  }
  return input;
}

/** Simple edit form: a preset-based connection, name / key / pages. */
function simpleEditToInput(form = {}, connector = null) {
  const preset = store.CONNECTOR_PRESETS.find((p) => p.base_url && p.base_url === connector?.base_url) || null;
  const fromPreset = store.inputFromPreset(preset ? preset.id : 'custom', {
    api_key: form.api_key, value: form.value, name: form.name || connector?.name, pages: form.pages,
  });
  if (fromPreset.error) return { errors: [fromPreset.error] };
  return {
    ...fromPreset.input,
    // Keep whatever the user configured before unless the simple form set it.
    api_key: form.api_key || '',
    clear_key: form.clear_key,
    headers: connector?.headers || {},
    body: (connector?.body && Object.keys(connector.body).length) ? connector.body : fromPreset.input.body,
    records_path: connector?.records_path ?? fromPreset.input.records_path,
    allowed_hosts: connector?.allowed_hosts || '',
    is_active: form.is_active,
  };
}

/** Turn a stored row + submitted values back into simple-form values. */
function simpleValuesFrom(form = {}, connector = null) {
  return {
    provider: form.provider || (connector ? (store.CONNECTOR_PRESETS.find((p) => p.base_url && p.base_url === connector.base_url)?.id || 'custom') : ''),
    name: form.name ?? connector?.name ?? '',
    value: form.value ?? '',
    pages: form.pages ?? connector?.pagination?.max_pages ?? 5,
    base_url: form.base_url ?? connector?.base_url ?? '',
    method: form.method ?? connector?.method ?? 'GET',
    path: form.path ?? connector?.path ?? '',
    auth_mode: form.auth_mode ?? connector?.auth_mode ?? 'bearer',
    auth_header: form.auth_header ?? connector?.auth_header ?? 'Authorization',
    headers_text: form.headers ?? '',
    query_text: form.query ?? '',
    body_text: form.body ?? '',
    records_path: form.records_path ?? connector?.records_path ?? '',
    field_map_text: form.field_map ?? '',
    platform_label: form.platform_label ?? connector?.platform_label ?? '',
    pagination_type: form.pagination_type ?? connector?.pagination?.type ?? 'page',
    pagination_param: form.pagination_param ?? connector?.pagination?.param ?? 'page',
    pagination_start: form.pagination_start ?? connector?.pagination?.start ?? 1,
    pagination_size_param: form.pagination_size_param ?? connector?.pagination?.size_param ?? '',
    pagination_size: form.pagination_size ?? connector?.pagination?.size ?? 25,
    pagination_cursor_path: form.pagination_cursor_path ?? connector?.pagination?.cursor_path ?? '',
    max_pages: form.max_pages ?? connector?.pagination?.max_pages ?? 5,
    is_active: form.is_active,
  };
}

export function registerConnectorRoutes(router, { sendPage, fetchImpl = null } = {}) {
  const withPage = (res, status, html) => sendPage(res, status, html);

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

  const latestRunsByConnector = (userId) => {
    const out = {};
    for (const id of store.listConnectors(userId).map((c) => c.id)) {
      const last = store.listRuns(userId, { connectorId: id, limit: 1 })[0];
      if (last) out[id] = store.publicRun(last);
    }
    return out;
  };

  const renderConnectorsPage = (res, user, status = 200) => {
    const rows = store.listConnectors(user.id).map(store.publicConnector);
    const counts = leadCounts(user.id);
    const stats = runStats(user.id);
    stats.leads = Object.values(counts).reduce((a, b) => a + b, 0);
    withPage(res, status, views.connectorsPage({
      user, connectors: rows, counts, stats, latestByConnector: latestRunsByConnector(user.id),
    }));
  };

  const sampleByBase = (base) => views.SAMPLE_CONNECTIONS.find((s) => s.base_url === base) || null;

  // ---------- Pages ----------

  router.get('/connectors', (req, res) => {
    const user = requirePageUser(req, res);
    if (!user) return;
    renderConnectorsPage(res, user);
  });

  router.get('/connectors/new', (req, res, { query }) => {
    const user = requirePageUser(req, res);
    if (!user) return;
    const sample = sampleByBase(query.get('sample') || '');
    const provider = sample ? 'custom' : (query.get('provider') || query.get('preset') || '');
    withPage(res, 200, views.connectorNewPage({
      user, providers: store.presetSummary(), values: provider ? { provider } : {}, errors: [], sample, customOpen: Boolean(sample),
    }));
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
    if (!row) return renderConnectorsPage(res, user, 404);
    const connector = store.publicConnector(row);
    const runs = store.listRuns(user.id, { connectorId: row.id, limit: 25 }).map((r) => store.publicRun(r));
    withPage(res, 200, views.connectorDetailPage({
      user, connector, runs, result: null, leadCount: connectorLeadCount(user.id, connector.platform),
    }));
  });

  router.get('/connectors/:id/edit', (req, res, { params, query }) => {
    const user = requirePageUser(req, res);
    if (!user) return;
    const row = store.getConnector(user.id, params.id);
    if (!row) return renderConnectorsPage(res, user, 404);
    const connector = store.publicConnector(row);
    withPage(res, 200, views.connectorEditPage({
      user, connector, values: { is_active: connector.is_active ? '1' : '0' }, errors: [], advanced: query.get('advanced') === '1',
    }));
  });

  // ---------- Page form posts ----------

  router.post('/connectors', async (req, res) => {
    const user = requirePageUser(req, res);
    if (!user) return;
    const form = await readForm(req).catch(() => ({}));
    // The simple form posts `provider` (a preset id or "custom"). The full
    // technical form (old links, scripts, API POSTs) has no `provider`.
    const isSample = String(form.sample_base || '').startsWith('demo://');
    const explicitAdvanced = form.advanced === '1' || String(form.go || '') === 'advanced';
    const isSimple = isSample || (Boolean(form.provider) && !explicitAdvanced);
    const input = isSimple ? simpleToInput(form) : fullToInput({ ...form, preset: form.preset || form.provider });
    const out = store.createConnector(user.id, input);
    if (out.error) {
      const values = simpleValuesFrom(form);
      return withPage(res, 400, views.connectorNewPage({
        user, providers: store.presetSummary(), values, errors: out.errors || [out.error],
        sample: sampleByBase(form.sample_base || ''), customOpen: Boolean(form.advanced || values.provider === 'custom'),
      }));
    }
    const connector = store.publicConnector(out.connector);

    // One press = connect AND fetch the first batch ("plug and play").
    if (String(form.go || '') === 'run' && connector.is_active) {
      const maxPages = Number(form.max_pages || form.pages) || null;
      const ran = await store.executeConnectorRun(user.id, out.connector.id, {
        fetchImpl, maxPages: Number.isFinite(maxPages) && maxPages > 0 ? maxPages : null,
      });
      const runs = store.listRuns(user.id, { connectorId: out.connector.id, limit: 25 }).map((r) => store.publicRun(r));
      return withPage(res, 200, views.connectorDetailPage({
        user, connector: store.publicConnector(store.getConnector(user.id, out.connector.id)), runs,
        result: ran.run ? { ...ran.run, platform: connector.platform } : null,
        leadCount: connectorLeadCount(user.id, connector.platform),
      }));
    }
    res.writeHead(303, { location: `/connectors/${out.connector.id}` });
    res.end();
  });

  router.post('/connectors/:id', async (req, res, { params }) => {
    const user = requirePageUser(req, res);
    if (!user) return;
    const existing = store.getConnector(user.id, params.id);
    if (!existing) throw new HttpError(404, 'Connection not found', 'not_found');
    const form = await readForm(req).catch(() => ({}));
    const connector = store.publicConnector(existing);
    const preset = store.CONNECTOR_PRESETS.find((p) => p.base_url && p.base_url === existing.base_url) || null;
    const advanced = form.advanced === '1' || !preset || preset.id === 'custom';
    const input = advanced
      ? (form.simple === '1'
        ? simpleEditToInput(form, connector)
        : fullToInput(form))
      : simpleEditToInput(form, connector);
    const out = store.updateConnector(user.id, existing.id, input);
    if (out.error) {
      const values = simpleValuesFrom(form, connector);
      return withPage(res, 400, views.connectorEditPage({
        user, connector, values, errors: out.errors || [out.error], advanced,
      }));
    }
    res.writeHead(303, { location: `/connectors/${existing.id}` });
    res.end();
  });

  // "Get leads now" / "Get more leads": run synchronously and show the result.
  router.post('/connectors/:id/run', async (req, res, { params }) => {
    const user = requirePageUser(req, res);
    if (!user) return;
    const existing = store.getConnector(user.id, params.id);
    if (!existing) throw new HttpError(404, 'Connection not found', 'not_found');
    const form = await readForm(req).catch(() => ({}));
    const maxPages = form.pages || form.max_pages ? Number(form.pages || form.max_pages) : null;
    const out = await store.executeConnectorRun(user.id, existing.id, {
      fetchImpl, maxPages: Number.isFinite(maxPages) && maxPages > 0 ? maxPages : null,
    });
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

  router.get('/api/connectors', (req, res) => {
    const user = requireUser(req);
    const rows = store.listConnectors(user.id).map(store.publicConnector);
    sendJson(res, 200, {
      ok: true, count: rows.length, connectors: rows,
      presets: store.presetSummary(),
      plan: { paymentRequired: false, limits: { connectorRuns: null, storedLeads: null, pagesPerRun: null } },
    });
  });

  router.post('/api/connectors', async (req, res) => {
    const user = requireUser(req);
    const body = await readJson(req, 2_000_000).catch(() => null);
    if (!body || typeof body !== 'object') return jsonError(res, 400, 'Send a JSON object describing the connection.', 'bad_request');
    // Friendly API shape: { provider: 'apollo', api_key: '…', value: '…' } —
    // or the full technical shape (base_url, path, …) for custom endpoints.
    const useSimple = body.provider && !body.base_url;
    const input = useSimple
      ? store.inputFromPreset(body.provider, { api_key: body.api_key, value: body.value, name: body.name, pages: body.pages ?? body.max_pages })
      : body;
    if (input.error) return jsonError(res, 400, input.error, 'validation_failed', { errors: [input.error] });
    const out = store.createConnector(user.id, input.input || input);
    if (out.error) return jsonError(res, 400, out.error, 'validation_failed', { errors: out.errors || [out.error] });
    const connector = store.publicConnector(out.connector);
    if (body.run === true && connector.is_active) {
      const ran = await store.executeConnectorRun(user.id, out.connector.id, {
        fetchImpl, maxPages: body.pages ?? body.max_pages ?? null,
      });
      return sendJson(res, 201, {
        ok: true, connector: store.publicConnector(store.getConnector(user.id, out.connector.id)),
        ran: true, status: ran.status, imported: ran.imported, duplicates: ran.duplicates,
        dropped: ran.dropped, error: ran.error || null, run: ran.run,
      });
    }
    sendJson(res, 201, { ok: true, connector });
  });

  router.get('/api/connectors/runs', (req, res, { query }) => {
    const user = requireUser(req);
    const connectorId = query.get('connector') ? Number(query.get('connector')) : null;
    const rows = store.listRuns(user.id, { connectorId: connectorId || null, limit: 100 }).map((r) => store.publicRun(r));
    sendJson(res, 200, { ok: true, count: rows.length, runs: rows });
  });

  router.get('/api/connectors/:id', (req, res, { params }) => {
    const user = requireUser(req);
    const row = store.getConnector(user.id, params.id);
    if (!row) return jsonError(res, 404, 'Connection not found', 'not_found');
    sendJson(res, 200, { ok: true, connector: store.publicConnector(row), runs: store.listRuns(user.id, { connectorId: row.id, limit: 10 }).map((r) => store.publicRun(r)) });
  });

  router.put('/api/connectors/:id', async (req, res, { params }) => {
    const user = requireUser(req);
    const existing = store.getConnector(user.id, params.id);
    if (!existing) return jsonError(res, 404, 'Connection not found', 'not_found');
    const body = await readJson(req, 2_000_000).catch(() => null);
    if (!body || typeof body !== 'object') return jsonError(res, 400, 'Send a JSON object with the fields to update.', 'bad_request');
    const out = store.updateConnector(user.id, existing.id, body);
    if (out.error) return jsonError(res, 400, out.error, 'validation_failed', { errors: out.errors || [out.error] });
    sendJson(res, 200, { ok: true, connector: store.publicConnector(out.connector) });
  });

  router.delete('/api/connectors/:id', (req, res, { params }) => {
    const user = requireUser(req);
    const ok = store.deleteConnector(user.id, params.id);
    if (!ok) return jsonError(res, 404, 'Connection not found', 'not_found');
    sendJson(res, 200, { ok: true });
  });

  router.get('/api/connectors/:id/runs', (req, res, { params }) => {
    const user = requireUser(req);
    const row = store.getConnector(user.id, params.id);
    if (!row) return jsonError(res, 404, 'Connection not found', 'not_found');
    const rows = store.listRuns(user.id, { connectorId: row.id, limit: 100 }).map((r) => store.publicRun(r));
    sendJson(res, 200, { ok: true, count: rows.length, runs: rows });
  });

  router.post('/api/connectors/:id/run', async (req, res, { params }) => {
    const user = requireUser(req);
    const existing = store.getConnector(user.id, params.id);
    if (!existing) return jsonError(res, 404, 'Connection not found', 'not_found');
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
    const user = requireUser(req);
    const existing = store.getConnector(user.id, params.id);
    if (!existing) return jsonError(res, 404, 'Connection not found', 'not_found');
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

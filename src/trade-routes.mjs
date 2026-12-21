// HTTP routes for the Trade Hub add-on (official trade directories + UN
// Comtrade snapshot lookups). Registered from the EXIM route module, so the
// original LeadForge server routes stay untouched.
//
// Everything is free: no API key, no payment, no login to any third party.

import { audit } from './lib/db.mjs';
import { sendJson, readJson, readForm, sendText, redirect } from './lib/http.mjs';
import { requireUser, requirePageUser } from './lib/auth.mjs';
import {
  CATALOG_SECTIONS, CATALOG_VERIFIED, INDIA_FTAS, COMTRADE_REPORTERS,
  catalogStats, searchCatalog, sectionById, comtradeReporterName,
} from './lib/trade/catalog.mjs';
import { fetchComtrade, rowsToCsv, summariseRows, sampleRows } from './lib/trade/comtrade.mjs';
import * as store from './lib/trade/store.mjs';
import * as views from './trade-views.mjs';

const SECTION_RENDERER = {
  stats: views.tradeStatsPage,
  fta: views.tradeFtaPage,
  missions: views.tradeMissionsPage,
  directories: views.tradeDirectoriesPage,
  events: views.tradeEventsPage,
};

function jsonNotFound(res, message) {
  sendJson(res, 404, { error: message, code: 'not_found' });
}

/** Title for a saved lookup from its params. */
function lookupTitle(params = {}) {
  const reporter = comtradeReporterName(params.reporter || '699');
  const flow = String(params.flow || 'X').toUpperCase() === 'M' ? 'imports' : 'exports';
  const period = params.period || '';
  const hs = params.hs ? ` · HS ${params.hs}` : '';
  return `${reporter} ${flow} ${period}${hs}`.trim();
}

/** Run the public Comtrade preview and shape the result for the view. */
async function runLookup(params, { fetchImpl = null } = {}) {
  const reporter = String(params.reporter || '699').replace(/\D/g, '') || '699';
  const flow = String(params.flow || 'X').toUpperCase() === 'M' ? 'M' : 'X';
  const period = /^\d{4}$/.test(String(params.period || '')) ? String(params.period) : String(new Date().getUTCFullYear() - 1);
  const hs = String(params.hs || '').trim();
  const out = await fetchComtrade({ reporter, flow, period, hs, limit: 500, fetchImpl });
  const result = {
    ok: out.ok,
    rows: out.rows || [],
    error: out.error || null,
    url: out.url,
    sample: false,
    params: { reporter, flow, period, hs },
  };
  // Offline fallback: a bundled, clearly-labelled sample keeps the lookup
  // flow demonstrable in a sandbox without outbound internet. Never saved as
  // a real lookup and always labelled "sample data".
  if (!out.ok && out.offline) {
    const sample = sampleRows();
    if (sample.length) {
      result.rows = sample.filter((r) => (!hs || String(r.hs).startsWith(String(hs).replace(/\D/g, '').slice(0, 2))) && r.flow === (flow === 'M' ? 'Imports' : 'Exports'));
      result.sample = true;
      result.error = null;
      result.ok = result.rows.length > 0;
      if (!result.rows.length) result.error = out.error;
    }
  }
  if (result.ok) result.summary = summariseRows(result.rows);
  return result;
}

export function registerTradeRoutes(router, { sendPage, fetchImpl = null } = {}) {
  const withPage = (res, status, html) => sendPage(res, status, html);

  /** Context shared by every section page. */
  const pageCtx = (user, query) => {
    const savedIds = store.savedEntryIds(user.id);
    const stats = catalogStats();
    return { user, savedIds, stats, query };
  };

  const renderSection = (res, user, { sectionId, q = '', extra = {} }) => {
    const section = sectionById(sectionId);
    const renderer = SECTION_RENDERER[sectionId];
    const ctx = pageCtx(user);
    const entries = searchCatalog(q, null).filter((en) => !sectionId || en.section === sectionId);
    const html = renderer({
      user, entries, q, savedIds: ctx.savedIds, stats: ctx.stats,
      ...extra,
    });
    withPage(res, 200, html);
  };

  // ---------- Pages ----------

  router.get('/trade', (req, res, { query }) => {
    const user = requirePageUser(req, res);
    if (!user) return;
    const q = (query.get('q') || '').trim();
    renderSection(res, user, { sectionId: 'stats', q });
  });

  router.get('/trade/fta', (req, res, { query }) => {
    const user = requirePageUser(req, res);
    if (!user) return;
    renderSection(res, user, { sectionId: 'fta', q: (query.get('q') || '').trim() });
  });

  for (const [path, sectionId] of [['/trade/missions', 'missions'], ['/trade/directories', 'directories'], ['/trade/events', 'events']]) {
    router.get(path, (req, res, { query }) => {
      const user = requirePageUser(req, res);
      if (!user) return;
      renderSection(res, user, { sectionId, q: (query.get('q') || '').trim() });
    });
  }

  router.get('/trade/my', (req, res) => {
    const user = requirePageUser(req, res);
    if (!user) return;
    withPage(res, 200, views.tradeMyPage({
      user,
      saved: store.listSavedSources(user.id),
      lookups: store.listLookups(user.id),
      lookupsEnabled: true,
    }));
  });

  router.get('/trade/lookups/:id', (req, res, { params }) => {
    const user = requirePageUser(req, res);
    if (!user) return;
    const lookup = store.getLookup(user.id, params.id);
    if (!lookup) {
      return withPage(res, 404, views.tradeMyPage({ user, saved: store.listSavedSources(user.id), lookups: store.listLookups(user.id) }));
    }
    withPage(res, 200, views.tradeLookupPage({ user, lookup }));
  });

  // ---------- Country snapshot (form post) ----------

  router.post('/trade/lookup', async (req, res) => {
    const user = requirePageUser(req, res);
    if (!user) return;
    const form = await readForm(req).catch(() => ({}));
    const result = await runLookup({
      reporter: form.reporter, flow: form.flow, period: form.period, hs: form.hs,
    }, { fetchImpl });
    audit(user.id, 'trade.lookup', { reporter: result.params.reporter, flow: result.params.flow, period: result.params.period, hs: result.params.hs, rows: result.rows.length, ok: result.ok });

    if (String(form.save || '') === '1' && result.ok && result.rows.length && !result.sample) {
      const saved = store.saveLookup(user.id, {
        title: lookupTitle(result.params), params: result.params, rows: result.rows,
      });
      return redirect(res, `/trade/lookups/${saved.id}`, 303);
    }

    // Re-render the statistics page with the result inline.
    const ctx = pageCtx(user);
    const entries = searchCatalog('', 'stats');
    withPage(res, 200, views.tradeStatsPage({
      user, entries, q: '', savedIds: ctx.savedIds, stats: ctx.stats, result,
    }));
  });

  // ---------- Saved sources (form posts) ----------

  router.post('/trade/saved/add', async (req, res) => {
    const user = requirePageUser(req, res);
    if (!user) return;
    const form = await readForm(req).catch(() => ({}));
    store.saveSource(user.id, String(form.entry_id || ''), String(form.note || ''));
    const section = String(form.return || 'stats');
    const path = { stats: '/trade', fta: '/trade/fta', missions: '/trade/missions', directories: '/trade/directories', events: '/trade/events' }[section] || '/trade';
    redirect(res, `${path}?open=${encodeURIComponent(String(form.entry_id || ''))}#src-${encodeURIComponent(String(form.entry_id || ''))}`, 303);
  });

  router.post('/trade/saved/remove', async (req, res) => {
    const user = requirePageUser(req, res);
    if (!user) return;
    const form = await readForm(req).catch(() => ({}));
    store.unsaveSource(user.id, String(form.entry_id || ''));
    redirect(res, '/trade/my', 303);
  });

  router.post('/trade/lookups/:id/delete', (req, res, { params }) => {
    const user = requirePageUser(req, res);
    if (!user) return;
    store.deleteLookup(user.id, params.id);
    redirect(res, '/trade/my', 303);
  });

  // ---------- JSON API ----------

  router.get('/api/trade/catalog', (req, res, { query }) => {
    const user = requireUser(req);
    const q = query.get('q') || '';
    const section = query.get('section') || '';
    if (section && !sectionById(section)) return sendJson(res, 400, { ok: false, error: `Unknown section "${section}".` });
    const entries = searchCatalog(q, section || null);
    sendJson(res, 200, {
      ok: true, verified: CATALOG_VERIFIED, count: entries.length,
      sections: CATALOG_SECTIONS.map((s) => ({ id: s.id, label: s.label, count: s.entries.length })),
      entries,
    });
  });

  router.get('/api/trade/fta', (req, res) => {
    requireUser(req);
    sendJson(res, 200, { ok: true, verified: CATALOG_VERIFIED, india_agreements: INDIA_FTAS });
  });

  router.get('/api/trade/comtrade/reporters', (req, res) => {
    requireUser(req);
    sendJson(res, 200, { ok: true, count: COMTRADE_REPORTERS.length, reporters: COMTRADE_REPORTERS });
  });

  router.post('/api/trade/comtrade/preview', async (req, res) => {
    const user = requireUser(req);
    const body = await readJson(req, 100_000).catch(() => ({}));
    const result = await runLookup({
      reporter: body?.reporter ?? body?.reporterCode, flow: body?.flow ?? body?.flowCode,
      period: body?.period, hs: body?.hs ?? body?.cmdCode,
    }, { fetchImpl });
    audit(user.id, 'trade.lookup.api', { reporter: result.params.reporter, flow: result.params.flow, period: result.params.period, rows: result.rows.length, ok: result.ok });
    if (!result.ok) return sendJson(res, 502, { ok: false, error: result.error, params: result.params, url: result.url });
    sendJson(res, 200, {
      ok: true, params: result.params, count: result.rows.length, summary: result.summary,
      rows: result.rows, source: 'UN Comtrade public preview (no key)',
    });
  });

  router.get('/api/trade/saved', (req, res) => {
    const user = requireUser(req);
    sendJson(res, 200, { ok: true, count: store.listSavedSources(user.id).length, saved: store.listSavedSources(user.id) });
  });

  router.post('/api/trade/saved', async (req, res) => {
    const user = requireUser(req);
    const body = await readJson(req, 50_000).catch(() => ({}));
    const out = store.saveSource(user.id, String(body?.entry_id || body?.entryId || ''), String(body?.note || ''));
    if (out.error) return sendJson(res, 400, { ok: false, error: out.error });
    sendJson(res, 201, { ok: true, ...out });
  });

  router.delete('/api/trade/saved/:entryId', (req, res, { params }) => {
    const user = requireUser(req);
    const ok = store.unsaveSource(user.id, String(params.entryId));
    if (!ok) return jsonNotFound(res, 'Saved source not found');
    sendJson(res, 200, { ok: true });
  });

  router.get('/api/trade/lookups', (req, res) => {
    const user = requireUser(req);
    const lookups = store.listLookups(user.id);
    sendJson(res, 200, { ok: true, count: lookups.length, lookups });
  });

  router.post('/api/trade/lookups', async (req, res) => {
    const user = requireUser(req);
    const body = await readJson(req, 500_000).catch(() => ({}));
    const rows = Array.isArray(body?.rows) ? body.rows : [];
    if (!rows.length) return sendJson(res, 400, { ok: false, error: 'Field "rows" must be a non-empty array.' });
    const params = body?.params && typeof body.params === 'object' ? body.params : {};
    const saved = store.saveLookup(user.id, { title: body?.title || lookupTitle(params), params, rows });
    sendJson(res, 201, { ok: true, ...saved });
  });

  router.get('/api/trade/lookups/:id', (req, res, { params }) => {
    const user = requireUser(req);
    const lookup = store.getLookup(user.id, params.id);
    if (!lookup) return jsonNotFound(res, 'Lookup not found');
    sendJson(res, 200, { ok: true, lookup });
  });

  router.delete('/api/trade/lookups/:id', (req, res, { params }) => {
    const user = requireUser(req);
    const ok = store.deleteLookup(user.id, params.id);
    if (!ok) return jsonNotFound(res, 'Lookup not found');
    sendJson(res, 200, { ok: true });
  });

  router.get('/api/trade/lookups/:id/export', (req, res, { params, query }) => {
    const user = requireUser(req);
    const lookup = store.getLookup(user.id, params.id);
    if (!lookup) return jsonNotFound(res, 'Lookup not found');
    const format = (query.get('format') || 'csv').toLowerCase();
    audit(user.id, 'trade.lookup.export', { id: lookup.id, format, rows: lookup.rows.length });
    if (format === 'json') {
      return sendText(res, 200, JSON.stringify({
        generator: 'LeadForge Trade Hub', source: 'UN Comtrade public preview (no key)',
        title: lookup.title, params: lookup.params, exported_at: new Date().toISOString(),
        count: lookup.rows.length, rows: lookup.rows,
      }, null, 2), 'application/json; charset=utf-8', {
        'content-disposition': `attachment; filename="leadforge-trade-lookup-${lookup.id}.json"`,
      });
    }
    return sendText(res, 200, rowsToCsv(lookup.rows), 'text/csv; charset=utf-8', {
      'content-disposition': `attachment; filename="leadforge-trade-lookup-${lookup.id}.csv"`,
    });
  });
}

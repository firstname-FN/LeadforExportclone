// EXIM runs: manual, on-demand discovery → admission → shortfall carry-over.
// There is NO scheduler here by design: a run only happens when the user
// clicks Run / POSTs /api/exim/runs.

import { getDb, nowIso, audit } from '../db.mjs';
import { INDUSTRIES, INDUSTRY_BY_ID, regionsForText, industriesForText } from './taxonomy.mjs';
import { discoverFromSource, buildQueries } from './discovery.mjs';
import { importRows } from './importers.mjs';
import { enrichSeeds } from './enrich.mjs';
import { currentMonth, recordCarryover, nextPrioritySegments } from './crm.mjs';
import { createDemoFetch } from './demo.mjs';

const DEFAULT_TARGET = 500;

function parseJson(raw, fallback) {
  if (!raw) return fallback;
  try { return JSON.parse(raw); } catch { return fallback; }
}

export function createRun(userId, params = {}) {
  const db = getDb();
  const now = nowIso();
  const month = params.month || currentMonth();
  const target = Math.max(1, Number(params.target) || DEFAULT_TARGET);
  const industries = Array.isArray(params.industries) && params.industries.length
    ? params.industries.filter((id) => INDUSTRY_BY_ID[id])
    : INDUSTRIES.map((i) => i.id);
  const regions = Array.isArray(params.regions) && params.regions.length ? params.regions : [];
  const sources = Array.isArray(params.sources) && params.sources.length
    ? params.sources.filter((s) => s && s.kind)
    : [{ kind: 'query', value: null }];
  const mode = params.mode || 'discover';
  const name = params.name || `EXIM ${mode} run — ${month}`;
  const info = db.prepare(`
    INSERT INTO exim_runs (user_id, name, mode, status, target, month, sources_json, params_json, started_at, created_at)
    VALUES (?, ?, ?, 'pending', ?, ?, ?, ?, ?, ?)
  `).run(userId, name, mode, target, month, JSON.stringify(sources), JSON.stringify({ industries, regions, maxQueries: params.maxQueries || 8, maxPages: params.maxPages || 10, enrich: params.enrich !== false }), now, now);
  const runId = Number(info.lastInsertRowid);
  for (const s of sources) {
    db.prepare('INSERT INTO exim_run_items (run_id, user_id, source_kind, source_value, status, created_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(runId, userId, s.kind, typeof s.value === 'string' ? s.value : (s.value == null ? null : JSON.stringify(s.value)), 'pending', now);
  }
  audit(userId, 'exim.run.create', { runId, mode, target, month });
  return { runId, month, target };
}

/** Execute a run to completion. Used by the worker hook and by tests. */
export async function processRun(runId, opts = {}) {
  const db = getDb();
  const run = db.prepare('SELECT * FROM exim_runs WHERE id = ?').get(runId);
  if (!run) return null;
  const params = parseJson(run.params_json, {});
  const sources = parseJson(run.sources_json, []);
  const userId = run.user_id;
  const searchProvider = opts.searchProvider || process.env.EXIM_SEARCH_PROVIDER || 'ddg';
  const searchApiKey = opts.searchApiKey || process.env.EXIM_SEARCH_API_KEY || '';
  // Offline sample source: uses bundled demo search results + demo company
  // pages instead of hitting the network. Everything else is identical.
  const usesSample = sources.some((s) => s && s.kind === 'sample');
  const fetchImpl = opts.fetchImpl || (usesSample ? createDemoFetch() : null);

  db.prepare("UPDATE exim_runs SET status = 'running', started_at = ? WHERE id = ?").run(nowIso(), runId);

  const totals = { found: 0, hit_count: 0, admitted: 0, rejected: 0, created: 0, merged: 0, seeds: 0, reasons: {}, source_errors: [] };
  const items = db.prepare('SELECT * FROM exim_run_items WHERE run_id = ? ORDER BY id').all(runId);
  const carried = nextPrioritySegments(userId, run.month);
  const priorityIndustries = carried.map((c) => c.segment).filter((id) => INDUSTRY_BY_ID[id]);
  const industries = priorityIndustries.length
    ? [...new Set([...priorityIndustries, ...(params.industries || [])])]
    : (params.industries || industries);

  try {
    if (run.mode === 'enrich') {
      const enriched = await enrichSeeds(userId, { limit: opts.enrichLimit || 25, fetchImpl, runId });
      totals.found = enriched.processed;
      totals.admitted = enriched.promoted;
      totals.created = enriched.promoted;
      totals.still_pending = enriched.stillPending;
      const item = items[0];
      if (item) {
        db.prepare('UPDATE exim_run_items SET status = ?, candidates = ?, admitted = ?, notes = ? WHERE id = ?')
          .run('done', enriched.processed, enriched.promoted, JSON.stringify(enriched.details).slice(0, 2000), item.id);
      }
    } else {
      for (const item of items) {
        const source = { kind: item.source_kind, value: parseSourceValue(item.source_value) };
        db.prepare("UPDATE exim_run_items SET status = 'running' WHERE id = ?").run(item.id);
        try {
          const effectiveSource = source.kind === 'sample' ? { kind: 'query', value: source.value || null } : source;
          const disc = await discoverFromSource(effectiveSource, {
            fetchImpl, searchProvider, searchApiKey,
            industries, regions: params.regions || [],
            maxQueries: source.kind === 'sample' ? 1 : (params.maxQueries || 8), maxPages: params.maxPages || 10,
          });
          // Candidates with an email/phone go straight into the CRM. Candidates
          // that only have a website (e.g. a search hit) go to the enrichment
          // queue so the site itself is read for a contact channel first — a
          // bare domain is not enough to be admitted as a lead.
          const direct = disc.candidates.filter((c) => c.email || c.phone);
          const toEnrich = [...disc.seeds, ...disc.candidates.filter((c) => !c.email && !c.phone)];
          totals.hit_count += disc.candidates.length + disc.seeds.length;
          const imported = importRows(db, userId, direct.map(stripDraft), { source: source.kind === 'query' ? 'web-search' : `discover:${source.kind}`, runId });
          for (const s of toEnrich) {
            if (!s.company) continue;
            // Already a CRM buyer? A fresh sighting in a new run is a repeat touch.
            const seenLead = db.prepare('SELECT id, run_id FROM exim_leads WHERE user_id = ? AND lower(company) = ? ORDER BY id LIMIT 1').get(userId, s.company.toLowerCase());
            if (seenLead && seenLead.run_id !== runId) {
              db.prepare('UPDATE exim_leads SET repeat_buyer = 1, last_seen_at = ?, updated_at = ? WHERE id = ?').run(nowIso(), nowIso(), seenLead.id);
              db.prepare('INSERT INTO exim_events (user_id, lead_id, type, channel, body, created_at) VALUES (?, ?, ?, NULL, ?, ?)').run(userId, seenLead.id, 'repeat_seen', 'Seen again in a discovery run', nowIso());
            }
            const existing = db.prepare('SELECT id FROM exim_seeds WHERE user_id = ? AND lower(company) = ?').get(userId, s.company.toLowerCase());
            if (!existing) {
              db.prepare("INSERT INTO exim_seeds (user_id, run_id, company, country, location, product, website, email, phone, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)")
                .run(userId, runId, s.company, s.country || null, s.location || null, s.products || null, s.website || null, s.email || null, s.phone || null, nowIso(), nowIso());
              totals.seeds++;
            }
          }
          totals.found += imported.found + toEnrich.length;
          totals.admitted += imported.admitted;
          totals.created += imported.created;
          totals.merged += imported.merged;
          totals.rejected += imported.rejected;
          for (const [k, v] of Object.entries(imported.reasons || {})) totals.reasons[k] = (totals.reasons[k] || 0) + v;
          for (const e of disc.stats.errors) totals.source_errors.push(e);
          db.prepare('UPDATE exim_run_items SET status = ?, candidates = ?, admitted = ?, rejected = ?, notes = ?, error = NULL WHERE id = ?')
            .run('done', imported.found + toEnrich.length, imported.admitted, imported.rejected,
              JSON.stringify({ stats: disc.stats, reasons: imported.reasons, queued_for_enrichment: toEnrich.length }).slice(0, 2000), item.id);
        } catch (err) {
          db.prepare("UPDATE exim_run_items SET status = 'failed', error = ? WHERE id = ?").run(err.message, item.id);
          totals.source_errors.push(`${source.kind}: ${err.message}`);
        }
      }
      if (params.enrich !== false) {
        const enriched = await enrichSeeds(userId, { limit: opts.enrichLimit || 10, fetchImpl, runId });
        totals.enriched = enriched.promoted;
        totals.admitted += enriched.promoted;
        totals.created += enriched.promoted;
        totals.seeds_pending = enriched.stillPending;
      }
    }

    // --- shortfall + carry-over --------------------------------------------
    const shortfall = Math.max(0, run.target - totals.admitted);
    const monthCounts = admittedByIndustry(userId, run.month);
    const carriedForward = shortfall > 0 ? recordCarryover(userId, run.month, run.target, monthCounts) : 0;
    if (!totals.found && (totals.source_errors || []).length && !(opts.fetchImpl && !usesSample)) {
      // Nothing could be reached: likely an offline/blocked sandbox. Point the
      // user at the sample run + manual import paths instead of failing silently.
      totals.source_errors.push('No source could be reached from this environment. If outbound internet is blocked, use the "Offline sample discovery" source to see the full pipeline, or upload a portal export under Import.');
    }
    const summary = {
      ...totals,
      target: run.target,
      shortfall,
      carried_forward_segments: carried.map((c) => ({ segment: c.segment, shortfall: c.shortfall })),
      priority_industries: priorityIndustries,
      note: shortfall > 0
        ? `${shortfall} lead(s) short of the ${run.target}/month target. Uncovered commodity segments are carried into the next run's priority; the admission gate was NOT relaxed.`
        : `Target met (${run.target}/month).`,
    };
    db.prepare(`
      UPDATE exim_runs SET status = 'completed', found = ?, admitted = ?, rejected = ?, shortfall = ?, carried_forward = ?,
        summary_json = ?, finished_at = ? WHERE id = ?
    `).run(totals.found, totals.admitted, totals.rejected, shortfall, carriedForward, JSON.stringify(summary), nowIso(), runId);
    audit(userId, 'exim.run.complete', { runId, admitted: totals.admitted, shortfall });
    return getRun(userId, runId);
  } catch (err) {
    db.prepare("UPDATE exim_runs SET status = 'failed', error = ?, finished_at = ? WHERE id = ?").run(err.message, nowIso(), runId);
    audit(userId, 'exim.run.failed', { runId, error: err.message });
    return getRun(userId, runId);
  }
}

function parseSourceValue(v) {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v !== 'string') return v;
  if (v.startsWith('{') || v.startsWith('[')) { try { return JSON.parse(v); } catch { return v; } }
  return v;
}

function stripDraft(d) {
  return {
    company: d.company || '', contact_name: d.contact_name || '', title: d.title || '',
    email: d.email || '', phone: d.phone || '', website: d.website || '', company_domain: d.company_domain || '',
    location: d.location || '', country: d.country || '', industry: d.industry || '', products: d.products || '',
    linkedin: d.linkedin || '', socials: d.socials || {}, trade: d.trade || {}, source_url: d.source_url || '',
  };
}

/** Group admitted leads for the month into the 12 commodity segments. */
export function admittedByIndustry(userId, month) {
  const rows = getDb().prepare("SELECT industry, products, title FROM exim_leads WHERE user_id = ? AND substr(first_seen_at, 1, 7) = ?").all(userId, month);
  const counts = {};
  for (const r of rows) {
    const inds = industriesForText([r.industry, r.products, r.title].filter(Boolean).join(' '));
    if (!inds.length) counts.unclassified = (counts.unclassified || 0) + 1;
    for (const id of inds) counts[id] = (counts[id] || 0) + 1;
  }
  return counts;
}

export function getRun(userId, runId) {
  const db = getDb();
  const run = db.prepare('SELECT * FROM exim_runs WHERE id = ? AND user_id = ?').get(runId, userId);
  if (!run) return null;
  return {
    ...run,
    sources: parseJson(run.sources_json, []),
    params: parseJson(run.params_json, {}),
    summary: parseJson(run.summary_json, {}),
    items: db.prepare('SELECT * FROM exim_run_items WHERE run_id = ? ORDER BY id').all(runId),
  };
}

export function listRuns(userId, limit = 50) {
  return getDb().prepare('SELECT * FROM exim_runs WHERE user_id = ? ORDER BY id DESC LIMIT ?').all(userId, limit).map((r) => ({
    ...r,
    summary: parseJson(r.summary_json, {}),
  }));
}

export function deleteRun(userId, runId) {
  const info = getDb().prepare('DELETE FROM exim_runs WHERE id = ? AND user_id = ?').run(runId, userId);
  return info.changes > 0;
}

/** Wait for a run to finish (tests + optional long-poll). */
export async function waitForRun(runId, timeoutMs = 30000) {
  const db = getDb();
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const run = db.prepare('SELECT status FROM exim_runs WHERE id = ?').get(runId);
    if (run && !['pending', 'running'].includes(run.status)) return run.status;
    await new Promise((r) => setTimeout(r, 40));
  }
  return 'timeout';
}

/** Backwards-compatible helper: create + await a run in one call. */
export async function runExim(userId, params = {}, opts = {}) {
  const { runId } = createRun(userId, params);
  return processRun(runId, opts);
}

export { buildQueries, regionsForText };

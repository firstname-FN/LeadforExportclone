// Trade data lookups against the UN Comtrade *public preview* API.
//
// Public preview is free and needs no key (documented by UN Comtrade: returns
// up to 500 records per request). This module only ever calls that public
// endpoint; it never sends credentials and never touches a subscription key.
// If the network is unavailable the lookup returns a clear, actionable error
// and the rest of the Trade Hub (catalog, pins, importing your own data) still
// works.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { csvEscape, neutralizeFormula } from '../export.mjs';
import { comtradeReporterName } from './catalog.mjs';

export const COMTRADE_PREVIEW = 'https://comtradeapi.un.org/public/v1/preview/C/A/HS';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SAMPLE_PATH = path.resolve(HERE, '../../../fixtures/comtrade-preview-sample.json');

/** Bundled offline sample (only used when the live preview cannot be reached). */
export function sampleRows() {
  try {
    const raw = JSON.parse(fs.readFileSync(SAMPLE_PATH, 'utf8'));
    return Array.isArray(raw.data) ? raw.data.map(mapRow) : [];
  } catch {
    return [];
  }
}

const FLOWS = new Set(['X', 'M']);
const FREQS = new Set(['A', 'M']);

/** Normalise one API record into the compact shape the UI renders. */
export function mapRow(r) {
  const value = Number(r?.primaryValue ?? r?.cifvalue ?? r?.fobvalue ?? 0) || 0;
  const qty = Number(r?.qty ?? r?.netWgt ?? 0) || 0;
  const rawCode = String(r?.cmdCode ?? r?.cmdcode ?? '');
  return {
    reporter: r?.reporterDesc || comtradeReporterName(r?.reporterCode),
    partner: r?.partnerDesc || (String(r?.partnerCode) === '0' ? 'World' : comtradeReporterName(r?.partnerCode)),
    flow: r?.flowDesc || (r?.flowCode === 'X' ? 'Exports' : r?.flowCode === 'M' ? 'Imports' : String(r?.flowCode || '')),
    hs: rawCode,
    product: r?.cmdDesc || r?.cmddesc || '',
    period: String(r?.period ?? ''),
    value_usd: value,
    qty,
    unit: r?.qtyUnitAbbr || r?.qtyUnitCode || '',
  };
}

/** Multi-digit HS codes belong to exactly one 2-digit chapter; keep that only if it matches. */
export function hsMatches(rowHs, chapter) {
  const ch = String(chapter || '').replace(/\D/g, '').slice(0, 2);
  const hs = String(rowHs || '').replace(/\D/g, '');
  if (!ch) return true;
  if (hs.length >= 2) return hs.slice(0, 2) === ch;
  return true; // codes like "AG2"/"TOTAL" are aggregates, not chapter-specific
}

/**
 * Query the preview API for one flow.
 * Returns { ok, rows, error?, url }.
 */
export async function fetchComtrade({ reporter = '699', flow = 'X', period = '', hs = '', partner = '0', freq = 'A', limit = 200, fetchImpl = null } = {}) {
  const rep = String(reporter || '').replace(/\D/g, '') || '699';
  const fl = FLOWS.has(String(flow).toUpperCase()) ? String(flow).toUpperCase() : 'X';
  const fr = FREQS.has(String(freq).toUpperCase()) ? String(freq).toUpperCase() : 'A';
  const cmd = String(hs || '').trim() || 'AG2';
  const perRaw = String(period || '').trim();
  const per = /^\d{4}$/.test(perRaw) ? perRaw : String(new Date().getUTCFullYear() - 1);
  const prt = String(partner ?? '0').replace(/\D/g, '') || '0';
  const maxRecords = Math.max(1, Math.min(Number(limit) || 200, 500));

  const params = new URLSearchParams({
    reporterCode: rep,
    period: per,
    partnerCode: prt,
    flowCode: fl,
    maxRecords: String(maxRecords),
  });
  if (cmd !== 'AG2') params.set('cmdCode', cmd);
  const url = `${COMTRADE_PREVIEW}?${params.toString()}`;

  try {
    let status = 0;
    let text = '';
    if (typeof fetchImpl === 'function') {
      const res = await fetchImpl(url, { method: 'GET', headers: { accept: 'application/json' } });
      status = res.status ?? 200;
      text = typeof res.text === 'function' ? await res.text() : String(res.body ?? res.text ?? '');
    } else {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 20000);
      try {
        const res = await fetch(url, { method: 'GET', headers: { accept: 'application/json' }, signal: controller.signal });
        status = res.status;
        text = await res.text();
      } finally {
        clearTimeout(timer);
      }
    }
    if (status >= 400) {
      return { ok: false, rows: [], url, error: `UN Comtrade returned HTTP ${status}. Try a different year or HS code.` };
    }
    let data = null;
    try { data = JSON.parse(text); } catch { return { ok: false, rows: [], url, error: 'UN Comtrade returned a non-JSON response.' }; }
    if (data?.error) return { ok: false, rows: [], url, error: String(data.error?.message || data.error || 'UN Comtrade reported an error.') };
    const list = Array.isArray(data?.data) ? data.data : (Array.isArray(data) ? data : []);
    const rows = list.map(mapRow);
    return { ok: true, rows, url, count: rows.length, validation: data?.validation || null };
  } catch (err) {
    const aborted = err?.name === 'AbortError';
    return {
      ok: false, rows: [], url, offline: !aborted,
      error: aborted ? 'UN Comtrade did not respond within 20 seconds.' : 'Network unavailable — the trade-data lookup needs outbound internet.',
    };
  }
}

/** Aggregate rows by product (HS) and report the top values. */
export function summariseRows(rows = []) {
  const byProduct = new Map();
  let total = 0;
  for (const r of rows) {
    const value = Number(r.value_usd) || 0;
    total += value;
    const key = r.hs || 'unknown';
    const cur = byProduct.get(key) || { hs: key, product: r.product || '', rows: 0, value_usd: 0 };
    cur.rows += 1;
    cur.value_usd += value;
    if (!cur.product && r.product) cur.product = r.product;
    byProduct.set(key, cur);
  }
  const products = [...byProduct.values()].sort((a, b) => b.value_usd - a.value_usd);
  return { total_usd: total, products, row_count: rows.length };
}

/** CSV for a saved lookup (same escaping + formula protection as the rest of the app). */
export function rowsToCsv(rows = []) {
  const cols = ['reporter', 'partner', 'flow', 'hs', 'product', 'period', 'value_usd', 'qty', 'unit'];
  const header = cols.join(',');
  const lines = rows.map((r) => cols.map((c) => {
    const v = r[c];
    if (typeof v === 'number') return String(v);
    return csvEscape(neutralizeFormula(v === null || v === undefined ? '' : String(v)));
  }).join(','));
  return [header, ...lines].join('\r\n') + '\r\n';
}

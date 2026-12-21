// EXIM CRM importers.
// Any uploaded/pasted export (Volza, Dollar Business, BE Exports, Panjiva,
// ExportGenius, customs data, a Google Sheet, a directory scrape, a saved
// HTML page) is cleaned, column-mapped and run through the same admission
// gate as the extractor:
//
//   • row has a verified contact channel (email / phone) or social       → candidate → CRM lead
//   • row has only company + address or a bare website (no direct       → company seed in the enrichment
//     email/phone yet)                                                     queue (website is crawled for
//                                                                          email/phone, then admitted)
//   • everything else                                                    → rejected with a reason
//
// This mirrors the lead gate: a bare domain on its own is not admitted as a
// lead until a contact channel is actually found.
//
// No paid API, no login, no scraping of gated portals: we only process data
// the user already exported and owns.

import { extractForInput } from '../extract/index.mjs';
import { parseCSV } from './csv.mjs';
import { canonicalHeader, cleanText, normalizeEmail, normalizePhone, normalizeWebsite, websiteDomain } from './normalize.mjs';
import { upsertLead } from './crm.mjs';

/** Turn one raw row object into a normalised draft + gate decision. */
export function draftFromRow(row) {
  const mapped = {};
  const custom = {};
  for (const [rawKey, rawVal] of Object.entries(row)) {
    const val = cleanText(rawVal);
    if (!val) continue;
    const canon = canonicalHeader(rawKey);
    if (!canon) { custom[rawKey] = val; continue; }
    if (canon === 'email') { mapped.email = mapped.email || normalizeEmail(val); }
    else if (canon === 'phone') { mapped.phone = mapped.phone || normalizePhone(val); }
    else if (canon === 'website') { mapped.website = mapped.website || normalizeWebsite(val); }
    else if (canon === 'linkedin') { mapped.linkedin = mapped.linkedin || val; }
    else if (canon === 'contact_name') { mapped.contact_name = mapped.contact_name || val; }
    else if (canon === 'title') { mapped.title = mapped.title || val; }
    else if (canon === 'company') { mapped.company = mapped.company || val; }
    else if (canon === 'location') { mapped.location = mapped.location || val; }
    else if (canon === 'country') { mapped.country = mapped.country || val; }
    else if (canon === 'industry') { mapped.industry = mapped.industry || val; }
    else if (canon === 'trade_partner' || canon === 'shipment_value' || canon === 'container' || canon === 'hs_code' || canon === 'port' || canon === 'shipment_date') {
      if (canon === 'trade_partner') mapped.trade_partner = mapped.trade_partner || val;
      else if (canon === 'shipment_value') mapped.shipment_value = mapped.shipment_value || val;
      else if (canon === 'container') mapped.container = mapped.container || val;
      else if (canon === 'hs_code') mapped.hs_code = mapped.hs_code || val;
      else if (canon === 'port') mapped.port = mapped.port || val;
      else if (canon === 'shipment_date') mapped.shipment_date = mapped.shipment_date || val;
      custom[canon] = val;
    }
    else { mapped[canon] = mapped[canon] || val; }
  }
  const website = mapped.website || '';
  const domain = websiteDomain(website);
  const email = mapped.email || '';
  const phone = mapped.phone || '';
  const socials = {};
  if (mapped.linkedin) socials.linkedin = mapped.linkedin;
  const trade = {};
  for (const k of ['trade_partner', 'shipment_value', 'container', 'hs_code', 'port', 'shipment_date']) {
    if (mapped[k]) trade[k] = mapped[k];
  }
  Object.assign(trade, custom);

  const draft = {
    company: mapped.company || '',
    contact_name: mapped.contact_name || '',
    title: mapped.title || '',
    email,
    phone,
    website,
    company_domain: domain,
    location: mapped.location || '',
    country: mapped.country || '',
    industry: mapped.industry || '',
    products: mapped.products || '',
    linkedin: mapped.linkedin || '',
    socials,
    trade,
    source_url: row.source_url || '',
  };

  if (draft.company && /(broker|agent|indenting|freight\s*forward|commission\s*agent)/i.test(draft.company)) {
    return { draft, decision: 'rejected', reason: 'excluded_intermediary' };
  }
  if (draft.company && /(broker|agent|indenting)/i.test(draft.title || '')) {
    return { draft, decision: 'rejected', reason: 'excluded_intermediary' };
  }
  const hasDirectChannel = Boolean(email || phone);
  if (!hasDirectChannel) {
    if (draft.company || website || domain || mapped.linkedin) return { draft, decision: 'seed', reason: 'needs_enrichment' };
    return { draft, decision: 'rejected', reason: 'no_identity' };
  }
  return { draft, decision: 'admit', reason: null };
}

function leadForCrm(draft, opts) {
  return {
    company: draft.company, contact_name: draft.contact_name, title: draft.title,
    email: draft.email, phone: draft.phone, website: draft.website, company_domain: draft.company_domain,
    location: draft.location, country: draft.country, industry: draft.industry, products: draft.products,
    linkedin: draft.linkedin, socials: draft.socials, trade: draft.trade,
    source: opts.source, source_url: draft.source_url || opts.sourceUrl || '', run_id: opts.runId ?? null,
  };
}

function recordSeed(db, userId, draft, runId) {
  const company = draft.company || draft.company_domain || draft.website || '';
  if (!company) return false;
  const now = new Date().toISOString();
  const website = draft.website || (draft.company_domain ? `https://${draft.company_domain}` : '') || '';
  const existing = db.prepare('SELECT id FROM exim_seeds WHERE user_id = ? AND (lower(company) = ? OR (website != \'\' AND website = ?))')
    .get(userId, company.toLowerCase(), website);
  if (existing) {
    db.prepare('UPDATE exim_seeds SET product = COALESCE(NULLIF(product, \'\'), ?), country = COALESCE(NULLIF(country, \'\'), ?), location = COALESCE(NULLIF(location, \'\'), ?), website = COALESCE(NULLIF(website, \'\'), ?), updated_at = ? WHERE id = ?')
      .run(draft.industry || draft.products || null, draft.country || null, draft.location || null, website || null, now, existing.id);
    return false;
  }
  db.prepare('INSERT INTO exim_seeds (user_id, run_id, company, contact_name, country, location, product, hs_code, website, email, phone, trade_json, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, \'pending\', ?, ?)')
    .run(userId, runId ?? null, company, draft.contact_name || null, draft.country || null, draft.location || null,
      draft.industry || draft.products || null, draft.trade?.hs_code || null, website || null, draft.email || null, draft.phone || null,
      JSON.stringify(draft.trade || {}), now, now);
  return true;
}

/**
 * Import rows (already-parsed array of objects) into the CRM.
 * Returns counts + rejected reasons.
 */
export function importRows(db, userId, rows, opts = {}) {
  const counts = { found: rows.length, created: 0, merged: 0, seeds: 0, rejected: 0, reasons: {} };
  for (const row of rows) {
    const { draft, decision, reason } = draftFromRow(row);
    if (decision === 'admit') {
      const res = upsertLead(userId, leadForCrm(draft, opts), { source: opts.source, source_url: draft.source_url || opts.sourceUrl, run_id: opts.runId });
      if (res.action === 'created') counts.created++;
      else if (res.action === 'merged') counts.merged++;
      else { counts.rejected++; counts.reasons[res.reason || 'skipped'] = (counts.reasons[res.reason || 'skipped'] || 0) + 1; }
    } else if (decision === 'seed') {
      counts.seeds++;
      recordSeed(db, userId, draft, opts.runId);
      counts.reasons[reason] = (counts.reasons[reason] || 0) + 1;
    } else {
      counts.rejected++;
      counts.reasons[reason || 'rejected'] = (counts.reasons[reason || 'rejected'] || 0) + 1;
    }
  }
  counts.admitted = counts.created + counts.merged;
  return counts;
}

/** Parse CSV text into row objects using the first row as headers. */
export function rowsFromCsv(text) {
  const table = parseCSV(text);
  if (!table.length) return [];
  const headers = table[0].map((h) => cleanText(h));
  const rows = [];
  for (let i = 1; i < table.length; i++) {
    const cells = table[i];
    if (!cells.some((c) => cleanText(c))) continue;
    const obj = {};
    headers.forEach((h, idx) => { if (h) obj[h] = cells[idx] ?? ''; });
    rows.push(obj);
  }
  return rows;
}

/** Import a CSV/TSV/JSON paste or file content. */
export function importPasted(db, userId, content, opts = {}) {
  const trimmed = String(content || '').trim();
  if (!trimmed) return { found: 0, admitted: 0, created: 0, merged: 0, seeds: 0, rejected: 0, reasons: { empty: 1 } };
  if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
    let parsed;
    try { parsed = JSON.parse(trimmed); } catch (err) { return { found: 0, admitted: 0, created: 0, merged: 0, seeds: 0, rejected: 0, reasons: { invalid_json: 1 }, error: err.message }; }
    const rows = Array.isArray(parsed) ? parsed
      : Array.isArray(parsed.shipments) ? parsed.shipments
      : Array.isArray(parsed.records) ? parsed.records
      : Array.isArray(parsed.data) ? parsed.data
      : Array.isArray(parsed.leads) ? parsed.leads
      : Array.isArray(parsed.results) ? parsed.results
      : [parsed];
    return importRows(db, userId, rows.map(flattenExportRow), opts);
  }
  return importRows(db, userId, rowsFromCsv(trimmed), opts);
}

/** Volza/Dollar Business exports nest fields; flatten one level for the mapper. */
function flattenExportRow(row) {
  if (!row || typeof row !== 'object') return {};
  const out = {};
  for (const [k, v] of Object.entries(row)) {
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      for (const [k2, v2] of Object.entries(v)) {
        const flatKey = `${k}_${k2}`;
        out[flatKey] = v2;
        if (!(k2 in out)) out[k2] = v2;
      }
    } else if (Array.isArray(v)) {
      out[k] = v.join('; ');
    } else {
      out[k] = v;
    }
  }
  // Common trade-portal shape: { exporter: {name, address}, importer: {name, ...} }
  if (out.importer_name && !out.company) out.company = out.importer_name;
  if (out.exporter_name && !out.company) out.company = out.exporter_name;
  return out;
}

/**
 * Import a LeadForge job's extracted leads (stored rows) into the EXIM CRM.
 */
export function importFromJob(db, userId, jobId) {
  const rows = db.prepare('SELECT * FROM leads WHERE user_id = ? AND job_id = ? ORDER BY id').all(userId, jobId);
  const counts = { found: rows.length, created: 0, merged: 0, seeds: 0, rejected: 0, reasons: {} };
  for (const row of rows) {
    let data = {};
    try { data = JSON.parse(row.data || '{}'); } catch { data = {}; }
    const draft = {
      company: row.company || '', contact_name: row.name || '', title: row.title || '',
      email: row.email || '', phone: row.phone || '', website: data.website || '', company_domain: row.company_domain || '',
      location: row.location || '', country: '', industry: row.industry || '', products: '', linkedin: row.linkedin || '',
      socials: data.socials || {}, trade: data.custom || {}, source_url: row.source_url || '',
    };
    const res = upsertLead(userId, leadForCrm(draft, { source: `leadforge:${row.platform}`, sourceUrl: row.source_url }), { source: `leadforge:${row.platform}`, source_url: row.source_url });
    if (res.action === 'created') counts.created++;
    else if (res.action === 'merged') counts.merged++;
    else counts.rejected++;
  }
  counts.admitted = counts.created + counts.merged;
  return counts;
}

/** Extract leads from a URL (company website / directory page) via the universal extractor. */
export async function extractFromUrlForCrm(db, userId, url, opts = {}) {
  try {
    const res = await extractForInput(url, { includeDropped: true, maxPages: opts.maxPages || 5 });
    const counts = importRows(db, userId, res.leads.map((l) => leadToRowForImport(l, res.sourceUrl)), { source: opts.source || `crawl:${res.platform}`, sourceUrl: res.sourceUrl, runId: opts.runId });
    // Rows without a channel become enrichment seeds rather than leads.
    for (const d of res.dropped || []) {
      if (d.drop_reason === 'no_contact_channel' && d.company) {
        recordSeed(db, userId, { company: d.company, location: d.location || '', country: '', industry: d.industry || '', products: '', trade: d.custom || {} }, opts.runId);
        counts.seeds++;
      }
    }
    counts.droppedFromExtractor = (res.dropped || []).length;
    return counts;
  } catch (err) {
    return { found: 0, admitted: 0, created: 0, merged: 0, seeds: 0, rejected: 0, reasons: {}, error: err.message, errorCode: err.code };
  }
}

function leadToRowForImport(lead, sourceUrl) {
  const data = lead.data || {};
  return {
    company: lead.company || '', contact_name: lead.name || '', title: lead.title || '',
    email: lead.email || '', phone: lead.phone || '', website: data.website || '',
    company_domain: lead.company_domain || '', location: lead.location || '', country: '',
    industry: lead.industry || '', products: '', linkedin: lead.linkedin || '',
    socials: data.socials || {}, trade: data.custom || {}, source_url: lead.source_url || sourceUrl || '',
  };
}

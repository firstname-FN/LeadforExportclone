// EXIM CRM: persistence, dedupe, KPI rollups, carry-over and CSV export.
// Additive module: it reads/writes only the exim_* tables in the same SQLite
// database as LeadForge. Existing leads/jobs tables are never touched.

import { getDb, nowIso, audit } from '../db.mjs';
import { csvEscape, neutralizeFormula } from '../export.mjs';
import { CRM_STATUSES, KPI_BENCHMARKS, INDUSTRIES, REGION_BY_ID } from './taxonomy.mjs';
import { scoreLead } from './scoring.mjs';
import {
  cleanText, cleanName, normalizeEmail, normalizePhone, normalizeWebsite, websiteDomain,
  normalizeLinkedIn, identityKey, isGenericEmail,
} from './normalize.mjs';

const FILLABLE = [
  'company', 'contact_name', 'title', 'email', 'phone', 'website', 'company_domain', 'location', 'country',
  'region', 'industry', 'products', 'linkedin', 'socials', 'company_type', 'role_id',
];

function parseJson(raw, fallback) {
  if (!raw) return fallback;
  if (typeof raw === 'object') return raw;
  try { return JSON.parse(raw); } catch { return fallback; }
}

function rowToLead(row) {
  if (!row) return null;
  const trade = parseJson(row.trade_json, {});
  const data = parseJson(row.data_json, {});
  return {
    ...row,
    socials: parseJson(row.socials, {}),
    score_reasons: parseJson(row.score_reasons, []),
    flags: parseJson(row.flags, []),
    trade,
    data,
    repeat_buyer: Boolean(row.repeat_buyer),
  };
}

/** Find an existing lead that represents the same company/contact. */
function findDuplicate(db, userId, lead) {
  const clauses = [];
  const params = [userId];
  if (lead.company_domain) { clauses.push("(company_domain = ? AND company_domain != '')"); params.push(lead.company_domain); }
  if (lead.email) { clauses.push("(lower(email) = ? AND email != '')"); params.push(lead.email.toLowerCase()); }
  if (lead.phone) {
    const digits = lead.phone.replace(/[^\d]/g, '');
    if (digits.length >= 7) {
      clauses.push("(replace(replace(replace(phone, ' ', ''), '-', ''), '+', '') LIKE ? AND phone != '')");
      params.push(`%${digits.slice(-9)}`);
    }
  }
  if (clauses.length) {
    const hit = db.prepare(`SELECT * FROM exim_leads WHERE user_id = ? AND (${clauses.join(' OR ')}) ORDER BY id LIMIT 1`).get(...params);
    if (hit) return hit;
  }
  if (lead.company) {
    const hit = db.prepare('SELECT * FROM exim_leads WHERE user_id = ? AND lower(company) = ? ORDER BY id LIMIT 1')
      .get(userId, lead.company.toLowerCase());
    if (hit) return hit;
  }
  return null;
}

/** Canonicalise an arbitrary lead-like object into the EXIM lead shape. */
export function normalizeLeadInput(input, extra = {}) {
  const raw = input || {};
  const custom = raw.custom || raw.data?.custom || {};
  const website = normalizeWebsite(raw.website || raw.company_domain || custom.website || raw.data?.website || '');
  const email = normalizeEmail(raw.email || custom.email || '');
  const lead = {
    company: cleanText(raw.company || raw.company_name || raw.business || ''),
    contact_name: cleanText(raw.contact_name || raw.name || ''),
    title: cleanText(raw.title || raw.job_title || raw.designation || ''),
    email,
    phone: normalizePhone(raw.phone || raw.mobile || raw.whatsapp || custom.phone || ''),
    website,
    company_domain: websiteDomain(website) || (raw.company_domain ? websiteDomain(raw.company_domain) : ''),
    location: cleanText(raw.location || raw.city || raw.address || ''),
    country: cleanText(raw.country || custom.country || ''),
    region: raw.region || null,
    industry: cleanText(raw.industry || ''),
    products: cleanText(raw.products || ''),
    linkedin: normalizeLinkedIn(raw.linkedin || raw.linkedin_url || ''),
    socials: raw.socials && typeof raw.socials === 'object' ? raw.socials : {},
    company_type: cleanText(raw.company_type || ''),
    role_id: raw.role_id || null,
    status: CRM_STATUSES.includes(raw.status) ? raw.status : 'new',
    source: cleanText(raw.source || extra.source || ''),
    source_url: cleanText(raw.source_url || raw.sourceUrl || extra.source_url || ''),
    run_id: raw.run_id ?? extra.run_id ?? null,
    notes: cleanText(raw.notes || ''),
    trade: raw.trade || (Object.keys(custom).length ? { ...custom } : {}),
    data: raw.data || {},
  };
  if (!lead.company_domain && lead.email) {
    const d = lead.email.split('@')[1] || '';
    if (d && !isGenericFreeDomain(d)) lead.company_domain = d.toLowerCase();
  }
  if (!lead.company && lead.email) lead.company = lead.email.split('@')[0];
  return lead;
}

function isGenericFreeDomain(d) {
  return ['gmail.com', 'yahoo.com', 'yahoo.co.in', 'hotmail.com', 'outlook.com', 'live.com', 'icloud.com', 'rediffmail.com', 'aol.com', 'protonmail.com'].includes(String(d).toLowerCase());
}

/**
 * Insert or merge a lead. Dedupe policy (user requirement 6.4):
 *  - existing record: fill ONLY fields that are currently empty
 *  - flag repeat_buyer = 1 and refresh last_seen_at
 * Returns { id, action: 'created' | 'merged' | 'skipped', repeat, filled[] }.
 */
export function upsertLead(userId, input, extra = {}) {
  const db = getDb();
  const candidate = normalizeLeadInput(input, extra);
  const key = identityKey(candidate);
  if (!key) return { id: null, action: 'skipped', reason: 'no_identity', filled: [], repeat: false };
  if (!candidate.email && !candidate.phone && !candidate.website && !candidate.company_domain && !candidate.linkedin && !Object.values(candidate.socials || {}).some(Boolean)) {
    return { id: null, action: 'skipped', reason: 'no_contact_channel', filled: [], repeat: false };
  }

  const existing = findDuplicate(db, userId, candidate);
  const now = nowIso();

  if (existing) {
    const filled = [];
    const updates = [];
    const params = [];
    for (const field of FILLABLE) {
      const currentVal = field === 'socials' ? parseJson(existing.socials, {}) : existing[field];
      const incoming = candidate[field];
      const isEmpty = field === 'socials'
        ? !currentVal || Object.keys(currentVal).length === 0
        : !currentVal || (typeof currentVal === 'string' && !currentVal.trim());
      const hasIncoming = field === 'socials' ? incoming && Object.keys(incoming).length > 0 : Boolean(incoming);
      if (isEmpty && hasIncoming) {
        updates.push(`${field} = ?`);
        params.push(field === 'socials' ? JSON.stringify(incoming) : incoming);
        filled.push(field);
      }
    }
    // Merge trade details (fill empty keys only)
    const mergedTrade = { ...parseJson(existing.trade_json, {}) };
    let tradeChanged = false;
    for (const [k, v] of Object.entries(candidate.trade || {})) {
      if (v === null || v === undefined || v === '') continue;
      if (mergedTrade[k] === undefined || mergedTrade[k] === null || mergedTrade[k] === '') { mergedTrade[k] = v; tradeChanged = true; }
    }
    if (tradeChanged) { updates.push('trade_json = ?'); params.push(JSON.stringify(mergedTrade)); filled.push('trade'); }

    // Rescore with the merged record so new channels/trade data raise the score
    const mergedRow = {
      ...existing,
      ...Object.fromEntries(filled.map((f) => [f, candidate[f] ?? existing[f]])),
      trade_json: JSON.stringify(mergedTrade),
    };
    mergedRow.website = mergedRow.website || candidate.website;
    mergedRow.company_domain = mergedRow.company_domain || candidate.company_domain;
    if (!mergedRow.title && candidate.title) mergedRow.title = candidate.title;
    const scored = scoreLead({ ...mergedRow, custom: mergedTrade, socials: parseJson(mergedRow.socials, {}) });
    // "Seen again" only counts as a repeat buyer when the second sighting comes
    // from a different run/import. A duplicate inside the SAME run just fills
    // missing fields and moves the score.
    const sameRun = candidate.run_id !== null && candidate.run_id !== undefined && existing.run_id === candidate.run_id;
    updates.push('score = ?', 'tier = ?', 'score_reasons = ?', 'flags = ?', 'role_id = COALESCE(?, role_id)', 'last_seen_at = ?', 'updated_at = ?');
    params.push(scored.score, scored.tier, JSON.stringify(scored.reasons), JSON.stringify(scored.flags), scored.matched.role || null, now, now);
    if (!sameRun) { updates.push('repeat_buyer = 1'); }
    if (existing.run_id === null || existing.run_id === undefined) { updates.push('run_id = ?'); params.push(candidate.run_id); }
    params.push(existing.id);
    db.prepare(`UPDATE exim_leads SET ${updates.join(', ')} WHERE id = ?`).run(...params);
    if (!sameRun) addEvent(userId, existing.id, 'repeat_seen', null, `Seen again${candidate.source ? ` via ${candidate.source}` : ''}${filled.length ? `; filled ${filled.join(', ')}` : ''}`);
    return { id: existing.id, action: 'merged', repeat: !sameRun, filled, score: scored.score, tier: scored.tier };
  }

  const scored = scoreLead(candidate);
  const info = db.prepare(`
    INSERT INTO exim_leads (
      user_id, company, contact_name, title, email, phone, website, company_domain, location, country, region,
      industry, products, linkedin, socials, company_type, role_id, status, tier, score, score_reasons, flags,
      source, source_url, run_id, repeat_buyer, first_seen_at, last_seen_at, notes, trade_json, data_json,
      created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    userId, candidate.company || null, candidate.contact_name || null, candidate.title || null,
    candidate.email || null, candidate.phone || null, candidate.website || null, candidate.company_domain || null,
    candidate.location || null, candidate.country || null, candidate.region || scored.matched.region || null,
    candidate.industry || (scored.matched.industries.length ? scored.matched.industries.join(', ') : null),
    candidate.products || null, candidate.linkedin || null, JSON.stringify(candidate.socials || {}),
    candidate.company_type || scored.matched.org_type || null, candidate.role_id || scored.matched.role || null,
    candidate.status, scored.tier, scored.score, JSON.stringify(scored.reasons), JSON.stringify(scored.flags),
    candidate.source || null, candidate.source_url || null, candidate.run_id ?? null,
    now, now, candidate.notes || null, JSON.stringify(candidate.trade || {}), JSON.stringify(candidate.data || {}),
    now, now,
  );
  const id = Number(info.lastInsertRowid);
  addEvent(userId, id, 'created', null, `Added via ${candidate.source || 'manual entry'}`);
  return { id, action: 'created', repeat: false, filled: [], score: scored.score, tier: scored.tier };
}

export function addEvent(userId, leadId, type, channel = null, body = null) {
  getDb().prepare('INSERT INTO exim_events (user_id, lead_id, type, channel, body, created_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run(userId, leadId, type, channel, body, nowIso());
  if (leadId) getDb().prepare('UPDATE exim_leads SET last_activity_at = ? WHERE id = ?').run(nowIso(), leadId);
}

export function listEvents(userId, leadId, limit = 100) {
  return getDb().prepare('SELECT * FROM exim_events WHERE user_id = ? AND lead_id = ? ORDER BY id DESC LIMIT ?')
    .all(userId, leadId, limit);
}

export function getEximLead(userId, id) {
  const row = getDb().prepare('SELECT * FROM exim_leads WHERE id = ? AND user_id = ?').get(id, userId);
  if (!row) return null;
  const lead = rowToLead(row);
  lead.events = listEvents(userId, id);
  return lead;
}

export function listEximLeads(userId, filters = {}) {
  const db = getDb();
  const where = ['user_id = ?'];
  const params = [userId];
  const { q, status, tier, region, industry, repeat, limit = 200, offset = 0, minScore, sort = 'score' } = filters;
  if (q) {
    where.push('(company LIKE ? OR contact_name LIKE ? OR email LIKE ? OR title LIKE ? OR location LIKE ? OR country LIKE ? OR products LIKE ? OR phone LIKE ?)');
    const like = `%${q}%`;
    params.push(like, like, like, like, like, like, like, like);
  }
  if (status) { where.push('status = ?'); params.push(status); }
  if (tier) { where.push('tier = ?'); params.push(tier); }
  if (region) { where.push('region = ?'); params.push(region); }
  if (industry) { where.push("(industry LIKE ? OR products LIKE ?)"); params.push(`%${industry}%`, `%${industry}%`); }
  if (repeat === '1' || repeat === true) where.push('repeat_buyer = 1');
  if (minScore !== undefined && minScore !== null && minScore !== '') { where.push('score >= ?'); params.push(Number(minScore)); }
  // Sort: named presets (score | recent | company) or a column with dir (company|score|country|industry|status).
  const dir = filters.dir === 'asc' ? 'ASC' : 'DESC';
  const columns = { company: 'company COLLATE NOCASE', score: 'score', country: 'country COLLATE NOCASE', industry: 'industry COLLATE NOCASE', status: 'status COLLATE NOCASE', last_seen_at: 'last_seen_at', created_at: 'created_at' };
  const order = sort === 'recent' ? 'last_seen_at DESC, id DESC'
    : sort === 'score' ? 'score DESC, id DESC'
    : sort === 'company' ? (filters.dir === 'desc' ? 'company COLLATE NOCASE DESC, id DESC' : 'company COLLATE NOCASE ASC, id DESC')
    : columns[sort] ? `${columns[sort]} ${dir}, id DESC`
    : 'id DESC';
  const rows = db.prepare(`SELECT * FROM exim_leads WHERE ${where.join(' AND ')} ORDER BY ${order} LIMIT ? OFFSET ?`)
    .all(...params, Math.min(Number(limit) || 200, 5000), Math.max(Number(offset) || 0, 0));
  const total = db.prepare(`SELECT COUNT(*) AS n FROM exim_leads WHERE ${where.join(' AND ')}`).get(...params).n;
  return { leads: rows.map(rowToLead), total };
}

export function updateEximLead(userId, id, patch = {}) {
  const db = getDb();
  const existing = db.prepare('SELECT * FROM exim_leads WHERE id = ? AND user_id = ?').get(id, userId);
  if (!existing) return null;
  const fields = [];
  const params = [];
  const editable = ['company', 'contact_name', 'title', 'email', 'phone', 'website', 'company_domain', 'location', 'country', 'region', 'industry', 'products', 'linkedin', 'company_type', 'role_id', 'status', 'notes', 'tier'];
  for (const f of editable) {
    if (patch[f] !== undefined) {
      let v = patch[f];
      if (f === 'email') v = normalizeEmail(v);
      else if (f === 'phone') v = normalizePhone(v);
      else if (f === 'website') v = normalizeWebsite(v);
      else if (f === 'status' && !CRM_STATUSES.includes(v)) return { error: 'Invalid status' };
      else if (typeof v === 'string') v = cleanText(v);
      fields.push(`${f} = ?`);
      params.push(v || null);
    }
  }
  if (patch.repeat_buyer !== undefined) { fields.push('repeat_buyer = ?'); params.push(patch.repeat_buyer ? 1 : 0); }
  if (!fields.length) return { ok: true, unchanged: true };
  fields.push('updated_at = ?');
  params.push(nowIso(), id, userId);
  db.prepare(`UPDATE exim_leads SET ${fields.join(', ')} WHERE id = ? AND user_id = ?`).run(...params);
  // Re-score after a manual edit
  const row = db.prepare('SELECT * FROM exim_leads WHERE id = ?').get(id);
  const scored = scoreLead({ ...row, custom: parseJson(row.trade_json, {}), socials: parseJson(row.socials, {}) });
  db.prepare('UPDATE exim_leads SET score = ?, tier = ?, score_reasons = ?, flags = ?, role_id = COALESCE(?, role_id) WHERE id = ?')
    .run(scored.score, scored.tier, JSON.stringify(scored.reasons), JSON.stringify(scored.flags), scored.matched.role, id);
  if (patch.status && patch.status !== existing.status) {
    addEvent(userId, id, 'status', null, `${existing.status} → ${patch.status}`);
  }
  return { ok: true, lead: getEximLead(userId, id) };
}

export function deleteEximLead(userId, id) {
  const info = getDb().prepare('DELETE FROM exim_leads WHERE id = ? AND user_id = ?').run(id, userId);
  return info.changes > 0;
}

export function currentMonth(date = new Date()) {
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
}

/** KPI rollup for the dashboard. */
export function eximStats(userId, month = currentMonth()) {
  const db = getDb();
  const total = db.prepare('SELECT COUNT(*) AS n FROM exim_leads WHERE user_id = ?').get(userId).n;
  const thisMonth = db.prepare("SELECT COUNT(*) AS n FROM exim_leads WHERE user_id = ? AND substr(first_seen_at, 1, 7) = ?").get(userId, month).n;
  const seenThisMonth = db.prepare("SELECT COUNT(*) AS n FROM exim_leads WHERE user_id = ? AND substr(last_seen_at, 1, 7) = ?").get(userId, month).n;
  const channels = db.prepare(`SELECT
      SUM(CASE WHEN email IS NOT NULL AND email != '' THEN 1 ELSE 0 END) AS with_email,
      SUM(CASE WHEN phone IS NOT NULL AND phone != '' THEN 1 ELSE 0 END) AS with_phone,
      SUM(CASE WHEN (website IS NOT NULL AND website != '') OR (company_domain IS NOT NULL AND company_domain != '') THEN 1 ELSE 0 END) AS with_website,
      SUM(CASE WHEN email IS NOT NULL AND email != '' AND phone IS NOT NULL AND phone != '' THEN 1 ELSE 0 END) AS channel_complete,
      SUM(CASE WHEN role_id IS NOT NULL AND role_id != '' THEN 1 ELSE 0 END) AS decision_makers,
      SUM(CASE WHEN repeat_buyer = 1 THEN 1 ELSE 0 END) AS repeat_buyers,
      SUM(CASE WHEN status NOT IN ('new', 'disqualified') THEN 1 ELSE 0 END) AS contacted,
      SUM(CASE WHEN status IN ('replied', 'meeting', 'quoted', 'won') THEN 1 ELSE 0 END) AS replied,
      SUM(CASE WHEN tier = 'A' THEN 1 ELSE 0 END) AS tier_a
    FROM exim_leads WHERE user_id = ?`).get(userId);
  const byTier = db.prepare('SELECT tier, COUNT(*) AS n FROM exim_leads WHERE user_id = ? GROUP BY tier ORDER BY tier').all(userId);
  const byStatus = db.prepare('SELECT status, COUNT(*) AS n FROM exim_leads WHERE user_id = ? GROUP BY status ORDER BY n DESC').all(userId);
  const byRegion = db.prepare("SELECT COALESCE(region, 'unknown') AS region, COUNT(*) AS n FROM exim_leads WHERE user_id = ? GROUP BY region ORDER BY n DESC").all(userId);
  const byIndustry = db.prepare("SELECT COALESCE(NULLIF(industry, ''), 'unclassified') AS industry, COUNT(*) AS n FROM exim_leads WHERE user_id = ? GROUP BY industry ORDER BY n DESC LIMIT 12").all(userId);
  const bySource = db.prepare("SELECT COALESCE(NULLIF(source, ''), 'unknown') AS source, COUNT(*) AS n FROM exim_leads WHERE user_id = ? GROUP BY source ORDER BY n DESC LIMIT 12").all(userId);
  const runs = db.prepare('SELECT * FROM exim_runs WHERE user_id = ? ORDER BY id DESC LIMIT 10').all(userId);
  const carry = listCarryover(userId, month);
  const monthRuns = db.prepare("SELECT COALESCE(SUM(admitted), 0) AS admitted, COALESCE(SUM(found), 0) AS found, COALESCE(SUM(rejected), 0) AS rejected FROM exim_runs WHERE user_id = ? AND COALESCE(month, substr(started_at, 1, 7)) = ? AND status != 'failed'").get(userId, month);

  const pct = (n) => (total ? Math.round((n / total) * 100) : 0);
  const target = KPI_BENCHMARKS.target_leads_per_month;
  const admittedThisMonth = monthRuns.admitted + total;
  const shortfall = Math.max(0, target - thisMonth);
  const kpis = [
    { ...findKpi('leads_sourced'), value: thisMonth, kind: 'count', target },
    { ...findKpi('admission_rate'), value: pct(channels.decision_makers), kind: 'pct' },
    { ...findKpi('channel_complete'), value: pct(channels.channel_complete), kind: 'pct' },
    { ...findKpi('decision_maker_rate'), value: pct(channels.decision_makers), kind: 'pct' },
    { ...findKpi('tier_a_rate'), value: pct(channels.tier_a), kind: 'pct' },
    { ...findKpi('repeat_buyer_rate'), value: pct(channels.repeat_buyers), kind: 'pct' },
    { ...findKpi('contacted_rate'), value: pct(channels.contacted), kind: 'pct' },
    { ...findKpi('replied_rate'), value: pct(channels.replied), kind: 'pct' },
    { ...findKpi('shortfall_carried'), value: shortfall, kind: 'count' },
  ];
  const pendingSeeds = db.prepare("SELECT COUNT(*) AS n FROM exim_seeds WHERE user_id = ? AND status = 'pending'").get(userId).n;
  return {
    month,
    total, thisMonth, seenThisMonth, target, shortfall,
    admittedThisMonth, pendingSeeds,
    channels, byTier, byStatus, byRegion, byIndustry, bySource, runs, kpis, carryover: carry,
    kpi_reference: KPI_BENCHMARKS.source,
  };
}

function findKpi(id) {
  return KPI_BENCHMARKS.kpis.find((k) => k.id === id) || { id, label: id, benchmark: '' };
}

// ---------- carry-over (shortfall carried into next month's priority) ----------

export function listCarryover(userId, month = null) {
  const db = getDb();
  if (month) return db.prepare('SELECT * FROM exim_carryover WHERE user_id = ? AND month = ? ORDER BY shortfall DESC').all(userId, month);
  return db.prepare('SELECT * FROM exim_carryover WHERE user_id = ? ORDER BY month DESC, shortfall DESC LIMIT 50').all(userId);
}

/**
 * Persist the month's shortfall per segment (commodity) so the next run
 * prioritises the uncovered segments. Never relaxes the admission gate.
 */
export function recordCarryover(userId, month, target, countsBySegment) {
  const db = getDb();
  const segments = INDUSTRIES.map((i) => i.id);
  const now = nowIso();
  // Spread the monthly target across the 12 commodity segments (remainder to
  // the first segments) so per-segment shortfalls add up to the real shortfall.
  const base = Math.floor(target / segments.length);
  const remainder = target - base * segments.length;
  let totalShort = 0;
  segments.forEach((segment, idx) => {
    const segmentTarget = base + (idx < remainder ? 1 : 0);
    const admitted = countsBySegment?.[segment] || 0;
    const shortfall = Math.max(0, segmentTarget - admitted);
    totalShort += shortfall;
    db.prepare(`
      INSERT INTO exim_carryover (user_id, month, segment, target, admitted, shortfall, resolved, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?)
      ON CONFLICT(user_id, month, segment) DO UPDATE SET
        target = excluded.target, admitted = excluded.admitted, shortfall = excluded.shortfall, updated_at = excluded.updated_at
    `).run(userId, month, segment, segmentTarget, admitted, shortfall, now, now);
  });
  return totalShort;
}

export function nextPrioritySegments(userId, month) {
  // Anything uncovered in this month or an earlier month is a priority for the
  // next manual run (shortfall carried forward, gate untouched).
  const rows = getDb().prepare('SELECT month, segment, shortfall FROM exim_carryover WHERE user_id = ? AND month <= ? AND resolved = 0 AND shortfall > 0 ORDER BY month ASC, shortfall DESC LIMIT 12')
    .all(userId, month);
  return rows;
}

export function addLeadMonthsBack(userId, leadId, isoDate) {
  // Test/demo helper: backdate a lead so monthly KPI rollups can be exercised.
  getDb().prepare('UPDATE exim_leads SET first_seen_at = ?, updated_at = ? WHERE id = ? AND user_id = ?')
    .run(isoDate, isoDate, leadId, userId);
}

// ---------- CSV export ----------

export const EXIM_COLUMNS = [
  'lead_id', 'company', 'contact_name', 'title', 'role_id', 'email', 'email_type', 'phone', 'website',
  'company_domain', 'location', 'country', 'region', 'industry', 'products', 'company_type',
  'linkedin', 'socials', 'tier', 'score', 'status', 'repeat_buyer', 'source', 'source_url',
  'hs_code', 'trade_partner', 'shipment_value', 'container', 'port', 'shipment_date',
  'first_seen_at', 'last_seen_at', 'notes',
];

export function eximLeadToRow(lead) {
  const trade = lead.trade || {};
  return {
    lead_id: lead.id,
    company: lead.company || '',
    contact_name: lead.contact_name || '',
    title: lead.title || '',
    role_id: lead.role_id || '',
    email: lead.email || '',
    email_type: lead.email ? (isGenericEmail(lead.email) ? 'generic' : 'named') : '',
    phone: lead.phone || '',
    website: lead.website || (lead.company_domain ? `https://${lead.company_domain}` : ''),
    company_domain: lead.company_domain || '',
    location: lead.location || '',
    country: lead.country || '',
    region: lead.region ? (REGION_BY_ID[lead.region]?.label || lead.region) : '',
    industry: lead.industry || '',
    products: lead.products || '',
    company_type: lead.company_type || '',
    linkedin: lead.linkedin || '',
    socials: Object.entries(lead.socials || {}).map(([k, v]) => `${k}: ${v}`).join('; '),
    tier: lead.tier || '',
    score: lead.score ?? '',
    status: lead.status || '',
    repeat_buyer: lead.repeat_buyer ? 'yes' : 'no',
    source: lead.source || '',
    source_url: lead.source_url || '',
    hs_code: trade.hs_code || trade.hsn || '',
    trade_partner: trade.trade_partner || '',
    shipment_value: trade.shipment_value || trade.value_usd || '',
    container: trade.container || trade.container_type || '',
    port: trade.port || '',
    shipment_date: trade.shipment_date || '',
    first_seen_at: lead.first_seen_at || '',
    last_seen_at: lead.last_seen_at || '',
    notes: lead.notes || '',
  };
}

export function eximToCsv(leads) {
  const lines = [EXIM_COLUMNS.join(',')];
  for (const lead of leads) {
    const row = eximLeadToRow(lead);
    lines.push(EXIM_COLUMNS.map((c) => csvEscape(neutralizeFormula(row[c]))).join(','));
  }
  return '\uFEFF' + lines.join('\r\n') + '\r\n';
}

export function eximToJson(leads) {
  return JSON.stringify({ generator: 'LeadForge EXIM CRM', exported_at: nowIso(), count: leads.length, leads }, null, 2);
}

/** Import an existing LeadForge lead (from the leads table) into the EXIM CRM. */
export function importFromLeadforge(userId, jobId = null) {
  const db = getDb();
  const rows = jobId
    ? db.prepare('SELECT * FROM leads WHERE user_id = ? AND job_id = ? ORDER BY id').all(userId, jobId)
    : db.prepare('SELECT * FROM leads WHERE user_id = ? ORDER BY id').all(userId);
  let created = 0; let merged = 0; let skipped = 0;
  for (const row of rows) {
    const data = parseJson(row.data, {});
    const res = upsertLead(userId, {
      company: row.company, contact_name: row.name, title: row.title, email: row.email, phone: row.phone,
      website: data.website || data.socials?.website, company_domain: row.company_domain, location: row.location,
      industry: row.industry, linkedin: row.linkedin, source: `leadforge:${row.platform}`,
      source_url: row.source_url, custom: { ...(data.custom || {}) }, data,
    }, { source: `leadforge:${row.platform}`, source_url: row.source_url });
    if (res.action === 'created') created++;
    else if (res.action === 'merged') merged++;
    else skipped++;
  }
  audit(userId, 'exim.import.leadforge', { rows: rows.length, created, merged, skipped });
  return { total: rows.length, created, merged, skipped };
}

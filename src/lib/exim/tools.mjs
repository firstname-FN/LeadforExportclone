// Lead-export tools that complement extraction/CRM: email finder (pattern engine),
// email verifier (syntax + domain + MX, no sending), saved lists, duplicate merge.
//
// No paid API, no login, no SMTP handshake, no send. Everything works from data the
// user already has (CRM leads, pasted names) plus public DNS (MX records).

import dns from 'node:dns/promises';
import { getDb } from '../db.mjs';
import { listEximLeads, updateEximLead, addEvent } from './crm.mjs';
import { cleanText, cleanName, normalizeEmail, websiteDomain, isGenericEmail } from './normalize.mjs';

// ---------------------------------------------------------------------------
// 1. Email pattern engine
// ---------------------------------------------------------------------------

/** Split a person name into lowercase ASCII tokens; handles "First Last", "Last, First", initials. */
export function nameTokens(fullName) {
  const s = cleanText(fullName).toLowerCase()
    .replace(/\b(mr|mrs|ms|dr|prof|shri|smt|sri)\.?\s+/g, '')
    .replace(/[^a-z\s'-]/g, ' ').replace(/[’']/g, '').replace(/-/g, ' ');
  return s.split(/\s+/).filter(Boolean);
}

/** Ordered list of common corporate email local-part patterns. */
export const EMAIL_PATTERNS = [
  { id: 'first.last', label: 'first.last', build: (f, l) => (f && l ? `${f}.${l}` : '') },
  { id: 'firstlast', label: 'firstlast', build: (f, l) => `${f}${l}` },
  { id: 'first_last', label: 'first_last', build: (f, l) => (f && l ? `${f}_${l}` : '') },
  { id: 'f.last', label: 'f.last', build: (f, l) => (f && l ? `${f[0]}.${l}` : '') },
  { id: 'firstl', label: 'firstl', build: (f, l) => (f && l ? `${f}${l[0]}` : '') },
  { id: 'flast', label: 'flast', build: (f, l) => (f && l ? `${f[0]}${l}` : '') },
  { id: 'last.first', label: 'last.first', build: (f, l) => (f && l ? `${l}.${f}` : '') },
  { id: 'first', label: 'first', build: (f) => f },
  { id: 'last', label: 'last', build: (f, l) => l },
  { id: 'first.last.initial', label: 'first.last+initial', build: (f, l, m) => (f && l && m ? `${f}.${l}.${m[0]}` : '') },
];

/**
 * Infer the dominant local-part pattern from addresses already on file for a domain.
 * Returns { patternId, matched, total } or null. Example: two addresses
 * "priya.sharma@acme.com" + "ravi.kumar@acme.com" → patternId "first.last".
 */
export function inferPatternFromAddresses(addresses = [], domain = '') {
  const dom = String(domain || '').toLowerCase();
  const list = addresses
    .map((a) => normalizeEmail(typeof a === 'string' ? a : a?.email))
    .filter((a) => a && (!dom || a.endsWith(`@${dom}`)));
  if (!list.length) return null;
  const score = new Map();
  for (const email of list) {
    const local = email.split('@')[0];
    for (const p of EMAIL_PATTERNS) {
      // invert the pattern by checking structural shape
      const shape = patternShape(p.id);
      if (shape && shape.test(local)) score.set(p.id, (score.get(p.id) || 0) + 1);
    }
  }
  if (!score.size) return null;
  const [patternId, matched] = [...score.entries()].sort((a, b) => b[1] - a[1])[0];
  return { patternId, matched, total: list.length };
}

function patternShape(id) {
  switch (id) {
    case 'first.last': return /^[a-z]+\.[a-z]+$/;
    case 'firstlast': return /^[a-z]+$/;
    case 'first_last': return /^[a-z]+_[a-z]+$/;
    case 'f.last': return /^[a-z]\.[a-z]+$/;
    case 'flast': return /^[a-z][a-z]+$/;
    case 'last.first': return /^[a-z]+\.[a-z]+$/;
    case 'first': return /^[a-z]+$/;
    case 'last': return /^[a-z]+$/;
    case 'firstl': return /^[a-z]+[a-z]$/;
    default: return null;
  }
}

/**
 * Build candidate corporate emails for a person at a domain.
 * @returns {{ candidates: Array<{email,pattern,confidence}>, inferred?: object, domain: string }}
 */
export function findEmailCandidates({ fullName, domain, addressesOnFile = [], extraDomains = [] } = {}) {
  const tokens = nameTokens(fullName);
  if (!tokens.length) return { candidates: [], domain: '', error: 'A full name is required.' };
  let dom = websiteDomain(domain || '');
  if (!dom) dom = websiteDomain(`https://${String(domain || '').trim()}`);
  if (!dom) return { candidates: [], domain: '', error: 'A company domain (e.g. acme.com) is required.' };
  const first = tokens[0];
  const last = tokens.length > 1 ? tokens[tokens.length - 1] : '';
  const middle = tokens.length > 2 ? tokens[1] : '';
  const inferred = inferPatternFromAddresses(addressesOnFile, dom);
  const ordered = inferred
    ? [EMAIL_PATTERNS.find((p) => p.id === inferred.patternId), ...EMAIL_PATTERNS.filter((p) => p.id !== inferred.patternId)].filter(Boolean)
    : EMAIL_PATTERNS;

  const seen = new Set();
  const candidates = [];
  for (const p of ordered) {
    const local = p.build(first, last, middle);
    if (!local) continue;
    const email = `${local}@${dom}`;
    if (seen.has(email)) continue;
    seen.add(email);
    // Confidence: inferred pattern gets high; common patterns medium; the rest low.
    let confidence = inferred && p.id === inferred.patternId ? 'high'
      : ['first.last', 'firstlast', 'f.last', 'flast'].includes(p.id) ? 'medium' : 'low';
    if (inferred && p.id === inferred.patternId && inferred.matched >= 2) confidence = 'high';
    candidates.push({ email, pattern: p.id, confidence });
  }
  // Extra domains (e.g. a group domain the company also uses) get the top pattern only.
  for (const extra of extraDomains) {
    const ed = websiteDomain(extra);
    if (!ed || ed === dom) continue;
    const p = ordered[0];
    const local = p.build(first, last, middle);
    if (local) candidates.push({ email: `${local}@${ed}`, pattern: p.id, confidence: 'low' });
  }
  return { domain: dom, inferred: inferred || null, candidates: candidates.slice(0, 12) };
}

// ---------------------------------------------------------------------------
// 2. Email verifier (syntax + domain + MX; no SMTP, no send)
// ---------------------------------------------------------------------------

const FREE_MAIL = new Set(['gmail.com', 'yahoo.com', 'hotmail.com', 'outlook.com', 'live.com', 'icloud.com', 'aol.com', 'proton.me', 'protonmail.com', 'gmx.com', 'mail.com', 'zoho.com']);

/** Syntax check only. */
export function checkEmailSyntax(email) {
  const e = normalizeEmail(email);
  if (!e) return { ok: false, reason: 'not an email address' };
  if (e.length > 254) return { ok: false, reason: 'address too long' };
  const [local, dom] = e.split('@');
  if (!local || !dom) return { ok: false, reason: 'missing local part or domain' };
  if (local.length > 64) return { ok: false, reason: 'local part too long' };
  if (/\.\./.test(e) || local.startsWith('.') || local.endsWith('.')) return { ok: false, reason: 'misplaced dot' };
  if (!/^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+$/.test(local)) return { ok: false, reason: 'invalid character in local part' };
  if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(dom)) return { ok: false, reason: 'invalid domain' };
  return { ok: true, email: e, local, domain: dom };
}

/**
 * Verify an email address without sending anything.
 * Uses dns.resolveMx (falls back to resolveA if no MX, per RFC 5321 §5.1).
 * @returns {{email, status:'valid'|'risky'|'invalid'|'unknown', reason, checks}}
 */
export async function verifyEmail(email, { resolveMx = dns.resolveMx, resolveA = dns.resolveA } = {}) {
  const syntax = checkEmailSyntax(email);
  const checks = { syntax: syntax.ok, domain: false, mx: false, freeMail: false, catchAll: false };
  if (!syntax.ok) {
    return { email: String(email || ''), status: 'invalid', reason: `Syntax: ${syntax.reason}.`, checks };
  }
  checks.freeMail = FREE_MAIL.has(syntax.domain);
  let records = [];
  try {
    records = await resolveMx(syntax.domain);
    if (records && records.length) checks.mx = true;
  } catch (err) {
    if (err && (err.code === 'ENOTFOUND' || err.code === 'ENODATA')) {
      // No MX: an A record still makes the domain mailable under RFC 5321.
      try {
        const a = await resolveA(syntax.domain);
        if (a && a.length) { checks.domain = true; }
      } catch { /* no A record */ }
    }
  }
  if (!checks.mx && !checks.domain) {
    const code = 'NXDOMAIN';
    return {
      email: syntax.email, status: 'invalid',
      reason: 'Domain has no MX or A record — the address cannot receive mail.',
      checks, code,
    };
  }
  checks.domain = true;
  // Wildcard/catch-all detection: an MX with a single null-priority or exchange "*" is a hint only;
  // without an SMTP handshake we can't confirm catch-all, so report it only when the MX literally points at a wildcard.
  const exch = records.map((r) => String(r.exchange || '').replace(/\.$/, '').toLowerCase()).filter((x) => x);
  if (exch.some((x) => x === '*' || x.startsWith('*.'))) checks.catchAll = true;

  if (checks.catchAll) {
    return { email: syntax.email, status: 'risky', reason: 'Domain advertises a wildcard MX (catch-all); the mailbox itself cannot be confirmed without sending.', checks };
  }
  return {
    email: syntax.email, status: 'valid',
    reason: checks.mx ? 'Domain has valid MX records — the mailbox domain can receive mail.' : 'Domain has an A record (no MX); mail may be accepted.',
    checks,
  };
}

/** Verify a batch (dedupes and limits concurrency to be polite to DNS). */
export async function verifyEmailBatch(emails = [], { concurrency = 4, resolveMx, resolveA } = {}) {
  const unique = [...new Set(emails.map((e) => normalizeEmail(e)).filter(Boolean))];
  const out = [];
  let i = 0;
  const workers = Array.from({ length: Math.max(1, Math.min(concurrency, unique.length || 1)) }, async () => {
    while (i < unique.length) {
      const my = unique[i++];
      out.push(await verifyEmail(my, { resolveMx, resolveA }));
    }
  });
  await Promise.all(workers);
  return out.sort((a, b) => unique.indexOf(a.email) - unique.indexOf(b.email));
}

// ---------------------------------------------------------------------------
// 3. Saved lists
// ---------------------------------------------------------------------------

export function listLists(userId) {
  const db = getDb();
  return db.prepare(`
    SELECT l.*, (SELECT COUNT(*) FROM exim_list_members m WHERE m.list_id = l.id) AS member_count
    FROM exim_lists l WHERE l.user_id = ? ORDER BY l.updated_at DESC
  `).all(userId);
}

export function getList(userId, listId) {
  const db = getDb();
  const list = db.prepare('SELECT * FROM exim_lists WHERE id = ? AND user_id = ?').get(listId, userId);
  if (!list) return null;
  const leads = db.prepare(`
    SELECT e.* FROM exim_list_members m JOIN exim_leads e ON e.id = m.lead_id
    WHERE m.list_id = ? AND e.user_id = ? ORDER BY m.added_at DESC
  `).all(listId, userId);
  return { list, leads };
}

export function createList(userId, { name, description = '' } = {}) {
  const clean = cleanText(name).slice(0, 120);
  if (!clean) return { error: 'A list name is required.' };
  const db = getDb();
  const now = new Date().toISOString();
  const res = db.prepare('INSERT INTO exim_lists (user_id, name, description, created_at, updated_at) VALUES (?, ?, ?, ?, ?)')
    .run(userId, clean, cleanText(description).slice(0, 400), now, now);
  return { id: Number(res.lastInsertRowid), name: clean };
}

export function deleteList(userId, listId) {
  const db = getDb();
  const res = db.prepare('DELETE FROM exim_lists WHERE id = ? AND user_id = ?').run(listId, userId);
  return res.changes > 0;
}

export function addLeadsToList(userId, listId, leadIds = []) {
  const db = getDb();
  const owned = db.prepare('SELECT id FROM exim_lists WHERE id = ? AND user_id = ?').get(listId, userId);
  if (!owned) return { error: 'List not found.' };
  const valid = leadIds.map(Number).filter((n) => Number.isFinite(n));
  if (!valid.length) return { error: 'No lead IDs supplied.' };
  const now = new Date().toISOString();
  let added = 0;
  const stmt = db.prepare(`
    INSERT INTO exim_list_members (list_id, lead_id, added_at)
    SELECT ?, id, ? FROM exim_leads WHERE id = ? AND user_id = ?
    ON CONFLICT(list_id, lead_id) DO NOTHING
  `);
  for (const id of valid) {
    const r = stmt.run(listId, now, id, userId);
    if (r.changes > 0) added++;
  }
  db.prepare('UPDATE exim_lists SET updated_at = ? WHERE id = ?').run(now, listId);
  return { added, total: valid.length };
}

export function removeLeadsFromList(userId, listId, leadIds = []) {
  const db = getDb();
  const owned = db.prepare('SELECT id FROM exim_lists WHERE id = ? AND user_id = ?').get(listId, userId);
  if (!owned) return { error: 'List not found.' };
  const ids = leadIds.map(Number).filter((n) => Number.isFinite(n));
  if (!ids.length) return { removed: 0 };
  const stmt = db.prepare('DELETE FROM exim_list_members WHERE list_id = ? AND lead_id = ?');
  let removed = 0;
  for (const id of ids) removed += stmt.run(listId, id).changes;
  db.prepare('UPDATE exim_lists SET updated_at = ? WHERE id = ?').run(new Date().toISOString(), listId);
  return { removed };
}

// ---------------------------------------------------------------------------
// 4. Duplicate merge (dry-run by default)
// ---------------------------------------------------------------------------

/**
 * Find clusters of likely-duplicate CRM leads (same domain, or same email, or
 * same normalised company + country) and report them. With apply:true, merge
 * each cluster into the oldest lead, filling only missing fields, and repoint
 * list membership.
 */
export function mergeDuplicates(userId, { apply = false } = {}) {
  const db = getDb();
  const { leads } = listEximLeads(userId, { limit: 5000, sort: 'company' });
  const emailDomain = (email) => { const e = normalizeEmail(email); return e ? e.split('@')[1] : ''; };
  const keyFor = (l) => {
    const dom = (l.company_domain || websiteDomain(l.website || '') || emailDomain(l.email) || '').toLowerCase();
    if (dom && !FREE_MAIL.has(dom)) return `dom:${dom}`;
    if (l.email) return `email:${normalizeEmail(l.email)}`;
    const c = cleanText(l.company).toLowerCase().replace(/[^a-z0-9]+/g, '');
    if (c) return `co:${c}${l.country ? `:${cleanText(l.country).toLowerCase()}` : ''}`;
    return null;
  };
  const groups = new Map();
  for (const l of leads) {
    const k = keyFor(l);
    if (!k) continue;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(l);
  }
  const clusters = [];
  for (const [key, members] of groups.entries()) {
    if (members.length < 2) continue;
    // Oldest lead (lowest id) is the keeper; the rest merge into it.
    members.sort((a, b) => a.id - b.id);
    const [keeper, ...dupes] = members;
    const fieldsToFill = {};
    const fillable = ['email', 'phone', 'website', 'company_domain', 'contact_name', 'title', 'location', 'country', 'region', 'industry', 'products', 'linkedin', 'company_type', 'role_id', 'notes'];
    for (const f of fillable) {
      if (!keeper[f]) {
        const donor = dupes.find((d) => d[f]);
        if (donor) fieldsToFill[f] = donor[f];
      }
    }
    const socials = { ...(keeper.socials || {}) };
    for (const d of dupes) for (const [k, v] of Object.entries(d.socials || {})) if (v && !socials[k]) socials[k] = v;
    clusters.push({
      key, keeperId: keeper.id, keeperCompany: keeper.company || keeper.contact_name || `#${keeper.id}`,
      duplicateIds: dupes.map((d) => d.id), duplicateCompanies: dupes.map((d) => d.company || d.contact_name || `#${d.id}`),
      fieldsToFill, socials, mergedScore: Math.max(...members.map((m) => m.score || 0)),
    });
  }
  if (!apply) return { dryRun: true, scanned: leads.length, clusters };

  let merged = 0;
  const touchedLeadIds = [];
  const socialStmt = db.prepare('UPDATE exim_leads SET socials = ? WHERE id = ? AND user_id = ?');
  const scoreStmt = db.prepare('UPDATE exim_leads SET score = ? WHERE id = ? AND user_id = ?');
  for (const c of clusters) {
    // Fill only fields the keeper is missing (updateEximLead ignores unknown keys).
    if (Object.keys(c.fieldsToFill).length) updateEximLead(userId, c.keeperId, c.fieldsToFill);
    if (Object.keys(c.socials).length) socialStmt.run(JSON.stringify(c.socials), c.keeperId, userId);
    if (c.mergedScore > 0) scoreStmt.run(c.mergedScore, c.keeperId, userId);
    for (const dupId of c.duplicateIds) {
      // Move list membership to the keeper, then drop the duplicate.
      db.prepare('INSERT INTO exim_list_members (list_id, lead_id, added_at) SELECT list_id, ?, added_at FROM exim_list_members WHERE lead_id = ? ON CONFLICT(list_id, lead_id) DO NOTHING')
        .run(c.keeperId, dupId);
      db.prepare('DELETE FROM exim_list_members WHERE lead_id = ?').run(dupId);
      addEvent(userId, c.keeperId, 'merge', null, `Merged duplicate lead #${dupId} into this record.`);
      const del = db.prepare('DELETE FROM exim_leads WHERE id = ? AND user_id = ?').run(dupId, userId);
      merged += del.changes;
    }
    touchedLeadIds.push(c.keeperId);
  }
  return { dryRun: false, scanned: leads.length, clusters: clusters.length, merged, touchedLeadIds };
}


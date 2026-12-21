// Bulk lead tools + association-directory extraction for the EXIM add-on.
//
// Everything here is additive and reuses the existing building blocks:
//   • tools.findEmailCandidates / tools.verifyEmail (pattern engine + DNS check)
//   • importers.importRows (the same admission gate: email/phone → lead, else seed)
//   • crm.updateEximLead / addEvent (fill only missing fields, audit trail)
//   • discovery.parseDirectoryHtml / discovery.httpText (robots-respecting fetch)
//
// No paid API, no SMTP handshake, no email sending, no login-wall bypass.
// "Obfuscated" emails are addresses a site owner wrote in a human-readable
// form ([at] / (dot) / "at … dot …") on a public page — they are decoded
// locally from text the user already has, never harvested by bypassing a gate.

import dns from 'node:dns/promises';
import { parseHTML } from 'linkedom';
import { getDb, nowIso, audit } from '../db.mjs';
import {
  checkEmailSyntax, verifyEmail, verifyEmailBatch, findEmailCandidates,
} from './tools.mjs';
import { listEximLeads, updateEximLead, addEvent } from './crm.mjs';
import { importRows } from './importers.mjs';
import {
  parseDirectoryHtml, extractLabelledPerson, httpText, USER_AGENT,
} from './discovery.mjs';
import { detectCountry, INDUSTRY_BY_ID } from './taxonomy.mjs';
import {
  cleanText, normalizeEmail, normalizePhone, normalizeWebsite, websiteDomain, isFreeMailDomain, isGenericEmail,
} from './normalize.mjs';
import { ASSOCIATION_BY_ID, ASSOCIATIONS } from './associations.mjs';

const IMAGE_TLDS = /\.(png|jpe?g|gif|svg|webp|ico|css|js|woff2?|ttf|mp4|pdf)$/i;

// ---------------------------------------------------------------------------
// 1. Obfuscated / "organic" emails — decoding and safe re-obfuscation
// ---------------------------------------------------------------------------

const AT_MARK = String.raw`(?:\s*(?:\[|\{|<)\s*at\s*(?:\]|\}|>)\s*|\s*\(\s*at\s*\)\s*|＠|\s*@\s*|\s+at\s+)`;
const DOT_MARK = String.raw`(?:\s*(?:\[|\{|<)\s*(?:dot|\.)\s*(?:\]|\}|>)\s*|\s*\(\s*(?:dot|\.)\s*\)\s*|．|\s*\.\s*|\s+dot\s+)`;
const LABEL = String.raw`[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?`;
const LOCAL = String.raw`[A-Za-z0-9](?:[A-Za-z0-9._%+'-]*[A-Za-z0-9])?`;
const OBFUSCATED_RE = new RegExp(
  String.raw`(?<![A-Za-z0-9._%+-])(${LOCAL}${AT_MARK}${LABEL}(?:${DOT_MARK}${LABEL})*${DOT_MARK}[A-Za-z]{2,24})(?![A-Za-z0-9])`,
  'gi',
);
const PLAIN_EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,24}/g;

/** Undo the common ways a public page hides an address from naive scrapers. */
export function deobfuscateText(text) {
  let s = String(text || '');
  // HTML entities (&#64; &#x40; &commat; &#46; &period;) and invisible characters.
  s = s.replace(/&#x([0-9a-f]+);/gi, (_, h) => safeFromCode(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => safeFromCode(parseInt(d, 10)))
    .replace(/&commat;/gi, '@').replace(/&period;/gi, '.')
    .replace(/[\u200B-\u200D\uFEFF\u00AD\u2060]/g, '');
  // Full-width ASCII (e.g. ＠ ．) → normal ascii.
  s = s.replace(/[\uFF01-\uFF5E]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xFEE0));
  return s;
}

function safeFromCode(code) {
  try { return Number.isFinite(code) ? String.fromCodePoint(code) : ''; } catch { return ''; }
}

function decodeMatch(raw) {
  return String(raw)
    .replace(new RegExp(AT_MARK, 'gi'), '@')
    .replace(new RegExp(DOT_MARK, 'gi'), '.')
    .replace(/\s+/g, '')
    .toLowerCase();
}

/**
 * Pull every email address out of free text, including addresses written as
 * "sales [at] acme [dot] com", "sales(at)acme(dot)com", "sales at acme dot com",
 * "sales@acme.com" or full-width variants.
 * @returns {{ emails: Array<{email, raw, obfuscated, index}>, text: string }}
 */
export function decodeObfuscatedEmails(text) {
  const original = String(text || '');
  const cleaned = deobfuscateText(original);
  const hits = [];
  const seen = new Map();
  for (const m of cleaned.matchAll(OBFUSCATED_RE)) {
    const raw = m[0];
    const email = normalizeEmail(decodeMatch(raw));
    if (!email || IMAGE_TLDS.test(email)) continue;
    const syntax = checkEmailSyntax(email);
    if (!syntax.ok) continue;
    // Word-form "at … dot …" is how English prose reads too, so it must look
    // like a genuine address: a real TLD and no stopword as a label. This is
    // what keeps "we met at the dot com era" from becoming met@the.com.
    if (/\s(?:at|dot)\s/i.test(raw) && !looksLikeWordFormEmail(email)) continue;
    // "Obfuscated" means the address does not appear verbatim in the source.
    const obfuscated = !original.toLowerCase().includes(email);
    const prev = seen.get(email);
    if (prev) {
      if (obfuscated && !prev.obfuscated) { prev.obfuscated = true; prev.raw = raw; prev.decoded_from = cleaned.slice(Math.max(0, (m.index || 0) - 30), (m.index || 0) + raw.length + 30).trim(); }
      continue;
    }
    const entry = {
      email, raw, obfuscated, index: m.index || 0,
      decoded_from: obfuscated ? cleaned.slice(Math.max(0, (m.index || 0) - 30), (m.index || 0) + raw.length + 30).trim() : '',
    };
    seen.set(email, entry);
    hits.push(entry);
  }
  hits.sort((a, b) => a.index - b.index);
  return { emails: hits, text: cleaned };
}

// A stopword check for word-form matches (the label filter above).
const STOP_LABELS = new Set(['the', 'a', 'an', 'and', 'or', 'of', 'to', 'in', 'on', 'for', 'is', 'it', 'my', 'our', 'your', 'this', 'that', 'with', 'from', 'by', 'as', 'be', 'we', 'you', 'they', 'he', 'she', 'their', 'there', 'then', 'than', 'but', 'not', 'no']);

/** Word-form "name at domain dot tld": require a real TLD and no stopword labels. */
function looksLikeWordFormEmail(email) {
  const [local, domain] = email.split('@');
  if (!local || !domain) return false;
  const tld = domain.split('.').pop();
  if (!KNOWN_TLDS.has(tld)) return false;
  return !email.split(/[.@]/).some((l) => STOP_LABELS.has(l));
}

// Common public TLDs — used only to reject accidental prose in word-form matches.
const KNOWN_TLDS = new Set(('com org net edu gov mil int co uk us ca au nz ie fr de es it nl be at ch se no dk fi pl pt cz sk hu ro bg gr tr ru ua by kz cn hk tw sg my th vn id ph jp kr in pk bd lk np ae sa qa kw om bh eg ma ng gh ke tz ug za zm zw br mx ar cl pe co ec ve il jo lb iq ir af mm kh la mn kz uz ge am az md al hr rs ba si lt lv ee is lu mt cy ng' + ' biz info name pro mobi asia xyz online site tech store shop app dev cloud live news today world global export imports trade group company ltd llc inc email mail co').split(/\s+/));

/** Plain (non-obfuscated) addresses in text, normalised and filtered. */
export function plainEmails(text) {
  const out = [];
  const seen = new Set();
  for (const raw of String(text || '').match(new RegExp(PLAIN_EMAIL_RE.source, 'g')) || []) {
    const email = normalizeEmail(raw);
    if (!email || IMAGE_TLDS.test(email) || seen.has(email)) continue;
    if (!checkEmailSyntax(email).ok) continue;
    seen.add(email);
    out.push(email);
  }
  return out;
}

/**
 * Parse a pasted list (one email per line; names, CSV cells and labels are
 * fine) into unique valid addresses plus what was ignored.
 */
export function parseEmailList(input) {
  const text = Array.isArray(input) ? input.join('\n') : String(input || '');
  const { emails: decoded } = decodeObfuscatedEmails(text);
  const valid = [];
  const seen = new Set();
  const invalid = [];
  for (const hit of decoded) {
    if (seen.has(hit.email)) continue;
    seen.add(hit.email);
    valid.push(hit.email);
  }
  // Tokens that look like an attempted address but do not parse. A bare
  // "nope@" or "a@b" is reported too — it is what the user pasted, and they
  // need to know it was dropped.
  for (const tok of text.split(/[\s,;<>"']+/)) {
    const cleanedTok = tok.replace(/^[(\[]+|\)+$|\]+$|[.,;:]+$/g, '');
    if (!cleanedTok || !/@|\(at\)|\[at\]/i.test(cleanedTok)) continue;
    const email = normalizeEmail(cleanedTok.replace(/\(at\)|\[at\]/gi, '@').replace(/\(dot\)|\[dot\]/gi, '.'));
    if (email && seen.has(email)) continue;
    if (!email || !checkEmailSyntax(email).ok) invalid.push(cleanedTok.slice(0, 80));
  }
  return { emails: valid, count: valid.length, invalid: [...new Set(invalid)].slice(0, 50), obfuscatedFound: decoded.filter((d) => d.obfuscated).length };
}

/** Mask an address for safe sharing: "rohan.mehta@acme.com" → "r***@acme.com". */
export function maskEmail(email, style = 'mask') {
  const e = normalizeEmail(email);
  if (!e) return '';
  const [local, domain] = e.split('@');
  if (style === 'hint') return `${local} [at] ${domain.replace(/\./g, ' [dot] ')}`;
  const head = local.slice(0, 1);
  return `${head}***@${domain}`;
}

export function maskEmails(emails = [], style = 'mask') {
  return emails.map((e) => maskEmail(e, style));
}

// ---------------------------------------------------------------------------
// 2. Bulk verify
// ---------------------------------------------------------------------------

// The sample resolver is only used when the sandbox has no DNS at all, so the
// screen still demonstrates the flow. Rows are labelled `sample` and the UI
// says so plainly — nothing produced this way is presented as verified.
const SAMPLE_GOOD = new Set(['acmeexports.com', 'gulfspice.ae', 'sunriseimports.co.uk', 'kaverispice.in', 'nordicroasters.se']);

export function sampleVerifyRows(emails = []) {
  return [...new Set(emails.map((e) => normalizeEmail(e)).filter(Boolean))].map((email) => {
    const syntax = checkEmailSyntax(email);
    if (!syntax.ok) return { email: String(email), status: 'invalid', reason: `Syntax: ${syntax.reason}.`, checks: { syntax: false, domain: false, mx: false, freeMail: false, catchAll: false }, sample: true };
    const domain = syntax.domain;
    if (SAMPLE_GOOD.has(domain)) {
      return { email: syntax.email, status: 'valid', reason: 'Sample: domain looks deliverable (MX present in sample data).', checks: { syntax: true, domain: true, mx: true, freeMail: false, catchAll: false }, sample: true };
    }
    if (/example|test|catchall|sample/.test(domain)) {
      return { email: syntax.email, status: 'risky', reason: 'Sample: domain resembles a catch-all/test domain.', checks: { syntax: true, domain: true, mx: true, freeMail: false, catchAll: true }, sample: true };
    }
    return { email: syntax.email, status: 'invalid', reason: 'Sample: no MX or A record in sample data.', checks: { syntax: true, domain: false, mx: false, freeMail: false, catchAll: false }, sample: true };
  });
}

/** True when a public DNS MX lookup for `domain` (a real domain from the batch) succeeds. */
export async function dnsAvailable({ resolveMx = dns.resolveMx, domain = 'gmail.com' } = {}) {
  try {
    const res = await resolveMx(domain || 'gmail.com');
    return Array.isArray(res) && res.length > 0 || (typeof res === 'string' && res.length > 0);
  } catch { return false; }
}

function summariseVerify(rows) {
  const summary = { total: rows.length, valid: 0, invalid: 0, risky: 0, unknown: 0, freeMail: 0, byDomain: {} };
  for (const r of rows) {
    if (r.status === 'valid') summary.valid++;
    else if (r.status === 'invalid') summary.invalid++;
    else if (r.status === 'risky') summary.risky++;
    else summary.unknown++;
    if (r.checks?.freeMail) summary.freeMail++;
    const dom = String(r.email || '').split('@')[1] || '';
    if (dom) {
      summary.byDomain[dom] = summary.byDomain[dom] || { valid: 0, invalid: 0, risky: 0, total: 0 };
      summary.byDomain[dom].total++;
      if (r.status === 'valid') summary.byDomain[dom].valid++;
      else if (r.status === 'invalid') summary.byDomain[dom].invalid++;
      else if (r.status === 'risky') summary.byDomain[dom].risky++;
    }
  }
  return summary;
}

/** Verify many addresses (DNS only — no sending), with per-domain tolerance. */
export async function verifyBulk(emails = [], { concurrency = 6, resolveMx, resolveA } = {}) {
  const raw = Array.isArray(emails) ? emails : parseEmailList(emails).emails;
  const list = [];
  const badRows = [];
  for (const item of raw) {
    const norm = normalizeEmail(String(item ?? ''));
    if (!norm || !checkEmailSyntax(norm).ok) {
      const syntax = checkEmailSyntax(norm);
      badRows.push({
        email: String(item ?? ''), status: 'invalid',
        reason: `Syntax: ${syntax.reason || 'not an email address'}.`,
        checks: { syntax: false, domain: false, mx: false, freeMail: false, catchAll: false },
      });
      continue;
    }
    list.push(norm);
  }
  const results = [...await verifyEmailBatch(list, { concurrency, resolveMx, resolveA }), ...badRows];
  return { rows: results, summary: summariseVerify(results), sample: false };
}

/**
 * Like verifyBulk, but checks that public DNS answers at all first. With no
 * DNS (offline sandbox) it returns clearly-labelled sample rows instead of
 * misreporting every address as "no MX record".
 */
export async function verifyBulkSafe(emails = [], { concurrency = 6, resolveMx, resolveA, max = 1000 } = {}) {
  const parsed = Array.isArray(emails) ? parseEmailList(emails.join('\n')) : parseEmailList(emails);
  const list = parsed.emails.slice(0, max);
  // Malformed tokens ("bad@", "a(at)nowhere") are still reported, as invalid
  // rows, so the summary total matches what the user pasted.
  const badRows = (parsed.invalid || []).slice(0, 200).map((tok) => {
    const syntax = checkEmailSyntax(normalizeEmail(String(tok).replace(/\(at\)|\[at\]/gi, '@').replace(/\(dot\)|\[dot\]/gi, '.')));
    return {
      email: String(tok), status: 'invalid',
      reason: `Syntax: ${syntax.reason || 'not an email address'}.`,
      checks: { syntax: false, domain: false, mx: false, freeMail: false, catchAll: false },
    };
  });
  if (!list.length) return { rows: badRows, summary: summariseVerify(badRows), sample: false, empty: badRows.length === 0 };
  const up = await dnsAvailable({ resolveMx: resolveMx || dns.resolveMx, domain: list[0].split('@')[1] });
  if (!up) {
    const rows = [...sampleVerifyRows(list), ...badRows];
    return { rows, summary: summariseVerify(rows), sample: true };
  }
  const out = await verifyBulk(list, { concurrency, resolveMx, resolveA });
  out.rows = [...out.rows, ...badRows];
  out.summary = summariseVerify(out.rows);
  return out;
}

/**
 * Write verification results back onto CRM leads that already use the address
 * (metadata only — never overwrites a field the user filled in). Returns the
 * number of CRM records annotated.
 */
export function annotateVerification(userId, rows = []) {
  const db = getDb();
  const find = db.prepare('SELECT id, data_json FROM exim_leads WHERE user_id = ? AND lower(email) = ? ORDER BY id');
  const update = db.prepare('UPDATE exim_leads SET data_json = ?, updated_at = ? WHERE id = ? AND user_id = ?');
  let matched = 0;
  for (const r of rows) {
    const email = normalizeEmail(r.email);
    if (!email) continue;
    for (const lead of find.all(userId, email)) {
      let data = {};
      try { data = lead.data_json ? JSON.parse(lead.data_json) : {}; } catch { data = {}; }
      data.bulk_verify = { status: r.status, reason: r.reason || '', checks: r.checks || {}, checked_at: nowIso() };
      update.run(JSON.stringify(data), nowIso(), lead.id, userId);
      addEvent(userId, lead.id, 'verify', null, `Bulk verification: ${r.status}${r.reason ? ` — ${r.reason}` : ''}`);
      matched++;
    }
  }
  return matched;
}

// ---------------------------------------------------------------------------
// 3. Bulk find emails for many people
// ---------------------------------------------------------------------------

function normaliseDomain(value) {
  const s = cleanText(value);
  if (!s) return '';
  if (/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(s)) return s.split('@')[1].toLowerCase();
  return websiteDomain(s) || (s.includes('.') && !s.includes(' ') ? s.toLowerCase().replace(/^www\./, '') : '');
}

/**
 * Parse rows of "full name, company domain". Accepts CSV (with or without a
 * header row), tab or pipe separated lines, or "Name <email>" lines (domain
 * taken from the email). `defaultDomain` fills in when the row has none.
 * @returns {{ rows: Array<{fullName, domain, raw}>, skipped: Array<{raw, reason}> }}
 */
export function parseFindRows(input, { defaultDomain = '' } = {}) {
  const text = Array.isArray(input) ? input.join('\n') : String(input || '');
  const rows = [];
  const skipped = [];
  const fallbackDomain = normaliseDomain(defaultDomain);
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    if (i === 0 && /^(full[ _-]?name|name|contact|person)\b/i.test(raw) && /(company[ _-]?domain|domain|website|company)\b/i.test(raw)) continue;
    const cells = raw.includes('\t') ? raw.split('\t') : raw.includes('|') ? raw.split('|') : raw.includes(',') ? raw.split(',') : [raw];
    let fullName = cleanText(cells[0] || '');
    let domain = normaliseDomain(cells[1] || '');
    if (!domain) {
      const emailInRow = (raw.match(new RegExp(PLAIN_EMAIL_RE.source)) || [])[0];
      if (emailInRow) domain = normalizeEmail(emailInRow).split('@')[1] || '';
    }
    if (!domain) domain = fallbackDomain;
    if (!fullName) { skipped.push({ raw, reason: 'no name' }); continue; }
    if (!domain || !/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(domain)) { skipped.push({ raw, reason: 'no valid company domain' }); continue; }
    if (isFreeMailDomain(domain)) { skipped.push({ raw, reason: 'free-mail domain — no company pattern to infer' }); continue; }
    rows.push({ fullName, domain, raw });
  }
  return { rows, skipped };
}

/**
 * Named corporate addresses already in the CRM, grouped by domain. Generic
 * mailboxes (info@, sales@, procurement@…) are excluded: they say nothing about
 * how a person's address is formed and would otherwise "teach" the pattern
 * engine a misleading shape.
 */
export function addressesByDomain(userId) {
  const { leads } = listEximLeads(userId, { limit: 5000 });
  const map = new Map();
  for (const l of leads) {
    if (!l.email || isGenericEmail(l.email)) continue;
    const d = normalizeEmail(l.email).split('@')[1] || '';
    if (!d || isFreeMailDomain(d)) continue;
    if (!map.has(d)) map.set(d, []);
    map.get(d).push({ email: l.email });
  }
  return { map, leads };
}

async function mapWithConcurrency(items, limit, fn) {
  const out = new Array(items.length);
  let i = 0;
  const workers = Array.from({ length: Math.max(1, Math.min(limit, items.length || 1)) }, async () => {
    while (i < items.length) {
      const idx = i++;
      out[idx] = await fn(items[idx], idx);
    }
  });
  await Promise.all(workers);
  return out;
}

/**
 * For each {fullName, domain} row: generate pattern candidates (inferred from
 * colleagues already on file), optionally verify the top candidate via DNS,
 * and optionally fill the matching CRM lead's missing email.
 */
export async function findBulk(userId, input, {
  defaultDomain = '', verify = false, apply = false, concurrency = 4, maxRows = 250,
  resolveMx, resolveA,
} = {}) {
  const parsed = Array.isArray(input) ? { rows: input, skipped: [] } : parseFindRows(input, { defaultDomain });
  const rowsIn = parsed.rows.slice(0, maxRows);
  const skipped = [...(parsed.skipped || [])];
  if (parsed.rows.length > maxRows) skipped.push({ raw: `…${parsed.rows.length - maxRows} more row(s) not processed (limit ${maxRows} per batch)`, reason: 'batch limit' });
  const { map: byDomain, leads } = addressesByDomain(userId);

  let canVerify = verify;
  if (verify) canVerify = await dnsAvailable({ resolveMx: resolveMx || dns.resolveMx, domain: rowsIn[0]?.domain });

  const results = await mapWithConcurrency(rowsIn, concurrency, async (row) => {
    const found = findEmailCandidates({ fullName: row.fullName, domain: row.domain, addressesOnFile: byDomain.get(row.domain) || [] });
    if (found.error) return { ...row, error: found.error, candidates: [] };
    const candidates = found.candidates || [];
    let verified = null;
    if (canVerify && candidates.length) {
      // Verify the single best candidate (highest confidence, first in order).
      const top = candidates[0];
      verified = await verifyEmail(top.email, { resolveMx, resolveA });
    }
    let applied = null;
    if (apply && candidates.length && (!verify || verified?.status === 'valid')) {
      applied = applyFoundEmail(userId, leads, row, candidates[0]);
    }
    return {
      fullName: row.fullName, domain: row.domain, inferred: found.inferred || null,
      candidates, verified, applied, raw: row.raw,
    };
  });

  const summary = {
    rows: results.length,
    skipped: skipped.length,
    withCandidates: results.filter((r) => r.candidates?.length).length,
    inferredFromCrm: results.filter((r) => r.inferred).length,
    verified: results.filter((r) => r.verified).length,
    valid: results.filter((r) => r.verified?.status === 'valid').length,
    applied: results.filter((r) => r.applied?.applied).length,
    dnsChecked: canVerify,
  };
  return { rows: results, skipped, summary };
}

/** Fill the missing email on a matching CRM lead (same domain; name matches if both have one). */
function applyFoundEmail(userId, leads, row, candidate) {
  const nameLc = cleanText(row.fullName).toLowerCase();
  const lastName = nameLc.split(/\s+/).pop() || '';
  const match = leads.find((l) => {
    if (l.email) return false;
    const dom = (l.company_domain || websiteDomain(l.website || '')).toLowerCase();
    if (dom !== row.domain) return false;
    const cn = cleanText(l.contact_name || '').toLowerCase();
    return !cn || cn === nameLc || (lastName && cn.includes(lastName));
  });
  if (!match) return { applied: false, reason: 'no CRM lead with a missing email for this person/domain' };
  updateEximLead(userId, match.id, { email: candidate.email });
  addEvent(userId, match.id, 'email_found', null, `Bulk find filled email (${candidate.pattern}, ${candidate.confidence} confidence): ${candidate.email}`);
  return { applied: true, leadId: match.id, email: candidate.email };
}

// ---------------------------------------------------------------------------
// 4. Organic (obfuscated) lead extraction from pasted text / saved pages
// ---------------------------------------------------------------------------

const ORG_SUFFIX = /\b(ltd|limited|llc|l\.l\.c|inc|incorporated|corp|corporation|co|company|gmbh|b\.?v|s\.?a|s\.?r\.?l|pvt|private|plc|group|holdings?|trading|traders|imports?|importers?|exports?|exporters?|foods?|spices?|rice|pulses|tea|coffee|mills?|distributors?|distribution|wholesale|supply|supplies|industries|industrial|enterprises?|international|brothers?|& ?co|sons)\b/i;

function looksLikeOrgName(name) {
  const n = cleanText(name);
  if (n.length < 2 || n.length > 120) return false;
  if (/^\d+$/.test(n)) return false;
  // Years, date ranges, report titles and "list of …" headers are not companies.
  if (/^(?:19|20)\d{2}\b/.test(n)) return false;
  if (/^\d{1,2}[-/]\d{1,2}[-/]\d{2,4}\b/.test(n)) return false;
  if (/^(home|about|contact us?|login|log in|sign in|sign up|register|join|search|menu|skip|next|previous|back|privacy|terms|cookies?|sitemap|faq|news|events?|members?|member login|read more|read profile|view profile|view all|show all|filter|browse|share|print|email|phone|address|website|linkedin|twitter|facebook|directory|listing|association|federation|council|chamber|board|authority|ministry|government|report|annual report|list of|top \d+|page \d+|results?)\b/i.test(n)) return false;
  if (/^[\d\s.,:;()\-+/#]+$/.test(n)) return false;
  if (/\b(report|directory|listing|newsletter|press release|privacy policy|terms of|annual)\b/i.test(n)) return false;
  return ORG_SUFFIX.test(n) || /^[A-Z][A-Za-z&.'-]+(?:\s+[A-Z0-9][A-Za-z&.'()/-]*){0,5}$/.test(n);
}

const PHONE_RE = /(?:\+\d{1,3}[\s.-]?)?(?:\(\d{1,4}\)[\s.-]?)?\d(?:[\d\s().-]{6,}\d)/g;

/** Best phone-looking string in text; rejects years, date ranges and long ids. */
export function bestPhone(text) {
  const src = String(text || '');
  const candidates = [];
  for (const m of src.matchAll(PHONE_RE)) {
    const raw = m[0].trim();
    if (/^(?:19|20)\d{2}\s*[-–—]\s*(?:19|20)\d{2}$/.test(raw)) continue;
    const digits = raw.replace(/\D/g, '');
    if (digits.length < 8 || digits.length > 15) continue;
    let score = 0;
    if (raw.startsWith('+')) score += 3;
    if (/^(?:phone|tel|telephone|mobile|mob|call|whatsapp|contact)\b/i.test(src.slice(Math.max(0, m.index - 16), m.index).trimStart())) score += 3;
    if (/^(?:91|1|44|971|966|65|61|33|49|39|34|31|32|46|47|48|254|27|234|92|880|94)\d/.test(digits) && raw.startsWith('+')) score += 1;
    candidates.push({ raw, digits, score });
  }
  candidates.sort((a, b) => b.score - a.score);
  for (const c of candidates) {
    const norm = normalizePhone(c.raw);
    if (norm.replace(/\D/g, '').length >= 8) return norm;
  }
  return '';
}

const SOCIAL_DOMAINS = /linkedin\.com|facebook\.com|twitter\.com|x\.com|instagram\.com|youtube\.com|pinterest\.com|wa\.me|whatsapp\.com/i;

function findUrls(text) {
  const urls = [];
  for (const m of String(text || '').matchAll(/\b(?:https?:\/\/|www\.)[^\s<>"')\]]+/gi)) {
    const u = m[0].replace(/[.,;:]+$/, '');
    urls.push(u);
  }
  return urls;
}

function firstWebsite(text, emailDomain = '') {
  const urls = findUrls(text).filter((u) => !SOCIAL_DOMAINS.test(u));
  for (const u of urls) {
    const site = normalizeWebsite(u);
    if (site && !IMAGE_TLDS.test(site)) return site;
  }
  // Bare domains printed without a scheme ("www.acme.com", "acmeexports.in"):
  // only accept when the TLD is a common one so version strings and decimals
  // are never mistaken for a site.
  const COMMON_TLD = 'com|net|org|co|uk|ae|in|io|biz|info|eu|de|fr|it|es|nl|be|ch|se|no|dk|fi|pl|sg|hk|jp|au|nz|ca|us|sa|qa|kw|om|bh|za|ng|ke|eg|pk|bd|lk|np|my|th|vn|id|ph|cn|kr|tw|br|mx|ar|cl|pe|tr|ru|ie|pt|gr|cz|at|hu|ro|bg|lt|lv|ee|sk|si|hr|rs|ua';
  const bareRe = new RegExp(`(?<![@A-Za-z0-9.-])((?:www\\.)?[a-z0-9][a-z0-9-]*(?:\\.[a-z0-9-]+)*\\.(?:${COMMON_TLD}))(?![A-Za-z0-9.-])`, 'i');
  for (const m of String(text || '').matchAll(new RegExp(bareRe.source, 'gi'))) {
    const candidate = m[1].toLowerCase();
    if (emailDomain && candidate === emailDomain) continue;
    const site = normalizeWebsite(`https://${candidate}`);
    if (site && !IMAGE_TLDS.test(site)) return site;
  }
  // Otherwise use the email domain when it is a corporate domain.
  if (emailDomain && !isFreeMailDomain(emailDomain)) return `https://${emailDomain}`;
  return '';
}

function decodeHtmlToText(html) {
  return String(html || '')
    .replace(/<(?:br|\/p|\/div|\/li|\/tr|\/h[1-6])[^>]*>/gi, '\n')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ').replace(/&amp;/gi, '&').replace(/&lt;/gi, '<').replace(/&gt;/gi, '>').replace(/&quot;/gi, '"').replace(/&#39;|&apos;/gi, "'");
}

/** Split pasted content into one-block-per-lead chunks (blank lines, or lines). */
function splitLeadBlocks(text) {
  const src = String(text || '');
  const byBlank = src.split(/\n\s*\n+/).map((b) => b.trim()).filter(Boolean);
  // If the paste is one block per line (a CSV row or a single directory line
  // per lead) use lines; otherwise keep the paragraph blocks.
  const avgLines = byBlank.length ? byBlank.reduce((n, b) => n + b.split('\n').length, 0) / byBlank.length : 0;
  if (byBlank.length <= 1 || avgLines >= 3) {
    return byBlank.flatMap((b) => (avgLines >= 3 ? b.split(/\n{2,}/) : [b]));
  }
  if (byBlank.length <= 3 && byBlank.every((b) => b.split('\n').length === 1)) return src.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  return byBlank;
}

/**
 * Turn pasted text (a contact page, a member list, a mail signature, a CSV
 * snippet, HTML source) into lead drafts. Obfuscated addresses are decoded and
 * the original string is kept as evidence in `decoded_from`.
 */
export function parseOrganicLeads(text, { sourceUrl = '', industry = '' } = {}) {
  let src = String(text || '');
  if (/<\w+[\s>]/.test(src) && /<\/?[a-z][\s\S]*>/i.test(src)) src = decodeHtmlToText(src);
  const blocks = splitLeadBlocks(src);
  const rows = [];
  const seen = new Set();
  for (const block of blocks) {
    const decoded = decodeObfuscatedEmails(block);
    const plain = plainEmails(block);
    const emails = [...new Set([...decoded.emails.map((d) => d.email), ...plain])];
    const phone = bestPhone(block);
    const website = firstWebsite(block, emails[0] ? emails[0].split('@')[1] : '');
    // A lead needs a contact channel: email or phone. A website alone is kept
    // as an enrichment seed (same rule the admission gate applies), and a
    // block with neither is skipped entirely.
    if (!emails.length && !phone && !website) continue;

    // Company: an explicit label, else the first line that is not contact data.
    let company = '';
    const labelled = block.match(/^(?:company|firm|business|organization|organisation|exporter|importer|buyer|member)\s*[:\-–]\s*(.+)$/mi);
    if (labelled && looksLikeOrgName(labelled[1])) company = cleanText(labelled[1]);
    if (!company) {
      for (const line of block.split(/\r?\n/)) {
        let cand = cleanText(line);
        if (!cand) continue;
        cand = cand.replace(PLAIN_EMAIL_RE, '').replace(/\+\d[\d\s().-]{6,}/, '').replace(/\b(?:phone|tel|mobile|fax|email|web|website)\s*:\s*/gi, '').trim();
        cand = cand.replace(/\s*[|·•]\s*/g, ' | ').split(/\s+[|–—]\s+|\s*\|\s*/)[0].trim();
        if (cand && looksLikeOrgName(cand)) { company = cand.slice(0, 120); break; }
      }
    }
    // Fallback: derive a readable company from a corporate domain.
    if (!company && emails[0]) {
      const dom = emails[0].split('@')[1];
      if (dom && !isFreeMailDomain(dom)) {
        const base = dom.split('.').slice(0, -1).join('.').split('.').pop();
        company = base.split(/[-_]/).map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
      }
    }
    // No company-like line and no corporate domain → this block is not a lead
    // (a bare phone number or date line must not become a company record).
    if (!company) company = cleanText(block.split(/\r?\n/)[0]).slice(0, 120);
    if (!company || !looksLikeOrgName(company)) continue;

    const person = extractLabelledPerson(block);
    const loc = detectCountry(block);
    const evidence = decoded.emails.find((d) => d.obfuscated) || null;
    const key = `${company.toLowerCase()}|${emails[0] || ''}|${phone || ''}`;
    if (seen.has(key)) continue;
    seen.add(key);
    rows.push({
      company,
      contact_name: person.name || '',
      title: person.title || '',
      email: emails[0] || '',
      all_emails: emails.slice(0, 5),
      phone,
      website,
      company_domain: websiteDomain(website),
      location: loc?.country ? cleanText((block.match(/(?:address|location|city)\s*:\s*([^\n]{3,80})/i) || ['', ''])[1] || '') : '',
      country: loc?.country || '',
      region: loc?.region || null,
      industry: industry || '',
      obfuscated: Boolean(evidence),
      decoded_from: evidence ? evidence.raw : '',
      source: 'organic-text',
      source_url: sourceUrl || '',
    });
  }
  return {
    rows,
    stats: {
      rows: rows.length,
      withEmail: rows.filter((r) => r.email).length,
      withPhone: rows.filter((r) => r.phone).length,
      withWebsite: rows.filter((r) => r.website).length,
      withName: rows.filter((r) => r.contact_name).length,
      decodedObfuscated: rows.filter((r) => r.obfuscated).length,
    },
  };
}

/** Run organic rows through the standard admission gate (email/phone → lead; website-only → seed). */
export function importOrganicLeads(userId, text, { sourceUrl = '', industry = '', source = 'organic-text' } = {}) {
  const parsed = parseOrganicLeads(text, { sourceUrl, industry });
  if (!parsed.rows.length) return { ...parsed, counts: null };
  const db = getDb();
  const counts = importRows(db, userId, parsed.rows.map((r) => ({
    company: r.company, contact_name: r.contact_name, title: r.title, email: r.email, phone: r.phone,
    website: r.website, company_domain: r.company_domain, location: r.location, country: r.country,
    industry: r.industry, products: '', linkedin: '', socials: {}, trade: r.decoded_from ? { decoded_from: r.decoded_from } : {},
    source_url: r.source_url || sourceUrl,
  })), { source, sourceUrl });
  audit(userId, 'exim.tools.organic.import', { rows: parsed.rows.length, admitted: counts.admitted, seeds: counts.seeds });
  return { ...parsed, imported: true, counts };
}

// ---------------------------------------------------------------------------
// 5. Association / directory → lead extraction (product-specific catalogs)
// ---------------------------------------------------------------------------

const SCOPE_COUNTRY = {
  india: 'India', usa: 'United States', 'usa / global': 'United States', 'usa / north america': 'United States',
  'usa (west)': 'United States', uk: 'United Kingdom', 'uk / europe': 'United Kingdom', uae: 'United Arab Emirates',
  europe: '', 'usa / canada': 'United States',
};

function countryFromScope(entry) {
  return SCOPE_COUNTRY[String(entry?.scope || '').toLowerCase()] ?? '';
}

const NAV_JUNK = /^(?:skip to|menu|home|about(?: us)?|contact(?: us)?|login|log ?in|sign ?in|sign ?up|register|join(?: now)?|member login|members? only|search(?: members?)?|browse(?: members?| sector)?|filter(?: members?)?|show all|view all|read (?:profile|more)|view profile|back|next|previous|prev|privacy(?: policy)?|terms(?: of use)?|cookies?|sitemap|faq|share|print|newsletter|subscribe)$/i;

/**
 * Parse one public directory/member-list page into lead drafts.
 * Extends discovery.parseDirectoryHtml (cards/tables) with:
 *   • list items, definition lists and labelled blocks
 *   • JSON-LD Organization/Person entries
 *   • obfuscated emails decoded from the page text
 *   • names-only members kept as drafts so they can become enrichment seeds
 *   • nav/footer noise rejected (so "Read Profile" never becomes a company)
 */
export function parseAssociationHtml(html, baseUrl = '', entry = {}) {
  const source = String(html || '');
  const { document } = parseHTML(source);
  const scopeCountry = countryFromScope(entry);
  const industryLabel = (entry.commodities || []).map((id) => INDUSTRY_BY_ID[id]?.label || '').filter(Boolean)[0] || '';
  const out = [];
  const seen = new Set();

  const add = (draft) => {
    const company = cleanText(draft.company || '').slice(0, 120);
    if (!company || company.length < 2) return;
    if (NAV_JUNK.test(company) || !looksLikeOrgName(company)) return;
    const email = normalizeEmail(draft.email || '');
    const phone = normalizePhone(draft.phone || '');
    const website = normalizeWebsite(draft.website || '');
    if (!email && !phone && !website && !draft.allowNameOnly) return;
    const key = company.toLowerCase();
    if (seen.has(key)) {
      const prev = out.find((r) => r.company.toLowerCase() === key);
      if (prev) {
        if (!prev.email && email) prev.email = email;
        if (!prev.phone && phone) prev.phone = phone;
        if (!prev.website && website) { prev.website = website; prev.company_domain = websiteDomain(website); }
      }
      return;
    }
    seen.add(key);
    out.push({
      company,
      contact_name: cleanText(draft.contact_name || ''),
      title: cleanText(draft.title || ''),
      email,
      phone,
      website,
      company_domain: websiteDomain(website),
      location: cleanText(draft.location || ''),
      country: cleanText(draft.country || '') || scopeCountry,
      region: draft.region || null,
      industry: industryLabel,
      products: cleanText(draft.products || ''),
      obfuscated: Boolean(draft.obfuscated),
      decoded_from: draft.decoded_from || '',
      source: `association:${entry.id || 'directory'}`,
      source_url: baseUrl,
    });
  };

  const rowFromElement = (el, { allowNameOnly = false } = {}) => {
    if (!el) return null;
    if (el.closest && el.closest('nav, header, footer, script, style, noscript')) return null;
    const text = cleanText(el.textContent || '');
    if (!text || text.length < 3 || text.length > 1200) return null;
    const links = [...el.querySelectorAll('a[href]')].map((a) => a.getAttribute('href') || '');
    const mailLink = links.find((h) => /^mailto:/i.test(h));
    const decoded = decodeObfuscatedEmails(text);
    const mailFromText = plainEmails(text);
    const email = normalizeEmail(mailLink ? mailLink.replace(/^mailto:/i, '').split('?')[0] : '') || decoded.emails[0]?.email || mailFromText[0] || '';
    const obf = decoded.emails.find((d) => d.obfuscated) || null;
    const website = links
      .map((h) => (h.startsWith('//') ? `https:${h}` : h))
      .map((h) => normalizeWebsite(h))
      .find((w) => w && !SOCIAL_DOMAINS.test(w) && !IMAGE_TLDS.test(w) && websiteDomain(w) !== websiteDomain(baseUrl))
      || firstWebsite(text, email ? email.split('@')[1] : '');
    const phone = bestPhone(text);
    const heading = el.querySelector('h1, h2, h3, h4, h5, strong, b, .name, .title, a');
    let company = cleanText(heading?.textContent || '');
    if (!company || company.length > 90 || /\d{3,}/.test(company) || /@/.test(company)) {
      const firstCell = el.tagName === 'TR' ? cleanText(el.querySelector('td, th')?.textContent || '') : '';
      company = firstCell || cleanText(text.split(/\s*[|·•–—]\s*|\s+-\s+|:\s+/)[0] || '');
    }
    company = company.replace(/\s*(?:read profile|view profile|read more|profile)\s*$/i, '').trim();
    if (!email && !phone && !website) {
      if (!allowNameOnly || !looksLikeOrgName(company)) return null;
    }
    if (!looksLikeOrgName(company) && !email && !phone) return null;
    const person = extractLabelledPerson(text);
    const loc = detectCountry(`${text}`);
    const address = (text.match(/(?:address|location)\s*:\s*([^|\n]{5,90})/i) || ['', ''])[1];
    return {
      company, email, phone, website,
      contact_name: person.name, title: person.title,
      location: cleanText(address), country: loc?.country || '', region: loc?.region || null,
      products: cleanText((text.match(/(?:products?|commodit(?:y|ies)|sector|business type)\s*:\s*([^|\n]{3,90})/i) || ['', ''])[1]),
      obfuscated: Boolean(obf), decoded_from: obf ? obf.raw : '',
      allowNameOnly,
    };
  };

  // 1) JSON-LD organizations / persons
  for (const script of document.querySelectorAll('script[type="application/ld+json"]')) {
    try {
      const data = JSON.parse(script.textContent || '{}');
      const nodes = Array.isArray(data) ? data : Array.isArray(data['@graph']) ? data['@graph'] : [data];
      for (const n of nodes) {
        if (!n || typeof n !== 'object') continue;
        const type = String(n['@type'] || '');
        if (!/Organization|LocalBusiness|Corporation|Person/.test(type)) continue;
        const email = normalizeEmail(n.email || '');
        const phone = normalizePhone(n.telephone || '');
        const website = normalizeWebsite(n.url || '');
        const address = n.address || {};
        add({
          company: n.name || n.legalName || '', email, phone, website,
          contact_name: /Person/.test(type) ? (n.name || '') : '',
          title: cleanText(n.jobTitle || ''),
          location: cleanText(typeof address === 'string' ? address : [address.streetAddress, address.addressLocality, address.addressRegion].filter(Boolean).join(', ')),
          country: cleanText(typeof address === 'object' ? (address.addressCountry?.name || address.addressCountry || '') : ''),
        });
      }
    } catch { /* ignore malformed ld+json */ }
  }

  // 2) The existing card/table parser (keeps its behaviour, enriches rows).
  for (const r of parseDirectoryHtml(source, baseUrl)) {
    const decoded = decodeObfuscatedEmails(r.company || '');
    add({
      ...r,
      company: (r.company || '').replace(/\s*(?:read profile|view profile|read more)\s*$/i, ''),
      obfuscated: decoded.emails.some((d) => d.obfuscated),
      decoded_from: decoded.emails.find((d) => d.obfuscated)?.raw || '',
      allowNameOnly: false,
    });
  }

  // 3) List items, definition lists, articles and table rows (names-only allowed:
  //    they become enrichment seeds, which is how name-only associations work).
  for (const li of document.querySelectorAll('li')) {
    if (li.querySelector('li')) continue; // outer list wrapper, not a row
    if (li.closest('nav, header, footer')) continue;
    const row = rowFromElement(li, { allowNameOnly: false });
    if (row) add({ ...row, allowNameOnly: false });
  }
  for (const el of document.querySelectorAll('dl > div, article, section.member, .member-item, .directory-item, [class*="member-card"], [class*="listing"]')) {
    if (el.querySelector('li article, article li')) continue;
    const row = rowFromElement(el, { allowNameOnly: false });
    if (row) add({ ...row, allowNameOnly: false });
  }
  for (const tr of document.querySelectorAll('tr')) {
    const row = rowFromElement(tr, { allowNameOnly: false });
    if (row) add({ ...row, allowNameOnly: false });
  }

  // 4) The whole page as contact block (for pages like "Members: A Ltd, B Ltd…")
  const bodyText = cleanText(document.body?.textContent || '');
  for (const m of bodyText.matchAll(/([A-Z][A-Za-z&.'()/-]+(?:\s+[A-Z0-9][A-Za-z&.'()/-]*){1,6}\s+(?:Ltd\.?|Limited|LLC|L\.L\.C\.|Inc\.?|GmbH|Pvt\.?\s+Ltd\.?|PLC|Corp\.?|S\.A\.|S\.p\.A\.|B\.V\.|Co\.))/g)) {
    add({ company: cleanText(m[1]), allowNameOnly: false });
  }

  // Names-only members from the page become seeds (see importRows decision 'seed')
  // only when an explicit member-list container exists, to avoid guessing from prose.
  const listNodes = document.querySelectorAll('ul.members li, .member-list li, .members-list li, #members li, .directory li');
  for (const li of listNodes) {
    const row = rowFromElement(li, { allowNameOnly: true });
    if (row) add(row);
  }

  return out;
}

/** Same-origin links that look like directory pages (letters, pagination, member search). */
export function findDirectoryLinks(html, baseUrl, entry = {}) {
  let origin = '';
  try { origin = new URL(baseUrl).origin; } catch { return []; }
  const { document } = parseHTML(String(html || ''));
  const out = new Set();
  const want = /member|directory|listing|exporters?|companies|company|finder|supplier|search|browse|azpage|page=|letter|alphabet|^[a-z]\/?$/i;
  const avoid = /login|signin|sign-in|signup|sign-up|register|join|logout|cart|checkout|\.pdf|\.xlsx?|\.docx?|mailto:|javascript:|tel:|#/i;
  for (const a of document.querySelectorAll('a[href]')) {
    const href = a.getAttribute('href') || '';
    const text = cleanText(a.textContent || '');
    if (!href || avoid.test(href)) continue;
    let url;
    try { url = new URL(href, baseUrl); } catch { continue; }
    if (url.origin !== origin) continue;
    if (url.href === baseUrl) continue;
    if (!want.test(url.pathname + url.search) && !want.test(text)) continue;
    if (/members?\s+only|log\s*in/i.test(text)) continue;
    out.add(url.href);
    if (out.size >= 10) break;
  }
  return [...out];
}

export const SAMPLE_DIRECTORY_HTML = `<!doctype html><html><body>
<h1>Members of the example spice importers association</h1>
<ul class="members">
  <li><strong>Sunrise Spice Imports Ltd</strong> — contact [at] sunriseimports.co.uk — +44 20 7946 0000 — www.sunriseimports.co.uk</li>
  <li><strong>Gulf Spice Distribution LLC</strong> — info@gulfspice.ae — +971 4 555 0100</li>
  <li>Kaveri Spice Traders Pvt Ltd</li>
</ul>
</body></html>`;

/**
 * Extract leads from a catalogued association (or a custom public URL).
 * Fetches the entry page plus a few directory-looking links (respecting
 * robots.txt via lib/fetch.mjs), parses them, and runs the drafts through the
 * standard admission gate (email/phone → CRM lead; name/website only → seed).
 */
export async function extractAssociationDirectory(userId, {
  entryId = '', customUrl = '', fetchImpl = null, maxPages = 5,
} = {}) {
  const entry = entryId ? ASSOCIATION_BY_ID[entryId] : null;
  if (entryId && !entry) return { error: 'Unknown directory entry.' };
  if (entry && entry.access === 'login-required') {
    return {
      error: `${entry.name} is members-only. LeadForge does not sign in to or scrape gated directories — use its public contact page to reach the association, or pick a public directory.`,
      blocked: true, entry,
    };
  }
  let startUrl = entry?.url || '';
  if (customUrl) {
    const u = normalizeWebsite(customUrl);
    if (!u) return { error: 'Enter a valid public http(s) directory URL.' };
    try {
      const parsed = new URL(u);
      if (!/^https?:$/.test(parsed.protocol)) return { error: 'Only http(s) URLs are supported.' };
    } catch { return { error: 'Enter a valid public http(s) directory URL.' }; }
    startUrl = u;
  }
  if (!startUrl) return { error: 'Pick a directory from the catalog or paste a public URL.' };

  const visit = entry || { id: 'custom', name: 'Custom directory', url: startUrl, scope: '', commodities: [], access: 'public-list' };
  if (customUrl) {
    try {
      const parsed = new URL(startUrl);
      visit.source_url = parsed.href;
    } catch { /* ignore */ }
  }
  const db = getDb();
  const queue = [startUrl];
  const visited = new Set();
  const errors = [];
  const drafts = [];
  let pagesRead = 0;
  let sample = false;
  while (queue.length && pagesRead < maxPages) {
    const url = queue.shift();
    if (!url || visited.has(url)) continue;
    visited.add(url);
    let res;
    try {
      res = await httpText(url, { fetchImpl, headers: { 'user-agent': USER_AGENT } });
    } catch (err) {
      errors.push(`${url}: ${err.message}`);
      continue;
    }
    pagesRead++;
    if (!res.ok) { errors.push(`${url} → HTTP ${res.status}`); continue; }
    const html = res.text || '';
    if (!/<html|<!doctype|<body|<div|<ul|<table/i.test(html)) { errors.push(`${url}: not an HTML page`); continue; }
    const rows = parseAssociationHtml(html, url, visit);
    drafts.push(...rows);
    if (drafts.length < 400) {
      for (const link of findDirectoryLinks(html, url, visit)) {
        if (!visited.has(link) && queue.length + visited.size < maxPages * 2) queue.push(link);
      }
    }
  }

  // Offline sandbox fallback (same pattern as the Trade Hub Comtrade sample):
  // when no page could be fetched at all, parse a bundled sample directory and
  // label the result clearly as sample data.
  let sampleRows = [];
  if (!pagesRead && errors.length) {
    sample = true;
    sampleRows = parseAssociationHtml(SAMPLE_DIRECTORY_HTML, startUrl, visit);
    errors.push('Network unavailable — a bundled sample member list is shown instead. Sample rows are not imported.');
  }

  // De-duplicate drafts across pages (same company + email/phone).
  const seen = new Set();
  const unique = [];
  for (const d of drafts) {
    const k = `${d.company.toLowerCase()}|${d.email || d.phone || ''}`;
    if (seen.has(k)) continue;
    seen.add(k);
    unique.push(d);
  }

  let counts = { found: unique.length, admitted: 0, created: 0, merged: 0, seeds: 0, rejected: 0, reasons: {} };
  if (unique.length && !sample) {
    counts = importRows(db, userId, unique.map((d) => ({
      company: d.company, contact_name: d.contact_name, title: d.title, email: d.email, phone: d.phone,
      website: d.website, company_domain: d.company_domain, location: d.location, country: d.country,
      industry: d.industry, products: d.products, linkedin: '', socials: {},
      trade: d.decoded_from ? { decoded_from: d.decoded_from } : {},
      source_url: d.source_url || visit.url || startUrl,
    })), { source: `association:${visit.id}`, sourceUrl: startUrl });
  }
  audit(userId, 'exim.assoc.extract', { entryId: visit.id, url: startUrl, pages: pagesRead, found: unique.length, admitted: counts.admitted, seeds: counts.seeds, sample });
  return {
    entry: visit, startUrl, pagesRead, errors, found: sample ? 0 : unique.length, counts,
    preview: (sample ? sampleRows : unique).slice(0, 30), truncated: !sample && unique.length > 30,
    sample, samplePreview: sampleRows.length,
    sampleCounts: sample ? parseSampleCounts(sampleRows) : null,
  };
}

function parseSampleCounts(rows) {
  return {
    found: rows.length,
    admitted: rows.filter((r) => r.email || r.phone).length,
    seeds: rows.filter((r) => !r.email && !r.phone).length,
    rejected: 0,
  };
}

// ---------------------------------------------------------------------------
// 6. Usage analytics (additive view over the existing audit_log table)
// ---------------------------------------------------------------------------

const ACTION_LABELS = {
  'exim.tools.merge': 'Duplicate merges applied',
  'exim.tools.merge.scan': 'Duplicate scans',
  'exim.tools.organic.import': 'Organic/obfuscated imports',
  'exim.assoc.extract': 'Association directory extractions',
  'exim.tools.assoc.extract': 'Association directory extractions',
  'exim.assoc.directory.search': 'Association catalog searches',
  'exim.tools.bulk.verify': 'Bulk verify runs',
  'exim.tools.bulk.find': 'Bulk find runs',
  'exim.run.create': 'Discovery runs started',
  'exim.enrich': 'Enrichment passes',
  'exim.list.export': 'List exports',
};

/** Roll up recent tool usage from audit_log (no new table). */
export function toolUsage(userId, { days = 30 } = {}) {
  const since = new Date(Date.now() - days * 86400 * 1000).toISOString();
  const rows = getDb().prepare(
    "SELECT action, COUNT(*) AS n, MAX(created_at) AS last FROM audit_log WHERE user_id = ? AND created_at >= ? AND action LIKE 'exim.%' GROUP BY action ORDER BY n DESC",
  ).all(userId, since);
  return rows
    .filter((r) => r.action !== 'exim.tools.assoc.extract') // counted under exim.assoc.extract
    .map((r) => ({ action: r.action, label: ACTION_LABELS[r.action] || r.action, count: r.n, last: r.last }));
}

/** Counts for the catalog summary strip. */
export function associationCatalogSummary() {
  const byCommodity = {};
  for (const a of ASSOCIATIONS) {
    for (const c of a.commodities || []) byCommodity[c] = (byCommodity[c] || 0) + 1;
  }
  return {
    total: ASSOCIATIONS.length,
    publicCount: ASSOCIATIONS.filter((a) => a.access !== 'login-required').length,
    loginOnly: ASSOCIATIONS.filter((a) => a.access === 'login-required').length,
    byCommodity,
  };
}

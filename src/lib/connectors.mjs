// Bring-your-own-API connectors.
//
// A user registers their own third-party lead-data API (Apollo, Hunter, Snov,
// Aplify, or any custom HTTP endpoint), supplies their own credentials, and
// runs it to pull as many leads as they want into the existing `leads` table
// (platform = "connector:<slug>"). Free and unlimited — there is no quota here
// and no payment path anywhere.
//
// Ground rules, matching the rest of LeadForge:
//   • only data the user is entitled to read with their own key; no login-wall
//     bypass, no scraping of other people's accounts;
//   • the credential is encrypted at rest and never returned, logged or echoed;
//   • outbound calls go through the same SSRF-guarded, robots-respecting,
//     per-host-throttled fetcher as every other live fetch.

import crypto from 'node:crypto';
import { config } from '../config.mjs';
import { getDb, nowIso, audit } from './db.mjs';
import { fetchUrl, sniffContentType, FetchError, loadFixture } from './fetch.mjs';
import { LeadBuilder, SCALAR_FIELDS, SOCIAL_FIELDS } from './extract/evidence.mjs';
import { extractRecord, extractFromJson } from './extract/json.mjs';
import { extractFromCsv, extractFromText } from './extract/text.mjs';
import { extractFromHtml } from './extract/html.mjs';
import { extractCardsFromHtml } from './extract/cards.mjs';
import { leadGateReason } from './extract/index.mjs';
import { storeExtractedLeads as storeLeads } from './jobs.mjs';
import { parseHTML } from 'linkedom';

// ---------------------------------------------------------------------------
// Ready-made presets
// ---------------------------------------------------------------------------

/**
 * Each preset pre-fills the connector form. They are starting points the user
 * can edit — especially the endpoint path and query parameters, which change
 * as the vendors revise their APIs. None of them ships a key: the user brings
 * their own.
 */
export const CONNECTOR_PRESETS = [
  {
    id: 'aplify',
    name: 'Aplify',
    tagline: 'Aplify lead API',
    notes: 'Aplify-style lead-scraper endpoint. Find your API key in your Aplify dashboard and paste it here. If your plan gives you a different web address and path, you can change it under “Advanced options”.',
    keyPlaceholder: 'Paste the key from your Aplify dashboard',
    needsValue: true,
    valueLabel: 'Optional: what leads do you want? (a search word, industry or city — e.g. “rice importers Dubai”)',
    valueHint: 'We add this as a search parameter for you. Leave it blank if your Aplify link already returns the list you want.',
    base_url: 'https://api.aplify.io',
    method: 'GET',
    path: '/v1/leads',
    auth_mode: 'bearer',
    auth_header: 'Authorization',
    query: { page: '{page}', per_page: '25', limit: '25' },
    pagination: { type: 'page', param: 'page', start: 1, size_param: 'per_page', size: 25, max_pages: 5 },
    records_path: 'data',
    field_map: { email: 'email', name: 'name', title: 'title', company: 'company', phone: 'phone', linkedin: 'linkedin_url', location: 'location' },
    platform_label: 'Aplify',
  },
  {
    id: 'apollo',
    name: 'Apollo.io',
    tagline: 'Apollo people search',
    notes: 'Apollo people search. Copy the API key from your Apollo account and paste it here. Apollo needs an API-enabled (paid) plan for this to work.',
    keyPlaceholder: 'Paste your Apollo API key',
    needsValue: false,
    valueLabel: 'Optional: what leads do you want? (a search word or job title — e.g. “purchasing manager”)',
    base_url: 'https://api.apollo.io',
    method: 'POST',
    path: '/v1/mixed_people/search',
    auth_mode: 'header',
    auth_header: 'x-api-key',
    query: {},
    body: { page: '{page}', per_page: '{per_page}' },
    pagination: { type: 'page', param: 'page', start: 1, size_param: 'per_page', size: 25, max_pages: 5 },
    records_path: 'people',
    field_map: { email: 'email', name: 'name', title: 'title', company: 'organization.name', company_domain: 'organization.primary_domain', linkedin: 'linkedin_url', phone: 'phone_numbers.sanitized_number', location: 'city' },
    platform_label: 'Apollo',
  },
  {
    id: 'hunter',
    name: 'Hunter.io',
    tagline: 'Hunter domain search',
    notes: 'Hunter finds email addresses for a company website. Paste your Hunter API key and type the company’s website address (for example “northstarrobotics.com”).',
    keyPlaceholder: 'Paste your Hunter API key',
    needsValue: true,
    valueParam: 'domain',
    valueLabel: 'Which company website should we find emails for?',
    valueHint: 'Just the website address, e.g. northstarrobotics.com — we will look up the people who work there.',
    base_url: 'https://api.hunter.io',
    method: 'GET',
    path: '/v2/domain-search',
    auth_mode: 'query',
    auth_header: 'api_key',
    query: { domain: '', limit: '25' },
    pagination: { type: 'offset', param: 'offset', offset_start: 0, size_param: 'limit', size: 25, max_pages: 5 },
    records_path: 'data.emails',
    field_map: { email: 'value', name: 'first_name', title: 'position', linkedin: 'linkedin', phone: 'phone_number' },
    platform_label: 'Hunter',
  },
  {
    id: 'snov',
    name: 'Snov.io',
    tagline: 'Snov domain emails',
    notes: 'Snov finds email addresses for a company website. Paste your Snov access token and type the company’s website address.',
    keyPlaceholder: 'Paste your Snov access token',
    needsValue: true,
    valueParam: 'domain',
    valueLabel: 'Which company website should we find emails for?',
    valueHint: 'Just the website address, e.g. northstarrobotics.com',
    base_url: 'https://api.snov.io',
    method: 'POST',
    path: '/v1/get-domain-emails-with-info',
    auth_mode: 'query',
    auth_header: 'access_token',
    query: { domain: '', type: 'all', limit: '25' },
    body: {},
    pagination: { type: 'page', param: 'page', start: 1, size_param: 'limit', size: 25, max_pages: 5 },
    records_path: 'data.emails',
    field_map: { email: 'email', name: 'firstName', title: 'position', company: 'companyName', linkedin: 'linkedinUrl', phone: 'phone' },
    platform_label: 'Snov',
  },
  {
    id: 'prospeo',
    name: 'Prospeo',
    tagline: 'Prospeo people search',
    notes: 'Prospeo people search. Paste the API key from your Prospeo account.',
    keyPlaceholder: 'Paste your Prospeo API key',
    needsValue: false,
    valueLabel: 'Optional: what leads do you want? (a search word or job title)',
    base_url: 'https://api.prospeo.io',
    method: 'POST',
    path: '/search-person',
    auth_mode: 'header',
    auth_header: 'X-KEY',
    query: {},
    body: { page: '{page}' },
    pagination: { type: 'page', param: 'page', start: 1, max_pages: 5 },
    records_path: 'results',
    field_map: { email: 'person.email', name: 'person.full_name', title: 'person.current_job_title', company: 'company.name', company_domain: 'company.domain', linkedin: 'person.linkedin_url' },
    platform_label: 'Prospeo',
  },
  {
    id: 'custom',
    name: 'Any other API',
    tagline: 'Your own API link',
    keyPlaceholder: 'Paste your API key (or leave blank if the link needs no key)',
    notes: 'Use this if your provider is not in the list. Paste the web address your provider gave you and your key — or use the offline sample to try it without any key.',
    base_url: '',
    method: 'GET',
    path: '',
    auth_mode: 'bearer',
    auth_header: 'Authorization',
    query: {},
    pagination: { type: 'page', param: 'page', start: 1, size_param: 'per_page', size: 25, max_pages: 3 },
    records_path: '',
    field_map: {},
    platform_label: '',
  },
];

export function presetById(id) {
  return CONNECTOR_PRESETS.find((p) => p.id === String(id || '').toLowerCase()) || null;
}

/** Friendly preset list for the add page and the JSON API (no secrets). */
export function presetSummary() {
  return CONNECTOR_PRESETS.map((p) => ({
    id: p.id, name: p.name, tagline: p.tagline || p.name, notes: p.notes,
    needsValue: Boolean(p.needsValue), valueLabel: p.valueLabel || '',
    keyPlaceholder: p.keyPlaceholder || 'Paste your API key',
    offlineReady: false,
  }));
}

/**
 * Turn a simple "pick a provider + paste your key" choice into a full connector
 * input for createConnector. Everything technical comes from the preset; the
 * advanced form fields (when present) still win.
 */
export function inputFromPreset(presetId, simple = {}) {
  const preset = presetById(presetId);
  if (!preset) return { error: 'Pick who provides your leads.' };
  const name = String(simple.name || '').trim() || preset.name;
  const query = { ...(preset.query || {}) };
  const value = String(simple.value ?? '').trim();
  if (value && preset.needsValue) {
    const param = preset.valueParam
      || Object.keys(query).find((k) => query[k] === '' || query[k] === undefined)
      || 'q';
    query[param] = value;
  }
  const pagination = { ...(preset.pagination || {}) };
  if (simple.pages !== undefined && simple.pages !== '') {
    const n = Number(simple.pages);
    if (Number.isFinite(n) && n >= 1) pagination.max_pages = Math.max(1, Math.min(Math.round(n), 50));
  }
  return {
    input: {
      name,
      base_url: preset.base_url,
      method: preset.method,
      path: preset.path,
      auth_mode: preset.auth_mode,
      auth_header: preset.auth_header,
      api_key: simple.api_key || '',
      query,
      body: preset.body || {},
      records_path: preset.records_path,
      field_map: preset.field_map || {},
      pagination,
      platform_label: preset.platform_label || preset.name,
      is_active: 1,
    },
  };
}

/** Canonical fields a user can map in the field map UI. */
export const MAP_FIELDS = [
  ['email', 'Email'], ['phone', 'Phone'], ['name', 'Full name'], ['first_name', 'First name'], ['last_name', 'Last name'],
  ['title', 'Job title'], ['company', 'Company'], ['company_domain', 'Company domain'], ['website', 'Website'],
  ['linkedin', 'LinkedIn URL'], ['location', 'Location'], ['industry', 'Industry'], ['description', 'Description'],
  ['seniority', 'Seniority'], ['department', 'Department'],
];

// ---------------------------------------------------------------------------
// Credential encryption (AES-256-GCM, random per-install master key + salt)
// ---------------------------------------------------------------------------

// A random 32-byte master key, generated once per installation and stored in
// the database (app_secrets) — never in the source tree, never in an env var
// default, never returned by any route. A stolen copy of a connector row's
// ciphertext is useless without the database itself, and a pasted-in default
// APP_SECRET cannot be reused to guess the key.
function masterKey() {
  const db = getDb();
  const existing = db.prepare("SELECT value FROM app_secrets WHERE name = 'connector_enc_key'").get();
  if (existing?.value) return Buffer.from(existing.value, 'hex');
  const fresh = crypto.randomBytes(32);
  db.prepare('INSERT OR IGNORE INTO app_secrets (name, value, created_at) VALUES (?, ?, ?)')
    .run('connector_enc_key', fresh.toString('hex'), nowIso());
  const stored = db.prepare("SELECT value FROM app_secrets WHERE name = 'connector_enc_key'").get();
  return Buffer.from(stored?.value || fresh.toString('hex'), 'hex');
}

// Legacy fallback: earlier builds derived the key from config.appSecret. It is
// only tried when a row still carries the old v1 envelope, so old rows keep
// working while every newly written row uses v2 (random master key + salt).
function legacyKeyBytes() {
  return crypto.createHash('sha256').update(String(config.appSecret || 'leadforge')).digest();
}

/**
 * Encrypt a credential. Format (v2): v2:<salt>:<iv>:<tag>:<ciphertext> — a
 * fresh random salt per secret, so two identical keys never share ciphertext.
 */
export function encryptSecret(plain) {
  const value = String(plain ?? '');
  if (!value) return null;
  const salt = crypto.randomBytes(16);
  const key = crypto.createHmac('sha256', masterKey()).update(salt).digest();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const ct = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v2:${salt.toString('hex')}:${iv.toString('hex')}:${tag.toString('hex')}:${ct.toString('hex')}`;
}

export function decryptSecret(enc) {
  if (!enc || typeof enc !== 'string') return '';
  const parts = enc.split(':');
  try {
    if (parts.length === 5 && parts[0] === 'v2') {
      const key = crypto.createHmac('sha256', masterKey()).update(Buffer.from(parts[1], 'hex')).digest();
      const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(parts[2], 'hex'));
      decipher.setAuthTag(Buffer.from(parts[3], 'hex'));
      return Buffer.concat([decipher.update(Buffer.from(parts[4], 'hex')), decipher.final()]).toString('utf8');
    }
    if (parts.length === 4 && parts[0] === 'v1') {
      const decipher = crypto.createDecipheriv('aes-256-gcm', legacyKeyBytes(), Buffer.from(parts[1], 'hex'));
      decipher.setAuthTag(Buffer.from(parts[2], 'hex'));
      return Buffer.concat([decipher.update(Buffer.from(parts[3], 'hex')), decipher.final()]).toString('utf8');
    }
  } catch {
    return '';
  }
  return '';
}

const SECRET_HEADER_RE = /authorization|api[-_ ]?key|apikey|token|secret|password|passwd|credential|auth/i;

/** Mask anything that looks like a credential before it is shown or returned. */
export function maskSecretValue(value) {
  const s = String(value ?? '');
  if (!s) return s;
  return s.replace(/\b(Bearer|Basic|Token)\s+[A-Za-z0-9._~+/=-]{4,}/gi, '$1 ••••');
}

/** Mask credential-looking header / query values for display (never the raw value). */
export function maskSecretMap(obj) {
  const out = {};
  for (const [k, v] of Object.entries(obj || {})) {
    out[k] = SECRET_HEADER_RE.test(k) ? '••••' : maskSecretValue(v);
  }
  return out;
}

/**
 * When a form is saved, a masked placeholder ("••••") means "keep what was
 * stored" — so a secret header typed once is never overwritten by its mask.
 */
export function keepMaskedIncoming(incoming, existing) {
  const out = { ...(incoming || {}) };
  for (const [k, v] of Object.entries(out)) {
    if (v === '••••' && existing && Object.prototype.hasOwnProperty.call(existing, k)) out[k] = existing[k];
  }
  return out;
}

/** Replace any secret value in free text so it can never leak into an error. */
export function redactSecrets(text, secrets = []) {
  let out = String(text ?? '');
  for (const s of secrets) {
    if (s && String(s).length >= 4) out = out.split(String(s)).join('••••');
  }
  return out;
}

// ---------------------------------------------------------------------------
// Input parsing / validation
// ---------------------------------------------------------------------------

export function slugify(value) {
  return String(value || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48) || 'connector';
}

/** "Key: Value" lines → object (used for headers, query, field map). */
export function parseLines(text) {
  const out = {};
  for (const raw of String(text || '').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const idx = line.search(/[:=]/);
    if (idx <= 0) continue;
    const key = line.slice(0, idx).trim();
    const value = line.slice(idx + 1).trim();
    if (!key) continue;
    out[key] = value;
  }
  return out;
}

export function linesFrom(obj) {
  return Object.entries(obj || {}).map(([k, v]) => `${k}: ${v}`).join('\n');
}

function asPlainObject(v) {
  if (v && typeof v === 'object' && !Array.isArray(v)) return v;
  if (typeof v === 'string' && v.trim()) {
    try {
      const parsed = JSON.parse(v);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed;
    } catch { /* not JSON */ }
    return parseLines(v);
  }
  return {};
}

const AUTH_MODES = new Set(['bearer', 'header', 'query', 'none']);
const METHODS = new Set(['GET', 'POST']);

function normalisePagination(input, existing = {}) {
  const src = { ...existing, ...(asPlainObject(input) || {}) };
  let type = String(src.type || 'page').toLowerCase();
  if (!['none', 'page', 'offset', 'cursor'].includes(type)) type = 'page';
  const num = (v, fallback) => {
    const n = Number(v);
    return Number.isFinite(n) ? n : fallback;
  };
  return {
    type,
    param: String(src.param || (type === 'offset' ? 'offset' : type === 'cursor' ? 'cursor' : 'page')).slice(0, 40),
    start: num(src.start, 1),
    size_param: String(src.size_param || '').slice(0, 40),
    size: num(src.size, 25),
    offset_start: num(src.offset_start, 0),
    cursor_path: String(src.cursor_path || '').slice(0, 120),
    max_pages: Math.max(1, Math.min(num(src.max_pages, 5), 50)),
  };
}

/**
 * Validate and normalise connector input from a form or JSON body.
 * `existing` is the stored row on update; a blank `api_key` keeps the old key.
 */
export function normaliseConnectorInput(input = {}, existing = null) {
  const errors = [];
  const name = String(input.name ?? existing?.name ?? '').trim().slice(0, 100);
  if (!name) errors.push('Give the connector a name (e.g. “Apollo – EU ops leads”).');

  const baseRaw = String(input.base_url ?? existing?.base_url ?? '').trim();
  let base = null;
  if (/^demo:\/\//i.test(baseRaw)) {
    // Offline sample mode: a bundled fixture stands in for the API endpoint.
    base = baseRaw.toLowerCase();
  } else {
    try {
      const u = new URL(baseRaw);
      if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new Error('protocol');
      base = `${u.protocol}//${u.host}`;
    } catch {
      errors.push('Base URL must be a full http(s) URL (or demo://<fixture> for offline sample mode), e.g. https://api.apollo.io');
    }
  }

  const method = String(input.method ?? existing?.method ?? 'GET').toUpperCase();
  if (!METHODS.has(method)) errors.push('Method must be GET or POST.');

  const pathRaw = String(input.path ?? existing?.path ?? '').trim();
  if (/^[a-z]+:\/\//i.test(pathRaw)) errors.push('Path must be relative to the base URL (no http:// or https://).');
  if (pathRaw.includes('..')) errors.push('Path cannot contain "..".');

  let authMode = String(input.auth_mode ?? existing?.auth_mode ?? 'bearer').toLowerCase();
  if (!AUTH_MODES.has(authMode)) authMode = 'bearer';
  const authHeader = String(input.auth_header ?? existing?.auth_header ?? 'Authorization').trim().slice(0, 80) || 'Authorization';
  if (/[\r\n]/.test(String(input.auth_header ?? ''))) errors.push('Header name cannot contain line breaks.');

  const existingHeaders = existing ? safeJson(existing.headers_json, {}) : {};
  // A value shown as "••••" means the user did not retype it — keep the stored one.
  const headers = keepMaskedIncoming(asPlainObject(input.headers ?? existingHeaders), existingHeaders);
  for (const [k, v] of Object.entries(headers)) {
    if (/[\r\n]/.test(k) || /[\r\n]/.test(String(v))) errors.push(`Header "${k}" cannot contain line breaks.`);
  }

  const existingQuery = existing ? safeJson(existing.query_json, {}) : {};
  const query = keepMaskedIncoming(asPlainObject(input.query ?? existingQuery), existingQuery);
  const body = asPlainObject(input.body ?? existing?.body_json ?? {});
  const fieldMap = asPlainObject(input.field_map ?? existing?.field_map_json ?? {});
  const recordsPath = String(input.records_path ?? existing?.records_path ?? '').trim().slice(0, 200);
  if (recordsPath && !/^[A-Za-z0-9_$.[\]*-]+$/.test(recordsPath)) errors.push('Records path may only use letters, digits, dots, underscores and [n] / [*].');

  const maxPagesInput = input.max_pages ?? input.pagination?.max_pages;
  const pagination = normalisePagination(
    { ...asPlainObject(input.pagination), ...(maxPagesInput !== undefined && maxPagesInput !== '' ? { max_pages: maxPagesInput } : {}) },
    existing ? safeJson(existing.pagination_json, {}) : {},
  );

  const allowedHosts = String(input.allowed_hosts ?? existing?.allowed_hosts ?? '')
    .split(/[,\s]+/).map((h) => h.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '')).filter(Boolean);

  const platformLabel = String(input.platform_label ?? existing?.platform_label ?? '').trim().slice(0, 60) || name;
  const isActive = input.is_active === undefined ? (existing ? Number(existing.is_active) : 1) : (['1', 'true', 'on', 'yes'].includes(String(input.is_active)) ? 1 : 0);

  // Credential: only ever taken from the explicit api_key field. On update a
  // blank value keeps the stored key; `clear_key=1` removes it.
  let apiKeyEnc = existing?.api_key_enc || null;
  if (String(input.clear_key || '') === '1') apiKeyEnc = null;
  if (typeof input.api_key === 'string' && input.api_key.trim() && String(input.clear_key || '') !== '1') {
    apiKeyEnc = encryptSecret(input.api_key.trim());
  }
  if (authMode !== 'none' && !apiKeyEnc) {
    // Not fatal: a public endpoint with no auth is legitimate. The UI hints at it.
  }

  return {
    errors,
    value: {
      name,
      base_url: base,
      method: METHODS.has(method) ? method : 'GET',
      path: pathRaw,
      auth_mode: authMode,
      auth_header: authHeader,
      api_key_enc: apiKeyEnc,
      headers_json: headers,
      query_json: query,
      body_json: body,
      pagination_json: pagination,
      records_path: recordsPath,
      field_map_json: fieldMap,
      platform_label: platformLabel,
      allowed_hosts: allowedHosts.join(','),
      is_active: isActive,
    },
  };
}

function safeJson(text, fallback) {
  try {
    const v = JSON.parse(text || 'null');
    return v ?? fallback;
  } catch {
    return fallback;
  }
}

/** Shape a stored row for views / API. Never includes the credential. */
/** Distinct connector platforms this user has leads for (for the Leads source filter). */
export function listConnectorPlatforms(userId) {
  const rows = getDb().prepare(
    "SELECT DISTINCT platform FROM leads WHERE user_id = ? AND platform LIKE 'connector:%' ORDER BY platform",
  ).all(userId);
  const bySlug = new Map(listConnectors(userId).map((c) => [`connector:${c.slug}`, c.platform_label || c.name]));
  return rows.map((r) => ({ platform: r.platform, label: bySlug.get(r.platform) || r.platform.replace(/^connector:/, '') }));
}

export function publicConnector(row) {
  if (!row) return null;
  return {
    id: row.id,
    name: row.name,
    slug: row.slug,
    platform: `connector:${row.slug}`,
    platform_label: row.platform_label || row.name,
    base_url: row.base_url,
    host: (() => { try { return new URL(row.base_url).hostname; } catch { return 'offline sample'; } })(),
    method: row.method,
    path: row.path,
    auth_mode: row.auth_mode,
    auth_header: row.auth_header,
    has_key: Boolean(row.api_key_enc),
    // Secret-looking headers / search parameters are masked on the way out:
    // a key typed into an extra header is never echoed back to a page or API.
    headers: maskSecretMap(safeJson(row.headers_json, {})),
    query: maskSecretMap(safeJson(row.query_json, {})),
    body: safeJson(row.body_json, {}),
    pagination: safeJson(row.pagination_json, {}),
    records_path: row.records_path,
    field_map: safeJson(row.field_map_json, {}),
    allowed_hosts: row.allowed_hosts || '',
    is_active: Boolean(row.is_active),
    created_at: row.created_at,
    updated_at: row.updated_at,
    last_run_at: row.last_run_at || null,
  };
}

// ---------------------------------------------------------------------------
// CRUD
// ---------------------------------------------------------------------------

function uniqueSlug(userId, base, ignoreId = null) {
  const db = getDb();
  const taken = new Set(db.prepare('SELECT id, slug FROM connectors WHERE user_id = ?').all(userId)
    .filter((r) => r.id !== ignoreId).map((r) => r.slug));
  let slug = base;
  let n = 2;
  while (taken.has(slug)) { slug = `${base}-${n}`; n++; }
  return slug;
}

export function listConnectors(userId) {
  return getDb().prepare('SELECT * FROM connectors WHERE user_id = ? ORDER BY id DESC').all(userId);
}

export function getConnector(userId, id) {
  const numeric = Number(id);
  if (Number.isFinite(numeric) && String(id).match(/^\d+$/)) {
    const row = getDb().prepare('SELECT * FROM connectors WHERE id = ? AND user_id = ?').get(numeric, userId);
    if (row) return row;
  }
  return getDb().prepare('SELECT * FROM connectors WHERE slug = ? AND user_id = ?').get(String(id), userId) || null;
}

export function createConnector(userId, input = {}) {
  const { errors, value } = normaliseConnectorInput(input, null);
  if (errors.length) return { error: errors[0], errors };
  const db = getDb();
  const now = nowIso();
  const slug = uniqueSlug(userId, slugify(value.name));
  const info = db.prepare(`
    INSERT INTO connectors (user_id, name, slug, base_url, method, path, auth_mode, auth_header, api_key_enc,
      headers_json, query_json, body_json, pagination_json, records_path, field_map_json, platform_label,
      allowed_hosts, is_active, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    userId, value.name, slug, value.base_url, value.method, value.path, value.auth_mode, value.auth_header,
    value.api_key_enc, JSON.stringify(value.headers_json), JSON.stringify(value.query_json), JSON.stringify(value.body_json),
    JSON.stringify(value.pagination_json), value.records_path, JSON.stringify(value.field_map_json),
    value.platform_label, value.allowed_hosts, value.is_active, now, now,
  );
  audit(userId, 'connector.create', { id: Number(info.lastInsertRowid), name: value.name, base_url: value.base_url, has_key: Boolean(value.api_key_enc) });
  return { connector: getConnector(userId, Number(info.lastInsertRowid)) };
}

export function updateConnector(userId, id, input = {}) {
  const existing = getConnector(userId, id);
  if (!existing) return { error: 'Connector not found.' };
  const { errors, value } = normaliseConnectorInput(input, existing);
  if (errors.length) return { error: errors[0], errors };
  const db = getDb();
  const slug = value.name !== existing.name ? uniqueSlug(userId, slugify(value.name), existing.id) : existing.slug;
  db.prepare(`
    UPDATE connectors SET name = ?, slug = ?, base_url = ?, method = ?, path = ?, auth_mode = ?, auth_header = ?,
      api_key_enc = ?, headers_json = ?, query_json = ?, body_json = ?, pagination_json = ?, records_path = ?,
      field_map_json = ?, platform_label = ?, allowed_hosts = ?, is_active = ?, updated_at = ?
    WHERE id = ? AND user_id = ?
  `).run(
    value.name, slug, value.base_url, value.method, value.path, value.auth_mode, value.auth_header,
    value.api_key_enc, JSON.stringify(value.headers_json), JSON.stringify(value.query_json), JSON.stringify(value.body_json),
    JSON.stringify(value.pagination_json), value.records_path, JSON.stringify(value.field_map_json),
    value.platform_label, value.allowed_hosts, value.is_active, nowIso(), existing.id, userId,
  );
  audit(userId, 'connector.update', { id: existing.id, has_key: Boolean(value.api_key_enc) });
  return { connector: getConnector(userId, existing.id) };
}

export function deleteConnector(userId, id) {
  const existing = getConnector(userId, id);
  if (!existing) return false;
  const info = getDb().prepare('DELETE FROM connectors WHERE id = ? AND user_id = ?').run(existing.id, userId);
  if (info.changes > 0) audit(userId, 'connector.delete', { id: existing.id });
  return info.changes > 0;
}

// ---------------------------------------------------------------------------
// Run history
// ---------------------------------------------------------------------------

export function listRuns(userId, { connectorId = null, limit = 50 } = {}) {
  const db = getDb();
  const rows = connectorId
    ? db.prepare('SELECT * FROM connector_runs WHERE user_id = ? AND connector_id = ? ORDER BY id DESC LIMIT ?').all(userId, connectorId, limit)
    : db.prepare('SELECT * FROM connector_runs WHERE user_id = ? ORDER BY id DESC LIMIT ?').all(userId, limit);
  return rows;
}

export function getRun(userId, id) {
  return getDb().prepare('SELECT * FROM connector_runs WHERE id = ? AND user_id = ?').get(Number(id), userId) || null;
}

export function publicRun(row, connectorName = null) {
  if (!row) return null;
  return {
    id: row.id,
    connector_id: row.connector_id,
    connector_name: connectorName || undefined,
    status: row.status,
    pages_fetched: row.pages_fetched,
    records_seen: row.records_seen,
    leads_imported: row.leads_imported,
    duplicates: row.duplicates,
    dropped: row.dropped,
    error: row.error || null,
    detail: safeJson(row.detail_json, null),
    started_at: row.started_at,
    finished_at: row.finished_at || null,
  };
}

// ---------------------------------------------------------------------------
// Request building
// ---------------------------------------------------------------------------

function fillTokens(value, tokens) {
  if (typeof value === 'string') {
    return value.replace(/\{(\w+)\}/g, (m, name) => (tokens[name] !== undefined ? String(tokens[name]) : m));
  }
  if (Array.isArray(value)) return value.map((v) => fillTokens(v, tokens));
  if (value && typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) out[k] = fillTokens(v, tokens);
    return out;
  }
  return value;
}

/** Build the URL, headers and body for one page of a connector run. */
export function buildRequest(connector, apiKey, page = 1, cursor = null, offset = null) {
  const pagination = connector.pagination || {};
  const type = pagination.type || 'page';
  const tokens = {
    page,
    per_page: pagination.size ?? 25,
    size: pagination.size ?? 25,
    offset: offset ?? pagination.offset_start ?? 0,
    cursor: cursor ?? '',
  };
  const path = fillTokens(String(connector.path || ''), tokens);
  const base = String(connector.base_url || '').replace(/\/+$/, '');
  const url = new URL(base + (path ? (path.startsWith('/') ? path : `/${path}`) : ''));

  const query = fillTokens({ ...(connector.query || {}) }, tokens);
  for (const [k, v] of Object.entries(query)) {
    if (v !== null && v !== undefined && v !== '') url.searchParams.set(k, String(v));
  }
  if (type === 'page') {
    url.searchParams.set(pagination.param || 'page', String(page));
    if (pagination.size_param) url.searchParams.set(pagination.size_param, String(pagination.size ?? 25));
  } else if (type === 'offset') {
    url.searchParams.set(pagination.param || 'offset', String(offset ?? pagination.offset_start ?? 0));
    if (pagination.size_param) url.searchParams.set(pagination.size_param, String(pagination.size ?? 25));
  } else if (type === 'cursor' && cursor) {
    url.searchParams.set(pagination.param || 'cursor', String(cursor));
    if (pagination.size_param) url.searchParams.set(pagination.size_param, String(pagination.size ?? 25));
  } else if (pagination.size_param && type !== 'none') {
    url.searchParams.set(pagination.size_param, String(pagination.size ?? 25));
  }

  if (apiKey && connector.auth_mode === 'query') {
    url.searchParams.set(connector.auth_header || 'api_key', apiKey);
  }

  const headers = {
    accept: 'application/json, text/csv, text/html;q=0.8, */*;q=0.5',
    ...(connector.headers || {}),
  };
  if (apiKey && connector.auth_mode === 'bearer') headers[connector.auth_header || 'Authorization'] = `Bearer ${apiKey}`;
  if (apiKey && connector.auth_mode === 'header') headers[connector.auth_header || 'x-api-key'] = apiKey;

  let body = null;
  if (String(connector.method || 'GET').toUpperCase() === 'POST') {
    const payload = fillTokens({ ...(connector.body || {}) }, tokens);
    body = JSON.stringify(payload);
    if (!Object.keys(headers).some((h) => h.toLowerCase() === 'content-type')) headers['content-type'] = 'application/json';
  }

  return { url: url.toString(), method: String(connector.method || 'GET').toUpperCase(), headers, body };
}

// ---------------------------------------------------------------------------
// Response → records
// ---------------------------------------------------------------------------

/** Resolve a dot path ("data.emails", "results[0].people") into a value. */
export function getByPath(obj, path) {
  const clean = String(path || '').trim();
  if (!clean) return undefined;
  const parts = clean.replace(/\[(\d+)\]/g, '.$1').split('.').filter((p) => p !== '');
  let node = obj;
  for (const part of parts) {
    if (node === null || node === undefined) return undefined;
    if (part === '*') {
      if (!Array.isArray(node)) return undefined;
      return node;
    }
    node = node[part];
  }
  return node;
}

function scalarString(v) {
  if (v === null || v === undefined) return null;
  if (typeof v === 'string') return v;
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  if (Array.isArray(v)) {
    for (const item of v) {
      const s = scalarString(item);
      if (s) return s;
    }
    return null;
  }
  if (typeof v === 'object') {
    return scalarString(v.value ?? v.email ?? v.address ?? v.number ?? v.sanitized_number ?? v.raw_number ?? v.name ?? v.url ?? null);
  }
  return null;
}

const OFFER_FIELDS = new Set([...SCALAR_FIELDS, ...SOCIAL_FIELDS, 'email', 'phone', 'website', 'company_domain', 'linkedin']);

/** Apply the user's field map to one builder (explicit mapping wins). */
function applyFieldMap(obj, builder, fieldMap, locator) {
  for (const [target, source] of Object.entries(fieldMap || {})) {
    const raw = getByPath(obj, source);
    const value = scalarString(raw);
    if (!value) continue;
    const opts = { method: `connector:field_map:${target}`, locator: `${locator}.${source}`, snippet: value.slice(0, 200), confidence: 0.95 };
    if (OFFER_FIELDS.has(target)) builder.offer(target, value, opts);
    else builder.addCustom(target, value, opts);
  }
}

function buildRecordBuilder(record, { platform, sourceUrl, locator, fieldMap }) {
  const b = new LeadBuilder({ sourceUrl, platform });
  if (record && typeof record === 'object' && !Array.isArray(record)) {
    extractRecord(record, b, { locator, sourceUrl });
    applyFieldMap(record, b, fieldMap, locator);
  } else if (typeof record === 'string') {
    extractFromTextInto(record, b, locator);
  } else if (Array.isArray(record)) {
    const obj = {};
    record.forEach((v, i) => { obj[`col_${i + 1}`] = v; });
    extractRecord(obj, b, { locator, sourceUrl });
  }
  return b;
}

function extractFromTextInto(text, builder, locator) {
  const tmp = extractFromText(text, { sourceUrl: builder.meta.sourceUrl, platform: builder.meta.platform });
  if (tmp[0]) builder.merge(tmp[0]);
  void locator;
}

function buildersFromBody(body, contentType, connector, url) {
  const platform = `connector:${connector.slug || slugify(connector.name)}`;
  const kind = sniffContentType(body, contentType);
  const fieldMap = connector.field_map || connector.field_map_json || {};
  const recordsPath = connector.records_path || '';

  if (kind === 'json') {
    let parsed;
    try { parsed = JSON.parse(body); } catch { return { builders: [], kind: 'json', error: 'The endpoint returned invalid JSON.' }; }
    if (recordsPath) {
      const found = getByPath(parsed, recordsPath);
      const list = Array.isArray(found) ? found : (found && typeof found === 'object' ? [found] : null);
      if (list) {
        const builders = [];
        for (let i = 0; i < list.length; i++) {
          const b = buildRecordBuilder(list[i], { platform, sourceUrl: url, locator: `$${recordsPath}[${i}]`, fieldMap });
          if (!b.isEmpty()) builders.push(b);
        }
        return { builders, kind: 'json', root: parsed };
      }
    }
    const res = extractFromJson(parsed, { sourceUrl: url, platform });
    // A field map still applies when the generic walk found records.
    const out = [];
    const rawRecords = collectObjectRecords(parsed, recordsPath);
    for (let i = 0; i < res.builders.length; i++) {
      const b = res.builders[i];
      const rec = rawRecords[i];
      if (rec && Object.keys(fieldMap || {}).length) applyFieldMap(rec, b, fieldMap, `$[${i}]`);
      out.push(b);
    }
    return { builders: out, kind: 'json', shape: res.shape, root: parsed };
  }
  if (kind === 'csv' || kind === 'tsv') {
    return { builders: extractFromCsv(body, { sourceUrl: url, platform }), kind: 'csv' };
  }
  if (kind === 'html') {
    const htmlRes = extractFromHtml(body, { sourceUrl: url, platform });
    const doc = parseHTML(body).document;
    const cards = extractCardsFromHtml(doc, { sourceUrl: url, platform });
    return { builders: cards.length >= 2 ? cards : htmlRes.builders, kind: 'html' };
  }
  if (kind === 'vcard') {
    return { builders: extractFromText(body, { sourceUrl: url, platform }), kind: 'text' };
  }
  const b = new LeadBuilder({ sourceUrl: url, platform });
  extractFromTextInto(body, b, '$text');
  return { builders: b.isEmpty() ? [] : [b], kind: 'text' };
}

/** Best-effort list of plain-object records from a parsed JSON document. */
function collectObjectRecords(root, recordsPath) {
  if (recordsPath) {
    const found = getByPath(root, recordsPath);
    if (Array.isArray(found)) return found;
    if (found && typeof found === 'object') return [found];
  }
  const out = [];
  const visit = (node, depth) => {
    if (!node || typeof node !== 'object' || depth > 4) return;
    if (Array.isArray(node)) {
      for (const item of node) {
        if (item && typeof item === 'object' && !Array.isArray(item)) out.push(item);
      }
      return;
    }
    for (const v of Object.values(node)) {
      if (Array.isArray(v) && v.some((x) => x && typeof x === 'object' && !Array.isArray(x))) {
        for (const item of v) if (item && typeof item === 'object' && !Array.isArray(item)) out.push(item);
        return;
      }
    }
    for (const v of Object.values(node)) visit(v, depth + 1);
  };
  visit(root, 0);
  return out;
}

// ---------------------------------------------------------------------------
// Fetching + pagination
// ---------------------------------------------------------------------------

async function callEndpoint(url, init, { fetchImpl = null } = {}) {
  if (typeof fetchImpl === 'function') {
    const res = await fetchImpl(url, { method: init.method, headers: init.headers, body: init.body ?? undefined });
    const status = res.status ?? 200;
    const text = typeof res.text === 'function' ? await res.text() : String(res.body ?? res.text ?? '');
    const contentType = (res.headers && typeof res.headers.get === 'function' ? res.headers.get('content-type') : null) || '';
    return { status, text: String(text ?? ''), contentType };
  }
  const res = await fetchUrl(url, {
    method: init.method,
    headers: init.headers,
    body: init.body ?? undefined,
    skipRobots: true, // the user's own API endpoint, not a public web page to crawl
  });
  return { status: res.status, text: res.body || '', contentType: res.contentType || '' };
}

/**
 * Run a connector against its API and return the extracted leads. No database
 * writes happen here — the caller decides whether to store the result.
 *
 * @returns {Promise<{ok:boolean, pages:number, recordsSeen:number, leads:object[], dropped:object[], duplicates:number, error:string|null, urls:string[]}>}
 */
export async function runConnector(connector, {
  fetchImpl = null,
  maxPages = null,
  maxLeads = 5000,
  apiKey = undefined,
} = {}) {
  const key = apiKey !== undefined ? apiKey : decryptSecret(connector.api_key_enc);
  const secrets = key ? [key] : [];
  const pagination = normalisePagination(connector.pagination || safeJson(connector.pagination_json, {}), {});
  const pageCap = Math.max(1, Math.min(Number(maxPages || pagination.max_pages || 1) || 1, 50));
  const platform = `connector:${connector.slug || slugify(connector.name)}`;
  const leads = [];
  const dropped = [];
  const urls = [];
  let pages = 0;
  let recordsSeen = 0;
  let duplicates = 0;
  let error = null;
  let cursor = null;
  let offset = pagination.offset_start ?? 0;
  const seenPageKeys = new Set();

  const demoBase = /^demo:\/\//i.test(String(connector.base_url || ''));
  const demoName = demoBase ? String(connector.base_url).replace(/^demo:\/\//i, '') : '';
  const loopPages = demoBase ? 1 : pageCap; // an offline fixture has exactly one page
  for (let page = pagination.start ?? 1; pages < loopPages; page++) {
    const req = buildRequest(connector, demoBase ? '' : key, page, cursor, offset);
    urls.push(redactSecrets(req.url, secrets));
    let res;
    try {
      if (demoBase) {
        const fx = loadFixture(demoName);
        res = { status: fx.status ?? 200, text: fx.body, contentType: fx.contentType };
      } else {
        res = await callEndpoint(req.url, req, { fetchImpl });
      }
    } catch (err) {
      const msg = err instanceof FetchError ? err.message : `Request failed: ${err?.message || 'network error'}`;
      error = redactSecrets(msg, secrets);
      break;
    }
    if (res.status >= 400) {
      const hint = res.status === 401 || res.status === 403
        ? ' Check the API key, the auth header name and that your plan allows this endpoint.'
        : res.status === 429 ? ' The API rate-limited this run — try again shortly or lower pages per run.'
        : '';
      error = redactSecrets(`The API returned HTTP ${res.status}.${hint}`, secrets);
      break;
    }
    pages++;
    // Never hand the raw request URL (which may carry a query-string key) to
    // anything that persists it: redact before parsing so source_url is clean.
    const safeUrl = redactSecrets(req.url, secrets).replace(/([?&])(api_key|access_token|token|key|apikey)=[^&]*/gi, '$1$2=••••');
    let out;
    try {
      out = buildersFromBody(res.text, res.contentType, connector, safeUrl);
    } catch (err) {
      error = redactSecrets(`Could not read the API response: ${err?.message || 'parse error'}`, secrets);
      break;
    }
    if (out.error) { error = out.error; break; }

    const pageLeads = [];
    for (const b of out.builders) {
      if (recordsSeen >= maxLeads * 4) break;
      recordsSeen++;
      b.meta.platform = platform;
      if (!b.meta.sourceUrl) b.meta.sourceUrl = safeUrl;
      const built = b.build();
      const reason = leadGateReason(built);
      if (reason) {
        dropped.push({ name: built.name, company: built.company, email: built.email, phone: built.phone, reason });
        continue;
      }
      pageLeads.push(built);
    }
    for (const lead of pageLeads) {
      if (leads.length >= maxLeads) break;
      leads.push(lead);
    }

    // Pagination decisions
    if (demoBase || pagination.type === 'none') break;
    if (!out.builders.length) break;
    if (leads.length >= maxLeads) break;
    if (pagination.type === 'offset') {
      const step = Number(pagination.size) || out.builders.length || 25;
      offset += step;
    } else if (pagination.type === 'cursor') {
      const next = pagination.cursor_path ? scalarString(getByPath(out.root, pagination.cursor_path)) : null;
      if (!next || next === cursor || seenPageKeys.has(next)) break;
      seenPageKeys.add(next);
      cursor = next;
    }
    // A short page means the API has no more rows to give.
    if (pagination.size && out.builders.length > 0 && out.builders.length < pagination.size && pagination.type !== 'cursor') break;
  }

  const ok = !error && (leads.length > 0 || pages > 0);
  return { ok, pages, recordsSeen, leads, dropped, duplicates, error, urls, platform };
}

/**
 * Run a connector and store the extracted leads. Records the run in
 * `connector_runs`, updates `connectors.last_run_at` and audits it.
 */
export async function executeConnectorRun(userId, connectorId, {
  fetchImpl = null,
  maxPages = null,
  maxLeads = 5000,
  store = true,
  dryRun = false,
} = {}) {
  const connector = getConnector(userId, connectorId);
  if (!connector) return { error: 'Connector not found.', notFound: true };
  const db = getDb();
  const startedAt = nowIso();
  const connectorView = {
    ...connector,
    headers: safeJson(connector.headers_json, {}),
    query: safeJson(connector.query_json, {}),
    body: safeJson(connector.body_json, {}),
    pagination: safeJson(connector.pagination_json, {}),
    field_map: safeJson(connector.field_map_json, {}),
  };
  let info;
  if (!dryRun) {
    info = db.prepare(`INSERT INTO connector_runs (connector_id, user_id, status, started_at, created_at) VALUES (?, ?, 'running', ?, ?)`)
      .run(connector.id, userId, startedAt, startedAt);
  }
  const result = await runConnector(connectorView, { fetchImpl, maxPages, maxLeads });
  let imported = 0;
  let dupes = result.duplicates;
  if (store && !dryRun && result.leads.length) {
    const stored = storeLeads(userId, result.leads, { platform: result.platform });
    imported = stored.imported;
    dupes += stored.duplicates;
  }
  const status = result.error ? (result.leads.length ? 'partial' : 'failed') : 'completed';
  const finishedAt = nowIso();
  const detail = {
    pages: result.pages,
    records_seen: result.recordsSeen,
    sample: result.leads.slice(0, 5).map((l) => ({ name: l.name, title: l.title, company: l.company, email: l.email, phone: l.phone })),
    dropped_reasons: summariseDropped(result.dropped),
    max_pages: maxPages || connectorView.pagination.max_pages || null,
    dry_run: Boolean(dryRun),
  };
  let run = null;
  if (!dryRun) {
    db.prepare(`
      UPDATE connector_runs SET status = ?, pages_fetched = ?, records_seen = ?, leads_imported = ?, duplicates = ?,
        dropped = ?, error = ?, detail_json = ?, finished_at = ? WHERE id = ?
    `).run(status, result.pages, result.recordsSeen, imported, dupes, result.dropped.length, result.error, JSON.stringify(detail), finishedAt, Number(info.lastInsertRowid));
    db.prepare('UPDATE connectors SET last_run_at = ? WHERE id = ? AND user_id = ?').run(finishedAt, connector.id, userId);
    run = getRun(userId, Number(info.lastInsertRowid));
    audit(userId, 'connector.run', {
      connector_id: connector.id, run_id: run.id, status, pages: result.pages, records: result.recordsSeen,
      imported, duplicates: dupes, dropped: result.dropped.length,
    });
  }
  return {
    ok: !result.error,
    status,
    run: run ? publicRun(run) : null,
    connector: publicConnector(connector),
    pages: result.pages,
    recordsSeen: result.recordsSeen,
    imported,
    duplicates: dupes,
    dropped: result.dropped.length,
    droppedReasons: detail.dropped_reasons,
    sample: detail.sample,
    leads: dryRun ? result.leads : undefined,
    error: result.error,
  };
}

function summariseDropped(dropped = []) {
  const out = {};
  for (const d of dropped) out[d.reason || 'unknown'] = (out[d.reason || 'unknown'] || 0) + 1;
  return out;
}

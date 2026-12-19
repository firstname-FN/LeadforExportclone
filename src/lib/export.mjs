// Export helpers: CSV (RFC 4180, Excel-safe), JSON and evidence bundles.
// No paywalls, no credit counters, no billing hooks anywhere.

import { SOCIAL_FIELDS } from './extract/evidence.mjs';

export const BASE_COLUMNS = [
  'lead_id', 'source_url', 'platform', 'extracted_at',
  'name', 'first_name', 'last_name', 'title', 'seniority', 'department',
  'email', 'email_type', 'phone', 'company', 'company_domain', 'website',
  'industry', 'location', 'linkedin', 'twitter', 'facebook', 'instagram',
  'github', 'youtube', 'tiktok', 'other_socials',
  'skills', 'technologies', 'experience', 'education',
  'company_size', 'revenue', 'founded', 'funding', 'description',
  'completeness', 'evidence_count', 'warnings',
];

const BASE_SET = new Set(BASE_COLUMNS);

function joinList(value) {
  if (Array.isArray(value)) return value.map((v) => (typeof v === 'object' ? JSON.stringify(v) : String(v))).join('; ');
  if (value && typeof value === 'object') return JSON.stringify(value);
  return value ?? '';
}

/** Columns = base + any extra socials/custom keys discovered in the lead set. */
export function buildColumns(leads) {
  const extraSocial = new Set();
  const extraCustom = new Set();
  for (const lead of leads) {
    const data = typeof lead.data === 'string' ? JSON.parse(lead.data) : (lead.data || {});
    for (const key of Object.keys(data.socials || {})) {
      const col = key === 'linkedin' || key === 'twitter' || key === 'facebook' || key === 'instagram' || key === 'github' || key === 'youtube' || key === 'tiktok'
        ? key : `social_${key}`;
      if (!BASE_SET.has(col)) extraSocial.add(col);
    }
    for (const key of Object.keys(data.custom || {})) {
      // skip internal helper arrays that don't make sense as columns
      if (key === 'row_values') continue;
      extraCustom.add(key);
    }
  }
  return [
    ...BASE_COLUMNS,
    ...[...extraSocial].sort(),
    ...[...extraCustom].sort().map((k) => `x_${k}`),
  ];
}

/** Prevent CSV formula injection while keeping phone numbers readable. */
export function neutralizeFormula(value) {
  if (typeof value !== 'string' || !value) return value;
  if (!/^[=+\-@\t\r]/.test(value)) return value;
  // Phone-like values ("+91 98220 44112", "+1 (415) 555-0100") are kept intact.
  if (/^\+[\d\s().-]{7,}$/.test(value)) return value;
  return "'" + value;
}

export function csvEscape(value) {
  if (value === null || value === undefined) return '';
  let s = typeof value === 'object' ? JSON.stringify(value) : String(value);
  s = neutralizeFormula(s);
  if (/[",\r\n]/.test(s)) {
    return '"' + s.replaceAll('"', '""') + '"';
  }
  return s;
}

export function leadToRow(lead, columns, { includeEvidence = false } = {}) {
  const data = typeof lead.data === 'string' ? JSON.parse(lead.data) : (lead.data || {});
  const socials = data.socials || {};
  const custom = data.custom || {};
  const evidence = typeof lead.evidence === 'string' ? JSON.parse(lead.evidence || '[]') : (lead.evidence || []);
  const warnings = typeof lead.warnings === 'string' ? JSON.parse(lead.warnings || '[]') : (lead.warnings || []);

  const row = {};
  row.lead_id = lead.id ?? '';
  row.source_url = lead.source_url || data.source_url || '';
  row.platform = lead.platform || data.platform || '';
  row.extracted_at = data.extracted_at || lead.created_at || '';
  row.name = lead.name || data.name || '';
  row.first_name = data.first_name || '';
  row.last_name = data.last_name || '';
  row.title = lead.title || data.title || '';
  row.seniority = data.seniority || '';
  row.department = data.department || '';
  row.email = lead.email || data.email || '';
  row.email_type = data.email_type || '';
  row.phone = lead.phone || data.phone || '';
  row.company = lead.company || data.company || '';
  row.company_domain = lead.company_domain || data.company_domain || '';
  row.website = data.website || '';
  row.industry = lead.industry || data.industry || '';
  row.location = lead.location || data.location || '';
  row.linkedin = lead.linkedin || socials.linkedin || '';
  row.twitter = socials.twitter || socials.x || '';
  row.facebook = socials.facebook || '';
  row.instagram = socials.instagram || '';
  row.github = socials.github || '';
  row.youtube = socials.youtube || '';
  row.tiktok = socials.tiktok || '';
  const other = Object.entries(socials).filter(([k]) => !['linkedin', 'twitter', 'x', 'facebook', 'instagram', 'github', 'youtube', 'tiktok'].includes(k));
  row.other_socials = other.map(([k, v]) => `${k}: ${v}`).join(' | ');
  row.skills = joinList(data.skills || []);
  row.technologies = joinList(data.technologies || []);
  row.experience = joinList((data.experience || []).map((e) => [e.title, e.company, e.duration].filter(Boolean).join(' @ ')));
  row.education = joinList((data.education || []).map((e) => [e.degree, e.school].filter(Boolean).join(', ')));
  row.company_size = custom.company_size || custom.employees || '';
  row.revenue = custom.revenue || '';
  row.founded = custom.founded || '';
  row.funding = joinList(custom.funding ?? '');
  row.description = data.description || '';
  row.completeness = data.completeness ?? lead.completeness ?? '';
  row.evidence_count = evidence.length;
  row.warnings = warnings.join(' | ');
  if (includeEvidence) row.evidence_json = JSON.stringify(evidence);

  for (const col of columns) {
    if (row[col] !== undefined) continue;
    if (col.startsWith('x_')) {
      row[col] = joinList(custom[col.slice(2)]);
    } else if (col.startsWith('social_')) {
      row[col] = socials[col.slice('social_'.length)] || '';
    } else {
      row[col] = '';
    }
  }
  return row;
}

export function toCsv(leads, options = {}) {
  const columns = options.columns || buildColumns(leads);
  const includeEvidence = Boolean(options.includeEvidence);
  const cols = includeEvidence ? [...columns, 'evidence_json'] : columns;
  const lines = [cols.map(csvEscape).join(',')];
  for (const lead of leads) {
    const row = leadToRow(lead, columns, { includeEvidence });
    lines.push(cols.map((c) => csvEscape(row[c] ?? '')).join(','));
  }
  // Excel opens UTF-8 CSVs correctly with a BOM
  return '\uFEFF' + lines.join('\r\n') + '\r\n';
}

export function toJsonExport(leads, { includeEvidence = true } = {}) {
  const items = leads.map((lead) => {
    const data = typeof lead.data === 'string' ? JSON.parse(lead.data) : (lead.data || {});
    const evidence = typeof lead.evidence === 'string' ? JSON.parse(lead.evidence || '[]') : (lead.evidence || []);
    const warnings = typeof lead.warnings === 'string' ? JSON.parse(lead.warnings || '[]') : (lead.warnings || []);
    const out = {
      id: lead.id,
      source_url: lead.source_url || data.source_url || null,
      platform: lead.platform || data.platform || null,
      created_at: lead.created_at,
      ...data,
    };
    delete out.evidence;
    if (includeEvidence) out.evidence = evidence;
    out.warnings = warnings;
    return out;
  });
  return JSON.stringify({
    generator: 'LeadForge',
    exported_at: new Date().toISOString(),
    count: items.length,
    leads: items,
  }, null, 2);
}

export function exportFilename(format, prefix = 'leadforge') {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const ext = format === 'json' ? 'json' : format === 'csv-evidence' ? 'evidence.csv' : 'csv';
  return `${prefix}-${stamp}.${ext}`;
}

export { SOCIAL_FIELDS };

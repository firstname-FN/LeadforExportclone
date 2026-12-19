// Text, CSV/TSV and vCard extractor for pasted blobs or plain-text responses.

import { LeadBuilder } from './evidence.mjs';
import { extractRecord } from './json.mjs';
import {
  extractEmailsFromText, extractPhonesFromText, extractSocialsFromText, sanitizeText,
  titleCaseName, normalizeUrl, detectSocial,
} from './patterns.mjs';

const LABELED_FIELDS = [
  ['name', /\b(?:full\s*name|contact\s*name|name)\s*[:\-]\s*([^\n,|;]{2,80})/i],
  ['title', /\b(?:job\s*title|designation|title|position|role|headline)\s*[:\-]\s*([^\n|;]{2,120})/i],
  ['company', /\b(?:company(?:\s*name)?|organization|employer|firm|business)\s*[:\-]\s*([^\n|;]{2,120})/i],
  ['location', /\b(?:location|address|city|based\s+in)\s*[:\-]\s*([^\n|;]{2,160})/i],
  ['industry', /\b(?:industry|sector|vertical)\s*[:\-]\s*([^\n|;]{2,80})/i],
];

export function extractFromText(text, meta = {}) {
  const s = String(text || '');
  const b = new LeadBuilder({ sourceUrl: meta.sourceUrl || null, platform: meta.platform || 'text' });

  for (const e of extractEmailsFromText(s)) {
    b.offerEmail(e.email, { method: e.source === 'obfuscated' ? 'text:obfuscated_email' : 'text:email', locator: 'text', snippet: e.raw, confidence: e.source === 'obfuscated' ? 0.65 : 0.75 });
  }
  for (const p of extractPhonesFromText(s)) {
    b.offerPhone(p.phone, p.raw, { method: p.labeled ? 'text:labeled_phone' : 'text:intl_phone', locator: 'text', snippet: p.raw, confidence: p.labeled ? 0.75 : 0.55 });
  }
  for (const soc of extractSocialsFromText(s)) {
    b.offerSocial(soc.platform, soc.url, soc.kind, { method: 'text:social_url', locator: 'text', snippet: soc.raw, confidence: 0.75 });
  }
  for (const [field, re] of LABELED_FIELDS) {
    const m = s.match(re);
    if (m && m[1]) {
      const value = sanitizeText(m[1].split(/[|;]/)[0], 160);
      if (value && !/^(n\/?a|none|null|unknown|-+)$/i.test(value)) {
        b.offer(field, value, { method: `text:labeled_${field}`, locator: 'text', snippet: m[0].slice(0, 200), confidence: 0.7 });
      }
    }
  }
  // A line that is only a person name right before a role line (e.g. signature blocks)
  const lines = s.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  for (let i = 0; i < Math.min(lines.length - 1, 20); i++) {
    const line = lines[i];
    if (/^[A-Z][\p{L}'-]+(?:\s+[A-Z][\p{L}'-]+){1,3}$/u.test(line) && line.length <= 50 && !b.fields.name) {
      b.offer('name', titleCaseName(line), { method: 'text:name_line', locator: `line:${i + 1}`, snippet: line, confidence: 0.45 });
    }
  }
  b.addCustom('raw_text_length', String(s.length), { method: 'text:meta', confidence: 0.9 });
  return [b];
}

// ---------- CSV / TSV ----------

/** RFC4180-ish CSV parser supporting quotes, embedded newlines and CRLF. */
export function parseCsv(input, delimiter) {
  const text = String(input || '').replace(/^\uFEFF/, '');
  let delim = delimiter;
  if (!delim) {
    const headerLine = text.split(/\r?\n/, 1)[0] || '';
    const counts = [',', '\t', ';', '|'].map((d) => ({ d, n: headerLine.split(d).length }));
    counts.sort((a, b) => b.n - a.n);
    delim = counts[0].n > 1 ? counts[0].d : ',';
  }
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; }
        else inQuotes = false;
      } else {
        field += ch;
      }
      continue;
    }
    if (ch === '"') { inQuotes = true; continue; }
    if (ch === delim) { row.push(field); field = ''; continue; }
    if (ch === '\r') {
      if (text[i + 1] === '\n') i++;
      row.push(field); field = '';
      rows.push(row); row = [];
      continue;
    }
    if (ch === '\n') {
      row.push(field); field = '';
      rows.push(row); row = [];
      continue;
    }
    field += ch;
  }
  if (field.length || row.length) { row.push(field); rows.push(row); }
  // Drop fully empty trailing rows
  return rows.filter((r) => r.some((c) => String(c).trim() !== ''));
}

export function extractFromCsv(csvText, meta = {}) {
  const rows = parseCsv(csvText);
  if (!rows.length) return [];
  const header = rows[0].map((h) => String(h).trim());
  const headerLooksLikeData = header.some((h) => /@/.test(h)) || header.every((h) => /^[+()\d\s.-]+$/.test(h));
  const dataRows = headerLooksLikeData ? rows : rows.slice(1);
  const builders = [];

  // Map header names to canonical fields (reuses the JSON schema aliases)
  const headers = headerLooksLikeData ? header.map((_, i) => `col_${i + 1}`) : header;

  // If header names are unhelpful (col_1, col_2...), try to infer from first data row content
  for (let r = 0; r < dataRows.length; r++) {
    const cells = dataRows[r];
    const b = new LeadBuilder({ sourceUrl: meta.sourceUrl || null, platform: meta.platform || 'csv' });
    const recordObj = {};
    for (let c = 0; c < headers.length; c++) {
      const key = headers[c] || `col_${c + 1}`;
      const value = cells[c] !== undefined ? String(cells[c]).trim() : '';
      if (value) recordObj[key] = value;
    }
    // Build a JSON-ish record and run it through extractRecord for schema mapping
    extractRecord(recordObj, b, { locator: `$row[${r + 2}]`, sourceUrl: meta.sourceUrl, context: 'person' });
    // Also run free-text scans over the joined row so unlabeled emails/phones/socials are never lost
    const joined = cells.join(' | ');
    for (const e of extractEmailsFromText(joined)) b.offerEmail(e.email, { method: 'csv:email_cell', locator: `$row[${r + 2}]`, snippet: e.raw, confidence: 0.75 });
    for (const p of extractPhonesFromText(joined)) b.offerPhone(p.phone, p.raw, { method: 'csv:phone_cell', locator: `$row[${r + 2}]`, snippet: p.raw, confidence: 0.65 });
    for (const soc of extractSocialsFromText(joined)) b.offerSocial(soc.platform, soc.url, soc.kind, { method: 'csv:social_cell', locator: `$row[${r + 2}]`, snippet: soc.raw, confidence: 0.75 });
    if (!b.isEmpty()) {
      b.addCustom('csv_row', String(r + 1), { method: 'csv:row_index', confidence: 0.9 });
      builders.push(b);
    }
  }
  return builders;
}

// ---------- vCard ----------

export function extractFromVcard(vcardText, meta = {}) {
  const unfolded = String(vcardText || '').replace(/\r?\n[ \t]/g, '');
  const cards = unfolded.split(/BEGIN:VCARD/i).map((c) => c.trim()).filter(Boolean);
  const builders = [];
  for (const card of cards) {
    const b = parseVcardBlock('BEGIN:VCARD\n' + card, meta);
    if (!b.isEmpty()) builders.push(b);
  }
  return builders;
}

function parseVcardBlock(vcardText, meta = {}) {
  const b = new LeadBuilder({ sourceUrl: meta.sourceUrl || null, platform: meta.platform || 'vcard' });
  const unfolded = String(vcardText || '');
  const lines = unfolded.split(/\r?\n/);
  for (const line of lines) {
    if (/^END:VCARD/i.test(line)) break;
    const idx = line.indexOf(':');
    if (idx === -1) continue;
    const rawKey = line.slice(0, idx);
    const key = rawKey.split(';')[0].toLowerCase().replace(/^item\d+\./, '');
    let value = line.slice(idx + 1).trim();
    const params = rawKey.toLowerCase();
    if (!value) continue;
    if (key === 'fn') b.offer('name', value, { method: 'vcard:fn', locator: 'FN', snippet: value, confidence: 0.85 });
    else if (key === 'n') {
      const [last, first] = value.split(';');
      b.offer('name', [first, last].filter(Boolean).join(' '), { method: 'vcard:n', locator: 'N', snippet: value, confidence: 0.8 });
    } else if (key === 'email') b.offerEmail(value, { method: 'vcard:email', locator: 'EMAIL', snippet: value, confidence: 0.9 });
    else if (key === 'tel') b.offerPhone(value, value, { method: 'vcard:tel', locator: 'TEL', snippet: value, confidence: 0.85 });
    else if (key === 'title') b.offer('title', value, { method: 'vcard:title', locator: 'TITLE', snippet: value, confidence: 0.85 });
    else if (key === 'org') b.offer('company', value.split(';')[0], { method: 'vcard:org', locator: 'ORG', snippet: value, confidence: 0.85 });
    else if (key === 'role') { if (!b.fields.title) b.offer('title', value, { method: 'vcard:role', locator: 'ROLE', snippet: value, confidence: 0.7 }); }
    else if (key === 'url' || key === 'x-socialprofile' || key === 'x-social-profile') {
      let url = value;
      if (!/^https?:/i.test(url)) url = 'https://' + url;
      const soc = detectSocial(url);
      if (soc) b.offerSocial(soc.platform, soc.url, soc.kind, { method: 'vcard:url', locator: params.toUpperCase(), snippet: value, confidence: 0.85 });
      else {
        const norm = normalizeUrl(url);
        if (norm) b.offer('website', norm, { method: 'vcard:url', locator: 'URL', snippet: value, confidence: 0.7 });
      }
    } else if (key === 'adr') {
      const parts = value.split(';').map((p) => p.trim()).filter(Boolean);
      if (parts.length) b.offer('location', parts.join(', '), { method: 'vcard:adr', locator: 'ADR', snippet: value, confidence: 0.75 });
    } else if (key === 'note') {
      b.offer('description', value, { method: 'vcard:note', locator: 'NOTE', snippet: value, confidence: 0.6 });
    } else if (key === 'x-linkedin' || params.includes('linkedin')) {
      b.offerSocial('linkedin', value, 'person', { method: 'vcard:linkedin', locator: 'X-LINKEDIN', snippet: value, confidence: 0.85 });
    }
  }
  return b;
}

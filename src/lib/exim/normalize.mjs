// Normalisation helpers shared by the EXIM CRM importers, dedupe, and scoring.
// Kept dependency-free so tests can import them in isolation.

import { normalizeDomain } from '../extract/patterns.mjs';

/** Lower-case, trim and collapse internal whitespace. */
export function cleanText(value) {
  if (value === null || value === undefined) return '';
  return String(value).replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim();
}

/** Title-case a person/company name, keeping acronyms and punctuation. */
export function cleanName(value) {
  const s = cleanText(value);
  if (!s) return '';
  return s.replace(/\b([a-z])/g, (m) => m.toUpperCase());
}

/** A website URL from a bare domain, keeping the scheme when given. */
export function normalizeWebsite(value) {
  const s = cleanText(value);
  if (!s) return '';
  if (/^https?:\/\//i.test(s)) return s.replace(/\/+$/, '');
  if (/^[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,24}(\/.*)?$/i.test(s)) return `https://${s.replace(/\/+$/, '')}`;
  return '';
}

export function websiteDomain(value) {
  const site = normalizeWebsite(value);
  if (site) {
    const d = normalizeDomain(site);
    if (d) return d;
  }
  return normalizeDomain(cleanText(value)) || '';
}

export function normalizeEmail(value) {
  const s = cleanText(value).toLowerCase();
  if (!s) return '';
  const m = s.match(/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/i);
  if (!m) return '';
  // Trim a leading run of word characters that really belongs to prose (e.g. "ltdinfo@…")
  const at = m[0].indexOf('@');
  const local = m[0].slice(0, at);
  return `${local}@${m[0].slice(at + 1)}`.toLowerCase();
}

export function normalizePhone(value) {
  const s = cleanText(value);
  if (!s) return '';
  // Keep a readable international form; strip letters.
  let digits = s.replace(/[^\d+]/g, '');
  if (digits.startsWith('00')) digits = '+' + digits.slice(2);
  if (digits.startsWith('+')) return '+' + digits.replace(/\+/g, '');
  if (digits.length === 10) return `+91${digits}`; // India-first default for uploaded sheets
  return digits;
}

export function normalizeLinkedIn(value) {
  const s = cleanText(value);
  if (!s) return '';
  if (/linkedin\.com\//i.test(s)) return s.replace(/\/+$/, '');
  if (/^[a-z0-9-]+$/i.test(s)) return `https://www.linkedin.com/in/${s}`;
  return '';
}

const DOMAIN_FREE_MAIL = new Set([
  'gmail.com', 'googlemail.com', 'yahoo.com', 'yahoo.co.in', 'yahoo.co.uk', 'hotmail.com', 'outlook.com', 'live.com',
  'msn.com', 'icloud.com', 'me.com', 'aol.com', 'protonmail.com', 'rediffmail.com', 'mail.com', 'yandex.com', 'gmx.com',
]);

export function isFreeMailDomain(d) {
  return DOMAIN_FREE_MAIL.has(String(d || '').toLowerCase());
}

/** Stable identity key for dedupe: domain (if not free-mail) → email → phone → company+city. */
export function identityKey(lead) {
  const d = lead.company_domain || (lead.email ? websiteDomain(lead.email.split('@')[1] || '') : '');
  const emailDomain = d && !d.includes('.') ? '' : d;
  if (lead.email) {
    const ed = lead.email.split('@')[1] || '';
    if (ed && !isFreeMailDomain(ed)) return `domain:${ed.toLowerCase()}`;
  }
  if (lead.company_domain && !isFreeMailDomain(lead.company_domain)) return `domain:${lead.company_domain.toLowerCase()}`;
  if (lead.email) return `email:${lead.email.toLowerCase()}`;
  if (lead.phone) return `phone:${lead.phone.replace(/[^\d]/g, '')}`;
  const co = (lead.company || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const city = (lead.location || lead.country || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  if (co) return `name:${co}${city ? `|${city}` : ''}`;
  return null;
}

/** True when the value looks like a generic mailbox rather than a named person. */
export function isGenericEmail(email) {
  if (!email) return false;
  const local = email.split('@')[0].toLowerCase();
  return /^(info|sales|export|exports|import|imports|contact|contactus|hello|admin|office|enquiry|enquiries|inquiry|inquiries|support|service|customer|care|team|business|purchase|purchasing|procurement|sourcing|buying|orders|order|marketing|accounts|mail|general)$/.test(local)
    || /^(info|sales|contact|export|import|purchase|procurement)[._-]/.test(local);
}

/** Map an arbitrary uploaded header to a canonical EXIM field name. */
const HEADER_ALIASES = {
  company: ['company', 'company name', 'company_name', 'organization', 'organisation', 'org', 'account', 'account name', 'importer', 'importer name', 'buyer', 'buyer name', 'consignee', 'consignee name', 'firm', 'firm name', 'business name', 'name of company', 'companyname'],
  contact_name: ['name', 'contact', 'contact name', 'full name', 'full_name', 'person', 'person name', 'contact person', 'contact_person', 'buyer name', 'owner', 'owner name', 'director', 'director name', 'first name', 'first_name'],
  title: ['title', 'job title', 'job_title', 'designation', 'position', 'role', 'job role', 'jobrole', 'contact title'],
  email: ['email', 'e-mail', 'e mail', 'email address', 'email_address', 'mail', 'contact email', 'contact_email', 'business email', 'work email', 'email id'],
  phone: ['phone', 'phone number', 'phone_number', 'mobile', 'mobile number', 'tel', 'telephone', 'contact number', 'contact_number', 'whatsapp', 'whatsapp number', 'landline', 'phone no', 'ph', 'cell'],
  website: ['website', 'web', 'web site', 'website url', 'url', 'site', 'company website', 'company_website', 'domain', 'homepage', 'website_url'],
  location: ['location', 'city', 'address', 'full address', 'address line', 'state', 'region', 'province', 'town', 'location city'],
  country: ['country', 'country name', 'country_name', 'nation', 'importer country', 'buyer country', 'destination country', 'destination'],
  industry: ['industry', 'sector', 'vertical', 'category', 'product', 'products', 'commodity', 'product name', 'goods', 'item', 'hs code', 'hs_code', 'hsn', 'hsn code'],
  linkedin: ['linkedin', 'linkedin url', 'linkedin profile', 'linkedin_url', 'linkedin link'],
  socials: ['twitter', 'facebook', 'instagram', 'x', 'x handle', 'twitter handle'],
  shipment_value: ['shipment value', 'shipment_value', 'value', 'value usd', 'value_usd', 'trade value', 'trade_value', 'amount', 'amount usd', 'invoice value', 'fob value', 'cif value', 'total value'],
  container: ['container', 'container type', 'container_type', 'containers', 'container count', 'no of containers', 'quantity', 'qty', 'fcl', 'teu'],
  trade_partner: ['trade partner', 'trade_partner', 'supplier', 'seller', 'shipper', 'shipper name', 'exporter', 'exporter name', 'counterparty', 'partner', 'manufacturer'],
  hs_code: ['hs code', 'hs_code', 'hsn', 'hsn code', 'hsn_code', 'hts code', 'hts_code', 'hs'],
  port: ['port', 'port of loading', 'port of discharge', 'pol', 'pod', 'loading port', 'discharge port', 'destination port'],
  shipment_date: ['date', 'shipment date', 'shipment_date', 'ship date', 'bill date', 'import date', 'arrival date', 'invoice date'],
  source: ['source', 'source url', 'source_url', 'origin', 'platform'],
};

const ALIAS_LOOKUP = (() => {
  const map = new Map();
  for (const [canonical, aliases] of Object.entries(HEADER_ALIASES)) {
    for (const a of aliases) map.set(a, canonical);
  }
  return map;
})();

/** Best-effort canonical field for a raw header cell (null when unknown). */
export function canonicalHeader(header) {
  const key = cleanText(header).toLowerCase().replace(/[_-]+/g, ' ').replace(/[^a-z0-9 ]/g, '').trim();
  if (!key) return null;
  if (ALIAS_LOOKUP.has(key)) return ALIAS_LOOKUP.get(key);
  // Loose contains match for decorated headers like "Importer Company Name (2024)".
  for (const [alias, canonical] of ALIAS_LOOKUP) {
    if (alias.length >= 4 && (key === alias || key.includes(alias))) return canonical;
  }
  return null;
}

export { cleanText as text };

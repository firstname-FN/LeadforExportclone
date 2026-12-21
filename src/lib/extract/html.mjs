// Universal HTML extractor: JSON-LD, embedded app state, microdata, mailto/tel
// links, social anchors, visible text heuristics and title parsing.
//
// Works on any server-rendered page or client-rendered page whose data is
// embedded in <script> state blobs (__NEXT_DATA__, Apollo state, Nuxt, etc.).

import { parseHTML } from 'linkedom';
import { LeadBuilder } from './evidence.mjs';
import {
  cleanEmail, normalizeUrl, detectSocial, normalizeSocialUrl, extractEmailsFromText,
  extractPhonesFromText, extractSocialsFromText, normalizePhone, looksLikePhone,
  titleCaseName, sanitizeText, normalizeDomain,
} from './patterns.mjs';
import { extractFromJson, extractRecord, classifyRecord } from './json.mjs';

const ROLE_KEYWORDS = /\b(engineer|developer|manager|director|founder|co-?founder|ceo|cto|cfo|coo|cmo|vp|vice president|president|head|lead|specialist|analyst|consultant|architect|designer|marketer|sales|executive|officer|partner|principal|associate|intern|owner|proprietor|recruiter|scientist|researcher|administrator|coordinator|strategist|advisor|supervisor|programmer|accountant|attorney|lawyer|editor|producer|writer|trainer|professor|teacher|nurse|doctor|technician|representative|agent|broker|buyer|merchandiser|sourcing|exporter|importer|trader)\b/i;

const INDUSTRY_KEYWORDS = [
  'software', 'information technology', 'saas', 'fintech', 'healthcare', 'hospital', 'e-commerce', 'ecommerce',
  'retail', 'manufacturing', 'logistics', 'shipping', 'construction', 'real estate', 'education', 'banking',
  'insurance', 'telecommunications', 'marketing', 'advertising', 'consulting', 'automotive', 'pharmaceutical',
  'biotechnology', 'chemical', 'textile', 'food', 'beverage', 'agriculture', 'energy', 'oil', 'gas', 'mining',
  'steel', 'machinery', 'electronics', 'apparel', 'packaging', 'plastics', 'hospitality', 'travel', 'media',
  'entertainment', 'nonprofit', 'government', 'legal', 'accounting', 'human resources', 'staffing', 'import export',
  'trading', 'wholesale', 'distribution', 'fmcg', 'consumer goods',
];

function tryParseJson(text) {
  if (!text) return null;
  const trimmed = String(text).trim();
  if (!trimmed || (trimmed[0] !== '{' && trimmed[0] !== '[')) return null;
  try { return JSON.parse(trimmed); } catch { return null; }
}

function extractJsonLd(doc) {
  const out = [];
  const scripts = doc.querySelectorAll('script[type="application/ld+json"]');
  for (const script of scripts) {
    let data = tryParseJson(script.textContent);
    if (!data) {
      // Some sites embed multiple JSON-LD objects concatenated; try lenient split
      const text = String(script.textContent || '').trim();
      const parts = text.split(/}\s*{/).map((p, i, arr) => (i > 0 ? '{' : '') + p.replace(i < arr.length - 1 ? /}$/ : /$/, '') + (i < arr.length - 1 ? '}' : ''));
      for (const p of parts) {
        const parsed = tryParseJson(p);
        if (parsed) out.push(parsed);
      }
      continue;
    }
    if (Array.isArray(data)) out.push(...data);
    else if (data['@graph']) {
      if (Array.isArray(data['@graph'])) out.push(...data['@graph']);
      else out.push(data['@graph']);
    } else out.push(data);
  }
  return out.flat(3).filter((x) => x && typeof x === 'object');
}

function extractEmbeddedState(doc) {
  const blobs = [];
  const scripts = doc.querySelectorAll('script');
  for (const script of scripts) {
    const id = (script.getAttribute('id') || '').toLowerCase();
    const type = (script.getAttribute('type') || '').toLowerCase();
    if (type === 'application/ld+json') continue;
    const text = String(script.textContent || '').trim();
    if (!text || text.length > 1_500_000) continue;
    if (type === 'application/json' || type === 'application/state' || type === 'text/json') {
      const parsed = tryParseJson(text);
      if (parsed) blobs.push({ id: id || 'application-json', data: parsed });
      continue;
    }
    if (id === '__next_data__' || id === 'apollo-state' || id === 'redux-state' || id === 'initial-state' || id === 'nuxt-data' || id === 'preloaded-state') {
      const parsed = tryParseJson(text);
      if (parsed) blobs.push({ id, data: parsed });
      continue;
    }
    // window.__XXX__ = {...}  /  window.__APOLLO_STATE__ = ...
    const assign = text.match(/^\s*window\.(__[A-Z0-9_]+__)\s*=\s*([\s\S]+?);?\s*$/i);
    if (assign) {
      const parsed = tryParseJson(assign[2]);
      if (parsed) blobs.push({ id: assign[1], data: parsed });
    }
  }
  return blobs;
}

function extractMicrodata(doc) {
  const records = [];
  const scopes = doc.querySelectorAll('[itemscope]');
  for (const scope of scopes) {
    const type = scope.getAttribute('itemtype') || '';
    const rec = {};
    if (/person/i.test(type)) rec['@type'] = 'Person';
    else if (/organization|corporation|localbusiness|company/i.test(type)) rec['@type'] = 'Organization';
    const propNodes = scope.querySelectorAll('[itemprop]');
    for (const node of propNodes) {
      if (node.closest('[itemscope]') !== scope) continue;
      const prop = node.getAttribute('itemprop');
      if (!prop) continue;
      let value;
      const tag = node.tagName.toLowerCase();
      if (tag === 'a' || tag === 'link') value = node.getAttribute('href');
      else if (tag === 'meta') value = node.getAttribute('content');
      else if (tag === 'img') value = node.getAttribute('src');
      else if (tag === 'time') value = node.getAttribute('datetime') || node.textContent;
      else value = node.getAttribute('content') || node.textContent;
      value = sanitizeText(value, 500);
      if (!value) continue;
      if (prop === 'url' && !/person/i.test(type) && /organization|corporation|localbusiness|company/i.test(type)) {
      rec.url = value;
      continue;
    }
    if (prop === 'sameAs' || prop === 'url') {
        if (!rec.sameAs) rec.sameAs = [];
        rec.sameAs.push(value);
      } else if (rec[prop] === undefined) {
        rec[prop] = value;
      } else if (Array.isArray(rec[prop])) {
        rec[prop].push(value);
      } else {
        rec[prop] = [rec[prop], value];
      }
    }
    if (Object.keys(rec).length > 1) records.push(rec);
  }
  return records;
}

/** Parse "{Name} - {Title} - {Company} | Site" style titles into parts. */
export function parseTitleParts(rawTitle) {
  const title = sanitizeText(rawTitle, 250);
  if (!title) return { name: null, title: null, company: null };
  // Remove common trailing site suffixes
  let t = title.replace(/\s*[|\-–—·•]\s*(linkedin|apollo\.io|crunchbase|zoominfo|rocketreach|hunter\.io|snov\.io|github|facebook|instagram|twitter|x\.com|glassdoor|indeed|upwork|fiverr|bloomberg|reuters|forbes|wikipedia)\s*$/i, '').trim();

  // LinkedIn style: "First Last - Title - Company | LinkedIn"  or  "First Last – Title at Company"
  // GitHub style: "username (First Last) · GitHub"
  const gh = t.match(/^([^()]+?)\s*\(([^)]+)\)\s*[·|-]\s*GitHub/i);
  if (gh) return { name: titleCaseName(gh[2].trim()), title: null, company: null, handle: gh[1].trim() };

  const parts = t.split(/\s+[-–—|·•]\s+/).map((p) => p.trim()).filter(Boolean);
  if (parts.length >= 2) {
    const first = parts[0];
    const second = parts[1];
    // "First Last - Job Title at Company"
    const atMatch = second.match(/^(.+?)\s+(?:at|@|@\s)\s+(.+)$/i);
    if (ROLE_KEYWORDS.test(second) || (atMatch && ROLE_KEYWORDS.test(atMatch[1]))) {
      let titlePart = atMatch ? atMatch[1].trim() : second;
      let companyPart = atMatch ? atMatch[2].trim() : (parts[2] && !/^\d+$/.test(parts[2]) ? parts[2] : null);
      if (companyPart && /follower|connection|profile|posts|jobs|people|about|overview|sign in|log in/i.test(companyPart)) companyPart = null;
      const looksLikeName = /^[A-Z][\p{L}'-]+(?:\s+[A-Z][\p{L}'-]+){0,3}$/u.test(first) && !ROLE_KEYWORDS.test(first);
      if (looksLikeName) {
        return { name: titleCaseName(first), title: titlePart, company: companyPart ? sanitizeText(companyPart, 150) : null };
      }
      // Title came first (e.g. "Job Title - Company")
      return { name: null, title: titlePart, company: companyPart ? sanitizeText(companyPart, 150) : null };
    }
    // "Company - Job Title" or "Company | Home"
    if (parts.length === 2 && !/^[A-Z][\p{L}'-]+(\s+[A-Z][\p{L}'-]+)?$/u.test(first)) {
      return { name: null, title: null, company: sanitizeText(first, 150) };
    }
    if (/^[A-Z][\p{L}'-]+(?:\s+[A-Z][\p{L}'-]+){1,3}$/u.test(first)) {
      return { name: titleCaseName(first), title: null, company: null };
    }
  }
  // Single part
  if (ROLE_KEYWORDS.test(t) && t.length < 120) return { name: null, title: t, company: null };
  return { name: null, title: null, company: null };
}

function metaContent(doc, ...selectors) {
  for (const sel of selectors) {
    const node = doc.querySelector(sel);
    if (node) {
      const v = node.getAttribute('content') || node.getAttribute('value');
      if (v && v.trim()) return sanitizeText(v, 500);
    }
  }
  return null;
}

/**
 * Extract from an HTML document.
 * @param {string} html
 * @param {{sourceUrl?:string, platform?:string}} meta
 * @returns {{builders: LeadBuilder[], documentMeta: object}}
 */
export function extractFromHtml(html, meta = {}) {
  const sourceUrl = meta.sourceUrl || null;
  const platform = meta.platform || 'website';
  const doc = parseHTML(String(html || '')).document;

  const pageTitle = sanitizeText(metaContent(doc, 'meta[property="og:title"]', 'meta[name="twitter:title"]') || doc.querySelector('title')?.textContent, 250);
  const metaDescription = metaContent(doc, 'meta[name="description"]', 'meta[property="og:description"]', 'meta[name="twitter:description"]');
  const canonical = normalizeUrl(metaContent(doc, 'link[rel="canonical"]') || sourceUrl, sourceUrl);
  const siteName = metaContent(doc, 'meta[property="og:site_name"]', 'meta[name="application-name"]');
  const ogUrl = normalizeUrl(metaContent(doc, 'meta[property="og:url"]'), sourceUrl);

  const pageBuilder = new LeadBuilder({ sourceUrl: canonical || ogUrl || sourceUrl, platform });

  // ---- Page-level facts ----
  if (pageTitle) pageBuilder.addCustom('page_title', pageTitle, { method: 'html:meta.title', locator: 'title', snippet: pageTitle, confidence: 0.9 });
  if (metaDescription) pageBuilder.offer('description', metaDescription, { method: 'html:meta.description', locator: 'meta[name=description]', snippet: metaDescription, confidence: 0.7 });
  if (siteName) pageBuilder.addCustom('site_name', siteName, { method: 'html:meta.site_name', locator: 'meta[property=og:site_name]', snippet: siteName, confidence: 0.6 });
  const ogImage = metaContent(doc, 'meta[property="og:image"]', 'meta[name="twitter:image"]');
  if (ogImage) {
    const img = normalizeUrl(ogImage, sourceUrl);
    if (img) pageBuilder.addCustom('photo_url', img, { method: 'html:meta.og_image', locator: 'meta[property=og:image]', snippet: img, confidence: 0.75 });
  }
  const ogType = metaContent(doc, 'meta[property="og:type"]');
  if (ogType) pageBuilder.addCustom('og_type', ogType, { method: 'html:meta.og_type', locator: 'meta[property=og:type]', confidence: 0.5 });

  // Title-derived identity (LinkedIn / directory pages have "Name - Title - Company | Site")
  const titleParts = parseTitleParts(pageTitle);
  if (titleParts.name) pageBuilder.addCustom('title_name_hint', titleParts.name, { method: 'html:title.parse', locator: 'title', snippet: pageTitle, confidence: 0.55 });

  // Platform profile identity
  if (sourceUrl) {
    try {
      const u = new URL(sourceUrl);
      const host = u.hostname.replace(/^www\./, '');
      if (host === 'linkedin.com' || host.endsWith('.linkedin.com')) {
        const m = u.pathname.match(/\/(in|company|school|showcase)\/([^/]+)/i);
        if (m) {
          const kind = m[1].toLowerCase() === 'in' ? 'person' : 'company';
          pageBuilder.offerSocial('linkedin', `https://www.linkedin.com/${m[1].toLowerCase()}/${m[2]}`, kind, { method: 'url:linkedin_path', locator: 'url.pathname', snippet: sourceUrl, confidence: 0.9 });
        }
      } else if (host === 'github.com' || host === 'x.com' || host === 'twitter.com' || host === 'instagram.com') {
        const seg = u.pathname.replace(/^\/+/, '').split('/')[0];
        if (seg && !['about', 'login', 'signup', 'explore', 'search', 'home', 'settings'].includes(seg.toLowerCase())) {
          const plat = host.includes('github') ? 'github' : host.includes('instagram') ? 'instagram' : 'twitter';
          pageBuilder.offerSocial(plat, u.href, 'person', { method: 'url:profile_path', locator: 'url.pathname', snippet: sourceUrl, confidence: 0.85 });
        }
      } else if (platform === 'website' && !pageBuilder.fields.company_domain) {
        const d = normalizeDomain(host);
        if (d) pageBuilder.offer('company_domain', d, { method: 'url:host', locator: 'url.hostname', snippet: d, confidence: 0.6 });
      }
    } catch { /* ignore */ }
  }

  // ---- Links: mailto, tel, socials ----
  const anchors = doc.querySelectorAll('a[href]');
  let anchorCount = 0;
  for (const a of anchors) {
    if (++anchorCount > 2500) break;
    const rawHref = a.getAttribute('href') || '';
    const text = sanitizeText(a.textContent, 120);
    if (/^mailto:/i.test(rawHref)) {
      const email = cleanEmail(decodeURIComponent(rawHref.replace(/^mailto:/i, '').split('?')[0]));
      if (email) pageBuilder.offerEmail(email, { method: 'html:mailto', locator: 'a[href^=mailto]', snippet: text || rawHref, confidence: 0.9 });
      continue;
    }
    if (/^tel:/i.test(rawHref)) {
      const rawPhone = decodeURIComponent(rawHref.replace(/^tel:/i, ''));
      const phone = normalizePhone(rawPhone);
      if (phone) pageBuilder.offerPhone(phone, rawPhone, { method: 'html:tel', locator: 'a[href^=tel]', snippet: text || rawHref, confidence: 0.9 });
      continue;
    }
    const abs = normalizeUrl(rawHref, sourceUrl);
    if (!abs) continue;
    const soc = detectSocial(abs);
    if (soc) {
      // Skip share/intent links and generic platform home pages
      if (/\/(share|sharer|intent|shareArticle|dialog|login|signup|signin)\b/i.test(abs)) continue;
      const pathSeg = new URL(abs).pathname.replace(/^\/+|\/+$/g, '');
      if (!pathSeg) continue;
      if (soc.platform === 'facebook' && /^(tr|plugins|sharer)/.test(pathSeg)) continue;
      pageBuilder.offerSocial(soc.platform, soc.url, soc.kind, { method: 'html:social_link', locator: 'a[href]', snippet: text || abs, confidence: 0.8 });
    }
  }

  // ---- Visible text: emails, phones, socials ----
  // Tag boundaries become spaces so words in adjacent elements are not glued together.
  const bodyText = htmlToVisibleText(html);
  for (const e of extractEmailsFromText(bodyText)) {
    pageBuilder.offerEmail(e.email, { method: e.source === 'obfuscated' ? 'html:text.obfuscated_email' : 'html:text.email', locator: 'body.text', snippet: e.raw, confidence: e.source === 'obfuscated' ? 0.65 : 0.6 });
  }
  for (const p of extractPhonesFromText(bodyText)) {
    pageBuilder.offerPhone(p.phone, p.raw, { method: p.labeled ? 'html:text.labeled_phone' : 'html:text.intl_phone', locator: 'body.text', snippet: p.raw, confidence: p.labeled ? 0.7 : 0.5 });
  }
  for (const s of extractSocialsFromText(bodyText)) {
    pageBuilder.offerSocial(s.platform, s.url, s.kind, { method: 'html:text.social_url', locator: 'body.text', snippet: s.raw, confidence: 0.65 });
  }

  // ---- Headline / role / location heuristics ----
  const PEOPLE_PLATFORMS = new Set(['linkedin', 'zoominfo', 'rocketreach', 'github', 'apollo', 'lusha', 'prospeo', 'hunter', 'snov', 'x', 'instagram']);
  const headlineNode = doc.querySelector('[itemprop="jobTitle"], [data-test-id="headline"], .job-title, .profile-headline, [class*="job-title" i], [class*="profile-headline" i]')
    || (PEOPLE_PLATFORMS.has(platform) ? doc.querySelector('.headline, [class*="headline" i]') : null);
  if (headlineNode) {
    const h = sanitizeText(headlineNode.textContent, 180);
    if (h && h.length > 2 && h.length < 180 && (ROLE_KEYWORDS.test(h) || PEOPLE_PLATFORMS.has(platform))) {
      pageBuilder.offer('title', h, { method: 'html:headline', locator: selectorPath(headlineNode), snippet: h, confidence: 0.75 });
    }
  }
  const h1 = sanitizeText(doc.querySelector('h1')?.textContent, 180);
  if (h1) {
    if (ROLE_KEYWORDS.test(h1) && h1.split(/\s+/).length <= 12) {
      pageBuilder.offer('title', h1, { method: 'html:h1.role', locator: 'h1', snippet: h1, confidence: 0.65 });
    } else if (h1.split(/\s+/).length <= 6 && !/welcome|login|sign in|contact us|about us|home|page not found|404/i.test(h1)) {
      pageBuilder.addCustom('h1', h1, { method: 'html:h1', locator: 'h1', snippet: h1, confidence: 0.6 });
    }
  }
  const locationNode = doc.querySelector('[itemprop="address"], [data-test-id="location"], .location, [class*="location" i]');
  if (locationNode) {
    const loc = sanitizeText(locationNode.textContent, 160);
    if (loc && loc.length > 2 && loc.length < 160 && !/^\d+$/.test(loc)) {
      pageBuilder.offer('location', loc, { method: 'html:location', locator: selectorPath(locationNode), snippet: loc, confidence: 0.65 });
    }
  }
  // Industry from meta or page text
  const industryMeta = metaContent(doc, 'meta[name="industry"]', 'meta[property="article:section"]');
  if (industryMeta) pageBuilder.offer('industry', industryMeta, { method: 'html:meta.industry', locator: 'meta[name=industry]', snippet: industryMeta, confidence: 0.7 });
  else {
    const bodyLower = bodyText.toLowerCase().slice(0, 30_000);
    const hits = INDUSTRY_KEYWORDS.filter((kw) => bodyLower.includes(kw));
    if (hits.length) {
      pageBuilder.offer('industry', hits[0], { method: 'html:text.industry_keyword', locator: 'body.text', snippet: hits.slice(0, 3).join(', '), confidence: 0.45 });
    }
  }
  // Address microdata
  const addressNode = doc.querySelector('[itemprop="address"]');
  if (addressNode && !pageBuilder.fields.location) {
    const loc = sanitizeText(addressNode.textContent, 200);
    if (loc) pageBuilder.offer('location', loc, { method: 'html:microdata.address', locator: '[itemprop=address]', snippet: loc, confidence: 0.7 });
  }
  // Company name from og:site_name only when it isn't obviously the platform itself
  const PLATFORM_NAMES = /^(linkedin|apollo|hunter|snov|lusha|prospeo|outscraper|volza|github|facebook|instagram|twitter|x|crunchbase|zoominfo|rocketreach|glassdoor|indeed|youtube|tiktok|leadsforexport|leadforge)$/i;
  if (siteName && !PLATFORM_NAMES.test(siteName.trim())) {
    if (!pageBuilder.fields.company && platform !== 'linkedin') {
      pageBuilder.offer('company', siteName, { method: 'html:meta.site_name', locator: 'meta[property=og:site_name]', snippet: siteName, confidence: 0.55 });
    }
  }

  // ---- Structured records: JSON-LD, microdata, embedded state ----
  const structuredBuilders = [];
  const addStructured = (records, origin) => {
    for (let i = 0; i < records.length; i++) {
      const rec = records[i];
      const ctx = classifyRecord(rec);
      if (ctx === 'unknown') continue;
      const b = new LeadBuilder({ sourceUrl: canonical || sourceUrl, platform });
      // Normalize JSON-LD/microdata vocabulary into the canonical key set
      const normalized = normalizeStructuredRecord(rec, ctx);
      extractRecord(normalized, b, { locator: `${origin}[${i}]`, sourceUrl: canonical || sourceUrl, context: ctx });
      if (ctx === 'company' && !b.fields.company) {
        const cname = sanitizeText(normalized.name || normalized.legalName, 150);
        if (cname) b.offer('company', cname, { method: `${origin}:organization.name`, locator: `${origin}[${i}]`, snippet: cname, confidence: 0.85 });
      }
      if (!b.isEmpty()) structuredBuilders.push({ builder: b, ctx, origin });
    }
  };

  const jsonLd = extractJsonLd(doc);
  addStructured(jsonLd, 'jsonld');

  const microdata = extractMicrodata(doc);
  addStructured(microdata, 'microdata');

  const stateBlobs = extractEmbeddedState(doc);
  const stateBuilders = [];
  for (const blob of stateBlobs) {
    try {
      const res = extractFromJson(blob.data, { sourceUrl: canonical || sourceUrl, platform });
      for (const b of res.builders) {
        if (!b.isEmpty() && (b.fields.email || b.fields.name || b.fields.phone || b.fields.company || Object.keys(b.socials).length)) {
          stateBuilders.push({ builder: b, ctx: 'person', origin: `script#${blob.id || 'state'}` });
        }
      }
    } catch (err) {
      pageBuilder.warn(`Embedded state script could not be parsed: ${err.message}`);
    }
  }
  (stateBuilders.length ? stateBuilders : []).forEach((sb) => structuredBuilders.push(sb));

  // ---- Combine ----
  const builders = [];
  const dedupeKey = (b) => `${(b.fields.name || '').toLowerCase()}|${(b.fields.email || '').toLowerCase()}|${(b.fields.linkedin || '').toLowerCase()}`;

  if (structuredBuilders.length === 0) {
    builders.push(pageBuilder);
  } else {
    // Merge page facts into each structured record, then dedupe
    const seen = new Map();
    for (const { builder, ctx } of structuredBuilders) {
      const merged = new LeadBuilder({ sourceUrl: canonical || sourceUrl, platform });
      merged.merge(pageBuilder);
      merged.merge(builder);
      if (ctx === 'company' && !merged.fields.company) {
        if (merged.fields.name) merged.offer('company', merged.fields.name, { method: `${builder.meta.platform}:company_name`, confidence: 0.6 });
      }
      if (merged.isEmpty()) continue;
      const key = dedupeKey(merged);
      if (key !== '||' && seen.has(key)) {
        // Same identity seen from multiple sources (json-ld + microdata): keep first, merge evidence
        const existing = seen.get(key);
        for (const ev of merged.evidence) if (!existing.evidence.some((e) => e.field === ev.field && e.value === ev.value && e.locator === ev.locator)) existing.evidence.push(ev);
        continue;
      }
      if (key !== '||') seen.set(key, merged);
      builders.push(merged);
    }
    if (!builders.length) builders.push(pageBuilder);
    // If there were many structured records, also keep the page-level builder only when it has unique contact details
    if (structuredBuilders.length > 1 && (pageBuilder.fields.email || pageBuilder.fields.phone) && !builders.some((b) => b.fields.email === pageBuilder.fields.email)) {
      builders.push(pageBuilder);
    }
  }

  const documentMeta = {
    title: pageTitle,
    description: metaDescription,
    canonical: canonical || ogUrl,
    site_name: siteName,
    jsonld_count: jsonLd.length,
    microdata_count: microdata.length,
    state_blobs: stateBlobs.map((s) => s.id),
    anchors: anchorCount,
  };

  return { builders, documentMeta };
}

/** Map JSON-LD / microdata vocabulary onto the canonical record vocabulary. */
export function normalizeStructuredRecord(rec, ctx) {
  const out = { ...rec };
  const move = (from, to) => {
    if (from === to) return;
    if (out[from] !== undefined && out[to] === undefined) { out[to] = out[from]; }
    delete out[from];
  };
  move('legalName', 'legal_name');
  move('alternateName', 'handle');
  move('foundingDate', 'founded');
  move('numberOfEmployees', 'employees');
  move('jobTitle', 'job_title');
  move('telephone', 'telephone');
  move('worksFor', 'works_for');
  move('alumniOf', 'alumni_of');
  move('address', 'address');
  move('sameAs', 'same_as');
  move('logo', 'logo');
  move('image', 'image');
  move('industry', 'industry');
  move('country', 'country');
  move('category', 'category');
  move('areaServed', 'area_served');
  move('knowsAbout', 'knows_about');
  move('seeks', 'seeks');
  move('contactPoint', 'contact_point');

  // QuantitativeValue → plain value
  for (const k of ['employees', 'numberOfEmployees']) {
    if (out[k] && typeof out[k] === 'object' && !Array.isArray(out[k])) {
      const v = out[k].value ?? out[k].minValue ?? null;
      if (v !== null) out[k] = v;
    }
  }
  // PostalAddress → readable string + parts
  if (out.address && typeof out.address === 'object' && !Array.isArray(out.address)) {
    const a = out.address;
    const parts = [a.streetAddress, a.addressLocality, a.addressRegion, a.postalCode, a.addressCountry]
      .map((x) => (typeof x === 'string' ? x.trim() : (x && typeof x === 'object' ? x.name : null))).filter(Boolean);
    out.address = parts.join(', ');
    out.city = a.addressLocality;
    out.state = a.addressRegion;
    out.postal_code = a.postalCode;
    out.country = typeof a.addressCountry === 'object' ? (a.addressCountry.name || a.addressCountry.alternateName) : a.addressCountry;
  }
  // Organization references → strings for canonical keys, plus nested company fields
  for (const k of ['works_for', 'alumni_of', 'contact_point', 'publisher', 'parentOrganization', 'brand']) {
    const v = out[k];
    if (v && typeof v === 'object') {
      if (Array.isArray(v)) {
        out[k] = v.map((x) => (typeof x === 'string' ? x : x?.name || x?.legalName || '')).filter(Boolean);
        if (k === 'works_for') {
          const first = v.find((x) => x && typeof x === 'object');
          if (first?.url) out.company_website = first.url;
          if (first?.industry) out.industry = out.industry || first.industry;
          if (first?.numberOfEmployees) out.numberOfEmployees = out.numberOfEmployees || first.numberOfEmployees;
          if (first?.['@type'] === 'Organization' && ctx === 'person') out.company_worksfor = first.name;
        }
      } else {
        if (k === 'works_for') {
          out.company_worksfor = v.name || v.legalName || (typeof v === 'string' ? v : null);
          if (v.url) out.company_website = v.url;
          if (v.industry) out.industry = out.industry || v.industry;
          if (v.numberOfEmployees) out.numberOfEmployees = out.numberOfEmployees || v.numberOfEmployees;
          if (v.sameAs) out.company_same_as = v.sameAs;
          if (v.description) out.company_description = v.description;
          out[k] = v.name || v.legalName || null;
        } else if (k === 'alumni_of') {
          out.alumni_of = v.name || null;
        } else if (k === 'contact_point') {
          const cp = Array.isArray(v) ? v[0] : v;
          if (cp?.telephone && !out.telephone) out.telephone = cp.telephone;
          if (cp?.email && !out.email) out.email = cp.email;
          if (cp?.contactType) out.contact_type = cp.contactType;
          out[k] = Array.isArray(v) ? v : [v];
        } else {
          out[k] = v.name || null;
        }
      }
    }
  }
  // company_* keys created above must not collide with schema aliases: re-expose as canonical names
  if (out.company_worksfor && !out.company) out.company = out.company_worksfor;
  delete out.company_worksfor;
  if (out.company_website && !out.website) out.website = out.company_website;
  delete out.company_website;
  if (out.company_same_as) { out.company_same_as = out.company_same_as; }
  if (out.company_description && !out.description) out.description = out.company_description;
  delete out.company_description;
  if (out.legal_name) out.legal_name = out.legal_name;
  // Drop @-prefixed keys and context noise
  for (const k of Object.keys(out)) {
    if (k.startsWith('@') && k !== '@type') delete out[k];
  }
  return out;
}

/** Convert HTML to visible text with whitespace boundaries between elements. */
export function htmlToVisibleText(html) {
  const stripped = String(html || '')
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript\b[^>]*>[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<\/(p|div|li|h[1-6]|tr|td|th|section|article|header|footer|nav|br|dt|dd|address|span|a|label|button)>/gi, ' ')
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/[ \t\f\r]+/g, ' ')
    .replace(/\s*\n\s*/g, '\n')
    .trim();
  return stripped.slice(0, 200_000);
}

function selectorPath(node) {
  try {
    const tag = node.tagName ? node.tagName.toLowerCase() : 'node';
    const id = node.getAttribute?.('id');
    if (id) return `${tag}#${id}`;
    const cls = node.getAttribute?.('class');
    if (cls) return `${tag}.${cls.split(/\s+/).slice(0, 2).join('.')}`;
    return tag;
  } catch {
    return 'node';
  }
}

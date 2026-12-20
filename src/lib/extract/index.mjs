// Extraction pipeline orchestrator.
//
// One pasted input (URL / JSON / HTML / CSV / vCard) → an evidence-backed set
// of lead records. Handles offline demo:// fixtures, live fetches (subject to
// robots.txt, SSRF guards and politeness), same-origin crawl for contact/about/
// team pages, directory card detection, and cross-page merging.

import { parseHTML } from 'linkedom';
import { config } from '../../config.mjs';
import { getProvider } from '../../providers/index.mjs';
import { classifyInput } from '../url.mjs';
import { fetchUrl, loadFixture, sniffContentType, FetchError } from '../fetch.mjs';
import { LeadBuilder } from './evidence.mjs';
import { extractFromJson } from './json.mjs';
import { extractFromHtml } from './html.mjs';
import { extractFromText, extractFromCsv, extractFromVcard, parseCsv } from './text.mjs';
import { extractCardsFromHtml } from './cards.mjs';
import { normalizeUrl, normalizeDomain, sanitizeText } from './patterns.mjs';

export class ExtractError extends Error {
  constructor(message, { code = 'extract_error', details = null } = {}) {
    super(message);
    this.code = code;
    this.details = details;
  }
}

const CRAWL_LINK_RE = /(?:^|\/)(contact(?:-us|-me)?|about(?:-us)?|team|our-team|leadership|management|people|staff|imprint|impressum|company|who-we-are|meet-the-team|advisors|board|directory|members|profile|profiles|company-profile|faculty|employees|our-people)(?:\/|\.html?|$|\?)/i;
const MAX_LEADS_PER_INPUT = 5000;

const LOGIN_URL_HINT = /(?:^|\/)(login|signin|sign-in|sign_in|auth|sso|oauth|account\/login|users\/sign_in)(?:\/|$|\?|\.)/i;

function absDemoRef(href, currentName) {
  // Resolve href inside a demo fixture: "demo://x", "x" or "/x" → known fixture
  if (!href) return null;
  const raw = String(href).trim();
  if (raw.startsWith('demo://')) return raw;
  if (/^https?:/i.test(raw)) return null;
  const cleaned = raw.replace(/^\/+/, '').replace(/\.(html?|json|csv|vcf)$/i, '').replace(/[^a-z0-9/_-]/gi, '');
  if (!cleaned) return null;
  return `demo://${cleaned}`;
}

function isSitemapXml(body) {
  return /<urlset[\s>]/i.test(body) || /<sitemapindex[\s>]/i.test(body);
}

function looksLikeLoginWall(body) {
  const lower = String(body || '').toLowerCase();
  if (!/<form[\s>]/i.test(lower)) return false;
  const hasPassword = /type\s*=\s*["']?password/i.test(lower);
  if (!hasPassword) return false;
  const hasLoginWords = /sign\s*in|log\s*in|login|signin/.test(lower);
  return hasLoginWords;
}

function detectLoginFromUrl(urlStr) {
  try {
    return LOGIN_URL_HINT.test(new URL(urlStr).pathname);
  } catch {
    return false;
  }
}

function pageKindFromUrl(urlStr) {
  const path = (() => { try { return new URL(urlStr).pathname.toLowerCase(); } catch { return ''; } })();
  if (/contact/.test(path)) return 'contact';
  if (/about|who-we-are|company/.test(path)) return 'about';
  if (/team|people|leadership|staff|management|employees|faculty|advisors|board/.test(path)) return 'team';
  if (/directory|members/.test(path)) return 'directory';
  if (/imprint|impressum/.test(path)) return 'imprint';
  return 'home';
}

/** Extract one fetched body according to its sniffed content type. */
function extractBody(body, contentType, meta) {
  const kind = sniffContentType(body, contentType);
  const builders = [];
  let documentMeta = null;

  if (kind === 'json') {
    let parsed;
    try {
      parsed = JSON.parse(body);
    } catch (err) {
      throw new ExtractError(`Response looked like JSON but could not be parsed: ${err.message}`, { code: 'invalid_json' });
    }
    const res = extractFromJson(parsed, meta);
    builders.push(...res.builders);
    documentMeta = { shape: res.shape, records: res.recordCount, kind };
  } else if (kind === 'html') {
    const doc = parseHTML(String(body)).document;
    const htmlRes = extractFromHtml(body, meta);
    const cards = extractCardsFromHtml(doc, meta);

    if (cards.length >= 2) {
      // Directory-style page: merge page-level facts (company/socials/phone) into each card
      const pageBuilder = htmlRes.builders.length === 1 && !htmlRes.builders[0].fields.name
        ? htmlRes.builders[0]
        : htmlRes.builders.find((b) => !b.fields.name) || null;
      for (const card of cards) {
        if (pageBuilder) {
          for (const field of ['company', 'company_domain', 'industry', 'description', 'location', 'website']) {
            if (!card.fields[field] && pageBuilder.fields[field]) {
              card.offer(field, pageBuilder.fields[field], { method: 'page:fallback', confidence: 0.45 });
            }
          }
          for (const [plat, s] of Object.entries(pageBuilder.socials)) {
            if (s.kind === 'company' && !card.socials[plat]) card.offerSocial(plat, s.url, 'company', { method: 'page:fallback_social', confidence: 0.5 });
          }
        }
        builders.push(card);
      }
      documentMeta = { ...htmlRes.documentMeta, cards: cards.length, kind };
    } else {
      builders.push(...htmlRes.builders);
      documentMeta = { ...htmlRes.documentMeta, cards: 0, kind };
    }
  } else if (kind === 'csv' || kind === 'tsv') {
    const csvMeta = { ...meta, platform: meta.platform === 'website' ? 'text' : meta.platform };
    builders.push(...extractFromCsv(body, csvMeta));
    documentMeta = { rows: parseCsv(body).length, kind };
  } else if (kind === 'vcard') {
    builders.push(...extractFromVcard(body, { ...meta, platform: 'text' }));
    documentMeta = { kind };
  } else {
    builders.push(...extractFromText(body, { ...meta, platform: meta.platform === 'website' ? 'text' : meta.platform }));
    documentMeta = { kind: 'text' };
  }
  return { builders, documentMeta, kind };
}

/** Merge an array of builders: dedupe by identity and fold generic ones into specific ones. */
function mergeBuilders(builders, meta) {
  const identity = (b) => {
    const c = b.custom || {};
    // Trade/shipment rows are distinct records even when they share a company
    if (b.meta?.recordKind === 'trade' || c.trade_partner || c.hs_code || c.shipment_date) {
      return 't:' + [b.fields.company, c.trade_partner, c.hs_code, c.shipment_date, c.product, c.shipment_value, c.quantity, (c.row_values || []).join(',')].join('|').toLowerCase();
    }
    const email = (b.fields.email || '').toLowerCase();
    const linkedin = (b.socials.linkedin?.url || '').toLowerCase();
    const name = (b.fields.name || '').toLowerCase();
    if (email) return `e:${email}`;
    if (linkedin) return `l:${linkedin}`;
    if (name) return `n:${name}|${(b.fields.company || '').toLowerCase()}`;
    return null;
  };

  const byKey = new Map();
  const generic = [];
  const ordered = [];
  for (const b of builders) {
    if (b.isEmpty()) continue;
    const key = identity(b);
    if (!key) { generic.push(b); continue; }
    if (byKey.has(key)) {
      byKey.get(key).merge(b);
    } else {
      byKey.set(key, b);
      ordered.push(b);
    }
  }

  // Site-level aggregate from generic builders (no identity)
  if (generic.length) {
    const site = new LeadBuilder({ sourceUrl: meta.sourceUrl || null, platform: meta.platform || 'website' });
    for (const g of generic) site.merge(g);

    const siteHasContactOnly = !site.fields.name;
    if (ordered.length === 0) {
      if (!site.isEmpty()) ordered.push(site);
    } else {
      for (const lead of ordered) {
        // Company-level context fallback
        for (const field of ['company', 'company_domain', 'website', 'industry', 'description', 'location']) {
          if (!lead.fields[field] && site.fields[field]) {
            lead.offer(field, site.fields[field], { method: 'site:fallback', confidence: 0.4 });
          }
        }
        // Contact details: only from clearly site-level contact pages, and only when the lead has none
        if (siteHasContactOnly) {
          if (!lead.fields.email && site.fields.email) {
            for (const e of site.emails.values()) lead.offerEmail(e.email, { method: 'site:fallback_email', confidence: Math.min(e.confidence, 0.55), locator: e.locator });
          }
          if (!lead.fields.phone && site.fields.phone) {
            for (const p of site.phones.values()) lead.offerPhone(p.phone, p.raw, { method: 'site:fallback_phone', confidence: Math.min(p.confidence, 0.5), locator: p.locator });
          }
        }
        for (const [plat, s] of Object.entries(site.socials)) {
          if (!lead.socials[plat]) lead.offerSocial(plat, s.url, s.kind, { method: 'site:fallback_social', confidence: 0.5 });
        }
        for (const tech of site.lists.technologies.values()) lead.addTechnology(tech, { method: 'site:fallback_tech', confidence: 0.5 });
        for (const kw of site.lists.keywords.values()) lead.addKeyword(kw, { method: 'site:fallback_keyword', confidence: 0.45 });
        for (const [k, v] of Object.entries(site.custom)) {
          if (lead.custom[k] === undefined) lead.custom[k] = v;
        }
      }
    }
  }
  return ordered;
}

function crawlLinksFromHtml(body, pageUrl, allowedOrigin, already, limit) {
  const doc = parseHTML(String(body)).document;
  const out = [];
  for (const a of doc.querySelectorAll('a[href]')) {
    if (out.length >= limit) break;
    const href = a.getAttribute('href');
    const abs = normalizeUrl(href, pageUrl);
    if (!abs) continue;
    if (already.has(abs)) continue;
    const path = (() => { try { return new URL(abs).pathname + new URL(abs).search; } catch { return ''; } })();
    const isCrawlable = CRAWL_LINK_RE.test(path) || /[?&](page|p|pg)=\d+/i.test(path) || /\/page\/\d+/i.test(path);
    if (!isCrawlable) continue;
    try {
      if (new URL(abs).origin !== allowedOrigin) continue;
    } catch { continue; }
    already.add(abs);
    out.push(abs);
  }
  return out;
}

function crawlLinksFromDemoHtml(body, currentName, already, limit) {
  const doc = parseHTML(String(body)).document;
  const out = [];
  for (const a of doc.querySelectorAll('a[href]')) {
    if (out.length >= limit) break;
    const href = a.getAttribute('href');
    const ref = absDemoRef(href, currentName);
    if (!ref) continue;
    if (already.has(ref)) continue;
    already.add(ref);
    out.push(ref);
  }
  return out;
}

/**
 * Extract leads for a single input line.
 * @param {string} rawInput
 * @param {{maxPages?:number}} options
 * @returns {Promise<{input:string, kind:string, platform:string, sourceUrl:string|null, leads:object[], meta:object}>}
 */
export async function extractForInput(rawInput, options = {}) {
  if (options.asFile) return extractFileContent(rawInput, options.fileKind || 'file', options);
  const classified = classifyInput(rawInput);
  if (classified.mode === 'invalid') {
    throw new ExtractError(classified.error || 'Invalid input', { code: 'invalid_input' });
  }
  const maxPages = Math.min(options.maxPages || config.plan.limits.crawlPagesPerUrl, 20);

  // --- Direct JSON / HTML paste ---
  if (classified.mode === 'json') {
    let parsed;
    try { parsed = JSON.parse(classified.value); }
    catch (err) { throw new ExtractError(`Pasted JSON could not be parsed: ${err.message}`, { code: 'invalid_json' }); }
    const res = extractFromJson(parsed, { sourceUrl: null, platform: 'api' });
    const merged = mergeBuilders(res.builders, { platform: 'api' });
    return finalize(rawInput, merged, 'json', 'api', null, { shape: res.shape, records: res.recordCount, kind: 'json' }, options);
  }
  if (classified.mode === 'html') {
    const res = extractBody(classified.value, 'text/html', { sourceUrl: null, platform: 'website' });
    const merged = mergeBuilders(res.builders, { platform: 'website' });
    return finalize(rawInput, merged, 'html', 'website', null, res.documentMeta, options);
  }

  // --- demo:// fixtures ---
  if (classified.fixture) {
    return extractDemo(classified.fixture, rawInput, maxPages, options);
  }

  // --- Live URL ---
  return extractLiveUrl(classified.url, rawInput, maxPages, classified.platform, options);
}

/** Extract from raw uploaded/pasted file content (CSV, TSV, JSON, HTML, vCard, text). */
function extractFileContent(content, kindHint, options = {}) {
  const body = String(content || '');
  const trimmed = body.trimStart();
  let kind = kindHint;
  if (kindHint === 'file' || !kindHint) {
    if (/^BEGIN:VCARD/i.test(trimmed)) kind = 'vcard';
    else if (trimmed.startsWith('{') || trimmed.startsWith('[')) kind = 'json';
    else if (trimmed.startsWith('<')) kind = 'html';
    else if (kindHint === 'csv' || kindHint === 'tsv') kind = kindHint;
    else {
      const firstLine = trimmed.split(/\r?\n/, 1)[0] || '';
      const counts = [',', '\t', ';', '|'].map((d) => firstLine.split(d).length);
      kind = Math.max(...counts) > 1 ? 'csv' : 'text';
    }
  }
  let builders = [];
  let documentMeta = {};
  if (kind === 'json') {
    let parsed;
    try { parsed = JSON.parse(body); }
    catch (err) { throw new ExtractError(`JSON file could not be parsed: ${err.message}`, { code: 'invalid_json' }); }
    const res = extractFromJson(parsed, { sourceUrl: null, platform: 'api' });
    builders = res.builders;
    documentMeta = { shape: res.shape, records: res.recordCount };
  } else if (kind === 'html') {
    const doc = parseHTML(body).document;
    const htmlRes = extractFromHtml(body, { sourceUrl: null, platform: 'website' });
    const cards = extractCardsFromHtml(doc, { sourceUrl: null, platform: 'directory' });
    builders = cards.length >= 2 ? cards : htmlRes.builders;
    documentMeta = { ...htmlRes.documentMeta, cards: cards.length };
  } else if (kind === 'csv' || kind === 'tsv') {
    builders = extractFromCsv(body, { sourceUrl: null, platform: 'text' });
    documentMeta = { kind: 'csv', rows: parseCsv(body).length };
  } else if (kind === 'vcard') {
    builders = extractFromVcard(body, { sourceUrl: null, platform: 'text' });
    documentMeta = { kind: 'vcard' };
  } else {
    builders = extractFromText(body, { sourceUrl: null, platform: 'text' });
    documentMeta = { kind: 'text' };
  }
  const platform = ['json'].includes(kind) ? 'api' : ['csv', 'tsv', 'vcard', 'text'].includes(kind) ? 'text' : 'website';
  const merged = mergeBuilders(builders, { platform, sourceUrl: null });
  return finalize(`[file: ${kind}]`, merged, kind, platform, null, documentMeta, options);
}

const PAGE_META_ONLY_KEYS = new Set(['page_title', 'h1', 'site_name', 'og_type', 'title_name_hint', 'photo_url', 'url', 'handle', 'raw_text_length', 'error', 'message', 'status', 'code', 'detail', 'details', 'success']);

function isErrorEnvelopeLead(lead) {
  if (lead.name || lead.email || lead.phone || lead.title || lead.company || lead.company_domain || lead.location) return false;
  const custom = lead.data?.custom || {};
  const keys = Object.keys(custom).filter((k) => !PAGE_META_ONLY_KEYS.has(k));
  if (keys.length) return false;
  // A bare unknown/error envelope has no record identity at all
  const kinds = lead.data?.record_kinds || [];
  return kinds.length === 0 || kinds.every((k) => k === 'unknown');
}

/**
 * A lead needs an actual contact channel: email, phone, website/domain or a
 * social profile. Company name + address alone (e.g. raw Volza/Dollar
 * Business shipment rows) is NOT a lead — those rows are dropped and
 * returned separately as company seeds for enrichment.
 */
export function hasContactChannel(lead) {
  if (lead.email && String(lead.email).trim()) return true;
  if (lead.phone && String(lead.phone).trim()) return true;
  if (lead.company_domain && String(lead.company_domain).trim()) return true;
  if (lead.data?.website && String(lead.data.website).trim()) return true;
  if (Object.keys(lead.data?.socials || {}).length > 0) return true;
  return false;
}

/** A lead needs something identifying who it is: person/company name, title or location. */
export function hasLeadIdentity(lead) {
  return Boolean(
    (lead.name && String(lead.name).trim())
    || (lead.company && String(lead.company).trim())
    || (lead.title && String(lead.title).trim())
    || (lead.location && String(lead.location).trim()),
  );
}

/** Why a candidate row failed the lead gate, or null when it passes. */
export function leadGateReason(lead) {
  if (isErrorEnvelopeLead(lead)) return 'error_envelope';
  if (!hasContactChannel(lead)) return 'no_contact_channel';
  if (!hasLeadIdentity(lead)) return 'no_identity';
  return null;
}

export function passesLeadGate(lead) {
  return leadGateReason(lead) === null;
}

async function extractDemo(fixtureName, rawInput, maxPages, options = {}) {
  if (fixtureName === 'platform-login') {
    throw new ExtractError(
      'This fixture is a login page (like the reference portal\'s sign-in screen). LeadForge does not log in to or bypass other services\' access controls. '
      + 'Sign in to your own account, copy the JSON/HTML response or export you are entitled to see, and paste or upload it here.',
      { code: 'login_required' },
    );
  }
  const first = loadFixture(fixtureName);
  if (sniffContentType(first.body, first.contentType) === 'xml' && isSitemapXml(first.body)) {
    throw new ExtractError('This input is an XML sitemap, not a lead source. Paste a listing/profile/contact page URL or a JSON/CSV payload instead.', { code: 'sitemap_only' });
  }
  const kind = sniffContentType(first.body, first.contentType);
  const platform = fixtureName.includes('apollo') ? 'apollo'
    : fixtureName.includes('hunter') ? 'hunter'
    : fixtureName.includes('snov') ? 'snov'
    : fixtureName.includes('lusha') ? 'lusha'
    : fixtureName.includes('prospeo') ? 'prospeo'
    : fixtureName.includes('outscraper') ? 'outscraper'
    : fixtureName.includes('volza') ? 'volza'
    : fixtureName.includes('dollarbusiness') ? 'dollarbusiness'
    : fixtureName.includes('linkedin') ? 'linkedin'
    : fixtureName.includes('crunchbase') ? 'crunchbase'
    : fixtureName.includes('zoominfo') ? 'zoominfo'
    : fixtureName.includes('rocketreach') ? 'rocketreach'
    : fixtureName.includes('github') ? 'github'
    : fixtureName.includes('directory') ? 'directory'
    : 'website';

  const allBuilders = [];
  const pages = [];
  const warnings = [];

  const firstRes = extractBody(first.body, first.contentType, { sourceUrl: first.url, platform });
  allBuilders.push(...firstRes.builders);
  pages.push({ url: first.url, kind: pageKindFromUrl(fixtureName), contentType: first.contentType, bytes: first.body.length, builders: firstRes.builders.length });

  // Demo crawl: follow demo:// links in HTML fixtures
  if (kind === 'html' && firstRes.documentMeta?.cards === 0) {
    const visited = new Set([first.url]);
    const queue = crawlLinksFromDemoHtml(first.body, fixtureName, visited, Math.max(0, maxPages - 1));
    for (const ref of queue) {
      if (pages.length >= maxPages) break;
      const name = ref.slice('demo://'.length);
      if (name === fixtureName) continue;
      // Only auto-follow contact/about/team/directory-ish fixtures or known pages
      if (!/contact|about|team|directory|page2|leadership|company/i.test(name) && !CRAWL_LINK_RE.test('/' + name)) continue;
      try {
        const fx = loadFixture(name);
        const res = extractBody(fx.body, fx.contentType, { sourceUrl: fx.url, platform });
        allBuilders.push(...res.builders);
        pages.push({ url: fx.url, kind: pageKindFromUrl(name), contentType: fx.contentType, bytes: fx.body.length, builders: res.builders.length });
      } catch (err) {
        warnings.push(`Could not load linked fixture ${ref}: ${err.message}`);
      }
    }
  }

  const merged = mergeBuilders(allBuilders, { sourceUrl: first.url, platform });
  const meta = { shape: pages.length > 1 ? 'crawled-fixture' : 'fixture', pages, warnings };
  return finalize(rawInput, merged, 'demo', platform, first.url, meta, options);
}

async function extractLiveUrl(url, rawInput, maxPages, detectedPlatform, options = {}) {
  const provider = getProvider(detectedPlatform);
  const platform = detectedPlatform || 'website';
  let response;
  try {
    response = await fetchUrl(url.href);
  } catch (err) {
    if (err instanceof FetchError) {
      if (err.code === 'robots_disallowed') {
        throw new ExtractError(`Blocked by robots.txt on ${url.hostname}. Respect the site's crawl rules, or paste the data you already have access to (JSON/HTML/CSV).`, { code: 'robots_disallowed' });
      }
      if (err.code === 'private_host' || err.code === 'private_ip') {
        throw new ExtractError('Refusing to fetch private/internal network addresses.', { code: 'blocked_host' });
      }
      if (err.code === 'dns_error' || err.code === 'network_error' || err.code === 'timeout') {
        throw new ExtractError(`Could not reach ${url.hostname}: ${err.message}. Tip: paste the JSON/HTML you exported from the portal instead, or try a demo:// fixture.`, { code: 'fetch_failed' });
      }
      throw new ExtractError(err.message, { code: err.code || 'fetch_failed' });
    }
    throw err;
  }

  if ([401, 403, 407, 429].includes(response.status)) {
    const code = response.status === 429 ? 'rate_limited' : 'access_denied';
    throw new ExtractError(
      `${url.hostname} responded ${response.status}${response.status === 429 ? ' (rate limited)' : ' (access denied / login required)'}. `
      + 'This extractor only reads data you can already access. Paste the JSON/HTML/CSV response from a session you are authorized to use, or export the data from the portal and paste/upload it here.',
      { code },
    );
  }
  if (response.status >= 400) {
    throw new ExtractError(`${url.hostname} responded HTTP ${response.status}. Verify the link is correct and public.`, { code: 'http_error', details: { status: response.status } });
  }

  const body = response.body;
  const kind = sniffContentType(body, response.contentType);
  const warnings = [];

  if (kind === 'xml' && isSitemapXml(body)) {
    throw new ExtractError('This URL is an XML sitemap, not a lead source. Paste a listing/profile/contact page URL or a JSON/CSV payload instead.', { code: 'sitemap_only' });
  }

  // Login-wall check (never bypassed; we tell the user to paste data they already have)
  const loginUrl = detectLoginFromUrl(response.url);
  if (kind === 'html' && (loginUrl || looksLikeLoginWall(body))) {
    const probe = extractFromHtml(body, { sourceUrl: response.url, platform });
    const hasRealData = probe.builders.some((b) => b.fields.email && b.fields.name);
    if (loginUrl || !hasRealData) {
      if (platform === 'leadsforexport') {
        throw new ExtractError(
          'This is the reference portal\'s login page. LeadForge does not log in to or bypass other services\' access controls. '
          + 'Open your own account, export the data or copy the API/JSON/HTML response you are entitled to see, and paste or upload it here — the pipeline will normalize it.',
          { code: 'login_required' },
        );
      }
      throw new ExtractError(
        `This page is behind a login wall (${new URL(response.url).hostname}). Paste the data you can see after signing in (JSON/HTML/CSV) or share a public profile/listing URL instead.`,
        { code: 'login_required' },
      );
    }
  }

  const allBuilders = [];
  const pages = [];
  const firstRes = extractBody(body, response.contentType, { sourceUrl: response.url, platform });

  // If login-wall heuristic triggered but data is present, still keep it
  allBuilders.push(...firstRes.builders);
  pages.push({ url: response.url, kind: pageKindFromUrl(response.url), contentType: response.contentType, bytes: response.byteLength, builders: firstRes.builders.length });

  // Same-origin crawl for contact/about/team/directory pages (provider opt-in or generic website/directory)
  const shouldCrawl = kind === 'html' && firstRes.documentMeta?.cards === 0
    && (provider?.crawl || ['website', 'directory'].includes(platform));

  if (shouldCrawl && pages.length < maxPages) {
    const already = new Set([response.url, url.href]);
    const links = crawlLinksFromHtml(body, response.url, url.origin, already, maxPages - 1);
    for (const link of links) {
      if (pages.length >= maxPages) break;
      if (detectLoginFromUrl(link)) continue;
      try {
        const sub = await fetchUrl(link);
        if (sub.status >= 400) continue;
        const subKind = sniffContentType(sub.body, sub.contentType);
        if (subKind !== 'html' && subKind !== 'json') continue;
        const res = extractBody(sub.body, sub.contentType, { sourceUrl: sub.url, platform });
        allBuilders.push(...res.builders);
        pages.push({ url: sub.url, kind: pageKindFromUrl(sub.url), contentType: sub.contentType, bytes: sub.byteLength, builders: res.builders.length });
      } catch (err) {
        warnings.push(`Skipped ${link}: ${err.message}`);
      }
    }
  }

  const merged = mergeBuilders(allBuilders, { sourceUrl: response.url, platform });
  if (!merged.length) {
    throw new ExtractError(
      `No lead data was found at ${response.url} (content type: ${response.contentType || 'unknown'}). `
      + 'The page may be client-rendered without embedded data or contain no contact details. Try pasting the JSON/HTML you see in your browser, or another URL.',
      { code: 'no_data' },
    );
  }
  const meta = {
    shape: pages.length > 1 ? `crawled(${pages.length} pages)` : (firstRes.documentMeta?.shape || firstRes.documentMeta?.kind || kind),
    pages,
    warnings,
    provider: provider?.name || null,
  };
  return finalize(rawInput, merged, 'url', platform, response.url, meta, options);
}

function finalize(rawInput, builders, inputKind, platform, sourceUrl, meta, options = {}) {
  let ranked = builders;
  const truncated = ranked.length > MAX_LEADS_PER_INPUT;
  if (truncated) ranked = ranked.slice(0, MAX_LEADS_PER_INPUT);

  const built = ranked.map((b) => {
    if (!b.meta.sourceUrl && sourceUrl) b.meta.sourceUrl = sourceUrl;
    b.meta.platform = platform;
    return b.build();
  });

  // --- Lead gate: require a contact channel (email / phone / website / social)
  // plus identity (name / company / title / location). Rows without contact
  // details are dropped — never stored as leads.
  const leads = [];
  const dropped = [];
  for (const lead of built) {
    if (isErrorEnvelopeLead(lead)) continue;
    const reason = leadGateReason(lead);
    if (!reason) {
      leads.push(lead);
    } else {
      dropped.push({
        source_url: lead.source_url,
        platform: lead.platform,
        name: lead.name,
        title: lead.title,
        company: lead.company,
        company_domain: lead.company_domain,
        email: lead.email,
        phone: lead.phone,
        location: lead.location,
        industry: lead.industry,
        custom: lead.data?.custom || {},
        drop_reason: reason,
      });
    }
  }

  // Sort: most complete first
  leads.sort((a, b) => (b.completeness ?? 0) - (a.completeness ?? 0));

  const warnings = [...new Set([...(meta?.warnings || []), ...leads.flatMap((l) => l.warnings || [])])];
  if (truncated) warnings.push(`Output truncated to ${MAX_LEADS_PER_INPUT} leads for this input.`);
  if (dropped.length) {
    warnings.push(`${dropped.length} record(s) dropped: no email, phone, website or social profile (not stored as leads).`);
  }

  const droppedReasons = {};
  for (const d of dropped) droppedReasons[d.drop_reason] = (droppedReasons[d.drop_reason] || 0) + 1;
  const resultMeta = { ...meta, warnings, leadCount: leads.length, droppedCount: dropped.length, droppedReasons };

  if (!leads.length) {
    if (dropped.length && options.includeDropped) {
      return { input: rawInput, kind: inputKind, platform, sourceUrl, leads: [], dropped, meta: resultMeta };
    }
    if (dropped.length) {
      const noChannel = dropped.filter((d) => d.drop_reason === 'no_contact_channel').length;
      const sample = dropped.map((d) => d.company || d.name || d.email || d.phone).filter(Boolean).slice(0, 5).join(', ');
      if (noChannel) {
        throw new ExtractError(
          `Found ${dropped.length} record(s) but none had an email, phone, website or social profile — dropped to keep junk out of your leads.`
          + (sample ? ` Companies seen (no contact details): ${sample}.` : '')
          + ' Tip: upload such rows in the EXIM CRM to enrich them from their websites.',
          { code: 'no_contact_data' },
        );
      }
      throw new ExtractError('No lead data could be extracted from this input (records lacked identity or were error envelopes).', { code: 'no_data' });
    }
    throw new ExtractError('No lead data could be extracted from this input.', { code: 'no_data' });
  }

  return {
    input: rawInput,
    kind: inputKind,
    platform,
    sourceUrl,
    leads,
    dropped,
    meta: resultMeta,
  };
}

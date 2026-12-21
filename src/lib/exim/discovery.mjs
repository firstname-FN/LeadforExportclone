// Free-source buyer discovery for the EXIM module.
//
// ₹0 path only — no paid port-data subscription, no login bypass:
//   • DuckDuckGo HTML endpoint (no key)
//   • Brave Search API (free tier key, optional)
//   • Serper.dev Google results (free-tier key, optional)
//   • OpenStreetMap Overpass API (public, no key) for wholesalers/importers
//   • Public association / directory pages (user-supplied URLs)
//   • Company websites reached from any of the above
//
// `fetchImpl` is injectable so the whole pipeline is testable offline.

import { parseHTML } from 'linkedom';
import { fetchUrl } from '../fetch.mjs';
import { INDUSTRIES, REGIONS, INDUSTRY_BY_ID, detectCountry } from './taxonomy.mjs';
import { cleanText, normalizeEmail, normalizePhone, normalizeWebsite, websiteDomain } from './normalize.mjs';

const USER_AGENT = 'LeadForExportBot/1.0 (free-source buyer discovery; contact: admin@example.invalid)';

/** Build search queries for the chosen commodity/region mix. */
export function buildQueries({ industries = [], regions = [], extra = [], limit = 30 }) {
  const inds = (industries.length ? industries : INDUSTRIES.map((i) => i.id))
    .map((id) => INDUSTRY_BY_ID[id] || { keywords: [id], label: id });
  const regs = regions.length ? regions : Object.keys(REGIONS);
  const queries = [];
  const templates = [
    (kw, region) => `${kw} importer wholesale distributor ${region} contact email phone`,
    (kw, region) => `${kw} "procurement manager" OR "import manager" ${region} company`,
    (kw, region) => `${kw} buyer company ${region} website contact`,
  ];
  for (const ind of inds) {
    const kw = ind.keywords?.[0] || ind.label;
    for (const r of regs) {
      const region = REGIONS[r]?.label || r;
      for (const t of templates) {
        queries.push(t(kw, region));
        if (queries.length >= limit) return queries;
      }
    }
  }
  for (const q of extra) if (q && queries.length < limit) queries.push(q);
  return queries.slice(0, limit);
}

/** Parse DuckDuckGo HTML results into { title, url, snippet }. */
export function parseDuckDuckGoHtml(html) {
  const { document } = parseHTML(String(html || ''));
  const out = [];
  const anchors = document.querySelectorAll('a.result__a, a[href*="uddg="]');
  for (const a of anchors) {
    let href = a.getAttribute('href') || '';
    if (href.includes('uddg=')) {
      try {
        const u = new URL(href, 'https://duckduckgo.com');
        href = decodeURIComponent(u.searchParams.get('uddg') || href);
      } catch { /* keep raw */ }
    }
    if (!/^https?:\/\//i.test(href)) continue;
    if (/duckduckgo\.com/i.test(href)) continue;
    const title = cleanText(a.textContent || '');
    const parent = a.closest('.result') || a.parentElement;
    const snippetEl = parent?.querySelector('.result__snippet');
    const snippet = cleanText(snippetEl?.textContent || '');
    out.push({ title, url: href, snippet });
  }
  return dedupeByUrl(out);
}

/** Text content with whitespace between nodes (avoids "Ltd" + "info@" fusing). */
function spacedText(node) {
  let out = '';
  const walk = (n) => {
    if (!n) return;
    if (n.nodeType === 3) { out += ` ${n.textContent} `; return; }
    for (const child of n.childNodes || []) walk(child);
    out += ' ';
  };
  walk(node);
  return cleanText(out);
}

function dedupeByUrl(list) {
  const seen = new Set();
  const out = [];
  for (const item of list) {
    try {
      const u = new URL(item.url);
      const key = `${u.hostname.replace(/^www\./, '')}${u.pathname.replace(/\/+$/, '')}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(item);
    } catch { /* skip invalid */ }
  }
  return out;
}

async function httpText(url, { fetchImpl = fetchUrl, method = 'GET', headers = {}, body = null, timeoutMs = 15000 } = {}) {
  let text = '';
  let status = 0;
  if (typeof fetchImpl === 'function' && fetchImpl !== fetchUrl) {
    const res = await fetchImpl(url, { method, headers, body });
    status = res.status ?? 200;
    text = typeof res.text === 'function' ? await res.text() : (res.body ?? res.text ?? '');
  } else {
    const res = await fetchUrl(url, { headers, method, body, timeoutMs });
    status = res.status;
    text = res.body;
  }
  return {
    ok: status < 400,
    status,
    text: String(text ?? ''),
    json: async () => JSON.parse(String(text ?? '{}')),
  };
}

/** Search the web with the chosen free provider. Returns [{title,url,snippet}]. */
export async function searchWeb(query, { provider = 'ddg', apiKey = '', fetchImpl = null } = {}) {
  try {
    if (provider === 'brave' && apiKey) {
      const res = await httpText(`https://api.search.brave.com/res/v1/web/search?q=${encodeURIComponent(query)}&count=10`, {
        fetchImpl, headers: { accept: 'application/json', 'x-subscription-token': apiKey },
      });
      if (!res.ok) return [];
      const data = await res.json();
      return (data?.web?.results || []).map((r) => ({ title: cleanText(r.title), url: r.url, snippet: cleanText(r.description) }));
    }
    if (provider === 'serper' && apiKey) {
      const res = await httpText('https://google.serper.dev/search', {
        fetchImpl, method: 'POST',
        headers: { 'content-type': 'application/json', 'x-api-key': apiKey },
        body: JSON.stringify({ q: query, num: 10 }),
      });
      if (!res.ok) return [];
      const data = await res.json();
      return (data?.organic || []).map((r) => ({ title: cleanText(r.title), url: r.link, snippet: cleanText(r.snippet) }));
    }
    // Default: DuckDuckGo HTML (no key, public endpoint)
    const res = await httpText(`https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`, {
      fetchImpl, headers: { 'user-agent': USER_AGENT, accept: 'text/html' },
    });
    if (!res.ok) return [];
    return parseDuckDuckGoHtml(res.text);
  } catch {
    return [];
  }
}

/** Query OpenStreetMap Overpass for wholesalers/distributors matching a product term. */
export function buildOverpassQuery(term, { bbox = null, area = null, limit = 40 } = {}) {
  const safe = String(term || '').replace(/["\\]/g, '');
  const filters = [
    'shop=wholesale', 'shop=supermarket', 'shop=greengrocer', 'shop=general', 'shop=spices', 'shop=tea', 'shop=coffee',
    'shop=building_materials', 'shop=doityourself', 'shop=hardware', 'shop=electrical', 'shop=fabric', 'shop=clothes', 'shop=carpet',
    'office=company', 'industrial=*', 'trade=wholesale', 'craft=*',
  ];
  const parts = [];
  for (const f of filters) {
    if (area) parts.push(`nwr[${f.replace('=', '~')}](area.searchArea);`);
    else if (bbox) parts.push(`nwr[${f.replace('=', '~')}](${bbox});`);
  }
  // Narrow to nodes that mention the product term in name or goods tag.
  const scoped = area
    ? `area[name~"${safe}",i]->.searchArea;\n(${parts.join('\n')});`
    : `(${parts.join('\n')});`;
  return `[out:json][timeout:25];\n${scoped}\nout tags ${limit};`;
}

export function parseOverpass(json) {
  const out = [];
  for (const el of json?.elements || []) {
    const t = el.tags || {};
    if (!t.name) continue;
    const email = normalizeEmail(t.email || t['contact:email'] || '');
    const phone = normalizePhone(t.phone || t['contact:phone'] || t['contact:mobile'] || '');
    const website = normalizeWebsite(t.website || t['contact:website'] || t.url || '');
    if (!email && !phone && !website) continue;
    out.push({
      company: cleanText(t.name),
      website,
      company_domain: websiteDomain(website),
      email,
      phone,
      title: cleanText(t.office || t.shop || t.industrial || t.craft || ''),
      company_type: 'wholesaler',
      location: cleanText([t['addr:city'], t['addr:street'], t['addr:housenumber'], t['addr:postcode']].filter(Boolean).join(', ')),
      country: cleanText(t['addr:country'] || ''),
      products: cleanText(t.goods || t.product || t["product:goods"] || ''),
      socials: t['contact:facebook'] ? { facebook: t['contact:facebook'] } : {},
      source: 'openstreetmap',
      source_url: `https://www.openstreetmap.org/${el.type || 'node'}/${el.id}`,
    });
  }
  return out;
}

/** Parse a public member/association directory page into buyer drafts. */
export function parseDirectoryHtml(html, baseUrl = '') {
  const { document } = parseHTML(String(html || ''));
  const rows = [];
  // Card-like containers
  const cards = document.querySelectorAll('article, .card, .member, .listing, li.result, tr');
  for (const card of cards) {
    const text = spacedText(card);
    if (!text || text.length < 10) continue;
    const links = [...card.querySelectorAll('a[href]')].map((a) => a.getAttribute('href'));
    const website = links.map((h) => normalizeWebsite(h)).find(Boolean)
      || (links.map((h) => (h && /^\/\//.test(h) ? `https:${h}` : h)).filter((h) => h && /^https?:\/\//i.test(h) && !/linkedin\.com|facebook\.com|twitter\.com|x\.com|instagram\.com|youtube\.com|mailto:/i.test(h)).map(normalizeWebsite)[0]) || '';
    const mailLink = links.find((h) => h && h.startsWith('mailto:'));
    const email = normalizeEmail(mailLink ? mailLink.replace(/^mailto:/i, '') : (text.match(/(?:^|[^a-z0-9._%+-])[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/i) || [''])[0]);
    const phone = normalizePhone((text.match(/(?:\+?\d[\d\s().-]{7,}\d)/) || [''])[0]);
    if (!email && !phone && !website) continue;
    const heading = card.querySelector('h1, h2, h3, h4, strong, .name, .title');
    const company = cleanText(heading?.textContent || text.split(/[\n·|,-]/)[0] || '').slice(0, 120);
    if (!company) continue;
    rows.push({
      company,
      contact_name: '', title: '', email, phone, website,
      company_domain: websiteDomain(website),
      location: cleanText((text.match(/(?:address|location)[:\s]+([^\n]{5,80})/i) || ['', ''])[1] || ''),
      source: 'directory', source_url: baseUrl,
    });
  }
  const seen = new Set();
  return rows.filter((r) => {
    const k = r.company.toLowerCase();
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

/** Pull a labelled contact person + title like "Procurement Manager: Jane Doe" or "Contact person: Jane Doe, Head of Sourcing". */
export function extractLabelledPerson(text) {
  const src = String(text || '');
  const titleWords = '(?:owner|proprietor|founder|co-founder|managing director|director|ceo|president|partner|chairman|procurement manager|procurement head|procurement officer|purchase manager|import manager|imports manager|head of sourcing|sourcing manager|sourcing head|category buyer|buying manager|category manager|supply chain manager|operations manager|general manager|sales manager|export manager|import executive)';
  const nameRe = '([A-Z][a-z]+(?:\\s+[A-Z][a-zA-Z.\'-]+){1,3})';
  const looksLikeName = (name) => {
    if (!name) return false;
    const n = name.trim();
    if (n.split(/\s+/).length < 2) return false;
    if (new RegExp('^' + titleWords + '$', 'i').test(n)) return false;
    if (/\b(manager|head|director|contact|email|phone|sales|procurement|import|sourcing|buyer|officer|executive|team|department)\b/i.test(n)) return false;
    if (!/^[A-Z]/.test(n)) return false;
    return true;
  };
  const tc = (x) => cleanText(x).replace(/\b([a-z])/g, (c) => c.toUpperCase());
  // 1) "Procurement Manager: Jane Doe"
  let m = src.match(new RegExp(`(${titleWords})\\s*[:\\-–—]\\s*${nameRe}`, 'i'));
  if (m && looksLikeName(m[2])) return { name: tc(m[2]), title: tc(m[1]) };
  // 2) "Contact person: Jane Doe, Head of Sourcing"
  m = src.match(new RegExp(`(?:contact person|contact name|contact|name)\\s*[:\\-–—]\\s*${nameRe}\\s*(?:[,–—|-]\\s*(${titleWords}))?`, 'i'));
  if (m && looksLikeName(m[1])) return { name: tc(m[1]), title: tc(m[2] || '') };
  // 3) "Jane Doe, Procurement Manager" / "Jane Doe — Head of Sourcing"
  m = src.match(new RegExp(`${nameRe}\\s*[,–—|-]\\s*(${titleWords})`, 'i'));
  if (m && looksLikeName(m[1])) return { name: tc(m[1]), title: tc(m[2]) };
  return { name: '', title: '' };
}

/** Detect a likely contact/decision-maker email on a company page. */
export function extractContactFromHtml(html) {
  const { document } = parseHTML(String(html || ''));
  const text = spacedText(document.body || document.documentElement);
  const emails = [...new Set((text.match(/(?:^|[^a-z0-9._%+-])[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/gi) || []).map((e) => e.replace(/^[^a-zA-Z0-9._%+-]+/, '').toLowerCase()))];
  const phones = [...new Set((text.match(/\+?\d[\d\s().-]{7,}\d/g) || []).filter((p) => (p.match(/\d/g) || []).length >= 8))].slice(0, 4);
  const linkedin = (html.match(/https?:\/\/(?:[a-z]{2,3}\.)?linkedin\.com\/(?:company|in)\/[A-Za-z0-9_%-]+/i) || [''])[0];
  const titleEl = document.querySelector('title');
  const company = cleanText(titleEl?.textContent || '').split(/[|\-–—:]/)[0].trim();
  // Prefer procurement/import/sales mailboxes, then info@, then any
  const priority = (e) => (/^(procurement|purchase|import|sourcing|buying)@/.test(e) ? 0 : /^(info|sales|export|contact|office)@/.test(e) ? 1 : 2);
  emails.sort((a, b) => priority(a) - priority(b));
  const loc = detectCountry(text);
  const person = extractLabelledPerson(text);
  return {
    company,
    email: emails[0] || '',
    all_emails: emails.slice(0, 8),
    phone: normalizePhone(phones[0] || ''),
    all_phones: phones,
    linkedin,
    contact_name: person.name,
    title: person.title,
    country: loc?.country || '',
    region: loc?.region || null,
  };
}

/**
 * Run discovery for a source descriptor.
 * Returns { candidates: draft[], seeds: draft[], stats }.
 */
export async function discoverFromSource(source, { fetchImpl = null, searchProvider = 'ddg', searchApiKey = '', industries = [], regions = [], maxQueries = 8, maxPages = 10 } = {}) {
  const candidates = [];
  const seeds = [];
  const stats = { queries: 0, hits: 0, pages: 0, errors: [] };

  if (source.kind === 'query' || source.kind === 'search') {
    const queries = source.value ? [source.value] : buildQueries({ industries, regions, limit: maxQueries });
    for (const q of queries) {
      stats.queries++;
      const results = await searchWeb(q, { provider: searchProvider, apiKey: searchApiKey, fetchImpl });
      stats.hits += results.length;
      for (const r of results.slice(0, maxPages)) {
        const d = draftFromSearchResult(r);
        if (d) candidates.push(d);
      }
    }
    return { candidates, seeds, stats };
  }

  if (source.kind === 'domain' || source.kind === 'url') {
    const url = normalizeWebsite(source.value);
    if (!url) { stats.errors.push(`Invalid URL: ${source.value}`); return { candidates, seeds, stats }; }
    try {
      stats.pages++;
      const res = await httpText(url, { fetchImpl, headers: { 'user-agent': USER_AGENT } });
      if (!res.ok) { stats.errors.push(`${url} → HTTP ${res.status}`); return { candidates, seeds, stats }; }
      const info = extractContactFromHtml(res.text);
      const domain = websiteDomain(url);
      if (info.email || info.phone) {
        candidates.push({
          company: info.company || domain, email: info.email, phone: info.phone, website: url,
          company_domain: domain, linkedin: info.linkedin || '', socials: info.linkedin ? { linkedin: info.linkedin } : {},
          country: info.country || '', region: info.region || null,
          source: 'company-website', source_url: url,
        });
      } else {
        seeds.push({ company: info.company || domain, website: url, company_domain: domain, source: 'company-website', source_url: url });
      }
    } catch (err) {
      stats.errors.push(`${url}: ${err.message}`);
    }
    return { candidates, seeds, stats };
  }

  if (source.kind === 'directory') {
    const url = normalizeWebsite(source.value);
    if (!url) { stats.errors.push(`Invalid directory URL: ${source.value}`); return { candidates, seeds, stats }; }
    try {
      stats.pages++;
      const res = await httpText(url, { fetchImpl, headers: { 'user-agent': USER_AGENT } });
      if (!res.ok) { stats.errors.push(`${url} → HTTP ${res.status}`); return { candidates, seeds, stats }; }
      const rows = parseDirectoryHtml(res.text, url);
      stats.hits += rows.length;
      for (const r of rows) {
        (r.email || r.phone || r.website ? candidates : seeds).push({ ...r, source: 'directory', source_url: url });
      }
    } catch (err) {
      stats.errors.push(`${url}: ${err.message}`);
    }
    return { candidates, seeds, stats };
  }

  if (source.kind === 'overpass') {
    try {
      const term = source.value || INDUSTRY_BY_ID[industries[0]]?.keywords?.[0] || '';
      const query = buildOverpassQuery(term, { area: source.area || null, bbox: source.bbox || null });
      const res = await httpText('https://overpass-api.de/api/interpreter', {
        fetchImpl, method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded', 'user-agent': USER_AGENT },
        body: `data=${encodeURIComponent(query)}`,
      });
      if (!res.ok) { stats.errors.push(`Overpass → HTTP ${res.status}`); return { candidates, seeds, stats }; }
      const data = await res.json();
      const rows = parseOverpass(data);
      stats.hits += rows.length;
      candidates.push(...rows);
    } catch (err) {
      stats.errors.push(`Overpass: ${err.message}`);
    }
    return { candidates, seeds, stats };
  }

  stats.errors.push(`Unknown source kind: ${source.kind}`);
  return { candidates, seeds, stats };
}

function draftFromSearchResult(r) {
  if (!r || !r.url) return null;
  let host = '';
  try { host = new URL(r.url).hostname.replace(/^www\./, ''); } catch { return null; }
  if (/\.(pdf|docx?|xlsx?)(\?|$)/i.test(r.url)) return null;
  const blob = `${r.title} ${r.snippet}`;
  const email = normalizeEmail((blob.match(/(?:^|[^a-z0-9._%+-])[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/i) || [''])[0]);
  const phone = normalizePhone((blob.match(/(?:\+?\d[\d\s().-]{7,}\d)/) || [''])[0]);
  const company = cleanText(r.title || host).split(/[|\-–—:]/)[0].trim().slice(0, 120) || host;
  const loc = detectCountry(blob);
  return {
    company, website: `https://${host}`, company_domain: host, email, phone,
    title: '', location: '', country: loc?.country || '',
    source: 'web-search', source_url: r.url,
    products: blob.slice(0, 200),
  };
}

export { httpText, USER_AGENT };

// Website enrichment for EXIM seeds and thin leads.
// Given a company domain/seed, fetch the company's public homepage,
// contact/about pages and pull an email, phone, website and social profile
// into the CRM. Respects robots.txt and SSRF guards via fetchUrl.

import { fetchUrl } from '../fetch.mjs';
import { extractContactFromHtml, httpText, USER_AGENT } from './discovery.mjs';
import { cleanText, normalizeWebsite, websiteDomain, normalizeEmail, normalizePhone } from './normalize.mjs';
import { upsertLead } from './crm.mjs';
import { getDb, nowIso } from '../db.mjs';

const CONTACT_PATHS = ['/contact', '/contact-us', '/contacts', '/about', '/about-us', '/imprint', '/impressum', '/company', '/reach-us'];

async function fetchPage(url, fetchImpl) {
  try {
    if (fetchImpl && fetchImpl !== fetchUrl) {
      const res = await fetchImpl(url, { headers: { 'user-agent': USER_AGENT } });
      if (!res.ok && (res.status || 0) >= 400) return null;
      return { text: await res.text(), url, status: res.status || 200 };
    }
    const res = await fetchUrl(url, { headers: { 'user-agent': USER_AGENT }, timeoutMs: 15000 });
    if (res.status >= 400) return null;
    return { text: res.body, url: res.url, status: res.status };
  } catch {
    return null;
  }
}

/** Enrich one seed by reading its website (homepage + contact pages). */
export async function enrichSeed(seed, { fetchImpl = null, maxPages = 4 } = {}) {
  let website = normalizeWebsite(seed.website || '');
  if (!website && seed.company) {
    // No website yet: try a quick search-free fallback — common TLD probe is
    // deliberately avoided; we only read URLs we already have.
    return { ok: false, reason: 'no_website' };
  }
  const domain = websiteDomain(website);
  const base = `https://${domain}`;
  const tried = new Set();
  const pages = [website || base];
  const result = { ok: false, website: base, company_domain: domain, email: '', phone: '', linkedin: '', socials: {}, company: seed.company || '', contact_name: '', title: '', country: seed.country || '', region: null, pages_read: 0 };

  for (const path of CONTACT_PATHS) {
    if (pages.length >= maxPages) break;
    pages.push(`${base}${path}`);
  }

  for (const url of pages) {
    if (tried.has(url)) continue;
    tried.add(url);
    const page = await fetchPage(url, fetchImpl);
    if (!page) continue;
    result.pages_read++;
    const info = extractContactFromHtml(page.text);
    if (info.company && (!result.company || result.company.length < 4)) result.company = info.company;
    if (!result.email && info.email) result.email = info.email;
    if (!result.phone && info.phone) result.phone = info.phone;
    if (!result.linkedin && info.linkedin) result.linkedin = info.linkedin;
    if (!result.contact_name && info.contact_name) result.contact_name = info.contact_name;
    if (!result.title && info.title) result.title = info.title;
    if (!result.country && info.country) result.country = info.country;
    if (!result.region && info.region) result.region = info.region;
    const socials = extractSocials(page.text);
    result.socials = { ...socials, ...result.socials };
    if (result.email && result.phone) break;
  }

  result.ok = Boolean(result.email || result.phone || result.linkedin || Object.keys(result.socials).length);
  return result;
}

function extractSocials(html) {
  const out = {};
  const patterns = {
    linkedin: /https?:\/\/(?:[a-z]{2,3}\.)?linkedin\.com\/(?:company|in)\/[A-Za-z0-9_%-]+/i,
    facebook: /https?:\/\/(?:www\.)?facebook\.com\/[A-Za-z0-9_.-]+/i,
    instagram: /https?:\/\/(?:www\.)?instagram\.com\/[A-Za-z0-9_.]+/i,
    twitter: /https?:\/\/(?:www\.)?(?:twitter|x)\.com\/[A-Za-z0-9_]+/i,
    youtube: /https?:\/\/(?:www\.)?youtube\.com\/(?:c\/|channel\/|@)?[A-Za-z0-9_-]+/i,
  };
  for (const [k, re] of Object.entries(patterns)) {
    const m = html.match(re);
    if (m) out[k] = m[0].replace(/\/+$/, '');
  }
  return out;
}

/**
 * Drain pending seeds: enrich from website and promote to a CRM lead when a
 * contact channel is found. Returns { processed, promoted, stillPending, details }.
 */
export async function enrichSeeds(userId, { limit = 25, fetchImpl = null, runId = null } = {}) {
  const db = getDb();
  const seeds = db.prepare("SELECT * FROM exim_seeds WHERE user_id = ? AND status = 'pending' ORDER BY id LIMIT ?").all(userId, limit);
  const result = { processed: 0, promoted: 0, stillPending: 0, details: [] };
  for (const seed of seeds) {
    result.processed++;
    const enriched = await enrichSeed(seed, { fetchImpl });
    const now = nowIso();
    if (enriched.ok) {
      const res = upsertLead(userId, {
        company: enriched.company || seed.company,
        contact_name: enriched.contact_name || seed.contact_name || '',
        title: enriched.title || '',
        email: enriched.email || seed.email || '',
        phone: enriched.phone || seed.phone || '',
        website: enriched.website,
        company_domain: enriched.company_domain,
        linkedin: enriched.linkedin || '',
        socials: enriched.socials || {},
        location: seed.location || '', country: enriched.country || seed.country || '', region: enriched.region || null,
        industry: seed.product || '', products: seed.product || '',
        source: 'website-enrichment', source_url: enriched.website,
        trade: seed.trade_json ? JSON.parse(seed.trade_json) : {},
      }, { source: 'website-enrichment', source_url: enriched.website, run_id: runId });
      db.prepare("UPDATE exim_seeds SET status = 'enriched', attempts = attempts + 1, last_error = NULL, website = ?, email = COALESCE(?, email), phone = COALESCE(?, phone), updated_at = ? WHERE id = ?")
        .run(enriched.website, enriched.email || null, enriched.phone || null, now, seed.id);
      result.promoted++;
      result.details.push({ seed: seed.company, action: res.action, lead_id: res.id, email: enriched.email, phone: enriched.phone, pages_read: enriched.pages_read });
    } else {
      db.prepare("UPDATE exim_seeds SET status = CASE WHEN attempts + 1 >= 3 THEN 'exhausted' ELSE 'pending' END, attempts = attempts + 1, last_error = ?, updated_at = ? WHERE id = ?")
        .run(enriched.reason || 'no_contact_found', now, seed.id);
      result.stillPending++;
      result.details.push({ seed: seed.company, action: 'pending', reason: enriched.reason || 'no_contact_found' });
    }
  }
  return result;
}

/** Promote a lead that was imported without a website by checking a dns-less guess from its email domain. */
export function tryWebsiteFromEmail(email) {
  const e = normalizeEmail(email);
  if (!e) return '';
  const domain = e.split('@')[1] || '';
  if (/gmail|yahoo|hotmail|outlook|icloud|rediff/i.test(domain)) return '';
  return normalizeWebsite(domain);
}

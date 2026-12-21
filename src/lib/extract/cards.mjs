// Directory / listing card detection.
// Many directories render repeated cards ("member card", "result item", ...).
// We detect the dominant repeated card signature and turn each card into a lead.

import { LeadBuilder } from './evidence.mjs';
import {
  extractEmailsFromText, extractPhonesFromText, extractSocialsFromText, normalizePhone,
  normalizeUrl, detectSocial, cleanEmail, sanitizeText, titleCaseName,
} from './patterns.mjs';

const CARD_CLASS_RE = /(card|listing|result|member|profile|person|contact|directory|item|row|tile|entry|expert|agent|consultant|lead)/i;
const NON_LISTING_CONTEXT_RE = /\b(experience|employment|work-history|education|skills?|timeline|history|degree|studies|awards?|certifications?|publications?|languages?|courses?)\b/i;
const HEADING_SELECTOR = 'h1, h2, h3, h4, h5, .name, [class*="name" i], [class*="title" i], strong, b';
const ROLE_HINT_RE = /(title|role|position|designation|job|headline|profession|occupation)/i;
const COMPANY_HINT_RE = /(company|org|business|firm|employer|agency)/i;
const LOCATION_HINT_RE = /(location|address|city|region|country|place)/i;

function signature(el) {
  const tag = el.tagName?.toLowerCase() || 'div';
  const cls = (el.getAttribute?.('class') || '').trim().split(/\s+/).filter(Boolean)
    .map((c) => c.replace(/\d+/g, '#').toLowerCase()).sort().slice(0, 3).join('.');
  return `${tag}.${cls}`;
}

function plausiblePersonName(text) {
  const s = sanitizeText(text, 80);
  if (!s) return null;
  if (s.includes('@') || /^https?:/i.test(s)) return null;
  if (/\d{3,}/.test(s)) return null;
  const words = s.split(/\s+/);
  if (words.length < 2 || words.length > 5) return null;
  if (!/^[A-Z][\p{L}'.-]+/u.test(s)) return null;
  if (/\b(inc|llc|ltd|pvt|corp|company|solutions|services|technologies|group|consulting|agency|director|manager|engineer|founder|ceo|contact|email|phone|view|profile|read more)\b/i.test(s) && words.length <= 3) return null;
  return titleCaseName(s);
}

function textOf(node) {
  return sanitizeText(node?.textContent, 400) || '';
}

/**
 * @returns {LeadBuilder[]} one builder per card
 */
export function extractCardsFromHtml(doc, meta = {}) {
  const groups = new Map();

  const candidates = doc.querySelectorAll('article, li, div, section, tr');
  for (const el of candidates) {
    if (el.children.length > 60) continue;
    const id = el.getAttribute('id') || '';
    const cls = el.getAttribute('class') || '';
    if (!CARD_CLASS_RE.test(cls) && !CARD_CLASS_RE.test(id)) continue;
    // Skip items inside experience / education / skills / timeline sections
    let ancestor = el.parentElement;
    let skip = false;
    for (let up = 0; ancestor && up < 4; up++, ancestor = ancestor.parentElement) {
      const marker = `${ancestor.getAttribute?.('class') || ''} ${ancestor.getAttribute?.('id') || ''} ${ancestor.getAttribute?.('itemtype') || ''}`;
      if (NON_LISTING_CONTEXT_RE.test(marker)) { skip = true; break; }
    }
    if (skip) continue;
    if (/\b(experience|education|skill|timeline|history|degree|course)s?-?item/i.test(cls)) continue;
    // Skip layout-level containers
    const nested = el.querySelectorAll('article, div, li').length;
    if (nested > 25) continue;
    const sig = signature(el);
    (groups.get(sig) || groups.set(sig, []).get(sig)).push(el);
  }

  // Choose the group with the most members that contain at least one contact signal
  let best = null;
  for (const [sig, els] of groups) {
    if (els.length < 3) continue;
    let score = 0;
    let personLike = 0;
    for (const el of els.slice(0, 40)) {
      const html = el.innerHTML || '';
      let cardScore = 0;
      if (/mailto:|tel:/i.test(html)) cardScore += 3;
      if (/linkedin\.com|twitter\.com|x\.com|instagram\.com|facebook\.com/i.test(html)) cardScore += 2;
      if (/@[a-z0-9.-]+\.[a-z]{2,}/i.test(el.textContent || '')) cardScore += 2;
      if (/\+?\d[\d\s().-]{8,}\d/.test(el.textContent || '')) cardScore += 1;
      if (el.querySelector(HEADING_SELECTOR)) cardScore += 1;
      if (plausiblePersonName(el.querySelector(HEADING_SELECTOR)?.textContent || '')) personLike++;
      score += cardScore;
    }
    // Require meaningful per-card contact signal and repeated person-like headings
    if (score < els.length * 2) continue;
    if (personLike < Math.ceil(els.length * 0.5)) continue;
    if (!best || score > best.score) best = { sig, els, score };
  }
  if (!best) return [];

  const builders = [];
  let index = 0;
  for (const el of best.els) {
    const b = new LeadBuilder({ sourceUrl: meta.sourceUrl || null, platform: meta.platform || 'directory' });
    const loc = `${best.sig}[${index}]`;
    index++;

    // 1. Links inside the card: mailto / tel / social / profile
    for (const a of el.querySelectorAll('a[href]')) {
      const href = a.getAttribute('href') || '';
      if (/^mailto:/i.test(href)) {
        const email = cleanEmail(decodeURIComponent(href.replace(/^mailto:/i, '').split('?')[0]));
        if (email) b.offerEmail(email, { method: 'card:mailto', locator: loc, snippet: textOf(a) || href, confidence: 0.9 });
        continue;
      }
      if (/^tel:/i.test(href)) {
        const raw = decodeURIComponent(href.replace(/^tel:/i, ''));
        const p = normalizePhone(raw);
        if (p) b.offerPhone(p, raw, { method: 'card:tel', locator: loc, snippet: textOf(a) || href, confidence: 0.9 });
        continue;
      }
      const abs = normalizeUrl(href, meta.sourceUrl);
      if (!abs) continue;
      const soc = detectSocial(abs);
      if (soc) {
        if (/\/(share|sharer|intent)\b/i.test(abs)) continue;
        b.offerSocial(soc.platform, soc.url, soc.kind, { method: 'card:social', locator: loc, snippet: abs, confidence: 0.75 });
      }
    }

    // 2. Text scans (emails, phones, socials)
    const text = textOf(el);
    for (const e of extractEmailsFromText(text)) {
      b.offerEmail(e.email, { method: 'card:text_email', locator: loc, snippet: e.raw, confidence: 0.65 });
    }
    for (const p of extractPhonesFromText(text)) {
      b.offerPhone(p.phone, p.raw, { method: 'card:text_phone', locator: loc, snippet: p.raw, confidence: 0.6 });
    }
    for (const s of extractSocialsFromText(text)) {
      b.offerSocial(s.platform, s.url, s.kind, { method: 'card:text_social', locator: loc, snippet: s.raw, confidence: 0.65 });
    }

    // 3. Field hints by class / semantic tag
    const hinted = (re) => {
      for (const node of el.querySelectorAll('[class], [itemprop], [data-field], [data-testid]')) {
        const marker = `${node.getAttribute('class') || ''} ${node.getAttribute('itemprop') || ''} ${node.getAttribute('data-field') || ''} ${node.getAttribute('data-testid') || ''}`;
        if (re.test(marker)) {
          const t = textOf(node);
          if (t && t.length >= 2 && t.length <= 160) return t;
        }
      }
      return null;
    };

    const roleVal = hinted(ROLE_HINT_RE);
    if (roleVal) b.offer('title', roleVal, { method: 'card:hint_title', locator: loc, snippet: roleVal, confidence: 0.7 });
    const companyVal = hinted(COMPANY_HINT_RE);
    if (companyVal) b.offer('company', companyVal, { method: 'card:hint_company', locator: loc, snippet: companyVal, confidence: 0.65 });
    const locVal = hinted(LOCATION_HINT_RE);
    if (locVal) b.offer('location', locVal, { method: 'card:hint_location', locator: loc, snippet: locVal, confidence: 0.65 });

    // 4. Name from heading / itemprop=name / first plausible line
    const nameNode = el.querySelector('[itemprop="name"], h1, h2, h3, h4, .name, [class*="name" i]') || el.querySelector(HEADING_SELECTOR);
    let name = nameNode ? plausiblePersonName(textOf(nameNode)) : null;
    if (!name) {
      if (nameNode) {
        // Could be a company heading
        const t = textOf(nameNode);
        if (t && t.length <= 100 && !/\d{3,}/.test(t) && !t.includes('@') && !/^https?:/i.test(t)) {
          b.offer('company', t, { method: 'card:heading_company', locator: loc, snippet: t, confidence: 0.6 });
        }
      }
      // Look at other lines in card text
      for (const line of text.split(/\s{2,}|\n|·|\||•/).map((x) => x.trim()).slice(0, 8)) {
        const p = plausiblePersonName(line);
        if (p) { name = p; break; }
      }
    }
    if (name) b.offer('name', name, { method: 'card:name', locator: loc, snippet: name, confidence: 0.7 });

    // 5. Title: look for "Title at Company" or a role-keyword line
    if (!b.fields.title) {
      for (const line of text.split(/\s{2,}|\n|\||•/).map((x) => x.trim()).slice(0, 10)) {
        if (line.length < 3 || line.length > 120 || line === name) continue;
        if (/\b(engineer|developer|manager|director|founder|ceo|cto|cfo|coo|cmo|vp|vice president|president|head|lead|specialist|analyst|consultant|architect|designer|executive|officer|partner|owner|recruiter|scientist|sales|marketing|accountant|buyer|sourcing|merchandiser|exporter|importer)\b/i.test(line)) {
          const at = line.match(/^(.+?)\s+at\s+(.+)$/i);
          if (at) {
            b.offer('title', at[1].trim(), { method: 'card:title_at_line', locator: loc, snippet: line, confidence: 0.65 });
            if (!b.fields.company) b.offer('company', at[2].trim(), { method: 'card:title_at_line', locator: loc, snippet: line, confidence: 0.65 });
          } else {
            b.offer('title', line, { method: 'card:title_line', locator: loc, snippet: line, confidence: 0.6 });
          }
          break;
        }
      }
    }

    // 6. Profile link (e.g. /profile/jane-doe) as website/source reference
    for (const a of el.querySelectorAll('a[href]')) {
      const abs = normalizeUrl(a.getAttribute('href'), meta.sourceUrl);
      if (!abs || detectSocial(abs)) continue;
      const path = (() => { try { return new URL(abs).pathname; } catch { return ''; } })();
      if (/\/(profile|member|people|person|directory|listing|company|firm|agent|consultant)s?\//i.test(path)) {
        b.addCustom('profile_url', abs, { method: 'card:profile_link', locator: loc, snippet: abs, confidence: 0.6 });
        break;
      }
    }

    if (b.fields.name || b.fields.email || b.fields.phone || b.fields.company || Object.keys(b.socials).length) {
      builders.push(b);
    }
  }
  return builders;
}

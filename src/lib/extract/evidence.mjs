// Evidence-first lead building. Every value written to a lead carries the
// method, locator, snippet and confidence that produced it — the REA principle:
// show the evidence behind every conclusion.

import {
  cleanEmail, classifyEmail, normalizePhone, normalizeUrl, normalizeDomain,
  normalizeSocialUrl, detectSocial, titleCaseName, splitName, sanitizeText, normalizeIndustry,
} from './patterns.mjs';

const FIELD_WEIGHTS = {
  name: 12, email: 18, phone: 12, title: 10, company: 12,
  company_domain: 8, linkedin: 8, location: 6, industry: 5,
  socials: 6, size: 3, revenue: 3,
};

export const SCALAR_FIELDS = new Set([
  'name', 'title', 'company', 'company_domain', 'email', 'phone', 'linkedin',
  'location', 'industry', 'seniority', 'department', 'description', 'size',
  'revenue', 'funding', 'website',
]);

export const SOCIAL_FIELDS = new Set([
  'linkedin', 'twitter', 'facebook', 'instagram', 'github', 'youtube', 'tiktok',
  'pinterest', 'medium', 'crunchbase', 'angellist', 'behance', 'dribbble',
  'telegram', 'whatsapp', 'calendly', 'zoominfo', 'glassdoor',
]);

export class LeadBuilder {
  /**
   * @param {{sourceUrl?:string, platform?:string}} meta
   */
  constructor(meta = {}) {
    this.meta = {
      sourceUrl: meta.sourceUrl || null,
      platform: meta.platform || 'website',
    };
    this.fields = {};          // field -> value
    this.candidates = {};      // field -> [{value, confidence}]
    this.evidence = [];        // all evidence records
    this.emails = new Map();   // email -> {email, type, source, confidence}
    this.phones = new Map();   // e164 -> {phone, raw, source, confidence}
    this.socials = {};         // platform -> {url, kind}
    this.socialKinds = {};     // platform -> kind
    this.custom = {};          // anything else discovered (trade rows, tech stack, …)
    this.lists = {
      skills: new Map(),
      technologies: new Map(),
      keywords: new Map(),
      education: [],
      experience: [],
    };
    this.warnings = [];
    this.rawRecords = [];      // objects discovered in JSON payloads (for debugging/export)
    this.recordKinds = new Set();
  }

  warn(message) {
    if (message && !this.warnings.includes(message)) this.warnings.push(message);
  }

  addEvidence(field, value, { method = 'unknown', locator = null, snippet = null, confidence = 0.5, sourceUrl = null, skipEvidence = false } = {}) {
    if (skipEvidence) return;
    if (value === null || value === undefined || value === '' || value === '[object Object]') return;
    const record = {
      field,
      value: typeof value === 'object' ? value : String(value),
      method,
      locator,
      snippet: snippet ? String(snippet).replace(/\s+/g, ' ').trim().slice(0, 240) : null,
      confidence: Math.round(confidence * 100) / 100,
      source_url: sourceUrl || this.meta.sourceUrl,
    };
    // Avoid identical duplicates (same field+value+method+locator)
    if (!this.evidence.some((e) => e.field === record.field && e.method === record.method && e.locator === record.locator && JSON.stringify(e.value) === JSON.stringify(record.value))) {
      this.evidence.push(record);
    }
    return record;
  }

  /** Record a scalar candidate; higher confidence wins, all evidence is kept. */
  offer(field, rawValue, opts = {}) {
    let value = rawValue;
    if (value === null || value === undefined) return;
    if (typeof value === 'string') value = sanitizeText(value, 400);
    if (!value) return;

    if (field === 'name') value = titleCaseName(value);
    if (field === 'email') {
      const email = cleanEmail(value);
      if (!email) return;
      this.offerEmail(email, opts);
      return;
    }
    if (field === 'phone') {
      const phone = normalizePhone(value);
      if (!phone) return;
      this.offerPhone(phone, String(value), opts);
      return;
    }
    if (field === 'website' || field === 'company_domain') {
      const domain = normalizeDomain(value);
      if (!domain) return;
      if (field === 'website') value = normalizeUrl(value) || `https://${domain}`;
      else value = domain;
    }
    if (field === 'linkedin') {
      const url = normalizeUrl(value);
      if (!url) return;
      value = normalizeSocialUrl('linkedin', new URL(url));
      this.offerSocial('linkedin', value, 'person', opts);
      return;
    }
    if (SOCIAL_FIELDS.has(field) && field !== 'linkedin') {
      const url = normalizeUrl(value);
      if (!url) return;
      this.offerSocial(field, normalizeSocialUrl(field, new URL(url)), 'person', opts);
      return;
    }
    if (field === 'industry') value = normalizeIndustry(value);
    if (field === 'description') value = sanitizeText(value, 2000);

    const confidence = opts.confidence ?? 0.6;
    (this.candidates[field] ||= []).push({ value, confidence, method: opts.method });
    const current = this.fields[field];
    if (current === undefined || confidence > (this.candidates[field].find((c) => c.value === current)?.confidence ?? -1)) {
      this.fields[field] = value;
    }
    this.addEvidence(field, value, { ...opts, confidence });
  }

  offerEmail(email, opts = {}) {
    const cleaned = cleanEmail(email);
    if (!cleaned) return;
    const cls = classifyEmail(cleaned);
    const confidence = opts.confidence ?? 0.7;
    const existing = this.emails.get(cleaned);
    if (!existing || confidence > existing.confidence) {
      this.emails.set(cleaned, {
        email: cleaned,
        type: cls.type,
        free: cls.free,
        disposable: cls.disposable,
        domain: cls.domain,
        source: opts.method || 'unknown',
        confidence,
        locator: opts.locator || null,
      });
    }
    this.addEvidence('email', cleaned, { ...opts, confidence });
    // Primary email selection: prefer professional personal > role > free
    const scored = [...this.emails.values()].map((e) => ({
      e,
      score: e.confidence + (e.type === 'personal' ? 0.15 : 0) + (e.free ? -0.1 : 0.05) + (e.disposable ? -0.5 : 0),
    })).sort((a, b) => b.score - a.score);
    if (scored.length) this.fields.email = scored[0].e.email;
  }

  offerPhone(phone, raw, opts = {}) {
    const e164 = normalizePhone(phone);
    if (!e164) return;
    const confidence = opts.confidence ?? 0.65;
    const existing = this.phones.get(e164);
    if (!existing || confidence > existing.confidence) {
      this.phones.set(e164, {
        phone: e164,
        raw: raw || e164,
        source: opts.method || 'unknown',
        confidence,
        locator: opts.locator || null,
      });
    }
    this.addEvidence('phone', e164, { ...opts, confidence });
    const scored = [...this.phones.values()].sort((a, b) => b.confidence - a.confidence);
    if (scored.length) this.fields.phone = scored[0].phone;
  }

  offerSocial(platform, url, kind = 'person', opts = {}) {
    const normalized = normalizeUrl(url);
    if (!normalized) return;
    let host = '';
    try { host = new URL(normalized).hostname; } catch { return; }
    const key = platform || detectSocial(normalized)?.platform;
    if (!key) return;
    const confidence = opts.confidence ?? 0.7;
    const urlObj = new URL(normalized);
    const finalUrl = normalizeSocialUrl(key, urlObj);
    const existing = this.socials[key];
    if (!existing || confidence >= (existing.confidence ?? 0)) {
      this.socials[key] = { url: finalUrl, kind, confidence };
      this.socialKinds[key] = kind;
    }
    if (key === 'linkedin' && kind !== 'company') this.fields.linkedin = finalUrl;
    if (key === 'linkedin' && kind === 'company') {
      this.custom['company_linkedin'] = finalUrl;
    }
    if (key !== 'linkedin') {
      if (kind === 'company') this.custom[`company_${key}`] = finalUrl;
      else this.fields[`social_${key}`] = finalUrl;
    }
    this.addEvidence(key === 'linkedin' ? 'linkedin' : `social_${key}`, finalUrl, { ...opts, confidence });
    void host;
  }

  addSkill(value, opts = {}) {
    const s = sanitizeText(value, 80);
    if (!s) return;
    if (!this.lists.skills.has(s.toLowerCase())) {
      this.lists.skills.set(s.toLowerCase(), s);
      this.addEvidence('skill', s, opts);
    }
  }

  addTechnology(value, opts = {}) {
    const s = sanitizeText(value, 80);
    if (!s) return;
    if (!this.lists.technologies.has(s.toLowerCase())) {
      this.lists.technologies.set(s.toLowerCase(), s);
      this.addEvidence('technology', s, opts);
    }
  }

  addKeyword(value, opts = {}) {
    const s = sanitizeText(value, 80);
    if (!s) return;
    if (!this.lists.keywords.has(s.toLowerCase())) {
      this.lists.keywords.set(s.toLowerCase(), s);
      this.addEvidence('keyword', s, opts);
    }
  }

  addExperience(entry, opts = {}) {
    if (!entry) return;
    const clean = {
      title: sanitizeText(entry.title, 150),
      company: sanitizeText(entry.company, 150),
      duration: sanitizeText(entry.duration || entry.dates || entry.period, 80),
      location: sanitizeText(entry.location, 120),
      description: sanitizeText(entry.description, 500),
    };
    if (!clean.title && !clean.company) return;
    const key = JSON.stringify(clean);
    if (!this.lists.experience.some((e) => JSON.stringify(e) === key)) {
      this.lists.experience.push(clean);
      this.addEvidence('experience', `${clean.title || ''}${clean.title && clean.company ? ' @ ' : ''}${clean.company || ''}`.trim(), opts);
    }
  }

  addEducation(entry, opts = {}) {
    if (!entry) return;
    const clean = {
      school: sanitizeText(entry.school || entry.institution || entry.name, 150),
      degree: sanitizeText(entry.degree, 150),
      field: sanitizeText(entry.field || entry.field_of_study, 150),
      duration: sanitizeText(entry.duration || entry.dates, 80),
    };
    if (!clean.school && !clean.degree) return;
    const key = JSON.stringify(clean);
    if (!this.lists.education.some((e) => JSON.stringify(e) === key)) {
      this.lists.education.push(clean);
      this.addEvidence('education', [clean.degree, clean.school].filter(Boolean).join(', '), opts);
    }
  }

  addCustom(key, value, opts = {}) {
    if (value === null || value === undefined || value === '') return;
    const k = String(key).replace(/[^a-zA-Z0-9_]/g, '_').replace(/^_+|_+$/g, '').slice(0, 60).toLowerCase();
    if (!k) return;
    if (this.custom[k] === undefined) this.custom[k] = value;
    this.addEvidence(`custom.${k}`, Array.isArray(value) || typeof value === 'object' ? `[${Array.isArray(value) ? value.length + ' items' : 'object'}]` : String(value), opts);
  }

  /** Merge a second builder's results into this one (used per page of a crawl). */
  merge(other) {
    // Carry over the original evidence records first (keeps true provenance)
    for (const ev of other.evidence) {
      if (!this.evidence.some((x) => x.field === ev.field && JSON.stringify(x.value) === JSON.stringify(ev.value) && x.method === ev.method && x.locator === ev.locator)) {
        this.evidence.push({ ...ev });
      }
    }
    const keep = { skipEvidence: true };
    for (const [field, value] of Object.entries(other.fields)) {
      const conf = other.candidates[field]?.at(-1)?.confidence ?? 0.5;
      if (field.startsWith('social_')) {
        this.offerSocial(field.slice('social_'.length), value, 'person', { method: 'merge', confidence: conf, ...keep });
      } else if (field === 'email') {
        for (const e of other.emails.values()) this.offerEmail(e.email, { method: e.source || 'merge', confidence: e.confidence, locator: e.locator, ...keep });
      } else if (field === 'phone') {
        for (const p of other.phones.values()) this.offerPhone(p.phone, p.raw, { method: p.source || 'merge', confidence: p.confidence, locator: p.locator, ...keep });
      } else {
        this.offer(field, value, { method: 'merge', confidence: conf, ...keep });
      }
    }
    for (const e of other.emails.values()) this.offerEmail(e.email, { method: e.source || 'merge', confidence: e.confidence, locator: e.locator, ...keep });
    for (const p of other.phones.values()) this.offerPhone(p.phone, p.raw, { method: p.source || 'merge', confidence: p.confidence, locator: p.locator, ...keep });
    for (const [platform, s] of Object.entries(other.socials)) {
      this.offerSocial(platform, s.url, s.kind, { method: 'merge', confidence: s.confidence, ...keep });
    }
    for (const v of other.lists.skills.values()) this.addSkill(v, { method: 'merge', confidence: 0.6 });
    for (const v of other.lists.technologies.values()) this.addTechnology(v, { method: 'merge', confidence: 0.6 });
    for (const v of other.lists.keywords.values()) this.addKeyword(v, { method: 'merge', confidence: 0.6 });
    for (const e of other.lists.experience) this.addExperience(e, { method: 'merge', confidence: 0.7 });
    for (const e of other.lists.education) this.addEducation(e, { method: 'merge', confidence: 0.7 });
    for (const [k, v] of Object.entries(other.custom)) {
      if (this.custom[k] === undefined) this.custom[k] = v;
      else if (Array.isArray(this.custom[k]) && Array.isArray(v)) {
        for (const item of v) if (!this.custom[k].some((x) => JSON.stringify(x) === JSON.stringify(item))) this.custom[k].push(item);
      }
    }
    for (const w of other.warnings) this.warn(w);
    for (const r of other.rawRecords) if (this.rawRecords.length < 500) this.rawRecords.push(r);
  }

  computeCompleteness() {
    let score = 0;
    let total = 0;
    for (const [field, weight] of Object.entries(FIELD_WEIGHTS)) {
      total += weight;
      if (field === 'socials') {
        if (Object.keys(this.socials).length) score += weight;
      } else if (field === 'size' || field === 'revenue') {
        if (this.custom[field] ?? this.fields[field]) score += weight;
      } else if (this.fields[field]) {
        score += weight;
      }
    }
    return Math.round((score / total) * 100);
  }

  build() {
    const name = this.fields.name || null;
    const nameParts = splitName(name);
    const emailInfo = this.fields.email ? this.emails.get(this.fields.email) : null;

    // Remove placeholder socials (e.g. bare https://twitter.com/ handles with no path)
    for (const [plat, soc] of Object.entries(this.socials)) {
      try {
        const u = new URL(soc.url);
        const p = u.pathname.replace(/^\/+|\/+$/g, '');
        if (!p && plat !== 'linkedin') { delete this.socials[plat]; delete this.fields[`social_${plat}`]; }
      } catch { delete this.socials[plat]; }
    }
    const data = {
      source_url: this.meta.sourceUrl,
      platform: this.meta.platform,
      extracted_at: new Date().toISOString(),
      name,
      first_name: nameParts.first,
      last_name: nameParts.last,
      title: this.fields.title || null,
      seniority: this.fields.seniority || null,
      department: this.fields.department || null,
      email: this.fields.email || null,
      email_type: emailInfo?.type || null,
      email_free_provider: emailInfo?.free ?? null,
      emails: [...this.emails.values()].sort((a, b) => b.confidence - a.confidence),
      phone: this.fields.phone || null,
      phones: [...this.phones.values()].sort((a, b) => b.confidence - a.confidence),
      company: this.fields.company || null,
      company_domain: this.fields.company_domain || null,
      website: this.fields.website || (this.fields.company_domain ? `https://${this.fields.company_domain}` : null),
      industry: this.fields.industry || null,
      location: this.fields.location || null,
      description: this.fields.description || null,
      socials: Object.fromEntries(Object.entries(this.socials).map(([k, v]) => [k, v.url])),
      socials_detail: this.socials,
      skills: [...this.lists.skills.values()],
      technologies: [...this.lists.technologies.values()],
      keywords: [...this.lists.keywords.values()],
      experience: this.lists.experience,
      education: this.lists.education,
      record_kinds: [...this.recordKinds],
      custom: this.custom,
      evidence: this.evidence,
      warnings: this.warnings,
      completeness: this.computeCompleteness(),
    };

    // Convenience top-level fields used for CSV columns and list views
    const flatSocial = {};
    for (const [k, v] of Object.entries(this.socials)) flatSocial[k] = v.url;
    return {
      source_url: this.meta.sourceUrl,
      platform: this.meta.platform,
      name,
      title: data.title,
      company: data.company,
      company_domain: data.company_domain,
      email: data.email,
      phone: data.phone,
      linkedin: flatSocial.linkedin || null,
      location: data.location,
      industry: data.industry,
      data,
      evidence: this.evidence,
      warnings: this.warnings,
      completeness: data.completeness,
    };
  }

  isEmpty() {
    return !this.fields.name && !this.fields.email && !this.fields.phone && !this.fields.company
      && !this.fields.title && Object.keys(this.socials).length === 0
      && Object.keys(this.custom).length === 0 && this.evidence.length === 0;
  }
}

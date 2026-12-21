// Shared regexes, normalizers and obfuscation decoders used by all extractors.

export const EMAIL_RE = /[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)+/g;

// Obfuscated forms: "john [at] acme [dot] com", "john(at)acme(dot)com", "john @ acme . com"
export const OBFUSCATED_EMAIL_RE = /(?<![+\w.\-])([A-Za-z0-9._%+-]+)\s*(?:\[\s*at\s*\]|\(\s*at\s*\)|\{\s*at\s*\}|\s+at\s+|\s*@\s*)\s*([A-Za-z0-9-]+(?:\s*(?:\[\s*dot\s*\]|\(\s*dot\s*\)|\{\s*dot\s*\}|\s+dot\s+|\s*\.\s*)\s*[A-Za-z0-9-]+)+)/gi;

const DISPOSABLE_EMAIL_DOMAINS = new Set([
  'mailinator.com', 'guerrillamail.com', 'tempmail.com', '10minutemail.com', 'yopmail.com',
  'throwawaymail.com', 'sharklasers.com', 'trashmail.com', 'getnada.com', 'dispostable.com',
]);

const ROLE_EMAIL_PREFIXES = new Set([
  'info', 'sales', 'support', 'admin', 'contact', 'hello', 'office', 'team', 'hr', 'careers',
  'jobs', 'marketing', 'billing', 'accounts', 'enquiries', 'inquiries', 'press', 'media', 'help',
  'service', 'services', 'customerservice', 'noreply', 'no-reply', 'webmaster', 'postmaster',
]);

const FREE_EMAIL_DOMAINS = new Set([
  'gmail.com', 'yahoo.com', 'yahoo.co.in', 'hotmail.com', 'outlook.com', 'live.com', 'aol.com',
  'icloud.com', 'me.com', 'protonmail.com', 'proton.me', 'gmx.com', 'mail.com', 'zoho.com',
  'rediffmail.com', 'yandex.com', 'ymail.com',
]);

export function decodeObfuscatedEmails(text) {
  const found = [];
  let m;
  OBFUSCATED_EMAIL_RE.lastIndex = 0;
  while ((m = OBFUSCATED_EMAIL_RE.exec(text)) !== null) {
    const local = m[1];
    const before = m.index > 0 ? text[m.index - 1] : '';
    if (before && /[+\w.\-@]/.test(before)) continue;
    const domain = m[2]
      .replace(/\[\s*dot\s*\]/gi, '.')
      .replace(/\(\s*dot\s*\)/gi, '.')
      .replace(/\{\s*dot\s*\}/gi, '.')
      .replace(/\s+dot\s+/gi, '.')
      .replace(/\s*\.\s*/g, '.');
    const candidate = `${local}@${domain}`.toLowerCase();
    if (/^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/.test(candidate)) {
      found.push({ email: candidate, raw: m[0], index: m.index });
    }
  }
  return found;
}

export function cleanEmail(raw) {
  let e = String(raw || '').trim().toLowerCase();
  e = e.replace(/^mailto:/, '').replace(/[),.;:'"<>\]]+$/g, '').replace(/^[("'<\[]+/g, '');
  if (e.length > 320) return null;
  if (!/^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/.test(e)) return null;
  // Reject asset/file "emails" that are actually filenames or versioned assets
  if (/\.(png|jpe?g|gif|svg|webp|css|js|map|woff2?|ttf|ico|pdf|mp4)$/i.test(e)) return null;
  if (e.includes('@example.com') || e.includes('@domain.com') || e.includes('@email.com') || e.includes('@yourdomain')) return null;
  if (e.length > 254) return null;
  return e;
}

export function classifyEmail(email) {
  const [local, domain] = email.split('@');
  return {
    type: ROLE_EMAIL_PREFIXES.has(local) ? 'role' : 'personal',
    free: FREE_EMAIL_DOMAINS.has(domain),
    disposable: DISPOSABLE_EMAIL_DOMAINS.has(domain),
    domain: domain || null,
  };
}

export function extractEmailsFromText(text) {
  const out = new Map();
  let m;
  // Reset both the modern /g regex and the legacy RegExp.lastIndex on the shared source
  EMAIL_RE.lastIndex = 0;
  const s = String(text || '');
  while ((m = EMAIL_RE.exec(s)) !== null) {
    const email = cleanEmail(m[0]);
    if (email && !out.has(email)) out.set(email, { email, raw: m[0], index: m.index, source: 'text' });
  }
  for (const o of decodeObfuscatedEmails(s)) {
    if (!out.has(o.email)) out.set(o.email, { ...o, source: 'obfuscated' });
  }
  return [...out.values()];
}

export function normalizePhone(raw, defaultCountry = '+1') {
  if (raw === null || raw === undefined) return null;
  let s = String(raw).trim();
  if (!s) return null;
  // Remove extensions like "ext 123", "x123"
  s = s.replace(/\s*(?:ext\.?|extension|x)\s*\d+\s*$/i, '');
  const hasPlus = s.startsWith('+');
  let digits = s.replace(/\D/g, '');
  if (digits.length < 7 || digits.length > 15) return null;
  // Reject date-like or numeric-id strings
  if (/^(19|20)\d{6,}$/.test(digits)) return null;
  if (digits.length === 10 && !hasPlus) {
    if (/^[6-9]\d{9}$/.test(digits)) return '+91' + digits; // India mobile (common in target domain)
    return defaultCountry + digits;
  }
  if (digits.length === 11 && digits.startsWith('1')) return '+' + digits;
  if (digits.length === 12 && digits.startsWith('91') && /^[6-9]/.test(digits.slice(2))) return '+' + digits;
  if (hasPlus) return '+' + digits;
  return '+' + digits;
}

export function looksLikePhone(raw) {
  const s = String(raw || '').trim();
  if (!s) return false;
  const digits = s.replace(/\D/g, '');
  if (digits.length < 7 || digits.length > 15) return false;
  // Must contain at least one separator or start with + or ( to avoid long numeric ids
  if (!/[+\-().\s]/.test(s) && digits.length > 10) return false;
  if (/^\d+(\.\d+)?$/.test(s.replace(/,/g, '')) && digits.length > 10) return false; // plain numbers / money
  return true;
}

export const PHONE_LABEL_RE = /(?:phone|telephone|tel\.?|mobile|mob\.?|cell|whatsapp|contact\s*(?:no\.?|number)|call\s*(?:us|me)?\s*(?:at|on)?)\s*[:#-]?\s*((?:\+?\d[\d\s().-]{6,18}\d))/gi;

export function extractPhonesFromText(text) {
  const out = new Map();
  const s = String(text || '');
  let m;
  PHONE_LABEL_RE.lastIndex = 0;
  while ((m = PHONE_LABEL_RE.exec(s)) !== null) {
    const phone = normalizePhone(m[1]);
    if (phone && !out.has(phone)) out.set(phone, { phone, raw: m[0], index: m.index, labeled: true });
  }
  // Fallback: international-format numbers anywhere
  const intlRe = /(?:\+|00)(\d[\d\s().-]{8,17}\d)/g;
  while ((m = intlRe.exec(s)) !== null) {
    const phone = normalizePhone(m[0]);
    if (phone && !out.has(phone)) out.set(phone, { phone, raw: m[0], index: m.index, labeled: false });
  }
  return [...out.values()];
}

export const SOCIAL_HOSTS = {
  linkedin: ['linkedin.com'],
  twitter: ['twitter.com', 'x.com'],
  facebook: ['facebook.com', 'fb.com'],
  instagram: ['instagram.com'],
  github: ['github.com'],
  youtube: ['youtube.com', 'youtu.be'],
  tiktok: ['tiktok.com'],
  pinterest: ['pinterest.com'],
  medium: ['medium.com'],
  crunchbase: ['crunchbase.com'],
  angellist: ['angel.co', 'wellfound.com'],
  behance: ['behance.net'],
  dribbble: ['dribbble.com'],
  telegram: ['t.me', 'telegram.me'],
  whatsapp: ['wa.me', 'api.whatsapp.com'],
  calendly: ['calendly.com'],
  zoominfo: ['zoominfo.com'],
  glassdoor: ['glassdoor.com'],
};

export function detectSocial(url) {
  let u;
  try { u = new URL(url); } catch { return null; }
  const host = u.hostname.toLowerCase().replace(/^www\./, '').replace(/^(?:[a-z]{2,3}\.)?(?:m|mobile)\./, '');
  const cleanHost = u.hostname.toLowerCase().replace(/^www\./, '');
  for (const [platform, hosts] of Object.entries(SOCIAL_HOSTS)) {
    if (hosts.some((h) => cleanHost === h || cleanHost.endsWith('.' + h))) {
      const isCompany = /\/(company|school|showcase|c|organizations?)\//i.test(u.pathname);
      return { platform, url: normalizeSocialUrl(platform, u), kind: isCompany ? 'company' : 'person' };
    }
  }
  return null;
}

export function normalizeSocialUrl(platform, u) {
  const clone = new URL(u.href);
  clone.hash = '';
  // Drop tracking query parameters
  for (const key of [...clone.searchParams.keys()]) {
    if (/^(utm_|trk|original_referer|ref|context)/i.test(key)) clone.searchParams.delete(key);
  }
  if (platform === 'twitter') {
    const path = clone.pathname.replace(/^\/+|\/+$/g, '');
    if (path && !/^(home|search|intent|share|i\/)/i.test(path)) {
      return `https://x.com/${path.split('/')[0]}`;
    }
  }
  if (platform === 'linkedin') {
    const m = clone.pathname.match(/\/(in|company|school|showcase)\/([^/]+)/i);
    if (m) return `https://www.linkedin.com/${m[1].toLowerCase()}/${m[2]}`;
  }
  if (platform === 'github' || platform === 'instagram' || platform === 'facebook' || platform === 'tiktok' || platform === 'medium') {
    const seg = clone.pathname.replace(/^\/+|\/+$/g, '').split('/')[0];
    if (seg && !['p', 'reel', 'reels', 'explore', 'share', 'pages', 'groups', 'watch', 'shorts'].includes(seg.toLowerCase())) {
      if (platform === 'github') return `https://github.com/${seg}`;
      if (platform === 'instagram') return `https://www.instagram.com/${seg}`;
      if (platform === 'tiktok') return `https://www.tiktok.com/@${seg.replace(/^@/, '')}`;
      if (platform === 'medium') return `https://medium.com/${seg}`;
    }
  }
  return clone.href;
}

export function extractSocialsFromText(text) {
  const out = [];
  const re = /((?:https?:\/\/)?(?:www\.)?(?:linkedin\.com|twitter\.com|x\.com|facebook\.com|instagram\.com|github\.com|youtube\.com|tiktok\.com|pinterest\.com|medium\.com|crunchbase\.com|angel\.co|wellfound\.com|behance\.net|dribbble\.com|t\.me|wa\.me|calendly\.com|zoominfo\.com|glassdoor\.com)\/[^\s"'<>()\]]+)/gi;
  let m;
  const s = String(text || '');
  while ((m = re.exec(s)) !== null) {
    let url = m[1].replace(/[.,;:'")\]]+$/g, '');
    if (!/^https?:\/\//i.test(url)) url = 'https://' + url;
    const soc = detectSocial(url);
    if (soc) out.push({ ...soc, raw: m[0], index: m.index });
  }
  return out;
}

export function titleCaseName(raw) {
  const s = String(raw || '').trim().replace(/\s+/g, ' ');
  if (!s) return null;
  const hasLower = /[a-z]/.test(s);
  const hasUpper = /[A-Z]/.test(s);
  if (!hasLower || !hasUpper) {
    // all-lower or all-upper: title-case each word, preserving hyphen/apostrophe parts
    return s.toLowerCase().replace(/(^|[\s'-])(\p{L})/gu, (_, p, c) => p + c.toUpperCase());
  }
  return s;
}

export function splitName(fullName) {
  const s = titleCaseName(fullName);
  if (!s) return { first: null, last: null };
  const parts = s.split(' ');
  if (parts.length === 1) return { first: parts[0], last: null };
  return { first: parts[0], last: parts.slice(1).join(' ') };
}

export function normalizeDomain(input) {
  if (!input) return null;
  let s = String(input).trim().toLowerCase();
  if (!s) return null;
  s = s.replace(/^mailto:/, '').replace(/^https?:\/\//, '').replace(/^www\./, '');
  s = s.split('/')[0].split('?')[0].split('#')[0].split(':')[0];
  if (!/^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/.test(s)) return null;
  return s;
}

export function normalizeUrl(input, base) {
  if (!input) return null;
  let s = String(input).trim();
  if (!s || s.startsWith('data:') || s.startsWith('javascript:') || s.startsWith('mailto:') || s.startsWith('tel:')) return null;
  try {
    const u = base ? new URL(s, base) : new URL(s);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    return u.href;
  } catch {
    return null;
  }
}

export function firstNonEmpty(...values) {
  for (const v of values) {
    if (v === null || v === undefined) continue;
    if (typeof v === 'string' && !v.trim()) continue;
    if (Array.isArray(v) && v.length === 0) continue;
    return v;
  }
  return null;
}

/** Parse a money-ish string like "$1,234.50", "USD 2.5M", "₹ 45,00,000". */
export function parseMoney(raw) {
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw;
  const s = String(raw ?? '').trim();
  if (!s) return null;
  const m = s.match(/(?:[$€£₹¥]|USD|EUR|GBP|INR|JPY|AED|AUD|CAD)?\s*([\d,]+(?:\.\d+)?)\s*([kmb])?/i);
  if (!m) return null;
  let n = Number.parseFloat(m[1].replace(/,/g, ''));
  if (!Number.isFinite(n)) return null;
  const mult = { k: 1e3, m: 1e6, b: 1e9 }[(m[2] || '').toLowerCase()];
  if (mult) n *= mult;
  return n;
}

export function normalizeIndustry(raw) {
  return raw ? String(raw).trim().replace(/\s+/g, ' ').slice(0, 120) : null;
}

export function sanitizeText(raw, max = 1000) {
  if (raw === null || raw === undefined) return null;
  const s = String(raw).replace(/\u00a0/g, ' ').replace(/[ \t]+/g, ' ').replace(/\s*\n\s*/g, ' ').trim();
  return s ? s.slice(0, max) : null;
}

// Local account + session handling. No external identity provider, no billing.

import { getDb, nowIso, audit } from './db.mjs';
import {
  hashPassword, verifyPassword, newSessionToken, hashToken, parseCookies,
  throttleKey, isThrottled, recordFailure, clearFailures,
} from './security.mjs';
import { HttpError, redirect } from './http.mjs';
import { config } from '../config.mjs';

const SESSION_COOKIE = 'lf_session';
const SESSION_DAYS = 30;

/** True when the request arrived over HTTPS (directly or via the preview proxy). */
export function isSecureRequest(req) {
  const proto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
  if (proto === 'https') return true;
  if (String(req.headers['x-forwarded-ssl'] || '').toLowerCase() === 'on') return true;
  if (req.socket?.encrypted) return true;
  // The hosted preview proxy terminates TLS and serves on *.e2b.app; the
  // browser-facing origin is HTTPS even if no proto header is forwarded.
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim().toLowerCase();
  if (host.endsWith('.e2b.app')) return true;
  return false;
}

/** True when the request comes from an embedded context (iframe) or another origin. */
export function isEmbedded(req) {
  const dest = String(req.headers['sec-fetch-dest'] || '').toLowerCase();
  if (['iframe', 'frame', 'embed', 'object'].includes(dest)) return true;
  const site = String(req.headers['sec-fetch-site'] || '').toLowerCase();
  if (site === 'cross-site' || site === 'same-site') return true;
  if (String(req.headers['x-lf-embedded'] || '') === '1') return true;
  const referer = String(req.headers.referer || '');
  if (referer) {
    try {
      const refHost = new URL(referer).host;
      const host = String(req.headers.host || '');
      if (host && refHost !== host) return true;
    } catch { /* ignore malformed referer */ }
  }
  return false;
}

function cookieAttributes(req, maxAge) {
  const secure = isSecureRequest(req);
  // On HTTPS use SameSite=None + Partitioned (CHIPS) so the session survives
  // inside a cross-site preview iframe even when third-party cookies are blocked.
  // On plain HTTP (local dev) SameSite=None would be rejected, so use Lax.
  const parts = [`Path=/`, 'HttpOnly', `Max-Age=${maxAge}`];
  if (secure) {
    parts.push('SameSite=None', 'Secure', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  return parts.join('; ');
}

export function setSessionCookie(res, token, req) {
  res.setHeader('set-cookie', `${SESSION_COOKIE}=${encodeURIComponent(token)}; ${cookieAttributes(req, SESSION_DAYS * 24 * 3600)}`);
}

export function clearSessionCookie(res, req = { headers: {} }) {
  res.setHeader('set-cookie', `${SESSION_COOKIE}=; ${cookieAttributes(req, 0)}`);
}

export function getSessionToken(req) {
  const cookies = parseCookies(req.headers.cookie);
  return cookies[SESSION_COOKIE] || null;
}

/**
 * Extract a session token from any supported transport:
 *   cookie (normal browsing) → Authorization: Bearer → x-lf-token header
 *   → ?st= query parameter → st form field.
 * The URL/header transports make the app work inside cross-origin preview
 * iframes where browsers refuse to send third-party cookies.
 */
export function extractToken(req, opts = {}) {
  const cookieToken = getSessionToken(req);
  if (cookieToken) return { token: cookieToken, source: 'cookie' };
  const auth = String(req.headers.authorization || '');
  if (/^Bearer\s+/i.test(auth)) return { token: auth.replace(/^Bearer\s+/i, '').trim(), source: 'bearer' };
  const hdr = req.headers['x-lf-token'];
  if (hdr) return { token: String(hdr).trim(), source: 'header' };
  let query = opts.query;
  if (!query && req.url) {
    try { query = new URL(req.url, 'http://local.invalid').searchParams; } catch { /* ignore */ }
  }
  const st = typeof query?.get === 'function' ? query.get('st') : query?.st;
  if (st) return { token: String(st).trim(), source: 'query' };
  if (opts.form && opts.form.st) return { token: String(opts.form.st).trim(), source: 'form' };
  return { token: null, source: null };
}

export function createSession(userId, req) {
  const token = newSessionToken();
  const db = getDb();
  const expires = new Date(Date.now() + SESSION_DAYS * 86400 * 1000).toISOString();
  db.prepare('INSERT INTO sessions (token_hash, user_id, created_at, expires_at, user_agent) VALUES (?, ?, ?, ?, ?)')
    .run(hashToken(token), userId, nowIso(), expires, String(req.headers['user-agent'] || '').slice(0, 200));
  return { token, expires };
}

export function destroySession(req, opts = {}) {
  const { token } = extractToken(req, opts);
  if (!token) return;
  getDb().prepare('DELETE FROM sessions WHERE token_hash = ?').run(hashToken(token));
}

/** Resolve the signed-in user + the token/source that authenticated them. */
export function resolveAuth(req, opts = {}) {
  const { token, source } = extractToken(req, opts);
  if (!token) return { user: null, token: null, source: null };
  const db = getDb();
  const row = db.prepare(`
    SELECT u.id, u.name, u.company, u.email, u.phone, u.role, u.created_at, s.expires_at
    FROM sessions s JOIN users u ON u.id = s.user_id
    WHERE s.token_hash = ?
  `).get(hashToken(token));
  if (!row) return { user: null, token: null, source: null };
  if (row.expires_at < nowIso()) {
    db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(hashToken(token));
    return { user: null, token: null, source: null };
  }
  return {
    user: { id: row.id, name: row.name, company: row.company, email: row.email, phone: row.phone, role: row.role, created_at: row.created_at },
    token,
    source,
  };
}

/** Resolve the signed-in user from cookie / bearer / header / query / form, or null. */
export function currentUser(req, opts = {}) {
  return resolveAuth(req, opts).user;
}

export function requireUser(req, opts = {}) {
  const user = currentUser(req, opts);
  if (!user) throw new HttpError(401, 'Authentication required', 'unauthenticated');
  return user;
}

export function wantsHtml(req) {
  const accept = String(req.headers.accept || '');
  const ct = String(req.headers['content-type'] || '');
  const jsonPreferred = accept.includes('application/json') && !accept.includes('text/html');
  if (ct.includes('application/x-www-form-urlencoded') || ct.includes('multipart/form-data')) {
    // Browser form posts default to Accept: text/html,...; API clients send JSON in Accept.
    return !jsonPreferred;
  }
  if (ct.includes('application/json')) return false;
  return accept.includes('text/html');
}

export function requirePageUser(req, res, opts = {}) {
  const auth = resolveAuth(req, opts);
  const user = auth.user;
  res.locals = res.locals || {};
  res.locals.auth = auth;
  if (!user) {
    redirect(res, `/login?next=${encodeURIComponent(req.url || '/dashboard')}`);
    return null;
  }
  return user;
}

/** Append ?st=<token> to an internal path (used for cookie-free sessions). */
export function withSessionParam(path, token) {
  if (!token) return path;
  const enc = encodeURIComponent(token);
  return `${path}${path.includes('?') ? '&' : '?'}st=${enc}`;
}

/**
 * Append ?st=<token> to a same-origin path only when it does not already carry
 * one. Used when a cookie-less session is bounced through a redirect after a
 * form POST (e.g. "Create list" → 303 /exim/lists/4): without it the next
 * request has no cookie and no token, so the user lands back on /login.
 */
export function withSessionParamIfMissing(path, token) {
  const p = String(path || '');
  if (!token || !p.startsWith('/') || p.startsWith('//')) return p;
  if (/[?&]st=/.test(p)) return p;
  return withSessionParam(p, token);
}

/**
 * Rewrite server-rendered HTML so that a cookie-less session keeps working:
 *  - exposes the token via <meta name="lf-session"> (read by public/app.js)
 *  - appends ?st=<token> to internal links and form actions
 *  - injects a hidden `st` field into every form
 * When cookies are accepted by the browser the token is never read from the
 * query string again (cookie auth takes precedence), so normal browsing leaves
 * clean URLs.
 */
export function withSessionParamInHtml(html, token) {
  if (!token) return html;
  const safeToken = String(token).replace(/[^A-Za-z0-9_-]/g, '');
  if (!safeToken) return html;
  const metaTag = `<meta name="lf-session" content="${safeToken}">`;

  let out = html.includes('name="lf-session"') ? html : html.replace('</head>', `  ${metaTag}\n</head>`);

  const addParam = (path) => {
    if (!path.startsWith('/') || path.startsWith('//')) return path;
    if (/^\/(styles\.css|app\.js|favicon)/.test(path)) return path;
    try {
      // Hrefs are rendered HTML-escaped, so query separators arrive as `&amp;`.
      // Decode them before parsing or every later parameter is swallowed into
      // the previous value (`?sort=name&amp;dir=desc` → sort="name&amp;dir=desc").
      const decoded = path.replace(/&amp;/g, '&');
      const u = new URL(decoded, 'http://local.invalid');
      if (u.searchParams.get('st') === safeToken) return path;
      u.searchParams.set('st', safeToken);
      return `${u.pathname}?${u.searchParams.toString().replace(/&/g, '&amp;')}`;
    } catch {
      return path;
    }
  };

  out = out.replace(/(href|action)="(\/[^"#]*)"/g, (m, attr, path) => {
    if (path.startsWith('//')) return m;
    return `${attr}="${addParam(path)}"`;
  });

  out = out.replace(/<form([^>]*)>/gi, (m, attrs) => {
    if (/name="st"/.test(m)) return m;
    return `<form${attrs}><input type="hidden" name="st" value="${safeToken}">`;
  });

  return out;
}

export async function registerUser({ name, company, email, phone, password, confirm }) {
  const cleanName = String(name || '').trim();
  const cleanEmail = String(email || '').trim().toLowerCase();
  const cleanCompany = String(company || '').trim();
  const cleanPhone = String(phone || '').trim();

  if (!cleanName || cleanName.length > 120) return { error: 'Full name is required.' };
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(cleanEmail)) return { error: 'A valid email address is required.' };
  if (!password || String(password).length < 8) return { error: 'Password must be at least 8 characters.' };
  if (confirm !== undefined && password !== confirm) return { error: 'Passwords do not match.' };
  if (!config.registrationOpen) return { error: 'Registration is closed on this instance.' };

  const db = getDb();
  const exists = db.prepare('SELECT id FROM users WHERE email = ?').get(cleanEmail);
  if (exists) return { error: 'An account with this email already exists. Try signing in.' };

  const hash = await hashPassword(String(password));
  const info = db.prepare('INSERT INTO users (name, company, email, phone, password_hash, role, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(cleanName, cleanCompany || null, cleanEmail, cleanPhone || null, hash, 'user', nowIso());
  const userId = Number(info.lastInsertRowid);
  audit(userId, 'register', { email: cleanEmail });
  return { user: { id: userId, name: cleanName, company: cleanCompany || null, email: cleanEmail, phone: cleanPhone || null } };
}

export async function loginUser({ email, password }) {
  const cleanEmail = String(email || '').trim().toLowerCase();
  const db = getDb();
  const row = db.prepare('SELECT * FROM users WHERE email = ?').get(cleanEmail);
  // Constant-ish response whether or not the user exists
  const ok = row ? await verifyPassword(String(password || ''), row.password_hash) : false;
  if (!ok) return { error: 'Invalid email or password.' };
  audit(row.id, 'login', { email: cleanEmail });
  return { user: { id: row.id, name: row.name, email: row.email, company: row.company, phone: row.phone, role: row.role } };
}

export { throttleKey, isThrottled, recordFailure, clearFailures };

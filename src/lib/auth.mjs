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

export function setSessionCookie(res, token, req) {
  const secure = (req.headers['x-forwarded-proto'] || '').includes('https');
  const parts = [
    `${SESSION_COOKIE}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${SESSION_DAYS * 24 * 3600}`,
  ];
  if (secure) parts.push('Secure');
  res.setHeader('set-cookie', parts.join('; '));
}

export function clearSessionCookie(res) {
  res.setHeader('set-cookie', `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`);
}

export function getSessionToken(req) {
  const cookies = parseCookies(req.headers.cookie);
  return cookies[SESSION_COOKIE] || null;
}

export function createSession(userId, req) {
  const token = newSessionToken();
  const db = getDb();
  const expires = new Date(Date.now() + SESSION_DAYS * 86400 * 1000).toISOString();
  db.prepare('INSERT INTO sessions (token_hash, user_id, created_at, expires_at, user_agent) VALUES (?, ?, ?, ?, ?)')
    .run(hashToken(token), userId, nowIso(), expires, String(req.headers['user-agent'] || '').slice(0, 200));
  return { token, expires };
}

export function destroySession(req) {
  const token = getSessionToken(req);
  if (!token) return;
  getDb().prepare('DELETE FROM sessions WHERE token_hash = ?').run(hashToken(token));
}

/** Resolve the signed-in user from the session cookie, or null. */
export function currentUser(req) {
  const token = getSessionToken(req);
  if (!token) return null;
  const db = getDb();
  const row = db.prepare(`
    SELECT u.id, u.name, u.company, u.email, u.phone, u.role, u.created_at, s.expires_at
    FROM sessions s JOIN users u ON u.id = s.user_id
    WHERE s.token_hash = ?
  `).get(hashToken(token));
  if (!row) return null;
  if (row.expires_at < nowIso()) {
    db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(hashToken(token));
    return null;
  }
  return { id: row.id, name: row.name, company: row.company, email: row.email, phone: row.phone, role: row.role, created_at: row.created_at };
}

export function requireUser(req) {
  const user = currentUser(req);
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

export function requirePageUser(req, res) {
  const user = currentUser(req);
  if (!user) {
    redirect(res, `/login?next=${encodeURIComponent(req.url || '/dashboard')}`);
    return null;
  }
  return user;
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

// Trade Hub persistence: saved source pins and saved trade-data lookups.
// Additive module — reads/writes only the trade_* tables in the same SQLite
// database as LeadForge. No payments, no external services.

import { getDb, nowIso } from '../db.mjs';
import { catalogEntry } from './catalog.mjs';

function safeParse(raw, fallback) {
  if (!raw) return fallback;
  try { return JSON.parse(raw); } catch { return fallback; }
}

/** Pin a catalog source for quick access. Idempotent per (user, entry). */
export function saveSource(userId, entryId, note = '') {
  const entry = catalogEntry(entryId);
  if (!entry) return { error: 'Unknown source.' };
  const db = getDb();
  const now = nowIso();
  const existing = db.prepare('SELECT id FROM trade_saved WHERE user_id = ? AND entry_id = ?').get(userId, entryId);
  if (existing) {
    db.prepare('UPDATE trade_saved SET note = COALESCE(NULLIF(?, \'\'), note) WHERE id = ?').run(String(note || '').slice(0, 500), existing.id);
    return { ok: true, id: existing.id, already: true };
  }
  const info = db.prepare('INSERT INTO trade_saved (user_id, entry_id, note, created_at) VALUES (?, ?, ?, ?)')
    .run(userId, entryId, String(note || '').slice(0, 500) || null, now);
  return { ok: true, id: Number(info.lastInsertRowid), already: false };
}

export function unsaveSource(userId, entryId) {
  const db = getDb();
  return db.prepare('DELETE FROM trade_saved WHERE user_id = ? AND entry_id = ?').run(userId, entryId).changes > 0;
}

/** Saved catalog entries, joined with the live catalog record. */
export function listSavedSources(userId) {
  const db = getDb();
  const rows = db.prepare('SELECT * FROM trade_saved WHERE user_id = ? ORDER BY created_at DESC, id DESC').all(userId);
  return rows.map((r) => ({ ...r, entry: catalogEntry(r.entry_id) })).filter((r) => r.entry);
}

export function savedEntryIds(userId) {
  const db = getDb();
  return new Set(db.prepare('SELECT entry_id FROM trade_saved WHERE user_id = ?').all(userId).map((r) => r.entry_id));
}

/** Persist a trade-data lookup result (small, bounded to the last N rows). */
export function saveLookup(userId, { title, params = {}, rows = [] }) {
  const db = getDb();
  const capped = rows.slice(0, 500);
  const info = db.prepare('INSERT INTO trade_lookups (user_id, title, params_json, rows_json, row_count, created_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run(userId, String(title || 'Trade lookup').slice(0, 200), JSON.stringify(params || {}), JSON.stringify(capped), capped.length, nowIso());
  return { id: Number(info.lastInsertRowid), row_count: capped.length };
}

export function listLookups(userId) {
  const db = getDb();
  return db.prepare('SELECT id, title, params_json, row_count, created_at FROM trade_lookups WHERE user_id = ? ORDER BY id DESC LIMIT 200')
    .all(userId).map((r) => ({ ...r, params: safeParse(r.params_json, {}) }));
}

export function getLookup(userId, id) {
  const db = getDb();
  const row = db.prepare('SELECT * FROM trade_lookups WHERE id = ? AND user_id = ?').get(Number(id), userId);
  if (!row) return null;
  return { ...row, params: safeParse(row.params_json, {}), rows: safeParse(row.rows_json, []) };
}

export function deleteLookup(userId, id) {
  const db = getDb();
  return db.prepare('DELETE FROM trade_lookups WHERE id = ? AND user_id = ?').run(Number(id), userId).changes > 0;
}

import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config.mjs';

let db;
let dbPath;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  company TEXT,
  email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  phone TEXT,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'user',
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  user_agent TEXT
);
CREATE TABLE IF NOT EXISTS jobs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  total INTEGER NOT NULL DEFAULT 0,
  completed INTEGER NOT NULL DEFAULT 0,
  failed INTEGER NOT NULL DEFAULT 0,
  error TEXT,
  created_at TEXT NOT NULL,
  started_at TEXT,
  finished_at TEXT
);
CREATE TABLE IF NOT EXISTS job_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  job_id INTEGER NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  line_no INTEGER NOT NULL,
  input TEXT NOT NULL,
  kind TEXT,
  status TEXT NOT NULL DEFAULT 'pending',
  error TEXT,
  started_at TEXT,
  finished_at TEXT,
  result_lead_id INTEGER
);
CREATE TABLE IF NOT EXISTS leads (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  job_id INTEGER REFERENCES jobs(id) ON DELETE SET NULL,
  source_url TEXT,
  platform TEXT NOT NULL,
  name TEXT,
  title TEXT,
  company TEXT,
  company_domain TEXT,
  email TEXT,
  phone TEXT,
  linkedin TEXT,
  location TEXT,
  industry TEXT,
  data TEXT NOT NULL,
  evidence TEXT NOT NULL,
  warnings TEXT,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS job_dropped (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  job_id INTEGER NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  job_item_id INTEGER,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  source_url TEXT,
  platform TEXT,
  name TEXT,
  title TEXT,
  company TEXT,
  company_domain TEXT,
  email TEXT,
  phone TEXT,
  location TEXT,
  industry TEXT,
  custom TEXT,
  drop_reason TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_job_dropped_job ON job_dropped(job_id);
CREATE TABLE IF NOT EXISTS audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER,
  action TEXT NOT NULL,
  detail TEXT,
  created_at TEXT NOT NULL
);
-- ---------------------------------------------------------------------------
-- EXIM Buyer Intelligence + CRM add-on tables (additive; existing tables above
-- are untouched). One app, one database: the same SQLite file as LeadForge.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS exim_leads (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  company TEXT,
  contact_name TEXT,
  title TEXT,
  email TEXT,
  phone TEXT,
  website TEXT,
  company_domain TEXT,
  location TEXT,
  country TEXT,
  region TEXT,
  industry TEXT,
  products TEXT,
  linkedin TEXT,
  socials TEXT,
  company_type TEXT,
  role_id TEXT,
  status TEXT NOT NULL DEFAULT 'new',
  tier TEXT,
  score INTEGER NOT NULL DEFAULT 0,
  score_reasons TEXT,
  flags TEXT,
  source TEXT,
  source_url TEXT,
  run_id INTEGER,
  repeat_buyer INTEGER NOT NULL DEFAULT 0,
  first_seen_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL,
  last_activity_at TEXT,
  notes TEXT,
  trade_json TEXT,
  data_json TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_exim_leads_user ON exim_leads(user_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_exim_leads_domain ON exim_leads(user_id, company_domain);
-- Lead tools: saved lists + list membership (additive; see exim/tools.mjs)
CREATE TABLE IF NOT EXISTS exim_lists (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  description TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_exim_lists_user ON exim_lists(user_id, updated_at DESC);
CREATE TABLE IF NOT EXISTS exim_list_members (
  list_id INTEGER NOT NULL REFERENCES exim_lists(id) ON DELETE CASCADE,
  lead_id INTEGER NOT NULL REFERENCES exim_leads(id) ON DELETE CASCADE,
  added_at TEXT NOT NULL,
  PRIMARY KEY (list_id, lead_id)
);
CREATE INDEX IF NOT EXISTS idx_exim_list_members_lead ON exim_list_members(lead_id);
CREATE TABLE IF NOT EXISTS exim_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  mode TEXT NOT NULL DEFAULT 'discover',
  status TEXT NOT NULL DEFAULT 'running',
  target INTEGER NOT NULL DEFAULT 500,
  month TEXT,
  sources_json TEXT,
  params_json TEXT,
  found INTEGER NOT NULL DEFAULT 0,
  admitted INTEGER NOT NULL DEFAULT 0,
  rejected INTEGER NOT NULL DEFAULT 0,
  shortfall INTEGER NOT NULL DEFAULT 0,
  carried_forward INTEGER NOT NULL DEFAULT 0,
  summary_json TEXT,
  error TEXT,
  started_at TEXT NOT NULL,
  finished_at TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_exim_runs_user ON exim_runs(user_id, id DESC);
CREATE TABLE IF NOT EXISTS exim_run_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  run_id INTEGER NOT NULL REFERENCES exim_runs(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  source_kind TEXT,
  source_value TEXT,
  status TEXT NOT NULL DEFAULT 'pending',
  candidates INTEGER NOT NULL DEFAULT 0,
  admitted INTEGER NOT NULL DEFAULT 0,
  rejected INTEGER NOT NULL DEFAULT 0,
  notes TEXT,
  error TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_exim_run_items_run ON exim_run_items(run_id);
CREATE TABLE IF NOT EXISTS exim_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  lead_id INTEGER REFERENCES exim_leads(id) ON DELETE CASCADE,
  type TEXT NOT NULL,
  channel TEXT,
  body TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_exim_events_lead ON exim_events(lead_id, id DESC);
CREATE TABLE IF NOT EXISTS exim_seeds (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  run_id INTEGER,
  company TEXT NOT NULL,
  contact_name TEXT,
  country TEXT,
  location TEXT,
  product TEXT,
  hs_code TEXT,
  website TEXT,
  email TEXT,
  phone TEXT,
  trade_json TEXT,
  status TEXT NOT NULL DEFAULT 'pending',
  attempts INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_exim_seeds_user ON exim_seeds(user_id, status);
CREATE TABLE IF NOT EXISTS exim_carryover (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  month TEXT NOT NULL,
  segment TEXT NOT NULL,
  target INTEGER NOT NULL DEFAULT 0,
  admitted INTEGER NOT NULL DEFAULT 0,
  shortfall INTEGER NOT NULL DEFAULT 0,
  resolved INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(user_id, month, segment)
);
-- ---------------------------------------------------------------------------
-- Trade Hub add-on tables (additive; see lib/trade/*). Pins to catalog entries
-- and saved trade-data lookups. Existing tables are untouched.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS trade_saved (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  entry_id TEXT NOT NULL,
  note TEXT,
  created_at TEXT NOT NULL,
  UNIQUE(user_id, entry_id)
);
CREATE INDEX IF NOT EXISTS idx_trade_saved_user ON trade_saved(user_id, created_at DESC);
CREATE TABLE IF NOT EXISTS trade_lookups (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  params_json TEXT,
  rows_json TEXT NOT NULL,
  row_count INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_trade_lookups_user ON trade_lookups(user_id, created_at DESC);
-- ---------------------------------------------------------------------------
-- Custom API connectors (additive; see lib/connectors.mjs). A user registers
-- their own third-party lead-data API (Apollo, Hunter, Aplify, any HTTP JSON
-- endpoint) with their own credentials, then runs it to pull leads into the
-- existing leads table (platform = "connector:<slug>"). Credentials are
-- stored encrypted (api_key_enc) and never returned by any route or view.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS connectors (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  slug TEXT NOT NULL,
  base_url TEXT NOT NULL,
  method TEXT NOT NULL DEFAULT 'GET',
  path TEXT NOT NULL DEFAULT '',
  auth_mode TEXT NOT NULL DEFAULT 'bearer',
  auth_header TEXT NOT NULL DEFAULT 'Authorization',
  api_key_enc TEXT,
  headers_json TEXT NOT NULL DEFAULT '{}',
  query_json TEXT NOT NULL DEFAULT '{}',
  body_json TEXT NOT NULL DEFAULT '{}',
  pagination_json TEXT NOT NULL DEFAULT '{}',
  records_path TEXT NOT NULL DEFAULT '',
  field_map_json TEXT NOT NULL DEFAULT '{}',
  platform_label TEXT NOT NULL DEFAULT '',
  allowed_hosts TEXT NOT NULL DEFAULT '',
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  last_run_at TEXT,
  UNIQUE(user_id, slug)
);
CREATE TABLE IF NOT EXISTS app_secrets (
  name TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_connectors_user ON connectors(user_id, id DESC);
CREATE TABLE IF NOT EXISTS connector_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  connector_id INTEGER NOT NULL REFERENCES connectors(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'running',
  pages_fetched INTEGER NOT NULL DEFAULT 0,
  records_seen INTEGER NOT NULL DEFAULT 0,
  leads_imported INTEGER NOT NULL DEFAULT 0,
  duplicates INTEGER NOT NULL DEFAULT 0,
  dropped INTEGER NOT NULL DEFAULT 0,
  error TEXT,
  detail_json TEXT,
  started_at TEXT NOT NULL,
  finished_at TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_connector_runs_connector ON connector_runs(connector_id, id DESC);
CREATE INDEX IF NOT EXISTS idx_connector_runs_user ON connector_runs(user_id, id DESC);
CREATE INDEX IF NOT EXISTS idx_jobs_user ON jobs(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_items_job ON job_items(job_id, line_no);
CREATE INDEX IF NOT EXISTS idx_leads_user ON leads(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_leads_job ON leads(job_id);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
`;

export function getDb() {
  if (db) return db;
  dbPath = path.resolve(process.cwd(), config.databasePath);
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  db = new DatabaseSync(dbPath);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA busy_timeout = 5000;');
  db.exec(SCHEMA);
  return db;
}

export function nowIso() {
  return new Date().toISOString();
}

export function audit(userId, action, detail) {
  try {
    const d = getDb();
    d.prepare('INSERT INTO audit_log (user_id, action, detail, created_at) VALUES (?, ?, ?, ?)').run(
      userId ?? null,
      action,
      typeof detail === 'string' ? detail : JSON.stringify(detail ?? null),
      nowIso(),
    );
  } catch (err) {
    // Audit failures must never break a request.
    console.error('[audit] failed:', err.message);
  }
}

export function closeDb() {
  if (db) {
    try { db.close(); } catch { /* already closed */ }
    db = undefined;
  }
}

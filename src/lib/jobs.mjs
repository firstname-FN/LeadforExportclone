// Job queue: a lightweight SQLite-backed worker that turns a list of pasted
// inputs into stored leads. Runs in-process; jobs are resumable because every
// item is persisted before/after processing.

import { getDb, nowIso, audit } from './db.mjs';
import { config } from '../config.mjs';
import { splitPastedItems, classifyInput } from './url.mjs';
import { extractForInput } from './extract/index.mjs';

const activeJobs = new Set();
let running = false;
let pollTimer = null;

/** Create a job + items for a textarea blob of pasted inputs. */
export function createJob(userId, name, rawText) {
  const items = splitPastedItems(rawText);
  if (!items.length) return { error: 'Paste at least one URL, JSON object, HTML snippet, CSV or vCard.' };
  const db = getDb();
  const now = nowIso();
  const tx = db.prepare('INSERT INTO jobs (user_id, name, status, total, created_at) VALUES (?, ?, ?, ?, ?)');
  const info = tx.run(userId, (name || 'Untitled extraction').slice(0, 120), 'pending', items.length, now);
  const jobId = Number(info.lastInsertRowid);
  const insertItem = db.prepare('INSERT INTO job_items (job_id, line_no, input, kind, status) VALUES (?, ?, ?, ?, ?)');
  items.forEach((input, i) => {
    const c = classifyInput(input);
    insertItem.run(jobId, i + 1, input.length > 20000 ? input.slice(0, 20000) : input, c.mode === 'url' ? (c.platform || 'website') : c.mode, 'pending');
  });
  audit(userId, 'job.create', { jobId, items: items.length });
  kickWorker();
  return { jobId, total: items.length };
}

/** Create a job from an uploaded CSV/JSON/HTML file or pasted JSON. Returns job or error. */
export function createJobFromFile(userId, filename, content) {
  const trimmed = String(content || '').trim();
  if (!trimmed) return { error: 'File is empty.' };
  // A file is one input item (JSON array/CSV/HTML), not split line-by-line.
  const db = getDb();
  const now = nowIso();
  const lower = filename.toLowerCase();
  const kind = lower.endsWith('.json') ? 'json' : lower.endsWith('.csv') || lower.endsWith('.tsv') ? 'csv' : lower.endsWith('.html') || lower.endsWith('.htm') ? 'html' : lower.endsWith('.vcf') ? 'vcard' : 'file';
  const name = `Upload: ${filename}`.slice(0, 120);
  const info = db.prepare('INSERT INTO jobs (user_id, name, status, total, created_at) VALUES (?, ?, ?, ?, ?)').run(userId, name, 'pending', 1, now);
  const jobId = Number(info.lastInsertRowid);
  db.prepare('INSERT INTO job_items (job_id, line_no, input, kind, status) VALUES (?, ?, ?, ?, ?)').run(jobId, 1, trimmed.slice(0, 2_000_000), kind, 'pending');
  audit(userId, 'job.create_file', { jobId, filename: filename.slice(0, 120), bytes: trimmed.length });
  kickWorker();
  return { jobId, total: 1 };
}

/** Process an extracted result into leads rows; dropped rows go to job_dropped. */
function storeLeads(db, userId, jobId, result, jobItemId = null) {
  const insert = db.prepare(`
    INSERT INTO leads (user_id, job_id, source_url, platform, name, title, company, company_domain, email, phone, linkedin, location, industry, data, evidence, warnings, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  let stored = 0;
  for (const lead of result.leads) {
    const info = insert.run(
      userId,
      jobId,
      lead.source_url || result.sourceUrl || null,
      lead.platform || result.platform || 'website',
      lead.name || null,
      lead.title || null,
      lead.company || null,
      lead.company_domain || null,
      lead.email || null,
      lead.phone || null,
      lead.linkedin || null,
      lead.location || null,
      lead.industry || null,
      JSON.stringify(lead.data),
      JSON.stringify(lead.evidence),
      JSON.stringify(lead.warnings || []),
      nowIso(),
    );
    stored++;
    void info;
  }
  let dropped = 0;
  if (Array.isArray(result.dropped) && result.dropped.length) {
    const insertDropped = db.prepare(`
      INSERT INTO job_dropped (job_id, job_item_id, user_id, source_url, platform, name, title, company, company_domain, email, phone, location, industry, custom, drop_reason, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const d of result.dropped) {
      insertDropped.run(
        jobId, jobItemId, userId, d.source_url || null, d.platform || null, d.name || null, d.title || null,
        d.company || null, d.company_domain || null, d.email || null, d.phone || null, d.location || null,
        d.industry || null, JSON.stringify(d.custom || {}), d.drop_reason || 'no_contact_channel', nowIso(),
      );
      dropped++;
    }
  }
  return { stored, dropped };
}

/** Process one pending item. */
async function processItem(db, item) {
  const job = db.prepare('SELECT * FROM jobs WHERE id = ?').get(item.job_id);
  if (!job) return;
  db.prepare('UPDATE job_items SET status = ?, started_at = ? WHERE id = ?').run('running', nowIso(), item.id);
  try {
    const asFile = ['csv', 'tsv', 'vcard', 'json', 'html', 'file'].includes(item.kind)
      && !/^\s*(?:https?:|demo:)/i.test(item.input)
      && (/^\s*[{\[<]/.test(item.input) || /^\s*BEGIN:VCARD/i.test(item.input) || item.kind === 'csv' || item.kind === 'tsv' || item.kind === 'vcard' || item.kind === 'file');
    const result = await extractForInput(item.input, {
      maxPages: config.plan.limits.crawlPagesPerUrl, asFile, fileKind: item.kind, includeDropped: true,
    });
    const db2 = getDb();
    const { stored, dropped } = storeLeads(db2, job.user_id, job.id, result, item.id);
    const note = dropped ? `${dropped} row(s) dropped: no email, phone, website or social profile` : null;
    db2.prepare('UPDATE job_items SET status = ?, finished_at = ?, error = ?, result_lead_id = ? WHERE id = ?')
      .run('done', nowIso(), note, null, item.id);
    db2.prepare('UPDATE jobs SET completed = completed + 1 WHERE id = ?').run(job.id);
    return stored + dropped;
  } catch (err) {
    const code = err.code || 'extract_error';
    const message = err.message || 'Extraction failed';
    const db2 = getDb();
    db2.prepare('UPDATE job_items SET status = ?, finished_at = ?, error = ? WHERE id = ?')
      .run('failed', nowIso(), `[${code}] ${message}`.slice(0, 1000), item.id);
    db2.prepare('UPDATE jobs SET failed = failed + 1 WHERE id = ?').run(job.id);
    return 0;
  }
}

function finalizeJob(db, jobId) {
  const job = db.prepare('SELECT * FROM jobs WHERE id = ?').get(jobId);
  if (!job) return;
  const counts = db.prepare("SELECT status, COUNT(*) AS n FROM job_items WHERE job_id = ? GROUP BY status").all(jobId);
  const pending = counts.find((c) => c.status === 'pending' || c.status === 'running')?.n || 0;
  if (pending > 0) return;
  const failed = counts.find((c) => c.status === 'failed')?.n || 0;
  const done = counts.find((c) => c.status === 'done')?.n || 0;
  const status = failed === 0 ? 'completed' : (done > 0 ? 'partial' : 'failed');
  const error = status === 'failed' ? (db.prepare('SELECT error FROM job_items WHERE job_id = ? AND error IS NOT NULL LIMIT 1').get(jobId)?.error || null) : null;
  db.prepare('UPDATE jobs SET status = ?, finished_at = ?, error = ? WHERE id = ?').run(status, nowIso(), error, jobId);
  audit(job.user_id, 'job.finish', { jobId, status, done, failed });
}

/** Worker loop: claim pending items across jobs and process sequentially. */
export async function tick() {
  if (running) return;
  running = true;
  try {
    const db = getDb();
    // Mark jobs that have been fully claimed as running
    const pending = db.prepare(`
      SELECT ji.* FROM job_items ji JOIN jobs j ON j.id = ji.job_id
      WHERE ji.status = 'pending' AND j.status IN ('pending', 'running')
      ORDER BY ji.job_id ASC, ji.line_no ASC LIMIT 1
    `).get();
    if (!pending) {
      // Finalize any jobs with no pending items left
      const open = db.prepare("SELECT id FROM jobs WHERE status IN ('pending', 'running')").all();
      for (const j of open) finalizeJob(db, j.id);
      return;
    }
    const claimed = db.prepare("UPDATE job_items SET status = 'running', started_at = ? WHERE id = ? AND status = 'pending'").run(nowIso(), pending.id);
    if (claimed.changes === 0) return;
    db.prepare("UPDATE jobs SET status = 'running', started_at = COALESCE(started_at, ?) WHERE id = ?").run(nowIso(), pending.job_id);
    const item = { ...pending, status: 'running' };
    await processItem(db, item);
    finalizeJob(db, pending.job_id);
  } catch (err) {
    console.error('[worker] tick error:', err.message);
  } finally {
    running = false;
  }
}

export function kickWorker() {
  if (pollTimer) return;
  pollTimer = setInterval(() => {
    tick().catch((err) => console.error('[worker] error:', err.message));
  }, config.workerPollMs);
  if (pollTimer.unref) pollTimer.unref();
  void activeJobs;
}

export function stopWorker() {
  if (pollTimer) clearInterval(pollTimer);
  pollTimer = null;
}

/** Wait until a job reaches a terminal state (used by tests). */
export async function waitForJob(jobId, timeoutMs = 30000) {
  const db = getDb();
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const job = db.prepare('SELECT status FROM jobs WHERE id = ?').get(jobId);
    if (job && !['pending', 'running'].includes(job.status)) return job.status;
    await new Promise((r) => setTimeout(r, 50));
  }
  return 'timeout';
}

// ---------- Queries ----------

export function listJobs(userId) {
  return getDb().prepare(`
    SELECT j.*,
      (SELECT COUNT(*) FROM leads l WHERE l.job_id = j.id) AS lead_count,
      (SELECT COUNT(*) FROM job_dropped d WHERE d.job_id = j.id) AS dropped_count
    FROM jobs j WHERE j.user_id = ? ORDER BY j.id DESC LIMIT 200
  `).all(userId);
}

export function getJob(userId, jobId) {
  const db = getDb();
  const job = db.prepare('SELECT * FROM jobs WHERE id = ? AND user_id = ?').get(jobId, userId);
  if (!job) return null;
  job.items = db.prepare(`
    SELECT id, line_no, substr(input, 1, 220) AS input_preview, kind, status, error, started_at, finished_at
    FROM job_items WHERE job_id = ? ORDER BY line_no
  `).all(jobId);
  job.lead_count = db.prepare('SELECT COUNT(*) AS n FROM leads WHERE job_id = ?').get(jobId).n;
  job.dropped_count = db.prepare('SELECT COUNT(*) AS n FROM job_dropped WHERE job_id = ?').get(jobId).n;
  job.dropped = db.prepare(`
    SELECT id, company, name, title, email, phone, location, platform, source_url, drop_reason, custom
    FROM job_dropped WHERE job_id = ? ORDER BY id DESC LIMIT 100
  `).all(jobId);
  return job;
}

export function listDropped(userId, jobId) {
  return getDb().prepare(`
    SELECT id, job_id, company, name, title, email, phone, location, platform, source_url, drop_reason, custom, created_at
    FROM job_dropped WHERE user_id = ? AND job_id = ? ORDER BY id DESC LIMIT 1000
  `).all(userId, jobId);
}

export function deleteJob(userId, jobId) {
  const db = getDb();
  const job = db.prepare('SELECT id FROM jobs WHERE id = ? AND user_id = ?').get(jobId, userId);
  if (!job) return false;
  db.prepare('DELETE FROM leads WHERE job_id = ? AND user_id = ?').run(jobId, userId);
  db.prepare('DELETE FROM job_dropped WHERE job_id = ? AND user_id = ?').run(jobId, userId);
  db.prepare('DELETE FROM jobs WHERE id = ?').run(jobId);
  audit(userId, 'job.delete', { jobId });
  return true;
}

// Whitelisted sort keys for the LeadForge leads table (never interpolate user input).
const LEAD_SORTS = {
  name: 'LOWER(name)',
  title: 'LOWER(title)',
  company: 'LOWER(company)',
  email: 'LOWER(email)',
  location: 'LOWER(location)',
  platform: 'LOWER(platform)',
  created_at: 'created_at',
};

export function listLeads(userId, { jobId, search, platform, limit = 500, offset = 0, sort = '', dir = 'asc' } = {}) {
  const db = getDb();
  const where = ['user_id = ?'];
  const params = [userId];
  if (jobId) { where.push('job_id = ?'); params.push(jobId); }
  if (platform) { where.push('platform = ?'); params.push(platform); }
  if (search) {
    where.push('(name LIKE ? OR email LIKE ? OR company LIKE ? OR title LIKE ? OR location LIKE ? OR phone LIKE ?)');
    const like = `%${search}%`;
    params.push(like, like, like, like, like, like);
  }
  const col = LEAD_SORTS[sort];
  const order = col ? `${col} ${dir === 'desc' ? 'DESC' : 'ASC'}, id DESC` : 'id DESC';
  const sql = `SELECT * FROM leads WHERE ${where.join(' AND ')} ORDER BY ${order} LIMIT ? OFFSET ?`;
  return db.prepare(sql).all(...params, Math.min(limit, 5000), offset);
}

export function countLeads(userId, { jobId, search, platform } = {}) {
  const db = getDb();
  const where = ['user_id = ?'];
  const params = [userId];
  if (jobId) { where.push('job_id = ?'); params.push(jobId); }
  if (platform) { where.push('platform = ?'); params.push(platform); }
  if (search) {
    where.push('(name LIKE ? OR email LIKE ? OR company LIKE ? OR title LIKE ? OR location LIKE ? OR phone LIKE ?)');
    const like = `%${search}%`;
    params.push(like, like, like, like, like, like);
  }
  return db.prepare(`SELECT COUNT(*) AS n FROM leads WHERE ${where.join(' AND ')}`).get(...params).n;
}

/**
 * Store extracted leads that are not tied to a job (custom API connectors).
 * Every row is user-scoped and deduplicated against leads the user already
 * has (same email, same LinkedIn, or same name + company). Returns counts.
 */
export function storeExtractedLeads(userId, leads, { sourceUrl = null, platform = 'api' } = {}) {
  const db = getDb();
  const identityKeys = (row) => {
    const keys = [];
    const email = String(row.email || '').trim().toLowerCase();
    if (email) keys.push(`e:${email}`);
    const li = String(row.linkedin || '').trim().toLowerCase();
    if (li) keys.push(`l:${li}`);
    const name = String(row.name || '').trim().toLowerCase();
    const company = String(row.company || '').trim().toLowerCase();
    if (name) keys.push(`n:${name}|${company}`);
    return keys;
  };
  const existing = db.prepare('SELECT email, linkedin, name, company FROM leads WHERE user_id = ?').all(userId);
  const seen = new Set();
  for (const row of existing) for (const k of identityKeys(row)) seen.add(k);

  const insert = db.prepare(`
    INSERT INTO leads (user_id, job_id, source_url, platform, name, title, company, company_domain, email, phone, linkedin, location, industry, data, evidence, warnings, created_at)
    VALUES (?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  let imported = 0;
  let duplicates = 0;
  for (const lead of leads) {
    const keys = identityKeys(lead);
    if (keys.length && keys.some((k) => seen.has(k))) { duplicates++; continue; }
    for (const k of keys) seen.add(k);
    insert.run(
      userId,
      lead.source_url || sourceUrl || null,
      platform,
      lead.name || null,
      lead.title || null,
      lead.company || null,
      lead.company_domain || null,
      lead.email || null,
      lead.phone || null,
      lead.linkedin || null,
      lead.location || null,
      lead.industry || null,
      JSON.stringify(lead.data || {}),
      JSON.stringify(lead.evidence || []),
      JSON.stringify(lead.warnings || []),
      nowIso(),
    );
    imported++;
  }
  return { imported, duplicates };
}

export function getLead(userId, leadId) {
  return getDb().prepare('SELECT * FROM leads WHERE id = ? AND user_id = ?').get(leadId, userId) || null;
}

export function deleteLead(userId, leadId) {
  const info = getDb().prepare('DELETE FROM leads WHERE id = ? AND user_id = ?').run(leadId, userId);
  return info.changes > 0;
}

export function dashboardStats(userId) {
  const db = getDb();
  const leads = db.prepare('SELECT COUNT(*) AS n FROM leads WHERE user_id = ?').get(userId).n;
  const withEmail = db.prepare("SELECT COUNT(*) AS n FROM leads WHERE user_id = ? AND email IS NOT NULL AND email != ''").get(userId).n;
  const withPhone = db.prepare("SELECT COUNT(*) AS n FROM leads WHERE user_id = ? AND phone IS NOT NULL AND phone != ''").get(userId).n;
  const jobs = db.prepare('SELECT COUNT(*) AS n FROM jobs WHERE user_id = ?').get(userId).n;
  const activeJobs = db.prepare("SELECT COUNT(*) AS n FROM jobs WHERE user_id = ? AND status IN ('pending', 'running')").get(userId).n;
  const byPlatform = db.prepare('SELECT platform, COUNT(*) AS n FROM leads WHERE user_id = ? GROUP BY platform ORDER BY n DESC').all(userId);
  const recent = db.prepare(`
    SELECT id, name, title, company, email, phone, linkedin, platform,
           json_extract(data, '$.completeness') AS completeness
    FROM leads WHERE user_id = ? ORDER BY id DESC LIMIT 8
  `).all(userId);
  const topCompanies = db.prepare("SELECT company, COUNT(*) AS n FROM leads WHERE user_id = ? AND company IS NOT NULL AND company != '' GROUP BY company ORDER BY n DESC LIMIT 8").all(userId);
  return { leads, withEmail, withPhone, jobs, activeJobs, byPlatform, recent, topCompanies };
}

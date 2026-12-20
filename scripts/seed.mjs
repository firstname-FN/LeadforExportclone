// Seed a fresh local database with a demo account and a sample extraction so
// the dashboard has content on first visit.
//
//   npm run seed
//
// Demo login:  demo@leadforge.local  /  demo12345

import { getDb, closeDb } from '../src/lib/db.mjs';
import { hashPassword } from '../src/lib/security.mjs';
import { createJob, waitForJob, stopWorker } from '../src/lib/jobs.mjs';
import { tick } from '../src/lib/jobs.mjs';
import { nowIso } from '../src/lib/db.mjs';
import path from 'node:path';
import fs from 'node:fs';
import { importPasted, importRows } from '../src/lib/exim/importers.mjs';
import { enrichSeeds } from '../src/lib/exim/enrich.mjs';
import { currentMonth, eximStats, nextPrioritySegments, recordCarryover } from '../src/lib/exim/crm.mjs';

const DEMO_EMAIL = 'demo@leadforge.local';
const DEMO_PASSWORD = 'demo12345';

async function main() {
  const db = getDb();
  let user = db.prepare('SELECT * FROM users WHERE email = ?').get(DEMO_EMAIL);
  if (!user) {
    const hash = await hashPassword(DEMO_PASSWORD);
    const info = db.prepare('INSERT INTO users (name, company, email, phone, password_hash, role, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run('Demo User', 'LeadForge', DEMO_EMAIL, '+91 98220 44112', hash, 'user', nowIso());
    user = { id: Number(info.lastInsertRowid), email: DEMO_EMAIL };
    console.log(`Created demo account: ${DEMO_EMAIL} / ${DEMO_PASSWORD}`);
  } else {
    console.log('Demo account already exists:', DEMO_EMAIL);
  }

  const existing = db.prepare('SELECT COUNT(*) AS n FROM jobs WHERE user_id = ?').get(user.id).n;
  if (existing === 0) {
    const sample = [
      'demo://apollo-contacts',
      'demo://hunter-domain-search',
      'demo://linkedin-profile',
      'demo://directory-listing',
      'demo://company-website',
      'demo://volza-shipments',
    ].join('\n');
    const job = createJob(user.id, 'Sample batch — all provider shapes', sample);
    // Process inline (do not rely on the background interval)
    stopWorker();
    for (let i = 0; i < 50; i++) {
      await tick();
      const status = db.prepare('SELECT status FROM jobs WHERE id = ?').get(job.jobId).status;
      if (!['pending', 'running'].includes(status)) break;
    }
    const final = db.prepare('SELECT status, completed, failed FROM jobs WHERE id = ?').get(job.jobId);
    const leads = db.prepare('SELECT COUNT(*) AS n FROM leads WHERE job_id = ?').get(job.jobId).n;
    console.log(`Seeded sample job #${job.jobId}: status=${final.status}, inputs=${final.completed + final.failed}, leads=${leads}`);
  } else {
    console.log(`User already has ${existing} job(s); skipping sample job.`);
  }
  // ---- EXIM Buyer Intelligence + CRM demo data (additive) ----
  const eximCount = db.prepare('SELECT COUNT(*) AS n FROM exim_leads WHERE user_id = ?').get(user.id).n;
  if (eximCount === 0) {
    const samplePath = path.resolve(process.cwd(), 'fixtures/exim/sample-trade-export.csv');
    if (fs.existsSync(samplePath)) {
      const csv = fs.readFileSync(samplePath, 'utf8');
      const res = importPasted(db, user.id, csv, { source: 'demo:fixtures/exim/sample-trade-export.csv' });
      console.log(`Seeded EXIM CRM from sample trade export: ${res.created} buyers, ${res.merged} merged, ${res.seeds} enrichment seeds, ${res.rejected} rejected (${JSON.stringify(res.reasons)})`);
    }
    // Import the demo extraction job's stored leads as well (fill-missing dedupe keeps one row per company)
    const jobRow = db.prepare('SELECT id FROM jobs WHERE user_id = ? ORDER BY id LIMIT 1').get(user.id);
    if (jobRow) {
      const rows = db.prepare('SELECT * FROM leads WHERE user_id = ? AND job_id = ? ORDER BY id').all(user.id, jobRow.id);
      const mapped = rows.map((r) => {
        let data = {};
        try { data = JSON.parse(r.data || '{}'); } catch { data = {}; }
        return {
          company: r.company || '', contact_name: r.name || '', title: r.title || '', email: r.email || '',
          phone: r.phone || '', website: data.website || '', company_domain: r.company_domain || '',
          location: r.location || '', country: '', industry: r.industry || '', linkedin: r.linkedin || '',
          products: '', source_url: r.source_url || '', socials: data.socials || {}, trade: data.custom || {},
        };
      });
      const imp = importRows(db, user.id, mapped, { source: `leadforge:job#${jobRow.id}` });
      console.log(`Imported LeadForge demo leads into EXIM CRM: ${imp.created} created, ${imp.merged} merged, ${imp.seeds} seeds, ${imp.rejected} rejected`);
    }
    // Enrichment in the seed is offline (no outbound network needed): seeds stay pending.
    const month = currentMonth();
    const stats = eximStats(user.id, month);
    recordCarryover(user.id, month, 500, {});
    console.log(`EXIM CRM: ${stats.total} buyers, ${stats.pendingSeeds} seeds pending enrichment, shortfall ${stats.shortfall} (${month})`);
    void enrichSeeds; void nextPrioritySegments;
  } else {
    console.log(`EXIM CRM already has ${eximCount} buyer(s); skipping demo seed.`);
  }
  closeDb();
}

main().catch((err) => {
  console.error('Seed failed:', err);
  process.exit(1);
});

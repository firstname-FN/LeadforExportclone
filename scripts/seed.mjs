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
  closeDb();
}

main().catch((err) => {
  console.error('Seed failed:', err);
  process.exit(1);
});

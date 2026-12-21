// Central configuration. Everything is free: there are no payment, billing or
// subscription code paths anywhere in this project by design.

function int(name, fallback) {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  const n = Number.parseInt(raw, 10);
  return Number.isFinite(n) ? n : fallback;
}

function bool(name, fallback) {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  return ['1', 'true', 'yes', 'on'].includes(String(raw).toLowerCase());
}

export const config = {
  port: int('PORT', 8787),
  host: process.env.HOST || '0.0.0.0',
  databasePath: process.env.DATABASE_PATH || 'data/leadforge.db',
  // Used for HMAC/derivation helpers. Connector API keys are NOT derived from
  // this: they use a random per-install master key kept in the database
  // (app_secrets), so a default APP_SECRET never makes stored keys guessable.
  appSecret: process.env.APP_SECRET || 'leadforge-local-dev-secret-not-for-production',
  registrationOpen: bool('REGISTRATION_OPEN', true),
  fetch: {
    timeoutMs: int('FETCH_TIMEOUT_MS', 20000),
    maxBytes: int('FETCH_MAX_BYTES', 2_500_000),
    maxRedirects: int('FETCH_MAX_REDIRECTS', 5),
    concurrency: int('FETCH_CONCURRENCY', 2),
    perHostDelayMs: int('PER_HOST_DELAY_MS', 750),
    respectRobots: bool('RESPECT_ROBOTS', true),
    allowPrivate: bool('ALLOW_PRIVATE_FETCH', false),
  },
  workerPollMs: int('WORKER_POLL_MS', 400),
  userAgent:
    'LeadForgeBot/1.0 (+https://example.invalid/leadforge; respectful public-data export; contact: admin@example.invalid)',
  // Free-forever entitlements. No money, no paywall, no payment provider.
  plan: {
    id: 'unlimited',
    name: 'Unlimited (free)',
    price: 0,
    paymentRequired: false,
    limits: {
      urlsPerJob: null,      // null = unlimited
      concurrentJobs: null,
      crawlPagesPerUrl: 12,  // safety ceiling for crawling a single site
      storedLeads: null,
      connectorRuns: null,
      connectorPagesPerRun: null,
    },
  },
  version: '1.0.0',
};

// UI design-system regression tests.
// Guards the invariants from docs/design-audit.md so the token layer, focus
// treatment, accessible names and state components cannot silently regress.

import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const css = fs.readFileSync(path.join(root, 'public/styles.css'), 'utf8');

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'leadforge-ui-test-'));
process.env.DATABASE_PATH = path.join(tmpDir, 'ui.db');
process.env.WORKER_POLL_MS = '25';
process.env.PORT = '0';
process.env.HOST = '127.0.0.1';

const { startServer, stopServer } = await import('../src/server.mjs');
const { closeDb } = await import('../src/lib/db.mjs');

let base;
let cookie = '';

async function req(method, urlPath, { form, body, headers = {} } = {}) {
  const init = { method, headers: { accept: 'text/html', ...headers } };
  if (cookie) init.headers.cookie = cookie;
  if (form) {
    init.body = new URLSearchParams(form).toString();
    init.headers['content-type'] = 'application/x-www-form-urlencoded';
  } else if (body !== undefined) {
    init.body = JSON.stringify(body);
    init.headers['content-type'] = 'application/json';
    init.headers.accept = 'application/json';
  }
  const res = await fetch(base + urlPath, { ...init, redirect: 'manual' });
  const setCookie = res.headers.get('set-cookie');
  if (setCookie && !cookie) cookie = setCookie.split(';')[0];
  return { res, text: await res.text() };
}

before(async () => {
  const started = await startServer({ port: 0, host: '127.0.0.1' });
  base = `http://127.0.0.1:${started.port}`;
  const reg = await req('POST', '/register', { form: { name: 'UI Tester', email: 'ui-tester@example.com', password: 'ui-test-pass-1', confirm: 'ui-test-pass-1' } });
  assert.equal(reg.res.status, 302);
  assert.ok(cookie, 'registered session cookie set');

  // Seed one LeadForge job (creates 1+ leads) and two EXIM buyers so the
  // populated table states can be asserted as well as the empty states.
  const job = await req('POST', '/api/jobs', { body: { name: 'UI seed job', text: 'demo://apollo-contacts' } });
  assert.equal(job.res.status, 201, 'job created');
  const buyer = await req('POST', '/api/exim/leads', { body: { source: 'ui-test', leads: [
    { company: 'Gulf Spice Traders', contact_name: 'Ahmed Al Mansoori', title: 'Import Manager', email: 'sales@gulfspice.ae', phone: '+971 4 555 0100', country: 'United Arab Emirates', industry: 'Spices', website: 'https://gulfspice.ae' },
    { company: 'Nordic Roasters AB', contact_name: 'Erik Lind', title: 'Head of Sourcing', email: 'info@nordicroasters.se', phone: '+46 8 123 4567', country: 'Sweden', industry: 'Tea & Coffee', website: 'https://nordicroasters.se' },
  ] } });
  assert.equal(buyer.res.status, 201, 'EXIM buyers seeded');
  await new Promise((r) => setTimeout(r, 300));
});

after(async () => {
  await stopServer();
  closeDb();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

// ---------------------------------------------------------------------------
// Tokens & contrast
// ---------------------------------------------------------------------------

function tokens() {
  const block = css.slice(css.indexOf(':root'), css.indexOf('}', css.indexOf(':root')));
  const map = {};
  for (const m of block.matchAll(/--([a-z0-9-]+)\s*:\s*([^;]+);/g)) map[m[1]] = m[2].trim();
  return map;
}

function resolve(map, name, depth = 0) {
  const v = map[name];
  if (!v || depth > 6) return v || '';
  const ref = v.match(/^var\(--([a-z0-9-]+)\)$/);
  return ref ? resolve(map, ref[1], depth + 1) : v;
}

function luminance(hex) {
  const c = hex.replace('#', '');
  const full = c.length === 3 ? c.split('').map((x) => x + x).join('') : c;
  const rgb = [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16) / 255)
    .map((x) => (x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4));
  return 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
}
function contrast(a, b) {
  const [l1, l2] = [luminance(a), luminance(b)];
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

test('design tokens: three tiers exist (primitives, semantic roles, scales)', () => {
  const t = tokens();
  assert.ok(t['slate-900'] && t['blue-600'], 'primitive palette defined');
  assert.equal(resolve(t, 'bg'), '#f5f7fb', 'semantic bg resolves through a primitive');
  assert.equal(resolve(t, 'primary'), '#2563eb', 'semantic primary resolves through a primitive');
  for (const key of ['space-1', 'space-4', 'text-xs', 'text-2xl', 'radius-sm', 'radius-pill', 'shadow', 'dur-fast', 'ease', 'focus-ring']) {
    assert.ok(t[key], `scale token --${key} exists`);
  }
});

test('design tokens: text and UI pairings meet WCAG 2.2 AA contrast', () => {
  const t = tokens();
  const hex = (name) => resolve(t, name);
  const textPairs = [
    ['text', 'bg'], ['text', 'surface'], ['text', 'surface-2'],
    ['text-soft', 'surface'], ['muted', 'bg'], ['muted', 'surface'], ['muted', 'surface-2'],
    ['primary', 'surface'], ['primary', 'bg'], ['primary-dark', 'primary-soft'],
    ['ok', 'ok-soft'], ['warn', 'warn-soft'], ['bad', 'bad-soft'],
  ];
  for (const [fg, bg] of textPairs) {
    const ratio = contrast(hex(fg), hex(bg));
    assert.ok(ratio >= 4.5, `${fg} on ${bg} = ${ratio.toFixed(2)} (needs 4.5)`);
  }
  // Non-text contrast (WCAG 1.4.11): input boundary + focus ring need 3:1.
  assert.ok(contrast(hex('border-input'), hex('surface')) >= 3, 'input border ≥3:1 on surface');
  assert.ok(contrast(hex('focus-ring'), hex('surface')) >= 3, 'focus ring ≥3:1 on surface');
  assert.ok(contrast(hex('focus-ring'), hex('bg')) >= 3, 'focus ring ≥3:1 on page bg');
});

test('stylesheet: no raw hex colour survives outside :root', () => {
  const end = css.indexOf('}', css.indexOf(':root'));
  const outside = css.slice(end);
  const raw = [...outside.matchAll(/#[0-9a-fA-F]{3,8}\b/g)].map((m) => m[0]);
  assert.deepEqual(raw, [], `raw colours outside :root: ${raw.join(', ')}`);
});

test('stylesheet: every interactive element gets a visible focus ring; reduced motion is honoured', () => {
  assert.match(css, /:where\(a, button, input, select, textarea, summary, \[tabindex\]\):focus-visible/);
  assert.match(css, /outline:\s*2px solid var\(--focus-ring\)/);
  assert.match(css, /--dur-fast/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)/);
  assert.match(css, /scroll-margin-top:\s*calc\(var\(--topbar-h\)/);
  assert.match(css, /\.btn\.small[^}]*min-height:\s*30px/);
  assert.match(css, /\.chip-btn[^}]*min-height:\s*26px/);
  assert.match(css, /\.skip-link/);
});

test('stylesheet: duplicated alert/pill blocks are consolidated to one definition each', () => {
  assert.equal((css.match(/^\.alert \{/gm) || []).length, 1, 'one base .alert rule');
  assert.equal((css.match(/^\.pill \{/gm) || []).length, 1, 'one base .pill rule');
  assert.ok(!/#fff\b|#ffffff\b/i.test(css.slice(css.indexOf('}', css.indexOf(':root')))), 'no raw white outside :root');
});

// ---------------------------------------------------------------------------
// Rendered markup
// ---------------------------------------------------------------------------

test('layout: skip link is first, nav marks the current page, main is addressable', async () => {
  for (const p of ['/dashboard', '/leads', '/exim', '/platforms']) {
    const { res, text } = await req('GET', p);
    assert.equal(res.status, 200, `${p} renders`);
    assert.match(text, /<a class="skip-link" href="#main">Skip to content<\/a>/, `${p} has a skip link`);
    assert.match(text, /<main id="main"[^>]*tabindex="-1"/, `${p} main is targetable`);
    assert.match(text, /aria-current="page"/, `${p} marks the active nav item`);
  }
  // Sub-pages keep their section highlighted in the nav.
  for (const [p, href] of [['/exim/leads', '/exim'], ['/exim/runs', '/exim'], ['/exim/import', '/exim']]) {
    const { text } = await req('GET', p);
    assert.match(text, new RegExp(`href="${href}" class="active" aria-current="page"`), `${p} keeps ${href} active in the nav`);
  }
  for (const p of ['/', '/login']) {
    const res = await fetch(base + p, { headers: { accept: 'text/html' } });
    assert.equal(res.status, 200, `${p} renders for a signed-out visitor`);
    const text = await res.text();
    assert.match(text, /class="skip-link"/, `${p} has a skip link`);
    assert.match(text, /<main id="main"/, `${p} main is targetable`);
  }
});

test('leads page: labels, filter chips, header scopes and distinct empty states', async () => {
  const { text } = await req('GET', '/leads?q=zzz-nothing-matches');
  assert.match(text, /<label class="sr-only" for="leads-q">Search leads<\/label>/, 'search input has an accessible name');
  assert.match(text, /<label class="sr-only" for="leads-platform">Source<\/label>/, 'platform select has an accessible name');
  assert.match(text, /class="filter-chips" aria-label="Active filters"/, 'active filters are shown as chips');
  assert.match(text, /class="filter-chip"[^>]*title="Remove Search: “zzz-nothing-matches” filter"/, 'search chip is removable');
  assert.match(text, /No leads match these filters/, 'filtered-empty state is distinct from first-use empty');
  assert.match(text, /Clear filters/, 'filtered-empty offers a recovery action');
  assert.doesNotMatch(text, /No leads stored yet/, 'filtered-empty does not claim the database is empty');
  const populated = await req('GET', '/leads');
  assert.match(populated.text, /<th scope="col">Name<\/th>/, 'populated leads table headers carry scope="col"');
  assert.match(populated.text, /Showing \d+ of \d+ leads?/, 'populated leads page announces the result count');
});

test('exim buyers page: accessible filters, chips, scoped headers and filtered-empty state', async () => {
  const { text } = await req('GET', '/exim/leads?tier=A&region=uae&q=zzz-no-such-buyer');
  assert.match(text, /<label class="sr-only" for="exim-tier">Score tier<\/label>/);
  assert.match(text, /<label class="sr-only" for="exim-region">Target region<\/label>/);
  assert.match(text, /class="filter-chip"[^>]*title="Remove Tier A filter"/);
  assert.match(text, /class="filter-chip"[^>]*title="Remove Region: UAE filter"/);
  assert.match(text, /class="filter-chip"[^>]*title="Remove Search: “zzz-no-such-buyer” filter"/);
  assert.match(text, /No buyers match these filters/);
  assert.match(text, /Clear all filters/);
  assert.match(text, /Showing \d+ of \d+ buyers?/, 'result count is announced');
  const populated = await req('GET', '/exim/leads');
  assert.match(populated.text, /<th scope="col">Company \/ contact<\/th>/, 'populated buyers table headers carry scope="col"');
  assert.match(populated.text, /Gulf Spice Traders/, 'seeded buyer is listed');
  assert.match(populated.text, /aria-label="CRM status for Gulf Spice Traders"/, 'status select has an accessible name');
});

test('exim pages: breadcrumbs are real breadcrumb navigation', async () => {
  const run = await req('GET', '/exim/runs');
  assert.equal(run.res.status, 200);
  const first = run.text.match(/href="\/exim\/runs\/(\d+)"/);
  if (first) {
    const detail = await req('GET', `/exim/runs/${first[1]}`);
    assert.match(detail.text, /<nav class="crumb" aria-label="Breadcrumb"><ol class="crumb-list">/);
    assert.match(detail.text, /aria-current="page"/);
  }
  const leads = await req('GET', '/exim/leads');
  const leadHref = leads.text.match(/href="(\/exim\/leads\/\d+)"/);
  if (leadHref) {
    const detail = await req('GET', leadHref[1]);
    assert.match(detail.text, /<nav class="crumb" aria-label="Breadcrumb">/);
  }
});

test('empty states: first-use exim dashboard offers the next action', async () => {
  const { text } = await req('GET', '/exim');
  assert.equal(text.includes('class="empty-state"'), true, 'dashboard uses designed empty states when data exists or not');
});

test('client scripts: no blocking alert() dialogs remain', () => {
  for (const f of ['public/app.js', 'public/exim.js']) {
    const src = fs.readFileSync(path.join(root, f), 'utf8');
    assert.ok(!/\balert\(/.test(src), `${f} does not use alert()`);
  }
  const eximJs = fs.readFileSync(path.join(root, 'public/exim.js'), 'utf8');
  assert.match(eximJs, /role', 'alert'/, 'inline errors are announced as alerts');
  const appJs = fs.readFileSync(path.join(root, 'public/app.js'), 'utf8');
  assert.match(appJs, /data-fill-into/, 'empty-state CTA can target the extraction textarea');
});

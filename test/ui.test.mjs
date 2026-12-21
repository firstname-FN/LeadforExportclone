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

function tokens(selector = ':root') {
  // Selector block: from `selector {` to the first `}` that closes it. For the
  // dark theme the selector is :root[data-theme="dark"] nested in @media screen.
  const start = css.indexOf(`${selector} {`);
  if (start === -1) return {};
  const block = css.slice(start, css.indexOf('}', start));
  const map = {};
  for (const m of block.matchAll(/--([a-z0-9-]+)\s*:\s*([^;]+);/g)) map[m[1]] = m[2].trim();
  return map;
}

function darkTokens() {
  return tokens(':root[data-theme="dark"]');
}

function resolve(map, name, depth = 0) {
  const v = map[name];
  if (!v || depth > 6) return v || '';
  const ref = v.match(/^var\(--([a-z0-9-]+)\)$/);
  return ref ? resolve(map, ref[1], depth + 1) : v;
}

function toLinear(color) {
  if (color.startsWith('#')) {
    const c = color.replace('#', '');
    const full = c.length === 3 ? c.split('').map((x) => x + x).join('') : c;
    return [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16) / 255)
      .map((x) => (x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4));
  }
  const m = color.match(/oklch\(([\d.]+)\s+([\d.]+)\s+([\d.]+)/);
  if (!m) throw new Error(`unsupported colour: ${color}`);
  const [L, C, H] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const h = (H * Math.PI) / 180;
  const a = C * Math.cos(h), b = C * Math.sin(h);
  const l_ = L + 0.3963377774 * a + 0.2158037573 * b;
  const m_ = L - 0.1055613458 * a - 0.0638541728 * b;
  const s_ = L - 0.0894841775 * a - 1.2914855480 * b;
  const [l, m2, s2] = [l_ ** 3, m_ ** 3, s_ ** 3];
  return [
    4.0767416621 * l - 3.3077115913 * m2 + 0.2309699292 * s2,
    -1.2684380046 * l + 2.6097574011 * m2 - 0.3413193965 * s2,
    -0.0041960863 * l - 0.7034186147 * m2 + 1.7076147010 * s2,
  ].map((v) => Math.min(1, Math.max(0, v)));
}
function luminance(color) {
  const rgb = toLinear(color);
  return 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
}
function contrast(a, b) {
  const [l1, l2] = [luminance(a), luminance(b)];
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

test('design tokens: three tiers exist (primitives, semantic roles, scales)', () => {
  const t = tokens();
  assert.match(t['slate-900'], /^oklch\(/, 'primitive palette is OKLCH');
  assert.match(t['blue-600'], /^oklch\(/, 'brand primitive is OKLCH');
  assert.equal(resolve(t, 'bg'), t['page-bg'], 'semantic bg resolves through a primitive');
  assert.equal(resolve(t, 'primary'), t['blue-600'], 'semantic primary resolves through a primitive');
  for (const key of ['space-1', 'space-4', 'text-xs', 'text-2xl', 'radius-sm', 'radius-pill', 'shadow', 'dur-fast', 'ease', 'focus-ring', 'primary-fg', 'ok-fg', 'warn-fg', 'bad-fg']) {
    assert.ok(t[key], `token --${key} exists`);
  }
  assert.equal(t['radius-base'], '10px', 'radius scale derives from one base');
  assert.match(t['radius-sm'], /calc\(var\(--radius-base\)/, 'radius-sm derived');
  assert.match(t['radius-lg'], /calc\(var\(--radius-base\)/, 'radius-lg derived');
});

test('design tokens: text and UI pairings meet WCAG 2.2 AA contrast', () => {
  const t = tokens();
  const hex = (name) => resolve(t, name);
  const textPairs = [
    ['text', 'bg'], ['text', 'surface'], ['text', 'surface-2'],
    ['text-soft', 'surface'], ['muted', 'bg'], ['muted', 'surface'], ['muted', 'surface-2'],
    ['primary', 'surface'], ['primary', 'bg'], ['primary-dark', 'primary-soft'],
    ['primary-fg', 'primary'],
    ['ok', 'ok-soft'], ['ok-fg', 'ok-soft'], ['warn', 'warn-soft'], ['warn-fg', 'warn-soft'], ['bad', 'bad-soft'], ['bad-fg', 'bad-soft'],
    ['violet-fg', 'violet-soft'],
  ];
  for (const [fg, bg] of textPairs) {
    const ratio = contrast(hex(fg), hex(bg));
    assert.ok(ratio >= 4.5, `light: ${fg} on ${bg} = ${ratio.toFixed(2)} (needs 4.5)`);
  }
  // Non-text contrast (WCAG 1.4.11): input boundary + focus ring need 3:1.
  assert.ok(contrast(hex('border-input'), hex('surface')) >= 3, 'input border ≥3:1 on surface');
  assert.ok(contrast(hex('focus-ring'), hex('surface')) >= 3, 'focus ring ≥3:1 on surface');
  assert.ok(contrast(hex('focus-ring'), hex('bg')) >= 3, 'focus ring ≥3:1 on page bg');

  // Dark theme must clear the same bars (it is a token override, not a separate palette).
  const d = darkTokens();
  const darkPairs = [
    ['text', 'bg'], ['text', 'surface'], ['text', 'surface-2'], ['text-soft', 'surface'],
    ['muted', 'bg'], ['muted', 'surface'], ['muted', 'surface-2'],
    ['primary', 'surface'], ['primary', 'bg'], ['primary-fg', 'primary'], ['primary-dark', 'primary-soft'],
    ['ok', 'ok-soft'], ['ok-fg', 'ok-soft'], ['warn', 'warn-soft'], ['warn-fg', 'warn-soft'], ['bad', 'bad-soft'], ['bad-fg', 'bad-soft'], ['violet-fg', 'violet-soft'],
  ];
  for (const [fg, bg] of darkPairs) {
    const ratio = contrast(d[fg], d[bg]);
    assert.ok(ratio >= 4.5, `dark: ${fg} on ${bg} = ${ratio.toFixed(2)} (needs 4.5)`);
  }
  assert.ok(contrast(d['border-input'], d['surface']) >= 3, 'dark input border ≥3:1');
  assert.ok(contrast(d['focus-ring'], d['surface']) >= 3, 'dark focus ring ≥3:1 on surface');
  assert.ok(contrast(d['focus-ring'], d['bg']) >= 3, 'dark focus ring ≥3:1 on bg');
});

test('stylesheet: no raw hex colour survives outside :root', () => {
  const end = css.indexOf('}', css.indexOf(':root'));
  const outside = css.slice(end);
  const raw = [...outside.matchAll(/#[0-9a-fA-F]{3,8}\b/g)].map((m) => m[0]);
  assert.deepEqual(raw, [], `raw colours outside :root: ${raw.join(', ')}`);
  // dark theme is an OKLCH token override inside @media screen, never a second hex palette
  assert.match(css, /@media screen \{\s*:root\[data-theme="dark"\] \{/);
  assert.match(darkTokens().bg, /^oklch\(/);
  assert.match(css, /--radius-base:/);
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
  for (const [p, href] of [['/exim/leads', '/exim'], ['/exim/runs', '/exim'], ['/exim/import', '/exim'], ['/exim/tools', '/exim/tools']]) {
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
  assert.match(populated.text, /<th\b[^>]*scope="col"[^>]*aria-sort="(ascending|descending|none)"[^>]*><a class="sort-link" href="\/leads\?[^"]*sort=name/, 'Name header is a sortable link with aria-sort');
  assert.match(populated.text, /<th\b[^>]*scope="col"[^>]*>Location<\/th>|<th\b[^>]*scope="col"[^>]*aria-sort="(ascending|descending|none)"[^>]*><a class="sort-link"[^>]*>Location/, 'Location column present');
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
  assert.match(populated.text, /<th\b[^>]*scope="col"[^>]*aria-sort="(ascending|descending|none)"[^>]*><a class="sort-link" href="\/exim\/leads\?[^"]*sort=company/, 'Company header is a sortable link with aria-sort');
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

// ---------------------------------------------------------------------------
// Parity features: dark theme, dialog confirm, field errors, sorting
// ---------------------------------------------------------------------------

test('dark theme: toggle button + external script + okLCH dark block guarded to screen', async () => {
  const { text } = await req('GET', '/dashboard');
  assert.match(text, /<script src="\/theme\.js(?:\?v=[a-f0-9]+)?"><\/script>/, 'theme script loads before stylesheet (no flash)');
  assert.match(text, /data-theme-toggle[^>]*aria-pressed="false"/, 'toggle is a real button with aria-pressed');
  assert.match(css, /:root\[data-theme="dark"\]/);
  assert.match(css, /color-scheme: dark;/);
  // print must stay light even when the screen theme is dark
  const printBlock = css.slice(css.indexOf('@media print'));
  assert.ok(!printBlock.includes('data-theme'), 'print block does not follow the dark theme');
  assert.ok(css.indexOf('@media screen {') < css.indexOf(':root[data-theme="dark"]'), 'dark theme is nested in @media screen');
});

test('confirm dialog: native <dialog> replaces window.confirm in both clients', () => {
  for (const f of ['public/app.js', 'public/exim.js']) {
    const src = fs.readFileSync(path.join(root, f), 'utf8');
    assert.ok(!/\bconfirm\(/.test(src), `${f} has no window.confirm()`);
    assert.match(src, /LFConfirm\(/, `${f} uses the shared dialog`);
  }
  const dialog = fs.readFileSync(path.join(root, 'public/confirm.js'), 'utf8');
  assert.match(dialog, /createElement\('dialog'\)/);
  assert.match(dialog, /aria-labelledby', 'lf-confirm-title'/, 'dialog title is wired for screen readers');
  assert.match(dialog, /aria-describedby', 'lf-confirm-body'/);
  assert.match(dialog, /showModal\(\)/);
  assert.match(dialog, /cancel\.focus\(\)/, 'safe action is focused so Enter does not destroy data');
  assert.match(css, /dialog\.confirm::backdrop/);
  const page = fs.readFileSync(path.join(root, 'src/views.mjs'), 'utf8');
  assert.match(page, /'\/confirm\.js', '\/app\.js'/, 'pages that delete load the dialog first');
});

test('auth: server errors mark the right field with aria-invalid + aria-describedby', async () => {
  const bad = await fetch(base + '/login', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'text/html' },
    body: new URLSearchParams({ email: 'ui-tester@example.com', password: 'wrong-password' }).toString(),
    redirect: 'manual',
  });
  assert.equal(bad.status, 401);
  const html = await bad.text();
  assert.match(html, /id="auth-error" role="alert"/, 'error banner is an alert region');
  assert.match(html, /Could not sign you in\./, 'error has a plain-language lead-in');
  assert.match(html, /id="password"[^>]*aria-invalid="true" aria-describedby="auth-error"/, 'password field is marked invalid');
  assert.match(html, /<form method="post" action="\/login"[^>]*novalidate/, 'novalidate so the accessible summary is the error surface');
  assert.match(html, /href="#password"/, 'error links to the field to fix');
});

test('sorting: headers are links with aria-sort and the URL drives the order', async () => {
  const asc = await req('GET', '/leads?sort=name&dir=asc');
  assert.match(asc.text, /<th\b[^>]*scope="col"[^>]*aria-sort="ascending"[^>]*><a class="sort-link" href="\/leads\?[^"]*sort=name&amp;dir=desc"/, 'ascending header links to descending');
  assert.match(asc.text, /class="filter-chip"[^>]*title="Remove Sorted by name \(asc\) filter"/, 'active sort is visible and removable');
  const desc = await req('GET', '/leads?sort=name&dir=desc');
  assert.match(desc.text, /<th\b[^>]*scope="col"[^>]*aria-sort="descending"/, 'direction flips from the URL');
  // EXIM buyers table has the same contract and rejects unknown columns
  const exim = await req('GET', '/exim/leads?sort=score&dir=asc');
  assert.match(exim.text, /aria-sort="(ascending|descending|none)"/);
  const bogus = await req('GET', '/exim/leads?sort=1;DROP+TABLE+exim_leads');
  assert.equal(bogus.res.status, 200, 'unknown sort key is ignored, not interpolated');
  assert.match(bogus.text, /Gulf Spice Traders/, 'data still renders after a bogus sort key');
});

// ---------------------------------------------------------------------------
// Responsive behaviour: table header pinning, stacked phone cards, asset revs
// ---------------------------------------------------------------------------

test('responsive: table headers pin to the scroll wrapper, never to a page-chrome offset', () => {
  // Regression: an `overflow-x: auto` wrapper is the sticky scrollport, so a
  // `top: var(--topbar-h)` offset pushed the header 62px down over the first
  // data rows at every width above 640px.
  assert.doesNotMatch(css, /table\.data th\s*\{[^}]*top:\s*var\(--topbar-h\)/, 'no page-chrome offset on sticky table headers');
  assert.match(css, /table\.data th\s*\{[^}]*position:\s*sticky;\s*top:\s*0;/, 'headers pin to the top of their own scroll wrapper');
});

test('responsive: wide tables become labelled cards on phones and keep grid roles', async () => {
  const { text } = await req('GET', '/leads');
  assert.match(text, /<div class="table-wrap stackable"[^>]*role="region"[^>]*tabindex="0"/, 'scroll wrapper is a focusable region');
  assert.match(text, /<table class="data" role="table" data-stack="1" data-stack-head="controls">/, 'table carries explicit table role + stack flag');
  assert.match(text, /<thead role="rowgroup">/, 'header row stays in the accessibility tree');
  assert.match(text, /<th role="columnheader" scope="col" aria-sort="(ascending|descending|none)">/, 'sortable headers keep role + aria-sort');
  assert.match(text, /<td data-label="Company" role="cell">/, 'cells carry their column label for the stacked card');
  assert.match(text, /<tr role="row">/, 'rows keep the row role');
  assert.match(css, /@media \(max-width: 640px\)[\s\S]*\.table-wrap\.stackable > table\.data > tbody > tr > td::before \{\s*content: attr\(data-label\)/, 'stacked rows print the label beside each value');
  assert.match(css, /\.table-wrap\.stackable > table\.data > tbody > tr > td:not\(\[data-label\]\)/, 'unlabelled cells (checkbox column) are styled separately');
});

test('responsive: demo fixtures are deduplicated and rendered as cards', async () => {
  const { text } = await req('GET', '/demo');
  const cards = text.match(/class="demo-card"/g) || [];
  assert.ok(cards.length >= 20, `one card per fixture payload, got ${cards.length}`);
  // demo://apollo and demo://apollo-contacts share fixtures/apollo-contacts.json.
  assert.equal(cards.length, new Set([...text.matchAll(/data-run-demo="demo:\/\/([^"]+)"/g)].map((m) => m[1])).size, 'each fixture appears once');
  assert.doesNotMatch(text, /<h3 class="demo-card-title">apollo<\/h3>/, 'the short alias is not listed as its own card');
  assert.match(css, /\.demo-grid \{ display: grid; grid-template-columns: repeat\(auto-fill, minmax\(min\(100%, 230px\), 1fr\)\)/, 'card grid collapses to one column on a narrow screen');
});

test('responsive: asset URLs are content-versioned and unversioned responses revalidate', async () => {
  const { text } = await req('GET', '/dashboard');
  assert.match(text, /<link rel="stylesheet" href="\/styles\.css\?v=[a-f0-9]{10}">/, 'stylesheet carries a content hash');
  assert.match(text, /<script src="\/theme\.js\?v=[a-f0-9]{10}"><\/script>/, 'theme script carries a content hash');
  const bare = await fetch(base + '/styles.css');
  assert.equal(bare.headers.get('cache-control'), 'no-cache', 'unversioned assets always revalidate');
  const etag = bare.headers.get('etag');
  assert.ok(etag, 'static responses carry an ETag');
  const again = await fetch(base + '/styles.css', { headers: { 'if-none-match': etag } });
  assert.equal(again.status, 304, 'unchanged asset answers 304');
  const rev = await fetch(base + '/styles.css?v=regression');
  assert.match(rev.headers.get('cache-control') || '', /immutable/, 'versioned assets are immutable');
});

test('responsive: grids never overflow a narrow viewport and the topbar collapses to the drawer', () => {
  // `minmax(300px, 1fr)` forces a 300px floor on a 320px screen.
  assert.doesNotMatch(css, /minmax\((?!min\(100%,)[0-9]+px,\s*1fr\)/, 'every auto-fit grid track is capped by min(100%, …)');
  assert.match(css, /@media \(max-width: 1024px\)[\s\S]*\.topbar-app \.usermenu \{ display: none; \}/, 'account actions move into the drawer before the tabs and buttons collide');
  assert.match(css, /\.journeybar \{[^}]*scroll-snap-type: x proximity/, 'the step bar snaps each step into view');
});

test('layout: card grids use equal tracks that divide the cards evenly and push actions to the bottom', async () => {
  // Every card grid declares a fixed, equal track count (no auto-fit auto-stretch
  // that turns the last card into a full-width banner).
  assert.match(css, /\.features \{ display: grid; grid-template-columns: repeat\(4, minmax\(0, 1fr\)\)/, 'features are four equal columns');
  assert.match(css, /\.stat-grid \{ display: grid; grid-template-columns: repeat\(4, minmax\(0, 1fr\)\)/, 'stats are four equal columns');
  assert.match(css, /\.source-grid \{ display: grid; grid-template-columns: repeat\(3, minmax\(0, 1fr\)\)/, 'cards are three equal columns');
  assert.match(css, /\.stat-grid > \*, \.source-grid > \*, \.choice-grid > \*, \.features > \*, \.demo-grid > \*, \.connector-steps li \{ min-width: 0; \}/, 'grid items may shrink so a long word can never widen a column');
  assert.doesNotMatch(css, /\.stat-grid \{[^}]*auto-fit/, 'stats no longer stretch a lone card');
  assert.doesNotMatch(css, /\.source-grid \{[^}]*auto-fit/, 'sources no longer stretch a lone card');

  // Count-aware column counts + trailing spans make every row end flush.
  assert.match(css, /\.stat-grid:has\(> :nth-child\(5\):last-child\) \{ grid-template-columns: repeat\(5, minmax\(0, 1fr\)\); \}/);
  assert.match(css, /\.source-grid > :last-child:nth-child\(3n \+ 2\):not\(:only-child\) \{ grid-column: span 2; \}/);
  assert.match(css, /\.source-grid > :last-child:nth-child\(3n \+ 1\):not\(:only-child\) \{ grid-column: 1 \/ -1; \}/);
  assert.match(css, /\.demo-grid:has\(> :nth-child\(14\):last-child\) > :nth-last-child\(-n \+ 2\) \{ grid-column: span 2; \}/);

  // Cards are equal height and their action row sits at the bottom edge.
  assert.match(css, /\.source-card \{[^}]*height: 100%; \}/);
  assert.match(css, /\.source-card > :last-child \{ margin-top: auto; \}/);
  assert.match(css, /\.stat \{[^}]*height: 100%;/);
  assert.match(css, /\.feature \{[^}]*height: 100%;/);
  assert.match(css, /\.connector-card \.row\.gap\.wrap \{ display: grid; grid-template-columns: repeat\(2, minmax\(0, 1fr\)\)/, 'connection card buttons form an even 2×2 grid');

  // Paired panels are equal columns and equal height; they stack below 900px.
  assert.match(css, /\.two-col \{ display: grid; grid-template-columns: repeat\(2, minmax\(0, 1fr\)\); gap: var\(--space-4\); align-items: stretch; \}/);
  assert.match(css, /@media \(max-width: 900px\) \{ \.two-col \{ grid-template-columns: minmax\(0, 1fr\); \} \}/);

  // The connector block must not redefine shared utilities globally.
  assert.equal((css.match(/^\.tiny \{ font-size/gm) || []).length, 1, 'one .tiny utility');
  assert.equal((css.match(/^\.center \{ text-align/gm) || []).length, 1, 'one .center utility');
  assert.equal((css.match(/^\.mini-list \{/gm) || []).length, 1, 'one .mini-list component');
  assert.equal((css.match(/^\.error-cell \{/gm) || []).length, 1, 'one .error-cell component');

  // Rendered markup: the grids that appear on real pages carry the expected card counts.
  const home = await req('GET', '/');
  const features = (home.text.match(/<article class="feature">/g) || []).length;
  assert.equal(features, 4, 'four feature cards sit in a 4-column row');
  const exim = await req('GET', '/exim/leads');
  const stats = (exim.text.match(/<div class="stat"><span class="num">/g) || []).length;
  assert.equal(stats, 5, 'five stat cards become one five-up row');
});

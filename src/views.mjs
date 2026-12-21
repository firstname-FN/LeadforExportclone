// Server-rendered HTML views. Plain template strings + escaping; no client framework.

import { escapeHtml as e, safeHref } from './lib/security.mjs';
import { config } from './config.mjs';
import { assetUrl } from './lib/assets.mjs';
import { PROVIDERS } from './providers/index.mjs';

// Navigation is grouped by the user's journey: extract leads → buyer
// intelligence → trade hub. Every href and label is a route the app already
// had (nothing renamed, nothing removed); they are only organised into three
// journey tabs with a step bar underneath. On small screens the tabs fold
// into a <details> drawer (disclosure works with no JavaScript) that lists
// every page under the same journey headings, plus the account actions.
const NAV_GROUPS = [
  {
    id: 'leads', label: 'Lead extraction',
    href: '/dashboard',
    items: [
      ['/dashboard', 'Dashboard', 'grid'], ['/leads', 'Leads', 'users'],
      ['/platforms', 'Sources', 'database'], ['/demo', 'Demo data', 'play'],
    ],
    match: ['/dashboard', '/leads', '/jobs', '/platforms', '/demo'],
  },
  {
    id: 'exim', label: 'Buyer intelligence',
    href: '/exim',
    items: [
      ['/exim', 'EXIM CRM', 'briefcase'], ['/exim/leads', 'Buyers', 'building'], ['/exim/run', 'Buyers run', 'run'],
      ['/exim/runs', 'Run history', 'clock'], ['/exim/import', 'Import', 'upload'], ['/exim/tools', 'Lead tools', 'wrench'],
      ['/exim/tools/bulk', 'Bulk tools', 'layers'], ['/exim/directories', 'Directories', 'book'],
      ['/exim/lists', 'Saved lists', 'bookmark'], ['/exim/sources', 'Sources & rules', 'sliders'],
    ],
    match: ['/exim'],
  },
  {
    id: 'trade', label: 'Trade hub',
    href: '/trade',
    items: [
      ['/trade', 'Overview', 'globe'], ['/trade/fta', 'FTA & tariffs', 'percent'],
      ['/trade/missions', 'Embassies & missions', 'flag'], ['/trade/directories', 'Directories & associations', 'folder'],
      ['/trade/events', 'Events & tenders', 'calendar'], ['/trade/my', 'My saved & lookups', 'star'],
    ],
    match: ['/trade'],
  },
  {
    id: 'connectors', label: 'API connectors',
    href: '/connectors',
    items: [
      ['/connectors', 'My connectors', 'plug'], ['/connectors/new', 'Add connector', 'plus'],
      ['/connectors/runs', 'Run history', 'clock'], ['/connectors/guide', 'How it works', 'book'],
    ],
    match: ['/connectors'],
  },
];

// Inline SVG icon set for the hamburger menu. Decorative only (aria-hidden);
// the adjacent label is the accessible name. Paths are 24×24, stroke-based so
// they inherit the row colour in both light and dark themes.
const NAV_ICONS = {
  grid: '<rect x="3" y="3" width="7" height="7" rx="1.6"/><rect x="14" y="3" width="7" height="7" rx="1.6"/><rect x="3" y="14" width="7" height="7" rx="1.6"/><rect x="14" y="14" width="7" height="7" rx="1.6"/>',
  users: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>',
  database: '<ellipse cx="12" cy="5" rx="8" ry="3"/><path d="M4 5v6c0 1.66 3.58 3 8 3s8-1.34 8-3V5"/><path d="M4 11v6c0 1.66 3.58 3 8 3s8-1.34 8-3v-6"/>',
  play: '<circle cx="12" cy="12" r="9"/><path d="M10 8.5l6 3.5-6 3.5z"/>',
  briefcase: '<rect x="3" y="7" width="18" height="13" rx="2"/><path d="M8 7V5a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/><path d="M3 12h18"/>',
  building: '<rect x="4" y="3" width="16" height="18" rx="1.8"/><path d="M9 7h2M13 7h2M9 11h2M13 11h2M9 15h2M13 15h2"/>',
  run: '<path d="M7 4l12 8-12 8z"/>',
  clock: '<path d="M3 12a9 9 0 1 0 3-6.7"/><path d="M3 4v4h4"/><path d="M12 8v4l3 2"/>',
  upload: '<path d="M12 16V4"/><path d="M7 9l5-5 5 5"/><path d="M4 20h16"/>',
  wrench: '<path d="M14.7 6.3a4 4 0 0 0-5.4 5.4L3 18l3 3 6.3-6.3a4 4 0 0 0 5.4-5.4l-2.8 2.8-2-2 2.8-2.8z"/>',
  layers: '<path d="M12 3l9 5-9 5-9-5 9-5z"/><path d="M3 13l9 5 9-5"/>',
  book: '<path d="M4 5a2 2 0 0 1 2-2h13v18H6a2 2 0 0 1-2-2z"/><path d="M4 17a2 2 0 0 1 2-2h13"/>',
  bookmark: '<path d="M6 3h12v18l-6-4-6 4z"/>',
  sliders: '<path d="M4 6h16M4 12h16M4 18h16"/><circle cx="9" cy="6" r="2"/><circle cx="15" cy="12" r="2"/><circle cx="9" cy="18" r="2"/>',
  globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18"/><path d="M12 3a14 14 0 0 1 0 18a14 14 0 0 1 0-18z"/>',
  percent: '<path d="M5 19L19 5"/><circle cx="7.5" cy="7.5" r="2.5"/><circle cx="16.5" cy="16.5" r="2.5"/>',
  flag: '<path d="M5 21V4"/><path d="M5 4h12l-2 4 2 4H5"/>',
  folder: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
  calendar: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>',
  star: '<path d="M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z"/>',
  chevron: '<path d="M6 9l6 6 6-6"/>',
  menu: '<path d="M4 7h16M4 12h16M4 17h16"/>',
  plug: '<path d="M9 2v6"/><path d="M15 2v6"/><path d="M6 8h12v4a6 6 0 0 1-12 0z"/><path d="M12 18v4"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
};

function svgGlyph(key, cls = 'navglyph') {
  const body = NAV_ICONS[key];
  if (!body) return '';
  return `<span class="${cls}" aria-hidden="true"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" focusable="false">${body}</svg></span>`;
}

function initialsOf(name) {
  const parts = String(name || '').trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return 'LF';
  return (parts[0][0] + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase();
}

// Hrefs that can own the "current page" marker in the main nav: the three
// journey entry pages plus /exim/tools (which keeps its own top-level slot in
// the buyer-intelligence journey, matching the pre-journey behaviour).
const NAV_RESOLVE = ['/dashboard', '/leads', '/platforms', '/demo', '/exim', '/exim/tools', '/exim/tools/bulk', '/exim/directories', '/trade', '/connectors', '/connectors/new', '/connectors/runs', '/connectors/guide'];

function journeyFor(active) {
  if (!active) return null;
  return NAV_GROUPS.find((g) => g.match.some((m) => active === m || active.startsWith(`${m}/`))) || null;
}

/** Which link carries aria-current="page" for a given page path. */
function resolveActive(active) {
  return NAV_RESOLVE
    .filter((href) => active === href || active.startsWith(`${href}/`))
    .sort((a, b) => b.length - a.length)[0] || active;
}

// Journey tab: highlighted for any page inside the journey; carries
// aria-current="page" when it is the page the user is actually on.
function tabLink(group, activeHref, active) {
  const inJourney = journeyFor(active)?.id === group.id;
  const exact = activeHref === group.href;
  // EXIM sub-pages mark their own step in the journey bar instead, so the tab
  // itself only carries aria-current on the journey's entry page.
  return `<a href="${group.href}" class="${inJourney ? 'active' : ''}"${exact ? ' aria-current="page"' : ''}>${e(group.label)}</a>`;
}

// Step bar under the header for the lead-extraction and buyer-intelligence
// journeys. The trade hub keeps its own section tabs (.trade-tabs).
function journeySubnav(active, activeHref) {
  const journey = journeyFor(active);
  // Trade hub and API connectors keep their own section tabs instead.
  if (!journey || journey.id === 'trade' || journey.id === 'connectors') return '';
  return `<nav class="journeybar" aria-label="${e(journey.label)} pages">
    <span class="journey-label">${e(journey.label)}</span>
    <div class="journey-links">${journey.items.map(([href, label]) => {
      const here = activeHref === href || active === href || active.startsWith(`${href}/`);
      // The journey tab already carries aria-current for the journey's entry
      // page; every other step carries it here, so exactly one link is current.
      const current = activeHref === href && href !== journey.href;
      return `<a href="${href}" class="${here ? 'active' : ''}"${current ? ' aria-current="page"' : ''}>${e(label)}</a>`;
    }).join('')}</div>
  </nav>`;
}

function navLink([href, label, icon], activeHref, extraClass = '') {
  const on = activeHref === href;
  const cls = `${extraClass}${on ? ' active' : ''}`.trim();
  return `<a href="${href}"${cls ? ` class="${cls}"` : ''}${on ? ' aria-current="page"' : ''}>${icon ? svgGlyph(icon) : ''}<span class="navlabel">${e(label)}</span></a>`;
}

// One category inside the hamburger menu. A native <details> so it open/closes
// with no JavaScript; `name` makes the set an exclusive accordion in modern
// browsers, and nav.js supplies the same behaviour where `name` is unsupported.
// Only the category that holds the current page starts expanded.
function drawerGroup(group, activeHref, openId) {
  const open = group.id === openId;
  return `<details class="navgroup" name="navgroup"${open ? ' open' : ''}>
            <summary class="navgroup-title">
              <span class="navgroup-label">${e(group.label)}</span>
              <span class="navcount" aria-label="${group.items.length} pages">${group.items.length}</span>
              ${svgGlyph('chevron', 'navgroup-chevron')}
            </summary>
            <div class="navgroup-links">${group.items.map((item) => navLink(item, activeHref, 'drawer-link')).join('')}</div>
          </details>`;
}

export function breadcrumb(items = []) {
  if (!items.length) return '';
  const last = items.length - 1;
  return `<nav class="crumb" aria-label="Breadcrumb"><ol class="crumb-list">${items.map((it, i) => i === last
    ? `<li aria-current="page">${e(it.label)}</li>`
    : `<li><a href="${e(it.href)}">${e(it.label)}</a><span aria-hidden="true"> / </span></li>`).join('')}</ol></nav>`;
}

export function emptyState({ icon = '∅', title, body = '', action = '', tone = '' }) {
  return `<div class="empty-state${tone ? ` ${tone}` : ''}">
    <span class="empty-title"><span class="empty-icon" aria-hidden="true">${e(icon)}</span>${e(title)}</span>
    ${body ? `<p>${body}</p>` : ''}
    ${action ? `<div class="row gap wrap">${action}</div>` : ''}
  </div>`;
}

export function filterChip(label, href) {
  return `<a class="filter-chip" href="${e(href)}" title="Remove ${e(label)} filter">${e(label)} <span class="x" aria-hidden="true">×</span><span class="sr-only"> (remove filter)</span></a>`;
}

export function themeToggle() {
  return `<button type="button" class="btn ghost small theme-toggle" data-theme-toggle aria-pressed="false" aria-label="Switch to dark theme" title="Switch theme"><span class="ico" aria-hidden="true">☾</span><span class="sr-only">Toggle dark theme</span></button>`;
}

// Sortable column header: link keeps current filters, aria-sort reflects server state.
export function sortLink({ basePath, params = {}, key, label, sort = '', dir = 'asc' }) {
  const active = sort === key;
  const nextDir = active && dir === 'asc' ? 'desc' : 'asc';
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== '') p.set(k, v);
  p.set('sort', key);
  p.set('dir', nextDir);
  const ariaSort = active ? (dir === 'asc' ? 'ascending' : 'descending') : 'none';
  const indicator = active ? (dir === 'asc' ? '↑' : '↓') : '';
  return `<th scope="col" aria-sort="${ariaSort}"><a class="sort-link" href="${e(basePath)}?${e(p.toString())}" title="Sort by ${e(label)}${active ? ` (currently ${ariaSort}; click for ${nextDir === 'asc' ? 'ascending' : 'descending'})` : ''}">${e(label)}${indicator ? ` <span class="sort-ind" aria-hidden="true">${indicator}</span>` : ''}</a></th>`;
}

export function layout({ title, user, body, active = '', scripts = [] }) {
  // Longest NAV prefix wins, so sub-pages (/exim/runs/4) keep their section
  // highlighted and still expose aria-current="page".
  const activeHref = resolveActive(active);
  // The category that contains the current page starts expanded; if the page
  // is not inside any journey (e.g. a job detail) the first category opens.
  const openGroupId = journeyFor(active)?.id || NAV_GROUPS[0].id;
  const nav = user ? `
    <nav class="mainnav" aria-label="Main">
      ${NAV_GROUPS.map((g) => tabLink(g, activeHref, active)).join('')}
    </nav>
    <details class="navdrawer">
      <summary class="btn ghost small navdrawer-toggle"><span class="ico" aria-hidden="true">☰</span><span>Menu</span></summary>
      <div class="navdrawer-panel">
        <div class="navdrawer-inner">
          <div class="navprofile">
            <span class="navavatar" aria-hidden="true">${e(initialsOf(user.name))}</span>
            <span class="navprofile-text">
              <strong class="navprofile-name">${e(user.name)}</strong>
              <span class="navprofile-sub">${e(user.email || 'Signed in')}</span>
            </span>
            ${themeToggle()}
          </div>
          <nav aria-label="Main (mobile)" class="navdrawer-nav">
            ${NAV_GROUPS.map((g) => drawerGroup(g, activeHref, openGroupId)).join('')}
          </nav>
          <div class="navdrawer-account">
            <form method="post" action="/logout" class="inline"><button class="btn ghost small block" type="submit">Sign out</button></form>
          </div>
        </div>
      </div>
    </details>
    <div class="usermenu">
      <span class="who">${e(user.name)}</span>
      ${themeToggle()}
      <form method="post" action="/logout" class="inline"><button class="btn ghost small" type="submit">Sign out</button></form>
    </div>` : `
    <div class="usermenu">
      <a class="btn ghost small" href="/login">Sign in</a>
      <a class="btn primary small" href="/register">Create account</a>
      ${themeToggle()}
    </div>`;

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${e(title)} · LeadForge</title>
  <script src="${assetUrl('/theme.js')}"></script>
  <link rel="stylesheet" href="${assetUrl('/styles.css')}">
  <link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Crect width='32' height='32' rx='8' fill='%232563eb'/%3E%3Cpath d='M9 22V10h9v3h-6v6h5v3H9zm11 0V10h3v9h4v3h-7z' fill='white'/%3E%3C/svg%3E">
</head>
<body>
  <a class="skip-link" href="#main">Skip to content</a>
  <header class="topbar${user ? ' topbar-app' : ''}">
    <a class="brand" href="${user ? '/dashboard' : '/'}">
      <span class="brand-mark">LF</span>
      <span class="brand-text">Lead<span>Forge</span></span>
    </a>
    ${nav}
  </header>
  ${user ? journeySubnav(active, activeHref) : ''}
  <main id="main" class="page ${active === '/login' || active === '/register' ? 'auth-page' : ''}" tabindex="-1">
    ${body}
  </main>
  <footer class="sitefoot">
    <span>LeadForge ${e(config.version)} — universal lead extractor. Free &amp; unlimited: no payment, no credits, no subscriptions.</span>
    <span class="muted">Only extract data you are authorized to access, and respect each site's terms and robots.txt.</span>
  </footer>
  <script src="${e(assetUrl('/nav.js'))}" defer></script>
  ${scripts.map((src) => `<script src="${e(assetUrl(src))}" defer></script>`).join('\n')}
</body>
</html>`;
}

export function landingPage(user) {
  const body = `
    <section class="hero">
      <p class="eyebrow">Universal lead extractor · CSV export · Evidence-first</p>
      <h1>Paste a link. Get structured leads.</h1>
      <p class="lede">
        LeadForge turns Apollo.io, Hunter.io, Snov.io, Lusha, Prospeo, Outscraper, Volza, Dollar Business,
        LinkedIn, Crunchbase, ZoomInfo, RocketReach, company websites and directories into clean,
        deduplicated contact, company and social-profile records — and exports them to CSV or JSON.
      </p>
      <div class="cta-row">
        ${user
          ? `<a class="btn primary" href="/dashboard">Open dashboard</a><a class="btn ghost" href="/demo">Run a demo extraction</a>`
          : `<a class="btn primary" href="/register">Create your free account</a><a class="btn ghost" href="/login">Sign in</a>`}
      </div>
      <div class="free-banner">
        <strong>No payment method. No credits. No paywall.</strong>
        <span>Every feature is unlocked for every account: unlimited URL lines, unlimited exports, unlimited stored leads.</span>
      </div>
    </section>

    <section class="features">
      <article class="feature">
        <h3>Any source, one pipeline</h3>
        <p>Paste URLs, raw JSON from a portal's API, saved HTML pages, CSVs or vCards. The extractor detects the shape and normalizes everything into the same lead schema.</p>
      </article>
      <article class="feature">
        <h3>People, companies, socials, trade data</h3>
        <p>Names, titles, seniority, emails (with type), phones in E.164, LinkedIn/X/GitHub/Instagram and other profiles, company domain, industry, size, revenue, funding, technologies, HS codes, shipment values and more.</p>
      </article>
      <article class="feature">
        <h3>Evidence for every field</h3>
        <p>Each value records how it was found — which method, where in the document, the snippet and a confidence score — so you can audit any row before you use it.</p>
      </article>
      <article class="feature">
        <h3>Respectful by design</h3>
        <p>Public pages only: robots.txt is honored, requests are rate-limited per host, private network addresses are blocked, and login walls or access-denied responses are reported — never bypassed.</p>
      </article>
    </section>

    <section class="sources-strip">
      <h2>Recognised sources</h2>
      <ul class="chips">
        ${Object.entries(PROVIDERS).filter(([k]) => !['demo', 'text', 'api'].includes(k)).map(([k, p]) => `<li class="chip">${e(p.name)}</li>`).join('')}
      </ul>
    </section>

    <section class="how">
      <h2>How it works</h2>
      <ol class="steps">
        <li><strong>Paste.</strong> One link per line — a profile page, directory listing, company site, or the JSON response from a portal you can already access.</li>
        <li><strong>Extract.</strong> The job runs in the background. Contact details, company info, social profiles and any provider-specific fields are mapped into one schema with an evidence trail.</li>
        <li><strong>Export.</strong> Download CSV (Excel-safe), CSV with evidence, or full JSON. Search and filter leads first if you like.</li>
      </ol>
    </section>
  `;
  return layout({ title: 'Universal lead extractor', user, body });
}

export function authPage({ mode, error = '', next = '', embedded = '' }) {
  const isLogin = mode === 'login';
  // Map the server's error message to the field it belongs to, so the control
  // gets aria-invalid + aria-describedby (WCAG 3.3.1) instead of a bare banner.
  const fieldForError = (msg) => {
    if (!msg) return '';
    const m = msg.toLowerCase();
    if (m.includes('do not match') || m.includes('confirm')) return 'confirm';
    if (m.includes('password')) return 'password';
    if (m.includes('email')) return 'email';
    if (m.includes('name')) return 'name';
    return '';
  };
  const errorField = fieldForError(error);
  const errAttr = (field) => errorField === field
    ? ` aria-invalid="true" aria-describedby="auth-error"`
    : '';
  const body = `
    <div class="auth-card">
      <div class="auth-head">
        <span class="brand-mark large">LF</span>
        <h1>${isLogin ? 'Welcome back' : 'Create your account'}</h1>
        <p class="muted">${isLogin ? 'Sign in to continue to LeadForge.' : 'Free forever. No payment details requested — ever.'}</p>
      </div>
      ${error ? `<div class="alert error" id="auth-error" role="alert" tabindex="-1"><strong>${isLogin ? 'Could not sign you in.' : 'Could not create the account.'}</strong> ${e(error)}${errorField ? ` <a class="link" href="#${errorField}">Go to the ${errorField} field ↓</a>` : ''}</div>` : ''}
      <form method="post" action="${isLogin ? '/login' : '/register'}" class="stack" autocomplete="on" novalidate>
        ${next ? `<input type="hidden" name="next" value="${e(next)}">` : ''}
        ${embedded ? `<input type="hidden" name="embedded" value="${e(embedded)}">` : ''}
        ${isLogin ? '' : `
        <label for="name">Full name<span class="hint">As it should appear on exports</span>
          <input id="name" name="name" type="text" required maxlength="120" autocomplete="name" placeholder="Priya Sharma"${errAttr('name')}></label>
        <label for="company">Company name <span class="hint">Optional</span>
          <input id="company" name="company" type="text" maxlength="120" autocomplete="organization" placeholder="Northstar Robotics"></label>`}
        <label for="email">Email address
          <input id="email" name="email" type="email" required autocomplete="email" placeholder="you@company.com"${errAttr('email')}></label>
        ${isLogin ? '' : `<label for="phone">Phone number <span class="hint">Optional</span>
          <input id="phone" name="phone" type="tel" maxlength="40" autocomplete="tel" placeholder="+91 98220 44112"></label>`}
        <label for="password">Password${isLogin ? '' : '<span class="hint">At least 8 characters</span>'}
          <input id="password" name="password" type="password" required minlength="${isLogin ? '1' : '8'}" autocomplete="${isLogin ? 'current-password' : 'new-password'}" placeholder="${isLogin ? 'Your password' : 'At least 8 characters'}"${errAttr('password')}></label>
        ${isLogin ? '' : `<label for="confirm">Confirm password
          <input id="confirm" name="confirm" type="password" required minlength="8" autocomplete="new-password" placeholder="Repeat your password"${errAttr('confirm')}></label>`}
        <button class="btn primary block" type="submit">${isLogin ? 'Sign in' : 'Create free account'}</button>
      </form>
      <p class="auth-alt">
        ${isLogin
          ? `Don't have an account? <a href="/register${next ? `?next=${encodeURIComponent(next)}` : ''}">Create one</a>`
          : `Already have an account? <a href="/login${next ? `?next=${encodeURIComponent(next)}` : ''}">Sign in</a>`}
      </p>
      <p class="tiny muted">No card required · No billing code exists in this app · Accounts live in your local SQLite database.</p>
    </div>
  `;
  return layout({ title: isLogin ? 'Sign in' : 'Create account', user: null, body, active: isLogin ? '/login' : '/register' });
}

export function dashboardPage({ user, stats, platforms }) {
  const recentLeads = stats.recent || [];
  const body = `
    <section class="page-head">
      <div>
        <h1>Dashboard</h1>
        <p class="muted">Paste links or payloads below. Extraction runs in the background and leads are stored instantly.</p>
      </div>
      <div class="plan-pill" title="Every feature is unlocked">
        <span class="dot"></span> Unlimited plan · ₹0 / $0 · no payment required
      </div>
    </section>

    <section class="stat-grid">
      <div class="stat"><span class="num">${stats.leads}</span><span class="lbl">Leads stored</span></div>
      <div class="stat"><span class="num">${stats.withEmail}</span><span class="lbl">With email</span></div>
      <div class="stat"><span class="num">${stats.withPhone}</span><span class="lbl">With phone</span></div>
      <div class="stat"><span class="num">${stats.jobs}</span><span class="lbl">Extraction jobs</span>${stats.activeJobs ? `<span class="badge live">${stats.activeJobs} running</span>` : ''}</div>
    </section>

    <section class="panel extract-panel">
      <h2>New extraction</h2>
      <form id="extract-form" class="stack" data-async="job">
        <label class="field-label" for="job-name">Job name <span class="muted">(optional)</span></label>
        <input id="job-name" name="name" type="text" maxlength="120" placeholder="e.g. Pune exporters — Apollo batch">

        <label class="field-label" for="job-text">Paste URLs, JSON, HTML, CSV or vCard — one item per line</label>
        <textarea id="job-text" name="text" rows="9" required spellcheck="false"
          placeholder="https://www.linkedin.com/in/jane-doe-ops
https://www.apollo.io/people/...
demo://apollo-contacts
demo://directory-listing
{&quot;email&quot;:&quot;priya@example.com&quot;,&quot;name&quot;:&quot;Priya Sharma&quot;,&quot;company&quot;:&quot;Northstar Robotics&quot;}"></textarea>

        <div class="row between wrap">
          <div class="quick-fill" aria-label="Quick demo inputs">
            <span class="muted small">Try:</span>
            <button type="button" class="chip-btn" data-fill="demo://apollo-contacts">Apollo JSON</button>
            <button type="button" class="chip-btn" data-fill="demo://hunter-domain-search">Hunter</button>
            <button type="button" class="chip-btn" data-fill="demo://linkedin-profile">LinkedIn profile</button>
            <button type="button" class="chip-btn" data-fill="demo://directory-listing">Directory</button>
            <button type="button" class="chip-btn" data-fill="demo://volza-shipments">Volza shipments</button>
            <button type="button" class="chip-btn" data-fill="demo://company-website">Company site (crawl)</button>
          </div>
          <button class="btn primary" type="submit" id="extract-submit">Extract leads</button>
        </div>
      </form>
      <form id="upload-form" class="row between wrap upload-row" data-async="upload" enctype="multipart/form-data">
        <label class="file-label">…or upload a saved response / export
          <input type="file" name="file" id="upload-file" accept=".json,.csv,.tsv,.html,.htm,.vcf,.txt">
        </label>
        <button class="btn ghost" type="submit" id="upload-submit">Upload &amp; extract</button>
      </form>
      <div id="extract-status" class="status-line" aria-live="polite"></div>
    </section>

    <div class="two-col">
      <section class="panel">
        <div class="panel-head"><h2>Recent leads</h2><a class="link" href="/leads">View all →</a></div>
        ${recentLeads.length ? `
        <div class="table-wrap">
          <table class="data compact">
            <thead><tr><th scope="col">Name</th><th scope="col">Title</th><th scope="col">Company</th><th scope="col">Email</th><th scope="col">Source</th></tr></thead>
            <tbody>
              ${recentLeads.map((l) => `<tr>
                <td><a href="/leads/${l.id}">${e(l.name || '—')}</a></td>
                <td>${e(l.title || '—')}</td>
                <td>${e(l.company || '—')}</td>
                <td>${l.email ? `<span class="mono">${e(l.email)}</span>` : '—'}</td>
                <td><span class="pill">${e(l.platform || '')}</span></td>
              </tr>`).join('')}
            </tbody>
          </table>
        </div>` : emptyState({ icon: '↗', title: 'No leads yet', body: 'Paste a demo input above and LeadForge will extract, dedupe and store the contacts here.', action: '<button type="button" class="btn ghost small" data-fill-into="#job-text" data-fill="demo://apollo-contacts">Load a demo input</button>' })}
      </section>

      <section class="panel">
        <div class="panel-head"><h2>Sources</h2><a class="link" href="/platforms">All sources →</a></div>
        <ul class="mini-list">
          ${(stats.byPlatform || []).map((p) => `<li><span class="pill">${e(p.platform)}</span><span class="muted">${p.n} lead${p.n === 1 ? '' : 's'}</span></li>`).join('') || '<li class="muted">Nothing extracted yet.</li>'}
        </ul>
        <div class="panel-head spaced"><h2>Top companies</h2></div>
        <ul class="mini-list">
          ${(stats.topCompanies || []).map((c) => `<li><span>${e(c.company)}</span><span class="muted">${c.n}</span></li>`).join('') || '<li class="muted">—</li>'}
        </ul>
      </section>
    </div>

    <section class="panel">
      <div class="panel-head"><h2>Jobs</h2><a class="link" href="/api/jobs" target="_blank" rel="noopener">JSON</a></div>
      <div id="jobs-table" data-jobs-table aria-live="polite">
        <div class="skeleton row-line"></div><div class="skeleton row-line short"></div>
      </div>
    </section>
  `;
  void platforms;
  return layout({ title: 'Dashboard', user, body, active: '/dashboard', scripts: ['/confirm.js', '/app.js'] });
}

export function jobPage({ user, job }) {
  const active = ['pending', 'running'].includes(job.status);
  const statusClass = job.status === 'completed' ? 'ok' : job.status === 'failed' ? 'bad' : job.status === 'partial' ? 'warn' : 'live';
  const body = `
    <section class="page-head">
      <div>
        ${breadcrumb([{ href: '/dashboard', label: 'Dashboard' }, { label: `Job #${job.id}` }])}
        <h1>${e(job.name)}</h1>
        <p class="muted">Created ${e(job.created_at)}${job.finished_at ? ` · finished ${e(job.finished_at)}` : ''}</p>
      </div>
      <div class="row gap">
        <span class="status-badge ${statusClass}" data-job-status="${e(job.status)}">${e(job.status)}</span>
        ${job.lead_count ? `<a class="btn primary" href="/api/export?format=csv&job_id=${job.id}">Download CSV</a>` : ''}
        ${job.lead_count ? `<a class="btn ghost" href="/api/export?format=json&job_id=${job.id}">JSON</a>` : ''}
      </div>
    </section>

    <section class="stat-grid four">
      <div class="stat"><span class="num">${job.total}</span><span class="lbl">Inputs</span></div>
      <div class="stat"><span class="num">${job.completed}</span><span class="lbl">Completed</span></div>
      <div class="stat"><span class="num">${job.failed}</span><span class="lbl">Failed</span></div>
      <div class="stat"><span class="num">${job.lead_count}</span><span class="lbl">Leads extracted</span></div>
    </section>

    ${job.error ? `<div class="alert error">${e(job.error)}</div>` : ''}

    <section class="panel" data-job-poll="${active ? job.id : ''}">
      <h2>Inputs</h2>
      <div class="table-wrap">
        <table class="data compact">
          <thead><tr><th scope="col">#</th><th scope="col">Input</th><th scope="col">Kind</th><th scope="col">Status</th><th scope="col">Detail</th></tr></thead>
          <tbody>
            ${job.items.map((it) => `<tr>
              <td>${it.line_no}</td>
              <td class="mono clip">${e(it.input_preview)}</td>
              <td><span class="pill">${e(it.kind || '')}</span></td>
              <td><span class="status-badge ${it.status === 'done' ? 'ok' : it.status === 'failed' ? 'bad' : 'live'}">${e(it.status)}</span></td>
              <td class="error-cell">${it.error ? e(it.error) : ''}</td>
            </tr>`).join('')}
          </tbody>
        </table>
      </div>
      ${active ? '<p class="muted small" id="job-progress-note">Extraction in progress — this page refreshes automatically.</p>' : ''}
    </section>

    <section class="panel">
      <div class="panel-head">
        <h2>Leads from this job</h2>
        ${job.lead_count ? `<div class="row gap">
          <a class="link" href="/leads?job_id=${job.id}">Open in Leads →</a>
        </div>` : ''}
      </div>
      <div data-job-leads="${job.id}" aria-live="polite">
        ${active
          ? '<p class="muted small">Leads will appear here as each input finishes.</p><div class="skeleton row-line"></div><div class="skeleton row-line short"></div>'
          : (job.lead_count
            ? '<div class="skeleton row-line"></div><div class="skeleton row-line short"></div>'
            : emptyState({ icon: '∅', title: 'No leads came out of this job', body: 'Every input was either rejected by the lead gate (no email, phone or website) or failed to extract. Check the input table above for the reason.', action: '<a class="btn ghost small" href="/dashboard">Try another input</a>' }))}
      </div>
    </section>
  `;
  return layout({ title: `Job #${job.id}`, user, body, active: '/dashboard', scripts: ['/app.js'] });
}

export function leadsPage({ user, leads, total, filters, jobId, connectorPlatforms = [] }) {
  const sort = filters.sort || '';
  const dir = filters.dir === 'desc' ? 'desc' : 'asc';
  const sortBase = { q: filters.q, platform: filters.platform, job_id: jobId };
  const chips = [];
  if (filters.q) chips.push(filterChip(`Search: “${filters.q}”`, `/leads?${new URLSearchParams({ ...(filters.platform ? { platform: filters.platform } : {}), ...(jobId ? { job_id: jobId } : {}) })}`));
  if (jobId) chips.push(filterChip(`Job #${jobId}`, `/leads?${new URLSearchParams({ ...(filters.q ? { q: filters.q } : {}), ...(filters.platform ? { platform: filters.platform } : {}) })}`));
  if (filters.platform) chips.push(filterChip(`Source: ${PROVIDERS[filters.platform]?.name || filters.platform}`, `/leads?${new URLSearchParams({ ...(filters.q ? { q: filters.q } : {}), ...(jobId ? { job_id: jobId } : {}) })}`));
  if (sort) chips.push(filterChip(`Sorted by ${sort} (${dir === 'desc' ? 'desc' : 'asc'})`, `/leads?${new URLSearchParams({ ...(filters.q ? { q: filters.q } : {}), ...(filters.platform ? { platform: filters.platform } : {}), ...(jobId ? { job_id: jobId } : {}) })}`));
  const activeChips = chips.join('');
  const filtered = Boolean(filters.q || filters.platform || jobId);
  const body = `
    <section class="page-head">
      <div>
        <h1>Leads</h1>
        <p class="muted">${total} lead${total === 1 ? '' : 's'} stored${jobId ? ` in job #${e(jobId)}` : ''}.</p>
      </div>
      <div class="row gap wrap">
        <a class="btn primary" href="/api/export?format=csv${filters.q ? `&q=${encodeURIComponent(filters.q)}` : ''}${filters.platform ? `&platform=${encodeURIComponent(filters.platform)}` : ''}${jobId ? `&job_id=${jobId}` : ''}">Export CSV</a>
        <a class="btn ghost" href="/api/export?format=csv-evidence${jobId ? `&job_id=${jobId}` : ''}">CSV + evidence</a>
        <a class="btn ghost" href="/api/export?format=json${jobId ? `&job_id=${jobId}` : ''}">JSON</a>
      </div>
    </section>

    <section class="panel">
      <form method="get" action="/leads" class="filter-bar" role="search" aria-label="Filter leads">
        ${jobId ? `<input type="hidden" name="job_id" value="${e(jobId)}">` : ''}
        <label class="sr-only" for="leads-q">Search leads</label>
        <input id="leads-q" type="search" name="q" value="${e(filters.q || '')}" placeholder="Search name, email, company, title, location, phone…">
        <label class="sr-only" for="leads-platform">Source</label>
        <select id="leads-platform" name="platform">
          <option value="">All sources</option>
          ${Object.entries(PROVIDERS).map(([k, p]) => `<option value="${e(k)}" ${filters.platform === k ? 'selected' : ''}>${e(p.name)}</option>`).join('')}
          ${connectorPlatforms.length ? `<optgroup label="Your API connectors">${connectorPlatforms.map((c) => `<option value="${e(c.platform)}" ${filters.platform === c.platform ? 'selected' : ''}>${e(c.label)}</option>`).join('')}</optgroup>` : ''}
          ${filters.platform && filters.platform.startsWith('connector:') && !connectorPlatforms.some((c) => c.platform === filters.platform) ? `<option value="${e(filters.platform)}" selected>${e(filters.platform)}</option>` : ''}
        </select>
        <button class="btn" type="submit">Apply filters</button>
        ${filters.q || filters.platform || jobId ? `<a class="btn ghost" href="/leads">Clear all</a>` : ''}
      </form>
      ${activeChips ? `<div class="filter-chips" aria-label="Active filters"><span>Active filters:</span>${activeChips}<span class="muted" aria-live="polite">Showing ${leads.length} of ${total} lead${total === 1 ? '' : 's'}</span></div>` : (leads.length ? `<p class="tiny muted" aria-live="polite">Showing ${leads.length} of ${total} lead${total === 1 ? '' : 's'}.</p>` : '')}

      ${leads.length ? `
      <div class="table-wrap">
        <table class="data">
          <thead>
            <tr>
              <th scope="col"><input type="checkbox" id="select-all" aria-label="Select all leads on this page"></th>
              ${sortLink({ basePath: '/leads', params: sortBase, key: 'name', label: 'Name', sort, dir })}
              ${sortLink({ basePath: '/leads', params: sortBase, key: 'title', label: 'Title', sort, dir })}
              ${sortLink({ basePath: '/leads', params: sortBase, key: 'company', label: 'Company', sort, dir })}
              ${sortLink({ basePath: '/leads', params: sortBase, key: 'email', label: 'Email', sort, dir })}
              <th scope="col">Phone</th><th scope="col">LinkedIn</th>
              ${sortLink({ basePath: '/leads', params: sortBase, key: 'location', label: 'Location', sort, dir })}
              ${sortLink({ basePath: '/leads', params: sortBase, key: 'platform', label: 'Source', sort, dir })}
              <th scope="col"><span class="sr-only">Actions</span></th>
            </tr>
          </thead>
          <tbody>
            ${leads.map((l) => `<tr data-lead-row="${l.id}">
              <td><input type="checkbox" class="row-check" value="${l.id}" aria-label="Select lead ${l.id}"></td>
              <td><a href="/leads/${l.id}"><strong>${e(l.name || '—')}</strong></a></td>
              <td>${e(l.title || '—')}</td>
              <td>${e(l.company || '—')}</td>
              <td>${l.email ? `<span class="mono">${e(l.email)}</span>` : '—'}</td>
              <td class="mono">${e(l.phone || '—')}</td>
              <td>${l.linkedin ? `<a href="${e(safeHref(l.linkedin))}" target="_blank" rel="noopener noreferrer">profile ↗</a>` : '—'}</td>
              <td>${e(l.location || '—')}</td>
              <td><span class="pill">${e(l.platform || '')}</span></td>
              <td><button class="btn ghost small danger" data-delete-lead="${l.id}">Delete</button></td>
            </tr>`).join('')}
          </tbody>
        </table>
      </div>
      <div class="bulk-bar">
        <button class="btn ghost small danger" id="delete-selected">Delete selected</button>
      </div>` : filtered
        ? emptyState({ icon: '⌕', title: 'No leads match these filters', body: `Nothing matches ${filters.q ? `“${e(filters.q)}”` : 'the current filter'}${filters.platform ? ` in ${e(PROVIDERS[filters.platform]?.name || filters.platform)}` : ''}${jobId ? ` under job #${e(jobId)}` : ''}. Try a shorter search term or clear a filter.`, action: `<a class="btn primary small" href="/leads">Clear filters</a><a class="btn ghost small" href="/dashboard">Run an extraction</a>` })
        : emptyState({ icon: '↗', title: 'No leads stored yet', body: 'Run an extraction from the dashboard and extracted contacts will show up here.', action: '<a class="btn primary small" href="/dashboard">Go to dashboard</a>' })}
    </section>
  `;
  return layout({ title: 'Leads', user, body, active: '/leads', scripts: ['/confirm.js', '/app.js'] });
}

export function leadPage({ user, lead }) {
  const data = JSON.parse(lead.data);
  const evidence = JSON.parse(lead.evidence || '[]');
  const warnings = JSON.parse(lead.warnings || '[]');
  const socials = data.socials || {};
  const custom = data.custom || {};

  const fieldRow = (label, value) => {
    if (value === null || value === undefined || value === '' || (Array.isArray(value) && !value.length)) return '';
    const rendered = Array.isArray(value)
      ? value.map((v) => `<span class="tag">${e(typeof v === 'object' ? JSON.stringify(v) : String(v))}</span>`).join(' ')
      : /^https?:\/\//.test(String(value))
        ? `<a href="${e(safeHref(value))}" target="_blank" rel="noopener noreferrer">${e(String(value))}</a>`
        : `<span class="${/^(email|phone)$/.test(label) ? 'mono' : ''}">${e(String(value))}</span>`;
    return `<div class="kv"><dt>${e(label)}</dt><dd>${rendered}</dd></div>`;
  };

  const evidenceRows = evidence.map((ev) => `<tr>
    <td><span class="pill">${e(ev.field)}</span></td>
    <td class="mono clip">${e(typeof ev.value === 'object' ? JSON.stringify(ev.value) : String(ev.value ?? ''))}</td>
    <td>${e(ev.method || '')}</td>
    <td class="mono small">${e(ev.locator || '')}</td>
    <td class="snippet">${ev.snippet ? e(ev.snippet) : ''}</td>
    <td><span class="conf" title="confidence ${Math.round((ev.confidence || 0) * 100)}%" role="img" aria-label="confidence ${Math.round((ev.confidence || 0) * 100)} percent"><span style="--conf:${Math.max(0, Math.min(100, Math.round((ev.confidence || 0) * 100)))}%"></span></span></td>
  </tr>`).join('');

  const body = `
    <section class="page-head">
      <div>
        ${breadcrumb([{ href: '/leads', label: 'Leads' }, { label: `Lead #${lead.id}` }])}
        <h1>${e(lead.name || lead.company || lead.email || 'Lead')}</h1>
        <p class="muted">${e(lead.title || '')}${lead.title && lead.company ? ' · ' : ''}${e(lead.company || '')}</p>
      </div>
      <div class="row gap">
        <span class="pill">${e(lead.platform || '')}</span>
        <span class="pill">completeness ${e(String(data.completeness ?? '—'))}%</span>
        <button class="btn ghost small danger" data-delete-lead="${lead.id}" data-after-delete="/leads">Delete</button>
      </div>
    </section>

    ${warnings.length ? `<div class="alert warn"><strong>Warnings:</strong> ${warnings.map(e).join(' · ')}</div>` : ''}

    <div class="two-col">
      <section class="panel">
        <h2>Contact &amp; profile</h2>
        <dl class="kv-list">
          ${fieldRow('name', data.name)}
          ${fieldRow('first_name', data.first_name)}
          ${fieldRow('last_name', data.last_name)}
          ${fieldRow('title', data.title)}
          ${fieldRow('seniority', data.seniority)}
          ${fieldRow('department', data.department)}
          ${fieldRow('email', data.email)}
          ${data.emails?.length > 1 ? fieldRow('all_emails', data.emails.map((x) => x.email)) : ''}
          ${fieldRow('phone', data.phone)}
          ${data.phones?.length > 1 ? fieldRow('all_phones', data.phones.map((x) => x.phone)) : ''}
          ${fieldRow('location', data.location)}
          ${fieldRow('linkedin', data.socials?.linkedin)}
          ${Object.entries(socials).filter(([k]) => k !== 'linkedin').map(([k, v]) => fieldRow(`social_${k}`, v)).join('')}
          ${fieldRow('website', data.website)}
          ${fieldRow('skills', data.skills)}
          ${fieldRow('technologies', data.technologies)}
          ${fieldRow('experience', (data.experience || []).map((x) => [x.title, x.company, x.duration].filter(Boolean).join(' @ ')))}
          ${fieldRow('education', (data.education || []).map((x) => [x.degree, x.school].filter(Boolean).join(', ')))}
          ${fieldRow('description', data.description)}
        </dl>
      </section>

      <section class="panel">
        <h2>Company</h2>
        <dl class="kv-list">
          ${fieldRow('company', data.company)}
          ${fieldRow('company_domain', data.company_domain)}
          ${fieldRow('industry', data.industry)}
          ${fieldRow('website', data.website)}
          ${fieldRow('description', data.description)}
        </dl>
        ${Object.keys(custom).length ? `
        <h3 class="sub">Extra fields discovered</h3>
        <dl class="kv-list">
          ${Object.entries(custom).map(([k, v]) => fieldRow(k, v)).join('')}
        </dl>` : ''}
        <h3 class="sub">Source</h3>
        <dl class="kv-list">
          ${fieldRow('source_url', lead.source_url)}
          ${fieldRow('platform', lead.platform)}
          ${fieldRow('extracted_at', data.extracted_at)}
          ${fieldRow('job_id', lead.job_id)}
        </dl>
      </section>
    </div>

    <section class="panel">
      <div class="panel-head"><h2>Evidence trail</h2><span class="muted small">${evidence.length} field observation${evidence.length === 1 ? '' : 's'}</span></div>
      ${evidence.length ? `
      <div class="table-wrap">
        <table class="data compact">
          <thead><tr><th scope="col">Field</th><th scope="col">Value</th><th scope="col">Method</th><th scope="col">Locator</th><th scope="col">Snippet</th><th scope="col">Confidence</th></tr></thead>
          <tbody>${evidenceRows}</tbody>
        </table>
      </div>` : emptyState({ icon: '∅', title: 'No evidence records for this lead', body: 'Evidence is captured when a field is found in HTML, JSON or text; this lead was probably created from a plain CSV row.' })}
    </section>
  `;
  return layout({ title: lead.name || `Lead #${lead.id}`, user, body, active: '/leads', scripts: ['/confirm.js', '/app.js'] });
}

export function platformsPage({ user, providers }) {
  const body = `
    <section class="page-head">
      <div>
        <h1>Supported sources</h1>
        <p class="muted">Every source feeds the same normalizer. Unknown providers are handled by the generic JSON/HTML heuristics too.</p>
      </div>
    </section>
    <section class="source-grid">
      ${providers.map((p) => `
      <article class="source-card">
        <div class="row between">
          <h3>${e(p.name)}</h3>
          <span class="pill">${e(p.category)}</span>
        </div>
        <p class="muted small">${e(p.shape)}</p>
        <p>${e(p.notes)}</p>
        ${p.expectedFields?.length ? `<div class="tags">${p.expectedFields.map((f) => `<span class="tag">${e(f)}</span>`).join('')}</div>` : ''}
        ${p.fixtures?.length ? `<div class="fixture-row">
          <span class="muted small">Demo:</span>
          ${p.fixtures.map((f) => `<button class="chip-btn" data-run-demo="${e(f)}">${e(f.replace('demo://', ''))}</button>`).join('')}
        </div>` : ''}
      </article>`).join('')}
    </section>
    <p class="muted small center">Demo buttons run the full pipeline on bundled offline fixtures and store the leads in your account.</p>
  `;
  return layout({ title: 'Sources', user, body, active: '/platforms', scripts: ['/app.js'] });
}

// One card per bundled fixture file: aliases such as `demo://apollo` and
// `demo://apollo-contacts` are the same payload, so only the canonical key is
// listed (the file stem when that key exists, otherwise the first alias).
export function canonicalFixtures(fixtures = []) {
  const byFile = new Map();
  for (const f of fixtures) {
    const stem = String(f.file || '').replace(/\.[a-z0-9]+$/i, '');
    const current = byFile.get(f.file);
    if (!current || f.key === stem || (current.key !== stem && f.key.length > current.key.length)) {
      byFile.set(f.file, f);
    }
  }
  return [...byFile.values()];
}

const FIXTURE_GROUPS = [
  { id: 'api', label: 'JSON API payloads', match: (k) => k === 'JSON API' },
  { id: 'html', label: 'HTML pages', match: (k) => k === 'HTML page' },
  { id: 'files', label: 'Files (CSV · vCard · sitemap)', match: (k) => !['JSON API', 'HTML page'].includes(k) },
];

export function demoPage({ user, fixtures }) {
  const unique = canonicalFixtures(fixtures);
  const counts = Object.fromEntries(FIXTURE_GROUPS.map((g) => [g.id, unique.filter((f) => g.match(f.kind)).length]));
  const runOrSignIn = (f) => user
    ? `<button class="btn primary small" type="button" data-run-demo="demo://${e(f.key)}">Run extraction</button>`
    : `<a class="btn ghost small" href="/login?next=${encodeURIComponent('/demo')}">Sign in to run</a>`;

  const groups = FIXTURE_GROUPS.map((g) => {
    const list = unique.filter((f) => g.match(f.kind));
    if (!list.length) return '';
    return `
      <section class="demo-group" aria-labelledby="demo-${g.id}">
        <div class="panel-head">
          <h2 id="demo-${g.id}">${e(g.label)}</h2>
          <span class="pill">${list.length} fixture${list.length === 1 ? '' : 's'}</span>
        </div>
        <div class="demo-grid">
          ${list.map((f) => `<article class="demo-card">
            <div class="trade-meta">
              <span class="pill">${e(f.kind)}</span>
            </div>
            <h3 class="demo-card-title">${e(f.key)}</h3>
            <p class="demo-input mono tiny"><code>demo://${e(f.key)}</code></p>
            <div class="demo-card-actions">${runOrSignIn(f)}</div>
          </article>`).join('')}
        </div>
      </section>`;
  }).join('');

  const body = `
    <section class="page-head">
      <div>
        <h1>Demo data</h1>
        <p class="muted">Bundled offline fixtures that mirror real provider payloads — Apollo, Hunter, Snov, Lusha, Prospeo, Outscraper, Volza, Dollar Business, LinkedIn, Crunchbase, ZoomInfo, RocketReach, GitHub, directories, company sites, CSV, vCard. No network needed.</p>
      </div>
      ${user ? '' : `<a class="btn primary" href="/login?next=/demo">Sign in to run demos</a>`}
    </section>

    <section class="stat-grid compact" aria-label="Fixture counts">
      ${FIXTURE_GROUPS.map((g) => `<div class="stat"><span class="num">${counts[g.id] || 0}</span><span class="lbl">${e(g.label)}</span></div>`).join('')}
      <div class="stat"><span class="num">${unique.length}</span><span class="lbl">Fixtures in total</span></div>
    </section>

    ${groups}

    <details class="disclosure panel">
      <summary>Show the raw fixture table</summary>
      <div class="table-wrap">
        <table class="data compact">
          <thead><tr><th scope="col">Fixture</th><th scope="col">Input</th><th scope="col">Type</th><th scope="col"><span class="sr-only">Actions</span></th></tr></thead>
          <tbody>
            ${unique.map((f) => `<tr>
              <td><strong>${e(f.key)}</strong></td>
              <td class="mono">demo://${e(f.key)}</td>
              <td><span class="pill">${e(f.kind)}</span></td>
              <td>${user ? `<button class="btn small" type="button" data-run-demo="demo://${e(f.key)}">Run extraction</button>` : '—'}</td>
            </tr>`).join('')}
          </tbody>
        </table>
      </div>
    </details>
    <div id="extract-status" class="status-line" aria-live="polite"></div>
    <p class="muted small center">Demo buttons run the full pipeline on bundled offline fixtures and store the leads in your account.</p>
  `;
  return layout({ title: 'Demo data', user, body, active: '/demo', scripts: ['/app.js'] });
}

// Server-rendered views for the Trade Hub add-on.
// Plain template strings, escaped, no framework, no inline scripts (CSP-safe).
// Reuses the existing design system: .panel, .table-wrap, .data, .kv, .pill,
// .filter-bar, .empty-state, .stat-grid, .source-card, .crumb-list, .chip-btn.

import { escapeHtml as e, safeHref } from './lib/security.mjs';
import { layout, breadcrumb, emptyState } from './views.mjs';
import { CATALOG_SECTIONS, CATALOG_VERIFIED, INDIA_FTAS, COMTRADE_REPORTERS } from './lib/trade/catalog.mjs';

const TABS = [
  ['stats', 'Trade statistics', '/trade'],
  ['fta', 'FTA & tariffs', '/trade/fta'],
  ['missions', 'Embassies & missions', '/trade/missions'],
  ['directories', 'Directories', '/trade/directories'],
  ['events', 'Events & tenders', '/trade/events'],
  ['my', 'My saved & lookups', '/trade/my'],
];

const SECTION_PATH = {
  stats: '/trade', fta: '/trade/fta', missions: '/trade/missions', directories: '/trade/directories', events: '/trade/events',
};

const money = (n) => (n === null || n === undefined || Number.isNaN(Number(n)) ? '—' : Number(n).toLocaleString('en-IN', { maximumFractionDigits: 0 }));

function fmtUsd(n) {
  const v = Number(n);
  if (!Number.isFinite(v) || v === 0) return '—';
  if (v >= 1e9) return `$${(v / 1e9).toFixed(2)} bn`;
  if (v >= 1e6) return `$${(v / 1e6).toFixed(1)} mn`;
  if (v >= 1e3) return `$${(v / 1e3).toFixed(1)} k`;
  return `$${Math.round(v)}`;
}

function tabBar(active) {
  return `<nav class="trade-tabs" aria-label="Trade hub sections"><ul class="chips">${TABS.map(([id, label, href]) => {
    const on = id === active;
    return `<li><a class="chip${on ? ' active' : ''}" href="${href}"${on ? ' aria-current="page"' : ''}>${e(label)}</a></li>`;
  }).join('')}</ul></nav>`;
}

function tabsCss() {
  // Small, additive scoped styles so the existing design tokens do the rest.
  return `<style>
    .trade-tabs .chip { display: inline-block; text-decoration: none; }
    .trade-tabs .chip.active { background: var(--primary-soft); color: var(--primary-dark); border-color: var(--primary-border); }
    .trade-card { display: flex; flex-direction: column; gap: .45rem; }
    .trade-card .trade-meta { display: flex; flex-wrap: wrap; gap: .3rem; align-items: center; }
    .trade-card .tag { font-size: var(--text-xs); }
    .trade-card h3 { font-size: var(--text-lg); margin: 0; }
    .trade-save-form { margin: 0; }
    .trade-note { font-size: var(--text-xs); color: var(--muted); }
  </style>`;
}

// ---------- Source card ----------

function sourceCard(entry, savedIds) {
  const href = safeHref(entry.url);
  const saved = savedIds && savedIds.has(entry.id);
  const tags = (entry.tags || []).map((t) => `<span class="tag">${e(t)}</span>`).join('');
  const internal = SECTION_PATH[entry.section];
  return `
    <article class="source-card trade-card" id="src-${e(entry.id)}">
      <div class="row between">
        <h3><a class="link" href="${href}" target="_blank" rel="noopener noreferrer">${e(entry.name)} <span class="sr-only">(opens official site in a new tab)</span></a></h3>
        <span class="pill">${e(entry.scope)}</span>
      </div>
      <p class="muted small">${e(entry.org)}${entry.frequency ? ` · ${e(entry.frequency)}` : ''}</p>
      <p>${e(entry.gives)}</p>
      ${entry.note ? `<p class="trade-note">${e(entry.note)}</p>` : ''}
      <div class="trade-meta">${tags}</div>
      <div class="row wrap gap">
        <a class="btn ghost small" href="${href}" target="_blank" rel="noopener noreferrer">Open official source ↗</a>
        ${internal ? `<a class="btn ghost small" href="${internal}?open=${encodeURIComponent(entry.id)}#src-${e(entry.id)}">Permalink</a>` : ''}
        ${savedIds ? (saved
          ? `<form class="trade-save-form" method="post" action="/trade/saved/remove"><input type="hidden" name="entry_id" value="${e(entry.id)}"><button class="btn small" type="submit">Saved ✓ (remove)</button></form>`
          : `<form class="trade-save-form" method="post" action="/trade/saved/add"><input type="hidden" name="entry_id" value="${e(entry.id)}"><input type="hidden" name="return" value="${e(entry.section)}"><button class="btn ghost small" type="submit">Save source</button></form>`) : ''}
      </div>
    </article>`;
}

function sourceGrid(entries, savedIds) {
  if (!entries.length) return emptyState({ icon: '∅', title: 'No sources match', body: 'Try a broader search term (for example “rice”, “UAE”, “tariff” or “tender”), or browse a different section.', action: '<a class="btn primary small" href="/trade">Reset search</a>' });
  return `<section class="source-grid" aria-label="Trade data sources">${entries.map((en) => sourceCard(en, savedIds)).join('')}</section>`;
}

function searchBar({ action, q = '', placeholder = 'Search sources: country, commodity, “tariff”, “tender”, “api”…' }) {
  return `<form method="get" action="${action}" class="filter-bar" role="search" aria-label="Search trade sources">
    <label class="sr-only" for="trade-q">Search trade sources</label>
    <input id="trade-q" type="search" name="q" value="${e(q)}" placeholder="${e(placeholder)}">
    <button class="btn primary small" type="submit">Search</button>
    ${q ? `<a class="link small" href="${action}">Clear</a>` : ''}
  </form>`;
}

function statsTiles(stats) {
  return `<section class="stat-grid compact" aria-label="Catalog summary">
    <div class="stat"><span class="num">${money(stats.entries)}</span><span class="lbl">Official sources</span></div>
    <div class="stat"><span class="num">${money(stats.sections)}</span><span class="lbl">Sections</span></div>
    <div class="stat"><span class="num">${money(stats.scopes)}</span><span class="lbl">Countries / blocs covered</span></div>
    <div class="stat"><span class="num">${e(CATALOG_VERIFIED)}</span><span class="lbl">Links verified</span></div>
  </section>`;
}

// ---------- Country snapshot (UN Comtrade public preview) ----------

function lookupResultBlock(result) {
  if (!result) return '';
  if (result.error) {
    return `<div class="alert warn" role="status"><strong>No result:</strong> ${e(result.error)} <span class="tiny">You can still open the country's official statistics portal above, or import a file you already own on the <a href="/exim/import">Import page</a>.</span></div>`;
  }
  if (!result.rows?.length) {
    return `<div class="alert" role="status">UN Comtrade returned no rows for this combination. Try another year, the other flow (imports/exports), or leave the HS code blank for all chapters.</div>`;
  }
  const top = result.rows.slice(0, 60);
  const bodyRows = top.map((r) => `<tr>
      <td class="mono small">${e(r.hs)}</td>
      <td class="small">${e((r.product || '').slice(0, 90))}</td>
      <td class="small">${e(r.partner)}</td>
      <td class="small">${e(r.flow)}</td>
      <td class="tabular">${fmtUsd(r.value_usd)}</td>
      <td class="small muted">${e(r.period)}</td>
    </tr>`).join('');
  return `
    ${result.sample ? `<div class="alert warn" role="status"><strong>Sample data shown:</strong> the live UN Comtrade preview could not be reached from this environment, so these bundled placeholder rows demonstrate the lookup. Open the official portal above for real figures.</div>` : ''}
    <div class="panel-head"><h3 class="small-head" style="margin:0">Preview results · ${money(result.rows.length)} row${result.rows.length === 1 ? '' : 's'}</h3>
      <div class="row gap wrap">
        ${result.sample ? '<span class="pill warn">sample — not saved</span>' : `<form method="post" action="/trade/lookup" class="inline"><input type="hidden" name="save" value="1"><input type="hidden" name="reporter" value="${e(result.params?.reporter || '')}"><input type="hidden" name="flow" value="${e(result.params?.flow || 'X')}"><input type="hidden" name="period" value="${e(result.params?.period || '')}"><input type="hidden" name="hs" value="${e(result.params?.hs || '')}"><button class="btn ghost small" type="submit">Save lookup</button></form>`}
        <a class="btn ghost small" href="${safeHref(result.url || '#')}" target="_blank" rel="noopener noreferrer">Raw API URL ↗</a>
      </div>
    </div>
    <div class="table-wrap"><table class="data compact">
      <thead><tr><th scope="col">HS</th><th scope="col">Product</th><th scope="col">Partner</th><th scope="col">Flow</th><th scope="col">Value (USD)</th><th scope="col">Period</th></tr></thead>
      <tbody>${bodyRows}</tbody>
    </table></div>
    ${result.rows.length > top.length ? `<p class="tiny muted">Showing the first ${top.length} of ${result.rows.length} rows returned by the public preview (the preview API caps each response at 500 records).</p>` : ''}
    ${result.url ? `<p class="tiny muted">Source: UN Comtrade public preview API (free, no key). Figures are as reported by the country to the UN; confirm against the national portal before using commercially.</p>` : ''}`;
}

function countrySnapshotForm({ reporter = '699', flow = 'X', period = String(new Date().getUTCFullYear() - 1), hs = '', limit = 200 } = {}) {
  return `<form method="post" action="/trade/lookup" class="stack" id="trade-lookup-form">
    <div class="row wrap gap" style="align-items:flex-end">
      <div class="stack" style="min-width:220px;flex:1">
        <label class="field-label" for="lk-reporter">Reporting country</label>
        <select id="lk-reporter" name="reporter">${COMTRADE_REPORTERS.map((r) => `<option value="${r.code}"${String(reporter) === r.code ? ' selected' : ''}>${e(r.name)}</option>`).join('')}</select>
      </div>
      <div class="stack" style="min-width:170px">
        <label class="field-label" for="lk-flow">Flow</label>
        <select id="lk-flow" name="flow"><option value="X"${flow === 'X' ? ' selected' : ''}>Exports</option><option value="M"${flow === 'M' ? ' selected' : ''}>Imports</option></select>
      </div>
      <div class="stack" style="min-width:120px">
        <label class="field-label" for="lk-period">Year <span class="hint">YYYY</span></label>
        <input id="lk-period" name="period" type="text" inputmode="numeric" pattern="\\d{4}" maxlength="4" value="${e(period)}" placeholder="2024">
      </div>
      <div class="stack" style="min-width:160px">
        <label class="field-label" for="lk-hs">HS code <span class="hint">optional, e.g. 1006.30</span></label>
        <input id="lk-hs" name="hs" type="text" maxlength="12" value="${e(hs)}" placeholder="all chapters">
      </div>
      <button class="btn primary" type="submit">Look up trade data</button>
    </div>
    <p class="tiny muted">Calls the free UN Comtrade public preview (no API key, up to 500 rows). Takes a few seconds; if the sandbox has no outbound internet it will say so and nothing is stored.</p>
  </form>`;
}

// ---------- Country statistics section ----------

export function tradeStatsPage({ user, entries, q = '', savedIds, stats, result = null }) {
  const countries = entries.filter((en) => en.scope !== 'Global');
  const globalEntries = entries.filter((en) => en.scope === 'Global');
  const body = `
    ${tabsCss()}
    <section class="page-head">
      <div>
        ${breadcrumb([{ label: 'Trade hub' }])}
        <h1>Trade hub</h1>
        <p class="muted">Official, free sources for country import/export data, tariffs and trade contacts — in one place. Every link opens the official portal directly; nothing here needs a paid subscription or login.</p>
      </div>
      <div class="row gap wrap">
        <a class="btn ghost small" href="/exim/sources">EXIM sources</a>
        <a class="btn ghost small" href="/exim/import">Import your own data</a>
      </div>
    </section>
    ${tabBar('stats')}
    ${statsTiles(stats)}

    <section class="panel">
      <div class="panel-head"><h2>Country trade snapshot</h2><span class="muted small">UN Comtrade · public preview</span></div>
      <p class="muted small">Who did a country trade what with, by HS code, for a year. Uses the UN Comtrade public preview API (free, no key, up to 500 rows). This is the aggregate statistical picture — not company-level bills of lading (those are commercial, login-gated or sold as bulk data).</p>
      ${countrySnapshotForm(result?.params || {})}
      ${result ? lookupResultBlock(result) : ''}
    </section>

    <section class="panel">
      <h2>Browse statistics &amp; port-data sources</h2>
      ${searchBar({ action: '/trade', q })}
      ${q ? `<p class="tiny muted" aria-live="polite">${money(entries.length)} source${entries.length === 1 ? '' : 's'} match “${e(q)}”.</p>` : ''}
      ${countries.length ? `<h3 class="small-head">Country &amp; regional portals</h3>${sourceGrid(countries, savedIds)}` : ''}
    </section>
    <section class="panel">
      <h2>Global aggregators</h2>
      <p class="muted small">Cross-country datasets compiled from national customs submissions (UN, World Bank, ITC, WTO).</p>
      ${sourceGrid(globalEntries, savedIds)}
    </section>

    <section class="panel">
      <div class="panel-head"><h2>Quick links by section</h2><span class="muted small">${money(stats.entries)} sources in total</span></div>
      <ul class="mini-list">
        ${CATALOG_SECTIONS.map((s) => `<li><span><a class="link" href="${SECTION_PATH[s.id] || '/trade/my'}">${e(s.label)}</a> <span class="muted small">— ${e(s.blurb)}</span></span><span class="muted tabular">${money(s.entries.length)}</span></li>`).join('')}
      </ul>
      <p class="tiny muted">Links verified ${e(CATALOG_VERIFIED)}. Portals change their URLs and access rules over time: if a link moves, use the organisation name to find the current official page, and prefer the official portal over any third-party copy.</p>
    </section>
  `;
  return layout({ title: 'Trade hub — Trade statistics', user, body, active: '/trade', scripts: ['/confirm.js'] });
}

// ---------- FTA / tariffs ----------

export function tradeFtaPage({ user, entries, q = '', savedIds, stats }) {
  const body = `
    ${tabsCss()}
    <section class="page-head">
      <div>
        ${breadcrumb([{ href: '/trade', label: 'Trade hub' }, { label: 'FTA & tariffs' }])}
        <h1>FTA &amp; tariffs</h1>
        <p class="muted">Preferential trade agreements, applied and bound tariffs, rules of origin and certificate-of-origin tools — the official lookup pages.</p>
      </div>
      <a class="btn ghost small" href="/trade">Trade statistics</a>
    </section>
    ${tabBar('fta')}

    <section class="panel">
      <h2>Search FTA &amp; tariff sources</h2>
      ${searchBar({ action: '/trade/fta', q, placeholder: 'Search: “India”, “EU”, “rules of origin”, “tariff”, “UAE”…' })}
      ${q ? `<p class="tiny muted" aria-live="polite">${money(entries.length)} source${entries.length === 1 ? '' : 's'} match “${e(q)}”.</p>` : ''}
      ${sourceGrid(entries, savedIds)}
    </section>

    <section class="panel">
      <div class="panel-head"><h2>India's trade agreements — orientation table</h2><span class="pill">Verify status on commerce.gov.in</span></div>
      <p class="muted small">A starting map of India's agreements and partner markets. Status moves quickly (signature → ratification → customs notification → in force): always confirm the in-force date, the preferential rate for your exact 8-digit HS line and the origin rule on the official portal before quoting a landed cost or claiming a preference.</p>
      <div class="table-wrap"><table class="data compact">
        <thead><tr><th scope="col">Partner</th><th scope="col">Agreement</th><th scope="col">Status</th><th scope="col">Note</th></tr></thead>
        <tbody>${INDIA_FTAS.map((f) => `<tr>
          <td><strong>${e(f.partner)}</strong></td>
          <td>${e(f.agreement)}</td>
          <td><span class="pill ${/in force/i.test(f.status) && !/verify/i.test(f.status) ? 'ok' : 'warn'}">${e(f.status)}</span></td>
          <td class="small">${e(f.note)}</td>
        </tr>`).join('')}</tbody>
      </table></div>
      <p class="tiny muted">Step-by-step: get the 8-digit HS code → open the partner's preferential schedule on the DGFT / Indian Trade Portal → check the duty column (0%, phased, or excluded) → file the preferential certificate of origin (e-CoO) before shipment. Rules of origin for a specific product: ITC–WCO Rules of Origin Facilitator.</p>
    </section>
  `;
  return layout({ title: 'Trade hub — FTA & tariffs', user, body, active: '/trade', scripts: ['/confirm.js'] });
}

// ---------- Mission & directory sections ----------

function sectionPage({ user, section, entries, q = '', savedIds, stats }) {
  const isMissions = section.id === 'missions';
  const title = section.label;
  const blurb = section.blurb;
  const body = `
    ${tabsCss()}
    <section class="page-head">
      <div>
        ${breadcrumb([{ href: '/trade', label: 'Trade hub' }, { label: title }])}
        <h1>${e(title)}</h1>
        <p class="muted">${e(blurb)}</p>
      </div>
      <div class="row gap wrap">
        ${section.id === 'directories' ? '<a class="btn primary small" href="/exim/directories">Extract leads from directories</a>' : ''}
        <a class="btn ghost small" href="/exim/tools">Find email</a>
        <a class="btn ghost small" href="/exim/leads">Buyers CRM</a>
      </div>
    </section>
    ${tabBar(section.id)}
    <section class="panel">
      <h2>Search ${e(title.toLowerCase())}</h2>
      ${searchBar({ action: SECTION_PATH[section.id], q, placeholder: `Search: “${isMissions ? 'UAE' : section.id === 'directories' ? 'rice' : 'tender'}”, “chamber”, “council”…` })}
      ${q ? `<p class="tiny muted" aria-live="polite">${money(entries.length)} source${entries.length === 1 ? '' : 's'} match “${e(q)}”.</p>` : ''}
      ${sourceGrid(entries, savedIds)}
    </section>
    <section class="panel">
      <div class="panel-head"><h2>How to use these</h2></div>
      <ul class="mini-list">
        <li><span><strong>Open the official page</strong> and read the contact / directory section it publishes (desk officers, member lists, mailbox addresses).</span><span class="muted small">public pages only</span></li>
        <li><span><strong>Save the source</strong> to keep a shortlist under “My saved &amp; lookups”.</span><span class="muted small">per account</span></li>
        <li><span><strong>Turn a contact into a buyer</strong> with <a class="link" href="/exim/import">Import / upload</a> or the <a class="link" href="/exim/tools">email tools</a>; it joins the same CRM and lead gate.</span><span class="muted small">one database</span></li>
      </ul>
    </section>
  `;
  return layout({ title: `Trade hub — ${title}`, user, body, active: '/trade', scripts: ['/confirm.js'] });
}

export function tradeMissionsPage(args) {
  return sectionPage({ ...args, section: CATALOG_SECTIONS.find((s) => s.id === 'missions') });
}
export function tradeDirectoriesPage(args) {
  return sectionPage({ ...args, section: CATALOG_SECTIONS.find((s) => s.id === 'directories') });
}
export function tradeEventsPage(args) {
  return sectionPage({ ...args, section: CATALOG_SECTIONS.find((s) => s.id === 'events') });
}

// ---------- My saved & lookups ----------

export function tradeMyPage({ user, saved = [], lookups = [], lookupsEnabled = true }) {
  const savedList = saved.length
    ? `<ul class="mini-list">${saved.map((s) => `<li>
        <span><a class="link" href="${safeHref(s.entry.url)}" target="_blank" rel="noopener noreferrer">${e(s.entry.name)}</a> <span class="muted small">— ${e(s.entry.scope)} · ${e(s.entry.section)}</span>${s.note ? `<br><span class="tiny muted">${e(s.note)}</span>` : ''}</span>
        <span class="row gap">
          <a class="btn ghost small" href="${SECTION_PATH[s.entry.section] || '/trade'}?open=${encodeURIComponent(s.entry_id)}#src-${e(s.entry_id)}">Permalink</a>
          <form method="post" action="/trade/saved/remove" class="inline"><input type="hidden" name="entry_id" value="${e(s.entry_id)}"><button class="btn ghost small danger" type="submit">Remove</button></form>
        </span>
      </li>`).join('')}</ul>`
    : emptyState({ icon: '☆', title: 'No saved sources yet', body: 'Browse the Trade Hub tabs and press “Save source” on any official portal you will come back to.', action: '<a class="btn primary small" href="/trade">Browse trade statistics</a>' });

  const lookupRows = lookups.length
    ? `<div class="table-wrap"><table class="data compact">
        <thead><tr><th scope="col">Lookup</th><th scope="col">Rows</th><th scope="col">Saved</th><th scope="col"><span class="sr-only">Actions</span></th></tr></thead>
        <tbody>${lookups.map((l) => `<tr>
          <td><a class="link" href="/trade/lookups/${l.id}">${e(l.title)}</a></td>
          <td>${money(l.row_count)}</td>
          <td class="small muted">${e((l.created_at || '').slice(0, 16).replace('T', ' '))}</td>
          <td class="row gap">
            <a class="btn ghost small" href="/api/trade/lookups/${l.id}/export?format=csv" download>CSV</a>
            <form method="post" action="/trade/lookups/${l.id}/delete" class="inline"><button class="btn ghost small danger" type="submit" data-confirm="Delete this saved lookup?">Delete</button></form>
          </td>
        </tr>`).join('')}</tbody></table></div>`
    : emptyState({ icon: '∅', title: 'No saved lookups yet', body: lookupsEnabled ? 'Run a country trade snapshot on the Trade statistics tab and press “Save lookup”.' : 'Saved lookups are not available in this environment.', action: '' });

  const body = `
    ${tabsCss()}
    <section class="page-head">
      <div>
        ${breadcrumb([{ href: '/trade', label: 'Trade hub' }, { label: 'My saved & lookups' }])}
        <h1>My saved &amp; lookups</h1>
        <p class="muted">Shortlisted official sources and saved UN Comtrade snapshots for this account.</p>
      </div>
      <a class="btn ghost small" href="/trade">Trade statistics</a>
    </section>
    ${tabBar('my')}
    <div class="two-col">
      <section class="panel">
        <div class="panel-head"><h2>Saved sources</h2><span class="muted tabular">${money(saved.length)}</span></div>
        ${savedList}
      </section>
      <section class="panel">
        <div class="panel-head"><h2>Saved trade lookups</h2><span class="muted tabular">${money(lookups.length)}</span></div>
        ${lookupRows}
      </section>
    </div>
  `;
  return layout({ title: 'Trade hub — My saved', user, body, active: '/trade', scripts: ['/confirm.js'] });
}

export function tradeLookupPage({ user, lookup }) {
  const rows = lookup.rows || [];
  const body = `
    ${tabsCss()}
    <section class="page-head">
      <div>
        ${breadcrumb([{ href: '/trade', label: 'Trade hub' }, { href: '/trade/my', label: 'My saved & lookups' }, { label: lookup.title }])}
        <h1>${e(lookup.title)}</h1>
        <p class="muted">${money(rows.length)} row${rows.length === 1 ? '' : 's'} · saved ${e((lookup.created_at || '').slice(0, 16).replace('T', ' '))}</p>
      </div>
      <div class="row gap wrap">
        <a class="btn primary small" href="/api/trade/lookups/${lookup.id}/export?format=csv" download>Export CSV</a>
        <a class="btn ghost small" href="/api/trade/lookups/${lookup.id}/export?format=json" download>Export JSON</a>
      </div>
    </section>
    <section class="panel">
      <div class="table-wrap"><table class="data compact">
        <thead><tr><th scope="col">HS</th><th scope="col">Product</th><th scope="col">Partner</th><th scope="col">Flow</th><th scope="col">Value (USD)</th><th scope="col">Quantity</th><th scope="col">Period</th></tr></thead>
        <tbody>${rows.map((r) => `<tr>
          <td class="mono small">${e(r.hs)}</td>
          <td class="small">${e(r.product)}</td>
          <td class="small">${e(r.partner)}</td>
          <td class="small">${e(r.flow)}</td>
          <td class="tabular">${fmtUsd(r.value_usd)}</td>
          <td class="small">${r.qty ? e(`${money(r.qty)} ${r.unit || ''}`.trim()) : '—'}</td>
          <td class="small muted">${e(r.period)}</td>
        </tr>`).join('')}</tbody>
      </table></div>
      <p class="tiny muted">Source: UN Comtrade public preview API. Aggregate official statistics as reported by the country; verify against the national portal.</p>
    </section>
  `;
  return layout({ title: `Trade hub — ${lookup.title}`, user, body, active: '/trade', scripts: ['/confirm.js'] });
}


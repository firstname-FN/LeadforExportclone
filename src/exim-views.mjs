// Server-rendered views for the EXIM Buyer Intelligence + CRM add-on.
// Plain template strings, escaped, no framework, no external scripts (CSP-safe).

import { escapeHtml as e, safeHref } from './lib/security.mjs';
import { layout, breadcrumb, emptyState, filterChip, sortLink } from './views.mjs';
import { INDUSTRIES, REGIONS, CRM_STATUSES, KPI_BENCHMARKS, TARGET_ROLES } from './lib/exim/taxonomy.mjs';
import { EXIM_COLUMNS } from './lib/exim/crm.mjs';

const money = (n) => (n === null || n === undefined ? '—' : Number(n).toLocaleString('en-IN'));

function tierBadge(tier) {
  const cls = tier === 'A' ? 'tier-a' : tier === 'B' ? 'tier-b' : tier === 'C' ? 'tier-c' : 'tier-d';
  return `<span class="tier ${cls}" title="ICP score tier">${e(tier || '—')}</span>`;
}

function channelIcons(lead) {
  const bits = [];
  if (lead.email) bits.push(`<span class="ch ok" title="${e(lead.email)}">@</span>`);
  if (lead.phone) bits.push(`<span class="ch ok" title="${e(lead.phone)}">☎</span>`);
  if (lead.website || lead.company_domain) bits.push(`<span class="ch ok" title="${e(lead.website || lead.company_domain)}">web</span>`);
  if (lead.linkedin || Object.values(lead.socials || {}).some(Boolean)) bits.push('<span class="ch ok" title="social profile">in</span>');
  return bits.join(' ') || '<span class="ch missing">none</span>';
}

function statusSelect(lead) {
  return `<select class="status-select" data-exim-status="${lead.id}" aria-label="CRM status for ${e(lead.company || lead.contact_name || 'lead')}">
    ${CRM_STATUSES.map((s) => `<option value="${s}"${lead.status === s ? ' selected' : ''}>${e(s)}</option>`).join('')}
  </select>`;
}

function industryChecks(selected = []) {
  return INDUSTRIES.map((i) => `<label class="check"><input type="checkbox" name="industries" value="${i.id}"${selected.includes(i.id) ? ' checked' : ''}> <span>${e(i.label)}</span></label>`).join('');
}

function regionChecks(selected = []) {
  return Object.entries(REGIONS).map(([id, r]) => `<label class="check"><input type="checkbox" name="regions" value="${id}"${selected.includes(id) ? ' checked' : ''}> <span>${e(r.label)}</span></label>`).join('');
}

// ---------- Buyers CRM page ----------

export function eximLeadsPage({ user, leads, total, filters = {}, stats, lists = [] }) {
  const qs = (overrides = {}) => {
    const merged = { ...filters, ...overrides };
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries(merged)) {
      if (v !== undefined && v !== null && v !== '' && !(k === 'sort' && v === 'score')) p.set(k, v);
    }
    const str = p.toString();
    return `/exim/leads${str ? `?${str}` : ''}`;
  };
  const chips = [];
  if (filters.q) chips.push(filterChip(`Search: “${filters.q}”`, qs({ q: '' })));
  if (filters.tier) chips.push(filterChip(`Tier ${filters.tier}`, qs({ tier: '' })));
  if (filters.region) chips.push(filterChip(`Region: ${REGIONS[filters.region]?.label || filters.region}`, qs({ region: '' })));
  if (filters.industry) chips.push(filterChip(`Commodity: ${INDUSTRIES.find((i) => i.id === filters.industry)?.label || filters.industry}`, qs({ industry: '' })));
  if (filters.status) chips.push(filterChip(`Status: ${filters.status}`, qs({ status: '' })));
  if (filters.repeat === '1') chips.push(filterChip('Repeat buyers only', qs({ repeat: '' })));
  if (filters.min_score) chips.push(filterChip(`Score ≥ ${filters.min_score}`, qs({ min_score: '' })));
  if (filters.sort && (filters.sort !== 'score' || filters.dir)) chips.push(filterChip(`Sorted by ${filters.sort}${filters.dir ? ` (${filters.dir})` : ''}`, qs({ sort: '', dir: '' })));
  const sortBase = { q: filters.q, tier: filters.tier, region: filters.region, industry: filters.industry, status: filters.status, repeat: filters.repeat };
  const activeChips = chips.join('');
  const filtered = Boolean(filters.q || filters.tier || filters.region || filters.industry || filters.status || filters.repeat === '1' || filters.min_score || filters.sort !== 'score');

  const rows = leads.map((l) => `
    <tr>
      <td><input type="checkbox" class="exim-row-check" name="lead_ids" value="${l.id}" form="add-to-list-form" aria-label="Select buyer ${e(l.company || l.contact_name || l.id)}"></td>
      <td><a href="/exim/leads/${l.id}"><strong>${e(l.company || l.contact_name || '—')}</strong></a>
        ${l.contact_name ? `<div class="muted small">${e(l.contact_name)}${l.title ? ` · ${e(l.title)}` : ''}</div>` : (l.title ? `<div class="muted small">${e(l.title)}</div>` : '')}
      </td>
      <td class="mono small">${l.email ? e(l.email) : '—'}${l.phone ? `<div>${e(l.phone)}</div>` : ''}</td>
      <td class="small">${e(l.country || l.location || '—')}${l.region ? `<div class="pill">${e(REGIONS[l.region]?.label || l.region)}</div>` : ''}</td>
      <td class="small">${e(l.industry || (l.products || '').slice(0, 40) || '—')}</td>
      <td>${channelIcons(l)}</td>
      <td>${tierBadge(l.tier)}<div class="small muted">${l.score ?? 0}</div></td>
      <td>${statusSelect(l)}</td>
      <td class="small">${l.repeat_buyer ? '<span class="pill repeat">repeat</span>' : ''}${l.source ? `<div class="muted">${e(l.source)}</div>` : ''}</td>
      <td><a class="link small" href="/exim/leads/${l.id}">Open →</a></td>
    </tr>`).join('');

  const body = `
    <section class="page-head">
      <div>
        <p class="eyebrow">EXIM Buyer Intelligence · CRM</p>
        <h1>Buyers</h1>
        <p class="muted">${money(total)} buyer${total === 1 ? '' : 's'} in the CRM. Every row has a verified contact channel (email or phone); rows that only had a company name were sent to the enrichment queue instead.</p>
      </div>
      <div class="row wrap gap">
        <a class="btn ghost small" href="/api/exim/leads/export?format=csv" download>Export CSV</a>
        <a class="btn ghost small" href="/api/exim/leads/export?format=json" download>Export JSON</a>
        <a class="btn primary small" href="/exim/import">Import / upload</a>
      </div>
    </section>

    <section class="stat-grid compact">
      <div class="stat"><span class="num">${money(stats.total)}</span><span class="lbl">Total buyers</span></div>
      <div class="stat"><span class="num">${money(stats.thisMonth)}</span><span class="lbl">Added this month</span></div>
      <div class="stat"><span class="num">${money(stats.channels?.with_email || 0)}</span><span class="lbl">With email</span></div>
      <div class="stat"><span class="num">${money(stats.channels?.with_phone || 0)}</span><span class="lbl">With phone / WhatsApp</span></div>
      <div class="stat"><span class="num">${money(stats.channels?.repeat_buyers || 0)}</span><span class="lbl">Repeat buyers</span></div>
    </section>

    <section class="panel">
      <form method="get" action="/exim/leads" class="row wrap gap filter-row" role="search" aria-label="Filter buyers">
        <label class="sr-only" for="exim-q">Search buyers</label>
        <input id="exim-q" type="search" name="q" value="${e(filters.q || '')}" placeholder="Search company, contact, email, country…">
        <label class="sr-only" for="exim-tier">Score tier</label>
        <select id="exim-tier" name="tier"><option value="">All tiers</option>${['A', 'B', 'C', 'D'].map((t) => `<option value="${t}"${filters.tier === t ? ' selected' : ''}>Tier ${t}</option>`).join('')}</select>
        <label class="sr-only" for="exim-region">Target region</label>
        <select id="exim-region" name="region"><option value="">All regions</option>${Object.entries(REGIONS).map(([id, r]) => `<option value="${id}"${filters.region === id ? ' selected' : ''}>${e(r.label)}</option>`).join('')}</select>
        <label class="sr-only" for="exim-industry">Commodity</label>
        <select id="exim-industry" name="industry"><option value="">All commodities</option>${INDUSTRIES.map((i) => `<option value="${i.id}"${filters.industry === i.id ? ' selected' : ''}>${e(i.label)}</option>`).join('')}</select>
        <label class="sr-only" for="exim-status">CRM status</label>
        <select id="exim-status" name="status"><option value="">Any status</option>${CRM_STATUSES.map((s) => `<option value="${s}"${filters.status === s ? ' selected' : ''}>${e(s)}</option>`).join('')}</select>
        <label class="check"><input type="checkbox" name="repeat" value="1"${filters.repeat === '1' ? ' checked' : ''}> Repeat only</label>
        <label class="sr-only" for="exim-sort">Sort order</label>
        <select id="exim-sort" name="sort">${[['score', 'Best score'], ['recent', 'Recently seen'], ['company', 'Company A–Z']].map(([v, l]) => `<option value="${v}"${(filters.sort || 'score') === v ? ' selected' : ''}>${l}</option>`).join('')}</select>
        <button class="btn primary small" type="submit">Apply filters</button>
        ${filtered || (filters.sort && filters.sort !== 'score') ? '<a class="link small" href="/exim/leads">Clear all</a>' : ''}
      </form>
      ${activeChips ? `<div class="filter-chips" aria-label="Active filters"><span>Active filters:</span>${activeChips}<span class="muted" aria-live="polite">Showing ${leads.length} of ${total} buyer${total === 1 ? '' : 's'}</span></div>` : `<p class="tiny muted" aria-live="polite">Showing ${leads.length} of ${total} buyer${total === 1 ? '' : 's'}${filters.sort && filters.sort !== 'score' ? ` · sorted by ${e(filters.sort)}` : ''}.</p>`}

      ${leads.length ? `
      <form id="add-to-list-form" method="post" action="/exim/lists/add" class="row wrap gap" style="align-items:center;margin:.4rem 0" aria-label="Add selected buyers to a list">
        <span class="tiny muted">Add checked buyers to list:</span>
        <label class="sr-only" for="add-to-list">Saved list</label>
        <select id="add-to-list" name="list_id" style="width:auto;min-width:160px">
          ${lists.map((l) => `<option value="${l.id}">${e(l.name)} (${l.member_count ?? 0})</option>`).join('')}
          <option value="">— new list…</option>
        </select>
        <label class="sr-only" for="new-list-name">New list name</label>
        <input id="new-list-name" name="new_list_name" type="text" maxlength="120" placeholder="New list name (optional)" style="width:auto;min-width:180px">
        <button class="btn small" type="submit">Add to list</button>
      </form>
      <div class="table-wrap">
        <table class="data compact exim-table">
          <thead><tr>
            <th scope="col"><input type="checkbox" id="exim-select-all" aria-label="Select all buyers on this page"></th>
            ${sortLink({ basePath: '/exim/leads', params: sortBase, key: 'company', label: 'Company / contact', sort: filters.sort || 'score', dir: filters.dir || 'asc' })}
            <th scope="col">Email · phone</th>
            ${sortLink({ basePath: '/exim/leads', params: sortBase, key: 'country', label: 'Location', sort: filters.sort || 'score', dir: filters.dir || 'asc' })}
            ${sortLink({ basePath: '/exim/leads', params: sortBase, key: 'industry', label: 'Commodity', sort: filters.sort || 'score', dir: filters.dir || 'asc' })}
            <th scope="col">Channels</th>
            ${sortLink({ basePath: '/exim/leads', params: sortBase, key: 'score', label: 'Score', sort: filters.sort || 'score', dir: filters.dir || 'asc' })}
            ${sortLink({ basePath: '/exim/leads', params: sortBase, key: 'status', label: 'Status', sort: filters.sort || 'score', dir: filters.dir || 'asc' })}
            <th scope="col">Flags</th><th scope="col"><span class="sr-only">Actions</span></th>
          </tr></thead>
          <tbody>${rows}</tbody>
        </table>
      </div>` : filtered
        ? emptyState({ icon: '⌕', title: 'No buyers match these filters', body: 'The CRM has buyers, but none match the filters you applied. Remove one filter to widen the search.', action: `<a class="btn primary small" href="/exim/leads">Clear all filters</a><a class="btn ghost small" href="/exim/import">Import a portal export</a>` })
        : emptyState({ icon: '↗', title: 'No buyers in the CRM yet', body: 'Start a manual discovery run or import a portal export you already own. Buyers with an email or phone are admitted to the CRM.', action: '<a class="btn primary small" href="/exim/run">New manual run</a><a class="btn ghost small" href="/exim/import">Import export</a>' })}
    </section>
  `;
  return layout({ title: 'EXIM CRM — Buyers', user, body, active: '/exim/leads', scripts: ['/confirm.js', '/exim.js'] });
}

// ---------- Buyer detail page ----------

export function eximLeadPage({ user, lead }) {
  const tradeRows = Object.entries(lead.trade || {}).map(([k, v]) => `<tr><th>${e(k.replace(/_/g, ' '))}</th><td>${e(String(v))}</td></tr>`).join('');
  const socialRows = Object.entries(lead.socials || {}).filter(([, v]) => v).map(([k, v]) => `<tr><th>${e(k)}</th><td>${/^https?:\/\//i.test(v) ? `<a class="link" href="${e(safeHref(v))}" target="_blank" rel="noopener noreferrer">${e(v)}</a>` : e(v)}</td></tr>`).join('');
  const events = (lead.events || []).map((ev) => `<li><span class="pill">${e(ev.type)}</span> <span class="muted small">${e((ev.created_at || '').slice(0, 16).replace('T', ' '))}</span> ${ev.channel ? `<span class="pill">${e(ev.channel)}</span>` : ''} <span>${e(ev.body || '')}</span></li>`).join('');
  const body = `
    <section class="page-head">
      <div>
        ${breadcrumb([{ href: '/exim', label: 'EXIM CRM' }, { href: '/exim/leads', label: 'Buyers' }, { label: lead.company || lead.contact_name || `Buyer #${lead.id}` }])}
        <h1>${e(lead.company || lead.contact_name || 'Buyer')}</h1>
        <p class="muted">${e(lead.contact_name || '')}${lead.title ? ` · ${e(lead.title)}` : ''} ${lead.repeat_buyer ? '<span class="pill repeat">active repeat buyer</span>' : ''}</p>
      </div>
      <div class="row gap wrap">
        ${tierBadge(lead.tier)} <span class="score-big">${lead.score}</span>
        <a class="btn ghost small" href="/api/exim/leads/${lead.id}" target="_blank" rel="noopener">JSON</a>
        <button class="btn danger small" data-exim-delete="${lead.id}">Delete</button>
      </div>
    </section>

    <div class="two-col">
      <section class="panel">
        <h2>Contact &amp; company</h2>
        <table class="kv">
          <tr><th>Email</th><td>${lead.email ? `<span class="mono">${e(lead.email)}</span>${lead.email_type ? ` <span class="pill">${e(lead.email_type)}</span>` : ''}` : '—'}</td></tr>
          <tr><th>Phone / WhatsApp</th><td>${lead.phone ? `<span class="mono">${e(lead.phone)}</span>` : '—'}</td></tr>
          <tr><th>Website</th><td>${lead.website || lead.company_domain ? `<a class="link" href="${e(safeHref(lead.website || `https://${lead.company_domain}`))}" target="_blank" rel="noopener noreferrer">${e(lead.website || lead.company_domain)}</a>` : '—'}</td></tr>
          <tr><th>Location</th><td>${e([lead.location, lead.country].filter(Boolean).join(', ') || '—')}</td></tr>
          <tr><th>Region</th><td>${e(lead.region ? (REGIONS[lead.region]?.label || lead.region) : '—')}</td></tr>
          <tr><th>Commodity</th><td>${e(lead.industry || '—')}</td></tr>
          <tr><th>Products</th><td>${e(lead.products || '—')}</td></tr>
          <tr><th>Company type</th><td>${e(lead.company_type || '—')}</td></tr>
          <tr><th>Role match</th><td>${e(lead.role_id || '—')}</td></tr>
          <tr><th>Source</th><td>${lead.source_url ? `<a class="link" href="${e(safeHref(lead.source_url))}" target="_blank" rel="noopener noreferrer">${e(lead.source || 'source')}</a>` : e(lead.source || '—')}</td></tr>
          <tr><th>First seen</th><td>${e((lead.first_seen_at || '').slice(0, 10))}</td></tr>
          <tr><th>Last seen</th><td>${e((lead.last_seen_at || '').slice(0, 10))}</td></tr>
        </table>
      </section>

      <section class="panel">
        <h2>Score breakdown</h2>
        <p class="muted small">Transparent ICP score (0–100). Older or missing fields lower the score; a repeat sighting or a new channel raises it.</p>
        <ul class="reasons">${(lead.score_reasons || []).map((r) => `<li>${e(r)}</li>`).join('') || '<li class="muted">No score reasons recorded.</li>'}</ul>
        ${(lead.flags || []).length ? `<h3 class="small-head">Flags</h3><div class="row wrap gap">${lead.flags.map((f) => `<span class="pill warn">${e(f)}</span>`).join('')}</div>` : ''}
        <h3 class="small-head">CRM status</h3>
        <form method="post" action="/exim/leads/${lead.id}/update" class="stack">
          <label>Status
            <select name="status">${CRM_STATUSES.map((s) => `<option value="${s}"${lead.status === s ? ' selected' : ''}>${e(s)}</option>`).join('')}</select>
          </label>
          <label>Title / designation<input name="title" value="${e(lead.title || '')}" maxlength="160"></label>
          <label>Email<input name="email" type="email" value="${e(lead.email || '')}" maxlength="200"></label>
          <label>Phone / WhatsApp<input name="phone" value="${e(lead.phone || '')}" maxlength="40"></label>
          <label>Website<input name="website" value="${e(lead.website || '')}" maxlength="300"></label>
          <label>Location<input name="location" value="${e(lead.location || '')}" maxlength="200"></label>
          <label>Country<input name="country" value="${e(lead.country || '')}" maxlength="120"></label>
          <label>Notes<textarea name="notes" rows="3" maxlength="2000">${e(lead.notes || '')}</textarea></label>
          <button class="btn primary small" type="submit">Save buyer</button>
        </form>
      </section>
    </div>

    <div class="two-col">
      <section class="panel">
        <h2>Trade details</h2>
        ${tradeRows ? `<table class="kv">${tradeRows}</table>` : '<p class="muted">No trade data on this record yet. Import a Volza / Dollar Business / BE Exports export for this buyer to attach HS codes, shipment values and container counts.</p>'}
        ${socialRows ? `<h3 class="small-head">Social profiles</h3><table class="kv">${socialRows}</table>` : ''}
      </section>
      <section class="panel">
        <h2>Activity</h2>
        <h3 class="small-head">Log an outreach touch</h3>
        <form method="post" action="/exim/leads/${lead.id}/activity" class="row wrap gap">
          <select name="channel">${['email', 'phone', 'whatsapp', 'linkedin', 'other'].map((c) => `<option value="${c}">${c}</option>`).join('')}</select>
          <input name="body" placeholder="What happened? e.g. Sent catalogue, asked for 1 FCL quote" maxlength="300">
          <button class="btn small" type="submit">Log</button>
        </form>
        <ul class="timeline">${events || '<li class="muted">No activity yet.</li>'}</ul>
      </section>
    </div>
  `;
  return layout({ title: `EXIM buyer — ${lead.company || lead.contact_name || lead.id}`, user, body, active: '/exim/leads', scripts: ['/confirm.js', '/exim.js'] });
}

// ---------- New manual run page ----------

export function eximRunPage({ user, carryover = [], result = null, searchProvider = 'ddg' }) {
  const resultBanner = result
    ? `<div class="alert ${result.error ? 'error' : 'ok'}"><strong>Run #${e(String(result.runId ?? ''))} ${e(result.status || '')}:</strong> ${e(String(result.found ?? 0))} candidate(s) found · ${e(String(result.admitted ?? 0))} admitted to the CRM · ${e(String(result.rejected ?? 0))} rejected · ${e(String(result.shortfall ?? 0))} short of the ${e(String(result.target ?? 500))} target (carried forward: ${e(String(result.carried ?? result.carried_forward ?? 0))}). ${result.runId ? `<a class="link" href="/exim/runs/${e(String(result.runId))}">Open run report →</a>` : ''}</div>`
    : '';
  const carry = carryover.length
    ? `<div class="alert warn"><strong>Carried forward priority:</strong> ${carryover.map((c) => `${e(c.segment)} (${c.shortfall} short)`).join(', ')}. These commodity segments are searched first in the next run.</div>`
    : '';
  const body = `
    <section class="page-head">
      <div>
        <p class="eyebrow">EXIM Buyer Intelligence · Manual run</p>
        <h1>Run buyer discovery</h1>
        <p class="muted">On-demand only — nothing runs on a timer. Discovery uses free public sources: DuckDuckGo HTML, optional free-tier Brave/Serper keys, OpenStreetMap Overpass, public association/directory pages and company websites. No paid port-data platforms, no login walls.</p>
      </div>
    </section>
    ${carry}
    ${resultBanner}
    <form id="exim-run-form" class="panel stack" data-exim-run>
      <input type="hidden" name="result" value="">
      <div class="two-col">
        <div class="stack">
          <label class="field-label" for="run-name">Run name <span class="muted">(optional)</span></label>
          <input id="run-name" name="name" type="text" maxlength="120" placeholder="e.g. Dec priority — rice + spices, EU">
          <label class="field-label" for="run-target">Monthly lead target</label>
          <input id="run-target" name="target" type="number" min="1" max="100000" value="${KPI_BENCHMARKS.target_leads_per_month}">
          <p class="tiny muted">If fewer leads are admitted, the shortfall is reported and the uncovered commodity segments are carried into the next run's priority. The admission gate is never relaxed to hit the target.</p>
          <label class="field-label">Commodities to search</label>
          <div class="checks">${industryChecks(INDUSTRIES.map((i) => i.id))}</div>
          <label class="field-label">Target regions</label>
          <div class="checks">${regionChecks(Object.keys(REGIONS))}</div>
        </div>
        <div class="stack">
          <label class="field-label" for="run-sources">Sources — one per line (optional; leave blank for a web-search run)</label>
          <textarea id="run-sources" name="sources" rows="5" spellcheck="false" placeholder="query: basmati rice importer wholesale UAE contact email
directory: https://www.example-association.org/members
url: https://www.examplebuyer.com/contact
overpass: spices
sample: offline demo discovery"></textarea>
          <p class="tiny muted"><strong>query:</strong> free web search · <strong>directory:</strong> public member list page · <strong>url:</strong> a company/contact page · <strong>overpass:</strong> OpenStreetMap wholesalers for a product term · <strong>sample:</strong> bundled offline demo results (works without internet).</p>
          <div class="row wrap gap">
            <button type="button" class="chip-btn" data-exim-fill="sample: offline demo discovery">Use offline sample source</button>
            <button type="button" class="chip-btn" data-exim-fill="query: basmati rice importer wholesale distributor UAE contact email phone">Sample query line</button>
          </div>
          <label class="field-label" for="run-queries">Queries per run <span class="muted">(web-search runs)</span></label>
          <input id="run-queries" name="maxQueries" type="number" min="1" max="40" value="6">
          <label class="check"><input type="checkbox" name="enrich" value="1" checked> Enrich seeds from their websites (find email/phone before admitting)</label>
          <p class="tiny muted">Search provider: <strong>${e(searchProvider === 'brave' ? 'Brave Search API' : searchProvider === 'serper' ? 'Serper.dev' : 'DuckDuckGo HTML (no key)')}</strong>. Set <span class="mono">EXIM_SEARCH_PROVIDER</span> and <span class="mono">EXIM_SEARCH_API_KEY</span> to switch to a free-tier key.</p>
          <button class="btn primary" type="submit">Start manual run</button>
          <div id="exim-run-status" class="status-line" aria-live="polite"></div>
        </div>
      </div>
    </form>
    <section class="panel">
      <div class="panel-head"><h2>How a run works</h2><a class="link small" href="/exim/runs">Run history →</a></div>
      <ol class="steps">
        <li><strong>Search.</strong> Free queries built from your commodities × regions (or your own source lines).</li>
        <li><strong>Gate.</strong> Only rows with an email or phone become buyers. Rows with a website only go to the enrichment queue; rows with nothing are rejected.</li>
        <li><strong>Enrich.</strong> Each seed's public homepage/contact page is read (robots.txt respected) for an email, phone, website and social profile.</li>
        <li><strong>Score + dedupe.</strong> ICP score 0–100; an existing buyer only gets missing fields filled and is flagged as an active repeat buyer.</li>
        <li><strong>Report.</strong> Admitted vs rejected counts, source errors, shortfall against your target, carry-over per commodity.</li>
      </ol>
    </section>
  `;
  return layout({ title: 'EXIM — New manual run', user, body, active: '/exim/run', scripts: ['/confirm.js', '/exim.js'] });
}

// ---------- Runs history ----------

export function eximRunsPage({ user, runs }) {
  const rows = runs.map((r) => `
    <tr>
      <td><a class="link" href="/exim/runs/${r.id}">#${r.id}</a></td>
      <td>${e(r.name)}</td>
      <td><span class="pill">${e(r.mode)}</span></td>
      <td><span class="pill ${r.status === 'completed' ? 'ok' : r.status === 'failed' ? 'err' : 'warn'}">${e(r.status)}</span></td>
      <td>${money(r.found)}</td>
      <td><strong>${money(r.admitted)}</strong></td>
      <td>${money(r.rejected)}</td>
      <td>${money(r.shortfall)}</td>
      <td class="small">${e((r.started_at || '').slice(0, 16).replace('T', ' '))}</td>
    </tr>`).join('');
  const body = `
    <section class="page-head">
      <div>
        <p class="eyebrow">EXIM Buyer Intelligence</p>
        <h1>Run history</h1>
        <p class="muted">Manual runs only — each one is triggered by you.</p>
      </div>
      <a class="btn primary small" href="/exim/run">New manual run</a>
    </section>
    <section class="panel">
      ${runs.length ? `
      <div class="table-wrap">
        <table class="data compact">
          <thead><tr><th scope="col">Run</th><th scope="col">Name</th><th scope="col">Mode</th><th scope="col">Status</th><th scope="col">Found</th><th scope="col">Admitted</th><th scope="col">Rejected</th><th scope="col">Shortfall</th><th scope="col">Started</th></tr></thead>
          <tbody>${rows}</tbody>
        </table>
      </div>` : emptyState({ icon: '↗', title: 'No runs yet', body: 'Run discovery once and its source report will be listed here with candidates, admissions, rejections and shortfall.', action: '<a class="btn primary small" href="/exim/run">New manual run</a>' })}
    </section>
  `;
  return layout({ title: 'EXIM — Runs', user, body, active: '/exim/runs', scripts: ['/confirm.js', '/exim.js'] });
}

export function eximRunDetailPage({ user, run }) {
  const summary = run.summary || {};
  const items = (run.items || []).map((it) => `
    <tr>
      <td>${e(it.source_kind)}</td>
      <td class="mono small">${e((it.source_value || '').slice(0, 90) || 'auto queries')}</td>
      <td><span class="pill ${it.status === 'done' ? 'ok' : it.status === 'failed' ? 'err' : 'warn'}">${e(it.status)}</span></td>
      <td>${money(it.candidates)}</td>
      <td>${money(it.admitted)}</td>
      <td>${money(it.rejected)}</td>
      <td class="small">${e(it.error || (it.notes || '').slice(0, 200) || '')}</td>
    </tr>`).join('');
  const reasons = Object.entries(summary.reasons || {}).map(([k, v]) => `<span class="pill warn">${e(k)}: ${v}</span>`).join(' ');
  const carried = (summary.carried_forward_segments || []).map((c) => `<span class="pill warn">${e(c.segment)} (${c.shortfall})</span>`).join(' ');
  const body = `
    <section class="page-head">
      <div>
        ${breadcrumb([{ href: '/exim', label: 'EXIM CRM' }, { href: '/exim/runs', label: 'Runs' }, { label: `Run #${run.id}` }])}
        <h1>Run #${run.id}</h1>
        <p class="muted">${e(run.name)} · ${e(run.mode)} · ${e((run.started_at || '').slice(0, 16).replace('T', ' '))}</p>
      </div>
      <span class="pill ${run.status === 'completed' ? 'ok' : run.status === 'failed' ? 'err' : 'warn'}">${e(run.status)}</span>
    </section>
    <section class="stat-grid compact">
      <div class="stat"><span class="num">${money(run.found)}</span><span class="lbl">Candidates found</span></div>
      <div class="stat"><span class="num">${money(run.admitted)}</span><span class="lbl">Admitted to CRM</span></div>
      <div class="stat"><span class="num">${money(run.rejected)}</span><span class="lbl">Rejected</span></div>
      <div class="stat"><span class="num">${money(run.shortfall)}</span><span class="lbl">Shortfall vs ${money(run.target)} target</span></div>
      <div class="stat"><span class="num">${money(run.carried_forward)}</span><span class="lbl">Carried to next run</span></div>
    </section>
    <section class="panel">
      <h2>What happened</h2>
      ${summary.note ? `<div class="alert ${run.shortfall > 0 ? 'warn' : 'ok'}">${e(summary.note)}</div>` : ''}
      ${reasons ? `<p class="small"><strong>Reasons rows were held back / rejected:</strong> ${reasons}</p>` : ''}
      ${carried ? `<p class="small"><strong>Carried-forward segments:</strong> ${carried}</p>` : ''}
      ${(summary.source_errors || []).length ? `<p class="small muted"><strong>Source notes:</strong> ${summary.source_errors.map((x) => e(x)).join('; ')}</p>` : ''}
      <table class="kv">
        <tr><th>Target</th><td>${money(run.target)} / month</td></tr>
        <tr><th>Admitted</th><td>${money(run.admitted)}</td></tr>
        <tr><th>Shortfall</th><td>${money(run.shortfall)}</td></tr>
        <tr><th>Enriched from websites</th><td>${money(summary.enriched || 0)}${summary.seeds_pending ? ` · ${summary.seeds_pending} seed(s) still pending` : ''}</td></tr>
        <tr><th>Priorities used</th><td>${(summary.priority_industries || []).map((x) => e(x)).join(', ') || '—'}</td></tr>
      </table>
    </section>
    <section class="panel">
      <h2>Sources in this run</h2>
      ${items ? `<div class="table-wrap"><table class="data compact"><thead><tr><th scope="col">Kind</th><th scope="col">Value</th><th scope="col">Status</th><th scope="col">Candidates</th><th scope="col">Admitted</th><th scope="col">Rejected</th><th scope="col">Notes</th></tr></thead><tbody>${items}</tbody></table></div>` : '<p class="muted">No sources recorded.</p>'}
    </section>
  `;
  return layout({ title: `EXIM run #${run.id}`, user, body, active: '/exim/runs' });
}

// ---------- Import / upload ----------

function importResultBanner(result) {
  if (!result) return '';
  const bits = [];
  if (result.found !== undefined) bits.push(`${result.found} row(s) read`);
  if (result.created !== undefined) bits.push(`${result.created} new buyer(s)`);
  if (result.merged !== undefined) bits.push(`${result.merged} merged into existing buyers`);
  if (result.seeds !== undefined) bits.push(`${result.seeds} enrichment seed(s)`);
  if (result.rejected !== undefined) bits.push(`${result.rejected} rejected`);
  if (result.enriched !== undefined) bits.push(`${result.enriched} seed(s) enriched and promoted`);
  if (result.processed !== undefined && result.enriched === undefined) bits.push(`${result.processed} seed(s) processed`);
  const reasons = Object.entries(result.reasons || {}).map(([k, v]) => `<span class="pill warn">${e(k)}: ${v}</span>`).join(' ');
  const error = result.error ? `<div class="muted small">${e(result.error)}</div>` : '';
  return `<div class="alert ${result.error ? 'error' : 'ok'}"><strong>Import result:</strong> ${e(bits.join(' · ') || 'done')}${reasons ? ` — ${reasons}` : ''}${error}</div>`;
}

export function eximImportPage({ user, seeds = 0, pendingSeeds = 0, jobs = [], result = null }) {
  const body = `
    <section class="page-head">
      <div>
        <p class="eyebrow">EXIM Buyer Intelligence · Import</p>
        <h1>Import &amp; clean an export</h1>
        <p class="muted">Upload a CSV/TSV/JSON export you already own (Volza, Dollar Business, BE Exports, Panjiva, ExportGenius, a Google Sheet, a saved directory page). Columns are mapped automatically, brokers/agents are rejected, rows without email/phone become enrichment seeds, and duplicates are merged (missing fields filled only).</p>
      </div>
    </section>
    ${importResultBanner(result)}
    <div class="two-col">
      <section class="panel">
        <h2>Paste rows</h2>
        <form method="post" action="/exim/import" class="stack">
          <label class="field-label" for="import-text">Paste CSV / TSV / JSON</label>
          <textarea id="import-text" name="content" rows="10" spellcheck="false" placeholder="Importer Name,Contact Person,Designation,Email,Mobile,Website,Country,Product,HS Code,Shipment Value,Container
Nordic Roasters AB,,,info@nordicroasters.se,+46 8 123 4567,nordicroasters.se,Sweden,Coffee,0901,&quot;$60,000&quot;,2 x 40HC"></textarea>
          <label>Source label <span class="muted">(optional)</span><input name="source" maxlength="80" placeholder="volza-export-nov.csv"></label>
          <button class="btn primary" type="submit">Import rows</button>
        </form>
      </section>
      <section class="panel">
        <h2>Upload a file</h2>
        <form method="post" action="/exim/import/upload" enctype="multipart/form-data" class="stack">
          <label class="file-label">CSV, TSV, JSON, HTML
            <input type="file" name="file" accept=".csv,.tsv,.json,.html,.htm,.txt">
          </label>
          <label>Source label <span class="muted">(optional)</span><input name="source" maxlength="80" placeholder="dollarbusiness-export.csv"></label>
          <button class="btn primary" type="submit">Upload &amp; import</button>
        </form>
        <h3 class="small-head">Or import from LeadForge</h3>
        <form method="post" action="/exim/import/leadforge" class="stack">
          <label>Existing extraction job
            <select name="job_id">
              <option value="">All stored leads</option>
              ${jobs.map((j) => `<option value="${j.id}">#${j.id} — ${e(j.name)} (${j.lead_count || 0} leads)</option>`).join('')}
            </select>
          </label>
          <button class="btn ghost" type="submit">Import into EXIM CRM</button>
        </form>
      </section>
    </div>
    <section class="panel">
      <div class="panel-head">
        <h2>Enrichment queue</h2>
        <form method="post" action="/exim/enrich" class="inline"><button class="btn primary small" type="submit">Enrich ${pendingSeeds} pending seed${pendingSeeds === 1 ? '' : 's'} now</button></form>
      </div>
      <p class="muted small">${seeds} seed${seeds === 1 ? '' : 's'} on file · ${pendingSeeds} pending. A seed is a company without a direct email/phone yet (e.g. a raw Volza shipment row). Enrichment reads the company's public homepage/contact page for email, phone, website and socials, then admits it to the CRM if a channel is found.</p>
      <p class="tiny muted">Column names are matched fuzzily: e.g. “Importer Name”, “Company”, “Buyer” → company; “Contact Person”, “Full Name” → contact; “Designation”, “Job Title” → title; “Mobile”, “WhatsApp”, “Tel” → phone; “HS Code”, “HSN” → hs_code; “Shipment Value”, “Value USD” → shipment_value; “Container”, “Qty” → container.</p>
    </section>
  `;
  return layout({ title: 'EXIM — Import', user, body, active: '/exim/import', scripts: ['/confirm.js', '/exim.js'] });
}

// ---------- EXIM dashboard / KPI ----------

export function eximDashboardPage({ user, stats }) {
  const kpiRows = stats.kpis.map((k) => {
    const value = k.kind === 'pct' ? `${k.value}%` : money(k.value);
    const bad = k.id === 'shortfall_carried' ? k.value > 0 : false;
    return `<tr>
      <td>${e(k.label)}</td>
      <td><strong>${value}</strong></td>
      <td class="muted">${e(k.benchmark)}</td>
      <td>${bad ? '<span class="pill warn">shortfall</span>' : '<span class="pill ok">on track</span>'}</td>
    </tr>`;
  }).join('');
  const bar = (items, key = 'n') => items.map((i) => `<li><span class="pill">${e(String(i.tier || i.status || i.region || i.industry || i.source || '—'))}</span><span class="muted">${money(i[key])}</span></li>`).join('') || '<li class="muted">—</li>';
  const carryRows = (stats.carryover || []).filter((c) => c.shortfall > 0).slice(0, 12).map((c) => `<tr><td>${e(c.segment)}</td><td>${money(c.admitted)} / ${money(c.target)}</td><td>${money(c.shortfall)}</td></tr>`).join('');
  const body = `
    <section class="page-head">
      <div>
        <p class="eyebrow">EXIM Buyer Intelligence · ${e(stats.month)}</p>
        <h1>Buyer intelligence dashboard</h1>
        <p class="muted">Monthly target ${money(stats.target)} qualified buyers. ${stats.shortfall > 0 ? `<strong>${money(stats.shortfall)} short</strong> — carried into next run's priority.` : 'Target met for this month.'}</p>
      </div>
      <div class="row gap wrap">
        <a class="btn primary small" href="/exim/run">New manual run</a>
        <a class="btn ghost small" href="/exim/import">Import export</a>
      </div>
    </section>

    <section class="stat-grid">
      <div class="stat"><span class="num">${money(stats.thisMonth)}</span><span class="lbl">Buyers added this month</span></div>
      <div class="stat"><span class="num">${money(stats.total)}</span><span class="lbl">Total buyers in CRM</span></div>
      <div class="stat"><span class="num">${money(stats.channels?.channel_complete || 0)}</span><span class="lbl">Email + phone</span></div>
      <div class="stat"><span class="num">${money(stats.channels?.repeat_buyers || 0)}</span><span class="lbl">Repeat buyers</span></div>
      <div class="stat"><span class="num">${money(stats.pendingSeeds)}</span><span class="lbl">Seeds to enrich</span></div>
    </section>

    <div class="two-col">
      <section class="panel">
        <h2>KPIs vs benchmarks</h2>
        <div class="table-wrap"><table class="data compact"><thead><tr><th scope="col">KPI</th><th scope="col">This month</th><th scope="col">Benchmark</th><th scope="col"><span class="sr-only">Status</span></th></tr></thead><tbody>${kpiRows}</tbody></table></div>
        <p class="tiny muted">${e(stats.kpi_reference)}</p>
      </section>
      <section class="panel">
        <h2>Shortfall &amp; carry-over</h2>
        ${carryRows ? `<div class="table-wrap"><table class="data compact"><thead><tr><th scope="col">Commodity</th><th scope="col">Admitted / target</th><th scope="col">Shortfall</th></tr></thead><tbody>${carryRows}</tbody></table></div>` : emptyState({ icon: '∅', title: 'No carry-over yet', body: 'The monthly roll-up appears after your first manual run. Any shortfall is carried into the next run as a priority.', action: '<a class="btn ghost small" href="/exim/run">Start a manual run</a>' })}
      </section>
    </div>

    <div class="two-col">
      <section class="panel"><h2>By tier</h2><ul class="mini-list">${bar(stats.byTier)}</ul></section>
      <section class="panel"><h2>By status</h2><ul class="mini-list">${bar(stats.byStatus)}</ul></section>
    </div>
    <div class="two-col">
      <section class="panel"><h2>By region</h2><ul class="mini-list">${bar(stats.byRegion)}</ul></section>
      <section class="panel"><h2>By source</h2><ul class="mini-list">${bar(stats.bySource)}</ul></section>
    </div>
    <section class="panel">
      <div class="panel-head"><h2>Recent runs</h2><a class="link small" href="/exim/runs">All runs →</a></div>
      ${(stats.runs || []).length ? `<div class="table-wrap"><table class="data compact"><thead><tr><th scope="col">#</th><th scope="col">Name</th><th scope="col">Status</th><th scope="col">Admitted</th><th scope="col">Shortfall</th></tr></thead><tbody>${stats.runs.map((r) => `<tr><td><a class="link" href="/exim/runs/${r.id}">#${r.id}</a></td><td>${e(r.name)}</td><td><span class="pill">${e(r.status)}</span></td><td>${money(r.admitted)}</td><td>${money(r.shortfall)}</td></tr>`).join('')}</tbody></table></div>` : emptyState({ icon: '↗', title: 'No runs yet', body: 'Runs are manual and on-demand. Start one to search free public sources for buyers in your target commodities and regions.', action: '<a class="btn primary small" href="/exim/run">Start a manual run</a>' })}
    </section>
  `;
  return layout({ title: 'EXIM — Buyer intelligence', user, body, active: '/exim', scripts: ['/confirm.js', '/exim.js'] });
}

// ---------- Sources & help ----------

export function eximSourcesPage({ user }) {
  const body = `
    <section class="page-head">
      <div>
        <p class="eyebrow">EXIM Buyer Intelligence · Sources</p>
        <h1>Free sources &amp; rules</h1>
      </div>
    </section>
    <div class="two-col">
      <section class="panel">
        <h2>Where buyers come from (₹0)</h2>
        <ul class="mini-list">
          <li><span><strong>DuckDuckGo HTML</strong></span><span class="muted">no key</span></li>
          <li><span><strong>Brave Search API</strong></span><span class="muted">free tier key (optional)</span></li>
          <li><span><strong>Serper.dev</strong></span><span class="muted">free tier key (optional)</span></li>
          <li><span><strong>OpenStreetMap / Overpass</strong></span><span class="muted">public, no key</span></li>
          <li><span><strong>Association / directory pages</strong></span><span class="muted">public member lists</span></li>
          <li><span><strong>Company websites</strong></span><span class="muted">homepage + contact/about</span></li>
          <li><span><strong>Your own portal exports</strong></span><span class="muted">Volza, Dollar Business, BE Exports…</span></li>
        </ul>
        <p class="tiny muted">Paid port-data platforms are login-gated. LeadForge never logs in, pays, or bypasses them: if you already have an export from a subscription you hold, upload it and this module cleans, dedupes and enriches it.</p>
      </section>
      <section class="panel">
        <h2>Target profile</h2>
        <table class="kv">
          <tr><th>Role</th><td>${TARGET_ROLES.map((r) => e(r.label)).join(' · ')}</td></tr>
          <tr><th>Company types</th><td>Direct importer · Wholesale distributor · Retail chain · OEM/manufacturer · Trade association</td></tr>
          <tr><th>Excluded</th><td>Brokers, agents, indenters, freight forwarders</td></tr>
          <tr><th>Regions</th><td>${Object.values(REGIONS).map((r) => e(r.label)).join(' · ')}</td></tr>
          <tr><th>Commodities</th><td>${INDUSTRIES.map((i) => e(i.label)).join(' · ')}</td></tr>
          <tr><th>Lead gate</th><td>Email or phone required (generic info@/sales@ accepted). Website-only rows go to enrichment first.</td></tr>
          <tr><th>Dedupe</th><td>Fill missing fields only; flag active repeat buyer with updated date.</td></tr>
          <tr><th>Volume</th><td>${money(KPI_BENCHMARKS.target_leads_per_month)} / month; shortfall reported and carried forward.</td></tr>
        </table>
        <p class="tiny muted">Reference: ${e(KPI_BENCHMARKS.source)}</p>
      </section>
    </div>
  `;
  return layout({ title: 'EXIM — Sources', user, body, active: '/exim/sources' });
}

export { EXIM_COLUMNS };

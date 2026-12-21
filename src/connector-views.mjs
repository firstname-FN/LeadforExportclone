// Server-rendered views for Connections ("bring your own lead source").
//
// Written for a non-technical user: three plain steps (pick a provider →
// paste your key → press Connect), no technical fields on screen unless the
// user opens "Advanced options", and every label in everyday words. Plain
// template strings, escaped, no framework, no inline scripts (CSP-safe).

import { escapeHtml as e } from './lib/security.mjs';
import { layout, breadcrumb, emptyState } from './views.mjs';
import { CONNECTOR_PRESETS, MAP_FIELDS, linesFrom, maskSecretMap, maskSecretValue } from './lib/connectors.mjs';

const AUTH_MODES = [
  ['bearer', 'Bear in the “Authorization” header (most common)'],
  ['header', 'In its own header (e.g. x-api-key)'],
  ['query', 'In the web address (e.g. ?api_key=…)'],
  ['none', 'No key needed (public link)'],
];

const PAGINATION_TYPES = [
  ['page', 'Page number (page=1, 2, 3…)'],
  ['offset', 'Start from record (offset=0, 25, 50…)'],
  ['cursor', 'A cursor token from the previous page'],
  ['none', 'Just one request'],
];

const SAMPLE_CONNECTIONS = [
  { label: 'Sample: Apollo people', base_url: 'demo://apollo-contacts', path: '/people', records_path: 'people', field_map: 'phone: phone_numbers.sanitized_number', blurb: '5 people with emails and phones' },
  { label: 'Sample: Hunter emails', base_url: 'demo://hunter-domain-search', path: '/v2/domain-search', records_path: 'data.emails', field_map: 'email: value\nname: first_name\ntitle: position', blurb: '3 email addresses for a company site' },
  { label: 'Sample: Snov emails', base_url: 'demo://snov-domain-emails', path: '/v1/get-domain-emails-with-info', records_path: 'data.emails', field_map: 'email: email\nname: firstName\ntitle: position\ncompany: companyName', blurb: '3 people who work at a company' },
];

function connectorTabs(active) {
  const tabs = [
    ['/connectors', 'My connections'],
    ['/connectors/new', 'Add a connection'],
    ['/connectors/guide', 'Step-by-step guide'],
  ];
  return `<nav class="trade-tabs" aria-label="Connection pages"><ul class="chips">${tabs.map(([href, label]) => {
    const on = href === active;
    return `<li><a class="chip${on ? ' active' : ''}" href="${href}"${on ? ' aria-current="page"' : ''}>${e(label)}</a></li>`;
  }).join('')}</ul></nav>`;
}

function statusWord(status) {
  if (status === 'completed') return 'Worked';
  if (status === 'partial') return 'Worked, with a warning';
  if (status === 'failed') return "Didn't work";
  return 'Running';
}
function statusTone(status) {
  return status === 'completed' ? 'ok' : status === 'failed' ? 'err' : status === 'partial' ? 'warn' : '';
}
function statusPill(status) {
  return `<span class="pill ${statusTone(status)}">${e(statusWord(status))}</span>`;
}

/** Turn a run row into one plain sentence. */
function runSentence(run) {
  if (!run) return '';
  if (run.status === 'failed') return run.error || 'The connection could not get any leads.';
  const bits = [];
  bits.push(`${run.leads_imported} new lead${run.leads_imported === 1 ? '' : 's'}`);
  if (run.duplicates) bits.push(`${run.duplicates} already had`);
  if (run.dropped) bits.push(`${run.dropped} skipped (no email or phone)`);
  return bits.join(' · ');
}

function friendlyTime(iso) {
  if (!iso) return 'never';
  return String(iso).replace('T', ' ').slice(0, 16);
}

function errorList(errors) {
  if (!errors || !errors.length) return '';
  return `<div class="alert error" role="alert"><strong>Please check this:</strong><ul class="reasons">${errors.map((x) => `<li>${e(x)}</li>`).join('')}</ul></div>`;
}

function stepsStrip() {
  return `<section class="connector-steps" aria-label="How it works in three steps">
    <ol>
      <li><span class="step-num" aria-hidden="true">1</span><strong>Pick where your leads come from</strong><span>Apollo, Hunter, Snov, Prospeo, Aplify — or any other lead service you already pay for.</span></li>
      <li><span class="step-num" aria-hidden="true">2</span><strong>Paste your key</strong><span>It's the password-like code your provider gives you. We store it locked and never show it again.</span></li>
      <li><span class="step-num" aria-hidden="true">3</span><strong>Press “Connect and get leads”</strong><span>Leads appear in your Leads list. Press “Get more leads” any time — it keeps them without duplicates.</span></li>
    </ol>
  </section>`;
}

function keyNotice() {
  return `<p class="key-notice"><span aria-hidden="true">🔒</span> Your key is stored locked (encrypted) and can never be seen again — not by us in the app, not on any page, not in exports. Only you can use it, and only from your own account.</p>`;
}

function presetLabelFor(connector, connectors) {
  const hit = CONNECTOR_PRESETS.find((p) => p.base_url && p.base_url === connector.base_url);
  return hit ? hit.name : (connector.platform_label || connector.name);
}

// ---------------------------------------------------------------------------
// My connections (/connectors)
// ---------------------------------------------------------------------------

function connectionCard(c, { leads = 0, lastRun = null } = {}) {
  const provider = presetLabelFor(c);
  const last = lastRun
    ? (lastRun.error
      ? `Last try didn't work: ${e(lastRun.error)}`
      : `Last time: ${e(runSentence(lastRun))}`)
    : 'Not used yet — press “Get leads now”.';
  return `
    <article class="source-card connector-card" id="connector-${c.id}">
      <div class="row between">
        <h3><a class="link" href="/connectors/${c.id}">${e(c.name)}</a></h3>
        <span class="pill ${c.is_active ? 'ok' : ''}">${c.is_active ? 'On' : 'Paused'}</span>
      </div>
      <p class="muted small">${e(provider)}${c.has_key ? ' · <span class="connector-key-ok">Key saved 🔒</span>' : ' · no key saved'}</p>
      <p class="connector-count"><strong>${e(leads)}</strong> lead${leads === 1 ? '' : 's'} in your Leads list from this connection</p>
      <p class="muted small">${last}</p>
      <div class="row wrap gap">
        <form method="post" action="/connectors/${c.id}/run" class="inline">
          <button class="btn primary small" type="submit">Get leads now</button>
        </form>
        <a class="btn ghost small" href="/leads?platform=${encodeURIComponent(c.platform)}">See leads</a>
        <a class="btn ghost small" href="/connectors/${c.id}/edit">Edit</a>
        <form method="post" action="/connectors/${c.id}/delete" class="inline" data-delete-connection="${c.id}">
          <button class="btn ghost small danger" type="submit" data-confirm="Delete this connection? Your saved key is thrown away and it stops fetching leads. Leads already in your list stay.">Delete</button>
        </form>
      </div>
    </article>`;
}

export function connectorsPage({ user, connectors, latestByConnector = {}, counts = {}, stats = {} }) {
  const totalLeads = Object.values(counts).reduce((a, b) => a + b, 0);
  const cards = connectors.length
    ? `<section class="source-grid" aria-label="Your connections">${connectors.map((c) => connectionCard(c, {
      leads: counts[c.platform] || 0, lastRun: latestByConnector[c.id] || null,
    })).join('')}</section>`
    : emptyState({
      icon: '🔌',
      title: 'No connections yet',
      body: 'Connect the lead service you already use — Aplify, Apollo, Hunter, Snov, Prospeo or any other — and its leads will come straight into your Leads list. It takes about a minute, and there is no limit on how many leads you can bring in.',
      action: '<a class="btn primary small" href="/connectors/new">Add your first connection</a><a class="btn ghost small" href="/connectors/guide">Show me how</a>',
    });

  const sampleLinks = SAMPLE_CONNECTIONS.map((s) => `<li>
      <span><strong>${e(s.label)}</strong><span class="muted small"> — ${e(s.blurb)}</span></span>
      <a class="btn ghost small" href="/connectors/new?sample=${encodeURIComponent(s.base_url)}">Try it</a>
    </li>`).join('');

  const body = `
    <section class="page-head">
      <div>
        ${breadcrumb([{ href: '/connectors', label: 'Connections' }])}
        <h1>Connections</h1>
        <p class="muted">Bring leads in from your own lead service. Pick a provider, paste the key they gave you, and press Connect — the leads show up in your Leads list. Free and unlimited: no credits, no quotas, no payment.</p>
      </div>
      <div class="row gap wrap">
        <a class="btn primary" href="/connectors/new">Add a connection</a>
        <a class="btn ghost" href="/connectors/guide">Step-by-step guide</a>
      </div>
    </section>
    ${connectorTabs('/connectors')}
    ${stepsStrip()}

    <section class="stat-grid compact" aria-label="Your connections so far">
      <div class="stat"><span class="num">${e(connectors.length)}</span><span class="lbl">Connections</span></div>
      <div class="stat"><span class="num">${e(connectors.filter((c) => c.is_active).length)}</span><span class="lbl">Switched on</span></div>
      <div class="stat"><span class="num">${e(totalLeads)}</span><span class="lbl">Leads brought in</span></div>
      <div class="stat"><span class="num">${e(stats.runs ?? 0)}</span><span class="lbl">Times used</span></div>
    </section>

    ${cards}

    <div class="two-col">
      <section class="panel">
        <div class="panel-head"><h2>No key yet? Try it with sample data</h2></div>
        <p class="muted small">These examples use built-in sample leads, so you can see how it works before you connect your own service. Nothing is sent to the internet and no key is needed.</p>
        <ul class="mini-list">${sampleLinks}</ul>
      </section>
      <section class="panel">
        <div class="panel-head"><h2>Is my key safe?</h2></div>
        <ul class="reasons">
          <li>Your key is <strong>locked with encryption</strong> before it is saved. We can’t display it again after you press Connect.</li>
          <li>It is <strong>never shown</strong> in the app, in exports, or in error messages.</li>
          <li>Only <strong>your account</strong> can use it, and only when you press a button.</li>
          <li>Keep your key to yourself — treat it like a password.</li>
        </ul>
        <a class="link small" href="/connectors/guide#safety">Read more about safety →</a>
      </section>
    </div>

    <p class="tiny muted center"><a class="link" href="/connectors/runs">See what happened every time you used a connection →</a></p>
  `;
  return layout({ title: 'Connections', user, body, active: '/connectors', scripts: ['/confirm.js', '/connectors.js'] });
}

// ---------------------------------------------------------------------------
// Add a connection (/connectors/new) — the simple, plug-and-play form
// ---------------------------------------------------------------------------

function providerCard(p, selected) {
  return `<label class="choice-card${selected ? ' selected' : ''}">
    <input type="radio" name="provider" value="${e(p.id)}"${selected ? ' checked' : ''}>
    <span class="choice-body">
      <span class="choice-title">${e(p.name)}</span>
      <span class="choice-tagline">${e(p.tagline || '')}</span>
    </span>
  </label>`;
}

export function connectorNewPage({ user, providers = [], values = {}, errors = [], sample = null, customOpen = false }) {
  const v = values || {};
  const selected = v.provider || (providers[0] && providers[0].id) || '';
  const preset = CONNECTOR_PRESETS.find((p) => p.id === selected) || CONNECTOR_PRESETS[0];
  const isCustom = selected === 'custom';

  return layout({
    title: 'Add a connection',
    user,
    active: '/connectors/new',
    scripts: ['/confirm.js', '/connectors.js'],
    body: `
    <section class="page-head">
      <div>
        ${breadcrumb([{ href: '/connectors', label: 'Connections' }, { label: 'Add a connection' }])}
        <h1>Add a connection</h1>
        <p class="muted">Choose where your leads come from, paste your key, and press the button. That's all. We have already set up the technical parts for you.</p>
      </div>
      <a class="btn ghost small" href="/connectors">Back to connections</a>
    </section>
    ${connectorTabs('/connectors/new')}
    ${stepsStrip()}
    ${errorList(errors)}
    ${sample ? `<div class="alert ok" role="status"><strong>Sample mode is on.</strong> This connection uses built-in sample leads — no internet and no key needed. Press “Connect and get leads” to see it work.</div>` : ''}

    <form id="connect-form" method="post" action="/connectors" class="panel stack connector-form" autocomplete="off">
      <input type="hidden" name="go" value="run">

      <div class="stack">
        <h2 class="form-step-title"><span class="step-num" aria-hidden="true">1</span> ${sample ? 'A ready-made sample, just for a test' : 'Who gives you your leads?'}</h2>
        ${sample ? `
          <input type="hidden" name="sample_base" value="${e(sample.base_url)}">
          <input type="hidden" name="provider" value="custom">
          <input type="hidden" name="advanced" value="1">
          <div class="alert" role="status"><strong>Sample connection</strong> — the fields are already filled in for you. Just press “Connect and get leads” at the bottom.</div>
          <input type="hidden" name="sample_preset" value="1">
        ` : `<div class="choice-grid" role="radiogroup" aria-label="Choose your lead provider">
          ${providers.map((p) => providerCard(p, p.id === selected)).join('')}
        </div>`}
        <p class="tiny muted">Not sure which one? <a class="link" href="/connectors/guide#find-key">The guide shows where to find your key for each provider.</a></p>
      </div>

      ${sample ? '' : `
      <div class="stack">
        <h2 class="form-step-title"><span class="step-num" aria-hidden="true">2</span> Paste the key your provider gave you</h2>
        <label class="field-label" for="c-key">Your API key / access token
          <input id="c-key" name="api_key" type="password" autocomplete="off" autocapitalize="off" spellcheck="false" value="" placeholder="${e(preset.keyPlaceholder || 'Paste your key here')}">
        </label>
        <label class="check connector-show-key"><input type="checkbox" data-show-key="c-key"> Show the key while I type (so I can check for mistakes)</label>
        ${keyNotice()}
        <label class="field-label" for="c-name">Give this connection a name <span class="hint">(optional)</span>
          <input id="c-name" name="name" type="text" maxlength="100" value="${e(v.name || '')}" placeholder="e.g. ${e(preset.name)} — my leads">
        </label>
        ${preset.needsValue ? `<label class="field-label" for="c-value">${e(preset.valueLabel || 'What leads do you want?')}
            <input id="c-value" name="value" type="text" maxlength="200" value="${e(v.value || '')}" placeholder="${e(preset.valueParam === 'domain' ? 'e.g. northstarrobotics.com' : 'e.g. rice importers in Dubai')}">
            ${preset.valueHint ? `<span class="hint">${e(preset.valueHint)}</span>` : ''}
          </label>` : (preset.id !== 'custom' ? `<label class="field-label" for="c-value">${e(preset.valueLabel || 'Optional: what leads do you want?')}
            <input id="c-value" name="value" type="text" maxlength="200" value="${e(v.value || '')}" placeholder="e.g. purchasing managers in India">
          </label>` : '')}
      </div>

      <div class="stack">
        <h2 class="form-step-title"><span class="step-num" aria-hidden="true">3</span> How many leads to bring in now?</h2>
        <label class="field-label" for="c-pages">Pages to fetch <span class="hint">(optional — leave as it is)</span>
          <input id="c-pages" name="pages" type="number" min="1" max="50" value="${e(v.pages ?? (preset.pagination?.max_pages ?? 5))}">
          <span class="hint">Each page brings in up to ${e(preset.pagination?.size ?? 25)} leads. You can press “Get more leads” later — leads you already have are not duplicated.</span>
        </label>
      </div>

      ${sample ? '' : '<input type="hidden" name="advanced" id="connect-advanced-marker" value="0">'}
      <details class="disclosure connector-advanced" id="connect-advanced"${isCustom || customOpen ? ' open' : ''}>
        <summary>Advanced options — only if you are technical (or “Any other API” is selected)</summary>
        <p class="tiny muted">Everything here is pre-filled for the provider you picked. You only need this for “Any other API”, or if your provider changed its web address.</p>
        <div class="two-col">
          <div class="stack">
            <label class="field-label" for="c-base">Web address of the API
              <input id="c-base" name="base_url" type="text" value="${e(v.base_url || (sample ? sample.base_url : (isCustom ? '' : preset.base_url || '')))}" placeholder="https://api.example.com">
              <span class="hint">Only the first part, e.g. <span class="mono">https://api.apollo.io</span>. Leave as it is for the chosen provider.</span>
            </label>
            <div class="row wrap gap">
              <div class="stack" style="flex:0 0 8rem">
                <label class="field-label" for="c-method">Method
                  <select id="c-method" name="method">
                    ${['GET', 'POST'].map((m) => `<option value="${m}"${(v.method || preset.method || 'GET') === m ? ' selected' : ''}>${m}</option>`).join('')}
                  </select>
                </label>
              </div>
              <div class="stack" style="flex:1 1 12rem">
                <label class="field-label" for="c-path">Path
                  <input id="c-path" name="path" type="text" value="${e(v.path || (sample ? sample.path : (isCustom ? '' : preset.path || '')))}" placeholder="/v1/leads">
                </label>
              </div>
            </div>
            <label class="field-label" for="c-auth">How the key travels
              <select id="c-auth" name="auth_mode">
                ${AUTH_MODES.map(([val, lbl]) => `<option value="${val}"${(v.auth_mode || (sample ? 'none' : preset.auth_mode || 'bearer')) === val ? ' selected' : ''}>${e(lbl)}</option>`).join('')}
              </select>
            </label>
            <label class="field-label" for="c-auth-header">Header / parameter name
              <input id="c-auth-header" name="auth_header" type="text" value="${e(v.auth_header || (sample ? 'Authorization' : preset.auth_header || 'Authorization'))}" placeholder="Authorization / x-api-key / api_key">
            </label>
            <label class="field-label" for="c-records">Where the list of leads is in the answer <span class="hint">(optional)</span>
              <input id="c-records" name="records_path" type="text" value="${e(v.records_path || (sample ? sample.records_path : (isCustom ? '' : preset.records_path || '')))}" placeholder="e.g. people  ·  data.emails">
            </label>
            <label class="field-label" for="c-label">Name shown on leads <span class="hint">(optional)</span>
              <input id="c-label" name="platform_label" type="text" value="${e(v.platform_label || (sample ? 'Sample' : preset.platform_label || ''))}" placeholder="e.g. Apollo">
            </label>
          </div>
          <div class="stack">
            <label class="field-label" for="c-headers">Extra headers <span class="hint">(one “Name: value” per line)</span>
              <textarea id="c-headers" name="headers" rows="2" spellcheck="false" placeholder="x-api-version: 2">${e(v.headers_text || '')}</textarea>
            </label>
            <label class="field-label" for="c-query">Extra search parameters <span class="hint">(one “key: value” per line, or JSON)</span>
              <textarea id="c-query" name="query" rows="3" spellcheck="false" placeholder="q: rice importer">${e(v.query_text || '')}</textarea>
              <span class="hint">Tokens <span class="mono">{page}</span>, <span class="mono">{per_page}</span>, <span class="mono">{offset}</span>, <span class="mono">{cursor}</span> are filled in automatically.</span>
            </label>
            <label class="field-label" for="c-body">JSON body <span class="hint">(POST only — “key: value” lines or JSON)</span>
              <textarea id="c-body" name="body" rows="2" spellcheck="false" placeholder="page: {page}">${e(v.body_text || '')}</textarea>
            </label>
            <label class="field-label" for="c-map">Field map <span class="hint">(optional — “field: path.in.answer” per line)</span>
              <textarea id="c-map" name="field_map" rows="4" spellcheck="false" placeholder="email: contact.email&#10;name: contact.full_name">${e(v.field_map_text || (sample ? sample.field_map : ''))}</textarea>
              <span class="hint">Fields: ${MAP_FIELDS.map(([k]) => `<span class="mono">${e(k)}</span>`).join(', ')}</span>
            </label>
          </div>
        </div>
        <div class="panel-head spaced"><h3>Pagination</h3></div>
        <div class="two-col">
          <div class="stack">
            <label class="field-label" for="c-pag-type">How the next page is requested
              <select id="c-pag-type" name="pagination_type">
                ${PAGINATION_TYPES.map(([val, lbl]) => `<option value="${val}"${(v.pagination_type || (sample ? 'none' : preset.pagination?.type || 'page')) === val ? ' selected' : ''}>${e(lbl)}</option>`).join('')}
              </select>
            </label>
            <div class="row wrap gap">
              <div class="stack" style="flex:1 1 8rem">
                <label class="field-label" for="c-pag-param">Parameter name
                  <input id="c-pag-param" name="pagination_param" type="text" value="${e(v.pagination_param || (preset.pagination?.param || 'page'))}" placeholder="page">
                </label>
              </div>
              <div class="stack" style="flex:1 1 6rem">
                <label class="field-label" for="c-pag-size">Records per page
                  <input id="c-pag-size" name="pagination_size" type="number" min="1" max="500" value="${e(v.pagination_size ?? (preset.pagination?.size ?? 25))}">
                </label>
              </div>
            </div>
          </div>
          <div class="stack">
            <div class="row wrap gap">
              <div class="stack" style="flex:1 1 8rem">
                <label class="field-label" for="c-pag-size-param">Size parameter <span class="hint">(optional)</span>
                  <input id="c-pag-size-param" name="pagination_size_param" type="text" value="${e(v.pagination_size_param || (preset.pagination?.size_param || ''))}" placeholder="per_page">
                </label>
              </div>
              <div class="stack" style="flex:1 1 6rem">
                <label class="field-label" for="c-max-pages">Most pages at once
                  <input id="c-max-pages" name="max_pages" type="number" min="1" max="50" value="${e(v.pages ?? (preset.pagination?.max_pages ?? 5))}">
                </label>
              </div>
              <div class="stack" style="flex:1 1 6rem">
                <label class="field-label" for="c-pag-start">Start at
                  <input id="c-pag-start" name="pagination_start" type="number" min="0" value="${e(v.pagination_start ?? (preset.pagination?.start ?? 1))}">
                </label>
              </div>
            </div>
            <label class="field-label" for="c-cursor-path">Cursor location <span class="hint">(cursor style only)</span>
              <input id="c-cursor-path" name="pagination_cursor_path" type="text" value="${e(v.pagination_cursor_path || (preset.pagination?.cursor_path || ''))}" placeholder="meta.next_cursor">
            </label>
            <input type="hidden" name="is_active" value="0">
            <label class="check"><input type="checkbox" name="is_active" value="1" checked> Switch this connection on</label>
          </div>
        </div>
      </details>`}

      ${sample ? `<div class="connector-submit">
        <button class="btn primary" type="submit">Connect and get leads</button>
        <a class="btn ghost" href="/connectors">Cancel</a>
        <p class="tiny muted">This uses built-in sample leads — no internet and no key needed. After it runs you can see the leads in your <a href="/leads">Leads</a> list.</p>
      </div>` : ''}
      ${!sample ? `<div class="connector-submit">
        <button class="btn primary" type="submit">Connect and get leads</button>
        <a class="btn ghost" href="/connectors">Cancel</a>
        <p class="tiny muted">We save your key locked, call your provider once, and put the leads straight into your <a href="/leads">Leads</a> list. You can press “Get more leads” any time.</p>
      </div>` : ''}
    </form>
    `,
  });
}

// ---------------------------------------------------------------------------
// Connection detail (/connectors/:id)
// ---------------------------------------------------------------------------

function runBanner(run) {
  if (!run) return '';
  const cls = run.status === 'completed' ? 'ok' : run.status === 'failed' ? 'error' : 'warn';
  const sample = run.detail?.sample || [];
  return `
    <div class="alert ${cls}" role="status">
      <strong>${e(statusWord(run.status))}.</strong> ${e(runSentence(run))}
      ${run.error ? `<div><strong>What to try:</strong> ${e(run.error)}</div>` : ''}
      ${sample.length ? `<div class="table-wrap" style="margin-top:.6rem"><table class="data compact"><thead><tr><th scope="col">Name</th><th scope="col">Title</th><th scope="col">Company</th><th scope="col">Email</th><th scope="col">Phone</th></tr></thead><tbody>${sample.map((s) => `<tr><td>${e(s.name || '—')}</td><td>${e(s.title || '—')}</td><td>${e(s.company || '—')}</td><td class="mono small">${e(s.email || '—')}</td><td class="mono small">${e(s.phone || '—')}</td></tr>`).join('')}</tbody></table></div>` : ''}
      <div class="row wrap gap" style="margin-top:.5rem"><a class="link small" href="/leads?platform=${encodeURIComponent(run.platform || '')}">See these leads →</a><a class="link small" href="/connectors/runs?run=${run.id}">What happened →</a></div>
    </div>`;
}

export function connectorDetailPage({ user, connector, runs = [], result = null, leadCount = 0 }) {
  const pagination = connector.pagination || {};
  const provider = presetLabelFor(connector);
  const fieldMapRows = Object.entries(connector.field_map || {}).map(([k, v]) => `<li><strong>${e(k)}</strong> comes from <span class="mono">${e(v)}</span></li>`).join('');
  const exportBase = `/api/export?format=csv&platform=${encodeURIComponent(connector.platform)}`;
  const queryShown = Object.keys(maskSecretMap(connector.query || {})).length
    ? Object.entries(maskSecretMap(connector.query)).map(([k, v]) => `<span class="chip">${e(k)}=${e(v)}</span>`).join(' ')
    : '<span class="muted">none</span>';
  const headersShown = Object.keys(connector.headers || {}).length
    ? Object.entries(maskSecretMap(connector.headers)).map(([k, v]) => `<span class="chip">${e(k)}: ${e(v)}</span>`).join(' ')
    : '<span class="muted">none</span>';

  const runRows = runs.slice(0, 20).map((r) => `<tr>
      <td class="small">${e(friendlyTime(r.started_at))}</td>
      <td>${statusPill(r.status)}</td>
      <td class="small">${e(runSentence(r))}</td>
      <td class="small error-cell">${r.error ? e(r.error) : ''}</td>
    </tr>`).join('');

  const body = `
    <section class="page-head">
      <div>
        ${breadcrumb([{ href: '/connectors', label: 'Connections' }, { label: connector.name }])}
        <h1>${e(connector.name)}</h1>
        <p class="muted">${e(provider)} · ${connector.is_active ? 'Switched on' : 'Paused'} · ${connector.has_key ? 'Key saved 🔒' : 'No key saved'}</p>
      </div>
      <div class="row gap wrap">
        <form method="post" action="/connectors/${connector.id}/run" class="inline">
          <button class="btn primary" type="submit">Get leads now</button>
        </form>
        <a class="btn ghost" href="/leads?platform=${encodeURIComponent(connector.platform)}">See leads (${leadCount})</a>
        <a class="btn ghost" href="/connectors/${connector.id}/edit">Edit</a>
        <a class="btn ghost" href="${exportBase}" download>Download CSV</a>
      </div>
    </section>

    ${result ? runBanner(result) : ''}

    <section class="stat-grid compact" aria-label="This connection">
      <div class="stat"><span class="num">${e(leadCount)}</span><span class="lbl">Leads from this connection</span></div>
      <div class="stat"><span class="num">${e(runs.length)}</span><span class="lbl">Times used</span></div>
      <div class="stat"><span class="num">${e(runs[0] ? statusWord(runs[0].status) : '—')}</span><span class="lbl">Last result</span></div>
      <div class="stat"><span class="num">${e(friendlyTime(connector.last_run_at))}</span><span class="lbl">Last used</span></div>
    </section>

    <div class="two-col">
      <section class="panel">
        <div class="panel-head"><h2>How it is set up</h2><a class="link small" href="/connectors/${connector.id}/edit">Change</a></div>
        <dl class="kv-list">
          <div class="kv"><dt>Provider</dt><dd>${e(provider)}</dd></div>
          <div class="kv"><dt>Looks for</dt><dd>${Object.keys(connector.query || {}).length ? queryShown : '<span class="muted">everything the provider returns</span>'}</dd></div>
          <div class="kv"><dt>Your key</dt><dd>${connector.has_key ? '<span class="pill ok">saved, locked 🔒 — never shown</span>' : '<span class="pill">none saved (sample or public link)</span>'}</dd></div>
          <div class="kv"><dt>Leads saved as</dt><dd><span class="pill">${e(connector.platform)}</span></dd></div>
          <div class="kv"><dt>Pages per click</dt><dd>${pagination.type === 'none' ? 'One request' : `up to ${e(pagination.max_pages ?? 1)} page(s)`}</dd></div>
          <div class="kv"><dt>Last used</dt><dd>${connector.last_run_at ? e(friendlyTime(connector.last_run_at)) : '<span class="muted">never</span>'}</dd></div>
        </dl>
        ${keyNotice()}
      </section>

      <section class="panel">
        <div class="panel-head"><h2>What we do with the answer</h2></div>
        ${fieldMapRows ? `<ul class="reasons">${fieldMapRows}</ul>` : '<p class="muted small">We read each record automatically and pick out names, emails, phone numbers, job titles, companies and social links.</p>'}
        <p class="muted small">Every lead also keeps a note of where it came from, so you can check it on the lead’s own page.</p>
        <p class="tiny muted">Only leads with an email, phone, website or social link are saved. Anything without a way to contact the person is skipped and counted below.</p>
      </section>
    </div>

    <details class="disclosure connector-advanced">
      <summary>Technical details (for tech-savvy users)</summary>
      <dl class="kv-list">
        <div class="kv"><dt>Request</dt><dd class="mono">${e(connector.method)} ${e(connector.base_url)}${e(connector.path || '/')}</dd></div>
        <div class="kv"><dt>Key travels as</dt><dd>${connector.auth_mode === 'none' ? 'no key' : `${e(connector.auth_mode)} · <span class="mono">${e(connector.auth_header)}</span>`}</dd></div>
        <div class="kv"><dt>Extra headers</dt><dd>${headersShown}</dd></div>
        <div class="kv"><dt>Search parameters</dt><dd>${queryShown}</dd></div>
        ${connector.method === 'POST' ? `<div class="kv"><dt>JSON body</dt><dd class="mono">${e(JSON.stringify(connector.body || {}))}</dd></div>` : ''}
        <div class="kv"><dt>Records path</dt><dd class="mono">${e(connector.records_path || '(auto-detect)')}</dd></div>
        <div class="kv"><dt>Pagination</dt><dd>${e(JSON.stringify(pagination))}</dd></div>
        <div class="kv"><dt>Field map</dt><dd class="mono">${e(JSON.stringify(connector.field_map || {}))}</dd></div>
      </dl>
    </details>

    <section class="panel">
      <div class="panel-head"><h2>Times this connection was used</h2><a class="link small" href="/connectors/runs?connector=${connector.id}">All of them →</a></div>
      ${runRows ? `<div class="table-wrap"><table class="data compact"><thead><tr><th scope="col">When</th><th scope="col">Result</th><th scope="col">What happened</th><th scope="col">Something went wrong?</th></tr></thead><tbody>${runRows}</tbody></table></div>` : '<p class="muted small">Not used yet. Press “Get leads now” above.</p>'}
    </section>
  `;
  return layout({ title: `${connector.name} — connection`, user, body, active: `/connectors/${connector.id}`, scripts: ['/confirm.js'] });
}

// ---------------------------------------------------------------------------
// Edit a connection (/connectors/:id/edit)
// ---------------------------------------------------------------------------

export function connectorEditPage({ user, connector, values = {}, errors = [], advanced = false }) {
  const v = values || {};
  const provider = presetLabelFor(connector);
  const pagination = connector.pagination || {};
  const preset = CONNECTOR_PRESETS.find((p) => p.base_url && p.base_url === connector.base_url) || null;
  // A preset-based connection can be edited with the simple form. Anything
  // custom (or opened with "advanced") gets the full form.
  const simple = Boolean(preset) && preset.id !== 'custom' && !advanced;

  const body = `
    <section class="page-head">
      <div>
        ${breadcrumb([{ href: '/connectors', label: 'Connections' }, { href: `/connectors/${connector.id}`, label: connector.name }, { label: 'Edit' }])}
        <h1>Edit “${e(connector.name)}”</h1>
        <p class="muted">Change how this connection looks or works. Most people only need the name, the key, or the number of pages.</p>
      </div>
      <a class="btn ghost small" href="/connectors/${connector.id}">Back to connection</a>
    </section>
    ${errorList(errors)}

    ${simple ? `
    <form method="post" action="/connectors/${connector.id}" class="panel stack" autocomplete="off">
      <input type="hidden" name="simple" value="1">
      <input type="hidden" name="provider" value="${e(preset.id)}">
      <div class="stack">
        <label class="field-label" for="e-name">Name of this connection
          <input id="e-name" name="name" type="text" maxlength="100" value="${e(v.name || connector.name)}">
        </label>
        <label class="field-label" for="e-key">Replace your key <span class="hint">(optional — leave blank to keep the saved one)</span>
          <input id="e-key" name="api_key" type="password" autocomplete="off" autocapitalize="off" spellcheck="false" value="" placeholder="${connector.has_key ? '•••••••• (key is saved — leave blank to keep it)' : 'Paste your key'}">
        </label>
        <label class="check connector-show-key"><input type="checkbox" data-show-key="e-key"> Show the key while I type</label>
        <label class="check"><input type="checkbox" name="clear_key" value="1"> Remove the saved key</label>
        ${keyNotice()}
        ${preset.needsValue ? `<label class="field-label" for="e-value">${e(preset.valueLabel || 'What leads do you want?')}
          <input id="e-value" name="value" type="text" maxlength="200" value="${e(v.value ?? (connector.query?.[preset.valueParam || 'q'] || ''))}" placeholder="${e(preset.valueParam === 'domain' ? 'e.g. northstarrobotics.com' : 'e.g. rice importers in Dubai')}">
        </label>` : ''}
        <label class="field-label" for="e-pages">Pages to fetch each time <span class="hint">(1 page = up to ${e(preset.pagination?.size ?? 25)} leads)</span>
          <input id="e-pages" name="pages" type="number" min="1" max="50" value="${e(v.pages ?? (pagination.max_pages ?? 5))}">
        </label>
        <input type="hidden" name="is_active" value="0">
        <label class="check"><input type="checkbox" name="is_active" value="1"${v.is_active === undefined ? (connector.is_active ? ' checked' : '') : (String(v.is_active) === '1' ? ' checked' : '')}> Switch this connection on</label>
      </div>
      <div class="row wrap gap">
        <button class="btn primary" type="submit">Save changes</button>
        <a class="btn ghost" href="/connectors/${connector.id}">Cancel</a>
      </div>
    </form>
    <p class="tiny muted center"><a class="link" href="/connectors/${connector.id}/edit?advanced=1">Open advanced options</a> (web address, headers, pagination style, field map…)</p>
    ` : `
    <form method="post" action="/connectors/${connector.id}" class="panel stack" autocomplete="off">
      <input type="hidden" name="advanced" value="1">
      <div class="two-col">
        <div class="stack">
          <label class="field-label" for="c-name">Name
            <input id="c-name" name="name" type="text" maxlength="100" value="${e(v.name ?? connector.name)}">
          </label>
          <label class="field-label" for="c-base">Web address of the API
            <input id="c-base" name="base_url" type="text" value="${e(v.base_url ?? connector.base_url)}" placeholder="https://api.example.com">
          </label>
          <div class="row wrap gap">
            <div class="stack" style="flex:0 0 8rem">
              <label class="field-label" for="c-method">Method
                <select id="c-method" name="method">
                  ${['GET', 'POST'].map((m) => `<option value="${m}"${(v.method ?? connector.method) === m ? ' selected' : ''}>${m}</option>`).join('')}
                </select>
              </label>
            </div>
            <div class="stack" style="flex:1 1 12rem">
              <label class="field-label" for="c-path">Path
                <input id="c-path" name="path" type="text" value="${e(v.path ?? connector.path)}" placeholder="/v1/leads">
              </label>
            </div>
          </div>
          <label class="field-label" for="c-auth">Authentication
            <select id="c-auth" name="auth_mode">
              ${AUTH_MODES.map(([val, lbl]) => `<option value="${val}"${(v.auth_mode ?? connector.auth_mode) === val ? ' selected' : ''}>${e(lbl)}</option>`).join('')}
            </select>
          </label>
          <label class="field-label" for="c-auth-header">Header / parameter name
            <input id="c-auth-header" name="auth_header" type="text" value="${e(v.auth_header ?? connector.auth_header)}" placeholder="Authorization / x-api-key / api_key">
          </label>
          <label class="field-label" for="c-key">API key <span class="hint">(leave blank to keep the saved one)</span>
            <input id="c-key" name="api_key" type="password" autocomplete="off" autocapitalize="off" spellcheck="false" value="" placeholder="${connector.has_key ? '•••••••• (saved — leave blank to keep)' : 'Paste your key'}">
          </label>
          <label class="check connector-show-key"><input type="checkbox" data-show-key="c-key"> Show the key while I type</label>
          ${connector.has_key ? '<label class="check"><input type="checkbox" name="clear_key" value="1"> Remove the saved key</label>' : ''}
          <label class="field-label" for="c-records">Records path <span class="hint">(optional)</span>
            <input id="c-records" name="records_path" type="text" value="${e(v.records_path ?? connector.records_path)}" placeholder="people / data.emails">
          </label>
          <label class="field-label" for="c-label">Name shown on leads
            <input id="c-label" name="platform_label" type="text" value="${e(v.platform_label ?? connector.platform_label)}">
          </label>
        </div>
        <div class="stack">
          <label class="field-label" for="c-headers">Extra headers <span class="hint">(one “Name: value” per line)</span>
            <textarea id="c-headers" name="headers" rows="2" spellcheck="false">${e(v.headers_text ?? Object.entries(maskSecretMap(connector.headers || {})).map(([k, val]) => `${k}: ${val}`).join('\n'))}</textarea>
            <span class="hint">Saved secret-looking headers show as •••• — leave them untouched to keep them.</span>
          </label>
          <label class="field-label" for="c-query">Search parameters <span class="hint">(one “key: value” per line, or JSON)</span>
            <textarea id="c-query" name="query" rows="3" spellcheck="false">${e(v.query_text ?? linesFrom(maskSecretMap(connector.query || {})))}</textarea>
          </label>
          <label class="field-label" for="c-body">JSON body <span class="hint">(POST only)</span>
            <textarea id="c-body" name="body" rows="2" spellcheck="false">${e(v.body_text ?? (connector.body && Object.keys(connector.body).length ? JSON.stringify(connector.body, null, 2) : ''))}</textarea>
          </label>
          <label class="field-label" for="c-map">Field map <span class="hint">(one “field: path.in.answer” per line)</span>
            <textarea id="c-map" name="field_map" rows="4" spellcheck="false">${e(v.field_map_text ?? linesFrom(connector.field_map || {}))}</textarea>
            <span class="hint">Fields: ${MAP_FIELDS.map(([k]) => `<span class="mono">${e(k)}</span>`).join(', ')}</span>
          </label>
        </div>
      </div>
      <div class="panel-head spaced"><h3>Pagination</h3></div>
      <div class="two-col">
        <div class="stack">
          <label class="field-label" for="c-pag-type">Pagination style
            <select id="c-pag-type" name="pagination_type">
              ${PAGINATION_TYPES.map(([val, lbl]) => `<option value="${val}"${(v.pagination_type ?? pagination.type ?? 'page') === val ? ' selected' : ''}>${e(lbl)}</option>`).join('')}
            </select>
          </label>
          <div class="row wrap gap">
            <div class="stack" style="flex:1 1 8rem">
              <label class="field-label" for="c-pag-param">Parameter name
                <input id="c-pag-param" name="pagination_param" type="text" value="${e(v.pagination_param ?? pagination.param ?? 'page')}">
              </label>
            </div>
            <div class="stack" style="flex:1 1 6rem">
              <label class="field-label" for="c-pag-size">Records per page
                <input id="c-pag-size" name="pagination_size" type="number" min="1" max="500" value="${e(v.pagination_size ?? pagination.size ?? 25)}">
              </label>
            </div>
          </div>
        </div>
        <div class="stack">
          <div class="row wrap gap">
            <div class="stack" style="flex:1 1 8rem">
              <label class="field-label" for="c-pag-size-param">Size parameter
                <input id="c-pag-size-param" name="pagination_size_param" type="text" value="${e(v.pagination_size_param ?? pagination.size_param ?? '')}">
              </label>
            </div>
            <div class="stack" style="flex:1 1 6rem">
              <label class="field-label" for="c-max-pages">Most pages at once
                <input id="c-max-pages" name="max_pages" type="number" min="1" max="50" value="${e(v.pages ?? pagination.max_pages ?? 5)}">
              </label>
            </div>
            <div class="stack" style="flex:1 1 6rem">
              <label class="field-label" for="c-pag-start">Start at
                <input id="c-pag-start" name="pagination_start" type="number" min="0" value="${e(v.pagination_start ?? pagination.start ?? 1)}">
              </label>
            </div>
          </div>
          <label class="field-label" for="c-cursor-path">Cursor location <span class="hint">(cursor style only)</span>
            <input id="c-cursor-path" name="pagination_cursor_path" type="text" value="${e(v.pagination_cursor_path ?? pagination.cursor_path ?? '')}">
          </label>
          <label class="field-label" for="c-hosts">Allowed websites <span class="hint">(optional)</span>
            <input id="c-hosts" name="allowed_hosts" type="text" value="${e(v.allowed_hosts ?? connector.allowed_hosts ?? '')}">
          </label>
          <input type="hidden" name="is_active" value="0">
          <label class="check"><input type="checkbox" name="is_active" value="1"${v.is_active === undefined ? (connector.is_active ? ' checked' : '') : (String(v.is_active) === '1' ? ' checked' : '')}> Switch this connection on</label>
        </div>
      </div>
      <div class="row wrap gap">
        <button class="btn primary" type="submit">Save changes</button>
        <a class="btn ghost" href="/connectors/${connector.id}">Cancel</a>
        <a class="btn ghost" href="/connectors/${connector.id}/edit">Use the simple form</a>
      </div>
    </form>`}
  `;
  return layout({ title: `Edit ${connector.name}`, user, body, active: `/connectors/${connector.id}`, scripts: ['/confirm.js', '/connectors.js'] });
}

// ---------------------------------------------------------------------------
// Run history (/connectors/runs)
// ---------------------------------------------------------------------------

export function connectorRunsPage({ user, runs = [], connectors = [], connectorId = null, highlightRun = null }) {
  const nameById = new Map(connectors.map((c) => [c.id, c.name]));
  const filterLabel = connectorId ? nameById.get(connectorId) || `#${connectorId}` : '';
  const rows = runs.map((r) => {
    const detail = r.detail || {};
    const sample = detail.sample || [];
    const reasons = Object.entries(detail.dropped_reasons || {}).map(([k, n]) => `${n} × ${k.replace(/_/g, ' ')}`).join(', ');
    return `<tr${highlightRun && highlightRun.id === r.id ? ' class="highlight"' : ''}>
      <td class="small">${e(friendlyTime(r.started_at))}</td>
      <td><a class="link" href="/connectors/${r.connector_id}">${e(nameById.get(r.connector_id) || `#${r.connector_id}`)}</a></td>
      <td>${statusPill(r.status)}</td>
      <td class="small">${e(runSentence(r))}</td>
      <td class="small">${r.dropped ? `${e(reasons || `${r.dropped} skipped`)}` : '—'}</td>
      <td class="small error-cell">${r.error ? e(r.error) : ''}${sample.length ? `<details class="disclosure"><summary>see a few leads</summary><ul class="mini-list">${sample.map((s) => `<li><span>${e(s.name || s.company || '—')}${s.title ? ` · ${e(s.title)}` : ''}</span><span class="mono small">${e(s.email || s.phone || '')}</span></li>`).join('')}</ul></details>` : ''}</td>
    </tr>`;
  }).join('');

  const body = `
    <section class="page-head">
      <div>
        ${breadcrumb([{ href: '/connectors', label: 'Connections' }, { label: 'What happened' }])}
        <h1>What happened each time</h1>
        <p class="muted">One line for every time you pressed a connection button: when, how it went, and how many new leads came in.${filterLabel ? ` Showing only <strong>${e(filterLabel)}</strong>.` : ''}</p>
      </div>
      <div class="row gap wrap">
        ${connectorId ? `<a class="btn ghost small" href="/connectors/runs">Show all</a><a class="btn ghost small" href="/connectors/${connectorId}">Back to connection</a>` : ''}
        <a class="btn primary small" href="/connectors">My connections</a>
      </div>
    </section>

    ${runs.length ? `<section class="panel">
      <div class="table-wrap"><table class="data compact"><thead><tr>
        <th scope="col">When</th><th scope="col">Connection</th><th scope="col">Result</th>
        <th scope="col">What happened</th><th scope="col">Skipped</th><th scope="col">Notes</th>
      </tr></thead><tbody>${rows}</tbody></table></div>
      <p class="tiny muted">“Skipped” means the record had no email, phone, website or social link, so it was not saved as a lead. “Already had” means that lead was already in your list and was not duplicated.</p>
    </section>` : emptyState({ icon: '◔', title: 'Nothing here yet', body: 'This page fills up after you press “Get leads now” or “Connect and get leads” on a connection. Each line tells you what happened in plain words.', action: '<a class="btn primary small" href="/connectors">Go to my connections</a><a class="btn ghost small" href="/connectors/guide">Show me how</a>' })}
  `;
  return layout({ title: 'What happened — connections', user, body, active: '/connectors/runs', scripts: ['/confirm.js'] });
}

// ---------------------------------------------------------------------------
// Step-by-step guide (/connectors/guide)
// ---------------------------------------------------------------------------

export function connectorGuidePage({ user }) {
  const presetRows = CONNECTOR_PRESETS.map((p) => `<tr>
      <td><a class="link" href="/connectors/new?provider=${encodeURIComponent(p.id)}">${e(p.name)}</a></td>
      <td class="small">${e(({ bearer: 'Paste the key you were given', header: 'Paste the key you were given', query: 'Paste the key you were given', none: 'No key needed' })[p.auth_mode] || 'Paste your key')}</td>
      <td class="small">${p.needsValue ? e(p.valueLabel || '') : 'Optional search words'}</td>
    </tr>`).join('');

  const body = `
    <section class="page-head">
      <div>
        ${breadcrumb([{ href: '/connectors', label: 'Connections' }, { label: 'Step-by-step guide' }])}
        <h1>Step-by-step guide</h1>
        <p class="muted">Everything you need to connect your lead service, in everyday language. No coding. It takes about a minute.</p>
      </div>
      <div class="row gap wrap">
        <a class="btn primary small" href="/connectors/new">Add a connection</a>
        <a class="btn ghost small" href="/connectors">My connections</a>
      </div>
    </section>
    ${connectorTabs('/connectors/guide')}

    <section class="panel">
      <h2>What is a connection?</h2>
      <p>A connection lets LeadForge borrow leads from a lead service you already use — like Apollo, Hunter, Snov, Prospeo or Aplify. You give LeadForge the <strong>key</strong> that service gave you (it looks like a long password). When you press <strong>Get leads now</strong>, LeadForge asks that service for leads and saves them into your <strong>Leads</strong> list, ready to view, filter and download as a spreadsheet.</p>
      <p class="muted small">You can bring in as many leads as you like, as often as you like. There is no charge here and no limit. Your own service's plan limits still apply — that is between you and them.</p>
    </section>

    <section class="panel" id="find-key">
      <h2>Three steps to get your first leads</h2>
      <ol class="reasons">
        <li><strong>Pick your provider.</strong> Open <a href="/connectors/new">Add a connection</a> and choose the service you use. We have already filled in the technical details for each one.</li>
        <li><strong>Paste your key.</strong> Log in to your provider's website, open its API or “Integrations” page, and copy the key. Paste it into the “Your API key” box. If your provider asks what you want to search for (a website address, a job title, a city), type it in the box below.</li>
        <li><strong>Press “Connect and get leads”.</strong> That's it. You will see a plain summary — how many new leads came in, how many you already had, and how many were skipped. Open <a href="/leads">Leads</a> to see them.</li>
      </ol>
      <p class="muted small"><strong>Want more leads later?</strong> Open your connection and press <strong>Get leads now</strong> again. Leads you already have are not duplicated, so it is always safe to press it.</p>
      <p class="muted small"><strong>No key yet?</strong> Try a <a href="/connectors">sample connection</a> first — it uses built-in sample leads and needs no key and no internet.</p>
    </section>

    <section class="panel">
      <h2>Where to find your key</h2>
      <div class="table-wrap"><table class="data compact"><thead><tr><th scope="col">Service</th><th scope="col">What to paste</th><th scope="col">Extra question</th></tr></thead><tbody>${presetRows}</tbody></table></div>
      <p class="tiny muted" style="margin-top:.5rem">In most services the key is under <strong>Settings → API</strong>, <strong>Integrations</strong> or <strong>Developer</strong>. If you can't see it, your plan may not include API access — check with your provider.</p>
    </section>

    <section class="panel" id="safety">
      <h2>Is my key safe?</h2>
      <ul class="reasons">
        <li><strong>Locked before it is saved.</strong> Your key is scrambled with encryption so that it cannot be read from the database by someone who only has a copy of that row.</li>
        <li><strong>Never shown again.</strong> After you press Connect, the key is never displayed — not on any page, not in downloads, not in error messages, not even if you make a mistake.</li>
        <li><strong>Only your account can use it.</strong> Another user of LeadForge cannot see your connection or use your key. Nobody can trigger it from a different website.</li>
        <li><strong>Only sent to your provider.</strong> The key is sent to the web address of the service you chose, and nowhere else. LeadForge refuses to call private or internal addresses, and it never logs in to anyone else's account.</li>
        <li><strong>Treat it like a password.</strong> Don't share your key or your LeadForge login. If you think a key leaked, replace it with a new one in your provider's dashboard, then press Edit on the connection and paste the new key.</li>
      </ul>
    </section>

    <section class="panel">
      <h2>If something goes wrong</h2>
      <div class="table-wrap"><table class="data compact"><thead><tr><th scope="col">What you see</th><th scope="col">What it means</th><th scope="col">What to do</th></tr></thead><tbody>
        <tr><td>“The API returned HTTP 401” or “403”</td><td>The key was not accepted.</td><td>Copy the key again from your provider and paste it in Edit. Check it hasn't expired.</td></tr>
        <tr><td>“The API returned HTTP 429”</td><td>Your provider is limiting how fast you can ask.</td><td>Wait a little, then press “Get leads now” again. Lower “Pages to fetch” to 1 or 2.</td></tr>
        <tr><td>“The endpoint returned invalid JSON”</td><td>The web address is not the API address.</td><td>Check the address with your provider's documentation. A common mistake is adding the page you see in a browser instead of the API address.</td></tr>
        <tr><td>“0 new leads” but records were seen</td><td>The answers had no email, phone, website or social link.</td><td>Try changing your search words, or check the field map under Edit → advanced options.</td></tr>
        <tr><td>“Nothing happened”</td><td>Your connection may be switched off.</td><td>Open Edit and tick “Switch this connection on”.</td></tr>
        <tr><td>The page says “Sample mode”</td><td>You picked a built-in sample.</td><td>That's fine for trying it out. When you're ready, add a real connection with your key.</td></tr>
      </tbody></table></div>
    </section>

    <section class="panel">
      <h2>Good to know</h2>
      <ul class="reasons">
        <li><strong>Free and unlimited.</strong> No payment, no credits, no subscriptions. There is no limit on how many connections you make or how many leads you save.</li>
        <li><strong>Only use services you're allowed to use.</strong> Connect an account you own and respect your provider's terms. LeadForge never bypasses a login, a paywall or anyone's security.</li>
        <li><strong>Every lead keeps its receipt.</strong> On each lead's own page you can see where it came from and why it was accepted.</li>
      </ul>
    </section>
  `;
  return layout({ title: 'Connections — step-by-step guide', user, body, active: '/connectors/guide', scripts: ['/confirm.js'] });
}

export { statusPill, statusWord, runSentence, friendlyTime, SAMPLE_CONNECTIONS };

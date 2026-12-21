// Server-rendered views for Custom API connectors ("bring your own API").
// Plain template strings, escaped, no framework, no inline scripts (CSP-safe).
// Reuses the design system: .panel, .source-grid/.source-card, .stat-grid,
// .table-wrap + table.data, .stack/.field-label/.hint, .chips/.chip, .alert,
// .empty-state, .pill, .kv, .disclosure.

import { escapeHtml as e } from './lib/security.mjs';
import { layout, breadcrumb, emptyState } from './views.mjs';
import { CONNECTOR_PRESETS, MAP_FIELDS, linesFrom } from './lib/connectors.mjs';

const AUTH_MODES = [
  ['bearer', 'Bearer token — Authorization: Bearer <key>'],
  ['header', 'Custom header — e.g. x-api-key: <key>'],
  ['query', 'Query parameter — e.g. ?api_key=<key>'],
  ['none', 'No authentication (public endpoint)'],
];

const PAGINATION_TYPES = [
  ['page', 'Page number (?page=1, 2, 3…)'],
  ['offset', 'Offset (?offset=0, 25, 50…)'],
  ['cursor', 'Cursor token (next_cursor in the JSON body)'],
  ['none', 'Single request (no pagination)'],
];

function connectorTabs(active) {
  const tabs = [
    ['/connectors', 'My connectors'],
    ['/connectors/new', 'Add connector'],
    ['/connectors/runs', 'Run history'],
    ['/connectors/guide', 'How it works'],
  ];
  return `<nav class="trade-tabs" aria-label="API connectors sections"><ul class="chips">${tabs.map(([href, label]) => {
    const on = href === active;
    return `<li><a class="chip${on ? ' active' : ''}" href="${href}"${on ? ' aria-current="page"' : ''}>${e(label)}</a></li>`;
  }).join('')}</ul></nav>`;
}

function statusPill(status) {
  const cls = status === 'completed' ? 'ok' : status === 'failed' ? 'err' : status === 'partial' ? 'warn' : '';
  return `<span class="pill ${cls}">${e(status)}</span>`;
}

function errorList(errors) {
  if (!errors || !errors.length) return '';
  return `<div class="alert error" role="alert"><strong>Could not save the connector:</strong><ul class="reasons">${errors.map((x) => `<li>${e(x)}</li>`).join('')}</ul></div>`;
}

function presetLinks(activeId = '') {
  return `<div class="chips">${CONNECTOR_PRESETS.map((p) => `<a class="chip${p.id === activeId ? ' active' : ''}" href="/connectors/new?preset=${encodeURIComponent(p.id)}">${e(p.name)}</a>`).join('')}</div>`;
}

function methodUrl(connector) {
  const path = connector.path ? (connector.path.startsWith('/') ? connector.path : `/${connector.path}`) : '';
  return `${connector.method} ${connector.base_url}${path}`;
}

// ---------------------------------------------------------------------------
// My connectors (/connectors)
// ---------------------------------------------------------------------------

function connectorCard(c, stats = {}) {
  const runs = c.last_run_at ? `Last run ${e(c.last_run_at)}` : 'Never run yet';
  return `
    <article class="source-card connector-card" id="connector-${c.id}">
      <div class="row between">
        <h3><a class="link" href="/connectors/${c.id}">${e(c.name)}</a></h3>
        <span class="pill ${c.is_active ? 'ok' : ''}">${c.is_active ? 'active' : 'paused'}</span>
      </div>
      <p class="connector-url">${e(methodUrl(c))}</p>
      <div class="chips">
        <span class="chip">${e(c.platform_label)}</span>
        <span class="chip">${c.has_key ? 'Key stored (encrypted)' : 'No key'}</span>
        <span class="chip">${(c.pagination?.type || 'page') === 'none' ? 'Single request' : `${e(c.pagination?.type || 'page')} pagination · up to ${e(c.pagination?.max_pages ?? 1)} page(s)`}</span>
      </div>
      <p class="muted small">${runs}${stats.leads ? ` · ${stats.leads} lead${stats.leads === 1 ? '' : 's'} imported` : ''}</p>
      <div class="row wrap gap">
        <form method="post" action="/connectors/${c.id}/run" class="inline">
          <button class="btn primary small" type="submit">Run now</button>
        </form>
        <a class="btn ghost small" href="/connectors/${c.id}">Open</a>
        <a class="btn ghost small" href="/leads?platform=${encodeURIComponent(c.platform)}">Leads</a>
        <a class="btn ghost small" href="/connectors/${c.id}/edit">Edit</a>
        <a class="btn ghost small" href="/connectors/runs?connector=${c.id}">Run history</a>
        <form method="post" action="/connectors/${c.id}/delete" class="inline">
          <button class="btn ghost small danger" type="submit">Delete</button>
        </form>
      </div>
    </article>`;
}

export function connectorsPage({ user, connectors, runs = [], stats = {}, counts = {} }) {
  const cards = connectors.length
    ? `<section class="source-grid" aria-label="Your API connectors">${connectors.map((c) => connectorCard(c, { leads: counts[c.platform] || 0 })).join('')}</section>`
    : emptyState({
      icon: '⚡',
      title: 'No API connectors yet',
      body: 'Connect your own lead-data API (Aplify, Apollo, Hunter, Snov, or any custom HTTP endpoint) with your own key, then run it to pull as many leads as you like straight into this project. Free and unlimited — there is no quota on connector runs or stored leads.',
      action: '<a class="btn primary small" href="/connectors/new">Add your first connector</a><a class="btn ghost small" href="/connectors/guide">How it works</a>',
    });

  const recentRuns = runs.slice(0, 5).map((r) => `<li>
      <span><a class="link" href="/connectors/${r.connector_id}">${e(r.connector_name || `#${r.connector_id}`)}</a> ${statusPill(r.status)}</span>
      <span class="muted small">${e(r.started_at)} · ${r.leads_imported} imported${r.error ? ` · ${e(r.error)}` : ''}</span>
    </li>`).join('');

  const body = `
    <section class="page-head">
      <div>
        ${breadcrumb([{ href: '/connectors', label: 'API connectors' }])}
        <h1>API connectors</h1>
        <p class="muted">Bring your own API. Register a third-party lead-data API with <strong>your own key</strong>, run it on demand, and every contact it returns is parsed by the same evidence-first pipeline and stored in your Leads list (source <span class="mono">connector:&lt;name&gt;</span>). No quota, no credits, no payment.</p>
      </div>
      <div class="row gap wrap">
        <a class="btn primary small" href="/connectors/new">Add connector</a>
        <a class="btn ghost small" href="/connectors/guide">How it works</a>
      </div>
    </section>
    ${connectorTabs('/connectors')}

    <section class="stat-grid compact" aria-label="Connector summary">
      <div class="stat"><span class="num">${e(connectors.length)}</span><span class="lbl">Connectors</span></div>
      <div class="stat"><span class="num">${e(connectors.filter((c) => c.is_active).length)}</span><span class="lbl">Active</span></div>
      <div class="stat"><span class="num">${e(stats.leads ?? 0)}</span><span class="lbl">Leads from connectors</span></div>
      <div class="stat"><span class="num">${e(stats.runs ?? 0)}</span><span class="lbl">Runs recorded</span></div>
    </section>

    ${cards}

    <div class="two-col">
      <section class="panel">
        <div class="panel-head"><h2>Start from a preset</h2><span class="muted tiny">pre-fills the form — edit anything</span></div>
        <p class="muted small">Presets are starting points only. Endpoint paths and query parameters change as vendors revise their APIs; check your provider's API docs and adjust. You always supply your own key.</p>
        ${presetLinks()}
      </section>
      <section class="panel">
        <div class="panel-head"><h2>Recent runs</h2><a class="link small" href="/connectors/runs">All runs →</a></div>
        ${recentRuns ? `<ul class="mini-list">${recentRuns}</ul>` : '<p class="muted small">No connector runs yet. Add a connector and press “Run now”.</p>'}
      </section>
    </div>
  `;
  return layout({ title: 'API connectors', user, body, active: '/connectors', scripts: ['/confirm.js'] });
}

// ---------------------------------------------------------------------------
// Connector detail (/connectors/:id)
// ---------------------------------------------------------------------------

function runBanner(run) {
  if (!run) return '';
  const cls = run.status === 'completed' ? 'ok' : run.status === 'failed' ? 'error' : 'warn';
  const sample = run.detail?.sample || [];
  return `
    <div class="alert ${cls}" role="status">
      <strong>Run #${run.id} — ${e(run.status)}.</strong>
      ${run.pages_fetched} page(s) fetched · ${run.records_seen} record(s) seen · ${run.leads_imported} lead(s) imported · ${run.duplicates} duplicate(s) skipped · ${run.dropped} dropped (no email, phone, website or social).
      ${run.error ? `<div><strong>Problem:</strong> ${e(run.error)}</div>` : ''}
      ${sample.length ? `<div class="table-wrap" style="margin-top:.6rem"><table class="data compact"><thead><tr><th scope="col">Name</th><th scope="col">Title</th><th scope="col">Company</th><th scope="col">Email</th><th scope="col">Phone</th></tr></thead><tbody>${sample.map((s) => `<tr><td>${e(s.name || '—')}</td><td>${e(s.title || '—')}</td><td>${e(s.company || '—')}</td><td class="mono small">${e(s.email || '—')}</td><td class="mono small">${e(s.phone || '—')}</td></tr>`).join('')}</tbody></table></div>` : ''}
      <div class="row wrap gap" style="margin-top:.5rem"><a class="link small" href="/leads?platform=${encodeURIComponent(run.platform || '')}">Open these leads →</a><a class="link small" href="/connectors/runs?run=${run.id}">Run detail →</a></div>
    </div>`;
}

export function connectorDetailPage({ user, connector, runs = [], result = null, leadCount = 0 }) {
  const pagination = connector.pagination || {};
  const fieldMapRows = Object.entries(connector.field_map || {}).map(([k, v]) => `<span class="chip">${e(k)} ← ${e(v)}</span>`).join('');
  const exportBase = `/api/export?format=csv&platform=${encodeURIComponent(connector.platform)}`;
  const runRows = runs.slice(0, 20).map((r) => `<tr>
      <td><a class="link" href="/connectors/runs?run=${r.id}">#${r.id}</a></td>
      <td>${statusPill(r.status)}</td>
      <td class="tabular">${r.pages_fetched}</td>
      <td class="tabular">${r.records_seen}</td>
      <td class="tabular">${r.leads_imported}</td>
      <td class="tabular">${r.duplicates}</td>
      <td class="tabular">${r.dropped}</td>
      <td class="small">${e(r.started_at)}</td>
      <td class="error-cell">${r.error ? e(r.error) : ''}</td>
    </tr>`).join('');

  const body = `
    <section class="page-head">
      <div>
        ${breadcrumb([{ href: '/connectors', label: 'API connectors' }, { label: connector.name }])}
        <h1>${e(connector.name)}</h1>
        <p class="muted">${e(methodUrl(connector))}</p>
      </div>
      <div class="row gap wrap">
        <form method="post" action="/connectors/${connector.id}/run" class="inline">
          <button class="btn primary small" type="submit">Run now</button>
        </form>
        <a class="btn ghost small" href="/connectors/${connector.id}/edit">Edit</a>
        <a class="btn ghost small" href="/leads?platform=${encodeURIComponent(connector.platform)}">Leads (${leadCount})</a>
        <a class="btn ghost small" href="${exportBase}" download>Export CSV</a>
      </div>
    </section>

    ${runBanner(result)}

    <div class="two-col">
      <section class="panel">
        <div class="panel-head"><h2>Request</h2><span class="pill ${connector.is_active ? 'ok' : ''}">${connector.is_active ? 'active' : 'paused'}</span></div>
        <dl class="kv-list">
          <div class="kv"><dt>Method</dt><dd class="mono">${e(connector.method)}</dd></div>
          <div class="kv"><dt>Base URL</dt><dd class="mono">${e(connector.base_url)}</dd></div>
          <div class="kv"><dt>Path</dt><dd class="mono">${e(connector.path || '/')}</dd></div>
          <div class="kv"><dt>Auth</dt><dd>${connector.auth_mode === 'none' ? 'No authentication' : e({ bearer: 'Bearer token', header: `Custom header (${connector.auth_header})`, query: `Query parameter (${connector.auth_header})` }[connector.auth_mode] || connector.auth_mode)}</dd></div>
          <div class="kv"><dt>Credential</dt><dd>${connector.has_key ? '<span class="pill ok">stored, encrypted — never shown</span>' : '<span class="pill">none stored</span>'}</dd></div>
          <div class="kv"><dt>Query</dt><dd>${Object.keys(connector.query || {}).length ? Object.entries(connector.query).map(([k, v]) => `<span class="chip">${e(k)}=${e(v)}</span>`).join(' ') : '<span class="muted">—</span>'}</dd></div>
          ${connector.method === 'POST' ? `<div class="kv"><dt>Body</dt><dd class="mono">${e(JSON.stringify(connector.body || {}))}</dd></div>` : ''}
          <div class="kv"><dt>Records path</dt><dd class="mono">${e(connector.records_path || '(auto-detect)')}</dd></div>
          <div class="kv"><dt>Pagination</dt><dd>${pagination.type === 'none' ? 'Single request' : e(`${pagination.type} · param “${pagination.param || ''}” · up to ${pagination.max_pages ?? 1} page(s)`)}</dd></div>
          <div class="kv"><dt>Source label</dt><dd><span class="pill">${e(connector.platform)}</span> · ${e(connector.platform_label)}</dd></div>
          <div class="kv"><dt>Last run</dt><dd>${connector.last_run_at ? e(connector.last_run_at) : '<span class="muted">never</span>'}</dd></div>
        </dl>
      </section>

      <section class="panel">
        <div class="panel-head"><h2>Field map</h2><a class="link small" href="/connectors/${connector.id}/edit">Edit</a></div>
        <p class="muted small">Mapped fields are read from the API response and given the highest confidence. Everything else in each record is still auto-detected (email, phone, title, company, socials).</p>
        ${fieldMapRows ? `<div class="chips">${fieldMapRows}</div>` : '<p class="muted small">No explicit field map — auto-detection from the response keys is used.</p>'}
        <p class="tiny muted">Credentials are encrypted at rest and are never rendered on any page, included in exports, or written to run logs.</p>
      </section>
    </div>

    <section class="panel">
      <div class="panel-head"><h2>Runs for this connector</h2><a class="link small" href="/connectors/runs?connector=${connector.id}">All runs →</a></div>
      ${runRows ? `<div class="table-wrap"><table class="data compact"><thead><tr><th scope="col">Run</th><th scope="col">Status</th><th scope="col">Pages</th><th scope="col">Records</th><th scope="col">Imported</th><th scope="col">Duplicates</th><th scope="col">Dropped</th><th scope="col">Started</th><th scope="col">Error</th></tr></thead><tbody>${runRows}</tbody></table></div>` : '<p class="muted small">No runs yet. Press “Run now” to call the API and import leads.</p>'}
    </section>
  `;
  return layout({ title: `Connector — ${connector.name}`, user, body, active: `/connectors/${connector.id}`, scripts: ['/confirm.js'] });
}

// ---------------------------------------------------------------------------
// Add / edit form (/connectors/new, /connectors/:id/edit)
// ---------------------------------------------------------------------------

function inputValue(values, key, fallback = '') {
  return values?.[key] ?? fallback;
}

export function connectorFormPage({ user, mode = 'new', connector = null, preset = null, values = {}, errors = [] }) {
  const isEdit = mode === 'edit' && connector;
  const v = values && Object.keys(values).length ? values : (preset ? {
    name: preset.id === 'custom' ? '' : `${preset.name}`,
    base_url: preset.base_url || '',
    method: preset.method || 'GET',
    path: preset.path || '',
    auth_mode: preset.auth_mode || 'bearer',
    auth_header: preset.auth_header || 'Authorization',
    headers_text: '',
    query_text: linesFrom(preset.query || {}),
    body_text: preset.body && Object.keys(preset.body).length ? JSON.stringify(preset.body, null, 2) : '',
    records_path: preset.records_path || '',
    pagination_type: preset.pagination?.type || 'page',
    pagination_param: preset.pagination?.param || 'page',
    pagination_start: preset.pagination?.start ?? 1,
    pagination_size_param: preset.pagination?.size_param || '',
    pagination_size: preset.pagination?.size ?? 25,
    pagination_cursor_path: preset.pagination?.cursor_path || '',
    max_pages: preset.pagination?.max_pages ?? 5,
    field_map_text: linesFrom(preset.field_map || {}),
    platform_label: preset.platform_label || '',
    allowed_hosts: '',
    is_active: '1',
  } : (connector ? {
    name: connector.name,
    base_url: connector.base_url,
    method: connector.method,
    path: connector.path || '',
    auth_mode: connector.auth_mode,
    auth_header: connector.auth_header || 'Authorization',
    headers_text: linesFrom(connector.headers || {}),
    query_text: linesFrom(connector.query || {}),
    body_text: connector.body && Object.keys(connector.body).length ? JSON.stringify(connector.body, null, 2) : '',
    records_path: connector.records_path || '',
    pagination_type: connector.pagination?.type || 'page',
    pagination_param: connector.pagination?.param || 'page',
    pagination_start: connector.pagination?.start ?? 1,
    pagination_size_param: connector.pagination?.size_param || '',
    pagination_size: connector.pagination?.size ?? 25,
    pagination_cursor_path: connector.pagination?.cursor_path || '',
    max_pages: connector.pagination?.max_pages ?? 5,
    field_map_text: linesFrom(connector.field_map || {}),
    platform_label: connector.platform_label || '',
    allowed_hosts: connector.allowed_hosts || '',
    is_active: connector.is_active ? '1' : '0',
  } : { method: 'GET', auth_mode: 'bearer', auth_header: 'Authorization', pagination_type: 'page', pagination_param: 'page', pagination_start: 1, pagination_size: 25, max_pages: 5, is_active: '1' }));

  const action = isEdit ? `/connectors/${connector.id}` : '/connectors';
  const authHint = isEdit && connector?.has_key
    ? 'A key is already stored (encrypted). Leave this blank to keep it, or enter a new key to replace it.'
    : 'Your key is encrypted at rest and never displayed again after saving.';
  const recPathExample = 'e.g. people  ·  data.emails  ·  results[0].leads';

  const fieldMapHint = ['email: contact.email', 'name: contact.full_name', 'title: contact.title', 'company: organization.name'].join('<br>');

  const body = `
    <section class="page-head">
      <div>
        ${breadcrumb([{ href: '/connectors', label: 'API connectors' }, { label: isEdit ? 'Edit connector' : 'Add connector' }])}
        <h1>${isEdit ? `Edit “${e(connector.name)}”` : 'Add a connector'}</h1>
        <p class="muted">Point LeadForge at an API you are entitled to call with your own credentials. Every record in the response is parsed by the same extractor as pasted payloads — the field map just tells it exactly where your provider puts each value.</p>
      </div>
      <a class="btn ghost small" href="/connectors">Back to connectors</a>
    </section>
    ${connectorTabs(isEdit ? '/connectors' : '/connectors/new')}

    ${errorList(errors)}

    ${!isEdit ? `<section class="panel">
      <div class="panel-head"><h2>Start from a preset</h2><span class="muted tiny">pre-fills the form below — edit anything</span></div>
      ${presetLinks(preset?.id || '')}
      ${preset ? `<p class="tiny muted">${e(preset.notes)}</p>` : '<p class="tiny muted">Preset paths and parameters are starting points; confirm them against your provider’s API documentation. You must supply your own API key — LeadForge never ships credentials.</p>'}
    </section>` : ''}

    <form method="post" action="${action}" class="panel stack" autocomplete="off">
      ${preset ? `<input type="hidden" name="preset" value="${e(preset.id)}">` : ''}
      <div class="panel-head"><h2>Connector</h2><span class="muted tiny">all fields except the key are shown on the connector page</span></div>
      <div class="two-col">
        <div class="stack">
          <label class="field-label" for="c-name">Name
            <input id="c-name" name="name" type="text" maxlength="100" required value="${e(inputValue(v, 'name'))}" placeholder="e.g. Apollo — EU ops leads">
            <span class="hint">Shown in your connector list. The source label on leads becomes <span class="mono">connector:&lt;slug&gt;</span>.</span>
          </label>
          <label class="field-label" for="c-base">Base URL
            <input id="c-base" name="base_url" type="text" required value="${e(inputValue(v, 'base_url'))}" placeholder="https://api.apollo.io">
            <span class="hint">Scheme + host only (no path, no query). Offline sample mode: enter <span class="mono">demo://apollo-contacts</span> to test the whole flow on a bundled fixture with no network and no key.</span>
          </label>
          <div class="row wrap gap">
            <div class="stack" style="flex:0 0 9rem">
              <label class="field-label" for="c-method">Method
                <select id="c-method" name="method">
                  ${['GET', 'POST'].map((m) => `<option value="${m}"${inputValue(v, 'method', 'GET') === m ? ' selected' : ''}>${m}</option>`).join('')}
                </select>
              </label>
            </div>
            <div class="stack" style="flex:1 1 12rem">
              <label class="field-label" for="c-path">Path
                <input id="c-path" name="path" type="text" maxlength="200" value="${e(inputValue(v, 'path'))}" placeholder="/v1/mixed_people/search">
              </label>
            </div>
          </div>
          <label class="field-label" for="c-records">Records path <span class="hint">(optional — where the array of records lives)</span>
            <input id="c-records" name="records_path" type="text" maxlength="200" value="${e(inputValue(v, 'records_path'))}" placeholder="${recPathExample}">
            <span class="hint">Leave blank to let the extractor find record arrays automatically (works for most envelopes).</span>
          </label>
          <label class="field-label" for="c-label">Source label <span class="hint">(optional — how the source is named on leads)</span>
            <input id="c-label" name="platform_label" type="text" maxlength="60" value="${e(inputValue(v, 'platform_label'))}" placeholder="e.g. Apollo">
          </label>

          <label class="field-label" for="c-auth">Authentication
            <select id="c-auth" name="auth_mode">
              ${AUTH_MODES.map(([val, lbl]) => `<option value="${val}"${inputValue(v, 'auth_mode', 'bearer') === val ? ' selected' : ''}>${e(lbl)}</option>`).join('')}
            </select>
          </label>
          <label class="field-label" for="c-auth-header">Header / parameter name
            <input id="c-auth-header" name="auth_header" type="text" maxlength="80" value="${e(inputValue(v, 'auth_header', 'Authorization'))}" placeholder="Authorization / x-api-key / api_key">
            <span class="hint">For <strong>Bearer</strong>: the header that carries it (usually <span class="mono">Authorization</span>). For <strong>Custom header</strong>: the header name itself. For <strong>Query parameter</strong>: the query key, e.g. <span class="mono">api_key</span> or <span class="mono">access_token</span>.</span>
          </label>
          <label class="field-label" for="c-key">API key
            <input id="c-key" name="api_key" type="password" autocomplete="off" spellcheck="false" value="" placeholder="${isEdit && connector?.has_key ? '•••••••• (stored — leave blank to keep)' : 'Paste the key from your provider dashboard'}">
            <span class="hint">${authHint}</span>
          </label>
          ${isEdit && connector?.has_key ? '<label class="check"><input type="checkbox" name="clear_key" value="1"> Remove the stored key</label>' : ''}
        </div>

        <div class="stack">
          <label class="field-label" for="c-headers">Extra headers <span class="hint">(optional — one “Name: value” per line)</span>
            <textarea id="c-headers" name="headers" rows="3" spellcheck="false" placeholder="x-api-version: 2">${e(inputValue(v, 'headers_text'))}</textarea>
          </label>
          <label class="field-label" for="c-query">Query parameters <span class="hint">(one “key: value” per line, or JSON)</span>
            <textarea id="c-query" name="query" rows="4" spellcheck="false" placeholder="page: {page}&#10;per_page: {per_page}&#10;q: rice importer">${e(inputValue(v, 'query_text'))}</textarea>
            <span class="hint">Tokens <span class="mono">{page}</span>, <span class="mono">{per_page}</span>, <span class="mono">{offset}</span>, <span class="mono">{cursor}</span> are filled per request.</span>
          </label>
          <label class="field-label" for="c-body">JSON body <span class="hint">(POST only — “key: value” lines or JSON)</span>
            <textarea id="c-body" name="body" rows="3" spellcheck="false" placeholder='page: {page}&#10;per_page: {per_page}'>${e(inputValue(v, 'body_text'))}</textarea>
          </label>
          <label class="field-label" for="c-map">Field map <span class="hint">(optional — “field: path.in.response” per line)</span>
            <textarea id="c-map" name="field_map" rows="5" spellcheck="false" placeholder="email: email&#10;name: name&#10;title: title&#10;company: organization.name">${e(inputValue(v, 'field_map_text'))}</textarea>
            <span class="hint">Fields: ${MAP_FIELDS.map(([k]) => `<span class="mono">${e(k)}</span>`).join(', ')}. Example:<br>${fieldMapHint}</span>
          </label>
        </div>
      </div>

      <div class="panel-head spaced"><h2>Pagination</h2><span class="muted tiny">each page is fetched politely through the SSRF-guarded fetcher</span></div>
      <div class="two-col">
        <div class="stack">
          <label class="field-label" for="c-pag-type">Pagination style
            <select id="c-pag-type" name="pagination_type">
              ${PAGINATION_TYPES.map(([val, lbl]) => `<option value="${val}"${inputValue(v, 'pagination_type', 'page') === val ? ' selected' : ''}>${e(lbl)}</option>`).join('')}
            </select>
          </label>
          <div class="row wrap gap">
            <div class="stack" style="flex:1 1 9rem">
              <label class="field-label" for="c-pag-param">Param name
                <input id="c-pag-param" name="pagination_param" type="text" maxlength="40" value="${e(inputValue(v, 'pagination_param', 'page'))}" placeholder="page">
              </label>
            </div>
            <div class="stack" style="flex:1 1 7rem">
              <label class="field-label" for="c-pag-size">Page size
                <input id="c-pag-size" name="pagination_size" type="number" min="1" max="500" value="${e(inputValue(v, 'pagination_size', 25))}">
              </label>
            </div>
          </div>
        </div>
        <div class="stack">
          <div class="row wrap gap">
            <div class="stack" style="flex:1 1 8rem">
              <label class="field-label" for="c-pag-size-param">Size param <span class="hint">(optional)</span>
                <input id="c-pag-size-param" name="pagination_size_param" type="text" maxlength="40" value="${e(inputValue(v, 'pagination_size_param'))}" placeholder="per_page">
              </label>
            </div>
            <div class="stack" style="flex:1 1 6rem">
              <label class="field-label" for="c-max-pages">Max pages
                <input id="c-max-pages" name="max_pages" type="number" min="1" max="50" value="${e(inputValue(v, 'max_pages', 5))}">
              </label>
            </div>
            <div class="stack" style="flex:1 1 6rem">
              <label class="field-label" for="c-pag-start">Start at
                <input id="c-pag-start" name="pagination_start" type="number" min="0" value="${e(inputValue(v, 'pagination_start', 1))}">
              </label>
            </div>
          </div>
          <label class="field-label" for="c-cursor-path">Cursor path <span class="hint">(cursor style only — e.g. meta.next_cursor)</span>
            <input id="c-cursor-path" name="pagination_cursor_path" type="text" maxlength="120" value="${e(inputValue(v, 'pagination_cursor_path'))}" placeholder="meta.next_cursor">
          </label>
        </div>
      </div>

      <div class="panel-head spaced"><h2>Access</h2></div>
      <div class="stack">
        <label class="field-label" for="c-hosts">Allowed hosts <span class="hint">(optional — comma-separated hostnames the connector may call; useful when a vendor redirects to a CDN)</span>
          <input id="c-hosts" name="allowed_hosts" type="text" value="${e(inputValue(v, 'allowed_hosts'))}" placeholder="api.apollo.io, api.apollo.io.cdn.example">
        </label>
        <input type="hidden" name="is_active" value="0">
        <label class="check"><input type="checkbox" name="is_active" value="1"${String(inputValue(v, 'is_active', '1')) === '1' ? ' checked' : ''}> Connector is active (can be run)</label>
        <p class="tiny muted">Only connect APIs you are authorised to use, and respect your provider's terms and rate limits. LeadForge stores and uses the key solely to make the requests you trigger; it never bypasses authentication or access controls.</p>
      </div>

      <div class="row wrap gap">
        <button class="btn primary" type="submit">${isEdit ? 'Save changes' : 'Create connector'}</button>
        <a class="btn ghost" href="${isEdit ? `/connectors/${connector.id}` : '/connectors'}">Cancel</a>
      </div>
    </form>
  `;
  return layout({ title: isEdit ? `Edit connector — ${connector.name}` : 'Add connector', user, body, active: isEdit ? '/connectors' : '/connectors/new', scripts: ['/confirm.js'] });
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
    const reasons = Object.entries(detail.dropped_reasons || {}).map(([k, n]) => `${k}: ${n}`).join(', ');
    return `<tr${highlightRun && highlightRun.id === r.id ? ' class="highlight"' : ''}>
      <td><a class="link" href="/connectors/runs?run=${r.id}">#${r.id}</a></td>
      <td><a class="link" href="/connectors/${r.connector_id}">${e(nameById.get(r.connector_id) || `#${r.connector_id}`)}</a></td>
      <td>${statusPill(r.status)}</td>
      <td class="tabular">${r.pages_fetched}</td>
      <td class="tabular">${r.records_seen}</td>
      <td class="tabular">${r.leads_imported}</td>
      <td class="tabular">${r.duplicates}</td>
      <td class="tabular">${r.dropped}</td>
      <td class="small">${e(r.started_at)}</td>
      <td class="error-cell">${r.error ? e(r.error) : ''}${sample.length || reasons ? `<details class="disclosure"><summary>details</summary>${sample.length ? `<ul class="mini-list">${sample.map((s) => `<li><span>${e(s.name || s.company || '—')}${s.title ? ` · ${e(s.title)}` : ''}</span><span class="mono small">${e(s.email || s.phone || '')}</span></li>`).join('')}</ul>` : ''}${reasons ? `<p class="tiny muted">Dropped: ${e(reasons)}</p>` : ''}</details>` : ''}</td>
    </tr>`;
  }).join('');

  const body = `
    <section class="page-head">
      <div>
        ${breadcrumb([{ href: '/connectors', label: 'API connectors' }, { label: 'Run history' }])}
        <h1>Connector run history</h1>
        <p class="muted">One row per manual run. Every imported lead is deduplicated against the leads already in your account.${filterLabel ? ` Filtered to <strong>${e(filterLabel)}</strong>.` : ''}</p>
      </div>
      <div class="row gap wrap">
        ${connectorId ? `<a class="btn ghost small" href="/connectors/runs">All connectors</a><a class="btn ghost small" href="/connectors/${connectorId}">Open connector</a>` : ''}
        <a class="btn primary small" href="/connectors">Connectors</a>
      </div>
    </section>
    ${connectorTabs('/connectors/runs')}

    ${runs.length ? `<section class="panel">
      <div class="table-wrap"><table class="data compact"><thead><tr>
        <th scope="col">Run</th><th scope="col">Connector</th><th scope="col">Status</th><th scope="col">Pages</th>
        <th scope="col">Records</th><th scope="col">Imported</th><th scope="col">Duplicates</th><th scope="col">Dropped</th>
        <th scope="col">Started</th><th scope="col">Detail</th>
      </tr></thead><tbody>${rows}</tbody></table></div>
    </section>` : emptyState({ icon: '◔', title: 'No connector runs yet', body: 'Runs appear here after you press “Run now” on a connector. Each run records how many pages were fetched, how many records were seen, and how many leads were imported or skipped as duplicates.', action: '<a class="btn primary small" href="/connectors">Go to connectors</a>' })}
  `;
  return layout({ title: 'Connector run history', user, body, active: '/connectors/runs', scripts: ['/confirm.js'] });
}

// ---------------------------------------------------------------------------
// Guide (/connectors/guide)
// ---------------------------------------------------------------------------

export function connectorGuidePage({ user }) {
  const presetRows = CONNECTOR_PRESETS.map((p) => `<tr>
      <td><a class="link" href="/connectors/new?preset=${encodeURIComponent(p.id)}">${e(p.name)}</a></td>
      <td class="mono small">${e(p.method)} ${e(p.base_url || '—')}${e(p.path || '')}</td>
      <td class="small">${e(({ bearer: 'Bearer token', header: `Header ${p.auth_header}`, query: `Query ${p.auth_header}`, none: 'None' })[p.auth_mode] || p.auth_mode)}</td>
      <td class="small">${e(p.records_path || '(auto)')}</td>
    </tr>`).join('');

  const body = `
    <section class="page-head">
      <div>
        ${breadcrumb([{ href: '/connectors', label: 'API connectors' }, { label: 'How it works' }])}
        <h1>How API connectors work</h1>
        <p class="muted">Bring your own API — Aplify, Apollo, Hunter, Snov, Prospeo, or any custom HTTP endpoint — and pull as many leads as you like straight into this LeadForge project.</p>
      </div>
      <div class="row gap wrap">
        <a class="btn primary small" href="/connectors/new">Add connector</a>
        <a class="btn ghost small" href="/connectors">My connectors</a>
      </div>
    </section>
    ${connectorTabs('/connectors/guide')}

    <div class="two-col">
      <section class="panel">
        <h2>Five steps</h2>
        <ol class="reasons">
          <li><strong>Pick a preset or “Custom JSON API”.</strong> The preset pre-fills the request shape; edit anything to match your provider's docs.</li>
          <li><strong>Enter the base URL and path.</strong> Base URL is scheme + host; the path is appended. Query parameters accept <span class="mono">{page}</span>, <span class="mono">{per_page}</span>, <span class="mono">{offset}</span> and <span class="mono">{cursor}</span> tokens.</li>
          <li><strong>Choose how your key travels.</strong> Bearer token (header), custom header (e.g. <span class="mono">x-api-key</span>), query parameter (e.g. <span class="mono">api_key</span>), or none for a public endpoint. Your key is encrypted at rest (AES-256-GCM) and is never shown again.</li>
          <li><strong>Describe pagination.</strong> Page number, offset, cursor token, or single request. Each page is fetched politely through the same SSRF-guarded fetcher used everywhere else in LeadForge, and the run stops on an empty or short page.</li>
          <li><strong>Optionally map fields.</strong> “field: path.in.response” (e.g. <span class="mono">email: contact.email</span>, <span class="mono">company: organization.name</span>). Unmapped fields are still auto-detected. Then press <strong>Run now</strong> — leads land in <a href="/leads">Leads</a> with the source <span class="mono">connector:&lt;slug&gt;</span>.</li>
        </ol>
        <p class="tiny muted">Tip: to try the full flow offline, create a connector with base URL <span class="mono">demo://apollo-contacts</span> — it reads the bundled Apollo fixture, needs no key, and needs no network.</p>
      </section>

      <section class="panel">
        <h2>Ground rules</h2>
        <ul class="reasons">
          <li><strong>Your key, your entitlement.</strong> Only connect APIs you are authorised to use and only extract data you may access. LeadForge never bypasses authentication, paywalls or access controls — it calls the endpoint you configure with the credential you supply.</li>
          <li><strong>Respect the provider.</strong> Stay within your provider's terms and rate limits. Lower “max pages” or run less often if your plan throttles.</li>
          <li><strong>No quota here.</strong> Connector runs, stored leads and exports are unlimited and free: no payment, no credits, no subscriptions. Your provider's own plan limits are between you and them.</li>
          <li><strong>Secrets stay secret.</strong> The credential is encrypted in the database, redacted from run errors and never rendered in HTML, JSON API responses or exports.</li>
          <li><strong>Evidence first.</strong> Every imported lead carries the same evidence trail (method, locator, confidence) as a pasted payload, plus the API URL that produced it (with the key redacted).</li>
        </ul>
      </section>
    </div>

    <section class="panel">
      <div class="panel-head"><h2>Presets</h2><span class="muted tiny">starting points — always confirm against vendor API docs</span></div>
      <div class="table-wrap"><table class="data compact"><thead><tr>
        <th scope="col">Preset</th><th scope="col">Endpoint</th><th scope="col">Auth</th><th scope="col">Records path</th>
      </tr></thead><tbody>${presetRows}</tbody></table></div>
    </section>
  `;
  return layout({ title: 'API connectors — How it works', user, body, active: '/connectors/guide', scripts: ['/confirm.js'] });
}

export { methodUrl, statusPill };

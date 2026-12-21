// Views for the bulk lead tools and the product-specific association
// directory catalog. Same design tokens/components as the rest of the app
// (panels, pills, stat-grid, table-wrap); no framework, no inline scripts.

import { escapeHtml as e } from './lib/security.mjs';
import { layout, breadcrumb, emptyState } from './views.mjs';
import { INDUSTRIES, INDUSTRY_BY_ID } from './lib/exim/taxonomy.mjs';
import { accessLabel, commoditiesLabel } from './lib/exim/associations.mjs';

const money = (n) => (n === null || n === undefined ? '—' : Number(n).toLocaleString('en-IN'));

function statusPill(status) {
  const cls = status === 'valid' ? 'ok' : status === 'invalid' ? 'err' : status === 'risky' ? 'warn' : '';
  return `<span class="pill ${cls}">${e(status)}</span>`;
}

function confidencePill(conf) {
  const cls = conf === 'high' ? 'ok' : conf === 'medium' ? '' : 'warn';
  return `<span class="pill ${cls}">${e(conf)}</span>`;
}

function accessPill(access) {
  const cls = access === 'login-required' ? 'warn' : 'ok';
  return `<span class="pill ${cls}">${e(accessLabel(access))}</span>`;
}

const industryOptions = (selected = '') => `<option value="">All commodities</option>${INDUSTRIES.map((i) => `<option value="${i.id}"${selected === i.id ? ' selected' : ''}>${e(i.label)}</option>`).join('')}`;

// ---------------------------------------------------------------------------
// Bulk tools page (/exim/tools/bulk)
// ---------------------------------------------------------------------------

function verifyResultBlock(verify) {
  if (!verify) return '';
  if (verify.error) return `<div class="alert error" role="alert">${e(verify.error)}</div>`;
  const s = verify.summary;
  const domains = Object.entries(s.byDomain || {}).sort((a, b) => b[1].total - a[1].total).slice(0, 12);
  return `
    <div class="stat-grid compact" style="margin-top:.6rem">
      <div class="stat"><span class="num">${money(s.total)}</span><span class="lbl">Checked</span></div>
      <div class="stat"><span class="num">${money(s.valid)}</span><span class="lbl">Valid (MX / A)</span></div>
      <div class="stat"><span class="num">${money(s.risky)}</span><span class="lbl">Risky (catch-all)</span></div>
      <div class="stat"><span class="num">${money(s.invalid)}</span><span class="lbl">Invalid</span></div>
    </div>
    ${verify.matched ? `<div class="alert ok" role="status">Annotated ${money(verify.matched)} CRM record(s) with this result (metadata only — no field was overwritten).</div>` : ''}
    ${verify.sample ? `<div class="alert warn">DNS was unavailable in this environment, so a <strong>sample</strong> result set is shown — nothing here was verified against live DNS.</div>` : ''}
    ${verify.rows.length ? `<div class="table-wrap"><table class="data compact"><thead><tr><th scope="col">Email</th><th scope="col">Status</th><th scope="col">Reason</th></tr></thead><tbody>${verify.rows.map((r) => `<tr>
      <td class="mono small">${e(r.email)}</td>
      <td>${statusPill(r.status)}</td>
      <td class="small">${e(r.reason || '')}</td>
    </tr>`).join('')}</tbody></table></div>` : '<p class="muted small">No addresses found in that input.</p>'}
    ${domains.length ? `<details class="disclosure"><summary>Domain breakdown (${domains.length})</summary><div class="table-wrap"><table class="data compact"><thead><tr><th scope="col">Domain</th><th scope="col">Total</th><th scope="col">Valid</th><th scope="col">Risky</th><th scope="col">Invalid</th></tr></thead><tbody>${domains.map(([dom, d]) => `<tr><td class="mono small">${e(dom)}</td><td>${d.total}</td><td>${d.valid}</td><td>${d.risky}</td><td>${d.invalid}</td></tr>`).join('')}</tbody></table></div></details>` : ''}
  `;
}

function findResultBlock(find) {
  if (!find) return '';
  if (find.error) return `<div class="alert error" role="alert">${e(find.error)}</div>`;
  const s = find.summary;
  return `
    <div class="stat-grid compact" style="margin-top:.6rem">
      <div class="stat"><span class="num">${money(s.rows)}</span><span class="lbl">People processed</span></div>
      <div class="stat"><span class="num">${money(s.inferredFromCrm)}</span><span class="lbl">Pattern inferred from CRM</span></div>
      <div class="stat"><span class="num">${money(s.valid)}</span><span class="lbl">Top candidate verified</span></div>
      <div class="stat"><span class="num">${money(s.applied)}</span><span class="lbl">CRM emails filled</span></div>
    </div>
    ${s.dnsChecked === false && s.rows ? '<div class="alert warn small">Public DNS was unavailable here, so verification was skipped — candidates are pattern-generated guesses only.</div>' : ''}
    ${find.rows.length ? `<div class="table-wrap"><table class="data compact"><thead><tr><th scope="col">Person</th><th scope="col">Domain</th><th scope="col">Best candidate</th><th scope="col">Confidence</th><th scope="col">Verification</th><th scope="col">CRM</th></tr></thead><tbody>${find.rows.map((r) => {
      if (r.error) return `<tr><td>${e(r.fullName)}</td><td class="mono small">${e(r.domain || '—')}</td><td colspan="4" class="small muted">${e(r.error)}</td></tr>`;
      const top = r.candidates?.[0];
      return `<tr>
        <td><strong>${e(r.fullName)}</strong>${r.inferred ? `<div class="tiny muted">pattern from ${r.inferred.matched}/${r.inferred.total} CRM address(es): <span class="mono">${e(r.inferred.patternId)}</span></div>` : ''}</td>
        <td class="mono small">${e(r.domain)}</td>
        <td class="mono small">${top ? e(top.email) : '—'}${r.candidates?.length > 1 ? `<details class="disclosure tiny"><summary>${r.candidates.length - 1} more candidate(s)</summary>${r.candidates.slice(1).map((c) => `<div class="mono">${e(c.email)} <span class="muted">${e(c.pattern)}</span></div>`).join('')}</details>` : ''}</td>
        <td>${top ? confidencePill(top.confidence) : '—'}</td>
        <td>${r.verified ? `${statusPill(r.verified.status)} <span class="tiny muted">${e(r.verified.reason || '')}</span>` : '<span class="muted tiny">not checked</span>'}</td>
        <td class="small">${r.applied?.applied ? `<a class="link" href="/exim/leads/${r.applied.leadId}">filled #${r.applied.leadId}</a>` : '<span class="muted">—</span>'}</td>
      </tr>`;
    }).join('')}</tbody></table></div>` : '<p class="muted small">No rows could be parsed. Use one line per person: <span class="mono">Name, domain.com</span>.</p>'}
    ${find.skipped?.length ? `<details class="disclosure"><summary>${find.skipped.length} row(s) skipped</summary><ul class="mini-list">${find.skipped.slice(0, 30).map((s) => `<li><span class="mono small">${e(s.raw)}</span><span class="muted small">${e(s.reason)}</span></li>`).join('')}</ul></details>` : ''}
  `;
}

function organicResultBlock(organic) {
  if (!organic) return '';
  if (organic.error) return `<div class="alert error" role="alert">${e(organic.error)}</div>`;
  const s = organic.stats;
  const c = organic.counts;
  return `
    <div class="stat-grid compact" style="margin-top:.6rem">
      <div class="stat"><span class="num">${money(s.rows)}</span><span class="lbl">Leads parsed</span></div>
      <div class="stat"><span class="num">${money(s.withEmail)}</span><span class="lbl">With email</span></div>
      <div class="stat"><span class="num">${money(s.decodedObfuscated)}</span><span class="lbl">Decoded from “at/dot”</span></div>
      <div class="stat"><span class="num">${money(s.withPhone)}</span><span class="lbl">With phone</span></div>
    </div>
    ${c ? `<div class="alert ${c.admitted ? 'ok' : 'warn'}" role="status">
      <strong>${organic.imported ? 'Imported' : 'Preview only'}:</strong>
      ${c.created} new lead(s), ${c.merged} merged into existing records, ${c.seeds} website seed(s) queued for enrichment,
      ${c.rejected} rejected. ${c.admitted || c.seeds ? '' : 'Rows need an email or phone to be admitted — a name alone becomes a seed only when a website is present.'}
    </div>` : ''}
    ${organic.rows.length ? `<div class="table-wrap"><table class="data compact"><thead><tr><th scope="col">Company</th><th scope="col">Contact</th><th scope="col">Email</th><th scope="col">Phone</th><th scope="col">Location</th><th scope="col">Evidence</th></tr></thead><tbody>${organic.rows.map((r) => `<tr>
      <td><strong>${e(r.company)}</strong>${r.website ? `<div class="tiny muted">${e(r.website)}</div>` : ''}</td>
      <td class="small">${e(r.contact_name || '—')}${r.title ? `<div class="muted tiny">${e(r.title)}</div>` : ''}</td>
      <td class="mono small">${r.email ? e(r.email) : '—'}</td>
      <td class="small">${r.phone ? e(r.phone) : '—'}</td>
      <td class="small">${e([r.location, r.country].filter(Boolean).join(', ') || '—')}</td>
      <td class="tiny">${r.obfuscated ? `<span class="pill ok">decoded</span><div class="muted mono">${e(r.decoded_from)}</div>` : '<span class="muted">plain text</span>'}</td>
    </tr>`).join('')}</tbody></table></div>` : '<p class="muted small">No contactable rows were found in that text.</p>'}
  `;
}

function usageBlock(usage = [], analytics = null) {
  if (!usage.length) return emptyState({ icon: '∿', title: 'No tool usage recorded yet', body: 'Every run of a lead tool is written to the audit log. Counts appear here after your first use (last 30 days).', action: '' });
  return `<div class="table-wrap"><table class="data compact"><thead><tr><th scope="col">Tool</th><th scope="col">Uses (30 days)</th><th scope="col">Last used</th></tr></thead><tbody>${usage.map((u) => `<tr>
    <td>${e(u.label)}</td>
    <td class="tabular">${money(u.count)}</td>
    <td class="small muted">${e((u.last || '').slice(0, 16).replace('T', ' '))}</td>
  </tr>`).join('')}</tbody></table></div>
  ${analytics ? `<p class="tiny muted">Totals come from the existing <span class="mono">audit_log</span> table — no third-party analytics, no tracking pixels, nothing leaves this app.</p>` : ''}`;
}

export function eximBulkToolsPage({ user, verify = null, find = null, organic = null, usage = [], tab = 'verify', defaults = {} }) {
  const tabs = [
    ['verify', 'Bulk verify'],
    ['find', 'Bulk find'],
    ['organic', 'Obfuscated / organic'],
    ['usage', 'Usage'],
  ];
  const tabBar = `<nav class="trade-tabs" aria-label="Bulk tools sections"><ul class="chips">${tabs.map(([id, label]) => `<li><a class="chip${tab === id ? ' active' : ''}" href="/exim/tools/bulk?tab=${id}"${tab === id ? ' aria-current="page"' : ''}>${e(label)}</a></li>`).join('')}</ul></nav>`;

  const verifyPanel = `
    <section class="panel" id="bulk-verify">
      <h2>Bulk verify emails</h2>
      <p class="muted small">Paste many addresses (one per line, or a column copied from a sheet). Each one is checked for syntax, domain and MX records using public DNS — no email is sent and no SMTP handshake is made. Obfuscated forms like <span class="mono">sales [at] acme [dot] com</span> are decoded first.</p>
      <form method="post" action="/exim/tools/bulk/verify" class="stack">
        <input type="hidden" name="tab" value="verify">
        <label class="field-label" for="bulk-verify-emails">Email addresses <span class="hint">one per line, commas or semicolons also work</span></label>
        <textarea id="bulk-verify-emails" name="emails" rows="6" maxlength="200000" placeholder="rohan.mehta@acmeexports.com&#10;sales [at] sunriseimports [dot] co [dot] uk" required></textarea>
        <label class="check"><input type="checkbox" name="annotate" value="1" checked> <span>Annotate matching CRM records with the result (metadata only — never overwrites fields)</span></label>
        <div class="row gap wrap"><button class="btn primary" type="submit">Verify all</button><span class="tiny muted">Up to 1,000 addresses per batch · results are not stored unless they match a CRM lead.</span></div>
      </form>
      ${verifyResultBlock(verify)}
      <div class="alert warn small"><strong>What this is not:</strong> it does not send a test message or perform an SMTP handshake. <em>Valid</em> means the domain has MX/A records; <em>risky</em> means a wildcard MX (catch-all); <em>invalid</em> means the domain cannot receive mail.</div>
    </section>`;

  const findPanel = `
    <section class="panel" id="bulk-find">
      <div class="panel-head"><h2>Bulk find emails</h2><a class="link small" href="/exim/tools">Single finder →</a></div>
      <p class="muted small">One person per line: <span class="mono">Full Name, companydomain.com</span> (tabs, pipes, CSV cells or a “Name &lt;email&gt;” line also work). The pattern is inferred from colleagues already in your CRM; the top candidate is checked against DNS when you tick <strong>Verify</strong>, and can be written onto the matching CRM lead that has no email yet.</p>
      <form method="post" action="/exim/tools/bulk/find" class="stack">
        <input type="hidden" name="tab" value="find">
        <label class="field-label" for="bulk-find-rows">People <span class="hint">name, domain</span></label>
        <textarea id="bulk-find-rows" name="rows" rows="6" maxlength="200000" placeholder="Rohan Mehta, acmeexports.com&#10;Priya Sharma, gulfspice.ae" required></textarea>
        <div class="row gap wrap">
          <div class="stack" style="flex:1;min-width:200px">
            <label class="field-label" for="bulk-find-domain">Default domain <span class="hint">used when a row has none</span></label>
            <input id="bulk-find-domain" name="defaultDomain" type="text" maxlength="200" placeholder="e.g. acmeexports.com" value="${e(defaults.domain || '')}">
          </div>
        </div>
        <div class="row gap wrap">
          <label class="check"><input type="checkbox" name="verify" value="1" checked> <span>Verify the top candidate via DNS</span></label>
          <label class="check"><input type="checkbox" name="apply" value="1"> <span>Fill the missing email on matching CRM leads</span></label>
        </div>
        <div class="row gap wrap"><button class="btn primary" type="submit">Find candidates</button><span class="tiny muted">Up to 250 people per batch. Free-mail domains are skipped — there is no company pattern to infer.</span></div>
      </form>
      ${findResultBlock(find)}
    </section>`;

  const organicPanel = `
    <section class="panel" id="bulk-organic">
      <h2>Obfuscated / organic leads</h2>
      <p class="muted small">Paste text you already have — a contact page, a member list, an email signature, a saved HTML page or a CSV column. Addresses written to dodge naive scrapers (<span class="mono">name [at] firm [dot] com</span>, <span class="mono">name(at)firm(dot)com</span>, <span class="mono">name at firm dot com</span>, full-width characters, HTML entities) are decoded locally; the original string is kept as evidence on the lead. Rows with an email or phone are admitted through the same lead gate; name + website rows become enrichment seeds.</p>
      <form method="post" action="/exim/tools/bulk/organic" class="stack">
        <input type="hidden" name="tab" value="organic">
        <label class="field-label" for="bulk-organic-text">Pasted text or HTML</label>
        <textarea id="bulk-organic-text" name="text" rows="8" maxlength="500000" placeholder="Sunrise Spice Imports Ltd&#10;Contact: Priya Sharma, Procurement Manager&#10;Email: priya [at] sunriseimports [dot] co [dot] uk&#10;Phone: +44 20 7946 0000&#10;London, United Kingdom" required></textarea>
        <div class="row gap wrap">
          <div class="stack" style="flex:1;min-width:220px">
            <label class="field-label" for="bulk-organic-url">Source URL <span class="hint">optional — recorded on each lead</span></label>
            <input id="bulk-organic-url" name="sourceUrl" type="text" maxlength="500" placeholder="https://example.org/members">
          </div>
          <div class="stack" style="flex:1;min-width:200px">
            <label class="field-label" for="bulk-organic-industry">Commodity <span class="hint">optional</span></label>
            <select id="bulk-organic-industry" name="industry">${industryOptions(defaults.industry || '')}</select>
          </div>
        </div>
        <div class="row gap wrap">
          <label class="check"><input type="checkbox" name="import" value="1" checked> <span>Import into the CRM (untick to preview only)</span></label>
        </div>
        <div class="row gap wrap"><button class="btn primary" type="submit">Extract leads</button><span class="tiny muted">Only data from pages you are allowed to read: public pages, your own exports, text you paste.</span></div>
      </form>
      ${organicResultBlock(organic)}
      <details class="disclosure"><summary>Safe sharing: mask addresses before forwarding</summary>
        <form method="post" action="/exim/tools/bulk/mask" class="stack" style="margin-top:.6rem">
          <input type="hidden" name="tab" value="organic">
          <label class="field-label" for="bulk-mask-emails">Emails to mask</label>
          <textarea id="bulk-mask-emails" name="emails" rows="3" maxlength="50000" placeholder="rohan.mehta@acmeexports.com"></textarea>
          <div class="row gap wrap">
            <label class="check"><input type="radio" name="style" value="mask" checked> <span>Hide local part (r***@acmeexports.com)</span></label>
            <label class="check"><input type="radio" name="style" value="hint"> <span>Re-obfuscate (rohan.mehta [at] acmeexports [dot] com)</span></label>
          </div>
          <div><button class="btn small" type="submit">Mask / re-obfuscate</button></div>
        </form>
        ${defaults.masked ? `<label class="field-label" for="bulk-masked-out">Result</label><textarea id="bulk-masked-out" rows="3" readonly>${e(defaults.masked)}</textarea>` : ''}
      </details>
    </section>`;

  const usagePanel = `
    <section class="panel" id="bulk-usage">
      <div class="panel-head"><h2>Usage &amp; analytics</h2><span class="muted small">last 30 days</span></div>
      ${usageBlock(usage, true)}
    </section>`;

  const panels = tab === 'find' ? findPanel : tab === 'organic' ? organicPanel : tab === 'usage' ? usagePanel : verifyPanel;

  const body = `
    <section class="page-head">
      <div>
        ${breadcrumb([{ href: '/exim', label: 'EXIM CRM' }, { href: '/exim/tools', label: 'Lead tools' }, { label: 'Bulk tools' }])}
        <h1>Bulk lead tools</h1>
        <p class="muted">Verify many addresses at once, find emails for a list of people, and turn obfuscated / organic text into leads — all local, free and unlimited.</p>
      </div>
      <div class="row gap wrap">
        <a class="btn ghost small" href="/exim/directories">Association directories</a>
        <a class="btn ghost small" href="/exim/tools">Lead tools</a>
        <a class="btn ghost small" href="/exim/leads">Buyers</a>
      </div>
    </section>
    ${tabBar}
    ${panels}
  `;
  return layout({ title: 'EXIM — Bulk lead tools', user, body, active: '/exim/tools/bulk', scripts: ['/confirm.js'] });
}

// ---------------------------------------------------------------------------
// Association directory catalog (/exim/directories)
// ---------------------------------------------------------------------------

function extractResultBlock(result) {
  if (!result) return '';
  if (result.error) {
    return `<div class="alert ${result.blocked ? 'warn' : 'error'}" role="alert"><strong>${e(result.entry?.name || 'Directory')}:</strong> ${e(result.error)}</div>`;
  }
  const c = result.counts || {};
  const sc = result.sampleCounts || null;
  return `<section class="panel" id="extract-result">
    <div class="panel-head">
      <h2>Extraction: ${e(result.entry?.name || 'Directory')}</h2>
      <span class="pill ${result.sample ? 'warn' : c.admitted ? 'ok' : 'warn'}">${result.sample ? 'sample — not imported' : `${money(c.admitted || 0)} admitted`}</span>
    </div>
    ${result.sample
      ? `<div class="alert warn"><strong>Network unavailable.</strong> A bundled sample member list is shown so you can see how extraction works — these rows are sample data and were <strong>not</strong> imported into the CRM.</div>`
      : ''}
    <div class="stat-grid compact">
      <div class="stat"><span class="num">${money(result.pagesRead)}</span><span class="lbl">Pages read</span></div>
      <div class="stat"><span class="num">${money(result.sample ? sc?.found ?? 0 : result.found)}</span><span class="lbl">Rows parsed</span></div>
      <div class="stat"><span class="num">${money(result.sample ? '—' : (c.created || 0))}</span><span class="lbl">New buyers</span></div>
      <div class="stat"><span class="num">${money(result.sample ? '—' : (c.merged || 0))}</span><span class="lbl">Merged (fields filled)</span></div>
      <div class="stat"><span class="num">${money(result.sample ? sc?.seeds ?? 0 : (c.seeds || 0))}</span><span class="lbl">Seeds for enrichment</span></div>
    </div>
    ${result.errors?.length ? `<div class="alert warn small"><strong>Fetch notes:</strong> ${result.errors.slice(0, 4).map((x) => e(x)).join('; ')}</div>` : ''}
    ${!result.sample && result.found === 0 ? `<div class="alert warn">No contactable rows were parsed from the pages that loaded. The directory may render its list with client-side JavaScript, require a search form submission, or be a PDF — open it in a tab, copy the list text, and use <a href="/exim/tools/bulk?tab=organic">Obfuscated / organic</a> instead.</div>` : ''}
    ${result.preview?.length ? `<div class="table-wrap"><table class="data compact"><thead><tr><th scope="col">Company</th><th scope="col">Email</th><th scope="col">Phone</th><th scope="col">Website</th><th scope="col">Location</th></tr></thead><tbody>${result.preview.map((r) => `<tr>
      <td><strong>${e(r.company)}</strong>${r.contact_name ? `<div class="muted small">${e(r.contact_name)}${r.title ? ` · ${e(r.title)}` : ''}</div>` : ''}</td>
      <td class="mono small">${r.email ? e(r.email) : '—'}${r.obfuscated ? ` <span class="pill ok">decoded</span><div class="tiny muted mono">${e(r.decoded_from)}</div>` : ''}</td>
      <td class="small">${r.phone ? e(r.phone) : '—'}</td>
      <td class="small">${r.website ? e(r.website) : '—'}</td>
      <td class="small">${e([r.location, r.country].filter(Boolean).join(', ') || '—')}</td>
    </tr>`).join('')}</tbody></table></div>${result.sample ? `<p class="tiny muted">Sample rows only — nothing was written to the CRM.</p>` : result.truncated ? `<p class="tiny muted">Showing the first 30 of ${money(result.found)} parsed rows; all of them were processed.</p>` : ''}` : ''}
    ${result.sample ? '' : `<div class="row gap wrap">
      <a class="btn primary small" href="/exim/leads">Open buyers CRM</a>
      <a class="btn ghost small" href="/exim/leads?q=${encodeURIComponent((result.entry?.name || '').split(' ')[0])}">Search newly added</a>
      <a class="btn ghost small" href="/exim/import">Enrich seeds</a>
    </div>`}
  </section>`;
}

function directoryCard(entry, openId) {
  const locked = entry.access === 'login-required';
  return `<article class="source-card trade-card" id="dir-${e(entry.id)}">
    <div class="trade-meta">
      ${accessPill(entry.access)}
      <span class="pill">${e(entry.scope || 'Global')}</span>
      <span class="pill">${e(entry.kind.replace(/-/g, ' '))}</span>
    </div>
    <h3>${e(entry.name)}</h3>
    <p class="small"><strong>${e(entry.org)}</strong></p>
    <p>${e(entry.gives)}</p>
    <p class="tiny muted"><strong>Commodities:</strong> ${e(commoditiesLabel(entry))}</p>
    <p class="tiny muted"><strong>Note:</strong> ${e(entry.note)}</p>
    <div class="row gap wrap">
      <a class="btn ghost small" href="${e(entry.url)}" target="_blank" rel="noopener noreferrer">Open directory ↗</a>
      ${locked
        ? '<span class="btn small" aria-disabled="true" title="Members-only — LeadForge will not log in or scrape it">Members-only</span>'
        : `<form method="post" action="/exim/directories/extract" class="inline">
            <input type="hidden" name="entry_id" value="${e(entry.id)}">
            <input type="hidden" name="max_pages" value="5">
            <button class="btn primary small" type="submit">Extract leads</button>
          </form>`}
    </div>
  </article>`;
}

export function eximDirectoriesPage({ user, entries = [], filters = {}, result = null, stats = null, allCount = 0 }) {
  const filtered = Boolean(filters.q || filters.commodity || filters.scope || filters.access);
  const body = `
    <section class="page-head">
      <div>
        ${breadcrumb([{ href: '/exim', label: 'EXIM CRM' }, { href: '/exim/tools', label: 'Lead tools' }, { label: 'Association directories' }])}
        <h1>Association &amp; directory leads</h1>
        <p class="muted">Product-specific trade bodies, export councils, commodity boards and chambers with <strong>public</strong> member lists — mapped to your commodities. “Extract leads” reads the public pages (robots.txt respected), decodes obfuscated addresses, and sends rows through the normal lead gate.</p>
      </div>
      <div class="row gap wrap">
        <a class="btn ghost small" href="/exim/tools/bulk?tab=organic">Paste a list instead</a>
        <a class="btn ghost small" href="/exim/leads">Buyers</a>
      </div>
    </section>

    ${stats ? `<section class="stat-grid compact">
      <div class="stat"><span class="num">${money(stats.total)}</span><span class="lbl">Directories catalogued</span></div>
      <div class="stat"><span class="num">${money(stats.extractable)}</span><span class="lbl">Public / extractable</span></div>
      <div class="stat"><span class="num">${money(stats.loginOnly)}</span><span class="lbl">Members-only (not scraped)</span></div>
      <div class="stat"><span class="num">${money(INDUSTRIES.length)}</span><span class="lbl">Commodities mapped</span></div>
    </section>` : ''}

    <section class="panel">
      <form method="get" action="/exim/directories" class="filter-bar" role="search" aria-label="Filter directories">
        <label class="sr-only" for="dir-q">Search directories</label>
        <input id="dir-q" type="search" name="q" value="${e(filters.q || '')}" placeholder="Search rice, spices, UAE, chambers…">
        <label class="sr-only" for="dir-commodity">Commodity</label>
        <select id="dir-commodity" name="commodity">${industryOptions(filters.commodity || '')}</select>
        <label class="sr-only" for="dir-access">Access</label>
        <select id="dir-access" name="access">
          <option value="">Any access</option>
          ${['public-list', 'public-table', 'public-search', 'public-pdf', 'login-required'].map((a) => `<option value="${a}"${filters.access === a ? ' selected' : ''}>${e(accessLabel(a))}</option>`).join('')}
        </select>
        <button class="btn" type="submit">Apply</button>
        ${filtered ? '<a class="btn ghost" href="/exim/directories">Clear</a>' : ''}
      </form>
      <p class="tiny muted">Showing ${money(entries.length)} of ${money(allCount || entries.length)} directories for ${e(filters.commodity ? (INDUSTRY_BY_ID[filters.commodity]?.label || filters.commodity) : 'all commodities')}.</p>
    </section>

    ${extractResultBlock(result)}

    ${entries.length
      ? `<div class="source-grid">${entries.map((en) => directoryCard(en)).join('')}</div>`
      : emptyState({ icon: '⌕', title: 'No directories match these filters', body: 'Try another commodity or clear the search. You can also paste any public member-list URL below.', action: '<a class="btn primary small" href="/exim/directories">Clear filters</a>' })}

    <section class="panel">
      <h2>Extract from any public directory URL</h2>
      <p class="muted small">Have a public member list that is not catalogued? Paste its URL. Only public pages are fetched (robots.txt is respected, login walls are never bypassed). For PDFs or pages drawn by JavaScript, open the page, copy the list text and use <a href="/exim/tools/bulk?tab=organic">Obfuscated / organic</a>.</p>
      <form method="post" action="/exim/directories/extract" class="row wrap gap" style="align-items:flex-end">
        <div class="stack" style="flex:2;min-width:240px">
          <label class="field-label" for="dir-custom-url">Public directory URL</label>
          <input id="dir-custom-url" name="custom_url" type="url" maxlength="500" placeholder="https://www.example-association.org/members" required>
        </div>
        <div class="stack" style="flex:1;min-width:160px">
          <label class="field-label" for="dir-custom-industry">Commodity <span class="hint">optional</span></label>
          <select id="dir-custom-industry" name="industry">${industryOptions(filters.commodity || '')}</select>
        </div>
        <button class="btn primary" type="submit">Extract leads</button>
      </form>
    </section>
  `;
  return layout({ title: 'EXIM — Association directories', user, body, active: '/exim/directories', scripts: ['/confirm.js'] });
}

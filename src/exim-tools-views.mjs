// Views for the Lead Export tools: email finder + verifier, saved lists,
// duplicate merge. Uses the existing design tokens and layout helpers; no new
// design system, no framework.

import { escapeHtml as e, safeHref } from './lib/security.mjs';
import { layout, breadcrumb, emptyState } from './views.mjs';

const money = (n) => (n === null || n === undefined ? '—' : Number(n).toLocaleString('en-IN'));

function statusPill(status) {
  const cls = status === 'valid' ? 'ok' : status === 'invalid' ? 'err' : status === 'risky' ? 'warn' : '';
  return `<span class="pill ${cls}">${e(status)}</span>`;
}

function confidencePill(conf) {
  const cls = conf === 'high' ? 'ok' : conf === 'medium' ? '' : 'warn';
  return `<span class="pill ${cls}">${e(conf)} confidence</span>`;
}

// ---------- Tools page ----------

export function eximToolsPage({ user, lists = [], result = null, merged = null }) {
  const find = result?.find || null;
  const verify = result?.verify || null;
  const findRows = find?.candidates?.length
    ? `<div class="table-wrap"><table class="data compact"><thead><tr><th scope="col">Candidate email</th><th scope="col">Pattern</th><th scope="col">Confidence</th><th scope="col">Verify?</th></tr></thead><tbody>${find.candidates.map((c) => `<tr>
        <td class="mono small">${e(c.email)}</td>
        <td class="small">${e(c.pattern)}</td>
        <td>${confidencePill(c.confidence)}</td>
        <td><form method="post" action="/exim/tools/verify" class="inline"><input type="hidden" name="email" value="${e(c.email)}"><button class="btn ghost small" type="submit">Verify this</button></form></td>
      </tr>`).join('')}</tbody></table></div>
      ${find.inferred ? `<p class="tiny muted">Pattern inferred from ${find.inferred.matched} of ${find.inferred.total} address(es) already on file for <strong>${e(find.domain)}</strong>: <span class="mono">${e(find.inferred.patternId)}</span>.</p>` : `<p class="tiny muted">No colleague addresses on file for <strong>${e(find.domain)}</strong>, so candidates follow the standard order and are unverified guesses. Use <strong>Verify this</strong> before you send.</p>`}`
    : '';

  const verifyBanner = verify
    ? `<div class="alert ${verify.status === 'valid' ? 'ok' : verify.status === 'invalid' ? 'error' : 'warn'}" role="status">
        <strong>${e(verify.email)}</strong> — ${statusPill(verify.status)} ${e(verify.reason || '')}
        <div class="tiny muted" style="margin-top:.3rem">Checks: syntax ${verify.checks?.syntax ? '✓' : '✗'} · domain ${verify.checks?.domain ? '✓' : '✗'} · MX ${verify.checks?.mx ? '✓' : '✗'}${verify.checks?.freeMail ? ' · free-mail domain' : ''}</div>
      </div>`
    : '';

  const mergeBanner = merged
    ? merged.dryRun
      ? `<div class="alert ${merged.clusters.length ? 'warn' : 'ok'}"><strong>Duplicate scan:</strong> ${merged.clusters.length} cluster(s) across ${money(merged.scanned)} lead(s). ${merged.clusters.length ? 'Review below and press Merge to keep the oldest record and fill its missing fields.' : 'Nothing looks duplicated.'}</div>`
      : `<div class="alert ok"><strong>Merged:</strong> ${merged.merged} duplicate lead(s) folded into ${merged.clusters} keeper record(s); list membership was repointed.</div>`
    : '';
  const clusterRows = merged?.dryRun && merged.clusters?.length
    ? `<div class="table-wrap"><table class="data compact"><thead><tr><th scope="col">Group key</th><th scope="col">Keeper</th><th scope="col">Duplicates</th><th scope="col">Fields to fill</th></tr></thead><tbody>${merged.clusters.map((c) => `<tr>
        <td class="mono small">${e(c.key)}</td>
        <td><a href="/exim/leads/${c.keeperId}">#${c.keeperId} ${e(c.keeperCompany)}</a></td>
        <td class="small">${c.duplicateIds.map((id, i) => `<a href="/exim/leads/${id}">#${id} ${e(c.duplicateCompanies[i] || '')}</a>`).join('<br>')}</td>
        <td class="small">${Object.keys(c.fieldsToFill).length ? Object.keys(c.fieldsToFill).map((f) => `<span class="pill">${e(f)}</span>`).join(' ') : '<span class="muted">nothing (scores only)</span>'}</td>
      </tr>`).join('')}</tbody></table></div>
      ${merged.dryRun ? `<form method="post" action="/exim/tools/merge" class="row gap"><input type="hidden" name="apply" value="1"><button class="btn danger small" type="submit">Merge ${merged.clusters.length} cluster(s)</button></form>` : ''}`
    : '';

  const body = `
    <section class="page-head">
      <div>
        ${breadcrumb([{ href: '/exim', label: 'EXIM CRM' }, { label: 'Lead tools' }])}
        <h1>Lead export tools</h1>
        <p class="muted">Find and verify corporate email addresses, save lists of buyers, and merge duplicates. Runs entirely in this app — no third-party API, no credits, no login.</p>
      </div>
      <div class="row gap wrap">
        <a class="btn ghost small" href="/exim/lists">Saved lists</a>
        <a class="btn ghost small" href="/exim/tools/bulk">Bulk tools</a>
        <a class="btn ghost small" href="/exim/directories">Association directories</a>
        <a class="btn ghost small" href="/exim/leads">Back to buyers</a>
      </div>
    </section>

    <div class="two-col">
      <section class="panel">
        <h2>Find email</h2>
        <p class="muted small">Given a person's name and the company's domain, generate the likely corporate address. If colleagues in the same company are already in the CRM, their address pattern is used first.</p>
        <form method="post" action="/exim/tools/find" class="stack">
          <label class="field-label" for="find-name">Full name</label>
          <input id="find-name" name="fullName" type="text" maxlength="160" placeholder="e.g. Rohan Mehta" required>
          <label class="field-label" for="find-domain">Company domain</label>
          <input id="find-domain" name="domain" type="text" maxlength="200" placeholder="e.g. acmeexports.com" required>
          <button class="btn primary" type="submit">Find candidates</button>
        </form>
        ${find ? `<div class="stack">${find.error ? `<div class="alert error">${e(find.error)}</div>` : findRows}</div>` : ''}
      </section>

      <section class="panel">
        <h2>Verify an email</h2>
        <p class="muted small">Checks syntax, domain, and MX records (public DNS, no email sent).</p>
        <form method="post" action="/exim/tools/verify" class="stack">
          <label class="field-label" for="verify-email">Email address</label>
          <input id="verify-email" name="email" type="email" maxlength="254" placeholder="e.g. rohan.mehta@acmeexports.com" required>
          <button class="btn primary" type="submit">Verify email</button>
        </form>
        ${verifyBanner}
        <div class="alert warn small"><strong>What this is not:</strong> it does not send a test message and does not perform an SMTP handshake. A domain with a wildcard MX is reported as <em>risky</em>, and a syntactically valid address at a live MX is <em>valid</em> but not a guarantee the mailbox exists.</div>
      </section>
    </div>

    <section class="panel">
      <div class="panel-head">
        <h2>Merge duplicate buyers</h2>
        <form method="post" action="/exim/tools/merge" class="inline"><button class="btn ghost small" type="submit">Scan for duplicates</button></form>
      </div>
      <p class="muted small">Groups CRM leads by company domain (or email / company+country) and, when you confirm, keeps the oldest record, fills only its missing fields, repoints list membership, and deletes the duplicates.</p>
      ${mergeBanner}
      ${clusterRows}
    </section>

    <section class="panel">
      <div class="panel-head"><h2>Saved lists</h2><a class="link small" href="/exim/lists">All lists →</a></div>
      ${lists.length
        ? `<ul class="mini-list">${lists.map((l) => `<li><span><a class="link" href="/exim/lists/${l.id}">${e(l.name)}</a>${l.description ? ` <span class="muted small">— ${e(l.description)}</span>` : ''}</span><span class="muted">${money(l.member_count)} member${l.member_count === 1 ? '' : 's'}</span></li>`).join('')}</ul>`
        : emptyState({ icon: '≡', title: 'No saved lists yet', body: 'Create a list from the Buyers page (select rows, then “Add to list”) or from the lists page.', action: '<a class="btn primary small" href="/exim/lists">Create a list</a>' })}
    </section>
  `;
  return layout({ title: 'EXIM — Lead tools', user, body, active: '/exim/tools', scripts: ['/confirm.js', '/exim.js'] });
}

// ---------- Lists index ----------

export function eximListsPage({ user, lists = [] }) {
  const body = `
    <section class="page-head">
      <div>
        ${breadcrumb([{ href: '/exim', label: 'EXIM CRM' }, { href: '/exim/tools', label: 'Lead tools' }, { label: 'Lists' }])}
        <h1>Saved lists</h1>
        <p class="muted">Named groups of buyers you can export, review or contact separately.</p>
      </div>
      <a class="btn ghost small" href="/exim/tools">Lead tools</a>
    </section>

    <section class="panel">
      <h2>Create a list</h2>
      <form method="post" action="/exim/lists" class="row wrap gap" style="align-items:flex-end">
        <div class="stack" style="flex:1;min-width:220px">
          <label class="field-label" for="list-name">List name</label>
          <input id="list-name" name="name" type="text" maxlength="120" placeholder="e.g. Q1 rice importers — UAE" required>
        </div>
        <div class="stack" style="flex:2;min-width:240px">
          <label class="field-label" for="list-desc">Description <span class="hint">optional</span></label>
          <input id="list-desc" name="description" type="text" maxlength="400" placeholder="What this list is for">
        </div>
        <button class="btn primary" type="submit">Create list</button>
      </form>
    </section>

    <section class="panel">
      <h2>Your lists</h2>
      ${lists.length
        ? `<div class="table-wrap"><table class="data compact"><thead><tr><th scope="col">List</th><th scope="col">Members</th><th scope="col">Updated</th><th scope="col"><span class="sr-only">Actions</span></th></tr></thead><tbody>${lists.map((l) => `<tr>
            <td><a class="link" href="/exim/lists/${l.id}"><strong>${e(l.name)}</strong></a>${l.description ? `<div class="muted small">${e(l.description)}</div>` : ''}</td>
            <td>${money(l.member_count)}</td>
            <td class="small muted">${e((l.updated_at || '').slice(0, 10))}</td>
            <td><a class="link small" href="/exim/lists/${l.id}">Open →</a></td>
          </tr>`).join('')}</tbody></table></div>`
        : emptyState({ icon: '≡', title: 'No saved lists yet', body: 'Create a list above, then add buyers from the Buyers page or from a list page.', action: '' })}
    </section>
  `;
  return layout({ title: 'EXIM — Lists', user, body, active: '/exim/tools', scripts: ['/confirm.js', '/exim.js'] });
}

// ---------- List detail ----------

export function eximListDetailPage({ user, list, leads = [] }) {
  const body = `
    <section class="page-head">
      <div>
        ${breadcrumb([{ href: '/exim', label: 'EXIM CRM' }, { href: '/exim/tools', label: 'Lead tools' }, { href: '/exim/lists', label: 'Lists' }, { label: list.name }])}
        <h1>${e(list.name)}</h1>
        <p class="muted">${list.description ? `${e(list.description)} · ` : ''}${leads.length} member${leads.length === 1 ? '' : 's'}</p>
      </div>
      <div class="row gap wrap">
        <a class="btn primary small" href="/api/exim/lists/${list.id}/export?format=csv" download>Export CSV</a>
        <a class="btn ghost small" href="/api/exim/lists/${list.id}/export?format=json" download>Export JSON</a>
        <form method="post" action="/exim/lists/${list.id}/delete" class="inline"><button class="btn danger small" type="submit" data-confirm="Delete this list? Buyers stay in the CRM.">Delete list</button></form>
      </div>
    </section>

    <section class="panel">
      <div class="panel-head"><h2>Members</h2><span class="muted small">${money(leads.length)}</span></div>
      ${leads.length
        ? `<div class="table-wrap"><table class="data compact exim-table"><thead><tr><th scope="col">Company / contact</th><th scope="col">Email · phone</th><th scope="col">Location</th><th scope="col">Score</th><th scope="col">Status</th><th scope="col"><span class="sr-only">Actions</span></th></tr></thead><tbody>${leads.map((l) => `<tr>
            <td><a href="/exim/leads/${l.id}"><strong>${e(l.company || l.contact_name || '—')}</strong></a>${l.contact_name ? `<div class="muted small">${e(l.contact_name)}${l.title ? ` · ${e(l.title)}` : ''}</div>` : ''}</td>
            <td class="mono small">${l.email ? e(l.email) : '—'}${l.phone ? `<div>${e(l.phone)}</div>` : ''}</td>
            <td class="small">${e(l.country || l.location || '—')}</td>
            <td>${l.score ?? 0}</td>
            <td>${e(l.status || '')}</td>
            <td><form method="post" action="/exim/lists/${list.id}/remove" class="inline"><input type="hidden" name="lead_id" value="${l.id}"><button class="btn ghost small danger" type="submit">Remove</button></form></td>
          </tr>`).join('')}</tbody></table></div>`
        : emptyState({ icon: '≡', title: 'This list is empty', body: 'Add buyers from the Buyers page: tick the checkboxes, then use “Add to list”.', action: '<a class="btn primary small" href="/exim/leads">Open buyers</a>' })}
    </section>
  `;
  return layout({ title: `EXIM — ${list.name}`, user, body, active: '/exim/tools', scripts: ['/confirm.js', '/exim.js'] });
}

export { statusPill, confidencePill };

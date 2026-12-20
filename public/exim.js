// EXIM CRM client glue: manual run start + poll, status selects, delete, CSV.
// Token-aware for cookie-less preview sessions, same approach as app.js.

(function () {
  'use strict';

  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

  function getSessionToken() {
    const meta = document.querySelector('meta[name="lf-session"]');
    if (meta && meta.content) return meta.content;
    try { return new URLSearchParams(window.location.search).get('st') || ''; } catch { return ''; }
  }
  const TOKEN = getSessionToken();

  function withToken(url) {
    if (!TOKEN || !url) return url;
    try {
      const u = new URL(url, window.location.origin);
      if (u.origin !== window.location.origin) return url;
      if (!u.searchParams.get('st')) u.searchParams.set('st', TOKEN);
      return u.pathname + '?' + u.searchParams.toString() + (u.hash || '');
    } catch { return url; }
  }

  async function api(path, options = {}) {
    const headers = { accept: 'application/json', ...(options.body && !(options.body instanceof FormData) ? { 'content-type': 'application/json' } : {}), ...(options.headers || {}) };
    if (TOKEN) headers['x-lf-token'] = TOKEN;
    const res = await fetch(withToken(path), { credentials: 'same-origin', ...options, headers });
    let data = null;
    try { data = await res.json(); } catch { /* non-json */ }
    if (!res.ok) {
      const err = new Error((data && (data.error || data.message)) || `Request failed (${res.status})`);
      err.status = res.status;
      throw err;
    }
    return data;
  }

  // ---- Quick-fill chips on the run form ----
  $$('[data-exim-fill]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const ta = $('#run-sources');
      if (!ta) return;
      const val = btn.getAttribute('data-exim-fill');
      const existing = ta.value.trim();
      if (!existing) ta.value = val;
      else if (!existing.split(/\n/).includes(val)) ta.value = existing + '\n' + val;
      ta.focus();
    });
  });

  // ---- Manual run form ----
  // Submits the real HTML form to POST /exim/run. The server starts the run,
  // waits for it to finish (manual, on-demand) and re-renders the page with
  // the result banner + link to the run report. Works with or without JS.
  const runForm = $('#exim-run-form');
  if (runForm) {
    runForm.addEventListener('submit', () => {
      const btn = runForm.querySelector('button[type="submit"]');
      const statusEl = $('#exim-run-status');
      if (btn) { btn.disabled = true; btn.textContent = 'Running… please wait'; }
      if (statusEl) { statusEl.textContent = 'Starting manual run. This page will refresh with the result when the run finishes…'; statusEl.classList.add('ok'); }
    });
  }

  // ---- Inline status change on the buyers table ----
  $$('[data-exim-status]').forEach((select) => {
    select.addEventListener('change', async () => {
      const id = select.getAttribute('data-exim-status');
      try {
        await api(`/api/exim/leads/${id}`, { method: 'PUT', body: JSON.stringify({ status: select.value }) });
        select.classList.add('saved');
        setTimeout(() => select.classList.remove('saved'), 1200);
      } catch (err) {
        alert(err.message);
      }
    });
  });

  // ---- Delete from detail page ----
  $$('[data-exim-delete]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = btn.getAttribute('data-exim-delete');
      if (!confirm('Delete this buyer and its activity history?')) return;
      try {
        await api(`/api/exim/leads/${id}`, { method: 'DELETE' });
        window.location.href = withToken('/exim/leads');
      } catch (err) { alert(err.message); }
    });
  });
})();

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

  function flash(el, message, kind = 'error') {
    if (!el) return;
    el.textContent = message;
    el.classList.remove('error', 'ok');
    el.classList.add(kind);
    el.setAttribute('role', kind === 'error' ? 'alert' : 'status');
    if (kind === 'ok') setTimeout(() => { if (el.textContent === message) { el.textContent = ''; el.removeAttribute('role'); el.classList.remove('ok'); } }, 4000);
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
      if (statusEl) { statusEl.textContent = 'Starting manual run. This page will refresh with the result when the run finishes…'; statusEl.classList.add('ok'); statusEl.setAttribute('role', 'status'); }
    });
  }

  // ---- Select-all for the "add to list" form on the buyers table ----
  const selectAllBuyers = $('#exim-select-all');
  if (selectAllBuyers) {
    selectAllBuyers.addEventListener('change', () => {
      $$('.exim-row-check').forEach((cb) => { cb.checked = selectAllBuyers.checked; });
    });
    $$('.exim-row-check').forEach((cb) => {
      cb.addEventListener('change', () => {
        const boxes = $$('.exim-row-check');
        selectAllBuyers.checked = boxes.length > 0 && boxes.every((b) => b.checked);
      });
    });
  }

  // ---- Inline status change on the buyers table ----
  $$('[data-exim-status]').forEach((select) => {
    select.addEventListener('change', async () => {
      const id = select.getAttribute('data-exim-status');
      const previous = select.getAttribute('data-prev-status') || '';
      select.setAttribute('aria-busy', 'true');
      try {
        await api(`/api/exim/leads/${id}`, { method: 'PUT', body: JSON.stringify({ status: select.value }) });
        select.setAttribute('data-prev-status', select.value);
        select.classList.add('saved');
        setTimeout(() => select.classList.remove('saved'), 1200);
      } catch (err) {
        if (previous) select.value = previous;
        const cell = select.closest('td') || select.parentElement;
        let msg = cell && cell.querySelector('.error-cell');
        if (!msg && cell) { msg = document.createElement('div'); msg.className = 'error-cell'; msg.setAttribute('role', 'alert'); cell.appendChild(msg); }
        if (msg) msg.textContent = `Status not saved: ${err.message}`;
      } finally {
        select.removeAttribute('aria-busy');
      }
    });
  });

  // ---- Delete from detail page ----
  $$('[data-exim-delete]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = btn.getAttribute('data-exim-delete');
      if (!(await window.LFConfirm({ title: 'Delete this buyer?', body: 'The buyer record and its full activity history will be removed. This cannot be undone.', confirmLabel: 'Delete buyer' }))) return;
      btn.disabled = true;
      try {
        await api(`/api/exim/leads/${id}`, { method: 'DELETE' });
        window.location.href = withToken('/exim/leads');
      } catch (err) {
        btn.disabled = false;
        btn.insertAdjacentHTML('afterend', ' <span class="error-cell" role="alert"></span>');
        const msg = btn.nextElementSibling;
        if (msg) msg.textContent = `Delete failed: ${err.message}`;
      }
    });
  });
})();

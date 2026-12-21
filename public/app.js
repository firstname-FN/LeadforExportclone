// Client-side glue: submit extractions, poll jobs, run demo fixtures, delete leads.
// Plain DOM, no dependencies.

(function () {
  'use strict';

  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

  // Cookie-less sessions (e.g. cross-origin preview iframes that block
  // third-party cookies) receive the session token via <meta name="lf-session">
  // and/or the ?st= query parameter. Every request and navigation carries it.
  function getSessionToken() {
    const meta = document.querySelector('meta[name="lf-session"]');
    if (meta && meta.content) return meta.content;
    try { return new URLSearchParams(window.location.search).get('st') || ''; } catch { return ''; }
  }
  const SESSION_TOKEN = getSessionToken();

  function withToken(url) {
    if (!SESSION_TOKEN || !url) return url;
    try {
      const u = new URL(url, window.location.origin);
      if (u.origin !== window.location.origin) return url;
      if (!u.searchParams.get('st')) u.searchParams.set('st', SESSION_TOKEN);
      return u.pathname + '?' + u.searchParams.toString() + (u.hash || '');
    } catch { return url; }
  }

  function navigate(url) {
    window.location.href = withToken(url);
  }

  const escAttr = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  function setStatus(message, kind) {
    const el = $('#extract-status');
    if (!el) return;
    el.textContent = message;
    el.classList.remove('error', 'ok');
    if (kind) el.classList.add(kind);
    if (kind === 'error') el.setAttribute('role', 'alert'); else el.removeAttribute('role');
  }

  async function api(path, options = {}) {
    const headers = { accept: 'application/json', ...(options.body && !(options.body instanceof FormData) ? { 'content-type': 'application/json' } : {}), ...(options.headers || {}) };
    if (SESSION_TOKEN) headers['x-lf-token'] = SESSION_TOKEN;
    const res = await fetch(withToken(path), {
      credentials: 'same-origin',
      ...options,
      headers,
    });
    let data = null;
    try { data = await res.json(); } catch { /* non-json */ }
    if (!res.ok) {
      const message = (data && (data.error || data.message)) || `Request failed (${res.status})`;
      const err = new Error(message);
      err.status = res.status;
      err.code = data && data.code;
      throw err;
    }
    return data;
  }

  async function createJob(text, name) {
    const data = await api('/api/jobs', { method: 'POST', body: JSON.stringify({ text, name }) });
    return data;
  }

  function goToJob(jobId) {
    navigate(`/jobs/${jobId}`);
  }

  // ---- Dashboard: create extraction job ----
  const extractForm = $('#extract-form');
  if (extractForm) {
    extractForm.addEventListener('submit', async (event) => {
      event.preventDefault();
      const text = $('#job-text').value;
      const name = $('#job-name').value;
      const submit = $('#extract-submit');
      if (!text.trim()) { setStatus('Paste at least one URL, JSON object, HTML snippet, CSV or vCard.', 'error'); return; }
      submit.disabled = true;
      setStatus('Creating extraction job…');
      try {
        const data = await createJob(text, name);
        setStatus(`Job #${data.jobId} created for ${data.total} input${data.total === 1 ? '' : 's'}. Opening…`, 'ok');
        goToJob(data.jobId);
      } catch (err) {
        setStatus(err.message, 'error');
        submit.disabled = false;
      }
    });

    $$('[data-fill]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const targetSel = btn.getAttribute('data-fill-into');
        const textarea = targetSel ? $(targetSel) : $('#job-text');
        if (!textarea) return;
        const value = btn.getAttribute('data-fill');
        const existing = textarea.value.trim();
        if (!existing) textarea.value = value;
        else if (!existing.split(/\n/).includes(value)) textarea.value = existing + '\n' + value;
        textarea.focus();
      });
    });
  }

  // ---- Dashboard: upload file ----
  const uploadForm = $('#upload-form');
  if (uploadForm) {
    uploadForm.addEventListener('submit', async (event) => {
      event.preventDefault();
      const fileInput = $('#upload-file');
      if (!fileInput.files.length) { setStatus('Choose a JSON, CSV, HTML or vCard file to upload.', 'error'); return; }
      const submit = $('#upload-submit');
      submit.disabled = true;
      setStatus('Uploading and extracting…');
      try {
        const body = new FormData();
        body.append('file', fileInput.files[0]);
        const data = await api('/api/jobs/upload', { method: 'POST', body });
        setStatus(`Uploaded. Job #${data.jobId} created. Opening…`, 'ok');
        goToJob(data.jobId);
      } catch (err) {
        setStatus(err.message, 'error');
        submit.disabled = false;
      }
    });
  }

  // ---- Demo / source buttons ----
  $$('[data-run-demo]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const input = btn.getAttribute('data-run-demo');
      const signedIn = Boolean(document.querySelector('form[action="/logout"]'));
      if (!signedIn) {
        navigate(`/login?next=${encodeURIComponent(location.pathname)}`);
        return;
      }
      const demoInput = input;
      btn.disabled = true;
      const originalText = btn.textContent;
      btn.textContent = 'Running…';
      setStatus(`Running extraction for ${demoInput}…`);
      try {
        const data = await createJob(demoInput, `Demo: ${demoInput}`);
        navigate(`/jobs/${data.jobId}`);
      } catch (err) {
        if (err.status === 401) {
          navigate(`/login?next=${encodeURIComponent(location.pathname)}`);
          return;
        }
        setStatus(err.message, 'error');
        btn.disabled = false;
        btn.textContent = originalText;
      }
    });
  });

  // ---- Job page: poll status ----
  const jobPoll = $('[data-job-poll]');
  if (jobPoll) {
    const jobId = jobPoll.getAttribute('data-job-poll');
    const leadBox = $('[data-job-leads]');
    const leadsBoxId = leadBox ? leadBox.getAttribute('data-job-leads') : jobId;

    async function refreshJob() {
      try {
        const job = await api(`/api/jobs/${jobId}`);
        const badge = $('[data-job-status]');
        if (badge) {
          badge.textContent = job.status;
          badge.className = 'status-badge ' + (job.status === 'completed' ? 'ok' : job.status === 'failed' ? 'bad' : job.status === 'partial' ? 'warn' : 'live');
        }
        renderLeads(leadsBoxId);
        if (!['pending', 'running'].includes(job.status)) {
          window.location.reload();
        }
      } catch { /* keep polling */ }
    }

    async function renderLeads(id) {
      if (!leadBox) return;
      try {
        const data = await api(`/api/leads?job_id=${encodeURIComponent(id)}&limit=100`);
        if (!data.leads || !data.leads.length) return;
        leadBox.innerHTML = leadsTable(data.leads);
      } catch { /* ignore */ }
    }

    function leadsTable(leads) {
      const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
      const rows = leads.map((l) => `
        <tr>
          <td data-label="Name"><a href="${esc(withToken(`/leads/${l.id}`))}"><strong>${esc(l.name || '—')}</strong></a></td>
          <td data-label="Title">${esc(l.title || '—')}</td>
          <td data-label="Company">${esc(l.company || '—')}</td>
          <td data-label="Email">${l.email ? `<span class="mono">${esc(l.email)}</span>` : '—'}</td>
          <td data-label="Phone" class="mono">${esc(l.phone || '—')}</td>
          <td data-label="LinkedIn">${l.linkedin ? `<a href="${esc(l.linkedin)}" target="_blank" rel="noopener noreferrer">profile ↗</a>` : '—'}</td>
          <td data-label="Source"><span class="pill">${esc(l.platform || '')}</span></td>
        </tr>`).join('');
      return `<div class="table-wrap stackable" role="region" aria-label="Extracted leads — scroll horizontally for more columns" tabindex="0"><table class="data compact" data-stack="1">
        <thead><tr><th scope="col">Name</th><th scope="col">Title</th><th scope="col">Company</th><th scope="col">Email</th><th scope="col">Phone</th><th scope="col">LinkedIn</th><th scope="col">Source</th></tr></thead>
        <tbody>${rows}</tbody></table></div>`;
    }

    renderLeads(leadsBoxId);
    const interval = setInterval(refreshJob, 1500);
    window.addEventListener('beforeunload', () => clearInterval(interval));
  }

  // ---- Dashboard: jobs table ----
  const jobsTable = $('[data-jobs-table]');
  if (jobsTable) {
    const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    async function loadJobs() {
      try {
        const data = await api('/api/jobs');
        if (!data.jobs.length) {
          jobsTable.innerHTML = '<div class="empty-state"><span class="empty-title"><span class="empty-icon" aria-hidden="true">↗</span>No extraction jobs yet</span><p>Paste a link, JSON, HTML, CSV or vCard in the form above and press <strong>Extract leads</strong> to create your first job.</p></div>';
          return;
        }
        const rows = data.jobs.map((j) => {
          const cls = j.status === 'completed' ? 'ok' : j.status === 'failed' ? 'bad' : j.status === 'partial' ? 'warn' : 'live';
          return `<tr>
            <td data-label="Job"><a href="${esc(withToken(`/jobs/${j.id}`))}"><strong>#${j.id} ${esc(j.name)}</strong></a></td>
            <td data-label="Status"><span class="status-badge ${cls}">${esc(j.status)}</span></td>
            <td data-label="Done">${j.completed}/${j.total}</td>
            <td data-label="Failed">${j.failed}</td>
            <td data-label="Leads">${j.lead_count}</td>
            <td data-label="Created" class="mono small">${esc((j.created_at || '').slice(0, 19).replace('T', ' '))}</td>
            <td><a class="link" href="${esc(withToken(`/api/export?format=csv&job_id=${j.id}`))}">CSV</a> · <button class="chip-btn" data-delete-job="${j.id}">Delete</button></td>
          </tr>`;
        }).join('');
        jobsTable.innerHTML = `<div class="table-wrap stackable" role="region" aria-label="Extraction jobs — scroll horizontally for more columns" tabindex="0"><table class="data compact" data-stack="1">
          <thead><tr><th scope="col">Job</th><th scope="col">Status</th><th scope="col">Done</th><th scope="col">Failed</th><th scope="col">Leads</th><th scope="col">Created</th><th scope="col"><span class="sr-only">Actions</span></th></tr></thead>
          <tbody>${rows}</tbody></table></div>`;
        $$('[data-delete-job]', jobsTable).forEach((btn) => {
          btn.addEventListener('click', async () => {
            if (!(await window.LFConfirm({ title: 'Delete this job and its leads?', body: 'The extraction job and every lead it produced will be removed. This cannot be undone.', confirmLabel: 'Delete job' }))) return;
            await api(`/api/jobs/${btn.getAttribute('data-delete-job')}`, { method: 'DELETE' });
            loadJobs();
          });
        });
      } catch (err) {
        jobsTable.innerHTML = `<div class="alert error" role="alert"><strong>Could not load jobs:</strong> ${esc(err.message)} <button type="button" class="btn ghost small" data-retry-jobs>Retry</button></div>`;
        const retry = $('[data-retry-jobs]', jobsTable);
        if (retry) retry.addEventListener('click', () => { jobsTable.innerHTML = '<div class="skeleton row-line"></div>'; loadJobs(); });
      }
    }
    loadJobs();
    setInterval(loadJobs, 3000);
  }

  // ---- Leads page: bulk select + delete ----
  const selectAll = $('#select-all');
  if (selectAll) {
    selectAll.addEventListener('change', () => {
      $$('.row-check').forEach((cb) => { cb.checked = selectAll.checked; });
    });
  }
  $$('[data-delete-lead]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      if (!(await window.LFConfirm({ title: 'Delete this lead?', body: 'The lead and its evidence trail will be removed permanently.', confirmLabel: 'Delete lead' }))) return;
      btn.disabled = true;
      try {
        const id = btn.getAttribute('data-delete-lead');
        await api(`/api/leads/${id}`, { method: 'DELETE' });
        const after = btn.getAttribute('data-after-delete');
        if (after) navigate(after);
        else {
          const row = btn.closest('tr');
          if (row) row.remove();
        }
      } catch (err) {
        btn.disabled = false;
        setStatus(`Could not delete lead: ${err.message}`, 'error');
        btn.insertAdjacentHTML('afterend', ` <span class="error-cell" role="alert">${escAttr(err.message)}</span>`);
      }
    });
  });
  const deleteSelected = $('#delete-selected');
  if (deleteSelected) {
    deleteSelected.addEventListener('click', async () => {
      const ids = $$('.row-check:checked').map((cb) => cb.value);
      if (!ids.length) { setStatus('Select at least one lead first.', 'error'); return; }
      if (!(await window.LFConfirm({ title: `Delete ${ids.length} selected lead${ids.length === 1 ? '' : 's'}?`, body: 'Selected leads and their evidence will be removed permanently. This cannot be undone.', confirmLabel: `Delete ${ids.length} lead${ids.length === 1 ? '' : 's'}` }))) return;
      deleteSelected.disabled = true;
      try {
        await api('/api/leads/delete', { method: 'POST', body: JSON.stringify({ ids: ids.map(Number) }) });
        ids.forEach((id) => { const row = $(`[data-lead-row="${id}"]`); if (row) row.remove(); });
      } catch (err) {
        setStatus(`Could not delete the selected leads: ${err.message}`, 'error');
        deleteSelected.disabled = false;
      }
    });
  }
})();

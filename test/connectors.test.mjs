// Custom API connectors ("bring your own API") tests. No real network: the
// outbound fetch is injected everywhere, and the offline demo:// fixture mode
// is exercised end to end.

import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'leadforge-connectors-test-'));
process.env.DATABASE_PATH = path.join(tmpDir, 'connectors.db');
process.env.WORKER_POLL_MS = '25';
process.env.PORT = '0';
process.env.HOST = '127.0.0.1';

const { startServer, stopServer } = await import('../src/server.mjs');
const { closeDb } = await import('../src/lib/db.mjs');
const { listLeads } = await import('../src/lib/jobs.mjs');
const store = await import('../src/lib/connectors.mjs');

const fixture = (name) => fs.readFileSync(path.join(root, 'fixtures', name), 'utf8');
const jsonResponse = (body, status = 200) => ({
  status,
  headers: { get: (h) => (String(h).toLowerCase() === 'content-type' ? 'application/json' : null) },
  text: async () => (typeof body === 'string' ? body : JSON.stringify(body)),
});

let base;
let cookie = '';
let user;
let other;
let otherCookie = '';

async function req(method, urlPath, { body, form, headers = {}, raw = false, useCookie = cookie } = {}) {
  const init = { method, headers: { accept: 'application/json', ...headers } };
  if (useCookie) init.headers.cookie = useCookie;
  if (form) {
    init.body = new URLSearchParams(form).toString();
    init.headers['content-type'] = 'application/x-www-form-urlencoded';
  } else if (body !== undefined) {
    init.body = JSON.stringify(body);
    init.headers['content-type'] = 'application/json';
  }
  const res = await fetch(base + urlPath, { ...init, redirect: 'manual' });
  const text = await res.text();
  if (raw) return { res, text };
  let json = null;
  try { json = JSON.parse(text); } catch { /* non-json */ }
  return { res, json, text };
}

before(async () => {
  const started = await startServer({ port: 0, host: '127.0.0.1' });
  base = `http://127.0.0.1:${started.port}`;
  const reg = await req('POST', '/api/register', { body: { name: 'Connector Tester', email: 'conn-tester@example.com', password: 'conn-test-pass-1', confirm: 'conn-test-pass-1' } });
  assert.equal(reg.res.status, 201);
  user = reg.json.user;
  cookie = /lf_session=([^;]+)/.exec(reg.res.headers.get('set-cookie') || '')?.[0] || '';
  const reg2 = await req('POST', '/api/register', { body: { name: 'Other Tester', email: 'conn-other@example.com', password: 'conn-test-pass-2', confirm: 'conn-test-pass-2' } });
  other = reg2.json.user;
  otherCookie = /lf_session=([^;]+)/.exec(reg2.res.headers.get('set-cookie') || '')?.[0] || '';
});

after(async () => {
  await stopServer();
  closeDb();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

// ---------------------------------------------------------------------------
// Library: secrets, validation, request building
// ---------------------------------------------------------------------------

test('connectors: credentials are encrypted at rest, decryptable, and never part of the public shape', () => {
  const enc = store.encryptSecret('my-secret-api-key');
  assert.match(enc, /^v1:[a-f0-9]+:[a-f0-9]+:[a-f0-9]+$/, 'AES-GCM envelope');
  assert.ok(!enc.includes('my-secret-api-key'), 'ciphertext does not contain the plaintext');
  assert.equal(store.decryptSecret(enc), 'my-secret-api-key');
  assert.equal(store.decryptSecret('tampered'), '');
  assert.equal(store.redactSecrets('failed with key my-secret-api-key here', ['my-secret-api-key']), 'failed with key •••• here');

  const created = store.createConnector(user.id, {
    name: 'Secret check', base_url: 'https://api.example.com', path: '/v1/leads',
    auth_mode: 'bearer', api_key: 'super-secret-value',
  });
  assert.ok(created.connector.api_key_enc, 'stored encrypted');
  assert.ok(!created.connector.api_key_enc.includes('super-secret-value'));
  const pub = store.publicConnector(created.connector);
  assert.equal(pub.has_key, true);
  assert.ok(!JSON.stringify(pub).includes('super-secret-value'), 'public shape never includes the key');
  assert.ok(!('api_key_enc' in pub) && !('api_key' in pub));
  store.deleteConnector(user.id, created.connector.id);
});

test('connectors: validation rejects bad URLs, absolute paths and line breaks in headers', () => {
  const bad = store.normaliseConnectorInput({ name: '', base_url: 'ftp://x', path: 'https://evil.example/steal', auth_header: 'X-Bad\nEvil: 1' });
  assert.ok(bad.errors.length >= 3);
  assert.ok(bad.errors.some((e) => /name/i.test(e)));
  assert.ok(bad.errors.some((e) => /Base URL/i.test(e)));
  assert.ok(bad.errors.some((e) => /relative/i.test(e)));
  assert.ok(bad.errors.some((e) => /line breaks/i.test(e)));
  const header = store.normaliseConnectorInput({ name: 'H', base_url: 'https://api.example.com', headers: { 'x-a': 'bad\r\nvalue' } });
  assert.ok(header.errors.some((e) => /line breaks/i.test(e)));
  const good = store.normaliseConnectorInput({ name: 'Good', base_url: 'https://api.example.com/ignored/path', path: 'v1/leads' });
  assert.equal(good.errors.length, 0);
  assert.equal(good.value.base_url, 'https://api.example.com', 'base URL is reduced to scheme + host');
});

test('connectors: buildRequest places the credential where the auth mode says and fills pagination tokens', () => {
  const baseConnector = {
    base_url: 'https://api.example.com', method: 'POST', path: '/v1/search', auth_header: 'x-api-key',
    headers: { 'x-version': '2' }, query: { page: '{page}', q: 'rice' }, body: { page: '{page}', per_page: '{per_page}' },
    pagination: { type: 'page', param: 'page', start: 1, size_param: 'per_page', size: 50 },
  };
  const hdr = store.buildRequest({ ...baseConnector, auth_mode: 'header' }, 'K1', 3);
  assert.equal(hdr.headers['x-api-key'], 'K1');
  assert.ok(hdr.url.includes('page=3') && hdr.url.includes('per_page=50'));
  assert.ok(!hdr.url.includes('K1'), 'key stays out of the URL for header auth');
  assert.deepEqual(JSON.parse(hdr.body), { page: '3', per_page: '50' });

  const query = store.buildRequest({ ...baseConnector, auth_mode: 'query', auth_header: 'api_key', method: 'GET' }, 'K2', 2);
  assert.ok(query.url.includes('api_key=K2'));
  assert.equal(query.body, null);

  const bearer = store.buildRequest({ ...baseConnector, auth_mode: 'bearer', auth_header: 'Authorization', method: 'GET' }, 'K3', 1);
  assert.equal(bearer.headers.Authorization, 'Bearer K3');

  const cursor = store.buildRequest({ ...baseConnector, auth_mode: 'none', method: 'GET', pagination: { type: 'cursor', param: 'cursor', size_param: '', size: 25 } }, '', 1, 'abc123');
  assert.ok(cursor.url.includes('cursor=abc123'));
  assert.equal(cursor.headers['x-api-key'], undefined);
});

test('connectors: getByPath handles dotted paths and array indexes', () => {
  const doc = { data: { emails: [{ value: 'a@b.co' }] }, results: [{ people: [{ id: 7 }] }] };
  assert.equal(store.getByPath(doc, 'data.emails'), doc.data.emails);
  assert.equal(store.getByPath(doc, 'results[0].people[0].id'), 7);
  assert.equal(store.getByPath(doc, 'nope.missing'), undefined);
});

// ---------------------------------------------------------------------------
// Library: running a connector with injected HTTP
// ---------------------------------------------------------------------------

test('connectors: runConnector applies the field map, extracts leads and keeps the key out of the source URL', async () => {
  const connector = {
    id: 1, name: 'Apollo run', slug: 'apollo-run', base_url: 'https://api.apollo.io', method: 'POST',
    path: '/v1/mixed_people/search', auth_mode: 'query', auth_header: 'api_key', api_key_enc: store.encryptSecret('top-secret-apollo-key'),
    headers_json: '{}', query_json: JSON.stringify({ page: '{page}' }), body_json: '{}',
    pagination_json: JSON.stringify({ type: 'page', param: 'page', start: 1, size_param: 'per_page', size: 25, max_pages: 2 }),
    records_path: 'people', field_map_json: JSON.stringify({ phone: 'phone_numbers.sanitized_number', company_domain: 'organization.domain' }),
    platform_label: 'Apollo',
  };
  const view = { ...connector, headers: {}, query: { page: '{page}' }, body: {}, pagination: JSON.parse(connector.pagination_json), field_map: JSON.parse(connector.field_map_json) };
  let callUrl = '';
  let callInit = null;
  const fetchImpl = async (url, init) => { callUrl = url; callInit = init; return jsonResponse(fixture('apollo-contacts.json')); };
  const out = await store.runConnector(view, { fetchImpl });
  assert.equal(out.pages, 1);
  assert.ok(callUrl.includes('api_key=top-secret-apollo-key'), 'query auth put the key on the request');
  assert.equal(callInit.method, 'POST');
  const out2 = await store.runConnector(view, { fetchImpl: async (url, init) => { callUrl = url; callInit = init; return jsonResponse(fixture('apollo-contacts.json')); } });
  assert.ok(!out2.leads[0].source_url.includes('top-secret-apollo-key'), 'key is not persisted in source_url');
  assert.ok(out.leads.length === 5, `expected 5 leads, got ${out.leads.length}`);
  const priya = out.leads.find((l) => l.email === 'priya.sharma@northstarrobotics.com');
  assert.ok(priya, 'Apollo person extracted');
  assert.equal(priya.platform, 'connector:apollo-run');
  assert.ok(priya.phone, 'field-mapped phone parsed');
  assert.equal(priya.data.evidence.find((e) => e.field === 'email')?.method.startsWith('json'), true, 'evidence trail kept');
});

test('connectors: Hunter preset shape (data.emails via records_path) works with query auth', async () => {
  const connector = store.createConnector(user.id, {
    name: 'Hunter test', base_url: 'https://api.hunter.io', method: 'GET', path: '/v2/domain-search',
    auth_mode: 'query', auth_header: 'api_key', api_key: 'hunter-key-xyz',
    query: { domain: 'cloudpeakmedia.com', limit: '25' },
    pagination: { type: 'none' }, records_path: 'data.emails',
  });
  assert.ok(connector.connector);
  let calledUrl = '';
  const out = await store.executeConnectorRun(user.id, connector.connector.id, {
    fetchImpl: async (url) => { calledUrl = url; return jsonResponse(fixture('hunter-domain-search.json')); },
  });
  assert.ok(calledUrl.startsWith('https://api.hunter.io/v2/domain-search?'), 'hits the configured endpoint');
  assert.ok(calledUrl.includes('api_key=hunter-key-xyz'));
  assert.equal(out.status, 'completed');
  assert.ok(out.recordsSeen >= 3, `records seen ${out.recordsSeen}`);
  assert.ok(out.imported >= 2, `leads imported ${out.imported}`);
  const leads = listLeads(user.id, { platform: `connector:${connector.connector.slug}`, limit: 50 });
  assert.ok(leads.some((l) => l.email === 'claire.dubois@cloudpeakmedia.com'));
});

test('connectors: pagination walks pages until a short page, dedupes repeats and stops at max_pages', async () => {
  const created = store.createConnector(user.id, {
    name: 'Paged feed', base_url: 'https://api.paged.example', path: '/leads',
    auth_mode: 'bearer', api_key: 'paged-key',
    pagination: { type: 'page', param: 'page', start: 1, size_param: 'per_page', size: 2, max_pages: 5 },
  });
  const page = (n) => jsonResponse({ data: [
    { name: `Person ${n}A`, email: `person${n}a@paged.example`, company: 'Paged Co' },
    { name: `Person ${n}B`, email: `person${n}b@paged.example`, company: 'Paged Co' },
  ] });
  let calls = 0;
  const out = await store.executeConnectorRun(user.id, created.connector.id, {
    fetchImpl: async () => { calls++; return page(calls); },
  });
  assert.equal(calls, 5, 'full pages keep going until max_pages (5)');
  assert.equal(out.pages, 5);
  // A short page (fewer than the page size) means the API has no more rows.
  const shortFeed = store.createConnector(user.id, {
    name: 'Short feed', base_url: 'https://api.short.example', path: '/leads',
    auth_mode: 'bearer', api_key: 'short-key',
    pagination: { type: 'page', param: 'page', start: 1, size_param: 'per_page', size: 2, max_pages: 9 },
  });
  let shortCalls = 0;
  const shortOut = await store.executeConnectorRun(user.id, shortFeed.connector.id, {
    fetchImpl: async () => {
      shortCalls++;
      const count = shortCalls < 3 ? 2 : 1;
      const data = Array.from({ length: count }, (_, i) => ({ name: `S ${shortCalls}-${i}`, email: `s${shortCalls}-${i}@short.example`, company: 'Short Co' }));
      return jsonResponse({ data });
    },
  });
  assert.equal(shortCalls, 3, 'stops on the first short page (1 < size 2)');
  assert.equal(shortOut.pages, 3);
  // Cursor pagination with a repeated token must stop (no infinite loop).
  const cur = store.createConnector(user.id, {
    name: 'Cursor feed', base_url: 'https://api.cursor.example', path: '/leads', auth_mode: 'none',
    pagination: { type: 'cursor', param: 'cursor', cursor_path: 'meta.next', max_pages: 10 },
  });
  let cursorCalls = 0;
  const curOut = await store.executeConnectorRun(user.id, cur.connector.id, {
    fetchImpl: async () => { cursorCalls++; return jsonResponse({ data: [{ name: `C ${cursorCalls}`, email: `c${cursorCalls}@cursor.example`, company: 'Cur Co' }], meta: { next: 'same-token' } }); },
  });
  assert.equal(cursorCalls, 2, 'first page + one follow-up, then the repeated cursor stops the loop');
  assert.equal(curOut.status, 'completed');
});

test('connectors: an auth error is reported clearly and never echoes the credential', async () => {
  const created = store.createConnector(user.id, {
    name: 'Bad auth', base_url: 'https://api.bad.example', path: '/leads', auth_mode: 'query', auth_header: 'api_key', api_key: 'leak-me-not-12345',
  });
  const out = await store.executeConnectorRun(user.id, created.connector.id, {
    fetchImpl: async () => jsonResponse({ error: 'unauthorized' }, 401),
  });
  assert.equal(out.status, 'failed');
  assert.match(out.error, /HTTP 401/);
  assert.match(out.error, /API key/i);
  assert.ok(!out.error.includes('leak-me-not-12345'));
  assert.ok(!JSON.stringify(out.run).includes('leak-me-not-12345'));
});

test('connectors: CSV and HTML endpoints are parsed by the same extractor', async () => {
  const csv = store.createConnector(user.id, { name: 'CSV feed', base_url: 'https://data.example', path: '/leads.csv', auth_mode: 'none', pagination: { type: 'none' } });
  const csvOut = await store.executeConnectorRun(user.id, csv.connector.id, {
    fetchImpl: async () => ({ status: 200, headers: { get: () => 'text/csv' }, text: async () => fixture('lead-magnet.csv') }),
  });
  assert.equal(csvOut.status, 'completed');
  assert.ok(csvOut.recordsSeen >= 3, 'CSV rows seen');
  assert.ok(csvOut.imported >= 1, 'CSV leads imported');

  const html = store.createConnector(user.id, { name: 'HTML feed', base_url: 'https://data.example', path: '/team', auth_mode: 'none', pagination: { type: 'none' } });
  const htmlOut = await store.executeConnectorRun(user.id, html.connector.id, {
    fetchImpl: async () => ({ status: 200, headers: { get: () => 'text/html' }, text: async () => fixture('company-team.html') }),
  });
  assert.equal(htmlOut.status, 'completed');
  assert.ok(htmlOut.recordsSeen >= 1);
});

test('connectors: a second run skips already-imported leads as duplicates', async () => {
  const created = store.createConnector(user.id, {
    name: 'Dedupe feed', base_url: 'https://api.dedupe.example', path: '/leads', auth_mode: 'none', pagination: { type: 'none' },
  });
  const body = jsonResponse({ data: [{ name: 'Dana Dup', email: 'dana.dup@dedupe.example', company: 'Dup Co' }] });
  const first = await store.executeConnectorRun(user.id, created.connector.id, { fetchImpl: async () => body });
  assert.equal(first.imported, 1);
  const second = await store.executeConnectorRun(user.id, created.connector.id, { fetchImpl: async () => body });
  assert.equal(second.imported, 0);
  assert.equal(second.duplicates, 1);
});

test('connectors: the demo:// base URL runs the whole flow offline from a bundled fixture', async () => {
  const created = store.createConnector(user.id, {
    name: 'Offline demo', base_url: 'demo://apollo-contacts', path: '/people', auth_mode: 'bearer', api_key: '',
    pagination: { type: 'page', max_pages: 3 }, records_path: 'people',
  });
  assert.ok(created.connector, created.error);
  const out = await store.executeConnectorRun(user.id, created.connector.id, {}
  );
  assert.equal(out.status, 'completed');
  assert.equal(out.pages, 1, 'one fixture page');
  assert.ok(out.imported >= 1, 'fixture leads imported through the connector flow');
  assert.ok(out.sample.length > 0, 'run detail carries a preview sample');
});

// ---------------------------------------------------------------------------
// HTTP: pages, forms, API, isolation, secrets
// ---------------------------------------------------------------------------

test('connectors HTTP: pages render with the fourth nav category and the section tabs', async () => {
  for (const [p, heading] of [
    ['/connectors', 'API connectors'],
    ['/connectors/new', 'Add a connector'],
    ['/connectors/guide', 'How API connectors work'],
    ['/connectors/runs', 'Connector run history'],
  ]) {
    const { res, text } = await req('GET', p, { raw: true, headers: { accept: 'text/html' } });
    assert.equal(res.status, 200, `${p} renders`);
    assert.match(text, new RegExp(heading.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')), `${p} shows its heading`);
    assert.match(text, /class="trade-tabs"/, `${p} has the section tabs`);
    assert.match(text, /aria-current="page"/, `${p} marks the current page`);
  }
  const dash = await req('GET', '/dashboard', { raw: true, headers: { accept: 'text/html' } });
  assert.match(dash.text, /href="\/connectors"[^>]*>API connectors<\/a>/, 'API connectors is a top-level category');
  assert.match(dash.text, /<span class="navgroup-label">API connectors<\/span>/, 'the drawer lists the new category');
  assert.match(dash.text, /href="\/connectors\/guide"[\s\S]{0,400}?How it works<\/span>/, 'drawer lists the guide page');
});

test('connectors HTTP: create → detail → run → leads → export, with the key never rendered', async () => {
  const form = {
    name: 'HTTP Lusha demo', base_url: 'demo://lusha-contacts', method: 'GET', path: '/contacts',
    auth_mode: 'bearer', auth_header: 'Authorization', api_key: 'never-render-this-key-987',
    headers: '', query: '', body: '', records_path: 'results',
    field_map: 'phone: phoneNumbers.sanitized_number', pagination_type: 'page', pagination_param: 'page',
    pagination_start: '1', pagination_size_param: 'per_page', pagination_size: '25', pagination_cursor_path: '',
    max_pages: '3', platform_label: 'Lusha Demo', allowed_hosts: '', is_active: '1',
  };
  const created = await req('POST', '/connectors', { form, raw: true, headers: { accept: 'text/html' } });
  assert.equal(created.res.status, 303);
  const location = created.res.headers.get('location');
  assert.match(location, /^\/connectors\/\d+$/);
  const id = location.split('/').pop();

  const detail = await req('GET', location, { raw: true, headers: { accept: 'text/html' } });
  assert.equal(detail.res.status, 200);
  assert.ok(!detail.text.includes('never-render-this-key-987'), 'key is not rendered on the detail page');
  assert.match(detail.text, /stored, encrypted — never shown/);
  assert.match(detail.text, /demo:\/\/lusha-contacts/);

  const run = await req('POST', `/connectors/${id}/run`, { form: {}, raw: true, headers: { accept: 'text/html' } });
  assert.equal(run.res.status, 200);
  assert.match(run.text, /Run #\d+ — completed/);
  assert.match(run.text, /lead\(s\) imported/);
  assert.ok(!run.text.includes('never-render-this-key-987'), 'key is not rendered in the run banner');

  const leads = await req('GET', '/leads?platform=connector:http-lusha-demo', { raw: true, headers: { accept: 'text/html' } });
  assert.match(leads.text, /t\.berger@kestrelanalytics\.com/, 'connector leads appear on the Leads page');
  assert.match(leads.text, /Your API connectors/, 'the Leads source filter lists connector sources');
  const filtered = listLeads(user.id, { platform: 'connector:http-lusha-demo', limit: 50 });
  assert.ok(filtered.length >= 2, `connector leads stored (${filtered.length})`);
  assert.ok(filtered.every((l) => l.job_id === null), 'connector leads are not tied to a job');

  const exp = await req('GET', '/api/export?format=csv&platform=connector:http-lusha-demo', { raw: true });
  assert.equal(exp.res.status, 200);
  assert.match(exp.text, /t\.berger@kestrelanalytics\.com/);
  assert.ok(!exp.text.includes('never-render-this-key-987'), 'key never leaks into exports');

  const edit = await req('GET', `/connectors/${id}/edit`, { raw: true, headers: { accept: 'text/html' } });
  assert.equal(edit.res.status, 200);
  assert.ok(!edit.text.includes('never-render-this-key-987'), 'key is not rendered on the edit form');
  assert.match(edit.text, /placeholder="•••••••• \(stored — leave blank to keep\)"/);
  assert.match(edit.text, /name="clear_key"/);

  // A blank key on update keeps the stored credential.
  const updated = await req('POST', `/connectors/${id}`, {
    form: { ...form, name: 'HTTP Lusha demo v2', api_key: '' }, raw: true, headers: { accept: 'text/html' },
  });
  assert.equal(updated.res.status, 303);
  const api = await req('GET', `/api/connectors/${id}`);
  assert.equal(api.json.connector.name, 'HTTP Lusha demo v2');
  assert.equal(api.json.connector.has_key, true, 'stored key kept when the field is blank');
});

test('connectors API: CRUD, run, test preview, run history and the unlimited plan shape', async () => {
  const list = await req('GET', '/api/connectors');
  assert.equal(list.res.status, 200);
  assert.equal(list.json.plan.paymentRequired, false);
  assert.equal(list.json.plan.limits.connectorRuns, null);
  assert.equal(list.json.plan.limits.storedLeads, null);
  assert.ok(list.json.presets.some((p) => p.id === 'aplify'), 'Aplify preset is offered');

  const made = await req('POST', '/api/connectors', { body: {
    name: 'API Snov', base_url: 'demo://snov-domain-emails', method: 'GET', path: '/people',
    auth_mode: 'bearer', api_key: 'api-secret-key-555', records_path: 'data.emails', pagination: { type: 'page', max_pages: 2 },
    field_map: { email: 'email' },
  } });
  assert.equal(made.res.status, 201);
  const id = made.json.connector.id;
  assert.ok(!JSON.stringify(made.json).includes('api-secret-key-555'), 'create response does not echo the key');
  assert.equal(made.json.connector.has_key, true);

  const testRun = await req('POST', `/api/connectors/${id}/test`, { body: {} });
  assert.equal(testRun.res.status, 200);
  assert.equal(testRun.json.ok, true);
  assert.ok(testRun.json.would_import >= 1, 'test preview counts leads that would import');
  assert.ok(testRun.json.preview.length >= 1);
  const before = listLeads(user.id, { platform: 'connector:api-snov', limit: 10 }).length;
  assert.equal(before, 0, 'the test preview stores nothing');

  const run = await req('POST', `/api/connectors/${id}/run`, { body: {} });
  assert.equal(run.res.status, 200);
  assert.equal(run.json.status, 'completed');
  assert.ok(run.json.imported >= 1);
  assert.ok(!JSON.stringify(run.json).includes('api-secret-key-555'));
  const imported = listLeads(user.id, { platform: 'connector:api-snov', limit: 10 }).length;
  assert.equal(imported, run.json.imported);

  const runs = await req('GET', `/api/connectors/${id}/runs`);
  assert.equal(runs.res.status, 200);
  assert.ok(runs.json.count >= 1);
  assert.equal(runs.json.runs[0].status, 'completed');

  const allRuns = await req('GET', '/api/connectors/runs');
  assert.ok(allRuns.json.runs.some((r) => r.connector_id === id));

  const patched = await req('PUT', `/api/connectors/${id}`, { body: { name: 'API Apollo renamed', is_active: 1 } });
  assert.equal(patched.res.status, 200);
  assert.equal(patched.json.connector.name, 'API Apollo renamed');
  assert.equal(patched.json.connector.has_key, true, 'update without api_key keeps the stored key');

  const del = await req('DELETE', `/api/connectors/${id}`);
  assert.equal(del.res.status, 200);
  const gone = await req('GET', `/api/connectors/${id}`);
  assert.equal(gone.res.status, 404);
});

test('connectors: validation errors re-render the form with messages and no credentials', async () => {
  const bad = await req('POST', '/api/connectors', { body: { name: '', base_url: 'not-a-url' } });
  assert.equal(bad.res.status, 400);
  assert.ok(Array.isArray(bad.json.errors) && bad.json.errors.length >= 2);

  const formPage = await req('POST', '/connectors', {
    form: { name: '', base_url: 'ftp://bad', method: 'GET', path: `/x`, auth_mode: 'bearer', api_key: 'should-not-echo-321', is_active: '1' },
    raw: true, headers: { accept: 'text/html' },
  });
  assert.equal(formPage.res.status, 400);
  assert.match(formPage.text, /Could not save the connector/);
  assert.ok(!formPage.text.includes('should-not-echo-321'), 'a rejected key is not echoed back into the form');
});

test('connectors: presets fill the add form and every preset is valid on its own', () => {
  for (const preset of store.CONNECTOR_PRESETS) {
    if (preset.id === 'custom') continue;
    const input = {
      name: preset.name, base_url: preset.base_url, method: preset.method, path: preset.path,
      auth_mode: preset.auth_mode, auth_header: preset.auth_header, query: preset.query,
      body: preset.body || {}, records_path: preset.records_path, field_map: preset.field_map,
      pagination: preset.pagination, platform_label: preset.platform_label,
    };
    const res = store.normaliseConnectorInput(input);
    assert.equal(res.errors.length, 0, `${preset.id} preset is valid: ${res.errors.join('; ')}`);
    assert.equal(store.normaliseConnectorInput({ ...input, auth_mode: undefined, auth_header: undefined, api_key: 'k' }).errors.length, 0);
  }
  assert.ok(store.CONNECTOR_PRESETS.some((p) => p.id === 'aplify'), 'Aplify is a named preset');
});

test('connectors: one user can never see, run or delete another user’s connector', async () => {
  const mine = await req('POST', '/api/connectors', { body: { name: 'Private feed', base_url: 'demo://hunter-domain-search', path: '/x', auth_mode: 'none', pagination: { type: 'none' } } });
  assert.equal(mine.res.status, 201);
  const id = mine.json.connector.id;

  const peek = await req('GET', `/api/connectors/${id}`, { useCookie: otherCookie });
  assert.equal(peek.res.status, 404);
  const runOther = await req('POST', `/api/connectors/${id}/run`, { body: {}, useCookie: otherCookie });
  assert.equal(runOther.res.status, 404);
  const pageOther = await req('GET', `/connectors/${id}`, { raw: true, headers: { accept: 'text/html' }, useCookie: otherCookie });
  assert.equal(pageOther.res.status, 404);
  const delOther = await req('DELETE', `/api/connectors/${id}`, { useCookie: otherCookie });
  assert.equal(delOther.res.status, 404);
  const listOther = await req('GET', '/api/connectors', { useCookie: otherCookie });
  assert.ok(!listOther.json.connectors.some((c) => c.id === id));
  const runsOther = await req('GET', `/api/connectors/${id}/runs`, { useCookie: otherCookie });
  assert.equal(runsOther.res.status, 404);

  const anon = await req('GET', `/api/connectors`, { useCookie: '' });
  assert.equal(anon.res.status, 401);
  void other;
});

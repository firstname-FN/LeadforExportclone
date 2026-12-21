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
  assert.match(enc, /^v2:[a-f0-9]{32}:[a-f0-9]{24}:[a-f0-9]{32}:[a-f0-9]+$/, 'AES-GCM envelope with per-secret salt');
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
    ['/connectors', 'Connections'],
    ['/connectors/new', 'Add a connection'],
    ['/connectors/guide', 'Step-by-step guide'],
    ['/connectors/runs', 'What happened each time'],
  ]) {
    const { res, text } = await req('GET', p, { raw: true, headers: { accept: 'text/html' } });
    assert.equal(res.status, 200, `${p} renders`);
    assert.match(text, new RegExp(heading.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')), `${p} shows its heading`);
    assert.match(text, /aria-current="page"/, `${p} marks the current page`);
  }
  const dash = await req('GET', '/dashboard', { raw: true, headers: { accept: 'text/html' } });
  assert.match(dash.text, /href="\/connectors"[^>]*>Connections<\/a>/, 'Connections is a top-level category');
  assert.match(dash.text, /<span class="navgroup-label">Connections<\/span>/, 'the drawer lists the new category');
  assert.match(dash.text, /href="\/connectors\/guide"[\s\S]{0,400}?Step-by-step guide<\/span>/, 'drawer lists the guide page');
});

test('connectors: the default add screen is plain language, with technical fields tucked behind Advanced options', async () => {
  const { res, text } = await req('GET', '/connectors/new', { raw: true, headers: { accept: 'text/html' } });
  assert.equal(res.status, 200);
  assert.match(text, /class="trade-tabs"/, 'has the section tabs');
  assert.match(text, /class="choice-card/, 'providers are shown as choice cards');
  assert.ok((text.match(/class="choice-tagline"/g) || []).length >= 4, 'each provider card carries a one-line tagline');
  assert.match(text, /name="provider" value="apollo"/, 'Apollo is a choice');
  assert.match(text, /name="provider" value="hunter"/, 'Hunter is a choice');
  assert.match(text, /name="api_key" type="password"/, 'the key field is masked while typing');
  assert.match(text, /data-show-key="c-key"/, 'the key can be revealed while typing');
  assert.match(text, /name="go" value="run"/, 'one button connects and brings in the first leads');
  assert.match(text, /Connect and get leads/, 'the primary button is in everyday words');
  // Nothing technical is visible before "Advanced options" is opened.
  const beforeAdvanced = text.slice(0, text.indexOf('connector-advanced'));
  for (const jargon of ['base_url', 'auth_mode', 'records_path', 'field_map', 'pagination', 'Authorization header']) {
    assert.ok(!beforeAdvanced.includes(jargon), `no technical field "${jargon}" on the default screen`);
  }
  assert.match(text, /<details class="disclosure connector-advanced" id="connect-advanced">/, 'technical fields live in a closed disclosure');
});

test('connectors: sample connections run offline with no key so anyone can try it first', async () => {
  const page = await req('GET', '/connectors/new?sample=demo%3A%2F%2Fapollo-contacts', { raw: true, headers: { accept: 'text/html' } });
  assert.equal(page.res.status, 200);
  assert.match(page.text, /Sample mode is on/);
  assert.match(page.text, /value="demo:\/\/apollo-contacts"/);
  const sample = await req('GET', '/connectors', { raw: true, headers: { accept: 'text/html' } });
  assert.match(sample.text, /Try it with sample data/, 'the list offers a built-in sample');
  const noKey = await req('GET', '/connectors/new?sample=demo%3A%2F%2Fsnov-domain-emails', { raw: true, headers: { accept: 'text/html' } });
  assert.ok(!noKey.text.includes('name="api_key"'), 'sample mode asks for no key');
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
  assert.match(detail.text, /saved, locked/, 'the key is described as saved and locked, never shown');
  assert.match(detail.text, /demo:\/\/lusha-contacts/);

  const run = await req('POST', `/connectors/${id}/run`, { form: {}, raw: true, headers: { accept: 'text/html' } });
  assert.equal(run.res.status, 200);
  assert.match(run.text, /new lead/, 'the run result is summarised in plain words');
  assert.match(run.text, /Worked/);
  assert.ok(!run.text.includes('never-render-this-key-987'), 'key is not rendered in the run banner');

  const leads = await req('GET', '/leads?platform=connector:http-lusha-demo', { raw: true, headers: { accept: 'text/html' } });
  assert.match(leads.text, /t\.berger@kestrelanalytics\.com/, 'connector leads appear on the Leads page');
  assert.match(leads.text, /From your connections/, 'the Leads source filter lists connector sources');
  const filtered = listLeads(user.id, { platform: 'connector:http-lusha-demo', limit: 50 });
  assert.ok(filtered.length >= 2, `connector leads stored (${filtered.length})`);
  assert.ok(filtered.every((l) => l.job_id === null), 'connector leads are not tied to a job');

  const exp = await req('GET', '/api/export?format=csv&platform=connector:http-lusha-demo', { raw: true });
  assert.equal(exp.res.status, 200);
  assert.match(exp.text, /t\.berger@kestrelanalytics\.com/);
  assert.ok(!exp.text.includes('never-render-this-key-987'), 'key never leaks into exports');

  const edit = await req('GET', `/connectors/${id}/edit?advanced=1`, { raw: true, headers: { accept: 'text/html' } });
  assert.equal(edit.res.status, 200);
  assert.ok(!edit.text.includes('never-render-this-key-987'), 'key is not rendered on the edit form');
  assert.match(edit.text, /placeholder="•••••••• \(saved — leave blank to keep\)"/);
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
  assert.match(formPage.text, /Please check this/);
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

// ---------------------------------------------------------------------------
// Plug-and-play flows + secret safety
// ---------------------------------------------------------------------------

test('connectors: each provider preset turns into a valid connection from just a key', () => {
  for (const p of store.presetSummary()) {
    if (p.id === 'custom') continue;
    const built = store.inputFromPreset(p.id, { api_key: 'test-key-abc123', value: 'acme.example' });
    assert.ok(built.input, `${p.id} builds from a key alone`);
    const res = store.normaliseConnectorInput(built.input);
    assert.equal(res.errors.length, 0, `${p.id} simple input is valid: ${res.errors.join('; ')}`);
    assert.ok(res.value.api_key_enc && res.value.api_key_enc.startsWith('v2:'), `${p.id} key is encrypted`);
  }
  const missing = store.inputFromPreset('nope', { api_key: 'k' });
  assert.match(missing.error, /Pick who provides your leads/, 'an unknown provider is a plain-language error');
  assert.ok(store.presetSummary().every((p) => p.tagline && p.name), 'every provider card has a name and one-line tagline');
});

test('connectors: the one-button sample flow creates the connection and brings in leads offline', async () => {
  const posted = await req('POST', '/connectors', {
    form: { sample_base: 'demo://apollo-contacts', provider: 'custom', advanced: '1', go: 'run', is_active: '1', path: '/people', auth_mode: 'none', method: 'GET', records_path: 'people', pagination_type: 'none', name: 'Sample trial' },
    raw: true, headers: { accept: 'text/html' },
  });
  assert.equal(posted.res.status, 200, 'connect-and-run answers with the result page');
  assert.match(posted.text, /Worked/);
  assert.match(posted.text, /new lead/);
  assert.match(posted.text, /Sample trial/);
});

test('connectors: the encryption key is per-install, random, and never derived from the app secret', async () => {
  const { getDb } = await import('../src/lib/db.mjs');
  const row = getDb().prepare("SELECT value FROM app_secrets WHERE name = 'connector_enc_key'").get();
  assert.ok(row && /^[a-f0-9]{64}$/.test(row.value), 'a 256-bit master key is stored once in app_secrets');
  const { createHash } = await import('node:crypto');
  const legacy = createHash('sha256').update('leadforge-dev-secret-change-me').digest('hex');
  assert.notEqual(row.value, legacy, 'the master key is not the app-secret hash');

  const a = store.encryptSecret('same-plaintext-key');
  const b = store.encryptSecret('same-plaintext-key');
  assert.notEqual(a, b, 'a per-secret salt makes every ciphertext unique');
  assert.equal(store.decryptSecret(a), 'same-plaintext-key');
  assert.equal(store.decryptSecret(b), 'same-plaintext-key');
  assert.match(a, /^v2:[a-f0-9]{32}:/, 'per-secret 16-byte salt is part of the envelope');
});

test('connectors: the plaintext key never lands in the database file', async () => {
  const made = await req('POST', '/api/connectors', { body: {
    name: 'Disk check', base_url: 'https://api.example.com', path: '/v1/leads', auth_mode: 'bearer',
    api_key: 'PLAINTEXT-DISK-CHECK-777',
  } });
  assert.equal(made.res.status, 201);
  const dbPath = process.env.DATABASE_PATH;
  for (const suffix of ['', '-wal']) {
    const file = dbPath + suffix;
    if (!fs.existsSync(file)) continue;
    const bytes = fs.readFileSync(file);
    assert.ok(!bytes.includes(Buffer.from('PLAINTEXT-DISK-CHECK-777')), `no plaintext key in ${file}`);
  }
  const { getDb } = await import('../src/lib/db.mjs');
  const stored = getDb().prepare('SELECT api_key_enc FROM connectors WHERE id = ?').get(made.json.connector.id);
  assert.ok(stored.api_key_enc.startsWith('v2:'), 'only ciphertext in the row');
  await req('DELETE', `/api/connectors/${made.json.connector.id}`);
});

test('connectors: secret headers and search parameters are masked in every public shape and round-trip on save', async () => {
  assert.equal(store.maskSecretValue('Bearer abcdef123456'), 'Bearer ••••');
  assert.equal(store.maskSecretValue('plain-value'), 'plain-value');
  assert.deepEqual(store.maskSecretMap({ Authorization: 'Bearer zzzz9999', 'x-api-key': 'raw', 'x-version': '2' }),
    { Authorization: '••••', 'x-api-key': '••••', 'x-version': '2' });

  const made = await req('POST', '/api/connectors', { body: {
    name: 'Header secret', base_url: 'demo://hunter-domain-search', path: '/x', auth_mode: 'none',
    headers: { 'x-api-key': 'header-secret-42', 'x-version': '2' }, query: { api_key: 'query-secret-43' },
    pagination: { type: 'none' },
  } });
  assert.equal(made.res.status, 201);
  const id = made.json.connector.id;
  assert.ok(!JSON.stringify(made.json).includes('header-secret-42'), 'create response masks secret headers');
  assert.ok(!JSON.stringify(made.json).includes('query-secret-43'), 'create response masks secret query values');
  assert.equal(made.json.connector.headers['x-api-key'], '••••');
  assert.equal(made.json.connector.headers['x-version'], '2');

  const page = await req('GET', `/connectors/${id}`, { raw: true, headers: { accept: 'text/html' } });
  assert.ok(!page.text.includes('header-secret-42'), 'the page never shows the secret header');

  // Saving the edit form with the masked placeholder keeps the stored value.
  const edit = await req('PUT', `/api/connectors/${id}`, { body: {
    headers: { 'x-api-key': '••••', 'x-version': '3' }, query: { api_key: '••••' },
  } });
  assert.equal(edit.res.status, 200);
  const { getDb } = await import('../src/lib/db.mjs');
  const row = getDb().prepare('SELECT headers_json, query_json FROM connectors WHERE id = ?').get(id);
  assert.equal(JSON.parse(row.headers_json)['x-api-key'], 'header-secret-42', 'masked placeholder keeps the real header');
  assert.equal(JSON.parse(row.headers_json)['x-version'], '3', 'non-secret header updates normally');
  assert.equal(JSON.parse(row.query_json).api_key, 'query-secret-43', 'masked query value keeps the real value');

  const api = await req('GET', `/api/connectors/${id}`);
  assert.ok(!JSON.stringify(api.json).includes('header-secret-42'), 'API never returns the secret header');
  await req('DELETE', `/api/connectors/${id}`);
});

test('connectors: responses are never cached, crawlers are turned away, and cross-site form posts are blocked', async () => {
  for (const p of ['/connectors', '/connectors/new', '/connectors/guide', '/api/connectors']) {
    const { res } = await req('GET', p, { raw: true, headers: { accept: 'text/html' } });
    assert.match(res.headers.get('cache-control') || '', /no-store/, `${p} is not cacheable`);
    assert.match(res.headers.get('x-robots-tag') || '', /noindex/, `${p} asks crawlers not to index it`);
  }
  const robots = await req('GET', '/robots.txt', { raw: true });
  assert.equal(robots.res.status, 200);
  assert.match(robots.text, /Disallow: \//, 'robots.txt turns every crawler away from the private app');
  const csrf = await fetch(`${base}/connectors`, {
    method: 'POST', redirect: 'manual',
    headers: { cookie, 'content-type': 'application/x-www-form-urlencoded', 'sec-fetch-site': 'cross-site' },
    body: 'provider=apollo&api_key=evil',
  });
  assert.equal(csrf.status, 403, 'cross-site form post is refused');
  const csrfApi = await fetch(`${base}/api/connectors`, {
    method: 'POST', headers: { cookie, 'content-type': 'application/json', origin: 'https://evil.example' },
    body: JSON.stringify({ name: 'forged', base_url: 'https://evil.example', path: '/x' }),
  });
  assert.equal(csrfApi.status, 403, 'foreign-origin API write is refused');
  assert.equal((await csrfApi.json()).code, 'cross_site_blocked');
  // A same-origin post still works.
  const ok = await fetch(`${base}/api/connectors`, {
    method: 'POST', headers: { cookie, 'content-type': 'application/json', origin: base, 'sec-fetch-site': 'same-origin' },
    body: JSON.stringify({ name: 'Same origin', base_url: 'demo://apollo-contacts', path: '/x', auth_mode: 'none', pagination: { type: 'none' } }),
  });
  assert.equal(ok.status, 201);
  const made = await ok.json();
  await req('DELETE', `/api/connectors/${made.connector.id}`);
});

test('connectors: public shapes never leak the owner id or ciphertext', async () => {
  const list = await req('GET', '/api/connectors');
  for (const c of list.json.connectors) {
    assert.ok(!('api_key_enc' in c) && !('api_key' in c), 'no credential columns');
    assert.ok(!('user_id' in c), 'owner id is internal');
  }
  const made = await req('POST', '/api/connectors', { body: { provider: 'hunter', api_key: 'api-shape-key-1', value: 'acme.example' } });
  assert.equal(made.res.status, 201, 'the friendly API shape accepts provider + key');
  assert.ok(!JSON.stringify(made.json).includes('api-shape-key-1'));
  assert.ok(!('user_id' in made.json.connector));
  const id = made.json.connector.id;
  const one = await req('GET', `/api/connectors/${id}`);
  assert.ok(!JSON.stringify(one.json).includes('api-shape-key-1'));
  await req('DELETE', `/api/connectors/${id}`);
});

test('connectors: the guide explains things in plain words and covers troubleshooting and safety', async () => {
  const guide = await req('GET', '/connectors/guide', { raw: true, headers: { accept: 'text/html' } });
  assert.equal(guide.res.status, 200);
  assert.match(guide.text, /id="find-key"/, 'where to find your key');
  assert.match(guide.text, /id="safety"/, 'how your key is kept safe');
  assert.match(guide.text, /If something goes wrong/i, 'a troubleshooting section');
  assert.match(guide.text, /No coding/i, 'written for non-technical readers');
  const list = await req('GET', '/connectors', { raw: true, headers: { accept: 'text/html' } });
  assert.match(list.text, /Try it with sample data/, 'a no-key sample path on the list page');
  assert.match(list.text, /Is my key safe\?/, 'plain-language safety panel');
});

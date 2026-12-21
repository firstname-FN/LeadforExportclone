// Safe, polite fetcher used for live URLs.
// - Blocks private/loopback/link-local targets (SSRF protection)
// - Manual redirect handling (re-validates each hop)
// - Size cap, timeout, charset handling
// - robots.txt check and per-host delay (politeness)
// - Global concurrency semaphore
// - demo:// fixtures for offline demo targets

import dns from 'node:dns/promises';
import net from 'node:net';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config } from '../config.mjs';

const FIXTURES_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../fixtures');

export class FetchError extends Error {
  constructor(message, { status = 0, code = 'fetch_error', url = null } = {}) {
    super(message);
    this.status = status;
    this.code = code;
    this.url = url;
  }
}

// ---------- SSRF guards ----------

function ipv4ToInt(ip) {
  return ip.split('.').reduce((acc, part) => (acc << 8) + Number(part), 0) >>> 0;
}

function isPrivateIpv4(ip) {
  const n = ipv4ToInt(ip);
  const ranges = [
    ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8],
    ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24],
    ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24],
    ['224.0.0.0', 4], ['240.0.0.0', 4], ['255.255.255.255', 32],
  ];
  for (const [base, bits] of ranges) {
    const baseInt = ipv4ToInt(base);
    const mask = bits === 0 ? 0 : (~0 << (32 - bits)) >>> 0;
    if ((n & mask) === (baseInt & mask)) return true;
  }
  return false;
}

function isPrivateIpv6(ip) {
  const lower = ip.toLowerCase();
  if (lower === '::' || lower === '::1') return true;
  if (lower.startsWith('fc') || lower.startsWith('fd')) return true; // unique local
  if (lower.startsWith('fe8') || lower.startsWith('fe9') || lower.startsWith('fea') || lower.startsWith('feb')) return true; // link-local
  if (lower.startsWith('::ffff:')) {
    const v4 = lower.slice(7);
    if (net.isIPv4(v4)) return isPrivateIpv4(v4);
  }
  return false;
}

export function isPrivateAddress(ip) {
  if (net.isIPv4(ip)) return isPrivateIpv4(ip);
  if (net.isIPv6(ip)) return isPrivateIpv6(ip);
  return false;
}

async function assertPublicHost(url) {
  if (config.fetch.allowPrivate) return;
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal') || host === 'metadata.google.internal') {
    throw new FetchError(`Refusing to fetch private host "${host}"`, { code: 'private_host', url: url.href });
  }
  if (net.isIP(host)) {
    if (isPrivateAddress(host)) throw new FetchError(`Refusing to fetch private address "${host}"`, { code: 'private_ip', url: url.href });
    return;
  }
  let records;
  try {
    records = await dns.lookup(host, { all: true, verbatim: true });
  } catch (err) {
    throw new FetchError(`DNS lookup failed for "${host}": ${err.code || err.message}`, { code: 'dns_error', url: url.href });
  }
  for (const rec of records) {
    if (isPrivateAddress(rec.address)) {
      throw new FetchError(`Host "${host}" resolves to private address ${rec.address}`, { code: 'private_ip', url: url.href });
    }
  }
}

// ---------- Concurrency + politeness ----------

class Semaphore {
  constructor(max) { this.max = Math.max(1, max); this.active = 0; this.queue = []; }
  async acquire() {
    if (this.active < this.max) { this.active++; return; }
    await new Promise((resolve) => this.queue.push(resolve));
    this.active++;
  }
  release() {
    this.active--;
    const next = this.queue.shift();
    if (next) next();
  }
}

const semaphore = new Semaphore(config.fetch.concurrency);
const hostNextSlot = new Map();

async function politenessWait(host) {
  const delay = config.fetch.perHostDelayMs;
  if (!delay) return;
  const now = Date.now();
  const next = hostNextSlot.get(host) || 0;
  const wait = Math.max(0, next - now);
  hostNextSlot.set(host, Math.max(now, next) + delay);
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
}

// ---------- robots.txt ----------

const robotsCache = new Map();

function parseRobots(text) {
  const groups = [];
  let current = null;
  let lastWasAgent = false;
  for (const rawLine of String(text).split(/\r?\n/)) {
    const line = rawLine.replace(/#.*$/, '').trim();
    if (!line) continue;
    const m = line.match(/^([A-Za-z-]+)\s*:\s*(.*)$/);
    if (!m) continue;
    const key = m[1].toLowerCase();
    const value = m[2].trim();
    if (key === 'user-agent') {
      if (!lastWasAgent || !current) { current = { agents: [], rules: [], crawlDelay: null }; groups.push(current); }
      current.agents.push(value.toLowerCase());
      lastWasAgent = true;
      continue;
    }
    lastWasAgent = false;
    if (!current) { current = { agents: ['*'], rules: [], crawlDelay: null }; groups.push(current); }
    if (key === 'disallow' || key === 'allow') {
      if (value) current.rules.push({ allow: key === 'allow', path: value });
    } else if (key === 'crawl-delay') {
      const n = Number.parseFloat(value);
      if (Number.isFinite(n)) current.crawlDelay = n;
    }
  }
  return groups;
}

function robotsAllows(groups, pathname, agent = 'leadforgebot') {
  const applicable = groups.filter((g) => g.agents.some((a) => a !== '*' && agent.includes(a)));
  const chosen = applicable.length ? applicable : groups.filter((g) => g.agents.includes('*'));
  if (!chosen.length) return { allowed: true, crawlDelay: null };
  const rules = chosen.flatMap((g) => g.rules);
  // Longest matching rule wins (standard behaviour)
  let best = null;
  for (const rule of rules) {
    const pattern = rule.path;
    let matched = false;
    if (pattern.includes('*') || pattern.endsWith('$')) {
      const re = new RegExp('^' + pattern.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\\\$$/, '$'));
      matched = re.test(pathname);
    } else {
      matched = pathname.startsWith(pattern);
    }
    if (matched && (!best || pattern.length > best.path.length)) best = rule;
  }
  const crawlDelay = chosen.map((g) => g.crawlDelay).filter((x) => x !== null).sort((a, b) => b - a)[0] ?? null;
  if (!best) return { allowed: true, crawlDelay };
  return { allowed: best.allow, crawlDelay };
}

async function checkRobots(url) {
  if (!config.fetch.respectRobots) return;
  const origin = url.origin;
  let entry = robotsCache.get(origin);
  if (!entry) {
    entry = (async () => {
      const robotsUrl = `${origin}/robots.txt`;
      try {
        const res = await rawFetch(robotsUrl, { skipRobots: true, maxBytes: 200_000 });
        if (res.status >= 200 && res.status < 300) return parseRobots(res.body);
        return [];
      } catch {
        return [];
      }
    })();
    robotsCache.set(origin, entry);
  }
  const groups = await entry;
  const verdict = robotsAllows(groups, url.pathname + url.search);
  if (!verdict.allowed) {
    throw new FetchError(`robots.txt disallows ${url.pathname} on ${url.hostname}`, { code: 'robots_disallowed', url: url.href, status: 403 });
  }
  if (verdict.crawlDelay) {
    const waitMs = Math.min(verdict.crawlDelay * 1000, 5000);
    await new Promise((r) => setTimeout(r, waitMs));
  }
}

// ---------- Core fetch ----------

function decodeBody(buffer) {
  const text = buffer.toString('utf8');
  if (!text.includes('\uFFFD')) return text;
  try {
    return new TextDecoder('windows-1252').decode(buffer);
  } catch {
    return text;
  }
}

async function rawFetch(urlString, { method = 'GET', headers = {}, maxBytes = config.fetch.maxBytes, skipRobots = false, skipPrivateCheck = false, timeoutMs = config.fetch.timeoutMs, maxRedirects = config.fetch.maxRedirects, accept } = {}) {
  let current = new URL(urlString);
  for (let hop = 0; hop <= maxRedirects; hop++) {
    if (current.protocol !== 'http:' && current.protocol !== 'https:') {
      throw new FetchError(`Unsupported protocol ${current.protocol}`, { code: 'bad_protocol', url: current.href });
    }
    if (!skipPrivateCheck) await assertPublicHost(current);
    if (!skipRobots && hop === 0) await checkRobots(current);

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let res;
    try {
      res = await fetch(current, {
        method,
        redirect: 'manual',
        signal: controller.signal,
        headers: {
          'user-agent': config.userAgent,
          accept: accept || 'text/html,application/xhtml+xml,application/json;q=0.9,application/ld+json;q=0.9,text/plain;q=0.6,*/*;q=0.3',
          'accept-language': 'en-US,en;q=0.8',
          ...headers,
        },
      });
    } catch (err) {
      clearTimeout(timer);
      if (err.name === 'AbortError') throw new FetchError(`Request timed out after ${timeoutMs}ms`, { code: 'timeout', url: current.href });
      throw new FetchError(`Network error: ${err.cause?.code || err.message}`, { code: 'network_error', url: current.href });
    }
    clearTimeout(timer);

    if (res.status >= 300 && res.status < 400 && res.headers.get('location')) {
      const next = new URL(res.headers.get('location'), current);
      // Drain body to release socket
      try { await res.body?.cancel(); } catch { /* ignore */ }
      current = next;
      continue;
    }

    const contentType = res.headers.get('content-type') || '';
    const contentLength = Number(res.headers.get('content-length') || 0);
    if (contentLength && contentLength > maxBytes) {
      try { await res.body?.cancel(); } catch { /* ignore */ }
      throw new FetchError(`Response too large (${contentLength} bytes > ${maxBytes})`, { code: 'too_large', url: current.href, status: res.status });
    }
    const reader = res.body?.getReader();
    if (!reader) {
      return { status: res.status, headers: res.headers, body: '', contentType, url: current.href, byteLength: 0 };
    }
    const chunks = [];
    let total = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        try { await reader.cancel(); } catch { /* ignore */ }
        throw new FetchError(`Response exceeded ${maxBytes} bytes and was truncated`, { code: 'too_large', url: current.href, status: res.status });
      }
      chunks.push(Buffer.from(value));
    }
    const buffer = Buffer.concat(chunks);
    return {
      status: res.status,
      headers: res.headers,
      body: decodeBody(buffer),
      contentType,
      url: current.href,
      byteLength: total,
    };
  }
  throw new FetchError(`Too many redirects (>${maxRedirects})`, { code: 'too_many_redirects', url: urlString });
}

/** Fetch a live URL with concurrency limiting and per-host politeness. */
export async function fetchUrl(urlString, opts = {}) {
  const url = new URL(urlString);
  await semaphore.acquire();
  try {
    await politenessWait(url.host);
    const res = await rawFetch(urlString, opts);
    return res;
  } finally {
    semaphore.release();
  }
}

/** Sniff the content type of a fetched body. */
export function sniffContentType(body, contentTypeHeader = '') {
  const ct = String(contentTypeHeader).toLowerCase();
  const trimmed = String(body || '').trimStart();
  if (ct.includes('json') || ct.includes('ld+json') && trimmed.startsWith('{')) return 'json';
  if (ct.includes('text/csv') || ct.includes('text/tab-separated')) return ct.includes('tab') ? 'tsv' : 'csv';
  if (ct.includes('text/vcard') || ct.includes('text/x-vcard')) return 'vcard';
  if (ct.includes('text/html') || ct.includes('application/xhtml')) return 'html';
  if (ct.includes('xml')) return 'xml';
  if (ct.includes('text/plain')) {
    if (trimmed.startsWith('{') || trimmed.startsWith('[')) return 'json';
    if (trimmed.startsWith('BEGIN:VCARD')) return 'vcard';
    if (trimmed.startsWith('<')) return 'html';
    return 'text';
  }
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) return 'json';
  if (trimmed.startsWith('BEGIN:VCARD')) return 'vcard';
  if (trimmed.startsWith('<!doctype') || trimmed.startsWith('<html') || trimmed.startsWith('<')) return 'html';
  return 'text';
}

// ---------- demo:// fixtures ----------

const DEMO_INDEX = {
  'apollo': 'apollo-contacts.json',
  'apollo-contacts': 'apollo-contacts.json',
  'apollo-people-search': 'apollo-people-search.json',
  'hunter': 'hunter-domain-search.json',
  'hunter-domain-search': 'hunter-domain-search.json',
  'snov': 'snov-domain-emails.json',
  'snov-domain-emails': 'snov-domain-emails.json',
  'lusha': 'lusha-contacts.json',
  'lusha-contacts': 'lusha-contacts.json',
  'prospeo': 'prospeo-search.json',
  'prospeo-search': 'prospeo-search.json',
  'outscraper': 'outscraper-places.json',
  'outscraper-places': 'outscraper-places.json',
  'volza': 'volza-shipments.json',
  'volza-shipments': 'volza-shipments.json',
  'dollarbusiness': 'dollarbusiness-trade.json',
  'dollarbusiness-trade': 'dollarbusiness-trade.json',
  'linkedin-profile': 'linkedin-profile.html',
  'linkedin-company': 'linkedin-company.html',
  'crunchbase-company': 'crunchbase-company.html',
  'zoominfo-profile': 'zoominfo-profile.html',
  'rocketreach-profile': 'rocketreach-profile.html',
  'github-profile': 'github-profile.html',
  'company-website': 'company-website.html',
  'company-team': 'company-team.html',
  'company-contact': 'company-contact.html',
  'agency-about': 'agency-about.html',
  'directory-listing': 'directory-listing.html',
  'platform-login': 'platform-login.html',
  'platform-dashboard': 'platform-dashboard.html',
  'api-error-signin': 'api-error-signin.json',
  'lead-magnet-csv': 'lead-magnet.csv',
  'vcard-team': 'vcard-team.vcf',
  'directory-page2': 'directory-page2.html',
  'sitemap': 'sitemap.xml',
};

/** Resolve demo://name to {body, contentType, url}. */
export function loadFixture(name) {
  const key = String(name || '').toLowerCase().replace(/\.(json|html|csv|tsv|vcf|xml)$/, '');
  const file = DEMO_INDEX[key];
  if (!file) {
    throw new FetchError(`Unknown demo fixture "${name}". Available: ${Object.keys(DEMO_INDEX).join(', ')}`, { code: 'fixture_not_found' });
  }
  const filePath = path.join(FIXTURES_DIR, file);
  if (!fs.existsSync(filePath)) {
    throw new FetchError(`Demo fixture file missing: ${file}`, { code: 'fixture_missing' });
  }
  const body = fs.readFileSync(filePath, 'utf8');
  const ext = path.extname(file).toLowerCase();
  const contentType = {
    '.json': 'application/json', '.html': 'text/html; charset=utf-8', '.csv': 'text/csv; charset=utf-8',
    '.tsv': 'text/tab-separated-values; charset=utf-8', '.vcf': 'text/vcard; charset=utf-8', '.xml': 'application/xml; charset=utf-8',
  }[ext] || 'text/plain; charset=utf-8';
  return { body, contentType, url: `demo://${key}`, status: 200 };
}

export function listFixtures() {
  return Object.entries(DEMO_INDEX).map(([key, file]) => {
    const ext = path.extname(file).toLowerCase();
    const kind = ext === '.json' ? 'JSON API' : ext === '.html' ? 'HTML page' : ext === '.csv' ? 'CSV' : ext === '.vcf' ? 'vCard' : ext === '.xml' ? 'Sitemap' : 'text';
    return { key, file, kind };
  });
}

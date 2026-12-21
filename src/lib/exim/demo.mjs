// Offline demo fetch for the EXIM discovery pipeline.
// Bundled sample search results + sample company pages let the full
// discover → gate → enrich → CRM → score flow be demonstrated in a sandbox
// with no outbound network (and in tests). This is clearly labelled "sample"
// in the UI; a live run uses the real free sources (DuckDuckGo / Brave /
// Serper / Overpass / directory pages).

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const EXIM_FIXTURES = path.resolve(HERE, '../../../fixtures/exim');
const PAGES_DIR = path.join(EXIM_FIXTURES, 'pages');

function readIf(url) {
  try {
    if (!fs.existsSync(url)) return null;
    return fs.readFileSync(url, 'utf8');
  } catch {
    return null;
  }
}

/** Look up a bundled page for a hostname (www. stripped). */
export function demoPageForUrl(url) {
  try {
    const host = new URL(url).hostname.replace(/^www\./i, '').toLowerCase();
    const file = path.join(PAGES_DIR, `${host}.html`);
    if (!file.startsWith(PAGES_DIR)) return null;
    return readIf(file);
  } catch {
    return null;
  }
}

export function demoSearchHtml() {
  return readIf(path.join(EXIM_FIXTURES, 'demo-search-results.html')) || '';
}

/** A fetch-like function (url, opts) => { ok, status, text() } for offline discovery. */
export function createDemoFetch() {
  return async (url) => {
    const u = String(url || '');
    if (/duckduckgo\.com|search\.brave\.com|google\.serper\.dev/.test(u)) {
      return { ok: true, status: 200, text: async () => demoSearchHtml() };
    }
    if (/overpass-api\.de/.test(u)) {
      return {
        ok: true, status: 200,
        text: async () => JSON.stringify({
          elements: [
            { type: 'node', id: 9001, tags: { name: 'Gulf Spice Distribution LLC', shop: 'wholesale', email: 'ahmed@gulfspice.ae', phone: '+971 4 555 0100', website: 'https://www.gulfspice.ae', 'addr:city': 'Dubai', 'addr:country': 'AE', goods: 'spices' } },
            { type: 'node', id: 9002, tags: { name: 'Riyadh Food Trading Co', shop: 'wholesale', email: 'saleh@riyadhfoods.sa', phone: '+966 11 234 5678', website: 'https://www.riyadhfoods.sa', 'addr:city': 'Riyadh', 'addr:country': 'SA', goods: 'basmati rice' } },
          ],
        }),
      };
    }
    const page = demoPageForUrl(u);
    if (page !== null) return { ok: true, status: 200, text: async () => page };
    return { ok: false, status: 404, text: async () => '' };
  };
}

export const DEMO_FIXTURES_DIR = EXIM_FIXTURES;

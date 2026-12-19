// URL intake: decides which "universal extractor" pipeline to use for a pasted
// link. Supported inputs:
//   - Any http(s) URL (auto-detected platform, HTML/JSON/sitemap/API parsing)
//   - Direct JSON API endpoint URLs (Apollo/Hunter/Snov/etc. style, or your own)
//   - Raw JSON paste (starts with { or [)
//   - Raw HTML paste (starts with <)
//   - demo://... fixture URLs (offline demo targets bundled with the project)
//   - Bare domains like "acme.com" -> https://acme.com

const PLATFORM_RULES = [
  ['apollo', [/^apollo\.io$/i, /^www\.apollo\.io$/i, /^app\.apollo\.io$/i]],
  ['hunter', [/^hunter\.io$/i, /^api\.hunter\.io$/i]],
  ['snov', [/^snov\.io$/i, /^app\.snov\.io$/i, /^api\.snov\.io$/i]],
  ['lusha', [/^lusha\.com$/i, /^www\.lusha\.com$/i, /^dashboard\.lusha\.com$/i]],
  ['prospeo', [/^prospeo\.io$/i, /^app\.prospeo\.io$/i]],
  ['outscraper', [/^outscraper\.com$/i, /^api\.outscraper\.com$/i, /^app\.outscraper\.com$/i]],
  ['volza', [/^volza\.com$/i, /^www\.volza\.com$/i, /^data\.volza\.com$/i]],
  ['dollarbusiness', [/^dollarbusiness\.com$/i, /^www\.dollarbusiness\.com$/i]],
  ['linkedin', [/^([a-z]{2,3}\.)?linkedin\.com$/i]],
  ['crunchbase', [/^([a-z]{2})?crunchbase\.com$/i]],
  ['zoominfo', [/^([a-z]{2}\.)?zoominfo\.com$/i]],
  ['rocketreach', [/^rocketreach\.co$/i, /^www\.rocketreach\.co$/i]],
  ['clearbit', [/^clearbit\.com$/i, /^company\.clearbit\.com$/i]],
  ['instagram', [/^instagram\.com$/i, /^www\.instagram\.com$/i]],
  ['x', [/^x\.com$/i, /^twitter\.com$/i, /^www\.(x|twitter)\.com$/i]],
  ['facebook', [/^facebook\.com$/i, /^www\.facebook\.com$/i]],
  ['github', [/^github\.com$/i, /^www\.github\.com$/i]],
  ['leadsforexport', [/^data\.leadsforexport\.com$/i, /^leadsforexport\.com$/i]],
];

/** Loose validation for UI hints (never used for security decisions). */
export function looksLikeUrl(input) {
  const v = String(input || '').trim();
  if (!v) return false;
  if (v.startsWith('demo://')) return true;
  if (/^https?:\/\//i.test(v)) return true;
  return /^[a-z0-9][a-z0-9-]*(\.[a-z0-9-]+)+(\/.*)?$/i.test(v);
}

/** Basic sanity check used by the /api/check-url helper. */
export function checkUrl(input) {
  const c = classifyInput(input);
  if (c.mode === 'invalid') return { valid: false, error: c.error };
  return { valid: true, mode: c.mode, platform: c.platform || (c.mode === 'json' ? 'api' : c.mode === 'html' ? 'website' : undefined), fixture: c.fixture };
}

export function detectPlatform(url) {
  let host = '';
  try { host = new URL(url).hostname; } catch { return 'website'; }
  for (const [platform, patterns] of PLATFORM_RULES) {
    if (patterns.some((re) => re.test(host))) return platform;
  }
  return 'website';
}

/**
 * Classify one pasted input.
 * @returns {{mode:'json'|'html'|'url'|'invalid', value:string, url?:URL, platform?:string, fixture?:string, error?:string}}
 */
export function classifyInput(rawInput) {
  const input = String(rawInput ?? '').trim();
  if (!input) return { mode: 'invalid', value: input, error: 'Empty input' };
  const lower = input.toLowerCase();

  if (lower.startsWith('demo://')) {
    const fixture = lower.slice('demo://'.length).replace(/^\/+/, '');
    if (!/^[a-z0-9._/-]+$/i.test(fixture) || fixture.includes('..')) {
      return { mode: 'invalid', value: input, error: 'Invalid demo fixture name' };
    }
    return { mode: 'url', value: input, url: new URL('demo://' + fixture), platform: 'demo', fixture };
  }
  if (input.startsWith('{') || input.startsWith('[')) {
    return { mode: 'json', value: input };
  }
  if (input.startsWith('<')) {
    return { mode: 'html', value: input };
  }

  let candidate = input;
  if (!/^[a-z][a-z0-9+.-]*:/i.test(candidate)) {
    // Bare host or host/path -> assume https
    candidate = 'https://' + candidate;
  }
  try {
    const url = new URL(candidate);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') {
      return { mode: 'invalid', value: input, error: 'Only http(s), demo:// URLs, JSON or HTML input are supported' };
    }
    return { mode: 'url', value: candidate, url, platform: detectPlatform(candidate) };
  } catch {
    return { mode: 'invalid', value: input, error: 'Not a recognisable URL, JSON or HTML' };
  }
}

/** Normalize a list of pasted lines: drop blanks, comments and duplicates. */
export function normalizeInputLines(text) {
  const seen = new Set();
  const out = [];
  for (const rawLine of String(text || '').split(/\r?\n/)) {
    const line = rawLine.trim().replace(/^[-*•]\s+/, '');
    if (!line || line.startsWith('#')) continue;
    // If a single line is a JSON/HTML blob it can contain newlines when pasted
    // directly into the textarea — handled by the caller joining multiline blobs.
    if (seen.has(line)) continue;
    seen.add(line);
    out.push(line);
  }
  return out;
}

/**
 * Split a pasted textarea into items, keeping multi-line JSON/HTML blobs intact.
 * A line starting with { or [ or < consumes subsequent lines until its
 * matching closing bracket/angle bracket is found (balance-aware).
 */
export function splitPastedItems(text) {
  const lines = String(text || '').replace(/\r\n/g, '\n').split('\n');
  const items = [];
  let buf = null;
  let open = 0;
  let close = '';
  let inString = false;

  const flush = () => {
    if (buf !== null) {
      const v = buf.trim();
      if (v) items.push(v);
      buf = null;
      open = 0;
      close = '';
      inString = false;
    }
  };

  for (const line of lines) {
    if (buf === null) {
      const t = line.trim();
      if (!t || t.startsWith('#')) continue;
      if (t.startsWith('{') || t.startsWith('[')) {
        buf = line;
        open = 0; close = t[0] === '{' ? '}' : ']';
      } else if (t.startsWith('<')) {
        buf = line;
        open = 0; close = '>';
      } else {
        items.push(t);
        continue;
      }
    } else {
      buf += '\n' + line;
    }

    if (buf !== null) {
      const targetOpen = buf.trim()[0] === '{' ? '{' : buf.trim()[0] === '[' ? '[' : '<';
      const targetClose = close;
      // crude balance for JSON (strings-aware), tag heuristic for HTML
      if (targetOpen === '{' || targetOpen === '[') {
        open = 0; inString = false;
        for (let i = 0; i < buf.length; i++) {
          const ch = buf[i];
          if (inString) {
            if (ch === '\\') { i++; continue; }
            if (ch === '"') inString = false;
            continue;
          }
          if (ch === '"') { inString = true; continue; }
          if (ch === targetOpen) open++;
          else if (ch === targetClose) open--;
        }
        if (open <= 0) flush();
      } else {
        // For HTML, finish when the buffer contains a closing html tag or is a balanced single element
        if (/<\/html\s*>/i.test(buf) || /<\/body\s*>/i.test(buf) || (/^<[^>]+>[\s\S]*<\/[a-z0-9-]+\s*>$/i.test(buf.trim()))) {
          // check tag balance roughly
          const opens = (buf.match(/<([a-z][a-z0-9-]*)(\s[^>]*)?>/gi) || []).length;
          const closes = (buf.match(/<\/[a-z][a-z0-9-]*\s*>/gi) || []).length;
          open = opens;
          const voids = (buf.match(/<(br|hr|img|input|meta|link|source|area|base|col|embed|param|track|wbr)\b[^>]*>/gi) || []).length;
          if (opens - voids <= closes) flush();
        }
      }
    }
  }
  flush();
  return items;
}

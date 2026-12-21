// Minimal RFC 4180 CSV parser (quotes, escaped quotes, CRLF/LF, BOM).
// Standalone so the EXIM importer does not depend on extractor internals.

export function parseCSV(text, delimiter = null) {
  const src = String(text || '').replace(/^\uFEFF/, '');
  if (!src.trim()) return [];
  const firstLine = src.split(/\r?\n/, 1)[0] || '';
  const delim = delimiter || pickDelimiter(firstLine);
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (inQuotes) {
      if (ch === '"') {
        if (src[i + 1] === '"') { field += '"'; i++; }
        else inQuotes = false;
      } else field += ch;
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === delim) {
      row.push(field); field = '';
    } else if (ch === '\n') {
      row.push(field); field = '';
      rows.push(row); row = [];
    } else if (ch === '\r') {
      // swallow; \n handles the row end
    } else {
      field += ch;
    }
  }
  if (field.length || row.length) { row.push(field); rows.push(row); }
  return rows.filter((r) => r.some((c) => String(c).trim() !== ''));
}

function pickDelimiter(line) {
  const candidates = [',', '\t', ';', '|'];
  let best = ',';
  let bestCount = 0;
  for (const d of candidates) {
    const count = line.split(d).length;
    if (count > bestCount) { bestCount = count; best = d; }
  }
  return best;
}

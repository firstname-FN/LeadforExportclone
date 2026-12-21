// Asset versioning for files in public/.
//
// A content hash is appended as `?v=<hash>` to every stylesheet/script URL.
// That does two things:
//   1. A browser (or an embedded preview iframe) can never run new markup
//      against a stale cached stylesheet — the URL changes whenever the file
//      changes, so the cache entry is simply never reused.
//   2. Versioned URLs are safe to cache for a long time (the server sends
//      `immutable` when `?v=` is present).

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const PUBLIC_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../public');
const versions = new Map();

/** Short content hash of a public asset, memoised per absolute path. */
export function assetVersion(rel) {
  const name = String(rel || '').split('?')[0];
  if (versions.has(name)) return versions.get(name);
  let hash = '0';
  try {
    const file = path.resolve(PUBLIC_DIR, '.' + (name.startsWith('/') ? name : `/${name}`));
    if (file.startsWith(PUBLIC_DIR)) {
      hash = crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex').slice(0, 10);
    }
  } catch { /* missing file: keep the neutral version */ }
  versions.set(name, hash);
  return hash;
}

/** `/styles.css?v=<hash>` for a public asset path. */
export function assetUrl(rel) {
  const name = String(rel || '');
  if (!name.startsWith('/')) return name;
  return `${name}?v=${assetVersion(name)}`;
}

/** Test hook: drop memoised hashes so a rewritten file is re-hashed. */
export function resetAssetVersions() {
  versions.clear();
}

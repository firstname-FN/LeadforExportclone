# LeadForge — universal lead extractor

A free, self-hosted **lead extraction portal** in the spirit of
`data.leadsforexport.com`: paste links (or raw payloads) from Apollo.io,
Hunter.io, Snov.io, Lusha, Prospeo, Outscraper, Volza, Dollar Business,
LinkedIn, Crunchbase, ZoomInfo, RocketReach, GitHub, directories and company
websites — get deduplicated **contact, company and social-profile records** and
export them as **CSV / CSV + evidence / JSON**.

- **No payment method, no credits, no paywall.** There is no billing code in
  this repository at all; every account is on the unlimited free plan.
- **Universal input:** URLs, pasted JSON (any provider's API response), raw
  HTML, CSV/TSV, vCards and `demo://` offline fixtures all run through one
  pipeline.
- **Evidence-first:** every extracted value records *how* it was found (method,
  locator, snippet, confidence) — see the [REA](https://github.com/morluto/rea)
  principle of showing the evidence behind each conclusion.
- **Respectful fetcher:** honors `robots.txt`, rate-limits per host, blocks
  private/loopback addresses (SSRF guard), never logs into or bypasses other
  services' access controls — login walls are *reported*, not defeated.

> Use it only on data you are authorized to access. The extractor reads public
> pages and payloads you paste in; it does not authenticate to third-party
> portals, solve CAPTCHAs, or circumvent paywalls.

---

## Quick start

Requires **Node.js ≥ 22.5** (uses the built-in `node:sqlite`; no native build).

```bash
npm install
npm run seed     # optional: creates demo@leadforge.local / demo12345 + sample leads
npm start        # http://localhost:8787  (binds 0.0.0.0 by default)
```

**Demo account (after `npm run seed`):** `demo@leadforge.local` / `demo12345`
— or register any account (free, no card, no plan picker).

### Troubleshooting: "signed in but bounced back to /login"

If the app runs inside an embedded preview iframe on another origin, browsers
block third-party cookies, so a `Set-Cookie` on login is silently dropped and
the next request looks signed out. LeadForge handles this automatically:

- on HTTPS the session cookie is `SameSite=None; Secure; Partitioned`;
- additionally, when a login comes from an embedded context
  (`Sec-Fetch-Dest: iframe`, cross-site `Sec-Fetch-Site`, etc.) the redirect
  goes to `/dashboard?st=<token>` and every in-app link, form and API call
  carries that token (query parameter / `x-lf-token` header), so the session
  works even with all cookies blocked.

If you ever land on `/login` while already signed in another way, just open
the app directly from the preview URL (not inside a nested frame) — cookies
will then persist normally.

Open the app, create an account (any email + 8-char password — stored locally
with scrypt), then on the dashboard paste one input per line and press
**Extract leads**.

```bash
npm test         # 44 tests: extractors, export safety, HTTP integration
```

### Try it without any network access

The repo bundles realistic fixtures that mirror each provider's payload shape
(`fixtures/`). Paste any of these as an input:

| Input | Simulates |
| --- | --- |
| `demo://apollo-contacts` | Apollo.io people search (5 people + nested companies) |
| `demo://apollo-people-search` | Apollo `data.people` / `data.organizations` envelope |
| `demo://hunter-domain-search` | Hunter.io `{data:{emails, organization_info}}` |
| `demo://snov-domain-emails` | Snov.io domain emails |
| `demo://lusha-contacts` | Lusha contacts with nested phone objects |
| `demo://prospeo-search` | Prospeo `{person, company}` pairs |
| `demo://outscraper-places` | Outscraper `[[places]]` (ratings, category, socials) |
| `demo://volza-shipments` | Volza customs/shipment rows |
| `demo://dollarbusiness-trade` | Dollar Business import/export records |
| `demo://linkedin-profile` | LinkedIn profile page (JSON-LD + visible contact) |
| `demo://linkedin-company` | LinkedIn company page |
| `demo://crunchbase-company` | Crunchbase organization page |
| `demo://zoominfo-profile` / `demo://rocketreach-profile` | Profile pages |
| `demo://github-profile` | GitHub profile page |
| `demo://company-website` | Company site → crawls `/about`, `/contact`, `/team` |
| `demo://directory-listing` | Directory listing (6 cards) + page 2 |
| `demo://lead-magnet-csv` | CSV export incl. `[at]`/`[dot]` obfuscated emails |
| `demo://vcard-team` | Multi-card vCard |
| `demo://platform-dashboard` | Dashboard HTML with embedded JSON state |
| `demo://platform-login` | Login page → correctly **refused** with a clear message |
| `demo://api-error-signin` | `{"error":"unauthorized"}` → correctly yields no leads |
| `demo://sitemap` | XML sitemap → rejected as not a lead source |

---

## What each lead contains

Top-level columns (CSV): `lead_id, source_url, platform, extracted_at, name,
first_name, last_name, title, seniority, department, email, email_type, phone,
company, company_domain, website, industry, location, linkedin, twitter,
facebook, instagram, github, youtube, tiktok, other_socials, skills,
technologies, experience, education, company_size, revenue, founded, funding,
description, completeness, evidence_count, warnings` — plus dynamic columns for
any extra field discovered (`x_<field>` for custom/provider fields,
`social_<network>` for additional socials).

Nested JSON export additionally includes `emails[]` and `phones[]` (all found,
ranked by confidence), `socials_detail`, `keywords`, `custom`, and the full
`evidence[]` trail.

Provider-specific mappings worth knowing:

- **Trade data (Volza / Dollar Business):** company = importer/exporter; rows
  are never merged together (two shipments from the same importer stay two
  records). Mapped custom fields: `trade_partner, hs_code, product,
  shipment_value, quantity, shipment_date, port, trade_country`.
- **Outscraper / local places:** `rating, reviews_count, category →
  industry, postal_code, city/state/country`.
- **Hunter / Snov / Lusha / Prospeo / Apollo:** nested company blocks become
  `company, company_domain, industry, company_size, revenue, founded,
  technologies`; person blocks become the lead.
- **JSON-LD / microdata / embedded state** on any HTML page: normalized
  (`worksFor → company`, `numberOfEmployees → company_size`, `PostalAddress →
  location`, `sameAs → socials`, `alumniOf → education`, ...).

---

## How it works

```
paste / upload
   │  src/lib/url.mjs        classify input (URL · JSON · HTML · demo:// · CSV · vCard)
   ▼
src/lib/fetch.mjs            live fetch: SSRF guard → robots.txt → per-host delay →
   │                         redirect re-validation → size/time caps
   ▼
src/lib/extract/index.mjs    orchestrate: content sniff → JSON / HTML / cards / CSV / vCard / text
   │                         same-origin crawl of contact/about/team pages → merge + dedupe
   ▼
src/lib/extract/evidence.mjs LeadBuilder: candidates + confidence + evidence records
   ▼
SQLite (node:sqlite)         jobs, job_items, leads, users, sessions, audit_log
   ▼
src/lib/export.mjs           CSV (BOM, formula-safe) · CSV+evidence · JSON
```

Key modules:

| File | Responsibility |
| --- | --- |
| `src/config.mjs` | all settings via env; `plan` is hard-coded free/unlimited |
| `src/lib/db.mjs` | schema + audit log |
| `src/lib/http.mjs` | tiny router, body parsing, static serving, security headers |
| `src/lib/security.mjs` | scrypt password hashing, session tokens, CSV/HTML escaping, login throttle |
| `src/lib/auth.mjs` | register/login/session cookies |
| `src/lib/jobs.mjs` | SQLite-backed job queue + worker loop + queries |
| `src/lib/extract/json.mjs` | schema-driven JSON extractor (aliases + token heuristics, envelopes, GraphQL, trade rows) |
| `src/lib/extract/html.mjs` | JSON-LD, microdata, embedded state, mailto/tel, social links, title parsing |
| `src/lib/extract/cards.mjs` | repeated-card detection for directory pages |
| `src/lib/extract/text.mjs` | CSV/TSV, vCard, plain text |
| `src/lib/extract/patterns.mjs` | emails (incl. obfuscated), phones (E.164), socials, money, names |
| `src/providers/index.mjs` | source registry: shapes, expected fields, fixtures, notes |
| `src/views.mjs` + `public/` | server-rendered UI + small client script (no framework, CSP `script-src 'self'`) |

### Universal JSON mapping

`fieldForKey()` maps ~150 key aliases and falls back to token heuristics, so an
unknown provider's payload still normalizes. Examples that work without code
changes:

```json
{ "prospectFullName": "Nadia Hassan", "currentJobRole": "Head of Partnerships",
  "businessName": "Atlas EdTech", "workEmailAddress": "nadia@atlasedtech.co",
  "mobileNo": "+44 7700 900123", "linkedInUrl": "linkedin.com/in/nadia-hassan",
  "officeCity": "London", "officeCountry": "United Kingdom" }
```

→ name, title, company, email, phone, linkedin, location — each with evidence.

---

## API

All `/api/*` routes (except register/login) require a session. Four transports
are accepted, checked in this order:

1. `lf_session` cookie (normal browsing) — `HttpOnly`, `SameSite=Lax` on HTTP;
   `SameSite=None; Secure; Partitioned` on HTTPS so it also survives inside a
   cross-origin preview iframe.
2. `Authorization: Bearer <token>` header.
3. `x-lf-token: <token>` header (used by the bundled client script).
4. `?st=<token>` query parameter or hidden `st` form field.

Login/register responses include `{ token, session_url }` so non-browser
clients and cookie-blocking embedded contexts can use transport 2–4. When a
page is loaded without a cookie, the server injects `<meta name="lf-session">`
and rewrites internal links/forms to carry `?st=`; with a working cookie the
HTML stays clean.

| Method | Path | Purpose |
| --- | --- | --- |
| POST | `/api/register` | `{name, company?, email, phone?, password, confirm?}` → session |
| POST | `/api/login` · `/api/logout` · GET `/api/me` | session lifecycle; `/api/me` includes `plan` (free, unlimited) |
| POST | `/api/jobs` | `{name?, text}` — one input per line (URL/JSON/HTML/CSV/vCard/`demo://`) |
| POST | `/api/jobs/upload` | multipart `file` (.json/.csv/.tsv/.html/.vcf/.txt, ≤3 MB) |
| GET | `/api/jobs` · `/api/jobs/:id` · DELETE `/api/jobs/:id` | list / status + items / delete job + leads |
| GET | `/api/leads` | `?job_id=&q=&platform=&limit=&offset=` |
| GET/DELETE | `/api/leads/:id` · POST `/api/leads/delete` | detail (`data`, `evidence`) · delete one / bulk |
| GET | `/api/export` | `?format=csv\|csv-evidence\|json&job_id=&q=&platform=&limit=` |
| POST | `/api/extract` | `{input, maxPages?}` — synchronous preview, stores nothing |

Login/register return `{"ok":true,"user":…,"token":"…","session_url":"/dashboard?st=…"}`.
Non-browser clients can pass the token as `?st=…`, `x-lf-token` or `Authorization: Bearer`.
| GET | `/api/providers` · `/api/demo` | source registry · fixture list |

Example:

```bash
curl -c jar -H 'content-type: application/json' \
  -d '{"name":"Owner","email":"me@example.com","password":"password123"}' \
  http://localhost:8787/api/register

curl -b jar -H 'content-type: application/json' \
  -d '{"name":"Batch","text":"demo://apollo-contacts\ndemo://directory-listing"}' \
  http://localhost:8787/api/jobs

curl -b jar -o leads.csv 'http://localhost:8787/api/export?format=csv&job_id=1'
```

---

## Safety & correctness properties

- **SSRF guard** (`src/lib/fetch.mjs`): every hop's host is resolved and any
  private/loopback/link-local/CGNAT/metadata address is refused
  (`ALLOW_PRIVATE_FETCH=0` default; never enable in production).
- **robots.txt** honored (longest-match Allow/Disallow, `Crawl-delay`);
  `RESPECT_ROBOTS=1` default.
- **Politeness:** global concurrency semaphore + minimum per-host delay.
- **Caps:** timeout, max response bytes, max redirects, crawl pages per URL
  (default 12), 5,000 leads per input.
- **No auth-wall bypass:** a 401/403/429 or a login form (password field +
  sign-in wording, or a `/login` path) produces an explanatory error
  (`login_required`, `access_denied`, `rate_limited`) and is never attacked.
  The reference portal's login page is explicitly recognised and refused.
- **CSV formula injection:** cell values starting with `= + - @` are prefixed
  with `'` (phone-like `+…` values are preserved). CSV is quoted per RFC 4180
  and written with a UTF-8 BOM for Excel.
- **XSS:** all rendered values escaped; links pass through `safeHref()` (http/s
  only); strict CSP (`script-src 'self'`), no inline scripts, no third-party
  resources.
- **Sessions:** 256-bit random tokens stored as SHA-256 hashes, HttpOnly +
  SameSite=Lax cookies, 30-day expiry, login throttling per IP+email.
- **Ownership:** every job/lead query is scoped by `user_id`; cross-account
  access returns 404.
- **Payment-free by construction:** no billing schema, routes, env vars or UI;
  `/api/billing`, `/api/payments`, `/api/checkout`, etc. return 404 (asserted in
  tests). `/api/me` and `/api/providers` report
  `paymentRequired:false, price:0, limits.urlsPerJob:null, limits.storedLeads:null`.

## Configuration

Copy `.env.example` → `.env` or export variables. Highlights:

| Variable | Default | Notes |
| --- | --- | --- |
| `PORT` / `HOST` | `8787` / `0.0.0.0` | HTTP listener |
| `DATABASE_PATH` | `data/leadforge.db` | SQLite file (created on boot) |
| `REGISTRATION_OPEN` | `1` | set `0` to close sign-ups |
| `RESPECT_ROBOTS` | `1` | keep on |
| `PER_HOST_DELAY_MS` | `750` | politeness delay per host |
| `FETCH_TIMEOUT_MS` / `FETCH_MAX_BYTES` / `FETCH_MAX_REDIRECTS` | `20000` / `2500000` / `5` | fetch caps |
| `ALLOW_PRIVATE_FETCH` | `0` | test-only escape hatch; never enable in production |

## Project layout

```
src/            server, views, config, lib (db/http/auth/jobs/fetch/export/security/url), extractors, providers
public/         styles.css, app.js (vanilla client: job polling, demo runner, bulk delete)
fixtures/       26 offline demo payloads across all provider shapes
test/           node:test suites — extract, export, api (boots real server, temp SQLite)
scripts/seed.mjs  demo account + sample extraction
```

## License

MIT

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

## EXIM Buyer Intelligence + CRM (add-on)

Built into the same app and the same SQLite database — nothing that existed before was changed or removed.

For an Indian merchant exporter targeting direct importers, wholesale distributors, retail chains, OEMs and trade associations in USA, UK, Europe, UAE, Middle East, Africa and Asia across 12 commodity groups (Basmati & non-basmati rice, Pulses, Red Chilli, Spices, Guar Gum, Tea & Coffee, Marbles, Insulated Wires, Nuts & Bolts, Barriers, Towels & Bedsheets, T-shirts & Carpets):

| Surface | What it does |
| --- | --- |
| `/exim` | Buyer-intelligence dashboard: monthly target (500), shortfall + carry-over per commodity, KPI panel vs benchmarks, tier/status/region/source breakdowns |
| `/exim/leads` | CRM buyer list with tier, score, channel icons, inline status, filters; CSV/JSON export |
| `/exim/leads/:id` | Buyer record: contact + company, transparent score breakdown, CRM status edit form, trade details, outreach activity log |
| `/exim/run` | **Manual** buyer-discovery run (no scheduler, nothing on a timer) — pick commodities, regions, sources |
| `/exim/runs`, `/exim/runs/:id` | Run history and per-run report (found / admitted / rejected / shortfall / carried forward) |
| `/exim/import` | Paste or upload any export you already own (Volza, Dollar Business, BE Exports, Panjiva, ExportGenius, sheets, saved HTML) — cleaned, column-mapped, gated; enrichment queue for rows without a channel |
| `/exim/sources` | Free sources, target profile, rules |

**Lead gate (same rule as the extractor):** a row becomes a buyer only with an email or phone (generic `info@`/`sales@` accepted). A row with only a website/company goes to the **enrichment queue** — the company's public homepage/contact page is read (robots.txt respected) for an email, phone, website and socials, and it is admitted only if one is found. Brokers/agents/indenters are rejected. No paid port-data login is ever bypassed; upload your own export instead.

**Dedupe:** identity = company domain → email → phone → company+city. An existing buyer only gets its *empty* fields filled; `repeat_buyer` is set and `last_seen_at` refreshed when the same buyer is seen again in a later run/import. A duplicate inside the *same* run just fills fields and re-scores (it is not flagged repeat).

**Scoring:** deterministic 0–100 ICP score with a visible reason list (contact channels 25, target role 25, target region 15, commodity match 20, org type 10, FCL/order value 10, repeat +5; broker −25). Tiers A ≥ 75, B ≥ 55, C ≥ 35, D below.

**Shortfall policy:** after each run, `target − admitted` is reported and the uncovered commodity segments are written to `exim_carryover`; the next manual run searches the carried-forward commodities first. The admission gate is never relaxed to hit the target.

**Free sources (₹0):** DuckDuckGo HTML endpoint (no key), optional free-tier Brave Search or Serper keys (`EXIM_SEARCH_PROVIDER=brave|serper`, `EXIM_SEARCH_API_KEY=…`), OpenStreetMap Overpass API, public association/directory member pages, company websites, and your own uploaded exports. Because the preview sandbox has no outbound internet, the run form also offers an **offline sample source** (`sample: offline demo discovery`) backed by bundled demo results in `fixtures/exim/`, so the whole pipeline can be demonstrated without network access.

### EXIM API (all under the existing session auth)

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/api/exim/meta` | Commodities, regions, roles, KPI benchmarks, search-provider status |
| `GET` | `/api/exim/stats?month=YYYY-MM` | KPI roll-up, carry-over, recent runs |
| `GET` | `/api/exim/carryover?month=` | Carry-over rows + next-run priority segments |
| `GET` | `/api/exim/leads` | List buyers: `q`, `tier`, `region`, `industry`, `status`, `repeat=1`, `min_score`, `sort`, `limit`, `offset` |
| `POST` | `/api/exim/leads` | Add/merge buyers (`{leads:[…]}` or one lead; email or phone required) |
| `GET`/`PUT`/`DELETE` | `/api/exim/leads/:id` | Read (with events), update (re-scores), delete |
| `GET` | `/api/exim/leads/export?format=csv\|json` | Export the buyer list (CSV is Excel/Sheets-safe, BOM + formula neutralisation) |
| `POST` | `/api/exim/import` | Import CSV/TSV/JSON text (`{content, source}`) |
| `POST` | `/api/exim/import/url` | Extract a public URL through the universal extractor into the CRM |
| `GET` | `/api/exim/seeds?status=` | Enrichment queue |
| `POST` | `/api/exim/enrich` | Drain the enrichment queue now (`{limit}`) |
| `POST` | `/api/exim/runs` | **Manual** run: `{name, target, industries[], regions[], sources[{kind,value}], maxQueries, maxPages, enrich}` → `202 {runId}`; add `sync:true` to get `201` with the finished run |
| `GET` | `/api/exim/runs`, `/api/exim/runs/:id`, `DELETE /api/exim/runs/:id` | Run history / detail / delete |

Run source kinds: `query` (free web search; value optional — auto-built from commodities × regions), `directory` (public member list URL), `url` (company/contact page), `overpass` (OpenStreetMap wholesalers for a product term), `sample` (bundled offline demo discovery).

Example manual run:

```bash
curl -s -X POST http://localhost:8787/api/exim/runs \
  -H 'x-lf-token: <session token>' -H 'content-type: application/json' \
  -d '{"target":500,"industries":["rice","spices"],"regions":["uae","uk"],"sources":[{"kind":"sample"}]}'
# → 202 {"ok":true,"runId":1,"status":"pending",...}   then GET /api/exim/runs/1
```

Demo seed: `npm run seed` also loads `fixtures/exim/sample-trade-export.csv` (Volza-style rows) into the EXIM CRM and imports the demo LeadForge job's leads (fill-missing dedupe), leaving 4 enrichment seeds pending.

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

## Trade hub (official trade data, FTA, missions, directories, tenders)

A single new-menu module at **Trade hub** (`/trade`) with six sub-tabs, built
from free, official, public sources only:

| Tab | Route | What it holds |
|---|---|---|
| Trade statistics | `/trade` | Country import/export and port-data portals (India TRADESTAT/DGCI&S/Commerce dashboard, USA Trade Online, USITC DataWeb, Eurostat Comext, UK Trade Info, Japan Customs, China GACC, Brazil Comex Stat, Canada StatCan, Mexico INEGI, SARS, SingStat, GASTAT, UAE trade dashboard) plus global aggregators (UN Comtrade, WITS, ITC Trade Map, WTO TTD). Includes a **country trade snapshot** form backed by the free UN Comtrade public preview API (no key, ≤500 rows). |
| FTA & tariffs | `/trade/fta` | Agreement texts, applied/bound tariffs, rules of origin and certificate-of-origin tools (commerce.gov.in, Indian Trade Portal, EU Access2Markets, ITC Rules of Origin Facilitator, Market Access Map, UAE CEPA, WTO TTD) and an **India FTA orientation table** with status flags. |
| Embassies & missions | `/trade/missions` | MEA Indian Missions Abroad directory, IGOD, ITPO, and embassy/high-commission sites for USA, UK, Germany, France, UAE, Saudi Arabia, Singapore, Japan, Australia, Canada, Kenya, Iraq, plus trade-promotion agencies (JETRO, EnterpriseSG, KOTRA, Austrade, US Commercial Service, UK DBT). |
| Directories & associations | `/trade/directories` | FIEO, APEDA, Spices Board, Tea Board, Coffee Board, MPEDA, EEPC, TEXPROCIL, GJEPC, CEPC, AEPC, CHEMEXCIL, CII, FICCI, ASSOCHAM, ICC/WCF. |
| Events & tenders | `/trade/events` | ITPO fair calendar, India Trade Fair, GeM, CPPP, EU TED, UNGM. |
| My saved & lookups | `/trade/my` | Pinned sources and saved UN Comtrade snapshots (CSV/JSON export). |

- Catalog of 80 verified official sources, searchable (term + section), every
  external link rendered with `rel="noopener noreferrer"`.
- JSON API: `GET /api/trade/catalog`, `GET /api/trade/fta`,
  `GET /api/trade/comtrade/reporters`, `POST /api/trade/comtrade/preview`,
  `GET|POST /api/trade/saved`, `DELETE /api/trade/saved/:entryId`,
  `GET|POST /api/trade/lookups`, `GET|DELETE /api/trade/lookups/:id`,
  `GET /api/trade/lookups/:id/export?format=csv|json`.
- Cost: ₹0 — no API key, no paid subscription, no login to any third-party
  portal. UN Comtrade preview calls the documented public endpoint and degrades
  with a clear message when the sandbox is offline.
- Two new additive tables (`trade_saved`, `trade_lookups`) in the same SQLite
  database. Existing tables and routes are untouched.
- Primary scope note: the public Comtrade snapshot is the aggregate statistical
  picture (country × HS × partner). Company-level bills of lading (what a
  commercial port-data tool sells) are not publicly published; LeadForge keeps
  its policy of never bypassing login/paywalls — import any export you already
  own via `/exim/import` instead.

## Connections (bring your own lead source — Aplify, Apollo, Hunter, Snov, Prospeo, any API)

A fourth top-level category at **Connections** (`/connectors`) lets anyone —
no coding — plug in the lead service they already pay for, with their own key,
and press one button to pull **as many leads as they want** into this LeadForge
project. Free and unlimited: no quota on connections, runs, pages or stored
leads, no credits, no payment.

The default path is three plain steps and no technical words: **pick your
provider card → paste the key → press “Connect and get leads”**. The same press
saves the connection and runs the first fetch, then shows a plain summary (new
leads / already had / skipped and why) with a sample of what came in.

| Page | Route | What it does |
|---|---|---|
| My connections | `/connectors` | Your connections as cards (provider, key saved 🔒, leads count, last result, plain “what happened”) with Get leads now / See leads / Edit / Delete, a three-step strip, built-in sample connections to try with no key, and a “Is my key safe?” panel. |
| Add a connection | `/connectors/new` | Provider choice cards (Aplify, Apollo, Hunter, Snov, Prospeo, “Any other API”) with one-line taglines; then the key, an optional name, an optional “what leads do you want?” and “pages to fetch”. All technical fields live in a closed **Advanced options** disclosure, pre-filled from the chosen provider. `?sample=demo://<fixture>` opens a ready-made offline sample (no key, no internet). |
| Connection detail | `/connectors/:id` | Plain-language summary, Get leads now, the result banner with a sample of new leads, “How it is set up”, “What we do with the answer”, the key shown only as “saved, locked 🔒 — never shown”, and recent runs. Technical request details sit in a closed disclosure. `/connectors/:id/edit` edits it (simple form for presets, full form for “Any other API” or `?advanced=1`). |
| What happened | `/connectors/runs` | One row per run in everyday words: when, which connection, worked / worked with a warning / didn’t work, what happened, what was skipped, expandable sample. Reached from the list and the detail page. |
| Step-by-step guide | `/connectors/guide` | A short plain-language walkthrough, where to find your key for each provider, an “Is my key safe?” section, and an “If something goes wrong” table (401/403, 429, invalid JSON, 0 new leads, paused connection). |

What a connection is under the hood: **base URL** (scheme + host, or
`demo://<fixture>` for an offline sample run), **method** (GET/POST), **path**,
**auth** (Bearer token, custom header such as `x-api-key`, query parameter such
as `api_key`, or none), extra headers/query/body (with `{page}` `{per_page}`
`{offset}` `{cursor}` tokens), **pagination** (page number, offset, cursor token
or single request, with a max-pages cap), an optional **records path**
(`people`, `data.emails`, `results[0].leads`), an optional **field map**
(`email: contact.email`, `company: organization.name`), and a source label. The
simple form fills all of this from the preset; **Advanced options** exposes it
for custom endpoints.

How a run works:

- Calls the endpoint through the same SSRF-guarded, per-host-throttled fetcher
  as every other live fetch (private/loopback hosts are refused). `demo://`
  endpoints read a bundled fixture with no network and no key.
- Parses JSON, CSV/TSV or HTML with the **same evidence-first extractor** as
  pasted payloads; the field map is applied on top with the highest confidence.
- Applies the lead gate (needs an email, phone, website/domain or social plus an
  identity); rows that fail it are counted as dropped with the reason.
- Deduplicates against the leads already in your account (same email, same
  LinkedIn, or same name + company) and inserts the rest into `leads` with
  `job_id = NULL` and `platform = connector:<slug>`. They then behave like any
  other lead: Leads page, source filter (“From your connections”), CSV/JSON
  export, delete.
- Records the run in `connector_runs` (pages, records, imported, duplicates,
  dropped, error) and updates `connectors.last_run_at`.
- Safety ceilings, not plan limits: up to 50 pages per run (the connection’s
  “pages to fetch”), 25 records per page by default, and 5,000 leads admitted
  per run. Press Get leads now again for more — leads already imported are
  skipped as duplicates, so repeated runs continue where the last one stopped.

### Keeping keys and secrets safe

- **Encrypted at rest** with AES-256-GCM under a **random 32-byte master key
  generated once per installation** and kept in the `app_secrets` table — not
  in the source tree, not in an env-var default, and not derived from
  `APP_SECRET` (so a pasted-in default secret cannot be reused to decrypt).
  Every secret gets its own 16-byte salt (`HMAC-SHA256(master, salt)` is the
  per-row key), so the same key stored twice produces different ciphertexts.
  Envelope: `v2:<salt>:<iv>:<tag>:<ct>`; legacy `v1:` rows still decrypt.
- **Write-only**: the key is never rendered in HTML, never returned by any JSON
  route, never echoed in validation errors, never in exports, and query-string
  keys are redacted in `source_url` to `••••`. A blank key on edit keeps the
  stored one; “Remove the saved key” clears it.
- **Masked secondary secrets**: header/query values whose names look like
  credentials (`authorization`, `api-key`, `token`, `secret`, `password`, …)
  and `Bearer …` values are returned as `••••` in every public shape; saving a
  form that shows `••••` keeps the stored value instead of overwriting it.
- **Per-user isolation**: every page, run, edit and delete is scoped to the
  signed-in owner (`user_id`), and owner ids never appear in public shapes.
- **No forgery, no caching, no indexing**: cross-site state-changing requests
  are refused (`Sec-Fetch-Site: cross-site`, or an `Origin` host that does not
  match `Host` → 403 `cross_site_blocked`), every response carries
  `cache-control: no-store`, and every response carries
  `x-robots-tag: noindex, nofollow, noarchive` with a `Disallow: /` `robots.txt`.
  Secrets are scrubbed from error text before it is stored or shown.

Safety and scope: connect only APIs you are entitled to use and respect each
provider's terms and rate limits. LeadForge never bypasses authentication,
paywalls or access controls — it calls the endpoint you configure with the
credential you supply. Preset paths and parameters are starting points; vendor
APIs change, so confirm them against your provider's docs.

JSON API (all under the existing session auth, per-user isolated):

- `GET /api/connectors` — list (+ presets + `plan: { paymentRequired:false,
  limits: { connectorRuns:null, storedLeads:null, pagesPerRun:null } }`)
- `POST /api/connectors` — create (201; 400 with `errors[]` on validation).
  Accepts either the friendly shape `{ provider, api_key, value?, pages?, run? }`
  or the full technical shape (no `provider`, includes `base_url`).
- `GET /api/connectors/:id` — detail + recent runs
- `PUT /api/connectors/:id` — update (omit `api_key` to keep the stored key;
  `clear_key: 1` removes it)
- `DELETE /api/connectors/:id`
- `POST /api/connectors/:id/run` — run now (`{max_pages}` optional) → run
  summary, imported/duplicate/dropped counts and a 5-lead sample; 422 when the
  run failed
- `POST /api/connectors/:id/test` — dry run (stores nothing) with a preview
- `GET /api/connectors/:id/runs`, `GET /api/connectors/runs`

Three additive tables (`connectors`, `connector_runs`, `app_secrets`) in the
same SQLite database; existing tables and routes are untouched.

## Lead export tools (email finder, verifier, lists, merge)

Inside the EXIM CRM at **Lead tools** (`/exim/tools`) and **Lists** (`/exim/lists`):

- **Email finder** — name + company domain → ordered candidate addresses
  (`first.last@`, `firstlast@`, `f.last@`, …). If colleagues at that domain are
  already in the CRM, their pattern is inferred first and the candidate is marked
  high confidence; otherwise candidates are labelled as unverified.
- **Email verifier** — syntax + domain + MX via public DNS (`dns.resolveMx`,
  A-record fallback per RFC 5321). Returns `valid` / `risky` (wildcard/catch-all
  MX) / `invalid` / `unknown` with the checks that ran. **No email is sent and no
  SMTP handshake is performed.**
- **Saved lists** — named groups of buyers; add checked rows from the Buyers page
  or via API, export a list to CSV/JSON, remove members, delete a list.
- **Duplicate merge** — scans CRM leads grouped by company domain (or email /
  company+country), returns a dry-run report showing the keeper, the duplicates
  and the fields that will be filled, then merges on confirmation: keeper keeps
  the oldest record, fills only missing fields, takes the higher score, and list
  membership is repointed.
- **API**: `POST /api/exim/tools/find-email`, `POST /api/exim/tools/verify-email`
  (single or `{emails:[…]}` batch), `POST /api/exim/tools/merge-duplicates`,
  `GET|POST /api/exim/lists`, `GET|DELETE /api/exim/lists/:id`,
  `POST /api/exim/lists/:id/leads`, `GET /api/exim/lists/:id/export?format=csv|json`.

Everything is free and local; there is no third-party key, no credit system, no
login to another service.

## Bulk lead tools + association directories

Inside the buyer-intelligence journey: **Bulk tools** (`/exim/tools/bulk`) and
**Directories** (`/exim/directories`).

### Bulk tools (`/exim/tools/bulk?tab=verify|find|organic|usage`)

- **Bulk verify** — paste any list of addresses (one per line, CSV cells, or
  obfuscated forms such as `sales [at] example [dot] com`). Each address is
  checked via public DNS only (MX with A-record fallback, wildcard-MX
  catch-all detection). No email is sent and no SMTP handshake is performed.
  Optional "annotate CRM" writes the result as metadata on matching buyers
  without overwriting any field. When the sandbox has no DNS, a clearly
  labelled **sample** result set is shown instead of misreporting everything as
  invalid.
- **Bulk find** — paste `Full Name, company-domain` rows (CSV, tabs, pipes, or
  one name + a default domain) → ranked candidate addresses per person.
  Pattern inference uses *named* colleagues already in the CRM only (generic
  `info@`/`sales@` mailboxes are ignored). Optional DNS verification, optional
  one-click fill of the missing email on matching CRM leads.
- **Obfuscated / organic leads** — paste a contact page, member list, mail
  signature, CSV snippet or HTML source; obfuscated addresses (`[at]`, `(at)`,
  ` at `, full-width/HTML entities) are decoded and the original string is
  stored as `decoded_from` evidence. Rows with an email/phone go through the
  standard admission gate; website-only rows become enrichment seeds; blocks
  with neither are skipped. Preview first or import directly.
- **Mask / re-obfuscate** — `r***@acmeexports.com` for safe sharing, or
  re-wrap `rohan.mehta [at] acmeexports [dot] com`.
- **Usage** — per-account roll-up of these actions from `audit_log` (local
  only; no third-party analytics).

### Association directories (`/exim/directories`)

A curated catalog of **23** public, product/association-specific directories
spanning every exporting commodity (rice, pulses, red chilli, spices, guar gum,
tea/coffee, marbles, insulated wires, nuts/bolts, barriers, towels/bedsheets,
T-shirts/carpets) — APEDA Exporter's Directory, FIEO, Spices Board trader
directory, USA Rice, Pulses UK, Dubai Chamber, etc.

- Each entry is labelled with its access model (`public-search`,
  `public-table`, `public-list`, or `members-only`). **Members-only directories
  such as ASTA are never fetched**: extraction returns a clear blocked message
  and suggests the public contact page instead.
- **Extract** fetches the entry page plus a few same-origin directory-looking
  links (robots.txt-respecting via `lib/fetch.mjs`), parses list/table/card/
  JSON-LD layouts, decodes obfuscated addresses, and runs rows through the
  admission gate. In an offline sandbox where nothing can be fetched, a bundled
  sample member list is shown, clearly labelled as sample and never imported.
- Custom public URL extraction is also supported (paste any public member list).

### API

- `GET /api/exim/directories?q=&commodity=&scope=&access=`
- `POST /api/exim/directories/extract` (`{entryId | url, maxPages}`; 422 for
  members-only)
- `POST /api/exim/tools/bulk-verify`, `POST /api/exim/tools/bulk-find`
- `POST /api/exim/tools/organic-leads` (`{text, import, sourceUrl, industry}`)
- `POST /api/exim/tools/decode-emails`, `POST /api/exim/tools/mask-emails`
- `GET /api/exim/tools/usage`

### Navigation and cookie-less sessions

- The header is organised by **user journey** (Lead extraction → Buyer
  intelligence → Trade hub → Connections) with a step bar per journey
  (Trade hub and Connections use their own section tabs instead).
- On small screens the tabs fold into a **hamburger menu** (`<details class="navdrawer">`)
  that lists every category as an accordion: each category (`<details class="navgroup">`)
  expands its pages on title click and closes the other categories, the category
  containing the current page starts open, every item has an inline icon + text
  label, and the profile block (name, email, theme toggle, Sign out) sits on top.
  It works without JavaScript via native `<details>`; `public/nav.js` adds the
  exclusive-open fallback for browsers without `name` on `<details>` and Escape
  to close. No dead items, no JS-only menu.
- Embedded previews without third-party cookies keep their session: links and
  redirect `Location` targets are rewritten with the session token, query
  separators are never mangled (`&amp;` → `&` before re-escaping), and an
  existing token is not duplicated.

## Design system

The interface is a small, dependency-free system documented in
[`docs/design-audit.md`](docs/design-audit.md) (research notes, heuristic
evaluation, and the change list). In short:

- **Token tiers** in `public/styles.css`: primitive palette → semantic roles
  (`--surface`, `--text-muted`, `--border-input`, `--focus-ring`, `--ok/-warn/-bad`)
  → scales for spacing (4px base), type, radius, shadow, duration. No raw hex
  outside `:root`.
- **Accessibility**: WCAG 2.2 AA contrast on every text and UI pairing (input
  borders and focus ring ≥ 3:1), a `:focus-visible` ring on every interactive
  element, `scroll-margin-top` under the sticky bar, a skip link, `aria-current`
  on the active nav item, real `<nav aria-label="Breadcrumb">` breadcrumbs,
  `scope="col"` on table headers, and labelled filter controls.
- **States**: skeletons for loading, distinct first-use vs filtered-empty vs
  error states, and removable active-filter chips with a "Showing X of Y"
  count on both lead tables.
- **Client behaviour**: no blocking `alert()`; inline `role="alert"` errors,
  `aria-busy` on optimistic status changes, and `prefers-reduced-motion`.
- **Dark theme**: all primitives are OKLCH, semantic tokens live in `:root`
  and `:root[data-theme="dark"]` (inside `@media screen`, so print stays
  light); `public/theme.js` follows the OS preference until you toggle.
- **Components with contracts**: native `<dialog>` confirmation
  (`public/confirm.js`, `LFConfirm()`), sortable table headers with
  `aria-sort` and URL state (`?sort=&dir=`), `aria-invalid` +
  `aria-describedby` on auth fields, paired `-fg` surface tokens and a
  single `--radius-base` that derives the radius scale.

`test/ui.test.mjs` guards these invariants (token tiers, contrast ratios, no raw
hex outside `:root`, focus ring, skip link, filter chips, scoped headers).

## Project layout

```
src/            server, views, views for EXIM / trade / connectors, routes (exim, trade, connector), config, lib (db/http/auth/jobs/fetch/export/security/url, connectors), extractors, providers, lib/exim (taxonomy, scoring, normalize, crm, importers, discovery, enrich, runs, demo, tools, associations, bulk)
public/         styles.css (design tokens + light/dark components), app.js, exim.js, theme.js, confirm.js (vanilla client)
fixtures/       26 offline demo payloads across all provider shapes + EXIM fixtures
test/           node:test suites — extract, export, api, exim, trade, connectors, ui (boots real server, temp SQLite)
scripts/seed.mjs  demo account + sample extraction + EXIM demo buyers
docs/           design-audit.md (UI research, heuristic evaluation, design-system changes)
```

## License

MIT

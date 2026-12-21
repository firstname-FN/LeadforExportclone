# LeadForge — Responsive UI/UX audit & end-user journey map

**Date:** 2026-12-19
**Scope:** every page rendered by `src/views.mjs`, the EXIM add-on views, the trade-hub views and the two client-rendered tables in `public/app.js` — checked at 320 / 375 / 414 / 640 / 768 / 890 / 1024 / 1280 px.
**Trigger:** user-reported defects on mobile/tablet (screenshots attached to the report): a crammed top menu at ~890px, a table header painting on top of the first data rows, and a journey-bar label floating over the grid.

---

## 1. What was wrong (evidence, not impressions)

| # | Symptom in the screenshot | Root cause | Severity |
|---|---|---|---|
| 1 | Table header (`Fixture / Input / Type`) sits **over the first data rows**; rows underneath are unreadable and unclickable | `.table-wrap { overflow-x: auto }` makes the wrapper the sticky scrollport, while `table.data th { position: sticky; top: var(--topbar-h) }` offsets the header by 62px from *that* scrollport's top edge — i.e. 62px down, exactly over the first rows. This reproduces at **every width above 640px**, on every table in the app. | High |
| 2 | Top bar crammed at ~890px: brand + 3 journey tabs + theme toggle + Sign out + Menu toggle all on one line | `.mainnav` was only hidden at ≤1024px, `.usermenu` only at ≤640px, so in the 641–1024 band the tabs, the account menu **and** the drawer toggle rendered together. `.topbar` was a non-wrapping flex container with no `min-width: 0`, so the row overflowed horizontally instead of shrinking. | High |
| 3 | Journey-bar label ("Lead extraction") stray over the table grid | `.journey-label` is `white-space: nowrap` and only hidden at ≤640px; in the 641–1024 band it shares one non-wrapping scroller with 10 EXIM step links and gets pushed out of the visible strip. | Medium |
| 4 | `/demo` table: 35 rows, duplicated payloads (`apollo` and `apollo-contacts` are the same fixture), `demo://…` mono cells that cannot wrap | Table-only layout, no card fallback, no `data-label`, and `listFixtures()` returns one row per alias rather than one per payload. | Medium |
| 5 | Stat tiles orphaned on the last row at intermediate widths | `.stat-grid / .features / .source-grid / .checks` used `minmax(170–300px, 1fr)` without `min(100%, …)`; e.g. `minmax(300px, 1fr)` forces a **300px floor** on a 320px screen and the grid overflows the viewport. | Medium |
| 6 | A code fix appears not to take effect until a hard refresh | Static assets were served `cache-control: public, max-age=300` with no content hash and no ETag, so browsers/preview iframes re-used a stale `styles.css` against new markup. | Medium |
| 7 | Wide tables (10 cols) simply clip off-screen on a phone with no affordance | `.table-wrap` had no keyboard access, no scroll hint, and the phone breakpoint only reset `position: sticky`. | Medium |
| 8 | Client-rendered tables (`/dashboard` jobs, `/jobs/:id` leads) had `<th>` without `scope="col"` and no responsive treatment | `public/app.js` built them as bare `<table class="data">`. | Low |

**Not the cause (checked and ruled out):** stale CSS alone (the server already returned the current bytes; curl byte-compared), unbalanced CSS braces, an injected third-party stylesheet, or a mismatched `viewport` meta (the meta tag was correct).

---

## 2. Patterns chosen — and why (research notes)

The fix follows established responsive-table guidance rather than ad-hoc CSS:

| Pattern | Where it applies  
|---|---|
| **Stacked / card rows** with `td[data-label]::before { content: attr(data-label) }` | Tables with ≤7 columns that are read row-by-row (leads, jobs, demo fixtures, EXIM KPIs, buyer lists). Standard breakpoint **640px** (industry range is 600–960px). |
| **Contained horizontal scroll** with a focusable region | Tables that must stay comparable column-by-column at 641–1024px. The wrapper is `role="region" tabindex="0"` with an `aria-label` describing the scroll, satisfying WCAG 2.1.1 (keyboard). |
| **Real header pinning** | `position: sticky; top: 0` *inside* the wrapper's own scrollport (never an offset derived from page chrome). Pinning is only meaningful when the wrapper is a 2D scroller; for a horizontally-scrolling wrapper the header simply scrolls with the content. |
| **Header becomes a compact control strip on phones** | When the `<thead>` holds sort links or a select-all checkbox those controls stay reachable in a one-line horizontally scrollable strip; plain column headings are visually clipped but **kept in the accessibility tree** (never `display: none`). |
| **Explicit ARIA roles on the stacked table** | Changing `display` on table elements strips their implicit roles in several browsers, so `role="table" / "rowgroup" / "row" / "columnheader" / "cell"` are spelled out on every annotated table. |
| **`min(100%, Npx)` in every `minmax()` grid track** | Prevents any single-column grid from forcing a floor wider than the viewport (320px budget). |
| **Content-hashed asset URLs + ETag/304** | `styles.css?v=<sha256:10>`, `theme.js?v=…`, `app.js?v=…`; versioned URLs are `immutable`, bare URLs are `no-cache` with `ETag` → 304 on revalidation. New markup can never run against old CSS again. |
| **Drawer-collapsed account menu at ≤1024px** | The inline `.usermenu` (theme toggle + Sign out) is hidden in the <900px band because the drawer already renders both actions; the drawer toggle is always reachable at the right edge. From 900px up, the tab bar returns and the account name is hidden so the header stays on one line. |

Sources consulted for the pattern choices:

- CSS-Tricks / css.dev, *Sticky not working* — an `overflow` ancestor other than `visible`/`clip` becomes the sticky scrollport; a table header inside an `overflow-x:auto` wrapper must use `top: 0`, and `position: sticky` belongs on `th` cells (not `thead`/`tr`), with `border-collapse: separate` so borders do not detach.
- Reproducible real-world reports of the identical defect: `dachapply#73`, `AICSPortal#29` (an offset derived from page chrome inside an `overflow-x-auto` wrapper overlaps rows by exactly the offset at every scroll position) and `site-publisher#109`, `formula-1-data#138` (same class of bug; `overflow-y: clip` as an alternative when page-level sticky is wanted).
- Responsive data-table pattern surveys — timgraf.com *Responsive data tables patterns that work on small screens*, emviui.com *Responsive table design for mobile interfaces*, wpdatatables.com *How to make a table responsive* — stacked/card layout for short-value 3–6 column tables, contained horizontal scroll for comparison-heavy tables, 768px as the usual breakpoint.
- Accessibility guides — Accessibility Tips *Accessible tables and data*, Accessibility.build *Accessible data tables* — `data-label` + `::before` pattern; **do not `display: none` the header row** (screen readers lose the column context); add explicit roles when `display` is changed; sort controls should be real labelled buttons/links, not tiny clickable header cells; touch targets ≥44px.

---

## 3. What was changed

### CSS (`public/styles.css`)

1. `table.data th { position: sticky; top: 0; z-index: 2 }` — header pins to the top of its own scroll wrapper (was `top: var(--topbar-h)`).
2. `.topbar { min-width: 0 }` plus `.topbar > * { min-width: 0 }` and `.brand { flex: 0 0 auto }` — the bar shrinks instead of overflowing.
3. `@media (max-width: 1024px)`: `.topbar-app .usermenu { display: none }`, `.navdrawer { margin-left: auto }`, `.usermenu .who { display: none }`, `.journey-label { display: none }`, tightened padding.
   `@media (min-width: 900px) and (max-width: 1024px)`: the journey tabs return (`display: flex`) and the drawer toggle hides, since the tabs + brand + icon-sized account actions fit that band. Below 900px the drawer takes over.
4. `@media (max-width: 640px)`: the whole stacked-card block for `table.data[data-stack="1"]` — cards with `td::before { content: attr(data-label) }`, the header row turned into a compact control strip (or clipped-but-present when it has no controls), and `display: block` on table sections paired with explicit roles.
5. `.journeybar` gains `scroll-snap-type: x proximity`, `overscroll-behavior-x: contain`, a right-edge fade, and 34px step targets (44px at ≤640px).
6. Grid tracks never force a floor wider than the viewport (`min(100%, Npx)` was the earlier cap; card grids are now fixed equal tracks, see §3.1).
7. New `.demo-group` / `.demo-grid` / `.demo-card` grid for the demo page.

### 3.1 Card-grid pass (even rows, equal heights, flush right edges)

The first pass capped auto-fit tracks but still let `repeat(auto-fit, …)` stretch a
lone trailing card to full width and left rows ragged at intermediate widths.
Card grids now use a **fixed number of equal tracks** (`repeat(N, minmax(0, 1fr))`)
per breakpoint, with count-aware `:has()` rules so the track count matches the
cards actually rendered:

| Grid | ≥1025px | ≤1024px | ≤760px | ≤640px |
|---|---|---|---|---|
| `.features` (home) | 4 (3 or 2 cards match the count) | 2, last odd card spans | — | 1 |
| `.stat-grid` | 4; 5 cards → one 5-up row, 3/6 → 3-up, 2 → 2-up | 2, last odd card spans | — | 2, last odd card spans |
| `.source-grid` (sources / directories / trade / connections) | 3; trailing 2 cards span 2 tracks, trailing 1 spans the row; 2, 4, 10 cards → 2 columns | 2, last odd card spans | — | 1 |
| `.choice-grid` (providers) | 3 (4 cards → 2×2) | 2 | — | 1 |
| `.demo-grid` | 4; 10 → 5×2, 14 → 4 cols with the last two cards spanning 2 tracks each, 3 → 3-up | 2, last odd card spans | — | 1 |
| `.connector-steps ol` | 3 | 3 | 1 | 1 |

Card boxes stretch to their row (`height: 100%`, `min-width: 0` so a long word can
never widen a column), the last block inside a `.source-card` is pinned with
`margin-top: auto` so action rows line up across a row, and `.connector-card`
actions form an even 2×2 button grid. `.two-col` is now `repeat(2, minmax(0, 1fr))`
with `align-items: stretch` so paired panels are identical width and height, and
stacks to one column at ≤900px. `.checks` stays an `auto-fill` grid (labels, not
cards). The Connections block no longer redefines shared utilities (`.mini-list`,
`.error-cell`, `.tiny`, `.center`, `.field-label`, `.hint`) — those rules were
duplicated globally in the previous pass and broke list layouts elsewhere.

### Server (`src/lib/tables.mjs`, new)

`annotateTables(html)` runs over every HTML response (pages, auth pages, 404):

- For each `<table class="… data …">`: reads the header labels (expanding `colspan`, stripping tags/entities), then adds `data-label="<heading>"` to every body cell and `role="cell"` to all body cells.
- Adds `role="table"`, `data-stack="1"` and `data-stack-head="controls|plain"` to the `<table>`; `role="rowgroup"` to `<thead>`/`<tbody>`; `role="row"` to `<tr>`; `role="columnheader"` to `<th>`.
- Marks the enclosing `.table-wrap` as `stackable`, and when the table has ≥5 columns also gives it `role="region" tabindex="0" aria-label="Data table — scroll horizontally for more columns"`.
- **String-based, not a DOM round-trip**: entities like `&amp;` in sort links stay byte-identical, so all pinned markup assertions continue to hold.

### Views

- `demoPage` (`src/views.mjs`): deduplicates fixtures by source file (`canonicalFixtures`) — 35 aliases → **27 payloads** — and renders three groups (JSON API / HTML pages / Files) as a card grid with run buttons, fixture counts in a stat grid, and the raw table kept in a `<details>` disclosure.
- `layout()`: asset URLs now carry content hashes via `assetUrl()`.

### Hamburger menu (`src/views.mjs`, `public/nav.js`, `public/styles.css`)

- Each journey category is now a `<details class="navgroup" name="navgroup">` accordion inside the drawer; the category that owns the current page is rendered `open`. Every item carries an inline stroke SVG icon (`NAV_ICONS`, `aria-hidden`) and a text label. The drawer opens with a profile block (avatar initials, user name, email, theme toggle) and closes with a full-width Sign out button.
- `public/nav.js` (deferred, `?v=` hashed) provides the exclusive-open fallback for browsers without `name` on `<details>`, closes the drawer on Escape, and resets it when the viewport grows past 1025px.

### Client (`public/app.js`)

- Dashboard jobs table and job leads table: `scope="col"` on every header, `data-label` on every cell, `data-stack="1"`, `role="region" tabindex="0"` on the wrapper.

### Assets (`src/lib/assets.mjs`, new; `src/lib/http.mjs`)

- `assetUrl()` appends `?v=<sha256[:10]>` to `styles.css`, `theme.js` and every page script.
- `serveStatic()` sends `ETag`, answers `If-None-Match` with **304**, sets `no-cache` for bare URLs and `public, max-age=31536000, immutable` for `?v=` URLs. HTML stays `no-store`.

---

## 4. End-user journey map

Four journey categories: Lead extraction, Buyer intelligence and Trade hub have a step bar under the header; Connections uses its own section tabs. The hamburger menu lists all four as accordions. "Phone" = the stacked/flat behaviour at ≤640px; "Tablet" = 641–1024px (drawer nav below 900px, contained scroll at every width).

### 4.1 Lead extraction — paste a link, get leads, export

| Step | Route | What the user does | Phone behaviour | Tablet behaviour | State handled |
|---|---|---|---|---|---|
| 1. Land | `/` | Reads the value prop, sees "no payment, no credits", "Create your free account" | Single-column hero, features 1-up, sources wrapped as chips | Features 2–3-up; drawer not shown (signed out shows Sign in / Create account) | Signed-in vs signed-out CTAs |
| 2. Sign up / in | `/register`, `/login` | Creates a free account | Auth card full-width, field errors marked `aria-invalid` + linked | Same, centred at 420px | Error banner `role="alert"`; throttled 429 message |
| 3. Dashboard | `/dashboard` | Pastes URLs / JSON / CSV / vCard, presses **Extract leads** | Form stacks; stat tiles 2-up; jobs table stacks into cards | Stat tiles 4-up; jobs table scrolls inside its wrapper; drawer holds nav + theme + Sign out | First-use empty state (explains what to paste), job status badges (queued/running/completed/partial/failed) |
| 4. Job progress | `/jobs/:id` | Watches the job, reviews extracted leads | Leads table as cards, each value labelled | Table scrolls horizontally, wrapper focusable; progress summary above | Running vs completed vs partial vs failed; no-leads-yet state |
| 5. Leads list | `/leads` | Searches, filters by source, sorts a column, bulk-deletes, exports CSV/JSON | Filter bar stacks; sort controls remain as a one-line strip above the cards; Export buttons wrap | Filters inline; sortable headers in a horizontally scrollable table | Filtered-empty state ("No leads match these filters" + Clear filters) vs first-use empty; active-filter chips; result count `aria-live` |
| 6. Lead detail | `/leads/:id` | Checks the evidence trail for a field | Key/value pairs stack 1-up | Two-column layout, gap increased | — |
| 7. Export | `/api/export?format=csv\|csv-evidence\|json` | Downloads | n/a | n/a | — |
| 8. Sources & demo | `/platforms`, `/demo` | Confirms their source is recognised; runs an offline fixture without a network | Source cards 1-up; demo cards 1-up (230px min → one column at 320px) | Cards multi-column; the raw fixture table lives in a disclosure | Demo runs only when signed in; sign-in prompt otherwise |

### 4.2 Buyer intelligence (EXIM CRM) — `/exim`

| Step | Route | What the user does | Phone behaviour | Tablet behaviour |
|---|---|---|---|---|
| 1. CRM overview | `/exim` | Reads the month's KPIs, benchmarks, shortfall | Stat tiles 2-up; KPI/shortfall tables stack into cards | Two-column panels collapse at ≤900px; tables scroll if 5+ columns |
| 2. Buyers list | `/exim/leads` | Filters by tier/region, sorts, changes CRM status | Cards; status select stays usable; sort strip above | Scrollable table; stale sort key ignored |
| 3. Manual run | `/exim/run` | Starts an on-demand search over free public sources | Form stacked | Same |
| 4. Run history / report | `/exim/runs`, `/exim/runs/:id` | Audits what a run admitted, why rows were rejected | Cards | Scrollable table |
| 5. Import | `/exim/import` | Uploads CSV, maps columns, drafts buyers | Stacked upload + mapping | Same |
| 6. Lead tools / Bulk tools | `/exim/tools`, `/exim/tools/bulk?tab=verify\|find\|organic\|usage` | Verifies emails, fingerprints a domain's email pattern, decodes obfuscated addresses | Tabs scroll horizontally (`.trade-tabs`); forms stack; results as cards | Tabs inline |
| 7. Directories | `/exim/directories` | Browses 23 trade associations, filters by commodity, extracts public member lists | Card list; each card has an honest access label (extractable vs login-only) | Multi-column cards |
| 8. Saved lists / Sources & rules | `/exim/lists`, `/exim/sources` | Re-uses a saved filter; reads the inclusion/exclusion rules | Stacked lists | Same |

### 4.3 Trade hub — `/trade`

| Step | Route | What the user does | Phone / Tablet behaviour |
|---|---|---|---|
| 1. Overview | `/trade` | Sees the hub's four sections and saved lookups | Cards 1-up on phone |
| 2. FTA & tariffs | `/trade/fta` | Looks up a rate | 4-column table → cards on phone |
| 3. Embassies & missions | `/trade/missions` | Finds a trade mission | Card list |
| 4. Directories & associations | `/trade/directories` | Finds an association | Card list |
| 5. Events & tenders | `/trade/events` | Scans upcoming events | Card list |
| 6. My saved & lookups | `/trade/my` | Re-opens a saved Comtrade lookup | Card list; section tabs scroll horizontally |

Cross-cutting across all journeys:

- **Navigation**: ≥1025px = 4 journey tabs + account name + theme + Sign out; 900–1024px = same tabs with the account name hidden; 641–899px = hamburger menu (accordion); ≤640px = brand + Menu only. The hamburger menu is a native `<details class="navdrawer">` containing an accordion of `<details class="navgroup">` categories — **one category open at a time**, the category holding the current page starts expanded, clicking a title toggles it and closes the others (`name="navgroup"` exclusive accordion + `public/nav.js` fallback), each of the 23 pages has an inline SVG icon and a text label, and the profile block (initials avatar, name, email, theme toggle) sits above with Sign out below. The panel is `position: absolute` under the header with its own scroll, so it never pushes content, and Escape closes it returning focus to Menu.
- **Theme**: `theme.js` runs before the stylesheet to avoid a flash; the toggle is a real `button[aria-pressed]`; dark tokens are guarded to `@media screen` so print stays light.
- **Assets**: hashed URLs mean a deploy is picked up on the next request without a hard refresh; the unversioned fallback revalidates by ETag.

---

## 5. Remaining findings (audited, not fixed in this pass)

| Finding | Severity | Recommendation |
|---|---|---|
| `/exim/leads` carries 10 columns, so the phone card shows a long list per buyer | Low | Consider a condensed phone card showing only Company, Score and Status, with a "Show more" disclosure for the rest |
| Touch targets on `.btn.small` / `.chip-btn` remain 30px / 26px by design (design-audit.md pins them) | Low | Raise to 44px **inside** `@media (pointer: coarse)` only, so mouse-targeted desktop density is unchanged |
| Filter-bar selects drop to `flex: 1 1 140px` at ≤640px, so a long source name truncates | Low | Acceptable; placeholders carry the meaning |
| The journey bar relies on scroll-snap + an edge fade; a scroll-shadow that disappears at the end would be more explicit | Low | Add `scroll-driven` animation once browser support is broad enough |
| No automated screenshot regression (no headless browser is installed in this environment) | Medium | Add Playwright/`@playwright/test` in CI with snapshots at 375 / 768 / 1024 so the layout regressions above cannot return silently. Current verification is CSS assertions + rendered-HTML inspection (`test/ui.test.mjs`, `test/bulk.test.mjs`) |

---

## 6. Verification performed

- Unit/integration suite: **141/141** passing (`node --disable-warning=ExperimentalWarning --test test/*.test.mjs`).
- New regression tests in `test/ui.test.mjs`:
  - no `top: var(--topbar-h)` on sticky table headers; `top: 0` present;
  - stacked cards + explicit roles + `role="region" tabindex="0"` on wide tables;
  - demo fixtures deduplicated to one card per payload;
  - asset URLs are content-hashed / unversioned bare URLs are `no-cache` with ETag→304;
  - no `minmax(Npx, 1fr)` without `min(100%, …)`; `.usermenu` hidden at ≤1024px; journey bar snaps.
- Rendered-HTML inspection over `/demo`, `/leads`, `/exim/leads`, `/dashboard`, `/exim`: every `table.data` got the expected `data-label`/`role` attributes; a linkedom comparison found **0 row/column mismatches** after annotation; 342/380 cells labelled on `/leads` (the remaining 38 are the checkbox column, correctly unlabelled).
- Live server: `/demo` 200 with hashed `styles.css?v=…`, unversioned `styles.css` returned `no-cache` + `ETag`, `If-None-Match` → **304**, versioned URL → `max-age=31536000, immutable`.

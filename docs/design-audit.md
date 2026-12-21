# LeadForge UI/UX — Research, Heuristic Audit & Design-System Plan

**Scope:** the existing LeadForge portal (landing, auth, dashboard, job, leads, lead detail, sources, demo) and the EXIM CRM add-on (dashboard, buyers list, buyer detail, manual run, run history, run report, import, sources).
**Rule for this pass:** stay inside the current design and layout structure. Improve the *system* (tokens, states, semantics, accessibility, wording), not the information architecture or the visual identity (blue/slate palette, Inter stack, card-on-light-bg, 1200px content column).

---

## 1. What modern design systems actually do (research notes)

Sources: W3C Design Tokens Community Group Format Module 2025.10 (first stable spec, 28 Oct 2025); Material Design 3 reference/system/component token tiers; IBM Carbon color page; Shopify Polaris component + content guidelines; GOV.UK Design System "When to use / When not to use"; US Web Design System documentation pattern; Nielsen Norman Group's 10 usability heuristics and 0–4 severity scale; WCAG 2.2 AA (1.4.3 contrast, 1.4.11 non-text contrast, 2.4.7/2.4.11 focus visible & unobscured, 2.5.8 target size 24px, 3.3.1/3.3.3 error identification & suggestion, 4.1.3 status messages); dashboard practice guidance (progressive disclosure, states-per-component, sticky headers, right-aligned numbers, saved filters in URL, active-filter chips, skeleton for >1s loads, explicit empty vs filtered-empty vs error states).

Distilled rules that drive the audit below:

| # | Principle | Practical test |
|---|---|---|
| R1 | **Three token tiers** — primitive (palette, scale) → semantic (role: `surface`, `text-muted`, `danger`) → component (rare). Components consume semantic tokens only. | No hex values or magic pixel sizes outside `:root`. |
| R2 | **Semantic names, never appearance names** — `color-text-muted`, not `gray-600`; state lives in the token (`action-bg-hover`), not in a hard-coded pseudo-class value. | A rebrand or dark theme is a `:root` edit only. |
| R3 | **Small, opinionated scales** — 4px spacing base with 6–10 steps, 6–8 type sizes, 3–4 radii, 2–3 shadows, 3–4 durations. | Count distinct values in the stylesheet. |
| R4 | **Every text pairing meets WCAG AA** — 4.5:1 normal text, 3:1 large text; **UI component boundaries & focus rings need 3:1** (1.4.11). Muted text on tinted backgrounds is the usual miss. | Run the contrast matrix over every token pair actually used. |
| R5 | **Focus is a first-class state** — `:focus-visible` ring with ≥2px width and ≥3:1 contrast, never `outline: none` without replacement; sticky header must not hide a focused element (2.4.11 → `scroll-margin-top`). | Tab through every page. |
| R6 | **Targets are ≥24×24 CSS px** (2.5.8); small icon/text buttons are the common failure. | Measure `.btn.small`, nav links, inline actions. |
| R7 | **Errors next to the problem, in plain language, with the fix** (3.3.1/3.3.3) and no blame; status changes announced with `role="status"` / `aria-live` (4.1.3). | Submit bad states; re-read the copy. |
| R8 | **Every data component has designed states**: loading (skeleton, not a spinner for >1s), first-use empty, filtered-empty (with a way to relax the filters), error (with retry), partial/stale. Empty ≠ filtered-empty. | Look for "No data" one-liners. |
| R9 | **Progressive disclosure** — 3–5 headline metrics up top, breakdowns below; details on their own surface. Tables expose only the columns needed for the task; actions ≤3 stay inline. | Count data points on the first screen. |
| R10 | **Recognition over recall** — active filters visible as removable chips, saved state in the URL, consistent nav/terminology, breadcrumbs on detail pages. | Re-open a filtered URL; check what it shows. |
| R11 | **Content is interface** — Polaris/Carbon style: sentence-case labels, specific verbs ("Extract leads", "Start manual run"), empty states that say *why* + *what next*. | Read every empty state: does it name the cause and the next action? |
| R12 | **Restraint in motion** — durations 120–240ms, respect `prefers-reduced-motion`; motion only to confirm a change. | grep `@keyframes`, `animation`, `transition`. |

---

## 2. Audit of the current UI (evidence-based)

Measured against the rules above on the actual stylesheet and templates.

### 2.1 Tokens (R1–R3)

| Finding | Evidence | Severity |
|---|---|---|
| Only a flat 1-tier variable list (`--bg`, `--surface`, `--primary`…). Semantic *roles* exist for colour but there are no primitive ramps, no spacing, type, radius, shadow or motion tokens. | `public/styles.css` `:root` (lines 1–20) | 2 |
| 22 distinct hard-coded hex values outside `:root` (`#bfdbfe`, `#bbf7d0`, `#fecaca`, `#fde68a`, `#14532d`, `#a7f3d0`, `#166534`, `#1e40af`, `#5b21b6`…). | `grep '#[0-9a-f]' styles.css` after line 30 → 22 uniques | 3 |
| 15 distinct font sizes (`.68rem` … `.95rem` + 5 one-offs). | `grep font-size` → 25 declarations, 15 values | 2 |
| 7 distinct radii (`5,6,7,8,9,10,12,16px + 999px`). | `grep border-radius` | 2 |
| 19 distinct padding pairs — no spacing scale. | `grep padding` | 2 |
| No shadow tokens beyond a single `--shadow`; 2 different shadow depths are used but not named. | `--shadow` only | 1 |

### 2.2 Colour contrast (R4)

Contrast matrix over the token pairs actually used — **23 / 27 pass**:

| Pair | Ratio | Required | Result |
|---|---|---|---|
| `--muted` on `--bg` (`#64748b` on `#f5f7fb`) | **4.44** | 4.5 | **FAIL** — subtitles/footers on page background |
| Input border `--border-strong` on white | **1.48** | 3.0 (1.4.11) | **FAIL** — form fields have no visible boundary for low-vision users |
| Card border `--border` on white | 1.23 | — (decorative) | ok as decorative |
| `--muted` on `--surface` | 4.76 | 4.5 | pass (0.26 margin — fragile) |
| `--primary` link on `--surface` | 5.17 | 4.5 | pass |
| white on `--primary` button | 5.17 | 4.5 | pass |
| `--ok`/`--warn`/`--bad` on their soft bg | 4.51–5.30 | 4.5 | pass |
| Tier A–D badges, channel chips, alert variants | 5.21–8.30 | 4.5 | pass |

Also: **no 3:1+ boundary on inputs/selects/checkboxes**, and `:focus` uses a 2px `#bfdbfe` ring (≈1.4:1 on white) — fails 1.4.11 *and* 2.4.7 for keyboard users.

### 2.3 Focus, targets, motion (R5, R6, R12)

| Finding | Evidence | Severity |
|---|---|---|
| Focus style is only `input:focus, select:focus, textarea:focus { outline: 2px solid #bfdbfe }`. **Buttons, links, nav items, chips have no visible focus style.** Ring colour is ~1.4:1 on white. | `styles.css:169` | 3 |
| Sticky `.topbar` (62px) will obscure focused elements when tabbing (2.4.11) — no `scroll-margin-top`. | `.topbar { position: sticky; top: 0 }`, no scroll-margin | 2 |
| `.btn.small` padding `.3rem .65rem` with `.82rem` text → height ≈ **27px desktop, borderline at 200% zoom**; `.chip-btn` is ≈24px but the gap between quick-fill chips is `.35rem` (5.6px) so the 24px-circle spacing rule is marginal; `.check input` inherits a 13px checkbox with no label padding — target passes only via the wrapping label. | `styles.css` buttons/chips | 2 |
| Infinite `@keyframes pulse` on `.status-badge.live` with no `prefers-reduced-motion` guard. | `styles.css:116-117` | 1 |
| Transitions only on `.btn`; no shared duration/easing tokens. | `styles.css` | 1 |

### 2.4 States: loading, empty, filtered-empty, error (R8)

| Surface | Current state | Gap | Severity |
|---|---|---|---|
| `/exim/leads` filtered to 0 results | `No buyers match these filters yet. Run discovery or import a portal export to fill the CRM.` | Conflates **filtered-empty** with **first-use empty**; no "Clear filters" action, no mention of which filter caused it. | 3 |
| `/leads` filtered to 0 | `No leads match. Run an extraction →` | Same conflation; no clear-filter action. | 2 |
| Dashboard "Recent leads" / "Jobs" | One-line `<p class="empty">` | No illustration/ghost of the populated state, no direct CTA button. | 2 |
| `/exim` carry-over / recent runs | One-liners with a link | Acceptable; could carry the same treatment. | 1 |
| `/exim/runs/:id` failed run | Renders `summary.note` + `source errors` | OK; no retry link. | 1 |
| Job page while running | Text "Loading leads…" | No skeleton; a spinner/text swap causes layout shift. | 2 |
| Any async failure in `app.js` / `exim.js` | `alert(err.message)` for delete failures; `setStatus` for forms | `alert()` blocks and is not announced politely; delete has no inline error recovery. | 2 |
| Forms (`/exim/import`, `/exim/run`, `/exim/leads/:id` update) | Redirect + banner (good), but no per-field validation summary | Import errors appear only as a top banner. Acceptable for this pass; step toward field-level later. | 1 |

### 2.5 Recognise, don't recall (R10) and semantics (R7)

| Finding | Evidence | Severity |
|---|---|---|
| `/exim/leads` filters: active filters are **invisible as chips** — the user only sees them in the form controls; when they scroll the table, nothing says "filtered". | `exim-views.mjs:78-93` | 3 |
| `/leads` search + source select: same — no "Showing N of M · filtered by …" line. | `views.mjs:326-333` | 2 |
| Filter form controls have **no accessible name**: `<select name="tier">`, `<select name="region">`, `<input type="search" name="q">` rely on the first `<option>`/placeholder. | `exim-views.mjs:81-87`, `views.mjs:327-328` | 3 |
| Table headers are not `scope="col"`; no `caption`/`aria-label` on `.data` tables. | all tables | 2 |
| Nav: 6 items, no skip-link to `<main>`; `<main>` has no `id`; active item marked only by colour (no `aria-current="page"`). | `views.mjs:15-25` | 3 |
| No breadcrumbs on `/exim/leads/:id`, `/exim/run`, `/exim/import`, `/exim/sources`, `/job/:id` uses a plain "Dashboard / Job #1" crumb but it is not a `<nav aria-label="Breadcrumb">`. | `views.mjs:258`, exim views | 1 |
| Score breakdown on buyer detail is a `<ul>` with no heading level after "Score breakdown"; trade details empty state is prose only. | `exim-views.mjs:150-175` | 1 |
| Auth error: `error` is rendered once (`role="alert"`) but the login form has no `aria-describedby` link or `aria-invalid` on the fields, and the password input has no "show password" affordance. | `views.mjs:127-138` | 2 |
| Delete confirmations use **native `confirm()`** with "Delete this buyer and its activity history?" — browser-dependent, not styled, no undo. | `app.js:237,259,281`, `exim.js:86` | 2 |
| Heading hierarchy: `layout` uses `<h1>` per page correctly, but `.panel > h2` is skipped on pages that use `.page-head h1` then a `.stat` grid (no heading) — acceptable, yet some `.panel` blocks on the landing page use `<h3>` directly under `<h2>`. | `views.mjs:76-99` | 1 |

### 2.6 Code/token hygiene (R1, R2)

| Finding | Evidence | Severity |
|---|---|---|
| `styles.css` mixes EXIM and core styles in one file with **duplicated overrides** (`.alert.ok`/`.alert.warn` defined twice; `.pill.ok` etc. only in the add-on block). | `styles.css` lines 100-104 vs 262-268 | 2 |
| No single "components" section or table of contents in the stylesheet; selectors are declared where the page was added (core → tables → EXIM), so the cascade depends on file order. | `styles.css` | 2 |
| No print styles (a lead list printed from `/leads` or `/exim/leads` drops the table grid and the nav). | none | 1 |

---

## 3. Heuristic evaluation (Nielsen 0–4)

| # | Heuristic | Finding | Sev | Fix in this pass |
|---|---|---|---|---|
| 1 | Visibility of system status | Active filters not shown; job progress is text-only; run result only after redirect | 3 | Filter chips + "Showing X of Y"; `aria-live="polite"` status regions on every async action; skeleton for tables/jobs |
| 2 | Match with real world | Nav labels "EXIM CRM" / "Buyers run" / "Sources" / "Demo data" mix product jargon; "Filter" button is generic | 2 | Sentence-case, verb-led button labels ("Apply filters"), keep nav names (existing IA); clearer empty-state copy |
| 3 | User control & freedom | No undo on delete; no "Clear filters" from the filtered-empty state; no back link on import result | 2–3 | Filtered-empty gets a "Clear filters" action; delete confirms with inline confirm copy; every result banner links back to where you came from |
| 4 | Consistency & standards | Duplicate `.alert`/`.pill` definitions; focus only on inputs; mixed radii/sizes | 3 | Component-sectioned stylesheet; one token system; focus-visible ring on every interactive element |
| 5 | Error prevention | Import forms accept a file type not checked client-side; run form can be double-submitted by Enter | 2 | Disable submit while running; `accept` list on import; no-JS fallback already present |
| 6 | Recognition rather than recall | Filters only in controls; no quick search hint in the buyers list | 2 | Active-filter chips, `aria-label` on every control, URL preserves filters (already) and chips let you remove one at a time |
| 7 | Flexibility & efficiency | No keyboard "skip to content"; no `aria-current`; table rows only act via "Open →" | 2 | Skip link, `aria-current="page"`, sticky table headers, row link on the first cell (kept) |
| 8 | Aesthetic & minimalist design | Fine overall; one-line empty states read like placeholders, not design | 2 | Designed empty states (icon/text/CTA) — same layout, better content |
| 9 | Help users recognise & recover from errors | `alert()` on delete failure; import results only in a banner; login errors not tied to fields | 2 | Inline `role="alert"` for delete failures; persistent banners (already) + link to fix; auth error `aria-describedby` |
| 10 | Help & documentation | `/exim/sources` exists; `/platforms` exists; login page has no help link; no in-page "how it works" on /leads | 1 | Small contextual help lines (`.hint`) near complex controls; "?" links from import/run to `/exim/sources` |

---

## 4. Design system changes to implement (this pass)

Everything is additive and stays inside the current layout: same top bar, same 1200px page shell, same card/panel grammar, same blue-slate palette.

1. **Token layer (3 tiers)** in `:root`:
   - primitive scale for the existing palette (`--blue-50…700`, `--slate-50…900`, `--green/amber/red/violet`),
   - semantic roles pointing at primitives (`--surface`, `--surface-raised`, `--surface-sunken`, `--border`, `--border-strong`, `--border-input`, `--text`, `--text-soft`, `--text-muted`, `--action`, `--action-hover`, `--action-soft`, `--focus-ring`, `--ok/-warn/-bad/-info` + `-soft` + `-border`),
   - scales: `--space-1…8` (4px base), `--text-xs…2xl`, `--radius-sm/md/lg/pill`, `--shadow-sm/md`, `--dur-fast/base`, `--ease`, `--container`.
2. **Contrast fixes**: raise `--text-muted` to `#556379` (≥4.5:1 on `--bg` and `--surface-2`), introduce `--border-input: #8a97ab` (≥3:1 on white, WCAG 1.4.11), and use it on inputs/selects/checkboxes so fields have a real boundary.
3. **Focus**: one `:focus-visible` rule for every interactive element (`outline: 2px solid var(--focus-ring); outline-offset: 2px`), `scroll-margin-top: 84px` under the sticky bar, never remove outlines.
4. **Target size**: bump `.btn.small` min-height to 30px, `.chip-btn` to 26px, nav links and status selects to ≥28px; `.check` gets ≥24px line box.
5. **Motion**: `prefers-reduced-motion: reduce` disables the pulse and transitions; transitions moved to `--dur-fast`.
6. **States**: a `skeleton` shimmer class for loading rows; `.empty-state` component (icon + title + explanation + action) replacing bare one-liners; separate **filtered-empty** variant with "Clear filters" (keeps the design, changes the content).
7. **Recognition**: `.filter-chips` strip on `/exim/leads` and `/leads` showing every active filter as a removable chip + "Clear all"; "Showing X of Y" result count.
8. **Semantics/a11y**: skip link, `aria-current="page"` on the active nav item, `<nav aria-label="Breadcrumb">` on detail pages, `scope="col"` on all `<th>`, `aria-label` on every filter control, `aria-live="polite"` + `role="status"` on status lines, `aria-describedby`/`aria-invalid` wiring on auth fields, sticky table headers.
9. **Hygiene**: dedupe the duplicated `.alert`/`.pill` rules into the single component section (remove the duplicated definitions at the end of the file and keep one source of truth ordered: tokens → base → layout → components → utilities → add-on → responsive → print/reduced-motion). Add a light `@media print` block.
10. **Jargon**: "Demo data" stays; button copy becomes verb-led ("Extract leads", "Apply filters", "Start manual run", "Import rows"); empty states name the cause and next step.

Verification for this pass: contrast script re-run must pass **27/27**; stylesheet must have **0** hex colours outside `:root`; all pages render (64 tests + new UI assertions); keyboard order check via markup inspection (skip link first, `aria-current` present).

---

## 5. Implementation record (this pass — COMPLETE)

| Area | Change | File(s) |
|---|---|---|
| Tokens | Rewrote `:root` into primitive → semantic → scale tiers (91 tokens): palette ramps, `--surface/-2/-sunken`, `--border-input`, `--focus-ring`, `--ok/-warn/-bad` + soft/border/text, `--space-1…8`, `--text-xs…2xl`, `--radius-sm/md/lg/pill`, `--shadow-sm`, `--dur-fast/base`, `--ease`, `--topbar-h`, `--container` | `public/styles.css` |
| Contrast | `--muted` `#64748b → #56657c` (4.44 → 5.13 on `--bg`); new `--border-input #7f8ea3` (3.33:1 on white) applied to inputs/selects/textareas/status selects; focus ring `--blue-700` (6.70:1). Re-measured matrix: **27/27 pairs pass** | `public/styles.css` |
| Focus & targets | Global `:where(a, button, input, select, textarea, summary, [tabindex]):focus-visible` ring (2px, offset 2px); `scroll-margin-top` under the sticky bar; `.btn.small` min-height 30px, `.chip-btn` 26px, nav links 32px, `.check` 26px, `.status-badge` 24px | `public/styles.css` |
| Structure | Stylesheet re-sectioned (tokens → base → layout → components → utilities → EXIM → responsive → motion/print), duplicated `.alert.ok/.warn` and `.pill` blocks removed; remaining inline hexes replaced by tokens (only `--conf` custom-property inline style remains, for the confidence bar width) | `public/styles.css`, `src/views.mjs` |
| Motion | `prefers-reduced-motion: reduce` neutralises pulse/shimmer/transitions; durations tokenised | `public/styles.css` |
| Semantics | Skip link first in `<body>`; `<main id="main" tabindex="-1">`; `aria-current="page"` on the active nav section (longest-prefix match so `/exim/leads`, `/exim/import`, `/exim/runs` keep "EXIM CRM" active); `breadcrumb()` helper emitting `<nav aria-label="Breadcrumb"><ol class="crumb-list">` on job, lead, buyer and run-detail pages; `scope="col"` on every `<th>` (server views + client-rendered jobs/leads tables) | `src/views.mjs`, `src/exim-views.mjs`, `public/app.js`, `public/exim.js` |
| Accessible filters | `sr-only` labels (`for` ↔ `id`) for search/tier/region/industry/status/sort on `/leads` and `/exim/leads`; `role="search"` + `aria-label` on both filter forms | `src/views.mjs`, `src/exim-views.mjs` |
| Recognition | Removable active-filter chips (`.filter-chip` links that drop one query param via `URLSearchParams`) + "Showing X of Y" count on both lead tables; "Clear all" shown when any filter is active | `src/views.mjs`, `src/exim-views.mjs` |
| States | `emptyState()` component (icon, title, explanation, action) — first-use vs filtered-empty vs error variants; skeletons for jobs table, job-page leads and dashboard jobs; filtered-empty states offer "Clear filters"; runs/carry-over/buyer-list/runs-history empty states rewritten | `src/views.mjs`, `src/exim-views.mjs`, `public/app.js` |
| Client behaviour | `alert()` removed everywhere → inline `role="alert"` messages, `aria-busy` on status selects with revert-on-failure, retry button for jobs-load error, `data-fill-into` so the dashboard empty-state CTA fills the textarea, delete confirmations reworded and non-blocking errors | `public/app.js`, `public/exim.js` |
| Copy | "Filter" → "Apply filters", "Clear"/"Reset" → "Clear all"; first-use and filtered-empty copy name the cause and the next action | `src/views.mjs`, `src/exim-views.mjs` |
| Print | Light `@media print` block hides chrome/forms/chips, removes shadows, keeps table borders | `public/styles.css` |
| Tests | New `test/ui.test.mjs` (11 tests): token tiers, WCAG AA contrast over 13 text pairings + 3 non-text checks, no raw hex outside `:root`, focus-ring/reduced-motion/target-size rules, single `.alert`/`.pill` definitions, skip link + `aria-current` + breadcrumb + chips + scoped headers + distinct empty states against a live server with seeded buyers, no `alert()` in client JS | `test/ui.test.mjs` |
| Docs | This file + README "Design system" section and updated project layout | `docs/design-audit.md`, `README.md` |

**Verification:** `node --disable-warning=ExperimentalWarning --test test/*.test.mjs` → **75/75 pass** (64 existing + 11 new UI tests). Contrast matrix re-run → **27/27 pass**. Stylesheet raw hex outside `:root` → **0**. Live server smoke: `/`, `/login`, `/register`, `/dashboard`, `/leads`, `/exim`, `/exim/leads`, `/exim/run`, `/exim/runs`, `/exim/import`, `/exim/sources`, `/platforms`, `/demo` all 200; chips render on filtered `/exim/leads?tier=A&q=zzz` (2 chips + filtered-empty state) and `/leads?q=zzz` (1 chip + filtered-empty state); `aria-current` present on every authed page.

**Left for a later pass (deliberately out of scope, recorded so it isn't lost):**
dark-theme values for the new token layer, a modal/undo replacing native `confirm()`, per-field inline validation on the auth/import forms, and column-priority hiding for tables on narrow screens.

---

## 6. Parity pass after the shadcn/ui comparison (COMPLETE)

The comparison in [`design-system-comparison.md`](./design-system-comparison.md) named five gaps worth closing without adopting React. All five are implemented, inside the existing layout, with tests:

| # | Change | What it does | Files |
|---|---|---|---|
| 1 | **OKLCH tokens + dark theme** | `:root` primitives converted from hex to `oklch()`; `:root[data-theme="dark"]` (inside `@media screen` so print stays light) overrides the semantic layer only; all 33 light + 34 dark colour pairings pass WCAG AA (text 4.5:1, borders/focus 3:1). `theme.js` (external file, CSP-safe) resolves stored choice → OS `prefers-color-scheme` → light, follows OS changes until the user chooses, and sets `aria-pressed` on the toggle. Toggle button is in the top bar for signed-in and signed-out states. | `public/styles.css` (§1, §1b), `public/theme.js`, `src/views.mjs` (`themeToggle()`) |
| 2 | **Paired `-fg` tokens** | `--primary-fg`, `--ok-fg`, `--warn-fg`, `--bad-fg`, `--violet-fg`, `--info-soft/-fg/-border`, `--primary-soft-hover`, `--neutral-fg`, `--mark`, `--dialog-backdrop`; component rules no longer reach into palette ramps, so every surface flips correctly in dark. | `public/styles.css` |
| 3 | **Derived radius** | `--radius-base: 10px`; `--radius-sm: calc(base * .6)`, `--radius-lg: calc(base * 1.4)` (shadcn convention: md = base). | `public/styles.css` |
| 4 | **Form field semantics** | Auth page: `novalidate` + labelled inputs (`for`/`id`), `aria-invalid` + `aria-describedby="auth-error"` on the offending field (message → field mapping), error banner has a plain-language lead-in and a "Go to the field ↓" link. | `src/views.mjs` (`authPage`) |
| 5 | **Native `<dialog>` confirm** | `public/confirm.js` exposes `LFConfirm({title, body, confirmLabel})` → Promise, built on `showModal()`, `aria-labelledby`/`aria-describedby`, Esc = cancel, safe action (Cancel) focused by default, backdrop styled with a token. Replaces all four `window.confirm()` calls in `app.js` / `exim.js`; pages load `/confirm.js` before their client script. | `public/confirm.js`, `public/app.js`, `public/exim.js`, `src/views.mjs`, `src/exim-views.mjs` |
| 6 | **Sortable headers with `aria-sort`** | Both lead tables render sortable `<th scope="col" aria-sort="ascending|descending|none">` whose link keeps the current filters. `/leads` gains a whitelisted `sort` key map in `jobs.mjs` (`name, title, company, email, location, platform, created_at`); `/exim/leads` extends `listEximLeads` with `company, score, country, industry, status, last_seen_at, created_at` + `dir`. Unknown keys fall back to `id DESC` (never interpolated). Active sort is a removable chip. | `src/lib/jobs.mjs`, `src/lib/exim/crm.mjs`, `src/server.mjs`, `src/exim-routes.mjs`, `src/views.mjs` (`sortLink`), `src/exim-views.mjs`, `public/styles.css` |

**Heuristic/QA notes**
- Heuristic 3 (user control & freedom) is now stronger: delete confirmation is a real dialog with a named consequence and Cancel focused first.
- Heuristic 5/9 (error prevention/recovery): the password field is marked invalid and the error links straight to it.
- Heuristic 1/6: the sort direction is visible in the header (`aria-sort` + ↑/↓) and in a removable chip.
- Print output is unaffected by dark mode (the dark block is screen-only and `@media print` resets to the light palette).

**Verification:** `node --disable-warning=ExperimentalWarning --test test/*.test.mjs` → **79/79** (75 + 4 new: dark theme toggle, dialog confirm, auth field errors, sorting). `test/ui.test.mjs` now parses OKLCH and re-runs the full contrast matrix for light **and** dark. Live smoke on the demo DB: theme toggle on every authed page, `/theme.js` and `/confirm.js` served, `aria-sort="descending"` on `/leads?sort=company&dir=desc` with a removable "Sorted by company (desc)" chip, `aria-sort="ascending"` on `/exim/leads?sort=score&dir=asc`, bad login marks `#password` invalid with `aria-describedby="auth-error"`, bogus sort keys ignored.

**Still deferred (unchanged):** mobile column-priority hiding (tables scroll horizontally at <640px, headers un-stick), and mapping import-form/run-form server errors to individual fields (auth is done).

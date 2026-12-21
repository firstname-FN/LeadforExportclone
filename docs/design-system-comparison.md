# shadcn/ui (2026, "v3/v4" era) vs the LeadForge design pass

Companion to [`docs/design-audit.md`](./design-audit.md). Same criteria (rules R1–R12, Nielsen 0–4, WCAG 2.2 AA), applied to **shadcn/ui as it exists today** — the thing people usually mean by "shadcn UI 3" is the v3-era site/style system, but the project has moved on: CLI v4 (March 2026), Base UI as the default primitive layer (July 2026), Radix and React Aria as supported alternatives, OKLCH CSS-variable themes, `@theme inline` for Tailwind v4, named presets (Vega, Nova, Maia, Lyra, Mira, Luma, Rhea, Sera), and a registry that can install components from any URL, GitHub repo (incl. private), or local file.

Facts below are from `ui.shadcn.com/docs/theming`, the `shadcn-ui/ui` skills files (`SKILL.md`, `customization.md`), the changelog, and the data-table docs. Contrast ratios were computed from shadcn's published OKLCH values, not estimated.

---

## 1. What shadcn/ui is — and what it is not

| Dimension | shadcn/ui (Oct–Nov 2026) | LeadForge (this repo) |
|---|---|---|
| What it ships | A **copy-in registry** of component source + a CLI (`npx shadcn add`). Not an npm dependency. | Hand-written SSR views + one 27 KB stylesheet. No framework, no build step. |
| Runtime | React (+ Next/Vite/Remix/Laravel), Tailwind v4, `cn` package (since Sep 2026) | Pure Node 22 ESM, zero client framework, only dependency is `linkedom` |
| Primitives / behaviour | Headless lib underneath: **Base UI (default since Jul 2026)**, Radix, React Aria | Native HTML elements + ~150 lines of vanilla JS |
| Components | ~60+ (Button, Card, Dialog, Sheet, Drawer, AlertDialog, Sidebar, Breadcrumb, Data Table, Command, Chart, Sonner/Toast, Skeleton, Spinner, Empty, Field/FieldGroup, InputGroup, ToggleGroup, Badge, Alert, Tabs, Combobox, InputOTP, …) plus AI/chat primitives (Message, Bubble, Trace) | ~25 bespoke classes (btn, panel, stat, pill, status-badge, table.data, filter-chip, empty-state, skeleton, alert, source-card, timeline, tier, ch, checks, …) |
| Theming | `:root` + `.dark` CSS variables in **OKLCH**, semantic `name`/`name-foreground` pairs, `--radius` base with derived `radius-sm…4xl`, mapped via `@theme inline`; `tailwind.cssVariables: false` is the escape hatch | `:root` only: 3-tier tokens (primitive hex ramps → semantic roles → spacing/type/radius/shadow/duration scales), no dark theme yet |
| Distribution | Registry protocol: official registry, namespaced private registries (`registries` map), GitHub repos, URLs, local JSON; MCP server (since v3.0, Aug 2025); `--dry-run` / `--diff` / `migrate` | Single repo, git history |
| Docs model | Per-component pages with Guidelines / Specifications / Code / Accessibility tabs; a `skills/shadcn` rule set for agents | `docs/design-audit.md`, README, and `test/ui.test.mjs` guards |

**The honest summary:** shadcn/ui is a *component distribution and theming system* for React apps. LeadForge is a *product UI* built without React at all. So the useful comparison is not "which is better" but "what does shadcn's system do better, what did our pass adopt, and what does shadcn leave to the app".

---

## 2. Token layer compared (R1–R3)

| Rule | shadcn/ui | LeadForge after this pass | Verdict |
|---|---|---|---|
| R1 three tiers | **Two-and-a-half**: semantic variables (`--background`, `--primary`…) are written *directly as OKLCH literals* — there is no separate primitive palette tier; the derived `radius-*` scale is the only computed tier. | Explicit 3 tiers: hex primitives (`--blue-600`, `--slate-900`, `--green-100`…) → semantic roles (`--surface`, `--text-muted`, `--border-input`, `--focus-ring`, `--ok/-warn/-bad*`) → scales | **LeadForge more explicit**; shadcn simpler, one edit point per role |
| R2 semantic names | Strong: `background/foreground`, `card/card-foreground`, `muted/muted-foreground`, `destructive`, `ring`, `input`; tokens named by job | Same principle (`--surface`, `--text-soft`, `--border-input`, `--ok-soft`…) | **Parity** |
| R3 scales | Colour: complete. `--radius` + 7 derived steps: complete. **Spacing, type, shadow, motion, container: not tokenised** — left to Tailwind utility defaults (`gap-4`, `text-sm`, `shadow-sm`) | Colour, spacing (`--space-1…8`, 4px base), type (`--text-xs…2xl`), radius (`sm/md/lg/pill`), shadow (`sm`, default), motion (`--dur-fast/base`, `--ease`), `--topbar-h`, `--container`, `--font`, `--mono` | **LeadForge more complete on non-colour scales** |
| No raw values in components | Enforced by convention + agent rules ("never raw `bg-blue-500`") | Enforced by test: 0 hex outside `:root` | **Parity** (test vs convention) |
| Colour space | OKLCH — perceptually uniform, predictable lightness when tinting/shading | sRGB hex — simple, but the muted-text fix needed a hand-tuned hex to clear 4.5:1 | **shadcn better** |
| Dark theme | First-class: same variables under `.dark`, `@custom-variant dark`, presets and `shadcn/create` generate both | Not implemented (listed as a deferred item) | **shadcn wins** |
| Prebuilt themes | 7 base colours (Neutral, Stone, Zinc, Mauve, Olive, Mist, Taupe) × 8 named presets, or a preset code from `shadcn/create`; `init`/`apply --preset` rewrites the tokens | One hand-built blue/slate palette | **shadcn wins** on breadth; LeadForge's is the product's identity |

---

## 3. Contrast — computed from shadcn's published OKLCH values

Default `neutral` theme, `:root` (light). sRGB values rounded to hex for reading.

| Pair | shadcn default | Required | Result |
|---|---|---|---|
| `foreground` on `background` (`#0a0a0a` / `#ffffff`) | **19.79** | 4.5 | pass |
| `card-foreground` on `card` | 19.79 | 4.5 | pass |
| `muted-foreground` on `background` (`#737373` / `#ffffff`) | **4.73** | 4.5 | pass (thin margin) |
| `muted-foreground` on `muted` (`#737373` / `#f5f5f5`) | **4.34** | 4.5 | **FAIL** |
| `secondary-foreground` on `secondary` | 16.42 | 4.5 | pass |
| `primary-foreground` on `primary` | 17.16 | 4.5 | pass |
| `destructive` as text on `background` (`#e7000b` / `#ffffff`) | 4.76 | 4.5 | pass (thin margin) |
| `input` border vs `background` (`#e5e5e5` / `#ffffff`) | **1.26** | 3.0 (WCAG 1.4.11) | **FAIL** — inputs have no 3:1 boundary |
| `ring` `oklch(0.708 0 0)` vs `background` (`#a1a1a1` / `#ffffff`) | **2.59** | 3.0 (WCAG 1.4.11, focus indicator) | **FAIL** |
| `border` vs `background` | 1.26 | decorative only | acceptable if not used as the sole control boundary |

Default `.dark` theme: foreground 18.96, muted-foreground on background 7.63, on muted 5.83, primary 14.22, secondary 14.48, destructive 6.84, `input` (white @ 15% over `#0a0a0a`) 19.79, `ring` 4.18 — **all pass** in dark; the light theme is where the two non-text failures sit.

**Against LeadForge after the pass:** 27/27 pairs pass, including `--muted` 5.13 on `--bg`, `--border-input` **3.33**, `--focus-ring` **6.70**. shadcn's defaults come out at **6 of 9** light-mode checks (the `muted-foreground` on `muted` 4.34 is the same class of failure that our `--muted` on `--bg` 4.44 had before the fix).

**Practical reading of that:** shadcn deliberately keeps `--input`/`--ring` pale because it relies on a border + `outline-ring/50` focus style; the app is expected to bump those two tokens (e.g. `--input: oklch(0.6 0 0)`, `--ring: oklch(0.55 0.2 260)`) for WCAG 2.2 AA. It is the same "app must finish the theme" expectation GOV.UK/Carbon state explicitly.

---

## 4. Interaction, accessibility and states

| Area | shadcn/ui | LeadForge | Winner |
|---|---|---|---|
| Focus | `ring` token + `outline-ring/50` on `*`; components set their own ring classes | One `:where(a,button,input,select,textarea,summary,[tabindex]):focus-visible` rule; `scroll-margin-top` for the sticky bar | Parity (LeadForge's ring is 6.7:1; shadcn's default ring is 2.59:1) |
| Keyboard/ARIA for complex widgets | **Built in** via Base UI / Radix / React Aria: Dialog focus trap + Esc, menu roving tabindex, Select typeahead, Tabs, Popover, Combobox, Tooltip with `aria-describedby`, AlertDialog for confirmations | None needed (no overlays); native `<select>`/checkbox; native `confirm()` for delete | **shadcn clearly better** for overlays/menus |
| Required accessible structure | Rules enforced in agent skill: every Dialog/Sheet/Drawer needs a Title; `Field` + `aria-invalid`; `Empty` for empty states; `Skeleton` for loading; `Alert` for callouts; `Badge` for status; `data-icon` for icon buttons | Same *results* implemented by hand: skip link, `aria-current`, real `<nav aria-label="Breadcrumb">`, `scope="col"`, `sr-only` labels, `role="alert"`, `aria-live`, `aria-busy`, `aria-invalid` style, empty-state component, skeleton, status badges | Parity on statics; **shadcn better on overlays** |
| Empty / loading / error states | `Empty`, `Skeleton`, `Spinner`, `Alert`, `toast`/`sonner` components exist; the app still decides filtered-empty vs first-use | `emptyState()` with first-use / filtered-empty / error variants; skeletons; inline `role="alert"` (no `alert()`) | **LeadForge more opinionated** (the missing distinction was a finding of the audit and is now guarded by a test) |
| Data table | Pattern = `Table` + TanStack Table v9: `aria-sort`, `aria-label` on every control, keyboard-scrollable named region (`tabIndex={0}`), column visibility, faceted filters with counts, pagination, row selection, sticky header; docs say use `Table` alone for read-only tables | Native table: `scope="col"`, sticky `th`, horizontal scroll wrapper, removable filter chips, "Showing X of Y", pagination by `limit/offset`, bulk select | **shadcn better on interactive sorting/faceting**; LeadForge has the URL-as-state + chip affordance the shadcn pattern also recommends |
| Filter state in URL | Pattern shown with TanStack state; URL sync is an app decision (some community blocks do it) | Built in: every filter is a `GET` param, chips drop one param at a time | **LeadForge** |
| Mobile | Blocks + `overflow-x-auto`; `Drawer`, `Sheet`, `Sidebar` with mobile collapse; no built-in column-priority strategy (docs say hide low-priority columns at breakpoints) | Horizontal scroll wrapper + one 640 px breakpoint; column priority not done | **shadcn** |
| Motion | `tailwindcss-animate` / Base UI transitions, exit animations; reduced motion left to Tailwind/global CSS | `prefers-reduced-motion` block neutralises pulse/shimmer; durations tokenised | **shadcn** breadth, **LeadForge** explicit guard |
| i18n / RTL | Not part of the registry; choose Base UI/React Aria for it | English only (matches the brief) | n/a |
| Forms | `FieldGroup` + `Field` + `FieldDescription` + `aria-invalid`/`data-invalid` is a real, typed form system; validation logic left to the app (react-hook-form/zod commonly) | Labels wrap inputs, `sr-only` labels on filters; **per-field inline validation not done** | **shadcn clearly better** |
| Docs & governance | Guidelines / Specs / Code / Accessibility tabs per component, presets, `--diff`/`--dry-run`, `migrate`, MCP server, 593 registries indexed; style "default" deprecated in favour of "new-york" + presets | One audit doc + README section + 11 UI tests; no component catalogue, no versioned presets | **shadcn wins** |

---

## 5. What the comparison says about the LeadForge pass

**Places where shadcn/ui's approach is stronger and worth copying (fit with our constraints):**

1. **OKLCH for colour tokens.** Our hex palette cannot express "same lightness, different hue" without recomputation. Converting the primitives in `:root` to OKLCH (keeping the semantic names and the 27 passing pairs) would make the dark theme a `.dark { --… }` block rather than a redesign, and matches W3C DTCG 2025.10 thinking.
2. **`name` / `name-foreground` pairing.** We have `--surface` + `--text`, but not a paired token per surface (`--primary-foreground`, `--ok-foreground`, `--warn-foreground`). Adding the `-foreground` partner to each tinted surface removes a class of "muted text on soft background" mistakes.
3. **A `--radius` base with derived steps.** We have `--radius-sm/md/lg/pill` fixed; deriving `md = calc(base * 0.8)` etc. as shadcn does means one knob.
4. **A real `Empty` primitive + `Field`/`FieldDescription`/`aria-invalid`** is exactly the "states" and "form semantics" gaps the audit left open for a later pass. We already have the `emptyState()` helper; the next step is `aria-invalid` + `aria-describedby` on auth/import inputs.
5. **AlertDialog-style confirmation** instead of native `confirm()` — shadcn/SKILL.md's rule (Dialog always has a Title) is the right pattern for our deferred "undo/replace confirm()" item.

**Places where the LeadForge pass is ahead of shadcn's defaults:**

1. **Non-colour scales are tokenised** (spacing, type, radius, shadow, duration, container, font). shadcn leaves these to Tailwind utility defaults.
2. **Contrast on the defaults.** After the pass all 27 token pairs pass AA including non-text 3:1; shadcn's default light theme has `--input` 1.26, `--ring` 2.59 and `--muted-foreground` on `--muted` 4.34.
3. **Filtered-empty vs first-use empty is a first-class, tested distinction**; shadcn provides `Empty` but leaves that decision to the app.
4. **URL-native filter state with removable chips** on both tables; the shadcn data-table pattern usually keeps TanStack state in React and leaves URL sync to the app.
5. **Zero runtime dependencies and zero build step** — appropriate for the ₹0, single-binary, SQLite-only brief (shadcn brings React, Tailwind, Base UI, `cn`, TanStack Table, Recharts for charts).

**Could shadcn/ui be used here at all?** Only by rewriting the front end as a React app and adding a build step — that breaks the "one app, no new infrastructure, ₹0" constraint and the "do not change what already exists" instruction. So shadcn is best used here as a **reference system**, not a dependency: adopt its token conventions and component contracts, not its stack. The one deliberate exception: if a future pass adds rich client widgets (a proper Dialog confirm, a multi-select combobox, a command palette), the *interaction contracts* documented in `skills/shadcn/SKILL.md` (Title required, `aria-invalid`, `aria-sort`, labelled controls, Skeleton/Empty/Alert/Badge) are a good checklist to implement natively.

---

## 6. Cheat-sheet: our token ↔ shadcn token

| LeadForge token | shadcn equivalent | Note |
|---|---|---|
| `--bg` / `--surface` / `--surface-2` / `--surface-sunken` | `--background` / `--card` / `--muted` / `--secondary` | shadcn pairs each with `-foreground` |
| `--text` / `--text-soft` / `--muted` | `--foreground` / `--card-foreground` / `--muted-foreground` | ours are unpaired |
| `--primary` / `--primary-dark` / `--primary-soft` | `--primary` / `--primary` + hover / `--accent` | shadcn has no `-soft` ramp token; it uses opacity modifiers (`bg-primary/10`) |
| `--ok` `/ --warn` `/ --bad` (+ `-soft`, `-border`, `-text`) | `--destructive`; ok/warn are **custom tokens the app must add** (`--warning` example in docs) | ours already has status colours; shadcn only ships destructive |
| `--ring` → `--focus-ring` | `--ring` | ours is 6.7:1; shadcn default is 2.59:1 |
| `--border` / `--border-strong` / `--border-input` | `--border` / `--input` | ours distinguishes decorative vs control boundary; shadcn uses one `--border` + `--input` |
| `--radius-sm/md/lg/pill` | `--radius` + `calc()` steps (`sm .6`, `md .8`, `lg 1`, `xl 1.4`…) | |
| `--space-1…8`, `--text-*`, `--shadow*`, `--dur-*` | not present; Tailwind defaults | |
| `--topbar-h`, `--container` | layout utilities | |
| `.filter-chip`, `.empty-state`, `.skeleton`, `.status-badge`, `.tier`, `.pill` | `Badge`, `Empty`, `Skeleton`, `Button variant`, `Alert` | shadcn has no filter-chip primitive; that is an app pattern |

---

## 7. Bottom line

- **shadcn/ui 2026** is a mature, well-documented, registry-driven React component system with excellent *theming mechanics* (OKLCH, `name`/`name-foreground`, `.dark`, `--radius` derivation, presets), strong *interaction accessibility* through Base UI/Radix/React Aria, and the right *component contracts* (Dialog Title, `aria-invalid`, `aria-sort`, Empty/Skeleton/Alert/Badge).
- Its **default light theme does not, by itself, meet the non-text contrast requirements of WCAG 2.2 AA** on `--input` (1.26) and `--ring` (2.59), and `--muted-foreground` on `--muted` is 4.34 — the same class of gap the LeadForge audit found and fixed; an app must set those tokens itself.
- It leaves **spacing/type/motion scales, dark-mode engineering beyond the token block, URL filter state, filtered-vs-first-use empties and data-density decisions** to the app.
- **Our pass is a good native implementation of the same principles** and beats shadcn's defaults on contrast and on non-colour tokens; it trails shadcn on **dark theme, form field semantics (`Field`/`aria-invalid`), confirmation dialogs and interactive data-table features (sorting/faceting)**.
- **Recommended next steps, if continuing toward shadcn's parity without adopting React:** (1) migrate the `:root` primitives to OKLCH and add a `.dark` block; (2) add `-foreground` partners to every tinted surface token; (3) `--radius` base + derived steps; (4) `aria-invalid` + `aria-describedby` on auth/import fields and a native `<dialog>` confirm with Title; (5) optional `aria-sort` + click-to-sort headers on the two lead tables.

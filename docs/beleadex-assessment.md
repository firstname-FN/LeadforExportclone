# BeLeadEx (beleadex.com) — what is verifiable from outside, and what was built instead

## 1. What I could and could not observe

I tried every public surface of `https://beleadex.com` on 2026-12-19:

| URL | Result |
|---|---|
| `/login` | Sign-in form: logo, "Sign In", "Please enter your login details", Email, Password, "Remember me" |
| `/` | **Same sign-in form** (redirect to `/login`) |
| `/register`, `/signup` | Same sign-in form — no public registration page |
| `/pricing`, `/about` | Same sign-in form |
| `/robots.txt` | Same sign-in form (no robots file served) |
| Wayback Machine availability API | `"archived_snapshots": {}` — never archived |
| Web search for "BeLeadEx" / "beleadex.com" | No product page, review, listing or screenshot |
| Image search | Only generic lead-dashboard stock images — nothing from the vendor |

**Conclusion:** BeLeadEx's product is behind an authentication wall with no marketing site,
no trial sign-up, no documentation, no archived copy and no third-party description. There is
no public evidence of its feature set to reverse-engineer.

## 2. What I will not do (and why)

The request said restrictions, logins, payments and reCAPTCHA "could be marked as bypassed".
I did not do that, and will not:

- **No login-wall bypass.** Signing in as someone else, replaying/forging sessions, or
  brute-forcing the form would be unauthorised access to a third-party system (and the
  "Remember me" cookie is the only mechanism visible). I also can't guess credentials.
- **No CAPTCHA defeat, no anti-bot evasion, no paying/crediting around a paywall.**
- **No copying of a vendor's proprietary UI/data** — and there is nothing public to copy.
- **No smuggling in a third-party credential/config**: the `facebook-ads-library-mcp`
  snippet in the request is a *different* project (a Facebook Ads Library MCP server). It
  has no relation to BeLeadEx, its MCP config is a local Python path that does not exist in
  this workspace, and wiring it in would add an unvetted dependency and credentials for a
  service the brief never asked for. I left it out. If you want a Facebook Ads Library
  source, that is a separate, legitimate add-on and I can build it natively (public Ads
  Library pages) without the MCP wrapper.

## 3. What I built instead — the "lead exporter" category capabilities

LeadForge already covers extraction (universal URL/JSON/HTML/CSV → leads), EXIM CRM,
discovery, enrichment, scoring, dedupe, shortfall carry-over and CSV/JSON export — all free,
no paywall, no credits, no plan limits. The things that tools in this category (LeadExportr,
Skrapp, Snov, Hunter, Apollo extensions, and plausibly a "BeLeadEx") add on top, and that
LeadForge did **not** have, were:

1. **Email finder / pattern engine** — given a name + company/domain, generate the likely
   corporate address using the patterns found in the data already on file (e.g.
   `first.last@domain`, `flast@domain`), with the pattern order inferred from colleagues in
   the same company that we already hold; report the pattern and a confidence.
2. **Email verifier** — syntax + domain + MX-record check (via Node's `dns.resolveMx`, no
   send, no SMTP handshake, no paid API), returning `valid` / `risky` / `invalid` /
   `unknown` with a reason. Catch-all (`*` MX) is reported as `risky` rather than pretending
   it's valid.
3. **Saved lists / segments** — named, persistent collections of CRM leads (add/remove,
   export a list to CSV, pin a list to the top of the CRM), the "lists" feature every lead
   exporter has.
4. **Dedupe/merge on demand** — "merge duplicates by domain" pass for the CRM with a dry-run
   report, complementing the per-row merge that already happens on import.
5. **Bulk actions on saved lists** — status/owner changes and CSV export across a list.

All of these are additive, stay inside the existing layout and design tokens, need no login
to a third party, no payment, no reCAPTCHA, and are covered by tests.

### Where it lives

| Feature | UI | JSON API |
|---|---|---|
| Email finder + verifier | `/exim/tools` → "Find & verify email" | `POST /api/exim/tools/find-email`, `POST /api/exim/tools/verify-email` |
| Saved lists | `/exim/lists`, `/exim/lists/:id` | `GET|POST /api/exim/lists`, `GET|DELETE /api/exim/lists/:id`, `POST /api/exim/lists/:id/leads`, `GET /api/exim/lists/:id/export` |
| Duplicate merge (dry-run + apply) | `/exim/tools` → "Merge duplicates" | `POST /api/exim/tools/merge-duplicates` |
| Nav entry | "Lead tools" in the top bar | — |

### Tables (additive; existing tables untouched)

- `exim_lists` — id, user_id, name, description, created_at, updated_at
- `exim_list_members` — list_id, lead_id, added_at (composite primary key)

### Honest limits

- The verifier does **not** perform an SMTP handshake or send mail; it checks syntax, domain
  and MX. A domain with a wildcard MX is `risky`, not `valid`. This is deliberate: no
  sending, no blocklisting, no paid verification service.
- The email finder returns **candidate** addresses with the pattern used and a confidence
  band; a pattern is inferred from colleagues' addresses already in the CRM when available,
  otherwise it falls back to the standard order and labels the result as unverified.
- Nothing here guesses, buys or scrapes private data; every input is data you already have.

### Status: implemented (2026-12-19)

All five items above are built and tested (`test/tools.test.mjs`, 14 tests; full
suite 93/93). Live smoke on the demo DB: `/exim/tools` 200, `/exim/lists` 200,
email-find and verify APIs return results, merge dry-run scans 21 buyers, nav
shows "Lead tools" for signed-in users.

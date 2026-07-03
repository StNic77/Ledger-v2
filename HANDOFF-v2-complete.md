# Ledger — v2 Complete Handoff

**Status: DONE.** The app does what it was built to do. This document is a
closing record, not a to-do list. It exists so a future session (or a future
you) can pick the codebase back up cold without re-deriving how it thinks.

- **Build:** `APP_BUILD='51-cash-credit-split'` (stamped in `core.js`, shown on the Sync tab)
- **Service worker:** `sw.js VERSION='55'`
- **Verified live:** desktop → export → phone import reconciled to matching data on both devices.
- **Repo:** fresh public GitHub repo (old history deleted — no real data in commit history). Deploys to GitHub Pages as a PWA.

---

## What this app is

A personal finance PWA — vanilla JS, zero dependencies, IndexedDB storage,
service worker for offline/PWA. Runs from `file://` on Windows desktop and from
GitHub Pages on iPhone. Tracks spending, bills, set-aside transfers, debt
payments, and payroll against a running bank balance on a semi-monthly pay
schedule (last banking day on/before the 15th, and last banking day of the
month), with statutory-holiday awareness.

### The one principle everything obeys

**Numbers are either entered directly by the user or anchored to a real
confirmed balance — never back-solved or reconstructed by summing history.**
Any balance rebuilt from transaction history drifts and produces wrong numbers.
Set-asides/fences are fixed user-set amounts that subtract from available; no
fund balance is tracked, no history is summed. This governs every design
decision below. When in doubt, this rule wins.

---

## Architecture (9 JS files + shell)

Loaded in order via plain `<script>` tags (not ES modules — `index.html` opens
directly with no local server):

- `core.js` — state model, IndexedDB (`openDB`/`load`/`save`/`dbSet`), `migrate()`, `seed()`, balance math (`bankBalance`, `availableBalance`, `cardBalance`, `debtBalance`), formatting helpers, `APP_BUILD` stamp.
- `calendar.js` — payday engine. Real statutory-holiday computation seeds `state.holidays` (editable thereafter). `paydays()` is pure; `regeneratePaydays()` builds a 7-year window (2yr back + 5yr forward) preserving user confirmations/overrides.
- `spend.js` — Spend tab, number pad, income capture, re-tagging, edit-spend sheet, quick-spend + auto-tag rules.
- `period.js` — Period tab as a running-chain waterfall (each period's close chains to the next period's open; every payday opens a period).
- `runway.js` — forward forecast. Builds period blocks with line items (income, bills, fences, debt payments, forecast lines). Calls INTO debt.js for payoff math rather than reimplementing it.
- `debt.js` — Debt tab: CRUD, payments, and payoff projections (`debtPayoffSchedule` — the single entry point everything else calls).
- `analytics.js` — Analytics view (reached from Runway). Cash donut, credit donut, per-debt section, range presets.
- `sync.js` — Sync tab: export/import, CSV import + review, recurring-bill detection, reconcile, payday-calendar UI.
- `app.js` — thin bootstrapper: tab dispatch, one delegated `#scroll` click handler, boot IIFE + service-worker registration.

---

## What got built in v2 (chronological)

The v2 rebuild split the old monolith into the 9 files above, then:

1. **Payday calendar engine** — real holiday computation; periods open on actual paydays, not hardcoded 1st/16th.
2. **Period tab** — rebuilt as a running-chain waterfall; retired the old `fundingPayDate`/`fundedBy` bill mechanism.
3. **Stabilization** — diagnosed and fixed real drift in live data (back-solved anchor going negative, CSV transfer-skip bug, double-counting hand-entered vs CSV, transfers inflating "Spent so far"). Reconciled against the real bank statement.
4. **Phase 4 — spend editability** (`44-editspend`): amount / description / date / method editable after logging, via a tap on the amount (distinct from the tag tap). Credit-card balance stays reconciled across edits (reverses old method/amount effect, applies new).
5. **Phase 5 — Debt payoff projections** (`45-debtpayoff`): per-debt `plannedPayment`. Projections cadenced per real pay-period so they line up 1:1 with Runway blocks. LoC = true daily compounding (rate is %/day); card = APR proration (rate is APR%). Both cap at 600 periods, flag never-payoff, and shrink the final payment to the remaining balance. Runway shows each planned payment as a muted line. Advisory-only avalanche note (informational; moves no money).
6. **Phase 6 — Analytics all-spend denominator** (`46`): fences/transfers handled correctly in the denominator; transfers stopped leaking into discretionary.
7. **All-spend bill slices** (`47`): in All-spend mode the donut draws each bill / debt payment / fence as its own named slice, with a dedicated drill-in listing the dated entries behind a committed slice.
8. **Credit/LoC analytics section** (`47`): per-debt card with charged/payment summary + a forward balance+interest trend (forecast, pulled from the payoff schedule).
9. **Current-period payment timing** (`48-debt-current-period`): the entered balance is treated as already-current (post this period's payday payment). No payment is applied in period 0; the first projected payment lands on the next payday. Period-0 interest accrues from *today* forward. Applies to both LoC and card, to Runway lines, and to the payoff-period count.
10. **Scrub personal data** (`49-scrub-personal-data`): removed all real names, account-number fragments, bill details, and the real paycheck placeholder from the code. `seed()` is now generic placeholders. The CSV categorizer became **data-driven** — it matches against each bill's/debt's own editable `match` pattern (stored in state, travels with export/import) instead of hardcoded strings. Added a "CSV match" field to the Debt sheet.
11. **All-spend no blank arc** (`50`): removed CSV transfers-out from the all-spend total so slices sum exactly to the denominator (no unlabeled arc). Transfers are money moved to your own savings, not spent.
12. **Cash/credit split** (`51-cash-credit-split`): the main "Where cash goes" donut is now strictly cash that LEFT the account (debit spend; + bills/debt/fences in All-spend). Credit charges moved to their own dedicated "Credit spend" donut — money owed, not gone. All supporting charts (committed-vs-discretionary, spend-over-time, top merchants, biggest expenses) are cash-only. The per-debt section shows a charged total and points to the credit donut.

---

## Key mental models (how the money actually moves)

- **Cash vs credit are different money.** A debit purchase is cash that left the account. A credit purchase is a debt you're building — it hits the bank only when you pay the card. Analytics keeps them in separate donuts for exactly this reason.
- **Transfers are not bills, and not spending.** A fence/transfer is a genuine two-hop journey through a savings account; it can't collapse into "bills paid early." Transfers-out (to your own savings) are excluded from analytics spend totals entirely.
- **Fences are fixed subtractions, not tracked funds.** No fund balance, no history summed. They subtract from available and are excluded from analytics denominators (counting them would double-count the bills they stage for).
- **Credit spend is real spend.** A leak regardless of instrument — labeled and shown (in the credit donut).
- **CSV is the ultimate authority.** Everything hand-entered is provisional; the CSV anchor uses a known real balance and never back-solves.
- **Anything editable lives in state** and travels with export/import — holiday list, pay schedule, spending categories, and now the CSV `match` patterns. Nothing editable stays hardcoded.
- **The debt balance you type is current as of now** — already reflecting this period's payday payment. Projections start the next payment on the next payday.

---

## Release discipline (followed every build this project)

1. `node --check` on every JS file (validates without executing browser globals).
2. jsdom + fake-indexeddb test suite (see below).
3. Python cross-reference scan — every `getElementById` resolves to a real HTML id. Known false positives (runtime-generated in `viewData()`): `importInput`, `csvInput`, `detectInput`, `resetCsvInput`.
4. Bump `APP_BUILD` in `core.js`.
5. Bump `VERSION` in `sw.js` (this is the one lever that busts the iPhone PWA cache — non-negotiable on every release).
6. Deploy all files together (a stale `app.js`/`core.js` beside a fresh `sw.js` was the original reason the build stamp exists).

### Test harness

- Location: `/tmp/jsdom-test/` (jsdom + fake-indexeddb in `node_modules`).
- Pattern: all test logic runs in ONE `window.eval(combined + testScript)` call — jsdom gives each separate `window.eval` its own lexical scope, so top-level `let`/`const` from the app files (e.g. `state`) aren't visible across calls. Boot + drive + assert must live in the same eval.
- Capture the fake-indexeddb global via `require('fake-indexeddb/auto')` BEFORE JSDOM constructs, then assign it onto the jsdom `window`.
- ~400–500ms boot delay before driving the app.
- Strip the service-worker registration block from the combined source before eval.
- Current tests (all pass): `test.js` (edit-spend), `test-phase5.js` (payoff), `test-phase6.js` (denominator), `test-analytics2.js` (bill slices + debt section), `test-currentperiod.js` / `test-cc-current.js` (current-period timing), `test-csv-datadriven.js` (data-driven categorizer), `test-freshboot.js` (generic seed, no personal data), `test-noblankarc.js` (slices == denominator), `test-creditdonut.js` (cash/credit split).

---

## Working conventions (how to build here)

- **Just build the files and present them** — react to concrete proposals, one decision at a time. Split topics that deserve their own session.
- **No papering over** — diagnose and fix root causes; reject workarounds that leave the underlying problem.
- **No code before requirements** — settle design questions first.
- **Language matters** — translate mechanics into concrete cash-flow terms, not jargon.
- **Verify file delivery** — list expected filenames in prose alongside file presentation to catch silent omissions.
- Source files live in `/home/claude/ledger/`; outputs copied to `/mnt/user-data/outputs/ledger/` before presenting.

---

## Loose ends (all optional — none block "done")

- **`icon.svg`** is referenced in `sw.js` (ASSETS) and `index.html` (`apple-touch-icon`) but wasn't in the working set. Make sure it's present in the deployed repo or those two references 404 (harmless but worth a clean fix).
- **CSV `match` patterns** now live in device state, not code. After a wipe-and-reimport you re-enter them once (each bill's match string, each debt's match). This is by design — it's what keeps the public repo clean.
- **Set-aside `match` field**: the backend supports it (used by the data-driven recurring-bill detector to auto-skip set-aside rows), but the set-aside sheet doesn't yet expose a UI input for it. A minor add if auto-skip on those rows is ever wanted.
- **Pay-schedule selector**: the payday engine is structured as a pluggable schedule definition (`state.paySchedule.type`), but only `semimonthly-last-banking-day` is implemented. Other cadences (e.g. bi-weekly every second Friday) can be added without a rewrite if ever needed.
- **Top-merchants `cr` credit-count**: now dead code (main charts are cash-only, so no credit entries reach it). Harmless; left in place.

---

## If you're picking this up cold

Read this file, then `core.js` (the state model + the no-drift math), then
whichever tab you're touching. The real code + this doc are truth — where an
older spec or handoff disagrees, the running code wins. Run the test suite
before and after any change, bump both version stamps, deploy all files
together. That's the whole ritual.

The app is finished. It does exactly what it was meant to do.

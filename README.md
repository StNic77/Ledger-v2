# Ledger

A personal budgeting PWA. Runs in the browser, installs to phone and desktop,
and stores everything **locally on each device** — no servers, no accounts, no
tracking. Built around a semi-monthly pay cycle, commitments-first, with an
"available to spend" balance that fences off set-aside money.

Vanilla JavaScript, zero dependencies. No frameworks, no build step, no chart
libraries — plain `<script>` tags, IndexedDB for storage, a service worker for
offline/PWA, and hand-rolled CSS and SVG.

---

## The core idea

Most budgeting tools drift: they reconstruct your balance by summing up a pile
of transactions, and small errors compound until the number on screen no longer
matches your bank. Ledger refuses to do that.

**Every number is either entered directly by you or anchored to a real,
confirmed balance — never back-solved from history.** That single rule is what
makes the figures trustworthy. Set-asides are fixed amounts you fence out of
spendable each pay; bills are confirmed as they come due; a CSV import re-anchors
to a known real balance rather than rebuilding one. If the app and your bank
disagree, you re-anchor to the bank — the bank is always right.

### What it tracks

- **Spend** — quick-log debit/credit purchases, tag them, edit them after the fact.
- **Period** — a running-chain waterfall: each pay period opens on an actual payday and its closing balance chains forward as the next period's opening.
- **Runway** — a forward forecast across future pay periods, including bills, set-asides, planned debt payments, and one-off forecast lines.
- **Debt** — balances, payments, and payoff projections (with an interest forecast) for cards and lines of credit.
- **Analytics** — where your money goes, with **cash spending and credit spending kept in separate donuts** (cash that left your account vs. debt you're building are different money and shouldn't be mixed).
- **Sync** — export/import, CSV statement import, reconcile, and the payday calendar.

The payday calendar computes real statutory holidays and opens each pay period on
the correct banking day (last banking day on/before the 15th, and the last
banking day of the month), adjusting for weekends and holidays.

---

## Two kinds of "update" — don't confuse them

| | What it is | How it travels |
|---|---|---|
| **App update** | New features / fixes to the code | **Automatic** via GitHub Pages. Push to the repo; devices pull the new version next time they open. |
| **Data update** | Your balances & transactions | **Manual.** Each device has its own local copy. You carry a JSON file between them (Export → move → Import). |

---

## Releasing an app update (from the desktop)

1. Edit the files.
2. **Bump the version** in `sw.js`: change `const VERSION='55';` to the next number.
   *This is what forces phones to drop the old cache and pull fresh. Never skip it.*
3. Bump `APP_BUILD` in `core.js` too (it's shown on the Sync tab, so you can
   confirm at a glance which build a device is actually running).
4. Push:
   ```bash
   git add .
   git commit -m "what changed"
   git push
   ```
5. GitHub Pages redeploys in ~1 minute. Next time you open the app on any device
   it updates itself (it reloads once to apply the new version).

**Always deploy all files together.** A stale `app.js`/`core.js` sitting beside a
freshly-bumped `sw.js` is the classic cause of "why isn't my change showing" — the
visible build stamp exists precisely to catch that.

---

## Moving your data between phone and desktop

**The golden rule: Import REPLACES all data on the device you import to.**
Whichever device you've been logging on is the *source of truth* — export FROM it,
import TO the other. Never import an older file over newer logging.

### Phone → Desktop
1. **Phone:** Ledger → **Sync** → **Export**. A file `ledger-YYYY-MM-DD.json` saves.
2. Move it to the PC (file-sync folder, email, or cloud drive).
3. **Desktop:** Ledger → **Sync** → **Import** → pick the file → confirm.

### Desktop → Phone
1. **Desktop:** Sync → Export.
2. Move the file to the phone.
3. **Phone:** Sync → Import → pick the file → confirm.
   *Make sure nothing new was logged on the phone since the desktop's data, or it
   will be overwritten.*

---

## Backups

Browser storage is durable but not bulletproof. On iOS, an installed PWA left
**~7+ days unopened** can have its storage evicted by the OS.

**Habit:** every week or two — and right before any app update — open
**Sync → Export** and keep the file somewhere safe. To restore, just Import it.
That single JSON file is a complete backup of everything. A natural pairing: when
you reconcile against your bank, export a backup at the same time.

---

## First-time setup on a new device

1. Open the GitHub Pages URL.
2. Add to Home Screen (iPhone: Share → Add to Home Screen. Android: menu → Install).
3. Open it, enter your current bank balance to clear the first screen.
4. **Sync → Import** your latest `ledger-*.json` to load real data.

### A note on CSV import matching

The CSV statement importer categorizes rows by matching them against patterns
you set on each **bill** and **debt** (the "CSV match" field). These patterns live
in your device's data and travel with export/import — they are deliberately *not*
in the code, so the public repo stays free of any personal account details. On a
fresh device with no imported data yet, set those match strings once and import
will route rows automatically from then on.

---

## What's NOT in the repo (and shouldn't be)

Keep these local only — they contain real financial data:

- Any `*-import.json` / exported `ledger-*.json` data files
- `statement.csv` / any `*.csv` bank exports

The application code itself contains **no** real balances, transactions, names,
or account numbers. First-run seed data is generic placeholders.

---

## Project structure

Nine purpose-built JS files, loaded in order (plain `<script>` tags — not ES
modules, because `index.html` is opened directly with no local server):

| File | Role |
|---|---|
| `core.js` | State model, IndexedDB, migrations, seed, balance math, `APP_BUILD` stamp |
| `calendar.js` | Payday engine — statutory-holiday computation, pay-period boundaries |
| `spend.js` | Spend tab, number pad, income, re-tagging, edit-spend |
| `period.js` | Period tab — running-chain waterfall |
| `runway.js` | Forward forecast across pay periods |
| `debt.js` | Debt tab — CRUD, payments, payoff projections |
| `analytics.js` | Analytics — cash donut, credit donut, per-debt breakdowns |
| `sync.js` | Sync tab — export/import, CSV import, reconcile, payday calendar |
| `app.js` | Thin bootstrapper — tab dispatch, delegated clicks, boot + SW registration |
| `index.html` | App shell + all bottom-sheet markup |
| `styles.css` | Styling |
| `sw.js` | Offline cache + auto-update (**bump `VERSION` every release**) |
| `manifest.webmanifest` | PWA install metadata |
| `icon.svg` | App icon |

**Design principle:** anything editable lives in state and travels with
export/import — the holiday list, the pay schedule, spending categories, and the
CSV match patterns are all data, never hardcoded.

---

## Developing

No install, no build. Edit a file, open `index.html`, refresh.

Release checklist (worth keeping to — it's caught real bugs):

1. `node --check <file>.js` — syntax-check every JS file.
2. Cross-reference scan — confirm every `getElementById(...)` resolves to a real id in `index.html`.
3. Bump `APP_BUILD` in `core.js` and `VERSION` in `sw.js`.
4. Commit and push all files together.

The codebase is small, commented, and favors diagnosing root causes over
workarounds. When extending it, keep the no-drift rule sacred: never introduce a
number that's reconstructed by summing history.

---

## License

Personal project. Use it, fork it, learn from it.

# Ledger

A personal budgeting PWA. Runs in the browser, installs to your phone and desktop,
stores everything **locally on each device** (no servers, no accounts). Built around
a half-month pay cycle, commitments-first, with an "available to spend" balance that
fences off set-aside money.

---

## Two kinds of "update" — don't confuse them

| | What it is | How it travels |
|---|---|---|
| **App update** | New features / fixes to the code | **Automatic** via GitHub Pages. Push to the repo; devices pull the new version next time they open. |
| **Data update** | Your balances & transactions | **Manual.** Each device has its own copy. You carry a JSON file between them (Export → move → Import). |

This README covers both.

---

## Releasing an app update (from the desktop)

1. Edit the files.
2. **Bump the version** in `sw.js`: change `const VERSION='3';` to the next number.
   *This is what forces phones to drop the old cache and pull fresh. Don't skip it.*
3. Push:
   ```bash
   git add .
   git commit -m "what changed"
   git push
   ```
4. GitHub Pages redeploys in ~1 minute. Next time you open the app on any device,
   it updates itself automatically (it reloads once to apply the new version).

---

## Moving your data between phone and desktop

**The golden rule: Import REPLACES all data on the device you import to.**
Whichever device you've been logging on is the *source of truth* — export FROM it,
import TO the other. Never import an older file over newer logging.

**This setup logs primarily on the PHONE**, so data usually flows **phone → desktop**.

### Phone → Desktop (the common direction)
1. **Phone:** Ledger → **Sync** tab → **Export**. A file `ledger-YYYY-MM-DD.json` saves.
2. Move it to the PC (filesync folder, email, or cloud drive).
3. **Desktop:** Ledger → **Sync** → **Import** → pick the file → confirm.

### Desktop → Phone (after a reconcile / cleanup)
1. **Desktop:** Sync → Export.
2. Move the file to the phone (filesync / email / cloud).
3. **Phone:** Sync → Import → pick the file → confirm.
   *Make sure you haven't logged anything new on the phone since the desktop's data —
   if you have, that phone data will be overwritten.*

### Using Windows↔iPhone filesync
Filesync can auto-deliver the exported JSON to the phone, replacing the email step.
You still Import manually inside the app. Check once that the iPhone **Files app**
(and thus the app's file picker) can see the synced folder — if the file lands in a
sync tool's private sandbox, move it into Files first.

---

## Backups

Browser storage is durable but not bulletproof. On iOS, an installed PWA that goes
**~7+ days unopened** can have its storage evicted by the OS.

**Habit:** every week or two — and right before any app update — open **Sync → Export**
and keep the file somewhere safe. To restore, just Import it. That single file is a
complete backup of everything.

A natural pairing: when you do your BMO reconcile, export a backup at the same time.

---

## First-time setup on a new device

1. Open the GitHub Pages URL.
2. Add to Home Screen (iPhone: Share → Add to Home Screen. Android: menu → Install).
3. Open it, enter any starting balance to clear the first screen.
4. **Sync → Import** your latest `ledger-*.json` to load real data.

---

## What's NOT in the repo (and shouldn't be)

`.gitignore` keeps these off GitHub — they contain real financial data:
- `ledger-import.json` and any `*-import.json`
- `statement.csv` / any `*.csv` bank exports

Keep those local only.

---

## Files

| File | Role |
|---|---|
| `index.html` | structure |
| `styles.css` | styling |
| `app.js` | all logic |
| `sw.js` | offline cache + auto-update (bump `VERSION` per release) |
| `manifest.webmanifest` | PWA install metadata |
| `icon.svg` | app icon |

---

## Backlog / next builds

- **In-app BMO statement importer** — drop a CSV, auto-match against logged entries,
  confirm unmatched. (Parser logic already prototyped from the 90-day backfill.)
- **Real two-device merge** — combine changes made on both phone and desktop instead
  of file-swap replace. (Deferred; current import warns if you'd overwrite newer data.)
- **Scheduled future obligations** — e.g. Sophie's Italy payments (Sep–Dec), which
  aren't permanent bills or random spending.
- Quick-spend button editing (rename/add/remove categories in-app).

# ADR 0042 - The till as a local server: Postgres and the API on the restaurant's computer, the cloud as a mirror

Status: accepted (decided with the owner). Supersedes the "no local database" decision of ADR 0041 and builds on ADR 0040.

## Context
The browser/shell version talks to Vercel + Neon over the internet. Measured from the restaurant's side, a plain connection to Vercel
takes 0.4-1.2 s to open and 0.7-3.5 s for TLS; a health check takes 1-4 s. The server and database are fast and in the same region;
the path from the restaurant to them is not. Offline sales (ADR 0040) keep selling, but every screen is slow and anything that
needs the server fails when the line drops. The owner asked for the real thing: Postgres and the API installed on the computer, the
live database kept up to date from it.

## Decision
1. **The restaurant's computer is the source of truth.** The installer contains the application, the API and a PostgreSQL server (embedded
   binaries). The program starts them, runs the migrations, and opens the till at `http://127.0.0.1:<port>`. Everything works with no internet
   and at local speed. Other tills/tablets on the same network use the same address of that computer.
2. **The live (cloud) database is a mirror, one way: computer -> cloud.** Menu, prices, users, settings and all transactions are changed
   on the restaurant's computer (decided with the owner); the cloud site is for looking at reports and bills from anywhere.
3. **Sync is a queue, not a connection.** Every change to a mirrored table writes a row to a local `sync_outbox` (trigger). A sync worker sends
   batches, oldest first, within seconds when the internet is up, and keeps retrying when it is not. A batch is applied in ONE transaction on
   the cloud, idempotently (upsert by primary key; append-only tables insert-only), so a repeat after a lost answer changes nothing.
4. **No database password on the customer's computer.** The cloud connection string is a key to EVERY restaurant. The local server instead
   talks to the cloud API over HTTPS (port 443) with a **per-restaurant sync key**, which can only write that restaurant's mirror and can be
   revoked. The owner pastes the sync key once at set-up.
5. **The cloud copy is read-only for the restaurant's transactions** once it is a mirror: the cloud API refuses sales for a restaurant in
   mirror mode, so two places never create the same bill number.
6. Restaurants that already have data in the cloud are brought to the computer ONCE (a snapshot), after which the computer is the source of truth.
7. The offline queue of ADR 0040 stays as the fallback for a till that uses the cloud address (the web version).

## Phases
1. **Installer with a local server** (this step): embedded Postgres + API + web, first-run set-up, start/stop, update-safe data folder, backup copy.
2. **Sync up**: outbox triggers, sync worker, cloud receiver with sync keys, mirror mode, status in the app ("last synced ... / N waiting").
3. **First snapshot down** for existing cloud restaurants, plus a restore-from-cloud path if the computer is lost.
4. Hardening: backups of the local database, disk-full and power-loss behaviour, signed installer, automatic update.

## Consequences
- Source code: the installer holds a bundled and minified build of the API, not the repository; it is still JavaScript on the customer's disk.
- If the computer dies before the sync catches up, the unsent seconds/minutes are lost: the local database must be backed up (phase 4).
- A second computer must not be set up as another "source of truth" for the same restaurant; the app says so.

## Phase 1 built
- `apps/desktop/build-server.mjs` prepares `resources/`: the API as one file (`apps/api/src/local.ts`, bundled like the Vercel build, argon2
  copied, thermal bitmap library stubbed), the SQL migrations, the web app built WITHOUT cloud mode, and the PostgreSQL 16 programs taken from
  the `embedded-postgres` package (build-time only; the program spawns `initdb`/`postgres`/`pg_ctl` itself).
- `apps/desktop/src/local-server.ts` (Electron main): data folder `%APPDATA%/Restaurant POS/local` (database, `logs/`, `local.json` with the
  generated database password and token secret, never shown); database listens on 127.0.0.1 only (first free port from 54329, password login);
  `local.mjs prepare` applies both migration sets and, on first run, creates the branch and the owner from the form (`bootstrapRestaurant`);
  the API (run as plain Node through Electron) serves the web app and the API at `http://127.0.0.1:<port>` (first free from 18090).
- Quit stops the API and runs `pg_ctl stop -m fast`, so the next start needs no crash recovery. First start about 25 s, later starts about 5 s.
- The API listens on all interfaces, so other tills on the same network can use `http://<this computer>:<port>` (Windows asks to allow it).
- Known limits: Urdu thermal bitmap receipts use the stubbed drawing library in this build (browser printing is unaffected);
  the cloud address mode of ADR 0041 is replaced by this; the installer is unsigned (OPEN-QUESTIONS #52).
- Checked with `node scripts/desktop-smoke.mjs` (first start, owner login, second start with data kept) and on the packaged program.

## Phase 2 built: the cloud copy (mirror)
- **Queue.** Migration 0025: `sync_outbox` plus a row trigger (`zz_sync_capture`) on every business table, installed ONLY by the local program
  (`sync_install_triggers()` in `local.ts prepare`, so a cloud database never queues its own writes). Each row holds the table, the operation, the
  primary key and the whole row after the change. Not mirrored: sessions, print queues and helper keys, the internal event queue, offline-number
  blocks and per-day counters. The roles, role permissions and tax categories the migrations seeded before the triggers existed are queued once
  (`sync_baseline()`), so both sides carry the same ids.
- **Send.** `modules/sync/sync.worker.ts` sends up to 500 rows (about 3 MB) per request, oldest first, to `POST /api/v1/sync/push` with
  `Authorization: Bearer <restaurant code>.<secret>`. It deletes from the queue only what the cloud confirmed. Failure (no internet, wrong key,
  a rejected row) keeps the rows, stores the reason (`sync_config.last_error`) and backs off from 3 s to 60 s. The owner sees the state in
  Settings -> Cloud copy (`GET /sync/status`, `PUT /sync/config`, permission `settings.manage`, audited without the key).
- **Apply.** `control/sync-receiver.ts`: one transaction per batch; `sync_state.last_seq` (row locked) makes a repeated batch a no-op; each row is an
  UPDATE (or INSERT ... ON CONFLICT DO NOTHING when new). Rows are replayed in the order they were written, so the cloud's own guards
  (append-only payments, immutable settled bills, shift-open checks) see the same transitions and nothing is bypassed or weakened.
- **Mirror restaurants.** Created by the platform admin with `mirror: true`: database + migrations, no owner (the computer's users arrive by sync),
  seeded roles/tax categories cleared, and `audit_log`'s sequence moved to 10^15 so a sign-in audited on the cloud never takes a number the computer
  will send. A mirror refuses every write except sign-in/refresh/sign-out (`MIRROR_READ_ONLY`). The sync key is created once per restaurant
  (`POST /platform/tenants/:id/sync-key`), stored as a SHA-256 hash; a new key switches the old one off. A wrong key, a normal restaurant and a
  suspended one all answer the same `SYNC_KEY_INVALID`.
- **Limits.** Sync starts from the first start of a version that has the triggers: a computer that already holds sales from before (an install
  of phase 1 that was used) needs the snapshot step (phase 3). A row the cloud rejects for good (for example a computer on a newer version than
  the cloud) stops the queue behind it; the status shows the reason and nothing is lost. The queue grows without limit while no cloud copy is set
  up (a few MB a month for one restaurant).
- Tested in `apps/api/test/http/sync-mirror.test.ts` (two real databases: a whole sale arrives once with every guard in force, repeats change
  nothing, wrong key / unmirrored table refused, the copy refuses writes, a failed round keeps its rows).

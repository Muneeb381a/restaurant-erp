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

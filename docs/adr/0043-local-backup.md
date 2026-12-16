# ADR 0043: Backup and restore of the restaurant's own database

**Status:** accepted (2026-12-16)

## Context

With the installed program (ADR 0042) the restaurant's computer holds the only full record of its sales. A dead
disk must not end that record. The installer carries PostgreSQL's server programs only: there is no `pg_dump`.

## Decision

- A backup is written by the API bundle from SQL (`src/db/backup.ts`): one REPEATABLE READ snapshot, every table
  except `sessions`, one JSON row per line as Postgres wrote it, sequence positions, a row count at the end, gzip.
  It is written to a `.tmp` file and renamed, so a half-written file never looks like a backup. No new dependency.
- The program takes one when the till opens, every hour and when it closes, into
  `Documents\Restaurant POS Backups`, plus a copy into a second folder the owner picks (USB drive). It keeps the
  newest 48 and the last one of each of 30 days.
- Restore is offered only by the program itself (menu and first-run screen), never over HTTP. On a set-up computer
  it needs the owner's username and password, and today's data is saved first (`before-restore-…`, never pruned).
- Restore runs in one transaction with `session_replication_role = replica`, as `pg_restore --disable-triggers`
  does: the rows passed the append-only and immutability guards when first written. The guards themselves are
  untouched and apply again from the next statement. It writes `audit_log` `backup.restore`.
- After a restore, waiting print jobs are marked `DEAD` (no old tickets come out), and the cloud-copy queue number
  jumps forward so the cloud does not skip new changes as already received.

## Limits

- Sales made after the chosen backup are gone; bill numbers continue from the backup's point.
- A cloud copy still holds what was removed by a restore, and a reused bill number there can stop the queue (the
  status on the Settings screen says why).
- The file is not encrypted and holds customer phone numbers and password hashes: the USB drive needs care.
- A backup from a newer program version is refused.

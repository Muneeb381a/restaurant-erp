/**
 * Backup and restore of the restaurant's own database (the installed program, docs/adr/0043-local-backup.md).
 *
 * The installer carries no pg_dump, so a backup is written from SQL: one REPEATABLE READ snapshot of every table,
 * one JSON row per line, gzipped. Restore loads it into a freshly migrated database inside ONE transaction, so a
 * damaged or foreign file leaves the existing data exactly as it was.
 */
import { once } from 'node:events';
import { createReadStream, createWriteStream } from 'node:fs';
import { rename, rm } from 'node:fs/promises';
import { createInterface } from 'node:readline';
import { pipeline } from 'node:stream/promises';
import { Readable } from 'node:stream';
import { createGunzip, createGzip } from 'node:zlib';
import pg from 'pg';

/** Logins are not data: everyone signs in again after a restore. */
const SKIPPED = ['sessions'];
const FORMAT = 1;
const BATCH = 500;

export class BackupError extends Error {}

interface Header {
  format: number;
  at: string;
  migrations: string[];
}

const q = (name: string): string => `"${name.replaceAll('"', '""')}"`;

async function tables(c: pg.Client): Promise<string[]> {
  const r = await c.query<{ name: string }>(
    `SELECT table_name AS name FROM information_schema.tables
      WHERE table_schema = 'public' AND table_type = 'BASE TABLE' AND table_name NOT LIKE 'pgmigrations%'
      ORDER BY 1`,
  );
  return r.rows.map((x) => x.name).filter((n) => !SKIPPED.includes(n));
}

async function migrations(c: pg.Client): Promise<string[]> {
  const r = await c.query<{ name: string }>(
    `SELECT name FROM pgmigrations UNION ALL SELECT name FROM pgmigrations_phase2`,
  );
  return r.rows.map((x) => x.name).sort();
}

async function connect(url: string): Promise<pg.Client> {
  const c = new pg.Client({ connectionString: url });
  await c.connect();
  return c;
}

async function* dump(c: pg.Client): AsyncGenerator<string> {
  await c.query('BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
  const header: Header = {
    format: FORMAT,
    at: new Date().toISOString(),
    migrations: await migrations(c),
  };
  yield `H\t${JSON.stringify(header)}\n`;
  let rows = 0;
  for (const table of await tables(c)) {
    yield `T\t${table}\n`;
    await c.query(`DECLARE rows_of CURSOR FOR SELECT to_jsonb(t)::text AS row FROM ${q(table)} t`);
    for (;;) {
      const r = await c.query<{ row: string }>(`FETCH ${BATCH} FROM rows_of`);
      if (r.rows.length === 0) break;
      rows += r.rows.length;
      yield r.rows.map((x) => `R\t${x.row}\n`).join('');
    }
    await c.query('CLOSE rows_of');
  }
  const seq = await c.query<{ name: string; value: string }>(
    `SELECT sequencename AS name, last_value::text AS value FROM pg_sequences
      WHERE schemaname = 'public' AND last_value IS NOT NULL AND sequencename NOT LIKE 'pgmigrations%'`,
  );
  for (const s of seq.rows) yield `S\t${s.name}\t${s.value}\n`;
  yield `E\t${rows}\n`;
  await c.query('COMMIT');
}

/** Writes a complete backup, or nothing: the file gets its real name only once it is whole. */
export async function backupTo(url: string, file: string): Promise<void> {
  const c = await connect(url);
  const tmp = `${file}.tmp`;
  try {
    await pipeline(Readable.from(dump(c)), createGzip(), createWriteStream(tmp));
    await rename(tmp, file);
  } catch (e) {
    await rm(tmp, { force: true });
    throw e;
  } finally {
    await c.end();
  }
}

async function* lines(file: string): AsyncGenerator<[kind: string, rest: string]> {
  const source = createReadStream(file);
  const unzip = createGunzip();
  const failed = once(unzip, 'error');
  let error: unknown;
  void failed.then(([e]) => (error = e));
  source.on('error', (e) => unzip.destroy(e));
  const rl = createInterface({ input: source.pipe(unzip), crlfDelay: Infinity });
  try {
    for await (const line of rl) yield [line.slice(0, 1), line.slice(2)];
    if (error) throw error;
  } finally {
    rl.close();
    source.destroy();
  }
}

/** Reads the whole file once: it must be a backup of ours, complete to its last row. */
export async function checkBackup(file: string): Promise<Header> {
  let header: Header | null = null;
  let rows = 0;
  let declared = -1;
  try {
    for await (const [kind, rest] of lines(file)) {
      if (kind === 'H') header = JSON.parse(rest) as Header;
      else if (kind === 'R') rows++;
      else if (kind === 'E') declared = Number(rest);
    }
  } catch {
    throw new BackupError('This file is damaged or is not a backup');
  }
  if (!header || header.format !== FORMAT || declared !== rows)
    throw new BackupError('This file is damaged, unfinished or is not a backup');
  return header;
}

/** Columns that can be written, per table (generated columns compute themselves). */
async function writableColumns(c: pg.Client): Promise<Map<string, Set<string>>> {
  const r = await c.query<{ t: string; c: string }>(
    `SELECT table_name AS t, column_name AS c FROM information_schema.columns
      WHERE table_schema = 'public' AND is_generated = 'NEVER'`,
  );
  const m = new Map<string, Set<string>>();
  for (const x of r.rows) m.set(x.t, (m.get(x.t) ?? new Set()).add(x.c));
  return m;
}

/**
 * Replaces the database's contents with the backup's. The database must already be migrated by this program.
 * Triggers are off for this one transaction, as with `pg_restore --disable-triggers`: the rows passed those
 * guards when they were first written, and replaying history must not queue it or re-derive it.
 */
export async function restoreFrom(url: string, file: string): Promise<{ backupAt: string }> {
  const header = await checkBackup(file);
  const c = await connect(url);
  try {
    const have = new Set(await migrations(c));
    if (header.migrations.some((m) => !have.has(m)))
      throw new BackupError('This backup is from a newer version of the program. Install that first.');
    const mine = await tables(c);
    const columns = await writableColumns(c);
    await c.query('BEGIN');
    await c.query(`SET LOCAL session_replication_role = replica`);
    await c.query(`TRUNCATE ${[...mine, ...SKIPPED].map(q).join(', ')} CASCADE`);

    let table = '';
    let batch: string[] = [];
    const flush = async (): Promise<void> => {
      if (batch.length === 0) return;
      const known = columns.get(table)!;
      const cols = Object.keys(JSON.parse(batch[0]!) as object)
        .filter((k) => known.has(k))
        .map(q)
        .join(', ');
      // the rows go to Postgres as the very text it wrote, so no number or time passes through JavaScript
      await c.query(
        `INSERT INTO ${q(table)} (${cols}) OVERRIDING SYSTEM VALUE
         SELECT ${cols} FROM jsonb_populate_recordset(NULL::${q(table)}, $1::jsonb)`,
        [`[${batch.join(',')}]`],
      );
      batch = [];
    };
    for await (const [kind, rest] of lines(file)) {
      if (kind === 'R') {
        batch.push(rest);
        if (batch.length >= BATCH) await flush();
        continue;
      }
      await flush();
      if (kind === 'T') {
        if (!mine.includes(rest)) throw new BackupError(`Unknown table in the backup: ${rest}`);
        table = rest;
      } else if (kind === 'S') {
        const [name, value] = rest.split('\t') as [string, string];
        await c.query(
          `SELECT setval(c.oid, $2::bigint) FROM pg_class c
            WHERE c.relkind = 'S' AND c.relname = $1 AND c.relnamespace = 'public'::regnamespace`,
          [name, value],
        );
      }
    }
    // the cloud copy skips numbers it has already received: continue far above anything sent before
    await c.query(
      `SELECT setval(pg_get_serial_sequence('sync_outbox', 'seq'),
                     greatest((SELECT coalesce(max(seq), 0) FROM sync_outbox),
                              (extract(epoch FROM clock_timestamp()) * 1000)::bigint))`,
    );
    // tickets that were waiting at the time of the backup must not come out of the printer again
    await c.query(`UPDATE print_jobs SET status = 'DEAD' WHERE status <> 'DONE'`);
    await c.query(
      `INSERT INTO audit_log (action, entity, after) VALUES ('backup.restore', 'database', $1)`,
      [JSON.stringify({ backupAt: header.at })],
    );
    await c.query('COMMIT');
    return { backupAt: header.at };
  } catch (e) {
    await c.query('ROLLBACK').catch(() => undefined);
    throw e;
  } finally {
    await c.end();
  }
}

const NAME = /^backup-(\d{4}-\d{2}-\d{2})_\d{2}-\d{2}\.erpbak$/;
const pad = (n: number): string => String(n).padStart(2, '0');

/** `backup-2026-12-16_22-05.erpbak`, in the computer's own time: the owner reads these names. */
export const backupName = (d: Date, prefix = 'backup'): string =>
  `${prefix}-${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}_${pad(d.getHours())}-${pad(d.getMinutes())}.erpbak`;

/** Which of these files to delete: keep the newest 48, and the last one of each of the newest 30 days. */
export function outdated(names: string[]): string[] {
  const ours = names.filter((n) => NAME.test(n)).sort().reverse();
  const keep = new Set(ours.slice(0, 48));
  const days = new Set<string>();
  for (const n of ours) {
    const day = NAME.exec(n)![1]!;
    if (days.has(day) || days.size >= 30) continue;
    days.add(day);
    keep.add(n);
  }
  return ours.filter((n) => !keep.has(n));
}

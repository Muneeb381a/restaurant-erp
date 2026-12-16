/**
 * Entry point of the API inside the installed Windows program (docs/adr/0042-local-server-install.md).
 *
 *   local.cjs prepare   apply the SQL migrations to the local database; when a first-run form is given on
 *                       stdin (JSON), also create the branch and the owner. Prints one JSON line and exits.
 *   local.cjs backup    write a backup into the folders given on stdin
 *   local.cjs restore   replace the data with a backup file (needs the owner's password)
 *   local.cjs           run the API (the same code as `main.ts`; DATABASE_URL, JWT_SECRET, WEB_DIR, PORT from the environment)
 */
import { bootstrapRestaurant, type BootstrapInput } from './control/bootstrap';
import { backupName, backupTo, BackupError, outdated, restoreFrom } from './db/backup';
import { migrateUp } from './db/migrate';
import { createHasher } from './modules/auth/password';
import { copyFile, mkdir, readdir, rm } from 'node:fs/promises';
import path from 'node:path';
import pg from 'pg';

async function readStdin(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const c of process.stdin) chunks.push(c as Buffer);
  return Buffer.concat(chunks).toString('utf8').trim();
}

async function prepare(): Promise<void> {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL is not set');
  await migrateUp(url, 'core');
  await migrateUp(url, 'phase2');
  // from here on every change is also queued for the cloud copy; the rows the migrations seeded are queued once
  const setup = new pg.Client({ connectionString: url });
  await setup.connect();
  try {
    await setup.query('SELECT sync_install_triggers()');
    await setup.query('SELECT sync_baseline()');
  } finally {
    await setup.end();
  }
  const raw = await readStdin();
  let created = false;
  if (raw) {
    const input = { ...(JSON.parse(raw) as BootstrapInput), mustChangePassword: false }; // the owner chose this password themselves
    created = (await bootstrapRestaurant(url, input, createHasher())).created;
  }
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    const r = await client.query('SELECT 1 FROM branches LIMIT 1');
    process.stdout.write(
      `${JSON.stringify({ ok: true, created, hasBranch: (r.rowCount ?? 0) > 0 })}\n`,
    );
  } finally {
    await client.end();
  }
}

const say = (answer: object): void => void process.stdout.write(`${JSON.stringify(answer)}\n`);
const message = (e: unknown): string => (e instanceof Error ? e.message : String(e));

async function prune(dir: string): Promise<void> {
  for (const n of outdated(await readdir(dir))) await rm(path.join(dir, n), { force: true });
}

/** The first folder gets the backup; the others (a USB drive) get a copy, and a missing one is only a warning. */
async function backup(): Promise<void> {
  const input = JSON.parse(await readStdin()) as { dirs: string[]; prefix?: string };
  const [main, ...others] = input.dirs;
  if (!main) throw new Error('No backup folder');
  await mkdir(main, { recursive: true });
  const file = path.join(main, backupName(new Date(), input.prefix));
  await backupTo(process.env.DATABASE_URL!, file);
  await prune(main);
  const warnings: string[] = [];
  for (const dir of others) {
    try {
      await mkdir(dir, { recursive: true });
      await copyFile(file, path.join(dir, path.basename(file)));
      await prune(dir);
    } catch (e) {
      warnings.push(`Could not copy to ${dir}: ${message(e)}`);
    }
  }
  say({ ok: true, file, warnings });
}

/** Old data replaces today's sales, so on a set-up computer only the owner may do it. */
async function requireOwner(username: string, password: string): Promise<void> {
  const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  try {
    if ((await client.query('SELECT 1 FROM branches LIMIT 1')).rowCount === 0) return;
    const r = await client.query<{ hash: string | null }>(
      `SELECT u.password_hash AS hash FROM users u JOIN roles r ON r.id = u.role_id
        WHERE lower(u.username) = lower($1) AND u.is_active AND r.code = 'OWNER'`,
      [username],
    );
    const hash = r.rows[0]?.hash;
    if (!hash || !(await createHasher().verify(hash, password)))
      throw new BackupError('The owner name or password is not right');
  } finally {
    await client.end();
  }
}

async function restore(): Promise<void> {
  const input = JSON.parse(await readStdin()) as {
    file: string;
    username: string;
    password: string;
    checkOnly?: boolean;
  };
  await requireOwner(input.username, input.password);
  if (input.checkOnly) return say({ ok: true });
  say({ ok: true, ...(await restoreFrom(process.env.DATABASE_URL!, input.file)) });
}

const command = { prepare, backup, restore }[process.argv[2] ?? ''];
if (command) {
  command().catch((e: unknown) => {
    say({ ok: false, error: message(e) });
    process.exit(1);
  });
} else {
  void import('./main');
}

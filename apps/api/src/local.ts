/**
 * Entry point of the API inside the installed Windows program (docs/adr/0042-local-server-install.md).
 *
 *   local.cjs prepare   apply the SQL migrations to the local database; when a first-run form is given on
 *                       stdin (JSON), also create the branch and the owner. Prints one JSON line and exits.
 *   local.cjs           run the API (the same code as `main.ts`; DATABASE_URL, JWT_SECRET, WEB_DIR, PORT from the environment)
 */
import { bootstrapRestaurant, type BootstrapInput } from './control/bootstrap';
import { migrateUp } from './db/migrate';
import { createHasher } from './modules/auth/password';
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

if (process.argv[2] === 'prepare') {
  prepare().catch((e: unknown) => {
    process.stdout.write(
      `${JSON.stringify({ ok: false, error: e instanceof Error ? e.message : String(e) })}\n`,
    );
    process.exit(1);
  });
} else {
  void import('./main');
}

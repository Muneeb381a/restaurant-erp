import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import type { Express } from 'express';
import type { Kysely } from 'kysely';
import { sql } from 'kysely';
import { randomBytes } from 'node:crypto';
import { pino } from 'pino';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadEnv } from '../../src/config/env';
import { createControlDb } from '../../src/control/boot';
import { createMultiTenantApp } from '../../src/control/multi-app';
import { createAdmin, type PlatformDeps } from '../../src/control/platform.service';
import { createLocalProvisioner } from '../../src/control/provisioner';
import { TenantRegistry } from '../../src/control/registry';
import { createSecretBox } from '../../src/control/secret-box';
import type { ControlDB } from '../../src/control/types';
import { migrateUp } from '../../src/db/migrate';
import '../../src/shared/db';
import { buildContext } from '../../src/http/build-context';
import { createHasher } from '../../src/modules/auth/password';
import { syncOnce, type Send } from '../../src/modules/sync/sync.worker';
import { PASSWORD, startApp, type TestApp } from './app-harness';

/**
 * The cloud copy (ADR 0042): a restaurant's own computer queues every change, sends it to a mirror restaurant in the cloud, and the
 * cloud applies it in order, once, with its own guards in force.
 */
const logger = pino({ level: 'silent' });
const hasher = createHasher({ memoryCost: 1024, timeCost: 1 });
const master = 'm'.repeat(48);

let container: StartedPostgreSqlContainer;
let control: Kysely<ControlDB>;
let registry: TenantRegistry;
let cloud: Express;
let adminToken: string;
let local: TestApp;
let syncKey: string;
let cloudDb: Kysely<unknown>;
const SLUG = 'shop-mirror';

const viaCloud: Send = async (_url, key, items) => {
  const r = await request(cloud)
    .post('/api/v1/sync/push')
    .set('authorization', `Bearer ${key}`)
    .send({ items });
  if (r.status !== 200) throw new Error(`cloud ${r.status} ${JSON.stringify(r.body)}`);
  return r.body as { lastSeq: number };
};
const localSql = async <T>(q: ReturnType<typeof sql<T>>): Promise<T[]> =>
  (await q.execute(local.kdb as unknown as Kysely<unknown>)).rows;

/** Queues what existed before the triggers (the test harness seeds first): a no-change update fires the trigger. Parents first. */
async function queueExistingRows(): Promise<void> {
  const pool = local.tdb.pool;
  const tables = (
    await pool.query<{ t: string; pk: string }>(`
      SELECT c.relname AS t, (SELECT a.attname FROM pg_constraint p JOIN pg_attribute a ON a.attrelid = p.conrelid AND a.attnum = p.conkey[1]
                               WHERE p.conrelid = c.oid AND p.contype = 'p') AS pk
        FROM pg_trigger g JOIN pg_class c ON c.oid = g.tgrelid WHERE g.tgname = 'zz_sync_capture'`)
  ).rows;
  const edges = (
    await pool.query<{ child: string; parent: string }>(`
      SELECT c.relname AS child, p.relname AS parent FROM pg_constraint f
        JOIN pg_class c ON c.oid = f.conrelid JOIN pg_class p ON p.oid = f.confrelid WHERE f.contype = 'f' AND c.oid <> p.oid`)
  ).rows;
  const names = new Set(tables.map((x) => x.t));
  const done = new Set<string>();
  while (done.size < names.size) {
    const ready = [...names].filter(
      (n) =>
        !done.has(n) &&
        edges.every((e) => e.child !== n || !names.has(e.parent) || done.has(e.parent)),
    );
    if (!ready.length) throw new Error('foreign key cycle');
    for (const n of ready) {
      const pk = tables.find((x) => x.t === n)!.pk;
      await pool.query(`UPDATE "${n}" SET "${pk}" = "${pk}"`).catch(() => undefined);
      done.add(n);
    }
  }
}

beforeAll(async () => {
  container = await new PostgreSqlContainer('postgres:16-alpine').start();
  const adminUrl = container.getConnectionUri();
  const controlUrl = new URL(adminUrl);
  controlUrl.pathname = '/control_plane';
  const pg = (await import('pg')).default;
  const c = new pg.Client({ connectionString: adminUrl });
  await c.connect();
  await c.query('CREATE DATABASE control_plane');
  await c.end();
  await migrateUp(controlUrl.toString(), 'control');
  control = createControlDb(controlUrl.toString(), 4);
  const env = loadEnv({
    NODE_ENV: 'test',
    JWT_SECRET: master,
    CONTROL_DATABASE_URL: controlUrl.toString(),
    TENANT_SECRET_KEY: randomBytes(32).toString('base64'),
    PLATFORM_JWT_SECRET: 'p'.repeat(48),
    PROVISIONER: 'local',
    LOCAL_PROVISIONER_ADMIN_URL: adminUrl,
  });
  const box = createSecretBox(env.TENANT_SECRET_KEY!);
  registry = new TenantRegistry({
    control,
    box,
    env,
    logger,
    masterJwtSecret: master,
    statusTtlMs: 0,
    makeContext: (url, secret) => ({
      ...buildContext(env, logger, { databaseUrl: url, jwtSecret: secret, poolMax: 2 }),
      hasher,
    }),
  });
  const platform: PlatformDeps = {
    control,
    registry,
    provisioner: createLocalProvisioner(adminUrl),
    box,
    hasher,
    logger,
    platformJwtSecret: env.PLATFORM_JWT_SECRET!,
  };
  cloud = createMultiTenantApp({ control, registry, platform, logger });
  await createAdmin(control, hasher, {
    username: 'root',
    fullName: 'Root',
    password: 'Platf0rm!pass',
  });
  adminToken = (
    await request(cloud)
      .post('/api/v1/platform/auth/login')
      .send({ username: 'root', password: 'Platf0rm!pass' })
  ).body.accessToken;

  const made = await request(cloud)
    .post('/api/v1/platform/tenants')
    .set('authorization', `Bearer ${adminToken}`)
    .send({ name: 'Shop', slug: SLUG, ownerName: 'Owner', mirror: true });
  if (made.status !== 201)
    throw new Error(`mirror not created: ${made.status} ${JSON.stringify(made.body)}`);
  const key = await request(cloud)
    .post(`/api/v1/platform/tenants/${made.body.tenant.id}/sync-key`)
    .set('authorization', `Bearer ${adminToken}`);
  syncKey = key.body.syncKey;
  cloudDb = (await registry.get(SLUG)).ctx.db as unknown as Kysely<unknown>;

  local = await startApp();
  await local.tdb.pool.query('SELECT sync_install_triggers()');
  await queueExistingRows();
  await localSql(
    sql`INSERT INTO sync_config(id, url, sync_key) VALUES (1, 'http://cloud.test', ${syncKey})`,
  );
}, 300_000);

afterAll(async () => {
  await local?.stop();
  await registry.closeAll();
  await control.destroy();
  await container.stop();
});

const count = async (db: Kysely<unknown>, table: string): Promise<number> =>
  Number(
    (await sql<{ n: string }>`SELECT count(*) AS n FROM ${sql.raw(`"${table}"`)}`.execute(db))
      .rows[0]!.n,
  );

describe('the cloud copy of a restaurant that works on its own computer', () => {
  it('a mirror starts empty: no owner, no seeded roles', async () => {
    expect(await count(cloudDb, 'users')).toBe(0);
    expect(await count(cloudDb, 'roles')).toBe(0);
    expect(await count(cloudDb, 'branches')).toBe(0);
  });

  it('a whole sale on the computer arrives in the cloud, once, with the guards in force', async () => {
    const owner = (await local.login('OWNER')).token;
    const cashier = (await local.login('CASHIER')).token;
    const api = (tok: string) => local.as(tok);
    for (const code of ['DINE_IN', 'TAKEAWAY'])
      await api(owner).post('/price-lists', { code, name: code });
    const item = await api(owner).post('/items', { kind: 'STANDARD', name: 'Mirror dish' });
    for (const l of (await api(owner).get('/price-lists')).body.items as { id: string }[])
      await api(owner).put(`/variants/${item.body.variants[0].id}/prices/${l.id}`, {
        pricePaisa: 50000,
      });
    const cash = (
      await api(owner).post('/payment-methods', {
        code: 'CASH',
        name: 'Cash',
        tender_class: 'CASH_OTHER',
      })
    ).body.id;
    await api(cashier).post('/business-days/open', {});
    expect((await api(cashier).post('/shifts/open', { openingFloatPaisa: 100000 })).status).toBe(
      201,
    );
    const order = (await api(cashier).post('/orders', { type: 'TAKEAWAY' })).body;
    await api(cashier).post(`/orders/${order.id}/items`, {
      itemId: item.body.id,
      variantId: item.body.variants[0].id,
      qty: 2,
    });
    await api(cashier).post(`/orders/${order.id}/send`, {});
    const bill = await api(cashier).post(`/orders/${order.id}/bill`, {});
    const settled = await api(cashier)
      .post(`/bills/${bill.body.id}/settle`, {
        tenders: [{ methodId: cash, amountPaisa: 100000, tenderedPaisa: 100000 }],
      })
      .set('Idempotency-Key', 'mirror-settle-1');
    expect(settled.status, JSON.stringify(settled.body)).toBe(201);

    const waiting = Number(
      (await localSql(sql<{ n: string }>`SELECT count(*) AS n FROM sync_outbox`))[0]!.n,
    );
    expect(waiting).toBeGreaterThan(20);
    const sent = await syncOnce(local.ctx, viaCloud);
    expect(sent).toBe(waiting);
    expect(
      Number((await localSql(sql<{ n: string }>`SELECT count(*) AS n FROM sync_outbox`))[0]!.n),
    ).toBe(0);

    for (const table of [
      'branches',
      'users',
      'roles',
      'role_permissions',
      'orders',
      'order_items',
      'bills',
      'bill_lines',
      'payments',
      'audit_log',
      'shifts',
      'business_days',
    ])
      expect(await count(cloudDb, table), table).toBe(
        await count(local.kdb as unknown as Kysely<unknown>, table),
      );
    const b = (
      await sql<{
        status: string;
        bill_no: number;
        total_paisa: string;
      }>`SELECT status, bill_no, total_paisa FROM bills WHERE id = ${bill.body.id}`.execute(cloudDb)
    ).rows[0]!;
    expect(b).toMatchObject({ status: 'SETTLED', bill_no: bill.body.billNo });
    expect(Number(b.total_paisa)).toBe(100000);
  });

  it('a batch sent again changes nothing; a wrong key and a table that is not mirrored are refused', async () => {
    const before = await count(cloudDb, 'orders');
    const item = {
      seq: 1,
      tbl: 'orders',
      op: 'I',
      pk: { id: crypto.randomUUID() },
      row: { id: crypto.randomUUID() },
    };
    const again = await request(cloud)
      .post('/api/v1/sync/push')
      .set('authorization', `Bearer ${syncKey}`)
      .send({ items: [item] });
    expect(again.status).toBe(200);
    expect(again.body.applied).toBe(0);
    expect(await count(cloudDb, 'orders')).toBe(before);
    const wrong = await request(cloud)
      .post('/api/v1/sync/push')
      .set('authorization', `Bearer ${SLUG}.${'0'.repeat(48)}`)
      .send({ items: [item] });
    expect(wrong.status).toBe(401);
    expect(wrong.body.code).toBe('SYNC_KEY_INVALID');
    const noKey = await request(cloud)
      .post('/api/v1/sync/push')
      .send({ items: [item] });
    expect(noKey.status).toBe(401);
    const last = (await sql<{ last_seq: string }>`SELECT last_seq FROM sync_state`.execute(cloudDb))
      .rows[0]!.last_seq;
    const sessions = await request(cloud)
      .post('/api/v1/sync/push')
      .set('authorization', `Bearer ${syncKey}`)
      .send({
        items: [
          { seq: Number(last) + 1, tbl: 'sessions', op: 'I', pk: { id: 'x' }, row: { id: 'x' } },
        ],
      });
    expect(sessions.status).toBe(422);
    expect(sessions.body.code).toBe('SYNC_TABLE_NOT_MIRRORED');
  });

  it('the cloud copy can be signed in to and read, but refuses changes', async () => {
    const login = await request(cloud)
      .post(`/api/v1/r/${SLUG}/auth/login`)
      .send({ username: local.username('OWNER'), password: PASSWORD });
    expect(login.status, JSON.stringify(login.body)).toBe(200);
    const tok = login.body.accessToken as string;
    const read = await request(cloud)
      .get(`/api/v1/r/${SLUG}/orders`)
      .set('authorization', `Bearer ${tok}`);
    expect(read.status).toBeLessThan(500);
    const write = await request(cloud)
      .post(`/api/v1/r/${SLUG}/orders`)
      .set('authorization', `Bearer ${tok}`)
      .send({ type: 'TAKEAWAY' });
    expect(write.status).toBe(409);
    expect(write.body.code).toBe('MIRROR_READ_ONLY');
  });

  it('a failed send keeps the rows and says why; the next round sends them', async () => {
    await localSql(
      sql`UPDATE users SET full_name = 'Renamed Owner' WHERE username = ${local.username('OWNER')}`,
    );
    await expect(
      syncOnce(local.ctx, async () => {
        throw new Error('no internet');
      }),
    ).rejects.toThrow('no internet');
    const st = (
      await localSql(sql<{ last_error: string }>`SELECT last_error FROM sync_config`)
    )[0]!;
    expect(st.last_error).toContain('no internet');
    expect(
      Number((await localSql(sql<{ n: string }>`SELECT count(*) AS n FROM sync_outbox`))[0]!.n),
    ).toBeGreaterThan(0);
    await syncOnce(local.ctx, viaCloud);
    const name = (
      await sql<{
        full_name: string;
      }>`SELECT full_name FROM users WHERE username = ${local.username('OWNER')}`.execute(cloudDb)
    ).rows[0]!.full_name;
    expect(name).toBe('Renamed Owner');
    expect(
      (await localSql(sql<{ last_error: string | null }>`SELECT last_error FROM sync_config`))[0]!
        .last_error,
    ).toBeNull();
  });
});

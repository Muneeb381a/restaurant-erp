import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { backupTo, restoreFrom } from '../../src/db/backup';
import { startDb } from '../db/harness';
import { startApp, type TestApp } from './app-harness';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;

let t: TestApp;
let owner: string;
let cashier: string;
let captain: string;
const api = (tok: string) => t.as(tok);
const lists: string[] = [];

/** An item with one price everywhere; returns its id and variant ids in menu order. */
async function mkItem(body: Record<string, unknown>, price = 10000) {
  const res = await api(owner).post('/items', body);
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  const variants: string[] = res.body.variants.map((v: Json) => v.id);
  for (const v of variants)
    for (const l of lists)
      await api(owner).put(`/variants/${v}/prices/${l}`, { pricePaisa: price });
  return { id: res.body.id as string, variants };
}

beforeAll(async () => {
  t = await startApp();
  owner = (await t.login('OWNER')).token;
  cashier = (await t.login('CASHIER')).token;
  captain = (await t.login('CAPTAIN')).token;
  for (const code of ['DINE_IN', 'TAKEAWAY', 'DELIVERY'])
    lists.push((await api(owner).post('/price-lists', { code, name: code })).body.id);
}, 240_000);

afterAll(async () => {
  await t.stop();
});

describe('dashboard: what sold, size by size', () => {
  it('counts each variant and weight on its own, and bottles that went out inside a deal', async () => {
    const sajji = await mkItem({ name: 'Sajji', nameUr: 'سجی', kind: 'WEIGHT' }, 200000);
    const cola = await mkItem({
      name: 'Cola',
      kind: 'STANDARD',
      variants: [{ name: '500 ml' }, { name: '1.5 L' }],
    });
    const naan = await mkItem({ name: 'Naan', kind: 'STANDARD' }, 3000);
    const deal = await mkItem({ name: 'Cola Deal', kind: 'DEAL' }, 50000);
    const d = await api(owner).put(`/items/${deal.id}/deal`, {
      slots: [{ name: 'Drinks', qty: 2, options: [{ variantId: cola.variants[1] }] }],
    });
    expect(d.status, JSON.stringify(d.body)).toBe(200);

    const cash = (
      await api(owner).post('/payment-methods', {
        code: 'CASH',
        name: 'Cash',
        tender_class: 'CASH_OTHER',
        opens_drawer: true,
      })
    ).body.id;
    const today = (await api(cashier).post('/business-days/open', {})).body.businessDate;
    await api(cashier).post('/shifts/open', { openingFloatPaisa: 0 });

    const order = (await api(captain).post('/orders', { type: 'TAKEAWAY' })).body;
    const add = async (itemId: string, variantId: string, extra: Record<string, unknown>) => {
      const r = await api(captain).post(`/orders/${order.id}/items`, {
        itemId,
        variantId,
        ...extra,
      });
      expect(r.status, JSON.stringify(r.body)).toBe(201);
    };
    for (const weightG of [1000, 1000, 500]) await add(sajji.id, sajji.variants[0]!, { weightG });
    await add(cola.id, cola.variants[0]!, { qty: 3 });
    await add(cola.id, cola.variants[1]!, { qty: 1 });
    await add(naan.id, naan.variants[0]!, { qty: 4 });
    await add(deal.id, deal.variants[0]!, {});
    await api(captain).post(`/orders/${order.id}/send`, {});
    const bill = (await api(cashier).post(`/orders/${order.id}/bill`)).body;
    const paid = await api(cashier)
      .post(`/bills/${bill.id}/settle`, {
        tenders: [{ methodId: cash, amountPaisa: bill.totalPaisa, tenderedPaisa: bill.totalPaisa }],
      })
      .set('Idempotency-Key', `sold-items-${Date.now()}`);
    expect(paid.status, JSON.stringify(paid.body)).toBe(201);

    const res = await api(owner).get(`/reports/dashboard?from=${today}&to=${today}`);
    const sold = res.body.soldItems as Json[];
    const of = (name: string) => sold.find((s) => s.name === name);

    expect(of('Sajji')).toMatchObject({
      nameUr: 'سجی',
      qty: 3,
      weightG: 2500,
      revenuePaisa: 500000,
      sizes: [
        { variant: null, weightG: 1000, qty: 2 },
        { variant: null, weightG: 500, qty: 1 },
      ],
    });
    // 3 small + 1 large over the counter, 2 large inside the deal (whose money stays on the deal)
    expect(of('Cola')).toMatchObject({
      qty: 6,
      dealQty: 2,
      orders: 1,
      revenuePaisa: 40000,
      sizes: [
        { variant: '500 ml', weightG: null, qty: 3, dealQty: 0 },
        { variant: '1.5 L', weightG: null, qty: 3, dealQty: 2 },
      ],
    });
    // one variant, no weight: nothing to split
    expect(of('Naan')).toMatchObject({ qty: 4, sizes: [] });
    // the other cards count the deal's money once too: by category through its pieces, best sellers as the deal
    const total = (xs: Json[]) => xs.reduce((n, x) => n + x.revenuePaisa, 0);
    expect(total(res.body.categories)).toBe(bill.subtotalPaisa);
    expect(total(res.body.topItems)).toBe(bill.subtotalPaisa);
    const cost = await api(owner).get(`/inventory/food-cost?from=${today}&to=${today}`);
    expect(cost.status, JSON.stringify(cost.body)).toBe(200);
    expect(cost.body.totals.revenuePaisa).toBe(bill.subtotalPaisa);
    // the list adds up to the billed lines, so nothing is counted twice
    expect(sold.reduce((n, s) => n + s.revenuePaisa, 0)).toBe(bill.subtotalPaisa);
  });

  it('a backup of this trading day restores row for row into an empty database', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'erp-backup-day-'));
    const fresh = await startDb(['core', 'phase2']);
    const read = async (url: string) => {
      const c = new pg.Client({ connectionString: url });
      await c.connect();
      const names = await c.query<{ n: string }>(
        `SELECT table_name AS n FROM information_schema.tables WHERE table_schema = 'public'
          AND table_type = 'BASE TABLE' AND table_name NOT LIKE 'pgmigrations%'
          AND table_name NOT IN ('sessions', 'print_jobs') ORDER BY 1`,
      );
      const all: Record<string, string[]> = {};
      for (const { n } of names.rows) {
        const r = await c.query<{ r: string }>(
          `SELECT to_jsonb(t)::text AS r FROM "${n}" t
            ${n === 'audit_log' ? "WHERE action <> 'backup.restore'" : ''} ORDER BY 1`,
        );
        all[n] = r.rows.map((x) => x.r);
      }
      await c.end();
      return all;
    };
    try {
      const file = path.join(dir, 'day.erpbak');
      await backupTo(t.tdb.url, file);
      await restoreFrom(fresh.url, file);
      const [before, after] = [await read(t.tdb.url), await read(fresh.url)];
      expect(before['payments']!.length).toBeGreaterThan(0);
      expect(after).toEqual(before);
    } finally {
      await fresh.stop();
      rmSync(dir, { recursive: true, force: true });
    }
  }, 240_000);
});

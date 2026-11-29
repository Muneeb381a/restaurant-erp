import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, type TestApp } from './app-harness';

/**
 * Offline sales (ADR 0040): numbers reserved while online are what an offline till prints, and when the sale arrives the
 * server takes those numbers (and nothing else) and keeps the moment it happened.
 */
let t: TestApp;
let owner: string;
let cashier: string;
let dish: { id: string; variantId: string };
let cash: string;
const api = (tok: string) => t.as(tok);
let seq = 0;
const key = () => `off-${Date.now()}-${++seq}`;

beforeAll(async () => {
  t = await startApp();
  owner = (await t.login('OWNER')).token;
  cashier = (await t.login('CASHIER')).token;
  for (const code of ['DINE_IN', 'TAKEAWAY', 'DELIVERY'])
    await api(owner).post('/price-lists', { code, name: code });
  const item = await api(owner).post('/items', { kind: 'STANDARD', name: 'Offline dish' });
  for (const l of (await api(owner).get('/price-lists')).body.items as { id: string }[])
    await api(owner).put(`/variants/${item.body.variants[0].id}/prices/${l.id}`, {
      pricePaisa: 50000,
    });
  dish = { id: item.body.id, variantId: item.body.variants[0].id };
  cash = (
    await api(owner).post('/payment-methods', {
      code: 'CASH',
      name: 'Cash',
      tender_class: 'CASH_OTHER',
    })
  ).body.id;
  await api(cashier).post('/business-days/open', {});
  expect((await api(cashier).post('/shifts/open', { openingFloatPaisa: 100000 })).status).toBe(201);
}, 240_000);
afterAll(async () => t.stop());

describe('numbers reserved for a till that is going offline', () => {
  it('reserves a block of order and bill numbers once, without touching what others get', async () => {
    const a = await api(cashier).post('/number-blocks', { size: 5 });
    expect(a.status, JSON.stringify(a.body)).toBe(201);
    expect(a.body.order.to - a.body.order.from).toBe(4);
    expect(a.body.bill.to - a.body.bill.from).toBe(4);
    // the next online order gets the number AFTER the block
    const online = (await api(cashier).post('/orders', { type: 'TAKEAWAY' })).body;
    expect(online.orderNo).toBeGreaterThan(a.body.order.to);
    // a second block never overlaps the first
    const b = await api(cashier).post('/number-blocks', { size: 5 });
    expect(b.body.order.from).toBeGreaterThan(online.orderNo);
    expect((await api(cashier).post('/number-blocks', { size: 0 })).status).toBe(400);
    expect((await api(cashier).post('/number-blocks', { size: 201 })).status).toBe(400);
  });

  it('an offline order with its own id and a reserved number is accepted; a number nobody reserved is refused', async () => {
    const blocks = (await api(cashier).post('/number-blocks', { size: 3 })).body;
    const id = crypto.randomUUID();
    const made = await api(cashier).post('/orders', {
      id,
      type: 'TAKEAWAY',
      orderNo: blocks.order.from,
    });
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    expect(made.body).toMatchObject({ id, orderNo: blocks.order.from });
    // sent again (the connection dropped before the answer): the same order, not an error
    const again = await api(cashier).post('/orders', {
      id,
      type: 'TAKEAWAY',
      orderNo: blocks.order.from,
    });
    expect(again.status).toBe(201);
    expect(again.body.id).toBe(id);
    // a number nobody reserved
    const free = await api(cashier).post('/orders', {
      type: 'TAKEAWAY',
      orderNo: blocks.order.to + 500,
    });
    expect(free.status).toBe(409);
    expect(free.body.code).toBe('NUMBER_NOT_RESERVED');
    // a number reserved by a colleague is fine: at a change of shift another person sends what the first one sold
    const owners = await api(owner).post('/orders', { type: 'TAKEAWAY', orderNo: blocks.order.to });
    expect(owners.status, JSON.stringify(owners.body)).toBe(201);
    // ... but a number is never used twice
    const twice = await api(cashier).post('/orders', {
      type: 'TAKEAWAY',
      orderNo: blocks.order.to,
    });
    expect(twice.status).toBeGreaterThanOrEqual(400);
  });

  it('a whole offline sale: bill with a reserved number (safe to repeat), then payment at the moment it happened', async () => {
    const blocks = (await api(cashier).post('/number-blocks', { size: 3 })).body;
    const id = crypto.randomUUID();
    const at = new Date(Date.now() - 3 * 3600 * 1000).toISOString(); // three hours ago
    const o = await api(cashier)
      .post('/orders', { id, type: 'TAKEAWAY', orderNo: blocks.order.from })
      .set('Idempotency-Key', key())
      .set('X-Occurred-At', at);
    expect(o.status, JSON.stringify(o.body)).toBe(201);
    const added = await api(cashier)
      .post(`/orders/${id}/items`, { itemId: dish.id, variantId: dish.variantId, qty: 2 })
      .set('Idempotency-Key', key());
    expect(added.status, JSON.stringify(added.body)).toBe(201);
    expect((await api(cashier).post(`/orders/${id}/send`, {})).status).toBe(201);

    const bill = await api(cashier)
      .post(`/orders/${id}/bill`, { billNo: blocks.bill.from })
      .set('X-Occurred-At', at);
    expect(bill.status, JSON.stringify(bill.body)).toBe(201);
    expect(bill.body.billNo).toBe(blocks.bill.from);
    expect(bill.body.totalPaisa).toBe(100000);
    // repeating the same bill (a retry) gives the same bill
    const repeat = await api(cashier).post(`/orders/${id}/bill`, { billNo: blocks.bill.from });
    expect(repeat.status).toBe(201);
    expect(repeat.body.id).toBe(bill.body.id);
    // a bill number outside the block is refused
    const stray = await api(cashier).post(`/orders/${id}/bill`, { billNo: blocks.bill.to + 900 });
    expect([409]).toContain(stray.status);

    const settled = await api(cashier)
      .post(`/bills/${bill.body.id}/settle`, {
        tenders: [{ methodId: cash, amountPaisa: 100000, tenderedPaisa: 100000 }],
      })
      .set('Idempotency-Key', key())
      .set('X-Occurred-At', at);
    expect(settled.status, JSON.stringify(settled.body)).toBe(201);
    // the bill carries the moment of the sale, not the moment it arrived
    const row = await t.kdb
      .selectFrom('bills')
      .select(['settled_at', 'bill_no'])
      .where('id', '=', bill.body.id)
      .executeTakeFirstOrThrow();
    expect(row.bill_no).toBe(blocks.bill.from);
    expect(new Date(row.settled_at!).toISOString()).toBe(at);
    // a time from the future, or too old, is ignored (the request simply happens now)
    const nowish = await api(cashier)
      .post('/orders', { type: 'TAKEAWAY' })
      .set('Idempotency-Key', key())
      .set('X-Occurred-At', new Date(Date.now() + 3600 * 1000).toISOString());
    expect(nowish.status).toBe(201);
  });
});

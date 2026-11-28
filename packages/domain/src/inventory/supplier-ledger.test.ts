import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { payChoices, supplierStatement } from './supplier-ledger';

const P = (id: string, at: string, totalPaisa: number) => ({ id, at, totalPaisa });
const Y = (id: string, at: string, amountPaisa: number, purchaseId: string | null = null) => ({
  id,
  at,
  amountPaisa,
  purchaseId,
  source: 'BANK',
});

describe('a supplier account', () => {
  it('runs the balance line by line, purchases before payments at the same moment', () => {
    const s = supplierStatement(
      [P('a', '2026-11-01T10:00:00Z', 10000), P('b', '2026-11-05T10:00:00Z', 5000)],
      [Y('p1', '2026-11-03T10:00:00Z', 4000), Y('p2', '2026-11-05T10:00:00Z', 1000)],
    );
    expect(s.entries.map((e) => [e.kind, e.balancePaisa])).toEqual([
      ['PURCHASE', 10000],
      ['PAYMENT', 6000],
      ['PURCHASE', 11000],
      ['PAYMENT', 10000],
    ]);
    expect(s.boughtPaisa).toBe(15000);
    expect(s.paidPaisa).toBe(5000);
    expect(s.owedPaisa).toBe(10000);
  });

  it('pays the oldest purchase first when a payment is in parts', () => {
    const s = supplierStatement(
      [P('a', '2026-11-01T10:00:00Z', 10000), P('b', '2026-11-05T10:00:00Z', 5000)],
      [Y('p1', '2026-11-06T10:00:00Z', 12000)],
    );
    expect(s.purchases).toEqual([
      { id: 'a', paidPaisa: 10000, leftPaisa: 0, status: 'PAID' },
      { id: 'b', paidPaisa: 2000, leftPaisa: 3000, status: 'PART' },
    ]);
  });

  it('a payment made with a purchase belongs to that purchase, the rest goes to the oldest', () => {
    const s = supplierStatement(
      [P('a', '2026-11-01T10:00:00Z', 10000), P('b', '2026-11-05T10:00:00Z', 5000)],
      [Y('p1', '2026-11-05T10:00:01Z', 5000, 'b'), Y('p2', '2026-11-06T10:00:00Z', 3000)],
    );
    expect(s.purchases.find((x) => x.id === 'b')!.status).toBe('PAID');
    expect(s.purchases.find((x) => x.id === 'a')).toMatchObject({
      paidPaisa: 3000,
      leftPaisa: 7000,
      status: 'PART',
    });
  });

  it('an unpaid purchase and an empty account', () => {
    expect(supplierStatement([P('a', '2026-11-01T10:00:00Z', 100)], []).purchases[0]!.status).toBe(
      'UNPAID',
    );
    expect(supplierStatement([], [])).toMatchObject({ entries: [], owedPaisa: 0, boughtPaisa: 0 });
  });

  it('what each purchase got adds up to what was paid, and the last balance is what is owed', () => {
    const amount = fc.integer({ min: 1, max: 1_000_000 });
    fc.assert(
      fc.property(
        fc.array(amount, { minLength: 0, maxLength: 12 }),
        fc.array(amount, { minLength: 0, maxLength: 12 }),
        (boughts, pays) => {
          const purchases = boughts.map((t, i) =>
            P(`b${i}`, `2026-01-${String(i + 1).padStart(2, '0')}T08:00:00Z`, t),
          );
          const totalBought = boughts.reduce((n, x) => n + x, 0);
          // never pay more than is owed (the API refuses it)
          let room = totalBought;
          const payments = pays.flatMap((p, i) => {
            const a = Math.min(p, room);
            room -= a;
            return a > 0
              ? [Y(`y${i}`, `2026-02-${String(i + 1).padStart(2, '0')}T08:00:00Z`, a)]
              : [];
          });
          const s = supplierStatement(purchases, payments);
          const allocated = s.purchases.reduce((n, x) => n + x.paidPaisa, 0);
          expect(allocated).toBe(s.paidPaisa);
          for (const x of s.purchases) {
            expect(x.leftPaisa).toBeGreaterThanOrEqual(0);
            expect(x.paidPaisa + x.leftPaisa).toBe(
              purchases.find((p) => p.id === x.id)!.totalPaisa,
            );
          }
          expect(s.owedPaisa).toBe(totalBought - s.paidPaisa);
          const last = s.entries.at(-1);
          expect(last ? last.balancePaisa : 0).toBe(s.owedPaisa);
        },
      ),
    );
  });
});

describe('quick amounts to pay', () => {
  it('offers all of it, about half, and what is left on the oldest purchase', () => {
    expect(payChoices(100000, 30000)).toEqual([
      { kind: 'FULL', amountPaisa: 100000 },
      { kind: 'HALF', amountPaisa: 50000 },
      { kind: 'OLDEST', amountPaisa: 30000 },
    ]);
  });
  it('rounds the half to a whole rupee and never repeats or exceeds what is owed', () => {
    expect(payChoices(10150, null)).toEqual([
      { kind: 'FULL', amountPaisa: 10150 },
      { kind: 'HALF', amountPaisa: 5100 },
    ]);
    expect(payChoices(100000, 50000).map((c) => c.kind)).toEqual(['FULL', 'HALF']); // same as the half
    expect(payChoices(100000, 100000).map((c) => c.kind)).toEqual(['FULL', 'HALF']); // the whole is FULL
    expect(payChoices(100, null)).toEqual([{ kind: 'FULL', amountPaisa: 100 }]); // half is below a rupee
    expect(payChoices(0, null)).toEqual([]);
    expect(payChoices(-5, 3)).toEqual([]);
  });
});

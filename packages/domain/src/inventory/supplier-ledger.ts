/**
 * A supplier's account, as pure arithmetic on integer paisa. What we bought from them and what we paid them, in order,
 * with the balance after each line, and for each purchase how much of it has been paid. Payments come in any size, at any
 * time (all at once, in parts, later), so a payment that was made with a purchase belongs to that purchase and every other
 * payment goes to the oldest purchase that is still unpaid.
 */

export interface LedgerPurchase {
  id: string;
  /** ISO time it was posted. */
  at: string;
  totalPaisa: number;
  ref?: string | null;
}

export interface LedgerPayment {
  id: string;
  at: string;
  amountPaisa: number;
  /** Set when the payment was made together with that purchase. */
  purchaseId?: string | null;
  source: string;
  note?: string | null;
}

export type PurchaseStatus = 'PAID' | 'PART' | 'UNPAID';

export interface StatementEntry {
  kind: 'PURCHASE' | 'PAYMENT';
  id: string;
  at: string;
  amountPaisa: number;
  /** What is owed after this line. */
  balancePaisa: number;
  ref?: string | null;
  source?: string;
  note?: string | null;
}

export interface PurchaseState {
  id: string;
  paidPaisa: number;
  leftPaisa: number;
  status: PurchaseStatus;
}

export interface SupplierStatement {
  entries: StatementEntry[];
  purchases: PurchaseState[];
  boughtPaisa: number;
  paidPaisa: number;
  owedPaisa: number;
}

const sum = (xs: readonly number[]): number => xs.reduce((n, x) => n + x, 0);

export function supplierStatement(
  purchases: readonly LedgerPurchase[],
  payments: readonly LedgerPayment[],
): SupplierStatement {
  const byTime = <T extends { at: string }>(a: T, b: T): number => a.at.localeCompare(b.at);
  const orderedPurchases = [...purchases].sort(byTime);

  // 1) a payment made with a purchase pays that purchase (never more than it came to)
  const paid = new Map<string, number>(orderedPurchases.map((p) => [p.id, 0]));
  let pool = 0;
  const tied = new Map<string, number>();
  for (const pay of payments) {
    if (pay.purchaseId && paid.has(pay.purchaseId))
      tied.set(pay.purchaseId, (tied.get(pay.purchaseId) ?? 0) + pay.amountPaisa);
    else pool += pay.amountPaisa;
  }
  for (const p of orderedPurchases) {
    const t = Math.min(p.totalPaisa, tied.get(p.id) ?? 0);
    paid.set(p.id, t);
    pool += (tied.get(p.id) ?? 0) - t; // an overshoot (cannot happen from the API) is not lost
  }
  // 2) every other payment goes to the oldest purchase that is still unpaid
  for (const p of orderedPurchases) {
    if (pool <= 0) break;
    const room = p.totalPaisa - (paid.get(p.id) ?? 0);
    const take = Math.min(room, pool);
    paid.set(p.id, (paid.get(p.id) ?? 0) + take);
    pool -= take;
  }

  const states: PurchaseState[] = orderedPurchases.map((p) => {
    const got = paid.get(p.id) ?? 0;
    const left = p.totalPaisa - got;
    return {
      id: p.id,
      paidPaisa: got,
      leftPaisa: left,
      status: left <= 0 ? 'PAID' : got > 0 ? 'PART' : 'UNPAID',
    };
  });

  // the account in time order: a purchase comes before a payment made at the same moment
  const lines: Omit<StatementEntry, 'balancePaisa'>[] = [
    ...purchases.map((p) => ({
      kind: 'PURCHASE' as const,
      id: p.id,
      at: p.at,
      amountPaisa: p.totalPaisa,
      ref: p.ref ?? null,
    })),
    ...payments.map((p) => ({
      kind: 'PAYMENT' as const,
      id: p.id,
      at: p.at,
      amountPaisa: p.amountPaisa,
      source: p.source,
      note: p.note ?? null,
    })),
  ].sort(
    (a, b) => a.at.localeCompare(b.at) || (a.kind === b.kind ? 0 : a.kind === 'PURCHASE' ? -1 : 1),
  );
  let balance = 0;
  const entries: StatementEntry[] = lines.map((l) => {
    balance += l.kind === 'PURCHASE' ? l.amountPaisa : -l.amountPaisa;
    return { ...l, balancePaisa: balance };
  });

  const bought = sum(purchases.map((p) => p.totalPaisa));
  const paidTotal = sum(payments.map((p) => p.amountPaisa));
  return {
    entries,
    purchases: states,
    boughtPaisa: bought,
    paidPaisa: paidTotal,
    owedPaisa: bought - paidTotal,
  };
}

/** One quick choice when paying: what it is called and how much. */
export interface PayChoice {
  kind: 'FULL' | 'HALF' | 'OLDEST';
  amountPaisa: number;
}

/**
 * The amounts worth offering as one tap: all that is owed, about half of it (to the whole rupee), and what is left on the
 * oldest unpaid purchase. Each is above zero and not above what is owed, and none repeats another.
 */
export function payChoices(owedPaisa: number, oldestLeftPaisa: number | null): PayChoice[] {
  if (owedPaisa <= 0) return [];
  const out: PayChoice[] = [{ kind: 'FULL', amountPaisa: owedPaisa }];
  const half = Math.round(owedPaisa / 2 / 100) * 100;
  if (half > 0 && half < owedPaisa) out.push({ kind: 'HALF', amountPaisa: half });
  if (
    oldestLeftPaisa !== null &&
    oldestLeftPaisa > 0 &&
    oldestLeftPaisa < owedPaisa &&
    !out.some((c) => c.amountPaisa === oldestLeftPaisa)
  )
    out.push({ kind: 'OLDEST', amountPaisa: oldestLeftPaisa });
  return out;
}

import { useEffect } from 'react';
import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { api } from './api';
import { useAuth } from './auth-store';
import { useOnline } from './online';
import { storageKey } from './tenant';

/**
 * Token (order) and bill numbers reserved from the server while online (ADR 0040). An offline till prints its numbers from
 * here; the server accepts them when the sale arrives because it gave them out itself. A block belongs to ONE business day:
 * when the day changes the leftovers are dropped.
 */
interface Block {
  businessDayId: string;
  order: { from: number; to: number };
  bill: { from: number; to: number };
}

interface NumbersState {
  businessDayId: string | null;
  orders: number[];
  bills: number[];
  add: (b: Block) => void;
  takeOrder: () => number | null;
  takeBill: () => number | null;
}

const range = (r: { from: number; to: number }): number[] =>
  Array.from({ length: r.to - r.from + 1 }, (_, i) => r.from + i);

export const useNumbers = create<NumbersState>()(
  persist(
    (set, get) => ({
      businessDayId: null,
      orders: [],
      bills: [],
      add: (b) => {
        const same = get().businessDayId === b.businessDayId;
        set({
          businessDayId: b.businessDayId,
          orders: [...(same ? get().orders : []), ...range(b.order)],
          bills: [...(same ? get().bills : []), ...range(b.bill)],
        });
      },
      takeOrder: () => {
        const [n, ...rest] = get().orders;
        if (n === undefined) return null;
        set({ orders: rest });
        return n;
      },
      takeBill: () => {
        const [n, ...rest] = get().bills;
        if (n === undefined) return null;
        set({ bills: rest });
        return n;
      },
    }),
    { name: storageKey('erp-numbers') },
  ),
);

/** Ask for a new block when fewer than this many of either kind are left. */
export const LOW_WATER = 10;
const BLOCK = 30;

/** Mounted once in the shell: keeps a supply of numbers on the device while the server can be reached. */
export function useNumberSupply(dayOpen: boolean): void {
  const online = useOnline();
  const signedIn = useAuth((s) => s.tokens !== null);
  const low = useNumbers((s) => s.orders.length < LOW_WATER || s.bills.length < LOW_WATER);
  useEffect(() => {
    if (!online || !signedIn || !dayOpen || !low) return;
    let cancelled = false;
    void api<Block>('/number-blocks', { method: 'POST', body: { size: BLOCK } })
      .then((b) => {
        if (!cancelled) useNumbers.getState().add(b);
      })
      .catch(() => undefined); // no permission, no day, or offline: try again at the next change
    return () => {
      cancelled = true;
    };
  }, [online, signedIn, dayOpen, low]);
}

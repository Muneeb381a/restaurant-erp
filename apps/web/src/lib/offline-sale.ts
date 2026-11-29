import { asPaisa, computeBill, priceLine, type BillTotals } from '@erp/domain';
import type { MenuItem } from './types';

/**
 * Pricing done on the till while the internet is down (ADR 0040). Same pure code as the server (integer paisa, half-up),
 * and the server recomputes when the bill arrives: if the two ever disagreed, the bill would be refused, not changed.
 */
export interface AddInput {
  variantId: string;
  qty?: number;
  weightG?: number;
  modifierIds?: string[];
}

export function priceLocalAdd(
  item: MenuItem,
  add: AddInput,
): { unitPaisa: number; lineTotalPaisa: number } | null {
  const variant = item.variants.find((v) => v.id === add.variantId);
  if (!variant || item.kind === 'DEAL') return null; // deals need the server (phase 2)
  const chosen = new Set(add.modifierIds ?? []);
  const delta = item.modifierGroups
    .flatMap((g) => g.modifiers)
    .filter((m) => chosen.has(m.id))
    .reduce((s, m) => s + m.priceDeltaPaisa, 0);
  const priced = priceLine({
    kind: item.kind,
    unitPricePaisa: asPaisa(variant.pricePaisa),
    qty: item.kind === 'WEIGHT' ? 1 : (add.qty ?? 1),
    ...(item.kind === 'WEIGHT' ? { weightG: add.weightG ?? 0 } : {}),
    modifiersDeltaPerUnitPaisa: asPaisa(delta),
  });
  return { unitPaisa: priced.unitTotalPaisa, lineTotalPaisa: priced.lineTotalPaisa };
}

export type Settings = Record<string, unknown>;

/** Why this till cannot bill without the server, or null when it can. */
export function offlineBillBlocker(
  settings: Settings | undefined,
): 'NO_SETTINGS' | 'TAX_ON' | null {
  if (!settings) return 'NO_SETTINGS';
  return settings['tax.enabled'] === true ? 'TAX_ON' : null;
}

export function offlineTotals(subtotalPaisa: number, settings: Settings): BillTotals {
  const bps = settings['billing.service_charge_bps'];
  return computeBill({
    subtotalPaisa: asPaisa(subtotalPaisa),
    serviceChargeBps: typeof bps === 'number' ? bps : 0,
    roundToRupee: settings['billing.round_to_rupee'] === true,
  });
}

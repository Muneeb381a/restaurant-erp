/**
 * How stock is shown and typed on screen. The ledger keeps every quantity in the smallest unit (grams, millilitres,
 * pieces); people think in kilograms, litres, dozens. This turns one into the other. It never changes what is stored,
 * and it uses plain numbers only for display and for typing (the server does the exact arithmetic).
 */

export type BaseUom = 'g' | 'ml' | 'pcs';

export interface UnitChoice {
  /** What the person sees ("kg"). */
  label: string;
  /** How many stored units one of these is. */
  factor: number;
}

/** The units a person may type a quantity in, for an ingredient stored in `base`. The first is the usual one. */
export function unitChoices(base: BaseUom): UnitChoice[] {
  if (base === 'g')
    return [
      { label: 'kg', factor: 1000 },
      { label: 'g', factor: 1 },
    ];
  if (base === 'ml')
    return [
      { label: 'L', factor: 1000 },
      { label: 'ml', factor: 1 },
    ];
  return [
    { label: 'pcs', factor: 1 },
    { label: 'dozen', factor: 12 },
  ];
}

/** Up to two decimals, no trailing zeros ("2.5", "14.8", "3"). */
export function trimNumber(n: number, decimals = 2): string {
  const f = 10 ** decimals;
  const r = Math.round(n * f) / f;
  return String(Object.is(r, -0) ? 0 : r);
}

/** "14.8 kg" / "300 g" / "2.5 L" / "40 pcs": the big unit once there is at least one of it. */
export function displayQty(base: number | string, uom: BaseUom): string {
  const n = Number(base);
  if (!Number.isFinite(n)) return `0 ${uom}`;
  if (uom === 'g') return Math.abs(n) >= 1000 ? `${trimNumber(n / 1000)} kg` : `${trimNumber(n)} g`;
  if (uom === 'ml')
    return Math.abs(n) >= 1000 ? `${trimNumber(n / 1000)} L` : `${trimNumber(n)} ml`;
  return `${trimNumber(n)} pcs`;
}

/** A typed quantity in a chosen unit, as stored units. "2.5" kg -> 2500. Null when it is not a positive number. */
export function toBase(text: string, factor: number): number | null {
  const v = Number(text.trim());
  if (!text.trim() || !Number.isFinite(v) || v < 0) return null;
  return Math.round(v * factor * 1000) / 1000;
}

/** Stored units as a typed number in a chosen unit (for filling a box): 2500 -> "2.5". */
export function fromBase(base: number | string, factor: number): string {
  return trimNumber(Number(base) / factor, 3);
}

/** What one kg / litre / piece costs, in paisa, from the stored average cost per stored unit (paisa per g/ml/pc). */
export function costPerUnitPaisa(avgCostPerBase: number | string, uom: BaseUom): number {
  const per = Number(avgCostPerBase);
  if (!Number.isFinite(per)) return 0;
  return Math.round(per * (uom === 'pcs' ? 1 : 1000));
}

/** "kg", "L" or "pc": the unit a price is quoted per. */
export const priceUnit = (uom: BaseUom): string => (uom === 'g' ? 'kg' : uom === 'ml' ? 'L' : 'pc');

export type StockState = 'OUT' | 'LOW' | 'OK';

export interface StockLike {
  onHand: number | string;
  reorderLevel: number | string | null;
}

/** Out (nothing or less than nothing), Low (at or under the reorder level), otherwise OK. */
export function stockState(i: StockLike): StockState {
  const on = Number(i.onHand);
  if (on <= 0) return 'OUT';
  if (i.reorderLevel !== null && i.reorderLevel !== '' && on <= Number(i.reorderLevel))
    return 'LOW';
  return 'OK';
}

/** How full the shelf is against twice the reorder level, 0..100, for the little bar. Null when no level is set. */
export function levelPercent(i: StockLike): number | null {
  if (i.reorderLevel === null || i.reorderLevel === '' || Number(i.reorderLevel) <= 0) return null;
  const full = Number(i.reorderLevel) * 2;
  return Math.max(0, Math.min(100, Math.round((Number(i.onHand) / full) * 100)));
}

export interface ShoppingItem {
  name: string;
  uom: BaseUom;
  onHand: number;
  reorderLevel: number | null;
}

/** How much to buy to get back to twice the reorder level (at least the reorder level), in stored units. */
export function suggestedBuy(i: { onHand: number; reorderLevel: number }): number {
  const want = i.reorderLevel * 2 - Math.max(i.onHand, 0);
  return Math.max(want, i.reorderLevel);
}

/** A purchase quantity rounded UP to something a shop can actually weigh: 0.5 kg, 0.5 L, whole pieces. */
export function roundBuy(base: number, uom: BaseUom): number {
  if (uom === 'pcs') return Math.ceil(base);
  return Math.ceil(base / 500) * 500;
}

/** The "what to buy" message, ready to paste into WhatsApp. */
export function shoppingText(restaurant: string, date: string, items: ShoppingItem[]): string {
  const lines = items
    .filter((i) => i.reorderLevel !== null)
    .map((i) => {
      const buy = roundBuy(
        suggestedBuy({ onHand: i.onHand, reorderLevel: i.reorderLevel! }),
        i.uom,
      );
      return `- ${i.name}: ${displayQty(buy, i.uom)}  (have ${displayQty(Math.max(i.onHand, 0), i.uom)})`;
    });
  return [`${restaurant} - shopping list ${date}`, '', ...lines].join('\n');
}

// ───────────────────────────── packs: packets, cartons, bottles ─────────────────────────────

/** What an ingredient is bought in, as far as the screens need to know. */
export interface PackLike {
  baseUom: BaseUom;
  purchaseUom: string;
  purchaseToBase: number | string;
  /** A bulk pack used to type how much came in (a carton of 24 bottles); the item is counted and priced per unit. */
  bulkLabel?: string | null;
  bulkSize?: number | string | null;
}

const PLAIN_UNITS = new Set([
  'kg',
  'g',
  'l',
  'litre',
  'liter',
  'ml',
  'piece',
  'pieces',
  'pc',
  'pcs',
  'dozen',
]);

/** The pack (packet of 200 g, carton of 12) when the item is bought in one; null for kg / litre / piece / dozen. */
export function packOf(i: PackLike): UnitChoice | null {
  const factor = Number(i.purchaseToBase);
  const label = i.purchaseUom.trim();
  if (!label || !(factor > 1) || PLAIN_UNITS.has(label.toLowerCase())) return null;
  return { label, factor };
}

/** "packet" -> "packets" (a quantity of exactly 1 stays singular). */
const UNCHANGED_UNITS = new Set(['kg', 'g', 'ml', 'l']);
export const plural = (label: string, n: number): string =>
  n === 1 || /s$/i.test(label) || UNCHANGED_UNITS.has(label.toLowerCase()) ? label : `${label}s`;

/** The name of a single piece when it has one ("bottle", "can"): counted per piece, priced per piece. Null otherwise. */
export function singleUnit(i: PackLike): string | null {
  const label = i.purchaseUom.trim();
  if (i.baseUom !== 'pcs' || Number(i.purchaseToBase) !== 1 || !label) return null;
  return PLAIN_UNITS.has(label.toLowerCase()) ? null : label;
}

/** The bulk pack (carton of 24) in stored units, when the item has one. */
export function bulkOf(i: PackLike): UnitChoice | null {
  const size = Number(i.bulkSize);
  const label = i.bulkLabel?.trim();
  if (!label || !(size > 1)) return null;
  return { label, factor: size * Number(i.purchaseToBase) };
}

/**
 * The units a quantity can be typed in, with their size in stored units: the unit the item is counted in first (packet,
 * bottle, kg ...), then its bulk pack (carton), then the small units (g, ml, dozen).
 */
export function unitsFor(i: PackLike): UnitChoice[] {
  const pack = packOf(i);
  const single = singleUnit(i);
  const bulk = bulkOf(i);
  const out: UnitChoice[] = [];
  if (pack) out.push(pack);
  if (single) out.push({ label: single, factor: Number(i.purchaseToBase) });
  if (bulk) out.push(bulk);
  for (const u of unitChoices(i.baseUom)) {
    if (single && u.label === 'pcs') continue;
    if (out.some((o) => o.label.toLowerCase() === u.label.toLowerCase())) continue;
    out.push(u);
  }
  return out;
}

/** What is on the shelf: "72 bottles" with "3 cartons" under it, "17 packets" with "3.4 kg", or just "14.8 kg". */
export function displayStock(i: PackLike & { onHand: number | string }): {
  main: string;
  sub: string | null;
} {
  const pack = packOf(i);
  const single = singleUnit(i);
  const bulk = bulkOf(i);
  const on = Number(i.onHand);
  const bulkText = bulk
    ? `${trimNumber(on / bulk.factor)} ${plural(bulk.label, Math.abs(on / bulk.factor))}`
    : null;
  if (pack) {
    const n = on / pack.factor;
    return {
      main: `${trimNumber(n)} ${plural(pack.label, Math.abs(n))}`,
      sub: bulkText ?? displayQty(on, i.baseUom),
    };
  }
  if (single) return { main: `${trimNumber(on)} ${plural(single, Math.abs(on))}`, sub: bulkText };
  return { main: displayQty(on, i.baseUom), sub: bulkText };
}

/**
 * The price of one shop unit and what it is called (per kg, per packet ...): the price that was typed for the item. Older
 * data without one falls back to what the average cost works out to.
 */
export function priceLabel(
  i: PackLike & { avgCostPerBase: number | string; pricePaisa?: number | null },
): { paisa: number; unit: string } {
  const pack = packOf(i);
  const unit = pack ? pack.label : (singleUnit(i) ?? shopUnitLabel(i));
  if (i.pricePaisa !== undefined && i.pricePaisa !== null) return { paisa: i.pricePaisa, unit };
  if (pack) return { paisa: Math.round(Number(i.avgCostPerBase) * pack.factor), unit };
  return {
    paisa: Math.round(Number(i.avgCostPerBase) * Number(i.purchaseToBase)),
    unit,
  };
}

/** "kg" for something bought by the kilo, "litre" ..., else what it is bought in. */
function shopUnitLabel(i: PackLike): string {
  const l = i.purchaseUom.trim().toLowerCase();
  if (l === 'l' || l === 'liter') return 'litre';
  if (l === 'pcs' || l === 'pieces' || l === 'pc') return 'piece';
  return i.purchaseUom.trim() || priceUnit(i.baseUom);
}

/**
 * The items to offer when buying from a supplier: those in the categories it supplies. A supplier with no categories
 * (or "show all") gets every item.
 */
export function itemsForSupplier<T extends { categoryId: string | null }>(
  items: readonly T[],
  supplierCategoryIds: readonly string[] | undefined,
  showAll: boolean,
): T[] {
  if (showAll || !supplierCategoryIds || supplierCategoryIds.length === 0) return [...items];
  const wanted = new Set(supplierCategoryIds);
  return items.filter((i) => i.categoryId !== null && wanted.has(i.categoryId));
}

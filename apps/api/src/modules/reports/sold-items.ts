import { sql, type Kysely } from 'kysely';
import type { DB } from '../../db/types';

/**
 * "What sold and how many": one row per dish (size = null) and one per size of it, where a size is the
 * variant (Half, Full, 1.5 L) plus, for weighed dishes, the weight on the line (1 kg, 500 g).
 */
export interface SoldRow {
  itemId: string;
  isTotal: boolean;
  variantId: string | null;
  weightG: number | null;
  name: string;
  nameUr: string | null;
  category: string;
  variant: string | null;
  variantUr: string | null;
  variantSort: number | null;
  variantCount: number;
  qty: number;
  dealQty: number;
  orders: number;
  weightTotalG: number;
  revenue: number;
}

export interface SoldSize {
  /** null when the dish has only one variant: there is nothing to tell apart */
  variant: string | null;
  variantUr: string | null;
  weightG: number | null;
  qty: number;
  dealQty: number;
}

export interface SoldItem {
  id: string;
  name: string;
  nameUr: string | null;
  category: string;
  qty: number;
  /** of `qty`, how many went out as part of a deal */
  dealQty: number;
  orders: number;
  weightG: number;
  /** billed money only: a deal's price stays on the deal, not on the dishes inside it */
  revenuePaisa: number;
  sizes: SoldSize[];
}

export async function soldRows(
  db: Kysely<DB>,
  branchId: string,
  from: string,
  to: string,
): Promise<SoldRow[]> {
  const r = await sql<SoldRow>`
    WITH lines AS (
      SELECT oi.item_id, oi.variant_id, oi.weight_g, oi.order_id, oi.qty, oi.line_total_paisa,
             oi.parent_order_item_id IS NOT NULL AS in_deal
      FROM order_items oi JOIN orders o ON o.id = oi.order_id JOIN business_days d ON d.id = o.business_day_id
      WHERE o.branch_id = ${branchId} AND o.status = 'SETTLED' AND oi.status <> 'VOID'
        AND d.business_date BETWEEN ${from} AND ${to}
    ), sums AS (
      SELECT item_id, variant_id, weight_g, GROUPING(variant_id) = 1 AS is_total,
             sum(qty)::float8 AS qty,
             COALESCE(sum(qty) FILTER (WHERE in_deal), 0)::float8 AS deal_qty,
             count(DISTINCT order_id)::int AS orders,
             COALESCE(sum(weight_g), 0)::float8 AS weight_total_g,
             COALESCE(sum(line_total_paisa) FILTER (WHERE NOT in_deal), 0)::float8 AS revenue
      FROM lines
      GROUP BY GROUPING SETS ((item_id), (item_id, variant_id, weight_g))
    )
    SELECT s.item_id AS "itemId", s.is_total AS "isTotal", s.variant_id AS "variantId",
           s.weight_g AS "weightG", i.name, i.name_ur AS "nameUr",
           COALESCE(c.name, 'Uncategorised') AS category,
           v.name AS variant, v.name_ur AS "variantUr", v.sort AS "variantSort",
           (SELECT count(*)::int FROM item_variants x WHERE x.item_id = s.item_id) AS "variantCount",
           s.qty, s.deal_qty AS "dealQty", s.orders, s.weight_total_g AS "weightTotalG", s.revenue
    FROM sums s
    JOIN items i ON i.id = s.item_id
    LEFT JOIN categories c ON c.id = i.category_id
    LEFT JOIN item_variants v ON v.id = s.variant_id
  `.execute(db);
  return r.rows;
}

/** Dishes with the most sold first; sizes in menu order, heavier weighings first. */
export function groupSoldItems(rows: SoldRow[]): SoldItem[] {
  const sizes = new Map<string, SoldRow[]>();
  for (const r of rows) if (!r.isTotal) sizes.set(r.itemId, [...(sizes.get(r.itemId) ?? []), r]);
  return rows
    .filter((r) => r.isTotal)
    .map((t) => ({
      id: t.itemId,
      name: t.name,
      nameUr: t.nameUr,
      category: t.category,
      qty: t.qty,
      dealQty: t.dealQty,
      orders: t.orders,
      weightG: t.weightTotalG,
      revenuePaisa: t.revenue,
      sizes: (sizes.get(t.itemId) ?? [])
        .sort(
          (a, b) =>
            (a.variantSort ?? 0) - (b.variantSort ?? 0) ||
            (a.variant ?? '').localeCompare(b.variant ?? '') ||
            (b.weightG ?? 0) - (a.weightG ?? 0),
        )
        .map((s) => ({
          variant: s.variantCount > 1 ? s.variant : null,
          variantUr: s.variantCount > 1 ? s.variantUr : null,
          weightG: s.weightG,
          qty: s.qty,
          dealQty: s.dealQty,
        }))
        // a dish with one variant and no weight has no sizes worth listing
        .filter((s) => s.variant !== null || s.weightG !== null),
    }))
    .sort(
      (a, b) => b.qty - a.qty || b.revenuePaisa - a.revenuePaisa || a.name.localeCompare(b.name),
    );
}

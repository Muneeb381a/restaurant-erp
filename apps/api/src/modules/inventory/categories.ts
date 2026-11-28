import { sql } from 'kysely';
import type { AppContext } from '../../http/context';
import { AppError } from '../../http/errors';
import { withTx, type Queryable } from '../../shared/tx';
import { writeAudit } from '../audit/audit.service';
import type { Actor } from '../orders/orders.service';

/**
 * Stock categories (Meat, Spices and masala, Drinks and bottles ...). An ingredient belongs to one; a supplier says which
 * ones it supplies. Names are unique per branch ignoring case. A category is never deleted: it is switched off.
 */

/** A starting list for a desi restaurant; added with one tap, only the ones that do not exist yet. */
export const SUGGESTED_CATEGORIES: { name: string; nameUr: string }[] = [
  { name: 'Meat & chicken', nameUr: 'گوشت اور چکن' },
  { name: 'Vegetables & fruit', nameUr: 'سبزی اور پھل' },
  { name: 'Spices & masala', nameUr: 'مصالحے' },
  { name: 'Rice, atta & dal', nameUr: 'چاول، آٹا اور دال' },
  { name: 'Oil & ghee', nameUr: 'تیل اور گھی' },
  { name: 'Dairy & eggs', nameUr: 'دودھ، دہی اور انڈے' },
  { name: 'Drinks & bottles', nameUr: 'مشروبات اور بوتلیں' },
  { name: 'Packaging', nameUr: 'پیکنگ' },
  { name: 'Cleaning', nameUr: 'صفائی' },
  { name: 'Other', nameUr: 'دیگر' },
];

const bad = (message: string): AppError => new AppError(400, 'VALIDATION_FAILED', message);

const audit = (
  q: Queryable,
  a: Actor,
  action: string,
  id: string,
  before: unknown,
  after: unknown,
) =>
  writeAudit(q, {
    branchId: a.branchId,
    userId: a.userId,
    deviceId: a.deviceId,
    action,
    entity: 'stock_category',
    entityId: id,
    before,
    after,
  });

const clean = (s: string): string => s.trim().replace(/\s+/g, ' ');

export async function listCategories(db: Queryable, branchId: string) {
  const rows = await db
    .selectFrom('stock_categories as c')
    .select([
      'c.id as id',
      'c.name as name',
      'c.name_ur as nameUr',
      'c.sort as sort',
      'c.is_active as isActive',
      sql<number>`(SELECT count(*)::int FROM ingredients i WHERE i.category_id = c.id AND i.is_active)`.as(
        'items',
      ),
    ])
    .where('c.branch_id', '=', branchId)
    .orderBy('c.sort')
    .orderBy('c.name')
    .execute();
  return rows;
}

/** The id of the category with this name, making it if it is new (case and extra spaces ignored). */
export async function findOrCreateCategory(
  q: Queryable,
  branchId: string,
  name: string,
  nameUr?: string | null,
): Promise<string> {
  const n = clean(name);
  if (!n) throw bad('A category needs a name');
  if (n.length > 40) throw bad('A category name can be up to 40 characters');
  const found = await q
    .selectFrom('stock_categories')
    .select(['id', 'is_active'])
    .where('branch_id', '=', branchId)
    .where(sql`lower(btrim(name))`, '=', n.toLowerCase())
    .executeTakeFirst();
  if (found) {
    if (!found.is_active)
      await q
        .updateTable('stock_categories')
        .set({ is_active: true })
        .where('id', '=', found.id)
        .execute();
    return found.id;
  }
  const row = await q
    .insertInto('stock_categories')
    .values({
      branch_id: branchId,
      name: n,
      name_ur: nameUr ?? null,
      sort: (
        await q
          .selectFrom('stock_categories')
          .select(sql<number>`coalesce(max(sort), 0)::int + 1`.as('next'))
          .where('branch_id', '=', branchId)
          .executeTakeFirstOrThrow()
      ).next,
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  return row.id;
}

export function createCategory(
  ctx: AppContext,
  a: Actor,
  input: { name: string; nameUr?: string | null | undefined },
) {
  return withTx(ctx.db, async (trx) => {
    const id = await findOrCreateCategory(trx, a.branchId, input.name, input.nameUr);
    const row = await trx
      .selectFrom('stock_categories')
      .select(['id', 'name', 'name_ur as nameUr', 'sort', 'is_active as isActive'])
      .where('id', '=', id)
      .executeTakeFirstOrThrow();
    await audit(trx, a, 'STOCK_CATEGORY_CREATE', id, null, { name: row.name });
    return { ...row, items: 0 };
  });
}

export function updateCategory(
  ctx: AppContext,
  a: Actor,
  id: string,
  patch: {
    name?: string | undefined;
    nameUr?: string | null | undefined;
    sort?: number | undefined;
    isActive?: boolean | undefined;
  },
) {
  return withTx(ctx.db, async (trx) => {
    const before = await trx
      .selectFrom('stock_categories')
      .selectAll()
      .where('id', '=', id)
      .where('branch_id', '=', a.branchId)
      .forUpdate()
      .executeTakeFirst();
    if (!before) throw new AppError(404, 'NOT_FOUND', 'category not found');
    const name = patch.name === undefined ? undefined : clean(patch.name);
    if (name !== undefined) {
      if (!name) throw bad('A category needs a name');
      const clash = await trx
        .selectFrom('stock_categories')
        .select('id')
        .where('branch_id', '=', a.branchId)
        .where('id', '!=', id)
        .where(sql`lower(btrim(name))`, '=', name.toLowerCase())
        .executeTakeFirst();
      if (clash)
        throw new AppError(409, 'CATEGORY_EXISTS', 'There is already a category with that name');
    }
    const set = {
      ...(name !== undefined && { name }),
      ...(patch.nameUr !== undefined && { name_ur: patch.nameUr }),
      ...(patch.sort !== undefined && { sort: patch.sort }),
      ...(patch.isActive !== undefined && { is_active: patch.isActive }),
    };
    if (Object.keys(set).length === 0) throw bad('Nothing to change');
    await trx.updateTable('stock_categories').set(set).where('id', '=', id).execute();
    // the old text column follows the name, so nothing reading it ever shows a stale one
    if (name !== undefined && name !== before.name)
      await trx
        .updateTable('ingredients')
        .set({ category: name })
        .where('category_id', '=', id)
        .execute();
    await audit(
      trx,
      a,
      'STOCK_CATEGORY_UPDATE',
      id,
      { name: before.name, isActive: before.is_active },
      patch,
    );
    return (await listCategories(trx, a.branchId)).find((c) => c.id === id)!;
  });
}

/** Adds the suggested categories that do not exist yet; running it again changes nothing. */
export function addSuggestedCategories(ctx: AppContext, a: Actor) {
  return withTx(ctx.db, async (trx) => {
    let added = 0;
    for (const c of SUGGESTED_CATEGORIES) {
      const before = await trx
        .selectFrom('stock_categories')
        .select('id')
        .where('branch_id', '=', a.branchId)
        .where(sql`lower(btrim(name))`, '=', c.name.toLowerCase())
        .executeTakeFirst();
      if (!before) {
        const id = await findOrCreateCategory(trx, a.branchId, c.name, c.nameUr);
        await audit(trx, a, 'STOCK_CATEGORY_CREATE', id, null, { name: c.name });
        added += 1;
      }
    }
    return { added };
  });
}

/** Checks that the ids are categories of this branch and returns them without repeats. */
export async function checkCategoryIds(
  q: Queryable,
  branchId: string,
  ids: string[],
): Promise<string[]> {
  const unique = [...new Set(ids)];
  if (unique.length === 0) return [];
  const ok = await q
    .selectFrom('stock_categories')
    .select('id')
    .where('branch_id', '=', branchId)
    .where('id', 'in', unique)
    .execute();
  if (ok.length !== unique.length) throw bad('Unknown category');
  return unique;
}

/** Replaces the set of categories a supplier supplies. */
export async function setSupplierCategories(
  q: Queryable,
  branchId: string,
  supplierId: string,
  categoryIds: string[],
): Promise<string[]> {
  const ids = await checkCategoryIds(q, branchId, categoryIds);
  await q.deleteFrom('supplier_categories').where('supplier_id', '=', supplierId).execute();
  if (ids.length)
    await q
      .insertInto('supplier_categories')
      .values(ids.map((category_id) => ({ supplier_id: supplierId, category_id })))
      .execute();
  return ids;
}

/** supplier id -> its category ids (for the supplier list). */
export async function supplierCategoryMap(
  q: Queryable,
  branchId: string,
): Promise<Map<string, string[]>> {
  const rows = await q
    .selectFrom('supplier_categories as sc')
    .innerJoin('suppliers as s', 's.id', 'sc.supplier_id')
    .select(['sc.supplier_id as supplierId', 'sc.category_id as categoryId'])
    .where('s.branch_id', '=', branchId)
    .execute();
  const m = new Map<string, string[]>();
  for (const r of rows) m.set(r.supplierId, [...(m.get(r.supplierId) ?? []), r.categoryId]);
  return m;
}

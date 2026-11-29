import { sql } from 'kysely';
import type { AppContext } from '../../http/context';
import { AppError } from '../../http/errors';
import { withTx, type Queryable } from '../../shared/tx';
import { writeAudit } from '../audit/audit.service';
import { openBusinessDay } from './orders.repo';
import type { Actor } from './orders.service';

/**
 * Order (token) and bill numbers set aside for a till that is about to work offline (ADR 0040). Online, a number is taken
 * from the day's counter one at a time. A till reserves a whole block while it still has the internet, prints numbers from
 * it offline, and when its sales arrive the server accepts only a number that lies in a block that till reserved.
 */

export const MAX_BLOCK = 200;

interface Range {
  from: number;
  to: number;
}

export interface NumberBlocks {
  businessDayId: string;
  order: Range;
  bill: Range;
}

export function reserveNumbers(ctx: AppContext, a: Actor, size: number): Promise<NumberBlocks> {
  const n = Math.max(1, Math.min(MAX_BLOCK, Math.floor(size)));
  return withTx(ctx.db, async (trx) => {
    const day = await openBusinessDay(trx, a.branchId);
    if (!day)
      throw new AppError(409, 'DAY_NOT_OPEN', 'Open the business day before reserving numbers');
    const take = async (type: 'ORDER' | 'BILL'): Promise<Range> => {
      const r = await sql<{
        first: number;
      }>`select reserve_doc_block(${a.branchId}::uuid, ${day.id}::uuid, ${type}, ${n}) as first`.execute(
        trx,
      );
      const from = r.rows[0]!.first;
      await trx
        .insertInto('number_blocks')
        .values({
          branch_id: a.branchId,
          business_day_id: day.id,
          device_id: a.deviceId ?? null,
          doc_type: type,
          from_no: from,
          to_no: from + n - 1,
          created_by: a.userId,
        })
        .execute();
      return { from, to: from + n - 1 };
    };
    const order = await take('ORDER');
    const bill = await take('BILL');
    await writeAudit(trx, {
      branchId: a.branchId,
      userId: a.userId,
      deviceId: a.deviceId,
      action: 'NUMBERS_RESERVED',
      entity: 'business_day',
      entityId: day.id,
      after: { order, bill },
    });
    return { businessDayId: day.id, order, bill };
  });
}

/**
 * A number from an offline till is valid only inside a block that till (or, for a login without a device, that person)
 * reserved on that business day. Whether it is still free is decided by the table's own unique key.
 */
export async function assertReservedNumber(
  q: Queryable,
  a: Actor,
  dayId: string,
  type: 'ORDER' | 'BILL',
  no: number,
): Promise<void> {
  let query = q
    .selectFrom('number_blocks')
    .select('id')
    .where('branch_id', '=', a.branchId)
    .where('business_day_id', '=', dayId)
    .where('doc_type', '=', type)
    .where('from_no', '<=', no)
    .where('to_no', '>=', no);
  query = a.deviceId
    ? query.where('device_id', '=', a.deviceId)
    : query.where('created_by', '=', a.userId);
  const ok = await query.executeTakeFirst();
  if (!ok)
    throw new AppError(
      409,
      'NUMBER_NOT_RESERVED',
      `Number ${no} was not reserved by this device for that day`,
      { docType: type, no },
    );
}

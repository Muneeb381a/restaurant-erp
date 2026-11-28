import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../../http/async-handler';
import type { AppContext } from '../../http/context';
import { AppError } from '../../http/errors';
import { withTx } from '../../shared/tx';
import { writeAudit } from '../audit/audit.service';
import { authenticate, requirePermission, resolveBranch } from '../auth/middleware';
import { assertCanEnableTax } from '../tax/tax.service';

const branchPatch = z
  .object({
    name: z.string().trim().min(1).max(200),
    name_ur: z.string().trim().max(200).nullable(),
    address: z.string().trim().max(500).nullable(),
    phone: z.string().trim().max(50).nullable(),
    timezone: z.string().trim().min(1).max(60),
    ntn: z.string().trim().max(40).nullable(),
    strn: z.string().trim().max(40).nullable(),
    tax_authority: z.enum(['PRA', 'SRB', 'KPRA', 'BRA', 'FBR', 'NONE']),
  })
  .partial()
  .strict();

/** Fields that decide tax behaviour: changing them needs tax.manage, not just settings.manage. */
const TAX_FIELDS = ['ntn', 'strn', 'tax_authority'] as const;

/** Known settings and their value shapes. Unknown keys are rejected so typos can't silently no-op. */
export const SETTING_SCHEMAS: Record<string, z.ZodType> = {
  'tax.service_charge_taxable': z.boolean(),
  'tax.mixed_tender_policy': z.enum(['HIGHEST_RATE_IF_ANY_NON_DIGITAL', 'PROPORTIONAL']),
  /** Master switch of the tax engine; can only be turned on when `taxReadiness` is clean. */
  'tax.enabled': z.boolean(),
  /** Where bills and credit notes are reported: OFF, or a provider driver (MOCK until a real one exists). */
  'fiscal.provider': z.enum(['OFF', 'MOCK']),
  'billing.round_to_rupee': z.boolean(),
  'billing.service_charge_bps': z.number().int().min(0).max(10_000),
  'kot.print_on_send': z.boolean(),
  /** One printer at the counter: a Send comes out as ONE kitchen ticket (token on top) instead of one slip per station. */
  'kot.single_ticket': z.boolean(),
  /** Show the Kitchen screen (the board the cooks use). A counter-only restaurant switches it off: the printed ticket is the kitchen. */
  'kitchen.screen_enabled': z.boolean(),
  /** Recipes: dishes take stock down by themselves when sold. Off (the default): stock is changed by hand (stock in, used, counted). */
  'stock.recipes': z.boolean(),
  /** Print the receipt by itself after payment. Off when the bill is printed first and then paid. */
  'receipt.print_after_payment': z.boolean(),
  /** The customer menu behind the QR code: off until switched on; a short note for today; the address the QR points to. */
  /** Where the end-of-day summary is sent: a mobile number with country code, digits only; empty = ask each time. */
  'report.owner_phone': z
    .string()
    .trim()
    .regex(/^(\+?[0-9]{8,15})?$/),
  'menu.public_enabled': z.boolean(),
  'menu.public_note': z.string().trim().max(300),
  'menu.public_url': z
    .string()
    .trim()
    .url()
    .max(300)
    .regex(/^https?:\/\//),
  /** Customer receipt language: English text mode, or Urdu as a bitmap. */
  'receipt.language': z.enum(['en', 'ur']),
  /** Staff: minutes after the shift start before someone counts as late; minutes after the end before overtime starts. */
  /** Payroll: nothing legal is built in. Each is typed by the owner; overtime is off until switched on (OPEN-QUESTIONS #46). */
  'payroll.divisor': z.enum(['CALENDAR', 'THIRTY']),
  'payroll.overtime_enabled': z.boolean(),
  'payroll.overtime_multiplier_bps': z.number().int().min(10_000).max(50_000),
  'payroll.lates_per_deduction_day': z.number().int().min(0).max(31),
  'payroll.daily_paid_off_days': z.boolean(),
  'payroll.default_shift_minutes': z.number().int().min(60).max(1440),
  'hr.late_grace_minutes': z.number().int().min(0).max(240),
  'hr.overtime_after_minutes': z.number().int().min(0).max(240),
};

export function branchRouter(ctx: AppContext): Router {
  const r = Router();
  const read = [authenticate(ctx), resolveBranch(ctx)];
  const settingsPerm = requirePermission(ctx, 'settings.manage');

  r.get(
    '/branch',
    ...read,
    asyncHandler(async (req, res) => {
      const row = await ctx.db
        .selectFrom('branches')
        .selectAll()
        .where('id', '=', req.branchId!)
        .executeTakeFirstOrThrow();
      const logo = await ctx.db
        .selectFrom('branch_logo')
        .select('updated_at')
        .where('branch_id', '=', req.branchId!)
        .executeTakeFirst();
      res.json({ ...row, logoVersion: logo ? logo.updated_at.getTime() : null });
    }),
  );

  r.patch(
    '/branch',
    ...read,
    settingsPerm,
    asyncHandler(async (req, res) => {
      const body = branchPatch.parse(req.body);
      if (Object.keys(body).length === 0)
        throw new AppError(400, 'VALIDATION_FAILED', 'No fields to update');
      if (TAX_FIELDS.some((f) => f in body)) {
        const perms = await ctx.permissions.get(req.principal!.roleId);
        if (!perms.has('tax.manage')) {
          throw new AppError(403, 'PERMISSION_DENIED', 'Changing tax identity needs tax.manage', {
            permission: 'tax.manage',
          });
        }
      }
      const after = await withTx(ctx.db, async (trx) => {
        const before = await trx
          .selectFrom('branches')
          .selectAll()
          .where('id', '=', req.branchId!)
          .forUpdate()
          .executeTakeFirstOrThrow();
        const updated = await trx
          .updateTable('branches')
          .set(body)
          .where('id', '=', req.branchId!)
          .returningAll()
          .executeTakeFirstOrThrow();
        await writeAudit(trx, {
          branchId: req.branchId,
          userId: req.principal!.userId,
          deviceId: req.principal!.deviceId,
          action: 'BRANCH_UPDATE',
          entity: 'branch',
          entityId: req.branchId,
          before,
          after: updated,
          ip: req.ip,
        });
        return updated;
      });
      res.json(after);
    }),
  );

  r.get(
    '/settings',
    ...read,
    asyncHandler(async (req, res) => {
      const rows = await ctx.db
        .selectFrom('settings')
        .select(['key', 'value'])
        .where('branch_id', '=', req.branchId!)
        .orderBy('key')
        .execute();
      res.json(Object.fromEntries(rows.map((s) => [s.key, s.value])));
    }),
  );

  r.put(
    '/settings/:key',
    ...read,
    asyncHandler(async (req, res) => {
      const key = z.string().parse(req.params.key);
      const schema = SETTING_SCHEMAS[key];
      if (!schema) throw new AppError(400, 'VALIDATION_FAILED', `Unknown setting: ${key}`);
      const needed =
        key.startsWith('tax.') || key.startsWith('fiscal.') ? 'tax.manage' : 'settings.manage';
      const perms = await ctx.permissions.get(req.principal!.roleId);
      if (!perms.has(needed))
        throw new AppError(403, 'PERMISSION_DENIED', 'You do not have permission for this action', {
          permission: needed,
        });

      const value = schema.parse(z.object({ value: z.unknown() }).parse(req.body).value);
      // tax can only be switched on when every rule in use exists, is unambiguous and is verified
      if (key === 'tax.enabled' && value === true) await assertCanEnableTax(ctx, req.branchId!);
      await withTx(ctx.db, async (trx) => {
        const prev = await trx
          .selectFrom('settings')
          .select('value')
          .where('branch_id', '=', req.branchId!)
          .where('key', '=', key)
          .forUpdate()
          .executeTakeFirst();
        await trx
          .insertInto('settings')
          .values({ branch_id: req.branchId!, key, value: JSON.stringify(value) })
          .onConflict((oc) =>
            oc
              .columns(['branch_id', 'key'])
              .doUpdateSet({ value: JSON.stringify(value), updated_at: ctx.clock.now() }),
          )
          .execute();
        await writeAudit(trx, {
          branchId: req.branchId,
          userId: req.principal!.userId,
          deviceId: req.principal!.deviceId,
          action: 'SETTING_SET',
          entity: 'setting',
          before: prev ? { key, value: prev.value } : null,
          after: { key, value },
          ip: req.ip,
        });
      });
      res.json({ key, value });
    }),
  );

  return r;
}

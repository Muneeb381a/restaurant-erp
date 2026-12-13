import { Router } from 'express';
import { sql } from 'kysely';
import { z } from 'zod';
import { asyncHandler } from '../../http/async-handler';
import type { AppContext } from '../../http/context';
import { writeAudit } from '../audit/audit.service';
import { authenticate, requirePermission, resolveBranch } from '../auth/middleware';

/** The owner's side of the cloud copy (ADR 0042): where it is, whether it is keeping up. The key is never sent back. */
export function syncRouter(ctx: AppContext): Router {
  const r = Router();
  const guard = [authenticate(ctx), resolveBranch(ctx), requirePermission(ctx, 'settings.manage')];

  r.get(
    '/sync/status',
    ...guard,
    asyncHandler(async (_req, res) => {
      const cfg = await sql<{
        url: string;
        enabled: boolean;
        last_ok_at: Date | null;
        last_error: string | null;
        last_error_at: Date | null;
      }>`
        SELECT url, enabled, last_ok_at, last_error, last_error_at FROM sync_config WHERE id = 1`.execute(
        ctx.db,
      );
      const q = await sql<{
        n: string;
        oldest: Date | null;
      }>`SELECT count(*) AS n, min(at) AS oldest FROM sync_outbox`.execute(ctx.db);
      const c = cfg.rows[0];
      res.json({
        configured: !!c,
        enabled: c?.enabled ?? false,
        url: c?.url ?? null,
        lastOkAt: c?.last_ok_at ?? null,
        lastError: c?.last_error ?? null,
        lastErrorAt: c?.last_error_at ?? null,
        waiting: Number(q.rows[0]?.n ?? 0),
        oldestWaitingAt: q.rows[0]?.oldest ?? null,
      });
    }),
  );

  r.put(
    '/sync/config',
    ...guard,
    asyncHandler(async (req, res) => {
      const b = z
        .object({
          url: z
            .string()
            .trim()
            .url()
            .max(200)
            .refine((u) => /^https?:\/\//.test(u), 'http or https'),
          syncKey: z
            .string()
            .trim()
            .regex(/^[a-z0-9-]{3,40}\.[0-9a-f]{48}$/, 'That does not look like a sync key'),
          enabled: z.boolean().default(true),
        })
        .strict()
        .parse(req.body);
      await ctx.db.transaction().execute(async (trx) => {
        await sql`
          INSERT INTO sync_config(id, url, sync_key, enabled) VALUES (1, ${b.url}, ${b.syncKey}, ${b.enabled})
          ON CONFLICT (id) DO UPDATE SET url = EXCLUDED.url, sync_key = EXCLUDED.sync_key, enabled = EXCLUDED.enabled,
                                         last_error = NULL, last_error_at = NULL`.execute(trx);
        await writeAudit(trx, {
          branchId: req.branchId ?? null,
          userId: req.principal!.userId,
          action: 'sync.configure',
          entity: 'sync',
          after: { url: b.url, enabled: b.enabled }, // never the key
        });
      });
      res.json({ ok: true });
    }),
  );
  return r;
}

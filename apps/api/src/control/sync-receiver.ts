import { createHash, timingSafeEqual } from 'node:crypto';
import express, { Router } from 'express';
import type { Kysely } from 'kysely';
import { sql } from 'kysely';
import { z } from 'zod';
import { asyncHandler } from '../http/async-handler';
import { AppError } from '../http/errors';
import type { TenantRegistry } from './registry';
import type { ControlDB } from './types';

/**
 * The cloud end of the mirror (ADR 0042). The restaurant's computer posts its changes, oldest first; this applies them to the
 * restaurant's own database in ONE transaction, in the same order, and remembers the last number applied, so a batch sent twice
 * (the answer was lost) changes nothing. Tables that are not mirrored are refused by name.
 */
export const NOT_MIRRORED = new Set([
  'sync_outbox',
  'sync_config',
  'sync_state',
  'sessions',
  'outbox_events',
  'print_jobs',
  'print_agents',
  'order_command_keys',
  'number_blocks',
  'doc_counters',
]);

const item = z.object({
  seq: z.number().int().positive(),
  tbl: z.string().regex(/^[a-z][a-z0-9_]{0,62}$/),
  op: z.enum(['I', 'U', 'D']),
  pk: z.record(z.unknown()),
  row: z.record(z.unknown()).nullable(),
});
export const batchSchema = z.object({ items: z.array(item).min(1).max(500) });
export type SyncItem = z.infer<typeof item>;

interface TableInfo {
  columns: string[]; // writable columns (generated ones left out)
  pk: string[];
}

async function tableInfo(trx: Kysely<unknown>, name: string): Promise<TableInfo> {
  const r = await sql<{ col: string; is_pk: boolean }>`
    SELECT a.attname AS col,
           COALESCE(a.attnum = ANY (p.conkey), false) AS is_pk
      FROM pg_attribute a
      JOIN pg_class c ON c.oid = a.attrelid
      JOIN pg_namespace s ON s.oid = c.relnamespace AND s.nspname = 'public'
      LEFT JOIN pg_constraint p ON p.conrelid = c.oid AND p.contype = 'p'
     WHERE c.relname = ${name} AND c.relkind = 'r' AND a.attnum > 0
       AND NOT a.attisdropped AND a.attgenerated = ''
     ORDER BY a.attnum`.execute(trx);
  if (!r.rows.length) throw new AppError(422, 'SYNC_UNKNOWN_TABLE', `Unknown table ${name}`);
  const info = {
    columns: r.rows.map((x) => x.col),
    pk: r.rows.filter((x) => x.is_pk).map((x) => x.col),
  };
  if (!info.pk.length)
    throw new AppError(422, 'SYNC_UNKNOWN_TABLE', `Table ${name} has no primary key`);
  return info;
}

/** A name that came from the catalog (never from the request body), quoted. */
const ident = (name: string) => sql.raw(`"${name.replace(/"/g, '""')}"`);

/** Applies a batch. Returns the last number applied (the stored one when the whole batch was already applied). */
export async function applyBatch(
  db: Kysely<unknown>,
  items: SyncItem[],
): Promise<{ lastSeq: number; applied: number }> {
  return db.transaction().execute(async (trx) => {
    const st = await sql<{
      last_seq: string;
    }>`SELECT last_seq FROM sync_state WHERE id = 1 FOR UPDATE`.execute(trx);
    let lastSeq = Number(st.rows[0]?.last_seq ?? 0);
    const infos = new Map<string, TableInfo>();
    let applied = 0;
    for (const it of items) {
      if (it.seq <= lastSeq) continue; // seen before
      if (NOT_MIRRORED.has(it.tbl) || it.tbl.startsWith('pgmigrations'))
        throw new AppError(422, 'SYNC_TABLE_NOT_MIRRORED', `Table ${it.tbl} is not mirrored`);
      let info = infos.get(it.tbl);
      if (!info) {
        info = await tableInfo(trx, it.tbl);
        infos.set(it.tbl, info);
      }
      const t = ident(it.tbl);
      const cols = sql.join(info.columns.map(ident));
      if (it.op === 'D') {
        const key = JSON.stringify(it.pk);
        const where = sql.join(
          info.pk.map((c) => sql`${ident(c)}::text = (${key}::jsonb ->> ${c})`),
          sql` AND `,
        );
        await sql`DELETE FROM ${t} WHERE ${where}`.execute(trx);
      } else {
        if (!it.row) throw new AppError(422, 'SYNC_BAD_ITEM', 'A change without its row');
        const json = JSON.stringify(it.row);
        let updated = 0;
        const rest = info.columns.filter((c) => !info.pk.includes(c));
        if (it.op === 'U' && rest.length) {
          const set = sql.join(rest.map((c) => sql`${ident(c)} = r.${ident(c)}`));
          const where = sql.join(
            info.pk.map((c) => sql`x.${ident(c)} = r.${ident(c)}`),
            sql` AND `,
          );
          const res =
            await sql`UPDATE ${t} x SET ${set} FROM jsonb_populate_record(NULL::${t}, ${json}::jsonb) r WHERE ${where}`.execute(
              trx,
            );
          updated = Number(res.numAffectedRows ?? 0);
        }
        if (it.op === 'I' || (it.op === 'U' && !rest.length) || updated === 0) {
          await sql`INSERT INTO ${t} (${cols}) SELECT ${cols} FROM jsonb_populate_record(NULL::${t}, ${json}::jsonb) ON CONFLICT DO NOTHING`.execute(
            trx,
          );
        }
      }
      lastSeq = it.seq;
      applied++;
    }
    if (applied > 0)
      await sql`UPDATE sync_state SET last_seq = ${lastSeq}, updated_at = now() WHERE id = 1`.execute(
        trx,
      );
    return { lastSeq, applied };
  });
}

const hashKey = (key: string): Buffer => createHash('sha256').update(key).digest();

/** `POST /sync/push`: the computer's change batches. Authorised by the restaurant's sync key (`<code>.<secret>`) only. */
export function syncRouter(deps: { control: Kysely<ControlDB>; registry: TenantRegistry }): Router {
  const r = Router();
  r.post(
    '/sync/push',
    express.json({ limit: '8mb' }),
    asyncHandler(async (req, res) => {
      const m = /^Bearer (([a-z0-9-]{3,40})\.[0-9a-f]{48})$/.exec(
        req.header('authorization') ?? '',
      );
      // one answer for "no such restaurant", "not a mirror" and "wrong key": a guess learns nothing
      const refuse = (): never => {
        throw new AppError(401, 'SYNC_KEY_INVALID', 'The sync key is not valid');
      };
      if (!m) return refuse();
      const slug = m[2]!;
      const t = await deps.control
        .selectFrom('tenants')
        .select(['id', 'status', 'mirror_mode', 'sync_key_hash'])
        .where('slug', '=', slug)
        .executeTakeFirst();
      if (!t || !t.mirror_mode || !t.sync_key_hash || t.status !== 'ACTIVE') return refuse();
      const given = hashKey(m[1]!);
      const stored = Buffer.from(t.sync_key_hash, 'hex');
      if (stored.length !== given.length || !timingSafeEqual(stored, given)) return refuse();

      const body = batchSchema.parse(req.body);
      const rt = await deps.registry.get(slug);
      const out = await applyBatch(rt.ctx.db as unknown as Kysely<unknown>, body.items);
      await deps.control
        .updateTable('tenants')
        .set({ last_sync_at: new Date(), last_sync_seq: out.lastSeq })
        .where('id', '=', t.id)
        .execute();
      res.json({ lastSeq: out.lastSeq, applied: out.applied });
    }),
  );
  return r;
}

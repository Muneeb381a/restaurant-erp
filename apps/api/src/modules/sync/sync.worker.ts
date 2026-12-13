import { sql } from 'kysely';
import type { AppContext } from '../../http/context';

/**
 * Sends the restaurant computer's changes to the cloud copy (ADR 0042). Local program only: it does nothing until the owner has
 * entered the cloud address and the sync key. Batches go oldest first and are removed from the queue only after the cloud
 * confirmed them; whatever goes wrong (no internet, a restart, a lost answer) the same rows are sent again and the cloud
 * recognises them by number, so nothing is lost and nothing is applied twice.
 */
interface Row {
  seq: string;
  tbl: string;
  op: string;
  pk: unknown;
  row: unknown;
}
const BATCH_ROWS = 500;
const BATCH_BYTES = 3_000_000;

export type Send = (url: string, key: string, items: unknown[]) => Promise<{ lastSeq: number }>;

export const httpSend: Send = async (url, key, items) => {
  const res = await fetch(`${url.replace(/\/+$/, '')}/api/v1/sync/push`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
    body: JSON.stringify({ items }),
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) {
    let msg = `The cloud answered ${res.status}`;
    try {
      const b = (await res.json()) as { error?: { message?: string } };
      if (b.error?.message) msg += `: ${b.error.message}`;
    } catch {
      /* not JSON */
    }
    throw new Error(msg);
  }
  return (await res.json()) as { lastSeq: number };
};

/** One round: sends batches until the queue is empty. Returns how many rows were sent. */
export async function syncOnce(ctx: AppContext, send: Send = httpSend): Promise<number> {
  const cfg = await sql<{ url: string; sync_key: string; enabled: boolean }>`
    SELECT url, sync_key, enabled FROM sync_config WHERE id = 1`.execute(ctx.db);
  const c = cfg.rows[0];
  if (!c || !c.enabled) return 0;
  let sent = 0;
  try {
    for (;;) {
      const rows = await sql<Row>`
        SELECT seq, tbl, op, pk, row FROM sync_outbox ORDER BY seq LIMIT ${BATCH_ROWS}`.execute(
        ctx.db,
      );
      if (!rows.rows.length) break;
      const items: unknown[] = [];
      let bytes = 0;
      for (const r of rows.rows) {
        const item = { seq: Number(r.seq), tbl: r.tbl, op: r.op, pk: r.pk, row: r.row };
        bytes += JSON.stringify(item).length;
        if (items.length && bytes > BATCH_BYTES) break;
        items.push(item);
      }
      const out = await send(c.url, c.sync_key, items);
      const last = (items[items.length - 1] as { seq: number }).seq;
      // the cloud says how far it got; anything up to that point is safe to forget here
      await sql`DELETE FROM sync_outbox WHERE seq <= ${Math.min(Math.max(out.lastSeq, 0), last)}`.execute(
        ctx.db,
      );
      sent += items.length;
    }
    await sql`UPDATE sync_config SET last_ok_at = now(), last_error = NULL, last_error_at = NULL WHERE id = 1`.execute(
      ctx.db,
    );
  } catch (e) {
    const message = (e instanceof Error ? e.message : String(e)).slice(0, 300);
    await sql`UPDATE sync_config SET last_error = ${message}, last_error_at = now() WHERE id = 1`.execute(
      ctx.db,
    );
    throw e;
  }
  return sent;
}

/** Runs `syncOnce` every few seconds; a failure only delays the next round (up to a minute). */
export function startSyncWorker(ctx: AppContext, send: Send = httpSend): () => Promise<void> {
  let stopped = false;
  let delay = 3_000;
  let timer: NodeJS.Timeout | undefined;
  let running: Promise<void> = Promise.resolve();
  const tick = (): void => {
    running = (async () => {
      try {
        await syncOnce(ctx, send);
        delay = 3_000;
      } catch (err) {
        delay = Math.min(delay * 2, 60_000);
        ctx.logger.warn(
          { err: err instanceof Error ? err.message : String(err), retryInMs: delay },
          'sync: not sent yet',
        );
      }
      if (!stopped) timer = setTimeout(tick, delay);
    })();
  };
  timer = setTimeout(tick, 1_000);
  return async () => {
    stopped = true;
    if (timer) clearTimeout(timer);
    await running;
  };
}

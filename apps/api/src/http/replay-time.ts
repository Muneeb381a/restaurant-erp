import type { RequestHandler } from 'express';
import { occurredAt } from '../shared/clock';

/** An offline sale may be sent up to a week late, and never from the future. */
const MAX_AGE_MS = 7 * 24 * 3600 * 1000;
const MAX_AHEAD_MS = 2 * 60 * 1000;

/**
 * Honours `X-Occurred-At` on a write that carries an `Idempotency-Key` (a replay can be repeated safely). Anything else,
 * or a time outside the window, is ignored: the request simply happens now.
 */
export const replayTime: RequestHandler = (req, _res, next) => {
  const raw = req.header('x-occurred-at');
  const key = req.header('idempotency-key');
  if (!raw || !key || req.method === 'GET') return next();
  const at = new Date(raw);
  const now = Date.now();
  if (
    Number.isNaN(at.getTime()) ||
    at.getTime() < now - MAX_AGE_MS ||
    at.getTime() > now + MAX_AHEAD_MS
  )
    return next();
  occurredAt.run(at, () => next());
};

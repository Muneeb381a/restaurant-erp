import { AsyncLocalStorage } from 'node:async_hooks';

/** Injected so time-dependent logic (lockout, token expiry) is testable. */
export interface Clock {
  now(): Date;
}

/**
 * The moment a replayed offline sale really happened. A till that worked without internet sends its sales later with
 * `X-Occurred-At`; for the length of that one request the system clock answers with that moment (a bill settled offline at
 * 14:05 is settled at 14:05, not when the internet came back). Everything else sees the real time.
 */
export const occurredAt = new AsyncLocalStorage<Date>();

export const systemClock: Clock = { now: () => occurredAt.getStore() ?? new Date() };

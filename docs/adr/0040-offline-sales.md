# ADR 0040 - Offline sales: order, kitchen, bill, payment and receipt without the internet

Status: accepted (phase 1). Builds on ADR 0025/0026 (offline shell and kept commands).

## Context
The database stays online (cloud), so every screen shows all data from the server. But a restaurant must keep selling when the
internet drops. ADR 0026 let a till add dishes to an order that was already open; a new order, a bill and a payment needed the
server. Shops asked for the whole cycle to work offline, smoothly.

## Decision
The device keeps a local copy of what it needs and a queue of what it did. Nothing is decided on the device that the server
will not decide again: the queue is replayed against the SAME API, in order, when the connection is back.

1. **Reserved numbers.** While online, the till reserves a block of order (token) and bill numbers (`POST /number-blocks`,
   table `number_blocks`, append-only). The server takes them off the day's counters at once, so nobody else is given them. The
   till prints numbers from its block offline. When a sale arrives, `orderNo` / `billNo` are accepted only if they lie in a block
   that device (or, with no device, that person) reserved for that business day (`NUMBER_NOT_RESERVED` otherwise); the unique key on
   the tables decides whether it is still free. Unused numbers stay unused (gaps are possible; fiscal invoice numbers are the
   provider's, not these).
2. **The moment of the sale.** A replayed write carries `X-Occurred-At` (and an `Idempotency-Key`). For that request the clock
   answers with that moment (AsyncLocalStorage, `shared/clock.ts`), within the last 7 days and never in the future, so a bill
   settled offline at 14:05 is settled at 14:05. Everything else sees the real time.
3. **Idempotent replays.** Creating an order with its own id returns the existing order; billing with the same `billNo` returns the
   same bill; a payment carries its `Idempotency-Key`. A retry after a dropped answer never makes a second one.
4. **Money is computed by the same pure code.** The device prices lines and the bill with `packages/domain` (integer paisa, the
   same rounding and service charge as the server). The server recomputes when the bill is made; the payment must equal the bill.
5. **What works offline in phase 1:** dine-in, takeaway and delivery orders with standard and weighed dishes; kitchen ticket and
   token slip printed from the browser; the bill and payment with cash or any non-credit method; the receipt printed from the
   browser; a Sync centre (what is waiting, what failed and why, retry, discard).
6. **What stays online-only (phase 2):** discounts, khata (credit), split and merged bills, deals, refunds, opening and closing the
   day and shifts, reports, any change to the menu. **Tax:** while tax is switched on (it must stay off until the CA has verified
   the rates, CLAUDE.md rule 3) the device cannot know the tax, so offline billing is not offered and the screen says why.
7. **Failures are never silent.** A command the server refuses (dish sold out meanwhile, day closed, number not reserved) is
   marked failed with its reason; the commands of that order after it wait. A person decides: retry or discard.

## Consequences
Online behaviour does not change. The queue is the only new moving part; its commands are the API calls themselves, so the server
needs no second code path. Number blocks mean tokens are not strictly increasing in time across tills (they are unique per day).

## Built (phase 1)
- Server: migration 0024 (`number_blocks`, `reserve_doc_block`), `POST /number-blocks`, `orderNo` on create-order and `billNo` on make-bill, `X-Occurred-At` clock, idempotent order/bill replays.
- Till: `lib/numbers.ts` (reserved numbers, topped up to 30 whenever fewer than 10 are left and the day is open), `lib/offline-sale.ts` (local pricing and totals with `packages/domain`, tax-on refusal), outbox kinds `BILL` and `SETTLE` replayed with `Idempotency-Key` and `X-Occurred-At`, an order whose earlier command failed waits, `OfflinePayPage` (route `order/:id/offline-pay`, receipt printed from the browser), settings, payment methods and branch kept on the device.
- The "Sync centre" is the existing bar above every screen: it counts what waits, lists what the server refused with the reason, and lets a person retry or discard.
- Tests: API `offline-sales.test.ts`, web `offline-sale.test.ts`, PWA e2e of a whole offline sale replayed to the server.

## Hardening after review
- Reserved numbers are tied to the branch and the business day, not to the person: at a change of shift another cashier may send what the first one sold. A number is still never used twice (unique keys).
- A server that answers 5xx/429 while the till refreshes its login is "not reachable", never a reason to sign out; only a clear refusal ends the session.
- Signing out while offline, or with sales waiting, asks first (signing in needs the internet).
- The device cache keeps an order made offline even while its refresh fails, and is written at once for orders and when the window is hidden or closed.
- Screens that need the server say "No internet" calmly instead of a red error.

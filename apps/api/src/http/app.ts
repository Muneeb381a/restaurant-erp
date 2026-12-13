import { randomUUID } from 'node:crypto';
import path from 'node:path';
import express, { Router, type Express } from 'express';
import { sql } from 'kysely';
import { avatarRouter, logoRouter } from '../modules/admin/branding.routes';
import { branchRouter } from '../modules/admin/branch.routes';
import { configRouters, stationPrintersRouter } from '../modules/admin/config.routes';
import { printAgentRouter, printAgentsAdminRouter } from '../modules/printing/agent.routes';
import { devicesRouter } from '../modules/admin/devices.routes';
import { rolesRouter } from '../modules/admin/roles.routes';
import { usersRouter } from '../modules/admin/users.routes';
import { auditRouter } from '../modules/audit/audit.routes';
import { authRouter } from '../modules/auth/auth.routes';
import { billingRouter } from '../modules/billing/billing.routes';
import { shiftRouter } from '../modules/day/shift.routes';
import { khataRouter } from '../modules/khata/khata.routes';
import { inventoryRouter } from '../modules/inventory/inventory.routes';
import { hrRouter } from '../modules/hr/hr.routes';
import { payrollRouter } from '../modules/hr/payroll.routes';
import { syncRouter } from '../modules/sync/sync.routes';
import { reportsRouter } from '../modules/reports/reports.routes';
import { fiscalRouter } from '../modules/fiscal/fiscal.routes';
import { taxRouter } from '../modules/tax/tax.routes';
import { kitchenRouter } from '../modules/kitchen/kitchen.routes';
import { menuRouter } from '../modules/menu/menu.routes';
import { setupRouter } from '../modules/admin/setup.routes';
import { publicRouter } from '../modules/menu/public.routes';
import { ordersRouter } from '../modules/orders/orders.routes';
import type { AppContext } from './context';
import { errorHandler, notFound } from './errors';
import { eventsRouter, notifyOnWrite } from './events';
import { replayTime } from './replay-time';

export interface AppOptions {
  /**
   * false: no live stream (`GET /events` answers 501) and screens poll instead. Serverless hosting
   * has no memory shared between requests, so a stream cannot be fed from other requests.
   */
  liveEvents?: boolean;
  /** Proxies in front of the API: makes `req.ip` the visitor's address. */
  trustProxyHops?: number;
  /** A folder with the built web app: served by this process (the installed Windows program, ADR 0042). */
  webDir?: string;
}

export function createApp(ctx: AppContext, opts: AppOptions = {}): Express {
  const { db, logger } = ctx;
  const app = express();
  app.disable('x-powered-by');
  if (opts.trustProxyHops) app.set('trust proxy', opts.trustProxyHops);
  app.use(express.json({ limit: '1mb' }));

  // Request id (honour inbound header for tracing across proxy) + child logger.
  app.use((req, res, next) => {
    const inbound = req.header('x-request-id');
    req.id = inbound && inbound.length <= 100 ? inbound : randomUUID();
    req.log = logger.child({ reqId: req.id });
    res.setHeader('x-request-id', req.id);
    const started = process.hrtime.bigint();
    res.on('finish', () => {
      const ms = Number(process.hrtime.bigint() - started) / 1e6;
      req.log.info({ method: req.method, url: req.originalUrl, status: res.statusCode, ms }, 'req');
    });
    next();
  });

  app.get('/health', async (req, res) => {
    try {
      await sql`select 1`.execute(db);
      res.json({ status: 'ok', checks: { db: 'ok' } });
    } catch (err) {
      req.log.error({ err }, 'health: db check failed');
      res.status(503).json({ status: 'degraded', checks: { db: 'down' } });
    }
  });

  const v1 = Router();
  v1.use(replayTime); // an offline sale sent later keeps the moment it happened (X-Occurred-At)
  v1.use(notifyOnWrite);
  v1.use('/', eventsRouter(ctx, 20_000, opts.liveEvents !== false)); // GET /events (live change notifications)
  v1.use('/public', publicRouter(ctx)); // unauthenticated, read-only customer menu (QR code)
  v1.use('/auth', authRouter(ctx));
  v1.use('/audit-log', auditRouter(ctx));
  v1.use('/users', avatarRouter(ctx)); // /users/me/avatar and /users/:id/avatar before the user CRUD
  v1.use('/users', usersRouter(ctx));
  v1.use('/devices', devicesRouter(ctx));
  v1.use('/print-agent', printAgentRouter(ctx)); // the print helper program (its own key)
  v1.use('/', printAgentsAdminRouter(ctx)); // /print-agents: set up, status, remove
  v1.use('/', kitchenRouter(ctx)); // before the CRUD routers: owns /printers/health
  v1.use('/stations', stationPrintersRouter(ctx)); // before CRUD: owns /:id/printers
  for (const [path, router] of Object.entries(configRouters(ctx))) v1.use(path, router);
  v1.use('/', ordersRouter(ctx)); // /business-days /shifts /floor /orders
  v1.use('/', khataRouter(ctx)); // /khata/accounts…
  v1.use('/', inventoryRouter(ctx)); // /inventory/* /purchases /suppliers /stocktakes /expenses /variants/:id/recipe
  v1.use('/', payrollRouter(ctx)); // /payroll-runs /payslips /pay-items
  v1.use('/', hrRouter(ctx)); // /employees /attendance /attendance-clock /holidays
  v1.use('/', setupRouter(ctx)); // /setup/status: what is still missing before selling
  v1.use('/', syncRouter(ctx)); // /sync/status /sync/config: the cloud copy (local program)
  v1.use('/', reportsRouter(ctx)); // /reports/dashboard
  v1.use('/', fiscalRouter(ctx)); // /fiscal/summary /fiscal/jobs /fiscal/reconciliation
  v1.use('/', taxRouter(ctx)); // /tax/categories /tax/rules /tax/readiness
  v1.use('/', shiftRouter(ctx)); // shift close/reopen, cash movements, day close, Z-report
  v1.use('/', billingRouter(ctx)); // /orders/:id/bill /bills/…
  v1.use('/', menuRouter(ctx)); // /categories /items /variants /modifier-groups /menu …
  v1.use('/', rolesRouter(ctx)); // /roles, /permissions
  v1.use('/', logoRouter(ctx)); // /branch/logo before /branch
  v1.use('/', branchRouter(ctx)); // /branch, /settings
  app.use('/api/v1', v1);

  if (opts.webDir) serveWeb(app, opts.webDir);

  app.use(notFound);
  app.use(errorHandler);
  return app;
}

/**
 * The built web app from a folder, with the app's own router taking every other address (so a refresh on
 * /order/12 works). The service worker and manifest are never cached; hashed files under /assets for a year.
 */
function serveWeb(app: Express, dir: string): void {
  const root = path.resolve(dir);
  app.use(
    express.static(root, {
      index: false,
      setHeaders: (res, file) => {
        if (/[\\/](sw\.js|manifest\.webmanifest)$/.test(file))
          res.setHeader('cache-control', 'no-cache');
        else if (/[\\/]assets[\\/]/.test(file))
          res.setHeader('cache-control', 'public, max-age=31536000, immutable');
      },
    }),
  );
  app.get(/^\/(?!api\/|health$).*/, (_req, res) => {
    res.setHeader('cache-control', 'no-cache');
    res.sendFile(path.join(root, 'index.html'));
  });
}

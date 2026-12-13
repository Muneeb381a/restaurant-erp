/**
 * Starts the Windows program from source twice on a throw-away data folder and checks the local server end to
 * end: first start (database created, first-run form, owner login works through the page), second start (straight
 * to the till, data kept). Run `pnpm --filter @erp/desktop build` and `node apps/desktop/build-server.mjs` first.
 *
 *   node scripts/desktop-smoke.mjs
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { _electron as electron } from '@playwright/test';

const ud = mkdtempSync(path.join(tmpdir(), 'erp-desktop-smoke-'));
const launch = () =>
  electron.launch({ args: ['apps/desktop', `--user-data-dir=${ud}`], cwd: process.cwd() });
const login = (page) =>
  page.evaluate(async () => {
    const r = await fetch('/api/v1/auth/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: 'owner', password: 'Secret123!' }),
    });
    return r.status;
  });
const queued = (page) =>
  page.evaluate(async () => {
    const l = await fetch('/api/v1/auth/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: 'owner', password: 'Secret123!' }),
    });
    const { accessToken } = await l.json();
    const r = await fetch('/api/v1/sync/status', {
      headers: { authorization: `Bearer ${accessToken}` },
    });
    return r.status === 200 ? (await r.json()).waiting : -r.status;
  });
const must = (cond, msg) => {
  if (!cond) throw new Error(`SMOKE FAILED: ${msg}`);
  console.log(`ok: ${msg}`);
};

try {
  let app = await launch();
  let page = await app.firstWindow();
  await page.waitForSelector('#r', { timeout: 240_000 });
  await page.fill('#r', 'Smoke Dhaba');
  await page.fill('#n', 'Owner');
  await page.fill('#u', 'owner');
  await page.fill('#p', 'Secret123!');
  await page.click('#b');
  await page.waitForURL(/127\.0\.0\.1/, { timeout: 120_000 });
  must((await login(page)) === 200, 'first start: owner can sign in');
  const q = await queued(page);
  console.log('queued', q);
  must(q > 10, 'first start: the owner and the set-up rows are queued for the cloud copy');
  await app.close();

  app = await launch();
  page = await app.firstWindow();
  await page.waitForURL(/127\.0\.0\.1/, { timeout: 120_000 });
  must((await login(page)) === 200, 'second start: straight to the till, owner still signs in');
  await app.close();
} finally {
  try {
    rmSync(ud, { recursive: true, force: true });
  } catch {
    /* a stopping database may still hold the folder; the temp folder is cleaned later */
  }
}

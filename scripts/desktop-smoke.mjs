/**
 * Starts the Windows program from source twice on a throw-away data folder and checks the local server end to
 * end: first start (database created, first-run form, owner login works through the page), second start (straight
 * to the till, data kept). Run `pnpm --filter @erp/desktop build` and `node apps/desktop/build-server.mjs` first.
 *
 *   node scripts/desktop-smoke.mjs
 */
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { _electron as electron } from '@playwright/test';

const ud = mkdtempSync(path.join(tmpdir(), 'erp-desktop-smoke-'));
// backups go to a throw-away folder too, and the question about a USB folder is answered in advance
writeFileSync(path.join(ud, 'backup.json'), JSON.stringify({ askedForExtra: true }));
const launch = async () => {
  const app = await electron.launch({
    args: ['apps/desktop', `--user-data-dir=${ud}`],
    cwd: process.cwd(),
  });
  await app.evaluate(({ app }, dir) => app.setPath('documents', dir), path.join(ud, 'docs'));
  return app;
};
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

  const dir = path.join(ud, 'docs', 'Restaurant POS Backups');
  const backup = readdirSync(dir).find((f) => f.endsWith('.erpbak'));
  must(!!backup, 'a backup file was written');

  // restore it through the screen, as the owner would
  app = await launch();
  page = await app.firstWindow();
  await page.waitForURL(/127\.0\.0\.1/, { timeout: 120_000 });
  await app.evaluate(
    ({ dialog }, file) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] });
    },
    path.join(dir, backup),
  );
  await app.evaluate(({ Menu }) =>
    Menu.getApplicationMenu()
      .items.find((i) => i.label === 'Backup')
      .submenu.items.find((i) => i.label.startsWith('Restore'))
      .click(),
  );
  await page.waitForSelector('#pick');
  await page.click('#pick');
  await page.fill('#u', 'owner');
  await page.fill('#p', 'wrong-password');
  await page.click('#b');
  await page.waitForFunction(() => document.getElementById('e').textContent.includes('not right'));
  must(true, 'restore refuses a wrong owner password');
  await page.fill('#p', 'Secret123!');
  await page.click('#b');
  await page.waitForURL(/127\.0\.0\.1/, { timeout: 180_000 });
  must((await login(page)) === 200, 'restore: the till is back and the owner signs in');
  must(
    readdirSync(dir).some((f) => f.startsWith('before-restore')),
    "restore: the day's data was saved first",
  );
  await app.close();
} finally {
  try {
    rmSync(ud, { recursive: true, force: true });
  } catch {
    /* a stopping database may still hold the folder; the temp folder is cleaned later */
  }
}

import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';

// Runs against the PRODUCTION build (the service worker only exists there). See playwright.pwa.config.ts.
async function login(page: Page, username: string): Promise<void> {
  await page.goto('/');
  await page.getByLabel('Username').fill(username);
  for (const d of '1234') await page.getByRole('button', { name: d, exact: true }).click();
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { name: 'Tables', exact: true })).toBeVisible();
}

test('with no internet the app still opens on a refresh, and so does a screen nobody visited yet', async ({
  page,
  context,
}) => {
  await login(page, 'owner');
  // the service worker stores the whole app when it installs
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await expect
    .poll(
      async () =>
        page.evaluate(async () => {
          const names = await caches.keys();
          if (!names.includes('erp-shell-v2') || !names.includes('erp-files-v2')) return 0;
          return (await (await caches.open('erp-files-v2')).keys()).length;
        }),
      { timeout: 30_000 },
    )
    .toBeGreaterThan(20);

  await context.setOffline(true);

  // a plain refresh: the shell and its files come from the device
  await page.reload();
  await expect(page.getByRole('link', { name: 'Tables' }).first()).toBeVisible();
  await expect(page.getByText('Something went wrong')).toHaveCount(0);

  // a screen this device never opened: its code was stored at install, not fetched now
  await page.goto('/bills');
  await expect(page.getByRole('heading', { name: 'Bills', exact: true })).toBeVisible();
  await expect(page.getByText('Something went wrong')).toHaveCount(0);
});

test('with no internet a table can be opened, a dish added, and it all reaches the server when the internet is back', async ({
  page,
  context,
  request,
}) => {
  const API = 'http://127.0.0.1:18082/api/v1';
  const tok = (
    await (
      await request.post(`${API}/auth/login`, {
        data: { username: 'cashier', password: 'Dev#Passw0rd' },
      })
    ).json()
  ).accessToken as string;
  const auth = { Authorization: `Bearer ${tok}` };
  const ownerTok = (
    await (
      await request.post(`${API}/auth/login`, {
        data: { username: 'owner', password: 'Dev#Passw0rd' },
      })
    ).json()
  ).accessToken as string;
  const own = { Authorization: `Bearer ${ownerTok}` };
  const imp = await request.post(`${API}/menu/import?dryRun=false`, {
    headers: { ...own, 'content-type': 'text/csv; charset=utf-8' },
    data: readFileSync('docs/samples/desi-menu.csv'),
  });
  expect(imp.ok(), await imp.text()).toBe(true);
  const area = await (
    await request.post(`${API}/areas`, { headers: own, data: { name: 'Main Hall' } })
  ).json();
  for (const code of ['T3'])
    await request.post(`${API}/tables`, {
      headers: own,
      data: { code, seats: 4, area_id: area.id },
    });
  await request.post(`${API}/business-days/open`, { headers: auth, data: {} });
  await request.post(`${API}/shifts/open`, { headers: auth, data: { openingFloatPaisa: 500000 } });

  await login(page, 'cashier');
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await expect(page.getByRole('button', { name: /T3/ })).toBeVisible();
  await page.waitForTimeout(4000); // the cache of the menu and the floor is written

  await context.setOffline(true);
  const t0 = Date.now();
  await page.getByRole('button', { name: /^T3 / }).click();
  await expect(page).toHaveURL(/\/order\//);
  expect(Date.now() - t0, 'opening a table offline is instant').toBeLessThan(2500);
  await expect(page.getByText(/Token\D*\d+/)).toBeVisible();
  await page.waitForTimeout(8000); // longer than the reads' retries: the order must stay on screen after they give up
  await expect(page.getByText(/Token\D*\d+/)).toBeVisible();
  const t1 = Date.now();
  await page.getByRole('button', { name: /^Plain Naan/ }).click();
  await expect(page.getByText(/Kept|Waiting/i).first()).toBeVisible();
  expect(Date.now() - t1, 'adding a dish offline is instant').toBeLessThan(2500);

  await context.setOffline(false);
  // the order and its dish are sent by themselves; the order now has a real token
  await expect
    .poll(
      async () => {
        const orders = await (
          await request.get(`${API}/orders?status=active`, { headers: auth })
        ).json();
        return orders.items.some((o: { tableCode?: string }) => o.tableCode === 'T3');
      },
      { timeout: 40_000 },
    )
    .toBe(true);
});

test('with no internet a whole sale is made - order, bill, cash, receipt - and arrives with its own numbers and time', async ({
  page,
  context,
  request,
}) => {
  const API = 'http://127.0.0.1:18082/api/v1';
  const login1 = async (u: string) =>
    (
      await (
        await request.post(`${API}/auth/login`, { data: { username: u, password: 'Dev#Passw0rd' } })
      ).json()
    ).accessToken as string;
  const auth = { Authorization: `Bearer ${await login1('cashier')}` };
  const own = { Authorization: `Bearer ${await login1('owner')}` };
  const area = (await (await request.get(`${API}/areas`, { headers: own })).json()).items[0];
  await request.post(`${API}/tables`, {
    headers: own,
    data: { code: 'T4', seats: 4, area_id: area.id },
  });

  await login(page, 'cashier');
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await expect(page.getByRole('button', { name: /^T4 / })).toBeVisible();
  // numbers are reserved from the server while online
  await expect
    .poll(
      async () =>
        page.evaluate(() => {
          const k = Object.keys(localStorage).find((x) => x.includes('erp-numbers'));
          const v = k ? JSON.parse(localStorage.getItem(k)!) : null;
          return v ? v.state.orders.length : 0;
        }),
      { timeout: 20_000 },
    )
    .toBeGreaterThan(5);
  await page.waitForTimeout(4000); // menu, settings and payment methods are kept

  await context.setOffline(true);
  // every main screen opens with no internet and none of them crashes
  for (const path of ['/bills', '/khata', '/kitchen', '/']) {
    await page.goto(path);
    await expect(page.getByRole('link', { name: 'Tables' }).first()).toBeVisible();
    await expect(page.getByText('Something went wrong')).toHaveCount(0);
  }
  await page.getByRole('button', { name: /^T4 / }).click();
  await expect(page.getByText(/Token\D*\d+/)).toBeVisible();
  await page.getByRole('button', { name: /^Plain Naan/ }).click();
  await page.getByRole('button', { name: /^Plain Naan/ }).click(); // two naan, Rs 50 each
  // a refresh in the middle of the sale (the window is closed by mistake, the PC restarts): nothing is lost
  await page.reload();
  await expect(page.getByText(/Token\D*\d+/)).toBeVisible();
  await expect(page.getByText(/3 change\(s\) waiting/)).toBeVisible();
  await page.getByRole('link', { name: /Bill and take payment/ }).click();
  await expect(page.getByTestId('offline-total')).toContainText('100');
  await page.getByRole('button', { name: 'Cash', exact: true }).click();
  await page.getByRole('button', { name: /^Take payment/ }).click();
  // the receipt printed and the till is back on the floor, with the whole sale kept: order, 2 dishes, kitchen, bill, payment
  await expect(page.getByText(/6 change\(s\) waiting/)).toBeVisible();

  await context.setOffline(false);
  // everything is replayed in order: order -> dishes -> kitchen -> bill -> payment
  await expect
    .poll(
      async () => {
        const bills = await (await request.get(`${API}/bills?limit=50`, { headers: auth })).json();
        return (bills.items as { tableCode?: string; status: string }[]).some(
          (b) => b.tableCode === 'T4' && b.status === 'SETTLED',
        );
      },
      { timeout: 60_000 },
    )
    .toBe(true);
});

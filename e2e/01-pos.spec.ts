import { readFileSync } from 'node:fs';
import { createServer, type Server } from 'node:net';
import { expect, request, test, type Page } from '@playwright/test';

// A fake kitchen printer: a real TCP server that records every ticket it receives.
const tickets: string[] = [];
let printer: Server;

const API = 'http://127.0.0.1:18081/api/v1';
const PASSWORD = 'Dev#Passw0rd';
const PIN = '1234';

test.describe.configure({ mode: 'serial' });

async function login(page: Page, username: string): Promise<void> {
  await page.goto('/');
  await expect(page).toHaveURL(/\/login$/); // signed-out users are sent to the login screen
  await page.getByLabel('Username').fill(username);
  for (const digit of PIN) await page.getByRole('button', { name: digit, exact: true }).click();
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { name: 'Tables', exact: true })).toBeVisible();
}

test.beforeAll(async () => {
  // Seed what the restaurant owner would set up: the menu (CSV import) and some tables.
  const api = await request.newContext();
  const t = await api.post(`${API}/auth/login`, {
    data: { username: 'owner', password: PASSWORD },
  });
  const auth = { Authorization: `Bearer ${(await t.json()).accessToken}` };

  const csv = readFileSync('docs/samples/desi-menu.csv');
  const imp = await api.post(`${API}/menu/import?dryRun=false`, {
    headers: { ...auth, 'content-type': 'text/csv; charset=utf-8' },
    data: csv,
  });
  expect(imp.ok(), await imp.text()).toBe(true);

  const area = await (
    await api.post(`${API}/areas`, { headers: auth, data: { name: 'Main Hall' } })
  ).json();
  for (const code of ['T1', 'T2', 'T3', 'T4']) {
    const r = await api.post(`${API}/tables`, {
      headers: auth,
      data: { code, seats: 4, area_id: area.id },
    });
    expect(r.ok()).toBe(true);
  }
  // one kitchen printer serving the BBQ and Karahi stations
  printer = createServer((socket) => {
    const chunks: Buffer[] = [];
    socket.on('data', (c) => chunks.push(c));
    socket.on('close', () => tickets.push(Buffer.concat(chunks).toString('latin1')));
    socket.on('error', () => undefined);
  });
  await new Promise<void>((resolve) => printer.listen(0, '127.0.0.1', resolve));
  const port = (printer.address() as { port: number }).port;
  const pr = await api.post(`${API}/printers`, {
    headers: auth,
    data: {
      name: 'Kitchen printer',
      kind: 'KOT',
      conn_type: 'NETWORK',
      host: '127.0.0.1',
      port,
      paper_mm: 80,
    },
  });
  expect(pr.ok(), await pr.text()).toBe(true);
  const printerId = (await pr.json()).id as string;
  const stations = (await (await api.get(`${API}/stations`, { headers: auth })).json()).items as {
    id: string;
    code: string;
  }[];
  for (const code of ['BBQ', 'KARAHI']) {
    const st = stations.find((s) => s.code === code)!;
    const r = await api.put(`${API}/stations/${st.id}/printers`, {
      headers: auth,
      data: { printerIds: [printerId] },
    });
    expect(r.ok()).toBe(true);
  }
  await api.dispose();
});

test.afterAll(async () => {
  await new Promise((resolve) => printer.close(resolve));
});

test('cashier opens the day and a shift, then takes an order at table T1', async ({ page }) => {
  await login(page, 'cashier');

  // nothing can be ordered until the business day is open
  await expect(page.getByText('Open the business day to take orders')).toBeVisible();
  await expect(page.getByRole('button', { name: /T1/ })).toBeDisabled();

  await page.getByRole('button', { name: /^Day / }).click();

  await page.getByRole('button', { name: 'Open day' }).first().click();
  await expect(page.getByText(/Day open/)).toBeVisible();
  await page.getByRole('button', { name: /^Day / }).click();
  await page.getByRole('button', { name: 'Open shift' }).first().click();
  await page.getByRole('dialog').getByRole('textbox').fill('5000');
  await page.getByRole('button', { name: 'Open shift' }).last().click();
  await expect(page.getByText('Shift open')).toBeVisible();

  await page.getByRole('button', { name: /T1/ }).click();
  await expect(page).toHaveURL(/\/order\//);
  await expect(page.getByText('No items yet')).toBeVisible();

  // a single-variant item is added with one tap; the SERVER prices it
  await page.getByRole('button', { name: /^Chicken Tikka \(Leg\)/ }).click();
  await expect(page.locator('aside')).toContainText('Rs 360');

  // Half/Full item opens the sheet
  await page.getByRole('button', { name: /^Chicken Karahi/ }).click();
  await page.getByRole('button', { name: /Full.*Rs 2,400/ }).click();
  await page.getByRole('button', { name: /^Add/ }).click();
  await expect(page.locator('aside')).toContainText('Rs 2,760');

  // quantity stepper re-prices on the server
  await page.locator('aside').getByRole('button', { name: 'plus' }).first().click();
  await expect(page.locator('aside')).toContainText('Rs 3,120'); // 2 × tikka + karahi

  // a required modifier-free weighed item asks for a weight
  await page.getByRole('button', { name: /^Mutton Chops/ }).click();
  await expect(page.getByRole('button', { name: /^Add/ })).toBeDisabled();
  await page.getByRole('button', { name: /^\W*500\W*$/ }).click();
  await page.getByRole('button', { name: /^Add/ }).click();
  await expect(page.locator('aside')).toContainText('Rs 5,520'); // + 500 g of Rs 4,800/kg

  // voiding a not-yet-sent line is free
  await page.locator('aside').getByRole('button', { name: 'Void' }).last().click();
  await expect(page.locator('aside')).toContainText('Rs 3,120');

  // send to the kitchen: lines become "Sent", and the tickets arrive at the (fake) printer
  await page.getByRole('button', { name: 'Print KOT' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'KOT' }).first()).toContainText(
    'KOT printed: BBQ, KARAHI',
  );
  await expect(page.getByRole('button', { name: 'Print KOT' })).toHaveCount(0); // nothing new left
  await expect.poll(() => tickets.length, { timeout: 15_000 }).toBe(2); // one KOT per station
  const all = tickets.join('\n');
  expect(all).toContain('2 x Chicken Tikka (Leg)');
  expect(all).toContain('1 x Chicken Karahi (Full)');
  expect(all).toContain('Table T1');
  expect(all).not.toContain('Mutton Chops'); // the voided line never reached the kitchen

  // a sent line can no longer be edited, and voiding it needs a reason
  await expect(page.locator('aside').getByRole('button', { name: 'plus' })).toHaveCount(0);

  // the kitchen tickets went to the (fake) printers; with no counter printer the token slip opens for the browser to print
  const slip = page.getByRole('dialog', { name: 'Kitchen ticket (KOT) and token' });
  if (
    await slip.waitFor({ timeout: 3000 }).then(
      () => true,
      () => false,
    )
  )
    await slip.getByRole('button', { name: 'Close' }).first().click();
  await page.getByRole('link', { name: /Back/ }).click();
  await expect(page.getByRole('button', { name: /T1/ })).toContainText('Occupied');
  await expect(page.getByRole('button', { name: /T1/ })).toContainText('Rs 3,120');
});

test('a captain on another tablet sees T1 occupied, and cannot take it', async ({ browser }) => {
  const context = await browser.newContext();
  const page = await context.newPage();
  await login(page, 'captain');

  // live (polled) floor: T1 was taken by the cashier
  await expect(page.getByRole('button', { name: /T1/ })).toContainText('Occupied');
  await expect(page.getByRole('button', { name: /T2/ })).toContainText('Free');

  // tapping the occupied table joins the existing order (no second order is created)
  await page.getByRole('button', { name: /T1/ }).click();
  await expect(page.locator('aside')).toContainText('Rs 3,120');

  // …and the captain can start their own order on a free table
  await page.getByRole('link', { name: /Back/ }).click();
  await page.getByRole('button', { name: /T2/ }).click();
  await page.getByRole('button', { name: /^Plain Naan/ }).click();
  await expect(page.locator('aside')).toContainText('Rs 50');
  await context.close();
});

test('Urdu mode is right-to-left and shows Urdu item names', async ({ page }) => {
  await login(page, 'cashier');
  await page.getByRole('button', { name: 'Account', exact: true }).click();
  await page.getByRole('menuitem', { name: 'اردو' }).click();
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  await expect(page.locator('html')).toHaveAttribute('lang', 'ur');
  await expect(page.getByRole('heading', { name: 'ٹیبلز' })).toBeVisible();

  await page.getByRole('button', { name: /T2/ }).click();
  await expect(page.getByRole('button', { name: /نان/ }).first()).toBeVisible(); // Urdu item name from the menu
  await page.getByRole('button', { name: 'اکاؤنٹ', exact: true }).click();
  await page.getByRole('menuitem', { name: 'English' }).click();
  await expect(page.locator('html')).toHaveAttribute('dir', 'ltr');
});

test('signing out returns to the login screen and protects the floor', async ({ page }) => {
  await login(page, 'cashier');
  await page.getByRole('button', { name: 'Account', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Log out' }).click();
  await expect(page).toHaveURL(/\/login$/);
  await page.goto('/');
  await expect(page).toHaveURL(/\/login$/);
});

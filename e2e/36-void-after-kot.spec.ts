import { expect, test, type Page } from '@playwright/test';

/** A cashier can take a dish off an order after it went to the kitchen: a reason is asked, and it is audited. */
async function login(page: Page, username: string): Promise<void> {
  await page.goto('/');
  await page.getByLabel('Username').fill(username);
  for (const d of '1234') await page.getByRole('button', { name: d, exact: true }).click();
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { name: 'Tables', exact: true })).toBeVisible();
}

test('a cashier voids a dish after Print KOT, with a quick reason', async ({ page }) => {
  await login(page, 'cashier');
  await page.getByRole('button', { name: 'New takeaway' }).click();
  await expect(page).toHaveURL(/\/order\//);
  await page.getByRole('button', { name: /^Chicken Tikka \(Leg\)/ }).click();
  await expect(page.locator('aside')).toContainText('Chicken Tikka (Leg)');
  await page.getByRole('button', { name: 'Print KOT' }).click();
  await expect(
    page
      .getByRole('status')
      .filter({ hasText: /KOT|printed|sent/i })
      .first(),
  ).toBeVisible();
  // the slip dialog (when no printer took it) is closed; the order stays open
  const slip = page.getByRole('dialog', { name: 'Kitchen ticket (KOT)' });
  if (await slip.isVisible().catch(() => false))
    await slip.getByRole('button', { name: 'Close' }).last().click();

  await page.getByRole('button', { name: 'Void Chicken Tikka (Leg)' }).click();
  const d = page.getByRole('dialog', { name: /^Void: Chicken Tikka/ });
  await expect(d.getByRole('button', { name: 'Void', exact: true })).toBeDisabled(); // a reason is needed
  await d.getByRole('button', { name: 'Guest changed mind' }).click();
  await d.getByRole('button', { name: 'Void', exact: true }).click();
  await expect(d).toHaveCount(0);
  // the line stays on the order as Voided and no longer counts
  await expect(page.locator('aside')).toContainText('Voided');
  await expect(page.locator('aside')).toContainText('Subtotal');
  await expect(page.locator('aside')).toContainText('Rs 0');
});

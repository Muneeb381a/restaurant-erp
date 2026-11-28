import { expect, test, type Page } from '@playwright/test';

/**
 * Stock as a shop uses it, before anyone turns recipes on: add an item, put stock in when it is bought, take it out
 * when it is used, count the shelf. Suppliers and purchases are there; the Recipes screen stays out of the way.
 */
test.describe.configure({ mode: 'serial' });

async function login(page: Page): Promise<void> {
  await page.goto('/');
  await page.getByLabel('Username').fill('owner');
  for (const d of '1234') await page.getByRole('button', { name: d, exact: true }).click();
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { name: 'Tables', exact: true })).toBeVisible();
}

test('simple stock: no recipes screen, no recipe warnings; add, buy, use and count', async ({
  page,
}) => {
  await login(page);
  await page.goto('/admin/stock');
  // purchases (and so suppliers) are there; recipes are not
  await expect(page.getByRole('link', { name: 'Purchases', exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Recipes', exact: true })).toHaveCount(0);
  await expect(page.getByText(/dishes have no recipe/)).toHaveCount(0);

  // a new item asks the short questions only
  await page.getByRole('button', { name: /New ingredient/ }).click();
  const d = page.getByRole('dialog', { name: 'New ingredient' });
  await d.getByLabel('Name', { exact: true }).fill('Basmati rice');
  await d.getByLabel('Opening quantity').fill('20');
  await d.getByLabel('Opening price').fill('300');
  await d.getByLabel('Reorder level').fill('10');
  // no recipe questions (usable %, prepared in-house) while recipes are off
  await expect(d.getByText('More options')).toHaveCount(0);
  await expect(d.getByText('Prepared in-house')).toHaveCount(0);
  await d.getByRole('button', { name: 'Create' }).click();
  const row = page.getByTestId('ingredient-Basmati rice');
  await expect(row).toContainText('20 kg');
  await expect(row).toContainText('Rs 6,000');

  // bought 5 kg more; the price is left empty, so the last price (Rs 300) is used
  await page.getByRole('button', { name: 'Stock in Basmati rice' }).click();
  const inn = page.getByRole('dialog', { name: 'Stock in' });
  await inn.getByLabel('Qty').fill('5');
  await inn.getByLabel('Price per unit (Rs)').fill('');
  await inn.getByRole('button', { name: 'Add to stock' }).click();
  await expect(row).toContainText('25 kg');

  // used 18 kg in the kitchen: not a loss, and the shelf is now low
  await page.getByRole('button', { name: 'Use / waste' }).click();
  const out = page.getByRole('dialog', { name: 'Use / waste' });
  await out.getByLabel('Ingredient').selectOption({ label: 'Basmati rice - 25 kg' });
  await out.getByLabel(/Quantity/).fill('18');
  await out.getByRole('button', { name: 'Record' }).click();
  await expect(row).toContainText('7 kg');
  await expect(row).toContainText('Low stock');

  // the item's history says what happened, in words
  await page.getByRole('button', { name: 'Open Basmati rice' }).click();
  const h = page.getByRole('dialog', { name: 'Basmati rice' });
  await expect(h).toContainText('Used');
  await expect(h).toContainText('Bought');
  await expect(h).toContainText('Opening stock');
  await h.getByRole('button', { name: 'Close' }).first().click();

  // counted 6.5 kg: a correction of -0.5 kg
  await page.getByRole('button', { name: 'Count stock' }).click();
  await page.getByRole('button', { name: 'Start a count' }).click();
  const c = page.getByLabel('Basmati rice Counted');
  await c.fill('6.5');
  await c.blur();
  await expect(page.getByText('-500 g').first()).toBeVisible();
  await page.getByRole('button', { name: 'Post the count' }).click();
  await page.getByRole('button', { name: 'Yes, post the count' }).click();
  await expect(row).toContainText('6.5 kg');
});

test('the owner turns recipes on in Settings and the Recipes screen appears', async ({ page }) => {
  await login(page);
  await page.goto('/admin/settings');
  const sw = page.getByRole('switch', { name: 'Use recipes' });
  await expect(sw).toHaveAttribute('aria-checked', 'false');
  await sw.click();
  await expect(sw).toHaveAttribute('aria-checked', 'true');
  await page.goto('/admin/stock');
  await expect(page.getByRole('link', { name: 'Recipes', exact: true })).toBeVisible();
  // and it can be switched off again (the 12-inventory spec turns it on by itself)
  await page.goto('/admin/settings');
  await page.getByRole('switch', { name: 'Use recipes' }).click();
  await expect(page.getByRole('switch', { name: 'Use recipes' })).toHaveAttribute(
    'aria-checked',
    'false',
  );
});

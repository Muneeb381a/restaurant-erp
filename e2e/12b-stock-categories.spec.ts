import { expect, test, type Page } from '@playwright/test';

/**
 * Adding the things a restaurant really stocks: packets of masala, cartons of bottles. Categories first (one tap for the
 * usual list), items picked from the common list, packs counted as packs, and a supplier that says what it supplies.
 */
test.describe.configure({ mode: 'serial' });

async function login(page: Page): Promise<void> {
  await page.goto('/');
  await page.getByLabel('Username').fill('owner');
  for (const d of '1234') await page.getByRole('button', { name: d, exact: true }).click();
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { name: 'Tables', exact: true })).toBeVisible();
}

test('the usual categories are added with one tap, and an item is picked from the common list as packs', async ({
  page,
}) => {
  await login(page);
  await page.goto('/admin/stock');

  await page.getByRole('button', { name: 'Categories', exact: true }).click();
  const cats = page.getByRole('dialog', { name: 'Categories' });
  await cats.getByRole('button', { name: 'Add the usual categories' }).click();
  await expect(cats.getByLabel('Name of category Spices & masala')).toBeVisible();
  await expect(cats.getByLabel('Name of category Drinks & bottles')).toBeVisible();
  await cats.getByRole('button', { name: 'Close' }).first().click();

  // chicken masala: typed, picked from the common items; it fills the category and the pack
  await page.getByRole('button', { name: /New item/ }).click();
  const d = page.getByRole('dialog', { name: 'New item' });
  await d.getByLabel('Name', { exact: true }).fill('chicken mas');
  await d.getByRole('button', { name: 'Chicken masala', exact: true }).click();
  await expect(d.getByLabel('Category').locator('option:checked')).toHaveText('Spices & masala');
  await expect(d.getByRole('button', { name: 'Pack', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(d.getByLabel('Size of a pack')).toHaveValue('200');
  await d.getByLabel('Opening quantity').fill('10'); // packets
  await d.getByLabel('Opening price').fill('150'); // per packet
  await d.getByText('More options').click();
  await d.getByLabel('Reorder level').fill('4');
  await d.getByRole('button', { name: 'Add item' }).click();
  const masala = page.getByTestId('ingredient-Chicken masala');
  await expect(masala).toContainText('10 packets');
  await expect(masala).toContainText('2 kg'); // 10 x 200 g
  await expect(masala).toContainText(/Rs 150\D+packet/);
  await expect(masala).toContainText('Rs 1,500');

  // bottles: counted in cartons, shown in cartons and bottles
  await page.getByRole('button', { name: /New item/ }).click();
  const b = page.getByRole('dialog', { name: 'New item' });
  await b.getByLabel('Name', { exact: true }).fill('cola 1.5');
  await b.getByRole('button', { name: 'Cola 1.5 L bottle', exact: true }).click();
  await b.getByLabel('Opening quantity').fill('3'); // cartons of 6
  await b.getByLabel('Opening price').fill('900'); // per carton
  await b.getByRole('button', { name: 'Add item' }).click();
  const cola = page.getByTestId('ingredient-Cola 1.5 L bottle');
  await expect(cola).toContainText('3 cartons');
  await expect(cola).toContainText('18 pcs');

  // filter by category
  await page.getByRole('button', { name: /^Spices & masala/ }).click();
  await expect(masala).toBeVisible();
  await expect(cola).toHaveCount(0);
  await page.getByRole('button', { name: /^All categories/ }).click();
  await expect(cola).toBeVisible();
});

test('a supplier says what it supplies, and buying from it offers those items first', async ({
  page,
}) => {
  await login(page);
  await page.goto('/admin/purchases');
  await page.getByRole('button', { name: 'New supplier' }).click();
  const s = page.getByRole('dialog', { name: 'New supplier' });
  await s.getByLabel('Name').fill('Ali Spices');
  await s.getByRole('button', { name: 'Spices & masala' }).click();
  await s.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(page.getByTestId('supplier-Ali Spices')).toContainText('Spices & masala');

  await page.getByLabel('Supplier', { exact: true }).selectOption({ label: 'Ali Spices' });
  await expect(page.getByText('Showing items from: Spices & masala.')).toBeVisible();
  const line = page.getByLabel('Ingredient 1');
  await expect(line.locator('option', { hasText: 'Chicken masala (packet)' })).toHaveCount(1);
  await expect(line.locator('option', { hasText: 'Cola 1.5 L bottle' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Show all items' }).click();
  await expect(line.locator('option', { hasText: 'Cola 1.5 L bottle' })).toHaveCount(1);

  // stock in from the stock screen: two more packets
  await page.goto('/admin/stock');
  await page.getByRole('button', { name: 'Stock in Chicken masala' }).click();
  const inn = page.getByRole('dialog', { name: 'Stock in' });
  await inn.getByLabel('Qty').fill('2');
  await expect(inn.getByTestId('stockin-total')).toContainText('Rs 300');
  await inn.getByRole('button', { name: 'Add to stock' }).click();
  await expect(page.getByTestId('ingredient-Chicken masala')).toContainText('12 packets');
});

test('an item can be deleted (it disappears, its history stays) and restored', async ({ page }) => {
  await login(page);
  await page.goto('/admin/stock');
  await page.getByRole('button', { name: /New item/ }).click();
  const d = page.getByRole('dialog', { name: 'New item' });
  await d.getByLabel('Name', { exact: true }).fill('Temp salt');
  await d.getByLabel('Opening quantity').fill('2');
  await d.getByLabel('Opening price').fill('80');
  await d.getByRole('button', { name: 'Add item' }).click();
  const row = page.getByTestId('ingredient-Temp salt');
  await expect(row).toContainText('2 kg');

  await page.getByRole('button', { name: 'Edit Temp salt' }).click();
  const e = page.getByRole('dialog', { name: /^Edit: Temp salt/ });
  await e.getByRole('button', { name: 'Delete' }).click();
  const ask = page.getByRole('dialog', { name: 'Delete Temp salt?' });
  await expect(ask).toContainText('still has 2 kg');
  await ask.getByRole('button', { name: 'Delete' }).click();
  await expect(page.getByTestId('ingredient-Temp salt')).toHaveCount(0);

  // the name is free again: adding the same item works (a deleted item does not block it)
  await page.getByRole('button', { name: /New item/ }).click();
  const again = page.getByRole('dialog', { name: 'New item' });
  await again.getByLabel('Name', { exact: true }).fill('Temp salt');
  await again.getByLabel('Opening quantity').fill('5');
  await again.getByLabel('Opening price').fill('80');
  await again.getByRole('button', { name: 'Add item' }).click();
  await expect(page.getByTestId('ingredient-Temp salt')).toContainText('5 kg');

  // two items in use cannot share a name: a clear message, nothing is lost
  await page.getByRole('button', { name: /New item/ }).click();
  const dup = page.getByRole('dialog', { name: 'New item' });
  await dup.getByLabel('Name', { exact: true }).fill('temp SALT');
  await dup.getByRole('button', { name: 'Add item' }).click();
  await expect(dup.getByRole('alert')).toContainText('There is already an item called Temp salt');
  await dup.getByRole('button', { name: 'Cancel' }).click();

  // the old one is under "Deleted items"; it cannot come back while the new one is in use
  await page.getByRole('button', { name: /^Deleted items/ }).click();
  await page.getByRole('button', { name: 'Restore Temp salt' }).click();
  await expect(page.getByText('There is already an item called Temp salt').first()).toBeVisible();
});

test('the price typed is the price: kept with no stock, used by Stock in, and set from Edit', async ({
  page,
}) => {
  await login(page);
  await page.goto('/admin/stock');
  await page.getByRole('button', { name: /New item/ }).click();
  const d = page.getByRole('dialog', { name: 'New item' });
  await d.getByLabel('Name', { exact: true }).fill('Price test rice');
  await d.getByLabel('Opening price').fill('300'); // no quantity yet
  await d.getByRole('button', { name: 'Add item' }).click();
  const row = page.getByTestId('ingredient-Price test rice');
  await expect(row).toContainText('0 kg');
  await expect(row).toContainText(/Rs 300\D+kg/); // the price was kept

  // Stock in: the price is not filled in for you; left empty it is the item's own price (shown as the hint)
  await page.getByRole('button', { name: 'Stock in Price test rice' }).click();
  const inn = page.getByRole('dialog', { name: 'Stock in' });
  await expect(inn.getByLabel('Price per unit (Rs)')).toHaveValue('');
  await expect(inn.getByLabel('Price per unit (Rs)')).toHaveAttribute('placeholder', /Last: .*300/);
  await inn.getByLabel('Qty').fill('4');
  await expect(inn.getByTestId('stockin-total')).toContainText('Rs 1,200');
  await expect(inn.getByTestId('stockin-after')).toContainText('4 kg');
  await inn.getByRole('button', { name: 'Add to stock' }).click();
  await expect(row).toContainText('4 kg');

  // a new price typed while buying becomes the item's price
  await page.getByRole('button', { name: 'Stock in Price test rice' }).click();
  const again = page.getByRole('dialog', { name: 'Stock in' });
  await again.getByLabel('Qty').fill('1');
  await again.getByLabel('Price per unit (Rs)').fill('400');
  await again.getByRole('button', { name: 'Add to stock' }).click();
  await expect(row).toContainText(/Rs 400\D+kg/);

  // set the price by hand from Edit
  await page.getByRole('button', { name: 'Edit Price test rice' }).click();
  const e = page.getByRole('dialog', { name: /^Edit: Price test rice/ });
  await e.getByLabel('Item price').fill('350');
  await expect(e).toContainText('The stock on the shelf will be worth Rs 1,750');
  await e.getByRole('button', { name: 'Save' }).click();
  await expect(row).toContainText(/Rs 350\D+kg/);
  await expect(row).toContainText('Rs 1,750');
});

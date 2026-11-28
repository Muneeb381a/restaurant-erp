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
  await d.getByRole('option', { name: /^Chicken masala/ }).click();
  await expect(d.getByLabel('Category').locator('option:checked')).toHaveText('Spices & masala');
  await expect(d.getByRole('button', { name: 'Packet', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(d.getByLabel('Size of a pack')).toHaveValue('200');
  await d.getByLabel('Opening quantity').fill('10'); // packets
  await d.getByLabel('Opening price').fill('150'); // per packet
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
  await b.getByRole('option', { name: /^Cola 1.5 L bottle/ }).click();
  await b.getByLabel('Opening quantity').fill('18'); // bottles
  await b.getByLabel('Opening price').fill('150'); // per bottle
  await b.getByRole('button', { name: 'Add item' }).click();
  const cola = page.getByTestId('ingredient-Cola 1.5 L bottle');
  await expect(cola).toContainText('18 bottles');
  await expect(cola).toContainText('3 cartons'); // the carton of 6 is only a helper
  await expect(cola).toContainText(/Rs 150\D+bottle/); // priced per bottle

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
  await page.getByRole('combobox', { name: 'Ingredient 1' }).click();
  const line = page.getByRole('listbox', { name: 'Ingredient 1' });
  await expect(line.getByRole('option', { name: /^Chicken masala/ })).toHaveCount(1);
  await expect(line.getByRole('option', { name: /^Cola 1.5 L bottle/ })).toHaveCount(0);
  await page.getByRole('button', { name: 'Show all items' }).click();
  await page.getByRole('combobox', { name: 'Ingredient 1' }).click();
  await expect(line.getByRole('option', { name: /^Cola 1.5 L bottle/ })).toHaveCount(1);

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
  await expect(row).toContainText('0 g');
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

test('a supplier is paid in parts: quick amounts, what is still owed, and the account', async ({
  page,
}) => {
  await login(page);
  await page.goto('/admin/purchases');
  await page.getByRole('button', { name: 'New supplier' }).click();
  const sd = page.getByRole('dialog', { name: 'New supplier' });
  await sd.getByLabel('Name').fill('Parts Co');
  await sd.getByRole('button', { name: 'Add', exact: true }).click();
  const row = page.getByTestId('supplier-Parts Co');
  await expect(row).toBeVisible();

  // Rs 10,000 of goods, nothing paid now
  await page.getByLabel('Supplier', { exact: true }).selectOption({ label: 'Parts Co' });
  await page.getByRole('combobox', { name: 'Ingredient 1' }).click();
  await page.getByRole('option', { name: /^Mutton/ }).click();
  await page.getByLabel('Qty 1').fill('10');
  await page.getByLabel('Price per unit (Rs) 1').fill('1000');
  await expect(page.getByTestId('purchase-total')).toContainText('Rs 10,000');
  await page.getByRole('button', { name: 'Post purchase' }).click();
  await expect(row).toContainText('Rs 10,000');

  // first part: half, with a note
  await row.getByRole('button', { name: 'Pay', exact: true }).click();
  const pay = page.getByRole('dialog', { name: 'Pay: Parts Co' });
  await expect(pay).toContainText('Rs 10,000');
  await pay.getByRole('button', { name: /^Half/ }).click();
  await expect(pay.getByTestId('pay-after')).toContainText('Rs 5,000');
  await pay.getByLabel('Note (optional)').fill('part one');
  await pay.getByRole('button', { name: 'Pay', exact: true }).click();
  await expect(row).toContainText('Rs 5,000');

  // second part: an amount typed
  await row.getByRole('button', { name: 'Pay', exact: true }).click();
  const pay2 = page.getByRole('dialog', { name: 'Pay: Parts Co' });
  await pay2.getByLabel('Amount (Rs)').fill('2000');
  await expect(pay2.getByTestId('pay-after')).toContainText('Rs 3,000');
  await pay2.getByRole('button', { name: 'Pay', exact: true }).click();
  await expect(row).toContainText('Rs 3,000');

  // the account: bought, paid, owed, the purchase part paid, and the payments with their note
  await page.getByRole('button', { name: 'Account Parts Co' }).click();
  const acc = page.getByRole('dialog', { name: 'Account: Parts Co' });
  await expect(acc.getByTestId('account-owed')).toContainText('Rs 3,000');
  await expect(acc).toContainText('Rs 10,000');
  await expect(acc).toContainText('Rs 7,000');
  await expect(acc).toContainText('Part paid: Rs 3,000 left');
  await expect(acc).toContainText('part one');

  // the rest: more than is owed is refused, then all of it settles the account
  await acc.getByRole('button', { name: 'Pay', exact: true }).click();
  const pay3 = page.getByRole('dialog', { name: 'Pay: Parts Co' });
  await pay3.getByLabel('Amount (Rs)').fill('3001');
  await expect(pay3).toContainText('more than is owed');
  await expect(pay3.getByRole('button', { name: 'Pay', exact: true })).toBeDisabled();
  await pay3.getByRole('button', { name: /^All/ }).click();
  await expect(pay3.getByTestId('pay-after')).toContainText('Settled');
  await pay3.getByRole('button', { name: 'Pay', exact: true }).click();
  await expect(row).toContainText('Rs 0');
});

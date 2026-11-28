import { expect, request, test, type Page } from '@playwright/test';

const PIN = '1234';

test.describe.configure({ mode: 'serial' });

test.beforeAll(async () => {
  // recipes are off by default; this spec is about them
  const api = await request.newContext();
  const t = await api.post('http://127.0.0.1:18081/api/v1/auth/login', {
    data: { username: 'owner', password: 'Dev#Passw0rd' },
  });
  const auth = { Authorization: `Bearer ${(await t.json()).accessToken}` };
  const r = await api.put('http://127.0.0.1:18081/api/v1/settings/stock.recipes', {
    headers: auth,
    data: { value: true },
  });
  expect(r.ok(), await r.text()).toBe(true);
  await api.dispose();
});

async function login(page: Page, username: string): Promise<void> {
  await page.goto('/');
  await page.getByLabel('Username').fill(username);
  for (const digit of PIN) await page.getByRole('button', { name: digit, exact: true }).click();
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { name: 'Tables', exact: true })).toBeVisible();
}
async function admin(page: Page, section: string): Promise<void> {
  await page.getByRole('link', { name: 'Admin' }).click();
  await page.getByRole('link', { name: 'Stock & costs' }).click(); // all the sections used here are in this area
  await page.getByRole('link', { name: section, exact: true }).click();
}

test('the owner adds an ingredient with opening stock and writes the Tikka recipe', async ({
  page,
}) => {
  await login(page, 'owner');
  await admin(page, 'Stock');
  await page.getByRole('button', { name: /New item/ }).click();
  const d = page.getByRole('dialog', { name: 'New item' });
  await d.getByLabel('Name', { exact: true }).fill('Mutton');
  await d.getByLabel('Opening quantity').fill('10');
  await d.getByLabel(/Opening price/).fill('1800');
  await d.getByRole('button', { name: 'Add item' }).click();
  await expect(page.getByTestId('ingredient-Mutton')).toContainText('10 kg');
  await expect(page.getByTestId('ingredient-Mutton')).toContainText('Rs 18,000'); // 10 kg at Rs 1,800

  await admin(page, 'Recipes');
  await expect(page.getByTestId('recipe-row-Chicken Tikka (Leg)')).toContainText('No recipe');
  await page.getByRole('button', { name: 'Recipe Chicken Tikka (Leg)' }).click();
  const r = page.getByRole('dialog', { name: /Recipe: Chicken Tikka/ });
  await r.getByLabel('Item 1').selectOption({ label: 'Mutton (g)' });
  await r.getByLabel('Qty (stored units) 1').fill('100');
  await r.getByRole('button', { name: 'Save recipe' }).click();
  // 100 g × Rs 1.80 = Rs 180 on a Rs 400 dish = 45 %
  await expect(page.getByTestId('recipe-row-Chicken Tikka (Leg)')).toContainText('Rs 180');
  await expect(page.getByTestId('recipe-row-Chicken Tikka (Leg)')).toContainText('45.0%');
});

test('selling two Tikka takes 200 g out of stock, with the cost kept', async ({ page }) => {
  await login(page, 'cashier');
  const hasShift = await page
    .getByText('Shift open')
    .waitFor({ timeout: 5000 })
    .then(() => true)
    .catch(() => false);
  if (!hasShift) {
    await page.getByRole('button', { name: /^Day / }).click();
    await page.getByRole('button', { name: 'Open shift' }).first().click();
    await page.getByRole('dialog').getByRole('textbox').fill('5000');
    await page.getByRole('button', { name: 'Open shift' }).last().click();
    await expect(page.getByText('Shift open')).toBeVisible();
  }
  await page.getByRole('button', { name: /L1/ }).click();
  await page.getByRole('button', { name: /^Chicken Tikka \(Leg\)/ }).click();
  await page.locator('aside').getByRole('button', { name: 'plus' }).first().click();
  await expect(page.locator('aside')).toContainText('Rs 800');
  await page.getByRole('button', { name: 'Print KOT' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'KOT' }).first()).toContainText('KOT');
  await page.getByRole('button', { name: /^Bill/ }).click();
  await page.getByRole('button', { name: 'Cash', exact: true }).click();
  await page.getByRole('button', { name: /^Take payment/ }).click();
  await expect(page.getByRole('heading', { name: 'Paid' })).toBeVisible();
});

test('purchases raise stock, suppliers are paid later, wastage and expenses are recorded', async ({
  page,
}) => {
  await login(page, 'owner');
  await admin(page, 'Stock');
  await expect(page.getByTestId('ingredient-Mutton')).toContainText('9.8 kg'); // 10 kg − 2 × 100 g

  await admin(page, 'Purchases');
  await page.getByRole('button', { name: 'New supplier' }).click();
  const sd = page.getByRole('dialog', { name: 'New supplier' });
  await sd.getByLabel('Name').fill('Butcher Ali');
  await sd.getByRole('button', { name: 'Add' }).click();
  await page.getByLabel('Supplier', { exact: true }).selectOption({ label: 'Butcher Ali' });
  await page.getByRole('combobox', { name: 'Ingredient 1' }).click();
  await page.getByRole('option', { name: /^Mutton/ }).click();
  await page.getByLabel('Qty 1').fill('5');
  await page.getByLabel('Price per unit (Rs) 1').fill('1900');
  await expect(page.getByTestId('purchase-total')).toContainText('Rs 9,500');
  await page.getByRole('button', { name: 'Post purchase' }).click();
  await expect(page.getByText('Purchase posted')).toBeVisible();
  await expect(page.getByTestId('supplier-Butcher Ali')).toContainText('Rs 9,500');

  await page.getByTestId('supplier-Butcher Ali').getByRole('button', { name: 'Pay' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Pay', exact: true }).click();
  await expect(page.getByTestId('supplier-Butcher Ali')).toContainText('Rs 0');

  await admin(page, 'Stock');
  await expect(page.getByTestId('ingredient-Mutton')).toContainText('14.8 kg'); // + 5 kg
  await page.getByRole('button', { name: 'Use / waste' }).click();
  const w = page.getByRole('dialog', { name: 'Use / waste' });
  await w.getByRole('combobox', { name: 'Item' }).click();
  await w.getByRole('option', { name: /^Mutton/ }).click();
  await w.getByLabel('Unit', { exact: true }).selectOption({ label: 'g' }); // typed in grams
  await w.getByLabel(/Quantity/).fill('300');
  await w.getByRole('button', { name: 'Record' }).click();
  await expect(page.getByTestId('ingredient-Mutton')).toContainText('14.5 kg');

  await admin(page, 'Costs');
  await page.getByLabel('Category').fill('gas');
  await page.getByLabel('Amount (Rs)').fill('1200');
  await page.getByRole('button', { name: 'Add expense' }).click();
  await expect(page.getByText('Expense recorded')).toBeVisible();
  await expect(page.getByTestId('expense-total')).toContainText('Rs 1,200');
  // the Tikka sold earlier cost 2 × Rs 180 and the report knows it
  await expect(page.getByRole('row').filter({ hasText: 'Chicken Tikka (Leg)' })).toContainText(
    'Rs 360',
  );
  await expect(page.getByTestId('food-cost-totals')).toContainText('Food cost %');
});

test('a stocktake turns a count into an adjustment', async ({ page }) => {
  await login(page, 'owner');
  await admin(page, 'Stock');
  await page.getByRole('button', { name: 'Count stock' }).click();
  await page.getByRole('button', { name: 'Start a count' }).click();
  const input = page.getByLabel('Mutton Counted');
  await input.fill('14'); // kg
  await input.blur();
  await expect(page.getByText('-500 g').first()).toBeVisible();
  await page.getByRole('button', { name: 'Post the count' }).click();
  await expect(page.getByText('1 items will change:')).toBeVisible();
  await page.getByRole('button', { name: 'Yes, post the count' }).click();
  await expect(page.getByText('Count posted')).toBeVisible();
  await expect(page.getByTestId('ingredient-Mutton')).toContainText('14 kg');
});

test('low stock is flagged, the shopping list says how much to buy, and dishes without a recipe are called out', async ({
  page,
}) => {
  await login(page, 'owner');
  await admin(page, 'Stock');
  // other dishes still have no recipe: stock will not move when they sell
  await expect(page.getByText(/dishes have no recipe/)).toBeVisible();

  await page.getByRole('button', { name: /New item/ }).click();
  const d = page.getByRole('dialog', { name: 'New item' });
  await d.getByLabel('Name', { exact: true }).fill('Cooking oil');
  await page.keyboard.press('Escape'); // closes the suggestions list (it floats over the card below)
  await d.getByRole('button', { name: 'Litre', exact: true }).click();
  await d.getByLabel('Opening quantity').fill('2'); // litres
  await d.getByLabel('Opening price').fill('400');
  await d.getByLabel('Reorder level').fill('5'); // warn below 5 litres
  await d.getByRole('button', { name: 'Add item' }).click();
  const row = page.getByTestId('ingredient-Cooking oil');
  await expect(row).toContainText('2 L');
  await expect(row).toContainText('Low stock');

  // the shopping list: back up to twice the warning level, 8 litres, about Rs 3,200
  await page.getByRole('button', { name: /Shopping list/ }).click();
  const list = page.getByRole('dialog', { name: 'Shopping list' });
  await expect(list).toContainText('Cooking oil');
  await expect(list).toContainText('8 L');
  await expect(list).toContainText('Rs 3,200');
  await list.getByRole('button', { name: 'Close' }).first().click();

  // filters: only what needs buying
  await page.getByRole('button', { name: /^Needs buying/ }).click();
  await expect(page.getByTestId('ingredient-Cooking oil')).toBeVisible();
  await expect(page.getByTestId('ingredient-Mutton')).toHaveCount(0);

  // one tap from the list: "Stock in" for this item, then it is OK again
  await page.getByRole('button', { name: 'Stock in Cooking oil' }).click();
  const inn = page.getByRole('dialog', { name: 'Stock in' });
  await inn.getByLabel('Qty').fill('10');
  await expect(inn.getByTestId('stockin-total')).toContainText('Rs 4,000');
  await inn.getByRole('button', { name: 'Add to stock' }).click();
  await page.getByRole('button', { name: /^All/ }).click();
  await expect(page.getByTestId('ingredient-Cooking oil')).toContainText('12 L');
  await expect(page.getByTestId('ingredient-Cooking oil')).not.toContainText('Low stock');
});

test('a recipe can start as a copy of another dish', async ({ page }) => {
  await login(page, 'owner');
  await admin(page, 'Recipes');
  await expect(page.getByText('With a recipe')).toBeVisible();
  await page.getByRole('button', { name: 'Recipe Chicken Tikka (Chest)' }).click();
  const r = page.getByRole('dialog', { name: /Recipe: Chicken Tikka/ });
  await r.getByLabel('Start from the recipe of another dish').selectOption({
    label: 'Chicken Tikka (Leg)',
  });
  await expect(r.getByLabel('Qty (stored units) 1')).toHaveValue('100');
  await r.getByRole('button', { name: 'Save recipe' }).click();
  await expect(page.getByTestId('recipe-row-Chicken Tikka (Chest)')).toContainText(/Rs 18\d/); // about Rs 180 (the average price moved with the purchases)
});

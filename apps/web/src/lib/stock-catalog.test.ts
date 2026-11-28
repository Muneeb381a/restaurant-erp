import { describe, expect, it } from 'vitest';
import { STOCK_CATALOG, searchCatalog } from './stock-catalog';

const SUGGESTED = [
  'Meat & chicken',
  'Vegetables & fruit',
  'Spices & masala',
  'Rice, atta & dal',
  'Oil & ghee',
  'Dairy & eggs',
  'Drinks & bottles',
  'Packaging',
  'Cleaning',
  'Other',
];

describe('the common-items list', () => {
  it('has unique names and only suggested categories', () => {
    const names = STOCK_CATALOG.map((c) => c.name.toLowerCase());
    expect(new Set(names).size).toBe(names.length);
    for (const c of STOCK_CATALOG) expect(SUGGESTED).toContain(c.category);
  });
  it('gives every pack a name and a size above one', () => {
    for (const c of STOCK_CATALOG.filter((x) => x.pack)) {
      expect(c.pack!.label.length).toBeGreaterThan(0);
      expect(c.pack!.size).toBeGreaterThan(1);
    }
  });
  it('gives every bulk pack a name and a size above one, and only pieces have a unit name', () => {
    for (const c of STOCK_CATALOG.filter((x) => x.bulk)) {
      expect(c.bulk!.label.length).toBeGreaterThan(0);
      expect(c.bulk!.size).toBeGreaterThan(1);
      expect(c.measure).toBe('pcs');
    }
    for (const c of STOCK_CATALOG.filter((x) => x.unit)) expect(c.measure).toBe('pcs');
  });
  it('finds by any words, names starting with it first, and nothing for an empty box', () => {
    expect(searchCatalog('')).toEqual([]);
    expect(searchCatalog('chicken masala')[0]!.name).toBe('Chicken masala');
    expect(searchCatalog('cola').map((c) => c.name)).toEqual([
      'Cola 1.5 L bottle',
      'Cola 345 ml bottle',
    ]);
    expect(searchCatalog('CHI').every((c) => c.name.toLowerCase().includes('chi'))).toBe(true);
    expect(searchCatalog('zzz')).toEqual([]);
    expect(searchCatalog('a', 3).length).toBeLessThanOrEqual(3);
  });
});

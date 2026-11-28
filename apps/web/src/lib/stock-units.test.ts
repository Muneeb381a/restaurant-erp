import { describe, expect, it } from 'vitest';
import {
  costPerUnitPaisa,
  displayQty,
  displayStock,
  itemsForSupplier,
  bulkOf,
  singleUnit,
  packOf,
  plural,
  priceLabel,
  unitsFor,
  fromBase,
  levelPercent,
  roundBuy,
  shoppingText,
  stockState,
  suggestedBuy,
  toBase,
  trimNumber,
  unitChoices,
} from './stock-units';

describe('showing a quantity', () => {
  it('uses the big unit from one of it upward', () => {
    expect(displayQty(14800, 'g')).toBe('14.8 kg');
    expect(displayQty('300', 'g')).toBe('300 g');
    expect(displayQty(1000, 'g')).toBe('1 kg');
    expect(displayQty(2500, 'ml')).toBe('2.5 L');
    expect(displayQty(250, 'ml')).toBe('250 ml');
    expect(displayQty(40, 'pcs')).toBe('40 pcs');
  });
  it('shows a negative stock with its sign, and never "-0"', () => {
    expect(displayQty(-1500, 'g')).toBe('-1.5 kg');
    expect(displayQty(-0.0001, 'g')).toBe('0 g');
    expect(trimNumber(-0.001)).toBe('0');
  });
  it('survives rubbish', () => {
    expect(displayQty('abc', 'g')).toBe('0 g');
  });
});

describe('typing a quantity', () => {
  it('converts the chosen unit to stored units and back', () => {
    expect(toBase('2.5', 1000)).toBe(2500);
    expect(toBase('3', 12)).toBe(36);
    expect(toBase('0.001', 1000)).toBe(1);
    expect(fromBase(2500, 1000)).toBe('2.5');
    expect(fromBase(36, 12)).toBe('3');
  });
  it('refuses empty, negative and non-numbers', () => {
    expect(toBase('', 1000)).toBeNull();
    expect(toBase('  ', 1)).toBeNull();
    expect(toBase('-1', 1)).toBeNull();
    expect(toBase('x', 1)).toBeNull();
  });
  it('offers the usual unit first', () => {
    expect(unitChoices('g')[0]).toEqual({ label: 'kg', factor: 1000 });
    expect(unitChoices('ml')[0]!.label).toBe('L');
    expect(unitChoices('pcs').map((u) => u.label)).toEqual(['pcs', 'dozen']);
  });
});

describe('price per kg / litre / piece', () => {
  it('turns paisa per stored unit into paisa per shop unit', () => {
    expect(costPerUnitPaisa('180.000000', 'g')).toBe(180000); // Rs 1,800 a kg
    expect(costPerUnitPaisa('9', 'ml')).toBe(9000);
    expect(costPerUnitPaisa('2500', 'pcs')).toBe(2500);
    expect(costPerUnitPaisa('x', 'g')).toBe(0);
  });
});

describe('how much is left', () => {
  it('is out, low or ok', () => {
    expect(stockState({ onHand: 0, reorderLevel: '5000' })).toBe('OUT');
    expect(stockState({ onHand: -3, reorderLevel: null })).toBe('OUT');
    expect(stockState({ onHand: '4000', reorderLevel: '5000' })).toBe('LOW');
    expect(stockState({ onHand: '5000', reorderLevel: '5000' })).toBe('LOW');
    expect(stockState({ onHand: '5001', reorderLevel: '5000' })).toBe('OK');
    expect(stockState({ onHand: 10, reorderLevel: null })).toBe('OK');
    expect(stockState({ onHand: 10, reorderLevel: '' })).toBe('OK');
  });
  it('fills a bar against twice the reorder level', () => {
    expect(levelPercent({ onHand: 5000, reorderLevel: 5000 })).toBe(50);
    expect(levelPercent({ onHand: 20000, reorderLevel: 5000 })).toBe(100);
    expect(levelPercent({ onHand: -5, reorderLevel: 5000 })).toBe(0);
    expect(levelPercent({ onHand: 5, reorderLevel: null })).toBeNull();
    expect(levelPercent({ onHand: 5, reorderLevel: '0' })).toBeNull();
  });
});

describe('the shopping list', () => {
  it('suggests getting back to twice the reorder level, at least the reorder level', () => {
    expect(suggestedBuy({ onHand: 1000, reorderLevel: 5000 })).toBe(9000);
    expect(suggestedBuy({ onHand: -500, reorderLevel: 5000 })).toBe(10000);
    expect(suggestedBuy({ onHand: 9500, reorderLevel: 5000 })).toBe(5000);
  });
  it('rounds up to what can be weighed or counted', () => {
    expect(roundBuy(9100, 'g')).toBe(9500);
    expect(roundBuy(9500, 'g')).toBe(9500);
    expect(roundBuy(2.2, 'pcs')).toBe(3);
  });
  it('writes a message with each item once', () => {
    const t = shoppingText('Desi Dera', '2026-11-28', [
      { name: 'Mutton', uom: 'g', onHand: 1000, reorderLevel: 5000 },
      { name: 'Eggs', uom: 'pcs', onHand: 4, reorderLevel: 30 },
      { name: 'Salt', uom: 'g', onHand: 100, reorderLevel: null },
    ]);
    expect(t).toBe(
      [
        'Desi Dera - shopping list 2026-11-28',
        '',
        '- Mutton: 9 kg  (have 1 kg)',
        '- Eggs: 56 pcs  (have 4 pcs)',
      ].join('\n'),
    );
  });
});

describe('packs: packets and cartons', () => {
  const masala = {
    baseUom: 'g' as const,
    purchaseUom: 'packet',
    purchaseToBase: '200',
    onHand: '3400',
    avgCostPerBase: '0.75',
  };
  const cola = {
    baseUom: 'pcs' as const,
    purchaseUom: 'carton',
    purchaseToBase: 24,
    onHand: 30,
    avgCostPerBase: '90',
  };
  const chicken = {
    baseUom: 'g' as const,
    purchaseUom: 'kg',
    purchaseToBase: '1000',
    onHand: '14800',
    avgCostPerBase: '180',
  };

  it('knows a pack from a plain unit', () => {
    expect(packOf(masala)).toEqual({ label: 'packet', factor: 200 });
    expect(packOf(cola)).toEqual({ label: 'carton', factor: 24 });
    expect(packOf(chicken)).toBeNull();
    expect(packOf({ ...chicken, purchaseUom: 'dozen', purchaseToBase: 12 })).toBeNull();
    expect(packOf({ ...cola, purchaseToBase: 1 })).toBeNull();
    expect(packOf({ ...cola, purchaseUom: '' })).toBeNull();
  });
  it('shows packs with the weight or count under them', () => {
    expect(displayStock(masala)).toEqual({ main: '17 packets', sub: '3.4 kg' });
    expect(displayStock(cola)).toEqual({ main: '1.25 cartons', sub: '30 pcs' });
    expect(displayStock({ ...cola, onHand: 24 })).toEqual({ main: '1 carton', sub: '24 pcs' });
    expect(displayStock(chicken)).toEqual({ main: '14.8 kg', sub: null });
  });
  it('types a quantity in packs first, then in kg / g', () => {
    expect(unitsFor(masala).map((u) => u.label)).toEqual(['packet', 'kg', 'g']);
    expect(unitsFor(chicken).map((u) => u.label)).toEqual(['kg', 'g']);
    expect(unitsFor(cola).map((u) => u.label)).toEqual(['carton', 'pcs', 'dozen']);
  });
  it('prices per pack or per kg', () => {
    expect(priceLabel(masala)).toEqual({ paisa: 150, unit: 'packet' });
    expect(priceLabel(cola)).toEqual({ paisa: 2160, unit: 'carton' });
    expect(priceLabel(chicken)).toEqual({ paisa: 180000, unit: 'kg' });
  });
  it('shows the typed price when there is one, in the unit it was typed for', () => {
    expect(priceLabel({ ...masala, pricePaisa: 175 })).toEqual({ paisa: 175, unit: 'packet' });
    expect(priceLabel({ ...chicken, pricePaisa: 200000 })).toEqual({ paisa: 200000, unit: 'kg' });
    expect(priceLabel({ ...chicken, pricePaisa: null })).toEqual({ paisa: 180000, unit: 'kg' });
    expect(
      priceLabel({ ...chicken, purchaseUom: 'litre', baseUom: 'ml', pricePaisa: 4000 }).unit,
    ).toBe('litre');
    expect(
      priceLabel({ ...cola, purchaseUom: 'pcs', purchaseToBase: 1, pricePaisa: 90 }).unit,
    ).toBe('piece');
  });
  it('pluralises a label', () => {
    expect(plural('packet', 2)).toBe('packets');
    expect(plural('packet', 1)).toBe('packet');
    expect(plural('bags', 3)).toBe('bags');
  });
});

describe('counting per single unit, with a bulk pack as a helper', () => {
  const cola = {
    baseUom: 'pcs' as const,
    purchaseUom: 'bottle',
    purchaseToBase: 1,
    bulkLabel: 'carton',
    bulkSize: '24',
    onHand: 72,
    avgCostPerBase: '90',
    pricePaisa: 9000,
  };
  it('knows a single unit and a bulk pack', () => {
    expect(singleUnit(cola)).toBe('bottle');
    expect(singleUnit({ ...cola, purchaseUom: 'piece' })).toBeNull();
    expect(singleUnit({ ...cola, baseUom: 'g' })).toBeNull();
    expect(bulkOf(cola)).toEqual({ label: 'carton', factor: 24 });
    expect(bulkOf({ ...cola, bulkLabel: null })).toBeNull();
    expect(bulkOf({ ...cola, bulkSize: 1 })).toBeNull();
  });
  it('shows bottles with the cartons under them', () => {
    expect(displayStock(cola)).toEqual({ main: '72 bottles', sub: '3 cartons' });
    expect(displayStock({ ...cola, onHand: 1 })).toEqual({ main: '1 bottle', sub: '0.04 cartons' });
    expect(displayStock({ ...cola, bulkLabel: null })).toEqual({ main: '72 bottles', sub: null });
  });
  it('types a quantity in bottles or cartons, and prices per bottle', () => {
    expect(unitsFor(cola).map((u) => [u.label, u.factor])).toEqual([
      ['bottle', 1],
      ['carton', 24],
      ['dozen', 12],
    ]);
    expect(priceLabel(cola)).toEqual({ paisa: 9000, unit: 'bottle' });
  });
});

describe('items for a supplier', () => {
  const items = [
    { id: 'a', categoryId: 'meat' },
    { id: 'b', categoryId: 'spice' },
    { id: 'c', categoryId: null },
  ];
  it('offers the categories it supplies', () => {
    expect(itemsForSupplier(items, ['meat'], false).map((i) => i.id)).toEqual(['a']);
    expect(itemsForSupplier(items, ['meat', 'spice'], false).map((i) => i.id)).toEqual(['a', 'b']);
  });
  it('offers everything when the supplier has no categories, or when asked', () => {
    expect(itemsForSupplier(items, [], false)).toHaveLength(3);
    expect(itemsForSupplier(items, undefined, false)).toHaveLength(3);
    expect(itemsForSupplier(items, ['meat'], true)).toHaveLength(3);
  });
});

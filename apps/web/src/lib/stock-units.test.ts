import { describe, expect, it } from 'vitest';
import {
  costPerUnitPaisa,
  displayQty,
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

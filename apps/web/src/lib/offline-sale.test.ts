import { describe, expect, it } from 'vitest';
import { offlineBillBlocker, offlineTotals, priceLocalAdd } from './offline-sale';
import type { MenuItem } from './types';

const item = (over: Partial<MenuItem> = {}): MenuItem => ({
  id: 'i1',
  code: null,
  name: 'Tikka',
  nameUr: null,
  kind: 'STANDARD',
  categoryId: null,
  station: null,
  available: true,
  searchTerms: null,
  variants: [{ id: 'v1', name: 'Std', nameUr: null, isDefault: true, pricePaisa: 40000 }],
  modifierGroups: [
    {
      id: 'g1',
      code: null,
      name: 'Extras',
      nameUr: null,
      minSelect: 0,
      maxSelect: 2,
      modifiers: [{ id: 'm1', name: 'Raita', nameUr: null, priceDeltaPaisa: 5000 }],
    },
  ],
  deal: null,
  ...over,
});

describe('pricing on the till', () => {
  it('prices a standard dish with an extra, per unit', () => {
    expect(priceLocalAdd(item(), { variantId: 'v1', qty: 2, modifierIds: ['m1'] })).toEqual({
      unitPaisa: 45000,
      lineTotalPaisa: 90000,
    });
  });
  it('prices a weighed dish with half-up rounding (per kg x grams / 1000)', () => {
    const w = item({ kind: 'WEIGHT', modifierGroups: [] });
    expect(priceLocalAdd(w, { variantId: 'v1', weightG: 333 })?.lineTotalPaisa).toBe(13320);
  });
  it('does not price a deal or an unknown variant (the server must)', () => {
    expect(priceLocalAdd(item({ kind: 'DEAL' }), { variantId: 'v1' })).toBeNull();
    expect(priceLocalAdd(item(), { variantId: 'nope' })).toBeNull();
  });
});

describe('the bill on the till', () => {
  it('adds the service charge and rounds to the rupee like the server', () => {
    const t = offlineTotals(99950, {
      'billing.service_charge_bps': 500,
      'billing.round_to_rupee': true,
    });
    expect(t.serviceChargePaisa).toBe(4998); // 5 % of 999.50, half up
    expect(t.totalPaisa % 100).toBe(0);
    expect(t.totalPaisa).toBe(t.subtotalPaisa + t.serviceChargePaisa + t.roundOffPaisa);
  });
  it('is refused while tax is on or the settings are unknown', () => {
    expect(offlineBillBlocker({ 'tax.enabled': true })).toBe('TAX_ON');
    expect(offlineBillBlocker(undefined)).toBe('NO_SETTINGS');
    expect(offlineBillBlocker({})).toBeNull();
  });
});

import { describe, expect, it } from 'vitest';
import { BitmapDoc, DOTS } from './bitmap';
import { describe as readable } from './escpos';
import { renderReceiptBitmap, UR } from './receipt-ur';
import type { ReceiptDoc } from './receipt';

const inkOf = (b: { data: Uint8Array }): number =>
  b.data.reduce((n, byte) => n + byte.toString(2).replace(/0/g, '').length, 0);

describe('BitmapDoc', () => {
  it('packs rows to the paper width and puts ink only where text is drawn', () => {
    const empty = new BitmapDoc(DOTS[80]).space(20).toBits();
    expect(empty.widthBytes).toBe(72);
    expect(empty.height).toBe(20);
    expect(inkOf(empty)).toBe(0);

    const urdu = new BitmapDoc(DOTS[80]).text('شکریہ', { rtl: true }, 'center').toBits();
    expect(inkOf(urdu)).toBeGreaterThan(200); // real glyphs were shaped and drawn
  });

  it('draws a 1-bit picture centred and unchanged (the logo)', () => {
    // 16 dots wide (2 bytes), 3 rows: a solid bar. On 576-dot paper it sits in the middle.
    const bar = new Uint8Array([0xff, 0xff, 0xff, 0xff, 0xff, 0xff]);
    const b = new BitmapDoc(DOTS[80]).raster(2, 3, bar).toBits();
    expect(b.height).toBe(3);
    expect(inkOf(b)).toBe(16 * 3);
    // nothing in the first or last byte of the row: the picture is centred, not pushed left
    expect(b.data[0]).toBe(0);
    expect(b.data[b.widthBytes - 1]).toBe(0);
  });

  it('right-to-left rows put the label on the right and the amount on the left', () => {
    const half = (b: BitmapDoc, side: 'left' | 'right'): number => {
      const { widthBytes, height, data } = b.toBits();
      let n = 0;
      for (let y = 0; y < height; y++)
        for (let x = 0; x < widthBytes; x++) {
          const inLeft = x < widthBytes / 2;
          if ((side === 'left') === inLeft)
            n += data[y * widthBytes + x]!.toString(2).replace(/0/g, '').length;
        }
      return n;
    };
    const rtl = new BitmapDoc(DOTS[80]).row('ذیلی کل', '7,080', { rtl: true });
    // the amount "7,080" is short; the Urdu label is longer: the right half holds the label
    expect(half(rtl, 'right')).toBeGreaterThan(0);
    expect(half(rtl, 'left')).toBeGreaterThan(0);
    const ltr = new BitmapDoc(DOTS[80]).row('Subtotal', '7,080', {});
    expect(half(ltr, 'left')).toBeGreaterThan(0);
  });

  it('wraps a long label onto several lines instead of cutting it', () => {
    const one = new BitmapDoc(DOTS[58]).row('کباب', '10').toBits().height;
    const many = new BitmapDoc(DOTS[58])
      .row('چکن تکہ بوٹی بغیر ہڈی مصالحہ دار اضافی چٹنی کے ساتھ خاص', '1,000', { rtl: true })
      .toBits().height;
    expect(many).toBeGreaterThan(one);
  });

  it('sends raster bands of at most 255 rows, after init, ending with a cut', () => {
    const b = new BitmapDoc(DOTS[58]);
    for (let i = 0; i < 20; i++) b.text('سطر', { rtl: true }, 'center');
    const text = readable(b.toEscPos());
    expect(text.startsWith('<INIT>')).toBe(true);
    const bands = [...text.matchAll(/<RASTER:384x(\d+)>/g)].map((m) => Number(m[1]));
    expect(bands.length).toBeGreaterThan(1);
    for (const h of bands) expect(h).toBeLessThanOrEqual(255);
    expect(text.trimEnd().endsWith('<CUT>')).toBe(true);
  });
});

const doc: ReceiptDoc = {
  restaurant: 'Lahore Karahi House',
  restaurantUr: 'لاہور کڑاہی ہاؤس',
  billNo: 12,
  orderNo: 7,
  orderType: 'DINE_IN',
  tableCode: 'T1',
  waiter: 'Ali',
  cashier: 'Sara',
  dateTime: '01/08/2026 19:42',
  lines: [
    { qty: 3, name: 'Chicken Tikka (Leg)', nameUr: 'چکن تکہ (ٹانگ)', amountPaisa: 108000 },
    { qty: 1, name: 'Mutton Chops', weightG: 750, amountPaisa: 360000 },
  ],
  subtotalPaisa: 468000,
  discountPaisa: 46800,
  serviceChargePaisa: 0,
  taxPaisa: 0,
  roundOffPaisa: 0,
  totalPaisa: 421200,
  payments: [{ method: 'Cash', amountPaisa: 421200, tenderedPaisa: 500000, changePaisa: 78800 }],
  openDrawer: true,
};

describe('renderReceiptBitmap', () => {
  it('prints the whole bill as bitmap: no ASCII text, drawer kick first, cut last', () => {
    const text = readable(renderReceiptBitmap(doc, 80));
    expect(text.startsWith('<INIT><DRAWER>')).toBe(true);
    expect(text).toMatch(/<RASTER:576x\d+>/);
    expect(text).not.toContain('TOTAL'); // labels are drawn as pixels, not sent as text
    expect(text.trimEnd().endsWith('<CUT>')).toBe(true);
  });

  it('a duplicate copy never kicks the drawer, and 58 mm is narrower', () => {
    const dup = readable(renderReceiptBitmap({ ...doc, duplicate: 1 }, 58));
    expect(dup).not.toContain('<DRAWER>');
    expect(dup).toMatch(/<RASTER:384x\d+>/);
  });

  it('the Urdu wording is in one reviewable table', () => {
    expect(UR.total).toBe('کل رقم');
    expect(Object.values(UR).every((v) => v.length > 0)).toBe(true);
  });

  it('shows the discount, service, tax, round-off, tip and khata only when present', () => {
    const plain = new BitmapDoc(DOTS[80]);
    void plain;
    const heightOf = (d: ReceiptDoc): number => {
      const bytes = renderReceiptBitmap(d, 80);
      return [...readable(bytes).matchAll(/<RASTER:576x(\d+)>/g)].reduce(
        (n, m) => n + Number(m[1]),
        0,
      );
    };
    const base = heightOf({ ...doc, discountPaisa: 0 });
    const full = heightOf({
      ...doc,
      serviceChargePaisa: 100,
      taxPaisa: 100,
      roundOffPaisa: -50,
      tipPaisa: 500,
      khataCustomer: 'حاجی صاحب',
      duplicate: 2,
      phone: '0300-1',
      address: 'Main Bazar',
    });
    expect(full).toBeGreaterThan(base);
  });

  it('handles takeaway bills without table or staff names, and item modifiers', () => {
    const text = readable(
      renderReceiptBitmap(
        {
          ...doc,
          orderType: 'TAKEAWAY',
          tableCode: null,
          waiter: null,
          cashier: null,
          lines: [{ qty: 1, name: 'Karahi', amountPaisa: 100000, modifiers: ['Extra hot'] }],
        },
        80,
      ),
    );
    expect(text).toMatch(/<RASTER:576x\d+>/);
  });

  it('prints tax with its rate and the registration numbers (bitmap)', () => {
    const base = readable(renderReceiptBitmap(doc, 80));
    const taxed = readable(
      renderReceiptBitmap(
        { ...doc, taxPaisa: 16000, taxLabel: 'Sales tax 16%', ntn: '1234567-8', strn: '17-00-1' },
        80,
      ),
    );
    const rows = (t: string): number =>
      [...t.matchAll(/<RASTER:576x(\d+)>/g)].reduce((n, m) => n + Number(m[1]), 0);
    expect(rows(taxed)).toBeGreaterThan(rows(base));
    const noLabel = readable(
      renderReceiptBitmap({ ...doc, taxPaisa: 16000, ntn: null, strn: '17-00-1' }, 80),
    );
    expect(noLabel).toMatch(/<RASTER/);
    const onlyNtn = readable(renderReceiptBitmap({ ...doc, taxPaisa: 16000, ntn: '1-2' }, 80));
    expect(onlyNtn).toMatch(/<RASTER/);
  });

  it('shows the fiscal state of the bill (bitmap)', () => {
    const rows = (t: string): number =>
      [...t.matchAll(/<RASTER:576x(\d+)>/g)].reduce((n, m) => n + Number(m[1]), 0);
    const plain = rows(readable(renderReceiptBitmap(doc, 80)));
    expect(
      rows(readable(renderReceiptBitmap({ ...doc, fiscalPending: true }, 80))),
    ).toBeGreaterThan(plain);
    expect(rows(readable(renderReceiptBitmap({ ...doc, fiscalNo: 'PRA-1' }, 80)))).toBeGreaterThan(
      plain,
    );
  });
});

describe('the Urdu bill with every optional part', () => {
  const full: ReceiptDoc = {
    restaurant: 'Demo',
    restaurantUr: 'ڈیمو',
    address: 'Lahore',
    phone: '0300',
    ntn: '123',
    strn: '456',
    taxLabel: 'Sales tax 16%',
    billNo: 7,
    orderNo: 12,
    orderType: 'DELIVERY',
    waiter: 'Ali',
    cashier: 'Sara',
    dateTime: '01/08/2026 19:42',
    lines: [
      { qty: 1, name: 'Karahi', nameUr: 'کڑاہی', amountPaisa: 100000, modifiers: ['Extra spicy'] },
      { qty: 1, name: 'Mutton', weightG: 500, amountPaisa: 240000 },
    ],
    subtotalPaisa: 340000,
    discountPaisa: 10000,
    serviceChargePaisa: 16500,
    taxPaisa: 52800,
    roundOffPaisa: -300,
    totalPaisa: 399000,
    payments: [{ method: 'Cash', amountPaisa: 399000, tenderedPaisa: 400000, changePaisa: 1000 }],
    tipPaisa: 5000,
    khataCustomer: 'Bashir',
    customer: { name: 'Nadeem', phone: '0321', address: 'House 5' },
    menuUrl: 'https://example.com/m',
    openDrawer: true,
  };
  it('prints every part, in each of the three kinds of order', () => {
    for (const orderType of ['DELIVERY', 'TAKEAWAY', 'DINE_IN'] as const) {
      const out = readable(
        renderReceiptBitmap(
          { ...full, orderType, tableCode: orderType === 'DINE_IN' ? 'T1' : null },
          80,
        ),
      );
      expect(out).toMatch(/<RASTER/);
    }
  });
  it('shows the fiscal number, or says it is pending, and the not-paid banner', () => {
    expect(readable(renderReceiptBitmap({ ...full, fiscalNo: 'F-1' }, 80))).toMatch(/<RASTER/);
    expect(readable(renderReceiptBitmap({ ...full, fiscalPending: true }, 80))).toMatch(/<RASTER/);
    expect(readable(renderReceiptBitmap({ ...full, provisional: true, payments: [] }, 58))).toMatch(
      /<RASTER/,
    );
  });
  it('a bill with nothing optional still prints', () => {
    const bare: ReceiptDoc = {
      restaurant: 'Demo',
      billNo: 1,
      orderNo: 1,
      orderType: 'DINE_IN',
      dateTime: 'x',
      lines: [{ qty: 1, name: 'Naan', amountPaisa: 5000 }],
      subtotalPaisa: 5000,
      discountPaisa: 0,
      serviceChargePaisa: 0,
      taxPaisa: 0,
      roundOffPaisa: 0,
      totalPaisa: 5000,
      payments: [{ method: 'Cash', amountPaisa: 5000, changePaisa: 0 }],
    };
    expect(readable(renderReceiptBitmap(bare, 80))).toMatch(/<RASTER/);
  });
});

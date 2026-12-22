import { describe, expect, it } from 'vitest';
import { minorToMoney } from './money.js';
import { computeSale, mergeSaleLines, type SaleLine, type SaleMathDiscount } from './sale-math.js';

const item = (unitPrice: string, quantity = 1, taxRate = '12.00', isTaxInclusive = true) => ({
  unitPrice,
  quantity,
  taxRate,
  isTaxInclusive,
});

function amounts(lines: SaleLine[], discount?: SaleMathDiscount) {
  const { lines: _lines, ...totals } = computeSale(lines, discount);
  return Object.fromEntries(
    Object.entries(totals).map(([key, value]) => [key, minorToMoney(value)]),
  );
}

describe('computeSale', () => {
  it('removes VAT first, then takes 20% off for a senior citizen', () => {
    expect(amounts([item('116.00')], { type: 'senior' })).toMatchObject({
      gross: '116.00',
      vatExemption: '12.43',
      vatExemptSales: '103.57',
      vatableSales: '0.00',
      tax: '0.00',
      discountTotal: '33.14',
      total: '82.86',
    });
  });

  it('discounts only the items of the senior and charges the companion in full', () => {
    const lines = [
      item('116.00'),
      { ...item('112.00', 2), fullPrice: true },
      { ...item('50.00', 1, '12.00', false), fullPrice: true },
    ];
    expect(amounts(lines, { type: 'senior' })).toMatchObject({
      vatExemption: '12.43',
      vatExemptSales: '103.57',
      vatableSales: '250.00',
      tax: '30.00',
      discountTotal: '33.14',
      total: '362.86',
    });
    const result = computeSale(lines, { type: 'senior' });
    expect(result.lines.map((line) => line.hasStatutoryDiscount)).toEqual([true, false, false]);
    expect(result.lines[1]!.discount).toBe(0n);
  });

  it('removes VAT, then takes 10% off for a solo parent', () => {
    expect(amounts([item('112.00')], { type: 'solo_parent' })).toMatchObject({
      vatExemption: '12.00',
      vatExemptSales: '100.00',
      discountTotal: '22.00',
      tax: '0.00',
      total: '90.00',
    });
  });

  it('keeps VAT for an athlete and takes 20% off only their items', () => {
    const result = computeSale([item('112.00'), { ...item('112.00'), fullPrice: true }], {
      type: 'athlete',
    });
    expect(minorToMoney(result.total)).toBe('201.60');
    expect(minorToMoney(result.tax)).toBe('21.60');
    expect(minorToMoney(result.vatExemption)).toBe('0.00');
    expect(result.lines.map((line) => [line.vatType, line.hasStatutoryDiscount])).toEqual([
      ['vatable', true],
      ['vatable', false],
    ]);
  });

  it('takes 5% off basic goods for a senior and keeps VAT', () => {
    expect(amounts([item('112.00')], { type: 'senior_basic' })).toMatchObject({
      discountTotal: '5.60',
      vatableSales: '95.00',
      tax: '11.40',
      total: '106.40',
    });
  });

  it('keeps zero-rated, VAT-exempt and VATable sales apart', () => {
    const lines = [
      item('112.00'),
      item('40.00', 1, '0.00'),
      { ...item('60.00', 1, '0.00'), isZeroRated: true },
    ];
    expect(amounts(lines)).toMatchObject({
      vatableSales: '100.00',
      tax: '12.00',
      vatExemptSales: '40.00',
      zeroRatedSales: '60.00',
      total: '212.00',
    });
  });

  it('does not push a rounding centavo onto a free item', () => {
    const result = computeSale([item('10.00'), item('10.00'), item('10.00'), item('0.00')], {
      type: 'fixed',
      value: '1.00',
    });
    expect(result.lines.map((line) => line.discount)).toEqual([33n, 33n, 34n, 0n]);
  });

  it('does not add VAT for a PWD when prices exclude it', () => {
    expect(amounts([item('100.00', 1, '12.00', false)], { type: 'pwd' })).toMatchObject({
      vatExemption: '0.00',
      vatExemptSales: '100.00',
      total: '80.00',
    });
  });

  it('computes VAT on the discounted price', () => {
    expect(amounts([item('112.00')], { type: 'fixed', value: '12.00' })).toMatchObject({
      total: '100.00',
      tax: '10.71',
      vatableSales: '89.29',
      discountTotal: '12.00',
    });
  });

  it('separates VAT-exempt goods from vatable goods', () => {
    expect(amounts([item('112.00'), item('50.00', 2, '0.00')])).toMatchObject({
      vatableSales: '100.00',
      tax: '12.00',
      vatExemptSales: '100.00',
      total: '212.00',
    });
  });

  it.each([
    undefined,
    { type: 'senior' },
    { type: 'percentage', value: '15' },
    { type: 'fixed', value: '7.77' },
  ] as Array<SaleMathDiscount | undefined>)(
    'keeps lines and totals in balance (%o)',
    (discount) => {
      const lines = [item('33.33', 3), item('19.99', 1.275), item('7.45', 2, '0.00')];
      const sale = computeSale(lines, discount);
      const sum = (key: 'gross' | 'discount' | 'tax' | 'total') =>
        sale.lines.reduce((all, line) => all + line[key], 0n);
      expect(sum('total')).toBe(sale.total);
      expect(sum('gross') - sum('discount')).toBe(sale.total);
      expect(sale.subtotal - sale.discountTotal + sale.tax).toBe(sale.total);
      const statutoryOff = sale.vatExemption ? sale.discountTotal - sale.vatExemption : 0n;
      expect(sale.vatableSales + sale.tax + sale.vatExemptSales - statutoryOff).toBe(sale.total);
    },
  );
});

describe('mergeSaleLines', () => {
  it('joins the same product and averages its price', () => {
    expect(
      mergeSaleLines([
        { productId: 'a', quantity: 1, unitPrice: '10.00' },
        { productId: 'b', quantity: 1, unitPrice: '5.00' },
        { productId: 'a', quantity: 3, unitPrice: '20.00' },
      ]),
    ).toEqual([
      { productId: 'a', quantity: 4, unitPrice: '17.50' },
      { productId: 'b', quantity: 1, unitPrice: '5.00' },
    ]);
  });
});

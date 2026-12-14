import { describe, expect, it } from 'vitest';
import type { CartItem } from '../store/cart';
import { billSuggestions, cartVat, receiptText, shortPrice, stockBadge } from './sell-display';

const line = (price: string, quantity: number, isTaxInclusive: boolean, taxRate = '12.00') =>
  ({
    quantity,
    product: { id: price, name: 'Item', sku: price, sellingPrice: price, taxRate, isTaxInclusive },
  }) as CartItem;

describe('sell display', () => {
  it('drops only empty centavos', () => {
    expect(shortPrice('27.00')).toBe('₱27');
    expect(shortPrice('27.50')).toBe('₱27.50');
  });

  it('describes stock as good, low or out', () => {
    expect(stockBadge(45)).toEqual({ tone: 'good', label: '45' });
    expect(stockBadge(45, true)?.label).toBe('45 in stock');
    expect(stockBadge(6)).toEqual({ tone: 'low', label: '6 left' });
    expect(stockBadge(0)).toEqual({ tone: 'out', label: 'Out' });
    expect(stockBadge(null)).toBeNull();
  });

  it('finds the VAT inside inclusive prices and the VAT added to exclusive ones', () => {
    const cart = [line('27.00', 2, true), line('15.00', 1, true), line('32.00', 1, true)];
    expect(cartVat(cart)).toEqual({ amount: '10.83', label: 'incl. VAT 12%', included: true });
    expect(cartVat([line('100.00', 1, false)])).toEqual({
      amount: '12.00',
      label: 'VAT 12%',
      included: false,
    });
    expect(cartVat([line('100.00', 1, true, '0.00')])).toBeNull();
  });

  it('suggests the bills a customer would hand over', () => {
    expect(billSuggestions('101.00')).toEqual([150, 200, 500, 1000]);
    expect(billSuggestions('45.00')).toEqual([50, 100, 200, 500]);
    expect(billSuggestions('85.00')).toEqual([100, 200, 500, 1000]);
    expect(billSuggestions('980.00')).toEqual([1000, 1500, 2000, 2500]);
    expect(billSuggestions('0.00')).toEqual([]);
  });

  it('writes a readable text receipt', () => {
    expect(
      receiptText({
        businessName: 'Shop',
        branchLine: 'Bacolod',
        number: 'A-1',
        date: 'Dec 13',
        items: [{ label: '2 × Soap', amount: '54.00' }],
        totals: [],
        total: '₱54.00',
        payments: [{ label: 'Cash', amount: '100.00' }],
      }),
    ).toBe('Shop\nBacolod\nReceipt A-1\nDec 13\n\n2 × Soap: 54.00\n\nTOTAL: ₱54.00\nCash: 100.00');
  });
});

import { describe, expect, it, vi } from 'vitest';
import type { CartItem } from '@/store/cart';
import { buildInvoice, buildReturnSlip, invoiceText, type ReturnSlip } from './invoice';
import {
  getDeviceId,
  getInvoiceRegister,
  offlineSaleReceipt,
  rememberInvoice,
  takeOfflineNumber,
} from './offline-invoice';
import { cartAmounts, cartLines, splitCovered } from './sale-total';

vi.mock('./api', () => ({ api: vi.fn() }));
vi.mock('./storage', () => {
  const saved = new Map<string, string>();
  return {
    appStorage: {
      getItem: async (key: string) => saved.get(key) ?? null,
      setItem: async (key: string, value: string) => void saved.set(key, value),
      removeItem: async (key: string) => void saved.delete(key),
    },
  };
});

const details = {
  registeredName: 'Ximo Trading',
  businessName: 'Ximo Store',
  vatRegistered: true,
  tin: '123-456-789-00000',
  address: 'Lacson St',
  min: 'MIN-1',
  serialNumber: null,
  ptuNumber: 'PTU-1',
  ptuIssuedOn: null,
  supplier: null,
  buyer: null,
};

const row = (id: string, name: string, sellingPrice: string, quantity: number, extra = {}) =>
  ({
    product: { id, name, sku: id, sellingPrice, taxRate: '12.00', isTaxInclusive: true, ...extra },
    quantity,
  }) as CartItem;

describe('offline invoice numbers', () => {
  it('continues after the last number and never goes back', async () => {
    expect(await takeOfflineNumber('r1')).toBeNull();
    await rememberInvoice('r1', 'BCD-01-00000012', details);
    expect((await takeOfflineNumber('r1'))?.receiptNumber).toBe('BCD-01-00000013');
    expect((await takeOfflineNumber('r1'))?.receiptNumber).toBe('BCD-01-00000014');
    await rememberInvoice('r1', 'BCD-01-00000012', details);
    expect((await getInvoiceRegister('r1'))?.lastNumber).toBe(14);
  });

  it('keeps no numbers for a register without BIR details', async () => {
    await rememberInvoice('r2', 'BCD-02-00000001', details);
    await rememberInvoice('r2', 'BCD-02-00000002', { ...details, ptuNumber: null });
    expect(await takeOfflineNumber('r2')).toBeNull();
  });

  it('keeps one name per device', async () => {
    expect(await getDeviceId()).toBe(await getDeviceId());
  });
});

describe('senior discount on part of the cart', () => {
  it('prints the covered and full-price items apart on an offline invoice', () => {
    const cart = [
      row('a', 'Meal', '112.00', 3),
      row('b', 'Rice', '50.00', 1, { taxRate: '0.00', isZeroRated: true }),
    ];
    const items = splitCovered(cart, { 0: 1, 1: 0 });
    const amounts = cartAmounts(items, { type: 'senior' });
    const invoice = buildInvoice(
      offlineSaleReceipt({
        amounts,
        lines: cartLines(items),
        payments: [{ method: 'cash', amount: '354.00', tendered: '354.00' }],
        holder: { type: 'senior', name: 'Lola', idNumber: 'OSCA-1' },
        details,
        branchName: 'Bacolod',
        cashierName: 'Ana',
        completedAt: '2026-12-15T02:00:00.000Z',
      }),
      { number: 'BCD-01-00000013', total: '354.00', change: '0.00' },
    );
    expect(amounts.total).toBe(35400n);
    expect(invoice.title).toBe('INVOICE');
    expect(invoice.items.map((item) => item.label)).toEqual([
      '1 × Meal (Senior)',
      '2 × Meal @ 112.00',
      '1 × Rice',
    ]);
    expect(invoice.vat.map((item) => item.amount)).toEqual(['200.00', '24.00', '100.00', '50.00']);
  });
});

describe('return slip', () => {
  it('shows the refund, the reversed VAT and the original sale', () => {
    const slip: ReturnSlip = {
      id: '1',
      returnNumber: 'RET-BCD-01-00000001',
      createdAt: '2026-12-15T02:00:00.000Z',
      reason: 'Damaged',
      refundMethod: 'cash',
      refundTotal: '112.00',
      vatableSales: '100.00',
      vatAmount: '12.00',
      vatExemptSales: '0.00',
      zeroRatedSales: '0.00',
      invoiceDetails: details,
      branchName: 'Bacolod',
      branchAddress: null,
      staffName: 'Ana',
      invoiceNumber: 'BCD-01-00000012',
      soldAt: '2026-12-14T02:00:00.000Z',
      discountKind: null,
      discountHolderName: null,
      discountHolderId: null,
      buyerName: null,
      buyerAddress: null,
      buyerTin: null,
      items: [{ id: '1', productName: 'Meal', quantity: 1, amount: '112.00' }],
    };
    const message = invoiceText(buildReturnSlip(slip));
    expect(message).toContain('Return slip RET-BCD-01-00000001');
    expect(message).toContain('REFUND: ₱112.00');
    expect(message).toContain('VAT amount: -12.00');
    expect(message).toContain('For sale no.: BCD-01-00000012');
  });
});

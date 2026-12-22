import { describe, expect, it } from 'vitest';
import { buildInvoice, invoiceText, type InvoiceSale } from './invoice';
import { buildEscPosReceipt } from '../hardware/escpos-receipt';
import { buildReceiptHtml } from '../hardware/web-receipt-printer';

const sale: InvoiceSale = {
  subtotal: '116.00',
  discountTotal: '33.14',
  taxTotal: '0.00',
  branchName: 'Bacolod',
  cashierName: 'Ana',
  completedAt: '2026-12-15T02:00:00.000Z',
  items: [{ id: '1', productName: 'Vitamins', quantity: 2, unitPrice: '58.00' }],
  payments: [{ method: 'cash', kind: 'payment', amount: '82.86', tendered: '100.00' }],
  vatableSales: '0.00',
  vatExemptSales: '103.57',
  zeroRatedSales: '0.00',
  vatExemption: '12.43',
  discountKind: 'senior',
  discountHolderName: 'Lola Remedios',
  discountHolderId: 'OSCA-1234',
  invoiceDetails: {
    registeredName: 'Ximo Trading',
    businessName: 'Ximo Store',
    vatRegistered: true,
    tin: '123-456-789-00000',
    address: 'Lacson St',
    min: 'MIN-1',
    serialNumber: 'SN-1',
    ptuNumber: 'PTU-1',
    ptuIssuedOn: '2026-12-01',
    supplier: null,
    buyer: null,
  },
};
const extra = { number: 'BCD-01-00000001', total: '82.86', change: '17.14' };

describe('invoice', () => {
  it('shows the senior computation, ID and signature line', () => {
    const invoice = buildInvoice(sale, extra);
    expect(invoice.title).toBe('INVOICE');
    expect(invoice.heading).toContain('VAT REG TIN 123-456-789-00000');
    expect(invoice.totals).toEqual([
      { label: 'Less VAT', amount: '-12.43' },
      { label: 'Less 20% senior discount', amount: '-20.71' },
    ]);
    expect(invoice.vat).toContainEqual({ label: 'VAT-exempt sales', amount: '103.57' });
    expect(invoice.people).toContainEqual({ label: 'OSCA ID no.', amount: 'OSCA-1234' });
    expect(invoice.people.at(-1)).toEqual({ label: 'Signature', amount: '' });
    expect(invoiceText(invoice)).toContain('TOTAL: ₱82.86');
  });

  it('is a plain receipt until the register has its BIR numbers', () => {
    const invoice = buildInvoice(
      { ...sale, invoiceDetails: { ...sale.invoiceDetails!, ptuNumber: null } },
      extra,
    );
    expect(invoice.title).toBe('RECEIPT');
    expect(invoice.footer).toContain('THIS DOCUMENT IS NOT VALID FOR CLAIM OF INPUT TAX');
  });

  it('prints the same details on both printer types', () => {
    const job = {
      saleId: '1',
      receiptNumber: extra.number,
      total: extra.total,
      changeDue: extra.change,
      invoice: buildInvoice(sale, extra),
    };
    const paper = String.fromCharCode(...buildEscPosReceipt(job));
    const html = buildReceiptHtml(job);
    for (const output of [paper, html]) {
      for (const expected of [
        'INVOICE',
        'MIN MIN-1',
        'OSCA-1234',
        '103.57',
        'Signature',
        '17.14',
      ]) {
        expect(output).toContain(expected);
      }
    }
    expect(paper).not.toContain('?');
    const text = paper.replace(/\x1b[@Ea][\x00\x01]?/g, '');
    expect(Math.max(...text.split('\n').map((line) => line.length))).toBeLessThanOrEqual(32);
  });
});

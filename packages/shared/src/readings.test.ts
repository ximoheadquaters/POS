import { describe, expect, it } from 'vitest';
import { invoiceText, stampReprint } from './invoice-document.js';
import {
  activityCsv,
  buildReading,
  journalText,
  reversalsCsv,
  salesBookCsv,
  salesSummaryCsv,
  type BookSale,
  type Reading,
  type ReportHeader,
} from './readings.js';

const reading: Reading = {
  id: 'r1',
  kind: 'z',
  readingNumber: 7,
  businessDate: '2026-12-15',
  periodStart: '2026-12-14T16:00:00.000Z',
  periodEnd: '2026-12-15T13:00:00.000Z',
  beginningGrandTotal: '10000.00',
  endingGrandTotal: '10560.00',
  resetCount: 0,
  createdAt: '2026-12-15T13:00:00.000Z',
  data: {
    registerName: 'Counter 1',
    registerCode: 'BCD-01',
    branchName: 'Bacolod',
    printedBy: 'Ana',
    cashierName: null,
    invoiceDetails: {
      registeredName: 'Ximo Trading',
      businessName: 'Ximo Store',
      vatRegistered: true,
      tin: '123-456-789-00000',
      address: 'Lacson St',
      min: 'MIN-1',
      serialNumber: 'SN-1',
      ptuNumber: 'PTU-1',
      ptuIssuedOn: null,
      supplier: null,
      buyer: null,
    },
    invoices: { first: 'BCD-01-00000010', last: 'BCD-01-00000014', count: 5 },
    voidSlips: { first: null, last: null, count: 0 },
    returnSlips: { first: 'RET-BCD-01-00000001', last: 'RET-BCD-01-00000001', count: 1 },
    grossSales: '560.00',
    discounts: [
      { kind: 'senior', count: 1, vatExemption: '12.00', discount: '20.00' },
      { kind: 'senior_basic', count: 1, vatExemption: '0.00', discount: '5.60' },
      { kind: 'other', count: 1, vatExemption: '0.00', discount: '10.00' },
    ],
    totalDiscounts: '47.60',
    returns: { count: 1, amount: '112.00', vat: '12.00' },
    voids: { count: 0, amount: '0.00', vat: '0.00' },
    netSales: '400.40',
    vatableSales: '400.00',
    vatAmount: '48.00',
    vatExemptSales: '100.00',
    zeroRatedSales: '0.00',
    vatOnReturns: '12.00',
    vatPayable: '36.00',
    payments: { cash: '412.40', card: '0.00', ewallet: '100.00' },
    refunds: { cash: '112.00', card: '0.00', ewallet: '0.00' },
    cash: {
      startingCash: '500.00',
      cashIn: '0.00',
      cashOut: '50.00',
      expected: '750.40',
      counted: '750.00',
      shortOrOver: '-0.40',
    },
  },
};

const header: ReportHeader = {
  details: reading.data.invoiceDetails,
  software: 'Ximo POS 0.1.0',
  terminal: 'Counter 1 (BCD-01)',
  generatedAt: 'Dec 15, 2026, 9:00 PM',
  user: 'Ana',
  period: '2026-12-01 to 2026-12-31',
};

/** The rows under the report title. */
function rows(csv: string, title: string): string[][] {
  const lines = csv.split('\r\n').map((line) => line.slice(1, -1).split('","'));
  return lines.slice(lines.findIndex((line) => line[0] === title) + 1);
}

const sale: BookSale = {
  id: 's1',
  date: '2026-12-15',
  invoiceNumber: 'BCD-01-00000010',
  kind: 'senior',
  name: 'Lola Rosa',
  idNumber: 'OSCA-1',
  tin: null,
  childName: null,
  childBirthDate: null,
  grossSales: '112.00',
  vat: '12.00',
  vatExemptSales: '100.00',
  discount: '20.00',
  netSales: '80.00',
  remarks: '',
};

describe('Z reading', () => {
  it('prints the counters, accumulated sales, adjustments, VAT and cash for the BIR', () => {
    const text = invoiceText(buildReading(reading));
    for (const line of [
      'Beginning invoice no.: BCD-01-00000010',
      'Beginning void no.: -',
      'Ending return no.: RET-BCD-01-00000001',
      'Reset counter: 0',
      'Z counter: 7',
      'Present accumulated sales: 10,560.00',
      'Previous accumulated sales: 10,000.00',
      'Sales for the day: 560.00',
      'Less discounts: -35.60',
      'Less returns (1): -112.00',
      'Less VAT adjustment: -12.00',
      'NET SALES: ₱400.40',
      'Total payments received: 512.40',
      'NAAC discount (0): 0.00',
      'VAT adjustment, Senior: 12.00',
      'VAT payable: 36.00',
      'Opening fund: 500.00',
      'Less withdrawal: -50.00',
      'Cash in drawer: 750.00',
      'Short/over: 0.40 short',
    ]) {
      expect(text).toContain(line);
    }
  });

  it('adds up: gross less every deduction is the net sales', () => {
    const lines = buildReading(reading).totals.map((row) => Number(row.amount.replace(/,/g, '')));
    expect(lines.reduce((total, value) => total + value, 0).toFixed(2)).toBe('400.40');
  });

  it('still prints a reading saved before voids had their own lines', () => {
    const { voidSlips: _old, ...data } = reading.data;
    expect(invoiceText(buildReading({ ...reading, data }))).toContain('Beginning void no.: -');
  });

  it('puts the time of printing on a reprint once', () => {
    const copy = stampReprint(
      buildReading(reading, { reprint: true }),
      new Date('2026-12-20T02:30:00.000Z'),
    );
    const marks = copy.footer.filter((line) => line.startsWith('REPRINT'));
    expect(marks).toHaveLength(1);
    expect(marks[0]).toMatch(/^REPRINT Dec (19|20), 2026/);
  });
});

describe('BIR reports', () => {
  it('makes one sales summary row per Z reading', () => {
    const csv = salesSummaryCsv([reading, { ...reading, kind: 'x', id: 'x1' }], header);
    expect(csv).toContain('"VAT REG TIN 123-456-789-00000"');
    const [groups, , names, row, extra] = rows(csv, 'BIR SALES SUMMARY REPORT');
    expect(extra).toBeUndefined();
    expect(row).toHaveLength(groups!.length);
    const value = (name: string) => row![groups!.indexOf(name)];
    expect(value('Gross Sales for the Day')).toBe('560.00');
    expect(row![names!.indexOf('SC')]).toBe('25.60');
    // Discounts 35.60 and returns 112.00. The VAT taken off is an adjustment, not a deduction.
    expect(row![18]).toBe('147.60');
    expect(row![24]).toBe('24.00');
    expect(value('Net Sales')).toBe('364.40');
    expect(value('Z-Counter')).toBe('7');
  });

  it('puts 20% and 5% senior discounts in their own columns, with totals', () => {
    const csv = salesBookCsv(
      'senior',
      [
        sale,
        {
          ...sale,
          id: 's2',
          kind: 'senior_basic',
          vatExemptSales: '0.00',
          discount: '5.60',
          netSales: '106.40',
        },
        { ...sale, id: 's3', kind: 'pwd' },
      ],
      header,
    );
    const [, first, second, total, extra] = rows(csv, 'Senior Citizen Sales Book/Report');
    expect(first!.slice(5, 11)).toEqual(['112.00', '12.00', '100.00', '0.00', '20.00', '80.00']);
    expect(second!.slice(8, 11)).toEqual(['5.60', '0.00', '106.40']);
    expect(total!.slice(5, 11)).toEqual(['224.00', '24.00', '100.00', '5.60', '20.00', '186.40']);
    expect(extra).toBeUndefined();
  });

  it("lists the solo parent's child with the age on the day of the sale", () => {
    const soloSale: BookSale = {
      ...sale,
      kind: 'solo_parent',
      childName: 'Ben',
      childBirthDate: '2020-12-16',
    };
    const [, row] = rows(
      salesBookCsv('solo_parent', [soloSale], header),
      'Solo Parent Sales Book/Report',
    );
    expect(row!.slice(3, 6)).toEqual(['Ben', '2020-12-16', '5']);
  });

  it('separates voids from returns and never lets a typed text run as a formula', () => {
    const item = {
      id: 'v1',
      isVoid: true,
      date: '2026-12-15',
      number: 'VOID-1',
      invoiceNumber: 'BCD-01-00000011',
      invoiceDate: '2026-12-15',
      reason: '=HYPERLINK("x")',
      amount: '50.00',
      vat: null,
      staffName: 'Ana',
    };
    const reversals = [item, { ...item, id: 'r1', isVoid: false, number: 'RET-1' }];
    const voids = reversalsCsv('void', reversals, header);
    expect(voids).toContain('VOID-1');
    expect(voids).not.toContain('RET-1');
    expect(voids).toContain(`"'=HYPERLINK(""x"")"`);
    expect(reversalsCsv('return', reversals, header)).toContain('RET-1');
  });

  it('lists who did what, when, and the values', () => {
    const csv = activityCsv(
      [
        {
          at: '2026-12-15 21:00:00',
          user: 'Ana',
          action: 'product.updated',
          record: 'product',
          recordId: 'p1',
          before: { price: '10' },
          after: { price: '12' },
        },
      ],
      header,
    );
    expect(csv).toContain('"Ana","product updated","product","p1","{""price"":""10""}"');
  });

  it('writes the journal in the time zone of the shop', () => {
    const { text, count } = journalText({ sales: [], returns: [], readings: [reading] }, 'TITLE', {
      timeZone: 'Asia/Manila',
    });
    expect(count).toBe(1);
    expect(text).toContain('Dec 15, 2026, 9:00 PM');
    expect(text.endsWith('END OF JOURNAL')).toBe(true);
  });
});

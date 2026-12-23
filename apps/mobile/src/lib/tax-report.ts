import { STATUTORY_DISCOUNTS, type StatutoryDiscountKind } from '@ximo/shared';

export interface TaxReport {
  summary: {
    invoices: number;
    vatableSales: string;
    vat: string;
    vatExemptSales: string;
    zeroRatedSales: string;
    statutoryDiscount: string;
    totalSales: string;
    withoutBreakdown: number;
  };
  registers: Array<{
    name: string;
    invoices: number;
    firstInvoice: string;
    lastInvoice: string;
  }>;
  discounts: Array<{
    id: string;
    invoiceNumber: string;
    completedAt: string;
    kind: StatutoryDiscountKind;
    name: string;
    idNumber: string;
    tin: string | null;
    status: string;
    grossSales: string;
    vatExemption: string;
    vatExemptSales: string;
    discount: string;
    total: string;
  }>;
  reversals: Array<{
    id: string;
    returnNumber: string;
    invoiceNumber: string;
    createdAt: string;
    soldAt: string;
    reason: string;
    amount: string;
    vat: string | null;
    staffName: string;
  }>;
}

export type TaxPeriod = 'today' | 'month' | 'last-month' | 'quarter' | 'last-quarter';

export const TAX_PERIODS: Array<{ id: TaxPeriod; label: string }> = [
  { id: 'today', label: 'Today' },
  { id: 'month', label: 'This month' },
  { id: 'last-month', label: 'Last month' },
  { id: 'quarter', label: 'This quarter' },
  { id: 'last-quarter', label: 'Last quarter' },
];

function dateInput(date: Date): string {
  const part = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${part(date.getMonth() + 1)}-${part(date.getDate())}`;
}

export function taxPeriodRange(period: TaxPeriod, now = new Date()): { from: string; to: string } {
  const year = now.getFullYear();
  if (period === 'today') return { from: dateInput(now), to: dateInput(now) };
  const months = period.endsWith('quarter') ? 3 : 1;
  const start =
    Math.floor(now.getMonth() / months) * months - (period.startsWith('last') ? months : 0);
  return {
    from: dateInput(new Date(year, start, 1)),
    to: dateInput(new Date(year, start + months, 0)),
  };
}

/** Quotes text and stops a spreadsheet from running a name such as "=1+1" as a formula. */
function cell(value: string | number | null | undefined): string {
  const text = String(value ?? '');
  const safe = /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
  return `"${safe.replaceAll('"', '""')}"`;
}

export function taxReportCsv(
  report: TaxReport,
  info: { business: string; branch: string; from: string; to: string },
  formatDate: (value: string) => string,
): string {
  const { summary } = report;
  const rows: Array<Array<string | number | null>> = [
    [info.business, info.branch, `${info.from} to ${info.to}`],
    [],
    ['VAT summary'],
    ['Sales count', summary.invoices],
    ['VATable sales', summary.vatableSales],
    ['VAT amount', summary.vat],
    ['VAT-exempt sales', summary.vatExemptSales],
    ['Zero-rated sales', summary.zeroRatedSales],
    ['Less 20% senior and PWD, 10% solo parent discounts', summary.statutoryDiscount],
    ['Total paid, before returns', summary.totalSales],
    [],
    ['Register', 'Sales', 'First number', 'Last number'],
    ...report.registers.map((row) => [row.name, row.invoices, row.firstInvoice, row.lastInvoice]),
    [],
    ['Sales with ID discounts'],
    [
      'Date',
      'Number',
      'Type',
      'Name',
      'ID number',
      'TIN',
      'Price with VAT',
      'VAT removed',
      'VAT-exempt sale',
      'Discount',
      'Paid',
      'Status',
    ],
    ...report.discounts.map((row) => [
      formatDate(row.completedAt),
      row.invoiceNumber,
      STATUTORY_DISCOUNTS[row.kind].label,
      row.name,
      row.idNumber,
      row.tin,
      row.grossSales,
      row.vatExemption,
      row.vatExemptSales,
      row.discount,
      row.total,
      row.status.replaceAll('_', ' '),
    ]),
    [],
    ['Returned and undone sales'],
    [
      'Date',
      'Return number',
      'Sale number',
      'Sale date',
      'Reason',
      'Amount',
      'VAT in amount',
      'Staff',
    ],
    ...report.reversals.map((row) => [
      formatDate(row.createdAt),
      row.returnNumber,
      row.invoiceNumber,
      formatDate(row.soldAt),
      row.reason,
      row.amount,
      row.vat,
      row.staffName,
    ]),
  ];
  return rows.map((row) => row.map(cell).join(',')).join('\r\n');
}

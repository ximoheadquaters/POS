import { formatDate, displayMoney, paymentLabel } from './format.js';
import {
  buildInvoice,
  buildReturnSlip,
  invoiceText,
  machineFooter,
  sellerHeading,
  type InvoiceContent,
  type InvoiceDetails,
  type InvoiceRow,
  type InvoiceSale,
  type ReturnSlip,
} from './invoice-document.js';
import {
  isStatutoryDiscount,
  STATUTORY_DISCOUNT_KINDS,
  STATUTORY_DISCOUNTS,
  type StatutoryDiscountKind,
} from './statutory-discounts.js';

export type PaymentTotals = Record<'cash' | 'card' | 'ewallet', string>;

export interface DocumentRange {
  first: string | null;
  last: string | null;
  count: number;
}

/** Every amount on a printed X or Z reading. Kept with the reading, so a reprint always matches. */
export interface ReadingData {
  registerName: string;
  registerCode: string;
  branchName: string;
  /** Who printed it. */
  printedBy: string;
  cashierName: string | null;
  invoiceDetails: InvoiceDetails;
  invoices: DocumentRange;
  returnSlips: DocumentRange;
  /** Missing on readings saved before voids had their own lines. */
  voidSlips?: DocumentRange;
  grossSales: string;
  /** Per ID discount (senior, PWD and others), and other discounts given by the shop. */
  discounts: Array<{ kind: string; count: number; vatExemption: string; discount: string }>;
  /** Discounts and the VAT taken off for ID holders. */
  totalDiscounts: string;
  returns: { count: number; amount: string; vat: string };
  voids: { count: number; amount: string; vat: string };
  netSales: string;
  vatableSales: string;
  vatAmount: string;
  vatExemptSales: string;
  zeroRatedSales: string;
  /** VAT that was charged and later given back. */
  vatOnReturns: string;
  vatPayable: string;
  payments: PaymentTotals;
  refunds: PaymentTotals;
  cash: {
    startingCash: string;
    cashIn: string;
    cashOut: string;
    expected: string;
    counted: string | null;
    shortOrOver: string | null;
  } | null;
}

export interface Reading {
  id: string;
  kind: 'x' | 'z';
  readingNumber: number;
  businessDate: string;
  periodStart: string;
  periodEnd: string;
  beginningGrandTotal: string;
  endingGrandTotal: string;
  resetCount: number;
  data: ReadingData;
  createdAt: string;
  registerId?: string;
}

const amount = (value: string | number) => displayMoney(value).replace('₱', '');
const less = (value: string | number) => (Number(value) > 0 ? `-${amount(value)}` : amount(0));
const row = (label: string, value: string): InvoiceRow => ({ label, amount: value });
const sum = (...values: Array<string | number | undefined>) =>
  values.reduce<number>((total, value) => total + Number(value ?? 0), 0).toFixed(2);
const discountName = (kind: string) =>
  isStatutoryDiscount(kind) ? STATUTORY_DISCOUNTS[kind].mark : 'Other';

export function readingNumber(reading: Pick<Reading, 'kind' | 'readingNumber'>): string {
  return `${reading.kind.toUpperCase()}-${String(reading.readingNumber).padStart(6, '0')}`;
}

/** Discounts without the VAT taken off for ID holders, which the BIR lists apart. */
const discountsOnly = (data: ReadingData) => sum(...data.discounts.map((item) => item.discount));
const vatExemptions = (data: ReadingData) =>
  sum(...data.discounts.map((item) => item.vatExemption));

/**
 * The printed X or Z reading, with the details of the BIR samples (RMO 24-2023, annexes D-1 and
 * D-2). It has the same shape as a receipt, so every printer can print it.
 */
export function buildReading(
  reading: Reading,
  extra: { reprint?: boolean; timeZone?: string } = {},
): InvoiceContent {
  const { data } = reading;
  const isZ = reading.kind === 'z';
  const details = data.invoiceDetails;
  const businessName = details?.businessName ?? data.branchName;
  const when = (value: string) => formatDate(value, extra.timeZone);
  const range = (name: string, values?: DocumentRange) => [
    row(`Beginning ${name} no.`, values?.first ?? '-'),
    row(`Ending ${name} no.`, values?.last ?? '-'),
  ];
  const methods = Object.keys(data.payments) as Array<keyof PaymentTotals>;
  const find = (kind: string) => data.discounts.find((item) => item.kind === kind);
  // The Z reading lists every kind of discount, also those that were not given that day.
  const kinds = isZ
    ? [...STATUTORY_DISCOUNT_KINDS, 'other']
    : data.discounts.map((item) => item.kind);
  return {
    businessName,
    heading: sellerHeading(details, businessName, data.branchName),
    title: isZ ? 'Z READING' : 'X READING',
    number: readingNumber(reading),
    date: when(reading.createdAt),
    cashier: data.printedBy,
    items: [
      row('Business date', reading.businessDate),
      row('Register', `${data.registerName} (${data.registerCode})`),
      ...(data.cashierName ? [row('Cashier on shift', data.cashierName)] : []),
      row('Start', when(reading.periodStart)),
      row('End', when(reading.periodEnd)),
      ...range('invoice', data.invoices),
      row('Invoices issued', String(data.invoices.count)),
      ...range('void', data.voidSlips),
      ...range('return', data.returnSlips),
      row('Reset counter', String(reading.resetCount)),
      ...(isZ ? [row('Z counter', String(reading.readingNumber))] : []),
      row(
        isZ ? 'Present accumulated sales' : 'Accumulated sales so far',
        amount(reading.endingGrandTotal),
      ),
      row('Previous accumulated sales', amount(reading.beginningGrandTotal)),
      ...(isZ ? [row('Sales for the day', amount(data.grossSales))] : []),
    ],
    totals: [
      row('Gross amount', amount(data.grossSales)),
      row('Less discounts', less(discountsOnly(data))),
      row(`Less returns (${data.returns.count})`, less(data.returns.amount)),
      row(`Less voids (${data.voids.count})`, less(data.voids.amount)),
      row('Less VAT adjustment', less(vatExemptions(data))),
    ],
    totalLabel: 'NET SALES',
    total: displayMoney(data.netSales),
    payments: [
      ...methods.map((method) =>
        row(`Received ${paymentLabel(method)}`, amount(data.payments[method])),
      ),
      row('Total payments received', amount(sum(...Object.values(data.payments)))),
      ...methods
        .filter((method) => Number(data.refunds[method]) > 0)
        .map((method) => row(`Paid back ${paymentLabel(method)}`, less(data.refunds[method]))),
    ],
    vat: [
      row('VATable sales', amount(data.vatableSales)),
      row('VAT amount', amount(data.vatAmount)),
      row('VAT-exempt sales', amount(data.vatExemptSales)),
      row('Zero-rated sales', amount(data.zeroRatedSales)),
      ...kinds.map((kind) =>
        row(
          `${discountName(kind)} discount (${find(kind)?.count ?? 0})`,
          amount(find(kind)?.discount ?? 0),
        ),
      ),
      ...kinds
        .filter((kind) => isStatutoryDiscount(kind) && STATUTORY_DISCOUNTS[kind].vatExempt)
        .map((kind) =>
          row(`VAT adjustment, ${discountName(kind)}`, amount(find(kind)?.vatExemption ?? 0)),
        ),
      row('VAT on returns and voids', amount(data.vatOnReturns)),
      row('VAT payable', amount(data.vatPayable)),
    ],
    people: data.cash
      ? [
          row('Opening fund', amount(data.cash.startingCash)),
          row('Cash added', amount(data.cash.cashIn)),
          row('Less withdrawal', less(data.cash.cashOut)),
          row('Expected cash', amount(data.cash.expected)),
          row(
            'Cash in drawer',
            data.cash.counted === null ? 'not counted yet' : amount(data.cash.counted),
          ),
          ...(data.cash.shortOrOver === null
            ? []
            : [
                row(
                  'Short/over',
                  `${amount(Math.abs(Number(data.cash.shortOrOver)))}${
                    Number(data.cash.shortOrOver) < 0
                      ? ' short'
                      : Number(data.cash.shortOrOver) > 0
                        ? ' over'
                        : ''
                  }`,
                ),
              ]),
        ]
      : [],
    footer: [
      ...(extra.reprint ? ['REPRINT'] : []),
      ...machineFooter(details),
      `END OF ${reading.kind.toUpperCase()} READING`,
    ],
  };
}

export interface Journal {
  sales: Array<
    InvoiceSale & {
      id: string;
      receiptNumber: string;
      total: string;
      changeDue: string;
      recordedAt: string;
    }
  >;
  returns: ReturnSlip[];
  readings: Reading[];
}

/** Every invoice, return slip and reading of one machine, in the order they were recorded. */
export function journalText(
  journal: Journal,
  title: string,
  extra: { businessName?: string; timeZone?: string } = {},
): { text: string; count: number } {
  const entries = [
    ...journal.sales.map((sale) => ({
      at: sale.recordedAt,
      content: buildInvoice(sale, {
        ...extra,
        number: sale.receiptNumber,
        total: sale.total,
        change: sale.changeDue,
      }),
    })),
    ...journal.returns.map((slip) => ({
      at: slip.createdAt,
      content: buildReturnSlip(slip, extra),
    })),
    ...journal.readings.map((reading) => ({
      at: reading.createdAt,
      content: buildReading(reading, extra),
    })),
  ].sort((a, b) => new Date(a.at).getTime() - new Date(b.at).getTime());
  const line = '='.repeat(40);
  const text = [
    title,
    `${entries.length} documents`,
    ...entries.map((entry) => `${line}\n${invoiceText(entry.content)}`),
    line,
    'END OF JOURNAL',
  ].join('\n\n');
  return { text, count: entries.length };
}

/** Lines at the top of every BIR report, about one machine. */
export interface ReportHeader {
  details: InvoiceDetails;
  /** Software name and version. */
  software: string;
  terminal: string;
  generatedAt: string;
  user: string;
  period: string;
}

export interface BookSale {
  id: string;
  date: string;
  invoiceNumber: string;
  kind: StatutoryDiscountKind;
  name: string;
  idNumber: string;
  tin: string | null;
  childName: string | null;
  childBirthDate: string | null;
  grossSales: string;
  vat: string;
  vatExemptSales: string;
  discount: string;
  netSales: string;
  remarks: string;
}

export interface BookReversal {
  id: string;
  isVoid: boolean;
  date: string;
  number: string;
  invoiceNumber: string;
  invoiceDate: string;
  reason: string;
  amount: string;
  vat: string | null;
  staffName: string;
}

export interface ActivityEntry {
  at: string;
  user: string;
  action: string;
  record: string;
  recordId: string | null;
  before: unknown;
  after: unknown;
}

type Cell = string | number | null | undefined;

/** Quotes text and stops a spreadsheet from running a name such as "=1+1" as a formula. */
function cell(value: Cell): string {
  const text = String(value ?? '');
  const isNumber = /^-?\d+(\.\d+)?$/.test(text);
  const safe = !isNumber && /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
  return `"${safe.replaceAll('"', '""')}"`;
}

function reportCsv(header: ReportHeader, title: string, headings: string[][], rows: Cell[][]) {
  const { details } = header;
  return [
    [details.registeredName ?? details.businessName],
    [details.address],
    [details.tin ? `${details.vatRegistered ? 'VAT' : 'NON-VAT'} REG TIN ${details.tin}` : ''],
    [],
    [`Software: ${header.software}`],
    [`Serial no.: ${details.serialNumber ?? ''}`],
    [`Machine identification no.: ${details.min ?? ''}`],
    [`POS terminal no.: ${header.terminal}`],
    [`Generated: ${header.generatedAt}`],
    [`User: ${header.user}`],
    [`Period: ${header.period}`],
    [title],
    ...headings,
    ...rows,
  ]
    .map((line) => line.map(cell).join(','))
    .join('\r\n');
}

/** A total under each numeric column. */
const totalRow = (rows: Cell[][], columns: number[], width: number): Cell[] =>
  Array.from({ length: width }, (_, index) =>
    index === 0
      ? 'TOTAL'
      : columns.includes(index)
        ? sum(...rows.map((line) => Number(line[index] || 0)))
        : '',
  );

/** The BIR sales summary (annex E-1) of one machine: one row per Z reading. */
export function salesSummaryCsv(readings: Reading[], header: ReportHeader): string {
  // Group, subgroup and column name, as in the three heading rows of the BIR form.
  const columns: Array<[string, string, string]> = [
    ['Date', '', ''],
    ['Beginning SI/OR No.', '', ''],
    ['Ending SI/OR No.', '', ''],
    ['Grand Accum. Sales Ending Balance', '', ''],
    ['Grand Accum. Beg. Balance', '', ''],
    ['Sales Issued w/ Manual SI/OR (per RR 16-2018)', '', ''],
    ['Gross Sales for the Day', '', ''],
    ['VATable Sales', '', ''],
    ['VAT Amount', '', ''],
    ['VAT-Exempt Sales', '', ''],
    ['Zero-Rated Sales', '', ''],
    ['Deductions', 'Discount', 'SC'],
    ['', '', 'PWD'],
    ['', '', 'NAAC'],
    ['', '', 'Solo Parent'],
    ['', '', 'Others'],
    ['', 'Returns', ''],
    ['', 'Voids', ''],
    ['', 'Total Deductions', ''],
    ['Adjustment on VAT', 'Discount', 'SC'],
    ['', '', 'PWD'],
    ['', '', 'Others'],
    ['', 'VAT on Returns', ''],
    ['', 'Others', ''],
    ['', 'Total VAT Adjustment', ''],
    ['VAT Payable', '', ''],
    ['Net Sales', '', ''],
    ['Sales Overrun/Overflow', '', ''],
    ['Total Income', '', ''],
    ['Reset Counter', '', ''],
    ['Z-Counter', '', ''],
    ['Remarks', '', ''],
  ];
  const rows = readings
    .filter((reading) => reading.kind === 'z')
    .sort((a, b) => a.readingNumber - b.readingNumber)
    .map(({ data, ...reading }) => {
      const pick = (kind: string, field: 'discount' | 'vatExemption') =>
        data.discounts.find((item) => item.kind === kind)?.[field] ?? '0';
      const deductions = sum(discountsOnly(data), data.returns.amount, data.voids.amount);
      const exemptions = vatExemptions(data);
      // Net of VAT, as the form works it out. The Z reading's own net sales still include VAT.
      const net = (Number(data.netSales) - Number(data.vatPayable)).toFixed(2);
      return [
        reading.businessDate,
        data.invoices.first,
        data.invoices.last,
        reading.endingGrandTotal,
        reading.beginningGrandTotal,
        '0.00',
        data.grossSales,
        data.vatableSales,
        data.vatAmount,
        data.vatExemptSales,
        data.zeroRatedSales,
        sum(pick('senior', 'discount'), pick('senior_basic', 'discount')),
        sum(pick('pwd', 'discount')),
        sum(pick('athlete', 'discount')),
        sum(pick('solo_parent', 'discount')),
        sum(pick('other', 'discount')),
        data.returns.amount,
        data.voids.amount,
        deductions,
        sum(pick('senior', 'vatExemption')),
        sum(pick('pwd', 'vatExemption')),
        sum(pick('solo_parent', 'vatExemption')),
        data.vatOnReturns,
        '0.00',
        sum(exemptions, data.vatOnReturns),
        data.vatPayable,
        net,
        '0.00',
        net,
        reading.resetCount,
        reading.readingNumber,
        data.invoices.count ? '' : 'No sales',
      ];
    });
  return reportCsv(
    header,
    'BIR SALES SUMMARY REPORT',
    [0, 1, 2].map((level) => columns.map((column) => column[level]!)),
    rows,
  );
}

function ageOn(birthDate: string, date: string): number {
  const [year, month, day] = birthDate.split('-').map(Number) as [number, number, number];
  const [onYear, onMonth, onDay] = date.split('-').map(Number) as [number, number, number];
  return onYear - year - (onMonth < month || (onMonth === month && onDay < day) ? 1 : 0);
}

export type SalesBook = 'senior' | 'pwd' | 'athlete' | 'solo_parent';

/** The sales books of ID holders, in the columns of annexes E-2 to E-5. */
export const SALES_BOOKS: Array<{ id: SalesBook; label: string; title: string }> = [
  { id: 'senior', label: 'Senior citizen sales book', title: 'Senior Citizen Sales Book/Report' },
  { id: 'pwd', label: 'PWD sales book', title: 'Persons with Disability Sales Book/Report' },
  {
    id: 'athlete',
    label: 'Athlete & coach sales book',
    title: 'National Athletes and Coaches Sales Book/Report',
  },
  { id: 'solo_parent', label: 'Solo parent sales book', title: 'Solo Parent Sales Book/Report' },
];

export function salesBookCsv(book: SalesBook, sales: BookSale[], header: ReportHeader): string {
  const { title } = SALES_BOOKS.find((item) => item.id === book)!;
  const entries = sales.filter(
    (sale) => sale.kind === book || (book === 'senior' && sale.kind === 'senior_basic'),
  );
  if (book === 'senior' || book === 'pwd') {
    const who = book === 'senior' ? 'SC' : 'PWD';
    const rows = entries.map((sale) => {
      const five = STATUTORY_DISCOUNTS[sale.kind].percent === '5';
      return [
        sale.date,
        sale.name,
        sale.idNumber,
        sale.tin,
        sale.invoiceNumber,
        sale.grossSales,
        sale.vat,
        sale.vatExemptSales,
        five ? sale.discount : '0.00',
        five ? '0.00' : sale.discount,
        sale.netSales,
        sale.remarks,
      ];
    });
    return reportCsv(
      header,
      title,
      [
        [
          'Date',
          book === 'senior'
            ? 'Name of Senior Citizen (SC)'
            : 'Name of Person with Disability (PWD)',
          book === 'senior' ? 'OSCA ID No./SC ID No.' : 'PWD ID No.',
          `${who} TIN`,
          'SI/OR Number',
          'Sales (inclusive of VAT)',
          'VAT Amount',
          'VAT Exempt Sales',
          'Discount 5%',
          'Discount 20%',
          'Net Sales',
          'Remarks',
        ],
      ],
      [...rows, totalRow(rows, [5, 6, 7, 8, 9, 10], 12)],
    );
  }
  if (book === 'athlete') {
    const rows = entries.map((sale) => [
      sale.date,
      sale.name,
      sale.idNumber,
      sale.invoiceNumber,
      sale.grossSales,
      sale.discount,
      sale.netSales,
      sale.remarks,
    ]);
    return reportCsv(
      header,
      title,
      [
        [
          'Date',
          'Name of National Athlete/Coach',
          'PNSTM ID No.',
          'SI/OR Number',
          'Gross Sales/Receipts',
          'Sales Discount',
          'Net Sales',
          'Remarks',
        ],
      ],
      [...rows, totalRow(rows, [4, 5, 6], 8)],
    );
  }
  const rows = entries.map((sale) => [
    sale.date,
    sale.name,
    sale.idNumber,
    sale.childName,
    sale.childBirthDate,
    sale.childBirthDate ? ageOn(sale.childBirthDate, sale.date) : '',
    sale.invoiceNumber,
    sale.grossSales,
    sale.vat,
    sale.discount,
    sale.netSales,
    sale.remarks,
  ]);
  return reportCsv(
    header,
    title,
    [
      [
        'Date',
        'Name of Solo Parent',
        'SPIC No.',
        'Name of child',
        'Birth Date of child',
        'Age of child',
        'SI/OR Number',
        'Gross Sales',
        'VAT removed',
        'Discount',
        'Net Sales',
        'Remarks',
      ],
    ],
    [...rows, totalRow(rows, [7, 8, 9, 10], 12)],
  );
}

export function reversalsCsv(
  kind: 'void' | 'return',
  reversals: BookReversal[],
  header: ReportHeader,
): string {
  const name = kind === 'void' ? 'Void' : 'Return';
  const rows = reversals
    .filter((item) => item.isVoid === (kind === 'void'))
    .map((item) => [
      item.date,
      item.number,
      item.invoiceNumber,
      item.invoiceDate,
      item.reason,
      item.amount,
      item.vat,
      item.staffName,
    ]);
  return reportCsv(
    header,
    kind === 'void' ? 'Void Report' : 'Sales Return and Refund Report',
    [
      [
        'Date',
        `${name} No.`,
        'SI/OR Number',
        'SI/OR Date',
        'Reason',
        'Amount (inclusive of VAT)',
        'VAT Amount',
        'Staff',
      ],
    ],
    [...rows, totalRow(rows, [5, 6], 8)],
  );
}

/** Everything done in the system: who, when, and the values involved. */
export function activityCsv(entries: ActivityEntry[], header: ReportHeader): string {
  const values = (value: unknown) => (value ? JSON.stringify(value) : '');
  return reportCsv(
    header,
    'Activity Log',
    [['Date and time', 'User', 'Action', 'Record', 'Record ID', 'Values before', 'Values after']],
    entries.map((entry) => [
      entry.at,
      entry.user,
      entry.action.replace(/[._]/g, ' '),
      entry.record.replaceAll('_', ' '),
      entry.recordId,
      values(entry.before),
      values(entry.after),
    ]),
  );
}

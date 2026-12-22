import { formatDate, displayMoney, paymentLabel } from './format.js';
import { STATUTORY_DISCOUNTS, type StatutoryDiscountKind } from './statutory-discounts.js';

export interface InvoiceRow {
  label: string;
  amount: string;
}

/** Everything on a receipt, once, for the screen, shared text and both printers. */
export interface InvoiceContent {
  businessName: string;
  heading: string[];
  title: 'INVOICE' | 'RECEIPT' | 'RETURN SLIP' | 'X READING' | 'Z READING';
  number: string;
  date: string;
  cashier: string;
  items: InvoiceRow[];
  totals: InvoiceRow[];
  totalLabel: 'TOTAL' | 'REFUND' | 'NET SALES';
  total: string;
  payments: InvoiceRow[];
  vat: InvoiceRow[];
  /** Buyer and ID holder (senior, PWD and others) details. A blank amount is a line to write on. */
  people: InvoiceRow[];
  footer: string[];
}

export interface InvoiceSale {
  subtotal: string;
  discountTotal: string;
  taxTotal: string;
  branchName: string;
  branchAddress?: string | null;
  cashierName: string;
  customerName?: string | null;
  completedAt: string;
  items: Array<{
    id: string;
    productName: string;
    quantity: number;
    unitPrice: string;
    hasStatutoryDiscount?: boolean;
  }>;
  payments: Array<{ method: string; kind: string; amount: string; tendered?: string | null }>;
  vatableSales?: string | null;
  vatExemptSales?: string | null;
  zeroRatedSales?: string | null;
  vatExemption?: string | null;
  discountKind?: StatutoryDiscountKind | null;
  discountHolderName?: string | null;
  discountHolderId?: string | null;
  discountHolderTin?: string | null;
  invoiceDetails?: {
    registeredName: string | null;
    businessName: string | null;
    vatRegistered: boolean;
    tin: string | null;
    address: string | null;
    min: string | null;
    serialNumber: string | null;
    ptuNumber: string | null;
    ptuIssuedOn: string | null;
    supplier: {
      name: string;
      address: string;
      tin: string;
      accreditationNumber: string;
      accreditationIssued: string;
      accreditationValidUntil: string;
    } | null;
    buyer: { name: string; address: string | null; tin: string | null } | null;
  } | null;
}

const amount = (value: string | number) => displayMoney(value).replace('₱', '');

const text = (...values: Array<string | null | undefined | false>) =>
  values.filter((value): value is string => Boolean(value));

export type InvoiceDetails = NonNullable<InvoiceSale['invoiceDetails']>;

const isRegistered = (details?: InvoiceDetails | null) =>
  Boolean(details?.tin && details.min && details.ptuNumber);

export function sellerHeading(
  details: InvoiceDetails | null | undefined,
  businessName: string,
  branchName: string,
  branchAddress?: string | null,
): string[] {
  return text(
    details?.registeredName !== businessName && details?.registeredName,
    [branchName, details ? details.address : branchAddress].filter(Boolean).join(' · '),
    details?.tin && `${details.vatRegistered ? 'VAT REG TIN' : 'NON-VAT REG TIN'} ${details.tin}`,
    details?.min && `MIN ${details.min}`,
    details?.serialNumber && `S/N ${details.serialNumber}`,
  );
}

export function machineFooter(details: InvoiceDetails | null | undefined): string[] {
  const supplier = isRegistered(details) ? details?.supplier : null;
  return text(
    details?.ptuNumber &&
      `PTU No. ${details.ptuNumber}${details.ptuIssuedOn ? ` issued ${details.ptuIssuedOn}` : ''}`,
    supplier && `POS supplier: ${supplier.name}`,
    supplier?.address,
    supplier?.tin && `TIN ${supplier.tin}`,
    supplier &&
      `Accreditation No. ${supplier.accreditationNumber}${
        supplier.accreditationIssued ? ` issued ${supplier.accreditationIssued}` : ''
      }${
        supplier.accreditationValidUntil ? `, valid until ${supplier.accreditationValidUntil}` : ''
      }`,
  );
}

export function buildInvoice(
  sale: InvoiceSale,
  extra: {
    number: string;
    total: string;
    change: string;
    businessName?: string;
    headerMessage?: string;
    footerMessage?: string;
    reprint?: boolean;
    timeZone?: string;
  },
): InvoiceContent {
  const details = sale.invoiceDetails;
  // Only a registered machine may issue an invoice. Until then this is a plain receipt.
  const registered = isRegistered(details);
  const paid = sale.payments.filter((payment) => payment.kind !== 'refund');
  const exemption = Number(sale.vatExemption ?? 0);
  const discount = Number(sale.discountTotal) - exemption;
  const rule = sale.discountKind ? STATUTORY_DISCOUNTS[sale.discountKind] : null;
  const discountLabel = rule?.discountLine ?? 'Discount';
  const hasBreakdown = sale.vatableSales !== null && sale.vatableSales !== undefined;
  const buyer = details?.buyer;
  const businessName = details?.businessName ?? extra.businessName ?? 'Receipt';
  // Mark the discounted items only when companions' items are on the same sale.
  const mixed =
    Boolean(sale.discountKind) && sale.items.some((item) => item.hasStatutoryDiscount === false);
  const mark = ` (${rule?.mark ?? ''})`;
  const buyerRows: InvoiceRow[] =
    registered || buyer
      ? [
          { label: 'Sold to', amount: buyer?.name ?? '' },
          { label: 'Address', amount: buyer?.address ?? '' },
          { label: 'TIN', amount: buyer?.tin ?? '' },
        ]
      : sale.customerName
        ? [{ label: 'Customer', amount: sale.customerName }]
        : [];
  return {
    businessName,
    heading: text(
      ...sellerHeading(details, businessName, sale.branchName, sale.branchAddress),
      extra.headerMessage?.trim() !== businessName && extra.headerMessage?.trim(),
    ),
    title: registered ? 'INVOICE' : 'RECEIPT',
    number: extra.number,
    date: formatDate(sale.completedAt, extra.timeZone),
    cashier: sale.cashierName,
    items: sale.items.map((item) => ({
      label: `${item.quantity} × ${item.productName}${mixed && item.hasStatutoryDiscount ? mark : ''}${
        item.quantity === 1 ? '' : ` @ ${amount(item.unitPrice)}`
      }`,
      // Full price: discounts have their own lines below.
      amount: amount(Number(item.unitPrice) * Number(item.quantity)),
    })),
    totals: [
      ...(exemption > 0 ? [{ label: 'Less VAT', amount: `-${amount(exemption)}` }] : []),
      ...(discount > 0.004 ? [{ label: discountLabel, amount: `-${amount(discount)}` }] : []),
    ],
    totalLabel: 'TOTAL',
    total: displayMoney(extra.total),
    payments: [
      ...paid.map((payment) => ({
        label: paymentLabel(payment.method),
        amount: amount(payment.tendered ?? payment.amount),
      })),
      ...(paid.some((payment) => payment.method === 'cash')
        ? [{ label: 'Change', amount: amount(extra.change) }]
        : []),
    ],
    vat: !hasBreakdown
      ? Number(sale.taxTotal) > 0
        ? [
            { label: 'Before VAT', amount: amount(Number(extra.total) - Number(sale.taxTotal)) },
            { label: 'VAT', amount: amount(sale.taxTotal) },
          ]
        : []
      : details?.vatRegistered === false
        ? [{ label: 'Non-VAT sales', amount: amount(sale.vatExemptSales ?? 0) }]
        : [
            { label: 'VATable sales', amount: amount(sale.vatableSales!) },
            { label: 'VAT amount', amount: amount(sale.taxTotal) },
            { label: 'VAT-exempt sales', amount: amount(sale.vatExemptSales ?? 0) },
            { label: 'Zero-rated sales', amount: amount(sale.zeroRatedSales ?? 0) },
          ],
    people: [
      ...buyerRows,
      ...(sale.discountKind
        ? [
            {
              label: rule!.label,
              amount: sale.discountHolderName ?? '',
            },
            {
              label: rule!.idLabel,
              amount: sale.discountHolderId ?? '',
            },
            { label: 'TIN', amount: sale.discountHolderTin ?? '' },
            { label: 'Signature', amount: '' },
          ]
        : []),
    ],
    footer: text(
      extra.reprint && 'REPRINT',
      ...machineFooter(details),
      (!registered || details?.vatRegistered === false) &&
        'THIS DOCUMENT IS NOT VALID FOR CLAIM OF INPUT TAX',
      extra.footerMessage?.trim(),
    ),
  };
}

export interface ReturnSlip {
  id: string;
  returnNumber: string;
  createdAt: string;
  reason: string;
  refundMethod: string;
  refundTotal: string;
  vatableSales: string | null;
  vatAmount: string | null;
  vatExemptSales: string | null;
  zeroRatedSales: string | null;
  invoiceDetails: InvoiceSale['invoiceDetails'];
  branchName: string;
  branchAddress: string | null;
  staffName: string;
  invoiceNumber: string;
  soldAt: string;
  discountKind: StatutoryDiscountKind | null;
  discountHolderName: string | null;
  discountHolderId: string | null;
  buyerName: string | null;
  buyerAddress: string | null;
  buyerTin: string | null;
  items: Array<{ id: string; productName: string; quantity: number; amount: string }>;
}

export function buildReturnSlip(
  slip: ReturnSlip,
  extra: { businessName?: string; reprint?: boolean; timeZone?: string } = {},
): InvoiceContent {
  const details = slip.invoiceDetails;
  const businessName = details?.businessName ?? extra.businessName ?? 'Return';
  const row = (label: string, value: string | null) => (value ? [{ label, amount: value }] : []);
  return {
    businessName,
    heading: sellerHeading(details, businessName, slip.branchName, slip.branchAddress),
    title: 'RETURN SLIP',
    number: slip.returnNumber,
    date: formatDate(slip.createdAt, extra.timeZone),
    cashier: slip.staffName,
    items: slip.items.map((item) => ({
      label: `${item.quantity} × ${item.productName}`,
      amount: `-${amount(item.amount)}`,
    })),
    totals: [],
    totalLabel: 'REFUND',
    total: displayMoney(slip.refundTotal),
    payments: [{ label: 'Paid back by', amount: paymentLabel(slip.refundMethod) }],
    vat:
      slip.vatableSales === null
        ? []
        : details?.vatRegistered === false
          ? [{ label: 'Non-VAT sales', amount: `-${amount(slip.vatExemptSales ?? 0)}` }]
          : [
              { label: 'VATable sales', value: slip.vatableSales },
              { label: 'VAT amount', value: slip.vatAmount },
              { label: 'VAT-exempt sales', value: slip.vatExemptSales },
              { label: 'Zero-rated sales', value: slip.zeroRatedSales },
            ].map(({ label, value }) => ({
              label,
              amount: Number(value) > 0 ? `-${amount(value!)}` : amount(0),
            })),
    people: [
      { label: 'For sale no.', amount: slip.invoiceNumber },
      { label: 'Sold on', amount: formatDate(slip.soldAt, extra.timeZone) },
      { label: 'Reason', amount: slip.reason },
      ...row('Customer', slip.buyerName),
      ...row('Address', slip.buyerAddress),
      ...row('TIN', slip.buyerTin),
      ...(slip.discountKind
        ? row(
            STATUTORY_DISCOUNTS[slip.discountKind].label,
            [slip.discountHolderName, slip.discountHolderId].filter(Boolean).join(', '),
          )
        : []),
      { label: 'Customer signature', amount: '' },
    ],
    footer: text(
      extra.reprint && 'REPRINT',
      ...machineFooter(details),
      'THIS DOCUMENT IS NOT VALID FOR CLAIM OF INPUT TAX',
    ),
  };
}

/** Marks a copy printed again with when it was printed, as the BIR asks. */
export function stampReprint(invoice: InvoiceContent, at: Date = new Date()): InvoiceContent {
  return {
    ...invoice,
    footer: [
      `REPRINT ${formatDate(at.toISOString())}`,
      ...invoice.footer.filter((line) => line !== 'REPRINT'),
    ],
  };
}

/** Plain-text receipt for sharing through SMS, Messenger or email. */
export function invoiceText(invoice: InvoiceContent): string {
  const row = (line: InvoiceRow) => `${line.label}: ${line.amount}`;
  const blocks = [
    [invoice.businessName, ...invoice.heading],
    [
      `${invoice.title.charAt(0)}${invoice.title.slice(1).toLowerCase()} ${invoice.number}`,
      invoice.date,
      `Cashier: ${invoice.cashier}`,
    ],
    invoice.items.map(row),
    [
      ...invoice.totals.map(row),
      `${invoice.totalLabel}: ${invoice.total}`,
      ...invoice.payments.map(row),
    ],
    invoice.vat.map(row),
    // Blank lines are only useful on paper.
    invoice.people.filter((line) => line.amount).map(row),
    invoice.footer,
  ];
  return blocks
    .filter((block) => block.length)
    .map((block) => block.join('\n'))
    .join('\n\n');
}

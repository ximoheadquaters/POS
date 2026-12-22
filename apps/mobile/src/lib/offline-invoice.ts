import { minorToMoney, type SaleAmounts, type StatutoryDiscountKind } from '@ximo/shared';
import type { InvoiceSale } from './invoice';
import { appStorage } from './storage';

/** What this device needs to number and print invoices by itself while offline. */
export interface InvoiceRegister {
  /** The part before the number, for example "BCD-01-". */
  prefix: string;
  lastNumber: number;
  details: NonNullable<InvoiceSale['invoiceDetails']>;
}

const DEVICE_KEY = 'ximo.device-id.v1';
const registerKey = (registerId: string) => `ximo.invoice-register.v1.${registerId}`;

/** A random name for this device. A BIR-registered register accepts sales from one device only. */
export async function getDeviceId(): Promise<string> {
  const saved = await appStorage.getItem(DEVICE_KEY);
  if (saved) return saved;
  const part = () => Math.random().toString(36).slice(2, 12);
  const created = `device-${Date.now().toString(36)}-${part()}${part()}`;
  await appStorage.setItem(DEVICE_KEY, created);
  return created;
}

export async function getInvoiceRegister(registerId: string): Promise<InvoiceRegister | null> {
  const saved = await appStorage.getItem(registerKey(registerId));
  if (!saved) return null;
  try {
    return JSON.parse(saved) as InvoiceRegister;
  } catch {
    return null;
  }
}

/** Remember the number after a sale, so the next one can be issued without a connection. */
export async function rememberInvoice(
  registerId: string,
  receiptNumber: string,
  details: InvoiceSale['invoiceDetails'],
): Promise<void> {
  const match = /^(.*-)(\d+)$/.exec(receiptNumber);
  if (!match) return;
  if (!details?.tin || !details.min || !details.ptuNumber) {
    await forgetInvoiceRegister(registerId);
    return;
  }
  const previous = await getInvoiceRegister(registerId);
  const register: InvoiceRegister = {
    prefix: match[1]!,
    // A sale made offline may have a higher number that has not reached the server yet.
    lastNumber: Math.max(previous?.lastNumber ?? 0, Number(match[2])),
    details: { ...details, buyer: null },
  };
  await appStorage.setItem(registerKey(registerId), JSON.stringify(register));
}

export async function forgetInvoiceRegister(registerId: string): Promise<void> {
  await appStorage.removeItem(registerKey(registerId));
}

export async function takeOfflineNumber(
  registerId: string,
): Promise<{ number: number; receiptNumber: string; register: InvoiceRegister } | null> {
  const register = await getInvoiceRegister(registerId);
  if (!register) return null;
  const number = register.lastNumber + 1;
  await appStorage.setItem(
    registerKey(registerId),
    JSON.stringify({ ...register, lastNumber: number }),
  );
  return {
    number,
    receiptNumber: `${register.prefix}${String(number).padStart(8, '0')}`,
    register,
  };
}

/** The same content GET /sales/:id returns, so an offline receipt looks like any other. */
export function offlineSaleReceipt(input: {
  amounts: SaleAmounts;
  lines: Array<{ productName: string; quantity: number; unitPrice?: string }>;
  payments: Array<{ method: string; amount: string; tendered?: string }>;
  holder?: {
    type: StatutoryDiscountKind;
    name: string;
    idNumber: string;
    tin?: string;
  } | null;
  buyer?: { name: string; address: string | null; tin: string | null } | null;
  details?: InvoiceSale['invoiceDetails'];
  branchName: string;
  cashierName: string;
  completedAt: string;
}): InvoiceSale {
  const { amounts, holder } = input;
  return {
    subtotal: minorToMoney(amounts.subtotal),
    discountTotal: minorToMoney(amounts.discountTotal),
    taxTotal: minorToMoney(amounts.tax),
    vatableSales: minorToMoney(amounts.vatableSales),
    vatExemptSales: minorToMoney(amounts.vatExemptSales),
    zeroRatedSales: minorToMoney(amounts.zeroRatedSales),
    vatExemption: minorToMoney(amounts.vatExemption),
    branchName: input.branchName,
    cashierName: input.cashierName,
    customerName: input.buyer?.name ?? null,
    completedAt: input.completedAt,
    items: input.lines.map((line, index) => ({
      id: String(index),
      productName: line.productName,
      quantity: line.quantity,
      unitPrice: line.unitPrice ?? '0.00',
      hasStatutoryDiscount: amounts.lines[index]?.hasStatutoryDiscount ?? false,
    })),
    payments: input.payments.map((payment) => ({ ...payment, kind: 'payment' })),
    discountKind: holder?.type ?? null,
    discountHolderName: holder?.name ?? null,
    discountHolderId: holder?.idNumber ?? null,
    discountHolderTin: holder?.tin ?? null,
    invoiceDetails: input.details ? { ...input.details, buyer: input.buyer ?? null } : null,
  };
}

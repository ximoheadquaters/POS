import { minorToMoney, moneyToMinor } from '@ximo/shared';
import { cartLineTotal, type CartItem } from '../store/cart';
import { formatMoney } from './format';

/** Peso amount without ".00", for tiles and buttons where space matters. Centavos stay. */
export function shortPrice(value: string | number): string {
  return formatMoney(value).replace(/\.00$/, '');
}

export type StockTone = 'good' | 'low' | 'out';

/** Stock wording for a product tile, or null when stock is not tracked. */
export function stockBadge(
  available: number | null | undefined,
  long = false,
): { tone: StockTone; label: string } | null {
  if (typeof available !== 'number') return null;
  if (available <= 0) return { tone: 'out', label: 'Out' };
  if (available < 10) return { tone: 'low', label: `${available} left` };
  return { tone: 'good', label: long ? `${available} in stock` : String(available) };
}

export interface CartVat {
  amount: string;
  /** "incl. VAT 12%" when prices already contain it, "VAT 12%" when some is added on top. */
  label: string;
  included: boolean;
}

/** VAT contained in, or added to, the cart. Returns null when nothing is taxed. */
export function cartVat(items: CartItem[]): CartVat | null {
  let amount = 0n;
  let included = true;
  const rates = new Set<number>();
  for (const item of items) {
    const rate = Number(item.product.taxRate);
    if (!(rate > 0)) continue;
    rates.add(rate);
    const base = moneyToMinor(cartLineTotal(item));
    const hundredths = BigInt(Math.round(rate * 100));
    const divisor = item.product.isTaxInclusive ? 10_000n + hundredths : 10_000n;
    if (!item.product.isTaxInclusive) included = false;
    amount += (base * hundredths + divisor / 2n) / divisor;
  }
  if (!rates.size) return null;
  const name = rates.size === 1 ? `VAT ${[...rates][0]}%` : 'VAT';
  return { amount: minorToMoney(amount), label: included ? `incl. ${name}` : name, included };
}

/** Up to four bill amounts a customer is likely to hand over for this total. */
export function billSuggestions(total: string): number[] {
  const due = Number(total);
  if (!(due > 0)) return [];
  const bills = new Set<number>();
  for (const step of [50, 100, 200, 500, 1000]) {
    bills.add((Math.floor(due / step) + 1) * step);
  }
  let next = Math.max(...bills);
  while (bills.size < 4) bills.add((next += 500));
  return [...bills].sort((a, b) => a - b).slice(0, 4);
}

export const PAYMENT_LABELS: Record<string, string> = {
  cash: 'Cash',
  ewallet: 'GCash',
  card: 'Card',
};

export function paymentLabel(method: string): string {
  return PAYMENT_LABELS[method] ?? method;
}

export interface ReceiptContent {
  businessName: string;
  branchLine: string;
  number: string;
  date: string;
  items: Array<{ label: string; amount: string }>;
  totals: Array<{ label: string; amount: string }>;
  total: string;
  payments: Array<{ label: string; amount: string }>;
}

/** Plain-text receipt for sharing through SMS, Messenger or email. */
export function receiptText(receipt: ReceiptContent): string {
  const row = (line: { label: string; amount: string }) => `${line.label}: ${line.amount}`;
  return [
    receipt.businessName,
    receipt.branchLine,
    `Receipt ${receipt.number}`,
    receipt.date,
    '',
    ...receipt.items.map(row),
    '',
    ...receipt.totals.map(row),
    `TOTAL: ${receipt.total}`,
    ...receipt.payments.map(row),
  ]
    .filter((line, index, all) => line !== '' || all[index - 1] !== '')
    .join('\n');
}

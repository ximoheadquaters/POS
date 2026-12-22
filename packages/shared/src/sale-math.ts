import { minorToMoney, moneyToMinor } from './money.js';
import {
  isStatutoryDiscount,
  STATUTORY_DISCOUNTS,
  type StatutoryDiscountKind,
} from './statutory-discounts.js';

/** One priced line. The unit price contains VAT only when isTaxInclusive is true. */
export interface SaleLine {
  unitPrice: string;
  quantity: number;
  taxRate: string;
  isTaxInclusive: boolean;
  isZeroRated?: boolean | undefined;
  /** Belongs to someone else, so an ID holder's discount skips this line. */
  fullPrice?: boolean | undefined;
}

export type VatType = 'vatable' | 'exempt' | 'zero_rated';

export type SaleMathDiscount =
  | { type: 'fixed'; value: string }
  | { type: 'percentage'; value: string }
  | { type: StatutoryDiscountKind };

export interface SaleLineAmounts {
  /** Price before any discount, including VAT. */
  gross: bigint;
  /** Everything taken off the price, including VAT that is not charged. */
  discount: bigint;
  tax: bigint;
  total: bigint;
  vatType: VatType;
  /** True when an ID holder's discount (senior, PWD and others) was taken off this line. */
  hasStatutoryDiscount: boolean;
}

export interface SaleAmounts {
  lines: SaleLineAmounts[];
  gross: bigint;
  /** Net of VAT and before discounts: total - tax + discountTotal. */
  subtotal: bigint;
  discountTotal: bigint;
  /** The part of discountTotal that is VAT not charged to a senior, PWD or solo parent. */
  vatExemption: bigint;
  tax: bigint;
  total: bigint;
  vatableSales: bigint;
  /** Before the 20% senior or PWD discount, which is shown on its own line. */
  vatExemptSales: bigint;
  zeroRatedSales: bigint;
}

function divideRounded(numerator: bigint, denominator: bigint): bigint {
  return (numerator + denominator / 2n) / denominator;
}

function percentToHundredths(value: string): bigint {
  const [whole = '0', fraction = ''] = value.split('.');
  return BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0').slice(0, 2));
}

function thousandths(quantity: number): bigint {
  return BigInt(Math.round(quantity * 1_000));
}

/** Split a discount by weight. The last line that shares in it takes the rounding difference. */
function allocate(discount: bigint, weights: bigint[]): bigint[] {
  const sum = weights.reduce((total, weight) => total + weight, 0n);
  const last = weights.reduce(
    (found, weight, index) => (weight > 0n ? index : found),
    weights.length - 1,
  );
  let used = 0n;
  return weights.map((weight, index) => {
    const share =
      index === last ? discount - used : sum === 0n ? 0n : divideRounded(discount * weight, sum);
    used += share;
    return share;
  });
}

/**
 * Join lines for the same product, averaging the price when it differs.
 * The app and the API must both do this before computing, or their totals can differ by a centavo.
 */
export function mergeSaleLines<
  T extends {
    productId: string;
    variantId?: string | null | undefined;
    quantity: number;
    unitPrice?: string | undefined;
    fullPrice?: boolean | undefined;
  },
>(items: T[]): T[] {
  const merged = new Map<string, T>();
  for (const item of items) {
    const key = `${item.productId}:${item.variantId ?? ''}:${item.fullPrice ? 'full' : ''}`;
    const existing = merged.get(key);
    if (!existing) {
      merged.set(key, { ...item });
      continue;
    }
    if (item.unitPrice && existing.unitPrice) {
      const value =
        moneyToMinor(existing.unitPrice) * thousandths(existing.quantity) +
        moneyToMinor(item.unitPrice) * thousandths(item.quantity);
      const quantity = thousandths(existing.quantity + item.quantity);
      existing.unitPrice =
        quantity > 0n ? minorToMoney(divideRounded(value, quantity)) : item.unitPrice;
    } else if (item.unitPrice) {
      existing.unitPrice = item.unitPrice;
    }
    existing.quantity += item.quantity;
  }
  return [...merged.values()];
}

/**
 * Amounts for a sale. VAT is computed on what the customer pays, after discounts.
 * Senior citizens, PWDs and solo parents pay no VAT, then get their discount off the VAT-free
 * price. Other ID discounts come off the price, and VAT is taken from what is left.
 * Lines marked fullPrice are for their companions and are charged as usual.
 */
export function computeSale(lines: SaleLine[], discount?: SaleMathDiscount): SaleAmounts {
  const rule = isStatutoryDiscount(discount?.type) ? STATUTORY_DISCOUNTS[discount.type] : null;
  // Only the VAT-exempt discounts change how VAT is worked out.
  const statutory = Boolean(rule?.vatExempt);
  const priced = lines.map((line) => {
    const covered = Boolean(rule) && !line.fullPrice;
    const exemptsVat = covered && statutory;
    const base = divideRounded(moneyToMinor(line.unitPrice) * thousandths(line.quantity), 1_000n);
    const rate = percentToHundredths(line.taxRate);
    const tax = divideRounded(base * rate, line.isTaxInclusive ? 10_000n + rate : 10_000n);
    const withoutVat = line.isTaxInclusive ? base - tax : base;
    // VAT that would be added on top is never charged to a senior, PWD or solo parent.
    const gross = exemptsVat || line.isTaxInclusive ? base : base + tax;
    const vatType: VatType =
      exemptsVat || (rate === 0n && !line.isZeroRated)
        ? 'exempt'
        : line.isZeroRated
          ? 'zero_rated'
          : 'vatable';
    return { rate, tax, withoutVat, gross, covered, vatType };
  });

  let amounts: SaleLineAmounts[];
  if (statutory) {
    const weights = priced.map((line) => (line.covered ? line.withoutVat : 0n));
    const exempt = weights.reduce((sum, weight) => sum + weight, 0n);
    const off = divideRounded(exempt * percentToHundredths(rule!.percent), 10_000n);
    const shares = allocate(off, weights);
    amounts = priced.map((line, index) => {
      const total = line.covered ? line.withoutVat - shares[index]! : line.gross;
      return {
        gross: line.gross,
        discount: line.gross - total,
        tax: line.covered ? 0n : line.tax,
        total,
        vatType: line.vatType,
        hasStatutoryDiscount: line.covered,
      };
    });
  } else {
    const weights = priced.map((line) => (rule && !line.covered ? 0n : line.gross));
    const gross = weights.reduce((sum, weight) => sum + weight, 0n);
    const off =
      discount?.type === 'fixed'
        ? moneyToMinor(discount.value)
        : discount?.type === 'percentage'
          ? divideRounded(gross * percentToHundredths(discount.value), 10_000n)
          : rule
            ? divideRounded(gross * percentToHundredths(rule.percent), 10_000n)
            : 0n;
    const shares = allocate(off, weights);
    amounts = priced.map((line, index) => {
      const share = shares[index]!;
      const total = line.gross - share;
      const tax =
        share === 0n
          ? line.tax
          : total > 0n
            ? divideRounded(total * line.rate, 10_000n + line.rate)
            : 0n;
      return {
        gross: line.gross,
        discount: share,
        tax,
        total,
        vatType: line.vatType,
        hasStatutoryDiscount: line.covered,
      };
    });
  }

  const sum = (pick: (line: SaleLineAmounts, index: number) => bigint) =>
    amounts.reduce((total, line, index) => total + pick(line, index), 0n);
  const total = sum((line) => line.total);
  const tax = sum((line) => line.tax);
  const discountTotal = sum((line) => line.discount);
  return {
    lines: amounts,
    gross: sum((line) => line.gross),
    subtotal: total - tax + discountTotal,
    discountTotal,
    vatExemption: priced.reduce(
      (all, line) => (line.covered && statutory ? all + line.gross - line.withoutVat : all),
      0n,
    ),
    tax,
    total,
    vatableSales: sum((line) => (line.vatType === 'vatable' ? line.total - line.tax : 0n)),
    vatExemptSales: sum((line, index) =>
      line.vatType !== 'exempt'
        ? 0n
        : line.hasStatutoryDiscount
          ? priced[index]!.withoutVat
          : line.total,
    ),
    zeroRatedSales: sum((line) => (line.vatType === 'zero_rated' ? line.total : 0n)),
  };
}

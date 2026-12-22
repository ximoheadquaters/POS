import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  computeSale,
  mergeSaleLines,
  minorToMoney,
  type OrganizationSettingsInput,
  type SaleAmounts,
  type SaleMathDiscount,
} from '@ximo/shared';
import type { CartItem } from '@/store/cart';
import { api } from './api';
import { expandCartItemsForApi, type SaleCartItem } from './combo-cart';

export type SavedSettings = OrganizationSettingsInput & { vatRegistered?: boolean };

export function useBusinessSettings() {
  return useQuery({
    queryKey: ['settings'],
    queryFn: () => api<SavedSettings>('/settings'),
    staleTime: 300_000,
  });
}

/** Prices as charged by a business that is not VAT-registered: nothing added, no VAT inside. */
export function withoutVat(items: CartItem[]): CartItem[] {
  const exempt = { taxRate: '0.00', isTaxInclusive: true, isZeroRated: false };
  return items.map((item) => ({
    ...item,
    product: {
      ...item.product,
      ...exempt,
      ...(item.product.comboComponents
        ? {
            comboComponents: item.product.comboComponents.map((component) => ({
              ...component,
              ...exempt,
            })),
          }
        : {}),
    },
  }));
}

/** The cart with the tax the business actually charges. Use it for every total. */
export function useTaxedItems(items: CartItem[]): CartItem[] {
  const vatRegistered = useBusinessSettings().data?.vatRegistered !== false;
  return useMemo(() => (vatRegistered ? items : withoutVat(items)), [items, vatRegistered]);
}

/**
 * Splits the cart for a senior or PWD discount. `covered` holds how many of each row the
 * discount is for, by row position. A missing row is covered in full.
 */
export function splitCovered(items: CartItem[], covered: Record<number, number>): SaleCartItem[] {
  return items.flatMap((item, index) => {
    const quantity = Math.min(item.quantity, Math.max(0, covered[index] ?? item.quantity));
    const rest = Math.round((item.quantity - quantity) * 1_000) / 1_000;
    return [
      ...(quantity > 0 ? [{ ...item, quantity }] : []),
      ...(rest > 0 ? [{ ...item, quantity: rest, fullPrice: true }] : []),
    ];
  });
}

export function cartLines(items: SaleCartItem[]) {
  return mergeSaleLines(expandCartItemsForApi(items));
}

/** Same steps as the API checkout, so the amount paid always matches the amount due. */
export function cartAmounts(items: SaleCartItem[], discount?: SaleMathDiscount): SaleAmounts {
  return computeSale(
    cartLines(items).map((line) => ({
      unitPrice: line.unitPrice ?? '0.00',
      quantity: line.quantity,
      taxRate: line.taxRate,
      isTaxInclusive: line.isTaxInclusive,
      isZeroRated: line.isZeroRated,
      fullPrice: line.fullPrice,
    })),
    discount,
  );
}

export function payableTotal(amounts: SaleAmounts): string {
  return minorToMoney(amounts.total > 0n ? amounts.total : 0n);
}

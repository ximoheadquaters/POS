import { create } from 'zustand';
import { minorToMoney, moneyToMinor, type ProductUnit } from '@ximo/shared';
import type { ComboComponentLine } from '../lib/combo-cart';
import { appStorage } from '../lib/storage';

export interface CartProduct {
  id: string;
  name: string;
  sku: string;
  unit?: ProductUnit;
  unitKind?: 'discrete' | 'decimal';
  defaultStep?: number;
  baseUnit?: ProductUnit;
  variantId?: string | null;
  sellingUnitName?: string;
  unitsPerBase?: number;
  sellingUnits?: SellingUnit[];
  trackInventory?: boolean;
  categoryName?: string;
  barcodes?: string[];
  sellingPrice: string;
  taxRate: string;
  isTaxInclusive: boolean;
  isZeroRated?: boolean;
  status?: string;
  availableQuantity?: number | null;
  baseAvailableQuantity?: number | null;
  /** When true, live catalog sync must not overwrite sellingPrice (combo allocations). */
  priceLocked?: boolean;
  promoId?: string;
  promoName?: string;
  /** Single cart row representing a promo combo bundle. */
  isComboBundle?: boolean;
  comboComponents?: ComboComponentLine[];
}

export interface SellingUnit {
  variantId: string;
  name: string;
  sku: string;
  unit: ProductUnit;
  unitKind?: 'discrete' | 'decimal';
  defaultStep?: number;
  unitsPerBase: number;
  cost?: string;
  sellingPrice: string;
  barcodes?: string[];
}

export interface CartItem {
  product: CartProduct;
  quantity: number;
}

interface CartState {
  items: CartItem[];
  customerId: string | null;
  /** Display only; not saved with the cart. */
  customerName: string | null;
  hydrated: boolean;
  hydrate(): Promise<void>;
  add(product: CartProduct): void;
  /** Add an exact quantity (combo bundles). Merges with weighted-average price when needed. */
  addQuantity(product: CartProduct, quantity: number): void;
  setQuantity(productId: string, quantity: number): void;
  syncProducts(products: CartProduct[]): void;
  remove(productId: string): void;
  setCustomer(customerId: string | null, name?: string): void;
  replaceCart(items: CartItem[], customerId?: string | null): void;
  clear(): void;
}

const CART_KEY = 'ximo.cart.v1';

export function quantityStep(product: Pick<CartProduct, 'unit' | 'defaultStep'>): number {
  if (product.defaultStep) return product.defaultStep;
  if (product.unit === 'kg' || product.unit === 'l') return 0.1;
  if (product.unit === 'g' || product.unit === 'ml') return 100;
  return 1;
}

export function cartProductKey(product: Pick<CartProduct, 'id' | 'variantId'>): string {
  return `${product.id}:${product.variantId ?? 'base'}`;
}

function matchesCartKey(product: CartProduct, key: string): boolean {
  return (
    cartProductKey(product) === key ||
    ((product.variantId === null || product.variantId === undefined) && product.id === key)
  );
}

export function selectSellingUnit(product: CartProduct, sellingUnit?: SellingUnit): CartProduct {
  if (!sellingUnit) {
    return {
      ...product,
      baseUnit: product.baseUnit ?? product.unit,
      variantId: null,
      sellingUnitName: undefined,
      unitsPerBase: 1,
      baseAvailableQuantity: product.baseAvailableQuantity ?? product.availableQuantity,
    };
  }
  const convertedAvailability =
    typeof product.availableQuantity === 'number'
      ? product.availableQuantity / sellingUnit.unitsPerBase
      : product.availableQuantity;
  const availableQuantity =
    typeof convertedAvailability === 'number'
      ? isDiscreteUnit(sellingUnit.unit, sellingUnit.unitKind)
        ? Math.floor(convertedAvailability)
        : normalizeQuantity(convertedAvailability)
      : convertedAvailability;
  return {
    ...product,
    sku: sellingUnit.sku,
    unit: sellingUnit.unit,
    unitKind: sellingUnit.unitKind,
    defaultStep: sellingUnit.defaultStep,
    baseUnit: product.baseUnit ?? product.unit,
    variantId: sellingUnit.variantId,
    sellingUnitName: sellingUnit.name,
    unitsPerBase: sellingUnit.unitsPerBase,
    sellingPrice: sellingUnit.sellingPrice,
    barcodes: sellingUnit.barcodes,
    availableQuantity,
    baseAvailableQuantity: product.baseAvailableQuantity ?? product.availableQuantity,
  };
}

export function normalizeQuantity(quantity: number): number {
  return Math.round(quantity * 1_000) / 1_000;
}

export function isDiscreteUnit(unit?: ProductUnit, kind?: 'discrete' | 'decimal'): boolean {
  if (kind) return kind === 'discrete';
  return (
    unit === 'piece' ||
    unit === 'serving' ||
    unit === 'box' ||
    unit === 'pack' ||
    unit === 'bottle' ||
    unit === 'can'
  );
}

function quantityToThousandths(quantity: number): bigint {
  return BigInt(Math.round(quantity * 1_000));
}

function multiplyMoneyByQuantity(money: string, quantity: number): bigint {
  const scaled = moneyToMinor(money) * quantityToThousandths(quantity);
  return (scaled + 500n) / 1_000n;
}

async function saveCart(state: Pick<CartState, 'items' | 'customerId'>): Promise<void> {
  await appStorage.setItem(
    CART_KEY,
    JSON.stringify({ items: state.items, customerId: state.customerId }),
  );
}

export const useCartStore = create<CartState>((set, get) => ({
  items: [],
  customerId: null,
  customerName: null,
  hydrated: false,
  async hydrate() {
    const stored = await appStorage.getItem(CART_KEY);
    if (!stored) {
      set({ hydrated: true });
      return;
    }
    try {
      const value = JSON.parse(stored) as Pick<CartState, 'items' | 'customerId'>;
      set({ items: value.items ?? [], customerId: value.customerId ?? null, hydrated: true });
    } catch {
      await appStorage.removeItem(CART_KEY);
      set({ hydrated: true });
    }
  },
  add(product) {
    set((state) => {
      const key = cartProductKey(product);
      const existing = state.items.find((item) => cartProductKey(item.product) === key);
      const step = quantityStep(product);
      return {
        items: existing
          ? state.items.map((item) =>
              cartProductKey(item.product) === key
                ? { ...item, quantity: normalizeQuantity(item.quantity + step) }
                : item,
            )
          : [...state.items, { product, quantity: step }],
      };
    });
    void saveCart(get());
  },
  addQuantity(product, quantity) {
    const addQty = normalizeQuantity(quantity);
    if (addQty <= 0) return;
    set((state) => {
      const key = cartProductKey(product);
      const existing = state.items.find((item) => cartProductKey(item.product) === key);
      if (!existing) {
        return { items: [...state.items, { product, quantity: addQty }] };
      }
      const nextQty = normalizeQuantity(existing.quantity + addQty);
      const nextThousandths = quantityToThousandths(nextQty);
      const oldTotal =
        moneyToMinor(existing.product.sellingPrice) * quantityToThousandths(existing.quantity);
      const addTotal = moneyToMinor(product.sellingPrice) * quantityToThousandths(addQty);
      const nextPrice =
        nextThousandths > 0n
          ? minorToMoney((oldTotal + addTotal + nextThousandths / 2n) / nextThousandths)
          : product.sellingPrice;
      return {
        items: state.items.map((item) =>
          cartProductKey(item.product) === key
            ? {
                ...item,
                quantity: nextQty,
                product: {
                  ...item.product,
                  ...product,
                  sellingPrice: nextPrice,
                  priceLocked: Boolean(item.product.priceLocked || product.priceLocked),
                  isComboBundle: Boolean(item.product.isComboBundle || product.isComboBundle),
                  comboComponents: product.comboComponents ?? item.product.comboComponents,
                  promoId: product.promoId ?? item.product.promoId,
                  promoName: product.promoName ?? item.product.promoName,
                },
              }
            : item,
        ),
      };
    });
    void saveCart(get());
  },
  setQuantity(productId, quantity) {
    const normalized = normalizeQuantity(quantity);
    set((state) => ({
      items:
        normalized <= 0
          ? state.items.filter((item) => !matchesCartKey(item.product, productId))
          : state.items.map((item) =>
              matchesCartKey(item.product, productId) ? { ...item, quantity: normalized } : item,
            ),
    }));
    void saveCart(get());
  },
  syncProducts(products) {
    const latest = new Map(products.map((product) => [product.id, product]));
    set((state) => ({
      items: state.items.map((item) => {
        if (item.product.isComboBundle) return item;
        const product = latest.get(item.product.id);
        if (!product) return item;
        const unit = product.sellingUnits?.find(
          (sellingUnit) => sellingUnit.variantId === item.product.variantId,
        );
        const lockedPrice = item.product.sellingPrice;
        const priceLocked = item.product.priceLocked;
        const promoId = item.product.promoId;
        const promoName = item.product.promoName;
        const synced = selectSellingUnit({ ...item.product, ...product }, unit);
        return {
          ...item,
          product: {
            ...synced,
            ...(priceLocked
              ? { sellingPrice: lockedPrice, priceLocked: true, promoId, promoName }
              : {}),
          },
        };
      }),
    }));
    void saveCart(get());
  },
  remove(productId) {
    set((state) => ({
      items: state.items.filter((item) => !matchesCartKey(item.product, productId)),
    }));
    void saveCart(get());
  },
  setCustomer(customerId, name) {
    set({ customerId, customerName: name ?? null });
    void saveCart(get());
  },
  replaceCart(items, customerId) {
    set({ items, customerId: customerId ?? null, customerName: null });
    void saveCart(get());
  },
  clear() {
    set({ items: [], customerId: null, customerName: null });
    void appStorage.removeItem(CART_KEY);
  },
}));

export function cartSubtotal(items: CartItem[]): string {
  return minorToMoney(
    items.reduce(
      (sum, item) => sum + multiplyMoneyByQuantity(item.product.sellingPrice, item.quantity),
      0n,
    ),
  );
}

export function cartLineTotal(item: CartItem): string {
  return minorToMoney(multiplyMoneyByQuantity(item.product.sellingPrice, item.quantity));
}

export function hasCartStockConflict(items: CartItem[]): boolean {
  const consumed = new Map<string, number>();
  const available = new Map<string, number>();
  for (const item of items) {
    if (item.product.isComboBundle && item.product.comboComponents?.length) {
      for (const component of item.product.comboComponents) {
        if (component.trackInventory === false) continue;
        consumed.set(
          component.productId,
          (consumed.get(component.productId) ?? 0) +
            component.quantityPerBundle * item.quantity * (component.unitsPerBase ?? 1),
        );
        if (typeof component.availableQuantity === 'number') {
          available.set(component.productId, component.availableQuantity);
        }
      }
      continue;
    }
    if (item.product.trackInventory === false) continue;
    consumed.set(
      item.product.id,
      (consumed.get(item.product.id) ?? 0) + item.quantity * (item.product.unitsPerBase ?? 1),
    );
    const baseAvailable =
      item.product.baseAvailableQuantity ??
      (typeof item.product.availableQuantity === 'number'
        ? item.product.availableQuantity * (item.product.unitsPerBase ?? 1)
        : null);
    if (typeof baseAvailable === 'number') available.set(item.product.id, baseAvailable);
  }
  return [...consumed].some(
    ([productId, quantity]) =>
      typeof available.get(productId) === 'number' && quantity > available.get(productId)!,
  );
}

function percentHundredths(value: string): bigint {
  const [whole = '0', fraction = ''] = value.split('.');
  return BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0'));
}

export function cartTotal(items: CartItem[], fixedDiscount = '0.00'): string {
  const total = items.reduce((sum, item) => {
    const base = multiplyMoneyByQuantity(item.product.sellingPrice, item.quantity);
    if (item.product.isTaxInclusive) return sum + base;
    const rate = percentHundredths(item.product.taxRate);
    const tax = (base * rate + 5_000n) / 10_000n;
    return sum + base + tax;
  }, 0n);
  const discounted = total - moneyToMinor(fixedDiscount);
  return minorToMoney(discounted > 0n ? discounted : 0n);
}

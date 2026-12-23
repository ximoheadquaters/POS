import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  FlatList,
  Keyboard,
  Modal,
  Platform,
  Pressable,
  View,
  useWindowDimensions,
} from 'react-native';
import { Text, TextInput } from '@/components/text';
import { KeyboardSafeScrollView as ScrollView } from '@/components/keyboard-safe';
import { router, useFocusEffect } from 'expo-router';
import { navigateOnce } from '@/lib/navigation';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Feather from '@/components/icon';
import { type POSBarcodeItem } from '@ximo/shared';
import { api } from '@/lib/api';
import { formatMoney } from '@/lib/format';
import { useIosAlert, appAlert } from '@/providers/ios-alert';
import { liveDataQueryOptions } from '@/lib/live-data';
import {
  cartComponentQuantities,
  comboCartBundle,
  comboIncludesLabel,
  comboSoldOut,
  expandCartItemsForApi,
  type PosComboPromotion,
} from '@/lib/combo-cart';
import { evaluateCartPromotions, type PromotionRule } from '@/lib/promo-evaluator';
import { fetchPosCombos } from '@/lib/pos-combos';
import { findExactScannedProduct, normalizeBarcode } from '@/lib/product-scan';
import { useBarcodeScanner } from '@/hooks/use-barcode-scanner';
import { CustomerPicker } from '@/components/customer-picker';
import { ProductTile } from '@/components/product-tile';
import { useTaxedItems } from '@/lib/sale-total';
import { cartVat } from '@/lib/sell-display';
import { Button, EmptyState, ErrorState, Field, LoadingState, Screen } from '@/components/ui';
import { QuantityInput } from '@/components/quantity-input';
import { getHardwareDriver } from '@/hardware/registry';
import { useSession } from '@/providers/session';
import {
  cartLineTotal,
  cartProductKey,
  cartSubtotal,
  cartTotal,
  hasCartStockConflict,
  quantityStep,
  selectSellingUnit,
  useCartStore,
  type CartProduct,
  type SellingUnit,
} from '@/store/cart';

type PosRow =
  | { kind: 'product'; key: string; product: CartProduct }
  | { kind: 'combo'; key: string; promo: PosComboPromotion };
import { useBranchStore } from '@/store/branch';
import { useShiftStore } from '@/store/shift';
import { useConnectivityStore } from '@/store/connectivity';

function SellingUnitModal({
  product,
  onClose,
  onSelect,
}: {
  product: CartProduct | null;
  onClose(): void;
  onSelect(unit?: SellingUnit): void;
}) {
  if (!product) return null;
  const options: Array<SellingUnit | undefined> = [undefined, ...(product.sellingUnits ?? [])];
  return (
    <Modal visible transparent animationType="fade" onRequestClose={onClose}>
      <Pressable className="flex-1 justify-end bg-black/35" onPress={onClose}>
        <Pressable
          className="rounded-t-3xl bg-white p-5 pb-10"
          onPress={(event) => event.stopPropagation()}
        >
          <View className="mb-4 flex-row items-center">
            <View className="flex-1">
              <Text className="text-lg font-semibold text-slate-900">{product.name}</Text>
              <Text className="mt-1 text-sm text-slate-500">Choose how this item is sold</Text>
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Close unit selection"
              onPress={onClose}
              className="h-10 w-10 items-center justify-center rounded-full bg-slate-100"
            >
              <Feather name="x" size={18} color="#6B6158" />
            </Pressable>
          </View>
          <View className="gap-2">
            {options.map((unit) => {
              const selected = selectSellingUnit(product, unit);
              const available = selected.availableQuantity;
              const disabled = typeof available === 'number' && available < quantityStep(selected);
              return (
                <Pressable
                  key={unit?.variantId ?? 'base'}
                  accessibilityRole="button"
                  disabled={disabled}
                  onPress={() => onSelect(unit)}
                  className={`flex-row items-center rounded-2xl border border-slate-200 p-4 ${
                    disabled ? 'opacity-40' : 'active:border-brand-400 active:bg-brand-50'
                  }`}
                >
                  <View className="flex-1">
                    <Text className="font-medium text-slate-900">
                      {unit?.name ?? `Per ${product.unit ?? 'piece'}`}
                    </Text>
                    <Text className="mt-1 text-xs text-slate-500">
                      {unit
                        ? `${unit.unitsPerBase} ${product.unit ?? 'piece'} per ${unit.unit}`
                        : `Deducts 1 ${product.unit ?? 'piece'}`}
                    </Text>
                    {typeof available === 'number' ? (
                      <Text className="mt-1 text-xs text-slate-400">
                        {available} {selected.unit} available
                      </Text>
                    ) : null}
                  </View>
                  <Text className="font-semibold text-brand-700">
                    {formatMoney(selected.sellingPrice)}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

export default function PosScreen() {
  const { width } = useWindowDimensions();
  // The cart panel needs enough room for both the product list and checkout controls.
  // Portrait tablets use the focused mobile flow instead of a cramped split view.
  const isTablet = width >= 1024;
  const productColumns = width >= 1600 ? 5 : width >= 1200 ? 4 : width >= 700 ? 3 : 2;
  const { currentUser } = useSession();
  const inputRef = useRef<TextInput>(null);
  const debounceTimerRef = useRef<NodeJS.Timeout | null>(null);
  const [search, setSearch] = useState('');
  const [debounced, setDebounced] = useState('');
  const [category, setCategory] = useState('All');
  const [scanPending, setScanPending] = useState(false);
  const [unitProduct, setUnitProduct] = useState<CartProduct | null>(null);
  const queryClient = useQueryClient();
  const items = useCartStore((state) => state.items);
  const customerId = useCartStore((state) => state.customerId);
  const customerName = useCartStore((state) => state.customerName);
  const add = useCartStore((state) => state.add);
  const addQuantity = useCartStore((state) => state.addQuantity);
  const setQuantity = useCartStore((state) => state.setQuantity);
  const clearCart = useCartStore((state) => state.clear);
  const syncProducts = useCartStore((state) => state.syncProducts);
  const branch = useBranchStore((state) => state.activeBranch);
  const promotionsEnabled = currentUser?.modules.includes('promotions') ?? false;
  const activeShift = useShiftStore((state) => state.activeShift);
  const hydrateShift = useShiftStore((state) => state.hydrate);
  const setActiveShift = useShiftStore((state) => state.setActive);
  const clearActiveShift = useShiftStore((state) => state.clear);

  const userId = currentUser?.id;
  const canReadRegisters = Boolean(
    currentUser?.permissions.some((permission) =>
      ['registers:read', 'shifts:open', 'shifts:close', 'cash:move'].includes(permission),
    ) && currentUser.modules.some((module) => module === 'registers' || module === 'pos'),
  );
  useFocusEffect(
    useCallback(() => {
      if (!branch?.id || !userId || !canReadRegisters) return;
      let cancelled = false;
      void (async () => {
        await hydrateShift();
        const registers = await api<
          Array<{
            id: string;
            name: string;
            activeShiftId?: string;
            activeCashierId?: string;
            shiftOpenedAt?: string;
          }>
        >(`/registers?branchId=${branch.id}`);
        if (cancelled) return;
        const mine = registers.find((register) => register.activeCashierId === userId);
        const stored = useShiftStore.getState().activeShift;
        if (
          mine?.activeShiftId &&
          (stored?.id !== mine.activeShiftId || stored.openedAt !== mine.shiftOpenedAt)
        ) {
          await setActiveShift({
            id: mine.activeShiftId,
            registerId: mine.id,
            registerName: mine.name,
            branchId: branch.id,
            openedAt: mine.shiftOpenedAt,
          });
        } else if (!mine && stored?.branchId === branch.id) {
          await clearActiveShift();
        }
      })().catch(() => undefined);
      return () => {
        cancelled = true;
      };
    }, [branch?.id, userId, canReadRegisters, hydrateShift, setActiveShift, clearActiveShift]),
  );
  const reservedByProduct = useConnectivityStore((state) => state.reservedByProduct);
  const isOnline = useConnectivityStore((state) => state.isOnline);
  const pendingSales = useConnectivityStore((state) => state.pendingSales);
  const [customerPickerVisible, setCustomerPickerVisible] = useState(false);
  const { showAlert } = useIosAlert();
  const [holdModalVisible, setHoldModalVisible] = useState(false);
  const [holdNote, setHoldNote] = useState('');

  const activePromotionsQuery = useQuery({
    queryKey: ['pos-active-promotions-rules', branch?.id],
    queryFn: async () => {
      if (!branch?.id) return [];
      return api<PromotionRule[]>(`/promotions/active-rules?branchId=${branch.id}`);
    },
    enabled: Boolean(
      branch?.id && promotionsEnabled && currentUser?.permissions.includes('sales:create'),
    ),
    staleTime: 30_000,
  });

  const activePromo = useMemo(
    () => evaluateCartPromotions(items, (activePromotionsQuery.data ?? []) as PromotionRule[]),
    [items, activePromotionsQuery.data],
  );

  const posSubtotal = useMemo(() => cartSubtotal(items), [items]);
  const taxedItems = useTaxedItems(items);
  const posTotal = useMemo(
    () => cartTotal(taxedItems, activePromo?.discountMoney || '0.00'),
    [taxedItems, activePromo],
  );

  const heldSalesQuery = useQuery({
    queryKey: ['pos-held-sales-count', branch?.id],
    queryFn: async () => {
      if (!branch?.id) return [];
      const res = await api<any[]>(`/sales/held?branchId=${branch.id}`);
      return Array.isArray(res) ? res : ((res as any)?.data ?? []);
    },
    enabled: Boolean(branch?.id),
    staleTime: 30_000,
  });
  const heldCount = heldSalesQuery.data?.length ?? 0;

  const canHold = currentUser?.modules.includes('held_sales') ?? false;

  const holdMutation = useMutation({
    mutationFn: () =>
      api<{ receiptNumber: string }>('/sales/hold', {
        method: 'POST',
        idempotencyKey: `hold-${Date.now()}-${Math.random().toString(36).slice(2)}`,
        body: JSON.stringify({
          branchId: branch?.id,
          registerId: activeShift?.registerId,
          shiftId: activeShift?.id,
          customerId: useCartStore.getState().customerId,
          note: holdNote.trim() || undefined,
          items: expandCartItemsForApi(items).map((item) => ({
            productId: item.productId,
            variantId: item.variantId ?? undefined,
            quantity: item.quantity,
            ...(item.unitPrice ? { unitPrice: item.unitPrice } : {}),
            ...(item.promoId ? { promoId: item.promoId } : {}),
          })),
        }),
      }),
    onSuccess: (data) => {
      setHoldModalVisible(false);
      setHoldNote('');
      clearCart();
      queryClient.invalidateQueries({ queryKey: ['pos-held-sales-count'] });
      queryClient.invalidateQueries({ queryKey: ['food-parked-sales'] });
      showAlert({
        title: 'Sale held',
        message: `Saved as ${data.receiptNumber}. Bring it back any time from held sales.`,
        type: 'success',
      });
    },
    onError: (error) =>
      showAlert({
        title: 'Could Not Hold Sale',
        message: error.message,
        type: 'error',
      }),
  });

  const voidCartMutation = useMutation({
    mutationFn: (itemsToVoid: typeof items) =>
      api<{ receiptNumber: string }>('/sales/void-cart', {
        method: 'POST',
        idempotencyKey: `void-${Date.now()}-${Math.random().toString(36).slice(2)}`,
        body: JSON.stringify({
          branchId: branch?.id,
          registerId: activeShift?.registerId,
          shiftId: activeShift?.id,
          customerId: useCartStore.getState().customerId,
          note: 'Cart cleared at POS',
          items: expandCartItemsForApi(itemsToVoid).map((item) => ({
            productId: item.productId,
            variantId: item.variantId ?? undefined,
            quantity: item.quantity,
            ...(item.unitPrice ? { unitPrice: item.unitPrice } : {}),
          })),
        }),
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['voided-held-sales'] });
    },
  });

  const handleClearCart = () => {
    if (items.length > 0 && branch?.id) {
      voidCartMutation.mutate(items);
    }
    clearCart();
    focusInput();
  };

  const focusInput = () => {
    if (Platform.OS !== 'web') {
      inputRef.current?.blur();
      Keyboard.dismiss();
      return;
    }
    setTimeout(() => {
      inputRef.current?.focus();
    }, 50);
  };

  const handleSearchChange = (text: string) => {
    setSearch(text);
    if (debounceTimerRef.current) {
      clearTimeout(debounceTimerRef.current);
    }
    debounceTimerRef.current = setTimeout(() => {
      setDebounced(text.trim());
    }, 300);
  };

  // Do not focus search on arrival; scanner input still focuses it through the global key listener below.
  useEffect(() => {
    return () => {
      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current);
      }
    };
  }, []);

  // Global key listener for web / desktop hardware barcode scanners
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof window === 'undefined') return;

    const handleKeyDown = (e: KeyboardEvent) => {
      const activeEl = document.activeElement;
      const isInputFocused =
        activeEl &&
        (activeEl.tagName === 'INPUT' ||
          activeEl.tagName === 'TEXTAREA' ||
          activeEl.getAttribute('contenteditable') === 'true');

      if (isInputFocused || unitProduct !== null) return;
      if (e.ctrlKey || e.altKey || e.metaKey || e.key === 'Tab' || e.key === 'Escape') return;

      inputRef.current?.focus();
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [unitProduct]);

  const query = useInfiniteQuery({
    queryKey: ['pos-products', branch?.id, debounced],
    initialPageParam: 1,
    enabled: Boolean(branch),
    queryFn: ({ pageParam }) =>
      api<CartProduct[]>(
        `/products?usage=pos&branchId=${branch!.id}&page=${pageParam}&pageSize=30${debounced ? `&search=${encodeURIComponent(debounced)}` : ''}`,
      ),
    getNextPageParam: (lastPage, allPages) =>
      lastPage.length === 30 ? allPages.length + 1 : undefined,
    ...liveDataQueryOptions,
  });
  const promotionsQuery = useQuery({
    queryKey: ['pos-promotions', branch?.id, debounced],
    enabled: Boolean(branch),
    queryFn: () => fetchPosCombos(branch!.id, debounced || undefined),
    ...liveDataQueryOptions,
  });
  const products = useMemo(() => query.data?.pages.flat() ?? [], [query.data]);
  const availableProducts = useMemo(
    () =>
      products.map((product) => {
        const reserved = reservedByProduct[product.id] ?? 0;
        return typeof product.availableQuantity === 'number'
          ? { ...product, availableQuantity: Math.max(0, product.availableQuantity - reserved) }
          : product;
      }),
    [products, reservedByProduct],
  );
  const combos = useMemo(() => {
    const rows = promotionsQuery.data ?? [];
    return rows.map((promo) => ({
      ...promo,
      components: promo.components.map((component) => {
        const reserved = reservedByProduct[component.id] ?? 0;
        return typeof component.availableQuantity === 'number'
          ? {
              ...component,
              availableQuantity: Math.max(0, component.availableQuantity - reserved),
            }
          : component;
      }),
    }));
  }, [promotionsQuery.data, reservedByProduct]);
  const categories = useMemo(() => {
    const names = [
      'All',
      ...(combos.length ? ['Combos'] : []),
      ...Array.from(
        new Set(
          availableProducts
            .map((product) => product.categoryName)
            .filter((name): name is string => Boolean(name)),
        ),
      ),
    ];
    return names;
  }, [availableProducts, combos.length]);
  const visibleRows = useMemo((): PosRow[] => {
    const comboRows: PosRow[] = combos.map((promo) => ({
      kind: 'combo',
      key: `combo:${promo.id}`,
      promo,
    }));
    const productRows: PosRow[] = availableProducts.map((product) => ({
      kind: 'product',
      key: product.id,
      product,
    }));
    if (category === 'Combos') return comboRows;
    if (category === 'All') return [...comboRows, ...productRows];
    return productRows.filter(
      (row) => row.kind === 'product' && row.product.categoryName === category,
    );
  }, [availableProducts, category, combos]);
  const cartQuantities = useMemo(() => cartComponentQuantities(items), [items]);
  const hasStockConflict = hasCartStockConflict(items);
  const scannerEnabled = currentUser?.modules.includes('barcode_scanner') ?? false;
  const customerDisplayEnabled = currentUser?.modules.includes('customer_display') ?? false;

  async function handleBarcodeScan(scannedValue: string) {
    const barcode = normalizeBarcode(scannedValue);
    if (!barcode || !branch) return;

    setScanPending(true);
    try {
      const item = await api<POSBarcodeItem>(
        `/pos/barcodes/${encodeURIComponent(barcode)}?branchId=${branch.id}`,
      );

      const cartProduct: CartProduct = {
        id: item.productId,
        name: item.productName,
        sku: item.barcode,
        unit: item.sellingUnitCode,
        sellingPrice: item.unitPrice,
        taxRate: item.taxRate ?? '0.00',
        isTaxInclusive: item.isTaxInclusive ?? true,
        isZeroRated: item.isZeroRated,
        unitsPerBase: item.baseUnitsPerSellingUnit,
        availableQuantity: item.currentStock ? parseFloat(item.currentStock) : undefined,
        variantId: item.productVariantId ?? undefined,
        sellingUnits: [],
      };

      const sellingUnit: SellingUnit | undefined = item.productVariantId
        ? {
            variantId: item.productVariantId,
            name: item.sellingUnitName,
            sku: item.barcode,
            unit: item.sellingUnitCode,
            unitsPerBase: item.baseUnitsPerSellingUnit,
            sellingPrice: item.unitPrice,
            barcodes: [item.barcode],
          }
        : undefined;

      const cartItem = selectSellingUnit(cartProduct, sellingUnit);
      add(cartItem);

      showAlert({
        title: 'Item Added',
        message: `${item.productName} — 1 ${item.sellingUnitName} added to cart.`,
        type: 'success',
      });
    } catch (error: any) {
      const fallback = findExactScannedProduct(availableProducts, barcode);
      if (fallback) {
        add(fallback);
        showAlert({
          title: 'Item Added',
          message: `${fallback.name} added to cart.`,
          type: 'success',
        });
        return;
      }

      const msg = error?.message || 'No product is assigned to this barcode.';
      showAlert({
        title: 'Barcode Lookup',
        message:
          msg.includes('404') || msg.includes('NOT_FOUND')
            ? `No product is assigned to barcode "${barcode}".`
            : msg,
        type: 'error',
      });
    } finally {
      setScanPending(false);
    }
  }

  useBarcodeScanner({
    onScan: handleBarcodeScan,
    enabled: true,
  });

  useEffect(() => {
    syncProducts(availableProducts);
  }, [availableProducts, syncProducts]);

  useEffect(() => {
    if (!customerDisplayEnabled || !currentUser) return;
    const display = getHardwareDriver('customer_display');
    void display
      .status()
      .then((status) => {
        if (status.state !== 'ready') return;
        return display.show({
          itemCount: items.reduce((sum, item) => sum + item.quantity, 0),
          total: cartTotal(items),
          currency: currentUser.organization.currency,
        });
      })
      .catch(() => undefined);
  }, [customerDisplayEnabled, currentUser, items]);

  const addProduct = (product: CartProduct, sellingUnit?: SellingUnit) => {
    if (!sellingUnit && product.sellingUnits?.length) {
      setUnitProduct(product);
      return;
    }
    add(selectSellingUnit(product, sellingUnit));
    setUnitProduct(null);
    focusInput();
  };

  const addCombo = (promo: PosComboPromotion) => {
    if (comboSoldOut(promo, cartQuantities)) {
      showAlert({
        title: 'Not enough stock',
        message: `One or more items in “${promo.name}” are out of stock for this combo.`,
        type: 'error',
      });
      return;
    }
    addQuantity(comboCartBundle(promo), 1);
    focusInput();
  };

  const submitBarcode = async () => {
    const barcode = search.trim();
    if (!scannerEnabled || !barcode || scanPending) return;

    // Clear pending debounce timer so barcode scanning doesn't trigger product catalog search refetch
    if (debounceTimerRef.current) {
      clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }

    setScanPending(true);
    try {
      // Look up in loaded products first (fast local match, zero API calls, zero catalog refetch)
      const localMatch = findExactScannedProduct(availableProducts, barcode);
      let exact: CartProduct | null = localMatch ?? null;

      if (!exact) {
        exact = await api<CartProduct | null>(
          `/products/lookup?usage=pos&code=${encodeURIComponent(barcode)}&branchId=${branch!.id}`,
        );
      }

      if (!exact) {
        if (currentUser?.permissions.includes('products:manage')) {
          appAlert('New product', `Barcode ${barcode} is not in the catalogue. Add it now?`, [
            { text: 'Cancel', style: 'cancel' },
            {
              text: 'Add product',
              onPress: () =>
                navigateOnce({
                  pathname: '/product-form',
                  params: { barcode, addToCart: '1' },
                }),
            },
          ]);
        } else {
          appAlert(
            'Product not found',
            'Ask an owner or manager to add this barcode before selling it.',
          );
        }
        return;
      }
      if (exact.status === 'inactive') {
        appAlert('Product is inactive', 'Ask an owner or manager to reactivate this product.');
        return;
      }
      if (
        exact.availableQuantity !== null &&
        exact.availableQuantity !== undefined &&
        exact.availableQuantity <= 0
      ) {
        appAlert('Product is sold out', 'Stock changed on another register. Refreshing products.');
        await query.refetch();
        return;
      }
      const matchedSellingUnit = exact.sellingUnits?.find(
        (unit) => unit.sku === barcode || unit.barcodes?.includes(barcode),
      );
      const baseMatches = exact.sku === barcode || exact.barcodes?.includes(barcode);
      if (matchedSellingUnit) addProduct(exact, matchedSellingUnit);
      else if (baseMatches) addProduct({ ...exact, sellingUnits: [] });
      else addProduct(exact);

      setSearch('');
      if (debounced !== '') {
        setDebounced('');
      }
    } catch (error) {
      appAlert(
        'Could not scan product',
        error instanceof Error ? error.message : 'Please try again.',
      );
    } finally {
      setScanPending(false);
      focusInput();
    }
  };

  const itemCount = items.reduce((sum, item) => sum + item.quantity, 0);
  const vat = cartVat(taxedItems);
  const customerLabel = customerId ? (customerName ?? 'Customer linked') : 'Walk-in';
  // A linked customer stays visible after the feature is turned off, so it can still be removed.
  const showCustomer = Boolean(customerId) || (currentUser?.modules.includes('customers') ?? false);
  const synced = isOnline && !pendingSales;
  const syncLabel = !isOnline ? 'Offline' : pendingSales ? `${pendingSales} to sync` : 'Online';
  const shiftLabel = [
    branch?.name,
    activeShift?.registerName,
    !activeShift
      ? 'No open shift'
      : activeShift.openedAt && isTablet
        ? `Shift open since ${new Date(activeShift.openedAt).toLocaleString('en-US', {
            ...(new Date(activeShift.openedAt).toDateString() === new Date().toDateString()
              ? {}
              : { month: 'short', day: 'numeric' }),
            hour: 'numeric',
            minute: '2-digit',
          })}`
        : 'Shift open',
  ]
    .filter(Boolean)
    .join(' · ');

  const renderTile = (item: PosRow) => {
    if (item.kind === 'combo') {
      return (
        <ProductTile
          name={item.promo.name}
          price={item.promo.comboPrice}
          note="Bundle"
          quantity={items
            .filter((line) => line.product.isComboBundle && line.product.promoId === item.promo.id)
            .reduce((sum, line) => sum + line.quantity, 0)}
          disabled={comboSoldOut(item.promo, cartQuantities)}
          large={isTablet}
          accessibilityLabel={`Add combo ${item.promo.name} to sale`}
          onPress={() => addCombo(item.promo)}
        />
      );
    }
    const product = item.product;
    const quantity = cartQuantities.get(product.id) ?? 0;
    const available = product.availableQuantity;
    return (
      <ProductTile
        name={product.name}
        price={product.sellingPrice}
        available={available}
        quantity={quantity}
        disabled={typeof available === 'number' && (available <= 0 || quantity >= available)}
        large={isTablet}
        accessibilityLabel={`Add ${product.name} to sale`}
        onPress={() => addProduct(product)}
      />
    );
  };

  // Empty cells keep the last row's tiles the same width as the others.
  const tiles: Array<PosRow | null> = [...visibleRows];
  while (tiles.length % productColumns) tiles.push(null);

  return (
    <Screen>
      <SellingUnitModal
        product={unitProduct}
        onClose={() => {
          setUnitProduct(null);
          focusInput();
        }}
        onSelect={(unit) => {
          if (!unitProduct) return;
          add(selectSellingUnit(unitProduct, unit));
          setUnitProduct(null);
          focusInput();
        }}
      />
      <CustomerPicker
        visible={customerPickerVisible}
        onClose={() => setCustomerPickerVisible(false)}
      />
      <View className="flex-1 flex-row bg-slate-50">
        <View className="min-w-0 flex-1">
          <View
            className={`flex-row items-center gap-2.5 ${isTablet ? 'px-6 pt-5' : 'px-[18px] pt-4'}`}
          >
            <View className="min-w-0 flex-1">
              <Text className="text-[28px] font-bold tracking-tight text-slate-900">Sell</Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`${shiftLabel}. Open registers and shifts`}
                hitSlop={8}
                onPress={() => navigateOnce('/registers')}
              >
                <Text
                  numberOfLines={1}
                  className={`mt-0.5 text-slate-500 ${isTablet ? 'text-sm' : 'text-xs'}`}
                >
                  {shiftLabel}
                </Text>
              </Pressable>
            </View>
            {heldCount > 0 ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Open held sales, ${heldCount} saved`}
                hitSlop={8}
                onPress={() => navigateOnce('/food/parked-sales')}
                className="h-11 flex-row items-center gap-2 rounded-xl bg-white px-3.5 hover:bg-brand-50 active:bg-brand-50"
              >
                <Feather name="bookmark" size={18} color="#123B2A" />
                <Text className="text-sm font-semibold text-brand-700">{heldCount} held</Text>
              </Pressable>
            ) : null}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Connection: ${syncLabel}`}
              hitSlop={8}
              onPress={() => navigateOnce('/offline-sync')}
              className={`flex-row items-center rounded-full ${
                isTablet ? 'h-9 gap-2 px-3.5' : 'h-[30px] gap-1.5 px-2.5'
              } ${synced ? '' : 'bg-amber-50'}`}
            >
              <View
                className={`h-2 w-2 rounded-full ${synced ? 'bg-[#1B7048]' : 'bg-[#B45309]'}`}
              />
              <Text
                className={`font-semibold ${isTablet ? 'text-[13px]' : 'text-xs'} ${
                  synced ? 'text-brand-600' : 'text-amber-900'
                }`}
              >
                {isTablet && synced ? 'Online · synced' : syncLabel}
              </Text>
            </Pressable>
          </View>

          <View className={`${isTablet ? 'gap-4 px-6 pt-4' : 'gap-2.5 px-[18px] pt-2.5'}`}>
            <View
              className={`flex-row items-center border-2 border-white bg-white focus-within:border-brand-700 ${
                isTablet ? 'h-14 rounded-2xl pl-4 pr-2' : 'h-[52px] rounded-2xl pl-3.5 pr-1.5'
              }`}
            >
              <Feather name="search" size={22} color="#53655B" />
              <TextInput
                ref={inputRef}
                value={search}
                onChangeText={handleSearchChange}
                autoCapitalize="none"
                accessibilityLabel="Search item or scan barcode"
                placeholder={
                  !scannerEnabled
                    ? 'Search item'
                    : isTablet
                      ? 'Search item or scan barcode'
                      : 'Search or scan'
                }
                placeholderTextColor="#65756B"
                selectionColor="#123B2A"
                returnKeyType={scannerEnabled ? 'done' : 'search'}
                onSubmitEditing={() => void submitBarcode()}
                blurOnSubmit={false}
                style={{ outline: 'none' } as any}
                className="ml-2.5 h-full min-w-0 flex-1 bg-transparent text-base text-slate-900"
              />
              {scannerEnabled ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Scan product with camera"
                  hitSlop={6}
                  onPress={() =>
                    navigateOnce({ pathname: '/product-scan', params: { addToCart: '1' } })
                  }
                  className="h-10 min-w-10 flex-row items-center justify-center gap-2 rounded-xl px-2 hover:bg-slate-100 active:bg-slate-200"
                >
                  <Feather name="maximize" size={22} color="#3F4A43" />
                  {isTablet ? (
                    <Text className="text-xs font-semibold text-slate-500">
                      {scanPending ? 'Looking up…' : 'Scanner ready'}
                    </Text>
                  ) : null}
                </Pressable>
              ) : null}
            </View>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              className="grow-0"
              contentContainerClassName="gap-2"
            >
              {categories.map((name) => {
                const selected = name === category;
                return (
                  <Pressable
                    key={name}
                    accessibilityRole="button"
                    accessibilityState={{ selected }}
                    hitSlop={{ top: 4, bottom: 4 }}
                    onPress={() => {
                      setCategory(name);
                      focusInput();
                    }}
                    className={`shrink-0 items-center justify-center rounded-full ${
                      isTablet ? 'h-11 px-5' : 'h-10 px-4'
                    } ${selected ? 'bg-slate-900' : 'bg-slate-200 hover:bg-slate-300'}`}
                  >
                    <Text
                      numberOfLines={1}
                      className={`text-sm font-semibold ${
                        selected ? 'text-white' : 'text-slate-900'
                      }`}
                    >
                      {name}
                    </Text>
                  </Pressable>
                );
              })}
            </ScrollView>
          </View>

          <View className="flex-1">
            {query.isLoading ? (
              <LoadingState label="Loading products…" />
            ) : query.isError ? (
              <ErrorState message={query.error.message} retry={() => void query.refetch()} />
            ) : (
              <FlatList
                key={`products-${productColumns}`}
                data={tiles}
                numColumns={productColumns}
                columnWrapperClassName={'gap-2.5'}
                keyExtractor={(item, index) => item?.key ?? `empty-${index}`}
                onEndReached={() =>
                  category !== 'Combos' && query.hasNextPage && void query.fetchNextPage()
                }
                onEndReachedThreshold={0.4}
                contentContainerClassName={
                  isTablet ? 'gap-2.5 px-6 pb-6 pt-4' : 'gap-2.5 px-[18px] pb-4 pt-3'
                }
                ListEmptyComponent={
                  promotionsQuery.isError && (category === 'All' || category === 'Combos') ? (
                    <ErrorState
                      message={promotionsQuery.error.message}
                      retry={() => void promotionsQuery.refetch()}
                    />
                  ) : (
                    <EmptyState
                      title={category === 'Combos' ? 'No combos' : 'No items found'}
                      message={
                        category === 'Combos'
                          ? 'Create an active combo in Promotions and it will appear here.'
                          : 'Try a different search or category.'
                      }
                    />
                  )
                }
                renderItem={({ item }) =>
                  item ? (
                    renderTile(item)
                  ) : (
                    <View
                      className={`flex-1 border-2 border-transparent ${isTablet ? 'p-3.5' : 'p-3'}`}
                    />
                  )
                }
              />
            )}
          </View>

          {!isTablet && (!activeShift || items.length) ? (
            <View className="px-[18px] pb-3 pt-1.5">
              {hasStockConflict ? (
                <Text className="mb-2 rounded-xl bg-red-50 p-2.5 text-[13px] text-red-700">
                  Not enough stock for everything in this sale.
                </Text>
              ) : null}
              {!activeShift ? (
                <Pressable
                  accessibilityRole="button"
                  onPress={() => navigateOnce('/registers')}
                  className="h-[62px] items-center justify-center rounded-2xl bg-brand-700 active:bg-brand-800"
                >
                  <Text className="text-[17px] font-extrabold text-white">
                    Open a shift to sell
                  </Text>
                </Pressable>
              ) : (
                <View className="h-[62px] flex-row overflow-hidden rounded-2xl bg-lime">
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`View or change the ${itemCount} items in this sale`}
                    onPress={() => navigateOnce('/cart')}
                    className="h-full justify-center pl-[18px] pr-3 active:bg-black/10"
                  >
                    <View className="h-[30px] min-w-[30px] flex-row items-center justify-center gap-0.5 rounded-full bg-brand-700 px-2">
                      <Text className="text-sm font-extrabold text-white">{itemCount}</Text>
                      <Feather name="chevron-up" size={14} color="#FFFFFF" />
                    </View>
                  </Pressable>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`Charge ${formatMoney(posTotal)}`}
                    disabled={hasStockConflict}
                    onPress={() => navigateOnce('/payment')}
                    className={`h-full flex-1 flex-row items-center justify-between pr-[18px] active:bg-black/10 ${
                      hasStockConflict ? 'opacity-40' : ''
                    }`}
                  >
                    <Text className="text-lg font-bold text-slate-900">Charge</Text>
                    <Text className="text-[20px] font-extrabold text-slate-900">
                      {formatMoney(posTotal)}
                    </Text>
                  </Pressable>
                </View>
              )}
            </View>
          ) : null}
        </View>

        {isTablet ? (
          <View
            className="on-dark my-3 mr-3 overflow-hidden rounded-3xl bg-brand-700"
            style={{ width: width >= 1200 ? 380 : 330 }}
          >
            <View className="flex-row items-center justify-between gap-3 px-[22px] pb-3 pt-5">
              <Text className="text-[20px] font-bold text-white">Current sale</Text>
              {showCustomer ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Customer: ${customerLabel}. Change`}
                  hitSlop={4}
                  onPress={() => setCustomerPickerVisible(true)}
                  className="h-11 max-w-[180px] flex-row items-center gap-2 rounded-xl border border-white/20 px-3.5 hover:bg-white/10 active:bg-white/10"
                >
                  <Feather name="user" size={18} color="#FFFFFF" />
                  <Text numberOfLines={1} className="shrink text-sm font-semibold text-white">
                    {customerLabel}
                  </Text>
                </Pressable>
              ) : null}
            </View>
            <ScrollView className="flex-1" contentContainerClassName="px-[22px] pb-3">
              {!items.length ? (
                <View className="items-center py-16">
                  <Text className="text-[15px] font-semibold text-white">No items yet</Text>
                  <Text className="mt-1 text-center text-[13px] text-[#B9CCC1]">
                    Tap an item or scan a barcode.
                  </Text>
                </View>
              ) : (
                <>
                  {items.map((item) => {
                    const key = cartProductKey(item.product);
                    const name = item.product.isComboBundle
                      ? item.product.promoName || item.product.name
                      : item.product.name;
                    return (
                      <View
                        key={key}
                        className="flex-row items-center gap-2.5 border-b border-white/15 py-3.5"
                      >
                        <View className="min-w-0 flex-1">
                          <Text numberOfLines={2} className="text-[15px] font-semibold text-white">
                            {name}
                          </Text>
                          <Text numberOfLines={2} className="mt-0.5 text-[13px] text-[#B9CCC1]">
                            {item.product.isComboBundle
                              ? comboIncludesLabel(item.product.comboComponents)
                              : `${formatMoney(item.product.sellingPrice)} each`}
                          </Text>
                          {activePromo?.appliedProductIds.has(item.product.id) &&
                          !item.product.isComboBundle ? (
                            <Text className="mt-0.5 text-xs font-semibold text-lime">
                              {activePromo.name || 'Discount applied'}
                            </Text>
                          ) : null}
                        </View>
                        <View className="flex-row items-center rounded-xl border border-white/20">
                          <Pressable
                            accessibilityRole="button"
                            accessibilityLabel={`Less ${name}`}
                            hitSlop={4}
                            onPress={() =>
                              setQuantity(key, item.quantity - quantityStep(item.product))
                            }
                            className="h-11 w-9 items-center justify-center rounded-xl hover:bg-white/10 active:bg-white/10"
                          >
                            <Feather name="minus" size={18} color="#FFFFFF" />
                          </Pressable>
                          <QuantityInput
                            plain
                            onDark
                            product={item.product}
                            quantity={item.quantity}
                            onChange={(quantity) => setQuantity(key, quantity)}
                          />
                          <Pressable
                            accessibilityRole="button"
                            accessibilityLabel={`More ${name}`}
                            hitSlop={4}
                            onPress={() =>
                              setQuantity(key, item.quantity + quantityStep(item.product))
                            }
                            className="h-11 w-9 items-center justify-center rounded-xl hover:bg-white/10 active:bg-white/10"
                          >
                            <Feather name="plus" size={18} color="#FFFFFF" />
                          </Pressable>
                        </View>
                        <Text className="min-w-[64px] text-right text-[15px] font-bold text-white">
                          {formatMoney(cartLineTotal(item))}
                        </Text>
                      </View>
                    );
                  })}
                  {activeShift ? (
                    <Pressable
                      accessibilityRole="button"
                      disabled={hasStockConflict}
                      onPress={() =>
                        navigateOnce({ pathname: '/payment', params: { discount: '1' } })
                      }
                      className="mt-2 min-h-11 justify-center self-start"
                    >
                      <Text className="text-sm font-semibold text-lime">
                        + Add discount (Senior / PWD, %)
                      </Text>
                    </Pressable>
                  ) : null}
                </>
              )}
            </ScrollView>
            <View className="gap-1.5 px-[22px] pb-[22px] pt-4">
              <View className="flex-row justify-between">
                <Text className="text-sm text-[#B9CCC1]">
                  {itemCount} {itemCount === 1 ? 'item' : 'items'}
                </Text>
                <Text className="text-sm text-[#B9CCC1]">{formatMoney(posSubtotal)}</Text>
              </View>
              {activePromo ? (
                <View className="flex-row justify-between gap-3">
                  <Text numberOfLines={1} className="shrink text-[13px] text-lime">
                    {activePromo.name}
                  </Text>
                  <Text className="text-[13px] text-lime">
                    -{formatMoney(activePromo.discountMoney)}
                  </Text>
                </View>
              ) : null}
              {vat ? (
                <View className="flex-row justify-between">
                  <Text className="text-[13px] text-[#B9CCC1]">{vat.label}</Text>
                  <Text className="text-[13px] text-[#B9CCC1]">{formatMoney(vat.amount)}</Text>
                </View>
              ) : null}
              <View className="mt-1 flex-row items-baseline justify-between">
                <Text className="text-lg font-bold text-white">Total</Text>
                <Text className="text-[40px] font-bold leading-[48px] tracking-tighter text-white">
                  {formatMoney(posTotal)}
                </Text>
              </View>
              {hasStockConflict ? (
                <Text className="rounded-xl bg-red-50 p-2.5 text-[13px] text-red-700">
                  Not enough stock for everything in this sale.
                </Text>
              ) : null}
              <Pressable
                accessibilityRole="button"
                disabled={Boolean(activeShift) && (!items.length || hasStockConflict)}
                onPress={() => navigateOnce(activeShift ? '/payment' : '/registers')}
                className={`mt-2 h-16 items-center justify-center rounded-2xl bg-lime hover:opacity-90 active:opacity-80 ${
                  activeShift && (!items.length || hasStockConflict) ? 'opacity-40' : ''
                }`}
              >
                <Text className="text-[20px] font-bold text-slate-900">
                  {!activeShift
                    ? 'Open a shift to sell'
                    : items.length
                      ? `Charge ${formatMoney(posTotal)}`
                      : 'Charge'}
                </Text>
              </Pressable>
              <View className="mt-1 flex-row gap-2">
                {canHold ? (
                  <Pressable
                    accessibilityRole="button"
                    disabled={!items.length || !activeShift || holdMutation.isPending}
                    onPress={() => setHoldModalVisible(true)}
                    className={`h-12 flex-1 items-center justify-center rounded-2xl border border-white/20 hover:bg-white/10 active:bg-white/10 ${
                      !items.length || !activeShift ? 'opacity-40' : ''
                    }`}
                  >
                    <Text className="text-sm font-semibold text-white">
                      {holdMutation.isPending ? 'Holding…' : 'Hold sale'}
                    </Text>
                  </Pressable>
                ) : null}
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Clear sale"
                  disabled={!items.length}
                  onPress={handleClearCart}
                  className={`h-12 flex-1 items-center justify-center rounded-2xl border border-white/20 hover:bg-white/10 active:bg-white/10 ${
                    !items.length ? 'opacity-40' : ''
                  }`}
                >
                  <Text className="text-sm font-semibold text-white">Clear</Text>
                </Pressable>
              </View>
            </View>
          </View>
        ) : null}
      </View>

      <Modal
        visible={holdModalVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setHoldModalVisible(false)}
      >
        <View className="flex-1 items-center justify-center bg-black/40 p-5">
          <View className="w-full max-w-md rounded-3xl bg-white p-6">
            <Text className="text-lg font-extrabold text-slate-900">Hold this sale?</Text>
            <Text className="mb-4 mt-1 text-sm text-slate-500">
              Serve other customers first, then bring it back from the held sales button.
            </Text>
            <Field
              label="Name or note (optional)"
              value={holdNote}
              onChangeText={setHoldNote}
              placeholder="e.g. Customer went to get cash"
            />
            <View className="mt-2 flex-row gap-3">
              <View className="flex-1">
                <Button
                  title="Cancel"
                  variant="secondary"
                  disabled={holdMutation.isPending}
                  onPress={() => setHoldModalVisible(false)}
                />
              </View>
              <View className="flex-1">
                <Button
                  title={holdMutation.isPending ? 'Holding…' : 'Hold sale'}
                  disabled={holdMutation.isPending}
                  onPress={() => holdMutation.mutate()}
                />
              </View>
            </View>
          </View>
        </View>
      </Modal>
    </Screen>
  );
}

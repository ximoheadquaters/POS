import Feather from '@expo/vector-icons/Feather';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { router, useLocalSearchParams } from 'expo-router';
import { useDeferredValue, useEffect, useMemo, useState } from 'react';
import { Pressable, Text, TextInput, View } from 'react-native';
import { KeyboardSafeScrollView as ScrollView } from '@/components/keyboard-safe';
import { AppSidebarProvider } from '@/components/app-sidebar';
import { Button, ErrorState, Field, Header, LoadingState, Screen } from '@/components/ui';
import { api, ApiError } from '@/lib/api';
import { liveDataQueryOptions } from '@/lib/live-data';
import { pluralizeUnit } from '@/lib/unit-preview-helpers';
import { useBranchStore } from '@/store/branch';
import { useIosAlert } from '@/providers/ios-alert';

interface InventoryProduct {
  id: string;
  productId: string;
  name: string;
  sku: string;
  unit: string;
  quantity: number;
  portioningEnabled?: boolean;
  portioningVariantId?: string | null;
  sealedQuantity?: number;
  openedQuantity?: number;
  containerName?: string | null;
  containerUnit?: string | null;
  containerUnitsPerBase?: number | null;
}

type AdjustmentDirection = 'add' | 'deduct';
type InventoryPool = 'shared' | 'sealed' | 'opened';

function firstParam(value: string | string[] | undefined): string {
  return Array.isArray(value) ? (value[0] ?? '') : (value ?? '');
}

function formatQuantity(value: number): string {
  return new Intl.NumberFormat('en-PH', { maximumFractionDigits: 3 }).format(value);
}

function StockAdjustmentContent() {
  const params = useLocalSearchParams<{
    productId?: string | string[];
    name?: string | string[];
    sku?: string | string[];
    unit?: string | string[];
    quantity?: string | string[];
    portioningEnabled?: string | string[];
    sealedQuantity?: string | string[];
    openedQuantity?: string | string[];
    containerName?: string | string[];
    containerUnit?: string | string[];
    containerUnitsPerBase?: string | string[];
  }>();
  const routeProductId = firstParam(params.productId);
  const routeName = firstParam(params.name);
  const routeSku = firstParam(params.sku);
  const routeUnit = firstParam(params.unit) || 'unit';
  const routeQuantity = Number(firstParam(params.quantity));
  const routePortioningEnabled = firstParam(params.portioningEnabled) === '1';
  const routeSealedQuantity = Number(firstParam(params.sealedQuantity));
  const routeOpenedQuantity = Number(firstParam(params.openedQuantity));
  const routeContainerUnitsPerBase = Number(firstParam(params.containerUnitsPerBase));
  const branch = useBranchStore((state) => state.activeBranch);
  const [search, setSearch] = useState(routeName);
  const deferredSearch = useDeferredValue(search.trim());
  const [isChoosingProduct, setIsChoosingProduct] = useState(!routeProductId);
  const [selectedProduct, setSelectedProduct] = useState<InventoryProduct | null>(() =>
    routeProductId && routeName
      ? {
          id: routeProductId,
          productId: routeProductId,
          name: routeName,
          sku: routeSku,
          unit: routeUnit,
          quantity: Number.isFinite(routeQuantity) ? routeQuantity : Number.NaN,
          portioningEnabled: routePortioningEnabled,
          sealedQuantity: Number.isFinite(routeSealedQuantity) ? routeSealedQuantity : 0,
          openedQuantity: Number.isFinite(routeOpenedQuantity) ? routeOpenedQuantity : 0,
          containerName: firstParam(params.containerName) || null,
          containerUnit: firstParam(params.containerUnit) || null,
          containerUnitsPerBase: Number.isFinite(routeContainerUnitsPerBase)
            ? routeContainerUnitsPerBase
            : null,
        }
      : null,
  );
  const [direction, setDirection] = useState<AdjustmentDirection>('deduct');
  const [pool, setPool] = useState<InventoryPool>(routePortioningEnabled ? 'sealed' : 'shared');
  const [quantity, setQuantity] = useState('1');
  const [reasonChoice, setReasonChoice] = useState('');
  const [note, setNote] = useState('');
  const [containersToOpen, setContainersToOpen] = useState('1');
  const { showAlert } = useIosAlert();
  const client = useQueryClient();

  const productsQuery = useQuery({
    queryKey: ['inventory-adjustment-products', branch?.id, deferredSearch],
    enabled: Boolean(branch),
    queryFn: () => {
      const query = new URLSearchParams({
        branchId: branch!.id,
        page: '1',
        pageSize: '30',
      });
      if (deferredSearch) query.set('search', deferredSearch);
      return api<InventoryProduct[]>(`/inventory?${query.toString()}`);
    },
    ...liveDataQueryOptions,
  });

  useEffect(() => {
    if (!selectedProduct || Number.isFinite(selectedProduct.quantity)) return;
    const current = productsQuery.data?.find(
      (product) => product.productId === selectedProduct.productId,
    );
    if (current) setSelectedProduct(current);
  }, [productsQuery.data, selectedProduct]);

  const numericQuantity = Number(quantity.replace(',', '.'));
  const quantityDelta =
    direction === 'deduct' ? -Math.abs(numericQuantity) : Math.abs(numericQuantity);
  const hasValidQuantity = Number.isFinite(numericQuantity) && numericQuantity > 0;
  const displayUnit =
    pool === 'sealed'
      ? selectedProduct?.containerUnit || selectedProduct?.containerName || 'container'
      : selectedProduct?.unit || 'unit';
  const currentPoolQuantity = selectedProduct
    ? pool === 'sealed'
      ? Number(selectedProduct.sealedQuantity ?? 0)
      : pool === 'opened'
        ? Number(selectedProduct.openedQuantity ?? 0)
        : selectedProduct.quantity
    : Number.NaN;
  const projectedQuantity =
    selectedProduct && Number.isFinite(currentPoolQuantity) && hasValidQuantity
      ? currentPoolQuantity + quantityDelta
      : null;

  // The chosen reason and the note are saved together as one audit reason.
  const reason = [reasonChoice, note.trim()].filter(Boolean).join(': ');
  const stepQuantity = (change: number) => {
    const current = Number.isFinite(numericQuantity) ? numericQuantity : 0;
    setQuantity(String(Math.max(0, Math.round((current + change) * 1_000) / 1_000)));
  };

  const mutation = useMutation({
    mutationFn: () => {
      if (!branch || !selectedProduct) throw new Error('Select a product first');
      return api('/inventory/adjustments', {
        method: 'POST',
        body: JSON.stringify({
          branchId: branch.id,
          productId: selectedProduct.productId,
          quantityDelta,
          reason: reason.trim(),
          pool,
        }),
      });
    },
    onSuccess: async () => {
      await Promise.all([
        client.invalidateQueries({ queryKey: ['inventory', branch?.id] }),
        client.invalidateQueries({ queryKey: ['inventory-adjustment-products', branch?.id] }),
      ]);
      showAlert({
        title: 'Stock adjusted',
        message: `${selectedProduct?.name}: ${direction === 'deduct' ? 'removed' : 'added'} ${formatQuantity(Math.abs(quantityDelta))} ${pluralizeUnit(numericQuantity, displayUnit)}`,
        type: 'success',
      });
      router.replace('/(tabs)/inventory');
    },
    onError: (error) => {
      showAlert({
        title: 'Adjustment failed',
        message: error.message,
        type: 'error',
      });
    },
  });

  const openContainers = useMutation({
    mutationFn: () => {
      if (!branch || !selectedProduct) throw new Error('Select a product first');
      return api<{
        quantity: number;
        sealedQuantity: number;
        openedQuantity: number;
      }>('/inventory/open-portions', {
        method: 'POST',
        body: JSON.stringify({
          branchId: branch.id,
          productId: selectedProduct.productId,
          containerQuantity: Number(containersToOpen),
          reason: 'Opened for portioning',
        }),
      });
    },
    onSuccess: async (state) => {
      setSelectedProduct((current) =>
        current
          ? {
              ...current,
              quantity: state.quantity,
              sealedQuantity: state.sealedQuantity,
              openedQuantity: state.openedQuantity,
            }
          : current,
      );
      setContainersToOpen('1');
      await Promise.all([
        client.invalidateQueries({ queryKey: ['inventory', branch?.id] }),
        client.invalidateQueries({ queryKey: ['inventory-adjustment-products', branch?.id] }),
      ]);
      showAlert({
        title: 'Portion container opened',
        message: `Transferred sealed container into open stock.`,
        type: 'success',
      });
    },
    onError: (error) => {
      showAlert({
        title: 'Could not open container',
        message: error.message,
        type: 'error',
      });
    },
  });

  const commonReasons = useMemo(
    () =>
      direction === 'deduct'
        ? ['Damaged', 'Expired', 'Lost / stolen', 'Own use', 'Count fix']
        : ['Stock found', 'Count fix', 'Opening stock'],
    [direction],
  );

  const selectProduct = (product: InventoryProduct) => {
    setSelectedProduct(product);
    setPool(product.portioningEnabled ? 'sealed' : 'shared');
    setSearch(product.name);
    setIsChoosingProduct(false);
    setQuantity('1');
  };

  const changeDirection = (nextDirection: AdjustmentDirection) => {
    setDirection(nextDirection);
    setReasonChoice('');
  };

  const confirmAdjustment = () => {
    if (!selectedProduct || !hasValidQuantity) return;
    mutation.mutate();
  };

  const canSave =
    !mutation.isPending && Boolean(selectedProduct) && hasValidQuantity && reason.length >= 3;

  return (
    <Screen>
      <Header
        title="Adjust stock"
        subtitle={branch?.name}
        showBack
        backLabel="Stock"
        fallbackHref="/(tabs)/inventory"
      />

      <ScrollView keyboardShouldPersistTaps="handled" contentContainerClassName="px-4 pb-6 pt-2">
        <View className="w-full max-w-2xl self-center gap-3.5">
          <View className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
            {selectedProduct && !isChoosingProduct ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`${selectedProduct.name}. Change item`}
                onPress={() => {
                  setSearch('');
                  setIsChoosingProduct(true);
                }}
                className="flex-row items-center gap-3 p-3.5 active:bg-slate-50"
              >
                <View className="min-w-0 flex-1">
                  <Text className="text-xs font-semibold text-slate-500">Item</Text>
                  <Text className="mt-0.5 text-[17px] font-bold text-slate-900">
                    {selectedProduct.name}
                  </Text>
                  {Number.isFinite(selectedProduct.quantity) ? (
                    <Text className="mt-0.5 text-[13px] text-slate-500">
                      Now in stock:{' '}
                      {selectedProduct.portioningEnabled
                        ? `${formatQuantity(Number(selectedProduct.sealedQuantity ?? 0))} sealed ${selectedProduct.containerUnit || 'containers'} · ${formatQuantity(Number(selectedProduct.openedQuantity ?? 0))} ${selectedProduct.unit} opened`
                        : `${formatQuantity(selectedProduct.quantity)} ${pluralizeUnit(selectedProduct.quantity, selectedProduct.unit)}`}
                    </Text>
                  ) : null}
                </View>
                <Text className="text-sm font-semibold text-brand-700">Change</Text>
              </Pressable>
            ) : (
              <View className="p-4">
                <Field
                  label="Which item?"
                  placeholder="Search by name or SKU"
                  value={search}
                  onChangeText={setSearch}
                  autoCapitalize="none"
                  autoCorrect={false}
                />

                {productsQuery.isLoading ? (
                  <View className="h-32">
                    <LoadingState label="Loading stock…" />
                  </View>
                ) : productsQuery.isError ? (
                  <View className="min-h-36">
                    <ErrorState
                      message={productsQuery.error.message}
                      retry={() => void productsQuery.refetch()}
                    />
                  </View>
                ) : productsQuery.data?.length ? (
                  <ScrollView
                    nestedScrollEnabled
                    className="max-h-96 rounded-xl border border-slate-200"
                    contentContainerStyle={{ flexGrow: 0 }}
                  >
                    {productsQuery.data.map((product, index) => (
                      <Pressable
                        key={product.id}
                        accessibilityRole="button"
                        accessibilityLabel={`Select ${product.name}`}
                        onPress={() => selectProduct(product)}
                        className={`flex-row items-center p-3 active:bg-brand-50 ${
                          index > 0 ? 'border-t border-slate-100' : ''
                        }`}
                      >
                        <View className="flex-1 pr-3">
                          <Text className="text-sm font-medium text-slate-900">{product.name}</Text>
                          <Text className="mt-0.5 text-xs text-slate-500">
                            {product.sku || 'No SKU'} · {product.unit}
                          </Text>
                        </View>
                        <Text className="mr-2 text-xs font-semibold text-brand-700">
                          {product.portioningEnabled
                            ? `${formatQuantity(Number(product.sealedQuantity ?? 0))} sealed · ${formatQuantity(Number(product.openedQuantity ?? 0))} ${product.unit} open`
                            : `${formatQuantity(product.quantity)} in stock`}
                        </Text>
                        <Feather name="chevron-right" size={17} color="#1E5B3F" />
                      </Pressable>
                    ))}
                  </ScrollView>
                ) : (
                  <View className="items-center rounded-xl bg-slate-50 p-6">
                    <Text className="text-sm font-medium text-slate-700">No item found</Text>
                    <Text className="mt-1 text-center text-xs text-slate-500">
                      Try another name or SKU. Only items with stock tracking appear here.
                    </Text>
                  </View>
                )}
              </View>
            )}
          </View>

          {selectedProduct && !isChoosingProduct ? (
            <>
              {selectedProduct.portioningEnabled ? (
                <View className="flex-row gap-1.5 rounded-2xl bg-slate-200 p-1">
                  {(['sealed', 'opened'] as const).map((item) => {
                    const active = pool === item;
                    return (
                      <Pressable
                        key={item}
                        accessibilityRole="button"
                        accessibilityState={{ selected: active }}
                        onPress={() => {
                          setPool(item);
                          setQuantity('1');
                        }}
                        className={`min-h-11 flex-1 items-center justify-center rounded-xl ${active ? 'bg-white' : ''}`}
                      >
                        <Text
                          className={`text-sm ${active ? 'font-bold text-slate-900' : 'font-semibold text-slate-600'}`}
                        >
                          {item === 'sealed'
                            ? `Sealed ${selectedProduct.containerUnit || 'containers'}`
                            : `Opened ${selectedProduct.unit}`}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              ) : null}

              <View className="flex-row gap-1.5 rounded-2xl bg-slate-200 p-1">
                {(['deduct', 'add'] as const).map((item) => {
                  const active = direction === item;
                  return (
                    <Pressable
                      key={item}
                      accessibilityRole="button"
                      accessibilityState={{ selected: active }}
                      onPress={() => changeDirection(item)}
                      className={`min-h-[46px] flex-1 items-center justify-center rounded-xl ${active ? 'bg-white' : ''}`}
                    >
                      <Text
                        className={`text-[15px] ${active ? 'font-bold text-slate-900' : 'font-semibold text-slate-600'}`}
                      >
                        {item === 'deduct' ? 'Remove' : 'Add'}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>

              <View className="flex-row items-center justify-between rounded-2xl border border-slate-200 bg-white p-4">
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Less"
                  onPress={() => stepQuantity(-1)}
                  className="h-[60px] w-[60px] items-center justify-center rounded-2xl border border-slate-300 bg-white active:bg-slate-100"
                >
                  <Feather name="minus" size={24} color="#15211A" />
                </Pressable>
                <View className="min-w-0 flex-1 items-center px-2">
                  <TextInput
                    accessibilityLabel={`Quantity in ${displayUnit}`}
                    value={quantity}
                    onChangeText={setQuantity}
                    keyboardType="decimal-pad"
                    selectTextOnFocus
                    placeholder="0"
                    placeholderTextColor="#7A857D"
                    selectionColor="#1E5B3F"
                    style={{ paddingVertical: 0 }}
                    className="h-14 w-full text-center text-[42px] font-extrabold text-slate-900"
                  />
                  <Text
                    className={`text-center text-[13px] ${
                      projectedQuantity !== null && projectedQuantity < 0
                        ? 'font-semibold text-red-700'
                        : 'text-slate-500'
                    }`}
                  >
                    {hasValidQuantity ? pluralizeUnit(numericQuantity, displayUnit) : displayUnit}
                    {projectedQuantity !== null
                      ? ` · new stock ${formatQuantity(projectedQuantity)}`
                      : ''}
                  </Text>
                </View>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="More"
                  onPress={() => stepQuantity(1)}
                  className="h-[60px] w-[60px] items-center justify-center rounded-2xl bg-brand-50 active:bg-brand-100"
                >
                  <Feather name="plus" size={24} color="#1E5B3F" />
                </Pressable>
              </View>
              {projectedQuantity !== null && projectedQuantity < 0 ? (
                <Text className="text-[13px] font-medium text-red-700">
                  This goes below zero. It saves only if negative stock is allowed in Settings.
                </Text>
              ) : null}

              <View className="gap-2">
                <Text className="text-[13px] font-bold uppercase text-slate-500">Why?</Text>
                <View className="flex-row flex-wrap gap-2">
                  {commonReasons.map((item) => {
                    const active = reasonChoice === item;
                    return (
                      <Pressable
                        key={item}
                        accessibilityRole="button"
                        accessibilityState={{ selected: active }}
                        onPress={() => setReasonChoice(active ? '' : item)}
                        className={`min-h-11 items-center justify-center rounded-full border px-3.5 ${
                          active
                            ? 'border-brand-700 bg-brand-700'
                            : 'border-slate-300 bg-white active:bg-slate-100'
                        }`}
                      >
                        <Text
                          className={`text-sm ${active ? 'font-bold text-white' : 'font-semibold text-slate-900'}`}
                        >
                          {item}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              </View>

              <Field
                label={reasonChoice ? 'Note (optional)' : 'Note'}
                placeholder="e.g. Torn packs from delivery"
                value={note}
                onChangeText={setNote}
              />
            </>
          ) : null}

          {selectedProduct?.portioningEnabled ? (
            <View className="overflow-hidden rounded-2xl border border-amber-200 bg-white">
              <View className="flex-row items-center border-b border-amber-100 bg-amber-50 p-4">
                <View className="h-10 w-10 items-center justify-center rounded-xl bg-white">
                  <Feather name="unlock" size={17} color="#92400E" />
                </View>
                <View className="ml-3 flex-1">
                  <Text className="text-sm font-semibold text-amber-950">Open a sealed pack</Text>
                  <Text className="mt-1 text-xs leading-5 text-amber-800">
                    One {selectedProduct.containerUnit || 'container'} transfers{' '}
                    {formatQuantity(Number(selectedProduct.containerUnitsPerBase ?? 0))}{' '}
                    {selectedProduct.unit} to opened stock. Total inventory and value do not change.
                  </Text>
                </View>
              </View>
              <View className="gap-3 p-4 sm:flex-row sm:items-end">
                <View className="flex-1">
                  <Field
                    label={`Sealed ${selectedProduct.containerUnit || 'containers'} to open`}
                    value={containersToOpen}
                    onChangeText={setContainersToOpen}
                    keyboardType="number-pad"
                    placeholder="1"
                  />
                </View>
                <View className="mb-3 sm:min-w-48">
                  <Button
                    title={openContainers.isPending ? 'Opening…' : 'Open pack'}
                    disabled={
                      openContainers.isPending ||
                      !Number.isInteger(Number(containersToOpen)) ||
                      Number(containersToOpen) <= 0 ||
                      Number(containersToOpen) > Number(selectedProduct.sealedQuantity ?? 0)
                    }
                    onPress={() =>
                      showAlert({
                        title: 'Open sealed stock?',
                        message: `Move ${containersToOpen} ${selectedProduct.containerUnit || 'container'} into opened ${selectedProduct.unit} stock?`,
                        type: 'warning',
                        buttons: [
                          { text: 'Cancel', style: 'cancel' },
                          {
                            text: 'Open stock',
                            style: 'default',
                            onPress: () => openContainers.mutate(),
                          },
                        ],
                      })
                    }
                  />
                </View>
              </View>
            </View>
          ) : null}
        </View>
      </ScrollView>
      {selectedProduct && !isChoosingProduct ? (
        <View className="border-t border-slate-200 bg-white px-4 pb-4 pt-3">
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ disabled: !canSave }}
            disabled={!canSave}
            onPress={confirmAdjustment}
            className={`min-h-14 w-full max-w-2xl items-center justify-center self-center rounded-2xl bg-brand-700 ${
              canSave ? 'active:bg-brand-800' : 'opacity-40'
            }`}
          >
            <Text className="text-[17px] font-extrabold text-white">
              {mutation.isPending
                ? 'Saving…'
                : !hasValidQuantity
                  ? 'Enter a quantity'
                  : reason.length < 3
                    ? 'Pick a reason'
                    : direction === 'deduct'
                      ? `Remove ${formatQuantity(numericQuantity)} from stock`
                      : `Add ${formatQuantity(numericQuantity)} to stock`}
            </Text>
          </Pressable>
        </View>
      ) : null}
    </Screen>
  );
}

export default function StockAdjustmentScreen() {
  return (
    <AppSidebarProvider>
      <StockAdjustmentContent />
    </AppSidebarProvider>
  );
}

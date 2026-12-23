import { navigateOnce } from '@/lib/navigation';
import { useMemo, useState } from 'react';
import { FlatList, Pressable, View, useWindowDimensions } from 'react-native';
import { Text, TextInput } from '@/components/text';
import { KeyboardSafeScrollView as ScrollView } from '@/components/keyboard-safe';
import { router } from 'expo-router';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Feather from '@/components/icon';
import { api } from '@/lib/api';
import { formatDate, formatMoney } from '@/lib/format';
import { liveDataQueryOptions } from '@/lib/live-data';
import { useSession } from '@/providers/session';
import { useBranchStore } from '@/store/branch';
import { useCartStore, type CartProduct } from '@/store/cart';
import { useIosAlert } from '@/providers/ios-alert';
import { Button, EmptyState, ErrorState, Header, LoadingState, Screen } from '@/components/ui';

interface CompletedSale {
  id: string;
  receiptNumber: string;
  status: string;
  total: string;
  completedAt: string | null;
  cashierName: string;
  paymentMethods: Array<string | null>;
}

function completedSaleDetails(sale: CompletedSale): string {
  const paymentMethods = (sale.paymentMethods ?? []).filter((method): method is string =>
    Boolean(method),
  );
  return [sale.completedAt ? formatDate(sale.completedAt) : '', paymentMethods.join(' + ')]
    .filter(Boolean)
    .join(' · ');
}

function completedSaleMeta(sale: CompletedSale): string {
  return [sale.status?.replaceAll('_', ' '), sale.cashierName].filter(Boolean).join(' · ');
}

interface HeldSale {
  id: string;
  receiptNumber: string;
  status: string;
  total: string;
  note?: string | null;
  createdAt: string;
  customerId?: string | null;
  cashierName: string;
  customerName?: string | null;
  itemCount: number;
}

interface VoidedHeldSale {
  id: string;
  receiptNumber: string;
  total: string;
  note?: string | null;
  createdAt: string;
  cashierName: string;
  customerName?: string | null;
  itemCount: number;
  action?: 'sale.resumed' | 'sale.discarded' | 'sale.cleared' | null;
  closedAt?: string | null;
  closedBy?: string | null;
}

function voidedActionLabel(action: VoidedHeldSale['action']): string {
  if (action === 'sale.discarded') return 'Discarded';
  if (action === 'sale.resumed') return 'Resumed to cart';
  if (action === 'sale.cleared') return 'Cleared at POS';
  return 'Cleared at POS';
}

interface ResumedHeldSale {
  id: string;
  receiptNumber: string;
  customerId?: string | null;
  note?: string | null;
  items: Array<{
    productId: string;
    variantId?: string | null;
    productName: string;
    unitPrice: string;
    quantity: number;
    unit?: string;
    unitsPerBase?: number;
    taxRate?: string;
    isTaxInclusive?: boolean;
    isZeroRated?: boolean;
    sku: string;
    image?: string | null;
  }>;
}

export default function SalesHistoryScreen() {
  const { width } = useWindowDimensions();
  const phone = width < 640;
  const branch = useBranchStore((state) => state.activeBranch);
  const { currentUser } = useSession();
  const canHold = currentUser?.modules.includes('held_sales') ?? false;
  const { showAlert } = useIosAlert();
  const queryClient = useQueryClient();
  const [receiptSearch, setReceiptSearch] = useState('');
  const [receiptPeriod, setReceiptPeriod] = useState<'all' | 'today' | '7d'>('all');
  const [activeTab, setActiveTab] = useState<'completed' | 'held' | 'voided'>('completed');

  // Query completed sales
  const query = useInfiniteQuery({
    queryKey: ['sales', branch?.id],
    initialPageParam: 1,
    enabled: Boolean(branch) && activeTab === 'completed',
    queryFn: ({ pageParam }) =>
      api<CompletedSale[]>(`/sales?branchId=${branch!.id}&page=${pageParam}&pageSize=30`),
    getNextPageParam: (lastPage, pages) => (lastPage.length === 30 ? pages.length + 1 : undefined),
    ...liveDataQueryOptions,
  });

  // Query held sales
  const heldQuery = useQuery({
    queryKey: ['held-sales', branch?.id],
    enabled: Boolean(branch) && activeTab === 'held',
    queryFn: () => api<HeldSale[]>(`/sales/held${branch?.id ? `?branchId=${branch.id}` : ''}`),
    refetchInterval: 5000,
  });

  const voidedQuery = useInfiniteQuery({
    queryKey: ['voided-held-sales', branch?.id],
    initialPageParam: 1,
    enabled: Boolean(branch) && activeTab === 'voided',
    queryFn: ({ pageParam }) =>
      api<VoidedHeldSale[]>(
        `/sales/voided-holds?branchId=${branch!.id}&page=${pageParam}&pageSize=30`,
      ),
    getNextPageParam: (lastPage, pages) => (lastPage.length === 30 ? pages.length + 1 : undefined),
    ...liveDataQueryOptions,
  });

  // Resume held sale mutation
  const resumeMutation = useMutation({
    mutationFn: (heldSaleId: string) =>
      api<ResumedHeldSale>(`/sales/held/${heldSaleId}/resume?branchId=${branch!.id}`, {
        method: 'POST',
      }),
    onSuccess: (data) => {
      const cartItems = data.items.map((item) => {
        const product: CartProduct = {
          id: item.productId,
          variantId: item.variantId ?? null,
          name: item.productName,
          sku: item.sku || '',
          sellingPrice: item.unitPrice,
          taxRate: item.taxRate ?? '0.00',
          isTaxInclusive: item.isTaxInclusive ?? false,
          isZeroRated: item.isZeroRated,
          unit: (item.unit as any) ?? 'piece',
          unitsPerBase: item.unitsPerBase ?? 1,
        };
        return { product, quantity: item.quantity };
      });

      useCartStore.getState().replaceCart(cartItems, data.customerId ?? null);
      void queryClient.invalidateQueries({ queryKey: ['held-sales'] });
      void queryClient.invalidateQueries({ queryKey: ['voided-held-sales'] });
      showAlert({
        title: 'Order Resumed',
        message: `Restored ${data.receiptNumber} with ${data.items.length} items. Redirecting to checkout…`,
        type: 'success',
        buttons: [
          {
            text: 'Go to Checkout',
            onPress: () => navigateOnce('/(tabs)/pos'),
          },
        ],
      });
    },
    onError: (error) =>
      showAlert({ title: 'Could Not Resume Sale', message: error.message, type: 'error' }),
  });

  // Discard held sale mutation
  const discardMutation = useMutation({
    mutationFn: (heldSaleId: string) =>
      api(`/sales/held/${heldSaleId}?branchId=${branch!.id}`, { method: 'DELETE' }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['held-sales'] });
      void queryClient.invalidateQueries({ queryKey: ['voided-held-sales'] });
      showAlert({
        title: 'Held sale discarded',
        message: 'The held sale was removed.',
        type: 'info',
      });
    },
    onError: (error) =>
      showAlert({ title: 'Could Not Discard Order', message: error.message, type: 'error' }),
  });

  const sales = useMemo(() => query.data?.pages.flat() ?? [], [query.data]);
  // Presentation-only filtering of loaded receipts; pagination and requests stay unchanged.
  const displayedSales = sales.filter((sale) => {
    const matchesSearch = [sale.receiptNumber, sale.cashierName, ...(sale.paymentMethods ?? [])]
      .join(' ')
      .toLowerCase()
      .includes(receiptSearch.trim().toLowerCase());
    if (!matchesSearch || receiptPeriod === 'all') return matchesSearch;
    const from = new Date();
    from.setHours(0, 0, 0, 0);
    if (receiptPeriod === '7d') from.setDate(from.getDate() - 6);
    return Boolean(sale.completedAt && new Date(sale.completedAt) >= from);
  });
  const heldSales = heldQuery.data ?? [];
  const voidedSales = useMemo(() => voidedQuery.data?.pages.flat() ?? [], [voidedQuery.data]);

  return (
    <Screen>
      <Header title="Orders" subtitle={branch?.name} />

      {/* Tab Selector */}
      <View className={phone ? 'pb-1 pt-2' : 'pb-2 pt-3'}>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerClassName={phone ? 'px-3' : 'px-4'}
        >
          <View className="flex-row gap-1 rounded-2xl bg-slate-100 p-1">
            <Pressable
              accessibilityRole="button"
              onPress={() => setActiveTab('completed')}
              className={`min-h-11 ${phone ? 'min-w-28 px-2' : 'min-w-36 px-3'} flex-row items-center justify-center rounded-xl ${
                activeTab === 'completed' ? 'bg-white' : 'active:bg-slate-200/50'
              }`}
            >
              <Feather
                name="check-circle"
                size={15}
                color={activeTab === 'completed' ? '#123B2A' : '#53655B'}
              />
              <Text
                numberOfLines={1}
                className={`ml-1.5 ${phone ? 'text-[13px]' : 'text-sm'} ${activeTab === 'completed' ? 'font-bold text-slate-900' : 'font-medium text-slate-600'}`}
              >
                {phone ? 'Completed' : 'Completed Orders'}
              </Text>
            </Pressable>

            {canHold ? (
              <Pressable
                accessibilityRole="button"
                onPress={() => setActiveTab('held')}
                className={`min-h-11 ${phone ? 'min-w-28 px-2' : 'min-w-36 px-3'} flex-row items-center justify-center rounded-xl ${
                  activeTab === 'held' ? 'bg-white' : 'active:bg-slate-200/50'
                }`}
              >
                <Feather
                  name="pause-circle"
                  size={15}
                  color={activeTab === 'held' ? '#D97706' : '#53655B'}
                />
                <Text
                  numberOfLines={1}
                  className={`ml-1.5 ${phone ? 'text-[13px]' : 'text-sm'} ${activeTab === 'held' ? 'font-bold text-slate-900' : 'font-medium text-slate-600'}`}
                >
                  {phone ? `Held (${heldSales.length})` : `Held Sales (${heldSales.length})`}
                </Text>
              </Pressable>
            ) : null}

            <Pressable
              accessibilityRole="button"
              onPress={() => setActiveTab('voided')}
              className={`min-h-11 ${phone ? 'min-w-28 px-2' : 'min-w-40 px-3'} flex-row items-center justify-center rounded-xl ${
                activeTab === 'voided' ? 'bg-white' : 'active:bg-slate-200/50'
              }`}
            >
              <Feather
                name="archive"
                size={15}
                color={activeTab === 'voided' ? '#B91C1C' : '#53655B'}
              />
              <Text
                numberOfLines={1}
                className={`ml-1.5 ${phone ? 'text-[13px]' : 'text-sm'} ${activeTab === 'voided' ? 'font-bold text-slate-900' : 'font-medium text-slate-600'}`}
              >
                {phone ? 'History' : 'Voided / Discarded'}
              </Text>
            </Pressable>
          </View>
        </ScrollView>
      </View>

      {activeTab === 'completed' ? (
        <View className={`gap-2 ${phone ? 'px-3 py-2' : 'px-4 py-3'}`}>
          <TextInput
            accessibilityLabel="Search loaded receipts"
            placeholder="Search loaded receipts or cashier"
            value={receiptSearch}
            onChangeText={setReceiptSearch}
            className="min-h-12 rounded-2xl bg-white px-4 text-base text-slate-900"
          />
          <View className="flex-row flex-wrap gap-2">
            {(
              [
                { key: 'all', label: 'All dates' },
                { key: 'today', label: 'Today' },
                { key: '7d', label: 'Last 7 days' },
              ] as const
            ).map((option) => (
              <Pressable
                key={option.key}
                accessibilityRole="button"
                accessibilityState={{ selected: receiptPeriod === option.key }}
                onPress={() => setReceiptPeriod(option.key)}
                className={`min-h-10 justify-center rounded-full ${phone ? 'flex-1 items-center px-2' : 'px-5'} ${receiptPeriod === option.key ? 'bg-slate-900' : 'bg-slate-200 hover:bg-slate-300'}`}
              >
                <Text
                  numberOfLines={1}
                  className={`${phone ? 'text-[13px]' : 'text-sm'} font-semibold ${receiptPeriod === option.key ? 'text-white' : 'text-slate-900'}`}
                >
                  {option.label}
                </Text>
              </Pressable>
            ))}
          </View>
          {query.hasNextPage ? (
            <Text className="text-xs text-slate-500">
              Filters apply to loaded receipts. Load more below to include older sales.
            </Text>
          ) : null}
        </View>
      ) : null}

      {activeTab === 'completed' ? (
        query.isLoading ? (
          <LoadingState />
        ) : query.isError ? (
          <ErrorState message={query.error.message} retry={() => void query.refetch()} />
        ) : (
          <FlatList
            data={displayedSales}
            keyExtractor={(item) => item.id}
            contentContainerClassName={phone ? 'gap-2 p-3' : 'gap-3 p-4'}
            onEndReached={() => query.hasNextPage && void query.fetchNextPage()}
            ListFooterComponent={
              query.hasNextPage ? (
                <Button
                  title={query.isFetchingNextPage ? 'Loading...' : 'Load more receipts'}
                  variant="secondary"
                  disabled={query.isFetchingNextPage}
                  onPress={() => void query.fetchNextPage()}
                />
              ) : null
            }
            ListEmptyComponent={
              receiptSearch || receiptPeriod !== 'all' ? (
                <EmptyState
                  title="No matching receipts"
                  message="Try another search or date range, or load more receipts."
                />
              ) : (
                <EmptyState
                  title="No sales yet"
                  message="Complete a checkout and sales activity will appear here."
                />
              )
            }
            renderItem={({ item }) => (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`View receipt ${item.receiptNumber}`}
                className={`rounded-2xl bg-white active:border-brand-300 active:bg-brand-50 ${
                  phone ? 'p-3' : 'p-4'
                }`}
                onPress={() => navigateOnce(`/sale/${item.id}`)}
              >
                <View className="flex-row justify-between">
                  <Text className="text-base font-bold text-slate-900">{item.receiptNumber}</Text>
                  <Text className="text-lg font-semibold text-brand-700">
                    {formatMoney(item.total)}
                  </Text>
                </View>
                {completedSaleDetails(item) ? (
                  <Text className="mt-2 text-sm text-slate-500">{completedSaleDetails(item)}</Text>
                ) : null}
                <View className="mt-2 flex-row items-center justify-between">
                  <Text className="text-xs font-semibold capitalize tracking-normal text-slate-400">
                    {completedSaleMeta(item)}
                  </Text>
                  <Text className="text-xs font-bold text-brand-700">View receipt ›</Text>
                </View>
              </Pressable>
            )}
          />
        )
      ) : activeTab === 'held' ? (
        /* Held Sales (Parked Carts) Feed */
        heldQuery.isLoading ? (
          <LoadingState label="Loading held sales…" />
        ) : heldQuery.isError ? (
          <ErrorState message={heldQuery.error.message} retry={() => void heldQuery.refetch()} />
        ) : heldSales.length === 0 ? (
          <EmptyState
            title="No held sales"
            message="Held sales will appear here when a cashier holds a sale at POS checkout."
          />
        ) : (
          <FlatList
            data={heldSales}
            keyExtractor={(item) => item.id}
            contentContainerClassName={phone ? 'gap-2 p-3' : 'gap-3 p-4'}
            renderItem={({ item }) => (
              <View
                className={`rounded-2xl border border-amber-200/80 bg-white ${phone ? 'p-3' : 'p-4'}`}
              >
                <View className="flex-row items-start justify-between">
                  <View className="flex-1 pr-3">
                    <View className="flex-row items-center gap-2">
                      <View className="flex-row items-center gap-1 rounded-full bg-amber-100 px-2.5 py-0.5">
                        <Feather name="pause-circle" size={12} color="#D97706" />
                        <Text className="text-xs font-bold text-amber-800">HELD SALE</Text>
                      </View>
                      <Text className="text-base font-bold text-slate-900">
                        {item.receiptNumber}
                      </Text>
                    </View>

                    {item.note ? (
                      <Text className="mt-2 text-sm font-semibold text-slate-800">
                        "{item.note}"
                      </Text>
                    ) : null}

                    <Text className="mt-1.5 text-xs font-medium text-slate-500">
                      {item.itemCount} {item.itemCount === 1 ? 'item' : 'items'} · Held by{' '}
                      {item.cashierName}
                      {item.customerName ? ` for ${item.customerName}` : ''}
                    </Text>
                    <Text className="mt-1 text-xs text-slate-400">
                      {formatDate(item.createdAt)}
                    </Text>
                  </View>

                  <Text className="text-lg font-semibold text-amber-700">
                    {formatMoney(item.total)}
                  </Text>
                </View>

                {/* Actions: Resume / Discard */}
                <View className="mt-4 flex-row items-center justify-between border-t border-slate-100 pt-3">
                  <Pressable
                    accessibilityRole="button"
                    disabled={discardMutation.isPending || resumeMutation.isPending}
                    onPress={() =>
                      showAlert({
                        title: 'Discard Held Sale?',
                        message: `Discard held sale ${item.receiptNumber}? This action cannot be undone.`,
                        type: 'warning',
                        buttons: [
                          { text: 'Cancel', style: 'cancel' },
                          {
                            text: 'Discard',
                            style: 'destructive',
                            onPress: () => discardMutation.mutate(item.id),
                          },
                        ],
                      })
                    }
                    className="flex-row items-center gap-1 px-2 py-1"
                  >
                    <Feather name="trash-2" size={14} color="#DC2626" />
                    <Text className="text-xs font-semibold text-red-600">Discard</Text>
                  </Pressable>

                  <Button
                    title={resumeMutation.isPending ? 'Resuming…' : 'Resume Order'}
                    disabled={resumeMutation.isPending || discardMutation.isPending}
                    onPress={() => resumeMutation.mutate(item.id)}
                  />
                </View>
              </View>
            )}
          />
        )
      ) : voidedQuery.isLoading ? (
        <LoadingState label="Loading voided history…" />
      ) : voidedQuery.isError ? (
        <ErrorState message={voidedQuery.error.message} retry={() => void voidedQuery.refetch()} />
      ) : (
        <FlatList
          data={voidedSales}
          keyExtractor={(item) => item.id}
          contentContainerClassName={phone ? 'gap-2 p-3' : 'gap-3 p-4'}
          onEndReached={() => voidedQuery.hasNextPage && void voidedQuery.fetchNextPage()}
          ListEmptyComponent={
            <EmptyState
              title="No voided held sales"
              message="Discarded and resumed held sales will appear here for reference."
            />
          }
          renderItem={({ item }) => {
            const isResumed = item.action === 'sale.resumed';
            const actionLabel = voidedActionLabel(item.action);
            const badgeBg = isResumed ? 'bg-blue-50' : 'bg-red-50';
            const badgeText = isResumed ? 'text-blue-700' : 'text-red-700';
            const iconName = isResumed
              ? 'rotate-ccw'
              : item.action === 'sale.cleared'
                ? 'trash-2'
                : 'x-circle';
            const iconColor = isResumed ? '#1D4ED8' : '#B91C1C';
            return (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`View ${actionLabel.toLowerCase()} order ${item.receiptNumber}`}
                onPress={() => navigateOnce(`/sale/${item.id}`)}
                className={`rounded-2xl bg-white active:bg-slate-50 ${phone ? 'p-3' : 'p-4'}`}
              >
                <View className="flex-row items-start justify-between gap-3">
                  <View className="flex-1">
                    <View className="flex-row flex-wrap items-center gap-2">
                      <View
                        className={`flex-row items-center gap-1 rounded-full px-2.5 py-1 ${badgeBg}`}
                      >
                        <Feather name={iconName} size={12} color={iconColor} />
                        <Text className={`text-xs font-bold ${badgeText}`}>{actionLabel}</Text>
                      </View>
                      <Text className="text-sm font-bold text-slate-900">{item.receiptNumber}</Text>
                    </View>

                    {item.note ? (
                      <Text className="mt-2 text-sm text-slate-700">“{item.note}”</Text>
                    ) : null}

                    <Text className="mt-2 text-xs font-medium text-slate-500">
                      {item.itemCount} {item.itemCount === 1 ? 'item' : 'items'} · Punched by{' '}
                      {item.cashierName}
                      {item.customerName ? ` for ${item.customerName}` : ''}
                    </Text>
                    <Text className="mt-1 text-xs font-medium text-slate-500">
                      {actionLabel}
                      {item.closedBy ? ` by ${item.closedBy}` : ''}
                      {item.closedAt
                        ? ` · ${formatDate(item.closedAt)}`
                        : ` · ${formatDate(item.createdAt)}`}
                    </Text>
                  </View>

                  <View className="items-end">
                    <Text className="text-lg font-semibold text-slate-700">
                      {formatMoney(item.total)}
                    </Text>
                    <Text className="mt-3 text-xs font-bold text-brand-700">View details ›</Text>
                  </View>
                </View>
              </Pressable>
            );
          }}
        />
      )}
    </Screen>
  );
}

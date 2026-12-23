import { navigateOnce } from '@/lib/navigation';
import { useMemo, useState } from 'react';
import { Modal, Pressable, RefreshControl, View, useWindowDimensions } from 'react-native';
import { Text } from '@/components/text';
import { KeyboardSafeScrollView as ScrollView } from '@/components/keyboard-safe';
import { useQuery } from '@tanstack/react-query';
import { Redirect } from 'expo-router';
import Feather from '@/components/icon';
import { api } from '@/lib/api';
import { formatMoney, todayRange } from '@/lib/format';
import { greeting, hourlyBars, lastWeekRange, wholePesos } from '@/lib/today-summary';
import { changePercent } from '@/lib/sales-summary';
import { useSession } from '@/providers/session';
import { useBranchStore } from '@/store/branch';
import { useConnectivityStore } from '@/store/connectivity';
import { ErrorState, LoadingState, OfflineState, Screen } from '@/components/ui';

interface Summary {
  salesTotal: string;
  transactions: number;
  averageTransaction: string;
  grossProfit: string;
  bestSellingProducts?: Array<{ name: string; quantity: number; unit?: string }>;
  lowStock?: Array<{ name: string; branchName: string; quantity: number }>;
  salesByHour?: Array<{ hour: number; total: string }>;
  cashShort?: Array<{
    id: string;
    variance: string;
    closedAt: string;
    branchName: string;
    registerName: string;
  }>;
}

function AttentionRow({
  icon,
  tone,
  title,
  detail,
  onPress,
}: {
  icon: 'box' | 'peso';
  tone: 'amber' | 'red';
  title: string;
  detail: string;
  onPress(): void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${title}. ${detail}`}
      onPress={onPress}
      className="min-h-[56px] flex-row items-center gap-3 border-t border-slate-100 py-2 active:opacity-60"
    >
      <View
        className={`h-8 w-8 items-center justify-center rounded-[10px] ${
          tone === 'amber' ? 'bg-[#FEF3E2]' : 'bg-[#FDECEA]'
        }`}
      >
        {icon === 'box' ? (
          <Feather name="box" size={16} color="#B45309" />
        ) : (
          <Text className="text-[15px] font-extrabold text-[#B42318]">₱</Text>
        )}
      </View>
      <View className="min-w-0 flex-1">
        <Text numberOfLines={1} className="text-sm font-semibold text-slate-900">
          {title}
        </Text>
        <Text numberOfLines={1} className="text-xs text-slate-500">
          {detail}
        </Text>
      </View>
      <Feather name="chevron-right" size={16} color="#53655B" />
    </Pressable>
  );
}

export default function TodayScreen() {
  const { width } = useWindowDimensions();
  const { currentUser } = useSession();
  const activeBranch = useBranchStore((state) => state.activeBranch);
  const connectivityInitialized = useConnectivityStore((state) => state.initialized);
  const isOnline = useConnectivityStore((state) => state.isOnline);
  const [branchMenuVisible, setBranchMenuVisible] = useState(false);
  const branches = currentUser?.branches ?? [];
  const canViewAll =
    branches.length > 1 &&
    Boolean(
      currentUser?.permissions.includes('reports:view_all_branches') ||
      currentUser?.permissions.includes('sales:read_all'),
    );
  // undefined = not chosen yet, null = all branches.
  const [chosenBranch, setChosenBranch] = useState<string | null>();
  const branchId =
    chosenBranch === undefined ? (canViewAll ? null : (activeBranch?.id ?? null)) : chosenBranch;
  const branchLabel = branchId
    ? (branches.find((branch) => branch.id === branchId)?.name ?? 'Branch')
    : 'All branches';

  const canViewDashboard =
    Boolean(
      currentUser?.modules.includes('dashboard') || currentUser?.modules.includes('reports'),
    ) &&
    (currentUser?.role === 'owner' ||
      currentUser?.role === 'administrator' ||
      currentUser?.role === 'manager' ||
      Boolean(currentUser?.permissions.includes('reports:read')));
  const enabled =
    Boolean(branchId || canViewAll) && canViewDashboard && (!connectivityInitialized || isOnline);
  const summaryPath = (range: { from: string; to: string }) =>
    `/reports/summary?from=${encodeURIComponent(range.from)}&to=${encodeURIComponent(range.to)}${
      branchId ? `&branchId=${branchId}` : ''
    }`;

  const day = new Date().toDateString();
  const today = useMemo(() => todayRange(), [day]);
  const summaryQuery = useQuery({
    queryKey: ['dashboard', 'today', today.from, branchId],
    queryFn: () => api<Summary>(summaryPath(today)),
    enabled,
    refetchInterval: 60_000,
  });
  // Compared up to the same time of day, so a morning is never measured against a full day.
  const lastWeekQuery = useQuery({
    queryKey: ['dashboard', 'last-week', today.from, new Date().getHours(), branchId],
    queryFn: () => api<Summary>(summaryPath(lastWeekRange(new Date()))),
    enabled,
  });

  if (!canViewDashboard) return <Redirect href="/(tabs)/pos" />;

  const header = (
    <View className="flex-row items-center gap-2.5">
      <View className="min-w-0 flex-1">
        <Text numberOfLines={1} className="text-[13px] text-slate-500">
          {greeting(new Date().getHours())},{' '}
          {currentUser?.displayName?.trim().split(/\s+/)[0] || 'there'}
        </Text>
        <Text className="mt-0.5 text-[28px] font-bold tracking-tight text-slate-900">Today</Text>
      </View>
      {branches.length > 1 ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Showing ${branchLabel}. Change branch`}
          hitSlop={4}
          onPress={() => setBranchMenuVisible(true)}
          className="h-10 max-w-[190px] flex-row items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 active:bg-slate-100"
        >
          <Text numberOfLines={1} className="shrink text-sm font-semibold text-slate-900">
            {branchLabel}
          </Text>
          <Feather name="chevron-down" size={15} color="#10261C" />
        </Pressable>
      ) : null}
    </View>
  );

  const data = summaryQuery.data;
  const wide = width >= 900;

  const content = () => {
    if (!data) {
      if (connectivityInitialized && !isOnline) {
        return (
          <OfflineState
            title="You are offline"
            message="Connect to the internet to see today’s sales. You can still sell."
            retry={() => void summaryQuery.refetch()}
          />
        );
      }
      if (summaryQuery.isError) {
        return (
          <ErrorState
            message={summaryQuery.error.message}
            retry={() => void summaryQuery.refetch()}
          />
        );
      }
      return <LoadingState label="Loading today’s sales…" />;
    }

    const lowStock = data.lowStock ?? [];
    const cashShort = data.cashShort ?? [];
    const best = (data.bestSellingProducts ?? []).filter((product) => product.quantity > 0);
    const change = changePercent(data.salesTotal, lastWeekQuery.data?.salesTotal);
    const weekday = new Date().toLocaleDateString('en-US', { weekday: 'long' });
    const bars = data.salesByHour
      ? hourlyBars(data.salesByHour, new Date().getHours(), wide ? 170 : 96)
      : [];
    const busiest = Math.max(...bars.map((bar) => bar.total));
    const lowNames = lowStock.slice(0, 2).map((item) => item.name);
    const stats = [
      { label: 'Sales', value: String(data.transactions) },
      { label: 'Avg. sale', value: wholePesos(data.averageTransaction) },
      { label: 'Profit', value: wholePesos(data.grossProfit) },
    ];

    return (
      <View className={wide ? 'flex-row items-start gap-4' : 'gap-3'}>
        <View className={`gap-3 ${wide ? 'flex-[1.7]' : ''}`}>
          <View className={`rounded-3xl bg-brand-700 ${wide ? 'p-7' : 'p-5'}`}>
            <Text className="text-base text-[#C3D5CA]">Sales today</Text>
            <Text
              numberOfLines={1}
              adjustsFontSizeToFit
              className={`mt-0.5 font-bold tracking-tighter text-white ${
                wide ? 'text-[64px] leading-[72px]' : 'text-[44px] leading-[52px]'
              }`}
            >
              {wholePesos(data.salesTotal)}
            </Text>
            <Text className="mt-0.5 text-sm text-[#C3D5CA]">
              {change === null
                ? `No sales last ${weekday} by this time`
                : `${change >= 0 ? '▲' : '▼'} ${Math.abs(change)}% vs last ${weekday} by this time`}
            </Text>
            {bars.length ? (
              <View
                accessible
                accessibilityLabel="Sales by hour today"
                className={`flex-row items-end gap-1.5 ${wide ? 'mt-7 h-[170px]' : 'mt-5 h-24'}`}
              >
                {bars.map((bar) => (
                  <View
                    key={bar.hour}
                    accessibilityLabel={`${bar.label}: ${formatMoney(bar.total)}`}
                    className={`flex-1 rounded-t ${
                      bar.future || !bar.total
                        ? 'bg-white/20'
                        : bar.total === busiest
                          ? 'bg-lime'
                          : 'bg-brand-400'
                    }`}
                    style={{ height: bar.height }}
                  />
                ))}
              </View>
            ) : null}
            {bars.length ? (
              <View className="mt-1.5 flex-row justify-between">
                <Text className="text-[12px] text-[#C3D5CA]">{bars[0]!.label}</Text>
                <Text className="text-[12px] text-[#C3D5CA]">{bars.at(-1)!.label}</Text>
              </View>
            ) : null}
          </View>

          <View className="flex-row gap-3">
            {stats.map((stat) => (
              <View key={stat.label} className="min-w-0 flex-1 rounded-2xl bg-white p-4">
                <Text className="text-sm text-slate-500">{stat.label}</Text>
                <Text
                  numberOfLines={1}
                  adjustsFontSizeToFit
                  className="mt-0.5 text-[26px] font-bold leading-8 tracking-tight text-slate-900"
                >
                  {stat.value}
                </Text>
              </View>
            ))}
          </View>
        </View>

        <View className={`gap-3 ${wide ? 'flex-1' : ''}`}>
          <View className="rounded-2xl bg-white px-5 py-3">
            <View className="h-10 flex-row items-center justify-between">
              <Text className="text-lg font-bold text-slate-900">Needs attention</Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="See all reports"
                hitSlop={10}
                onPress={() => navigateOnce('/reports')}
              >
                <Text className="text-[13px] font-semibold text-brand-700">See all</Text>
              </Pressable>
            </View>
            {lowStock.length ? (
              <AttentionRow
                icon="box"
                tone="amber"
                title={`${lowStock.length >= 50 ? '50+' : lowStock.length} ${
                  lowStock.length === 1 ? 'item' : 'items'
                } running low`}
                detail={[
                  ...lowNames,
                  ...(lowStock.length > 2 ? [`+${lowStock.length - 2}`] : []),
                ].join(', ')}
                onPress={() => navigateOnce('/(tabs)/inventory')}
              />
            ) : null}
            {cashShort.map((shift) => (
              <AttentionRow
                key={shift.id}
                icon="peso"
                tone="red"
                title={`Cash short ${wholePesos(Math.abs(Number(shift.variance)))}`}
                detail={`${shift.branchName} · ${shift.registerName} · closed ${new Date(
                  shift.closedAt,
                ).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}`}
                onPress={() => navigateOnce(`/shift-report/${shift.id}`)}
              />
            ))}
            {!lowStock.length && !cashShort.length ? (
              <Text className="border-t border-slate-100 py-3.5 text-sm text-slate-500">
                All good. No low stock or short drawers.
              </Text>
            ) : null}
          </View>

          <View className="rounded-2xl bg-white px-5 py-3">
            <View className="h-10 justify-center">
              <Text className="text-lg font-bold text-slate-900">Best sellers today</Text>
            </View>
            {best.length ? (
              best.slice(0, wide ? 5 : 3).map((product, index) => (
                <View
                  key={`${product.name}-${index}`}
                  className="min-h-[48px] flex-row items-center gap-2.5 border-t border-slate-100"
                >
                  <Text className="w-[18px] text-sm font-bold text-slate-500">{index + 1}</Text>
                  <Text numberOfLines={1} className="flex-1 text-sm font-semibold text-slate-900">
                    {product.name}
                  </Text>
                  <Text className="text-sm text-slate-500">{product.quantity} sold</Text>
                </View>
              ))
            ) : (
              <Pressable
                accessibilityRole="button"
                onPress={() => navigateOnce('/(tabs)/pos')}
                className="min-h-[52px] flex-row items-center justify-between border-t border-slate-100"
              >
                <Text className="text-sm text-slate-500">No sales yet today.</Text>
                <Text className="text-sm font-semibold text-brand-700">Start selling</Text>
              </Pressable>
            )}
          </View>
        </View>
      </View>
    );
  };

  return (
    <Screen>
      <ScrollView
        refreshControl={
          <RefreshControl
            tintColor="#123B2A"
            colors={['#123B2A']}
            refreshing={summaryQuery.isRefetching}
            onRefresh={() => {
              void summaryQuery.refetch();
              void lastWeekQuery.refetch();
            }}
          />
        }
        contentContainerClassName="mx-auto w-full max-w-[1240px] grow gap-3 px-[18px] pb-6 pt-[18px]"
      >
        {header}
        {content()}
      </ScrollView>

      <Modal
        visible={branchMenuVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setBranchMenuVisible(false)}
      >
        <View className="flex-1 items-center justify-center bg-black/40 p-4">
          <Pressable className="absolute inset-0" onPress={() => setBranchMenuVisible(false)} />
          <View className="w-full max-w-sm rounded-3xl bg-white p-5">
            <Text className="mb-3 text-lg font-extrabold text-slate-900">Show sales from</Text>
            {[...(canViewAll ? [{ id: null, name: 'All branches' }] : []), ...branches].map(
              (branch) => {
                const selected = branch.id === branchId;
                return (
                  <Pressable
                    key={branch.id ?? 'all'}
                    accessibilityRole="radio"
                    accessibilityState={{ checked: selected }}
                    onPress={() => {
                      setChosenBranch(branch.id);
                      setBranchMenuVisible(false);
                    }}
                    className="min-h-[52px] flex-row items-center justify-between border-t border-slate-100 active:opacity-60"
                  >
                    <Text
                      className={`text-[15px] ${
                        selected ? 'font-bold text-brand-700' : 'font-semibold text-slate-900'
                      }`}
                    >
                      {branch.name}
                    </Text>
                    {selected ? <Feather name="check" size={18} color="#123B2A" /> : null}
                  </Pressable>
                );
              },
            )}
          </View>
        </View>
      </Modal>
    </Screen>
  );
}

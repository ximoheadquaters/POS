import { useMemo, useState, type ComponentProps } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { useQuery } from '@tanstack/react-query';
import Feather from '@expo/vector-icons/Feather';
import type { Href } from 'expo-router';
import { api } from '@/lib/api';
import { formatMoney } from '@/lib/format';
import { navigateOnce } from '@/lib/navigation';
import type { ReportsWorkspace } from '@/lib/report-types';
import { requireReportsWorkspace } from '@/lib/reports-workspace-guard';
import { ErrorState, Header, LoadingState, Screen } from '@/components/ui';
import { useSession } from '@/providers/session';
import { useBranchStore } from '@/store/branch';

type Period = 'today' | '7d' | '30d';

const periods: Array<{ id: Period; label: string; days: number }> = [
  { id: 'today', label: 'Today', days: 1 },
  { id: '7d', label: '7 days', days: 7 },
  { id: '30d', label: '30 days', days: 30 },
];

function localDate(date: Date): string {
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${date.getFullYear()}-${month}-${day}`;
}

function rangeFor(days: number, offsetPeriods = 0): { from: string; to: string } {
  const end = new Date();
  end.setDate(end.getDate() - days * offsetPeriods);
  const start = new Date(end);
  start.setDate(start.getDate() - (days - 1));
  return { from: localDate(start), to: localDate(end) };
}

function changeLabel(current: string, previous?: string): { text: string; good: boolean } | null {
  if (previous === undefined) return null;
  const now = Number(current);
  const before = Number(previous);
  if (!Number.isFinite(now) || !Number.isFinite(before) || before <= 0) return null;
  const percent = Math.round(((now - before) / before) * 100);
  return { text: `${percent >= 0 ? '▲' : '▼'} ${Math.abs(percent)}%`, good: percent >= 0 };
}

type Card = {
  id: string;
  title: string;
  hint: string;
  value: string;
  note?: string;
  noteTone?: 'good' | 'warn' | 'muted';
  icon: ComponentProps<typeof Feather>['name'];
  tone: 'green' | 'blue' | 'amber';
};

const toneStyles = {
  green: { bg: 'bg-brand-50', ink: '#1E5B3F' },
  blue: { bg: 'bg-blue-50', ink: '#1D4ED8' },
  amber: { bg: 'bg-amber-50', ink: '#B45309' },
} as const;

/** Owner-friendly reports hub: one plain-language card per report, each opening the full table. */
export default function ReportsHubScreen() {
  const { currentUser } = useSession();
  const branch = useBranchStore((state) => state.activeBranch);
  const [period, setPeriod] = useState<Period>('7d');
  const days = periods.find((item) => item.id === period)!.days;
  const current = useMemo(() => rangeFor(days), [days]);
  const previous = useMemo(() => rangeFor(days, 1), [days]);
  const can = (permission: string) =>
    Boolean(currentUser?.permissions.includes(permission as never));

  const workspace = (range: { from: string; to: string }) =>
    api<ReportsWorkspace>(
      `/reports/workspace?from=${encodeURIComponent(range.from)}&to=${encodeURIComponent(range.to)}&branchId=${branch!.id}`,
    ).then(requireReportsWorkspace);

  const query = useQuery({
    queryKey: ['reports-hub', branch?.id, current.from, current.to],
    enabled: Boolean(branch?.id),
    queryFn: () => workspace(current),
  });
  const previousQuery = useQuery({
    queryKey: ['reports-hub', branch?.id, previous.from, previous.to],
    enabled: Boolean(branch?.id),
    queryFn: () => workspace(previous),
  });

  const cards: Card[] = [];
  const data = query.data;
  if (data) {
    const salesChange = changeLabel(data.kpis.netSales, previousQuery.data?.kpis.netSales);
    cards.push({
      id: 'sales',
      title: 'Sales',
      hint: `${data.kpis.transactions} sales · ${data.kpis.itemsSold} items`,
      value: formatMoney(data.kpis.netSales),
      note: salesChange?.text,
      noteTone: salesChange ? (salesChange.good ? 'good' : 'warn') : undefined,
      icon: 'bar-chart-2',
      tone: 'green',
    });
    if (can('reports:view_profit') && data.kpis.grossProfit !== null) {
      cards.push({
        id: 'profit',
        title: 'Profit',
        hint: 'Sales minus cost of items',
        value: formatMoney(data.kpis.grossProfit),
        note: data.kpis.grossMarginPercent ? `${data.kpis.grossMarginPercent}% margin` : undefined,
        noteTone: 'muted',
        icon: 'trending-up',
        tone: 'green',
      });
    }
    const top = data.sales.topProducts[0];
    cards.push({
      id: 'products',
      title: 'Best sellers',
      hint: 'What moves and what doesn’t',
      value: top ? top.name : 'No sales yet',
      note: top ? `${top.quantity} sold` : undefined,
      noteTone: 'muted',
      icon: 'star',
      tone: 'blue',
    });
    const reorder = data.inventory.lowStockCount + data.inventory.outOfStockCount;
    cards.push({
      id: 'inventory',
      title: 'Stock',
      hint: 'Value on hand and items to reorder',
      value: formatMoney(data.inventory.stockValue),
      note: reorder ? `${reorder} to reorder` : 'All stocked',
      noteTone: reorder ? 'warn' : 'good',
      icon: 'archive',
      tone: 'amber',
    });
    const variance = Number(data.cash.variance);
    cards.push({
      id: 'cash',
      title: 'Cash & shifts',
      hint: 'Drawer counts and shortages',
      value:
        variance === 0
          ? 'Balanced'
          : `${formatMoney(String(Math.abs(variance).toFixed(2)))} ${variance < 0 ? 'short' : 'over'}`,
      note: `${data.cash.shifts} ${data.cash.shifts === 1 ? 'shift' : 'shifts'}`,
      noteTone: variance === 0 ? 'muted' : 'warn',
      icon: 'dollar-sign',
      tone: 'amber',
    });
    if (can('purchasing:read')) {
      cards.push({
        id: 'purchasing',
        title: 'Purchases',
        hint: 'Deliveries and what you owe',
        value: formatMoney(data.purchasing.outstandingPayables),
        note: `${data.purchasing.openOrders} open orders`,
        noteTone: 'muted',
        icon: 'truck',
        tone: 'blue',
      });
    }
  }

  return (
    <Screen>
      <Header title="Reports" subtitle={branch?.name} />
      <ScrollView contentContainerClassName="gap-3 px-4 pb-8 pt-1">
        <View
          accessibilityRole="tablist"
          className="flex-row gap-1 rounded-2xl bg-slate-200/70 p-1"
        >
          {periods.map((item) => {
            const selected = item.id === period;
            return (
              <Pressable
                key={item.id}
                accessibilityRole="tab"
                accessibilityState={{ selected }}
                onPress={() => setPeriod(item.id)}
                className={`min-h-10 flex-1 items-center justify-center rounded-xl ${
                  selected ? 'bg-white shadow-sm' : ''
                }`}
              >
                <Text
                  className={`text-sm ${selected ? 'font-bold text-slate-900' : 'font-semibold text-slate-600'}`}
                >
                  {item.label}
                </Text>
              </Pressable>
            );
          })}
        </View>

        {query.isLoading ? (
          <LoadingState label="Loading reports…" />
        ) : query.isError ? (
          <ErrorState message={query.error.message} retry={() => void query.refetch()} />
        ) : (
          cards.map((card) => {
            const tone = toneStyles[card.tone];
            return (
              <Pressable
                key={card.id}
                accessibilityRole="button"
                accessibilityLabel={`${card.title}: ${card.value}`}
                onPress={() => navigateOnce(`/reports/${card.id}` as Href)}
                className="min-h-[72px] flex-row items-center gap-3 rounded-2xl border border-slate-200 bg-white p-3.5 active:bg-slate-100"
              >
                <View className={`h-10 w-10 items-center justify-center rounded-xl ${tone.bg}`}>
                  <Feather name={card.icon} size={19} color={tone.ink} />
                </View>
                <View className="min-w-0 flex-1">
                  <Text className="text-[15px] font-bold text-slate-900">{card.title}</Text>
                  <Text numberOfLines={1} className="text-xs text-slate-500">
                    {card.hint}
                  </Text>
                </View>
                <View className="max-w-[45%] items-end">
                  <Text numberOfLines={1} className="text-base font-black text-slate-900">
                    {card.value}
                  </Text>
                  {card.note ? (
                    <Text
                      numberOfLines={1}
                      className={`text-xs font-semibold ${
                        card.noteTone === 'good'
                          ? 'text-brand-700'
                          : card.noteTone === 'warn'
                            ? 'text-amber-700'
                            : 'text-slate-500'
                      }`}
                    >
                      {card.note}
                    </Text>
                  ) : null}
                </View>
              </Pressable>
            );
          })
        )}

        {can('reports:view_tax') ? (
          <Pressable
            accessibilityRole="button"
            onPress={() => navigateOnce('/reports/tax' as Href)}
            className="min-h-12 items-center justify-center rounded-2xl border border-slate-300 bg-white active:bg-slate-100"
          >
            <Text className="text-[15px] font-bold text-slate-900">VAT & ID discounts</Text>
          </Pressable>
        ) : null}
        {can('reports:view_tax') || can('registers:manage') ? (
          <Pressable
            accessibilityRole="button"
            onPress={() => navigateOnce('/readings' as Href)}
            className="min-h-12 items-center justify-center rounded-2xl border border-slate-300 bg-white active:bg-slate-100"
          >
            <Text className="text-[15px] font-bold text-slate-900">
              BIR readings, sales summary & e-journal
            </Text>
          </Pressable>
        ) : null}
        <Pressable
          accessibilityRole="button"
          onPress={() => navigateOnce('/reports/overview' as Href)}
          className="min-h-12 items-center justify-center rounded-2xl border border-slate-300 bg-white active:bg-slate-100"
        >
          <Text className="text-[15px] font-bold text-slate-900">All reports & downloads</Text>
        </Pressable>
      </ScrollView>
    </Screen>
  );
}

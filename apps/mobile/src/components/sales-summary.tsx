import { Text, View } from 'react-native';
import { formatMoney } from '@/lib/format';
import type { ReportsWorkspace } from '@/lib/report-types';
import { changePercent, dailySales, shareOf, shortAmount } from '@/lib/sales-summary';

const PAYMENT_LABELS: Record<string, string> = {
  cash: 'Cash',
  card: 'Card',
  ewallet: 'E-wallet',
};
const PAYMENT_COLORS = ['#1E5B3F', '#1D4ED8', '#B45309', '#56625A'];

function paymentLabel(method: string): string {
  const text = PAYMENT_LABELS[method] ?? method.replaceAll('_', ' ');
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** Plain-language answer to "how did we sell?", shown above the detailed tables. */
export function SalesSummary({
  report,
  previous,
  previousLabel,
  range,
}: {
  report: ReportsWorkspace;
  previous?: ReportsWorkspace;
  previousLabel: string;
  range: { from: string; to: string };
}) {
  const currency = report.metadata?.currency || 'PHP';
  const change = changePercent(report.kpis.netSales, previous?.kpis.netSales);
  const days = dailySales(report.sales.trend, range);
  const highest = Math.max(0, ...days.map((day) => day.sales));
  const showEveryLabel = days.length <= 7;
  const payments = report.sales.paymentMethods.filter((row) => Number(row.total) > 0);
  const paymentTotal = payments.reduce((sum, row) => sum + Number(row.total), 0);
  const categories = report.sales.topCategories;
  const categoryTotal = categories.reduce((sum, row) => sum + Number(row.sales), 0);

  return (
    <View className="gap-3">
      <View className="rounded-2xl border border-slate-200 bg-white p-4">
        <View className="flex-row flex-wrap items-end justify-between gap-2">
          <View>
            <Text className="text-[13px] font-semibold text-slate-500">Total sales</Text>
            <Text className="text-[32px] font-extrabold tracking-tight text-slate-900">
              {formatMoney(report.kpis.netSales, currency)}
            </Text>
          </View>
          {change !== null ? (
            <View
              className={`mb-1.5 rounded-full px-2.5 py-1 ${change >= 0 ? 'bg-brand-50' : 'bg-amber-50'}`}
            >
              <Text
                className={`text-[13px] font-bold ${change >= 0 ? 'text-brand-700' : 'text-amber-700'}`}
              >
                {change >= 0 ? '▲' : '▼'} {Math.abs(change)}% vs {previousLabel}
              </Text>
            </View>
          ) : null}
        </View>
        <Text className="text-[13px] text-slate-500">
          {report.kpis.transactions} {report.kpis.transactions === 1 ? 'sale' : 'sales'} ·{' '}
          {formatMoney(report.kpis.averageTransaction, currency)} average
        </Text>

        {days.length > 1 && highest > 0 ? (
          <View className="mt-4 flex-row" style={{ gap: showEveryLabel ? 8 : 2 }}>
            {days.map((day, index) => {
              const top = day.sales === highest;
              const showDate =
                showEveryLabel ||
                index === 0 ||
                index === days.length - 1 ||
                index === Math.floor((days.length - 1) / 2);
              return (
                <View
                  key={day.date}
                  accessible
                  accessibilityLabel={`${day.date}: ${formatMoney(day.sales, currency)}`}
                  className="min-w-0 flex-1 items-center"
                >
                  <View className="h-[110px] w-full items-center justify-end">
                    {showEveryLabel ? (
                      <Text numberOfLines={1} className="mb-1 text-[11px] font-bold text-slate-700">
                        {day.sales > 0 ? shortAmount(day.sales) : ''}
                      </Text>
                    ) : null}
                    <View
                      className={`w-full rounded-t-md ${top ? 'bg-brand-700' : 'bg-brand-200'}`}
                      style={{
                        height: day.sales > 0 ? Math.max(4, (day.sales / highest) * 86) : 2,
                      }}
                    />
                  </View>
                  <View className="mt-1.5 h-4 items-center overflow-visible">
                    {showDate ? (
                      <Text
                        numberOfLines={1}
                        className="text-[11px] font-semibold text-slate-500"
                        style={showEveryLabel ? undefined : { width: 48, textAlign: 'center' }}
                      >
                        {showEveryLabel ? day.weekday : day.label}
                      </Text>
                    ) : null}
                  </View>
                </View>
              );
            })}
          </View>
        ) : null}
      </View>

      {payments.length && paymentTotal > 0 ? (
        <View className="gap-2.5 rounded-2xl border border-slate-200 bg-white p-4">
          <Text className="text-[15px] font-extrabold text-slate-900">How customers paid</Text>
          <View className="h-3.5 flex-row overflow-hidden rounded-full" style={{ gap: 2 }}>
            {payments.map((row, index) => (
              <View
                key={row.method}
                style={{
                  flex: Number(row.total) / paymentTotal,
                  backgroundColor: PAYMENT_COLORS[index % PAYMENT_COLORS.length],
                }}
              />
            ))}
          </View>
          <View className="flex-row flex-wrap gap-x-5 gap-y-1.5">
            {payments.map((row, index) => (
              <View key={row.method} className="flex-row items-center gap-1.5">
                <View
                  className="h-2.5 w-2.5 rounded-[3px]"
                  style={{ backgroundColor: PAYMENT_COLORS[index % PAYMENT_COLORS.length] }}
                />
                <Text className="text-[13px] text-slate-900">
                  {paymentLabel(row.method)} {shareOf(Number(row.total), paymentTotal)}
                </Text>
              </View>
            ))}
          </View>
        </View>
      ) : null}

      {categories.length ? (
        <View className="rounded-2xl border border-slate-200 bg-white px-4 pb-1 pt-3.5">
          <Text className="pb-2.5 text-[15px] font-extrabold text-slate-900">By category</Text>
          {categories.slice(0, 8).map((row) => (
            <View
              key={row.name}
              className="min-h-[42px] flex-row items-center justify-between gap-3 border-t border-slate-100"
            >
              <Text
                numberOfLines={1}
                className="min-w-0 flex-1 text-sm font-semibold text-slate-900"
              >
                {row.name}
              </Text>
              <Text className="text-sm text-slate-500">
                <Text className="font-extrabold text-slate-900">
                  {formatMoney(row.sales, currency)}
                </Text>{' '}
                · {shareOf(Number(row.sales), categoryTotal)}
              </Text>
            </View>
          ))}
          {Number(report.kpis.discounts) > 0 || Number(report.kpis.customerRefunds) > 0 ? (
            <Text className="border-t border-slate-100 py-2.5 text-xs text-slate-500">
              Before discounts and refunds.
            </Text>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

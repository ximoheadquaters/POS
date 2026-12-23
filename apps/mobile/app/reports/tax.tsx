import { useMemo, useState, type ReactNode } from 'react';
import { Pressable, ScrollView, View } from 'react-native';
import { Text } from '@/components/text';
import type { Href } from 'expo-router';
import { useMutation, useQuery } from '@tanstack/react-query';
import { STATUTORY_DISCOUNTS } from '@ximo/shared';
import { AppSidebarProvider } from '@/components/app-sidebar';
import { Button, ErrorState, Header, LoadingState, Screen } from '@/components/ui';
import { api } from '@/lib/api';
import { formatDate, formatMoney } from '@/lib/format';
import { navigateOnce } from '@/lib/navigation';
import { reportSaveMessage, saveReportExport } from '@/lib/save-report-export';
import {
  TAX_PERIODS,
  taxPeriodRange,
  taxReportCsv,
  type TaxPeriod,
  type TaxReport,
} from '@/lib/tax-report';
import { appAlert } from '@/providers/ios-alert';
import { useSession } from '@/providers/session';
import { useBranchStore } from '@/store/branch';

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <View className="gap-1.5">
      <Text className="mt-1 text-[13px] font-bold text-slate-500">{title}</Text>
      <View className="overflow-hidden rounded-2xl bg-white px-4">{children}</View>
    </View>
  );
}

function Line({
  label,
  value,
  strong = false,
}: {
  label: string;
  value: string;
  strong?: boolean;
}) {
  return (
    <View className="flex-row justify-between gap-3 border-b border-slate-100 py-2.5">
      <Text className={`shrink text-[15px] text-slate-900 ${strong ? 'font-bold' : ''}`}>
        {label}
      </Text>
      <Text className={`shrink-0 text-[15px] text-slate-900 ${strong ? 'font-bold' : ''}`}>
        {value}
      </Text>
    </View>
  );
}

function Entry({
  title,
  amount,
  details,
  onPress,
}: {
  title: string;
  amount: string;
  details: string[];
  onPress?: () => void;
}) {
  return (
    <Pressable
      accessibilityRole={onPress ? 'button' : undefined}
      disabled={!onPress}
      onPress={onPress}
      className="border-b border-slate-100 py-3 active:bg-slate-50"
    >
      <View className="flex-row justify-between gap-3">
        <Text className="shrink text-[15px] font-semibold text-slate-900">{title}</Text>
        <Text className="text-[15px] font-bold text-slate-900">{amount}</Text>
      </View>
      {details.map((detail) => (
        <Text key={detail} className="mt-0.5 text-[13px] text-slate-500">
          {detail}
        </Text>
      ))}
    </Pressable>
  );
}

const empty = (message: string) => (
  <Text className="py-4 text-center text-sm text-slate-500">{message}</Text>
);

function TaxReportContent() {
  const { currentUser } = useSession();
  const branch = useBranchStore((state) => state.activeBranch);
  const [period, setPeriod] = useState<TaxPeriod>('month');
  const range = useMemo(() => taxPeriodRange(period), [period]);
  const query = useQuery({
    queryKey: ['reports', 'tax', branch?.id, range.from, range.to],
    enabled: Boolean(branch?.id),
    queryFn: () =>
      api<TaxReport>(`/reports/tax?from=${range.from}&to=${range.to}&branchId=${branch!.id}`),
  });
  const download = useMutation({
    mutationFn: (report: TaxReport) => {
      const csv = taxReportCsv(
        report,
        { business: currentUser?.organization.name ?? '', branch: branch?.name ?? '', ...range },
        formatDate,
      );
      // The marker at the start makes Excel read ñ and other letters correctly.
      const bytes = new TextEncoder().encode(`\uFEFF${csv}`);
      return saveReportExport(bytes, `vat-senior-pwd-${range.from}-to-${range.to}.csv`, 'csv');
    },
    onSuccess: (result) => {
      if (result.status !== 'cancelled') appAlert('Report saved', reportSaveMessage(result));
    },
    onError: (error) => appAlert('Could not save the report', error.message),
  });
  const report = query.data;

  return (
    <Screen>
      <Header
        title="VAT & ID discounts"
        subtitle={`${range.from} to ${range.to}`}
        showBack
        backLabel="Reports"
        fallbackHref="/reports"
      />
      <ScrollView contentContainerClassName="px-4 pb-8 pt-1">
        <View className="w-full max-w-3xl gap-3 self-center">
          <View className="flex-row flex-wrap gap-2">
            {TAX_PERIODS.map((item) => {
              const selected = item.id === period;
              return (
                <Pressable
                  key={item.id}
                  accessibilityRole="button"
                  accessibilityState={{ selected }}
                  onPress={() => setPeriod(item.id)}
                  className={`min-h-11 justify-center rounded-full px-5 ${
                    selected ? 'bg-slate-900' : 'bg-slate-200 hover:bg-slate-300'
                  }`}
                >
                  <Text
                    className={`text-sm font-semibold ${selected ? 'text-white' : 'text-slate-900'}`}
                  >
                    {item.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          {query.isError ? (
            <ErrorState message={query.error.message} retry={() => void query.refetch()} />
          ) : !report ? (
            <LoadingState label="Loading report…" />
          ) : (
            <>
              <Section title="VAT summary">
                <Line label="VATable sales" value={formatMoney(report.summary.vatableSales)} />
                <Line label="VAT amount" value={formatMoney(report.summary.vat)} />
                <Line label="VAT-exempt sales" value={formatMoney(report.summary.vatExemptSales)} />
                <Line label="Zero-rated sales" value={formatMoney(report.summary.zeroRatedSales)} />
                <Line
                  label="Less 20% senior & PWD, 10% solo parent"
                  value={`-${formatMoney(report.summary.statutoryDiscount)}`}
                />
                <Line
                  strong
                  label={`Total paid · ${report.summary.invoices} ${
                    report.summary.invoices === 1 ? 'sale' : 'sales'
                  }`}
                  value={formatMoney(report.summary.totalSales)}
                />
                <Text className="py-2.5 text-[13px] text-slate-500">
                  Before returns, which are listed below.
                  {report.summary.withoutBreakdown
                    ? ` ${report.summary.withoutBreakdown} older sales count in the total and VAT only; they were saved without the other amounts.`
                    : ''}
                </Text>
              </Section>

              {report.registers.length ? (
                <Section title="Numbers used">
                  {report.registers.map((row) => (
                    <Entry
                      key={row.name}
                      title={row.name}
                      amount={String(row.invoices)}
                      details={[`${row.firstInvoice} to ${row.lastInvoice}`]}
                    />
                  ))}
                </Section>
              ) : null}

              <Section title={`Sales with ID discounts (${report.discounts.length})`}>
                {report.discounts.length
                  ? report.discounts.map((row) => (
                      <Entry
                        key={row.id}
                        title={`${row.name} · ${STATUTORY_DISCOUNTS[row.kind].mark} ${row.idNumber}`}
                        amount={formatMoney(row.total)}
                        details={[
                          `${row.invoiceNumber} · ${formatDate(row.completedAt)}${
                            row.status === 'completed'
                              ? ''
                              : ` · ${row.status.replaceAll('_', ' ')}`
                          }`,
                          `Price ${formatMoney(row.grossSales)} · VAT -${formatMoney(row.vatExemption)} · ${STATUTORY_DISCOUNTS[row.kind].percent}% -${formatMoney(row.discount)}`,
                        ]}
                        onPress={() => navigateOnce(`/sale/${row.id}`)}
                      />
                    ))
                  : empty('No sales with ID discounts in this period.')}
              </Section>

              <Section title={`Returned & undone sales (${report.reversals.length})`}>
                {report.reversals.length
                  ? report.reversals.map((row) => (
                      <Entry
                        key={row.id}
                        title={row.reason}
                        amount={`-${formatMoney(row.amount)}`}
                        onPress={() => navigateOnce(`/return-slip?id=${row.id}&view=1` as Href)}
                        details={[
                          `${row.returnNumber} for ${row.invoiceNumber}`,
                          `${formatDate(row.createdAt)} · ${row.staffName}${
                            row.vat ? ` · VAT ${formatMoney(row.vat)}` : ''
                          }`,
                        ]}
                      />
                    ))
                  : empty('No returns in this period.')}
              </Section>

              <Button
                title={download.isPending ? 'Saving…' : 'Download for Excel (CSV)'}
                variant="secondary"
                disabled={download.isPending}
                onPress={() => download.mutate(report)}
              />
            </>
          )}
        </View>
      </ScrollView>
    </Screen>
  );
}

export default function TaxReportScreen() {
  return (
    <AppSidebarProvider>
      <TaxReportContent />
    </AppSidebarProvider>
  );
}

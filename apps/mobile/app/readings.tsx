import { useMemo, useState, type ReactNode } from 'react';
import Constants from 'expo-constants';
import { Pressable, ScrollView, View } from 'react-native';
import { Text } from '@/components/text';
import { router } from 'expo-router';
import Feather from '@/components/icon';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AppSidebarProvider } from '@/components/app-sidebar';
import { Button, ErrorState, Header, LoadingState, Screen } from '@/components/ui';
import { api } from '@/lib/api';
import { recordActivity } from '@/lib/activity';
import { formatDate, formatMoney } from '@/lib/format';
import {
  activityCsv,
  readingNumber,
  reversalsCsv,
  SALES_BOOKS,
  salesBookCsv,
  salesSummaryCsv,
  type ActivityEntry,
  type BookReversal,
  type BookSale,
  type Reading,
  type ReportHeader,
} from '@/lib/readings';
import { reportSaveMessage, saveReportExport } from '@/lib/save-report-export';
import { TAX_PERIODS, taxPeriodRange, type TaxPeriod } from '@/lib/tax-report';
import { appAlert } from '@/providers/ios-alert';
import { useSession } from '@/providers/session';
import { useBranchStore } from '@/store/branch';

interface Books {
  invoiceDetails: ReportHeader['details'];
  sales: BookSale[];
  reversals: BookReversal[];
}

interface SavedJournal {
  id: string;
  businessDate: string;
  documentCount: number;
}

interface Register {
  id: string;
  name: string;
  code: string;
  activeShiftId?: string;
}

function Section({ title, note, children }: { title: string; note?: string; children: ReactNode }) {
  return (
    <View className="gap-1.5">
      <Text className="mt-1 text-[13px] font-bold text-slate-500">{title}</Text>
      {note ? <Text className="text-[13px] leading-5 text-slate-600">{note}</Text> : null}
      <View className="overflow-hidden rounded-2xl bg-white px-4">{children}</View>
    </View>
  );
}

function Chip(props: { label: string; selected: boolean; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: props.selected }}
      onPress={props.onPress}
      className={`min-h-11 justify-center rounded-full px-5 ${
        props.selected ? 'bg-slate-900' : 'bg-slate-200 hover:bg-slate-300'
      }`}
    >
      <Text className={`text-sm font-semibold ${props.selected ? 'text-white' : 'text-slate-900'}`}>
        {props.label}
      </Text>
    </Pressable>
  );
}

function DownloadRow(props: {
  label: string;
  detail?: string;
  disabled?: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Download ${props.label}`}
      accessibilityState={{ disabled: props.disabled }}
      disabled={props.disabled}
      onPress={props.onPress}
      className={`min-h-[52px] flex-row items-center gap-3 border-b border-slate-100 py-2.5 active:bg-slate-50 ${
        props.disabled ? 'opacity-40' : ''
      }`}
    >
      <View className="min-w-0 flex-1">
        <Text className="text-[15px] font-semibold text-slate-900">{props.label}</Text>
        {props.detail ? (
          <Text className="mt-0.5 text-[13px] text-slate-500">{props.detail}</Text>
        ) : null}
      </View>
      <Feather name="download" size={18} color="#123B2A" />
    </Pressable>
  );
}

const empty = (message: string) => (
  <Text className="py-4 text-center text-sm text-slate-500">{message}</Text>
);

const bytes = (text: string) => new TextEncoder().encode(`﻿${text}`);

function ReadingsContent() {
  const { currentUser } = useSession();
  const queryClient = useQueryClient();
  const branch = useBranchStore((state) => state.activeBranch);
  const [period, setPeriod] = useState<TaxPeriod>('month');
  const range = useMemo(() => taxPeriodRange(period), [period]);
  const can = (permission: string) =>
    Boolean(currentUser?.permissions.includes(permission as never));
  const canExport = can('reports:view_tax');
  const [chosenId, setChosenId] = useState<string | null>(null);
  const days = (Date.parse(range.to) - Date.parse(range.from)) / 86_400_000;

  const registers = useQuery({
    queryKey: ['registers', branch?.id],
    enabled: Boolean(branch?.id),
    queryFn: () => api<Register[]>(`/registers?branchId=${branch!.id}`),
  });
  const readings = useQuery({
    queryKey: ['readings', branch?.id, range.from, range.to],
    enabled: Boolean(branch?.id),
    queryFn: () =>
      api<Reading[]>(`/readings?branchId=${branch!.id}&from=${range.from}&to=${range.to}`),
  });

  const zReading = useMutation({
    mutationFn: (register: Register) =>
      api<Reading>('/readings/z', {
        method: 'POST',
        body: JSON.stringify({ branchId: branch!.id, registerId: register.id }),
      }),
    onSuccess: (reading) => {
      void queryClient.invalidateQueries({ queryKey: ['readings'] });
      router.push({ pathname: '/reading', params: { id: reading.id } });
    },
    onError: (error) => appAlert('Could not do the Z reading', error.message),
  });
  const confirmZ = (register: Register) =>
    appAlert(
      `End the day for ${register.name}?`,
      'The Z reading totals every sale since the last one and adds them to the grand total. After it, this register cannot sell or refund again until tomorrow. It cannot be undone. Sync any offline sales first.',
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Do Z reading', style: 'destructive', onPress: () => zReading.mutate(register) },
      ],
    );

  // Every BIR report is about one machine.
  const register =
    registers.data?.find((item) => item.id === chosenId) ?? registers.data?.[0] ?? null;
  const journals = useQuery({
    queryKey: ['journals', branch?.id, register?.id, range.from, range.to],
    enabled: Boolean(branch?.id && register && canExport),
    queryFn: () =>
      api<SavedJournal[]>(
        `/readings/journals?branchId=${branch!.id}&registerId=${register!.id}&from=${range.from}&to=${range.to}`,
      ),
  });

  const download = useMutation({
    mutationFn: async (file: {
      name: string;
      format: 'csv' | 'txt';
      build: () => Promise<string>;
    }) => {
      const fileName = `${file.name}.${file.format}`;
      const result = await saveReportExport(bytes(await file.build()), fileName, file.format);
      if (result.status !== 'cancelled') {
        recordActivity({
          branchId: branch?.id,
          action: 'report.exported',
          entity: 'report',
          detail: fileName,
        });
      }
      return result;
    },
    onSuccess: (result) => {
      if (result.status !== 'cancelled') appAlert('File saved', reportSaveMessage(result));
    },
    onError: (error) => appAlert('Could not save the file', error.message),
  });
  const scope = `branchId=${branch?.id}&registerId=${register?.id}&from=${range.from}&to=${range.to}`;
  const fileRange = `${range.from}-to-${range.to}`;
  const saveBook = (name: string, build: (books: Books, header: ReportHeader) => string) =>
    download.mutate({
      name: `${name}-${register!.code}-${fileRange}`,
      format: 'csv',
      build: async () => {
        const books = await api<Books>(`/readings/books?${scope}`);
        return build(books, {
          details: books.invoiceDetails,
          software: `Ximo POS ${Constants.expoConfig?.version ?? ''}`.trim(),
          terminal: `${register!.name} (${register!.code})`,
          generatedAt: formatDate(new Date().toISOString()),
          user: currentUser?.displayName ?? '',
          period: `${range.from} to ${range.to}`,
        });
      },
    });
  const reports: Array<{ label: string; save: () => void; disabled?: boolean }> = [
    {
      label: 'BIR sales summary',
      save: () =>
        saveBook('bir-sales-summary', (_books, header) =>
          salesSummaryCsv(
            (readings.data ?? []).filter((reading) => reading.registerId === register!.id),
            header,
          ),
        ),
    },
    ...SALES_BOOKS.map((book) => ({
      label: book.label,
      save: () =>
        saveBook(`${book.id.replace('_', '-')}-sales-book`, (books, header) =>
          salesBookCsv(book.id, books.sales, header),
        ),
    })),
    ...(['void', 'return'] as const).map((kind) => ({
      label: kind === 'void' ? 'Void report' : 'Return and refund report',
      save: () =>
        saveBook(`${kind}-report`, (books, header) => reversalsCsv(kind, books.reversals, header)),
    })),
    ...(can('audit:read')
      ? [
          {
            label: 'Activity log (whole branch)',
            disabled: days > 31,
            save: () =>
              download.mutate({
                name: `activity-log-${fileRange}`,
                format: 'csv',
                build: async () => {
                  const [books, entries] = await Promise.all([
                    api<Books>(`/readings/books?${scope}`),
                    api<ActivityEntry[]>(
                      `/readings/activity?branchId=${branch!.id}&from=${range.from}&to=${range.to}`,
                    ),
                  ]);
                  return activityCsv(entries, {
                    details: books.invoiceDetails,
                    software: `Ximo POS ${Constants.expoConfig?.version ?? ''}`.trim(),
                    terminal: `All registers of ${branch!.name}`,
                    generatedAt: formatDate(new Date().toISOString()),
                    user: currentUser?.displayName ?? '',
                    period: `${range.from} to ${range.to}`,
                  });
                },
              }),
          },
        ]
      : []),
    {
      label: 'E-journal for the whole period',
      disabled: days > 31,
      save: () =>
        download.mutate({
          name: `e-journal-${register!.code}-${fileRange}`,
          format: 'txt',
          build: async () => (await api<{ content: string }>(`/readings/journal?${scope}`)).content,
        }),
    },
  ];

  const zReadings = (readings.data ?? []).filter((reading) => reading.kind === 'z');
  const registerName = (id?: string) =>
    registers.data?.find((register) => register.id === id)?.name ?? 'Register';

  return (
    <Screen>
      <Header
        title="BIR readings"
        subtitle={`${branch?.name ?? ''} · ${range.from} to ${range.to}`}
        showBack
        backLabel="Reports"
        fallbackHref="/reports"
      />
      <ScrollView contentContainerClassName="px-4 pb-8 pt-1">
        <View className="w-full max-w-3xl gap-3 self-center">
          <View className="flex-row flex-wrap gap-2">
            {TAX_PERIODS.map((item) => (
              <Chip
                key={item.id}
                label={item.label}
                selected={item.id === period}
                onPress={() => setPeriod(item.id)}
              />
            ))}
          </View>

          {registers.isError || readings.isError ? (
            <ErrorState
              message={(registers.error ?? readings.error)!.message}
              retry={() => {
                void registers.refetch();
                void readings.refetch();
              }}
            />
          ) : !registers.data || !readings.data ? (
            <LoadingState />
          ) : (
            <>
              <Section
                title="End of day"
                note="Do the Z reading once a day for each register, after its last shift is closed. The register then stays closed until tomorrow. A missed day is done by itself when the next shift opens."
              >
                {registers.data.length
                  ? registers.data.map((register) => {
                      const last = zReadings.find((reading) => reading.registerId === register.id);
                      return (
                        <View
                          key={register.id}
                          className="flex-row items-center gap-3 border-b border-slate-100 py-3"
                        >
                          <View className="min-w-0 flex-1">
                            <Text className="text-[15px] font-semibold text-slate-900">
                              {register.name}
                            </Text>
                            <Text className="mt-0.5 text-[13px] text-slate-500">
                              {register.activeShiftId
                                ? 'Shift still open'
                                : last
                                  ? `Last Z: ${last.businessDate}`
                                  : 'No Z reading in this period'}
                            </Text>
                          </View>
                          <View className="w-40">
                            <Button
                              title="Z reading"
                              variant="secondary"
                              disabled={zReading.isPending || Boolean(register.activeShiftId)}
                              onPress={() => confirmZ(register)}
                            />
                          </View>
                        </View>
                      );
                    })
                  : empty('No registers in this branch.')}
              </Section>

              {canExport && register ? (
                <>
                  {registers.data.length > 1 ? (
                    <View className="mt-1 flex-row flex-wrap gap-2">
                      {registers.data.map((item) => (
                        <Chip
                          key={item.id}
                          label={item.name}
                          selected={item.id === register.id}
                          onPress={() => setChosenId(item.id)}
                        />
                      ))}
                    </View>
                  ) : null}
                  <Section title={`BIR reports · ${register.name}`}>
                    {reports.map((report) => (
                      <DownloadRow
                        key={report.label}
                        label={report.label}
                        disabled={download.isPending || report.disabled}
                        onPress={report.save}
                      />
                    ))}
                    {days > 31 ? (
                      <Text className="py-3 text-[13px] text-slate-500">
                        Choose a month or less for the activity log and e-journal.
                      </Text>
                    ) : null}
                  </Section>
                  <Section
                    title={`Saved e-journals · ${register.name}`}
                    note="Saved by itself with every Z reading. It cannot be changed."
                  >
                    {journals.isError
                      ? empty(journals.error.message)
                      : !journals.data
                        ? empty('Loading…')
                        : journals.data.length
                          ? journals.data.map((item) => (
                              <DownloadRow
                                key={item.id}
                                label={item.businessDate}
                                detail={`${item.documentCount} documents`}
                                disabled={download.isPending}
                                onPress={() =>
                                  download.mutate({
                                    name: `e-journal-${register.code}-${item.businessDate}`,
                                    format: 'txt',
                                    build: async () =>
                                      (
                                        await api<{ content: string }>(
                                          `/readings/journals/${item.id}`,
                                        )
                                      ).content,
                                  })
                                }
                              />
                            ))
                          : empty('No saved journals in this period.')}
                  </Section>
                </>
              ) : null}

              <Section title={`Readings (${readings.data.length})`}>
                {readings.data.length
                  ? readings.data.map((reading) => (
                      <Pressable
                        key={reading.id}
                        accessibilityRole="button"
                        onPress={() =>
                          router.push({
                            pathname: '/reading',
                            params: { id: reading.id, view: '1' },
                          })
                        }
                        className="border-b border-slate-100 py-3 active:bg-slate-50"
                      >
                        <View className="flex-row justify-between gap-3">
                          <Text className="shrink text-[15px] font-semibold text-slate-900">
                            {readingNumber(reading)} · {registerName(reading.registerId)}
                          </Text>
                          <Text className="text-[15px] font-bold text-slate-900">
                            {formatMoney(reading.data.netSales)}
                          </Text>
                        </View>
                        <Text className="mt-0.5 text-[13px] text-slate-500">
                          {reading.businessDate} · {reading.data.invoices.count} invoices ·{' '}
                          {reading.data.printedBy}
                        </Text>
                      </Pressable>
                    ))
                  : empty('No readings in this period.')}
              </Section>
            </>
          )}
        </View>
      </ScrollView>
    </Screen>
  );
}

export default function ReadingsScreen() {
  return (
    <AppSidebarProvider>
      <ReadingsContent />
    </AppSidebarProvider>
  );
}

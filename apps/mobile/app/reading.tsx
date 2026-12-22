import { View } from 'react-native';
import { useLocalSearchParams, router } from 'expo-router';
import { useMutation, useQuery } from '@tanstack/react-query';
import { InvoicePaper } from '@/components/invoice-paper';
import { KeyboardSafeScrollView as ScrollView } from '@/components/keyboard-safe';
import { Button, ErrorState, Header, LoadingState, Screen } from '@/components/ui';
import { api } from '@/lib/api';
import { buildReading, readingNumber, type Reading } from '@/lib/readings';
import { printInvoice, shareInvoice } from '@/lib/print-receipt';
import { appAlert } from '@/providers/ios-alert';
import { useSession } from '@/providers/session';
import { useBranchStore } from '@/store/branch';

export default function ReadingScreen() {
  const { currentUser } = useSession();
  const branch = useBranchStore((state) => state.activeBranch);
  const { id, view } = useLocalSearchParams<{ id: string; view?: string }>();
  const query = useQuery({
    queryKey: ['reading', id],
    queryFn: () => api<Reading>(`/readings/${id}`),
  });
  const slip = query.data ? buildReading(query.data, { reprint: view === '1' }) : null;
  const printerEnabled = currentUser?.modules.includes('receipt_printer') ?? false;
  const print = useMutation({
    mutationFn: () =>
      printInvoice({
        id,
        kind: 'register_reading',
        reprint: view === '1',
        invoice: slip!,
        total: query.data!.data.netSales,
        organizationId: currentUser?.organization.id,
        branchId: branch?.id,
        printerEnabled,
      }),
    onError: (error) => appAlert('Could not print the reading', error.message),
  });

  return (
    <Screen>
      <Header
        title={query.data?.kind === 'z' ? 'Z reading' : 'X reading'}
        subtitle={query.data ? readingNumber(query.data) : undefined}
        showBack
        backLabel="Back"
        fallbackHref="/readings"
      />
      {query.isError ? (
        <ErrorState message={query.error.message} retry={() => void query.refetch()} />
      ) : !slip ? (
        <LoadingState />
      ) : (
        <>
          <ScrollView contentContainerClassName="px-[18px] pb-4 pt-2">
            <View className="mx-auto w-full max-w-md">
              <InvoicePaper invoice={slip} />
            </View>
          </ScrollView>
          <View className="px-[18px] pb-4 pt-2">
            <View className="mx-auto w-full max-w-md gap-2.5">
              <View className="flex-row gap-2.5">
                <View className="flex-1">
                  <Button
                    title={print.isPending ? 'Printing…' : 'Print'}
                    variant="secondary"
                    disabled={!printerEnabled || print.isPending}
                    onPress={() => print.mutate()}
                  />
                </View>
                <View className="flex-1">
                  <Button
                    title="Send"
                    variant="secondary"
                    onPress={() =>
                      void shareInvoice({
                        id,
                        kind: 'register_reading',
                        reprint: view === '1',
                        invoice: slip,
                        branchId: branch?.id,
                      })
                    }
                  />
                </View>
              </View>
              <Button
                title="Done"
                onPress={() => (router.canGoBack() ? router.back() : router.replace('/(tabs)/pos'))}
              />
            </View>
          </View>
        </>
      )}
    </Screen>
  );
}

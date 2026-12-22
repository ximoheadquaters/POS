import { View } from 'react-native';
import { useLocalSearchParams, router } from 'expo-router';
import { useMutation, useQuery } from '@tanstack/react-query';
import { InvoicePaper } from '@/components/invoice-paper';
import { KeyboardSafeScrollView as ScrollView } from '@/components/keyboard-safe';
import { Button, ErrorState, Header, LoadingState, Screen } from '@/components/ui';
import { api } from '@/lib/api';
import { buildReturnSlip, type ReturnSlip } from '@/lib/invoice';
import { printInvoice, shareInvoice } from '@/lib/print-receipt';
import { appAlert } from '@/providers/ios-alert';
import { useSession } from '@/providers/session';
import { useBranchStore } from '@/store/branch';

export default function ReturnSlipScreen() {
  const { currentUser } = useSession();
  const branch = useBranchStore((state) => state.activeBranch);
  const { id, view } = useLocalSearchParams<{ id: string; view?: string }>();
  const query = useQuery({
    queryKey: ['return-slip', id],
    queryFn: () => api<ReturnSlip>(`/returns/${id}`),
  });
  const slip = query.data
    ? buildReturnSlip(query.data, {
        businessName: currentUser?.organization.name,
        reprint: view === '1',
      })
    : null;
  const printerEnabled = currentUser?.modules.includes('receipt_printer') ?? false;
  const print = useMutation({
    mutationFn: () =>
      printInvoice({
        id,
        kind: 'return',
        reprint: view === '1',
        invoice: slip!,
        total: query.data!.refundTotal,
        organizationId: currentUser?.organization.id,
        branchId: branch?.id,
        printerEnabled,
      }),
    onError: (error) => appAlert('Could not print the return slip', error.message),
  });

  return (
    <Screen>
      <Header
        title="Return slip"
        subtitle={query.data?.returnNumber}
        showBack
        backLabel="Back"
        fallbackHref="/(tabs)/sales"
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
                        kind: 'return',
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
                onPress={() =>
                  view === '1' && router.canGoBack()
                    ? router.back()
                    : router.dismissTo('/(tabs)/pos')
                }
              />
            </View>
          </View>
        </>
      )}
    </Screen>
  );
}

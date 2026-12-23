import { navigateOnce } from '@/lib/navigation';
import { useEffect } from 'react';
import { appAlert } from '@/providers/ios-alert';
import { Platform, View } from 'react-native';
import { Text } from '@/components/text';
import { KeyboardSafeScrollView as ScrollView } from '@/components/keyboard-safe';
import { router, useLocalSearchParams } from 'expo-router';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { formatMoney } from '@/lib/format';
import { useSession } from '@/providers/session';
import { Button, ErrorState, Header, LoadingState, Screen } from '@/components/ui';

interface SaleDetail {
  id: string;
  receiptNumber: string;
  status: string;
  subtotal: string;
  discountTotal: string;
  taxTotal: string;
  total: string;
  changeDue: string;
  branchName: string;
  cashierName: string;
  completedAt: string;
  items: Array<{
    id: string;
    productName: string;
    quantity: number;
    unitPrice: string;
    lineTotal: string;
    returnedQuantity: number;
  }>;
  payments: Array<{ method: string; kind: string; amount: string }>;
  returns?: Array<{ id: string; returnNumber: string }>;
}

import { AppSidebarProvider } from '@/components/app-sidebar';

function SaleDetailsContent() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { currentUser, refreshUser } = useSession();

  useEffect(() => {
    void refreshUser().catch(() => undefined);
  }, [refreshUser]);

  const query = useQuery({
    queryKey: ['sale', id],
    queryFn: () => api<SaleDetail>(`/sales/${id}`),
  });
  if (query.isLoading)
    return (
      <Screen>
        <Header title="Receipt Details" showBack backLabel="Sales" fallbackHref="/(tabs)/sales" />
        <LoadingState />
      </Screen>
    );
  if (query.isError)
    return (
      <Screen>
        <Header title="Receipt Details" showBack backLabel="Sales" fallbackHref="/(tabs)/sales" />
        <ErrorState message={query.error.message} retry={() => void query.refetch()} />
      </Screen>
    );
  const sale = query.data!;
  return (
    <Screen>
      <Header
        title="Receipt Details"
        subtitle={sale.receiptNumber}
        showBack
        backLabel="Sales"
        fallbackHref="/(tabs)/sales"
      />
      <ScrollView contentContainerClassName="mx-auto w-full max-w-[760px] p-5 pb-10">
        <View className="rounded-2xl bg-white p-5">
          <Text className="text-sm text-slate-500">{sale.branchName}</Text>
          <Text className="mt-1 text-sm text-slate-500">
            {new Date(sale.completedAt).toLocaleString()} · {sale.cashierName}
          </Text>
          <Text className="mt-5 text-3xl font-black text-brand-700">{formatMoney(sale.total)}</Text>
          <Text className="mt-1 text-xs capitalize text-slate-400">
            {sale.status.replace('_', ' ')}
          </Text>
        </View>
        <Text className="mb-3 mt-6 text-lg font-bold">Items</Text>
        <View className="rounded-2xl bg-white">
          {sale.items.map((item) => (
            <View key={item.id} className="flex-row border-b border-slate-100 p-4">
              <View className="flex-1">
                <Text className="text-base font-semibold text-slate-900">{item.productName}</Text>
                <Text className="mt-1 text-sm text-slate-500">
                  {item.quantity} × {formatMoney(item.unitPrice)}
                  {item.returnedQuantity ? ` · ${item.returnedQuantity} returned` : ''}
                </Text>
              </View>
              <Text className="font-bold">{formatMoney(item.lineTotal)}</Text>
            </View>
          ))}
        </View>
        <View className="mt-6 gap-3">
          <Button
            title="View or print receipt"
            variant="secondary"
            onPress={() =>
              router.push({
                pathname: '/receipt',
                params: {
                  id: sale.id,
                  number: sale.receiptNumber,
                  total: sale.total,
                  change: sale.changeDue,
                  method: sale.payments.find((payment) => payment.kind !== 'refund')?.method,
                  view: '1',
                },
              })
            }
          />
          {currentUser?.permissions.includes('returns:create') &&
          currentUser?.modules.includes('returns')
            ? sale.returns?.map((item) => (
                <Button
                  key={item.id}
                  title={`Return slip ${item.returnNumber}`}
                  variant="secondary"
                  onPress={() =>
                    router.push({ pathname: '/return-slip', params: { id: item.id, view: '1' } })
                  }
                />
              ))
            : null}
          {currentUser?.permissions.includes('returns:create') &&
          currentUser?.modules.includes('returns') &&
          ['completed', 'partially_refunded'].includes(sale.status) ? (
            <Button
              title="Return items"
              variant="danger"
              onPress={() => {
                if (Platform.OS === 'web' || typeof window !== 'undefined') {
                  navigateOnce(`/return/${sale.id}`);
                } else {
                  appAlert('Start return?', 'The original sale will be preserved.', [
                    { text: 'Cancel', style: 'cancel' },
                    { text: 'Continue', onPress: () => navigateOnce(`/return/${sale.id}`) },
                  ]);
                }
              }}
            />
          ) : null}
          <Button title="Back To Sales" variant="secondary" onPress={() => router.back()} />
        </View>
      </ScrollView>
    </Screen>
  );
}

export default function SaleDetailsScreen() {
  return (
    <AppSidebarProvider>
      <SaleDetailsContent />
    </AppSidebarProvider>
  );
}

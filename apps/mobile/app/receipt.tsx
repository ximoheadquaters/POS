import Feather from '@/components/icon';
import { useEffect, useMemo, useRef, useState } from 'react';
import { appAlert } from '@/providers/ios-alert';
import { Modal, Pressable, View } from 'react-native';
import { Text } from '@/components/text';
import { KeyboardSafeScrollView as ScrollView } from '@/components/keyboard-safe';
import { router, useLocalSearchParams } from 'expo-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Field, Screen } from '@/components/ui';
import { api } from '@/lib/api';
import { formatMoney } from '@/lib/format';
import { InvoicePaper } from '@/components/invoice-paper';
import { buildInvoice, type InvoiceSale } from '@/lib/invoice';
import { getOfflineSales } from '@/lib/offline-sales';
import { printInvoice, shareInvoice } from '@/lib/print-receipt';
import { useBusinessSettings } from '@/lib/sale-total';
import { paymentLabel } from '@/lib/sell-display';
import {
  DEFAULT_RECEIPT_PRINTER_SETTINGS,
  getReceiptPrinterSettings,
} from '@/hardware/receipt-printer-settings';
import { useSession } from '@/providers/session';
import { useBranchStore } from '@/store/branch';
import { useShiftStore } from '@/store/shift';

export default function ReceiptScreen() {
  const { currentUser } = useSession();
  const branch = useBranchStore((state) => state.activeBranch);
  const params = useLocalSearchParams<{
    id: string;
    number: string;
    total: string;
    change: string;
    offline?: string;
    method?: string;
    /** Opened from an earlier sale, not straight after payment. */
    view?: string;
  }>();
  const viewing = params.view === '1';
  const offline = params.offline === '1';
  const printerEnabled = currentUser?.modules.includes('receipt_printer') ?? false;
  const printerSettingsQuery = useQuery({
    queryKey: ['receipt-printer-settings', currentUser?.organization.id, branch?.id],
    queryFn: () => getReceiptPrinterSettings(currentUser?.organization.id, branch?.id),
  });
  const printerSettings = printerSettingsQuery.data ?? DEFAULT_RECEIPT_PRINTER_SETTINGS;
  const sale = useQuery({
    queryKey: ['sale-receipt', params.id],
    queryFn: async () => {
      if (!offline) return api<InvoiceSale>(`/sales/${params.id}`);
      const queued = (await getOfflineSales()).find((item) => item.id === params.id);
      if (!queued?.receipt) throw new Error('This sale is no longer on the device.');
      return queued.receipt;
    },
    enabled: Boolean(params.id),
    // Once an offline sale has synced it leaves the device, so keep the copy already loaded.
    ...(offline ? { staleTime: Infinity, networkMode: 'always' as const } : {}),
  });
  const settings = useBusinessSettings();
  const receipt = useMemo(
    () =>
      sale.data
        ? buildInvoice(sale.data, {
            number: params.number,
            total: params.total,
            change: params.change,
            businessName: currentUser?.organization.name,
            headerMessage: settings.data?.receiptHeader,
            footerMessage: settings.data?.receiptFooter,
            reprint: viewing,
          })
        : null,
    [
      currentUser?.organization.name,
      params.change,
      params.number,
      params.total,
      sale.data,
      settings.data?.receiptFooter,
      settings.data?.receiptHeader,
      viewing,
    ],
  );
  const print = useMutation({
    mutationFn: async () => {
      if (!receipt) throw new Error('The receipt is still loading.');
      await printInvoice({
        id: params.id,
        kind: 'sale',
        reprint: viewing,
        invoice: receipt,
        total: params.total,
        change: params.change,
        organizationId: currentUser?.organization.id,
        branchId: branch?.id,
        printerEnabled,
      });
    },
    onError: (error) => appAlert('Could not print receipt', error.message),
  });
  const autoPrintAttempt = useRef<string | null>(null);
  useEffect(() => {
    if (
      viewing ||
      !printerEnabled ||
      !printerSettings.autoPrintAfterSale ||
      printerSettingsQuery.isLoading ||
      sale.isLoading ||
      settings.isLoading ||
      !sale.data ||
      autoPrintAttempt.current === params.id
    ) {
      return;
    }

    autoPrintAttempt.current = params.id;
    print.mutate();
  }, [
    params.id,
    printerEnabled,
    printerSettings.autoPrintAfterSale,
    printerSettingsQuery.isLoading,
    sale.data,
    sale.isLoading,
    settings.isLoading,
    viewing,
  ]);

  const activeShift = useShiftStore((state) => state.activeShift);
  const queryClient = useQueryClient();
  const [undoVisible, setUndoVisible] = useState(false);
  const [managerPin, setManagerPin] = useState('');
  const method = params.method ?? 'cash';
  const canUndo =
    !offline &&
    !viewing &&
    Boolean(sale.data && activeShift && branch) &&
    Boolean(currentUser?.modules.includes('returns')) &&
    Boolean(currentUser?.permissions.includes('returns:create'));

  const undo = useMutation({
    mutationFn: () =>
      api<{ id: string }>(`/returns/sales/${params.id}`, {
        method: 'POST',
        body: JSON.stringify({
          branchId: branch!.id,
          registerId: activeShift!.registerId,
          shiftId: activeShift!.id,
          reason: 'Sale undone at the register',
          isVoid: true,
          restock: true,
          refundMethod: sale.data!.payments[0]?.method ?? method,
          managerPin: managerPin.trim(),
          items: sale.data!.items.map((item) => ({ saleItemId: item.id, quantity: item.quantity })),
        }),
      }),
    onSuccess: (created) => {
      for (const key of ['sales', 'inventory', 'pos-products', 'dashboard', 'reports']) {
        void queryClient.invalidateQueries({ queryKey: [key] });
      }
      setUndoVisible(false);
      router.replace({ pathname: '/return-slip', params: { id: created.id } });
      appAlert(
        'Sale undone',
        `${formatMoney(params.total)} to give back${
          method === 'cash' ? ' from the drawer' : ` through ${paymentLabel(method)}`
        }. The items are back in stock.`,
      );
    },
  });

  const hasChange = !viewing && Number(params.change) > 0;
  const printDisabled =
    print.isPending || sale.isLoading || printerSettingsQuery.isLoading || !printerEnabled;

  return (
    <Screen>
      <ScrollView contentContainerClassName="grow px-[18px] pb-4 pt-6">
        <View className="mx-auto w-full max-w-md">
          <View className="items-center gap-1.5 pb-3.5">
            <View className="h-14 w-14 items-center justify-center rounded-full bg-brand-50">
              <Feather name="check" size={28} color="#123B2A" />
            </View>
            <Text className="mt-1 text-xl font-extrabold text-slate-900">
              {offline ? 'Sale saved offline' : viewing ? 'Receipt' : 'Sale complete'}
            </Text>
            <Text className="text-sm text-slate-500">
              {hasChange ? 'Give change' : `Paid by ${paymentLabel(method)}`}
            </Text>
            <Text className="text-[46px] font-extrabold leading-[52px] tracking-tighter text-brand-700">
              {formatMoney(hasChange ? params.change : params.total)}
            </Text>
          </View>

          {offline ? (
            <Text className="mb-3 rounded-2xl bg-amber-50 p-3.5 text-center text-sm text-amber-900">
              {receipt?.title === 'INVOICE'
                ? 'Saved on this device. This invoice number is final, and the sale will sync when the internet returns.'
                : 'Saved on this device. It will sync when the internet returns and get its final number then.'}
            </Text>
          ) : null}
          {sale.isError ? (
            <Text className="rounded-2xl bg-amber-50 p-3.5 text-center text-sm text-amber-900">
              The sale is saved. The receipt preview could not load.
            </Text>
          ) : receipt ? (
            <InvoicePaper invoice={receipt} />
          ) : (
            <View className="h-64 rounded-2xl bg-white" />
          )}
        </View>
      </ScrollView>

      <View className="px-[18px] pb-4 pt-2">
        <View className="mx-auto w-full max-w-md gap-2.5">
          <View className="flex-row gap-2.5">
            {[
              {
                label: print.isPending ? 'Printing…' : 'Print',
                icon: 'printer' as const,
                disabled: printDisabled,
                press: () => print.mutate(),
              },
              {
                label: 'Send e-receipt',
                icon: 'send' as const,
                disabled: !receipt,
                press: () =>
                  void (
                    receipt &&
                    shareInvoice({
                      id: params.id,
                      kind: 'sale',
                      reprint: viewing,
                      invoice: receipt,
                      branchId: branch?.id,
                    })
                  ),
              },
            ].map((action) => (
              <Pressable
                key={action.icon}
                accessibilityRole="button"
                accessibilityState={{ disabled: action.disabled }}
                disabled={action.disabled}
                onPress={action.press}
                className={`h-[52px] flex-1 flex-row items-center justify-center gap-2 rounded-[14px] border border-slate-300 bg-white active:bg-slate-100 ${
                  action.disabled ? 'opacity-40' : ''
                }`}
              >
                <Feather name={action.icon} size={18} color="#10261C" />
                <Text className="text-[15px] font-bold text-slate-900">{action.label}</Text>
              </Pressable>
            ))}
          </View>
          {!printerEnabled ? (
            <Text className="text-center text-xs text-slate-500">
              To print, turn on the receipt printer in More › Printer & scanner.
            </Text>
          ) : null}
          <Pressable
            accessibilityRole="button"
            onPress={() =>
              viewing && router.canGoBack() ? router.back() : router.dismissTo('/(tabs)/pos')
            }
            className="h-16 items-center justify-center rounded-[18px] bg-brand-700 active:bg-brand-800"
          >
            <Text className="text-[19px] font-extrabold text-white">
              {viewing ? 'Back' : 'New sale'}
            </Text>
          </Pressable>
          {canUndo ? (
            <Pressable
              accessibilityRole="button"
              onPress={() => {
                setManagerPin('');
                undo.reset();
                setUndoVisible(true);
              }}
              className="h-11 items-center justify-center rounded-xl active:bg-slate-100"
            >
              <Text className="text-sm font-semibold text-slate-500">
                Undo this sale (manager PIN)
              </Text>
            </Pressable>
          ) : null}
        </View>
      </View>

      <Modal
        visible={undoVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setUndoVisible(false)}
      >
        <View className="flex-1 items-center justify-center bg-black/40 p-4">
          <View className="w-full max-w-sm rounded-3xl bg-white p-6">
            <Text className="text-lg font-extrabold text-slate-900">Undo this sale?</Text>
            <Text className="mb-4 mt-1 text-sm text-slate-500">
              Give back {formatMoney(params.total)}. All items return to stock, and the sale stays
              in the records as refunded.
            </Text>
            <Field
              label="Manager PIN"
              value={managerPin}
              onChangeText={setManagerPin}
              secureTextEntry
              autoFocus
              keyboardType="number-pad"
              maxLength={8}
              error={undo.error?.message}
            />
            <View className="mt-2 flex-row gap-3">
              <View className="flex-1">
                <Button
                  title="Keep sale"
                  variant="secondary"
                  disabled={undo.isPending}
                  onPress={() => setUndoVisible(false)}
                />
              </View>
              <View className="flex-1">
                <Button
                  title={undo.isPending ? 'Undoing…' : 'Undo sale'}
                  variant="danger"
                  disabled={undo.isPending || managerPin.trim().length < 4}
                  onPress={() => undo.mutate()}
                />
              </View>
            </View>
          </View>
        </View>
      </Modal>
    </Screen>
  );
}

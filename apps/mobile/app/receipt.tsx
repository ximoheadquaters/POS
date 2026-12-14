import Feather from '@expo/vector-icons/Feather';
import { useEffect, useMemo, useRef, useState } from 'react';
import { appAlert } from '@/providers/ios-alert';
import { Modal, Platform, Pressable, Share, Text, View } from 'react-native';
import { KeyboardSafeScrollView as ScrollView } from '@/components/keyboard-safe';
import { router, useLocalSearchParams } from 'expo-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Field, Screen } from '@/components/ui';
import { api } from '@/lib/api';
import { formatDate, formatMoney } from '@/lib/format';
import { paymentLabel, receiptText, type ReceiptContent } from '@/lib/sell-display';
import { getHardwareDriver, HardwareUnavailableError } from '@/hardware/registry';
import {
  applyReceiptPrinterSettings,
  DEFAULT_RECEIPT_PRINTER_SETTINGS,
  getReceiptPrinterSettings,
} from '@/hardware/receipt-printer-settings';
import { useSession } from '@/providers/session';
import { useBranchStore } from '@/store/branch';
import { useShiftStore } from '@/store/shift';

interface PrintableSale {
  subtotal: string;
  discountTotal: string;
  taxTotal: string;
  branchName: string;
  branchAddress?: string | null;
  cashierName: string;
  completedAt: string;
  items: Array<{
    id: string;
    productName: string;
    quantity: number;
    unitPrice: string;
    lineTotal: string;
  }>;
  payments: Array<{ method: string; kind: string; amount: string; tendered?: string | null }>;
}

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
  }>();
  const offline = params.offline === '1';
  const printerEnabled = currentUser?.modules.includes('receipt_printer') ?? false;
  const printerSettingsQuery = useQuery({
    queryKey: ['receipt-printer-settings', currentUser?.organization.id, branch?.id],
    queryFn: () => getReceiptPrinterSettings(currentUser?.organization.id, branch?.id),
  });
  const printerSettings = printerSettingsQuery.data ?? DEFAULT_RECEIPT_PRINTER_SETTINGS;
  const sale = useQuery({
    queryKey: ['sale-receipt', params.id],
    queryFn: () => api<PrintableSale>(`/sales/${params.id}`),
    enabled: Boolean(params.id) && !offline,
  });
  const print = useMutation({
    mutationFn: async () => {
      if (!printerEnabled) {
        throw new HardwareUnavailableError(
          'receipt_printer',
          'Enable the receipt-printer module in Hardware devices before printing.',
        );
      }
      const printer = getHardwareDriver('receipt_printer');
      const status = await printer.status();
      if (status.state !== 'ready') {
        throw new HardwareUnavailableError('receipt_printer', status.detail);
      }
      // Read device storage at print time so a cached query cannot use an old printer.
      const savedPrinterSettings = await getReceiptPrinterSettings(
        currentUser?.organization.id,
        branch?.id,
      );
      await printer.print({
        saleId: params.id,
        receiptNumber: params.number,
        ...applyReceiptPrinterSettings(savedPrinterSettings),
        businessName: currentUser?.organization.name,
        branchName: sale.data?.branchName,
        branchAddress: sale.data?.branchAddress,
        cashierName: sale.data?.cashierName ?? currentUser?.displayName,
        completedAt: sale.data?.completedAt,
        currency: currentUser?.organization.currency,
        subtotal: sale.data?.subtotal,
        discountTotal: sale.data?.discountTotal,
        taxTotal: sale.data?.taxTotal,
        total: params.total,
        changeDue: params.change,
        items: sale.data?.items,
        payments: sale.data?.payments,
      });
    },
    onError: (error) => appAlert('Could not print receipt', error.message),
  });
  const autoPrintAttempt = useRef<string | null>(null);
  useEffect(() => {
    if (
      offline ||
      !printerEnabled ||
      !printerSettings.autoPrintAfterSale ||
      printerSettingsQuery.isLoading ||
      sale.isLoading ||
      !sale.data ||
      autoPrintAttempt.current === params.id
    ) {
      return;
    }

    autoPrintAttempt.current = params.id;
    print.mutate();
  }, [
    offline,
    params.id,
    printerEnabled,
    printerSettings.autoPrintAfterSale,
    printerSettingsQuery.isLoading,
    sale.data,
    sale.isLoading,
  ]);

  const activeShift = useShiftStore((state) => state.activeShift);
  const queryClient = useQueryClient();
  const [undoVisible, setUndoVisible] = useState(false);
  const [managerPin, setManagerPin] = useState('');
  const method = params.method ?? 'cash';
  const canUndo =
    !offline &&
    Boolean(sale.data && activeShift && branch) &&
    Boolean(currentUser?.modules.includes('returns')) &&
    Boolean(currentUser?.permissions.includes('returns:create'));

  const undo = useMutation({
    mutationFn: () =>
      api(`/returns/sales/${params.id}`, {
        method: 'POST',
        body: JSON.stringify({
          branchId: branch!.id,
          registerId: activeShift!.registerId,
          shiftId: activeShift!.id,
          reason: 'Sale undone at the register',
          restock: true,
          refundMethod: sale.data!.payments[0]?.method ?? method,
          managerPin: managerPin.trim(),
          items: sale.data!.items.map((item) => ({ saleItemId: item.id, quantity: item.quantity })),
        }),
      }),
    onSuccess: () => {
      for (const key of ['sales', 'inventory', 'pos-products', 'dashboard', 'reports']) {
        void queryClient.invalidateQueries({ queryKey: [key] });
      }
      setUndoVisible(false);
      router.dismissTo('/(tabs)/pos');
      appAlert(
        'Sale undone',
        `${formatMoney(params.total)} to give back${
          method === 'cash' ? ' from the drawer' : ` through ${paymentLabel(method)}`
        }. The items are back in stock.`,
      );
    },
  });

  const receipt = useMemo((): ReceiptContent | null => {
    if (!sale.data) return null;
    const { items, payments, taxTotal, discountTotal, branchName, branchAddress } = sale.data;
    const amount = (value: string | number) => formatMoney(value).replace('₱', '');
    const tax = Number(taxTotal);
    const paid = payments.filter((payment) => payment.kind !== 'refund');
    return {
      businessName: currentUser?.organization.name ?? 'Receipt',
      branchLine: [branchName, branchAddress].filter(Boolean).join(' · '),
      number: params.number,
      date: formatDate(sale.data.completedAt),
      items: items.map((item) => ({
        label: `${item.quantity} × ${item.productName}`,
        // Full price: the discount has its own line below.
        amount: amount(Number(item.unitPrice) * Number(item.quantity)),
      })),
      totals: [
        ...(Number(discountTotal) > 0
          ? [{ label: 'Discount', amount: `-${amount(discountTotal)}` }]
          : []),
        ...(tax > 0
          ? [
              { label: 'Before VAT', amount: amount(Number(params.total) - tax) },
              { label: 'VAT', amount: amount(taxTotal) },
            ]
          : []),
      ],
      total: formatMoney(params.total),
      payments: [
        ...paid.map((payment) => ({
          label: paymentLabel(payment.method),
          amount: amount(payment.tendered ?? payment.amount),
        })),
        ...(method === 'cash' ? [{ label: 'Change', amount: amount(params.change) }] : []),
      ],
    };
  }, [sale.data, currentUser?.organization.name, params, method]);

  const share = async () => {
    if (!receipt) return;
    const message = receiptText(receipt);
    try {
      if (Platform.OS !== 'web') {
        await Share.share({ message });
      } else if (typeof navigator.share === 'function') {
        await navigator.share({ title: `Receipt ${receipt.number}`, text: message });
      } else {
        await navigator.clipboard.writeText(message);
        appAlert('Receipt copied', 'Paste it into a text message, Messenger or email.');
      }
    } catch (error) {
      // Closing the share sheet also rejects; that is not a failure.
      if (error instanceof Error && error.name === 'AbortError') return;
      appAlert('Could not share the receipt', 'Try again, or print it instead.');
    }
  };

  const hasChange = Number(params.change) > 0;
  const mono = { fontFamily: Platform.select({ ios: 'Menlo', default: 'monospace' }) };
  const line = (label: string, amount: string, strong = false) => (
    <View key={`${label}-${amount}`} className="flex-row justify-between gap-3">
      <Text
        style={mono}
        className={`shrink ${strong ? 'text-[13px] font-semibold text-slate-900' : 'text-xs leading-[18px] text-slate-700'}`}
      >
        {label}
      </Text>
      <Text
        style={mono}
        className={
          strong
            ? 'text-[13px] font-semibold text-slate-900'
            : 'text-xs leading-[18px] text-slate-700'
        }
      >
        {amount}
      </Text>
    </View>
  );
  const divider = <View className="my-2 border-t border-dashed border-[#C9D2C8]" />;
  const printDisabled =
    print.isPending || sale.isLoading || printerSettingsQuery.isLoading || !printerEnabled;

  return (
    <Screen>
      <ScrollView contentContainerClassName="grow px-[18px] pb-4 pt-6">
        <View className="mx-auto w-full max-w-md">
          <View className="items-center gap-1.5 pb-3.5">
            <View className="h-14 w-14 items-center justify-center rounded-full bg-brand-50">
              <Feather name="check" size={28} color="#1E5B3F" />
            </View>
            <Text className="mt-1 text-xl font-extrabold text-slate-900">
              {offline ? 'Sale saved offline' : 'Sale complete'}
            </Text>
            <Text className="text-sm text-slate-500">
              {hasChange ? 'Give change' : `Paid by ${paymentLabel(method)}`}
            </Text>
            <Text className="text-[46px] font-extrabold leading-[52px] tracking-tighter text-brand-700">
              {formatMoney(hasChange ? params.change : params.total)}
            </Text>
          </View>

          {offline ? (
            <Text className="rounded-2xl bg-amber-50 p-3.5 text-center text-sm text-amber-900">
              Saved on this device. It will sync when the internet returns.
            </Text>
          ) : sale.isError ? (
            <Text className="rounded-2xl bg-amber-50 p-3.5 text-center text-sm text-amber-900">
              The sale is saved. The receipt preview could not load.
            </Text>
          ) : receipt ? (
            <View
              accessibilityLabel="Receipt preview"
              className="rounded-2xl border border-slate-200 bg-white px-[18px] py-4"
            >
              <Text className="text-center text-sm font-extrabold text-slate-900">
                {receipt.businessName}
              </Text>
              <Text className="text-center text-xs leading-[18px] text-slate-700">
                {receipt.branchLine}
              </Text>
              {divider}
              {line(receipt.number, receipt.date)}
              {divider}
              {receipt.items.map((item) => line(item.label, item.amount))}
              {divider}
              {receipt.totals.map((item) => line(item.label, item.amount))}
              {line('TOTAL', receipt.total, true)}
              {receipt.payments.map((item) => line(item.label, item.amount))}
            </View>
          ) : (
            <View className="h-64 rounded-2xl border border-slate-200 bg-white" />
          )}
        </View>
      </ScrollView>

      <View className="px-[18px] pb-4 pt-2">
        <View className="mx-auto w-full max-w-md gap-2.5">
          {!offline ? (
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
                  press: () => void share(),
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
                  <Feather name={action.icon} size={18} color="#15211A" />
                  <Text className="text-[15px] font-bold text-slate-900">{action.label}</Text>
                </Pressable>
              ))}
            </View>
          ) : null}
          {!offline && !printerEnabled ? (
            <Text className="text-center text-xs text-slate-500">
              To print, turn on the receipt printer in More › Printer & scanner.
            </Text>
          ) : null}
          <Pressable
            accessibilityRole="button"
            onPress={() => router.dismissTo('/(tabs)/pos')}
            className="h-16 items-center justify-center rounded-[18px] bg-brand-700 active:bg-brand-800"
          >
            <Text className="text-[19px] font-extrabold text-white">New sale</Text>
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

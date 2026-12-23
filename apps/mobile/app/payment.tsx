import { useEffect, useMemo, useState } from 'react';
import { Modal, Pressable, View } from 'react-native';
import { Text, TextInput } from '@/components/text';
import { KeyboardSafeScrollView as ScrollView } from '@/components/keyboard-safe';
import { router, useLocalSearchParams } from 'expo-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Feather from '@/components/icon';
import {
  birthDateSchema,
  minorToMoney,
  moneyToMinor,
  STATUTORY_DISCOUNT_KINDS,
  STATUTORY_DISCOUNTS,
  tinSchema,
  type StatutoryDiscountKind,
} from '@ximo/shared';
import { api } from '@/lib/api';
import { enqueueOfflineSale, getOfflineSales } from '@/lib/offline-sales';
import {
  forgetInvoiceRegister,
  getDeviceId,
  getInvoiceRegister,
  offlineSaleReceipt,
  rememberInvoice,
  takeOfflineNumber,
} from '@/lib/offline-invoice';
import type { InvoiceSale } from '@/lib/invoice';
import { formatMoney } from '@/lib/format';
import { navigateOnce } from '@/lib/navigation';
import {
  cartAmounts,
  cartLines,
  payableTotal,
  splitCovered,
  useBusinessSettings,
  useTaxedItems,
} from '@/lib/sale-total';
import { billSuggestions, paymentLabel, shortPrice } from '@/lib/sell-display';
import { CustomerPicker } from '@/components/customer-picker';
import { Button, Field, Header, Screen } from '@/components/ui';
import { getHardwareDriver } from '@/hardware/registry';
import { ApiError } from '@/lib/api';
import { useIosAlert, appAlert } from '@/providers/ios-alert';
import { useSession } from '@/providers/session';
import { cartSubtotal, useCartStore } from '@/store/cart';
import { useBranchStore } from '@/store/branch';
import { useShiftStore } from '@/store/shift';
import { useConnectivityStore } from '@/store/connectivity';

import {
  evaluateCartPromotions,
  getQualifyingPromotions,
  type PromotionRule,
} from '@/lib/promo-evaluator';

type PaymentMethod = 'cash' | 'card' | 'ewallet';

interface StatutoryDiscount {
  type: StatutoryDiscountKind;
  name: string;
  idNumber: string;
  tin: string;
  /** Only for a solo parent: the child the goods are for. */
  childName: string;
  childBirthDate: string;
}

interface Receipt {
  id: string;
  receiptNumber: string;
  total: string;
  changeDue: string;
  offline?: boolean;
  invoiceDetails?: InvoiceSale['invoiceDetails'];
}

interface RegisterStatus {
  id: string;
  name: string;
  activeShiftId?: string;
  activeCashierId?: string;
  /** Has a TIN, machine number and permit, so its receipts are BIR invoices. */
  issuesInvoices?: boolean;
  invoiceDeviceId?: string | null;
}

function safeMoney(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  try {
    moneyToMinor(trimmed);
    return trimmed.includes('.') ? trimmed : `${trimmed}.00`;
  } catch {
    return null;
  }
}

export default function PaymentScreen() {
  const { currentUser } = useSession();
  const items = useCartStore((state) => state.items);
  const customerId = useCartStore((state) => state.customerId);
  const customerName = useCartStore((state) => state.customerName);
  const clear = useCartStore((state) => state.clear);
  const branch = useBranchStore((state) => state.activeBranch);
  const shift = useShiftStore((state) => state.activeShift);
  const setActiveShift = useShiftStore((state) => state.setActive);
  const clearShift = useShiftStore((state) => state.clear);
  const queryClient = useQueryClient();
  const isOnline = useConnectivityStore((state) => state.isOnline);
  const setPendingSales = useConnectivityStore((state) => state.setPendingSales);
  const setOfflineQueue = useConnectivityStore((state) => state.setOfflineQueue);
  const { showAlert } = useIosAlert();
  const [discount, setDiscount] = useState('0.00');
  const [cashReceived, setCashReceived] = useState('');
  const [percentValue, setPercentValue] = useState('');
  const [selectedPromoId, setSelectedPromoId] = useState<string | null>(null);
  const [manualClear, setManualClear] = useState(false);
  const [statutory, setStatutory] = useState<StatutoryDiscount | null>(null);
  // How many of each cart row the ID holder's discount is for. A missing row means all.
  const [covered, setCovered] = useState<Record<number, number>>({});
  const [customerPickerVisible, setCustomerPickerVisible] = useState(false);
  // Opened from "Add discount" on the Sell screen.
  const { discount: openDiscount } = useLocalSearchParams<{ discount?: string }>();
  const [discountVisible, setDiscountVisible] = useState(openDiscount === '1');
  const [method, setMethod] = useState<PaymentMethod>('cash');
  const [reference, setReference] = useState('');
  const [tender, setTender] = useState<'exact' | 'bill' | 'other'>('exact');
  const settingsQuery = useBusinessSettings();
  const methods = useMemo(() => {
    const enabled = settingsQuery.data?.paymentMethods ?? [];
    const ordered = (['cash', 'ewallet', 'card'] as const).filter((name) => enabled.includes(name));
    return ordered.length ? ordered : (['cash'] as const);
  }, [settingsQuery.data?.paymentMethods]);
  useEffect(() => {
    if (!methods.some((name) => name === method)) setMethod(methods[0]);
  }, [methods, method]);

  const promotionsQuery = useQuery({
    queryKey: ['pos-checkout-promotions', branch?.id],
    queryFn: async () => {
      if (!branch?.id) return [];
      const res = await api<any[]>(`/promotions?branchId=${branch.id}&pageSize=50`);
      const list = Array.isArray(res)
        ? res
        : ((res as any)?.pages?.flat() ?? (res as any)?.data ?? []);
      return list.filter(
        (p: any) =>
          p.isActive &&
          (p.type === 'percentage_discount' ||
            p.type === 'fixed_discount' ||
            p.type === 'tiered_quantity' ||
            Boolean(p.discountPercentage) ||
            Boolean(p.discountAmount)),
      );
    },
    enabled: Boolean(branch?.id),
  });
  const subtotal = useMemo(() => cartSubtotal(items), [items]);

  const qualifyingPromos = useMemo(() => {
    if (!promotionsQuery.data) return [];
    return getQualifyingPromotions(items, promotionsQuery.data as PromotionRule[]);
  }, [promotionsQuery.data, items]);

  // Auto-apply only product-targeted qualifying promos (not generic ones)
  useEffect(() => {
    if (manualClear || statutory || selectedPromoId || discount !== '0.00') return;
    if (!qualifyingPromos.length || !promotionsQuery.data) return;
    // Only auto-apply promos that have specific product items assigned
    const rawMap = new Map<string, any>();
    for (const p of promotionsQuery.data) rawMap.set(p.id, p);
    const targeted = qualifyingPromos.filter((qp) => {
      const raw = rawMap.get(qp.id);
      return raw?.items && raw.items.length > 0;
    });
    if (!targeted.length) return;
    const best = targeted.reduce((a, b) => (b.discountMinor > a.discountMinor ? b : a));
    if (best.discountMinor > 0n) {
      setDiscount(best.discountMoney);
      setSelectedPromoId(best.id);
    }
  }, [qualifyingPromos, promotionsQuery.data, manualClear, statutory, selectedPromoId, discount]);

  const applyPercentDiscount = (percent: number, promoId?: string) => {
    try {
      const subtotalMinor = moneyToMinor(subtotal);
      const discountMinor = (subtotalMinor * BigInt(Math.round(percent * 100))) / 10000n;
      setStatutory(null);
      setDiscount(minorToMoney(discountMinor));
      setPercentValue(String(percent));
      setSelectedPromoId(promoId ?? null);
      setManualClear(false);
    } catch {
      setDiscount('0.00');
    }
  };

  const applyFixedDiscount = (amount: string, promoId?: string) => {
    setStatutory(null);
    setDiscount(amount);
    setPercentValue('');
    setSelectedPromoId(promoId ?? null);
    setManualClear(false);
  };

  // ID discounts replace any other discount; the law does not add them together.
  const applyStatutory = (type: StatutoryDiscount['type']) => {
    setDiscount('0.00');
    setPercentValue('');
    setSelectedPromoId(null);
    setManualClear(true);
    setStatutory((current) => ({
      name: current?.name || (customerId ? (customerName ?? '') : ''),
      idNumber: '',
      tin: '',
      childName: '',
      childBirthDate: '',
      ...(current?.type === type ? current : {}),
      type,
    }));
  };

  const clearDiscount = () => {
    setStatutory(null);
    setCovered({});
    setDiscount('0.00');
    setPercentValue('');
    setSelectedPromoId(null);
    setManualClear(true);
  };

  const taxedItems = useTaxedItems(items);
  const statutoryType = statutory?.type;
  const saleItems = useMemo(
    () => (statutoryType ? splitCovered(taxedItems, covered) : taxedItems),
    [covered, statutoryType, taxedItems],
  );
  const coversSomething = saleItems.some((item) => !('fullPrice' in item && item.fullPrice));
  const coversAll = !saleItems.some((item) => 'fullPrice' in item && item.fullPrice);
  const amounts = useMemo(
    () =>
      cartAmounts(
        saleItems,
        statutoryType
          ? { type: statutoryType }
          : { type: 'fixed', value: safeMoney(discount) ?? '0.00' },
      ),
    [discount, saleItems, statutoryType],
  );
  const total = payableTotal(amounts);
  const statutoryTinValid = !statutory?.tin.trim() || tinSchema.safeParse(statutory.tin).success;
  const needsChild = statutory?.type === 'solo_parent';
  const birthDateValid = birthDateSchema.safeParse(statutory?.childBirthDate.trim()).success;
  const statutoryReady =
    !statutory ||
    (statutory.name.trim().length >= 2 &&
      statutory.idNumber.trim().length >= 3 &&
      statutoryTinValid &&
      (!needsChild || (statutory.childName.trim().length >= 2 && birthDateValid)) &&
      coversSomething);

  // A new total makes the earlier cash amount wrong, so start again from the exact amount.
  useEffect(() => {
    setTender('exact');
    setCashReceived(total);
  }, [total]);

  const tendered = safeMoney(cashReceived) ?? '0.00';
  const changeDue = useMemo(() => {
    try {
      const diff = moneyToMinor(tendered) - moneyToMinor(total);
      return minorToMoney(diff > 0n ? diff : 0n);
    } catch {
      return '0.00';
    }
  }, [tendered, total]);
  const canComplete = useMemo(() => {
    try {
      return (
        Boolean(items.length) &&
        statutoryReady &&
        (method !== 'cash' || moneyToMinor(tendered) >= moneyToMinor(total))
      );
    } catch {
      return false;
    }
  }, [items.length, method, statutoryReady, tendered, total]);

  const checkout = useMutation({
    // Browsers report a lost connection, and by default the sale would then wait forever instead
    // of being saved on this device.
    networkMode: 'always',
    mutationFn: async () => {
      if (!branch || !currentUser) throw new Error('An active branch and account are required');
      const payments =
        method === 'cash'
          ? [{ method, amount: total, tendered }]
          : [{ method, amount: total, reference: reference.trim() || undefined }];
      const idempotencyKey = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
      // Lines are merged here so that the offline receipt lists exactly what is charged.
      const lines = cartLines(saleItems);
      const deviceId = await getDeviceId();
      const checkoutDiscount = statutory
        ? {
            type: statutory.type,
            name: statutory.name.trim(),
            idNumber: statutory.idNumber.trim(),
            ...(statutory.tin.trim() ? { tin: statutory.tin.trim() } : {}),
            ...(needsChild
              ? {
                  childName: statutory.childName.trim(),
                  childBirthDate: statutory.childBirthDate.trim(),
                }
              : {}),
          }
        : Number(discount) > 0
          ? { type: 'fixed' as const, value: safeMoney(discount) ?? discount }
          : undefined;

      const saveOffline = async (
        register: { id: string; shiftId: string },
        issuesInvoices: boolean,
      ): Promise<Receipt> => {
        const issuedAt = new Date().toISOString();
        const invoice = issuesInvoices ? await takeOfflineNumber(register.id) : null;
        if (issuesInvoices && !invoice) {
          throw new Error(
            'This device cannot issue invoices on this register yet. Reconnect and make one sale online first.',
          );
        }
        const receiptNumber =
          invoice?.receiptNumber ?? `OFFLINE-${Date.now().toString().slice(-6)}`;
        const buyer = customerId
          ? (
              await api<Array<{ id: string; name: string; address?: string; tin?: string }>>(
                `/customers?branchId=${branch.id}&search=${encodeURIComponent(customerName ?? '')}`,
              ).catch(() => [])
            ).find((customer) => customer.id === customerId)
          : undefined;
        const offlineId = `offline-${idempotencyKey}`;
        const pending = await enqueueOfflineSale({
          id: offlineId,
          idempotencyKey,
          createdAt: issuedAt,
          total,
          receiptNumber,
          isInvoice: Boolean(invoice),
          receipt: offlineSaleReceipt({
            amounts,
            lines,
            payments,
            holder: statutory
              ? {
                  type: statutory.type,
                  name: statutory.name.trim(),
                  idNumber: statutory.idNumber.trim(),
                  tin: statutory.tin.trim() || undefined,
                }
              : null,
            buyer:
              buyer || (customerId && customerName)
                ? {
                    name: buyer?.name ?? customerName ?? '',
                    address: buyer?.address ?? null,
                    tin: buyer?.tin ?? null,
                  }
                : null,
            details: invoice?.register.details,
            branchName: branch.name,
            cashierName: currentUser.displayName,
            completedAt: issuedAt,
          }),
          body: {
            branchId: branch.id,
            registerId: register.id,
            shiftId: register.shiftId,
            customerId,
            items: lines,
            discount: checkoutDiscount,
            payments,
            deviceId,
            offline: { issuedAt, ...(invoice ? { invoiceNumber: invoice.number } : {}) },
          },
        });
        setPendingSales(pending);
        setOfflineQueue(await getOfflineSales());
        return {
          id: offlineId,
          receiptNumber,
          total,
          changeDue: method === 'cash' ? changeDue : '0.00',
          offline: true,
        };
      };

      if (!isOnline) {
        if (!currentUser.modules.includes('offline')) {
          throw new Error('No internet. Reconnect to charge this sale.');
        }
        if (!shift || shift.branchId !== branch.id) {
          throw new Error('An open shift saved on this device is required for offline sales.');
        }
        const saved = await api<RegisterStatus[]>(`/registers?branchId=${branch.id}`).catch(
          () => [],
        );
        const known = saved.find((register) => register.id === shift.registerId);
        if (known?.invoiceDeviceId && known.invoiceDeviceId !== deviceId) {
          throw new Error('This register belongs to another device. Make the sale there.');
        }
        return saveOffline(
          { id: shift.registerId, shiftId: shift.id },
          known?.issuesInvoices || Boolean(await getInvoiceRegister(shift.registerId)),
        );
      }

      const registers = await api<RegisterStatus[]>(`/registers?branchId=${branch.id}`);
      let activeRegister = registers.find(
        (register) => register.activeShiftId && register.activeCashierId === currentUser.id,
      );
      if (!activeRegister && shift?.id) {
        activeRegister = registers.find((register) => register.activeShiftId === shift.id);
      }
      if (!activeRegister?.activeShiftId) {
        activeRegister = registers.find((register) => Boolean(register.activeShiftId));
      }
      if (!activeRegister?.activeShiftId) {
        await clearShift();
        throw new Error(
          'You do not have an active register shift open. Open a register shift from the main menu and try again.',
        );
      }
      const verifiedShift = {
        id: activeRegister.activeShiftId,
        registerId: activeRegister.id,
        registerName: activeRegister.name,
        branchId: branch.id,
      };
      if (!shift || shift.id !== verifiedShift.id || shift.branchId !== verifiedShift.branchId) {
        await setActiveShift(verifiedShift);
      }
      if (activeRegister.invoiceDeviceId && activeRegister.invoiceDeviceId !== deviceId) {
        await forgetInvoiceRegister(activeRegister.id);
      }
      const issued = await getInvoiceRegister(activeRegister.id);
      let completed: Receipt;
      try {
        completed = await api<Receipt>('/sales/checkout', {
          method: 'POST',
          idempotencyKey,
          body: JSON.stringify({
            branchId: branch.id,
            registerId: verifiedShift.registerId,
            shiftId: verifiedShift.id,
            customerId,
            items: lines,
            discount: checkoutDiscount,
            payments,
            deviceId,
            ...(issued ? { lastInvoiceNumber: issued.lastNumber } : {}),
          }),
        });
      } catch (error) {
        // The server answered, so the sale was refused and nothing was saved.
        if (error instanceof ApiError) throw error;
        // The connection dropped, and the sale may or may not have arrived. Sending it again
        // later with the same key and number records it once. This also runs when offline selling
        // is turned off, because losing or repeating a paid sale is worse.
        if (activeRegister.issuesInvoices && !issued) throw error;
        return saveOffline(
          { id: verifiedShift.registerId, shiftId: verifiedShift.id },
          Boolean(activeRegister.issuesInvoices),
        );
      }
      if (completed.invoiceDetails) {
        await rememberInvoice(
          verifiedShift.registerId,
          completed.receiptNumber,
          completed.invoiceDetails,
        ).catch(() => undefined);
      }
      return completed;
    },
    onSuccess(receipt) {
      void Promise.all([
        queryClient.invalidateQueries({ queryKey: ['sales'] }),
        queryClient.invalidateQueries({ queryKey: ['inventory'] }),
        queryClient.invalidateQueries({ queryKey: ['pos-products'] }),
        queryClient.invalidateQueries({ queryKey: ['dashboard'] }),
        queryClient.invalidateQueries({ queryKey: ['reports'] }),
      ]);
      if (method === 'cash' && currentUser?.modules.includes('cash_drawer')) {
        const drawer = getHardwareDriver('cash_drawer');
        void drawer
          .status()
          .then((status) => {
            if (status.state !== 'ready') return;
            return drawer.open();
          })
          .catch((error) =>
            appAlert(
              'Sale completed, but the drawer did not open',
              error instanceof Error ? error.message : 'Open the drawer manually.',
            ),
          );
      }
      clear();
      router.replace({
        pathname: '/receipt',
        params: {
          id: receipt.id,
          number: receipt.receiptNumber,
          total: receipt.total,
          change: receipt.changeDue,
          offline: receipt.offline ? '1' : '0',
          method,
        },
      });
    },
    onError(error) {
      let message = error.message;
      if (error instanceof ApiError && error.details) {
        const details = error.details as { fieldErrors?: Record<string, string[]> };
        if (details.fieldErrors) {
          const fieldMsgs = Object.entries(details.fieldErrors)
            .map(([field, errs]) => `${field}: ${errs.join(', ')}`)
            .join('\n');
          if (fieldMsgs) message = fieldMsgs;
        }
      }
      showAlert({
        title: 'Checkout Failed',
        message,
        type: 'error',
      });
    },
  });

  const completeSale = async () => {
    if (!statutoryReady) {
      setDiscountVisible(true);
      return;
    }
    if (!canComplete) {
      showAlert({
        title: 'Not enough cash',
        message: 'Cash received must be at least the amount due.',
        type: 'warning',
      });
      return;
    }
    // The Pay button itself is the confirmation: an extra dialog on every sale slows the line.
    if (!checkout.isPending) checkout.mutate();
  };

  const itemCount = items.reduce((sum, item) => sum + item.quantity, 0);
  const tax = minorToMoney(amounts.tax);
  const taxAdded = taxedItems.some(
    ({ product }) => !product.isTaxInclusive && Number(product.taxRate) > 0,
  );
  const hasDiscount = Boolean(statutory) || Number(discount) > 0;
  const discountLabel = statutory
    ? `${STATUTORY_DISCOUNTS[statutory.type].mark} -${formatMoney(minorToMoney(amounts.discountTotal))}`
    : hasDiscount
      ? `-${formatMoney(discount)}`
      : 'None';
  const customerLabel = customerId ? (customerName ?? 'Customer linked') : 'Walk-in';
  // A linked customer stays visible after the feature is turned off, so it can still be removed.
  const showCustomer = Boolean(customerId) || (currentUser?.modules.includes('customers') ?? false);
  const undoAvailable =
    isOnline &&
    Boolean(currentUser?.modules.includes('returns')) &&
    Boolean(currentUser?.permissions.includes('returns:create'));
  const payLabel = checkout.isPending
    ? 'Saving sale…'
    : !statutoryReady
      ? coversSomething
        ? `Enter the ${STATUTORY_DISCOUNTS[statutory!.type].mark} ID`
        : 'Choose the discounted items'
      : method === 'cash'
        ? `Complete sale · ${formatMoney(total)}`
        : `Paid via ${paymentLabel(method)} · ${formatMoney(total)}`;
  const enoughCash = Number(tendered) >= Number(total);
  const changeTitle = enoughCash
    ? 'Change'
    : tender === 'other' && !cashReceived.trim()
      ? 'Enter amount'
      : 'Still needed';
  const changeAmount = enoughCash
    ? changeDue
    : String(Math.max(0, Number(total) - Number(safeMoney(cashReceived))));
  const tenderOptions: Array<{ key: string; label: string; selected: boolean; pick(): void }> = [
    {
      key: 'exact',
      label: 'Exact',
      selected: tender === 'exact',
      pick: () => {
        setTender('exact');
        setCashReceived(total);
      },
    },
    ...billSuggestions(total).map((amount) => ({
      key: String(amount),
      label: shortPrice(amount),
      selected: tender === 'bill' && Number(cashReceived) === amount,
      pick: () => {
        setTender('bill');
        setCashReceived(`${amount}.00`);
      },
    })),
    {
      key: 'other',
      label: 'Other',
      selected: tender === 'other',
      pick: () => {
        setTender('other');
        setCashReceived('');
      },
    },
  ];

  // With the ID missing, the button opens the form that asks for it.
  const payDisabled = checkout.isPending || (statutoryReady && !canComplete);

  return (
    <Screen>
      <Header title="Payment" showBack backLabel="Sell" fallbackHref="/(tabs)/pos" />
      <ScrollView
        keyboardShouldPersistTaps="handled"
        contentContainerClassName="grow px-[18px] pb-6 pt-1"
      >
        <View className="mx-auto w-full max-w-md gap-3.5">
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Amount due ${formatMoney(total)}. View the items`}
            onPress={() => navigateOnce('/cart')}
            className="items-center rounded-[18px] border border-slate-200 bg-white p-[18px] active:bg-slate-50"
          >
            <Text className="text-[13px] font-semibold text-slate-500">
              Amount due · {itemCount} {itemCount === 1 ? 'item' : 'items'}
            </Text>
            <Text
              numberOfLines={1}
              adjustsFontSizeToFit
              className="mt-0.5 text-[44px] font-extrabold leading-[52px] tracking-tighter text-slate-900"
            >
              {formatMoney(total)}
            </Text>
            {statutory || Number(tax) > 0 ? (
              <Text className="mt-0.5 text-xs text-slate-500">
                {statutory
                  ? `${STATUTORY_DISCOUNTS[statutory.type].vatExempt ? 'No VAT · ' : ''}${
                      STATUTORY_DISCOUNTS[statutory.type].percent
                    }% off${coversAll ? '' : ' on the chosen items'}`
                  : `VAT ${taxAdded ? 'added' : 'included'} · ${formatMoney(tax)}`}
              </Text>
            ) : null}
          </Pressable>

          {methods.length > 1 ? (
            <View
              accessibilityRole="radiogroup"
              accessibilityLabel="Payment method"
              className="flex-row gap-2 rounded-[14px] bg-[#E6EBE5] p-1"
            >
              {methods.map((name) => {
                const selected = name === method;
                return (
                  <Pressable
                    key={name}
                    accessibilityRole="radio"
                    accessibilityState={{ checked: selected }}
                    onPress={() => setMethod(name)}
                    className={`h-11 flex-1 items-center justify-center rounded-[11px] ${
                      selected ? 'bg-white shadow-sm' : ''
                    }`}
                  >
                    <Text
                      className={`text-[15px] ${
                        selected ? 'font-bold text-slate-900' : 'font-semibold text-slate-600'
                      }`}
                    >
                      {paymentLabel(name)}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          ) : null}

          {method === 'cash' ? (
            <View className="gap-2.5">
              <Text className="text-[13px] font-bold text-slate-500">Cash received</Text>
              {[0, 3].map((start) => (
                <View key={start} className="flex-row gap-2">
                  {tenderOptions.slice(start, start + 3).map((option) => (
                    <Pressable
                      key={option.key}
                      accessibilityRole="button"
                      accessibilityLabel={`Cash received: ${option.label}`}
                      accessibilityState={{ selected: option.selected }}
                      onPress={option.pick}
                      className={`h-[52px] flex-1 items-center justify-center rounded-xl ${
                        option.selected
                          ? 'border-2 border-brand-700 bg-brand-50'
                          : 'border border-slate-300 bg-white active:bg-slate-100'
                      }`}
                    >
                      <Text
                        className={`text-[17px] ${
                          option.selected
                            ? 'font-extrabold text-brand-700'
                            : 'font-bold text-slate-900'
                        }`}
                      >
                        {option.label}
                      </Text>
                    </Pressable>
                  ))}
                </View>
              ))}
              {tender === 'other' ? (
                <TextInput
                  autoFocus
                  value={cashReceived}
                  onChangeText={setCashReceived}
                  accessibilityLabel="Cash received amount"
                  keyboardType="decimal-pad"
                  placeholder="0.00"
                  placeholderTextColor="#65756B"
                  selectionColor="#123B2A"
                  className="h-14 rounded-xl border-[1.5px] border-slate-300 bg-white px-4 text-xl font-bold text-slate-900 focus:border-brand-700"
                />
              ) : null}
              <View
                accessibilityLiveRegion="polite"
                className={`flex-row items-center justify-between rounded-2xl px-[18px] py-4 ${
                  enoughCash ? 'bg-brand-50' : 'bg-[#FDECEA]'
                }`}
              >
                <Text
                  className={`text-[15px] font-bold ${
                    enoughCash ? 'text-brand-700' : 'text-[#B42318]'
                  }`}
                >
                  {changeTitle}
                </Text>
                <Text
                  className={`text-[30px] font-extrabold tracking-tight ${
                    enoughCash ? 'text-brand-700' : 'text-[#B42318]'
                  }`}
                >
                  {formatMoney(changeAmount)}
                </Text>
              </View>
            </View>
          ) : (
            <View className="rounded-2xl bg-white p-4">
              <Text className="mb-2 text-[13px] font-bold text-slate-500">
                Reference number (optional)
              </Text>
              <TextInput
                value={reference}
                onChangeText={setReference}
                accessibilityLabel="Reference number"
                maxLength={120}
                placeholder="e.g. 1029 3847 5566"
                placeholderTextColor="#65756B"
                selectionColor="#123B2A"
                className="h-12 rounded-xl border-[1.5px] border-slate-300 bg-white px-3.5 text-base text-slate-900 focus:border-brand-700"
              />
              <Text className="mt-2 text-xs text-slate-500">
                Check that the payment arrived before you finish the sale.
              </Text>
            </View>
          )}

          <View className="rounded-2xl bg-white">
            {[
              {
                label: 'Discount',
                value: discountLabel,
                open: () => setDiscountVisible(true),
              },
              ...(showCustomer
                ? [
                    {
                      label: 'Customer',
                      value: customerLabel,
                      open: () => setCustomerPickerVisible(true),
                    },
                  ]
                : []),
            ].map((row, index) => (
              <Pressable
                key={row.label}
                accessibilityRole="button"
                accessibilityLabel={`${row.label}: ${row.value}. Change`}
                onPress={row.open}
                className={`h-[52px] flex-row items-center justify-between gap-3 px-4 active:bg-slate-50 ${
                  index ? 'border-t border-slate-100' : ''
                }`}
              >
                <Text className="text-[15px] font-semibold text-slate-900">{row.label}</Text>
                <View className="min-w-0 shrink flex-row items-center gap-1">
                  <Text numberOfLines={1} className="shrink text-[15px] text-slate-500">
                    {row.value}
                  </Text>
                  <Feather name="chevron-right" size={16} color="#53655B" />
                </View>
              </Pressable>
            ))}
          </View>
        </View>
      </ScrollView>

      <View className="px-[18px] pb-5 pt-3">
        <View className="mx-auto w-full max-w-md">
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ disabled: payDisabled }}
            disabled={payDisabled}
            onPress={() => void completeSale()}
            className={`h-16 items-center justify-center rounded-[18px] active:bg-brand-800 ${
              payDisabled ? 'bg-[#9AA79F]' : 'bg-brand-700'
            }`}
          >
            <Text className="text-[19px] font-extrabold text-white">{payLabel}</Text>
          </Pressable>
          {undoAvailable ? (
            <Text className="mt-2 text-center text-xs text-slate-500">
              No extra confirm step. Undo is on the next screen.
            </Text>
          ) : null}
        </View>
      </View>

      <CustomerPicker
        visible={customerPickerVisible}
        onClose={() => setCustomerPickerVisible(false)}
      />

      <Modal
        visible={discountVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setDiscountVisible(false)}
      >
        <View className="flex-1 items-center justify-center bg-black/40 p-4">
          <Pressable className="absolute inset-0" onPress={() => setDiscountVisible(false)} />
          <View className="max-h-[86%] w-full max-w-md rounded-3xl bg-white p-5">
            <View className="mb-3 flex-row items-center justify-between">
              <Text className="text-lg font-extrabold text-slate-900">Discount</Text>
              {hasDiscount ? (
                <Pressable
                  accessibilityRole="button"
                  onPress={clearDiscount}
                  className="min-h-11 justify-center px-2"
                >
                  <Text className="text-sm font-semibold text-[#9A3412]">Remove</Text>
                </Pressable>
              ) : null}
            </View>
            <ScrollView keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
              {qualifyingPromos.length ? (
                <View className="mb-4 gap-2">
                  <Text className="text-[13px] font-bold text-slate-500">Promotions</Text>
                  {qualifyingPromos.map((promo) => {
                    const raw = (promotionsQuery.data ?? []).find(
                      (row: any) => row.id === promo.id,
                    );
                    const selected = selectedPromoId === promo.id;
                    return (
                      <Pressable
                        key={promo.id}
                        accessibilityRole="button"
                        accessibilityState={{ selected }}
                        onPress={() => {
                          if (raw?.discountPercentage) {
                            applyPercentDiscount(Number(raw.discountPercentage), promo.id);
                          } else if (raw?.discountAmount) {
                            applyFixedDiscount(raw.discountAmount, promo.id);
                          }
                        }}
                        className={`min-h-12 flex-row items-center justify-between gap-3 rounded-xl border px-4 py-2 ${
                          selected ? 'border-brand-700 bg-brand-50' : 'border-slate-300 bg-white'
                        }`}
                      >
                        <Text className="shrink text-[15px] font-semibold text-slate-900">
                          {promo.name}
                        </Text>
                        <Text className="text-[15px] font-semibold text-brand-700">
                          {raw?.discountPercentage
                            ? `${raw.discountPercentage}%`
                            : raw?.discountAmount
                              ? formatMoney(raw.discountAmount)
                              : ''}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              ) : null}
              <View className="mb-2 flex-row flex-wrap gap-2">
                {STATUTORY_DISCOUNT_KINDS.map((type) => (
                  <Pressable
                    key={type}
                    accessibilityRole="button"
                    accessibilityState={{ selected: statutory?.type === type }}
                    onPress={() => applyStatutory(type)}
                    className={`min-h-12 grow basis-[45%] items-center justify-center rounded-xl border px-4 ${
                      statutory?.type === type
                        ? 'border-brand-700 bg-brand-50'
                        : 'border-slate-300 bg-white'
                    }`}
                  >
                    <Text
                      className={`text-[15px] font-semibold ${
                        statutory?.type === type ? 'text-brand-700' : 'text-slate-900'
                      }`}
                    >
                      {STATUTORY_DISCOUNTS[type].label}
                    </Text>
                  </Pressable>
                ))}
              </View>
              {statutory ? (
                <View className="mb-1 mt-2">
                  <Text className="mb-3 text-[13px] text-slate-600">
                    {STATUTORY_DISCOUNTS[statutory.type].hint}
                    {itemCount > 1
                      ? ' Count only the items for this person; the rest pay the full price.'
                      : ''}
                  </Text>
                  {itemCount > 1 ? (
                    <View className="mb-4 rounded-xl border border-slate-200 px-3">
                      {items.map((item, index) => {
                        const count = Math.min(item.quantity, covered[index] ?? item.quantity);
                        const change = (next: number) =>
                          setCovered((current) => ({
                            ...current,
                            [index]: Math.min(item.quantity, Math.max(0, next)),
                          }));
                        return (
                          <View
                            key={index}
                            className={`min-h-14 flex-row items-center gap-2 py-1.5 ${
                              index ? 'border-t border-slate-100' : ''
                            }`}
                          >
                            <Text className="min-w-0 flex-1 text-[15px] text-slate-900">
                              {item.product.name}
                            </Text>
                            <Pressable
                              accessibilityRole="button"
                              accessibilityLabel={`One less ${item.product.name} with the discount`}
                              accessibilityState={{ disabled: count <= 0 }}
                              disabled={count <= 0}
                              // A weighed item goes from all to none, because part of it has no unit.
                              onPress={() =>
                                change(Number.isInteger(item.quantity) ? count - 1 : 0)
                              }
                              className={`h-11 w-11 items-center justify-center rounded-xl bg-slate-100 active:bg-slate-200 ${
                                count <= 0 ? 'opacity-40' : ''
                              }`}
                            >
                              <Feather name="minus" size={16} color="#10261C" />
                            </Pressable>
                            <Text className="min-w-16 text-center text-[15px] font-semibold text-slate-900">
                              {count} of {item.quantity}
                            </Text>
                            <Pressable
                              accessibilityRole="button"
                              accessibilityLabel={`One more ${item.product.name} with the discount`}
                              accessibilityState={{ disabled: count >= item.quantity }}
                              disabled={count >= item.quantity}
                              onPress={() =>
                                change(Number.isInteger(item.quantity) ? count + 1 : item.quantity)
                              }
                              className={`h-11 w-11 items-center justify-center rounded-xl bg-slate-100 active:bg-slate-200 ${
                                count >= item.quantity ? 'opacity-40' : ''
                              }`}
                            >
                              <Feather name="plus" size={16} color="#10261C" />
                            </Pressable>
                          </View>
                        );
                      })}
                    </View>
                  ) : null}
                  {coversSomething ? null : (
                    <Text className="mb-3 text-[13px] font-semibold text-[#B42318]">
                      Choose at least one item for the discount.
                    </Text>
                  )}
                  <Field
                    label="Name on the ID"
                    value={statutory.name}
                    onChangeText={(name) => setStatutory({ ...statutory, name })}
                    maxLength={180}
                  />
                  <Field
                    label={STATUTORY_DISCOUNTS[statutory.type].idLabel}
                    value={statutory.idNumber}
                    onChangeText={(idNumber) => setStatutory({ ...statutory, idNumber })}
                    autoCapitalize="characters"
                    maxLength={60}
                  />
                  <Field
                    label="TIN (if they have one)"
                    value={statutory.tin}
                    onChangeText={(tin) => setStatutory({ ...statutory, tin })}
                    keyboardType="numbers-and-punctuation"
                    placeholder="123-456-789"
                    maxLength={24}
                    error={
                      statutoryTinValid ? undefined : 'Enter 9 digits, for example 123-456-789'
                    }
                  />
                  {needsChild ? (
                    <>
                      <Field
                        label="Child's name"
                        value={statutory.childName}
                        onChangeText={(childName) => setStatutory({ ...statutory, childName })}
                        maxLength={180}
                      />
                      <Field
                        label="Child's birth date"
                        value={statutory.childBirthDate}
                        onChangeText={(childBirthDate) =>
                          setStatutory({ ...statutory, childBirthDate })
                        }
                        keyboardType="numbers-and-punctuation"
                        placeholder="2020-05-31"
                        maxLength={10}
                        error={
                          !statutory.childBirthDate.trim() || birthDateValid
                            ? undefined
                            : 'Enter year-month-day, for example 2020-05-31'
                        }
                      />
                    </>
                  ) : null}
                </View>
              ) : null}
              <View className="mb-4 flex-row flex-wrap gap-2">
                {[
                  { label: '5%', percent: 5 },
                  { label: '10%', percent: 10 },
                  { label: '15%', percent: 15 },
                ].map((preset) => {
                  const selected = !selectedPromoId && percentValue === String(preset.percent);
                  return (
                    <Pressable
                      key={preset.label}
                      accessibilityRole="button"
                      accessibilityState={{ selected }}
                      onPress={() => applyPercentDiscount(preset.percent)}
                      className={`min-h-12 grow items-center justify-center rounded-xl border px-4 ${
                        selected ? 'border-brand-700 bg-brand-50' : 'border-slate-300 bg-white'
                      }`}
                    >
                      <Text
                        className={`text-[15px] font-semibold ${
                          selected ? 'text-brand-700' : 'text-slate-900'
                        }`}
                      >
                        {preset.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
              <Field
                label="Amount off (₱)"
                value={discount === '0.00' ? '' : discount}
                onChangeText={(value) => {
                  setStatutory(null);
                  setDiscount(value || '0.00');
                  setPercentValue('');
                  setSelectedPromoId(null);
                  setManualClear(true);
                }}
                keyboardType="decimal-pad"
                placeholder="0.00"
              />
            </ScrollView>
            <View className="mt-2 flex-row items-center justify-between pb-3">
              <Text className="text-[15px] font-semibold text-slate-500">New total</Text>
              <Text className="text-xl font-extrabold text-slate-900">{formatMoney(total)}</Text>
            </View>
            <Button
              title="Done"
              disabled={!statutoryReady}
              onPress={() => setDiscountVisible(false)}
            />
          </View>
        </View>
      </Modal>
    </Screen>
  );
}

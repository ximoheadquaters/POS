import { useEffect, useState, type ReactNode } from 'react';
import { Pressable, Text, View } from 'react-native';
import { KeyboardSafeScrollView as ScrollView } from '@/components/keyboard-safe';
import { Controller, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import Feather from '@expo/vector-icons/Feather';
import type { Href } from 'expo-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  organizationSettingsSchema,
  PAYMENT_METHODS,
  type OrganizationSettingsInput,
  type PaymentMethod,
} from '@ximo/shared';
import { AppSidebarProvider } from '@/components/app-sidebar';
import { Button, ErrorState, Field, Header, LoadingState, Screen, Toggle } from '@/components/ui';
import { api } from '@/lib/api';
import { formatMoney } from '@/lib/format';
import { navigateOnce } from '@/lib/navigation';
import { useIosAlert } from '@/providers/ios-alert';
import { useSession } from '@/providers/session';

const CURRENCY_OPTIONS = [
  { label: 'Philippine Peso (PHP)', value: 'PHP' },
  { label: 'US Dollar (USD)', value: 'USD' },
  { label: 'Euro (EUR)', value: 'EUR' },
  { label: 'Singapore Dollar (SGD)', value: 'SGD' },
  { label: 'Japanese Yen (JPY)', value: 'JPY' },
];

const TIMEZONE_OPTIONS = [
  { label: 'Manila (GMT+8)', value: 'Asia/Manila' },
  { label: 'Singapore (GMT+8)', value: 'Asia/Singapore' },
  { label: 'UTC (GMT+0)', value: 'UTC' },
  { label: 'New York', value: 'America/New_York' },
];

const PAYMENT_METHOD_LABELS: Record<PaymentMethod, { label: string; short: string }> = {
  cash: { label: 'Cash', short: 'Cash' },
  card: { label: 'Credit / debit card', short: 'Card' },
  ewallet: { label: 'E-wallet (GCash, Maya)', short: 'E-wallet' },
};

type Section = 'name' | 'locale' | 'receipt' | 'tax' | 'payments' | 'margins';

const SECTION_TITLES: Record<Section, string> = {
  name: 'Business name',
  locale: 'Currency & time',
  receipt: 'Receipt look',
  tax: 'VAT rate',
  payments: 'Payment methods',
  margins: 'Profit targets',
};

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <View className="gap-1.5">
      <Text className="mt-1 text-[13px] font-bold uppercase text-slate-500">{title}</Text>
      <View className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
        {children}
      </View>
    </View>
  );
}

function Row({
  label,
  value,
  onPress,
  first = false,
}: {
  label: string;
  value?: string;
  onPress(): void;
  first?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={value ? `${label}: ${value}` : label}
      onPress={onPress}
      className={`min-h-[52px] flex-row items-center gap-3 px-3.5 active:bg-slate-50 ${
        first ? '' : 'border-t border-slate-100'
      }`}
    >
      <Text className="flex-1 text-[15px] font-semibold text-slate-900">{label}</Text>
      {value ? (
        <Text numberOfLines={1} className="max-w-[55%] text-[13px] font-medium text-slate-500">
          {value}
        </Text>
      ) : null}
      <Feather name="chevron-right" size={18} color="#56625A" />
    </Pressable>
  );
}

function OptionRow({
  label,
  selected,
  first,
  disabled,
  onPress,
}: {
  label: string;
  selected: boolean;
  first: boolean;
  disabled: boolean;
  onPress(): void;
}) {
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityState={{ checked: selected, disabled }}
      disabled={disabled}
      onPress={onPress}
      className={`min-h-12 flex-row items-center gap-3 px-3.5 active:bg-slate-50 ${
        first ? '' : 'border-t border-slate-100'
      }`}
    >
      <Text
        className={`flex-1 text-[15px] text-slate-900 ${selected ? 'font-bold' : 'font-medium'}`}
      >
        {label}
      </Text>
      {selected ? <Feather name="check" size={18} color="#1E5B3F" /> : null}
    </Pressable>
  );
}

function SettingsContent() {
  const { currentUser } = useSession();
  const { showAlert } = useIosAlert();
  const queryClient = useQueryClient();
  const [section, setSection] = useState<Section | null>(null);

  const query = useQuery({
    queryKey: ['settings'],
    queryFn: () => api<OrganizationSettingsInput>('/settings'),
  });

  const form = useForm<OrganizationSettingsInput>({
    resolver: zodResolver(organizationSettingsSchema),
    defaultValues: {
      businessName: '',
      currency: 'PHP',
      timezone: 'Asia/Manila',
      taxRate: '12.00',
      receiptHeader: '',
      receiptFooter: '',
      allowNegativeInventory: false,
      paymentMethods: ['cash', 'card', 'ewallet'],
      targetMarginPercent: '25.00',
      lowMarginThresholdPercent: '15.00',
    },
  });

  useEffect(() => {
    if (query.data) {
      form.reset(query.data);
    }
  }, [form, query.data]);

  const save = useMutation({
    mutationFn: (input: OrganizationSettingsInput) =>
      api('/settings', { method: 'PUT', body: JSON.stringify(input) }),
    onSuccess: (_result, input) => {
      queryClient.setQueryData(['settings'], input);
      setSection(null);
      void queryClient.invalidateQueries({ queryKey: ['settings'] });
      void queryClient.invalidateQueries({ queryKey: ['current-organization'] });
    },
    onError: (error) => {
      if (!section && query.data) form.reset(query.data);
      showAlert({
        title: 'Could not save',
        message: error.message || 'Check the details and try again.',
        type: 'error',
      });
    },
  });

  if (query.isLoading || !query.data) {
    return (
      <Screen>
        <Header title="Settings" showBack backLabel="More" fallbackHref="/(tabs)/more" />
        {query.isError ? (
          <ErrorState message={query.error.message} retry={() => void query.refetch()} />
        ) : (
          <LoadingState />
        )}
      </Screen>
    );
  }

  const editable = currentUser?.permissions.includes('settings:manage') ?? false;
  const saved = query.data;
  const values = form.watch();
  const saveSettings = (value: OrganizationSettingsInput) =>
    save.mutate({
      ...value,
      businessName: value.businessName.trim(),
      currency: value.currency.trim().toUpperCase(),
      timezone: value.timezone.trim(),
      taxRate: value.taxRate.trim(),
      receiptHeader: value.receiptHeader.trim(),
      receiptFooter: value.receiptFooter.trim(),
      targetMarginPercent: value.targetMarginPercent.trim(),
      lowMarginThresholdPercent: value.lowMarginThresholdPercent.trim(),
    });
  const submit = form.handleSubmit(saveSettings, (errors) =>
    showAlert({
      title: 'Check this setting',
      message:
        Object.values(errors)
          .find((error) => error?.message)
          ?.message?.toString() ?? 'One of the values is not valid.',
      type: 'warning',
    }),
  );
  const closeSection = () => {
    if (!form.formState.isDirty) {
      setSection(null);
      return;
    }
    showAlert({
      title: 'Discard changes?',
      message: 'You have changes that are not saved yet.',
      type: 'warning',
      buttons: [
        { text: 'Keep editing', style: 'cancel' },
        {
          text: 'Discard',
          style: 'destructive',
          onPress: () => {
            form.reset(saved);
            setSection(null);
          },
        },
      ],
    });
  };
  const textField = (
    name:
      | 'businessName'
      | 'taxRate'
      | 'targetMarginPercent'
      | 'lowMarginThresholdPercent'
      | 'receiptHeader'
      | 'receiptFooter',
    label: string,
    options: { placeholder?: string; numeric?: boolean; multiline?: boolean; hint?: string } = {},
  ) => (
    <Controller
      control={form.control}
      name={name}
      render={({ field, fieldState }) => (
        <View>
          <Field
            label={label}
            value={field.value}
            editable={editable}
            keyboardType={options.numeric ? 'decimal-pad' : 'default'}
            multiline={options.multiline}
            placeholder={options.placeholder}
            onChangeText={field.onChange}
            onBlur={field.onBlur}
            error={fieldState.error?.message}
          />
          {options.hint ? (
            <Text className="-mt-1.5 mb-3 text-[13px] text-slate-500">{options.hint}</Text>
          ) : null}
        </View>
      )}
    />
  );

  if (section) {
    return (
      <Screen>
        <Header
          title={SECTION_TITLES[section]}
          showBack
          backLabel="Settings"
          onBack={closeSection}
        />
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerClassName="px-4 pb-6 pt-2">
          <View className="w-full max-w-2xl gap-3 self-center">
            {section === 'name' ? (
              <View className="rounded-2xl border border-slate-200 bg-white p-3.5 pb-1">
                {textField('businessName', 'Business name', {
                  hint: 'Shown on receipts and reports.',
                })}
              </View>
            ) : null}

            {section === 'tax' ? (
              <View className="rounded-2xl border border-slate-200 bg-white p-3.5 pb-1">
                {textField('taxRate', 'VAT rate (%)', {
                  numeric: true,
                  hint: 'Standard VAT is 12. Enter 0 if the business is not VAT-registered.',
                })}
              </View>
            ) : null}

            {section === 'margins' ? (
              <View className="rounded-2xl border border-slate-200 bg-white p-3.5 pb-1">
                {textField('targetMarginPercent', 'Target profit margin (%)', {
                  numeric: true,
                  hint: 'Used to suggest selling prices.',
                })}
                {textField('lowMarginThresholdPercent', 'Warn me below (%)', {
                  numeric: true,
                  hint: 'Items earning less than this are marked low margin.',
                })}
              </View>
            ) : null}

            {section === 'locale' ? (
              <>
                <Controller
                  control={form.control}
                  name="currency"
                  render={({ field }) => (
                    <Group title="Currency">
                      {CURRENCY_OPTIONS.map((option, index) => (
                        <OptionRow
                          key={option.value}
                          label={option.label}
                          selected={field.value === option.value}
                          first={index === 0}
                          disabled={!editable}
                          onPress={() => field.onChange(option.value)}
                        />
                      ))}
                    </Group>
                  )}
                />
                <Controller
                  control={form.control}
                  name="timezone"
                  render={({ field }) => (
                    <Group title="Time zone">
                      {TIMEZONE_OPTIONS.map((option, index) => (
                        <OptionRow
                          key={option.value}
                          label={option.label}
                          selected={field.value === option.value}
                          first={index === 0}
                          disabled={!editable}
                          onPress={() => field.onChange(option.value)}
                        />
                      ))}
                    </Group>
                  )}
                />
              </>
            ) : null}

            {section === 'payments' ? (
              <Controller
                control={form.control}
                name="paymentMethods"
                render={({ field }) => (
                  <Group title="Cashiers can accept">
                    {PAYMENT_METHODS.map((method, index) => {
                      const checked = field.value.includes(method);
                      return (
                        <View
                          key={method}
                          className={`min-h-[52px] flex-row items-center gap-3 px-3.5 ${
                            index ? 'border-t border-slate-100' : ''
                          }`}
                        >
                          <Text className="flex-1 text-[15px] font-semibold text-slate-900">
                            {PAYMENT_METHOD_LABELS[method].label}
                          </Text>
                          <Toggle
                            accessibilityLabel={PAYMENT_METHOD_LABELS[method].label}
                            disabled={!editable}
                            value={checked}
                            onValueChange={(next) => {
                              if (!next && field.value.length <= 1) {
                                showAlert({
                                  title: 'Keep one payment method',
                                  message: 'Cashiers need at least one way to accept payment.',
                                  type: 'warning',
                                });
                                return;
                              }
                              field.onChange(
                                next
                                  ? [...field.value, method]
                                  : field.value.filter((item) => item !== method),
                              );
                            }}
                          />
                        </View>
                      );
                    })}
                  </Group>
                )}
              />
            ) : null}

            {section === 'receipt' ? (
              <>
                <View className="rounded-2xl border border-slate-200 bg-white p-3.5 pb-1">
                  {textField('receiptHeader', 'Top message', {
                    placeholder: 'e.g. Welcome to our store!',
                  })}
                  {textField('receiptFooter', 'Bottom message', {
                    placeholder: 'e.g. Keep this receipt for returns within 7 days.',
                  })}
                </View>
                <Text className="mt-1 text-[13px] font-bold uppercase text-slate-500">Preview</Text>
                <View className="w-full max-w-xs self-center rounded-lg border border-slate-200 bg-white p-4">
                  <Text className="text-center text-sm font-bold text-slate-900">
                    {values.businessName || 'Business name'}
                  </Text>
                  {values.receiptHeader ? (
                    <Text className="mt-1 text-center text-xs text-slate-600">
                      {values.receiptHeader}
                    </Text>
                  ) : null}
                  <View className="my-3 border-b border-dashed border-slate-300" />
                  {[
                    ['1 × Bottled water', 25],
                    ['2 × Brown sugar 1kg', 110],
                  ].map(([name, amount]) => (
                    <View key={name} className="flex-row justify-between py-0.5">
                      <Text className="text-xs text-slate-700">{name}</Text>
                      <Text className="text-xs text-slate-900">
                        {formatMoney(amount, values.currency)}
                      </Text>
                    </View>
                  ))}
                  <View className="mt-2 flex-row justify-between border-t border-slate-200 pt-2">
                    <Text className="text-sm font-bold text-slate-900">Total</Text>
                    <Text className="text-sm font-bold text-slate-900">
                      {formatMoney(135, values.currency)}
                    </Text>
                  </View>
                  {values.receiptFooter ? (
                    <>
                      <View className="my-3 border-b border-dashed border-slate-300" />
                      <Text className="text-center text-xs text-slate-600">
                        {values.receiptFooter}
                      </Text>
                    </>
                  ) : null}
                </View>
              </>
            ) : null}
          </View>
        </ScrollView>
        {editable ? (
          <View className="border-t border-slate-200 bg-white px-4 pb-4 pt-3">
            <View className="w-full max-w-2xl self-center">
              <Button
                title={save.isPending ? 'Saving…' : 'Save'}
                disabled={save.isPending || !form.formState.isDirty}
                onPress={submit}
              />
            </View>
          </View>
        ) : null}
      </Screen>
    );
  }

  const can = (permission: string) =>
    currentUser?.permissions.includes(permission as never) ?? false;
  const timezoneLabel =
    TIMEZONE_OPTIONS.find((option) => option.value === saved.timezone)?.label ?? saved.timezone;

  return (
    <Screen>
      <Header
        title="Settings"
        subtitle={editable ? undefined : 'View only'}
        showBack
        backLabel="More"
        fallbackHref="/(tabs)/more"
      />
      <ScrollView contentContainerClassName="px-4 pb-12 pt-1">
        <View className="w-full max-w-2xl gap-3.5 self-center">
          <Group title="Business">
            <Row
              first
              label="Business name"
              value={saved.businessName}
              onPress={() => setSection('name')}
            />
            <Row
              label="Currency & time"
              value={`${saved.currency} · ${timezoneLabel}`}
              onPress={() => setSection('locale')}
            />
            <Row
              label="Receipt look"
              value={saved.receiptHeader || saved.receiptFooter ? 'Custom message' : 'Standard'}
              onPress={() => setSection('receipt')}
            />
            {editable ? (
              <Row
                label="Invoice & BIR details"
                value="TIN, MIN and permit"
                onPress={() => navigateOnce('/invoice-setup' as Href)}
              />
            ) : null}
          </Group>

          <Group title="Selling">
            <Row
              first
              label="VAT rate"
              value={`${Number(saved.taxRate)}%`}
              onPress={() => setSection('tax')}
            />
            <Row
              label="Payment methods"
              value={saved.paymentMethods
                .map((method) => PAYMENT_METHOD_LABELS[method].short)
                .join(', ')}
              onPress={() => setSection('payments')}
            />
            <Row
              label="Profit targets"
              value={`${Number(saved.targetMarginPercent)}% margin`}
              onPress={() => setSection('margins')}
            />
            <View className="min-h-[60px] flex-row items-center gap-3 border-t border-slate-100 px-3.5 py-2">
              <View className="min-w-0 flex-1">
                <Text className="text-[15px] font-semibold text-slate-900">
                  Sell when stock is zero
                </Text>
                <Text className="mt-0.5 text-xs text-slate-500">
                  Stock can go below zero at checkout
                </Text>
              </View>
              <Toggle
                accessibilityLabel="Sell when stock is zero"
                disabled={!editable || save.isPending}
                value={values.allowNegativeInventory}
                onValueChange={(next) => {
                  form.setValue('allowNegativeInventory', next);
                  saveSettings({ ...saved, allowNegativeInventory: next });
                }}
              />
            </View>
          </Group>

          <Group title="Devices">
            {editable ? (
              <Row
                first
                label="Printer, scanner & drawer"
                onPress={() => navigateOnce('/hardware' as Href)}
              />
            ) : null}
            <Row
              first={!editable}
              label="Offline sales"
              onPress={() => navigateOnce('/offline-sync' as Href)}
            />
          </Group>

          {can('organization:read') ? (
            <Group title="License">
              <Row
                first
                label="Business account & features"
                onPress={() => navigateOnce('/organization' as Href)}
              />
            </Group>
          ) : null}
        </View>
      </ScrollView>
    </Screen>
  );
}

export default function SettingsScreen() {
  return (
    <AppSidebarProvider>
      <SettingsContent />
    </AppSidebarProvider>
  );
}

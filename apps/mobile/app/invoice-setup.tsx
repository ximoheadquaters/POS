import { useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { invoiceSettingsSchema } from '@ximo/shared';
import { AppSidebarProvider } from '@/components/app-sidebar';
import { KeyboardSafeScrollView as ScrollView } from '@/components/keyboard-safe';
import { Button, ErrorState, Field, Header, LoadingState, Screen, Toggle } from '@/components/ui';
import { api } from '@/lib/api';
import { appAlert } from '@/providers/ios-alert';

interface InvoiceSetup {
  registeredName: string;
  tin: string;
  vatRegistered: boolean;
  branches: Array<{ id: string; name: string; address: string; tinBranchCode: string }>;
  registers: Array<{
    id: string;
    name: string;
    branchId: string;
    min: string;
    serialNumber: string;
    ptuNumber: string;
    ptuIssuedOn: string;
    lastInvoiceNumber: string;
    hasDevice: boolean;
  }>;
}

const card = 'rounded-2xl border border-slate-200 bg-white p-3.5 pb-1';

function InvoiceSetupContent() {
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: ['invoice-setup'],
    queryFn: () => api<InvoiceSetup>('/settings/invoice'),
  });
  const [form, setForm] = useState<InvoiceSetup | null>(null);
  useEffect(() => {
    if (query.data) setForm(query.data);
  }, [query.data]);

  const save = useMutation({
    mutationFn: (value: InvoiceSetup) => {
      const checked = invoiceSettingsSchema.safeParse(value);
      if (!checked.success) {
        throw new Error(checked.error.issues[0]?.message ?? 'One of the values is not valid.');
      }
      return api('/settings/invoice', { method: 'PUT', body: JSON.stringify(checked.data) });
    },
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['invoice-setup'] }),
        queryClient.invalidateQueries({ queryKey: ['settings'] }),
      ]);
      appAlert('Invoice details saved', 'New sales will use them. Earlier receipts do not change.');
    },
    onError: (error) => appAlert('Could not save', error.message),
  });

  const release = useMutation({
    mutationFn: (registerId: string) =>
      api(`/settings/invoice/registers/${registerId}/release-device`, { method: 'POST' }),
    onSuccess: (_result, registerId) => {
      setForm(
        (current) =>
          current && {
            ...current,
            registers: current.registers.map((row) =>
              row.id === registerId ? { ...row, hasDevice: false } : row,
            ),
          },
      );
      void queryClient.invalidateQueries({ queryKey: ['invoice-setup'], refetchType: 'none' });
      appAlert('Register released', 'The next device that sells on this register will own it.');
    },
    onError: (error) => appAlert('Could not release the register', error.message),
  });
  const confirmRelease = (register: InvoiceSetup['registers'][number]) =>
    appAlert(
      `Move ${register.name} to another device?`,
      'First sync every offline sale on the old device, then stop selling there. Otherwise two customers can get the same invoice number. The BIR may also need to approve a new machine.',
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Move', style: 'destructive', onPress: () => release.mutate(register.id) },
      ],
    );

  const header = (
    <Header title="Invoice & BIR details" showBack backLabel="Settings" fallbackHref="/settings" />
  );
  if (!form) {
    return (
      <Screen>
        {header}
        {query.isError ? (
          <ErrorState message={query.error.message} retry={() => void query.refetch()} />
        ) : (
          <LoadingState />
        )}
      </Screen>
    );
  }

  const set = (change: Partial<InvoiceSetup>) => setForm({ ...form, ...change });
  const setRegister = (id: string, change: Partial<InvoiceSetup['registers'][number]>) =>
    set({ registers: form.registers.map((row) => (row.id === id ? { ...row, ...change } : row)) });

  return (
    <Screen>
      {header}
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerClassName="px-4 pb-6 pt-2">
        <View className="w-full max-w-2xl gap-3 self-center">
          <Text className="text-[13px] text-slate-600">
            Copy these from your BIR papers. A register prints “INVOICE” only when its TIN, MIN and
            Permit to Use are filled in. Until then it prints a plain receipt.
          </Text>
          <View className={card}>
            <Field
              label="Registered name"
              value={form.registeredName}
              onChangeText={(registeredName) => set({ registeredName })}
              placeholder="As written on the BIR certificate"
              maxLength={180}
            />
            <Field
              label="TIN (9 digits)"
              value={form.tin}
              onChangeText={(tin) => set({ tin })}
              keyboardType="numbers-and-punctuation"
              placeholder="123-456-789"
              maxLength={11}
            />
            <View className="mb-3 min-h-12 flex-row items-center gap-3">
              <View className="min-w-0 flex-1">
                <Text className="text-[15px] font-semibold text-slate-900">VAT-registered</Text>
                <Text className="mt-0.5 text-xs text-slate-500">
                  When off, sales have no VAT at all
                </Text>
              </View>
              <Toggle
                accessibilityLabel="VAT-registered"
                value={form.vatRegistered}
                onValueChange={(vatRegistered) => set({ vatRegistered })}
              />
            </View>
          </View>

          {form.branches.map((branch) => (
            <View key={branch.id} className="gap-3">
              <Text className="mt-1 text-[13px] font-bold uppercase text-slate-500">
                {branch.name}
              </Text>
              <View className={card}>
                <Field
                  label="TIN branch code"
                  value={branch.tinBranchCode}
                  onChangeText={(tinBranchCode) =>
                    set({
                      branches: form.branches.map((row) =>
                        row.id === branch.id ? { ...row, tinBranchCode } : row,
                      ),
                    })
                  }
                  keyboardType="number-pad"
                  placeholder="00000 for the head office"
                  maxLength={5}
                />
                <Text className="-mt-1.5 mb-3 text-[13px] text-slate-500">
                  {branch.address
                    ? `Address on receipts: ${branch.address}`
                    : 'No address yet. Add it in Branches; the BIR requires it.'}
                </Text>
              </View>
              {form.registers
                .filter((register) => register.branchId === branch.id)
                .map((register) => (
                  <View key={register.id} className={card}>
                    <Text className="text-[15px] font-bold text-slate-900">{register.name}</Text>
                    <Text className="mb-3 mt-0.5 text-[13px] text-slate-500">
                      {Number(register.lastInvoiceNumber)
                        ? `Last number used: ${register.lastInvoiceNumber}`
                        : 'No sales with the new numbers yet'}
                    </Text>
                    <Field
                      label="Machine Identification Number (MIN)"
                      value={register.min}
                      onChangeText={(min) => setRegister(register.id, { min })}
                      maxLength={60}
                    />
                    <Field
                      label="Serial number"
                      value={register.serialNumber}
                      onChangeText={(serialNumber) => setRegister(register.id, { serialNumber })}
                      maxLength={60}
                    />
                    <Field
                      label="Permit to Use number"
                      value={register.ptuNumber}
                      onChangeText={(ptuNumber) => setRegister(register.id, { ptuNumber })}
                      maxLength={60}
                    />
                    <Field
                      label="Permit date"
                      value={register.ptuIssuedOn}
                      onChangeText={(ptuIssuedOn) => setRegister(register.id, { ptuIssuedOn })}
                      placeholder="YYYY-MM-DD"
                      maxLength={10}
                    />
                    {register.hasDevice ? (
                      <View className="mb-3">
                        <Button
                          title="Move to another device"
                          variant="secondary"
                          disabled={release.isPending}
                          onPress={() => confirmRelease(register)}
                        />
                        <Text className="mt-1.5 text-[13px] text-slate-500">
                          Only one device can sell on a registered register.
                        </Text>
                      </View>
                    ) : null}
                  </View>
                ))}
            </View>
          ))}
        </View>
      </ScrollView>
      <View className="border-t border-slate-200 bg-white px-4 pb-4 pt-3">
        <View className="w-full max-w-2xl self-center">
          <Button
            title={save.isPending ? 'Saving…' : 'Save'}
            disabled={save.isPending || form === query.data}
            onPress={() => save.mutate(form)}
          />
        </View>
      </View>
    </Screen>
  );
}

export default function InvoiceSetupScreen() {
  return (
    <AppSidebarProvider>
      <InvoiceSetupContent />
    </AppSidebarProvider>
  );
}

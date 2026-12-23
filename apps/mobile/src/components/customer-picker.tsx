import { useState } from 'react';
import { Modal, Pressable, View } from 'react-native';
import { Text, TextInput } from '@/components/text';
import Feather from '@/components/icon';
import { useQuery } from '@tanstack/react-query';
import { KeyboardSafeScrollView as ScrollView } from '@/components/keyboard-safe';
import { api } from '@/lib/api';
import { useBranchStore } from '@/store/branch';
import { useCartStore } from '@/store/cart';

interface Customer {
  id: string;
  name: string;
  phone?: string | null;
  email?: string | null;
}

/** Links the current sale to a customer, or back to walk-in. */
export function CustomerPicker({ visible, onClose }: { visible: boolean; onClose(): void }) {
  const branch = useBranchStore((state) => state.activeBranch);
  const customerId = useCartStore((state) => state.customerId);
  const setCustomer = useCartStore((state) => state.setCustomer);
  const [search, setSearch] = useState('');
  const term = search.trim();
  const customers = useQuery({
    queryKey: ['payment-customers', branch?.id, term],
    queryFn: () =>
      api<Customer[]>(
        `/customers?branchId=${branch!.id}&page=1&pageSize=20&search=${encodeURIComponent(term)}`,
      ),
    enabled: Boolean(branch?.id) && visible,
  });
  const choose = (customer: Customer | null) => {
    setCustomer(customer?.id ?? null, customer?.name);
    onClose();
  };
  const row = (selected: boolean) =>
    `mb-2 min-h-14 justify-center rounded-xl border px-4 py-2.5 ${
      selected ? 'border-brand-700 bg-brand-50' : 'border-slate-200 bg-white active:bg-slate-50'
    }`;

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <View className="flex-1 items-center justify-center bg-black/40 p-4">
        <Pressable className="absolute inset-0" onPress={onClose} />
        <View className="max-h-[82%] w-full max-w-md rounded-3xl bg-white p-5">
          <View className="mb-3 flex-row items-center justify-between">
            <Text className="text-lg font-extrabold text-slate-900">Customer</Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Close customer list"
              onPress={onClose}
              className="h-11 w-11 items-center justify-center rounded-xl active:bg-slate-100"
            >
              <Feather name="x" size={20} color="#3F4A43" />
            </Pressable>
          </View>
          <TextInput
            value={search}
            onChangeText={setSearch}
            accessibilityLabel="Search customers"
            placeholder="Search name or phone"
            placeholderTextColor="#65756B"
            selectionColor="#123B2A"
            className="mb-3 min-h-12 rounded-xl border-[1.5px] border-slate-300 bg-white px-4 text-base text-slate-900 focus:border-brand-700"
          />
          <ScrollView keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ selected: !customerId }}
              onPress={() => choose(null)}
              className={row(!customerId)}
            >
              <Text className="text-[15px] font-semibold text-slate-900">Walk-in</Text>
            </Pressable>
            {customers.isLoading ? (
              <Text className="py-4 text-center text-sm text-slate-500">Loading customers…</Text>
            ) : customers.isError ? (
              <Text className="rounded-xl bg-red-50 p-3 text-sm text-red-700">
                Could not load customers. Check the connection and try again.
              </Text>
            ) : customers.data?.length ? (
              customers.data.map((customer) => (
                <Pressable
                  key={customer.id}
                  accessibilityRole="button"
                  accessibilityState={{ selected: customer.id === customerId }}
                  onPress={() => choose(customer)}
                  className={row(customer.id === customerId)}
                >
                  <Text className="text-[15px] font-semibold text-slate-900">{customer.name}</Text>
                  {customer.phone || customer.email ? (
                    <Text numberOfLines={1} className="mt-0.5 text-[13px] text-slate-500">
                      {customer.phone || customer.email}
                    </Text>
                  ) : null}
                </Pressable>
              ))
            ) : (
              <Text className="py-4 text-center text-sm text-slate-500">No customers found.</Text>
            )}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

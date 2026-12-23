import { useEffect, useMemo, useState } from 'react';
import { appAlert } from '@/providers/ios-alert';
import { FlatList, View } from 'react-native';
import { Text, TextInput } from '@/components/text';
import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { Button, EmptyState, Header, Screen } from '@/components/ui';
import { useBranchStore } from '@/store/branch';

interface Customer {
  id: string;
  name: string;
  phone?: string;
  email?: string;
}

// Keep Android's text baseline and field dimensions unchanged on focus.
const customerInputStyle = {
  outline: 'none' as const,
  textAlignVertical: 'center' as const,
  includeFontPadding: false,
  paddingVertical: 0,
  height: 56,
};

import { AppSidebarProvider } from '@/components/app-sidebar';

function CustomersContent() {
  const branch = useBranchStore((state) => state.activeBranch);
  const [search, setSearch] = useState('');
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [address, setAddress] = useState('');
  const [tin, setTin] = useState('');
  const client = useQueryClient();
  const [trimmedSearch, setTrimmedSearch] = useState('');
  useEffect(() => {
    const timer = setTimeout(() => setTrimmedSearch(search.trim()), 300);
    return () => clearTimeout(timer);
  }, [search]);
  const query = useInfiniteQuery({
    queryKey: ['customers', branch?.id, trimmedSearch],
    enabled: Boolean(branch),
    initialPageParam: 1,
    queryFn: ({ pageParam }) =>
      api<Customer[]>(
        `/customers?branchId=${branch!.id}&page=${pageParam}&pageSize=30&search=${encodeURIComponent(trimmedSearch)}`,
      ),
    getNextPageParam: (last, pages) => (last.length === 30 ? pages.length + 1 : undefined),
  });
  const create = useMutation({
    mutationFn: () => {
      const trimmedPhone = phone.trim();
      const trimmedEmail = email.trim();
      return api('/customers', {
        method: 'POST',
        body: JSON.stringify({
          branchId: branch!.id,
          name: name.trim(),
          ...(trimmedPhone ? { phone: trimmedPhone } : {}),
          ...(trimmedEmail ? { email: trimmedEmail } : {}),
          ...(address.trim() ? { address: address.trim() } : {}),
          ...(tin.trim() ? { tin: tin.trim() } : {}),
        }),
      });
    },
    onSuccess: async () => {
      setName('');
      setPhone('');
      setEmail('');
      setAddress('');
      setTin('');
      await client.invalidateQueries({ queryKey: ['customers'] });
    },
    onError: (error) => appAlert('Could not create customer', error.message),
  });
  const customers = useMemo(() => query.data?.pages.flat() ?? [], [query.data]);
  return (
    <Screen>
      <Header title="Customers" showBack backLabel="More" fallbackHref="/(tabs)/more" />
      <View className="gap-3 p-4">
        <View className="h-14 flex-row items-center rounded-2xl border-2 border-white bg-white px-4 focus-within:border-brand-600">
          <TextInput
            value={search}
            onChangeText={setSearch}
            placeholder="Search customers"
            placeholderTextColor="#53655B"
            selectionColor="#123B2A"
            style={{ ...customerInputStyle, height: 54 }}
            underlineColorAndroid="transparent"
            onSubmitEditing={(e: any) => {
              if (e && e.preventDefault) e.preventDefault();
            }}
            className="flex-1 bg-transparent text-sm text-slate-900"
          />
        </View>
        <View className="gap-2">
          <Text className="text-sm font-semibold text-slate-800">New customer details</Text>
          <View className="flex-row gap-2">
            <TextInput
              value={name}
              onChangeText={setName}
              placeholder="New Customer Name"
              placeholderTextColor="#53655B"
              selectionColor="#123B2A"
              style={customerInputStyle}
              underlineColorAndroid="transparent"
              onSubmitEditing={(e: any) => {
                if (e && e.preventDefault) e.preventDefault();
                if (name.trim()) create.mutate();
              }}
              className="h-14 flex-1 rounded-xl border border-slate-200 bg-white px-4 text-sm text-slate-900 focus:border-brand-600"
            />
            <Button
              title="Add"
              disabled={name.trim().length < 1 || create.isPending}
              onPress={() => create.mutate()}
            />
          </View>
          <View className="gap-2 sm:flex-row">
            <TextInput
              value={phone}
              onChangeText={setPhone}
              placeholder="Phone"
              placeholderTextColor="#53655B"
              selectionColor="#123B2A"
              keyboardType="phone-pad"
              style={customerInputStyle}
              underlineColorAndroid="transparent"
              className="h-14 shrink-0 rounded-xl sm:flex-1 border border-slate-200 bg-white px-4 text-sm text-slate-900 focus:border-brand-600"
            />
            <TextInput
              value={email}
              onChangeText={setEmail}
              placeholder="Email"
              placeholderTextColor="#53655B"
              selectionColor="#123B2A"
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="email-address"
              style={customerInputStyle}
              underlineColorAndroid="transparent"
              className="h-14 shrink-0 rounded-xl sm:flex-1 border border-slate-200 bg-white px-4 text-sm text-slate-900 focus:border-brand-600"
            />
          </View>
          <View className="gap-2 sm:flex-row">
            <TextInput
              value={address}
              onChangeText={setAddress}
              placeholder="Address (for invoices)"
              placeholderTextColor="#53655B"
              selectionColor="#123B2A"
              style={customerInputStyle}
              underlineColorAndroid="transparent"
              className="h-14 shrink-0 rounded-xl sm:flex-1 border border-slate-200 bg-white px-4 text-sm text-slate-900 focus:border-brand-600"
            />
            <TextInput
              value={tin}
              onChangeText={setTin}
              placeholder="TIN (for invoices)"
              placeholderTextColor="#53655B"
              selectionColor="#123B2A"
              keyboardType="numbers-and-punctuation"
              style={customerInputStyle}
              underlineColorAndroid="transparent"
              className="h-14 shrink-0 rounded-xl sm:flex-1 border border-slate-200 bg-white px-4 text-sm text-slate-900 focus:border-brand-600"
            />
          </View>
        </View>
      </View>
      <FlatList
        data={customers}
        keyExtractor={(item) => item.id}
        contentContainerClassName="p-4 gap-2"
        ListEmptyComponent={
          <EmptyState title="No Customers" message="Walk-in sales do not require a customer." />
        }
        renderItem={({ item }) => (
          <View className="rounded-2xl bg-white p-4">
            <Text className="text-base font-bold text-slate-900">{item.name}</Text>
            <Text className="mt-1 text-sm text-slate-500">
              {item.phone || item.email || 'No contact details'}
            </Text>
          </View>
        )}
      />
    </Screen>
  );
}

export default function CustomersScreen() {
  return (
    <AppSidebarProvider>
      <CustomersContent />
    </AppSidebarProvider>
  );
}

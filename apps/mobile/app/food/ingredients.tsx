import { navigateOnce } from '@/lib/navigation';
import React from 'react';
import { View, FlatList, Pressable, ActivityIndicator } from 'react-native';
import { Text } from '@/components/text';
import { useRouter } from 'expo-router';
import { useQuery } from '@tanstack/react-query';
import Feather from '@/components/icon';
import { EmptyState, Header, Screen } from '@/components/ui';
import { api } from '@/lib/api';
import { useBranchStore } from '@/store/branch';

export default function IngredientsScreen() {
  const router = useRouter();
  const activeBranchId = useBranchStore((state) => state.activeBranch?.id);

  const {
    data: items,
    isLoading,
    refetch,
  } = useQuery({
    queryKey: ['food-ingredients', activeBranchId],
    queryFn: async () => {
      const res = await api<any[]>(
        `/products?inventoryRole=ingredient,both&branchId=${activeBranchId || ''}`,
      );
      return Array.isArray(res) ? res : ((res as any)?.data ?? []);
    },
  });

  return (
    <Screen>
      <Header
        title="Raw Ingredients"
        subtitle="Raw materials used in kitchen recipes and batch production"
        showBack
        fallbackHref="/(tabs)/more"
        action={
          <Pressable
            onPress={() => navigateOnce('/food/ingredients/new' as any)}
            className="flex-row items-center gap-2 bg-brand-700 px-4 py-2.5 rounded-xl active:bg-brand-800 shadow-sm"
          >
            <Feather name="plus" size={16} color="#fff" />
            <Text className="text-xs font-bold text-white">Add Ingredient</Text>
          </Pressable>
        }
      />
      {isLoading ? (
        <View className="flex-1 items-center justify-center">
          <ActivityIndicator size="large" color="#1B7048" />
        </View>
      ) : (
        <FlatList
          contentContainerClassName="mx-auto w-full max-w-5xl grow p-4 pb-12"
          data={items || []}
          keyExtractor={(item) => item.id}
          refreshing={isLoading}
          onRefresh={refetch}
          renderItem={({ item }) => (
            <Pressable
              onPress={() => navigateOnce(`/food/ingredients/${item.id}` as any)}
              className="mb-3 p-4 bg-white rounded-2xl flex-row items-center justify-between"
            >
              <View className="gap-1 flex-1">
                <View className="flex-row items-center gap-2">
                  <Text className="text-base font-semibold text-slate-900">{item.name}</Text>
                  <View className="px-2 py-0.5 rounded-full bg-slate-100">
                    <Text className="text-[12px] font-bold text-slate-600 capitalize">
                      {item.unit}
                    </Text>
                  </View>
                </View>
                <Text className="text-xs text-slate-500">
                  Cost per {item.unit}: ₱{item.cost}
                </Text>
              </View>
              <View className="items-end gap-1">
                <Text className="text-sm font-bold text-slate-900">
                  {item.availableQuantity !== null && item.availableQuantity !== undefined
                    ? item.availableQuantity
                    : '—'}{' '}
                  {item.unit}
                </Text>
                <Text className="text-[12px] text-slate-500">In Stock</Text>
              </View>
            </Pressable>
          )}
          ListEmptyComponent={
            <EmptyState
              title="No raw ingredients found"
              message="Add the raw materials your kitchen uses."
            />
          }
        />
      )}
    </Screen>
  );
}

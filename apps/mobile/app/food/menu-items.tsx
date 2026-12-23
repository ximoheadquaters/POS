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

export default function MenuItemsScreen() {
  const router = useRouter();
  const activeBranchId = useBranchStore((state) => state.activeBranch?.id);

  const {
    data: items,
    isLoading,
    refetch,
  } = useQuery({
    queryKey: ['food-menu-items', activeBranchId],
    queryFn: async () => {
      const res = await api<any[]>(
        `/products?preparationBehavior=cook_to_order,preproduced&branchId=${activeBranchId || ''}`,
      );
      return Array.isArray(res) ? res : ((res as any)?.data ?? []);
    },
  });

  return (
    <Screen>
      <Header
        title="Menu Items"
        subtitle="Cook-to-order and preproduced items offered to customers"
        showBack
        fallbackHref="/(tabs)/more"
        action={
          <Pressable
            onPress={() => navigateOnce('/food/menu-items/new' as any)}
            className="flex-row items-center gap-2 bg-brand-700 px-4 py-2.5 rounded-xl active:bg-brand-800 shadow-sm"
          >
            <Feather name="plus" size={16} color="#fff" />
            <Text className="text-xs font-bold text-white">Add Menu Item</Text>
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
              onPress={() => navigateOnce(`/food/menu-items/${item.id}` as any)}
              className="mb-3 p-4 bg-white rounded-2xl flex-row items-center justify-between"
            >
              <View className="gap-1 flex-1">
                <View className="flex-row items-center gap-2">
                  <Text className="text-base font-semibold text-slate-900">{item.name}</Text>
                  <View
                    className={`px-2 py-0.5 rounded-full ${
                      item.preparationBehavior === 'cook_to_order'
                        ? 'bg-amber-100'
                        : 'bg-emerald-100'
                    }`}
                  >
                    <Text
                      className={`text-[12px] font-bold capitalize ${
                        item.preparationBehavior === 'cook_to_order'
                          ? 'text-amber-800'
                          : 'text-emerald-800'
                      }`}
                    >
                      {item.preparationBehavior === 'cook_to_order'
                        ? 'Cook to Order'
                        : 'Preproduced'}
                    </Text>
                  </View>
                </View>
                <Text className="text-xs text-slate-500">
                  Cost: ₱{item.averageCost || item.cost || '0.00'} • Category:{' '}
                  {item.categoryName || 'General'}
                </Text>
              </View>
              <View className="items-end gap-1">
                <Text className="text-base font-bold text-emerald-700">₱{item.sellingPrice}</Text>
                {item.hasRecipe ? (
                  <View className="flex-row items-center gap-1">
                    <Feather name="check-circle" size={12} color="#1B7048" />
                    <Text className="text-[12px] font-semibold text-emerald-600">Has Recipe</Text>
                  </View>
                ) : (
                  <Text className="text-[12px] text-slate-400">No Recipe</Text>
                )}
              </View>
            </Pressable>
          )}
          ListEmptyComponent={
            <EmptyState title="No menu items found" message="Add the food and drinks you sell." />
          }
        />
      )}
    </Screen>
  );
}

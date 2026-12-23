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

export default function RecipesOverviewScreen() {
  const router = useRouter();
  const branch = useBranchStore((state) => state.activeBranch);

  const {
    data: items,
    isLoading,
    refetch,
  } = useQuery({
    queryKey: ['food-recipes-overview', branch?.id],
    enabled: Boolean(branch),
    queryFn: async () => {
      const res = await api<any[]>(
        `/products?branchId=${branch!.id}&preparationBehavior=cook_to_order,preproduced`,
      );
      return Array.isArray(res) ? res : ((res as any)?.data ?? []);
    },
  });

  return (
    <Screen>
      <Header
        title="BOM Recipes"
        subtitle="Bill of Materials recipes and ingredient costs for prepared items"
        showBack
        fallbackHref="/(tabs)/more"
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
            <View className="mb-3 p-4 bg-white rounded-2xl flex-row items-center justify-between">
              <View className="gap-1 flex-1">
                <Text className="text-base font-semibold text-slate-900">{item.name}</Text>
                <Text className="text-xs text-slate-500">
                  Prep:{' '}
                  {item.preparationBehavior === 'cook_to_order' ? 'Cook to Order' : 'Preproduced'} •
                  Cost: ₱{item.averageCost || item.cost || '0.00'} • Price: ₱{item.sellingPrice}
                </Text>
              </View>
              <Pressable
                onPress={() => navigateOnce(`/food/recipes/${item.id}` as any)}
                className="flex-row items-center gap-1.5 bg-slate-100 px-3 py-1.5 rounded-lg active:bg-slate-200"
              >
                <Feather name="edit-3" size={14} color="#1B7048" />
                <Text className="text-xs font-semibold text-emerald-700">
                  {item.hasRecipe ? 'Edit Recipe' : 'Create Recipe'}
                </Text>
              </Pressable>
            </View>
          )}
          ListEmptyComponent={
            <EmptyState
              title="No recipe-eligible products found"
              message="Add a menu item first, then set its recipe here."
            />
          }
        />
      )}
    </Screen>
  );
}

import React, { useEffect, useState } from 'react';
import { appAlert } from '@/providers/ios-alert';
import { View, Pressable, ActivityIndicator } from 'react-native';
import { Text, TextInput } from '@/components/text';
import { KeyboardSafeScrollView as ScrollView } from '@/components/keyboard-safe';
import { useLocalSearchParams, useRouter } from 'expo-router';
import Feather from '@/components/icon';
import { Header, Screen } from '@/components/ui';
import { api } from '@/lib/api';
import { useBranchStore } from '@/store/branch';

export default function RecipeEditorScreen() {
  const { productId } = useLocalSearchParams<{ productId: string }>();
  const router = useRouter();
  const branch = useBranchStore((state) => state.activeBranch);

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [product, setProduct] = useState<any>(null);
  const [availableIngredients, setAvailableIngredients] = useState<any[]>([]);
  const [recipeItems, setRecipeItems] = useState<
    Array<{ ingredientProductId: string; quantityRequired: string; unit: string }>
  >([]);

  useEffect(() => {
    if (productId && branch?.id) {
      Promise.all([
        api<any>(`/products/${productId}`),
        api<any[]>(`/products?branchId=${branch.id}&inventoryRole=ingredient,both`),
        api<any[]>(`/products/${productId}/recipe`),
      ])
        .then(([prodRes, ingRes, recipeRes]) => {
          setProduct((prodRes as any)?.data ?? prodRes);
          const ingData = Array.isArray(ingRes) ? ingRes : ((ingRes as any)?.data ?? []);
          setAvailableIngredients(ingData);
          const recipeData = Array.isArray(recipeRes)
            ? recipeRes
            : ((recipeRes as any)?.data ?? []);
          if (Array.isArray(recipeData)) {
            setRecipeItems(
              recipeData.map((r: any) => ({
                ingredientProductId: r.ingredientProductId,
                quantityRequired: String(r.quantityRequired),
                unit: r.unit || 'g',
              })),
            );
          }
        })
        .catch((err: any) => {
          appAlert('Error', err.message || 'Failed to load recipe data');
        })
        .finally(() => setLoading(false));
    }
  }, [branch?.id, productId]);

  const handleAddIngredient = (ing: any) => {
    if (recipeItems.some((item) => item.ingredientProductId === ing.id)) return;
    setRecipeItems([
      ...recipeItems,
      { ingredientProductId: ing.id, quantityRequired: '1', unit: ing.unit || 'g' },
    ]);
  };

  const handleRemoveIngredient = (ingId: string) => {
    setRecipeItems(recipeItems.filter((item) => item.ingredientProductId !== ingId));
  };

  const handleSaveRecipe = async () => {
    setSaving(true);
    try {
      await api(`/products/${productId}/recipe`, {
        method: 'PUT',
        body: JSON.stringify({
          items: recipeItems.map((item) => ({
            ingredientProductId: item.ingredientProductId,
            quantityRequired: parseFloat(item.quantityRequired) || 0,
            unit: item.unit,
          })),
        }),
      });
      appAlert('Success', 'Recipe updated successfully!');
      router.back();
    } catch (err: any) {
      appAlert('Save Error', err.message || 'Failed to save recipe');
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <View className="flex-1 items-center justify-center p-8">
        <ActivityIndicator size="large" color="#1B7048" />
      </View>
    );
  }

  return (
    <Screen>
      <Header
        title="BOM Recipe Editor"
        subtitle={`Output Item: ${product?.name || productId}`}
        showBack
        fallbackHref="/(tabs)/more"
      />
      <ScrollView contentContainerClassName="p-4 pb-12">
        <View className="mx-auto w-full max-w-2xl gap-6 rounded-2xl bg-white p-5">
          <View className="gap-3">
            <Text className="text-sm font-semibold text-slate-800">
              Selected Recipe Ingredients
            </Text>
            {recipeItems.length === 0 ? (
              <Text className="text-xs text-slate-500 italic">No ingredients added yet.</Text>
            ) : (
              recipeItems.map((item, idx) => {
                const ing = availableIngredients.find((i) => i.id === item.ingredientProductId);
                return (
                  <View
                    key={idx}
                    className="flex-row items-center justify-between bg-white p-3 rounded-xl border border-slate-200"
                  >
                    <Text className="text-sm font-medium text-slate-800 flex-1">
                      {ing?.name || item.ingredientProductId}
                    </Text>
                    <View className="flex-row items-center gap-2">
                      <TextInput
                        value={item.quantityRequired}
                        onChangeText={(val) => {
                          const updated = [...recipeItems];
                          updated[idx]!.quantityRequired = val;
                          setRecipeItems(updated);
                        }}
                        keyboardType="decimal-pad"
                        className="w-20 rounded-lg border border-slate-300 px-2 py-1 text-center text-sm"
                      />
                      <Text className="text-xs text-slate-500 w-10">{item.unit}</Text>
                      <Pressable onPress={() => handleRemoveIngredient(item.ingredientProductId)}>
                        <Feather name="trash-2" size={16} color="#ef4444" />
                      </Pressable>
                    </View>
                  </View>
                );
              })
            )}
          </View>

          <View className="gap-2">
            <Text className="text-sm font-semibold text-slate-800">
              Add Available Raw Ingredients
            </Text>
            <View className="gap-2">
              {availableIngredients.map((ing) => {
                const isAdded = recipeItems.some((item) => item.ingredientProductId === ing.id);
                return (
                  <Pressable
                    key={ing.id}
                    disabled={isAdded}
                    onPress={() => handleAddIngredient(ing)}
                    className={`p-3 rounded-xl border flex-row items-center justify-between ${
                      isAdded
                        ? 'bg-slate-100 border-slate-200 opacity-50'
                        : 'bg-white border-slate-200 active:bg-slate-50'
                    }`}
                  >
                    <Text className="text-sm text-slate-800">{ing.name}</Text>
                    <Text className="text-xs font-semibold text-emerald-600">
                      {isAdded ? 'Added' : '+ Add'}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </View>

          <View className="pt-4 flex-row justify-end">
            <Pressable
              onPress={handleSaveRecipe}
              disabled={saving}
              className="rounded-xl bg-brand-700 px-6 py-3 items-center justify-center shadow-sm active:bg-brand-800"
            >
              {saving ? (
                <ActivityIndicator color="#fff" size="small" />
              ) : (
                <Text className="text-sm font-bold text-white">Save Recipe</Text>
              )}
            </Pressable>
          </View>
        </View>
      </ScrollView>
    </Screen>
  );
}

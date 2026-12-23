import React, { useState } from 'react';
import { appAlert } from '@/providers/ios-alert';
import { View, Pressable, ActivityIndicator } from 'react-native';
import { Text, TextInput } from '@/components/text';
import { KeyboardSafeScrollView as ScrollView } from '@/components/keyboard-safe';
import { useQuery } from '@tanstack/react-query';
import Feather from '@/components/icon';
import { Header, Screen } from '@/components/ui';
import { api } from '@/lib/api';
import { useBranchStore } from '@/store/branch';
import { useSession } from '@/providers/session';

export default function ProductionScreen() {
  const { currentUser } = useSession();
  const activeBranchId = useBranchStore((state) => state.activeBranch?.id);
  const [selectedProductId, setSelectedProductId] = useState<string | null>(null);
  const [quantity, setQuantity] = useState('1');
  const [executing, setExecuting] = useState(false);

  const profile =
    currentUser?.organization?.businessProfile ?? (currentUser as any)?.businessProfile ?? 'retail';
  const isRetail = profile === 'retail';
  const titleText = isRetail ? 'Repacking' : 'Batch Production';
  const subtitleText = isRetail
    ? 'Repack bulk items into smaller units or packs and automatically update inventory balances'
    : 'Produce batches of preproduced products and automatically deduct required raw ingredients';

  const { data: preproducedItems, isLoading } = useQuery({
    queryKey: ['food-production-items', activeBranchId],
    queryFn: async () => {
      const res = await api<any[]>(
        `/products?preparationBehavior=preproduced&branchId=${activeBranchId || ''}`,
      );
      return Array.isArray(res) ? res : ((res as any)?.data ?? []);
    },
  });

  const selectedProduct = preproducedItems?.find((p: any) => p.id === selectedProductId);

  const handleExecuteProduction = async () => {
    if (!selectedProductId || !activeBranchId) {
      appAlert('Error', 'Select a product and active branch');
      return;
    }
    const qty = parseFloat(quantity);
    if (!qty || qty <= 0) {
      appAlert('Error', 'Enter a valid quantity');
      return;
    }

    setExecuting(true);
    try {
      await api('/inventory/production', {
        method: 'POST',
        body: JSON.stringify({
          branchId: activeBranchId,
          outputProductId: selectedProductId,
          quantityProduced: qty,
        }),
      });
      appAlert(
        'Success',
        `Successfully ${isRetail ? 'repacked' : 'produced'} ${qty} ${selectedProduct?.unit || 'units'} of ${selectedProduct?.name}!`,
      );
      setQuantity('1');
      setSelectedProductId(null);
    } catch (err: any) {
      appAlert(`${titleText} Error`, err.message || 'Operation failed');
    } finally {
      setExecuting(false);
    }
  };

  return (
    <Screen>
      <Header title={titleText} subtitle={subtitleText} showBack fallbackHref="/(tabs)/more" />
      <ScrollView contentContainerClassName="p-4 pb-12">
        <View className="mx-auto w-full max-w-2xl gap-6 rounded-2xl bg-white p-5">
          {isLoading ? (
            <ActivityIndicator size="large" color="#1B7048" />
          ) : (
            <View className="gap-4">
              <Text className="text-sm font-semibold text-slate-800">
                {isRetail ? 'Select Item to Repack:' : 'Select Preproduced Item to Produce:'}
              </Text>
              <View className="gap-2">
                {preproducedItems?.map((item: any) => {
                  const isSelected = selectedProductId === item.id;
                  return (
                    <Pressable
                      key={item.id}
                      onPress={() => setSelectedProductId(item.id)}
                      className={`p-4 rounded-xl border flex-row items-center justify-between ${
                        isSelected
                          ? 'bg-emerald-50 border-emerald-500'
                          : 'bg-white border-slate-200'
                      }`}
                    >
                      <View>
                        <Text className="text-base font-semibold text-slate-900">{item.name}</Text>
                        <Text className="text-xs text-slate-500">
                          Available: {item.availableQuantity ?? '0'} {item.unit}
                        </Text>
                      </View>
                      {isSelected && <Feather name="check-circle" size={18} color="#1B7048" />}
                    </Pressable>
                  );
                })}
                {!preproducedItems?.length ? (
                  <Text className="text-sm text-slate-500">
                    {isRetail ? 'No items to repack yet.' : 'No preproduced items yet.'}
                  </Text>
                ) : null}
              </View>

              {selectedProduct && (
                <View className="gap-4 bg-white p-4 rounded-xl border border-slate-200">
                  <Text className="text-sm font-semibold text-slate-800">
                    {isRetail ? 'Repack Quantity' : 'Production Quantity'} ({selectedProduct.unit})
                  </Text>
                  <TextInput
                    value={quantity}
                    onChangeText={setQuantity}
                    keyboardType="decimal-pad"
                    placeholder="Enter batch quantity"
                    className="w-full min-h-12 rounded-xl border border-slate-300 px-3 py-2 text-slate-900"
                  />

                  <Pressable
                    onPress={handleExecuteProduction}
                    disabled={executing}
                    className="mt-2 rounded-xl bg-brand-700 px-6 py-3 items-center justify-center shadow-sm active:bg-brand-800"
                  >
                    {executing ? (
                      <ActivityIndicator color="#fff" size="small" />
                    ) : (
                      <Text className="text-sm font-bold text-white">
                        {isRetail ? 'Confirm Repacking Batch' : 'Confirm Batch Production'}
                      </Text>
                    )}
                  </Pressable>
                </View>
              )}
            </View>
          )}
        </View>
      </ScrollView>
    </Screen>
  );
}

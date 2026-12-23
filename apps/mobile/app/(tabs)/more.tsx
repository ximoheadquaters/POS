import { useMemo, useState } from 'react';
import { FlatList, Modal, Pressable, View, useWindowDimensions } from 'react-native';
import { Text, TextInput } from '@/components/text';
import { router } from 'expo-router';
import type { Href } from 'expo-router';
import { useMutation } from '@tanstack/react-query';
import type { ModuleCode, Permission } from '@ximo/shared';
import { api } from '@/lib/api';
import { navigateOnce } from '@/lib/navigation';
import { Button, Field, Header, Screen } from '@/components/ui';
import Feather from '@/components/icon';
import { useAppSidebar } from '@/components/app-sidebar';
import { useSession } from '@/providers/session';
import { useBranchStore } from '@/store/branch';
import { useShiftStore } from '@/store/shift';
import { useIosAlert, appAlert } from '@/providers/ios-alert';

const links: Array<{
  title: string;
  subtitle: string;
  icon: string;
  href: Href;
  module?: ModuleCode;
  permission?: Permission;
}> = [
  {
    title: 'Today',
    subtitle: 'Sales, stock alerts and best sellers today',
    icon: 'sun',
    href: '/(tabs)' as Href,
    module: 'dashboard',
    permission: 'reports:read',
  },
  {
    title: 'Stock',
    subtitle: 'Stock levels, low stock and counts',
    icon: 'archive',
    href: '/(tabs)/inventory',
    module: 'inventory',
  },
  {
    title: 'Analytics',
    subtitle: 'Charts and business trends',
    icon: 'activity',
    href: '/analytics' as Href,
    module: 'reports',
    permission: 'reports:read',
  },
  {
    title: 'Customers',
    subtitle: 'Contacts and purchase history',
    icon: 'users',
    href: '/customers',
    module: 'customers',
  },
  {
    title: 'Shift & cash',
    subtitle: 'Open, close and count cash',
    icon: 'credit-card',
    href: '/registers',
    module: 'registers',
  },
  {
    title: 'Returns',
    subtitle: 'Find a sale and process a return',
    icon: 'rotate-ccw',
    href: '/returns',
    module: 'returns',
  },
  {
    title: 'Purchasing',
    subtitle: 'Suppliers, purchase orders and receiving',
    icon: 'truck',
    href: '/purchasing',
    module: 'purchasing',
    permission: 'purchasing:read',
  },
  {
    title: 'Stock transfers',
    subtitle: 'Move inventory items between branches',
    icon: 'sliders',
    href: '/stock-transfers' as Href,
    module: 'stock_transfers',
  },
  {
    title: 'Promotions',
    subtitle: 'Combo deals, BOGO offers, and discounts',
    icon: 'tag',
    href: '/promotions' as Href,
    module: 'promotions',
  },
  {
    title: 'Staff & roles',
    subtitle: 'Access and branch assignments',
    icon: 'user-check',
    href: '/users',
    permission: 'users:read',
  },
  {
    title: 'Activity log',
    subtitle: 'Security activity trail of sales, returns, shifts, and access',
    icon: 'shield',
    href: '/audit' as Href,
    permission: 'audit:read',
  },
  {
    title: 'Organization',
    subtitle: 'Business identity, plan and tenant overview',
    icon: 'briefcase',
    href: '/organization' as Href,
    permission: 'organization:read',
  },
  {
    title: 'Branches',
    subtitle: 'Locations, branch status and staff assignments',
    icon: 'map-pin',
    href: '/branches' as Href,
    permission: 'branches:read',
  },
  {
    title: 'Settings',
    subtitle: 'Business, tax and receipt options',
    icon: 'settings',
    href: '/settings',
    permission: 'settings:manage',
  },
  {
    title: 'Printer & scanner',
    subtitle: 'Scanners, printers, drawers and terminals',
    icon: 'cpu',
    href: '/hardware' as Href,
    permission: 'settings:manage',
  },
  {
    title: 'Offline sync',
    subtitle: 'Saved data, pending sales and sync errors',
    icon: 'wifi-off',
    href: '/offline-sync' as Href,
    module: 'offline',
  },
];

export default function MoreScreen() {
  const { currentUser, refreshUser, signOut } = useSession();
  const { showAlert } = useIosAlert();
  const sidebar = useAppSidebar();
  const [refreshingAccess, setRefreshingAccess] = useState(false);
  const branch = useBranchStore((state) => state.activeBranch);
  const clearBranch = useBranchStore((state) => state.clear);
  const shift = useShiftStore((state) => state.activeShift);
  const [pinModalVisible, setPinModalVisible] = useState(false);
  const [newPin, setNewPin] = useState('');
  const { width } = useWindowDimensions();

  const visibleLinks = useMemo(() => {
    return links.filter((item) => {
      const hasModule = !item.module || currentUser?.modules.includes(item.module);
      const hasPermission = !item.permission || currentUser?.permissions.includes(item.permission);
      return hasModule && hasPermission;
    });
  }, [currentUser]);

  const changePinMutation = useMutation({
    mutationFn: (pin: string) =>
      api('/users/me/pin', {
        method: 'PATCH',
        body: JSON.stringify({ pin }),
      }),
    onSuccess: () => {
      setPinModalVisible(false);
      setNewPin('');
      showAlert({
        title: 'Security PIN Updated',
        message: 'Your Security PIN has been saved successfully.',
        type: 'success',
      });
    },
    onError: (error) =>
      showAlert({
        title: 'Could Not Update PIN',
        message: error.message,
        type: 'error',
      }),
  });

  const initials =
    currentUser?.displayName
      ?.split(/\s+/)
      .slice(0, 2)
      .map((part) => part[0])
      .join('')
      .toUpperCase() || 'U';
  const columns = width >= 1024 ? 4 : width >= 640 ? 3 : 2;

  return (
    <Screen>
      <Header title="More" />
      <FlatList
        key={`more-${columns}`}
        data={visibleLinks}
        numColumns={columns}
        keyExtractor={(item) => item.title}
        columnWrapperClassName="gap-3"
        contentContainerClassName="px-4 pb-10 pt-1 gap-3"
        ListHeaderComponent={
          <View className="mb-1 flex-row items-center gap-3 rounded-2xl bg-white p-4">
            <View className="h-12 w-12 items-center justify-center rounded-full bg-brand-50">
              <Text className="text-base font-black text-brand-700">{initials}</Text>
            </View>
            <View className="min-w-0 flex-1">
              <Text numberOfLines={1} className="text-base font-black text-slate-900">
                {currentUser?.displayName}
              </Text>
              <Text numberOfLines={1} className="text-[13px] text-slate-500">
                {branch?.name}
                {shift ? ` · ${shift.registerName} open` : ' · No open shift'}
              </Text>
            </View>
            <Pressable
              accessibilityRole="button"
              onPress={() => {
                if (shift) {
                  appAlert(
                    'Close your shift first',
                    'Finish and close the active register shift before changing branches.',
                  );
                  return;
                }
                void clearBranch().then(() => router.replace('/branch-select'));
              }}
              className="min-h-11 items-center justify-center rounded-xl px-2 active:bg-slate-100"
            >
              <Text className="text-sm font-bold text-brand-700">Switch</Text>
            </Pressable>
          </View>
        }
        ListFooterComponent={
          <View className="mt-3 gap-3">
            <Button title="All pages" variant="secondary" onPress={() => sidebar?.openMenu()} />
            <Button
              title="Change security PIN"
              variant="secondary"
              onPress={() => setPinModalVisible(true)}
            />
            <Button
              title={refreshingAccess ? 'Refreshing access…' : 'Refresh access'}
              variant="secondary"
              disabled={refreshingAccess}
              onPress={() => {
                setRefreshingAccess(true);
                void refreshUser()
                  .then(() => appAlert('Access refreshed', 'Module changes are now applied.'))
                  .catch((error) => appAlert('Could not refresh access', error.message))
                  .finally(() => setRefreshingAccess(false));
              }}
            />
            <Button
              title="Sign out"
              variant="danger"
              onPress={() =>
                appAlert('Sign out?', 'You will need your password to sign in again.', [
                  { text: 'Cancel', style: 'cancel' },
                  {
                    text: 'Sign out',
                    style: 'destructive',
                    onPress: () => {
                      void clearBranch().then(signOut);
                    },
                  },
                ])
              }
            />
          </View>
        }
        renderItem={({ item }) => (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={item.title}
            accessibilityHint={item.subtitle}
            className="min-h-[104px] flex-1 justify-between rounded-2xl bg-white p-3.5 active:bg-slate-100"
            onPress={() => navigateOnce(item.href)}
          >
            <View className="h-10 w-10 items-center justify-center rounded-xl bg-brand-50">
              <Feather name={item.icon as any} size={19} color="#123B2A" />
            </View>
            <Text numberOfLines={2} className="mt-3 text-[15px] font-bold text-slate-900">
              {item.title}
            </Text>
          </Pressable>
        )}
      />
      <Modal
        visible={pinModalVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setPinModalVisible(false)}
      >
        <View className="flex-1 bg-black/60 items-center justify-center p-4">
          <View className="w-full max-w-sm rounded-3xl bg-white p-6 shadow-2xl">
            <Text className="text-center text-lg font-bold text-slate-900">
              Change Security PIN
            </Text>
            <Text className="mt-1 text-center text-xs text-slate-500">
              Set a 4 to 8 digit Security PIN used to authorize manager overrides and refunds.
            </Text>

            <View className="mt-4">
              <TextInput
                value={newPin}
                onChangeText={setNewPin}
                secureTextEntry
                keyboardType="number-pad"
                maxLength={8}
                placeholder="New PIN (e.g. 1234)"
                placeholderTextColor="#65756B"
                autoFocus
                className="min-h-12 rounded-xl border border-slate-300 text-center text-xl font-bold tracking-normal bg-slate-50 text-slate-900"
              />
            </View>

            <View className="mt-5 flex-row gap-3">
              <View className="flex-1">
                <Button
                  title="Cancel"
                  variant="secondary"
                  onPress={() => {
                    setPinModalVisible(false);
                    setNewPin('');
                  }}
                />
              </View>
              <View className="flex-1">
                <Button
                  title={changePinMutation.isPending ? 'Saving…' : 'Save PIN'}
                  disabled={newPin.length < 4 || changePinMutation.isPending}
                  onPress={() => changePinMutation.mutate(newPin)}
                />
              </View>
            </View>
          </View>
        </View>
      </Modal>
    </Screen>
  );
}

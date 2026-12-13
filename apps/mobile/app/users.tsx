import { navigateOnce } from '@/lib/navigation';
import { Pressable, Text, View } from 'react-native';
import { KeyboardSafeScrollView as ScrollView } from '@/components/keyboard-safe';
import Feather from '@expo/vector-icons/Feather';
import { type Href } from 'expo-router';
import { useQuery } from '@tanstack/react-query';
import type { RoleCode } from '@ximo/shared';
import { api } from '@/lib/api';
import { AppSidebarProvider } from '@/components/app-sidebar';
import { EmptyState, ErrorState, Header, LoadingState, Screen } from '@/components/ui';
import { roleDescription, roleLabel, type AccessMatrix } from '@/lib/access-control';
import { useSession } from '@/providers/session';

interface User {
  id: string;
  displayName: string;
  email: string;
  role: RoleCode;
  isActive: boolean;
  branches: Array<{ id: string; name: string; code?: string }>;
}

function initials(name: string): string {
  return name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0] ?? '')
    .join('')
    .toUpperCase();
}

function UsersContent() {
  const { currentUser } = useSession();
  const usersQuery = useQuery({ queryKey: ['users'], queryFn: () => api<User[]>('/users') });
  const accessQuery = useQuery({
    queryKey: ['access-matrix'],
    queryFn: () => api<AccessMatrix>('/users/roles'),
  });
  const canManage = currentUser?.permissions.includes('users:manage') ?? false;
  const users = usersQuery.data ?? [];

  return (
    <Screen>
      <Header
        title="Staff"
        showBack
        backLabel="More"
        fallbackHref="/(tabs)/more"
        action={
          canManage ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Add staff"
              onPress={() => navigateOnce('/employee-form' as Href)}
              className="min-h-11 items-center justify-center rounded-xl bg-brand-700 px-4 active:bg-brand-800"
            >
              <Text className="text-[15px] font-bold text-white">+ Add</Text>
            </Pressable>
          ) : null
        }
      />

      <ScrollView contentContainerClassName="px-4 pb-12 pt-2">
        <View className="w-full max-w-3xl gap-3 self-center">
          {usersQuery.isLoading ? (
            <View className="min-h-64 rounded-2xl border border-slate-200 bg-white">
              <LoadingState label="Loading staff…" />
            </View>
          ) : usersQuery.isError ? (
            <View className="min-h-64 rounded-2xl border border-slate-200 bg-white">
              <ErrorState
                message={usersQuery.error.message}
                retry={() => void usersQuery.refetch()}
              />
            </View>
          ) : users.length ? (
            <View className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
              {users.map((user, index) => {
                const where = user.branches.length
                  ? user.branches.map((branch) => branch.name).join(', ')
                  : 'All branches';
                return (
                  <Pressable
                    key={user.id}
                    accessibilityRole="button"
                    onPress={() =>
                      navigateOnce({ pathname: '/user/[id]', params: { id: user.id } })
                    }
                    className={`min-h-16 flex-row items-center gap-3 px-3.5 py-3 active:bg-slate-50 ${
                      index ? 'border-t border-slate-100' : ''
                    }`}
                  >
                    <View
                      className={`h-10 w-10 items-center justify-center rounded-full ${
                        user.isActive ? 'bg-brand-50' : 'bg-slate-100'
                      }`}
                    >
                      <Text
                        className={`text-sm font-extrabold ${
                          user.isActive ? 'text-brand-700' : 'text-slate-500'
                        }`}
                      >
                        {initials(user.displayName)}
                      </Text>
                    </View>
                    <View className="min-w-0 flex-1">
                      <Text numberOfLines={1} className="text-[15px] font-bold text-slate-900">
                        {user.displayName}
                        {user.id === currentUser?.id ? ' (you)' : ''}
                      </Text>
                      <Text numberOfLines={1} className="mt-0.5 text-xs text-slate-500">
                        {where}
                      </Text>
                    </View>
                    <View
                      className={`rounded-full px-2.5 py-1 ${
                        !user.isActive
                          ? 'bg-red-50'
                          : ['owner', 'administrator'].includes(user.role)
                            ? 'bg-brand-50'
                            : 'bg-slate-100'
                      }`}
                    >
                      <Text
                        className={`text-xs font-bold ${
                          !user.isActive
                            ? 'text-red-700'
                            : ['owner', 'administrator'].includes(user.role)
                              ? 'text-brand-700'
                              : 'text-slate-700'
                        }`}
                      >
                        {user.isActive ? roleLabel(user.role) : 'Inactive'}
                      </Text>
                    </View>
                  </Pressable>
                );
              })}
            </View>
          ) : (
            <EmptyState
              title="No staff yet"
              message={canManage ? 'Add the first person to get started.' : 'No staff were found.'}
            />
          )}

          <Text className="mt-2 text-[13px] font-bold uppercase text-slate-500">
            What each role can do
          </Text>
          {accessQuery.isLoading ? (
            <View className="min-h-40 rounded-2xl border border-slate-200 bg-white">
              <LoadingState label="Loading roles…" />
            </View>
          ) : accessQuery.isError ? (
            <View className="min-h-40 rounded-2xl border border-slate-200 bg-white">
              <ErrorState
                message={accessQuery.error.message}
                retry={() => void accessQuery.refetch()}
              />
            </View>
          ) : (
            <View className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
              {accessQuery.data?.roles.map((role, index) => (
                <Pressable
                  key={role.id}
                  accessibilityRole="button"
                  onPress={() => navigateOnce({ pathname: '/role/[id]', params: { id: role.id } })}
                  className={`min-h-16 flex-row items-center gap-3 px-3.5 py-3 active:bg-slate-50 ${
                    index ? 'border-t border-slate-100' : ''
                  }`}
                >
                  <View className="min-w-0 flex-1">
                    <Text className="text-[15px] font-bold text-slate-900">{role.name}</Text>
                    <Text className="mt-0.5 text-xs leading-4 text-slate-500">
                      {roleDescription(role.code)}
                    </Text>
                  </View>
                  <Feather name="chevron-right" size={18} color="#56625A" />
                </Pressable>
              ))}
            </View>
          )}
        </View>
      </ScrollView>
    </Screen>
  );
}

export default function UsersScreen() {
  return (
    <AppSidebarProvider>
      <UsersContent />
    </AppSidebarProvider>
  );
}

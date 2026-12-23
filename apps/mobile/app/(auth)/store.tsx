import { useState } from 'react';
import { KeyboardAvoidingView, Platform, View } from 'react-native';
import { router } from 'expo-router';
import { BrandLogo } from '@/components/brand';
import { KeyboardSafeScrollView as ScrollView } from '@/components/keyboard-safe';
import { Text } from '@/components/text';
import { Button, Field, Screen } from '@/components/ui';
import { hasDefaultServer, storeConnection, StoreCodeError } from '@/lib/store-connection';
import { connectToStore } from '@/lib/switch-store';

export default function StoreCodeScreen() {
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [connecting, setConnecting] = useState(false);
  const canGoToLogin = Boolean(storeConnection) || hasDefaultServer;

  async function connect() {
    if (connecting) return;
    setError('');
    setConnecting(true);
    try {
      // A new store restarts the app, so only the store already in use continues here.
      if (!(await connectToStore(code))) router.replace('/(auth)/login');
    } catch (problem) {
      setError(
        problem instanceof StoreCodeError
          ? problem.message
          : 'Could not save the store on this device. Try again.',
      );
      setConnecting(false);
    }
  }

  return (
    <Screen>
      <KeyboardAvoidingView
        className="flex-1"
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <ScrollView
          contentContainerStyle={{ flexGrow: 1, justifyContent: 'center', padding: 24 }}
          keyboardShouldPersistTaps="handled"
        >
          <View className="w-full max-w-md self-center">
            <View className="mb-8 flex-row items-center justify-center gap-3">
              <View className="h-12 w-12 items-center justify-center rounded-2xl bg-brand-700">
                <BrandLogo size={36} />
              </View>
              <Text className="text-2xl font-bold tracking-tight text-brand-900">Ximo POS</Text>
            </View>
            <View className="rounded-3xl bg-white p-6 sm:p-8">
              <Text
                accessibilityRole="header"
                className="text-2xl font-bold tracking-tight text-brand-900"
              >
                Enter your store code
              </Text>
              <Text className="mb-7 mt-2 text-sm leading-5 text-slate-500">
                Ximo gave you this code. You only need it once on each device.
              </Text>
              <Field
                label="Store code"
                accessibilityLabel="Store code"
                placeholder="bean-bar"
                className="min-h-12"
                autoCapitalize="none"
                autoCorrect={false}
                returnKeyType="go"
                value={code}
                onChangeText={setCode}
                onSubmitEditing={() => void connect()}
              />
              {error ? (
                <View className="mb-4 rounded-xl bg-red-50 p-3">
                  <Text accessibilityRole="alert" className="text-sm leading-5 text-red-700">
                    {error}
                  </Text>
                </View>
              ) : null}
              <View className="mt-3 gap-3">
                <Button
                  title={connecting ? 'Connecting…' : 'Continue'}
                  disabled={connecting || !code.trim()}
                  onPress={() => void connect()}
                />
                {canGoToLogin ? (
                  <Button
                    title={storeConnection ? 'Back to sign in' : 'I have no store code'}
                    variant="secondary"
                    disabled={connecting}
                    onPress={() => router.replace('/(auth)/login')}
                  />
                ) : null}
              </View>
            </View>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </Screen>
  );
}

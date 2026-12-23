import { useState } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, View } from 'react-native';
import { Text } from '@/components/text';
import { KeyboardSafeScrollView as ScrollView } from '@/components/keyboard-safe';
import { Redirect, router } from 'expo-router';
import { Controller, useForm } from 'react-hook-form';
import Feather from '@/components/icon';
import { zodResolver } from '@hookform/resolvers/zod';
import { loginSchema, type LoginInput } from '@ximo/shared';
import { api, ApiError } from '@/lib/api';
import { hasDefaultServer, storeCodesEnabled, storeConnection } from '@/lib/store-connection';
import { supabase } from '@/lib/supabase';
import { useSession } from '@/providers/session';
import { BrandLogo } from '@/components/brand';
import { Button, Field, Screen } from '@/components/ui';

async function withTimeout<T>(request: Promise<T>, timeoutMs = 12_000): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      request,
      new Promise<T>((_, reject) => {
        timer = setTimeout(() => reject(new Error('SIGN_IN_TIMEOUT')), timeoutMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export default function LoginScreen() {
  const { refreshUser } = useSession();
  const [serverError, setServerError] = useState('');
  const [recoveryMessage, setRecoveryMessage] = useState('');
  const [passwordVisible, setPasswordVisible] = useState(false);
  const {
    control,
    handleSubmit,
    getValues,
    trigger,
    formState: { errors, isSubmitting },
  } = useForm<LoginInput>({
    resolver: zodResolver(loginSchema),
    defaultValues: { email: '', password: '' },
  });

  async function submit(input: LoginInput) {
    setServerError('');
    setRecoveryMessage('');
    try {
      const { data, error } = await withTimeout(
        supabase.auth.signInWithPassword({
          ...input,
          email: input.email.trim(),
        }),
      );
      if (error || !data.session) {
        setServerError('Email or password is incorrect.');
        return;
      }
      const user = await withTimeout(refreshUser(data.session.access_token));
      void api('/auth/signed-in', { method: 'POST' }).catch(() => undefined);
      router.replace(user.mustChangePassword ? '/change-password' : '/branch-select');
    } catch (error) {
      void supabase.auth.signOut().catch(() => undefined);
      setServerError(
        error instanceof Error && error.message === 'SIGN_IN_TIMEOUT'
          ? 'Sign-in is taking too long. Check your connection and try again.'
          : error instanceof ApiError
            ? error.message
            : 'Could not reach the POS server. Check your connection and try again.',
      );
    }
  }

  async function requestPasswordReset() {
    setServerError('');
    setRecoveryMessage('');
    const validEmail = await trigger('email');
    if (!validEmail) return;

    try {
      await api<{ accepted: true }>('/auth/password-reset', {
        method: 'POST',
        body: JSON.stringify({ email: getValues('email').trim() }),
      });
      setRecoveryMessage(
        'If this email has an account, check your inbox for password-reset instructions.',
      );
    } catch {
      setServerError('Could not request a password reset. Check your connection and try again.');
    }
  }

  if (storeCodesEnabled && !storeConnection && !hasDefaultServer) {
    return <Redirect href="/(auth)/store" />;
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
                Welcome back
              </Text>
              <Text className="mb-7 mt-2 text-sm leading-5 text-slate-500">
                Sign in to your workspace to get started.
              </Text>
              <Controller
                control={control}
                name="email"
                render={({ field: { onChange, onBlur, value } }) => (
                  <Field
                    label="Email"
                    accessibilityLabel="Email"
                    placeholder="you@example.com"
                    className="min-h-12"
                    autoCapitalize="none"
                    autoComplete="email"
                    autoCorrect={false}
                    keyboardType="email-address"
                    returnKeyType="next"
                    onSubmitEditing={handleSubmit(submit)}
                    value={value}
                    onChangeText={onChange}
                    onBlur={onBlur}
                    error={errors.email?.message}
                  />
                )}
              />
              <Controller
                control={control}
                name="password"
                render={({ field: { onChange, onBlur, value } }) => (
                  <Field
                    label="Password"
                    accessibilityLabel="Password"
                    placeholder="Enter your password"
                    className="min-h-12"
                    autoComplete="current-password"
                    secureTextEntry={!passwordVisible}
                    returnKeyType="go"
                    onSubmitEditing={handleSubmit(submit)}
                    value={value}
                    onChangeText={onChange}
                    onBlur={onBlur}
                    error={errors.password?.message}
                    rightAccessory={
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={passwordVisible ? 'Hide password' : 'Show password'}
                        accessibilityState={{ selected: passwordVisible }}
                        hitSlop={8}
                        onPress={() => setPasswordVisible((visible) => !visible)}
                        className="h-9 w-9 items-center justify-center rounded-lg active:bg-slate-100"
                      >
                        <Feather
                          name={passwordVisible ? 'eye-off' : 'eye'}
                          size={18}
                          color="#53655B"
                        />
                      </Pressable>
                    }
                  />
                )}
              />
              {serverError ? (
                <View className="mb-4 rounded-xl bg-red-50 p-3">
                  <Text accessibilityRole="alert" className="text-sm leading-5 text-red-700">
                    {serverError}
                  </Text>
                </View>
              ) : null}
              {recoveryMessage ? (
                <View className="mb-4 rounded-xl bg-brand-50 p-3">
                  <Text
                    accessibilityLiveRegion="polite"
                    className="text-sm leading-5 text-brand-800"
                  >
                    {recoveryMessage}
                  </Text>
                </View>
              ) : null}
              <View className="mt-3">
                <Button
                  title={isSubmitting ? 'Signing In…' : 'Sign In'}
                  disabled={isSubmitting}
                  onPress={handleSubmit(submit)}
                />
                <View className="mt-3">
                  <Button
                    title="Forgot password?"
                    variant="secondary"
                    disabled={isSubmitting}
                    onPress={requestPasswordReset}
                  />
                </View>
              </View>
            </View>
            {storeCodesEnabled ? (
              <View className="mt-5 flex-row flex-wrap items-center justify-center gap-x-3">
                {storeConnection ? (
                  <Text className="text-sm text-slate-500">Store: {storeConnection.code}</Text>
                ) : null}
                <Pressable
                  accessibilityRole="button"
                  className="min-h-11 justify-center"
                  onPress={() => router.push('/(auth)/store')}
                >
                  <Text className="text-sm font-semibold text-brand-700">
                    {storeConnection ? 'Change store' : 'Enter store code'}
                  </Text>
                </Pressable>
              </View>
            ) : null}
            <Text className="mt-6 text-center text-xs leading-5 text-slate-400">
              Fast, clear checkout for every branch.
            </Text>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </Screen>
  );
}

import { useState, type PropsWithChildren, type ReactNode } from 'react';
import { type Href } from 'expo-router';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  View,
  useWindowDimensions,
  type PressableProps,
  type TextInputProps,
} from 'react-native';
import { Text, TextInput } from '@/components/text';
import { SafeAreaView } from 'react-native-safe-area-context';
import Feather from '@/components/icon';
import { goBackOnce, navigateOnce } from '@/lib/navigation';

export function Screen({ children }: PropsWithChildren) {
  return (
    <SafeAreaView className="flex-1 bg-slate-50">
      <KeyboardAvoidingView
        className="flex-1"
        // Android uses the activity-level `adjustResize` setting. iOS needs
        // an explicit padding adjustment in addition to the shared scroll view.
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        {children}
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

export function Header({
  title,
  subtitle,
  action,
  showBack = false,
  backLabel = 'Back',
  fallbackHref = '/(tabs)',
  onBack,
}: {
  title: string;
  subtitle?: string;
  action?: ReactNode;
  showBack?: boolean;
  backLabel?: string;
  fallbackHref?: Href;
  /** Replaces navigation when the back button closes a step inside the screen. */
  onBack?(): void;
}) {
  const { width } = useWindowDimensions();
  const phone = width < 640;
  const goBack = () => (onBack ? onBack() : goBackOnce(fallbackHref));
  return (
    <View
      className={`flex-row flex-wrap items-center gap-y-2 bg-slate-50 ${
        phone ? 'px-4 pb-2 pt-3' : 'px-5 pb-3 pt-4'
      }`}
    >
      {showBack ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Go back to ${backLabel}`}
          hitSlop={8}
          onPress={goBack}
          className="-ml-2 mr-1 min-h-11 min-w-11 flex-row items-center justify-center rounded-xl px-2 active:bg-slate-200"
        >
          <Feather name="chevron-left" size={24} color="#10261C" />
          {!phone ? (
            <Text className="text-sm font-semibold text-slate-900">{backLabel}</Text>
          ) : null}
        </Pressable>
      ) : null}
      <View className="min-w-[110px] flex-1">
        <Text
          numberOfLines={1}
          className={`${phone ? 'text-[24px]' : 'text-[28px]'} font-bold tracking-tight text-slate-900`}
        >
          {title}
        </Text>
        {subtitle ? (
          <Text numberOfLines={1} className="mt-0.5 text-[13px] text-slate-500">
            {subtitle}
          </Text>
        ) : null}
      </View>
      {action ? <View className={phone ? 'ml-2' : 'ml-3'}>{action}</View> : null}
    </View>
  );
}

export function Button({
  title,
  variant = 'primary',
  disabled,
  ...props
}: PressableProps & { title: string; variant?: 'primary' | 'secondary' | 'danger' }) {
  const bgStyle =
    variant === 'primary'
      ? 'bg-brand-700 hover:bg-brand-800 active:bg-brand-800'
      : variant === 'danger'
        ? 'bg-white border border-red-200 hover:bg-red-50 active:bg-red-50'
        : 'bg-white border border-slate-300 hover:bg-slate-100 active:bg-slate-100';
  const textStyle =
    variant === 'secondary'
      ? 'text-slate-900 font-bold'
      : variant === 'danger'
        ? 'text-red-700 font-bold'
        : 'text-white font-bold';

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: Boolean(disabled) }}
      disabled={disabled}
      className={`min-h-12 items-center justify-center rounded-2xl px-5 ${bgStyle} ${
        disabled ? 'opacity-40' : ''
      }`}
      {...props}
    >
      <Text className={`text-base ${textStyle}`}>{title}</Text>
    </Pressable>
  );
}

export function Field({
  label,
  error,
  className,
  textAlignVertical,
  rightAccessory,
  ...props
}: TextInputProps & { label: string; error?: string; rightAccessory?: ReactNode }) {
  const isParagraph = Boolean(props.multiline);

  return (
    <View className="mb-3">
      {label ? <Text className="mb-1.5 text-sm font-semibold text-slate-900">{label}</Text> : null}
      <View className="relative">
        <TextInput
          className={`min-h-12 rounded-2xl border border-slate-300 bg-white px-3.5 text-base text-slate-900 focus:border-brand-700 focus:bg-white ${
            isParagraph ? 'pt-4 pb-3' : ''
          } ${rightAccessory ? 'pr-12' : ''} ${className ?? ''}`}
          placeholderTextColor="#65756B"
          selectionColor="#123B2A"
          textAlignVertical={textAlignVertical ?? (isParagraph ? 'top' : undefined)}
          {...props}
        />
        {rightAccessory ? (
          <View className="absolute bottom-0 right-0 top-0 items-center justify-center pr-3">
            {rightAccessory}
          </View>
        ) : null}
      </View>
      {error ? <Text className="mt-1 text-xs font-medium text-red-600">{error}</Text> : null}
    </View>
  );
}

/** On/off switch in the app's green on every platform. */
/** One switch for the whole app, so it looks the same on web, Android and iOS. */
export function Toggle({
  value = false,
  disabled = false,
  onValueChange,
  accessibilityLabel,
}: {
  value?: boolean;
  disabled?: boolean;
  onValueChange?(value: boolean): void;
  accessibilityLabel?: string;
}) {
  return (
    <Pressable
      accessibilityRole="switch"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ checked: value, disabled }}
      aria-checked={value}
      disabled={disabled}
      hitSlop={8}
      onPress={() => onValueChange?.(!value)}
      className={`h-7 w-12 shrink-0 justify-center rounded-full px-1 ${
        value ? 'items-end bg-brand-700' : 'items-start bg-slate-300'
      } ${disabled ? 'opacity-50' : ''}`}
    >
      <View className="h-5 w-5 rounded-full bg-white" />
    </Pressable>
  );
}

export function LoadingState({ label = 'Loading…' }: { label?: string }) {
  return (
    <View className="flex-1 items-center justify-center gap-3 p-8">
      <ActivityIndicator color="#123B2A" size="small" />
      <Text className="text-xs font-medium text-slate-500">{label}</Text>
    </View>
  );
}

export function EmptyState({ title, message }: { title: string; message: string }) {
  return (
    <View className="flex-1 items-center justify-center rounded-2xl bg-white p-6">
      <View className="mb-3 h-12 w-12 items-center justify-center rounded-2xl bg-slate-100">
        <Feather name="inbox" size={22} color="#53655B" />
      </View>
      <Text className="text-base font-bold text-slate-900">{title}</Text>
      <Text className="mt-1 max-w-xs text-center text-xs text-slate-500 leading-relaxed">
        {message}
      </Text>
    </View>
  );
}

export function ErrorState({ message, retry }: { message: string; retry(): void }) {
  return (
    <View className="flex-1 items-center justify-center p-8">
      <View className="mb-3 h-12 w-12 items-center justify-center rounded-2xl bg-red-50">
        <Feather name="alert-circle" size={24} color="#DC2626" />
      </View>
      <Text className="mb-4 text-center text-sm font-medium text-red-700 max-w-xs">{message}</Text>
      <Button title="Try again" variant="secondary" onPress={retry} />
    </View>
  );
}

export function OfflineState({
  title = 'POS server unavailable',
  message = 'Reconnect and try again.',
  retry,
}: {
  title?: string;
  message?: string;
  retry?(): void;
}) {
  return (
    <View className="flex-1 items-center justify-center p-6">
      <View className="w-full max-w-sm items-center rounded-2xl bg-white p-6">
        <View className="mb-3 h-12 w-12 items-center justify-center rounded-2xl bg-slate-100">
          <Feather name="wifi-off" size={22} color="#53655B" />
        </View>
        <Text className="text-center text-base font-semibold text-slate-900">{title}</Text>
        <Text className="mt-1 max-w-xs text-center text-sm leading-5 text-slate-500">
          {message}
        </Text>
        {retry ? (
          <View className="mt-5 w-full">
            <Button title="Try again" variant="secondary" onPress={retry} />
          </View>
        ) : null}
      </View>
    </View>
  );
}

/** Keep children mounted so disclosure never resets forms or triggers new requests. */
export function ExpandableSection({
  title,
  summary,
  children,
  defaultExpanded = false,
}: PropsWithChildren<{
  title: string;
  summary?: string;
  defaultExpanded?: boolean;
}>) {
  const [expanded, setExpanded] = useState(defaultExpanded);
  const { width } = useWindowDimensions();
  const phone = width < 640;
  return (
    <View className={`${phone ? 'mb-2' : 'mb-3'} overflow-hidden rounded-2xl bg-white`}>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded }}
        onPress={() => setExpanded((value) => !value)}
        className={`min-h-11 flex-row items-center gap-3 hover:bg-slate-50 active:bg-slate-100 ${
          phone ? 'px-3 py-2.5' : 'px-4 py-3'
        }`}
      >
        <View className="flex-1">
          <Text className="text-sm font-semibold text-slate-900">{title}</Text>
          {summary ? <Text className="mt-1 text-xs text-slate-600">{summary}</Text> : null}
        </View>
        <Feather name={expanded ? 'chevron-up' : 'chevron-down'} size={18} color="#53655B" />
      </Pressable>
      <View
        style={{ display: expanded ? 'flex' : 'none' }}
        className={`border-t border-slate-100 ${phone ? 'p-3' : 'p-4'}`}
      >
        {children}
      </View>
    </View>
  );
}

export function ShiftTabs({ active }: { active: 'current' | 'history' }) {
  return (
    <View className="flex-row gap-2 px-4 py-2">
      {(
        [
          { key: 'current', label: 'Current shift', href: '/registers' },
          { key: 'history', label: 'Shift history', href: '/shift-reports' },
        ] as const
      ).map((tab) => (
        <Pressable
          key={tab.key}
          accessibilityRole="tab"
          accessibilityState={{ selected: active === tab.key }}
          onPress={() => {
            if (active !== tab.key) navigateOnce(tab.href);
          }}
          className={`min-h-11 flex-1 items-center justify-center rounded-xl px-3 ${active === tab.key ? 'bg-brand-700' : 'bg-slate-100 hover:bg-slate-200'}`}
        >
          <Text
            className={`text-sm font-semibold ${active === tab.key ? 'text-white' : 'text-slate-900'}`}
          >
            {tab.label}
          </Text>
        </Pressable>
      ))}
    </View>
  );
}

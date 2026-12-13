import { Platform, Pressable, Text, View, useWindowDimensions } from 'react-native';
import { type Href, usePathname } from 'expo-router';
import Feather from '@expo/vector-icons/Feather';
import { useEffect, type ComponentProps } from 'react';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { isPathActive, useVisibleNavigation } from './app-sidebar';
import { navigateOnce } from '@/lib/navigation';

const destinations: Array<{
  href: Href;
  label: string;
  shortLabel: string;
  icon: ComponentProps<typeof Feather>['name'];
}> = [
  { href: '/(tabs)/pos', label: 'New sale', shortLabel: 'Sale', icon: 'shopping-cart' },
  { href: '/(tabs)/sales', label: 'Sales & orders', shortLabel: 'Orders', icon: 'shopping-bag' },
  { href: '/products', label: 'Products', shortLabel: 'Items', icon: 'box' },
  { href: '/(tabs)/inventory', label: 'Stock', shortLabel: 'Stock', icon: 'archive' },
  { href: '/registers', label: 'Register / shift', shortLabel: 'Shift', icon: 'credit-card' },
  { href: '/customers', label: 'Customers', shortLabel: 'People', icon: 'users' },
  { href: '/purchasing', label: 'Purchasing', shortLabel: 'Purchasing', icon: 'truck' },
  { href: '/reports', label: 'Reports', shortLabel: 'Reports', icon: 'bar-chart-2' },
  { href: '/stock-adjustment', label: 'Stock adjustment', shortLabel: 'Adjust', icon: 'sliders' },
  { href: '/stock-transfers', label: 'Stock transfers', shortLabel: 'Transfer', icon: 'shuffle' },
  { href: '/retail/repacking', label: 'Repacking', shortLabel: 'Repack', icon: 'repeat' },
  { href: '/catalogue', label: 'Categories', shortLabel: 'Categories', icon: 'folder' },
  { href: '/product-variants', label: 'Variants', shortLabel: 'Variants', icon: 'layers' },
];

export function QuickAccess({
  routes,
  title = 'Quick actions',
  minimum = 2,
}: {
  routes?: string[];
  title?: string;
  minimum?: number;
}) {
  const sections = useVisibleNavigation();
  const { width } = useWindowDimensions();
  const allowed = new Set(
    sections.flatMap((section) =>
      section.groups.flatMap((group) =>
        group.children ? group.children.map((child) => String(child.href)) : [String(group.href)],
      ),
    ),
  );
  const ordered = routes
    ? routes.flatMap((href) => destinations.filter((item) => item.href === href))
    : destinations;
  const items = ordered.filter((item) => allowed.has(String(item.href))).slice(0, 6);
  if (items.length < minimum) return null;
  return (
    <View className="mb-4 gap-2">
      {title ? <Text className="text-sm font-semibold text-slate-700">{title}</Text> : null}
      <View className="flex-row flex-wrap gap-2">
        {items.map((item) => (
          <Pressable
            key={String(item.href)}
            accessibilityRole="button"
            accessibilityLabel={item.label}
            onPress={() => navigateOnce(item.href)}
            style={{ flexBasis: width < 600 ? '48%' : 164, flexGrow: 0 }}
            className="min-h-11 flex-row items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2.5 hover:border-slate-300 hover:bg-slate-50 active:bg-brand-50"
          >
            <View className="h-7 w-7 items-center justify-center rounded-lg bg-slate-100">
              <Feather name={item.icon} size={15} color="#56625A" />
            </View>
            <Text className="flex-1 text-sm font-medium text-slate-800">{item.label}</Text>
          </Pressable>
        ))}
      </View>
    </View>
  );
}

const bottomTabs: Array<{
  href: Href;
  label: string;
  icon: ComponentProps<typeof Feather>['name'];
  /** Sidebar route that grants access, when it differs from the tab's own route. */
  gate?: string;
}> = [
  { href: '/(tabs)/pos', label: 'Sell', icon: 'shopping-cart' },
  { href: '/(tabs)/sales', label: 'Orders', icon: 'file-text' },
  { href: '/products', label: 'Items', icon: 'box' },
  { href: '/reports', label: 'Reports', icon: 'bar-chart-2', gate: '/reports/overview' },
];
const moreTab = { href: '/(tabs)/more' as Href, label: 'More', icon: 'more-horizontal' as const };

/**
 * Persistent, permission-aware bottom navigation: Sell, Orders, Items, Reports, More.
 * Shown on phones and portrait tablets only; wide screens already have the sidebar,
 * so they keep the Ctrl+number shortcuts without a second navigation bar.
 */
export function QuickActionBar() {
  const sections = useVisibleNavigation();
  const pathname = usePathname();
  const { width } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const allowed = new Set(
    sections.flatMap((section) =>
      section.groups.flatMap((group) =>
        group.children ? group.children.map((child) => String(child.href)) : [String(group.href)],
      ),
    ),
  );
  const items = [...bottomTabs.filter((item) => allowed.has(item.gate ?? String(item.href))), moreTab];
  const showBar = width < 768;

  useEffect(() => {
    // React Native also defines `window`, but it has no browser event API.
    if (Platform.OS !== 'web' || typeof window === 'undefined' || !window.addEventListener) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (!event.ctrlKey || event.altKey || event.metaKey || event.defaultPrevented) return;
      const shortcutIndex = Number(event.key) - 1;
      const destination = items[shortcutIndex];
      if (
        !Number.isInteger(shortcutIndex) ||
        shortcutIndex < 0 ||
        shortcutIndex >= items.length ||
        !destination
      ) {
        return;
      }
      // Ctrl+number normally changes browser tabs; the POS actions take priority while in the app.
      event.preventDefault();
      if (String(destination.href) === '/(tabs)/pos') {
        const focused = document.activeElement;
        if (focused instanceof HTMLElement) focused.blur();
      }
      navigateOnce(destination.href);
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [items, pathname]);

  if (!showBar || items.length < 2) return null;
  // Today's overview is the owner's report summary, so it belongs to the Reports tab.
  const activeIndex = items.findIndex((item) =>
    pathname === '/' ? item.label === 'Reports' : isPathActive(pathname, item.href),
  );
  return (
    <View
      className="flex-row border-t border-slate-200 bg-white px-2 pt-1.5"
      style={{ paddingBottom: Math.max(6, insets.bottom) }}
    >
      {items.map((item, index) => {
        // Pages without their own tab (customers, stock, settings…) live under More.
        const active = activeIndex === -1 ? item === moreTab : index === activeIndex;
        return (
          <Pressable
            key={String(item.href)}
            accessibilityRole="tab"
            accessibilityState={{ selected: active }}
            accessibilityLabel={item.label}
            accessibilityHint={`Keyboard shortcut: Ctrl ${index + 1}`}
            onPress={() => {
              if (!active || item === moreTab) navigateOnce(item.href);
            }}
            className="min-h-14 items-center justify-center gap-1"
            style={{ flexBasis: 0, flexGrow: 1, minWidth: 0 }}
          >
            <Feather name={item.icon} size={22} color={active ? '#1E5B3F' : '#56625A'} />
            <Text
              numberOfLines={1}
              className={`text-[11px] ${active ? 'font-bold text-brand-700' : 'font-semibold text-slate-500'}`}
            >
              {item.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

import { Pressable, Text, View } from 'react-native';
import { shortPrice, stockBadge, type StockTone } from '@/lib/sell-display';

const TONES: Record<StockTone, { text: string; dot: string }> = {
  good: { text: 'text-[#2E7D4F]', dot: 'bg-[#2E7D4F]' },
  low: { text: 'text-[#B45309]', dot: 'bg-[#B45309]' },
  out: { text: 'text-[#B42318]', dot: 'bg-[#B42318]' },
};

/** Big tap target on the Sell screen: name, price, stock, and how many are in the sale. */
export function ProductTile({
  name,
  price,
  note,
  available,
  quantity,
  disabled,
  large,
  accessibilityLabel,
  onPress,
}: {
  name: string;
  price: string;
  /** Shown where stock would be, such as "Bundle". */
  note?: string;
  available?: number | null;
  quantity: number;
  disabled: boolean;
  large: boolean;
  accessibilityLabel: string;
  onPress(): void;
}) {
  const stock = note ? null : stockBadge(available, large);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      className={`flex-1 justify-between border-[1.5px] bg-white active:bg-brand-50 ${
        large ? 'min-h-[112px] rounded-2xl p-3.5' : 'min-h-[96px] rounded-[14px] p-3'
      } ${quantity ? 'border-brand-700' : 'border-slate-200'}`}
    >
      <Text
        numberOfLines={2}
        className={`pr-6 font-semibold text-slate-900 ${
          large ? 'text-[15px] leading-5' : 'text-sm leading-[18px]'
        }`}
      >
        {name}
      </Text>
      <View className="mt-2 flex-row items-end justify-between gap-1">
        <Text
          numberOfLines={1}
          className={`font-extrabold text-slate-900 ${large ? 'text-lg' : 'text-[17px]'}`}
        >
          {shortPrice(price)}
        </Text>
        {stock ? (
          <View className="mb-0.5 flex-row items-center gap-1.5">
            <View className={`h-1.5 w-1.5 rounded-full ${TONES[stock.tone].dot}`} />
            <Text
              numberOfLines={1}
              className={`${large ? 'text-xs' : 'text-[11px]'} font-semibold ${TONES[stock.tone].text}`}
            >
              {stock.label}
            </Text>
          </View>
        ) : note ? (
          <Text className="mb-0.5 text-[11px] font-semibold text-brand-700">{note}</Text>
        ) : null}
      </View>
      {quantity ? (
        <View className="absolute right-2 top-2 h-[26px] min-w-[26px] items-center justify-center rounded-full bg-brand-700 px-1.5">
          <Text className="text-[13px] font-extrabold text-white">{quantity}</Text>
        </View>
      ) : null}
    </Pressable>
  );
}

import { useEffect, useState } from 'react';
import { TextInput } from '@/components/text';
import type { CartProduct } from '@/store/cart';
import { isDiscreteUnit, normalizeQuantity } from '@/store/cart';

interface QuantityInputProps {
  product: CartProduct;
  quantity: number;
  onChange(quantity: number): void;
  compact?: boolean;
  /** Looks like text between the minus and plus buttons, but can still be typed in. */
  plain?: boolean;
  /** Light text for the dark sale panel. */
  onDark?: boolean;
}

export function QuantityInput({
  product,
  quantity,
  onChange,
  compact = false,
  plain = false,
  onDark = false,
}: QuantityInputProps) {
  const [draft, setDraft] = useState(String(quantity));

  useEffect(() => setDraft(String(quantity)), [quantity]);

  const commit = () => {
    const parsed = Number(draft.replace(',', '.'));
    if (!Number.isFinite(parsed) || parsed <= 0) {
      setDraft(String(quantity));
      return;
    }
    const maximum =
      product.trackInventory !== false && typeof product.availableQuantity === 'number'
        ? product.availableQuantity
        : parsed;
    const bounded = Math.min(parsed, maximum);
    const next = isDiscreteUnit(product.unit, product.unitKind)
      ? Math.floor(bounded)
      : normalizeQuantity(bounded);
    if (next <= 0) {
      setDraft(String(quantity));
      return;
    }
    onChange(next);
    setDraft(String(next));
  };

  return (
    <TextInput
      accessibilityLabel={`${product.name} quantity in ${product.unit ?? 'pieces'}`}
      value={draft}
      onChangeText={setDraft}
      onBlur={commit}
      onSubmitEditing={commit}
      selectTextOnFocus
      keyboardType="decimal-pad"
      returnKeyType="done"
      style={{ textAlignVertical: 'center', paddingVertical: 0 }}
      className={`rounded-lg text-center font-bold ${onDark ? 'text-white' : 'text-slate-900'} ${
        plain
          ? `h-9 text-base ${draft.length > 3 ? 'w-14' : 'w-9'}`
          : `border border-slate-300 bg-white text-lg ${compact ? 'h-10 w-20' : 'h-12 w-24'}`
      }`}
    />
  );
}

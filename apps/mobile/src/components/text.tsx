import {
  Text as NativeText,
  TextInput as NativeTextInput,
  type TextInputProps,
  type TextProps,
} from 'react-native';
import type { Ref } from 'react';

// Each weight is its own font file, so text without a weight class still needs the regular one.
const WEIGHT = /(?:^|\s)font-(?:normal|medium|semibold|bold|extrabold|black|mono)\b/;
const withFont = (className?: string) =>
  className && WEIGHT.test(className) ? className : `font-normal ${className ?? ''}`;

export function Text({ className, ...props }: TextProps & { ref?: Ref<NativeText> }) {
  return <NativeText {...props} className={withFont(className)} />;
}

export type TextInput = NativeTextInput;
export function TextInput({
  className,
  ...props
}: TextInputProps & { ref?: Ref<NativeTextInput> }) {
  return <NativeTextInput {...props} className={withFont(className)} />;
}

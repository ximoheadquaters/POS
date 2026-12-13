import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef } from 'react';
import {
  Keyboard,
  Platform,
  ScrollView as NativeScrollView,
  TextInput,
  type ScrollViewProps,
} from 'react-native';
import { cssInterop } from 'nativewind';

/**
 * A ScrollView that keeps the focused input above the software keyboard.
 *
 * Android already resizes the activity (see app.json). This component handles
 * the missing half of that behavior: moving a focused field into the visible
 * part of a long form, including when the keyboard is already open.
 */
const KeyboardSafeScrollViewBase = forwardRef<NativeScrollView, ScrollViewProps>(
  function KeyboardSafeScrollView(
    {
      automaticallyAdjustKeyboardInsets,
      horizontal,
      keyboardDismissMode,
      keyboardShouldPersistTaps,
      onFocus,
      ...props
    },
    forwardedRef,
  ) {
    const scrollViewRef = useRef<NativeScrollView>(null);
    const retryTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

    useImperativeHandle(forwardedRef, () => scrollViewRef.current as NativeScrollView, []);

    const revealFocusedInput = useCallback(() => {
      // React Native Web does not expose TextInput.State.currentlyFocusedInput.
      // Web already scrolls a focused input into the viewport, so only apply
      // the native responder behavior on Android and iOS.
      if (Platform.OS === 'web' || horizontal) return;

      const scrollToFocusedInput = () => {
        const getFocusedInput = TextInput.State?.currentlyFocusedInput;
        if (typeof getFocusedInput !== 'function') return;

        const focusedInput = getFocusedInput();
        if (!focusedInput) return;

        scrollViewRef.current?.scrollResponderScrollNativeHandleToKeyboard(
          focusedInput,
          20,
          true,
        );
      };

      // The first pass handles an already-visible keyboard; the delayed pass
      // runs after Android/iOS has applied the new keyboard dimensions.
      requestAnimationFrame(scrollToFocusedInput);
      if (retryTimer.current) clearTimeout(retryTimer.current);
      retryTimer.current = setTimeout(scrollToFocusedInput, Platform.OS === 'ios' ? 180 : 120);
    }, [horizontal]);

    useEffect(() => {
      const showEvent = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
      const showSubscription = Keyboard.addListener(showEvent, revealFocusedInput);
      const frameSubscription =
        Platform.OS === 'ios'
          ? Keyboard.addListener('keyboardWillChangeFrame', revealFocusedInput)
          : undefined;

      return () => {
        showSubscription.remove();
        frameSubscription?.remove();
        if (retryTimer.current) clearTimeout(retryTimer.current);
      };
    }, [revealFocusedInput]);

    return (
      <NativeScrollView
        ref={scrollViewRef}
        automaticallyAdjustKeyboardInsets={
          automaticallyAdjustKeyboardInsets ?? Platform.OS === 'ios'
        }
        horizontal={horizontal}
        keyboardDismissMode={keyboardDismissMode ?? (Platform.OS === 'ios' ? 'interactive' : 'on-drag')}
        keyboardShouldPersistTaps={keyboardShouldPersistTaps ?? 'handled'}
        onFocus={(event) => {
          onFocus?.(event);
          revealFocusedInput();
        }}
        {...props}
      />
    );
  },
);

// NativeWind needs this mapping because this is a wrapper around React Native's
// ScrollView. It preserves every existing className/contentContainerClassName.
export const KeyboardSafeScrollView = cssInterop(KeyboardSafeScrollViewBase, {
  className: 'style',
  contentContainerClassName: 'contentContainerStyle',
}) as typeof KeyboardSafeScrollViewBase;

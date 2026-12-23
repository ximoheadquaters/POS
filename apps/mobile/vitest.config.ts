import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  define: { __DEV__: 'false' },
  resolve: {
    alias: [
      {
        find: /^react-native$/,
        replacement: fileURLToPath(new URL('./src/test/react-native-stub.ts', import.meta.url)),
      },
      {
        find: /^expo$/,
        replacement: fileURLToPath(new URL('./src/test/expo-stub.ts', import.meta.url)),
      },
    ],
  },
  test: {
    globals: true,
    environment: 'node',
    exclude: ['**/*.ui.test.tsx', '**/node_modules/**', '**/dist/**'],
  },
});

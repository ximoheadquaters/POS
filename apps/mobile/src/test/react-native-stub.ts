/**
 * Vitest runs in plain Node and cannot parse React Native's Flow source.
 * Unit tests only need to know the platform; screens are tested with Jest.
 */
export const Platform = {
  OS: 'web' as const,
  select: <T>(options: { web?: T; default?: T }): T | undefined => options.web ?? options.default,
};
export const NativeModules: Record<string, unknown> = {};
export const PermissionsAndroid = {};

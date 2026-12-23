/** No native modules exist in Node, which is also how an unsupported device behaves. */
export function requireOptionalNativeModule(): null {
  return null;
}

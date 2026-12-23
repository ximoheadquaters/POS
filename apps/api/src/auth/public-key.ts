/**
 * True when a Supabase key may be sent to the app. A service role key bypasses every
 * database rule, so pasting it in the wrong field must never publish it.
 */
export function isPublicSupabaseKey(key: string): boolean {
  if (key.startsWith('sb_publishable_')) return true;
  try {
    const claims = JSON.parse(Buffer.from(key.split('.')[1] ?? '', 'base64url').toString()) as {
      role?: string;
    };
    return claims.role === 'anon';
  } catch {
    return false;
  }
}

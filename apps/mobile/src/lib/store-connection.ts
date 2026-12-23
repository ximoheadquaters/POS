import type * as SecureStore from 'expo-secure-store';

/** The client's own POS cloud, found once from the store code and kept on this device. */
export interface StoreConnection {
  code: string;
  apiUrl: string;
  supabaseUrl: string;
  anonKey: string;
}

const CONNECTION_KEY = 'ximo.store-connection.v1';
const LOOKUP_TIMEOUT_MS = 20_000;
/** A sleeping server can take about a minute to answer its first request. */
const SERVER_TIMEOUT_MS = 75_000;

const directoryUrl = process.env.EXPO_PUBLIC_STORE_DIRECTORY_URL?.trim().replace(/\/+$/, '') || '';

/** Store codes are off unless this build knows where to look them up. */
export const storeCodesEnabled = Boolean(directoryUrl);
/** True when this build can also sign in to the shared server without a store code. */
export const hasDefaultServer = Boolean(process.env.EXPO_PUBLIC_API_URL?.trim());

interface SyncStorage {
  get(key: string): string | null;
  set(key: string, value: string): Promise<void> | void;
}

// The API address and the sign-in client are created while the app loads, so this one value
// must be readable without waiting.
function syncStorage(): SyncStorage | null {
  if (typeof globalThis.localStorage !== 'undefined') {
    return {
      get: (key) => globalThis.localStorage.getItem(key),
      set: (key, value) => globalThis.localStorage.setItem(key, value),
    };
  }
  if (process.env.NODE_ENV === 'test') return null;
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const secure = require('expo-secure-store') as typeof SecureStore;
  return {
    get: (key) => secure.getItem(key),
    set: (key, value) => secure.setItemAsync(key, value),
  };
}

function secureOrigin(value: unknown): string | null {
  try {
    const url = new URL(String(value));
    const local = url.hostname === 'localhost' || url.hostname === '127.0.0.1';
    return url.protocol === 'https:' || (local && url.protocol === 'http:') ? url.origin : null;
  } catch {
    return null;
  }
}

export function normalizeStoreCode(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, '-');
}

function isConnection(value: unknown): value is StoreConnection {
  const item = value as StoreConnection | null;
  return Boolean(
    item?.code && item.anonKey && secureOrigin(item.apiUrl) && secureOrigin(item.supabaseUrl),
  );
}

function readConnection(): StoreConnection | null {
  if (!storeCodesEnabled) return null;
  try {
    const value: unknown = JSON.parse(syncStorage()?.get(CONNECTION_KEY) ?? 'null');
    return isConnection(value) ? value : null;
  } catch {
    return null;
  }
}

/** Fixed until the app restarts, so one run never mixes two stores. */
export const storeConnection = readConnection();

// Another browser tab that is still on the old store would save its sales for the new one.
if (storeCodesEnabled && typeof globalThis.addEventListener === 'function') {
  globalThis.addEventListener('storage', (event) => {
    if ((event as StorageEvent).key === CONNECTION_KEY) globalThis.location.reload();
  });
}

export async function saveStoreConnection(connection: StoreConnection): Promise<void> {
  await syncStorage()?.set(CONNECTION_KEY, JSON.stringify(connection));
}

export class StoreCodeError extends Error {}

async function getData(url: string, timeoutMs: number): Promise<{ status: number; data: unknown }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, { cache: 'no-store', signal: controller.signal });
    const body = (await response.json().catch(() => null)) as { data?: unknown } | null;
    return { status: response.status, data: response.ok ? body?.data : undefined };
  } catch {
    return { status: 0, data: undefined };
  } finally {
    clearTimeout(timer);
  }
}

/** Finds the store's server, then asks that server how to sign in. */
export async function findStore(input: string): Promise<StoreConnection> {
  const code = normalizeStoreCode(input);
  if (!/^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/.test(code)) {
    throw new StoreCodeError('Enter the store code you received from Ximo, like bean-bar.');
  }
  const found = await getData(`${directoryUrl}/${code}`, LOOKUP_TIMEOUT_MS);
  if (found.status === 404) {
    throw new StoreCodeError('No store has this code. Check the spelling and try again.');
  }
  const origin = secureOrigin((found.data as { url?: string } | undefined)?.url);
  if (!origin) {
    throw new StoreCodeError('Could not look up the store. Check your internet and try again.');
  }
  const apiUrl = `${origin}/api/v1`;
  const server = await getData(`${apiUrl}/connect`, SERVER_TIMEOUT_MS);
  const details = server.data as
    | { storeCode?: string; supabaseUrl?: string; anonKey?: string }
    | undefined;
  const connection = {
    code,
    apiUrl,
    supabaseUrl: secureOrigin(details?.supabaseUrl) ?? '',
    anonKey: details?.anonKey ?? '',
  };
  // The server must confirm the code. A wrong address must never receive this store's sales.
  if (details?.storeCode !== code || !isConnection(connection)) {
    throw new StoreCodeError("The store's server is not ready. Try again in a minute.");
  }
  return connection;
}

import { getOfflineSales } from './offline-sales';
import { appStorage } from './storage';
import {
  findStore,
  saveStoreConnection,
  storeConnection,
  StoreCodeError,
  normalizeStoreCode,
} from './store-connection';

/** These belong to the device, not to a store. */
const DEVICE_KEYS = new Set([
  'ximo.device-id.v1',
  'ximo.hardware.receipt-printer.v1',
  'ximo.store-connection.v1',
]);

async function restartApp(): Promise<void> {
  if (typeof globalThis.location?.reload === 'function') {
    // An invitation link still has to be used after the restart. Other pages start over.
    if (globalThis.location.pathname.endsWith('/accept-invitation')) globalThis.location.reload();
    else globalThis.location.replace('/');
    return;
  }
  const { reloadAppAsync } = await import('expo');
  await reloadAppAsync('Store changed');
}

/**
 * Connects this device to a store and restarts the app. Returns false when it is already
 * connected to that store.
 */
export async function connectToStore(
  input: string,
  restart: () => Promise<void> = restartApp,
): Promise<boolean> {
  if (storeConnection && normalizeStoreCode(input) === storeConnection.code) return false;
  const connection = await findStore(input);
  // Saved sales would otherwise be sent to the new store's server.
  const waiting = (await getOfflineSales()).length;
  if (waiting) {
    throw new StoreCodeError(
      `${waiting} saved ${waiting === 1 ? 'sale has' : 'sales have'} not been sent yet. Sign in to the current store with internet first, then change the store.`,
    );
  }
  for (const key of await appStorage.getAllKeys()) {
    if (key.startsWith('ximo.') && !DEVICE_KEYS.has(key)) await appStorage.removeItem(key);
  }
  await saveStoreConnection(connection);
  await restart();
  return true;
}

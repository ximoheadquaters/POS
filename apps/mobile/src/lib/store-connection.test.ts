import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('./supabase', () => ({ supabase: { auth: { getSession: vi.fn() } } }));

vi.mock('./offline-snapshot', () => ({ offlineSnapshotFallback: vi.fn() }));
vi.mock('@/store/connectivity', () => ({ useConnectivityStore: { getState: vi.fn() } }));

const SAVED = 'ximo.store-connection.v1';
const bean = {
  code: 'bean-bar',
  apiUrl: 'https://bean.example.com/api/v1',
  supabaseUrl: 'https://bean.supabase.co',
  anonKey: 'public',
};

function fakeBrowser(values: Record<string, string> = {}) {
  const store = new Map(Object.entries(values));
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => void store.set(key, value),
    removeItem: (key: string) => void store.delete(key),
  });
  return store;
}

function fakeServers(connect: object = { storeCode: 'bean-bar', ...bean }) {
  const fetchMock = vi.fn(async (url: string) => {
    if (url === 'https://ximo.example.com/stores/bean-bar')
      return Response.json({ data: { url: 'https://bean.example.com/api/v1' } });
    if (url === bean.apiUrl + '/connect') return Response.json({ data: connect });
    return Response.json({}, { status: 404 });
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

async function load(directory = 'https://ximo.example.com/stores/') {
  vi.resetModules();
  vi.stubEnv('EXPO_PUBLIC_STORE_DIRECTORY_URL', directory);
  vi.stubEnv('EXPO_PUBLIC_API_URL', 'https://shared.example.com/api/v1');
  return {
    ...(await import('./store-connection')),
    ...(await import('./switch-store')),
    ...(await import('./storage')),
    ...(await import('./offline-sales')),
    ...(await import('./api')),
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('store code', () => {
  it('finds the store and saves its connection', async () => {
    const browser = fakeBrowser();
    fakeServers();
    const app = await load();
    const restart = vi.fn(async () => undefined);
    expect(await app.connectToStore(' Bean Bar ', restart)).toBe(true);
    expect(JSON.parse(browser.get(SAVED)!)).toEqual(bean);
    expect(restart).toHaveBeenCalledOnce();
  });

  it('uses the saved store server after a restart', async () => {
    fakeBrowser({ [SAVED]: JSON.stringify(bean) });
    expect((await load()).getApiBaseUrl()).toBe(bean.apiUrl);
  });

  it('keeps the shared server when store codes are off or none is saved', async () => {
    fakeBrowser({ [SAVED]: JSON.stringify(bean) });
    expect((await load('')).getApiBaseUrl()).toBe('https://shared.example.com/api/v1');
    fakeBrowser();
    expect((await load()).getApiBaseUrl()).toBe('https://shared.example.com/api/v1');
  });

  it('explains an unknown code', async () => {
    fakeBrowser();
    fakeServers();
    const app = await load();
    await expect(app.findStore('nobody')).rejects.toThrow('No store has this code');
    await expect(app.findStore('../x')).rejects.toThrow('Enter the store code');
  });

  it('refuses a server that answers for another store', async () => {
    fakeBrowser();
    fakeServers({ ...bean, storeCode: 'other-shop' });
    await expect((await load()).findStore('bean-bar')).rejects.toThrow('not ready');
  });

  it('refuses to change store while sales wait to be sent', async () => {
    const browser = fakeBrowser();
    fakeServers();
    const app = await load();
    await app.enqueueOfflineSale({
      id: '1',
      idempotencyKey: '1',
      createdAt: '',
      total: '10',
      body: {},
    });
    await expect(app.connectToStore('bean-bar')).rejects.toThrow('1 saved sale has not been sent');
    expect(browser.has(SAVED)).toBe(false);
    expect(await app.getOfflineSales()).toHaveLength(1);
  });

  it('clears the old store but keeps device settings', async () => {
    fakeBrowser();
    fakeServers();
    const app = await load();
    await app.appStorage.setItem('ximo.cart.v1', 'old');
    await app.appStorage.setItem('ximo.device-id.v1', 'device');
    await app.connectToStore('bean-bar', async () => undefined);
    expect(await app.appStorage.getAllKeys()).toEqual(['ximo.device-id.v1']);
  });
});

describe('invitation link with a store', () => {
  it('reads the store and the one-time token from the emailed link', async () => {
    const { parseInvitationCallback, storeFromUrl } = await import('./invitation');
    const link =
      'https://pos.example.com/accept-invitation?store=bean-bar?token_hash=abc&type=invite';
    expect(storeFromUrl(link)).toBe('bean-bar');
    expect(parseInvitationCallback(link)).toEqual({
      kind: 'otp',
      tokenHash: 'abc',
      type: 'invite',
    });
    expect(storeFromUrl('https://pos.example.com/accept-invitation?token_hash=abc')).toBeNull();
  });
});

import { CACHE_OWNER_KEY, claimCachedApiReads, purgeCachedApiReads, releaseCachedApiReads } from './data-cache';

const webcrypto = globalThis.crypto;

const DATA_CACHE = 'ngsw:/:1:data:list-reads:cache';
const ASSET_CACHE = 'ngsw:/:1:assets:app:cache';

class FakeCaches {
  readonly names = new Set([DATA_CACHE, ASSET_CACHE]);
  failing = false;
  keys = async () => {
    if (this.failing) {
      throw new Error('blocked');
    }
    return [...this.names];
  };
  delete = async (name: string) => this.names.delete(name);
}

class MemoryStorage {
  readonly values = new Map<string, string>();
  getItem = (key: string) => this.values.get(key) ?? null;
  setItem = (key: string, value: string) => void this.values.set(key, value);
  removeItem = (key: string) => void this.values.delete(key);
}

function fakeWindow(options: { crypto?: boolean } = {}) {
  const caches = new FakeCaches();
  const localStorage = new MemoryStorage();
  const window = { caches, localStorage, ...(options.crypto === false ? {} : { crypto: webcrypto }) } as unknown as Window;
  return { window, caches, localStorage };
}

describe('purgeCachedApiReads', () => {
  it('deletes only the data-group caches', async () => {
    const { window, caches } = fakeWindow();
    await expect(purgeCachedApiReads(window)).resolves.toBe(true);
    expect([...caches.names]).toEqual([ASSET_CACHE]);
  });

  it('reports a failing cache storage and tolerates a missing one', async () => {
    await expect(purgeCachedApiReads(null)).resolves.toBe(true);
    await expect(purgeCachedApiReads({} as Window)).resolves.toBe(true);
    const { window, caches } = fakeWindow();
    caches.failing = true;
    await expect(purgeCachedApiReads(window)).resolves.toBe(false);
  });
});

describe('claimCachedApiReads', () => {
  it('purges a cache without a recorded owner and records a digest, never the subject', async () => {
    const { window, caches, localStorage } = fakeWindow();
    await claimCachedApiReads(window, 'user-anna');
    expect(caches.names.has(DATA_CACHE)).toBe(false);
    const marker = localStorage.getItem(CACHE_OWNER_KEY);
    expect(marker).toMatch(/^[0-9a-f]{64}$/);
    expect(marker).not.toContain('user-anna');
  });

  it('keeps the cache for the same owner and purges it for a different one', async () => {
    const { window, caches, localStorage } = fakeWindow();
    await claimCachedApiReads(window, 'user-anna');
    const annasMarker = localStorage.getItem(CACHE_OWNER_KEY);
    caches.names.add(DATA_CACHE);

    await claimCachedApiReads(window, 'user-anna');
    expect(caches.names.has(DATA_CACHE)).toBe(true);

    await claimCachedApiReads(window, 'user-ben');
    expect(caches.names.has(DATA_CACHE)).toBe(false);
    expect(localStorage.getItem(CACHE_OWNER_KEY)).not.toBe(annasMarker);
  });

  it('fails closed without a subject, a digest or a working purge', async () => {
    for (const subject of [null, '']) {
      const { window, caches, localStorage } = fakeWindow();
      await claimCachedApiReads(window, subject);
      expect(caches.names.has(DATA_CACHE)).toBe(false);
      expect(localStorage.getItem(CACHE_OWNER_KEY)).toBeNull();
    }

    const noCrypto = fakeWindow({ crypto: false });
    await claimCachedApiReads(noCrypto.window, 'user-anna');
    expect(noCrypto.caches.names.has(DATA_CACHE)).toBe(false);
    expect(noCrypto.localStorage.getItem(CACHE_OWNER_KEY)).toBeNull();

    const failing = fakeWindow();
    await claimCachedApiReads(failing.window, 'user-anna');
    failing.localStorage.setItem(CACHE_OWNER_KEY, 'stale-owner');
    failing.caches.failing = true;
    await claimCachedApiReads(failing.window, 'user-anna');
    // The purge failed, so no owner is recorded and the next claim purges again.
    expect(failing.localStorage.getItem(CACHE_OWNER_KEY)).toBeNull();
  });

  it('purges on every claim when localStorage is unavailable', async () => {
    const caches = new FakeCaches();
    const window = {
      caches,
      crypto: webcrypto,
      get localStorage(): Storage {
        throw new Error('SecurityError');
      },
    } as unknown as Window;
    await claimCachedApiReads(window, 'user-anna');
    caches.names.add(DATA_CACHE);
    await claimCachedApiReads(window, 'user-anna');
    expect(caches.names.has(DATA_CACHE)).toBe(false);
  });
});

describe('releaseCachedApiReads', () => {
  it('purges the cache and forgets the owner', async () => {
    const { window, caches, localStorage } = fakeWindow();
    await claimCachedApiReads(window, 'user-anna');
    caches.names.add(DATA_CACHE);
    await releaseCachedApiReads(window);
    expect(caches.names.has(DATA_CACHE)).toBe(false);
    expect(localStorage.getItem(CACHE_OWNER_KEY)).toBeNull();
    await expect(releaseCachedApiReads(null)).resolves.toBeUndefined();
  });
});

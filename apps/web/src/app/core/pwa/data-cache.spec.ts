import { purgeCachedApiReads } from './data-cache';

describe('purgeCachedApiReads', () => {
  it('deletes only the data-group caches', async () => {
    const deleted: string[] = [];
    const caches = {
      keys: async () => ['ngsw:/:1:data:list-reads:cache', 'ngsw:/:1:assets:app:cache'],
      delete: async (name: string) => deleted.push(name) > 0,
    };
    await purgeCachedApiReads({ caches } as unknown as Window);
    expect(deleted).toEqual(['ngsw:/:1:data:list-reads:cache']);
  });

  it('tolerates a missing or failing cache storage', async () => {
    await expect(purgeCachedApiReads(null)).resolves.toBeUndefined();
    const caches = { keys: async () => Promise.reject(new Error('blocked')) };
    await expect(purgeCachedApiReads({ caches } as unknown as Window)).resolves.toBeUndefined();
  });
});

/**
 * Removes the service worker's cached API reads (ngsw data groups) so a later user on the same
 * device never sees them offline. Best effort: Cache Storage may be unavailable.
 */
export async function purgeCachedApiReads(window: Window | null): Promise<void> {
  try {
    const caches = window?.caches;
    if (caches === undefined) {
      return;
    }
    const names = await caches.keys();
    await Promise.all(names.filter((name) => name.includes(':data:')).map((name) => caches.delete(name)));
  } catch {
    // No cache storage (private mode, unsupported browser): nothing was cached either.
  }
}

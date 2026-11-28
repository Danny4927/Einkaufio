/**
 * Ownership of the service worker's cached API reads (ngsw data groups, ADR 023).
 *
 * The data groups cache list and household GETs by URL only, so the same URL returns the same
 * cached body to whoever signs in next on this device. The cache therefore belongs to exactly one
 * verified subject at a time: a non-secret marker in localStorage (a SHA-256 digest of the
 * subject, never a token) records the owner, and the cache is purged whenever the owner is
 * unknown, absent or different. localStorage is used because sessionStorage dies with the tab
 * while Cache Storage does not.
 */

export const CACHE_OWNER_KEY = 'einkaufio.cacheOwner';
const OWNER_DIGEST_PREFIX = 'einkaufio-cache-owner:v1:';

/**
 * Removes the cached API reads. Resolves `true` when none can remain (deleted, or no Cache
 * Storage at all) and `false` when deleting failed.
 */
export async function purgeCachedApiReads(window: Window | null): Promise<boolean> {
  let caches: CacheStorage | undefined;
  try {
    caches = window?.caches;
  } catch {
    // Accessing Cache Storage can throw (blocked storage): nothing can have been cached either.
    return true;
  }
  if (caches === undefined) {
    return true;
  }
  try {
    const names = await caches.keys();
    // `delete` resolving false means the cache is already gone (e.g. purged by another tab).
    await Promise.all(names.filter((name) => name.includes(':data:')).map((name) => caches.delete(name)));
    return true;
  } catch {
    return false;
  }
}

/**
 * Nobody owns the cache any more (signed out, session ended, sign-in starting): forgets the
 * owner first, so a failed purge is retried at the next claim, then purges.
 */
export async function releaseCachedApiReads(window: Window | null): Promise<void> {
  forgetOwner(window);
  await purgeCachedApiReads(window);
}

/**
 * Makes `subject` (the verified `sub` of the current session) the owner of the cache. Keeps the
 * cache only when the stored marker proves it already belongs to `subject`; otherwise purges it
 * and records the new owner. Fails closed: without a usable subject, digest or storage it purges
 * and records no owner, so the next claim purges again.
 */
export async function claimCachedApiReads(window: Window | null, subject: string | null): Promise<void> {
  const marker = subject === null || subject === '' ? null : await ownerMarker(window, subject);
  if (marker !== null && readOwner(window) === marker) {
    return;
  }
  forgetOwner(window);
  const purged = await purgeCachedApiReads(window);
  if (marker !== null && purged) {
    writeOwner(window, marker);
  }
}

async function ownerMarker(window: Window | null, subject: string): Promise<string | null> {
  try {
    const subtle = window?.crypto?.subtle;
    if (subtle === undefined) {
      return null;
    }
    const digest = await subtle.digest('SHA-256', new TextEncoder().encode(`${OWNER_DIGEST_PREFIX}${subject}`));
    return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
  } catch {
    return null;
  }
}

function readOwner(window: Window | null): string | null {
  try {
    return window?.localStorage.getItem(CACHE_OWNER_KEY) ?? null;
  } catch {
    return null;
  }
}

function writeOwner(window: Window | null, marker: string): void {
  try {
    window?.localStorage.setItem(CACHE_OWNER_KEY, marker);
  } catch {
    // Without storage no owner is recorded, so every claim purges (fail closed).
  }
}

function forgetOwner(window: Window | null): void {
  try {
    window?.localStorage.removeItem(CACHE_OWNER_KEY);
  } catch {
    // Nothing stored.
  }
}

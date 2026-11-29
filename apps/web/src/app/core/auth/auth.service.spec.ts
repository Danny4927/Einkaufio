import { DOCUMENT } from '@angular/common';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { OidcSecurityService } from 'angular-auth-oidc-client';
import { Observable, throwError } from 'rxjs';
import { RUNTIME_CONFIG, RuntimeConfig } from '../config/runtime-config';
import { TEST_RUNTIME_CONFIG } from '../testing/test-config';
import { AuthService, EXTERNAL_REDIRECT } from './auth.service';
import { FakeOidcSecurityService } from '../testing/fake-oidc';
import { CACHE_OWNER_KEY } from '../pwa/data-cache';

const DATA_CACHE = 'ngsw:/:1:data:list-reads:cache';
const ASSET_CACHE = 'ngsw:/:1:assets:app-shell:cache';

/** Stand-in for the service worker's Cache Storage (jsdom has none). */
class FakeCaches {
  readonly names = new Set([DATA_CACHE, ASSET_CACHE]);
  keys = async () => [...this.names];
  delete = async (name: string) => this.names.delete(name);
}

let caches: FakeCaches;

const redirect = vi.fn<(url: string) => void>();

function setup(oidc: FakeOidcSecurityService, config: RuntimeConfig = TEST_RUNTIME_CONFIG) {
  redirect.mockClear();
  TestBed.configureTestingModule({
    providers: [
      { provide: EXTERNAL_REDIRECT, useValue: redirect },
      provideRouter([]),
      { provide: OidcSecurityService, useValue: oidc },
      { provide: RUNTIME_CONFIG, useValue: config },
    ],
  });
  const router = TestBed.inject(Router);
  vi.spyOn(router, 'navigate').mockResolvedValue(true);
  vi.spyOn(router, 'navigateByUrl').mockResolvedValue(true);
  return { auth: TestBed.inject(AuthService), router };
}

describe('AuthService', () => {
  beforeEach(() => {
    caches = new FakeCaches();
    Object.defineProperty(window, 'caches', { value: caches, configurable: true });
  });

  afterEach(() => {
    sessionStorage.clear();
    localStorage.clear();
    Reflect.deleteProperty(window, 'caches');
  });

  it('restores a session once, even when initialized repeatedly', async () => {
    const oidc = new FakeOidcSecurityService().signedIn();
    const { auth } = setup(oidc);
    await expect(auth.initialize()).resolves.toBe(true);
    await auth.initialize();
    expect(oidc.checkAuth).toHaveBeenCalledTimes(1);
    expect(auth.status()).toBe('signed-in');
    expect(auth.isAuthenticated()).toBe(true);
  });

  it('reports signed-out without a session and failed on callback errors', async () => {
    const { auth } = setup(new FakeOidcSecurityService());
    await expect(auth.initialize()).resolves.toBe(false);
    expect(auth.status()).toBe('signed-out');

    TestBed.resetTestingModule();
    const failing = new FakeOidcSecurityService();
    failing.loginResponse = throwError(() => new Error('state mismatch'));
    const second = setup(failing);
    await expect(second.auth.initialize()).resolves.toBe(false);
    expect(second.auth.status()).toBe('failed');
  });

  it('follows library sign-outs such as failed silent renewals', async () => {
    const oidc = new FakeOidcSecurityService().signedIn();
    const { auth } = setup(oidc);
    await auth.initialize();
    caches.names.add(DATA_CACHE);
    oidc.isAuthenticated$.next({ isAuthenticated: false, allConfigsAuthenticated: [] });
    expect(auth.status()).toBe('signed-out');
    await vi.waitFor(() => expect(caches.names.has(DATA_CACHE)).toBe(false));
    expect(localStorage.getItem(CACHE_OWNER_KEY)).toBeNull();
    expect(caches.names.has(ASSET_CACHE)).toBe(true);
  });

  it('purges cached reads before initialization resolves when nobody is signed in', async () => {
    localStorage.setItem(CACHE_OWNER_KEY, 'previous-owner');
    const { auth } = setup(new FakeOidcSecurityService());
    await auth.initialize();
    expect(caches.names.has(DATA_CACHE)).toBe(false);
    expect(caches.names.has(ASSET_CACHE)).toBe(true);
    expect(localStorage.getItem(CACHE_OWNER_KEY)).toBeNull();
  });

  it('purges cached reads when the sign-in callback fails', async () => {
    const failing = new FakeOidcSecurityService();
    failing.loginResponse = throwError(() => new Error('state mismatch'));
    const { auth } = setup(failing);
    await auth.initialize();
    expect(caches.names.has(DATA_CACHE)).toBe(false);
  });

  it('keeps cached reads for the same subject and purges them for another one', async () => {
    const anna = setup(new FakeOidcSecurityService().signedIn('user-anna'));
    await anna.auth.initialize();
    const marker = localStorage.getItem(CACHE_OWNER_KEY);
    expect(marker).toMatch(/^[0-9a-f]{64}$/);
    expect(marker).not.toContain('user-anna');
    expect(JSON.stringify({ ...localStorage })).not.toContain('access');

    // A later tab of the same user (sessionStorage is gone, the cache and marker are not).
    caches.names.add(DATA_CACHE);
    TestBed.resetTestingModule();
    await setup(new FakeOidcSecurityService().signedIn('user-anna')).auth.initialize();
    expect(caches.names.has(DATA_CACHE)).toBe(true);

    TestBed.resetTestingModule();
    const ben = setup(new FakeOidcSecurityService().signedIn('user-ben'));
    await ben.auth.initialize();
    expect(ben.auth.status()).toBe('signed-in');
    expect(caches.names.has(DATA_CACHE)).toBe(false);
    expect(localStorage.getItem(CACHE_OWNER_KEY)).not.toBe(marker);
  });

  it('purges cached reads and records no owner when the ID token carries no subject', async () => {
    const oidc = new FakeOidcSecurityService().signedIn();
    oidc.idTokenPayload = {};
    const { auth } = setup(oidc);
    await auth.initialize();
    expect(caches.names.has(DATA_CACHE)).toBe(false);
    expect(localStorage.getItem(CACHE_OWNER_KEY)).toBeNull();

    TestBed.resetTestingModule();
    const unreadable = new FakeOidcSecurityService().signedIn();
    unreadable.getPayloadFromIdToken.mockReturnValue(throwError(() => new Error('no id token')));
    caches.names.add(DATA_CACHE);
    await setup(unreadable).auth.initialize();
    expect(caches.names.has(DATA_CACHE)).toBe(false);
    expect(localStorage.getItem(CACHE_OWNER_KEY)).toBeNull();
  });

  it('claims the cache when the library reports a new session after initialization', async () => {
    const oidc = new FakeOidcSecurityService();
    const { auth } = setup(oidc);
    await auth.initialize();
    caches.names.add(DATA_CACHE);
    oidc.idTokenPayload = { sub: 'user-ben' };
    oidc.isAuthenticated$.next({ isAuthenticated: true, allConfigsAuthenticated: [] });
    await vi.waitFor(() => expect(auth.status()).toBe('signed-in'));
    expect(caches.names.has(DATA_CACHE)).toBe(false);
    expect(localStorage.getItem(CACHE_OWNER_KEY)).toMatch(/^[0-9a-f]{64}$/);
  });

  it('purges cached reads before redirecting to the hosted UI', async () => {
    const oidc = new FakeOidcSecurityService();
    const { auth } = setup(oidc);
    await auth.initialize();
    caches.names.add(DATA_CACHE);
    let cachedAtRedirect: boolean | null = null;
    oidc.authorize.mockImplementation(() => {
      cachedAtRedirect = caches.names.has(DATA_CACHE);
    });
    await auth.signIn();
    expect(cachedAtRedirect).toBe(false);
  });

  it('remembers only safe return urls and consumes them once', async () => {
    const { auth } = setup(new FakeOidcSecurityService());
    await auth.signIn('//evil.example');
    expect(auth.consumeReturnUrl()).toBe('/listen');
    await auth.signIn('/listen/abc');
    expect(auth.consumeReturnUrl()).toBe('/listen/abc');
    expect(auth.consumeReturnUrl()).toBe('/listen');
  });

  it('starts the authorization redirect only after the initial session check', async () => {
    const oidc = new FakeOidcSecurityService();
    let finishCheck!: () => void;
    oidc.loginResponse = new Observable((subscriber) => {
      finishCheck = () => {
        subscriber.next({ isAuthenticated: false, userData: null, accessToken: '', idToken: '' });
        subscriber.complete();
      };
    });
    const { auth } = setup(oidc);
    const signingIn = auth.signIn();
    await Promise.resolve();
    expect(oidc.authorize).not.toHaveBeenCalled();
    finishCheck();
    await signingIn;
    expect(oidc.authorize).toHaveBeenCalledTimes(1);
    expect(oidc.checkAuth).toHaveBeenCalledTimes(1);
  });

  it('signs out locally and returns home without a hosted-UI logout url', async () => {
    const oidc = new FakeOidcSecurityService().signedIn();
    const { auth, router } = setup(oidc);
    await auth.initialize();
    await auth.signOut();
    expect(oidc.logoffLocal).toHaveBeenCalled();
    expect(auth.status()).toBe('signed-out');
    expect(caches.names.has(DATA_CACHE)).toBe(false);
    expect(localStorage.getItem(CACHE_OWNER_KEY)).toBeNull();
    expect(router.navigateByUrl).toHaveBeenCalledWith('/');
    expect(redirect).not.toHaveBeenCalled();
  });

  it('ends the hosted-UI session when a logout url is configured', async () => {
    const oidc = new FakeOidcSecurityService().signedIn();
    const { auth } = setup(oidc, { ...TEST_RUNTIME_CONFIG, logoutUrl: 'https://auth.example.test/logout' });
    const location = TestBed.inject(DOCUMENT).location;
    await auth.signOut();
    const target = new URL(redirect.mock.calls[0][0]);
    expect(target.origin + target.pathname).toBe('https://auth.example.test/logout');
    expect(target.searchParams.get('client_id')).toBe('test-client');
    expect(target.searchParams.get('logout_uri')).toBe(`${location.origin}/`);
  });

  it('signs out locally without the hosted-UI logout even when one is configured', async () => {
    const oidc = new FakeOidcSecurityService().signedIn();
    const { auth, router } = setup(oidc, { ...TEST_RUNTIME_CONFIG, logoutUrl: 'https://auth.example.test/logout' });
    await auth.initialize();
    caches.names.add(DATA_CACHE);
    await auth.signOutLocally();
    expect(oidc.logoffLocal).toHaveBeenCalled();
    expect(auth.status()).toBe('signed-out');
    expect(caches.names.has(DATA_CACHE)).toBe(false);
    expect(localStorage.getItem(CACHE_OWNER_KEY)).toBeNull();
    expect(router.navigateByUrl).toHaveBeenCalledWith('/');
    expect(redirect).not.toHaveBeenCalled();
  });

  it('expires an active session once and asks to sign in again', async () => {
    const oidc = new FakeOidcSecurityService().signedIn();
    const { auth, router } = setup(oidc);
    await auth.initialize();
    caches.names.add(DATA_CACHE);
    auth.expireSession();
    auth.expireSession();
    expect(oidc.logoffLocal).toHaveBeenCalledTimes(1);
    await vi.waitFor(() => expect(caches.names.has(DATA_CACHE)).toBe(false));
    expect(localStorage.getItem(CACHE_OWNER_KEY)).toBeNull();
    expect(router.navigate).toHaveBeenCalledWith(['/'], { queryParams: { sitzung: 'abgelaufen' } });
  });
});

import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { ApplicationConfig, isDevMode, provideZonelessChangeDetection } from '@angular/core';
import { provideRouter, withComponentInputBinding } from '@angular/router';
import { provideServiceWorker } from '@angular/service-worker';
import { routes } from './app.routes';
import { provideEinkaufioAuth } from './core/auth/auth-config';
import { authInterceptor } from './core/auth/auth.interceptor';
import { RUNTIME_CONFIG, RuntimeConfig } from './core/config/runtime-config';
import { offlineWriteInterceptor } from './core/network/offline-write.interceptor';

/** Composition root: everything deployment-specific comes from the validated runtime config. */
export function createAppConfig(runtimeConfig: RuntimeConfig, origin: string): ApplicationConfig {
  return {
    providers: [
      provideZonelessChangeDetection(),
      provideRouter(routes, withComponentInputBinding()),
      provideHttpClient(withInterceptors([offlineWriteInterceptor, authInterceptor])),
      { provide: RUNTIME_CONFIG, useValue: runtimeConfig },
      provideEinkaufioAuth(runtimeConfig, origin),
      // Production builds only (ngsw-config.json); the dev server used by E2E runs without it.
      provideServiceWorker('ngsw-worker.js', { enabled: !isDevMode(), registrationStrategy: 'registerWhenStable:30000' }),
    ],
  };
}

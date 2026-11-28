import { HttpErrorResponse, HttpInterceptorFn } from '@angular/common/http';
import { inject } from '@angular/core';
import { throwError } from 'rxjs';
import { NetworkStatusService } from './network-status.service';

const READ_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * Writes are never queued while offline (D1): they fail immediately as a network error so the
 * caller shows it, instead of being replayed later against a changed server state.
 */
export const offlineWriteInterceptor: HttpInterceptorFn = (request, next) => {
  if (READ_METHODS.has(request.method) || inject(NetworkStatusService).online()) {
    return next(request);
  }
  return throwError(() => new HttpErrorResponse({ status: 0, statusText: 'Offline', url: request.url }));
};

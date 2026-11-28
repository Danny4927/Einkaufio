import { HttpClient, provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { firstValueFrom } from 'rxjs';
import { NetworkStatusService } from './network-status.service';
import { offlineWriteInterceptor } from './offline-write.interceptor';

describe('offlineWriteInterceptor', () => {
  const online = signal(true);
  let http: HttpClient;
  let controller: HttpTestingController;

  beforeEach(() => {
    online.set(true);
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(withInterceptors([offlineWriteInterceptor])),
        provideHttpClientTesting(),
        { provide: NetworkStatusService, useValue: { online } },
      ],
    });
    http = TestBed.inject(HttpClient);
    controller = TestBed.inject(HttpTestingController);
  });

  it('rejects writes while offline without sending them', async () => {
    online.set(false);
    await expect(firstValueFrom(http.post('/api/lists', {}))).rejects.toMatchObject({ status: 0 });
    controller.expectNone('/api/lists');
  });

  it('lets reads through while offline', async () => {
    online.set(false);
    const read = firstValueFrom(http.get('/api/lists'));
    controller.expectOne('/api/lists').flush({ items: [] });
    await expect(read).resolves.toEqual({ items: [] });
  });

  it('lets writes through while online', async () => {
    const write = firstValueFrom(http.post('/api/lists', {}));
    controller.expectOne('/api/lists').flush({});
    await expect(write).resolves.toEqual({});
  });
});

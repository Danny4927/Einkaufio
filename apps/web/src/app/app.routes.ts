import { Routes } from '@angular/router';
import { authGuard } from './core/auth/auth.guard';

export const routes: Routes = [
  {
    path: '',
    pathMatch: 'full',
    title: 'Einkaufio – Gemeinsam einkaufen',
    loadComponent: () => import('./features/home/home-page').then((m) => m.HomePage),
  },
  {
    path: 'auth/callback',
    title: 'Anmeldung – Einkaufio',
    loadComponent: () => import('./features/auth/auth-callback-page').then((m) => m.AuthCallbackPage),
  },
  {
    path: 'listen',
    canActivate: [authGuard],
    title: 'Meine Listen – Einkaufio',
    loadComponent: () => import('./features/lists/list-overview-page').then((m) => m.ListOverviewPage),
  },
  {
    path: 'listen/:listId',
    canActivate: [authGuard],
    title: 'Liste – Einkaufio',
    loadComponent: () => import('./features/lists/list-editor-page').then((m) => m.ListEditorPage),
  },
  {
    path: 'haushalte',
    canActivate: [authGuard],
    title: 'Haushalte – Einkaufio',
    loadComponent: () => import('./features/households/household-list-page').then((m) => m.HouseholdListPage),
  },
  {
    path: 'haushalte/:householdId',
    canActivate: [authGuard],
    title: 'Haushalt – Einkaufio',
    loadComponent: () => import('./features/households/household-detail-page').then((m) => m.HouseholdDetailPage),
  },
  {
    // No guard: the page itself asks for sign-in so the pending invitation is kept (ADR 018).
    path: 'invite',
    title: 'Einladung – Einkaufio',
    loadComponent: () => import('./features/invite/invite-page').then((m) => m.InvitePage),
  },
  {
    path: 'konto',
    canActivate: [authGuard],
    title: 'Konto und Daten – Einkaufio',
    loadComponent: () => import('./features/account/account-page').then((m) => m.AccountPage),
  },
  {
    path: 'datenschutz',
    title: 'Datenschutzerklärung – Einkaufio',
    loadComponent: () => import('./features/legal/privacy-page').then((m) => m.PrivacyPage),
  },
  {
    path: 'impressum',
    title: 'Impressum – Einkaufio',
    loadComponent: () => import('./features/legal/imprint-page').then((m) => m.ImprintPage),
  },
  { path: '**', redirectTo: '' },
];

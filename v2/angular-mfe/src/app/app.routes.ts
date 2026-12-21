/**
 * ============================================================================
 * Shell Route Table — Lazy-Loaded Micro-Frontends (`app.routes.ts`)
 * ============================================================================
 * SYNTAX: `loadComponent: () => import('@mfe/...').then(...)` splits each
 * Micro-Frontend into its own independent JavaScript bundle loaded on demand.
 * BUSINESS LOGIC: Covers Father Admin (`/father`), Personal/Individual User
 * (`/personal`), and Institute Admin (`/candidates`, `/naukri`, `/indeed`,
 * `/global`, `/logs`).
 * ============================================================================
 */

import { Routes } from '@angular/router';

export const APP_ROUTES: Routes = [
  { path: '', redirectTo: 'naukri', pathMatch: 'full' },
  {
    path: 'father',
    loadComponent: () => import('@mfe/father').then((m) => m.FatherMfeComponent),
  },
  {
    path: 'personal',
    loadComponent: () => import('@mfe/personal').then((m) => m.PersonalMfeComponent),
  },
  {
    path: 'candidates',
    loadComponent: () => import('@mfe/candidates').then((m) => m.CandidatesMfeComponent),
  },
  {
    path: 'naukri',
    data: { tab: 'queue' },
    loadComponent: () => import('@mfe/naukri').then((m) => m.NaukriMfeComponent),
  },
  {
    path: 'naukri/signup',
    data: { tab: 'signup' },
    loadComponent: () => import('@mfe/naukri').then((m) => m.NaukriMfeComponent),
  },
  {
    path: 'naukri/invite',
    data: { tab: 'invite' },
    loadComponent: () => import('@mfe/naukri').then((m) => m.NaukriMfeComponent),
  },
  {
    path: 'indeed',
    data: { tab: 'queue' },
    loadComponent: () => import('@mfe/indeed').then((m) => m.IndeedMfeComponent),
  },
  {
    path: 'indeed/signup',
    data: { tab: 'signup' },
    loadComponent: () => import('@mfe/indeed').then((m) => m.IndeedMfeComponent),
  },
  {
    path: 'indeed/invite',
    data: { tab: 'invite' },
    loadComponent: () => import('@mfe/indeed').then((m) => m.IndeedMfeComponent),
  },
  {
    path: 'global',
    loadComponent: () => import('@mfe/global').then((m) => m.GlobalMfeComponent),
  },
  {
    path: 'insights',
    loadComponent: () => import('@mfe/insights').then((m) => m.InsightsMfeComponent),
  },
  {
    path: 'logs',
    loadComponent: () => import('@mfe/logs').then((m) => m.LogsMfeComponent),
  },
  { path: '**', redirectTo: 'naukri' },
];

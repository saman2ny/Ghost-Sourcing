/**
 * ============================================================================
 * Angular v2 Bootstrap Entrypoint (`main.ts`)
 * ============================================================================
 * SYNTAX: `bootstrapApplication` boots our standalone `AppComponent` without
 * legacy `NgModule` boilerplate, registering lazy-loaded MFE routes via `provideRouter`.
 * ============================================================================
 */

import { bootstrapApplication } from '@angular/platform-browser';
import { provideRouter } from '@angular/router';
import { AppComponent } from './app/app.component';
import { APP_ROUTES } from './app/app.routes';

bootstrapApplication(AppComponent, {
  providers: [provideRouter(APP_ROUTES)],
}).catch((err) => console.error(err));

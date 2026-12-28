/**
 * ============================================================================
 * Angular v2 Bootstrap Entrypoint (`main.ts`)
 * ============================================================================
 * SYNTAX: `bootstrapApplication` boots our standalone `AppComponent` without
 * legacy `NgModule` boilerplate, registering lazy-loaded MFE routes via `provideRouter`.
 * ============================================================================
 */

import { ErrorHandler } from '@angular/core';
import { bootstrapApplication } from '@angular/platform-browser';
import { provideRouter } from '@angular/router';
import { AppComponent } from './app/app.component';
import { APP_ROUTES } from './app/app.routes';

let lastReportedMsg = '';
function reportConsoleError(message: string, stack?: string): void {
  const cleanMsg = (message || '').trim().slice(0, 500);
  if (!cleanMsg || cleanMsg === lastReportedMsg) return;
  lastReportedMsg = cleanMsg;
  try {
    void fetch('/api/system-logs/client', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      keepalive: true,
      body: JSON.stringify({
        source: 'FRONTEND_CONSOLE',
        level: 'ERROR',
        path: window.location.pathname,
        message: cleanMsg,
        stack: (stack || '').slice(0, 2000),
      }),
    }).catch(() => {});
  } catch {
    // Never throw inside error telemetry
  }
}

class GlobalClientErrorHandler implements ErrorHandler {
  handleError(error: unknown): void {
    console.error('[JobScout Console Error]', error);
    const msg = error instanceof Error ? error.message : String(error || 'Unknown Angular error');
    const stack = error instanceof Error ? error.stack : undefined;
    reportConsoleError(msg, stack);
  }
}

window.addEventListener('unhandledrejection', (ev) => {
  const reason = ev.reason;
  const msg = reason instanceof Error ? reason.message : String(reason || 'Unhandled Promise rejection');
  const stack = reason instanceof Error ? reason.stack : undefined;
  reportConsoleError(msg, stack);
});

bootstrapApplication(AppComponent, {
  providers: [
    provideRouter(APP_ROUTES),
    { provide: ErrorHandler, useClass: GlobalClientErrorHandler },
  ],
}).catch((err) => console.error(err));

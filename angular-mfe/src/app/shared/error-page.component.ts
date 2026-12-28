/**
 * ============================================================================
 * Branded Route / Token Validation Error Page (`error-page.component.ts`)
 * ============================================================================
 * Shown cleanly whenever a user navigates to an unknown route or tampered /
 * expired token URL instead of a blank screen or raw 404.
 * ============================================================================
 */

import { Component, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { Router } from '@angular/router';
import { InstituteStore } from '@mfe/shared-api';

@Component({
  selector: 'as-error-page',
  standalone: true,
  imports: [CommonModule],
  template: `
    <div class="err-wrap">
      <section class="saas-card err-card">
        <div class="err-badge">JS</div>
        <h2>Invalid or Expired Request</h2>
        <p class="muted">
          The URL or access token you opened is invalid, expired, or not authorized for your account role.
          Try returning to your workspace or signing in again. If this persists, email
          <a href="mailto:support&#64;jobscout.app" style="color:#0284c7;font-weight:700">support&#64;jobscout.app</a>.
        </p>
        <div class="btn-row">
          <button type="button" class="btn btn-accent" (click)="goHome()">Return to My Workspace &rarr;</button>
          <button type="button" class="btn" (click)="relogin()">Sign In Again</button>
        </div>
        <div class="muted foot">Powered by <strong>JobScout</strong> &middot; Zero-Trust Route Protection</div>
      </section>
    </div>
  `,
  styles: [`
    .err-wrap { min-height: 70vh; display: grid; place-items: center; padding: 24px; }
    .err-card { max-width: 520px; width: 100%; text-align: center; padding: 34px 28px; display: flex; flex-direction: column; align-items: center; gap: 14px; }
    .err-badge { width: 48px; height: 48px; border-radius: 14px; background: #0f172a; color: #38bdf8; font-weight: 800; font-size: 16px; display: grid; place-items: center; }
    .err-card h2 { margin: 0; font-size: 20px; color: #0f172a; }
    .err-card p { margin: 0; font-size: 13.5px; line-height: 1.6; }
    .btn-row { display: flex; flex-wrap: wrap; justify-content: center; gap: 10px; margin-top: 6px; }
    .foot { margin-top: 10px; padding-top: 12px; border-top: 1px solid #e2e8f0; width: 100%; font-size: 12px; }
  `],
})
export class ErrorPageComponent {
  private readonly router = inject(Router);
  private readonly store = inject(InstituteStore);

  goHome(): void {
    void this.router.navigateByUrl(this.store.defaultRoute());
  }

  async relogin(): Promise<void> {
    await this.store.logout();
    void this.router.navigateByUrl('/');
  }
}

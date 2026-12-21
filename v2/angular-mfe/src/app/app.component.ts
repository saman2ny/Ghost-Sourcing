/**
 * ============================================================================
 * Angular Host Shell (`app.component.ts`)
 * ============================================================================
 * SYNTAX: Standalone root component with `RouterOutlet` & `RouterLinkActive`.
 * Checks auth via `InstituteStore.checkSession()` on startup (`ngOnInit`) and
 * routes Father Admin -> `/father`, Personal User -> `/personal`, Institute
 * Admin -> `/naukri`.
 * ============================================================================
 */

import { Component, OnInit, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { InstituteStore } from '@mfe/shared-api';

@Component({
  selector: 'as-root',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterOutlet, RouterLink, RouterLinkActive],
  template: `
    @if (store.authenticated() === false) {
      <div class="login-wrap">
        <form class="saas-card login-card" (ngSubmit)="doLogin()">
          <div class="brand">
            <div class="brand-badge">AS</div>
            <div>
              <h1>AutoShortlist v2</h1>
              <p class="muted">Father Admin &middot; Institute &middot; Personal</p>
            </div>
          </div>
          <label class="field">
            <span>Email</span>
            <input type="email" name="email" [ngModel]="email()" (ngModelChange)="email.set($event)" required />
          </label>
          <label class="field">
            <span>Password</span>
            <input type="password" name="password" [ngModel]="password()" (ngModelChange)="password.set($event)" required />
          </label>
          @if (loginError()) {
            <div class="err-box">{{ loginError() }}</div>
          }
          <button type="submit" class="btn btn-accent login-btn" [disabled]="signingIn()">
            {{ signingIn() ? 'Signing in…' : 'Sign In' }}
          </button>
        </form>
      </div>
    } @else if (store.authenticated() === true) {
      <div class="shell-layout">
        <aside class="sidebar">
          <div class="brand">
            <div class="brand-badge">AS</div>
            <div>
              <h1>{{ headerTitle() }}</h1>
              <p class="muted">{{ roleBadge() }}</p>
            </div>
          </div>

          @if (store.isInstituteAdmin() && store.maxCandidates() > 0) {
            <div
              class="seat-card"
              [class.seat-warn]="store.seatFlag() === 'LOW'"
              [class.seat-full]="store.seatFlag() === 'LIMIT_REACHED'"
            >
              <div class="seat-top">
                <span class="seat-title">Candidate Seats</span>
                <span
                  class="badge"
                  [class.badge-green]="store.seatFlag() === 'OK'"
                  [class.badge-amber]="store.seatFlag() === 'LOW'"
                  [class.badge-rose]="store.seatFlag() === 'LIMIT_REACHED'"
                >
                  {{ store.seatFlag() === 'LIMIT_REACHED' ? 'LIMIT REACHED' : store.seatFlag() === 'LOW' ? 'LOW SEATS' : 'ACTIVE' }}
                </span>
              </div>
              <div class="seat-nums">
                <strong>{{ store.createdCandidates() }} / {{ store.maxCandidates() }}</strong> created
                <span class="seat-left">{{ store.remainingSeats() }} left</span>
              </div>
              <div class="seat-bar">
                <div class="seat-fill" [style.width.%]="store.seatUsagePct()"></div>
              </div>
              @if (store.seatLimitReached()) {
                <div class="seat-note">Creation disabled — contact Father Admin to top up seats.</div>
              }
            </div>
          }

          <nav class="nav">
            @if (store.isFatherAdmin()) {
              <a routerLink="/father" routerLinkActive="active" class="nav-link">
                <span>Father Admin</span>
                <span class="badge badge-slate">{{ store.instituteCount() }}</span>
              </a>
              <a routerLink="/candidates" routerLinkActive="active" class="nav-link">
                <span>All Candidates</span>
                <span class="badge badge-slate">{{ store.candidateCount() }}</span>
              </a>
              <div class="nav-group">
                <a routerLink="/naukri" routerLinkActive="active" [routerLinkActiveOptions]="{ exact: true }" class="nav-link">
                  <span>Naukri</span>
                  <span class="badge badge-slate">3</span>
                </a>
                <div class="sub-nav">
                  <a routerLink="/naukri" routerLinkActive="active" [routerLinkActiveOptions]="{ exact: true }" class="sub-nav-link">Auto-Apply</a>
                  <a routerLink="/naukri/signup" routerLinkActive="active" class="sub-nav-link">Naukri Signup</a>
                  <a routerLink="/naukri/invite" routerLinkActive="active" class="sub-nav-link">Invite Existing Users</a>
                </div>
              </div>
              <div class="nav-group">
                <a routerLink="/indeed" routerLinkActive="active" [routerLinkActiveOptions]="{ exact: true }" class="nav-link">
                  <span>Indeed</span>
                  <span class="badge badge-slate">3</span>
                </a>
                <div class="sub-nav">
                  <a routerLink="/indeed" routerLinkActive="active" [routerLinkActiveOptions]="{ exact: true }" class="sub-nav-link">Auto-Apply</a>
                  <a routerLink="/indeed/signup" routerLinkActive="active" class="sub-nav-link">Indeed Signup</a>
                  <a routerLink="/indeed/invite" routerLinkActive="active" class="sub-nav-link">Invite Existing Users</a>
                </div>
              </div>
              <a routerLink="/global" routerLinkActive="active" class="nav-link"><span>Global Search</span></a>
              <a routerLink="/insights" routerLinkActive="active" class="nav-link"><span>Insights</span></a>
              <a routerLink="/logs" routerLinkActive="active" class="nav-link">
                <span>All Logs</span>
                <span class="badge badge-slate">{{ store.logCount() }}</span>
              </a>
            } @else if (store.isPersonalUser()) {
              <a routerLink="/personal" routerLinkActive="active" class="nav-link">
                <span>My Dashboard</span>
              </a>
              <a routerLink="/global" routerLinkActive="active" class="nav-link">
                <span>Global Search</span>
              </a>
              <a routerLink="/insights" routerLinkActive="active" class="nav-link">
                <span>My Insights</span>
              </a>
              <a routerLink="/logs" routerLinkActive="active" class="nav-link">
                <span>My Logs</span>
                <span class="badge badge-slate">{{ store.logCount() }}</span>
              </a>
            } @else {
              <a routerLink="/candidates" routerLinkActive="active" class="nav-link">
                <span>Candidates</span>
                <span class="badge badge-slate">{{ store.candidateCount() }}</span>
              </a>
              <div class="nav-group">
                <a routerLink="/naukri" routerLinkActive="active" [routerLinkActiveOptions]="{ exact: true }" class="nav-link">
                  <span>Naukri</span>
                  <span class="badge badge-slate">3</span>
                </a>
                <div class="sub-nav">
                  <a routerLink="/naukri" routerLinkActive="active" [routerLinkActiveOptions]="{ exact: true }" class="sub-nav-link">Auto-Apply</a>
                  <a routerLink="/naukri/signup" routerLinkActive="active" class="sub-nav-link">Naukri Signup</a>
                  <a routerLink="/naukri/invite" routerLinkActive="active" class="sub-nav-link">Invite Existing Users</a>
                </div>
              </div>
              <div class="nav-group">
                <a routerLink="/indeed" routerLinkActive="active" [routerLinkActiveOptions]="{ exact: true }" class="nav-link">
                  <span>Indeed</span>
                  <span class="badge badge-slate">3</span>
                </a>
                <div class="sub-nav">
                  <a routerLink="/indeed" routerLinkActive="active" [routerLinkActiveOptions]="{ exact: true }" class="sub-nav-link">Auto-Apply</a>
                  <a routerLink="/indeed/signup" routerLinkActive="active" class="sub-nav-link">Indeed Signup</a>
                  <a routerLink="/indeed/invite" routerLinkActive="active" class="sub-nav-link">Invite Existing Users</a>
                </div>
              </div>
              <a routerLink="/global" routerLinkActive="active" class="nav-link"><span>Global Search</span></a>
              <a routerLink="/insights" routerLinkActive="active" class="nav-link"><span>Insights</span></a>
              <a routerLink="/logs" routerLinkActive="active" class="nav-link">
                <span>All Logs</span>
                <span class="badge badge-slate">{{ store.logCount() }}</span>
              </a>
            }
          </nav>

          <div class="side-foot">
            <div class="user-email muted">{{ store.currentUser()?.email }}</div>
            <button type="button" class="btn" (click)="store.refreshOverview()">Refresh</button>
            <button type="button" class="btn" (click)="store.logout()">Sign Out</button>
          </div>
        </aside>

        <main class="main">
          @if (store.seatLimitReached()) {
            <div class="limit-banner">
              <strong>Candidate Seat Limit Reached ({{ store.createdCandidates() }} / {{ store.maxCandidates() }}):</strong>
              Adding new candidates and generating new invite links are disabled until Father Admin tops up your institute seat quota.
            </div>
          }
          <router-outlet />
        </main>
      </div>
    } @else {
      <div class="login-wrap"><div class="muted">Loading AutoShortlist v2...</div></div>
    }

    @if (store.toast()) {
      <div class="toast">{{ store.toast() }}</div>
    }
  `,
  styles: [`
    .shell-layout { display: grid; grid-template-columns: 244px 1fr; min-height: 100vh; }
    .sidebar { background: #fff; border-right: 1px solid #e2e8f0; padding: 20px 14px; display: flex; flex-direction: column; gap: 20px; position: sticky; top: 0; height: 100vh; }
    .brand { display: flex; align-items: center; gap: 10px; }
    .brand-badge { width: 34px; height: 34px; border-radius: 9px; background: linear-gradient(135deg, #ea580c, #c2410c); color: #fff; font-weight: 700; font-size: 13px; display: grid; place-items: center; flex-shrink: 0; }
    .brand h1 { font-size: 15px; font-weight: 700; color: #0f172a; margin: 0; }
    .nav { display: flex; flex-direction: column; gap: 4px; }
    .nav-link { display: flex; justify-content: space-between; align-items: center; padding: 9px 12px; border-radius: 8px; text-decoration: none; color: #475569; font-size: 13px; font-weight: 500; border: 1px solid transparent; }
    .nav-link:hover { background: #f1f5f9; color: #0f172a; }
    .nav-link.active { background: #fff7ed; border-color: #fed7aa; color: #c2410c; font-weight: 600; }
    .nav-group { display: flex; flex-direction: column; gap: 2px; }
    .sub-nav { display: flex; flex-direction: column; gap: 2px; padding-left: 14px; margin-left: 10px; border-left: 2px solid #f1f5f9; margin-bottom: 4px; }
    .sub-nav-link { display: flex; align-items: center; padding: 6px 10px; border-radius: 7px; text-decoration: none; color: #64748b; font-size: 12.2px; font-weight: 500; }
    .sub-nav-link:hover { background: #f1f5f9; color: #0f172a; }
    .sub-nav-link.active { background: #fff7ed; color: #c2410c; font-weight: 600; }
    .side-foot { margin-top: auto; display: flex; flex-direction: column; gap: 8px; padding-top: 12px; border-top: 1px solid #e2e8f0; }
    .user-email { font-size: 11.5px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .main { padding: 24px 32px; max-width: 1400px; width: 100%; }
    .seat-card { background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 10px; padding: 10px 12px; display: flex; flex-direction: column; gap: 6px; }
    .seat-card.seat-warn { background: #fffbeb; border-color: #fde68a; }
    .seat-card.seat-full { background: #fef2f2; border-color: #fecaca; }
    .seat-top { display: flex; justify-content: space-between; align-items: center; gap: 6px; }
    .seat-title { font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.04em; color: #475569; }
    .seat-nums { display: flex; justify-content: space-between; align-items: baseline; font-size: 12px; color: #334155; }
    .seat-left { font-weight: 700; color: #059669; }
    .seat-warn .seat-left { color: #b45309; }
    .seat-full .seat-left { color: #dc2626; }
    .seat-bar { height: 6px; border-radius: 999px; background: #e2e8f0; overflow: hidden; }
    .seat-fill { height: 100%; background: #059669; border-radius: 999px; transition: width 0.25s ease; }
    .seat-warn .seat-fill { background: #d97706; }
    .seat-full .seat-fill { background: #dc2626; }
    .seat-note { font-size: 11px; color: #b91c1c; line-height: 1.35; }
    .limit-banner { margin-bottom: 16px; padding: 11px 14px; border-radius: 10px; background: #fef2f2; border: 1px solid #fecaca; color: #991b1b; font-size: 12.5px; }
    .login-wrap { min-height: 100vh; display: grid; place-items: center; padding: 20px; }
    .login-card { width: min(380px, 100%); display: flex; flex-direction: column; gap: 14px; }
    .field { display: flex; flex-direction: column; gap: 5px; font-size: 12.5px; font-weight: 600; color: #334155; }
    .login-btn { width: 100%; justify-content: center; padding: 9px; }
    .err-box { background: #fef2f2; color: #b91c1c; border: 1px solid #fecaca; border-radius: 8px; padding: 8px 10px; font-size: 12.5px; }
    .toast { position: fixed; top: 20px; right: 20px; background: #fff; border: 1px solid #e2e8f0; border-left: 4px solid #ea580c; border-radius: 10px; padding: 11px 16px; font-size: 13px; font-weight: 600; box-shadow: 0 12px 30px rgba(15,23,42,0.14); z-index: 2000; }
  `],
})
export class AppComponent implements OnInit {
  readonly store = inject(InstituteStore);
  private readonly router = inject(Router);
  readonly email = signal('');
  readonly password = signal('');
  readonly signingIn = signal(false);
  readonly loginError = signal<string | null>(null);

  headerTitle(): string {
    if (this.store.isFatherAdmin()) return 'AutoShortlist';
    if (this.store.isPersonalUser()) return this.store.personalCandidate()?.locked_full_name || 'My Career';
    return this.store.institute()?.name || 'Institute';
  }

  roleBadge(): string {
    if (this.store.isFatherAdmin()) return 'Father Admin v2';
    if (this.store.isPersonalUser()) return 'Personal Console v2';
    return 'Institute Console v2';
  }

  async ngOnInit(): Promise<void> {
    const ok = await this.store.checkSession();
    if (ok) {
      await this.store.refreshOverview();
      this.ensureValidRoute();
    }
  }

  private ensureValidRoute(): void {
    const url = this.router.url;
    if (this.store.isFatherAdmin() && (url === '/' || url === '/naukri' || url === '/personal')) {
      this.router.navigateByUrl('/father');
    } else if (this.store.isPersonalUser() && !['/personal', '/global', '/logs'].includes(url)) {
      this.router.navigateByUrl('/personal');
    }
  }

  async doLogin(): Promise<void> {
    this.signingIn.set(true);
    this.loginError.set(null);
    try {
      await this.store.login(this.email().trim(), this.password());
      await this.router.navigateByUrl(this.store.defaultRoute());
    } catch (err) {
      this.loginError.set(err instanceof Error ? err.message : 'Login failed');
    } finally {
      this.signingIn.set(false);
    }
  }
}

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
              <h1>AutoShortlist</h1>
              <p class="muted">Super Admin &middot; Organization &middot; Candidate</p>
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
            <div class="brand-badge" [style.background]="store.orgBranding()?.accentColor || null">AS</div>
            <div>
              <h1>{{ store.orgBranding()?.brandName || headerTitle() }}</h1>
              <p class="muted">{{ roleBadge() }}</p>
            </div>
          </div>

          <nav class="nav">
            @if (store.isFatherAdmin()) {
              <a routerLink="/super-admin" routerLinkActive="active" class="nav-link">
                <span>Super Admin</span>
                <span class="badge badge-slate">{{ store.instituteCount() }}</span>
              </a>
              <a routerLink="/candidates" routerLinkActive="active" class="nav-link">
                <span>All Candidates</span>
                <span class="badge badge-slate">{{ store.candidateCount() }}</span>
              </a>
              <a routerLink="/markets" routerLinkActive="active" class="nav-link"><span>Industry Talent Markets</span></a>
              <a routerLink="/logs" routerLinkActive="active" class="nav-link">
                <span>All Logs</span>
                <span class="badge badge-slate">{{ store.logCount() }}</span>
              </a>
            } @else if (store.isPersonalUser()) {
              <a routerLink="/candidate" routerLinkActive="active" class="nav-link">
                <span>My Dashboard</span>
              </a>
              <a routerLink="/markets" routerLinkActive="active" class="nav-link">
                <span>Industry Talent Markets</span>
              </a>
              <a routerLink="/cv-builder" routerLinkActive="active" class="nav-link">
                <span>ATS CV Studio</span>
              </a>
              <a routerLink="/prep" routerLinkActive="active" class="nav-link">
                <span>AI Interview Prep</span>
              </a>
              <a routerLink="/interviews" routerLinkActive="active" class="nav-link">
                <span>My Interviews</span>
                @if (store.interviewCount()) {
                  <span class="badge badge-slate">{{ store.interviewCount() }}</span>
                }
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
              @if (store.hasFeature('cv_studio')) {
                <a routerLink="/cv-builder" routerLinkActive="active" class="nav-link"><span>ATS CV Studio</span></a>
              }
              @if (store.hasFeature('ai_interview_prep')) {
                <a routerLink="/prep" routerLinkActive="active" class="nav-link"><span>AI Interview Prep</span></a>
              }
              @if (store.hasFeature('markets')) {
                <a routerLink="/markets" routerLinkActive="active" class="nav-link"><span>Industry Talent Markets</span></a>
              }
              @if (store.hasFeature('naukri')) {
                <div class="nav-group">
                  <button
                    type="button"
                    class="nav-link nav-toggle"
                    [class.active]="isAutoApplyRoute()"
                    [attr.aria-expanded]="autoApplyExpanded()"
                    (click)="toggleAutoApply()"
                  >
                    <span>Naukri</span>
                    <span class="nav-right">
                      <span class="badge badge-slate">3</span>
                      <span class="chev" [class.chev-open]="autoApplyExpanded()">▸</span>
                    </span>
                  </button>
                  <div class="sub-nav-collapse" [class.open]="autoApplyExpanded()">
                    <div class="sub-nav-inner">
                      <div class="sub-nav">
                        <a routerLink="/naukri" routerLinkActive="active" [routerLinkActiveOptions]="{ exact: true }" class="sub-nav-link">Apply Queue</a>
                        <a routerLink="/naukri/invite" routerLinkActive="active" class="sub-nav-link">Invite Candidates</a>
                        <a routerLink="/naukri/onboarding" routerLinkActive="active" class="sub-nav-link">Portal Onboarding</a>
                      </div>
                    </div>
                  </div>
                </div>
                <div class="nav-group">
                  <button
                    type="button"
                    class="nav-link nav-toggle"
                    [class.active]="isChannelRoute('/indeed')"
                    [attr.aria-expanded]="copilotExpanded()"
                    (click)="copilotExpanded.set(!copilotExpanded())"
                  >
                    <span>Indeed</span>
                    <span class="nav-right">
                      <span class="badge badge-slate">3</span>
                      <span class="chev" [class.chev-open]="copilotExpanded()">▸</span>
                    </span>
                  </button>
                  <div class="sub-nav-collapse" [class.open]="copilotExpanded()">
                    <div class="sub-nav-inner">
                      <div class="sub-nav">
                        <a routerLink="/indeed" routerLinkActive="active" [routerLinkActiveOptions]="{ exact: true }" class="sub-nav-link">Apply Queue</a>
                        <a routerLink="/indeed/invite" routerLinkActive="active" class="sub-nav-link">Invite Candidates</a>
                        <a routerLink="/indeed/onboarding" routerLinkActive="active" class="sub-nav-link">Portal Onboarding</a>
                      </div>
                    </div>
                  </div>
                </div>
                <div class="nav-group">
                  <button
                    type="button"
                    class="nav-link nav-toggle"
                    [class.active]="isChannelRoute('/shine')"
                    [attr.aria-expanded]="fasttrackExpanded()"
                    (click)="fasttrackExpanded.set(!fasttrackExpanded())"
                  >
                    <span>Shine</span>
                    <span class="nav-right">
                      <span class="badge badge-slate">3</span>
                      <span class="chev" [class.chev-open]="fasttrackExpanded()">▸</span>
                    </span>
                  </button>
                  <div class="sub-nav-collapse" [class.open]="fasttrackExpanded()">
                    <div class="sub-nav-inner">
                      <div class="sub-nav">
                        <a routerLink="/shine" routerLinkActive="active" [routerLinkActiveOptions]="{ exact: true }" class="sub-nav-link">Apply Queue</a>
                        <a routerLink="/shine/invite" routerLinkActive="active" class="sub-nav-link">Invite Candidates</a>
                        <a routerLink="/shine/onboarding" routerLinkActive="active" class="sub-nav-link">Portal Onboarding</a>
                      </div>
                    </div>
                  </div>
                </div>
              }
              @if (store.hasFeature('interviews')) {
                <a routerLink="/interviews" routerLinkActive="active" class="nav-link">
                  <span>Interviews</span>
                  @if (store.interviewCount()) {
                    <span class="badge badge-slate">{{ store.interviewCount() }}</span>
                  }
                </a>
              }
              @if (store.hasFeature('offers_fees')) {
                <a routerLink="/offers" routerLinkActive="active" class="nav-link"><span>Offers &amp; Fees</span></a>
              }
              @if (store.hasFeature('batches_outcomes')) {
                <a routerLink="/batches" routerLinkActive="active" class="nav-link"><span>Batches &amp; Outcomes</span></a>
              }
              @if (store.hasFeature('insights')) {
                <a routerLink="/insights" routerLinkActive="active" class="nav-link"><span>Insights</span></a>
              }
              <a routerLink="/logs" routerLinkActive="active" class="nav-link">
                <span>All Logs</span>
                <span class="badge badge-slate">{{ store.logCount() }}</span>
              </a>
              @if (
                store.hasFeature('candidate_alerts') ||
                store.hasFeature('team_permissions') ||
                store.hasFeature('billing_credits') ||
                store.hasFeature('white_label')
              ) {
                <div class="nav-divider">WORKSPACE</div>
              }
              @if (store.hasFeature('candidate_alerts')) {
                <a routerLink="/alerts" routerLinkActive="active" class="nav-link"><span>Candidate Alerts</span></a>
              }
              @if (store.hasFeature('team_permissions')) {
                <a routerLink="/team" routerLinkActive="active" class="nav-link"><span>Team &amp; Permissions</span></a>
              }
              @if (store.hasFeature('billing_credits')) {
                <a routerLink="/billing" routerLinkActive="active" class="nav-link"><span>Billing &amp; Credits</span></a>
              }
              @if (store.hasFeature('white_label')) {
                <a routerLink="/branding" routerLinkActive="active" class="nav-link"><span>White-Label</span></a>
              }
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
              Adding new candidates and generating new invite links are disabled until Platform Super Admin approves a seat top-up.
            </div>
          }
          <router-outlet />
        </main>
      </div>
    } @else {
      <div class="login-wrap"><div class="muted">Loading AutoShortlist v2...</div></div>
    }

    @if (rechargeModalOpen()) {
      <div class="modal-backdrop" (click)="rechargeModalOpen.set(false)">
        <form class="modal-box" (click)="$event.stopPropagation()" (ngSubmit)="submitRechargeRequest()">
          <div class="modal-head">
            <h3>Request AI Token Recharge</h3>
            <button type="button" class="btn btn-sm" (click)="rechargeModalOpen.set(false)">Close</button>
          </div>
          <div class="modal-body">
            <p class="muted" style="margin:0;font-size:12.5px">
              Send a recharge request directly to Platform Super Admin. Once approved, tokens are credited immediately.
            </p>
            <div class="plan-chips">
              @for (amt of [250000, 500000, 1000000, 2500000]; track amt) {
                <button
                  type="button"
                  class="plan-chip"
                  [class.active]="rechargeTokens() === amt"
                  (click)="rechargeTokens.set(amt)"
                >
                  +{{ formatCompact(amt) }}
                </button>
              }
            </div>
            <label class="field">
              <span>Requested AI Tokens</span>
              <input
                type="number"
                name="rechargeTokens"
                min="10000"
                step="50000"
                [ngModel]="rechargeTokens()"
                (ngModelChange)="rechargeTokens.set(+$event)"
                required
              />
            </label>
            <label class="field">
              <span>Note for Super Admin (optional)</span>
              <input
                type="text"
                name="rechargeNote"
                placeholder="e.g. New batch onboarding / Global CV tailoring"
                [ngModel]="rechargeNote()"
                (ngModelChange)="rechargeNote.set($event)"
              />
            </label>
            <button type="submit" class="btn btn-accent login-btn" [disabled]="submittingReq()">
              {{ submittingReq() ? 'Sending Request…' : 'Send Recharge Request to Super Admin' }}
            </button>
          </div>
        </form>
      </div>
    }

    @if (seatModalOpen()) {
      <div class="modal-backdrop" (click)="seatModalOpen.set(false)">
        <form class="modal-box" (click)="$event.stopPropagation()" (ngSubmit)="submitSeatRequest()">
          <div class="modal-head">
            <h3>Request Candidate Seat Top-Up</h3>
            <button type="button" class="btn btn-sm" (click)="seatModalOpen.set(false)">Close</button>
          </div>
          <div class="modal-body">
            <p class="muted" style="margin:0;font-size:12.5px">
              Current quota: <strong>{{ store.createdCandidates() }} / {{ store.maxCandidates() }}</strong> seats used.
            </p>
            <div class="plan-chips">
              @for (cnt of [10, 25, 50, 100]; track cnt) {
                <button
                  type="button"
                  class="plan-chip"
                  [class.active]="seatTopupCount() === cnt"
                  (click)="seatTopupCount.set(cnt)"
                >
                  +{{ cnt }} seats
                </button>
              }
            </div>
            <label class="field">
              <span>Additional Seats Needed</span>
              <input
                type="number"
                name="seatTopupCount"
                min="1"
                max="500"
                [ngModel]="seatTopupCount()"
                (ngModelChange)="seatTopupCount.set(+$event)"
                required
              />
            </label>
            <label class="field">
              <span>Note for Super Admin (optional)</span>
              <input
                type="text"
                name="seatTopupNote"
                placeholder="e.g. Adding Batch 14 students"
                [ngModel]="seatTopupNote()"
                (ngModelChange)="seatTopupNote.set($event)"
              />
            </label>
            <button type="submit" class="btn btn-accent login-btn" [disabled]="submittingReq()">
              {{ submittingReq() ? 'Sending Request…' : 'Send Seat Top-Up Request' }}
            </button>
          </div>
        </form>
      </div>
    }

    @if (store.toast()) {
      <div class="toast">{{ store.toast() }}</div>
    }
  `,
  styles: [`
    .shell-layout { display: grid; grid-template-columns: 244px 1fr; min-height: 100vh; }
    .sidebar { background: #fff; border-right: 1px solid #e2e8f0; padding: 20px 14px; display: flex; flex-direction: column; gap: 18px; position: sticky; top: 0; height: 100vh; overflow-y: auto; }
    .brand { display: flex; align-items: center; gap: 10px; }
    .brand-badge { width: 34px; height: 34px; border-radius: 9px; background: linear-gradient(135deg, #ea580c, #c2410c); color: #fff; font-weight: 700; font-size: 13px; display: grid; place-items: center; flex-shrink: 0; }
    .brand h1 { font-size: 15px; font-weight: 700; color: #0f172a; margin: 0; }
    .nav { display: flex; flex-direction: column; gap: 4px; }
    .nav-divider { font-size: 10px; font-weight: 700; color: #94a3b8; letter-spacing: 0.06em; padding: 10px 11px 2px; }
    .nav-link { display: flex; justify-content: space-between; align-items: center; padding: 9px 12px; border-radius: 8px; text-decoration: none; color: #475569; font-size: 13px; font-weight: 500; border: 1px solid transparent; }
    .nav-link:hover { background: #f1f5f9; color: #0f172a; }
    .nav-link.active { background: #fff7ed; border-color: #fed7aa; color: #c2410c; font-weight: 600; }
    .nav-toggle { width: 100%; background: transparent; cursor: pointer; font-family: inherit; text-align: left; }
    .nav-right { display: inline-flex; align-items: center; gap: 6px; }
    .chev { font-size: 11px; color: #64748b; display: inline-block; transition: transform 220ms cubic-bezier(0.4, 0, 0.2, 1); }
    .chev.chev-open { transform: rotate(90deg); }
    .sub-nav-collapse { display: grid; grid-template-rows: 0fr; opacity: 0; transition: grid-template-rows 220ms cubic-bezier(0.4, 0, 0.2, 1), opacity 180ms ease; }
    .sub-nav-collapse.open { grid-template-rows: 1fr; opacity: 1; }
    .sub-nav-inner { overflow: hidden; }
    .nav-group { display: flex; flex-direction: column; gap: 2px; }
    .sub-nav { display: flex; flex-direction: column; gap: 2px; padding-left: 14px; margin-left: 10px; border-left: 2px solid #f1f5f9; margin-bottom: 4px; }
    .sub-nav-link { display: flex; align-items: center; padding: 6px 10px; border-radius: 7px; text-decoration: none; color: #64748b; font-size: 12.2px; font-weight: 500; }
    .sub-nav-link:hover { background: #f1f5f9; color: #0f172a; }
    .sub-nav-link.active { background: #fff7ed; color: #c2410c; font-weight: 600; }
    .side-foot { margin-top: auto; display: flex; flex-direction: column; gap: 8px; padding-top: 12px; border-top: 1px solid #e2e8f0; }
    .user-email { font-size: 11.5px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .main { padding: 24px 28px; max-width: 1400px; width: 100%; min-width: 0; box-sizing: border-box; overflow-x: hidden; }
    .quota-strip { display: grid; grid-template-columns: repeat(auto-fit, minmax(290px, 1fr)); gap: 12px; margin-bottom: 16px; }
    .quota-card { background: #fff; border: 1px solid #e2e8f0; border-radius: 12px; padding: 13px 16px; display: flex; flex-direction: column; gap: 8px; }
    .quota-card.seat-warn { background: #fffbeb; border-color: #fde68a; }
    .quota-card.seat-full { background: #fef2f2; border-color: #fecaca; }
    .quota-top { display: flex; justify-content: space-between; align-items: center; gap: 8px; flex-wrap: wrap; }
    .quota-title-row { display: flex; align-items: center; gap: 7px; }
    .quota-big { display: flex; align-items: baseline; flex-wrap: wrap; gap: 6px; font-size: 12.5px; color: #334155; }
    .quota-big strong { font-size: 20px; font-weight: 700; color: #0f172a; }
    .quota-big .seat-left { margin-left: auto; font-size: 12px; }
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
    .card-req-btn { width: 100%; border: 1px solid #cbd5e1; background: #fff; color: #334155; border-radius: 7px; padding: 5px 8px; font-size: 11.5px; font-weight: 600; cursor: pointer; text-align: center; margin-top: 2px; }
    .card-req-btn:hover { background: #f1f5f9; border-color: #94a3b8; }
    .card-req-accent { border-color: #fed7aa; background: #fff7ed; color: #c2410c; }
    .card-req-accent:hover { background: #ffedd5; border-color: #fb923c; }
    .modal-backdrop { position: fixed; inset: 0; background: rgba(15,23,42,0.45); backdrop-filter: blur(4px); display: flex; align-items: center; justify-content: center; padding: 20px; z-index: 1500; }
    .modal-box { background: #fff; border: 1px solid #e2e8f0; border-radius: 14px; width: min(440px, 100%); overflow: hidden; box-shadow: 0 20px 50px rgba(15,23,42,0.2); }
    .modal-head { display: flex; justify-content: space-between; align-items: center; gap: 10px; padding: 14px 18px; border-bottom: 1px solid #e2e8f0; }
    .modal-head h3 { margin: 0; font-size: 15px; color: #0f172a; }
    .modal-body { padding: 16px 18px; display: flex; flex-direction: column; gap: 12px; }
    .plan-chips { display: flex; flex-wrap: wrap; gap: 6px; }
    .plan-chip { border: 1px solid #cbd5e1; background: #f8fafc; color: #334155; border-radius: 999px; padding: 5px 11px; font-size: 12px; font-weight: 600; cursor: pointer; }
    .plan-chip.active { border-color: #ea580c; background: #fff7ed; color: #c2410c; }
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
  readonly autoApplyExpanded = signal(false);
  readonly copilotExpanded = signal(false);
  readonly fasttrackExpanded = signal(false);

  isAutoApplyRoute(): boolean {
    return this.router.url.startsWith('/naukri') || this.router.url.startsWith('/autopilot');
  }

  isChannelRoute(prefix: string): boolean {
    return this.router.url.startsWith(prefix);
  }

  toggleAutoApply(): void {
    this.autoApplyExpanded.update((v) => !v);
  }

  readonly rechargeModalOpen = signal(false);
  readonly rechargeTokens = signal(500000);
  readonly rechargeNote = signal('');
  readonly seatModalOpen = signal(false);
  readonly seatTopupCount = signal(25);
  readonly seatTopupNote = signal('');
  readonly submittingReq = signal(false);

  formatCompact(n: number): string {
    if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(n % 1_000_000 === 0 ? 0 : 1)}M`;
    if (n >= 1_000) return `${Math.round(n / 1_000)}K`;
    return String(n);
  }

  openRechargeModal(): void {
    this.rechargeTokens.set(this.store.isPersonalUser() ? 250000 : 500000);
    this.rechargeNote.set('');
    this.rechargeModalOpen.set(true);
  }

  openSeatModal(): void {
    this.seatTopupCount.set(25);
    this.seatTopupNote.set('');
    this.seatModalOpen.set(true);
  }

  async submitRechargeRequest(): Promise<void> {
    if (this.rechargeTokens() <= 0) return;
    this.submittingReq.set(true);
    try {
      await this.store.requestTokenRecharge(this.rechargeTokens(), this.rechargeNote().trim());
      this.rechargeModalOpen.set(false);
    } catch (err) {
      this.store.showToast(err instanceof Error ? err.message : 'Recharge request failed');
    } finally {
      this.submittingReq.set(false);
    }
  }

  async submitSeatRequest(): Promise<void> {
    if (this.seatTopupCount() <= 0) return;
    this.submittingReq.set(true);
    try {
      await this.store.requestSeatTopup(this.seatTopupCount(), this.seatTopupNote().trim());
      this.seatModalOpen.set(false);
    } catch (err) {
      this.store.showToast(err instanceof Error ? err.message : 'Seat top-up request failed');
    } finally {
      this.submittingReq.set(false);
    }
  }

  headerTitle(): string {
    if (this.store.isFatherAdmin()) return 'AutoShortlist';
    if (this.store.isPersonalUser()) return this.store.personalCandidate()?.locked_full_name || 'My Career';
    return this.store.institute()?.name || 'Institute';
  }

  roleBadge(): string {
    if (this.store.isFatherAdmin()) return 'Super Admin Console';
    if (this.store.isPersonalUser()) return 'Candidate Console';
    return 'Organization Console';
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
    if (this.store.isFatherAdmin() && (url === '/' || url === '/auto-apply' || url === '/naukri' || url === '/candidate' || url === '/personal')) {
      this.router.navigateByUrl('/super-admin');
    } else if (this.store.isPersonalUser() && !['/candidate', '/markets', '/cv-builder', '/prep', '/interviews', '/insights', '/logs'].some((p) => url.startsWith(p))) {
      this.router.navigateByUrl('/candidate');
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

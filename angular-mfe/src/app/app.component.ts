/**
 * ============================================================================
 * Angular Host Shell (`app.component.ts`)
 * ============================================================================
 * SYNTAX: Standalone root shell with `RouterOutlet`, `RouterLinkActive`, and
 * signal-driven auth + TOTP 2FA verification.
 * BUSINESS LOGIC:
 * - Verifies session on startup via `InstituteStore.checkSession()`.
 * - Routes Super Admin -> `/super-admin`, Candidate -> `/candidate`, and
 *   Organization Admin -> `/candidates` / `/naukri` with live trial & quota banners.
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
            <div class="brand-badge">JS</div>
            <div>
              <h1>JobScout</h1>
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
          @if (totpRequired()) {
            <label class="field">
              <span>2FA Authenticator Code (6 digits)</span>
              <input
                type="text"
                name="totpCode"
                inputmode="numeric"
                maxlength="6"
                placeholder="123456"
                [ngModel]="totpCode()"
                (ngModelChange)="totpCode.set($event)"
                required
              />
            </label>
          }
          @if (loginError()) {
            <div class="err-box">{{ loginError() }}</div>
          }
          <button type="submit" class="btn btn-accent login-btn" [disabled]="signingIn()">
            {{ signingIn() ? 'Signing in…' : (totpRequired() ? 'Verify 2FA & Sign In' : 'Sign In') }}
          </button>
        </form>
      </div>
    } @else if (store.authenticated() === true) {
      <div class="shell-layout">
        <aside class="sidebar">
          <div class="brand">
            <div class="brand-badge" [style.background]="store.orgBranding()?.accentColor || null">JS</div>
            <div>
              <h1>{{ store.orgBranding()?.brandName || headerTitle() }}</h1>
              <p class="muted">{{ roleBadge() }}</p>
            </div>
          </div>

          <nav class="nav">
            @if (store.isFatherAdmin()) {
              <div class="nav-divider" style="margin-top:0;padding-top:4px">EXECUTIVE</div>
              <a routerLink="/super-admin" routerLinkActive="active" [routerLinkActiveOptions]="{ exact: true }" class="nav-link">
                <span>Analytics &amp; Charts</span>
              </a>
              <a routerLink="/super-admin/leads" routerLinkActive="active" class="nav-link">
                <span>Enquiries &amp; Leads</span>
              </a>
              <a routerLink="/super-admin/requests" routerLinkActive="active" class="nav-link">
                <span>Recharge &amp; Seats</span>
                @if (store.rechargeRequests().length + store.seatTopupRequests().length > 0) {
                  <span class="badge badge-amber">{{ store.rechargeRequests().length + store.seatTopupRequests().length }}</span>
                }
              </a>

              <div class="nav-divider">TENANTS &amp; ACCESS</div>
              <a routerLink="/super-admin/organizations" routerLinkActive="active" class="nav-link">
                <span>Organizations</span>
                <span class="badge badge-slate">{{ store.instituteCount() }}</span>
              </a>
              <a routerLink="/super-admin/direct-candidates" routerLinkActive="active" class="nav-link">
                <span>Direct Candidates</span>
                <span class="badge badge-slate">{{ store.fatherSummary()?.individualCandidates || 0 }}</span>
              </a>
              <a routerLink="/super-admin/feature-matrix" routerLinkActive="active" class="nav-link">
                <span>Feature Matrix</span>
              </a>

              <div class="nav-divider">PLATFORM</div>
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
              <a routerLink="/candidate" routerLinkActive="active" [routerLinkActiveOptions]="{ exact: true }" class="nav-link">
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
              <div class="nav-divider">WORKSPACE</div>
              <a routerLink="/candidate/usage" routerLinkActive="active" class="nav-link">
                <span>Seats &amp; Token Usage</span>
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
                      <span class="badge badge-slate">{{ store.candidateCount() }}</span>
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
                      <span class="badge badge-slate">{{ store.candidateCount() }}</span>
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
                      <span class="badge badge-slate">{{ store.candidateCount() }}</span>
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
              <div class="nav-divider">WORKSPACE</div>
              <a routerLink="/billing" routerLinkActive="active" class="nav-link">
                <span>Seats &amp; Token Usage</span>
              </a>
              @if (store.hasFeature('candidate_alerts')) {
                <a routerLink="/alerts" routerLinkActive="active" class="nav-link"><span>Candidate Alerts</span></a>
              }
              @if (store.hasFeature('team_permissions')) {
                <a routerLink="/team" routerLinkActive="active" class="nav-link"><span>Team &amp; Permissions</span></a>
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
          @if (store.isInstituteAdmin() && store.isTrialExpired()) {
            <div class="limit-banner">
              <strong>7-Day Free Pilot Expired:</strong>
              Portal automation and adding new candidates are paused. Contact Super Admin or visit
              <a routerLink="/billing" style="color:inherit;text-decoration:underline;font-weight:700">Seats &amp; Token Usage</a>
              to upgrade to a paid plan.
            </div>
          } @else if (store.isInstituteAdmin() && store.isTrialActive()) {
            <div class="trial-banner">
              <span>
                <strong>7-Day Free Pilot Active</strong> &mdash; {{ store.trialDaysLeft() }} day(s) remaining
                (ends {{ store.trialEndsAt() | date: 'mediumDate' }})
              </span>
              <a routerLink="/billing" class="btn btn-sm btn-accent">View Usage &amp; Upgrade</a>
            </div>
          }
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
      <div class="login-wrap"><div class="muted">Loading JobScout...</div></div>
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
    .shell-layout { display: grid; grid-template-columns: 252px 1fr; min-height: 100vh; }
    .sidebar { background: linear-gradient(180deg, rgba(255,255,255,0.82), rgba(255,255,255,0.66)); backdrop-filter: blur(32px) saturate(180%); -webkit-backdrop-filter: blur(32px) saturate(180%); border-right: 1px solid rgba(15, 23, 42, 0.08); padding: 22px 14px; display: flex; flex-direction: column; gap: 18px; position: sticky; top: 0; height: 100vh; overflow-y: auto; }
    .brand { display: flex; align-items: center; gap: 10px; padding: 0 4px; }
    .brand-badge { width: 36px; height: 36px; border-radius: 11px; background: linear-gradient(145deg, #0f172a, #1e293b); color: #fff; font-weight: 800; font-size: 13.5px; letter-spacing: -0.02em; display: grid; place-items: center; flex-shrink: 0; box-shadow: inset 0 1px 0 rgba(255,255,255,0.22), 0 6px 14px rgba(15,23,42,0.18); }
    .brand h1 { font-size: 16px; font-weight: 800; letter-spacing: -0.02em; color: #0b0f19; margin: 0; }
    .nav { display: flex; flex-direction: column; gap: 2px; }
    .nav-divider { font-size: 10px; font-weight: 800; color: #94a3b8; letter-spacing: 0.07em; padding: 10px 12px 3px; }
    .nav-link { display: flex; justify-content: space-between; align-items: center; padding: 8px 12px; border-radius: 10px; text-decoration: none; color: #475569; font-size: 13px; font-weight: 600; border: 1px solid transparent; transition: all 150ms ease; }
    .nav-link:hover { background: rgba(15, 23, 42, 0.05); color: #0b0f19; }
    .nav-link.active { background: rgba(0, 113, 227, 0.1); border-color: rgba(0, 113, 227, 0.2); color: #005bb5; font-weight: 700; }
    .nav-toggle { width: 100%; background: transparent; cursor: pointer; font-family: inherit; text-align: left; }
    .nav-right { display: inline-flex; align-items: center; gap: 6px; }
    .chev { font-size: 11px; color: #64748b; display: inline-block; transition: transform 220ms cubic-bezier(0.4, 0, 0.2, 1); }
    .chev.chev-open { transform: rotate(90deg); }
    .sub-nav-collapse { display: grid; grid-template-rows: 0fr; opacity: 0; transition: grid-template-rows 220ms cubic-bezier(0.4, 0, 0.2, 1), opacity 180ms ease; }
    .sub-nav-collapse.open { grid-template-rows: 1fr; opacity: 1; }
    .sub-nav-inner { overflow: hidden; }
    .nav-group { display: flex; flex-direction: column; gap: 2px; }
    .sub-nav { display: flex; flex-direction: column; gap: 2px; padding-left: 14px; margin-left: 11px; border-left: 2px solid rgba(15, 23, 42, 0.08); margin-bottom: 4px; }
    .sub-nav-link { display: flex; align-items: center; padding: 6px 10px; border-radius: 8px; text-decoration: none; color: #64748b; font-size: 12.4px; font-weight: 500; transition: all 140ms ease; }
    .sub-nav-link:hover { background: rgba(15, 23, 42, 0.05); color: #0b0f19; }
    .sub-nav-link.active { background: rgba(0, 113, 227, 0.1); color: #005bb5; font-weight: 700; }
    .side-foot { margin-top: auto; display: flex; flex-direction: column; gap: 8px; padding-top: 14px; border-top: 1px solid rgba(15, 23, 42, 0.08); }
    .user-email { font-size: 11.5px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .main { padding: 26px 30px; max-width: 1440px; width: 100%; min-width: 0; box-sizing: border-box; overflow-x: hidden; }
    .modal-backdrop { position: fixed; inset: 0; background: rgba(15,23,42,0.4); backdrop-filter: blur(8px); display: flex; align-items: center; justify-content: center; padding: 20px; z-index: 1500; }
    .modal-box { background: linear-gradient(145deg, rgba(255,255,255,0.95), rgba(255,255,255,0.84)); backdrop-filter: blur(32px); border: 1px solid rgba(255,255,255,0.92); outline: 1px solid rgba(15,23,42,0.08); border-radius: 20px; width: min(440px, 100%); overflow: hidden; box-shadow: 0 24px 60px rgba(15,23,42,0.22); }
    .modal-head { display: flex; justify-content: space-between; align-items: center; gap: 10px; padding: 16px 20px; border-bottom: 1px solid rgba(15,23,42,0.08); }
    .modal-head h3 { margin: 0; font-size: 15.5px; font-weight: 800; color: #0b0f19; }
    .modal-body { padding: 18px 20px; display: flex; flex-direction: column; gap: 14px; }
    .plan-chips { display: flex; flex-wrap: wrap; gap: 6px; }
    .plan-chip { border: 1px solid rgba(15,23,42,0.12); background: rgba(255,255,255,0.8); color: #334155; border-radius: 999px; padding: 6px 12px; font-size: 12px; font-weight: 700; cursor: pointer; }
    .plan-chip.active { border-color: #0071e3; background: rgba(0, 113, 227, 0.1); color: #005bb5; }
    .limit-banner { margin-bottom: 16px; padding: 11px 14px; border-radius: 12px; background: rgba(254, 242, 242, 0.92); border: 1px solid #fecaca; color: #991b1b; font-size: 12.5px; }
    .trial-banner { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 10px; margin-bottom: 16px; padding: 10px 14px; border-radius: 12px; background: rgba(239, 246, 255, 0.92); border: 1px solid rgba(0, 113, 227, 0.25); color: #1e3a8a; font-size: 12.5px; }
    .login-wrap { min-height: 100vh; display: grid; place-items: center; padding: 24px; }
    .login-card { width: min(420px, 100%); padding: 32px 30px; border-radius: 24px; display: flex; flex-direction: column; gap: 16px; }
    .field { display: flex; flex-direction: column; gap: 6px; font-size: 12.8px; font-weight: 700; color: #0b0f19; }
    .login-btn { width: 100%; justify-content: center; height: 42px; border-radius: 12px; font-size: 14px; font-weight: 700; margin-top: 4px; }
    .err-box { background: rgba(254, 242, 242, 0.95); color: #b91c1c; border: 1px solid #fecaca; border-radius: 10px; padding: 10px 12px; font-size: 12.8px; font-weight: 600; }
    .toast { position: fixed; top: 20px; right: 20px; background: linear-gradient(145deg, rgba(255,255,255,0.95), rgba(255,255,255,0.82)); backdrop-filter: blur(28px); border: 1px solid rgba(255,255,255,0.92); outline: 1px solid rgba(15,23,42,0.08); border-left: 4px solid #0071e3; border-radius: 14px; padding: 12px 18px; font-size: 13px; font-weight: 700; color: #0b0f19; box-shadow: 0 18px 40px rgba(15,23,42,0.14); z-index: 2000; }
  `],
})
export class AppComponent implements OnInit {
  readonly store = inject(InstituteStore);
  private readonly router = inject(Router);
  readonly email = signal('');
  readonly password = signal('');
  readonly totpCode = signal('');
  readonly totpRequired = signal(false);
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
    if (this.store.isFatherAdmin()) return 'JobScout';
    if (this.store.isPersonalUser()) return this.store.personalCandidate()?.locked_full_name || 'My Career';
    return this.store.institute()?.name || 'Institute';
  }

  roleBadge(): string {
    if (this.store.isFatherAdmin()) return 'Super Admin Console';
    if (this.store.isPersonalUser()) {
      return this.store.personalCandidate()?.institute_id
        ? 'Institute Candidate Portal'
        : 'Direct Candidate Portal';
    }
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
      const res = await this.store.login(this.email().trim(), this.password(), this.totpCode().trim());
      if (res?.requiresTotp) {
        this.totpRequired.set(true);
        return;
      }
      this.totpRequired.set(false);
      this.totpCode.set('');
      await this.router.navigateByUrl(this.store.defaultRoute());
    } catch (err) {
      this.loginError.set(err instanceof Error ? err.message : 'Login failed');
    } finally {
      this.signingIn.set(false);
    }
  }
}

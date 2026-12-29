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
import { NavigationEnd, Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { filter } from 'rxjs/operators';
import { InstituteStore } from '@mfe/shared-api';
import { NotificationBellComponent } from './shared/notification-bell.component';

@Component({
  selector: 'as-root',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterOutlet, RouterLink, RouterLinkActive, NotificationBellComponent],
  template: `
    @if (store.authenticated() === false && isPublicCareersRoute()) {
      <div class="shell-layout embed-mode">
        <main class="main"><router-outlet /></main>
      </div>
    } @else if (store.authenticated() === false) {
      <div class="login-wrap">
        <div class="saas-card login-card">
          <div class="brand">
            <div class="brand-badge">JS</div>
            <div>
              <h1>JobScout</h1>
              <p class="muted">Secure Login Required &middot; All Portals &amp; Links Protected</p>
            </div>
          </div>

          @if (pendingReturnUrl()) {
            <div class="return-pill">
              Sign in to continue to <code>{{ pendingReturnUrl() }}</code>
            </div>
          }

          <form class="auth-form" (ngSubmit)="doLogin()">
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
      </div>
    } @else if (store.authenticated() === true) {
      <div class="shell-layout" [class.embed-mode]="isEmbedMode()">
        @if (!isEmbedMode()) {
        <aside class="sidebar">
          <div class="brand">
            <div class="brand-badge" [style.background]="store.orgBranding()?.accentColor || null">JS</div>
            <div>
              <h1>{{ store.orgBranding()?.brandName || headerTitle() }}</h1>
              <p class="muted">{{ roleBadge() }}</p>
            </div>
          </div>

          <div style="margin: 10px 0 6px">
            <js-notification-bell />
          </div>

          <nav class="nav">
            @if (store.isFatherAdmin()) {
              <div class="nav-divider" style="margin-top:0;padding-top:4px">EXECUTIVE</div>
              <a routerLink="/super-admin" routerLinkActive="active" [routerLinkActiveOptions]="{ exact: true }" class="nav-link">
                <span>Analytics &amp; Charts</span>
              </a>
              <a routerLink="/super-admin/realpay" routerLinkActive="active" class="nav-link">
                <span>RealPay &amp; Subscriptions</span>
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
              <a routerLink="/super-admin/employers" routerLinkActive="active" class="nav-link">
                <span>Employers</span>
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
            } @else if (store.isEmployerUser()) {
              <div class="nav-divider" style="margin-top:0;padding-top:4px">EMPLOYER HIRING</div>
              <a routerLink="/employer" routerLinkActive="active" [routerLinkActiveOptions]="{ exact: true }" class="nav-link">
                <span>Verified Talent Pool</span>
              </a>
              <a routerLink="/employer/jobs" routerLinkActive="active" class="nav-link">
                <span>Direct Jobs &amp; Drives</span>
              </a>
              <a routerLink="/employer/interviews" routerLinkActive="active" class="nav-link">
                <span>Interview Pipeline</span>
              </a>
              <a routerLink="/employer/assessments" routerLinkActive="active" class="nav-link">
                <span>L1 Assessments</span>
              </a>
              <a routerLink="/employer/careers" routerLinkActive="active" class="nav-link">
                <span>Careers Portal &amp; Embed</span>
              </a>
              <a routerLink="/employer/matches" routerLinkActive="active" class="nav-link">
                <span>Recruiter Swipe &amp; Chat</span>
              </a>
            } @else if (store.isPersonalUser()) {
              <a routerLink="/candidate" routerLinkActive="active" [routerLinkActiveOptions]="{ exact: true }" class="nav-link">
                <span>My Dashboard</span>
              </a>
              <a routerLink="/markets" routerLinkActive="active" class="nav-link">
                <span>Industry Talent Markets</span>
              </a>
              <a routerLink="/swipe" routerLinkActive="active" class="nav-link">
                <span>RealPay Swipe Deck</span>
              </a>
              <a routerLink="/importer" routerLinkActive="active" class="nav-link">
                <span>Direct-to-HR Jobs</span>
              </a>
              @if (hasMatchesAccess()) {
                <a routerLink="/matches" routerLinkActive="active" class="nav-link">
                  <span>Matches &amp; Chat</span>
                </a>
              }
              <a routerLink="/cv-builder" routerLinkActive="active" class="nav-link">
                <span>ATS CV Studio</span>
              </a>
              @if (hasPrepAccess()) {
                <a routerLink="/prep" routerLinkActive="active" class="nav-link">
                  <span>AI Interview Prep</span>
                </a>
              }
              <div class="nav-divider">JOB CHANNELS</div>
              @if (hasPortal('naukri')) {
              <div class="nav-group">
                <button
                  type="button"
                  class="nav-link nav-toggle"
                  [class.active]="isAutoApplyRoute()"
                  [attr.aria-expanded]="autoApplyExpanded()"
                  (click)="toggleAutoApply()"
                >
                  <span>Naukri</span>
                  <span class="chev" [class.chev-open]="autoApplyExpanded()">▸</span>
                </button>
                <div class="sub-nav-collapse" [class.open]="autoApplyExpanded()">
                  <div class="sub-nav-inner">
                    <div class="sub-nav">
                      <a routerLink="/naukri" routerLinkActive="active" [routerLinkActiveOptions]="{ exact: true }" class="sub-nav-link">Apply Queue</a>
                      <a routerLink="/naukri/onboarding" routerLinkActive="active" class="sub-nav-link">Portal Onboarding</a>
                    </div>
                  </div>
                </div>
              </div>
              }
              @if (hasPortal('indeed')) {
              <div class="nav-group">
                <button
                  type="button"
                  class="nav-link nav-toggle"
                  [class.active]="isChannelRoute('/indeed')"
                  [attr.aria-expanded]="copilotExpanded()"
                  (click)="copilotExpanded.set(!copilotExpanded())"
                >
                  <span>Indeed</span>
                  <span class="chev" [class.chev-open]="copilotExpanded()">▸</span>
                </button>
                <div class="sub-nav-collapse" [class.open]="copilotExpanded()">
                  <div class="sub-nav-inner">
                    <div class="sub-nav">
                      <a routerLink="/indeed" routerLinkActive="active" [routerLinkActiveOptions]="{ exact: true }" class="sub-nav-link">Apply Queue</a>
                      <a routerLink="/indeed/onboarding" routerLinkActive="active" class="sub-nav-link">Portal Onboarding</a>
                    </div>
                  </div>
                </div>
              </div>
              }
              @if (hasPortal('shine')) {
              <div class="nav-group">
                <button
                  type="button"
                  class="nav-link nav-toggle"
                  [class.active]="isChannelRoute('/shine')"
                  [attr.aria-expanded]="fasttrackExpanded()"
                  (click)="fasttrackExpanded.set(!fasttrackExpanded())"
                >
                  <span>Shine</span>
                  <span class="chev" [class.chev-open]="fasttrackExpanded()">▸</span>
                </button>
                <div class="sub-nav-collapse" [class.open]="fasttrackExpanded()">
                  <div class="sub-nav-inner">
                    <div class="sub-nav">
                      <a routerLink="/shine" routerLinkActive="active" [routerLinkActiveOptions]="{ exact: true }" class="sub-nav-link">Apply Queue</a>
                      <a routerLink="/shine/onboarding" routerLinkActive="active" class="sub-nav-link">Portal Onboarding</a>
                    </div>
                  </div>
                </div>
              </div>
              }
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
              @if (!isInstituteStudent()) {
                <div class="nav-divider">WORKSPACE</div>
                <a routerLink="/candidate/usage" routerLinkActive="active" class="nav-link">
                  <span>Plan &amp; Quota Usage</span>
                </a>
              }
            } @else {
              <div class="nav-divider" style="margin-top:0;padding-top:4px">TALENT &amp; PREP</div>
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

              <div class="nav-divider">JOB CHANNELS</div>
              @if (store.hasFeature('markets')) {
                <a routerLink="/markets" routerLinkActive="active" class="nav-link"><span>Industry Talent Markets</span></a>
              }
              <a routerLink="/swipe" routerLinkActive="active" class="nav-link"><span>RealPay Swipe Deck</span></a>
              <a routerLink="/importer" routerLinkActive="active" class="nav-link"><span>Direct-to-HR Jobs</span></a>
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
              <div class="nav-divider">PLACEMENTS &amp; ANALYTICS</div>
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
            <button type="button" class="btn" (click)="quickStartOpen.set(true)">? Quick Start Guide</button>
            <button type="button" class="btn" (click)="store.refreshOverview()">Refresh</button>
            <button type="button" class="btn" (click)="store.logout()">Sign Out</button>
          </div>
        </aside>
        }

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

    @if (quickStartOpen()) {
      <div class="modal-backdrop" (click)="quickStartOpen.set(false)">
        <div class="modal-box" style="width:min(520px,94vw)" (click)="$event.stopPropagation()">
          <div class="modal-head">
            <h3>{{ roleBadge() }} &mdash; Quick Start Guide</h3>
            <button type="button" class="btn btn-sm" (click)="quickStartOpen.set(false)">Close</button>
          </div>
          <div class="modal-body">
            @if (store.isFatherAdmin()) {
              <div class="qs-step">
                <strong>1. Track Live Metrics &amp; Leads</strong>
                <p class="muted">Inspect MRR, seat capacity, and website enquiries under <em>Analytics &amp; Charts</em> and <em>Enquiries &amp; Leads</em>.</p>
                <button type="button" class="btn btn-sm" (click)="jumpQuick('/super-admin/leads')">Open Leads &rarr;</button>
              </div>
              <div class="qs-step">
                <strong>2. Provision Organizations or Direct Users</strong>
                <p class="muted">Create 7-day free pilots or paid tiers under <em>Organizations</em> or <em>Direct Candidates</em>.</p>
                <button type="button" class="btn btn-sm" (click)="jumpQuick('/super-admin/organizations')">Open Organizations &rarr;</button>
              </div>
              <div class="qs-step">
                <strong>3. Convert Pilots &amp; Approve Top-Ups</strong>
                <p class="muted">Use <em>Convert to Paid</em> on trial orgs and resolve token/seat requests under <em>Recharge &amp; Seats</em>.</p>
                <button type="button" class="btn btn-sm btn-accent" (click)="jumpQuick('/super-admin/requests')">Open Requests &rarr;</button>
              </div>
            } @else if (store.isEmployerUser()) {
              <div class="nav-divider" style="margin-top:0;padding-top:4px">EMPLOYER HIRING</div>
              <a routerLink="/employer" routerLinkActive="active" [routerLinkActiveOptions]="{ exact: true }" class="nav-link">
                <span>Verified Talent Pool</span>
              </a>
              <a routerLink="/employer/jobs" routerLinkActive="active" class="nav-link">
                <span>Direct Jobs &amp; Drives</span>
              </a>
              <a routerLink="/employer/interviews" routerLinkActive="active" class="nav-link">
                <span>Interview Pipeline</span>
              </a>
              <a routerLink="/employer/assessments" routerLinkActive="active" class="nav-link">
                <span>L1 Assessments</span>
              </a>
              <a routerLink="/employer/careers" routerLinkActive="active" class="nav-link">
                <span>Careers Portal &amp; Embed</span>
              </a>
            } @else if (store.isPersonalUser()) {
              <div class="qs-step">
                <strong>1. Build or Import Your Master CV</strong>
                <p class="muted">Score 75+ ATS Readiness by matching your target domain and clicking any missing keywords.</p>
                <button type="button" class="btn btn-sm btn-accent" (click)="jumpQuick('/cv-builder')">Open ATS CV Studio &rarr;</button>
              </div>
              <div class="qs-step">
                <strong>2. Generate AI Keywords &amp; Explore Live Jobs</strong>
                <p class="muted">Use Groq AI keywords on your dashboard and browse direct global openings in <em>Industry Talent Markets</em>.</p>
                <button type="button" class="btn btn-sm" (click)="jumpQuick('/markets')">Open Talent Markets &rarr;</button>
              </div>
              <div class="qs-step">
                <strong>3. Monitor Your Seat &amp; AI Token Balance</strong>
                <p class="muted">AI Tokens power CV tailoring, keyword generation, and mock interview prep. Request top-ups anytime.</p>
                <button type="button" class="btn btn-sm" (click)="jumpQuick('/candidate/usage')">Open Seats &amp; Tokens &rarr;</button>
              </div>
            } @else {
              <div class="qs-step">
                <strong>1. Enroll Candidates (within Seat Quota)</strong>
                <p class="muted">Add students on <em>Candidates</em> with globally unique email + Argon2id password.</p>
                <button type="button" class="btn btn-sm" (click)="jumpQuick('/candidates')">Open Candidates &rarr;</button>
              </div>
              <div class="qs-step">
                <strong>2. Prepare Each Candidate's Master CV</strong>
                <p class="muted">Upload an existing resume or build a new ATS-scored CV in <em>ATS CV Studio</em> before applying.</p>
                <button type="button" class="btn btn-sm" (click)="jumpQuick('/cv-builder')">Open ATS CV Studio &rarr;</button>
              </div>
              <div class="qs-step">
                <strong>3. Connect Portals &amp; Launch Applications</strong>
                <p class="muted">Connect existing accounts or freshly sign up on <em>Naukri / Indeed / Shine</em>, then start the Apply Queue.</p>
                <button type="button" class="btn btn-sm btn-accent" (click)="jumpQuick('/naukri')">Open Apply Queue &rarr;</button>
              </div>
            }
          </div>
        </div>
      </div>
    }

    @if (store.toast()) {
      <div class="toast">{{ store.toast() }}</div>
    }
  `,
  styles: [`
    .shell-layout { display: grid; grid-template-columns: 252px 1fr; min-height: 100vh; }
    .shell-layout.embed-mode { grid-template-columns: 1fr; background: transparent; }
    .shell-layout.embed-mode .main { padding: 8px; max-width: 100%; }
    .sso-divider { display: flex; align-items: center; gap: 10px; margin: 14px 0 10px; font-size: 10px; font-weight: 800; color: #94a3b8; letter-spacing: 0.06em; }
    .sso-divider::before, .sso-divider::after { content: ''; flex: 1; height: 1px; background: #e2e8f0; }
    .sso-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
    .sso-btn { justify-content: center; font-size: 12px; padding: 8px 10px; }
    .sso-ico { width: 18px; height: 18px; border-radius: 5px; display: inline-grid; place-items: center; font-weight: 800; font-size: 11px; color: #fff; }
    .sso-ico.g { background: #ea4335; }
    .sso-ico.m { background: #0078d4; }
    .sidebar { background: linear-gradient(180deg, rgba(255,255,255,0.82), rgba(255,255,255,0.66)); backdrop-filter: blur(32px) saturate(180%); -webkit-backdrop-filter: blur(32px) saturate(180%); border-right: 1px solid rgba(15, 23, 42, 0.08); padding: 16px 14px; display: flex; flex-direction: column; gap: 12px; position: sticky; top: 0; height: 100vh; box-sizing: border-box; overflow-y: auto; }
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
    .side-foot { margin-top: auto; display: flex; flex-direction: column; gap: 6px; padding-top: 10px; border-top: 1px solid rgba(15, 23, 42, 0.08); }
    .side-foot .btn { padding: 7px 10px; font-size: 12px; }
    .user-email { font-size: 11.5px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .main { padding: 22px 26px; max-width: 1440px; width: 100%; min-width: 0; box-sizing: border-box; overflow-x: hidden; }
    @media (max-width: 860px) {
      .shell-layout { grid-template-columns: 1fr; }
      .sidebar { position: static; height: auto; border-right: none; border-bottom: 1px solid rgba(15, 23, 42, 0.08); }
      .main { padding: 16px; }
    }
    .modal-backdrop { position: fixed; inset: 0; background: rgba(15,23,42,0.4); backdrop-filter: blur(8px); display: flex; align-items: center; justify-content: center; padding: 20px; z-index: 1500; }
    .modal-box { background: linear-gradient(145deg, rgba(255,255,255,0.95), rgba(255,255,255,0.84)); backdrop-filter: blur(32px); border: 1px solid rgba(255,255,255,0.92); outline: 1px solid rgba(15,23,42,0.08); border-radius: 20px; width: min(440px, 100%); overflow: hidden; box-shadow: 0 24px 60px rgba(15,23,42,0.22); }
    .modal-head { display: flex; justify-content: space-between; align-items: center; gap: 10px; padding: 16px 20px; border-bottom: 1px solid rgba(15,23,42,0.08); }
    .modal-head h3 { margin: 0; font-size: 15.5px; font-weight: 800; color: #0b0f19; }
    .modal-body { padding: 18px 20px; display: flex; flex-direction: column; gap: 14px; }
    .plan-chips { display: flex; flex-wrap: wrap; gap: 6px; }
    .plan-chip { border: 1px solid rgba(15,23,42,0.12); background: rgba(255,255,255,0.8); color: #334155; border-radius: 999px; padding: 6px 12px; font-size: 12px; font-weight: 700; cursor: pointer; }
    .plan-chip.active { border-color: #0071e3; background: rgba(0, 113, 227, 0.1); color: #005bb5; }
    .limit-banner { margin-bottom: 16px; padding: 11px 14px; border-radius: 12px; background: rgba(254, 242, 242, 0.92); border: 1px solid #fecaca; color: #991b1b; font-size: 12.5px; }
    .qs-step { padding: 11px 13px; border-radius: 12px; background: #f8fafc; border: 1px solid #e2e8f0; display: flex; flex-direction: column; align-items: flex-start; gap: 5px; font-size: 12.5px; }
    .qs-step p { margin: 0; font-size: 12px; }
    .trial-banner { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 10px; margin-bottom: 16px; padding: 10px 14px; border-radius: 12px; background: rgba(239, 246, 255, 0.92); border: 1px solid rgba(0, 113, 227, 0.25); color: #1e3a8a; font-size: 12.5px; }
    .login-wrap { min-height: 100vh; display: grid; place-items: center; padding: 24px; }
    .login-card { width: min(460px, 100%); padding: 30px 28px; border-radius: 24px; display: flex; flex-direction: column; gap: 15px; }
    .auth-tabs { display: grid; grid-template-columns: 1fr 1fr; gap: 4px; padding: 4px; background: #f1f5f9; border-radius: 12px; }
    .auth-tab { border: none; background: transparent; padding: 8px 10px; border-radius: 9px; font-size: 12.5px; font-weight: 700; color: #475569; cursor: pointer; font-family: inherit; }
    .auth-tab.active { background: #fff; color: #0071e3; box-shadow: 0 2px 6px rgba(15,23,42,0.08); }
    .auth-form { display: flex; flex-direction: column; gap: 13px; }
    .two-col { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
    .return-pill { font-size: 12px; background: #eff6ff; border: 1px solid #bfdbfe; color: #1e40af; border-radius: 10px; padding: 8px 11px; font-weight: 600; word-break: break-all; }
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
  readonly authTab = signal<'login' | 'employer-signup'>('login');
  readonly empCompany = signal('');
  readonly empContact = signal('');
  readonly empEmail = signal('');
  readonly empPassword = signal('');
  readonly empCity = signal('Bengaluru');
  readonly empEmailHint = signal('');
  readonly empEmailValid = signal<boolean | null>(null);
  readonly pendingReturnUrl = signal<string | null>(null);

  isRoleAllowedForUrl(url: string): boolean {
    const clean = (url || '/').split('?')[0];
    if (clean === '/error' || clean.startsWith('/company/')) return true;
    if (this.store.isFatherAdmin()) {
      return ['/super-admin', '/candidates', '/markets', '/logs', '/shortlist', '/assess'].some((p) => clean.startsWith(p));
    }
    if (this.store.isEmployerUser()) {
      return ['/employer', '/shortlist'].some((p) => clean.startsWith(p));
    }
    if (this.store.isPersonalUser()) {
      if (clean.startsWith('/naukri') && !this.hasPortal('naukri')) return false;
      if (clean.startsWith('/indeed') && !this.hasPortal('indeed')) return false;
      if (clean.startsWith('/shine') && !this.hasPortal('shine')) return false;
      if (clean.startsWith('/matches') && !this.hasMatchesAccess()) return false;
      if (clean.startsWith('/prep') && !this.hasPrepAccess()) return false;
      if (clean.startsWith('/candidate/usage') && this.isInstituteStudent()) return false;
      return ['/candidate', '/markets', '/swipe', '/importer', '/matches', '/cv-builder', '/prep', '/naukri', '/indeed', '/shine', '/interviews', '/insights', '/logs', '/assess'].some((p) => clean.startsWith(p));
    }
    if (clean.startsWith('/concierge')) {
      return true;
    }
    // INSTITUTE_ADMIN
    return ['/candidates', '/cv-builder', '/naukri', '/indeed', '/shine', '/markets', '/swipe', '/importer', '/matches', '/interviews', '/insights', '/logs', '/billing', '/batches', '/prep', '/shortlist', '/offers', '/team', '/alerts', '/branding'].some((p) => clean.startsWith(p));
  }

  readonly planEntitlement = signal<{
    planCode: string;
    marketScope: string;
    accountType: string;
    enabledPortals: string[];
  } | null>(null);

  hasPortal(portal: string): boolean {
    const ent = this.planEntitlement();
    if (!ent || !Array.isArray(ent.enabledPortals) || ent.enabledPortals.length === 0) {
      return true;
    }
    return ent.enabledPortals.includes(portal);
  }

  hasPrepAccess(): boolean {
    if (this.store.hasFeature('ai_interview_prep')) return true;
    const code = this.planEntitlement()?.planCode || '';
    if (!code) return true;
    return (
      code.startsWith('individual_elite') ||
      code.startsWith('concierge_addon') ||
      code.includes('growth') ||
      code === 'enterprise'
    );
  }

  hasMatchesAccess(): boolean {
    const code = this.planEntitlement()?.planCode || '';
    if (!code) return true;
    return !code.startsWith('individual_starter') && !code.startsWith('free');
  }

  isInstituteStudent(): boolean {
    return (
      this.planEntitlement()?.accountType === 'institute_candidate' ||
      Boolean(this.store.personalCandidate()?.institute_id)
    );
  }

  async loadPlanEntitlement(): Promise<void> {
    try {
      const r = await fetch('/api/v1/billing/entitlements', { credentials: 'include' });
      if (!r.ok) return;
      const d = await r.json();
      if (d?.entitlement) {
        this.planEntitlement.set({
          planCode: String(d.entitlement.planCode || ''),
          marketScope: String(d.entitlement.marketScope || 'india'),
          accountType: String(d.accountType || d.entitlement.accountType || 'b2c'),
          enabledPortals: Array.isArray(d.entitlement.enabledPortals) ? d.entitlement.enabledPortals : [],
        });
      }
    } catch {
      // Ignore transient entitlement load error
    }
  }
  readonly autoApplyExpanded = signal(false);
  readonly copilotExpanded = signal(false);
  readonly fasttrackExpanded = signal(false);
  readonly quickStartOpen = signal(false);

  isEmbedMode(): boolean {
    return this.router.url.includes('embed=1') || (typeof window !== 'undefined' && window.location.search.includes('embed=1'));
  }

  isPublicCareersRoute(): boolean {
    const p = this.router.url.split('?')[0] || (typeof window !== 'undefined' ? window.location.pathname : '');
    return /^\/company\/[a-z0-9-]+\/careers$/.test(p);
  }

  ssoUrl(provider: 'google' | 'microsoft'): string {
    const ret = encodeURIComponent(this.pendingReturnUrl() || '/');
    return `/api/auth/sso/${provider}?returnUrl=${ret}`;
  }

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

  jumpQuick(path: string): void {
    this.quickStartOpen.set(false);
    this.router.navigateByUrl(path);
  }

  headerTitle(): string {
    if (this.store.isFatherAdmin()) return 'JobScout';
    if (this.store.isEmployerUser()) return 'JobScout Hiring';
    if (this.store.isPersonalUser()) return this.store.personalCandidate()?.locked_full_name || 'My Career';
    return this.store.institute()?.name || 'Institute';
  }

  roleBadge(): string {
    if (this.store.isFatherAdmin()) return 'Super Admin Console';
    if (this.store.isEmployerUser()) return 'Employer Console';
    if (this.store.isPersonalUser()) {
      return this.store.personalCandidate()?.institute_id
        ? 'Institute Candidate Portal'
        : 'Direct Candidate Portal';
    }
    return 'Organization Console';
  }

  async ngOnInit(): Promise<void> {
    const initialPath = window.location.pathname + window.location.search;
    const qp = new URLSearchParams(window.location.search);
    const ssoErr = qp.get('ssoError');
    if (ssoErr) {
      this.loginError.set(ssoErr);
    }
    const retParam = qp.get('returnUrl');
    void this.loadPlanEntitlement();
    if (retParam && retParam.startsWith('/')) {
      this.pendingReturnUrl.set(retParam);
    } else if (initialPath && initialPath !== '/' && initialPath !== '/login' && !initialPath.startsWith('/?ssoError=')) {
      this.pendingReturnUrl.set(initialPath);
    }

    this.router.events
      .pipe(filter((ev): ev is NavigationEnd => ev instanceof NavigationEnd))
      .subscribe(() => {
        if (this.store.authenticated() === true) {
          this.ensureValidRoute();
        }
      });

    const ok = await this.store.checkSession();
    if (ok) {
      await this.store.refreshOverview();
      this.ensureValidRoute();
    }
  }

  private ensureValidRoute(): void {
    const url = this.router.url;
    if (!this.isRoleAllowedForUrl(url)) {
      this.router.navigateByUrl(this.store.defaultRoute());
    }
  }

  async checkEmpEmail(): Promise<void> {
    const em = this.empEmail().trim();
    if (!em) {
      this.empEmailHint.set('');
      this.empEmailValid.set(null);
      return;
    }
    try {
      const res = await this.store.api<{ valid: boolean; reason?: string; message?: string }>(
        `/api/employer/check-email?email=${encodeURIComponent(em)}`
      );
      this.empEmailValid.set(res.valid);
      this.empEmailHint.set(res.valid ? res.message || 'Valid work email.' : res.reason || 'Invalid email.');
    } catch {
      this.empEmailHint.set('');
      this.empEmailValid.set(null);
    }
  }

  async doEmployerSignup(): Promise<void> {
    this.signingIn.set(true);
    this.loginError.set(null);
    try {
      await this.store.api('/api/employer/signup', {
        method: 'POST',
        body: JSON.stringify({
          companyName: this.empCompany().trim(),
          contactName: this.empContact().trim(),
          workEmail: this.empEmail().trim().toLowerCase(),
          password: this.empPassword(),
          city: this.empCity().trim() || 'Bengaluru',
        }),
      });
      const ok = await this.store.checkSession();
      if (!ok) throw new Error('Session verification failed after signup');
      const ret = this.pendingReturnUrl();
      this.pendingReturnUrl.set(null);
      if (ret && this.isRoleAllowedForUrl(ret)) {
        await this.router.navigateByUrl(ret);
      } else {
        await this.router.navigateByUrl('/employer');
      }
    } catch (err) {
      this.loginError.set(err instanceof Error ? err.message : 'Employer signup failed');
    } finally {
      this.signingIn.set(false);
    }
  }

  async doLogin(): Promise<void> {
    const em = this.email().trim().toLowerCase();
    const pw = this.password();
    const totp = this.totpCode().trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(em)) {
      this.loginError.set('Enter a valid email address.');
      return;
    }
    if (pw.length < 6) {
      this.loginError.set('Password must be at least 6 characters.');
      return;
    }
    if (this.totpRequired() && !/^\d{6}$/.test(totp)) {
      this.loginError.set('Enter a valid 6-digit 2FA authenticator code.');
      return;
    }

    this.signingIn.set(true);
    this.loginError.set(null);
    try {
      const res = await this.store.login(em, pw, totp);
      if (res?.requiresTotp) {
        this.totpRequired.set(true);
        return;
      }
      this.totpRequired.set(false);
      this.totpCode.set('');
      const ret = this.pendingReturnUrl();
      this.pendingReturnUrl.set(null);
      if (ret && this.isRoleAllowedForUrl(ret)) {
        await this.router.navigateByUrl(ret);
      } else {
        await this.router.navigateByUrl(this.store.defaultRoute());
      }
    } catch (err) {
      this.loginError.set(err instanceof Error ? err.message : 'Login failed');
    } finally {
      this.signingIn.set(false);
    }
  }
}

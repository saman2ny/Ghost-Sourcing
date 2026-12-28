/**
 * ============================================================================
 * Micro-Frontend 2: `mfe-naukri` (`naukri.component.ts`)
 * ============================================================================
 * Dedicated 3-Tab Naukri Workspace:
 * 1. Auto-Apply & Candidates: Strict 3-green-tick auto-apply, 50/day quota,
 *    live row-by-row feed, Logs side drawer, inline keywords & AI Keywords.
 * 2. Naukri Signup (Ditto Registration): Full Naukri.com signup fields &
 *    strict validations (Full Name, Email, Password, +91 10-digit Mobile,
 *    Experienced vs Fresher, CTC/Notice/Company OR Degree/College/Year,
 *    Job Preferences + live OTP verification).
 * 3. Invite Existing Naukri Users:
 *    (A) Self-onboarding Invite Link with full candidate fields & share tools.
 *    (B) Direct Connect Existing Naukri Account with full validation + OTP
 *        (strictly never modifies or overwrites the candidate's Naukri CV).
 * ============================================================================
 */

import { Component, OnDestroy, OnInit, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { Candidate, InstituteStore } from '@mfe/shared-api';
import { PortalQuotaCardComponent } from './portal-quota-card.component';

interface SetupStatusResponse {
  sessionId: string;
  status: string;
  prompt?: string | null;
  error?: string | null;
  portalStatus?: string | null;
}

type NaukriTab = 'queue' | 'signup' | 'invite';

@Component({
  selector: 'mfe-autopilot',
  standalone: true,
  imports: [CommonModule, FormsModule, PortalQuotaCardComponent],
  template: `
    <section class="saas-card">
      <div class="card-head">
        <div>
          <h2>
            @if (activeTab() === 'signup') {
              Naukri &rsaquo; Portal Onboarding (New Account)
            } @else if (activeTab() === 'invite') {
              Naukri &rsaquo; Invite Candidates
            } @else {
              Naukri &rsaquo; Apply Queue
            }
          </h2>
          <p class="muted">
            @if (activeTab() === 'signup') {
              Full candidate portal registration with strict validations and live OTP verification.
            } @else if (activeTab() === 'invite') {
              Send self-onboarding invite links or directly connect existing candidate portal accounts (never modifies existing CV).
            } @else {
              Automated apply engine, 50/day daily quota tracking, live row-by-row activity, and logs.
            }
          </p>
        </div>
      </div>

      <!-- ================================================================== -->
      <!-- TAB 0: ACTIVE AUTO-APPLY QUEUE & CANDIDATES                        -->
      <!-- ================================================================== -->
      @if (activeTab() === 'queue') {
        <div class="toolbar">
          <input
            type="search"
            class="search-input"
            placeholder="Search candidate, skill..."
            [ngModel]="query()"
            (ngModelChange)="onQueryChange($event)"
          />
          <div class="btn-row">
            <button type="button" class="btn btn-sm btn-setup" (click)="switchTab('signup')">+ Portal Onboarding</button>
            <button type="button" class="btn btn-sm btn-accent" (click)="switchTab('invite')">+ Invite Candidate</button>
          </div>
        </div>

        @if (store.copilotPending().length) {
          <div class="copilot-card">
            <div class="copilot-head">
              <div>
                <strong>Pending Review (Co-Pilot) — {{ store.copilotPending().length }} ready</strong>
                <div class="muted" style="font-size:12px">External ATS &amp; strict-portal jobs prepared with fact-locked tailored CVs. Review, open link, and submit manually.</div>
              </div>
              <button type="button" class="btn btn-sm" (click)="store.refreshCopilotPending()">Refresh</button>
            </div>
            @for (cp of store.copilotPending(); track cp.id) {
              <div class="copilot-row">
                <div>
                  <div class="title-row">
                    <strong>{{ cp.title }}</strong>
                    @if (cp.company) { <span class="muted">&middot; {{ cp.company }}</span> }
                    @if (cp.fit_score) { <span class="badge badge-green">{{ cp.fit_score }}% Fit</span> }
                    <span class="badge badge-amber">CO-PILOT</span>
                    @if (cp.candidate_name) { <span class="badge badge-slate">{{ cp.candidate_name }}</span> }
                  </div>
                </div>
                <div class="btn-row">
                  @if (cp.signed_pdf_url) {
                    <a class="btn btn-sm btn-setup" [href]="cp.signed_pdf_url" target="_blank" rel="noopener">Download Tailored PDF</a>
                  }
                  <a class="btn btn-sm" [href]="cp.url" target="_blank" rel="noopener">Open Job ↗</a>
                  <button type="button" class="btn btn-sm btn-accent" (click)="store.markCopilotSubmitted(cp.id)">Mark Submitted</button>
                </div>
              </div>
            }
          </div>
        }

        <div class="cards-stack">
          @for (s of pagedQueue(); track s.id) {
            <div class="nk-card">
              <div class="nk-head">
                <div>
                  <div class="title-row">
                    <strong>{{ s.locked_full_name }}</strong>
                    <span
                      class="badge"
                      [class.badge-green]="s.naukri_status === 'ACTIVE'"
                      [class.badge-amber]="s.naukri_status === 'OTP_REQUIRED' || s.naukri_status === 'SETUP_IN_PROGRESS'"
                      [class.badge-rose]="s.naukri_status !== 'ACTIVE' && s.naukri_status !== 'OTP_REQUIRED' && s.naukri_status !== 'SETUP_IN_PROGRESS'"
                    >
                      {{ s.naukri_status === 'ACTIVE' ? 'CONNECTED' : s.naukri_status }}
                    </span>
                    @if (isQuotaPaused(s)) {
                      <span class="badge badge-amber">QUOTA PAUSED</span>
                    } @else if (needsResignIn(s)) {
                      <span class="badge badge-amber">RE-SIGN IN NEEDED</span>
                    } @else if (isRunning(s)) {
                      <span class="badge badge-blue">RUNNING NOW</span>
                    }
                    @if (s.total_experience_years != null) {
                      <span class="badge badge-slate">{{ s.total_experience_years }} yrs</span>
                    }
                  </div>
                  <div class="muted meta-line">
                    {{ s.email }} &middot; {{ s.current_location || 'India' }}
                  </div>
                  <div class="gate-strip">
                    <span class="gate-step done">1. Profile &#10003;</span>
                    <button
                      type="button"
                      class="gate-step"
                      [class.done]="hasMasterCv(s)"
                      (click)="go('/cv-builder')"
                    >
                      2. Master CV &amp; Keywords {{ hasMasterCv(s) ? '&#10003;' : '(Required)' }}
                    </button>
                    <span class="gate-step" [class.done]="s.naukri_status === 'ACTIVE'">
                      3. Portal {{ s.naukri_status === 'ACTIVE' ? '&#10003;' : 'Pending' }}
                    </span>
                  </div>
                </div>

                <div class="btn-row">
                  <button type="button" class="btn btn-sm" (click)="openLogsDrawer(s)">
                    Logs ({{ candidateLogsCount(s.id) }})
                  </button>
                  @if (!hasMasterCv(s)) {
                    <button type="button" class="btn btn-sm btn-accent" (click)="go('/cv-builder')">
                      Prepare Master CV &rarr;
                    </button>
                  } @else if (s.naukri_status !== 'ACTIVE' || needsResignIn(s)) {
                    <button type="button" class="btn btn-sm btn-setup" (click)="jumpToConnectExisting(s)">
                      Connect / Re-Sign In
                    </button>
                  } @else {
                    <button
                      type="button"
                      class="btn btn-sm btn-accent"
                      [disabled]="isRunning(s) || isQuotaPaused(s)"
                      (click)="store.startPortalRun(s.id, 'naukri')"
                    >
                      {{ isQuotaPaused(s) ? 'Quota Reached' : isRunning(s) ? 'Running…' : 'Run / Resume Naukri' }}
                    </button>
                    <button
                      type="button"
                      class="btn btn-sm"
                      [disabled]="isRunning(s) || isQuotaPaused(s)"
                      (click)="store.freshScanNaukri(s.id)"
                    >
                      Fresh Scan
                    </button>
                    @if (isRunning(s)) {
                      <button type="button" class="btn btn-sm btn-danger" (click)="store.stopPortalRun(s.id, 'naukri')">
                        Stop
                      </button>
                    }
                  }
                </div>
              </div>

              @if (needsResignIn(s)) {
                <div class="notice notice-amber">
                  <span class="notice-dot">!</span>
                  <span><strong>PAUSED FOR VERIFICATION (Session Expired):</strong> Reconnect or complete native verification, then resume cleanly.</span>
                  <button type="button" class="btn btn-sm btn-accent" style="margin-left:auto" (click)="store.resumePortalSession('naukri', s.id)">
                    Resume After Verification
                  </button>
                </div>
              } @else if (s.naukriFlag?.code === 'CAPTCHA_BLOCK') {
                <div class="notice notice-red">
                  <span class="notice-dot">!</span>
                  <span><strong>PAUSED FOR VERIFICATION (CAPTCHA):</strong> Complete verification natively in the portal, then click Resume.</span>
                  <button type="button" class="btn btn-sm btn-accent" style="margin-left:auto" (click)="store.resumePortalSession('naukri', s.id)">
                    Resume After Verification
                  </button>
                </div>
              } @else if (s.naukriFlag?.message) {
                <div class="notice notice-red">
                  <span class="notice-dot">!</span>
                  <span>
                    <strong>Portal Notice:</strong> {{ s.naukriFlag?.message }}
                    @if (s.naukriFlag?.resumeAtIst) {
                      &middot; Auto-resumes at {{ s.naukriFlag?.resumeAtIst }}
                    }
                  </span>
                </div>
              }

              <div class="metrics-grid">
                <div class="metric-box">
                  <div class="metric-label">DIRECT APPLIED</div>
                  <div class="metric-val green">{{ s.portalRuns.naukri.applied || 0 }}</div>
                </div>
                <div class="metric-box">
                  <div class="metric-label">EXTERNAL APPLIED</div>
                  <div class="metric-val">{{ s.portalRuns.naukri.external || 0 }}</div>
                </div>
                <div class="metric-box">
                  <div class="metric-label">DAILY QUOTA</div>
                  <div class="metric-val">{{ todayAppliedCount(s.id) }} / 50</div>
                </div>
                <div class="metric-box">
                  <div class="metric-label">FAILED</div>
                  <div class="metric-val" [class.red]="(s.portalRuns.naukri.failed || 0) > 0">{{ s.portalRuns.naukri.failed || 0 }}</div>
                </div>
              </div>

              <div class="quota-bar-wrap">
                <div class="quota-bar-meta">
                  <span>Daily Limit: <strong>{{ todayAppliedCount(s.id) }}</strong> of 50 applied today</span>
                  <span class="muted">{{ Math.max(0, 50 - todayAppliedCount(s.id)) }} remaining</span>
                </div>
                <div class="quota-track">
                  <div class="quota-fill" [style.width.%]="Math.min(100, (todayAppliedCount(s.id) / 50) * 100)"></div>
                </div>
              </div>

              @if (s.portalRuns.naukri.recentAttempts?.length || (isRunning(s) && s.portalRuns.naukri.activeQueryKey)) {
                <div class="feed-box">
                  <div class="feed-head">
                    <span class="feed-head-left">
                      @if (isRunning(s)) {
                        <span class="pulse-dot"></span>
                      }
                      <span>{{ isRunning(s) ? 'Searching:' : 'Last Searched:' }}</span>
                      <strong>{{ activeKeywordLabel(s) }}</strong>
                      @if (s.portalRuns.naukri.currentPage) {
                        <span class="badge badge-blue">
                          Page {{ s.portalRuns.naukri.currentPage }}@if (activeTotalPages(s)) { / {{ activeTotalPages(s) }} }
                        </span>
                      }
                    </span>
                    @if (activeTotalJobs(s) !== null) {
                      <span class="badge badge-slate feed-total">
                        {{ activeTotalJobs(s) | number }} total jobs matched
                      </span>
                    }
                  </div>
                  @for (row of (s.portalRuns.naukri.recentAttempts || []).slice(0, 6); track row.at + row.title) {
                    <div class="feed-row">
                      <span
                        class="badge"
                        [class.badge-green]="row.outcome === 'APPLIED'"
                        [class.badge-blue]="row.outcome === 'EXTERNAL_REDIRECT'"
                        [class.badge-amber]="row.outcome === 'SKIPPED'"
                        [class.badge-rose]="row.outcome === 'FAILED'"
                      >
                        {{ row.outcome }}
                      </span>
                      <span class="feed-title"><strong>{{ row.title }}</strong> &middot; {{ row.company }}</span>
                      <span class="feed-right">
                        <span class="muted feed-reason">{{ row.reason || row.message }}</span>
                        @if (row.url) {
                          <a class="view-link" [href]="row.url" target="_blank" rel="noopener">View ↗</a>
                        }
                      </span>
                    </div>
                  }
                </div>
              }

              <div class="kw-section">
                <div class="kw-head">
                  <span class="kw-label">Keywords ({{ (s.approved_keywords || []).length }})</span>
                  <div class="kw-actions">
                    <input
                      type="text"
                      placeholder="Add or paste comma-separated keywords..."
                      [value]="kwDraft(s.id)"
                      (input)="setKwDraft(s.id, $any($event.target).value)"
                      (keydown.enter)="addKeywords(s)"
                    />
                    <button type="button" class="btn btn-sm" (click)="addKeywords(s)">+ Add</button>
                    <button type="button" class="btn btn-sm btn-ai" (click)="openAiModal(s)">✨ AI Keywords</button>
                  </div>
                </div>
                <div class="kw-pills">
                  @for (kw of visibleKeywords(s); track kw) {
                    <span
                      class="kw-pill"
                      [class.kw-active]="isActiveKeyword(s, kw)"
                      [class.kw-done]="!isActiveKeyword(s, kw) && isCompletedKeyword(s, kw)"
                    >
                      @if (isActiveKeyword(s, kw) && isRunning(s)) {
                        <span class="pulse-dot"></span>
                      } @else if (!isActiveKeyword(s, kw) && isCompletedKeyword(s, kw)) {
                        <span class="kw-check">✓</span>
                      }
                      <span>{{ kw }}</span>
                      @if (keywordTotalJobs(s, kw) !== null) {
                        <span class="kw-count">{{ keywordTotalJobs(s, kw) | number }} jobs</span>
                      }
                      @if (isActiveKeyword(s, kw) && isRunning(s)) {
                        <span class="kw-live-tag">SEARCHING</span>
                      }
                      <button type="button" class="kw-x" (click)="removeKeyword(s, kw)">&times;</button>
                    </span>
                  }
                  @if ((s.approved_keywords || []).length > 8) {
                    <button type="button" class="more-pill" (click)="toggleExpandKw(s.id)">
                      {{ expandedKw()[s.id] ? 'Show less' : '+' + ((s.approved_keywords || []).length - 8) + ' more' }}
                    </button>
                  }
                </div>
              </div>
            </div>
          } @empty {
            <div class="muted empty">No Auto-Apply candidates yet. Use <strong>+ Portal Onboarding</strong> or <strong>+ Invite Candidate</strong> above.</div>
          }
        </div>

        @if (filtered().length > 0) {
          <div class="pager-bar">
            <div class="muted pager-info">
              Showing {{ queuePageStart() }}&ndash;{{ queuePageEnd() }} of {{ filtered().length }} candidates
            </div>
            <div class="pager-controls">
              <label class="pager-size">
                <span class="muted">Per page:</span>
                <select [ngModel]="queuePageSize()" (ngModelChange)="onQueuePageSizeChange(+$event)">
                  <option [value]="5">5</option>
                  <option [value]="10">10</option>
                  <option [value]="25">25</option>
                  <option [value]="50">50</option>
                </select>
              </label>
              <button type="button" class="btn btn-sm" [disabled]="safeQueuePage() <= 1" (click)="goToQueuePage(safeQueuePage() - 1)">
                &larr; Prev
              </button>
              <span class="pager-page">Page {{ safeQueuePage() }} / {{ queueTotalPages() }}</span>
              <button type="button" class="btn btn-sm" [disabled]="safeQueuePage() >= queueTotalPages()" (click)="goToQueuePage(safeQueuePage() + 1)">
                Next &rarr;
              </button>
            </div>
          </div>
        }
      }

      <!-- ================================================================== -->
      <!-- TAB 1: DITTO NAUKRI SIGNUP (NEW ACCOUNT REGISTRATION)              -->
      <!-- ================================================================== -->
      @if (activeTab() === 'signup') {
        <mfe-portal-quota-card
          portal="naukri"
          [candidateId]="(naukriOnboardMode() === 'existing' ? connTargetId() : signupTargetId()) !== '__NEW__' ? (naukriOnboardMode() === 'existing' ? connTargetId() : signupTargetId()) : ''"
          [selectedMode]="naukriOnboardMode()"
          [refreshKey]="quotaRefreshKey()"
          (modeChange)="naukriOnboardMode.set($event)"
        />
        @if (naukriOnboardMode() === 'existing') {
          <div class="panel-card">
            <div class="panel-head">
              <div>
                <h3>Connect Existing Naukri Account</h3>
                <p class="muted">Sign in to an existing Naukri account with OTP verification. Existing Naukri CV is never modified or overwritten.</p>
              </div>
              <span class="badge badge-green">Zero CV Overwrite</span>
            </div>

            @if (connectStatus() === 'CONNECTED') {
              <div class="notice notice-green">
                <span><strong>Existing Naukri Account Connected!</strong> Ready for Apply Queue.</span>
                <button type="button" class="btn btn-sm btn-accent" style="margin-left:auto" (click)="switchTab('queue')">Go to Apply Queue</button>
              </div>
            } @else if (connectStatus() === 'OTP_REQUIRED') {
              <form class="otp-box" (ngSubmit)="submitFlowOtp('connect')">
                <div class="otp-title">Enter Existing Naukri Login OTP</div>
                <p class="muted">{{ connectPrompt() || 'Enter the 6-digit OTP sent by Naukri to verify login.' }}</p>
                @if (connectError()) { <div class="field-err">{{ connectError() }}</div> }
                <div class="otp-row">
                  <input type="text" name="connOtpTop" maxlength="8" placeholder="Enter 6-digit OTP" [ngModel]="connectOtp()" (ngModelChange)="connectOtp.set($event)" required />
                  <button type="submit" class="btn btn-accent" [disabled]="connectSubmittingOtp()">
                    {{ connectSubmittingOtp() ? 'Verifying…' : 'Verify & Connect' }}
                  </button>
                </div>
              </form>
            } @else if (connectStatus() === 'SETUP_IN_PROGRESS') {
              <div class="notice notice-blue">
                <span><strong>Connecting Existing Naukri…</strong> {{ connectPrompt() || 'Signing in cleanly (CV will not be modified)...' }}</span>
              </div>
            } @else {
              <form class="form-grid" (ngSubmit)="submitConnectExisting()" novalidate>
                @if (connectError()) {
                  <div class="notice notice-red">
                    <span class="notice-dot">!</span>
                    <span>{{ connectError() }}</span>
                  </div>
                }
                <div class="three-col">
                  <label class="field">
                    <span>Candidate Profile</span>
                    <select [ngModel]="connTargetId()" (ngModelChange)="onConnTargetChange($event)" name="connTargetIdTop">
                      @for (c of store.students(); track c.id) {
                        <option [value]="c.id">{{ c.locked_full_name }} ({{ c.email }})</option>
                      }
                    </select>
                  </label>
                  <label class="field">
                    <span>Existing Naukri Email ID <em class="req">*</em></span>
                    <input type="email" name="connEmailTop" placeholder="existing&#64;domain.com" [ngModel]="connEmail()" (ngModelChange)="connEmail.set($event)" />
                    @if (connErrors()['email']) { <span class="field-err">{{ connErrors()['email'] }}</span> }
                  </label>
                  <label class="field">
                    <span>Existing Naukri Password <em class="req">*</em></span>
                    <div class="pw-wrap">
                      <input [type]="showConnPw() ? 'text' : 'password'" name="connPwTop" placeholder="Naukri password" [ngModel]="connPassword()" (ngModelChange)="connPassword.set($event)" />
                      <button type="button" class="pw-eye" (click)="showConnPw.set(!showConnPw())">{{ showConnPw() ? 'Hide' : 'Show' }}</button>
                    </div>
                    @if (connErrors()['password']) { <span class="field-err">{{ connErrors()['password'] }}</span> }
                  </label>
                </div>
                <button type="submit" class="btn btn-accent" [disabled]="connectStarting()">
                  {{ connectStarting() ? 'Connecting…' : 'Connect Existing Naukri Account & Verify OTP' }}
                </button>
              </form>
            }
          </div>
        } @else {
        <div class="panel-card">
          <div class="panel-head">
            <div>
              <h3>Create Your Naukri Profile (Ditto Naukri Registration)</h3>
              <p class="muted">Complete all Naukri registration fields with live validation &amp; OTP verification.</p>
            </div>
            <span class="badge badge-blue">Zero-Noise Verified Flow</span>
          </div>

          @if (signupStatus() === 'CONNECTED') {
            <div class="notice notice-green">
              <span><strong>Naukri Account Created &amp; Connected!</strong> You can now run auto-apply from the Auto-Apply tab.</span>
              <button type="button" class="btn btn-sm btn-accent" style="margin-left:auto" (click)="switchTab('queue')">Go to Auto-Apply</button>
            </div>
          } @else if (signupStatus() === 'OTP_REQUIRED') {
            <form class="otp-box" (ngSubmit)="submitFlowOtp('signup')">
              <div class="otp-title">Verify Naukri OTP</div>
              <p class="muted">{{ signupPrompt() || 'Enter the 6-digit OTP sent to your Naukri mobile number / email.' }}</p>
              @if (signupError()) {
                <div class="field-err">{{ signupError() }}</div>
              }
              <div class="otp-row">
                <input
                  type="text"
                  name="signupOtp"
                  maxlength="8"
                  placeholder="Enter 6-digit OTP"
                  [ngModel]="signupOtp()"
                  (ngModelChange)="signupOtp.set($event)"
                  required
                />
                <button type="submit" class="btn btn-accent" [disabled]="signupSubmittingOtp()">
                  {{ signupSubmittingOtp() ? 'Verifying…' : 'Verify OTP & Finish' }}
                </button>
              </div>
            </form>
          } @else if (signupStatus() === 'SETUP_IN_PROGRESS') {
            <div class="notice notice-blue">
              <span><strong>Creating Naukri Account…</strong> {{ signupPrompt() || 'Submitting registration details cleanly to Naukri...' }}</span>
            </div>
          } @else {
            <form class="form-grid" (ngSubmit)="submitDittoSignup()" novalidate>
              @if (signupError()) {
                <div class="notice notice-red">
                  <span class="notice-dot">!</span>
                  <span>{{ signupError() }}</span>
                  @if ((signupError() || '').toLowerCase().includes('already') || (signupError() || '').toLowerCase().includes('exists')) {
                    <button
                      type="button"
                      class="btn btn-sm btn-accent"
                      style="margin-left:auto"
                      (click)="connEmail.set(suEmail()); naukriOnboardMode.set('existing')"
                    >
                      Login / Connect Existing &rarr;
                    </button>
                  }
                </div>
              }

              <div class="section-label">Candidate Link</div>
              <div class="two-col">
                <label class="field">
                  <span>Register For <em class="req">*</em></span>
                  <select [ngModel]="signupTargetId()" (ngModelChange)="onSignupTargetChange($event)" name="signupTargetId">
                    @if (!store.students().length) {
                      <option value="">No enrolled candidates — enroll in Candidates tab first</option>
                    }
                    @for (c of store.students(); track c.id) {
                      <option [value]="c.id">{{ c.locked_full_name }} ({{ c.email }})</option>
                    }
                  </select>
                  @if (suErrors()['candidate']) { <span class="field-err">{{ suErrors()['candidate'] }}</span> }
                </label>
                <label class="field">
                  <span>Full Name <em class="req">*</em></span>
                  <input type="text" name="suName" placeholder="What is your name?" [ngModel]="suFullName()" (ngModelChange)="suFullName.set($event)" />
                  @if (suErrors()['fullName']) { <span class="field-err">{{ suErrors()['fullName'] }}</span> }
                </label>
              </div>

              <div class="section-label">Account Credentials</div>
              <div class="three-col">
                <label class="field">
                  <span>Email ID <em class="req">*</em></span>
                  <input
                    type="email"
                    name="suEmail"
                    placeholder="name&#64;domain.com"
                    [class.input-err]="suEmailDbStatus() === 'taken' || !!suErrors()['email']"
                    [ngModel]="suEmail()"
                    (ngModelChange)="suEmail.set($event); suEmailDbStatus.set('idle')"
                    (blur)="checkNaukriEmailDb()"
                  />
                  @if (suErrors()['email']) {
                    <span class="field-err">{{ suErrors()['email'] }}</span>
                  } @else if (suEmailDbStatus() === 'checking') {
                    <span class="muted" style="font-size:11px">Checking JobScout registry...</span>
                  } @else if (suEmailDbStatus() === 'taken') {
                    <span class="field-err">
                      An account with this email already exists in JobScout.
                      <button type="button" class="inline-link" (click)="connEmail.set(suEmail()); naukriOnboardMode.set('existing')">Login / Connect Existing</button>
                    </span>
                  } @else if (suEmailDbStatus() === 'available') {
                    <span style="font-size:11px;color:#059669;font-weight:600">&#10003; Clear in JobScout registry &middot; Live Naukri check runs on submit</span>
                  } @else {
                    <span class="muted" style="font-size:11px">
                      Already registered on Naukri?
                      <button type="button" class="inline-link" (click)="connEmail.set(suEmail()); naukriOnboardMode.set('existing')">Switch to Connect Existing</button>
                    </span>
                  }
                </label>
                <label class="field">
                  <span>Password (min 6 chars) <em class="req">*</em></span>
                  <div class="pw-wrap">
                    <input [type]="showSuPw() ? 'text' : 'password'" name="suPw" placeholder="Minimum 6 characters" [ngModel]="suPassword()" (ngModelChange)="suPassword.set($event)" />
                    <button type="button" class="pw-eye" (click)="showSuPw.set(!showSuPw())">{{ showSuPw() ? 'Hide' : 'Show' }}</button>
                  </div>
                  @if (suErrors()['password']) { <span class="field-err">{{ suErrors()['password'] }}</span> }
                </label>
                <label class="field">
                  <span>Mobile Number (+91) <em class="req">*</em></span>
                  <div class="phone-wrap" [class.input-err]="suPhoneDbStatus() === 'taken' || !!suErrors()['phone']">
                    <span class="phone-cc">+91</span>
                    <input
                      type="tel"
                      name="suPhone"
                      maxlength="10"
                      placeholder="10-digit mobile number"
                      [ngModel]="suPhone()"
                      (ngModelChange)="suPhone.set($event); suPhoneDbStatus.set('idle')"
                      (blur)="checkNaukriPhoneDb()"
                    />
                  </div>
                  @if (suErrors()['phone']) {
                    <span class="field-err">{{ suErrors()['phone'] }}</span>
                  } @else if (suPhoneDbStatus() === 'taken') {
                    <span class="field-err">This mobile number is already active in JobScout for Naukri (duplicate blocked).</span>
                  } @else if (suPhoneDbStatus() === 'available') {
                    <span style="font-size:11px;color:#059669;font-weight:600">&#10003; Mobile clear in JobScout registry</span>
                  }
                </label>
              </div>

              <div class="section-label">Work Status <em class="req">*</em></div>
              <div class="work-cards">
                <button type="button" class="work-card" [class.active]="suWorkStatus() === 'EXPERIENCED'" (click)="suWorkStatus.set('EXPERIENCED')">
                  <strong>I'm Experienced</strong>
                  <span class="muted">I have work experience (excluding internships)</span>
                </button>
                <button type="button" class="work-card" [class.active]="suWorkStatus() === 'FRESHER'" (click)="suWorkStatus.set('FRESHER')">
                  <strong>I'm a Fresher</strong>
                  <span class="muted">I am a student / haven't worked after graduation</span>
                </button>
              </div>

              <div class="three-col">
                <label class="field">
                  <span>Current City <em class="req">*</em></span>
                  <input type="text" name="suCity" placeholder="e.g. Bengaluru, Hyderabad, Chennai" [ngModel]="suCity()" (ngModelChange)="suCity.set($event)" />
                  @if (suErrors()['city']) { <span class="field-err">{{ suErrors()['city'] }}</span> }
                </label>
                <label class="field">
                  <span>Target Role / Keywords <em class="req">*</em></span>
                  <input type="text" name="suKeywords" placeholder="e.g. Java Developer, Spring Boot, AWS" [ngModel]="suKeywords()" (ngModelChange)="suKeywords.set($event)" />
                  @if (suErrors()['keywords']) { <span class="field-err">{{ suErrors()['keywords'] }}</span> }
                </label>
                <label class="field">
                  <span>Notice Period</span>
                  <select name="suNotice" [ngModel]="suNoticePeriod()" (ngModelChange)="suNoticePeriod.set($event)">
                    <option value="15 Days or less">15 Days or less</option>
                    <option value="1 Month">1 Month</option>
                    <option value="2 Months">2 Months</option>
                    <option value="3 Months">3 Months</option>
                    <option value="More than 3 Months">More than 3 Months</option>
                  </select>
                </label>
              </div>

              @if (suWorkStatus() === 'EXPERIENCED') {
                <div class="section-label">Employment Details</div>
                <div class="four-col">
                  <label class="field">
                    <span>Total Exp (Years) <em class="req">*</em></span>
                    <input type="number" name="suExp" min="0" max="45" [ngModel]="suExpYears()" (ngModelChange)="suExpYears.set($event)" />
                    @if (suErrors()['expYears']) { <span class="field-err">{{ suErrors()['expYears'] }}</span> }
                  </label>
                  <label class="field">
                    <span>Current Company <em class="req">*</em></span>
                    <input type="text" name="suComp" placeholder="e.g. TCS, Infosys, Wipro" [ngModel]="suCompany()" (ngModelChange)="suCompany.set($event)" />
                    @if (suErrors()['company']) { <span class="field-err">{{ suErrors()['company'] }}</span> }
                  </label>
                  <label class="field">
                    <span>Current Designation <em class="req">*</em></span>
                    <input type="text" name="suDesig" placeholder="e.g. Senior Software Engineer" [ngModel]="suDesignation()" (ngModelChange)="suDesignation.set($event)" />
                    @if (suErrors()['designation']) { <span class="field-err">{{ suErrors()['designation'] }}</span> }
                  </label>
                  <label class="field">
                    <span>Current / Expected CTC (LPA)</span>
                    <div class="two-col">
                      <input type="text" name="suCtc" placeholder="Cur e.g. 12" [ngModel]="suCurrentCtc()" (ngModelChange)="suCurrentCtc.set($event)" />
                      <input type="text" name="suExpCtc" placeholder="Exp e.g. 16" [ngModel]="suExpectedCtc()" (ngModelChange)="suExpectedCtc.set($event)" />
                    </div>
                  </label>
                </div>
              } @else {
                <div class="section-label">Education Details</div>
                <div class="three-col">
                  <label class="field">
                    <span>Highest Qualification <em class="req">*</em></span>
                    <select name="suDeg" [ngModel]="suDegree()" (ngModelChange)="suDegree.set($event)">
                      <option value="B.Tech/B.E.">B.Tech / B.E.</option>
                      <option value="B.Sc">B.Sc</option>
                      <option value="BCA">BCA</option>
                      <option value="MCA">MCA</option>
                      <option value="M.Tech">M.Tech</option>
                      <option value="MBA/PGDM">MBA / PGDM</option>
                      <option value="B.Com">B.Com</option>
                      <option value="Other">Other</option>
                    </select>
                  </label>
                  <label class="field">
                    <span>University / College <em class="req">*</em></span>
                    <input type="text" name="suUniv" placeholder="e.g. Anna University" [ngModel]="suUniversity()" (ngModelChange)="suUniversity.set($event)" />
                    @if (suErrors()['university']) { <span class="field-err">{{ suErrors()['university'] }}</span> }
                  </label>
                  <label class="field">
                    <span>Passing Year <em class="req">*</em></span>
                    <input type="number" name="suPassYr" min="1995" max="2030" [ngModel]="suPassingYear()" (ngModelChange)="suPassingYear.set($event)" />
                    @if (suErrors()['passingYear']) { <span class="field-err">{{ suErrors()['passingYear'] }}</span> }
                  </label>
                </div>
              }

              <div class="section-label">Desired Career Preferences</div>
              <div class="three-col">
                <label class="field">
                  <span>Current Industry</span>
                  <select name="suInd" [ngModel]="suIndustry()" (ngModelChange)="suIndustry.set($event)">
                    <option value="IT Services & Consulting">IT Services &amp; Consulting</option>
                    <option value="Software Product">Software Product</option>
                    <option value="Banking & Financial Services">Banking &amp; Financial Services</option>
                    <option value="Healthcare & Pharma">Healthcare &amp; Pharma</option>
                    <option value="E-Commerce / Internet">E-Commerce / Internet</option>
                  </select>
                </label>
                <label class="field">
                  <span>Department</span>
                  <select name="suDept" [ngModel]="suDepartment()" (ngModelChange)="suDepartment.set($event)">
                    <option value="Engineering - Software & QA">Engineering - Software &amp; QA</option>
                    <option value="Project & Program Management">Project &amp; Program Management</option>
                    <option value="IT & Information Security">IT &amp; Information Security</option>
                    <option value="Data Science & Analytics">Data Science &amp; Analytics</option>
                    <option value="Consulting">Consulting</option>
                  </select>
                </label>
                <label class="field">
                  <span>Preferred Shift &amp; Type</span>
                  <select name="suShift" [ngModel]="suShift()" (ngModelChange)="suShift.set($event)">
                    <option value="Day">Day Shift · Full-Time Permanent</option>
                    <option value="Flexible">Flexible Shift · Full-Time Permanent</option>
                    <option value="Night">Night Shift · Full-Time Permanent</option>
                  </select>
                </label>
              </div>

              <div class="btn-row" style="margin-top:8px">
                <button
                  type="submit"
                  class="btn btn-accent"
                  [disabled]="signupStarting() || (signupTargetId() === '__NEW__' && store.seatLimitReached())"
                >
                  {{ signupTargetId() === '__NEW__' && store.seatLimitReached() ? 'Seat Limit Reached — Top Up Required' : (signupStarting() ? 'Submitting to Naukri…' : 'Register & Create Naukri Account') }}
                </button>
                <button type="button" class="btn" (click)="resetSignupForm()">Reset Form</button>
              </div>
            </form>
          }
        </div>
        }
      }

      <!-- ================================================================== -->
      <!-- TAB 2: INVITE EXISTING NAUKRI USERS TO OUR PORTAL                  -->
      <!-- ================================================================== -->
      @if (activeTab() === 'invite') {
        <div class="invite-split">
          <!-- PANEL A: SEND SELF-ONBOARDING INVITE LINK TO EXISTING NAUKRI USER -->
          <div class="panel-card">
            <div class="panel-head">
              <div>
                <h3>A. Send Invite Link to Existing Naukri User</h3>
                <p class="muted">Generate a 7-day portal invite link so an existing Naukri user can self-onboard cleanly.</p>
              </div>
            </div>

            <form class="form-grid" (ngSubmit)="generateNaukriInvite()" novalidate>
              <label class="field">
                <span>Candidate Full Name <em class="req">*</em></span>
                <input
                  type="text"
                  name="invName"
                  placeholder="e.g. Priya Nair"
                  [ngModel]="invFullName()"
                  (ngModelChange)="invFullName.set($event)"
                />
                @if (invErrors()['fullName']) { <span class="field-err">{{ invErrors()['fullName'] }}</span> }
              </label>
              <div class="two-col">
                <label class="field">
                  <span>Candidate Email (Optional)</span>
                  <input
                    type="email"
                    name="invEmail"
                    placeholder="priya&#64;email.com"
                    [ngModel]="invEmail()"
                    (ngModelChange)="invEmail.set($event)"
                  />
                  @if (invErrors()['email']) { <span class="field-err">{{ invErrors()['email'] }}</span> }
                </label>
                <label class="field">
                  <span>Target Role / Batch Note</span>
                  <input
                    type="text"
                    name="invNote"
                    placeholder="e.g. Senior Java — Batch 12"
                    [ngModel]="invBatchNote()"
                    (ngModelChange)="invBatchNote.set($event)"
                  />
                </label>
              </div>

              <div class="mod-checks">
                <span class="muted" style="font-weight:600; font-size:12px">Portal Modules:</span>
                <label class="chk-pill">
                  <input type="checkbox" [checked]="true" disabled />
                  Naukri (Required)
                </label>
                <span class="chk-pill" style="cursor:default">✓ Naukri</span>
              </div>

              <button type="submit" class="btn btn-accent" [disabled]="creatingInvite() || store.seatLimitReached()">
                {{ store.seatLimitReached() ? 'Seat Limit Reached — Top Up Required' : (creatingInvite() ? 'Generating Link…' : 'Generate Naukri Portal Invite Link') }}
              </button>
            </form>

            @if (generatedInviteUrl()) {
              <div class="invite-result">
                <div class="muted" style="font-weight:600">7-Day Invite Link Ready:</div>
                <div class="invite-url-row">
                  <input type="text" readonly [value]="generatedInviteUrl()" />
                  <button type="button" class="btn btn-sm btn-accent" (click)="copyText(generatedInviteUrl())">Copy Link</button>
                </div>
                <div class="btn-row" style="margin-top:4px">
                  <a
                    class="btn btn-sm"
                    [href]="'https://wa.me/?text=' + encodeUri('Join our placement portal & connect your Naukri profile: ' + generatedInviteUrl())"
                    target="_blank"
                    rel="noopener"
                  >
                    Share on WhatsApp ↗
                  </a>
                  @if (invEmail().trim()) {
                    <a
                      class="btn btn-sm"
                      [href]="'mailto:' + invEmail().trim() + '?subject=Naukri%20Portal%20Invite&body=' + encodeUri('Please complete your Naukri portal onboarding here: ' + generatedInviteUrl())"
                    >
                      Open Email Draft ↗
                    </a>
                  }
                </div>
              </div>
            }

            @if (naukriInvites().length) {
              <div class="invites-list">
                <div class="section-label">Recent Naukri Invites ({{ naukriInvites().length }})</div>
                @for (inv of naukriInvites().slice(0, 6); track inv.token) {
                  <div class="invite-row">
                    <div>
                      <strong>{{ inv.label || 'Naukri Invite' }}</strong>
                      <div class="muted" style="font-size:11.5px">{{ inv.createdAt | date:'mediumDate' }}</div>
                    </div>
                    <div class="btn-row">
                      <span class="badge" [class.badge-green]="inv.used" [class.badge-amber]="!inv.used">
                        {{ inv.used ? 'Joined' : 'Pending' }}
                      </span>
                      @if (!inv.used) {
                        <button type="button" class="btn btn-sm" (click)="copyInviteToken(inv.token)">Copy</button>
                      }
                    </div>
                  </div>
                }
              </div>
            }
          </div>

          <!-- PANEL B: DIRECTLY ONBOARD & CONNECT EXISTING NAUKRI ACCOUNT -->
          <div class="panel-card">
            <div class="panel-head">
              <div>
                <h3>B. Directly Connect Existing Naukri Account</h3>
                <p class="muted">Import an existing Naukri user into our portal with OTP verification. Existing Naukri CV is never modified.</p>
              </div>
            </div>

            @if (connectStatus() === 'CONNECTED') {
              <div class="notice notice-green">
                <span><strong>Existing Naukri Account Connected!</strong> Ready for 3-green-tick auto-apply.</span>
                <button type="button" class="btn btn-sm btn-accent" style="margin-left:auto" (click)="switchTab('queue')">Go to Auto-Apply</button>
              </div>
            } @else if (connectStatus() === 'OTP_REQUIRED') {
              <form class="otp-box" (ngSubmit)="submitFlowOtp('connect')">
                <div class="otp-title">Enter Existing Naukri Login OTP</div>
                <p class="muted">{{ connectPrompt() || 'Enter the 6-digit OTP sent by Naukri to verify login.' }}</p>
                @if (connectError()) {
                  <div class="field-err">{{ connectError() }}</div>
                }
                <div class="otp-row">
                  <input
                    type="text"
                    name="connOtp"
                    maxlength="8"
                    placeholder="Enter 6-digit OTP"
                    [ngModel]="connectOtp()"
                    (ngModelChange)="connectOtp.set($event)"
                    required
                  />
                  <button type="submit" class="btn btn-accent" [disabled]="connectSubmittingOtp()">
                    {{ connectSubmittingOtp() ? 'Verifying…' : 'Verify & Connect' }}
                  </button>
                </div>
              </form>
            } @else if (connectStatus() === 'SETUP_IN_PROGRESS') {
              <div class="notice notice-blue">
                <span><strong>Connecting Existing Naukri…</strong> {{ connectPrompt() || 'Signing in cleanly (CV will not be modified)...' }}</span>
              </div>
            } @else {
              <form class="form-grid" (ngSubmit)="submitConnectExisting()" novalidate>
                @if (connectError()) {
                  <div class="notice notice-red">
                    <span class="notice-dot">!</span>
                    <span>{{ connectError() }}</span>
                  </div>
                }

                <label class="field">
                  <span>Portal Candidate <em class="req">*</em></span>
                  <select [ngModel]="connTargetId()" (ngModelChange)="onConnTargetChange($event)" name="connTargetId">
                    @if (!store.students().length) {
                      <option value="">No enrolled candidates — enroll in Candidates tab first</option>
                    }
                    @for (c of store.students(); track c.id) {
                      <option [value]="c.id">{{ c.locked_full_name }} ({{ c.email }})</option>
                    }
                  </select>
                </label>

                @if (connTargetId() === '__NEW__') {
                  <div class="two-col">
                    <label class="field">
                      <span>Candidate Full Name <em class="req">*</em></span>
                      <input type="text" name="cName" placeholder="Full Name" [ngModel]="connFullName()" (ngModelChange)="connFullName.set($event)" />
                      @if (connErrors()['fullName']) { <span class="field-err">{{ connErrors()['fullName'] }}</span> }
                    </label>
                    <label class="field">
                      <span>Current City <em class="req">*</em></span>
                      <input type="text" name="cCity" placeholder="e.g. Hyderabad, Bengaluru" [ngModel]="connCity()" (ngModelChange)="connCity.set($event)" />
                      @if (connErrors()['city']) { <span class="field-err">{{ connErrors()['city'] }}</span> }
                    </label>
                  </div>
                  <div class="two-col">
                    <label class="field">
                      <span>Target Role / Keywords <em class="req">*</em></span>
                      <input type="text" name="cKw" placeholder="e.g. Delivery Manager, Agile" [ngModel]="connKeywords()" (ngModelChange)="connKeywords.set($event)" />
                      @if (connErrors()['keywords']) { <span class="field-err">{{ connErrors()['keywords'] }}</span> }
                    </label>
                    <label class="field">
                      <span>Mobile Number (Optional, 10 digits)</span>
                      <input type="tel" name="cPhone" maxlength="10" placeholder="9876543210" [ngModel]="connPhone()" (ngModelChange)="connPhone.set($event)" />
                      @if (connErrors()['phone']) { <span class="field-err">{{ connErrors()['phone'] }}</span> }
                    </label>
                  </div>
                }

                <label class="field">
                  <span>Existing Naukri Email ID <em class="req">*</em></span>
                  <input type="email" name="cEmail" placeholder="existing.naukri&#64;email.com" [ngModel]="connEmail()" (ngModelChange)="connEmail.set($event)" />
                  @if (connErrors()['email']) { <span class="field-err">{{ connErrors()['email'] }}</span> }
                </label>

                <label class="field">
                  <span>Existing Naukri Password <em class="req">*</em></span>
                  <div class="pw-wrap">
                    <input [type]="showConnPw() ? 'text' : 'password'" name="cPw" placeholder="Enter existing Naukri password" [ngModel]="connPassword()" (ngModelChange)="connPassword.set($event)" />
                    <button type="button" class="pw-eye" (click)="showConnPw.set(!showConnPw())">{{ showConnPw() ? 'Hide' : 'Show' }}</button>
                  </div>
                  @if (connErrors()['password']) { <span class="field-err">{{ connErrors()['password'] }}</span> }
                </label>

                <button
                  type="submit"
                  class="btn btn-accent"
                  [disabled]="connectStarting() || (connTargetId() === '__NEW__' && store.seatLimitReached())"
                >
                  {{ connTargetId() === '__NEW__' && store.seatLimitReached() ? 'Seat Limit Reached — Top Up Required' : (connectStarting() ? 'Connecting…' : 'Connect Existing Naukri Account') }}
                </button>
              </form>
            }
          </div>
        </div>
      }
    </section>

    <!-- LOGS SIDE DRAWER -->
    @if (logsCandidate(); as lc) {
      <div class="drawer-backdrop" (click)="logsCandidate.set(null)">
        <div class="drawer-panel" (click)="$event.stopPropagation()">
          <div class="modal-head">
            <div>
              <h3>Naukri Logs — {{ lc.locked_full_name }}</h3>
              <div class="muted">{{ candidateLogs(lc.id).length }} recorded applications</div>
            </div>
            <button type="button" class="btn btn-sm" (click)="logsCandidate.set(null)">Close</button>
          </div>
          <div class="modal-body">
            @for (log of candidateLogs(lc.id); track log.id) {
              <div class="log-item">
                <div class="title-row">
                  <strong>{{ log.title }}</strong>
                  <span class="badge badge-green">{{ log.status }}</span>
                </div>
                <div class="muted" style="font-size:12px">{{ log.company }} &middot; {{ log.applied_at | date:'short' }}</div>
                @if (log.url) {
                  <a [href]="log.url" target="_blank" rel="noopener" style="font-size:12px; color:#c2410c">Open Job ↗</a>
                }
              </div>
            } @empty {
              <div class="muted empty">No Naukri applications logged yet.</div>
            }
          </div>
        </div>
      </div>
    }

    <!-- AI KEYWORDS MODAL -->
    @if (aiTarget()) {
      <div class="modal-backdrop" (click)="aiTarget.set(null)">
        <form class="modal-box ai-box" (click)="$event.stopPropagation()" (ngSubmit)="runAiKeywords()">
          <div class="modal-head">
            <h3>✨ AI Keywords — {{ aiTarget()?.locked_full_name }}</h3>
            <button type="button" class="btn btn-sm" (click)="aiTarget.set(null)">Close</button>
          </div>
          <div class="modal-body">
            <label class="field">
              <span>Target Role / Tech Stack</span>
              <input
                type="text"
                name="aiPrompt"
                placeholder="e.g. Senior Technical Delivery Manager, Cloud & Agile"
                [ngModel]="aiPrompt()"
                (ngModelChange)="aiPrompt.set($event)"
                required
              />
            </label>
            <button type="submit" class="btn btn-accent" [disabled]="generatingAi()">
              {{ generatingAi() ? 'Generating…' : 'Generate & Save Keywords' }}
            </button>
          </div>
        </form>
      </div>
    }
  `,
  styles: [`
    .card-head { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 12px; padding-bottom: 14px; border-bottom: 1px solid #e2e8f0; margin-bottom: 14px; }
    .card-head h2 { margin: 0; font-size: 16px; color: #0f172a; }
    .sub-tabs { display: flex; flex-wrap: wrap; gap: 6px; }
    .sub-tab { border: 1px solid #cbd5e1; background: #f8fafc; color: #475569; border-radius: 8px; padding: 7px 12px; font-size: 12.5px; font-weight: 600; cursor: pointer; }
    .sub-tab.active { border-color: #ea580c; background: #fff7ed; color: #c2410c; }
    .toolbar { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 10px; margin-bottom: 14px; }
    .search-input { width: min(260px, 100%); padding: 7px 11px; font-size: 12.5px; border: 1px solid #cbd5e1; border-radius: 8px; }
    .cards-stack { display: flex; flex-direction: column; gap: 14px; }
    .copilot-card { border: 1px solid #fde68a; background: #fffbeb; border-radius: 12px; padding: 14px 16px; margin-bottom: 14px; display: flex; flex-direction: column; gap: 10px; }
    .copilot-head { display: flex; justify-content: space-between; align-items: center; gap: 10px; flex-wrap: wrap; }
    .copilot-row { background: #fff; border: 1px solid #fde68a; border-radius: 9px; padding: 10px 12px; display: flex; justify-content: space-between; align-items: center; gap: 10px; flex-wrap: wrap; }
    .nk-card, .panel-card { border: 1px solid #e2e8f0; border-radius: 12px; padding: 16px 18px; background: #fff; display: flex; flex-direction: column; gap: 12px; }
    .panel-head { display: flex; justify-content: space-between; align-items: flex-start; gap: 10px; padding-bottom: 10px; border-bottom: 1px solid #f1f5f9; }
    .panel-head h3 { margin: 0; font-size: 15px; color: #0f172a; }
    .panel-head p { margin: 3px 0 0; font-size: 12.5px; }
    .invite-split { display: grid; grid-template-columns: repeat(auto-fit, minmax(340px, 1fr)); gap: 16px; align-items: start; }
    .nk-head { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: flex-start; gap: 12px; }
    .title-row { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
    .meta-line { margin-top: 3px; font-size: 12.5px; }
    .btn-row { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; }
    .btn-danger { border-color: #fca5a5; color: #dc2626; background: #fef2f2; }
    .btn-ai { border-color: #fed7aa; background: #fff7ed; color: #c2410c; font-weight: 600; }
    .btn-setup { border-color: #bfdbfe; background: #eff6ff; color: #1d4ed8; font-weight: 600; }
    .notice { display: flex; align-items: center; gap: 8px; padding: 9px 12px; border-radius: 8px; font-size: 12.5px; flex-wrap: wrap; }
    .notice-amber { background: #fffbeb; border: 1px solid #fde68a; color: #92400e; }
    .notice-red { background: #fef2f2; border: 1px solid #fecaca; color: #991b1b; }
    .notice-blue { background: #eff6ff; border: 1px solid #bfdbfe; color: #1e40af; }
    .notice-green { background: #f0fdf4; border: 1px solid #bbf7d0; color: #166534; }
    .notice-dot { width: 18px; height: 18px; border-radius: 999px; background: currentColor; color: #fff; display: inline-flex; align-items: center; justify-content: center; font-size: 11px; font-weight: 700; flex-shrink: 0; }
    .metrics-grid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 8px; }
    .metric-box { background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 9px; padding: 8px 10px; min-width: 0; }
    .metric-label { font-size: 9.5px; font-weight: 700; color: #64748b; letter-spacing: 0.03em; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .metric-val { font-size: 18px; font-weight: 700; color: #0f172a; margin-top: 2px; }
    .metric-val.green { color: #059669; }
    .metric-val.red { color: #dc2626; }
    .quota-bar-wrap { display: flex; flex-direction: column; gap: 5px; }
    .quota-bar-meta { display: flex; justify-content: space-between; font-size: 12px; color: #334155; }
    .quota-track { height: 6px; border-radius: 999px; background: #e2e8f0; overflow: hidden; }
    .quota-fill { height: 100%; background: #059669; border-radius: 999px; }
    .feed-box { background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 10px; padding: 10px 12px; display: flex; flex-direction: column; gap: 6px; }
    .feed-head { font-size: 12px; color: #334155; display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px; }
    .feed-head-left { display: inline-flex; align-items: center; gap: 6px; flex-wrap: wrap; }
    .feed-total { font-weight: 600; }
    .feed-row { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; font-size: 12px; padding-top: 6px; border-top: 1px solid #e2e8f0; }
    .feed-title { color: #0f172a; }
    .feed-right { margin-left: auto; display: inline-flex; align-items: center; gap: 8px; }
    .feed-reason { font-size: 11.5px; }
    .view-link { display: inline-flex; align-items: center; gap: 2px; font-size: 11.5px; font-weight: 600; color: #2563eb; background: #eff6ff; border: 1px solid #bfdbfe; border-radius: 6px; padding: 2px 7px; text-decoration: none; white-space: nowrap; }
    .view-link:hover { background: #dbeafe; border-color: #93c5fd; }
    .pulse-dot { width: 7px; height: 7px; border-radius: 999px; background: #2563eb; display: inline-block; box-shadow: 0 0 0 3px rgba(37, 99, 235, 0.22); flex-shrink: 0; }
    .kw-section { display: flex; flex-direction: column; gap: 8px; padding-top: 10px; border-top: 1px solid #f1f5f9; }
    .kw-head { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 8px; }
    .kw-label { font-size: 12.5px; font-weight: 600; color: #334155; }
    .kw-actions { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
    .kw-actions input { width: min(190px, 100%); padding: 5px 9px; font-size: 12px; border: 1px solid #cbd5e1; border-radius: 8px; }
    .kw-pills { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
    .kw-pill { display: inline-flex; align-items: center; gap: 5px; background: #f8fafc; border: 1px solid #cbd5e1; color: #1e293b; border-radius: 999px; padding: 3px 9px; font-size: 11.5px; font-weight: 500; }
    .kw-pill.kw-active { background: #eff6ff; border-color: #3b82f6; color: #1d4ed8; font-weight: 700; box-shadow: 0 0 0 2px rgba(59, 130, 246, 0.14); }
    .kw-pill.kw-done { background: #f0fdf4; border-color: #86efac; color: #15803d; }
    .kw-check { font-weight: 700; color: #16a34a; font-size: 11px; }
    .kw-count { font-size: 10.5px; font-weight: 600; background: rgba(15, 23, 42, 0.06); color: #334155; border-radius: 999px; padding: 1px 6px; }
    .kw-pill.kw-active .kw-count { background: #dbeafe; color: #1e40af; }
    .kw-pill.kw-done .kw-count { background: #dcfce7; color: #166534; }
    .kw-live-tag { font-size: 9.5px; font-weight: 700; letter-spacing: 0.04em; background: #2563eb; color: #fff; border-radius: 999px; padding: 1px 6px; }
    .kw-x { border: none; background: transparent; color: #64748b; cursor: pointer; font-size: 13px; line-height: 1; padding: 0 2px; }
    .kw-x:hover { color: #dc2626; }
    .more-pill { border: 1px dashed #cbd5e1; background: #fff; color: #475569; border-radius: 999px; padding: 3px 10px; font-size: 11.5px; cursor: pointer; }
    .section-label { font-size: 11.5px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.05em; color: #64748b; margin-top: 4px; }
    .form-grid { display: flex; flex-direction: column; gap: 11px; }
    .two-col { display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: 10px; }
    .three-col { display: grid; grid-template-columns: repeat(auto-fit, minmax(190px, 1fr)); gap: 10px; }
    .four-col { display: grid; grid-template-columns: repeat(auto-fit, minmax(160px, 1fr)); gap: 10px; }
    .field { display: flex; flex-direction: column; gap: 4px; font-size: 12.5px; font-weight: 600; color: #334155; }
    .field input { padding: 8px 11px; font-size: 13px; border: 1px solid #cbd5e1; border-radius: 8px; background-color: #fff; width: 100%; box-sizing: border-box; }
    .field select { padding: 8px 32px 8px 11px; font-size: 13px; border: 1px solid #cbd5e1; border-radius: 8px; background-color: #fff; width: 100%; box-sizing: border-box; }
    .req { color: #dc2626; font-style: normal; }
    .field-err { font-size: 11.5px; color: #dc2626; font-weight: 500; }
    .input-err { border-color: #dc2626 !important; box-shadow: 0 0 0 2px rgba(220, 38, 38, 0.12); }
    .inline-link { border: none; background: transparent; color: #0071e3; font-weight: 700; font-size: 11.5px; padding: 0 3px; cursor: pointer; text-decoration: underline; }
    .pw-wrap, .phone-wrap { display: flex; align-items: stretch; border: 1px solid #cbd5e1; border-radius: 8px; overflow: hidden; background: #fff; }
    .pw-wrap input, .phone-wrap input { border: none; outline: none; flex: 1; padding: 8px 10px; font-size: 13px; }
    .pw-eye { border: none; border-left: 1px solid #e2e8f0; background: #f8fafc; color: #475569; padding: 0 10px; font-size: 11.5px; font-weight: 600; cursor: pointer; }
    .phone-cc { display: inline-flex; align-items: center; padding: 0 10px; background: #f8fafc; border-right: 1px solid #e2e8f0; font-size: 12.5px; color: #475569; font-weight: 600; }
    .work-cards { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 10px; }
    .work-card { text-align: left; border: 1px solid #cbd5e1; background: #f8fafc; border-radius: 10px; padding: 12px 14px; display: flex; flex-direction: column; gap: 3px; cursor: pointer; }
    .work-card.active { border-color: #ea580c; background: #fff7ed; box-shadow: 0 0 0 2px rgba(234,88,12,0.12); }
    .work-card strong { font-size: 13.5px; color: #0f172a; }
    .work-card span { font-size: 12px; }
    .mod-checks { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
    .chk-pill { display: inline-flex; align-items: center; gap: 5px; font-size: 12px; color: #334155; background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 999px; padding: 4px 10px; cursor: pointer; }
    .otp-box { background: #f8fafc; border: 1px solid #bfdbfe; border-radius: 10px; padding: 14px; display: flex; flex-direction: column; gap: 8px; }
    .otp-title { font-size: 14px; font-weight: 700; color: #0f172a; }
    .otp-row { display: flex; gap: 8px; flex-wrap: wrap; }
    .otp-row input { flex: 1; min-width: 160px; padding: 8px 10px; font-size: 14px; letter-spacing: 0.15em; border: 1px solid #cbd5e1; border-radius: 8px; }
    .invite-result { background: #f0fdf4; border: 1px solid #bbf7d0; border-radius: 10px; padding: 12px; display: flex; flex-direction: column; gap: 6px; }
    .invite-url-row { display: flex; gap: 8px; }
    .invite-url-row input { flex: 1; padding: 6px 10px; font-size: 12px; border: 1px solid #cbd5e1; border-radius: 8px; background: #fff; }
    .invites-list { display: flex; flex-direction: column; gap: 8px; margin-top: 6px; }
    .invite-row { background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; padding: 9px 12px; display: flex; justify-content: space-between; align-items: center; gap: 10px; }
    .modal-backdrop { position: fixed; inset: 0; background: rgba(15,23,42,0.45); backdrop-filter: blur(4px); display: flex; align-items: center; justify-content: center; padding: 20px; z-index: 1000; }
    .modal-box { background: #fff; border: 1px solid #e2e8f0; border-radius: 14px; width: min(460px, 100%); max-height: 88vh; display: flex; flex-direction: column; overflow: hidden; }
    .modal-head { flex-shrink: 0; display: flex; justify-content: space-between; align-items: center; gap: 12px; padding: 16px 20px; border-bottom: 1px solid #e2e8f0; }
    .modal-head h3 { margin: 0; font-size: 16px; color: #0f172a; }
    .modal-body { flex: 1 1 auto; min-height: 0; padding: 16px 20px; overflow-y: auto; background: #f8fafc; display: flex; flex-direction: column; gap: 12px; }
    .drawer-backdrop { position: fixed; inset: 0; background: rgba(15,23,42,0.4); display: flex; justify-content: flex-end; z-index: 1050; }
    .drawer-panel { width: min(440px, 100%); height: 100%; background: #fff; display: flex; flex-direction: column; box-shadow: -12px 0 40px rgba(15,23,42,0.16); }
    .log-item { background: #fff; border: 1px solid #e2e8f0; border-radius: 8px; padding: 10px 12px; display: flex; flex-direction: column; gap: 4px; }
    .empty { padding: 24px; text-align: center; }
    .pager-bar { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 10px; margin-top: 14px; padding-top: 12px; border-top: 1px solid #e2e8f0; font-size: 12.5px; }
    .pager-controls { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
    .pager-size { display: inline-flex; align-items: center; gap: 6px; }
    .pager-size select { width: auto; min-width: 64px; padding: 4px 8px; font-size: 12px; }
    .pager-page { font-weight: 600; color: #334155; padding: 0 4px; }
    .gate-strip { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; margin-top: 6px; }
    .gate-step { font-size: 11px; font-weight: 700; padding: 2px 9px; border-radius: 999px; border: 1px solid #fcd34d; background: #fffbeb; color: #92400e; cursor: pointer; font-family: inherit; }
    .gate-step.done { border-color: #86efac; background: #f0fdf4; color: #166534; }
  `],
})
export class NaukriMfeComponent implements OnInit, OnDestroy {
  readonly store = inject(InstituteStore);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  readonly Math = Math;

  readonly activeTab = signal<NaukriTab>('queue');
  readonly query = signal('');
  readonly queuePage = signal(1);
  readonly queuePageSize = signal(10);
  readonly kwDrafts = signal<Record<string, string>>({});
  readonly expandedKw = signal<Record<string, boolean>>({});
  readonly logsCandidate = signal<Candidate | null>(null);
  readonly aiTarget = signal<Candidate | null>(null);
  readonly aiPrompt = signal('');
  readonly generatingAi = signal(false);

  // --- TAB 1: DITTO NAUKRI SIGNUP STATE ---
  readonly naukriOnboardMode = signal<'existing' | 'fresh'>('existing');
  readonly signupTargetId = signal<string>('__NEW__');
  readonly suFullName = signal('');
  readonly suEmail = signal('');
  readonly suEmailDbStatus = signal<'idle' | 'checking' | 'available' | 'taken'>('idle');
  readonly suPassword = signal('');
  readonly showSuPw = signal(false);
  readonly suPhone = signal('');
  readonly suPhoneDbStatus = signal<'idle' | 'checking' | 'available' | 'taken'>('idle');

  async checkNaukriEmailDb(): Promise<void> {
    const email = this.suEmail().trim().toLowerCase();
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
      this.suEmailDbStatus.set('idle');
      return;
    }
    this.suEmailDbStatus.set('checking');
    try {
      const res = await this.store.api<{ emailExists: boolean }>(
        `/api/portal-accounts/naukri/check?email=${encodeURIComponent(email)}`
      );
      this.suEmailDbStatus.set(res?.emailExists ? 'taken' : 'available');
    } catch {
      this.suEmailDbStatus.set('idle');
    }
  }

  async checkNaukriPhoneDb(): Promise<void> {
    const digits = this.suPhone().replace(/[^0-9]/g, '');
    if (digits.length < 10) {
      this.suPhoneDbStatus.set('idle');
      return;
    }
    this.suPhoneDbStatus.set('checking');
    try {
      const res = await this.store.api<{ phoneExists: boolean }>(
        `/api/portal-accounts/naukri/check?phone=${encodeURIComponent('91' + digits)}`
      );
      this.suPhoneDbStatus.set(res?.phoneExists ? 'taken' : 'available');
    } catch {
      this.suPhoneDbStatus.set('idle');
    }
  }
  readonly suWorkStatus = signal<'EXPERIENCED' | 'FRESHER'>('EXPERIENCED');
  readonly suCity = signal('');
  readonly suKeywords = signal('');
  readonly suNoticePeriod = signal('15 Days or less');
  readonly suExpYears = signal<number>(2);
  readonly suCompany = signal('');
  readonly suDesignation = signal('');
  readonly suCurrentCtc = signal('');
  readonly suExpectedCtc = signal('');
  readonly suDegree = signal('B.Tech/B.E.');
  readonly suUniversity = signal('');
  readonly suPassingYear = signal<number>(2024);
  readonly suIndustry = signal('IT Services & Consulting');
  readonly suDepartment = signal('Engineering - Software & QA');
  readonly suShift = signal('Day');
  readonly suErrors = signal<Record<string, string>>({});
  readonly signupSessionId = signal<string | null>(null);
  readonly signupStatus = signal<string>('IDLE');
  readonly signupPrompt = signal<string | null>(null);
  readonly signupError = signal<string | null>(null);
  readonly signupStarting = signal(false);
  readonly quotaRefreshKey = signal(0);
  readonly signupOtp = signal('');
  readonly signupSubmittingOtp = signal(false);

  // --- TAB 2A: INVITE EXISTING NAUKRI USER VIA LINK ---
  readonly invFullName = signal('');
  readonly invEmail = signal('');
  readonly invBatchNote = signal('');
  readonly invErrors = signal<Record<string, string>>({});
  readonly creatingInvite = signal(false);
  readonly generatedInviteUrl = signal('');

  // --- TAB 2B: DIRECT CONNECT EXISTING NAUKRI ACCOUNT ---
  readonly connTargetId = signal<string>('__NEW__');
  readonly connFullName = signal('');
  readonly connCity = signal('');
  readonly connKeywords = signal('');
  readonly connPhone = signal('');
  readonly connEmail = signal('');
  readonly connPassword = signal('');
  readonly showConnPw = signal(false);
  readonly connErrors = signal<Record<string, string>>({});
  readonly connectSessionId = signal<string | null>(null);
  readonly connectStatus = signal<string>('IDLE');
  readonly connectPrompt = signal<string | null>(null);
  readonly connectError = signal<string | null>(null);
  readonly connectStarting = signal(false);
  readonly connectOtp = signal('');
  readonly connectSubmittingOtp = signal(false);

  private pollTimers: Record<'signup' | 'connect', ReturnType<typeof setTimeout> | null> = {
    signup: null,
    connect: null,
  };

  readonly filtered = computed(() => {
    const q = this.query().trim().toLowerCase();
    const list = this.store.students();
    if (!q) return list;
    return list.filter(
      (s) =>
        s.locked_full_name.toLowerCase().includes(q) ||
        s.email.toLowerCase().includes(q) ||
        (s.approved_keywords || []).some((k) => k.toLowerCase().includes(q))
    );
  });

  readonly queueTotalPages = computed(() => Math.max(1, Math.ceil(this.filtered().length / this.queuePageSize())));
  readonly safeQueuePage = computed(() => Math.min(this.queuePage(), this.queueTotalPages()));
  readonly pagedQueue = computed(() => {
    const start = (this.safeQueuePage() - 1) * this.queuePageSize();
    return this.filtered().slice(start, start + this.queuePageSize());
  });
  readonly queuePageStart = computed(() => (this.filtered().length ? (this.safeQueuePage() - 1) * this.queuePageSize() + 1 : 0));
  readonly queuePageEnd = computed(() => Math.min(this.safeQueuePage() * this.queuePageSize(), this.filtered().length));

  onQueryChange(value: string): void {
    this.query.set(value);
    this.queuePage.set(1);
  }

  onQueuePageSizeChange(size: number): void {
    this.queuePageSize.set(size);
    this.queuePage.set(1);
  }

  goToQueuePage(next: number): void {
    this.queuePage.set(Math.max(1, Math.min(next, this.queueTotalPages())));
  }

  readonly naukriInvites = computed(() =>
    this.store.invites().filter((inv) => !inv.grantedModules?.length || inv.grantedModules.includes('naukri'))
  );

  ngOnInit(): void {
    const initial = (this.route.snapshot.data['tab'] as NaukriTab) || 'queue';
    this.activeTab.set(initial);
    if (initial === 'queue') {
      this.store.refreshCopilotPending();
    }
    if (initial === 'invite') {
      this.store.refreshInvites();
    }
    this.route.data.subscribe((d) => {
      const t = (d['tab'] as NaukriTab) || 'queue';
      this.activeTab.set(t);
      if (t === 'invite') {
        this.store.refreshInvites();
      }
    });
  }

  ngOnDestroy(): void {
    this.clearPoll('signup');
    this.clearPoll('connect');
  }

  private clearPoll(kind: 'signup' | 'connect'): void {
    if (this.pollTimers[kind]) {
      clearTimeout(this.pollTimers[kind]!);
      this.pollTimers[kind] = null;
    }
  }

  switchTab(tab: NaukriTab): void {
    const path = tab === 'signup' ? ['/auto-apply', 'onboarding'] : tab === 'invite' ? ['/auto-apply', 'invite'] : ['/auto-apply'];
    this.router.navigate(path);
  }

  jumpToConnectExisting(s: Candidate): void {
    this.connTargetId.set(s.id);
    this.connEmail.set(s.email || '');
    this.connPassword.set('');
    this.connErrors.set({});
    this.connectStatus.set('IDLE');
    this.connectError.set(null);
    this.switchTab('invite');
  }

  encodeUri(v: string): string {
    return encodeURIComponent(v);
  }

  // --- Shared Queue Helpers ---
  isRunning(s: Candidate): boolean {
    const st = s.portalRuns?.naukri?.state || '';
    return this.store.queuedRuns()[`${s.id}:naukri`] || ['RUNNING', 'QUEUED', 'IN_PROGRESS'].includes(st);
  }

  private normalizeKw(raw: string | null | undefined): string {
    return (raw || '').split('__')[0].trim().toLowerCase();
  }

  activeKeywordLabel(s: Candidate): string {
    const raw = s.portalRuns?.naukri?.activeQueryKey || '';
    const base = raw.split('__')[0].trim();
    if (!base) return 'Naukri';
    const match = (s.approved_keywords || []).find((k) => k.trim().toLowerCase() === base.toLowerCase());
    return match || base;
  }

  isActiveKeyword(s: Candidate, kw: string): boolean {
    const active = this.normalizeKw(s.portalRuns?.naukri?.activeQueryKey);
    return !!active && active === kw.trim().toLowerCase();
  }

  private findKeywordCursor(s: Candidate, kw: string) {
    const cursors = s.portalRuns?.naukri?.queryCursors;
    if (!cursors) return null;
    const target = kw.trim().toLowerCase();
    for (const [key, val] of Object.entries(cursors)) {
      if (this.normalizeKw(key) === target) return val;
    }
    return null;
  }

  isCompletedKeyword(s: Candidate, kw: string): boolean {
    return !!this.findKeywordCursor(s, kw)?.isComplete;
  }

  keywordTotalJobs(s: Candidate, kw: string): number | null {
    const cur = this.findKeywordCursor(s, kw);
    if (cur && typeof cur.totalJobsAvailable === 'number' && cur.totalJobsAvailable >= 0) {
      return cur.totalJobsAvailable;
    }
    if (this.isActiveKeyword(s, kw)) {
      const liveTotal = s.portalRuns?.naukri?.totalJobsAvailable;
      if (typeof liveTotal === 'number' && liveTotal >= 0) return liveTotal;
    }
    return null;
  }

  activeTotalJobs(s: Candidate): number | null {
    const liveTotal = s.portalRuns?.naukri?.totalJobsAvailable;
    if (typeof liveTotal === 'number' && liveTotal >= 0) return liveTotal;
    const active = this.activeKeywordLabel(s);
    const cur = this.findKeywordCursor(s, active);
    if (cur && typeof cur.totalJobsAvailable === 'number' && cur.totalJobsAvailable >= 0) {
      return cur.totalJobsAvailable;
    }
    return null;
  }

  activeTotalPages(s: Candidate): number | null {
    const total = this.activeTotalJobs(s);
    if (!total || total <= 0) return null;
    return Math.min(10, Math.max(1, Math.ceil(total / 20)));
  }

  visibleKeywords(s: Candidate): string[] {
    const all = s.approved_keywords || [];
    if (this.expandedKw()[s.id] || all.length <= 8) return all;
    const sliced = all.slice(0, 8);
    const activeIdx = all.findIndex((kw) => this.isActiveKeyword(s, kw));
    if (activeIdx >= 8) {
      return [all[activeIdx], ...all.slice(0, 7)];
    }
    return sliced;
  }

  hasMasterCv(s: Candidate): boolean {
    const hasCv = s.master_cv_score != null || s.existing_cv_score != null || Boolean(s.base_cv_html);
    const hasKw = (s.approved_keywords?.length || 0) > 0;
    return hasCv && hasKw;
  }

  go(path: string): void {
    this.router.navigateByUrl(path);
  }

  isQuotaPaused(s: Candidate): boolean {
    const f = s.naukriFlag;
    if (!f || f.code !== 'DAILY_LIMIT') return false;
    return !f.resumeAtMs || Date.now() < f.resumeAtMs;
  }

  needsResignIn(s: Candidate): boolean {
    return s.naukriFlag?.code === 'SESSION_EXPIRED';
  }

  candidateLogs(cid: string) {
    return this.store.applications().filter((a) => a.candidate_id === cid && a.module === 'naukri');
  }

  candidateLogsCount(cid: string): number {
    return this.candidateLogs(cid).length;
  }

  todayAppliedCount(cid: string): number {
    const today = new Date().toISOString().slice(0, 10);
    return this.candidateLogs(cid).filter((a) => (a.applied_at || '').startsWith(today)).length;
  }

  openLogsDrawer(s: Candidate): void {
    this.logsCandidate.set(s);
  }

  kwDraft(id: string): string {
    return this.kwDrafts()[id] || '';
  }

  setKwDraft(id: string, val: string): void {
    this.kwDrafts.update((cur) => ({ ...cur, [id]: val }));
  }

  toggleExpandKw(id: string): void {
    this.expandedKw.update((cur) => ({ ...cur, [id]: !cur[id] }));
  }

  async addKeywords(s: Candidate): Promise<void> {
    const raw = this.kwDraft(s.id).trim();
    if (!raw) return;
    const parts = raw
      .split(/[,;\n]+/)
      .map((x) => x.trim())
      .filter((x) => x.length >= 2);
    if (!parts.length) return;
    const merged = [...(s.approved_keywords || [])];
    for (const p of parts) {
      if (!merged.some((k) => k.toLowerCase() === p.toLowerCase())) merged.push(p);
    }
    this.setKwDraft(s.id, '');
    await this.store.updateCandidate(s.id, { approvedKeywords: merged });
    this.store.showToast(`Added ${parts.length} keyword(s)!`);
  }

  async removeKeyword(s: Candidate, kw: string): Promise<void> {
    const next = (s.approved_keywords || []).filter((k) => k.toLowerCase() !== kw.toLowerCase());
    await this.store.updateCandidate(s.id, { approvedKeywords: next });
  }

  openAiModal(s: Candidate): void {
    this.aiTarget.set(s);
    this.aiPrompt.set((s.target_roles || []).join(', '));
  }

  async runAiKeywords(): Promise<void> {
    const target = this.aiTarget();
    if (!target || !this.aiPrompt().trim()) return;
    this.generatingAi.set(true);
    try {
      await this.store.generateAiKeywords(target.id, this.aiPrompt().trim(), true);
      this.aiTarget.set(null);
    } catch (err) {
      this.store.showToast(err instanceof Error ? err.message : 'AI generation failed');
    } finally {
      this.generatingAi.set(false);
    }
  }

  // --- Validators ---
  private isValidEmail(v: string): boolean {
    return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test((v || '').trim());
  }

  private isValidIndianPhone(v: string): boolean {
    return /^[6-9]\d{9}$/.test((v || '').replace(/\D/g, ''));
  }

  private sanitizeSetupError(raw: string): string {
    const low = (raw || '').toLowerCase();
    if (low.includes('invalid') && (low.includes('password') || low.includes('details') || low.includes('credentials'))) {
      return 'Invalid Naukri email or password. Please double-check and try again.';
    }
    if (low.includes('already registered') || low.includes('already exists')) {
      return 'This email or mobile is already registered on Naukri. Use Tab 2 (Connect Existing Naukri) instead.';
    }
    if (low.includes('target page') || low.includes('browser has been closed')) {
      return 'Naukri verification session timed out. Please retry.';
    }
    return raw.length > 160 ? raw.slice(0, 160) + '…' : raw;
  }

  // --- TAB 1: DITTO NAUKRI SIGNUP LOGIC ---
  onSignupTargetChange(id: string): void {
    this.signupTargetId.set(id);
    this.suErrors.set({});
    if (id === '__NEW__') return;
    const c = this.store.students().find((s) => s.id === id);
    if (!c) return;
    this.suFullName.set(c.locked_full_name || '');
    this.suEmail.set(c.email || '');
    this.suPhone.set((c.phone || '').replace(/\D/g, '').slice(-10));
    this.suCity.set(c.current_location || '');
    this.suKeywords.set((c.approved_keywords || []).slice(0, 6).join(', '));
    this.suWorkStatus.set((c.total_experience_years || 0) > 0 ? 'EXPERIENCED' : 'FRESHER');
    this.suExpYears.set(c.total_experience_years || 0);
  }

  resetSignupForm(): void {
    this.signupTargetId.set('__NEW__');
    this.suFullName.set('');
    this.suEmail.set('');
    this.suPassword.set('');
    this.suPhone.set('');
    this.suCity.set('');
    this.suKeywords.set('');
    this.suCompany.set('');
    this.suDesignation.set('');
    this.suCurrentCtc.set('');
    this.suExpectedCtc.set('');
    this.suUniversity.set('');
    this.suErrors.set({});
    this.signupError.set(null);
    this.signupStatus.set('IDLE');
  }

  async submitDittoSignup(): Promise<void> {
    const errs: Record<string, string> = {};
    if (!this.signupTargetId() || this.signupTargetId() === '__NEW__') {
      errs['candidate'] = 'Select an enrolled candidate first (enroll from Candidates tab).';
    }
    if (this.suFullName().trim().length < 2) errs['fullName'] = 'Enter candidate full name (min 2 chars).';
    if (!this.isValidEmail(this.suEmail())) errs['email'] = 'Enter a valid email address.';
    if (this.suPassword().trim().length < 6) errs['password'] = 'Password must be at least 6 characters.';
    if (!this.isValidIndianPhone(this.suPhone())) errs['phone'] = 'Enter a valid 10-digit Indian mobile number (starts with 6-9).';
    if (this.suCity().trim().length < 2) errs['city'] = 'Enter current city (e.g. Bengaluru, Hyderabad).';
    if (this.suKeywords().trim().length < 2) errs['keywords'] = 'Enter at least one target role or skill keyword.';

    if (this.suWorkStatus() === 'EXPERIENCED') {
      const yrs = Number(this.suExpYears());
      if (isNaN(yrs) || yrs < 0 || yrs > 45) errs['expYears'] = 'Enter valid experience years (0-45).';
      if (this.suCompany().trim().length < 2) errs['company'] = 'Enter current/recent company name.';
      if (this.suDesignation().trim().length < 2) errs['designation'] = 'Enter current designation.';
    } else {
      if (this.suUniversity().trim().length < 2) errs['university'] = 'Enter university or college name.';
      const yr = Number(this.suPassingYear());
      if (isNaN(yr) || yr < 1995 || yr > 2030) errs['passingYear'] = 'Enter a valid passing year.';
    }

    if (this.suEmailDbStatus() === 'taken') errs['email'] = 'An account with this email already exists in JobScout for Naukri.';
    if (this.suPhoneDbStatus() === 'taken') errs['phone'] = 'This mobile number is already active in JobScout for Naukri.';
    this.suErrors.set(errs);
    if (Object.keys(errs).length) return;

    this.signupStarting.set(true);
    this.signupError.set(null);
    try {
      let candidateId = this.signupTargetId();
      const kwList = this.suKeywords().split(/[,;\n]+/).map((x) => x.trim()).filter(Boolean);
      if (candidateId === '__NEW__') {
        const created = await this.store.createCandidate({
          lockedFullName: this.suFullName().trim(),
          email: this.suEmail().trim().toLowerCase(),
          phone: this.suPhone().replace(/\D/g, ''),
          currentLocation: this.suCity().trim(),
          totalExperienceYears: this.suWorkStatus() === 'EXPERIENCED' ? Number(this.suExpYears()) || 0 : 0,
          targetRoles: kwList.slice(0, 3),
          approvedKeywords: kwList,
        });
        if (!created?.id) throw new Error('Could not create candidate profile in portal.');
        candidateId = created.id;
      }

      const res = await this.store.api<{ ok: boolean; sessionId: string }>('/api/portal-setup/naukri/start', {
        method: 'POST',
        body: JSON.stringify({
          candidateId,
          module: 'naukri',
          mode: 'CREATE_NEW_ACCOUNT',
          portalEmail: this.suEmail().trim().toLowerCase(),
          portalPassword: this.suPassword().trim(),
          phone: this.suPhone().replace(/\D/g, ''),
          workStatus: this.suWorkStatus(),
          totalExperienceYears: this.suWorkStatus() === 'EXPERIENCED' ? Number(this.suExpYears()) || 0 : 0,
          currentCtc: this.suCurrentCtc().trim(),
          expectedCtc: this.suExpectedCtc().trim(),
          noticePeriod: this.suNoticePeriod(),
          companyName: this.suCompany().trim(),
          designation: this.suDesignation().trim(),
          degree: this.suDegree(),
          university: this.suUniversity().trim(),
          passingYear: String(this.suPassingYear()),
          currentIndustry: this.suIndustry(),
          department: this.suDepartment(),
          preferredShift: this.suShift(),
          desiredJobType: ['Permanent'],
          desiredEmploymentType: ['Full time'],
        }),
      });
      this.signupSessionId.set(res.sessionId);
      this.signupStatus.set('SETUP_IN_PROGRESS');
      this.signupPrompt.set('Submitting Naukri registration...');
      this.quotaRefreshKey.update((k) => k + 1);
      this.pollFlow('signup');
    } catch (err) {
      this.quotaRefreshKey.update((k) => k + 1);
      this.signupError.set(this.sanitizeSetupError(err instanceof Error ? err.message : 'Signup failed'));
    } finally {
      this.signupStarting.set(false);
    }
  }

  // --- TAB 2A: INVITE LINK LOGIC ---
  async generateNaukriInvite(): Promise<void> {
    const errs: Record<string, string> = {};
    if (this.invFullName().trim().length < 2) errs['fullName'] = 'Enter candidate full name (min 2 chars).';
    if (this.invEmail().trim() && !this.isValidEmail(this.invEmail())) errs['email'] = 'Enter a valid email address.';
    this.invErrors.set(errs);
    if (Object.keys(errs).length) return;

    this.creatingInvite.set(true);
    try {
      const labelParts = [this.invFullName().trim(), this.invBatchNote().trim(), this.invEmail().trim()].filter(Boolean);
      const mods = ['naukri'];
      const url = await this.store.createInvite(labelParts.join(' · '), mods);
      this.generatedInviteUrl.set(url);
      this.invFullName.set('');
      this.invBatchNote.set('');
    } catch (err) {
      this.store.showToast(err instanceof Error ? err.message : 'Failed to generate Naukri invite');
    } finally {
      this.creatingInvite.set(false);
    }
  }

  async copyText(text: string): Promise<void> {
    await navigator.clipboard.writeText(text);
    this.store.showToast('Invite link copied!');
  }

  async copyInviteToken(token: string): Promise<void> {
    await this.copyText(`${window.location.origin}/invite/${token}`);
  }

  // --- TAB 2B: DIRECT CONNECT EXISTING NAUKRI LOGIC ---
  onConnTargetChange(id: string): void {
    this.connTargetId.set(id);
    this.connErrors.set({});
    if (id === '__NEW__') {
      this.connEmail.set('');
      return;
    }
    const c = this.store.students().find((s) => s.id === id);
    if (c) this.connEmail.set(c.email || '');
  }

  async submitConnectExisting(): Promise<void> {
    const errs: Record<string, string> = {};
    if (this.connTargetId() === '__NEW__') {
      if (this.connFullName().trim().length < 2) errs['fullName'] = 'Enter candidate full name.';
      if (this.connCity().trim().length < 2) errs['city'] = 'Enter current city.';
      if (this.connKeywords().trim().length < 2) errs['keywords'] = 'Enter target role or keywords.';
      if (this.connPhone().trim() && !this.isValidIndianPhone(this.connPhone())) {
        errs['phone'] = 'Enter a valid 10-digit Indian mobile number.';
      }
    }
    if (!this.isValidEmail(this.connEmail())) errs['email'] = 'Enter valid existing Naukri email ID.';
    if (this.connPassword().trim().length < 6) errs['password'] = 'Password must be at least 6 characters.';
    this.connErrors.set(errs);
    if (Object.keys(errs).length) return;

    this.connectStarting.set(true);
    this.connectError.set(null);
    try {
      let candidateId = this.connTargetId();
      if (candidateId === '__NEW__') {
        const kwList = this.connKeywords().split(/[,;\n]+/).map((x) => x.trim()).filter(Boolean);
        const created = await this.store.createCandidate({
          lockedFullName: this.connFullName().trim(),
          email: this.connEmail().trim().toLowerCase(),
          phone: this.connPhone().replace(/\D/g, '') || undefined,
          currentLocation: this.connCity().trim(),
          targetRoles: kwList.slice(0, 3),
          approvedKeywords: kwList,
        });
        if (!created?.id) throw new Error('Could not add candidate in portal.');
        candidateId = created.id;
      }

      const res = await this.store.api<{ ok: boolean; sessionId: string }>('/api/portal-setup/naukri/start', {
        method: 'POST',
        body: JSON.stringify({
          candidateId,
          module: 'naukri',
          mode: 'CONNECT_EXISTING_ACCOUNT',
          portalEmail: this.connEmail().trim().toLowerCase(),
          portalPassword: this.connPassword().trim(),
        }),
      });
      this.connectSessionId.set(res.sessionId);
      this.connectStatus.set('SETUP_IN_PROGRESS');
      this.connectPrompt.set('Signing in to existing Naukri account...');
      this.pollFlow('connect');
    } catch (err) {
      this.connectError.set(this.sanitizeSetupError(err instanceof Error ? err.message : 'Connect failed'));
    } finally {
      this.connectStarting.set(false);
    }
  }

  // --- Shared Polling & OTP Submission ---
  private pollFlow(kind: 'signup' | 'connect'): void {
    this.clearPoll(kind);
    const sid = kind === 'signup' ? this.signupSessionId() : this.connectSessionId();
    if (!sid) return;
    this.pollTimers[kind] = setTimeout(async () => {
      try {
        const res = await this.store.api<SetupStatusResponse>(`/api/portal-setup/${encodeURIComponent(sid)}/status`);
        const st = res.status || 'SETUP_IN_PROGRESS';
        if (kind === 'signup') this.signupPrompt.set(res.prompt || null);
        else this.connectPrompt.set(res.prompt || null);

        if (st === 'ACTIVE' || st === 'COMPLETED' || res.portalStatus === 'ACTIVE') {
          if (kind === 'signup') {
            this.signupStatus.set('CONNECTED');
            this.signupError.set(null);
          } else {
            this.connectStatus.set('CONNECTED');
            this.connectError.set(null);
          }
          this.store.showToast('Naukri account verified & connected!');
          await this.store.refreshOverview();
          return;
        }
        if (st === 'OTP_REQUIRED' || st === 'WAITING_FOR_OTP') {
          if (kind === 'signup') this.signupStatus.set('OTP_REQUIRED');
          else this.connectStatus.set('OTP_REQUIRED');
          return;
        }
        if (st === 'FAILED' || st === 'SETUP_FAILED') {
          const msg = this.sanitizeSetupError(res.error || 'Naukri verification did not complete. Please retry.');
          if (kind === 'signup') {
            this.signupStatus.set('IDLE');
            this.signupError.set(msg);
          } else {
            this.connectStatus.set('IDLE');
            this.connectError.set(msg);
          }
          return;
        }
        this.pollFlow(kind);
      } catch (err) {
        const msg = this.sanitizeSetupError(err instanceof Error ? err.message : 'Session expired. Please retry.');
        if (kind === 'signup') {
          this.signupStatus.set('IDLE');
          this.signupError.set(msg);
        } else {
          this.connectStatus.set('IDLE');
          this.connectError.set(msg);
        }
      }
    }, 2500);
  }

  async submitFlowOtp(kind: 'signup' | 'connect'): Promise<void> {
    const sid = kind === 'signup' ? this.signupSessionId() : this.connectSessionId();
    const val = (kind === 'signup' ? this.signupOtp() : this.connectOtp()).trim();
    if (!sid || val.length < 4) {
      if (kind === 'signup') this.signupError.set('Enter a valid OTP.');
      else this.connectError.set('Enter a valid OTP.');
      return;
    }
    if (kind === 'signup') {
      this.signupSubmittingOtp.set(true);
      this.signupError.set(null);
    } else {
      this.connectSubmittingOtp.set(true);
      this.connectError.set(null);
    }
    try {
      await this.store.api(`/api/portal-setup/${encodeURIComponent(sid)}/submit`, {
        method: 'POST',
        body: JSON.stringify({ value: val }),
      });
      if (kind === 'signup') {
        this.signupOtp.set('');
        this.signupStatus.set('SETUP_IN_PROGRESS');
        this.signupPrompt.set('Verifying OTP with Naukri...');
      } else {
        this.connectOtp.set('');
        this.connectStatus.set('SETUP_IN_PROGRESS');
        this.connectPrompt.set('Verifying OTP with Naukri...');
      }
      this.pollFlow(kind);
    } catch (err) {
      const msg = this.sanitizeSetupError(err instanceof Error ? err.message : 'OTP verification failed');
      if (kind === 'signup') this.signupError.set(msg);
      else this.connectError.set(msg);
    } finally {
      if (kind === 'signup') this.signupSubmittingOtp.set(false);
      else this.connectSubmittingOtp.set(false);
    }
  }
}

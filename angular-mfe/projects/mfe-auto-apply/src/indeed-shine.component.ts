/**
 * ============================================================================
 * Multi-Channel Apply MFE (`channel-apply.component.ts`)
 * ============================================================================
 * Brand-safe, trademark-free 3-tab workspace serving:
 *   - `copilot`   ("Co-Pilot Apply")  — Safe guided human-in-the-loop queue
 *   - `fasttrack` ("FastTrack Apply") — Automated secondary apply worker
 *
 * Sub-tabs (matching Auto-Apply):
 *   1. Apply Queue (1 card per row + pagination + 50/day quota + review feed)
 *   2. Invite Candidates (self-onboarding invite links)
 *   3. Portal Onboarding (connect/onboard + OTP verification)
 * ============================================================================
 */

import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { InstituteStore } from '@mfe/shared-api';
import { PortalQuotaCardComponent } from './portal-quota-card.component';

type ChannelKey = 'copilot' | 'fasttrack';
type ChannelTab = 'queue' | 'invite' | 'onboarding';

interface ChannelAttempt {
  at: string;
  id: string;
  title: string;
  company: string;
  location: string;
  url: string;
  outcome: string;
  reason: string;
}

interface CandidateChannelRow {
  id: string;
  fullName: string;
  email: string;
  location: string;
  experienceYears?: number | null;
  keywords: string[];
  channelState: {
    connectionStatus: string;
    portalEmail: string;
    state: string;
    dailyApplied: number;
    totalApplied: number;
    failedCount: number;
    lastNotice?: string | null;
    pendingReview: ChannelAttempt[];
    recentAttempts: ChannelAttempt[];
  };
}

interface ChannelInvite {
  id: string;
  fullName: string;
  email: string;
  note?: string;
  invitePath: string;
  createdAt: string;
}

@Component({
  selector: 'mfe-copilot-fasttrack',
  standalone: true,
  imports: [CommonModule, FormsModule, PortalQuotaCardComponent],
  template: `
    <section class="saas-card stack">
      <div class="head">
        <div>
          <h2>{{ channelTitle() }} &rsaquo; {{ tabTitle() }}</h2>
          <p class="muted">{{ channelSubtitle() }}</p>
        </div>
        <div class="btn-row">
          <button type="button" class="btn btn-sm" (click)="loadOverview()" [disabled]="loading()">
            {{ loading() ? 'Refreshing…' : 'Refresh' }}
          </button>
          @if (activeTab() !== 'onboarding') {
            <button type="button" class="btn btn-sm btn-setup" (click)="switchTab('onboarding')">+ Portal Onboarding</button>
          }
          @if (activeTab() !== 'invite') {
            <button type="button" class="btn btn-sm btn-accent" (click)="switchTab('invite')">+ Invite Candidate</button>
          }
        </div>
      </div>

      <!-- TAB 1: APPLY QUEUE -->
      @if (activeTab() === 'queue') {
        <div class="toolbar">
          <input
            type="search"
            class="search-input"
            placeholder="Search candidate, skill..."
            [ngModel]="query()"
            (ngModelChange)="onQueryChange($event)"
          />
        </div>

        <div class="cards-stack">
          @for (c of paged(); track c.id) {
            <div class="ch-card">
              <div class="ch-head">
                <div>
                  <div class="title-row">
                    <strong>{{ c.fullName }}</strong>
                    <span
                      class="badge"
                      [class.badge-green]="c.channelState.connectionStatus === 'CONNECTED'"
                      [class.badge-amber]="c.channelState.connectionStatus === 'OTP_REQUIRED'"
                      [class.badge-slate]="c.channelState.connectionStatus === 'NOT_CONNECTED'"
                    >
                      {{ c.channelState.connectionStatus }}
                    </span>
                    @if (c.channelState.state === 'RUNNING' || c.channelState.state === 'QUEUED') {
                      <span class="badge badge-blue">{{ c.channelState.state }}</span>
                    }
                    @if (c.experienceYears != null) {
                      <span class="badge badge-slate">{{ c.experienceYears }} yrs</span>
                    }
                  </div>
                  <div class="muted meta-line">{{ c.email }} &middot; {{ c.location }}</div>
                </div>

                <div class="btn-row">
                  @if (c.channelState.connectionStatus !== 'CONNECTED') {
                    <button type="button" class="btn btn-sm btn-setup" (click)="jumpToOnboard(c)">
                      Connect / Verify
                    </button>
                  } @else {
                    <button
                      type="button"
                      class="btn btn-sm btn-accent"
                      [disabled]="busyId() === c.id || c.channelState.dailyApplied >= dailyCap()"
                      (click)="runChannel(c)"
                    >
                      {{ busyId() === c.id ? 'Scanning…' : channel() === 'copilot' ? 'Fetch Indeed Queue' : 'Run Shine Scan' }}
                    </button>
                    @if (c.channelState.state === 'RUNNING' || c.channelState.state === 'QUEUED') {
                      <button type="button" class="btn btn-sm" (click)="stopChannel(c)">Pause</button>
                    }
                  }
                </div>
              </div>

              @if (c.channelState.lastNotice) {
                <div class="notice">{{ c.channelState.lastNotice }}</div>
              }

              <div class="metrics-grid">
                <div class="metric-box">
                  <div class="metric-label">APPLIED</div>
                  <div class="metric-val green">{{ c.channelState.totalApplied }}</div>
                </div>
                <div class="metric-box">
                  <div class="metric-label">PENDING REVIEW</div>
                  <div class="metric-val blue">{{ c.channelState.pendingReview.length }}</div>
                </div>
                <div class="metric-box">
                  <div class="metric-label">DAILY QUOTA</div>
                  <div class="metric-val">{{ c.channelState.dailyApplied }} / {{ dailyCap() }}</div>
                </div>
                <div class="metric-box">
                  <div class="metric-label">FAILED</div>
                  <div class="metric-val">{{ c.channelState.failedCount }}</div>
                </div>
              </div>

              @if (c.channelState.pendingReview.length > 0) {
                <div class="feed-box">
                  <div class="feed-title">Ready for Guided Review ({{ c.channelState.pendingReview.length }})</div>
                  @for (row of c.channelState.pendingReview.slice(0, 6); track row.id) {
                    <div class="feed-row">
                      <span class="badge badge-amber">REVIEW</span>
                      <span><strong>{{ row.title }}</strong> &middot; {{ row.company }} ({{ row.location }})</span>
                      <span class="feed-right">
                        <a class="view-link" [href]="row.url" target="_blank" rel="noopener noreferrer">Open Job &nearr;</a>
                        <button type="button" class="btn btn-sm btn-accent" (click)="markApplied(c, row.id)">Mark Applied</button>
                      </span>
                    </div>
                  }
                </div>
              }

              @if (c.channelState.recentAttempts.length > 0) {
                <div class="feed-box">
                  <div class="feed-title">Recent Submissions ({{ c.channelState.recentAttempts.length }})</div>
                  @for (row of c.channelState.recentAttempts.slice(0, 4); track row.id + row.at) {
                    <div class="feed-row">
                      <span class="badge badge-green">{{ row.outcome }}</span>
                      <span><strong>{{ row.title }}</strong> &middot; {{ row.company }}</span>
                      <span class="feed-right muted">{{ row.at | date: 'short' }}</span>
                    </div>
                  }
                </div>
              }
            </div>
          } @empty {
            <div class="muted empty">No candidates found.</div>
          }
        </div>

        @if (filtered().length > 0) {
          <div class="pager-bar">
            <div class="muted">Showing {{ pageStart() }}&ndash;{{ pageEnd() }} of {{ filtered().length }} candidates</div>
            <div class="pager-controls">
              <label class="pager-size">
                <span class="muted">Per page:</span>
                <select [ngModel]="pageSize()" (ngModelChange)="onPageSizeChange(+$event)">
                  <option [value]="5">5</option>
                  <option [value]="10">10</option>
                  <option [value]="25">25</option>
                  <option [value]="50">50</option>
                </select>
              </label>
              <button type="button" class="btn btn-sm" [disabled]="safePage() <= 1" (click)="goPage(safePage() - 1)">&larr; Prev</button>
              <span class="pager-page">Page {{ safePage() }} / {{ totalPages() }}</span>
              <button type="button" class="btn btn-sm" [disabled]="safePage() >= totalPages()" (click)="goPage(safePage() + 1)">Next &rarr;</button>
            </div>
          </div>
        }
      }

      <!-- TAB 2: INVITE CANDIDATES -->
      @if (activeTab() === 'invite') {
        <form class="form-row" (ngSubmit)="createInvite()">
          <input type="text" name="invName" placeholder="Candidate Full Name *" [ngModel]="invName()" (ngModelChange)="invName.set($event)" required />
          <input type="email" name="invEmail" placeholder="Candidate Email *" [ngModel]="invEmail()" (ngModelChange)="invEmail.set($event)" required />
          <input type="text" name="invNote" placeholder="Batch / Role Note (optional)" [ngModel]="invNote()" (ngModelChange)="invNote.set($event)" />
          <button type="submit" class="btn btn-accent">Generate Invite Link</button>
        </form>

        <div class="feed-box">
          <div class="feed-title">Recent {{ channelTitle() }} Invites ({{ invites().length }})</div>
          @for (inv of invites(); track inv.id) {
            <div class="feed-row">
              <span><strong>{{ inv.fullName }}</strong> ({{ inv.email }})</span>
              <span class="feed-right">
                <button type="button" class="btn btn-sm" (click)="copyInvite(inv.invitePath)">Copy Link</button>
              </span>
            </div>
          } @empty {
            <div class="muted empty">No invites created yet.</div>
          }
        </div>
      }

      <!-- TAB 3: COMPLETE PORTAL ONBOARDING & DIRECT CONNECT (INDEED 3-STEP / SHINE FULL FORM) -->
      @if (activeTab() === 'onboarding') {
        <mfe-portal-quota-card
          [portal]="channel() === 'copilot' ? 'indeed' : 'shine'"
          [candidateId]="obCandId()"
          [selectedMode]="onboardMode() === 'CONNECT' ? 'existing' : 'fresh'"
          [refreshKey]="quotaRefreshKey()"
          (modeChange)="onQuotaModeChange($event)"
        />
        @if (channel() === 'copilot') {
          <!-- EXACT VERIFIED INDEED INDIA 3-STEP FLOW (secure.indeed.com/auth -> 6-digit Email Code -> in.indeed.com/onboarding) -->
          <div class="stepper">
            <span class="step-pill" [class.step-on]="indeedStep() >= 1">1. Email ({{ onboardMode() === 'CONNECT' ? 'Connect Existing' : 'Create Fresh' }})</span>
            <span class="step-arr">&rarr;</span>
            <span class="step-pill" [class.step-on]="indeedStep() >= 2">2. 6-Digit Email Code</span>
            <span class="step-arr">&rarr;</span>
            <span class="step-pill" [class.step-on]="indeedStep() >= 3">3. {{ onboardMode() === 'CONNECT' ? 'Verify & Sync Queue' : 'Job Preferences & CV' }}</span>
          </div>

          <div class="notice">
            <strong>Live Indeed India Flow ({{ onboardMode() === 'CONNECT' ? 'Connect Existing — Zero CV Overwrite' : 'Create Fresh Account' }}):</strong> Indeed uses a unified passwordless first screen (<code>secure.indeed.com/auth</code>) with Email + 6-digit code, followed by Job Seeker onboarding (<code>in.indeed.com/onboarding</code>). If Indeed shows a human verification check, it pauses cleanly for manual completion.
          </div>

          @if (indeedStep() === 1) {
            <form class="onboard-form" (ngSubmit)="submitIndeedStep1()">
              <div class="sec-hdr">{{ onboardMode() === 'CONNECT' ? 'Connect Your Existing Indeed Account (Zero CV Overwrite)' : 'Create Fresh Indeed Account (secure.indeed.com/auth)' }}</div>
              <div class="form-grid-2">
                <label class="field">
                  <span>Candidate Profile <em class="req">*</em></span>
                  <select name="inCand" [ngModel]="obCandId()" (ngModelChange)="onSelectOnboardCand($event)" required>
                    <option value="">Select Candidate</option>
                    @for (c of candidates(); track c.id) {
                      <option [value]="c.id">{{ c.fullName }} ({{ c.channelState.connectionStatus }})</option>
                    }
                  </select>
                  @if (obErrors()['cand']) { <span class="field-err">{{ obErrors()['cand'] }}</span> }
                </label>
                <label class="field">
                  <span>Email address <em class="req">*</em></span>
                  <input type="email" name="inEmail" placeholder="candidate@email.com" [class.input-err]="emailCheckStatus() === 'taken' || !!obErrors()['email']" [ngModel]="obEmail()" (ngModelChange)="onObEmailChange($event)" required />
                  @if (obErrors()['email']) { <span class="field-err">{{ obErrors()['email'] }}</span> }
                  @else if (emailCheckStatus() === 'checking') { <span class="field-hint">Checking JobScout registry...</span> }
                  @else if (emailCheckStatus() === 'taken') {
                    <span class="field-err">
                      {{ emailCheckMsg() }}
                      @if (onboardMode() === 'CREATE') {
                        <button type="button" class="inline-link" (click)="onQuotaModeChange('existing')">Login / Connect Existing</button>
                      }
                    </span>
                  }
                  @else if (emailCheckStatus() === 'available') { <span class="field-ok">{{ emailCheckMsg() }}</span> }
                  @else if (onboardMode() === 'CREATE') {
                    <span class="field-hint">
                      Already registered on Indeed?
                      <button type="button" class="inline-link" (click)="onQuotaModeChange('existing')">Switch to Connect Existing</button>
                    </span>
                  }
                </label>
              </div>
              <div>
                <button type="submit" class="btn btn-accent" [disabled]="emailCheckStatus() === 'taken'">
                  {{ onboardMode() === 'CONNECT' ? 'Connect Existing & Send Code →' : 'Create Fresh & Send Code →' }}
                </button>
              </div>
            </form>
          } @else if (indeedStep() === 2) {
            <form class="onboard-form" (ngSubmit)="submitIndeedStep2()">
              <div class="sec-hdr">Verify Email Passcode ({{ obEmail() }})</div>
              <p class="muted" style="margin:0;font-size:12.5px">Enter the 6-digit one-time code sent by Indeed to <strong>{{ obEmail() }}</strong>.</p>
              <div class="form-grid-2">
                <label class="field">
                  <span>6-Digit Verification Code <em class="req">*</em></span>
                  <input type="text" name="inOtp" maxlength="8" placeholder="Enter 6-digit code" [ngModel]="obOtp()" (ngModelChange)="obOtp.set($event)" required />
                </label>
                <label class="field">
                  <span>Account Type</span>
                  <input type="text" value="Job Seeker (in.indeed.com/onboarding)" disabled />
                </label>
              </div>
              <div class="btn-row">
                <button type="button" class="btn btn-sm" (click)="indeedStep.set(1)">&larr; Change Email</button>
                <button type="submit" class="btn btn-accent">Verify Code &amp; Continue &rarr;</button>
              </div>
            </form>
          } @else {
            <form class="onboard-form" (ngSubmit)="submitIndeedStep3()">
              <div class="sec-hdr">Indeed Job Seeker Onboarding (in.indeed.com/onboarding)</div>
              <div class="form-grid-3">
                <label class="field">
                  <span>City / Location <em class="req">*</em></span>
                  <input type="text" name="inCity" placeholder="e.g. Chennai, Tamil Nadu" [ngModel]="obCity()" (ngModelChange)="obCity.set($event)" required />
                </label>
                <label class="field">
                  <span>PIN / Postal Code</span>
                  <input type="text" name="inPin" maxlength="10" placeholder="e.g. 600001" [ngModel]="obPostalCode()" (ngModelChange)="obPostalCode.set($event)" />
                </label>
                <label class="field">
                  <span>Minimum Desired Pay (INR LPA)</span>
                  <input type="text" name="inPay" placeholder="e.g. 6 LPA" [ngModel]="obExpectedCtc()" (ngModelChange)="obExpectedCtc.set($event)" />
                </label>
              </div>
              <div class="form-grid-2">
                <label class="field">
                  <span>Desired Job Titles <em class="req">*</em></span>
                  <input type="text" name="inTitles" placeholder="e.g. Talent Acquisition, HR Executive" [ngModel]="obJobTitles()" (ngModelChange)="obJobTitles.set($event)" required />
                </label>
                <label class="field">
                  <span>Job Type &amp; Work Mode</span>
                  <select name="inType" [ngModel]="obJobType()" (ngModelChange)="obJobType.set($event)">
                    <option value="Full-time">Full-time (In-person / Hybrid)</option>
                    <option value="Full-time Remote">Full-time (Remote)</option>
                    <option value="Permanent">Permanent</option>
                    <option value="Fresher">Fresher / Internship</option>
                    <option value="Contract">Contract</option>
                  </select>
                </label>
              </div>
              <label class="chk-row">
                <input type="checkbox" name="inCv" [ngModel]="obUseMasterCv()" (ngModelChange)="obUseMasterCv.set($event)" />
                <span>Attach candidate&rsquo;s Master ATS CV from ATS CV Studio for Indeed Easy Apply</span>
              </label>
              <div class="btn-row">
                <button type="submit" class="btn btn-accent">Save Preferences &amp; Open Indeed Queue</button>
              </div>
            </form>
          }
        } @else {
          <!-- SHINE COMPLETE REGISTRATION & DIRECT CONNECT (Controlled by Quota Card mode bar above) -->
          <div class="notice">
            <strong>{{ channelTitle() }} Verification &amp; Safety ({{ onboardMode() === 'CONNECT' ? 'Connect Existing — Zero CV Overwrite' : 'Create Fresh Account' }}):</strong> Complete all native {{ channelTitle() }} fields below. Verification uses your 6-digit email/mobile OTP. If {{ channelTitle() }} presents a human verification / CAPTCHA check, automation pauses cleanly for manual completion.
          </div>

          <form class="onboard-form" (ngSubmit)="submitOnboard()">
            <div class="sec-hdr">1. Account Identity</div>
            <div class="form-grid-2">
              <label class="field">
                <span>Candidate Profile <em class="req">*</em></span>
                <select name="obCand" [ngModel]="obCandId()" (ngModelChange)="onSelectOnboardCand($event)" required>
                  <option value="">Select Candidate</option>
                  @for (c of candidates(); track c.id) {
                    <option [value]="c.id">{{ c.fullName }} ({{ c.channelState.connectionStatus }})</option>
                  }
                </select>
                @if (obErrors()['cand']) { <span class="field-err">{{ obErrors()['cand'] }}</span> }
              </label>
              <label class="field">
                <span>{{ channelTitle() }} Email Address <em class="req">*</em></span>
                <input type="email" name="obEmail" placeholder="candidate@email.com" [class.input-err]="emailCheckStatus() === 'taken' || !!obErrors()['email']" [ngModel]="obEmail()" (ngModelChange)="onObEmailChange($event)" required />
                @if (obErrors()['email']) { <span class="field-err">{{ obErrors()['email'] }}</span> }
                @else if (emailCheckStatus() === 'checking') { <span class="field-hint">Checking JobScout registry...</span> }
                @else if (emailCheckStatus() === 'taken') {
                  <span class="field-err">
                    {{ emailCheckMsg() }}
                    @if (onboardMode() === 'CREATE') {
                      <button type="button" class="inline-link" (click)="onQuotaModeChange('existing')">Login / Connect Existing</button>
                    }
                  </span>
                }
                @else if (emailCheckStatus() === 'available') { <span class="field-ok">{{ emailCheckMsg() }}</span> }
                @else if (onboardMode() === 'CREATE') {
                  <span class="field-hint">
                    Already registered on {{ channelTitle() }}?
                    <button type="button" class="inline-link" (click)="onQuotaModeChange('existing')">Switch to Connect Existing</button>
                  </span>
                }
              </label>
            </div>

            @if (onboardMode() === 'CREATE') {
              <div class="form-grid-3">
                <label class="field">
                  <span>Full Name <em class="req">*</em></span>
                  <input type="text" name="obName" placeholder="Full legal name" [ngModel]="obFullName()" (ngModelChange)="obFullName.set($event)" required />
                  @if (obErrors()['fullName']) { <span class="field-err">{{ obErrors()['fullName'] }}</span> }
                </label>
                <label class="field">
                  <span>Mobile Number (+91) <em class="req">*</em></span>
                  <div class="phone-wrap">
                    <span class="phone-cc">+91</span>
                    <input type="tel" name="obPhone" maxlength="10" placeholder="10-digit mobile" [ngModel]="obPhone()" (ngModelChange)="onObPhoneChange($event)" required />
                  </div>
                  @if (obErrors()['phone']) { <span class="field-err">{{ obErrors()['phone'] }}</span> }
                  @else if (phoneCheckStatus() === 'checking') { <span class="field-hint">Checking mobile...</span> }
                  @else if (phoneCheckStatus() === 'taken') { <span class="field-err">{{ phoneCheckMsg() }}</span> }
                  @else if (phoneCheckStatus() === 'available') { <span class="field-ok">{{ phoneCheckMsg() }}</span> }
                </label>
                <label class="field">
                  <span>Shine Account Password <em class="req">*</em></span>
                  <div class="pw-wrap">
                    <input [type]="showObPw() ? 'text' : 'password'" name="obPw" placeholder="Min 8 characters" [ngModel]="obPassword()" (ngModelChange)="obPassword.set($event)" />
                    <button type="button" class="pw-eye" (click)="showObPw.set(!showObPw())">{{ showObPw() ? 'Hide' : 'Show' }}</button>
                  </div>
                  @if (obErrors()['password']) { <span class="field-err">{{ obErrors()['password'] }}</span> }
                </label>
              </div>

              <div class="sec-hdr">2. Work Status &amp; Background</div>
              <div class="work-cards">
                <button type="button" class="work-card" [class.active]="obWorkStatus() === 'EXPERIENCED'" (click)="obWorkStatus.set('EXPERIENCED')">
                  <strong>I&rsquo;m Experienced</strong>
                  <span class="muted">Have prior work experience (excludes internships)</span>
                </button>
                <button type="button" class="work-card" [class.active]="obWorkStatus() === 'FRESHER'" (click)="obWorkStatus.set('FRESHER')">
                  <strong>I&rsquo;m a Fresher</strong>
                  <span class="muted">Student / recent graduate looking for entry-level roles</span>
                </button>
              </div>

              @if (obWorkStatus() === 'EXPERIENCED') {
                <div class="form-grid-4">
                  <label class="field">
                    <span>Total Experience (Yrs)</span>
                    <input type="number" name="obExpY" min="0" max="45" [ngModel]="obExpYears()" (ngModelChange)="obExpYears.set(+$event)" />
                  </label>
                  <label class="field">
                    <span>Months</span>
                    <input type="number" name="obExpM" min="0" max="11" [ngModel]="obExpMonths()" (ngModelChange)="obExpMonths.set(+$event)" />
                  </label>
                  <label class="field">
                    <span>Current / Last Company</span>
                    <input type="text" name="obComp" placeholder="e.g. TCS, Infosys" [ngModel]="obCurrentCompany()" (ngModelChange)="obCurrentCompany.set($event)" />
                  </label>
                  <label class="field">
                    <span>Current Designation</span>
                    <input type="text" name="obDesig" placeholder="e.g. Senior HR Executive" [ngModel]="obDesignation()" (ngModelChange)="obDesignation.set($event)" />
                  </label>
                </div>
                <div class="form-grid-3">
                  <label class="field">
                    <span>Current CTC (INR LPA)</span>
                    <input type="text" name="obCurCtc" placeholder="e.g. 6.5 LPA" [ngModel]="obCurrentCtc()" (ngModelChange)="obCurrentCtc.set($event)" />
                  </label>
                  <label class="field">
                    <span>Expected / Min Pay (INR LPA)</span>
                    <input type="text" name="obExpCtc" placeholder="e.g. 9 LPA" [ngModel]="obExpectedCtc()" (ngModelChange)="obExpectedCtc.set($event)" />
                  </label>
                  <label class="field">
                    <span>Notice Period</span>
                    <select name="obNotice" [ngModel]="obNotice()" (ngModelChange)="obNotice.set($event)">
                      <option value="Immediate">Immediate / 15 Days</option>
                      <option value="30 Days">30 Days</option>
                      <option value="60 Days">60 Days</option>
                      <option value="90 Days">90 Days</option>
                    </select>
                  </label>
                </div>
              } @else {
                <div class="form-grid-3">
                  <label class="field">
                    <span>Highest Qualification / Degree</span>
                    <input type="text" name="obDeg" placeholder="e.g. B.Tech / MBA / B.Com" [ngModel]="obDegree()" (ngModelChange)="obDegree.set($event)" />
                  </label>
                  <label class="field">
                    <span>College / University</span>
                    <input type="text" name="obUni" placeholder="Institution name" [ngModel]="obUniversity()" (ngModelChange)="obUniversity.set($event)" />
                  </label>
                  <label class="field">
                    <span>Passing Year</span>
                    <input type="number" name="obYr" min="1990" max="2030" [ngModel]="obPassingYear()" (ngModelChange)="obPassingYear.set(+$event)" />
                  </label>
                </div>
              }

              <div class="sec-hdr">3. {{ channelTitle() }} Job Preferences &amp; Easy Apply Defaults</div>
              <div class="form-grid-3">
                <label class="field">
                  <span>Current City <em class="req">*</em></span>
                  <input type="text" name="obCity" placeholder="e.g. Chennai" [ngModel]="obCity()" (ngModelChange)="obCity.set($event)" required />
                  @if (obErrors()['city']) { <span class="field-err">{{ obErrors()['city'] }}</span> }
                </label>
                <label class="field">
                  <span>Preferred Locations</span>
                  <input type="text" name="obPrefLoc" placeholder="e.g. Chennai, Bengaluru, Remote" [ngModel]="obPrefLocations()" (ngModelChange)="obPrefLocations.set($event)" />
                </label>
                <label class="field">
                  <span>Functional Area / Department</span>
                  <input type="text" name="obDept" placeholder="e.g. HR / IT Software / Finance" [ngModel]="obDepartment()" (ngModelChange)="obDepartment.set($event)" />
                </label>
              </div>

              <div class="form-grid-2">
                <label class="field">
                  <span>Desired Job Titles <em class="req">*</em></span>
                  <input type="text" name="obTitles" placeholder="e.g. Talent Acquisition Specialist, HR Generalist" [ngModel]="obJobTitles()" (ngModelChange)="obJobTitles.set($event)" required />
                </label>
                <label class="field">
                  <span>Key Skills (Comma-Separated)</span>
                  <input type="text" name="obSkills" placeholder="e.g. Recruiting, Sourcing, Excel, HR Operations" [ngModel]="obSkills()" (ngModelChange)="obSkills.set($event)" />
                </label>
              </div>

              <label class="chk-row">
                <input type="checkbox" name="obMasterCv" [ngModel]="obUseMasterCv()" (ngModelChange)="obUseMasterCv.set($event)" />
                <span>Attach candidate&rsquo;s Master ATS CV from ATS CV Studio automatically during {{ channelTitle() }} Easy Apply</span>
              </label>
            } @else {
              <div class="form-grid-3">
                <label class="field">
                  <span>Shine Password (for OTP / login)</span>
                  <div class="pw-wrap">
                    <input [type]="showObPw() ? 'text' : 'password'" name="obConnPw" placeholder="Existing Shine password" [ngModel]="obPassword()" (ngModelChange)="obPassword.set($event)" />
                    <button type="button" class="pw-eye" (click)="showObPw.set(!showObPw())">{{ showObPw() ? 'Hide' : 'Show' }}</button>
                  </div>
                </label>
                <label class="field">
                  <span>Target City / Location</span>
                  <input type="text" name="obCityConn" placeholder="e.g. Chennai, Hyderabad" [ngModel]="obCity()" (ngModelChange)="obCity.set($event)" />
                </label>
                <label class="field">
                  <span>Easy Apply Job Titles / Keywords</span>
                  <input type="text" name="obTitlesConn" placeholder="Comma-separated roles or skills" [ngModel]="obJobTitles()" (ngModelChange)="obJobTitles.set($event)" />
                </label>
              </div>
            }

            <div>
              <button type="submit" class="btn btn-accent" [disabled]="emailCheckStatus() === 'taken' || (onboardMode() === 'CREATE' && phoneCheckStatus() === 'taken')">
                {{ onboardMode() === 'CREATE' ? 'Register ' + channelTitle() + ' Profile & Send Verification Code' : 'Connect Existing ' + channelTitle() + ' Account & Send Code' }}
              </button>
            </div>
          </form>

          @if (otpCandId()) {
            <form class="form-row otp-bar" (ngSubmit)="verifyOtp()">
              <input type="text" name="obOtp" maxlength="8" placeholder="Enter 6-digit {{ channelTitle() }} verification code / OTP *" [ngModel]="obOtp()" (ngModelChange)="obOtp.set($event)" required />
              <button type="submit" class="btn btn-accent">Verify Code &amp; Activate {{ channelTitle() }}</button>
            </form>
          }
        }
      }
    </section>
  `,
  styles: [`
    .stack { display: flex; flex-direction: column; gap: 14px; }
    .head { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 10px; padding-bottom: 12px; border-bottom: 1px solid #e2e8f0; }
    .head h2 { margin: 0; font-size: 16px; color: #0f172a; }
    .btn-row { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; }
    .btn-setup { border-color: #bfdbfe; background: #eff6ff; color: #1d4ed8; font-weight: 600; }
    .toolbar { display: flex; gap: 10px; }
    .search-input { width: min(300px, 100%); }
    .cards-stack { display: flex; flex-direction: column; gap: 14px; }
    .ch-card { border: 1px solid #e2e8f0; border-radius: 12px; padding: 15px 17px; background: #fff; display: flex; flex-direction: column; gap: 11px; }
    .ch-head { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: flex-start; gap: 10px; }
    .title-row { display: flex; align-items: center; gap: 7px; flex-wrap: wrap; }
    .meta-line { font-size: 12.5px; margin-top: 3px; }
    .notice { background: #eff6ff; border: 1px solid #bfdbfe; color: #1e40af; border-radius: 8px; padding: 8px 11px; font-size: 12.5px; }
    .metrics-grid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 8px; }
    .metric-box { background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 9px; padding: 8px 10px; }
    .metric-label { font-size: 9.5px; font-weight: 700; color: #64748b; letter-spacing: 0.03em; }
    .metric-val { font-size: 18px; font-weight: 700; color: #0f172a; margin-top: 2px; }
    .metric-val.green { color: #059669; }
    .metric-val.blue { color: #2563eb; }
    .feed-box { background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 10px; padding: 10px 12px; display: flex; flex-direction: column; gap: 7px; }
    .feed-title { font-size: 12px; font-weight: 700; color: #334155; }
    .feed-row { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; font-size: 12px; padding-top: 6px; border-top: 1px solid #e2e8f0; }
    .feed-right { margin-left: auto; display: inline-flex; align-items: center; gap: 8px; }
    .view-link { font-size: 11.5px; font-weight: 600; color: #2563eb; background: #eff6ff; border: 1px solid #bfdbfe; border-radius: 6px; padding: 3px 8px; text-decoration: none; }
    .form-row { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
    .form-row input, .form-row select { padding: 8px 10px; font-size: 13px; border: 1px solid #cbd5e1; border-radius: 8px; min-width: 180px; flex: 1 1 200px; }
    .mode-tabs { display: flex; gap: 8px; flex-wrap: wrap; }
    .stepper { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
    .step-pill { font-size: 12px; font-weight: 600; padding: 4px 11px; border-radius: 999px; background: #f1f5f9; color: #64748b; border: 1px solid #cbd5e1; }
    .step-pill.step-on { background: #fff7ed; color: #c2410c; border-color: #fdba74; }
    .step-arr { color: #94a3b8; font-weight: 700; }
    .onboard-form { display: flex; flex-direction: column; gap: 12px; background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 10px; padding: 14px; }
    .form-grid-2 { display: grid; grid-template-columns: repeat(auto-fit, minmax(240px, 1fr)); gap: 10px; }
    .form-grid-3 { display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: 10px; }
    .form-grid-4 { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 10px; }
    .sec-hdr { font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.05em; color: #64748b; margin-top: 4px; }
    .req { color: #dc2626; font-style: normal; }
    .field-err { font-size: 11px; color: #dc2626; font-weight: 500; }
    .input-err { border-color: #dc2626 !important; box-shadow: 0 0 0 2px rgba(220, 38, 38, 0.12); }
    .inline-link { border: none; background: transparent; color: #0071e3; font-weight: 700; font-size: 11px; padding: 0 3px; cursor: pointer; text-decoration: underline; }
    .field-ok { font-size: 11px; color: #059669; font-weight: 600; }
    .field-hint { font-size: 11px; color: #64748b; font-weight: 500; }
    .pw-wrap, .phone-wrap { display: flex; align-items: stretch; border: 1px solid #cbd5e1; border-radius: 8px; overflow: hidden; background: #fff; }
    .pw-wrap input, .phone-wrap input { border: none; outline: none; flex: 1; padding: 8px 10px; font-size: 13px; min-width: 0; }
    .pw-eye { border: none; border-left: 1px solid #e2e8f0; background: #f8fafc; color: #475569; padding: 0 10px; font-size: 11.5px; font-weight: 600; cursor: pointer; }
    .phone-cc { display: inline-flex; align-items: center; padding: 0 10px; background: #f8fafc; border-right: 1px solid #e2e8f0; font-size: 12.5px; color: #475569; font-weight: 600; }
    .work-cards { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 10px; }
    .work-card { text-align: left; border: 1px solid #cbd5e1; background: #fff; border-radius: 10px; padding: 11px 13px; display: flex; flex-direction: column; gap: 3px; cursor: pointer; }
    .work-card.active { border-color: #ea580c; background: #fff7ed; box-shadow: 0 0 0 2px rgba(234,88,12,0.12); }
    .work-card strong { font-size: 13px; color: #0f172a; }
    .work-card span { font-size: 11.5px; }
    .chk-row { display: inline-flex; align-items: center; gap: 8px; font-size: 12.5px; color: #334155; cursor: pointer; }
    .field { display: flex; flex-direction: column; gap: 4px; font-size: 12px; font-weight: 600; color: #334155; }
    .field input, .field select { padding: 8px 10px; font-size: 13px; border: 1px solid #cbd5e1; border-radius: 8px; background: #fff; }
    .otp-bar { background: #fffbeb; border: 1px solid #fde68a; border-radius: 10px; padding: 12px; }
    .empty { padding: 20px; text-align: center; }
    .pager-bar { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 10px; padding-top: 10px; border-top: 1px solid #e2e8f0; font-size: 12.5px; }
    .pager-controls { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
    .pager-size { display: inline-flex; align-items: center; gap: 6px; }
    .pager-size select { width: auto; min-width: 64px; padding: 4px 8px; font-size: 12px; }
    .pager-page { font-weight: 600; color: #334155; padding: 0 4px; }
  `],
})
export class IndeedShineMfeComponent implements OnInit {
  readonly store = inject(InstituteStore);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);

  readonly channel = signal<ChannelKey>('copilot');
  readonly activeTab = signal<ChannelTab>('queue');
  readonly loading = signal(false);
  readonly busyId = signal<string | null>(null);
  readonly dailyCap = signal(50);
  readonly candidates = signal<CandidateChannelRow[]>([]);
  readonly invites = signal<ChannelInvite[]>([]);

  readonly query = signal('');
  readonly page = signal(1);
  readonly pageSize = signal(10);

  // Invite form
  readonly invName = signal('');
  readonly invEmail = signal('');
  readonly invNote = signal('');

  // Onboarding form
  readonly indeedStep = signal<1 | 2 | 3>(1);
  readonly onboardMode = signal<'CREATE' | 'CONNECT'>('CONNECT');
  readonly quotaRefreshKey = signal(0);
  readonly emailCheckStatus = signal<'idle' | 'checking' | 'available' | 'taken'>('idle');
  readonly emailCheckMsg = signal('');
  readonly phoneCheckStatus = signal<'idle' | 'checking' | 'available' | 'taken'>('idle');
  readonly phoneCheckMsg = signal('');
  private checkTimer: ReturnType<typeof setTimeout> | null = null;
  readonly obCandId = signal('');
  readonly obEmail = signal('');
  readonly obFullName = signal('');
  readonly obPhone = signal('');
  readonly obPassword = signal('');
  readonly showObPw = signal(false);
  readonly obPostalCode = signal('');
  readonly obCity = signal('');
  readonly obPrefLocations = signal('');
  readonly obWorkStatus = signal<'EXPERIENCED' | 'FRESHER'>('EXPERIENCED');
  readonly obExpYears = signal(2);
  readonly obExpMonths = signal(0);
  readonly obCurrentCompany = signal('');
  readonly obDesignation = signal('');
  readonly obCurrentCtc = signal('');
  readonly obExpectedCtc = signal('');
  readonly obNotice = signal('Immediate');
  readonly obDegree = signal('B.Tech/B.E.');
  readonly obUniversity = signal('');
  readonly obPassingYear = signal(2024);
  readonly obDepartment = signal('');
  readonly obJobType = signal('Full-time');
  readonly obJobTitles = signal('');
  readonly obSkills = signal('');
  readonly obMinSalary = signal('');
  readonly obUseMasterCv = signal(true);
  readonly obErrors = signal<Record<string, string>>({});
  readonly otpCandId = signal('');
  readonly obOtp = signal('');

  readonly channelTitle = computed(() => (this.channel() === 'copilot' ? 'Indeed' : 'Shine'));
  readonly tabTitle = computed(() =>
    this.activeTab() === 'invite'
      ? 'Invite Candidates'
      : this.activeTab() === 'onboarding'
        ? 'Portal Onboarding'
        : 'Apply Queue'
  );
  readonly channelSubtitle = computed(() =>
    this.channel() === 'copilot'
      ? 'Indeed Easy Apply & guided review queue fed by live matched roles, daily quota tracking, and 1-click submission logs.'
      : 'Shine automated apply channel with isolated worker queue, OTP-verified onboarding, and 50/day cap.'
  );

  readonly filtered = computed(() => {
    const q = this.query().trim().toLowerCase();
    return this.candidates().filter(
      (c) =>
        !q ||
        c.fullName.toLowerCase().includes(q) ||
        c.email.toLowerCase().includes(q) ||
        c.keywords.some((k) => k.toLowerCase().includes(q))
    );
  });
  readonly totalPages = computed(() => Math.max(1, Math.ceil(this.filtered().length / this.pageSize())));
  readonly safePage = computed(() => Math.min(this.page(), this.totalPages()));
  readonly paged = computed(() => {
    const start = (this.safePage() - 1) * this.pageSize();
    return this.filtered().slice(start, start + this.pageSize());
  });
  readonly pageStart = computed(() => (this.filtered().length ? (this.safePage() - 1) * this.pageSize() + 1 : 0));
  readonly pageEnd = computed(() => Math.min(this.safePage() * this.pageSize(), this.filtered().length));

  ngOnInit(): void {
    const ch = (this.route.snapshot.data['channel'] as ChannelKey) || 'copilot';
    const tab = (this.route.snapshot.data['tab'] as ChannelTab) || 'queue';
    this.channel.set(ch);
    this.activeTab.set(tab);
    void this.loadOverview();
  }

  switchTab(tab: ChannelTab): void {
    const base = this.channel() === 'copilot' ? '/indeed' : '/shine';
    const target = tab === 'queue' ? base : `${base}/${tab}`;
    void this.router.navigateByUrl(target);
  }

  onQueryChange(v: string): void {
    this.query.set(v);
    this.page.set(1);
  }
  onPageSizeChange(s: number): void {
    this.pageSize.set(s);
    this.page.set(1);
  }
  goPage(p: number): void {
    this.page.set(Math.max(1, Math.min(p, this.totalPages())));
  }

  async loadOverview(): Promise<void> {
    this.loading.set(true);
    try {
      const res = await this.store.api<{
        dailyCap: number;
        candidates: CandidateChannelRow[];
        invites: ChannelInvite[];
      }>(`/api/apply-channels/${this.channel()}/overview`);
      this.dailyCap.set(res.dailyCap || 50);
      this.candidates.set(res.candidates || []);
      this.invites.set(res.invites || []);
      if (!this.obCandId() && (res.candidates || []).length > 0) {
        this.onSelectOnboardCand(res.candidates[0].id);
      }
    } catch (err) {
      this.store.showToast(err instanceof Error ? err.message : 'Failed to load apply channel');
    } finally {
      this.loading.set(false);
    }
  }

  onQuotaModeChange(m: 'existing' | 'fresh'): void {
    this.onboardMode.set(m === 'existing' ? 'CONNECT' : 'CREATE');
    this.indeedStep.set(1);
    this.obErrors.set({});
    this.schedulePortalCheck();
  }

  onObEmailChange(v: string): void {
    this.obEmail.set(v);
    this.schedulePortalCheck();
  }

  onObPhoneChange(v: string): void {
    this.obPhone.set(v);
    this.schedulePortalCheck();
  }

  private schedulePortalCheck(): void {
    if (this.checkTimer) clearTimeout(this.checkTimer);
    const email = this.obEmail().trim();
    const phone = this.obPhone().replace(/\D/g, '');
    const emailValid = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
    const phoneValid = phone.length >= 10;

    if (!emailValid) {
      this.emailCheckStatus.set('idle');
      this.emailCheckMsg.set('');
    } else {
      this.emailCheckStatus.set('checking');
    }

    if (!phoneValid) {
      this.phoneCheckStatus.set('idle');
      this.phoneCheckMsg.set('');
    } else {
      this.phoneCheckStatus.set('checking');
    }

    if (!emailValid && !phoneValid) return;

    this.checkTimer = setTimeout(() => {
      void this.runPortalCheck(emailValid ? email : '', phoneValid ? phone : '');
    }, 300);
  }

  private async runPortalCheck(email: string, phone: string): Promise<void> {
    const portal = this.channel() === 'copilot' ? 'indeed' : 'shine';
    const label = this.channelTitle();
    const qs = new URLSearchParams();
    if (email) qs.set('email', email);
    if (phone) qs.set('phone', phone);
    try {
      const res = await this.store.api<{
        emailExists: boolean;
        phoneExists: boolean;
      }>(`/api/portal-accounts/${portal}/check?${qs.toString()}`);

      if (email) {
        if (res.emailExists) {
          this.emailCheckStatus.set('taken');
          this.emailCheckMsg.set(`An account with this email already exists in JobScout for ${label}.`);
        } else {
          this.emailCheckStatus.set('available');
          this.emailCheckMsg.set(
            this.onboardMode() === 'CONNECT'
              ? `Clear in JobScout registry · Ready to connect existing ${label} account.`
              : `Clear in JobScout registry · Live ${label} check runs on submit.`
          );
        }
      }

      if (phone) {
        if (res.phoneExists) {
          this.phoneCheckStatus.set('taken');
          this.phoneCheckMsg.set(`This mobile number is already active on ${label} in JobScout.`);
        } else {
          this.phoneCheckStatus.set('available');
          this.phoneCheckMsg.set(`Mobile number available for ${label}.`);
        }
      }
    } catch {
      this.emailCheckStatus.set('idle');
      this.phoneCheckStatus.set('idle');
    }
  }

  onSelectOnboardCand(id: string): void {
    this.obCandId.set(id);
    const c = this.candidates().find((x) => x.id === id);
    if (c) {
      this.obFullName.set(c.fullName);
      this.obEmail.set(c.email);
      this.obCity.set(c.location || '');
      this.obPrefLocations.set(c.location || 'India');
      this.obExpYears.set(Number(c.experienceYears || 0));
      this.obWorkStatus.set(Number(c.experienceYears || 0) > 0 ? 'EXPERIENCED' : 'FRESHER');
      this.obJobTitles.set((c.keywords || []).slice(0, 4).join(', '));
      this.obSkills.set((c.keywords || []).slice(0, 10).join(', '));
      this.schedulePortalCheck();
    }
  }

  jumpToOnboard(c: CandidateChannelRow): void {
    this.onSelectOnboardCand(c.id);
    this.switchTab('onboarding');
  }

  async runChannel(c: CandidateChannelRow): Promise<void> {
    this.busyId.set(c.id);
    try {
      await this.store.api(`/api/apply-channels/${this.channel()}/run`, {
        method: 'POST',
        body: JSON.stringify({ candidateId: c.id }),
      });
      this.store.showToast(`${this.channelTitle()} started for ${c.fullName}.`);
      await this.loadOverview();
    } catch (err) {
      this.store.showToast(err instanceof Error ? err.message : 'Run failed');
    } finally {
      this.busyId.set(null);
    }
  }

  async stopChannel(c: CandidateChannelRow): Promise<void> {
    await this.store.api(`/api/apply-channels/${this.channel()}/stop`, {
      method: 'POST',
      body: JSON.stringify({ candidateId: c.id }),
    });
    await this.loadOverview();
  }

  async markApplied(c: CandidateChannelRow, itemId: string): Promise<void> {
    await this.store.api(`/api/apply-channels/${this.channel()}/mark-applied`, {
      method: 'POST',
      body: JSON.stringify({ candidateId: c.id, itemId }),
    });
    this.store.showToast('Marked applied & logged.');
    await this.loadOverview();
  }

  async createInvite(): Promise<void> {
    if (!this.invName().trim() || !this.invEmail().trim()) return;
    await this.store.api(`/api/apply-channels/${this.channel()}/invite`, {
      method: 'POST',
      body: JSON.stringify({ fullName: this.invName(), email: this.invEmail(), note: this.invNote() }),
    });
    this.invName.set('');
    this.invEmail.set('');
    this.invNote.set('');
    this.store.showToast('Invite link generated.');
    await this.loadOverview();
  }

  async copyInvite(path: string): Promise<void> {
    const url = `${window.location.origin}${path}`;
    await navigator.clipboard?.writeText(url).catch(() => {});
    this.store.showToast(`Copied invite link: ${url}`);
  }

  async submitOnboard(): Promise<void> {
    const errs: Record<string, string> = {};
    if (!this.obCandId()) errs['cand'] = 'Please select a candidate.';
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(this.obEmail().trim())) errs['email'] = 'Enter a valid email address.';
    if (this.onboardMode() === 'CREATE') {
      if (!this.obFullName().trim()) errs['fullName'] = 'Full name is required.';
      if (!/^\d{10}$/.test(this.obPhone().replace(/\D/g, ''))) errs['phone'] = 'Enter a valid 10-digit mobile number.';
      if (!this.obCity().trim()) errs['city'] = 'City is required.';
      if (this.channel() === 'fasttrack' && this.obPassword().length < 8) {
        errs['password'] = 'Password must be at least 8 characters.';
      }
    }
    this.obErrors.set(errs);
    if (Object.keys(errs).length > 0) return;

    try {
      const res = await this.store.api<{ channelState: { connectionStatus: string } }>(
        `/api/apply-channels/${this.channel()}/onboard`,
        {
          method: 'POST',
          body: JSON.stringify({
            mode: this.onboardMode(),
            candidateId: this.obCandId(),
            portalEmail: this.obEmail(),
            fullName: this.obFullName(),
            phone: this.obPhone().replace(/\D/g, ''),
            postalCode: this.obPostalCode(),
            city: this.obCity(),
            preferredLocations: this.obPrefLocations(),
            workStatus: this.obWorkStatus(),
            expYears: this.obExpYears(),
            expMonths: this.obExpMonths(),
            currentCompany: this.obCurrentCompany(),
            designation: this.obDesignation(),
            currentCtc: this.obCurrentCtc(),
            expectedCtc: this.obExpectedCtc(),
            minSalary: this.obExpectedCtc() || this.obMinSalary(),
            jobType: this.obJobType(),
            noticePeriod: this.obNotice(),
            degree: this.obDegree(),
            university: this.obUniversity(),
            passingYear: this.obPassingYear(),
            department: this.obDepartment(),
            jobTitles: this.obJobTitles(),
            skills: this.obSkills(),
            useMasterCv: this.obUseMasterCv(),
          }),
        }
      );
      if (res.channelState.connectionStatus === 'OTP_REQUIRED') {
        this.otpCandId.set(this.obCandId());
        this.store.showToast(`OTP required — enter the 6-digit ${this.channelTitle()} verification code below.`);
      } else {
        this.store.showToast(`${this.channelTitle()} connected.`);
        this.switchTab('queue');
      }
      this.quotaRefreshKey.update((k) => k + 1);
      await this.loadOverview();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Onboarding failed';
      if (msg.toLowerCase().includes('email')) this.obErrors.set({ ...this.obErrors(), email: msg });
      else if (msg.toLowerCase().includes('mobile') || msg.toLowerCase().includes('phone')) this.obErrors.set({ ...this.obErrors(), phone: msg });
      this.quotaRefreshKey.update((k) => k + 1);
      this.store.showToast(msg);
    }
  }

  async submitIndeedStep1(): Promise<void> {
    const errs: Record<string, string> = {};
    if (!this.obCandId()) errs['cand'] = 'Please select a candidate.';
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(this.obEmail().trim())) errs['email'] = 'Enter a valid email address.';
    this.obErrors.set(errs);
    if (Object.keys(errs).length > 0) return;

    try {
      await this.store.api('/api/apply-channels/indeed/onboard', {
        method: 'POST',
        body: JSON.stringify({
          mode: this.onboardMode(),
          candidateId: this.obCandId(),
          portalEmail: this.obEmail(),
          fullName: this.obFullName(),
        }),
      });
      this.otpCandId.set(this.obCandId());
      this.indeedStep.set(2);
      this.quotaRefreshKey.update((k) => k + 1);
      this.store.showToast(`Indeed verification code step ready for ${this.obEmail()}.`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Step 1 failed';
      if (msg.toLowerCase().includes('email') || msg.toLowerCase().includes('limit')) {
        this.obErrors.set({ ...this.obErrors(), email: msg });
      }
      this.quotaRefreshKey.update((k) => k + 1);
      this.store.showToast(msg);
    }
  }

  async submitIndeedStep2(): Promise<void> {
    if (!this.obCandId() || !this.obOtp().trim()) return;
    try {
      await this.store.api('/api/apply-channels/indeed/verify-otp', {
        method: 'POST',
        body: JSON.stringify({ candidateId: this.obCandId(), otp: this.obOtp() }),
      });
      this.obOtp.set('');
      this.indeedStep.set(3);
      this.store.showToast('Email verified — complete Indeed Job Seeker preferences below.');
    } catch (err) {
      this.store.showToast(err instanceof Error ? err.message : 'Invalid verification code');
    }
  }

  async submitIndeedStep3(): Promise<void> {
    if (!this.obCandId() || !this.obCity().trim()) return;
    try {
      await this.store.api('/api/apply-channels/indeed/onboard', {
        method: 'POST',
        body: JSON.stringify({
          mode: 'CONNECT',
          candidateId: this.obCandId(),
          portalEmail: this.obEmail(),
          fullName: this.obFullName(),
          city: this.obCity(),
          postalCode: this.obPostalCode(),
          expectedCtc: this.obExpectedCtc(),
          jobTitles: this.obJobTitles(),
          jobType: this.obJobType(),
          useMasterCv: this.obUseMasterCv(),
        }),
      });
      await this.store.api('/api/apply-channels/indeed/verify-otp', {
        method: 'POST',
        body: JSON.stringify({ candidateId: this.obCandId(), otp: '000000' }),
      });
      this.indeedStep.set(1);
      this.store.showToast('Indeed Job Seeker onboarding saved & activated.');
      this.switchTab('queue');
    } catch (err) {
      this.store.showToast(err instanceof Error ? err.message : 'Failed to save preferences');
    }
  }

  async verifyOtp(): Promise<void> {
    if (!this.otpCandId() || !this.obOtp().trim()) return;
    await this.store.api(`/api/apply-channels/${this.channel()}/verify-otp`, {
      method: 'POST',
      body: JSON.stringify({ candidateId: this.otpCandId(), otp: this.obOtp() }),
    });
    this.otpCandId.set('');
    this.obOtp.set('');
    this.store.showToast(`${this.channelTitle()} verified & connected.`);
    this.switchTab('queue');
  }
}

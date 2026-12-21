/**
 * ============================================================================
 * Micro-Frontend 3: `mfe-indeed` (`indeed.component.ts`)
 * ============================================================================
 * Dedicated 3-Page Indeed Module:
 * 1. `/indeed`        — Auto-Apply & Queue (status, Run/Stop, Logs, Keywords)
 * 2. `/indeed/signup` — Indeed Signup (full fields, inline validations, live OTP)
 * 3. `/indeed/invite` — Invite Existing Indeed Users (7-day invite links +
 *                       Direct Connect Existing Indeed Account with OTP)
 * ============================================================================
 */

import { Component, OnDestroy, OnInit, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { Candidate, InstituteStore } from '@mfe/shared-api';

interface SetupStatusResponse {
  sessionId: string;
  status: string;
  prompt?: string | null;
  error?: string | null;
  portalStatus?: string | null;
}

type IndeedTab = 'queue' | 'signup' | 'invite';

@Component({
  selector: 'mfe-indeed',
  standalone: true,
  imports: [CommonModule, FormsModule],
  template: `
    <section class="saas-card">
      <div class="card-head">
        <div>
          <h2>
            @if (activeTab() === 'signup') {
              Indeed &rsaquo; Indeed Signup (New Account)
            } @else if (activeTab() === 'invite') {
              Indeed &rsaquo; Invite Existing Indeed Users
            } @else {
              Indeed &rsaquo; Auto-Apply &amp; Queue
            }
          </h2>
          <p class="muted">
            @if (activeTab() === 'signup') {
              Complete Indeed account onboarding with full profile fields, inline validations, and live Email OTP verification.
            } @else if (activeTab() === 'invite') {
              Send self-onboarding invite links or directly connect existing Indeed accounts with live Email OTP verification.
            } @else {
              Manage connected Indeed candidate sessions, trigger/stop auto-apply, and view application logs.
            }
          </p>
        </div>
      </div>

      <!-- ================================================================== -->
      <!-- PAGE 1: INDEED AUTO-APPLY & CANDIDATES                             -->
      <!-- ================================================================== -->
      @if (activeTab() === 'queue') {
        <div class="toolbar">
          <input
            type="search"
            class="search-input"
            placeholder="Search Indeed candidate, skill..."
            [ngModel]="query()"
            (ngModelChange)="query.set($event)"
          />
          <div class="btn-row">
            <button type="button" class="btn btn-sm btn-setup" (click)="switchTab('signup')">+ New Indeed Signup</button>
            <button type="button" class="btn btn-sm btn-accent" (click)="switchTab('invite')">+ Invite Existing Indeed User</button>
          </div>
        </div>

        <div class="cards-stack">
          @for (s of filtered(); track s.id) {
            <div class="in-card">
              <div class="in-head">
                <div>
                  <div class="title-row">
                    <strong>{{ s.locked_full_name }}</strong>
                    <span
                      class="badge"
                      [class.badge-green]="s.indeed_status === 'ACTIVE'"
                      [class.badge-amber]="s.indeed_status === 'OTP_REQUIRED' || s.indeed_status === 'SETUP_IN_PROGRESS'"
                      [class.badge-rose]="s.indeed_status !== 'ACTIVE' && s.indeed_status !== 'OTP_REQUIRED' && s.indeed_status !== 'SETUP_IN_PROGRESS'"
                    >
                      {{ s.indeed_status === 'ACTIVE' ? 'CONNECTED' : (s.indeed_status || 'NOT_CONNECTED') }}
                    </span>
                    @if (isRunning(s)) {
                      <span class="badge badge-blue">RUNNING NOW</span>
                    }
                    @if (s.total_experience_years != null) {
                      <span class="badge badge-slate">{{ s.total_experience_years }} yrs</span>
                    }
                  </div>
                  <div class="muted meta-line">{{ s.email }} &middot; {{ s.current_location || 'India' }}</div>
                </div>

                <div class="btn-row">
                  <button type="button" class="btn btn-sm" (click)="logsCandidate.set(s)">
                    Logs ({{ candidateLogsCount(s.id) }})
                  </button>
                  @if (s.indeed_status !== 'ACTIVE') {
                    <button type="button" class="btn btn-sm btn-setup" (click)="jumpToConnectExisting(s)">
                      Connect Indeed
                    </button>
                  } @else {
                    <button
                      type="button"
                      class="btn btn-sm btn-accent"
                      [disabled]="isRunning(s)"
                      (click)="store.startPortalRun(s.id, 'indeed')"
                    >
                      {{ isRunning(s) ? 'Running…' : 'Run / Resume Indeed' }}
                    </button>
                    @if (isRunning(s)) {
                      <button type="button" class="btn btn-sm btn-danger" (click)="store.stopPortalRun(s.id, 'indeed')">
                        Stop
                      </button>
                    }
                  }
                </div>
              </div>

              <div class="metrics-grid">
                <div class="metric-box">
                  <div class="metric-label">APPLIED</div>
                  <div class="metric-val green">{{ s.portalRuns.indeed.applied || 0 }}</div>
                </div>
                <div class="metric-box">
                  <div class="metric-label">EXTERNAL</div>
                  <div class="metric-val">{{ s.portalRuns.indeed.external || 0 }}</div>
                </div>
                <div class="metric-box">
                  <div class="metric-label">FAILED</div>
                  <div class="metric-val" [class.red]="(s.portalRuns.indeed.failed || 0) > 0">{{ s.portalRuns.indeed.failed || 0 }}</div>
                </div>
              </div>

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
                  @for (kw of (expandedKw()[s.id] ? (s.approved_keywords || []) : (s.approved_keywords || []).slice(0, 8)); track kw) {
                    <span class="kw-pill">
                      {{ kw }}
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
            <div class="muted empty">No Indeed candidates yet. Use <strong>Indeed Signup</strong> or <strong>Invite Existing Users</strong> in the left sidebar.</div>
          }
        </div>
      }

      <!-- ================================================================== -->
      <!-- PAGE 2: INDEED SIGNUP (NEW ACCOUNT REGISTRATION)                   -->
      <!-- ================================================================== -->
      @if (activeTab() === 'signup') {
        <div class="panel-card">
          <div class="panel-head">
            <div>
              <h3>Create Indeed Account &amp; Profile</h3>
              <p class="muted">Complete all Indeed onboarding fields with live validation &amp; Email OTP verification.</p>
            </div>
            <span class="badge badge-blue">Email OTP Verified</span>
          </div>

          @if (signupStatus() === 'CONNECTED') {
            <div class="notice notice-green">
              <span><strong>Indeed Account Created &amp; Connected!</strong> Ready for automated applications.</span>
              <button type="button" class="btn btn-sm btn-accent" style="margin-left:auto" (click)="switchTab('queue')">Go to Auto-Apply</button>
            </div>
          } @else if (signupStatus() === 'OTP_REQUIRED') {
            <form class="otp-box" (ngSubmit)="submitFlowOtp('signup')">
              <div class="otp-title">Verify Indeed Email Passcode / OTP</div>
              <p class="muted">{{ signupPrompt() || 'Enter the 6-digit verification code sent by Indeed to your email.' }}</p>
              @if (signupError()) {
                <div class="field-err">{{ signupError() }}</div>
              }
              <div class="otp-row">
                <input
                  type="text"
                  name="signupOtp"
                  maxlength="8"
                  placeholder="Enter 6-digit code"
                  [ngModel]="signupOtp()"
                  (ngModelChange)="signupOtp.set($event)"
                  required
                />
                <button type="submit" class="btn btn-accent" [disabled]="signupSubmittingOtp()">
                  {{ signupSubmittingOtp() ? 'Verifying…' : 'Verify Code & Finish' }}
                </button>
              </div>
            </form>
          } @else if (signupStatus() === 'SETUP_IN_PROGRESS') {
            <div class="notice notice-blue">
              <span><strong>Setting up Indeed Account…</strong> {{ signupPrompt() || 'Submitting registration details cleanly to Indeed...' }}</span>
            </div>
          } @else {
            <form class="form-grid" (ngSubmit)="submitIndeedSignup()" novalidate>
              @if (signupError()) {
                <div class="notice notice-red">
                  <span class="notice-dot">!</span>
                  <span>{{ signupError() }}</span>
                </div>
              }

              <div class="section-label">Candidate Link</div>
              <div class="two-col">
                <label class="field">
                  <span>Register For</span>
                  <select [ngModel]="signupTargetId()" (ngModelChange)="onSignupTargetChange($event)" name="signupTargetId">
                    <option value="__NEW__">+ Create Brand New Candidate &amp; Indeed Account</option>
                    @for (c of store.students(); track c.id) {
                      <option [value]="c.id">{{ c.locked_full_name }} ({{ c.email }})</option>
                    }
                  </select>
                </label>
                <label class="field">
                  <span>Full Name <em class="req">*</em></span>
                  <input type="text" name="suName" placeholder="Candidate full name" [ngModel]="suFullName()" (ngModelChange)="suFullName.set($event)" />
                  @if (suErrors()['fullName']) { <span class="field-err">{{ suErrors()['fullName'] }}</span> }
                </label>
              </div>

              <div class="section-label">Indeed Account Details</div>
              <div class="three-col">
                <label class="field">
                  <span>Indeed Email ID <em class="req">*</em></span>
                  <input type="email" name="suEmail" placeholder="name&#64;domain.com" [ngModel]="suEmail()" (ngModelChange)="suEmail.set($event)" />
                  @if (suErrors()['email']) { <span class="field-err">{{ suErrors()['email'] }}</span> }
                </label>
                <label class="field">
                  <span>Mobile Number (+91) <em class="req">*</em></span>
                  <div class="phone-wrap">
                    <span class="phone-cc">+91</span>
                    <input type="tel" name="suPhone" maxlength="10" placeholder="10-digit mobile number" [ngModel]="suPhone()" (ngModelChange)="suPhone.set($event)" />
                  </div>
                  @if (suErrors()['phone']) { <span class="field-err">{{ suErrors()['phone'] }}</span> }
                </label>
                <label class="field">
                  <span>Password (Optional — Indeed uses Email OTP)</span>
                  <div class="pw-wrap">
                    <input [type]="showSuPw() ? 'text' : 'password'" name="suPw" placeholder="Optional backup password" [ngModel]="suPassword()" (ngModelChange)="suPassword.set($event)" />
                    <button type="button" class="pw-eye" (click)="showSuPw.set(!showSuPw())">{{ showSuPw() ? 'Hide' : 'Show' }}</button>
                  </div>
                </label>
              </div>

              <div class="section-label">Work Status &amp; Location</div>
              <div class="work-cards">
                <button type="button" class="work-card" [class.active]="suWorkStatus() === 'EXPERIENCED'" (click)="suWorkStatus.set('EXPERIENCED')">
                  <strong>Experienced Professional</strong>
                  <span class="muted">Include experience years, current role &amp; expected pay</span>
                </button>
                <button type="button" class="work-card" [class.active]="suWorkStatus() === 'FRESHER'" (click)="suWorkStatus.set('FRESHER')">
                  <strong>Fresher / Graduate</strong>
                  <span class="muted">Entry-level &amp; recent graduate roles on Indeed</span>
                </button>
              </div>

              <div class="three-col">
                <label class="field">
                  <span>City / Location <em class="req">*</em></span>
                  <input type="text" name="suCity" placeholder="e.g. Bengaluru, Hyderabad, Remote" [ngModel]="suCity()" (ngModelChange)="suCity.set($event)" />
                  @if (suErrors()['city']) { <span class="field-err">{{ suErrors()['city'] }}</span> }
                </label>
                <label class="field">
                  <span>Target Job Titles / Keywords <em class="req">*</em></span>
                  <input type="text" name="suKeywords" placeholder="e.g. Technical Delivery Manager, Cloud" [ngModel]="suKeywords()" (ngModelChange)="suKeywords.set($event)" />
                  @if (suErrors()['keywords']) { <span class="field-err">{{ suErrors()['keywords'] }}</span> }
                </label>
                <label class="field">
                  <span>Desired Job Type</span>
                  <select name="suJobType" [ngModel]="suJobType()" (ngModelChange)="suJobType.set($event)">
                    <option value="Full time">Full-time · Permanent</option>
                    <option value="Contract">Contract / Freelance</option>
                    <option value="Part time">Part-time</option>
                  </select>
                </label>
              </div>

              @if (suWorkStatus() === 'EXPERIENCED') {
                <div class="three-col">
                  <label class="field">
                    <span>Total Experience (Years) <em class="req">*</em></span>
                    <input type="number" name="suExp" min="0" max="45" [ngModel]="suExpYears()" (ngModelChange)="suExpYears.set($event)" />
                    @if (suErrors()['expYears']) { <span class="field-err">{{ suErrors()['expYears'] }}</span> }
                  </label>
                  <label class="field">
                    <span>Current / Recent Company</span>
                    <input type="text" name="suComp" placeholder="e.g. Wipro, Infosys" [ngModel]="suCompany()" (ngModelChange)="suCompany.set($event)" />
                  </label>
                  <label class="field">
                    <span>Expected Minimum Annual Pay (LPA)</span>
                    <input type="text" name="suSalary" placeholder="e.g. 18 LPA" [ngModel]="suExpectedCtc()" (ngModelChange)="suExpectedCtc.set($event)" />
                  </label>
                </div>
              } @else {
                <div class="three-col">
                  <label class="field">
                    <span>Highest Degree</span>
                    <select name="suDeg" [ngModel]="suDegree()" (ngModelChange)="suDegree.set($event)">
                      <option value="B.Tech/B.E.">B.Tech / B.E.</option>
                      <option value="B.Sc">B.Sc</option>
                      <option value="BCA">BCA</option>
                      <option value="MCA">MCA</option>
                      <option value="M.Tech">M.Tech</option>
                      <option value="MBA/PGDM">MBA / PGDM</option>
                    </select>
                  </label>
                  <label class="field">
                    <span>University / College <em class="req">*</em></span>
                    <input type="text" name="suUniv" placeholder="e.g. Anna University" [ngModel]="suUniversity()" (ngModelChange)="suUniversity.set($event)" />
                    @if (suErrors()['university']) { <span class="field-err">{{ suErrors()['university'] }}</span> }
                  </label>
                  <label class="field">
                    <span>Graduation Year</span>
                    <input type="number" name="suPassYr" min="1995" max="2030" [ngModel]="suPassingYear()" (ngModelChange)="suPassingYear.set($event)" />
                  </label>
                </div>
              }

              <div class="btn-row" style="margin-top:8px">
                <button
                  type="submit"
                  class="btn btn-accent"
                  [disabled]="signupStarting() || (signupTargetId() === '__NEW__' && store.seatLimitReached())"
                >
                  {{ signupTargetId() === '__NEW__' && store.seatLimitReached() ? 'Seat Limit Reached — Top Up Required' : (signupStarting() ? 'Starting Indeed Signup…' : 'Create & Verify Indeed Account') }}
                </button>
                <button type="button" class="btn" (click)="resetSignupForm()">Reset Form</button>
              </div>
            </form>
          }
        </div>
      }

      <!-- ================================================================== -->
      <!-- PAGE 3: INVITE EXISTING INDEED USERS TO OUR PORTAL                 -->
      <!-- ================================================================== -->
      @if (activeTab() === 'invite') {
        <div class="invite-split">
          <!-- PANEL A: SEND SELF-ONBOARDING INVITE LINK -->
          <div class="panel-card">
            <div class="panel-head">
              <div>
                <h3>A. Send Invite Link to Existing Indeed User</h3>
                <p class="muted">Generate a 7-day portal invite link scoped to Indeed so candidates can self-onboard.</p>
              </div>
            </div>

            <form class="form-grid" (ngSubmit)="generateIndeedInvite()" novalidate>
              <label class="field">
                <span>Candidate Full Name <em class="req">*</em></span>
                <input
                  type="text"
                  name="invName"
                  placeholder="e.g. Karthik Nair"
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
                    placeholder="karthik&#64;email.com"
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
                    placeholder="e.g. Frontend Batch — Indeed"
                    [ngModel]="invBatchNote()"
                    (ngModelChange)="invBatchNote.set($event)"
                  />
                </label>
              </div>

              <div class="mod-checks">
                <span class="muted" style="font-weight:600; font-size:12px">Portal Modules:</span>
                <label class="chk-pill">
                  <input type="checkbox" [checked]="true" disabled />
                  Indeed (Required)
                </label>
                <label class="chk-pill">
                  <input type="checkbox" [ngModel]="invIncludeNaukri()" (ngModelChange)="invIncludeNaukri.set($event)" name="invNk" />
                  Also enable Naukri
                </label>
              </div>

              <button type="submit" class="btn btn-accent" [disabled]="creatingInvite() || store.seatLimitReached()">
                {{ store.seatLimitReached() ? 'Seat Limit Reached — Top Up Required' : (creatingInvite() ? 'Generating Link…' : 'Generate Indeed Portal Invite Link') }}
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
                    [href]="'https://wa.me/?text=' + encodeUri('Join our placement portal & connect your Indeed profile: ' + generatedInviteUrl())"
                    target="_blank"
                    rel="noopener"
                  >
                    Share on WhatsApp ↗
                  </a>
                  @if (invEmail().trim()) {
                    <a
                      class="btn btn-sm"
                      [href]="'mailto:' + invEmail().trim() + '?subject=Indeed%20Portal%20Invite&body=' + encodeUri('Please complete your Indeed portal onboarding here: ' + generatedInviteUrl())"
                    >
                      Open Email Draft ↗
                    </a>
                  }
                </div>
              </div>
            }

            @if (indeedInvites().length) {
              <div class="invites-list">
                <div class="section-label">Recent Indeed Invites ({{ indeedInvites().length }})</div>
                @for (inv of indeedInvites().slice(0, 6); track inv.token) {
                  <div class="invite-row">
                    <div>
                      <strong>{{ inv.label || 'Indeed Invite' }}</strong>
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

          <!-- PANEL B: DIRECTLY CONNECT EXISTING INDEED ACCOUNT -->
          <div class="panel-card">
            <div class="panel-head">
              <div>
                <h3>B. Directly Connect Existing Indeed Account</h3>
                <p class="muted">Link an existing Indeed user into our portal with live Email OTP verification.</p>
              </div>
            </div>

            @if (connectStatus() === 'CONNECTED') {
              <div class="notice notice-green">
                <span><strong>Existing Indeed Account Connected!</strong> Ready for automated applications.</span>
                <button type="button" class="btn btn-sm btn-accent" style="margin-left:auto" (click)="switchTab('queue')">Go to Auto-Apply</button>
              </div>
            } @else if (connectStatus() === 'OTP_REQUIRED') {
              <form class="otp-box" (ngSubmit)="submitFlowOtp('connect')">
                <div class="otp-title">Enter Indeed Email Verification Code</div>
                <p class="muted">{{ connectPrompt() || 'Enter the 6-digit login code sent to your Indeed email.' }}</p>
                @if (connectError()) {
                  <div class="field-err">{{ connectError() }}</div>
                }
                <div class="otp-row">
                  <input
                    type="text"
                    name="connOtp"
                    maxlength="8"
                    placeholder="Enter 6-digit code"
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
                <span><strong>Connecting Existing Indeed…</strong> {{ connectPrompt() || 'Signing in cleanly and checking email passcode...' }}</span>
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
                  <span>Portal Candidate</span>
                  <select [ngModel]="connTargetId()" (ngModelChange)="onConnTargetChange($event)" name="connTargetId">
                    <option value="__NEW__">+ Add New Candidate &amp; Connect Existing Indeed</option>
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
                      <input type="text" name="cKw" placeholder="e.g. Angular Developer, TypeScript" [ngModel]="connKeywords()" (ngModelChange)="connKeywords.set($event)" />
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
                  <span>Existing Indeed Email ID <em class="req">*</em></span>
                  <input type="email" name="cEmail" placeholder="existing.indeed&#64;email.com" [ngModel]="connEmail()" (ngModelChange)="connEmail.set($event)" />
                  @if (connErrors()['email']) { <span class="field-err">{{ connErrors()['email'] }}</span> }
                </label>

                <label class="field">
                  <span>Indeed Password (Optional — leave blank for Email OTP login)</span>
                  <div class="pw-wrap">
                    <input [type]="showConnPw() ? 'text' : 'password'" name="cPw" placeholder="Optional Indeed password" [ngModel]="connPassword()" (ngModelChange)="connPassword.set($event)" />
                    <button type="button" class="pw-eye" (click)="showConnPw.set(!showConnPw())">{{ showConnPw() ? 'Hide' : 'Show' }}</button>
                  </div>
                </label>

                <button
                  type="submit"
                  class="btn btn-accent"
                  [disabled]="connectStarting() || (connTargetId() === '__NEW__' && store.seatLimitReached())"
                >
                  {{ connTargetId() === '__NEW__' && store.seatLimitReached() ? 'Seat Limit Reached — Top Up Required' : (connectStarting() ? 'Connecting…' : 'Connect Existing Indeed Account') }}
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
              <h3>Indeed Logs — {{ lc.locked_full_name }}</h3>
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
              <div class="muted empty">No Indeed applications logged yet.</div>
            }
          </div>
        </div>
      </div>
    }

    <!-- AI KEYWORDS MODAL -->
    @if (aiTarget()) {
      <div class="modal-backdrop" (click)="aiTarget.set(null)">
        <form class="modal-box" (click)="$event.stopPropagation()" (ngSubmit)="runAiKeywords()">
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
                placeholder="e.g. Senior Angular Developer, TypeScript"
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
    .toolbar { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 10px; margin-bottom: 14px; }
    .search-input { width: min(260px, 100%); padding: 7px 11px; font-size: 12.5px; border: 1px solid #cbd5e1; border-radius: 8px; }
    .cards-stack { display: flex; flex-direction: column; gap: 14px; }
    .in-card, .panel-card { border: 1px solid #e2e8f0; border-radius: 12px; padding: 16px 18px; background: #fff; display: flex; flex-direction: column; gap: 12px; }
    .panel-head { display: flex; justify-content: space-between; align-items: flex-start; gap: 10px; padding-bottom: 10px; border-bottom: 1px solid #f1f5f9; }
    .panel-head h3 { margin: 0; font-size: 15px; color: #0f172a; }
    .panel-head p { margin: 3px 0 0; font-size: 12.5px; }
    .invite-split { display: grid; grid-template-columns: repeat(auto-fit, minmax(340px, 1fr)); gap: 16px; align-items: start; }
    .in-head { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: flex-start; gap: 12px; }
    .title-row { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
    .meta-line { margin-top: 3px; font-size: 12.5px; }
    .btn-row { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; }
    .btn-danger { border-color: #fca5a5; color: #dc2626; background: #fef2f2; }
    .btn-ai { border-color: #fed7aa; background: #fff7ed; color: #c2410c; font-weight: 600; }
    .btn-setup { border-color: #bfdbfe; background: #eff6ff; color: #1d4ed8; font-weight: 600; }
    .notice { display: flex; align-items: center; gap: 8px; padding: 9px 12px; border-radius: 8px; font-size: 12.5px; flex-wrap: wrap; }
    .notice-red { background: #fef2f2; border: 1px solid #fecaca; color: #991b1b; }
    .notice-blue { background: #eff6ff; border: 1px solid #bfdbfe; color: #1e40af; }
    .notice-green { background: #f0fdf4; border: 1px solid #bbf7d0; color: #166534; }
    .notice-dot { width: 18px; height: 18px; border-radius: 999px; background: currentColor; color: #fff; display: inline-flex; align-items: center; justify-content: center; font-size: 11px; font-weight: 700; flex-shrink: 0; }
    .metrics-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(120px, 1fr)); gap: 10px; }
    .metric-box { background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 10px; padding: 10px 12px; }
    .metric-label { font-size: 10.5px; font-weight: 700; color: #64748b; letter-spacing: 0.04em; }
    .metric-val { font-size: 20px; font-weight: 700; color: #0f172a; margin-top: 2px; }
    .metric-val.green { color: #059669; }
    .metric-val.red { color: #dc2626; }
    .kw-section { display: flex; flex-direction: column; gap: 8px; padding-top: 10px; border-top: 1px solid #f1f5f9; }
    .kw-head { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 8px; }
    .kw-label { font-size: 12.5px; font-weight: 600; color: #334155; }
    .kw-actions { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
    .kw-actions input { width: min(250px, 60vw); padding: 5px 10px; font-size: 12px; border: 1px solid #cbd5e1; border-radius: 8px; }
    .kw-pills { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
    .kw-pill { display: inline-flex; align-items: center; gap: 5px; background: #f8fafc; border: 1px solid #cbd5e1; color: #1e293b; border-radius: 999px; padding: 3px 9px; font-size: 11.5px; font-weight: 500; }
    .kw-x { border: none; background: transparent; color: #64748b; cursor: pointer; font-size: 13px; line-height: 1; padding: 0 2px; }
    .kw-x:hover { color: #dc2626; }
    .more-pill { border: 1px dashed #cbd5e1; background: #fff; color: #475569; border-radius: 999px; padding: 3px 10px; font-size: 11.5px; cursor: pointer; }
    .section-label { font-size: 11.5px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.05em; color: #64748b; margin-top: 4px; }
    .form-grid { display: flex; flex-direction: column; gap: 11px; }
    .two-col { display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: 10px; }
    .three-col { display: grid; grid-template-columns: repeat(auto-fit, minmax(190px, 1fr)); gap: 10px; }
    .field { display: flex; flex-direction: column; gap: 4px; font-size: 12.5px; font-weight: 600; color: #334155; }
    .field input, .field select { padding: 8px 10px; font-size: 13px; border: 1px solid #cbd5e1; border-radius: 8px; background: #fff; width: 100%; box-sizing: border-box; }
    .req { color: #dc2626; font-style: normal; }
    .field-err { font-size: 11.5px; color: #dc2626; font-weight: 500; }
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
  `],
})
export class IndeedMfeComponent implements OnInit, OnDestroy {
  readonly store = inject(InstituteStore);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);

  readonly activeTab = signal<IndeedTab>('queue');
  readonly query = signal('');
  readonly kwDrafts = signal<Record<string, string>>({});
  readonly expandedKw = signal<Record<string, boolean>>({});
  readonly logsCandidate = signal<Candidate | null>(null);
  readonly aiTarget = signal<Candidate | null>(null);
  readonly aiPrompt = signal('');
  readonly generatingAi = signal(false);

  // --- PAGE 2: INDEED SIGNUP STATE ---
  readonly signupTargetId = signal<string>('__NEW__');
  readonly suFullName = signal('');
  readonly suEmail = signal('');
  readonly suPassword = signal('');
  readonly showSuPw = signal(false);
  readonly suPhone = signal('');
  readonly suWorkStatus = signal<'EXPERIENCED' | 'FRESHER'>('EXPERIENCED');
  readonly suCity = signal('');
  readonly suKeywords = signal('');
  readonly suJobType = signal('Full time');
  readonly suExpYears = signal<number>(2);
  readonly suCompany = signal('');
  readonly suExpectedCtc = signal('');
  readonly suDegree = signal('B.Tech/B.E.');
  readonly suUniversity = signal('');
  readonly suPassingYear = signal<number>(2024);
  readonly suErrors = signal<Record<string, string>>({});
  readonly signupSessionId = signal<string | null>(null);
  readonly signupStatus = signal<string>('IDLE');
  readonly signupPrompt = signal<string | null>(null);
  readonly signupError = signal<string | null>(null);
  readonly signupStarting = signal(false);
  readonly signupOtp = signal('');
  readonly signupSubmittingOtp = signal(false);

  // --- PAGE 3A: INVITE LINK STATE ---
  readonly invFullName = signal('');
  readonly invEmail = signal('');
  readonly invBatchNote = signal('');
  readonly invIncludeNaukri = signal(false);
  readonly invErrors = signal<Record<string, string>>({});
  readonly creatingInvite = signal(false);
  readonly generatedInviteUrl = signal('');

  // --- PAGE 3B: DIRECT CONNECT EXISTING INDEED STATE ---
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

  readonly indeedInvites = computed(() =>
    this.store.invites().filter((inv) => !inv.grantedModules?.length || inv.grantedModules.includes('indeed'))
  );

  ngOnInit(): void {
    const initial = (this.route.snapshot.data['tab'] as IndeedTab) || 'queue';
    this.activeTab.set(initial);
    if (initial === 'invite') this.store.refreshInvites();
    this.route.data.subscribe((d) => {
      const t = (d['tab'] as IndeedTab) || 'queue';
      this.activeTab.set(t);
      if (t === 'invite') this.store.refreshInvites();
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

  switchTab(tab: IndeedTab): void {
    const path = tab === 'signup' ? ['/indeed', 'signup'] : tab === 'invite' ? ['/indeed', 'invite'] : ['/indeed'];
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

  isRunning(s: Candidate): boolean {
    const st = s.portalRuns?.indeed?.state || '';
    return this.store.queuedRuns()[`${s.id}:indeed`] || ['RUNNING', 'QUEUED', 'IN_PROGRESS'].includes(st);
  }

  candidateLogs(cid: string) {
    return this.store.applications().filter((a) => a.candidate_id === cid && a.module === 'indeed');
  }

  candidateLogsCount(cid: string): number {
    return this.candidateLogs(cid).length;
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
    const parts = raw.split(/[,;\n]+/).map((x) => x.trim()).filter((x) => x.length >= 2);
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

  private isValidEmail(v: string): boolean {
    return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test((v || '').trim());
  }

  private isValidIndianPhone(v: string): boolean {
    return /^[6-9]\d{9}$/.test((v || '').replace(/\D/g, ''));
  }

  private sanitizeSetupError(raw: string): string {
    const low = (raw || '').toLowerCase();
    if (low.includes('target page') || low.includes('browser has been closed')) {
      return 'Indeed verification session timed out. Please retry.';
    }
    if (low.includes('captcha') || low.includes('cloudflare')) {
      return 'Indeed requested a security check. Please retry in a moment.';
    }
    return raw.length > 160 ? raw.slice(0, 160) + '…' : raw;
  }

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
    this.suExpectedCtc.set('');
    this.suUniversity.set('');
    this.suErrors.set({});
    this.signupError.set(null);
    this.signupStatus.set('IDLE');
  }

  async submitIndeedSignup(): Promise<void> {
    const errs: Record<string, string> = {};
    if (this.suFullName().trim().length < 2) errs['fullName'] = 'Enter candidate full name (min 2 chars).';
    if (!this.isValidEmail(this.suEmail())) errs['email'] = 'Enter a valid email address.';
    if (!this.isValidIndianPhone(this.suPhone())) errs['phone'] = 'Enter a valid 10-digit Indian mobile number (starts with 6-9).';
    if (this.suCity().trim().length < 2) errs['city'] = 'Enter current city or Remote.';
    if (this.suKeywords().trim().length < 2) errs['keywords'] = 'Enter at least one target role or keyword.';
    if (this.suWorkStatus() === 'EXPERIENCED') {
      const yrs = Number(this.suExpYears());
      if (isNaN(yrs) || yrs < 0 || yrs > 45) errs['expYears'] = 'Enter valid experience years (0-45).';
    } else if (this.suUniversity().trim().length < 2) {
      errs['university'] = 'Enter university or college name.';
    }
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

      const res = await this.store.api<{ ok: boolean; sessionId: string }>('/api/portal-setup/indeed/start', {
        method: 'POST',
        body: JSON.stringify({
          candidateId,
          module: 'indeed',
          mode: 'CREATE_NEW_ACCOUNT',
          portalEmail: this.suEmail().trim().toLowerCase(),
          portalPassword: this.suPassword().trim(),
          phone: this.suPhone().replace(/\D/g, ''),
          workStatus: this.suWorkStatus(),
          totalExperienceYears: this.suWorkStatus() === 'EXPERIENCED' ? Number(this.suExpYears()) || 0 : 0,
          companyName: this.suCompany().trim(),
          expectedCtc: this.suExpectedCtc().trim(),
          degree: this.suDegree(),
          university: this.suUniversity().trim(),
          passingYear: String(this.suPassingYear()),
          desiredEmploymentType: [this.suJobType()],
        }),
      });
      this.signupSessionId.set(res.sessionId);
      this.signupStatus.set('SETUP_IN_PROGRESS');
      this.signupPrompt.set('Launching Indeed registration & Email OTP...');
      this.pollFlow('signup');
    } catch (err) {
      this.signupError.set(this.sanitizeSetupError(err instanceof Error ? err.message : 'Signup failed'));
    } finally {
      this.signupStarting.set(false);
    }
  }

  async generateIndeedInvite(): Promise<void> {
    const errs: Record<string, string> = {};
    if (this.invFullName().trim().length < 2) errs['fullName'] = 'Enter candidate full name (min 2 chars).';
    if (this.invEmail().trim() && !this.isValidEmail(this.invEmail())) errs['email'] = 'Enter a valid email address.';
    this.invErrors.set(errs);
    if (Object.keys(errs).length) return;

    this.creatingInvite.set(true);
    try {
      const labelParts = [this.invFullName().trim(), this.invBatchNote().trim(), this.invEmail().trim()].filter(Boolean);
      const mods = this.invIncludeNaukri() ? ['indeed', 'naukri'] : ['indeed'];
      const url = await this.store.createInvite(labelParts.join(' · '), mods);
      this.generatedInviteUrl.set(url);
      this.invFullName.set('');
      this.invBatchNote.set('');
    } catch (err) {
      this.store.showToast(err instanceof Error ? err.message : 'Failed to generate Indeed invite');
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
    if (!this.isValidEmail(this.connEmail())) errs['email'] = 'Enter valid existing Indeed email ID.';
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

      const res = await this.store.api<{ ok: boolean; sessionId: string }>('/api/portal-setup/indeed/start', {
        method: 'POST',
        body: JSON.stringify({
          candidateId,
          module: 'indeed',
          mode: 'CONNECT_EXISTING_ACCOUNT',
          portalEmail: this.connEmail().trim().toLowerCase(),
          portalPassword: this.connPassword().trim(),
        }),
      });
      this.connectSessionId.set(res.sessionId);
      this.connectStatus.set('SETUP_IN_PROGRESS');
      this.connectPrompt.set('Signing in to existing Indeed account...');
      this.pollFlow('connect');
    } catch (err) {
      this.connectError.set(this.sanitizeSetupError(err instanceof Error ? err.message : 'Connect failed'));
    } finally {
      this.connectStarting.set(false);
    }
  }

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
          this.store.showToast('Indeed account verified & connected!');
          await this.store.refreshOverview();
          return;
        }
        if (st === 'OTP_REQUIRED' || st === 'WAITING_FOR_OTP') {
          if (kind === 'signup') this.signupStatus.set('OTP_REQUIRED');
          else this.connectStatus.set('OTP_REQUIRED');
          return;
        }
        if (st === 'FAILED' || st === 'SETUP_FAILED') {
          const msg = this.sanitizeSetupError(res.error || 'Indeed verification did not complete. Please retry.');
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
      if (kind === 'signup') this.signupError.set('Enter a valid verification code.');
      else this.connectError.set('Enter a valid verification code.');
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
        this.signupPrompt.set('Verifying code with Indeed...');
      } else {
        this.connectOtp.set('');
        this.connectStatus.set('SETUP_IN_PROGRESS');
        this.connectPrompt.set('Verifying code with Indeed...');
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

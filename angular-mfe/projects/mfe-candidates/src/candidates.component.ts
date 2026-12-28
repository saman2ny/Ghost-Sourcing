/**
 * ============================================================================
 * Micro-Frontend 1: `mfe-candidates` (`candidates.component.ts`)
 * ============================================================================
 * SYNTAX: Angular 19 standalone component (`standalone: true`) with Signals
 * (`signal()`, `computed()`) and modern `@for` / `@if` control flow.
 * BUSINESS LOGIC: Displays the candidate roster; for Super Admin, dynamically
 * groups and filters candidates under their owning Organization (e.g. Dream
 * Placers Academy) plus a separate group for Direct / Individual Candidates.
 * ============================================================================
 */

import { Component, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { AbstractControl, FormBuilder, FormsModule, ReactiveFormsModule, ValidationErrors, Validators } from '@angular/forms';
import { Router } from '@angular/router';
import { Candidate, InstituteStore } from '@mfe/shared-api';

interface OrgCandidateGroup {
  key: string;
  orgName: string;
  orgStatus?: string;
  isDirect: boolean;
  candidates: Candidate[];
}

@Component({
  selector: 'mfe-candidates',
  standalone: true,
  imports: [CommonModule, FormsModule, ReactiveFormsModule],
  template: `
    @if (!store.isFatherAdmin()) {
      <section class="saas-card flow-card">
          <div class="flow-head">
            <div>
              <div class="flow-eyebrow">4-STEP PLACEMENT WORKFLOW</div>
              <strong>Seat Quota: {{ store.createdCandidates() }} / {{ store.maxCandidates() }} used ({{ store.remainingSeats() }} left)</strong>
            </div>
            <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
              <button type="button" class="btn btn-sm btn-accent" (click)="shareVerifiedShortlist()" [disabled]="sharingShortlist() || store.candidateCount() === 0">
                {{ sharingShortlist() ? 'Generating…' : 'Share Verified Shortlist Link ↗' }}
              </button>
              <span class="badge badge-blue">{{ store.remainingSeats() }} seats available</span>
            </div>
          </div>
        <div class="flow-grid">
          <div class="flow-step done">
            <span class="step-num">1</span>
            <div>
              <strong>Institute Active &#10003;</strong>
              <div class="muted">{{ store.maxCandidates() }} candidate seats allocated</div>
            </div>
          </div>
          <button type="button" class="flow-step" [class.done]="store.candidateCount() > 0" (click)="openAddModal()">
            <span class="step-num">2</span>
            <div>
              <strong>Add Candidate {{ store.candidateCount() > 0 ? '&#10003;' : '' }}</strong>
              <div class="muted">{{ store.candidateCount() }} enrolled &middot; Click to enroll</div>
            </div>
          </button>
          <button type="button" class="flow-step" [class.done]="cvReadyCount() > 0" (click)="go('/cv-builder')">
            <span class="step-num">3</span>
            <div>
              <strong>Master CV &amp; Keywords {{ cvReadyCount() > 0 ? '&#10003;' : '' }}</strong>
              <div class="muted">{{ cvReadyCount() }} ready &middot; Open ATS CV Studio</div>
            </div>
          </button>
          <button type="button" class="flow-step" [class.done]="portalReadyCount() > 0" (click)="go('/naukri/onboarding')">
            <span class="step-num">4</span>
            <div>
              <strong>Portals &amp; Apply {{ portalReadyCount() > 0 ? '&#10003;' : '' }}</strong>
              <div class="muted">{{ portalReadyCount() }} connected &middot; Naukri / Indeed / Shine</div>
            </div>
          </button>
        </div>
      </section>
    }

    <section class="saas-card">
      @if (enrolledCreds(); as ec) {
        <div class="creds-banner">
          <div>
            <div class="row-top">
              <strong>Candidate Provisioned: {{ ec.fullName }}</strong>
              <span class="badge badge-blue">{{ ec.role }}</span>
              <span class="badge badge-green">{{ ec.portalLabel }}</span>
            </div>
            <div class="creds-line">
              <span>User UUID: <code>{{ ec.userId }}</code></span>
              <span>Candidate UUID: <code>{{ ec.candidateId }}</code></span>
              @if (ec.instituteId) {
                <span>Institute UUID: <code>{{ ec.instituteId }}</code></span>
              }
            </div>
            <div class="creds-line">
              <span>Email: <code>{{ ec.email }}</code></span>
              <span>Password: <code>{{ ec.password }}</code></span>
            </div>
          </div>
          <div class="row-actions">
            <button type="button" class="btn btn-sm btn-accent" (click)="openCvStudioFor(ec.candidateId)">
              Open ATS CV Studio for {{ ec.fullName }} &rarr;
            </button>
            <button type="button" class="btn btn-sm" (click)="copyEnrolled(ec)">Copy Credentials</button>
            <button type="button" class="btn btn-sm" (click)="enrolledCreds.set(null)">Dismiss</button>
          </div>
        </div>
      }

      <div class="card-head">
        <div>
          <h2>{{ store.isFatherAdmin() ? 'All Candidates by Organization' : 'Candidates' }}</h2>
          <p class="muted">
            {{
              store.isFatherAdmin()
                ? 'Candidates dynamically mapped under each registered organization and direct self-service accounts.'
                : 'Manage candidate profiles, target roles, and live channel activity.'
            }}
          </p>
        </div>
        <div class="head-controls">
          @if (store.isFatherAdmin()) {
            <select [ngModel]="selectedOrg()" (ngModelChange)="selectedOrg.set($event)">
              <option value="ALL">All Organizations ({{ store.students().length }})</option>
              @for (opt of orgOptions(); track opt.key) {
                <option [value]="opt.key">{{ opt.label }} ({{ opt.count }})</option>
              }
            </select>
          }
          <input
            type="search"
            class="search-input"
            placeholder="Search candidate, email, org, skill..."
            [ngModel]="query()"
            (ngModelChange)="query.set($event)"
          />
        </div>
      </div>

      @if (store.isFatherAdmin()) {
        <div class="group-stack">
          @for (grp of grouped(); track grp.key) {
            <div class="org-group">
              <div class="org-group-head">
                <div class="row-top">
                  <strong>{{ grp.orgName }}</strong>
                  @if (grp.isDirect) {
                    <span class="badge badge-blue">SELF-SERVICE</span>
                  } @else if (grp.orgStatus) {
                    <span class="badge" [class.badge-green]="grp.orgStatus === 'ACTIVE'" [class.badge-amber]="grp.orgStatus !== 'ACTIVE'">
                      {{ grp.orgStatus }}
                    </span>
                  }
                </div>
                <span class="badge badge-slate">{{ grp.candidates.length }} {{ grp.candidates.length === 1 ? 'candidate' : 'candidates' }}</span>
              </div>

              <div class="cand-list">
                @for (s of grp.candidates; track s.id) {
                  <div class="cand-row">
                    <div class="cand-main">
                      <div class="avatar">{{ initials(s.locked_full_name) }}</div>
                      <div class="cand-meta">
                        <div class="row-top">
                          <strong>{{ s.locked_full_name }}</strong>
                          <span class="badge" [class.badge-green]="s.status === 'ACTIVE'" [class.badge-amber]="s.status !== 'ACTIVE'">
                            {{ s.status }}
                          </span>
                          @if (s.total_experience_years != null) {
                            <span class="badge badge-slate">{{ s.total_experience_years }} yrs</span>
                          }
                        </div>
                        <div class="muted">{{ s.email }} &middot; {{ s.current_location || 'India' }}</div>
                      </div>
                    </div>

                    <div class="row-actions">
                      <span class="stat-pill">Naukri: <strong>{{ s.portalRuns.naukri.applied }}</strong></span>
                      <button type="button" class="btn btn-sm" (click)="go('/markets')">
                        Markets: <strong>{{ s.globalSummary?.total || 0 }}</strong>
                      </button>
                      <button type="button" class="btn btn-sm" (click)="go('/logs')">Logs</button>
                    </div>
                  </div>
                }
              </div>
            </div>
          } @empty {
            <div class="muted empty-state">No matching candidates found.</div>
          }
        </div>
      } @else {
        <div class="cand-list">
          @for (s of filtered(); track s.id) {
            <div class="cand-row">
              <div class="cand-main">
                <div class="avatar">{{ initials(s.locked_full_name) }}</div>
                <div class="cand-meta">
                  <div class="row-top">
                    <strong>{{ s.locked_full_name }}</strong>
                    <span class="badge" [class.badge-green]="s.status === 'ACTIVE'" [class.badge-amber]="s.status !== 'ACTIVE'">
                      {{ s.status }}
                    </span>
                    @if (s.total_experience_years != null) {
                      <span class="badge badge-slate">{{ s.total_experience_years }} yrs</span>
                    }
                  </div>
                  <div class="muted">{{ s.email }} &middot; {{ s.current_location || 'India' }}</div>
                  <div class="gate-strip">
                    <span class="gate-step done">1. Profile &#10003;</span>
                    <button
                      type="button"
                      class="gate-step"
                      [class.done]="hasMasterCv(s)"
                      (click)="go('/cv-builder')"
                    >
                      2. Master CV {{ hasMasterCv(s) ? '&#10003;' : '(Prepare &rarr;)' }}
                    </button>
                    <button
                      type="button"
                      class="gate-step"
                      [class.done]="isPortalReady(s)"
                      (click)="go('/naukri/onboarding')"
                    >
                      3. Portal {{ isPortalReady(s) ? '&#10003;' : '(Connect &rarr;)' }}
                    </button>
                  </div>
                </div>
              </div>

              <div class="row-actions">
                @if (!hasMasterCv(s)) {
                  <button type="button" class="btn btn-sm btn-accent" (click)="go('/cv-builder')">
                    Prepare CV &rarr;
                  </button>
                } @else {
                  <button type="button" class="btn btn-sm" (click)="go('/naukri')">
                    Naukri: <strong>{{ s.portalRuns.naukri.applied }}</strong>
                  </button>
                }
                <button type="button" class="btn btn-sm" (click)="go('/markets')">
                  Markets: <strong>{{ s.globalSummary?.total || 0 }}</strong>
                </button>
                <button type="button" class="btn btn-sm" (click)="go('/logs')">Logs</button>
              </div>
            </div>
          } @empty {
            <div class="muted empty-state">
              No candidates enrolled yet. Click <strong>+ Add Candidate</strong> above to enroll your first candidate (uses 1 seat of {{ store.maxCandidates() }}).
            </div>
          }
        </div>
      }
    </section>

    @if (addModalOpen()) {
      <div class="modal-backdrop">
        <form class="modal-box" [formGroup]="candidateForm" (ngSubmit)="submitCandidate()">
          <div class="modal-head">
            <div>
              <h3>Enroll New Candidate (Step 2 of 4)</h3>
              <div class="muted" style="font-size:12px">Consumes 1 seat ({{ store.remainingSeats() }} remaining) &middot; Prepare CV &amp; connect portals next</div>
            </div>
            <button type="button" class="btn btn-sm" (click)="closeAddModal()">Close</button>
          </div>
          <div class="modal-body">
            <div class="form-3">
              <label class="m-field">
                <span>Full Name *</span>
                <input type="text" formControlName="lockedFullName" placeholder="e.g. Aarav Sharma" />
                @if (ctrlError('lockedFullName', 'required')) {
                  <small class="err-txt">Full Name is required.</small>
                } @else if (ctrlError('lockedFullName', 'minlength') || ctrlError('lockedFullName', 'pattern')) {
                  <small class="err-txt">At least 2 letters; letters and spaces only.</small>
                }
              </label>
              <label class="m-field">
                <span>Email Address *</span>
                <input
                  type="email"
                  formControlName="email"
                  (blur)="checkEmailGlobal()"
                  (input)="clearDbEmailError()"
                  placeholder="aarav@domain.com"
                />
                @if (checkingEmail()) {
                  <small class="muted" style="font-size:11px">Verifying uniqueness...</small>
                } @else if (ctrlError('email', 'required')) {
                  <small class="err-txt">Email is required.</small>
                } @else if (ctrlError('email', 'email')) {
                  <small class="err-txt">Enter a valid email.</small>
                } @else if (ctrlError('email', 'duplicateEmail') || ctrlError('email', 'dbDuplicateEmail')) {
                  <small class="err-txt">Already registered in JobScout.</small>
                }
              </label>
              <div class="m-field">
                <div class="lbl-row">
                  <span>Portal Password *</span>
                  <button type="button" class="ai-btn" (click)="generateStrongPassword()">Generate</button>
                </div>
                <div class="phone-group">
                  <input
                    [type]="showPw() ? 'text' : 'password'"
                    formControlName="password"
                    placeholder="8+ chars (Aa1!)"
                  />
                  <button type="button" class="btn btn-sm" (click)="showPw.set(!showPw())">
                    {{ showPw() ? 'Hide' : 'Show' }}
                  </button>
                </div>
                @if (ctrlError('password', 'required')) {
                  <small class="err-txt">Password is required.</small>
                } @else if (ctrlError('password', 'minlength') || ctrlError('password', 'pattern')) {
                  <small class="err-txt">8+ chars: Upper, lower, number, symbol.</small>
                }
              </div>
            </div>

            <div class="form-3">
              <div class="m-field">
                <span>Phone / WhatsApp</span>
                <div class="phone-group">
                  <select formControlName="phoneCode" class="code-sel" aria-label="Country calling code">
                    @for (c of geoCountries(); track c.isoCode) {
                      <option [value]="c.dialCode" [title]="c.name">{{ c.flag }} {{ c.dialCode }}</option>
                    }
                  </select>
                  <input type="tel" formControlName="phone" placeholder="98765 43210" />
                </div>
                @if (ctrlError('phone', 'pattern')) {
                  <small class="err-txt">Enter 6–14 digits.</small>
                }
              </div>
              <label class="m-field">
                <span>Work Status *</span>
                <select formControlName="workStatus" (change)="onWorkStatusChange($any($event.target).value)">
                  <option value="FRESHER">Fresher (0 yrs)</option>
                  <option value="EXPERIENCED">Experienced</option>
                </select>
              </label>
              <label class="m-field">
                <span>Experience *</span>
                <select formControlName="totalExperienceYears" (change)="onExpChange(+$any($event.target).value)">
                  @for (opt of expDropdownOptions; track opt.value) {
                    <option [ngValue]="opt.value">{{ opt.label }}</option>
                  }
                </select>
              </label>
            </div>

            <div class="form-3">
              <label class="m-field">
                <span>Country *</span>
                <select formControlName="country" (change)="onCountryChange($any($event.target).value)">
                  @for (cty of geoCountries(); track cty.isoCode) {
                    <option [value]="cty.isoCode">{{ cty.flag }} {{ cty.name }}</option>
                  }
                </select>
              </label>
              <label class="m-field">
                <span>State / Province *</span>
                <select formControlName="state" (change)="onStateChange($any($event.target).value)">
                  @for (st of geoStates(); track st.isoCode) {
                    <option [value]="st.isoCode">{{ st.name }}</option>
                  }
                </select>
              </label>
              <label class="m-field">
                <span>City * ({{ geoCities().length }})</span>
                <select formControlName="city">
                  @for (ci of geoCities(); track ci) {
                    <option [value]="ci">{{ ci }}</option>
                  }
                </select>
              </label>
            </div>

            <div class="m-field">
              <div class="lbl-row">
                <span>Target Job Role(s) * (comma-separated)</span>
                <button type="button" class="ai-btn" (click)="aiSuggestRoles()">AI Suggest Roles</button>
              </div>
              <input
                type="text"
                formControlName="targetRolesText"
                (input)="onRoleInput($any($event.target).value)"
                placeholder="Type a role or domain (e.g. React, Forward Deployed, AI, Java)..."
              />
              @if (roleSuggestions().length) {
                <div class="sug-row">
                  @for (sug of roleSuggestions(); track sug) {
                    <button type="button" class="sug-chip" (click)="appendToken('targetRolesText', sug)">+ {{ sug }}</button>
                  }
                </div>
              }
              @if (ctrlError('targetRolesText', 'required') || ctrlError('targetRolesText', 'minRoles')) {
                <small class="err-txt">Enter at least 1 target role (min 2 characters).</small>
              }
            </div>

            <div class="m-field">
              <div class="lbl-row">
                <span>Verified Skills / Keywords * (at least 2, comma-separated)</span>
                <button type="button" class="ai-btn" (click)="aiSuggestSkills()">AI Suggest Skills</button>
              </div>
              <input
                type="text"
                formControlName="keywordsText"
                (input)="onSkillInput($any($event.target).value)"
                placeholder="Type a skill (e.g. TypeScript, Python, AWS, Kubernetes)..."
              />
              @if (skillSuggestions().length) {
                <div class="sug-row">
                  @for (sug of skillSuggestions(); track sug) {
                    <button type="button" class="sug-chip" (click)="appendToken('keywordsText', sug)">+ {{ sug }}</button>
                  }
                </div>
              }
              @if (ctrlError('keywordsText', 'required') || ctrlError('keywordsText', 'minKeywords')) {
                <small class="err-txt">Enter at least 2 distinct skills/keywords separated by commas.</small>
              }
            </div>

            @if (submitError()) {
              <div class="err-banner">{{ submitError() }}</div>
            }

            <button
              type="submit"
              class="btn btn-accent"
              style="width:100%;justify-content:center"
              [disabled]="candidateForm.invalid || submitting()"
            >
              {{ submitting() ? 'Enrolling Candidate...' : 'Enroll Candidate & Continue to Master CV' }}
            </button>
          </div>
        </form>
      </div>
    }
  `,
  styles: [`
    .card-head { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 12px; padding-bottom: 14px; border-bottom: 1px solid #e2e8f0; margin-bottom: 14px; }
    .card-head h2 { margin: 0; font-size: 16px; color: #0f172a; }
    .head-controls { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
    .head-controls select { width: 230px; }
    .search-input { width: 240px; }
    .group-stack { display: flex; flex-direction: column; gap: 16px; }
    .org-group { border: 1px solid #e2e8f0; border-radius: 12px; background: #f8fafc; padding: 12px; display: flex; flex-direction: column; gap: 10px; }
    .org-group-head { display: flex; justify-content: space-between; align-items: center; gap: 10px; padding: 2px 4px; }
    .cand-list { display: flex; flex-direction: column; gap: 8px; }
    .cand-row { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 12px; padding: 13px 15px; border: 1px solid #e2e8f0; border-radius: 10px; background: #fff; }
    .cand-main { display: flex; align-items: center; gap: 12px; min-width: 240px; }
    .avatar { width: 38px; height: 38px; border-radius: 10px; background: #fff7ed; color: #ea580c; font-weight: 700; font-size: 13px; display: grid; place-items: center; flex-shrink: 0; }
    .row-top { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
    .row-actions { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
    .stat-pill { font-size: 12px; color: #334155; background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; padding: 5px 10px; }
    .gate-strip { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; margin-top: 6px; }
    .gate-step { font-size: 11px; font-weight: 700; padding: 2px 9px; border-radius: 999px; border: 1px solid #fcd34d; background: #fffbeb; color: #92400e; cursor: pointer; font-family: inherit; }
    .gate-step.done { border-color: #86efac; background: #f0fdf4; color: #166534; }
    .flow-card { margin-bottom: 16px; display: flex; flex-direction: column; gap: 12px; }
    .flow-head { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 10px; }
    .flow-eyebrow { font-size: 10.5px; font-weight: 800; letter-spacing: 0.06em; color: #0071e3; margin-bottom: 2px; }
    .flow-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(210px, 1fr)); gap: 10px; }
    .flow-step { display: flex; align-items: flex-start; gap: 10px; text-align: left; padding: 11px 13px; border-radius: 12px; border: 1px solid #e2e8f0; background: #f8fafc; cursor: pointer; font-family: inherit; transition: border-color 150ms ease; }
    .flow-step:hover { border-color: #0071e3; }
    .flow-step.done { border-color: #86efac; background: #f0fdf4; }
    .step-num { width: 24px; height: 24px; border-radius: 999px; background: #0f172a; color: #fff; font-size: 11.5px; font-weight: 800; display: grid; place-items: center; flex-shrink: 0; }
    .flow-step.done .step-num { background: #059669; }
    .modal-backdrop { position: fixed; inset: 0; background: rgba(15,23,42,0.42); backdrop-filter: blur(8px); display: flex; align-items: center; justify-content: center; padding: 20px; z-index: 1600; }
    .modal-box { background: linear-gradient(145deg, rgba(255,255,255,0.97), rgba(255,255,255,0.88)); backdrop-filter: blur(28px); border: 1px solid rgba(255,255,255,0.92); outline: 1px solid rgba(15,23,42,0.08); border-radius: 20px; width: min(820px, 96vw); overflow: hidden; box-shadow: 0 24px 60px rgba(15,23,42,0.22); }
    .modal-head { display: flex; justify-content: space-between; align-items: center; gap: 10px; padding: 14px 20px; border-bottom: 1px solid rgba(15,23,42,0.08); }
    .modal-head h3 { margin: 0; font-size: 15.5px; font-weight: 800; color: #0b0f19; }
    .modal-body { padding: 16px 20px; display: flex; flex-direction: column; gap: 11px; }
    .form-2 { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; }
    .form-3 { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 12px; }
    @media (max-width: 720px) { .form-3 { grid-template-columns: 1fr; } }
    .phone-group { display: flex; align-items: stretch; gap: 6px; }
    .code-sel { width: 92px !important; flex-shrink: 0; font-size: 13px !important; padding: 0 22px 0 8px !important; }
    .phone-group input { flex: 1; min-width: 0; }
    .m-field { display: flex; flex-direction: column; gap: 4px; font-size: 12.5px; font-weight: 700; color: #0b0f19; }
    .lbl-row { display: flex; justify-content: space-between; align-items: center; gap: 8px; }
    .ai-btn { border: 1px solid rgba(0, 113, 227, 0.28); background: rgba(0, 113, 227, 0.08); color: #005bb5; border-radius: 999px; padding: 3px 10px; font-size: 11px; font-weight: 700; cursor: pointer; font-family: inherit; transition: all 140ms ease; }
    .ai-btn:hover { background: #0071e3; color: #fff; border-color: #0071e3; }
    .sug-row { display: flex; flex-wrap: wrap; gap: 5px; margin-top: 3px; }
    .sug-chip { border: 1px solid #cbd5e1; background: #f8fafc; color: #334155; border-radius: 999px; padding: 2px 9px; font-size: 11px; font-weight: 600; cursor: pointer; font-family: inherit; transition: all 120ms ease; }
    .sug-chip:hover { border-color: #0071e3; background: rgba(0, 113, 227, 0.08); color: #005bb5; }
    .err-txt { color: #dc2626; font-size: 11.5px; font-weight: 600; }
    .err-banner { background: #fef2f2; color: #b91c1c; border: 1px solid #fecaca; border-radius: 10px; padding: 9px 12px; font-size: 12.5px; font-weight: 600; }
    .creds-banner { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 12px; padding: 13px 15px; border-radius: 12px; background: rgba(236, 253, 245, 0.92); border: 1px solid #6ee7b7; margin-bottom: 14px; font-size: 12.5px; color: #065f46; }
    .creds-line { display: flex; flex-wrap: wrap; gap: 12px; margin-top: 5px; }
    .creds-line code { background: rgba(255,255,255,0.9); padding: 2px 6px; border-radius: 6px; font-weight: 700; color: #0b0f19; font-size: 11.5px; }
    .empty-state { padding: 24px; text-align: center; }
  `],
})
export class CandidatesMfeComponent {
  readonly store = inject(InstituteStore);
  private readonly router = inject(Router);
  private readonly fb = inject(FormBuilder);
  readonly query = signal('');
  readonly selectedOrg = signal('ALL');
  readonly addModalOpen = signal(false);
  readonly submitting = signal(false);
  readonly submitError = signal<string | null>(null);
  readonly roleInputVal = signal('');
  readonly skillInputVal = signal('');
  readonly showPw = signal(false);
  readonly checkingEmail = signal(false);
  readonly expDropdownOptions: Array<{ value: number; label: string }> = [
    { value: 0, label: 'Fresher (0 yrs)' },
    { value: 1, label: '1 year' },
    { value: 2, label: '2 years' },
    { value: 3, label: '3 years' },
    { value: 4, label: '4 years' },
    { value: 5, label: '5 years' },
    { value: 6, label: '6 years' },
    { value: 7, label: '7 years' },
    { value: 8, label: '8 years' },
    { value: 10, label: '10 years' },
    { value: 12, label: '12+ years' },
    { value: 15, label: '15+ years' },
  ];

  onWorkStatusChange(st: string): void {
    if (st === 'FRESHER') this.candidateForm.patchValue({ totalExperienceYears: 0 });
    else if ((this.candidateForm.controls.totalExperienceYears.value || 0) === 0) {
      this.candidateForm.patchValue({ totalExperienceYears: 1 });
    }
  }

  onExpChange(yrs: number): void {
    this.candidateForm.patchValue({ workStatus: yrs === 0 ? 'FRESHER' : 'EXPERIENCED' });
  }
  readonly enrolledCreds = signal<{
    fullName: string;
    email: string;
    password: string;
    userId: string;
    candidateId: string;
    instituteId: string | null;
    role: string;
    portalLabel: string;
  } | null>(null);

  // Full global Country -> State -> City directory loaded lazily from /api/geo (250 countries, 150K+ cities)
  readonly geoCountries = signal<Array<{ isoCode: string; name: string; flag: string; dialCode: string }>>([
    { isoCode: 'IN', name: 'India', flag: '🇮🇳', dialCode: '+91' },
  ]);
  readonly geoStates = signal<Array<{ isoCode: string; name: string }>>([
    { isoCode: 'TN', name: 'Tamil Nadu' },
  ]);
  readonly geoCities = signal<string[]>(['Chennai']);
  private geoLoaded = false;

  async loadGeoCountries(): Promise<void> {
    if (this.geoLoaded) return;
    try {
      const res = await this.store.api<{ countries: Array<{ isoCode: string; name: string; flag: string; dialCode: string }> }>('/api/geo/countries');
      if (res?.countries?.length) {
        this.geoCountries.set(res.countries);
        this.geoLoaded = true;
      }
    } catch {
      // Keep fallback
    }
  }

  async onCountryChange(countryCode: string, preferredState?: string, preferredCity?: string): Promise<void> {
    const cty = this.geoCountries().find((c) => c.isoCode === countryCode);
    this.candidateForm.patchValue({ country: countryCode, phoneCode: cty?.dialCode || '+91' });
    try {
      const res = await this.store.api<{ states: Array<{ isoCode: string; name: string }> }>(
        `/api/geo/states?country=${encodeURIComponent(countryCode)}`
      );
      const states = res?.states?.length ? res.states : [{ isoCode: '', name: cty?.name || 'All Regions' }];
      this.geoStates.set(states);
      const chosenState = (preferredState && states.find((s) => s.isoCode === preferredState)?.isoCode) ?? states[0].isoCode;
      this.candidateForm.patchValue({ state: chosenState });
      await this.onStateChange(chosenState, preferredCity);
    } catch {
      this.geoStates.set([{ isoCode: '', name: 'All Regions' }]);
      this.geoCities.set(['Remote']);
    }
  }

  async onStateChange(stateCode: string, preferredCity?: string): Promise<void> {
    const countryCode = this.candidateForm.controls.country.value || 'IN';
    this.candidateForm.patchValue({ state: stateCode });
    try {
      const res = await this.store.api<{ cities: string[] }>(
        `/api/geo/cities?country=${encodeURIComponent(countryCode)}&state=${encodeURIComponent(stateCode)}`
      );
      const cities = res?.cities?.length ? res.cities : ['Remote'];
      this.geoCities.set(cities);
      const chosenCity = (preferredCity && cities.includes(preferredCity)) ? preferredCity : cities[0];
      this.candidateForm.patchValue({ city: chosenCity });
    } catch {
      this.geoCities.set(['Remote']);
      this.candidateForm.patchValue({ city: 'Remote' });
    }
  }

  // 2026 Domain Knowledge Graph for instant typeahead + AI Role/Skill cross-suggestions
  private readonly domainCatalog: Array<{ keys: string[]; roles: string[]; skills: string[] }> = [
    {
      keys: ['react', 'frontend', 'angular', 'next', 'vue', 'ui', 'typescript', 'javascript', 'css', 'web'],
      roles: ['Full Stack React Developer', 'Frontend Engineer', 'Senior React & TypeScript Engineer', 'UI Engineer'],
      skills: ['React', 'TypeScript', 'Next.js', 'Tailwind CSS', 'Redux', 'JavaScript', 'HTML5', 'REST APIs'],
    },
    {
      keys: ['ai', 'genai', 'llm', 'ml', 'machine', 'forward', 'deployed', 'agent', 'rag', 'nlp', 'prompt'],
      roles: ['Forward Deployed Engineer', 'AI / GenAI Engineer', 'LLM Application Engineer', 'Machine Learning Engineer'],
      skills: ['Python', 'LangChain', 'RAG', 'OpenAI API', 'Vector Databases', 'PyTorch', 'FastAPI', 'Prompt Engineering'],
    },
    {
      keys: ['node', 'backend', 'express', 'nest', 'fullstack', 'full stack', 'postgres', 'sql', 'api', 'mongo'],
      roles: ['Full Stack Engineer', 'Backend Node.js Engineer', 'API & Microservices Developer'],
      skills: ['Node.js', 'Express.js', 'PostgreSQL', 'MongoDB', 'Redis', 'Docker', 'GraphQL', 'System Design'],
    },
    {
      keys: ['java', 'spring', 'boot', 'microservices', 'kotlin', 'j2ee'],
      roles: ['Java Backend Developer', 'Spring Boot Microservices Engineer', 'Senior Java Full Stack Developer'],
      skills: ['Java', 'Spring Boot', 'Hibernate', 'Microservices', 'Kafka', 'PostgreSQL', 'Docker', 'AWS'],
    },
    {
      keys: ['python', 'django', 'fastapi', 'flask', 'data', 'analyst', 'scientist', 'etl', 'powerbi', 'tableau'],
      roles: ['Python Backend Developer', 'Data Engineer', 'Data Analyst', 'Applied Data Scientist'],
      skills: ['Python', 'FastAPI', 'Django', 'SQL', 'Pandas', 'Apache Spark', 'Power BI', 'PostgreSQL'],
    },
    {
      keys: ['devops', 'cloud', 'aws', 'azure', 'gcp', 'kubernetes', 'k8s', 'docker', 'terraform', 'sre', 'ci/cd', 'jenkins', 'ansible', 'argocd', 'helm', 'gitlab', 'grafana', 'linux'],
      roles: ['DevOps Engineer', 'Cloud Infrastructure Engineer', 'Site Reliability Engineer (SRE)', 'Platform Engineer', 'Release & CI/CD Engineer'],
      skills: ['Jenkins', 'AWS', 'Docker', 'Kubernetes', 'Terraform', 'CI/CD', 'Ansible', 'GitHub Actions', 'GitLab CI', 'ArgoCD', 'Helm', 'Linux', 'Prometheus', 'Grafana', 'Azure DevOps', 'GCP', 'Bash', 'SonarQube', 'Nginx', 'Datadog'],
    },
    {
      keys: ['cyber', 'security', 'soc', 'pentest', 'iam', 'siem', 'infosec'],
      roles: ['Cybersecurity Analyst', 'Cloud Security Engineer', 'SOC Analyst', 'Application Security Engineer'],
      skills: ['SIEM', 'OWASP', 'Network Security', 'IAM', 'Penetration Testing', 'SOC Operations', 'Cloud Security'],
    },
    {
      keys: ['qa', 'test', 'selenium', 'playwright', 'cypress', 'sdet', 'automation'],
      roles: ['QA Automation Engineer', 'SDET', 'Playwright / Selenium Test Engineer'],
      skills: ['Playwright', 'Selenium', 'Cypress', 'API Testing', 'Postman', 'TypeScript', 'CI/CD', 'JIRA'],
    },
    {
      keys: ['mobile', 'flutter', 'android', 'ios', 'swift', 'react native'],
      roles: ['Flutter Developer', 'React Native Engineer', 'iOS / Android Mobile Engineer'],
      skills: ['Flutter', 'Dart', 'React Native', 'Swift', 'Kotlin', 'Firebase', 'REST APIs'],
    },
  ];

  private lastToken(raw: string): string {
    const parts = raw.split(',');
    return (parts[parts.length - 1] || '').trim().toLowerCase();
  }

  private existingTokens(raw: string): Set<string> {
    return new Set(raw.split(',').map((t) => t.trim().toLowerCase()).filter(Boolean));
  }

  readonly roleSuggestions = computed(() => {
    const raw = this.roleInputVal();
    const skillContext = this.skillInputVal().toLowerCase();
    const q = this.lastToken(raw);
    const existing = this.existingTokens(raw);
    const scored: string[] = [];

    for (const d of this.domainCatalog) {
      const domainHit =
        (q && (d.keys.some((k) => k.includes(q) || q.includes(k)) || d.roles.some((r) => r.toLowerCase().includes(q)))) ||
        (skillContext && d.keys.some((k) => skillContext.includes(k)));
      if (domainHit || (!q && !skillContext)) {
        for (const r of d.roles) {
          if (!existing.has(r.toLowerCase()) && !scored.includes(r)) {
            if (!q || r.toLowerCase().includes(q) || d.keys.some((k) => k.includes(q) || q.includes(k))) {
              scored.push(r);
            }
          }
        }
      }
    }
    return scored.slice(0, 5);
  });

  readonly skillSuggestions = computed(() => {
    const raw = this.skillInputVal();
    const roleContext = this.roleInputVal().toLowerCase();
    const q = this.lastToken(raw);
    const existing = this.existingTokens(raw);
    const scored: string[] = [];

    // 1. Direct skill prefix/substring matches across ALL domains when user is typing
    if (q) {
      for (const d of this.domainCatalog) {
        for (const s of d.skills) {
          if (!existing.has(s.toLowerCase()) && !scored.includes(s) && s.toLowerCase().includes(q)) {
            scored.push(s);
          }
        }
      }
    }

    // 2. Domain-contextual skills matched from Target Job Role(s) or typed domain keyword
    for (const d of this.domainCatalog) {
      const domainHit =
        (q && d.keys.some((k) => k.includes(q) || q.includes(k))) ||
        (roleContext && (d.keys.some((k) => roleContext.includes(k)) || d.roles.some((r) => roleContext.includes(r.toLowerCase().split(' ')[0]))));
      if (domainHit || (!q && !roleContext)) {
        for (const s of d.skills) {
          if (!existing.has(s.toLowerCase()) && !scored.includes(s)) {
            scored.push(s);
          }
        }
      }
    }

    // 3. If user typed a custom skill (>=2 chars) not in dictionary, offer instant "+ Add" chip
    const rawLast = (raw.split(',').pop() || '').trim();
    if (rawLast.length >= 2 && !existing.has(rawLast.toLowerCase()) && !scored.some((s) => s.toLowerCase() === rawLast.toLowerCase())) {
      scored.push(rawLast);
    }

    return scored.slice(0, 7);
  });

  onRoleInput(val: string): void {
    this.roleInputVal.set(val);
  }

  onSkillInput(val: string): void {
    this.skillInputVal.set(val);
  }

  appendToken(field: 'targetRolesText' | 'keywordsText', item: string): void {
    const ctrl = this.candidateForm.controls[field];
    const parts = ctrl.value.split(',').map((p) => p.trim()).filter(Boolean);
    const q = this.lastToken(ctrl.value);
    // Replace partial trailing token if user was mid-typing
    if (parts.length && q && item.toLowerCase().includes(q) && !parts.some((p) => p.toLowerCase() === item.toLowerCase())) {
      parts[parts.length - 1] = item;
    } else if (!parts.some((p) => p.toLowerCase() === item.toLowerCase())) {
      parts.push(item);
    }
    const next = parts.join(', ');
    ctrl.setValue(next);
    ctrl.markAsDirty();
    ctrl.markAsTouched();
    if (field === 'targetRolesText') this.roleInputVal.set(next);
    else this.skillInputVal.set(next);
  }

  aiSuggestRoles(): void {
    const picks = this.roleSuggestions().slice(0, 2);
    if (!picks.length) return;
    for (const r of picks) this.appendToken('targetRolesText', r);
  }

  aiSuggestSkills(): void {
    const picks = this.skillSuggestions().slice(0, 5);
    if (!picks.length) return;
    for (const s of picks) this.appendToken('keywordsText', s);
  }

  // Store-backed reactive validators (checks live enrolled candidates + strict field rules)
  private readonly duplicateEmailValidator = (ctrl: AbstractControl): ValidationErrors | null => {
    const val = String(ctrl.value || '').trim().toLowerCase();
    if (!val) return null;
    const exists = this.store.students().some((s) => (s.email || '').toLowerCase() === val);
    return exists ? { duplicateEmail: true } : null;
  };

  private readonly minRolesValidator = (ctrl: AbstractControl): ValidationErrors | null => {
    const roles = String(ctrl.value || '').split(',').map((r) => r.trim()).filter((r) => r.length >= 2);
    return roles.length >= 1 ? null : { minRoles: true };
  };

  private readonly minKeywordsValidator = (ctrl: AbstractControl): ValidationErrors | null => {
    const kws = new Set(String(ctrl.value || '').split(',').map((k) => k.trim().toLowerCase()).filter(Boolean));
    return kws.size >= 2 ? null : { minKeywords: true };
  };

  readonly candidateForm = this.fb.nonNullable.group({
    lockedFullName: ['', [Validators.required, Validators.minLength(2), Validators.pattern(/^[a-zA-Z.\s'-]+$/)]],
    email: ['', [Validators.required, Validators.email, this.duplicateEmailValidator]],
    password: ['', [Validators.required, Validators.minLength(8), Validators.pattern(/(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[^A-Za-z0-9])/)]],
    phoneCode: ['+91', [Validators.required]],
    phone: ['', [Validators.pattern(/^$|^[0-9\-\s()]{6,14}$/)]],
    country: ['IN', [Validators.required]],
    state: ['TN', [Validators.required]],
    city: ['Chennai', [Validators.required]],
    workStatus: ['FRESHER' as 'FRESHER' | 'EXPERIENCED', [Validators.required]],
    totalExperienceYears: [0, [Validators.min(0), Validators.max(45)]],
    targetRolesText: ['', [Validators.required, this.minRolesValidator]],
    keywordsText: ['', [Validators.required, this.minKeywordsValidator]],
  });

  readonly cvReadyCount = computed(() => this.store.students().filter((s) => this.hasMasterCv(s)).length);
  readonly portalReadyCount = computed(() => this.store.students().filter((s) => this.isPortalReady(s)).length);

  openAddModal(): void {
    this.submitError.set(null);
    this.roleInputVal.set('');
    this.skillInputVal.set('');
    this.showPw.set(false);
    this.candidateForm.reset({
      lockedFullName: '',
      email: '',
      password: '',
      phoneCode: '+91',
      phone: '',
      country: 'IN',
      state: 'TN',
      city: 'Chennai',
      workStatus: 'FRESHER',
      totalExperienceYears: 0,
      targetRolesText: '',
      keywordsText: '',
    });
    this.addModalOpen.set(true);
    void this.loadGeoCountries().then(() => this.onCountryChange('IN', 'TN', 'Chennai'));
  }

  closeAddModal(): void {
    this.addModalOpen.set(false);
  }

  ctrlError(name: keyof typeof this.candidateForm.controls, err: string): boolean {
    const c = this.candidateForm.controls[name];
    return Boolean((c.touched || c.dirty) && c.hasError(err));
  }

  clearDbEmailError(): void {
    const c = this.candidateForm.controls.email;
    if (c.hasError('dbDuplicateEmail')) {
      const next = { ...(c.errors || {}) };
      delete next['dbDuplicateEmail'];
      c.setErrors(Object.keys(next).length ? next : null);
    }
  }

  async checkEmailGlobal(): Promise<void> {
    const c = this.candidateForm.controls.email;
    const email = c.value.trim().toLowerCase();
    if (!email || c.hasError('email') || c.hasError('required')) return;
    this.checkingEmail.set(true);
    try {
      const res = await this.store.api<{ exists: boolean }>(
        `/api/institute/students/check-email?email=${encodeURIComponent(email)}`
      );
      if (res?.exists) {
        c.setErrors({ ...(c.errors || {}), dbDuplicateEmail: true });
        c.markAsTouched();
      }
    } catch {
      // Non-fatal; backend POST also enforces global uniqueness
    } finally {
      this.checkingEmail.set(false);
    }
  }

  generateStrongPassword(): void {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%&*';
    const rand = (s: string) => s[Math.floor(Math.random() * s.length)];
    const pw =
      rand('ABCDEFGHJKLMNPQRSTUVWXYZ') +
      rand('abcdefghijkmnopqrstuvwxyz') +
      rand('23456789') +
      rand('!@#$%&*') +
      Array.from({ length: 8 }, () => rand(chars)).join('');
    const c = this.candidateForm.controls.password;
    c.setValue(pw);
    c.markAsDirty();
    c.markAsTouched();
    this.showPw.set(true);
  }

  async submitCandidate(): Promise<void> {
    this.candidateForm.markAllAsTouched();
    if (this.candidateForm.invalid || this.submitting()) return;
    const v = this.candidateForm.getRawValue();
    this.submitting.set(true);
    this.submitError.set(null);
    try {
      const targetRoles = v.targetRolesText.split(',').map((r) => r.trim()).filter((r) => r.length >= 2);
      const approvedKeywords = v.keywordsText.split(',').map((k) => k.trim()).filter(Boolean);
      const countryName = this.geoCountries().find((c) => c.isoCode === v.country)?.name || v.country;
      const stateName = this.geoStates().find((s) => s.isoCode === v.state)?.name || v.state;
      const formattedLocation = `${v.city}, ${stateName}, ${countryName}`;
      const targetRegions = [v.city, countryName];
      const fullPhone = v.phone.trim() ? `${v.phoneCode} ${v.phone.trim()}` : undefined;

      const resp = await this.store.api<{
        student?: { id: string; institute_id?: string | null };
        user?: { id: string; role: string; institute_id?: string | null };
      }>('/api/institute/students', {
        method: 'POST',
        body: JSON.stringify({
          lockedFullName: v.lockedFullName.trim(),
          email: v.email.trim().toLowerCase(),
          password: v.password.trim(),
          phone: fullPhone,
          currentLocation: formattedLocation,
          workStatus: v.workStatus,
          totalExperienceYears: Number(v.totalExperienceYears) || 0,
          targetRoles,
          approvedKeywords,
          targetRegions,
        }),
      });
      this.addModalOpen.set(false);
      this.enrolledCreds.set({
        fullName: v.lockedFullName.trim(),
        email: v.email.trim().toLowerCase(),
        password: v.password.trim(),
        userId: resp?.user?.id || '(created)',
        candidateId: resp?.student?.id || '(created)',
        instituteId: resp?.student?.institute_id || resp?.user?.institute_id || null,
        role: resp?.user?.role || 'INDIVIDUAL_USER',
        portalLabel: 'Institute Candidate Portal',
      });
      this.store.showToast(`Enrolled ${v.lockedFullName.trim()}! Next: prepare Master CV in ATS CV Studio.`);
      await this.store.refreshOverview();
    } catch (err) {
      this.submitError.set(err instanceof Error ? err.message : 'Failed to enroll candidate.');
    } finally {
      this.submitting.set(false);
    }
  }

  private readonly instMap = computed(() => {
    const map = new Map<string, { name: string; status: string }>();
    for (const inst of this.store.institutes()) {
      map.set(inst.id, { name: inst.name, status: inst.status });
    }
    return map;
  });

  readonly orgOptions = computed(() => {
    const counts = new Map<string, number>();
    let directCount = 0;
    for (const s of this.store.students()) {
      if (s.institute_id) {
        counts.set(s.institute_id, (counts.get(s.institute_id) || 0) + 1);
      } else {
        directCount++;
      }
    }
    const opts = this.store.institutes().map((i) => ({
      key: i.id,
      label: i.name,
      count: counts.get(i.id) || 0,
    }));
    if (directCount > 0) {
      opts.push({ key: '__DIRECT__', label: 'Direct / Individual Candidates', count: directCount });
    }
    return opts;
  });

  readonly filtered = computed(() => {
    const q = this.query().trim().toLowerCase();
    const orgFilter = this.selectedOrg();
    const map = this.instMap();
    return this.store.students().filter((s) => {
      if (this.store.isFatherAdmin() && orgFilter !== 'ALL') {
        if (orgFilter === '__DIRECT__' && s.institute_id) return false;
        if (orgFilter !== '__DIRECT__' && s.institute_id !== orgFilter) return false;
      }
      if (!q) return true;
      const orgName = s.institute_id ? map.get(s.institute_id)?.name || '' : 'direct individual';
      return [s.locked_full_name, s.email, s.current_location || '', orgName, ...(s.approved_keywords || [])]
        .join(' ')
        .toLowerCase()
        .includes(q);
    });
  });

  // Dynamically groups candidates by owning institute, keeping Direct Candidates in their own section.
  readonly grouped = computed<OrgCandidateGroup[]>(() => {
    const map = this.instMap();
    const buckets = new Map<string, OrgCandidateGroup>();

    for (const s of this.filtered()) {
      const key = s.institute_id || '__DIRECT__';
      let grp = buckets.get(key);
      if (!grp) {
        const inst = s.institute_id ? map.get(s.institute_id) : undefined;
        grp = {
          key,
          orgName: inst ? inst.name : 'Direct / Individual Candidates',
          orgStatus: inst?.status,
          isDirect: !s.institute_id,
          candidates: [],
        };
        buckets.set(key, grp);
      }
      grp.candidates.push(s);
    }

    return Array.from(buckets.values()).sort((a, b) => {
      if (a.isDirect !== b.isDirect) return a.isDirect ? 1 : -1;
      return a.orgName.localeCompare(b.orgName);
    });
  });

  readonly sharingShortlist = signal(false);

  async shareVerifiedShortlist(): Promise<void> {
    const ids = this.store.students().map((s) => s.id);
    if (!ids.length) return;
    this.sharingShortlist.set(true);
    try {
      const orgName = this.store.institute()?.name || 'Partner Institute';
      const res = await this.store.api<{ sharePath: string }>('/api/employer/shortlists', {
        method: 'POST',
        body: JSON.stringify({
          title: `${orgName} — Verified Job-Ready Shortlist`,
          roleFocus: this.store.students()[0]?.target_roles?.[0] || 'Engineering & Tech',
          candidateIds: ids,
        }),
      });
      const fullUrl = `${window.location.origin}${res.sharePath}`;
      await navigator.clipboard?.writeText(fullUrl).catch(() => {});
      this.store.showToast(`Verified Shortlist link copied: ${fullUrl}`);
    } catch (err) {
      this.store.showToast(err instanceof Error ? err.message : 'Failed to create shortlist link');
    } finally {
      this.sharingShortlist.set(false);
    }
  }

  openCvStudioFor(candidateId: string): void {
    this.router.navigate(['/cv-builder'], { queryParams: { candidateId } });
  }

  copyEnrolled(ec: { email: string; password: string; userId: string; candidateId: string; role: string; portalLabel: string }): void {
    navigator.clipboard?.writeText(
      `Portal: ${ec.portalLabel} (${ec.role})\nUser UUID: ${ec.userId}\nCandidate UUID: ${ec.candidateId}\nEmail: ${ec.email}\nPassword: ${ec.password}\nLogin: ${window.location.origin}/candidate`
    );
    this.store.showToast('Candidate login & UUIDs copied.');
  }

  hasMasterCv(s: Candidate): boolean {
    const hasCv = s.master_cv_score != null || s.existing_cv_score != null || Boolean(s.base_cv_html);
    const hasKw = (s.approved_keywords?.length || 0) > 0;
    return hasCv && hasKw;
  }

  isPortalReady(s: Candidate): boolean {
    return s.naukri_status === 'ACTIVE';
  }

  initials(name: string): string {
    return (name || 'U')
      .split(/\s+/)
      .slice(0, 2)
      .map((p) => p[0]?.toUpperCase() || '')
      .join('');
  }

  go(path: string): void {
    this.router.navigateByUrl(path);
  }
}

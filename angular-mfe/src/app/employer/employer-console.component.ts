/**
 * ============================================================================
 * Self-Serve Employer Console (`employer-console.component.ts`)
 * ============================================================================
 * Built for zero-setup, 60-second hiring without enterprise ATS complexity:
 *   1. Verified Talent Pool (`/employer`) — reverse-recruit ATS-ready candidates
 *   2. Direct Jobs & Drives (`/employer/jobs`) — 2-minute self-serve job posts
 *   3. Interview Pipeline (`/employer/interviews`) — track requests & hires
 * ============================================================================
 */

import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute } from '@angular/router';
import { InstituteStore } from '@mfe/shared-api';

interface EmployerProfile {
  id: string;
  company_name: string;
  work_email: string;
  company_domain: string;
  contact_name: string;
  city: string;
  industry: string;
  company_size: string;
  verification_status: 'VERIFIED' | 'PENDING_VERIFICATION' | 'SUSPENDED';
  domain_trust_tier: 'CORPORATE' | 'PERSONAL_REVIEW';
  plan_tier: string;
}

interface EmployerStats {
  openJobs: number;
  totalJobs: number;
  interviewsRequested: number;
  interviewsAccepted: number;
  hiredCount: number;
  verifiedTalentCount: number;
}

interface TalentCandidate {
  id: string;
  fullName: string;
  location: string;
  workStatus: string;
  experienceYears: number;
  noticePeriod: string;
  targetRoles: string[];
  skills: string[];
  atsScore: number;
  l1Status?: string;
  l1Domain?: string | null;
  l1Score?: number | null;
  sourceLabel: string;
  tenantType: string;
  interviewStatus: string | null;
}

interface EmployerJob {
  id: string;
  title: string;
  skills: string[];
  experience_band: string;
  location: string;
  work_mode: string;
  ctc_range: string | null;
  openings: number;
  description: string | null;
  status: 'OPEN' | 'PAUSED' | 'CLOSED';
  created_at: string;
}

interface InterviewRow {
  id: string;
  candidate_id: string;
  candidateName: string;
  candidateLocation: string;
  candidateEmail: string | null;
  role_title: string;
  ctc_offered: string | null;
  interview_mode: string;
  proposed_slot: string | null;
  message: string | null;
  status: 'REQUESTED' | 'ACCEPTED' | 'SCHEDULED' | 'HIRED' | 'DECLINED';
  created_at: string;
}

@Component({
  selector: 'as-employer-console',
  standalone: true,
  imports: [CommonModule, FormsModule],
  template: `
    <div class="emp-wrap">
      <!-- Employer Header Banner -->
      <section class="saas-card emp-hero">
        <div class="hero-left">
          <div class="title-row">
            <h2>{{ employer()?.company_name || 'Employer Console' }}</h2>
            @if (employer()?.verification_status === 'VERIFIED') {
              <span class="badge badge-green">Verified Employer</span>
            } @else if (employer()?.verification_status === 'PENDING_VERIFICATION') {
              <span class="badge badge-amber">Pending Verification</span>
            }
            <span class="badge badge-blue">Zero-Setup Self-Serve</span>
          </div>
          <p class="muted" style="margin:4px 0 0;font-size:13px">
            {{ employer()?.contact_name }} &middot; {{ employer()?.work_email }} &middot; {{ employer()?.city }} &middot; {{ employer()?.industry }}
          </p>
        </div>
        <div class="kpi-strip">
          <div class="kpi"><span class="kpi-l">VERIFIED TALENT</span><strong class="kpi-v">{{ stats().verifiedTalentCount }}</strong></div>
          <div class="kpi"><span class="kpi-l">OPEN JOBS</span><strong class="kpi-v blue">{{ stats().openJobs }}</strong></div>
          <div class="kpi"><span class="kpi-l">INTERVIEWS</span><strong class="kpi-v">{{ stats().interviewsRequested }}</strong></div>
          <div class="kpi"><span class="kpi-l">HIRED</span><strong class="kpi-v green">{{ stats().hiredCount }}</strong></div>
        </div>
      </section>

      <!-- TAB 1: VERIFIED TALENT POOL -->
      @if (section() === 'talent') {
        <section class="saas-card stack">
          <div class="sec-head">
            <div>
              <h3>Verified ATS-Ready Talent Pool</h3>
              <p class="muted">Pre-vetted candidates from JobScout partner institutes &amp; direct signups — request interviews in 1 click, zero HRIS setup.</p>
            </div>
            <button type="button" class="btn btn-sm" (click)="loadTalent()" [disabled]="loading()">
              {{ loading() ? 'Refreshing…' : 'Refresh Pool' }}
            </button>
          </div>

          <div class="filter-bar">
            <input type="search" placeholder="Search role, skill (e.g. DevOps, React, Java) or institute..." [ngModel]="q()" (ngModelChange)="q.set($event)" (keyup.enter)="loadTalent()" />
            <input type="text" placeholder="City (e.g. Chennai, Bengaluru)" [ngModel]="city()" (ngModelChange)="city.set($event)" (keyup.enter)="loadTalent()" style="max-width:200px" />
            <select [ngModel]="expBand()" (ngModelChange)="expBand.set($event); loadTalent()" style="max-width:170px">
              <option value="">All Experience</option>
              <option value="0-1">Fresher / 0–1 yr</option>
              <option value="1-3">1–3 yrs</option>
              <option value="3-5">3–5 yrs</option>
              <option value="5+">5+ yrs</option>
            </select>
            <label style="display:inline-flex;align-items:center;gap:6px;font-size:12.5px;font-weight:700;color:#0f172a;cursor:pointer;white-space:nowrap">
              <input type="checkbox" [ngModel]="l1Only()" (ngModelChange)="l1Only.set($event); loadTalent()" />
              L1 Verified Only
            </label>
            <button type="button" class="btn btn-sm btn-accent" (click)="loadTalent()">Filter</button>
          </div>

          <div class="talent-grid">
            @for (c of talent(); track c.id) {
              <div class="t-card">
                <div class="t-head">
                  <div>
                    <strong>{{ c.fullName }}</strong>
                    <div class="muted" style="font-size:12px">{{ c.location }} &middot; {{ c.experienceYears }} yrs &middot; Notice: {{ c.noticePeriod }}</div>
                  </div>
                  <div class="t-badges">
                    @if (c.l1Status === 'PASSED') {
                      <span class="badge badge-green">L1 Verified ({{ c.l1Score }}/100)</span>
                    } @else if (c.l1Status === 'FAILED' || c.l1Status === 'DISQUALIFIED') {
                      <span class="badge badge-rose">L1 {{ c.l1Status }} ({{ c.l1Score ?? 0 }}/100)</span>
                    } @else {
                      <span class="badge badge-slate">L1 Not Screened</span>
                    }
                    <span class="badge" [class.badge-green]="c.atsScore >= 70" [class.badge-amber]="c.atsScore > 0 && c.atsScore < 70" [class.badge-slate]="c.atsScore === 0">
                      ATS {{ c.atsScore }}/100
                    </span>
                    <span class="badge badge-slate">{{ c.sourceLabel }}</span>
                  </div>
                </div>

                @if (c.targetRoles.length) {
                  <div class="t-roles"><strong>Target:</strong> {{ c.targetRoles.join(', ') }}</div>
                }

                <div class="skill-chips">
                  @for (sk of c.skills.slice(0, 8); track sk) {
                    <span class="chip">{{ sk }}</span>
                  }
                </div>

                <div class="t-foot">
                  @if (c.interviewStatus) {
                    <span class="badge badge-blue">Interview: {{ c.interviewStatus }}</span>
                  } @else {
                    <button type="button" class="btn btn-sm btn-accent" (click)="openReqModal(c)">
                      Request Interview &rarr;
                    </button>
                  }
                </div>
              </div>
            } @empty {
              <div class="muted empty">No matching candidates found. Try clearing filters.</div>
            }
          </div>
        </section>
      }

      <!-- TAB 2: DIRECT JOBS / HIRING DRIVES -->
      @if (section() === 'jobs') {
        <section class="saas-card stack">
          <div class="sec-head">
            <div>
              <h3>Post a Direct Job / Hiring Drive (2-Minute Self-Serve)</h3>
              <p class="muted">Publish open roles directly to JobScout institutes &amp; candidates with transparent CTC and skills — no agency fees.</p>
            </div>
          </div>

          <form class="job-form" (ngSubmit)="postJob()">
            <div class="grid-3">
              <label class="field">
                <span>Job Title <em class="req">*</em></span>
                <input type="text" name="jTitle" placeholder="e.g. Junior DevOps Engineer" [ngModel]="jobTitle()" (ngModelChange)="jobTitle.set($event)" required />
              </label>
              <label class="field">
                <span>Required Skills (comma-separated) <em class="req">*</em></span>
                <input type="text" name="jSkills" placeholder="e.g. Docker, Jenkins, AWS, Linux" [ngModel]="jobSkills()" (ngModelChange)="jobSkills.set($event)" required />
              </label>
              <label class="field">
                <span>Experience Band</span>
                <select name="jExp" [ngModel]="jobExpBand()" (ngModelChange)="jobExpBand.set($event)">
                  <option value="0-1">Fresher / 0–1 yr</option>
                  <option value="1-3">1–3 yrs</option>
                  <option value="3-5">3–5 yrs</option>
                  <option value="5-8">5–8 yrs</option>
                  <option value="8+">8+ yrs</option>
                </select>
              </label>
            </div>
            <div class="grid-4">
              <label class="field">
                <span>Location</span>
                <input type="text" name="jLoc" placeholder="e.g. Chennai / Bengaluru" [ngModel]="jobLocation()" (ngModelChange)="jobLocation.set($event)" />
              </label>
              <label class="field">
                <span>Work Mode</span>
                <select name="jMode" [ngModel]="jobWorkMode()" (ngModelChange)="jobWorkMode.set($event)">
                  <option value="Hybrid">Hybrid</option>
                  <option value="On-site">On-site</option>
                  <option value="Remote">Remote</option>
                </select>
              </label>
              <label class="field">
                <span>CTC Range (Transparent)</span>
                <input type="text" name="jCtc" placeholder="e.g. 6 – 10 LPA" [ngModel]="jobCtc()" (ngModelChange)="jobCtc.set($event)" />
              </label>
              <label class="field">
                <span>Openings</span>
                <input type="number" name="jOpen" min="1" max="500" [ngModel]="jobOpenings()" (ngModelChange)="jobOpenings.set(+$event)" />
              </label>
            </div>
            <label class="field">
              <span>Role Summary (Optional)</span>
              <textarea name="jDesc" rows="2" placeholder="Key responsibilities, tech stack, interview rounds..." [ngModel]="jobDesc()" (ngModelChange)="jobDesc.set($event)"></textarea>
            </label>
            <div>
              <button type="submit" class="btn btn-accent" [disabled]="postingJob()">
                {{ postingJob() ? 'Publishing…' : '+ Publish Direct Job' }}
              </button>
            </div>
          </form>

          <div class="list-stack">
            @for (j of jobs(); track j.id) {
              <div class="row-card">
                <div>
                  <div class="title-row">
                    <strong>{{ j.title }}</strong>
                    <span class="badge" [class.badge-green]="j.status === 'OPEN'" [class.badge-amber]="j.status === 'PAUSED'" [class.badge-slate]="j.status === 'CLOSED'">
                      {{ j.status }}
                    </span>
                    <span class="badge badge-slate">{{ j.experience_band }} yrs</span>
                    @if (j.ctc_range) { <span class="badge badge-blue">{{ j.ctc_range }}</span> }
                  </div>
                  <div class="muted" style="font-size:12px;margin-top:3px">
                    {{ j.location }} ({{ j.work_mode }}) &middot; {{ j.openings }} opening(s) &middot; Skills: {{ j.skills.join(', ') }}
                  </div>
                </div>
                <div class="btn-row">
                  @if (j.status !== 'OPEN') {
                    <button type="button" class="btn btn-sm" (click)="updateJobStatus(j.id, 'OPEN')">Re-Open</button>
                  } @else {
                    <button type="button" class="btn btn-sm" (click)="updateJobStatus(j.id, 'PAUSED')">Pause</button>
                  }
                  @if (j.status !== 'CLOSED') {
                    <button type="button" class="btn btn-sm" (click)="updateJobStatus(j.id, 'CLOSED')">Close</button>
                  }
                </div>
              </div>
            } @empty {
              <div class="muted empty">No jobs posted yet. Publish your first role above in under 2 minutes.</div>
            }
          </div>
        </section>
      }

      <!-- TAB 3: INTERVIEW PIPELINE -->
      @if (section() === 'interviews') {
        <section class="saas-card stack">
          <div class="sec-head">
            <div>
              <h3>Interview Pipeline &amp; Hires</h3>
              <p class="muted">Track candidate interview requests from initial outreach to final hire.</p>
            </div>
            <button type="button" class="btn btn-sm" (click)="loadInterviews()">Refresh</button>
          </div>

          <div class="list-stack">
            @for (r of interviews(); track r.id) {
              <div class="row-card">
                <div>
                  <div class="title-row">
                    <strong>{{ r.candidateName }}</strong>
                    <span class="badge" [class.badge-green]="r.status === 'HIRED' || r.status === 'ACCEPTED'" [class.badge-blue]="r.status === 'SCHEDULED'" [class.badge-amber]="r.status === 'REQUESTED'" [class.badge-slate]="r.status === 'DECLINED'">
                      {{ r.status }}
                    </span>
                    <span class="badge badge-slate">{{ r.role_title }}</span>
                  </div>
                  <div class="muted" style="font-size:12px;margin-top:3px">
                    {{ r.candidateLocation }} &middot; {{ r.interview_mode }}
                    @if (r.ctc_offered) { &middot; CTC: {{ r.ctc_offered }} }
                    @if (r.proposed_slot) { &middot; Slot: {{ r.proposed_slot }} }
                    @if (r.candidateEmail) { &middot; Email: <strong>{{ r.candidateEmail }}</strong> }
                  </div>
                  @if (r.message) {
                    <div style="font-size:12px;color:#334155;margin-top:4px">&ldquo;{{ r.message }}&rdquo;</div>
                  }
                </div>
                <div class="btn-row">
                  <select class="status-sel" [ngModel]="r.status" (ngModelChange)="updateInterviewStatus(r.id, $event)">
                    <option value="REQUESTED">Requested</option>
                    <option value="ACCEPTED">Accepted</option>
                    <option value="SCHEDULED">Scheduled</option>
                    <option value="HIRED">Hired</option>
                    <option value="DECLINED">Declined</option>
                  </select>
                </div>
              </div>
            } @empty {
              <div class="muted empty">No interview requests yet. Browse the Verified Talent Pool to invite candidates.</div>
            }
          </div>
        </section>
      }

      <!-- TAB 4: EMPLOYER-ASSIGNED L1 ASSESSMENTS (ISOLATED /assess/:token LINKS) -->
      @if (section() === 'assessments') {
        <section class="saas-card stack">
          <div class="sec-head">
            <div>
              <h3>Employer-Assigned L1 Assessments</h3>
              <p class="muted">Generate isolated, company-branded L1 technical screening links (<code>/assess/...</code>) for any job applicant — zero mingling with JobScout's paid Candidate Portal.</p>
            </div>
            <button type="button" class="btn btn-sm" (click)="loadAssessments()">Refresh</button>
          </div>

          <form class="job-form" (ngSubmit)="createAssessmentInvite()">
            <div class="grid-4">
              <label class="field">
                <span>Role Title <em class="req">*</em></span>
                <input type="text" name="aRole" placeholder="e.g. Junior DevOps Engineer" [ngModel]="assessRole()" (ngModelChange)="assessRole.set($event)" required />
              </label>
              <label class="field">
                <span>Technical Domain <em class="req">*</em></span>
                <select name="aDom" [ngModel]="assessDomain()" (ngModelChange)="assessDomain.set($event)">
                  <option value="devops">DevOps, Cloud &amp; SRE</option>
                  <option value="frontend_react">Frontend (React &amp; TypeScript)</option>
                  <option value="backend_java_node">Backend (Java, Node &amp; SQL)</option>
                  <option value="data_ai_ml">Data, AI &amp; ML Engineering</option>
                  <option value="forward_deployed">Forward Deployed Engineer</option>
                  <option value="qa_automation">QA &amp; Test Automation</option>
                </select>
              </label>
              <label class="field">
                <span>Applicant Name (Optional)</span>
                <input type="text" name="aName" placeholder="Leave blank for open link" [ngModel]="assessName()" (ngModelChange)="assessName.set($event)" />
              </label>
              <label class="field">
                <span>Applicant Email (Optional)</span>
                <input type="email" name="aEmail" placeholder="candidate@email.com" [ngModel]="assessEmail()" (ngModelChange)="assessEmail.set($event)" />
              </label>
            </div>
            <div>
              <button type="submit" class="btn btn-accent" [disabled]="creatingAssess()">
                {{ creatingAssess() ? 'Generating Link…' : '+ Generate Isolated L1 Assessment Link' }}
              </button>
            </div>
          </form>

          <div class="list-stack">
            @for (a of assessments(); track a.id) {
              <div class="row-card">
                <div>
                  <div class="title-row">
                    <strong>{{ a.role_title }}</strong>
                    <span class="badge" [class.badge-green]="a.status === 'PASSED'" [class.badge-rose]="a.status === 'FAILED' || a.status === 'DISQUALIFIED'" [class.badge-amber]="a.status === 'INVITED' || a.status === 'IN_PROGRESS'">
                      {{ a.status }}
                    </span>
                    <span class="badge badge-slate">{{ a.domain_label }}</span>
                    @if (a.total_score != null) {
                      <span class="badge badge-blue">{{ a.total_score }} / 100</span>
                    }
                  </div>
                  <div class="muted" style="font-size:12px;margin-top:3px">
                    Applicant: <strong>{{ a.applicant_name || 'Open Anonymous Link' }}</strong>
                    @if (a.applicant_email) { ({{ a.applicant_email }}) }
                    @if (a.tab_switches > 0) { &middot; Tab switches: <strong style="color:#dc2626">{{ a.tab_switches }}</strong> }
                  </div>
                  @if (a.failure_reasons && a.failure_reasons.length > 0) {
                    <div style="font-size:11.5px;color:#b91c1c;margin-top:4px">{{ a.failure_reasons.slice(0, 2).join(' · ') }}</div>
                  }
                </div>
                <div class="btn-row">
                  <button type="button" class="btn btn-sm" (click)="copyAssessLink(a.share_token)">Copy /assess Link</button>
                </div>
              </div>
            } @empty {
              <div class="muted empty">No L1 assessments assigned yet. Generate a company-branded screening link above.</div>
            }
          </div>
        </section>
      }

      <!-- 1-CLICK REQUEST INTERVIEW MODAL -->
      @if (reqTarget()) {
        <div class="modal-backdrop">
          <div class="modal-box">
            <div class="modal-head">
              <div>
                <h3>Request Interview — {{ reqTarget()!.fullName }}</h3>
                <p class="muted" style="margin:2px 0 0;font-size:12px">{{ reqTarget()!.sourceLabel }} &middot; ATS {{ reqTarget()!.atsScore }}/100</p>
              </div>
              <button type="button" class="btn btn-sm" (click)="reqTarget.set(null)">Close</button>
            </div>
            <form class="modal-body" (ngSubmit)="submitInterviewRequest()">
              <label class="field">
                <span>Role Title <em class="req">*</em></span>
                <input type="text" name="rTitle" [ngModel]="reqRole()" (ngModelChange)="reqRole.set($event)" required />
              </label>
              <div class="grid-2">
                <label class="field">
                  <span>CTC Offered (Transparent)</span>
                  <input type="text" name="rCtc" placeholder="e.g. 8 – 12 LPA" [ngModel]="reqCtc()" (ngModelChange)="reqCtc.set($event)" />
                </label>
                <label class="field">
                  <span>Interview Mode</span>
                  <select name="rMode" [ngModel]="reqMode()" (ngModelChange)="reqMode.set($event)">
                    <option value="Video Call">Video Call (Meet / Zoom)</option>
                    <option value="In-Person">In-Person</option>
                    <option value="Technical Test + Call">Technical Test + Call</option>
                  </select>
                </label>
              </div>
              <label class="field">
                <span>Proposed Date / Slot</span>
                <input type="text" name="rSlot" placeholder="e.g. Tomorrow 3:00 PM IST" [ngModel]="reqSlot()" (ngModelChange)="reqSlot.set($event)" />
              </label>
              <label class="field">
                <span>Note to Candidate / Placement Officer</span>
                <textarea name="rMsg" rows="2" placeholder="Quick note about the team & role..." [ngModel]="reqMsg()" (ngModelChange)="reqMsg.set($event)"></textarea>
              </label>
              <div class="btn-row" style="justify-content:flex-end">
                <button type="button" class="btn btn-sm" (click)="reqTarget.set(null)">Cancel</button>
                <button type="submit" class="btn btn-accent" [disabled]="sendingReq()">
                  {{ sendingReq() ? 'Sending…' : 'Send Interview Request' }}
                </button>
              </div>
            </form>
          </div>
        </div>
      }
    </div>
  `,
  styles: [`
    .emp-wrap { display: flex; flex-direction: column; gap: 14px; }
    .emp-hero { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 14px; }
    .hero-left h2 { margin: 0; font-size: 18px; color: #0f172a; }
    .title-row { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
    .kpi-strip { display: flex; gap: 10px; flex-wrap: wrap; }
    .kpi { background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 10px; padding: 8px 13px; min-width: 96px; }
    .kpi-l { display: block; font-size: 9.5px; font-weight: 700; color: #64748b; letter-spacing: 0.04em; }
    .kpi-v { font-size: 18px; font-weight: 800; color: #0f172a; }
    .kpi-v.blue { color: #0071e3; }
    .kpi-v.green { color: #059669; }
    .stack { display: flex; flex-direction: column; gap: 14px; }
    .sec-head { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 10px; }
    .sec-head h3 { margin: 0; font-size: 15.5px; color: #0f172a; }
    .sec-head p { margin: 3px 0 0; font-size: 12.5px; }
    .filter-bar { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
    .filter-bar input, .filter-bar select { flex: 1; min-width: 150px; padding: 8px 10px; border: 1px solid #cbd5e1; border-radius: 8px; font-size: 13px; }
    .talent-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(320px, 1fr)); gap: 12px; }
    .t-card { border: 1px solid #e2e8f0; border-radius: 12px; padding: 14px; background: #fff; display: flex; flex-direction: column; gap: 9px; }
    .t-head { display: flex; justify-content: space-between; align-items: flex-start; gap: 8px; }
    .t-badges { display: flex; flex-direction: column; align-items: flex-end; gap: 4px; }
    .t-roles { font-size: 12.5px; color: #334155; }
    .skill-chips { display: flex; flex-wrap: wrap; gap: 5px; }
    .chip { font-size: 11px; font-weight: 600; background: #f1f5f9; color: #334155; padding: 3px 8px; border-radius: 999px; }
    .t-foot { margin-top: auto; padding-top: 6px; border-top: 1px solid #f1f5f9; display: flex; justify-content: flex-end; }
    .job-form { display: flex; flex-direction: column; gap: 10px; background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 10px; padding: 14px; }
    .grid-2 { display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: 10px; }
    .grid-3 { display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: 10px; }
    .grid-4 { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 10px; }
    .field { display: flex; flex-direction: column; gap: 4px; font-size: 12px; font-weight: 600; color: #334155; }
    .field input, .field select, .field textarea { padding: 8px 10px; font-size: 13px; border: 1px solid #cbd5e1; border-radius: 8px; background: #fff; font-family: inherit; }
    .req { color: #dc2626; font-style: normal; }
    .list-stack { display: flex; flex-direction: column; gap: 10px; }
    .row-card { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 10px; border: 1px solid #e2e8f0; border-radius: 10px; padding: 12px 14px; background: #fff; }
    .btn-row { display: flex; gap: 8px; align-items: center; }
    .status-sel { padding: 6px 10px; font-size: 12px; font-weight: 600; border: 1px solid #cbd5e1; border-radius: 8px; background: #f8fafc; }
    .empty { padding: 24px; text-align: center; grid-column: 1 / -1; }
    .modal-backdrop { position: fixed; inset: 0; background: rgba(15,23,42,0.45); backdrop-filter: blur(4px); display: flex; align-items: center; justify-content: center; padding: 20px; z-index: 1000; }
    .modal-box { background: #fff; border: 1px solid #e2e8f0; border-radius: 14px; width: min(500px, 100%); overflow: hidden; }
    .modal-head { display: flex; justify-content: space-between; align-items: center; padding: 14px 18px; border-bottom: 1px solid #e2e8f0; }
    .modal-head h3 { margin: 0; font-size: 15px; color: #0f172a; }
    .modal-body { padding: 16px 18px; display: flex; flex-direction: column; gap: 11px; }
  `],
})
export class EmployerConsoleComponent implements OnInit {
  readonly store = inject(InstituteStore);
  private readonly route = inject(ActivatedRoute);

  readonly section = signal<'talent' | 'jobs' | 'interviews' | 'assessments'>('talent');
  readonly loading = signal(false);
  readonly employer = signal<EmployerProfile | null>(null);
  readonly stats = signal<EmployerStats>({
    openJobs: 0,
    totalJobs: 0,
    interviewsRequested: 0,
    interviewsAccepted: 0,
    hiredCount: 0,
    verifiedTalentCount: 0,
  });

  // Talent Pool
  readonly q = signal('');
  readonly city = signal('');
  readonly expBand = signal('');
  readonly l1Only = signal(false);
  readonly talent = signal<TalentCandidate[]>([]);

  // Jobs
  readonly jobs = signal<EmployerJob[]>([]);
  readonly jobTitle = signal('');
  readonly jobSkills = signal('');
  readonly jobExpBand = signal('0-1');
  readonly jobLocation = signal('Bengaluru / Remote');
  readonly jobWorkMode = signal('Hybrid');
  readonly jobCtc = signal('');
  readonly jobOpenings = signal(1);
  readonly jobDesc = signal('');
  readonly postingJob = signal(false);

  // Interviews
  readonly interviews = signal<InterviewRow[]>([]);
  readonly reqTarget = signal<TalentCandidate | null>(null);
  readonly reqRole = signal('');
  readonly reqCtc = signal('');
  readonly reqMode = signal('Video Call');
  readonly reqSlot = signal('');
  readonly reqMsg = signal('');
  readonly sendingReq = signal(false);

  // Employer-assigned L1 Assessments
  readonly assessments = signal<Array<{
    id: string;
    share_token: string;
    role_title: string;
    domain_label: string;
    applicant_name: string | null;
    applicant_email: string | null;
    status: string;
    total_score: number | null;
    tab_switches: number;
    failure_reasons: string[];
  }>>([]);
  readonly assessRole = signal('Junior DevOps Engineer');
  readonly assessDomain = signal('devops');
  readonly assessName = signal('');
  readonly assessEmail = signal('');
  readonly creatingAssess = signal(false);

  ngOnInit(): void {
    const sec = (this.route.snapshot.data['section'] as 'talent' | 'jobs' | 'interviews' | 'assessments') || 'talent';
    this.section.set(sec);
    void this.loadMe();
    if (sec === 'talent') void this.loadTalent();
    if (sec === 'jobs') void this.loadJobs();
    if (sec === 'interviews') void this.loadInterviews();
    if (sec === 'assessments') void this.loadAssessments();
  }

  async loadAssessments(): Promise<void> {
    try {
      const res = await this.store.api<{ invites: Array<any> }>('/api/l1-screening/employer/invites');
      this.assessments.set(res.invites || []);
    } catch {
      // Non-fatal
    }
  }

  async createAssessmentInvite(): Promise<void> {
    if (!this.assessRole().trim()) return;
    this.creatingAssess.set(true);
    try {
      const res = await this.store.api<{ assessPath: string }>('/api/l1-screening/employer/invites', {
        method: 'POST',
        body: JSON.stringify({
          roleTitle: this.assessRole(),
          domainKey: this.assessDomain(),
          applicantName: this.assessName(),
          applicantEmail: this.assessEmail(),
        }),
      });
      const url = `${window.location.origin}${res.assessPath}`;
      await navigator.clipboard?.writeText(url).catch(() => {});
      this.assessName.set('');
      this.assessEmail.set('');
      this.store.showToast(`Isolated L1 Assessment link copied: ${url}`);
      await this.loadAssessments();
    } catch (err) {
      this.store.showToast(err instanceof Error ? err.message : 'Failed to create L1 invite');
    } finally {
      this.creatingAssess.set(false);
    }
  }

  async copyAssessLink(token: string): Promise<void> {
    const url = `${window.location.origin}/assess/${token}`;
    await navigator.clipboard?.writeText(url).catch(() => {});
    this.store.showToast(`Copied assessment link: ${url}`);
  }

  async loadMe(): Promise<void> {
    try {
      const res = await this.store.api<{ employer: EmployerProfile; stats: EmployerStats }>('/api/employer/me');
      if (res?.employer) this.employer.set(res.employer);
      if (res?.stats) this.stats.set(res.stats);
    } catch {
      // Non-fatal
    }
  }

  async loadTalent(): Promise<void> {
    this.loading.set(true);
    try {
      const qs = new URLSearchParams();
      if (this.q().trim()) qs.set('q', this.q().trim());
      if (this.city().trim()) qs.set('city', this.city().trim());
      if (this.expBand()) qs.set('expBand', this.expBand());
      if (this.l1Only()) qs.set('l1Only', 'true');
      const res = await this.store.api<{ candidates: TalentCandidate[] }>(`/api/employer/talent?${qs.toString()}`);
      this.talent.set(res.candidates || []);
    } catch (err) {
      this.store.showToast(err instanceof Error ? err.message : 'Failed to load talent pool');
    } finally {
      this.loading.set(false);
    }
  }

  async loadJobs(): Promise<void> {
    try {
      const res = await this.store.api<{ jobs: EmployerJob[] }>('/api/employer/jobs');
      this.jobs.set(res.jobs || []);
    } catch {
      // Non-fatal
    }
  }

  async postJob(): Promise<void> {
    if (!this.jobTitle().trim() || !this.jobSkills().trim()) return;
    this.postingJob.set(true);
    try {
      await this.store.api('/api/employer/jobs', {
        method: 'POST',
        body: JSON.stringify({
          title: this.jobTitle(),
          skills: this.jobSkills(),
          experienceBand: this.jobExpBand(),
          location: this.jobLocation(),
          workMode: this.jobWorkMode(),
          ctcRange: this.jobCtc(),
          openings: this.jobOpenings(),
          description: this.jobDesc(),
        }),
      });
      this.jobTitle.set('');
      this.jobSkills.set('');
      this.jobCtc.set('');
      this.jobDesc.set('');
      this.store.showToast('Direct job published to JobScout talent network!');
      await Promise.all([this.loadJobs(), this.loadMe()]);
    } catch (err) {
      this.store.showToast(err instanceof Error ? err.message : 'Failed to publish job');
    } finally {
      this.postingJob.set(false);
    }
  }

  async updateJobStatus(id: string, status: string): Promise<void> {
    await this.store.api(`/api/employer/jobs/${id}`, {
      method: 'PATCH',
      body: JSON.stringify({ status }),
    });
    await Promise.all([this.loadJobs(), this.loadMe()]);
  }

  async loadInterviews(): Promise<void> {
    try {
      const res = await this.store.api<{ interviews: InterviewRow[] }>('/api/employer/interviews');
      this.interviews.set(res.interviews || []);
    } catch {
      // Non-fatal
    }
  }

  openReqModal(c: TalentCandidate): void {
    this.reqTarget.set(c);
    this.reqRole.set(c.targetRoles[0] || 'Software Engineer');
    this.reqCtc.set('');
    this.reqSlot.set('');
    this.reqMsg.set('');
  }

  async submitInterviewRequest(): Promise<void> {
    const target = this.reqTarget();
    if (!target || !this.reqRole().trim()) return;
    this.sendingReq.set(true);
    try {
      await this.store.api('/api/employer/interviews', {
        method: 'POST',
        body: JSON.stringify({
          candidateId: target.id,
          roleTitle: this.reqRole(),
          ctcOffered: this.reqCtc(),
          interviewMode: this.reqMode(),
          proposedSlot: this.reqSlot(),
          message: this.reqMsg(),
        }),
      });
      this.reqTarget.set(null);
      this.store.showToast(`Interview request sent for ${target.fullName}!`);
      await Promise.all([this.loadTalent(), this.loadMe()]);
    } catch (err) {
      this.store.showToast(err instanceof Error ? err.message : 'Request failed');
    } finally {
      this.sendingReq.set(false);
    }
  }

  async updateInterviewStatus(id: string, status: string): Promise<void> {
    await this.store.api(`/api/employer/interviews/${id}`, {
      method: 'PATCH',
      body: JSON.stringify({ status }),
    });
    this.store.showToast(`Interview updated to ${status}.`);
    await Promise.all([this.loadInterviews(), this.loadMe()]);
  }
}

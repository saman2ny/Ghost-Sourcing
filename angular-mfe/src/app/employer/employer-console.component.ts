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

import { Component, OnInit, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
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
  careers_slug?: string;
  careers_access_mode?: 'PUBLIC_BROWSE_LOGIN_APPLY' | 'LOGIN_REQUIRED';
  allowed_embed_origins?: string[];
  embed_api_key?: string;
  sso_mode?: 'OPTIONAL' | 'CORPORATE_SSO_ONLY';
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
      <!-- Slim Employer Header -->
      <section class="saas-card emp-hero">
        <div class="hero-left">
          <div class="title-row">
            <h2>{{ employer()?.company_name || 'Employer Console' }}</h2>
            @if (employer()?.verification_status === 'VERIFIED') {
              <span class="badge badge-green">Verified</span>
            } @else if (employer()?.verification_status === 'PENDING_VERIFICATION') {
              <span class="badge badge-amber">Pending Verification</span>
            }
          </div>
          <p class="muted" style="margin:3px 0 0;font-size:12.5px">
            {{ employer()?.contact_name }} &middot; {{ employer()?.city }} &middot; {{ employer()?.industry }}
            @if (employer()?.careers_slug) {
              &middot; <a href="javascript:void(0)" (click)="go('/company/' + employer()!.careers_slug + '/careers')" style="color:#0284c7;font-weight:700;text-decoration:none">Branded Careers Page &nearr;</a>
            }
          </p>
        </div>
        <div class="kpi-strip">
          <div class="kpi"><span class="kpi-l">TALENT</span><strong class="kpi-v">{{ stats().verifiedTalentCount }}</strong></div>
          <div class="kpi"><span class="kpi-l">OPEN JOBS</span><strong class="kpi-v blue">{{ stats().openJobs }}</strong></div>
          <div class="kpi"><span class="kpi-l">INTERVIEWS</span><strong class="kpi-v">{{ stats().interviewsRequested }}</strong></div>
          <div class="kpi"><span class="kpi-l">HIRED</span><strong class="kpi-v green">{{ stats().hiredCount }}</strong></div>
        </div>
      </section>

      <!-- INTERACTIVE 4-ACT HIRING SCREENPLAY BAR -->
      <nav class="saas-card cycle-bar" aria-label="Hiring Cycle">
        <button type="button" class="cycle-step" [class.done]="stats().openJobs > 0" [class.active]="section() === 'jobs'" (click)="go('/employer/jobs')">
          <span class="c-num">1</span>
          <div><strong>Post Role</strong><div class="muted">{{ stats().openJobs }} active</div></div>
        </button>
        <button type="button" class="cycle-step" [class.done]="assessments().length > 0 || stats().verifiedTalentCount > 0" [class.active]="section() === 'assessments'" (click)="go('/employer/assessments')">
          <span class="c-num">2</span>
          <div><strong>Strict L1 Check</strong><div class="muted">Verify skills</div></div>
        </button>
        <button type="button" class="cycle-step" [class.done]="stats().interviewsRequested > 0" [class.active]="section() === 'talent' || section() === 'interviews'" (click)="go('/employer/interviews')">
          <span class="c-num">3</span>
          <div><strong>Interview</strong><div class="muted">{{ stats().interviewsRequested }} active</div></div>
        </button>
        <button type="button" class="cycle-step" [class.done]="stats().hiredCount > 0" (click)="go('/employer/interviews')">
          <span class="c-num">4</span>
          <div><strong>Offer &amp; Hire</strong><div class="muted">{{ stats().hiredCount }} hired</div></div>
        </button>
      </nav>

      <!-- TAB 1: VERIFIED TALENT POOL -->
      @if (section() === 'talent') {
        <section class="saas-card stack">
          <div class="sec-head">
            <div>
              <h3>Verified ATS-Ready Talent Pool</h3>
              <p class="muted">Pre-vetted candidates from JobScout partner institutes &amp; direct signups — request interviews in 1 click, zero HRIS setup.</p>
            </div>
            <div class="btn-row">
              <button type="button" class="btn btn-sm btn-ai" (click)="runAiTalentMatch()" [disabled]="aiBusy() === 'match' || talent().length === 0">
                {{ aiBusy() === 'match' ? 'AI Ranking…' : '✦ AI Smart Match' }}
              </button>
              <button type="button" class="btn btn-sm" (click)="loadTalent()" [disabled]="loading()">
                {{ loading() ? 'Refreshing…' : 'Refresh Pool' }}
              </button>
            </div>
          </div>

          <div class="filter-bar">
            <input type="search" class="f-grow" placeholder="Search role, skill (e.g. DevOps, React, Java) or institute..." [ngModel]="q()" (ngModelChange)="q.set($event)" (keyup.enter)="loadTalent()" />
            <input type="text" class="f-city" placeholder="City (e.g. Chennai, Bengaluru)" [ngModel]="city()" (ngModelChange)="city.set($event)" (keyup.enter)="loadTalent()" />
            <select class="f-exp" [ngModel]="expBand()" (ngModelChange)="expBand.set($event); loadTalent()">
              <option value="">All Experience</option>
              <option value="0-1">Fresher / 0–1 yr</option>
              <option value="1-3">1–3 yrs</option>
              <option value="3-5">3–5 yrs</option>
              <option value="5+">5+ yrs</option>
            </select>
            <label class="l1-chk">
              <input type="checkbox" [ngModel]="l1Only()" (ngModelChange)="l1Only.set($event); loadTalent()" />
              <span>L1 Verified Only</span>
            </label>
            <button type="button" class="btn btn-sm btn-accent" (click)="loadTalent()">Filter</button>
          </div>

          <div class="talent-grid">
            @for (c of talent(); track c.id) {
              <div class="t-card">
                <div class="t-head">
                  <strong>{{ c.fullName }}</strong>
                  <div class="muted t-meta">{{ c.location }} &middot; {{ c.experienceYears }} yrs &middot; Notice: {{ c.noticePeriod }}</div>
                </div>

                <div class="t-badges">
                  @if (aiMatches()[c.id]; as m) {
                    <span class="badge badge-ai nowrap">✦ AI Match {{ m.score }}%</span>
                  }
                  @if (c.l1Status === 'PASSED') {
                    <span class="badge badge-green nowrap">L1 Verified ({{ c.l1Score }}/100)</span>
                  } @else if (c.l1Status === 'FAILED' || c.l1Status === 'DISQUALIFIED') {
                    <span class="badge badge-rose nowrap">L1 {{ c.l1Status }} ({{ c.l1Score ?? 0 }}/100)</span>
                  } @else {
                    <span class="badge badge-slate nowrap">L1 Not Screened</span>
                  }
                  <span class="badge nowrap" [class.badge-green]="c.atsScore >= 70" [class.badge-amber]="c.atsScore > 0 && c.atsScore < 70" [class.badge-slate]="c.atsScore === 0">
                    ATS {{ c.atsScore }}/100
                  </span>
                  <span class="badge badge-slate nowrap">{{ c.sourceLabel }}</span>
                </div>

                @if (c.targetRoles.length) {
                  <div class="t-roles"><strong>Target:</strong> {{ c.targetRoles.join(', ') }}</div>
                }

                <div class="skill-chips">
                  @for (sk of c.skills.slice(0, 8); track sk) {
                    <span class="chip">{{ sk }}</span>
                  }
                </div>

                @if (aiMatches()[c.id]; as m) {
                  <div class="ai-reason">✦ {{ m.reason }}</div>
                }

                <div class="t-foot">
                  <button type="button" class="btn btn-sm btn-ai" (click)="openAiCandidateBrief(c)" [disabled]="aiBusy() === 'brief-' + c.id" style="margin-right:auto">
                    {{ aiBusy() === 'brief-' + c.id ? 'Analyzing…' : '✦ AI Fit' }}
                  </button>
                  @if (c.interviewStatus) {
                    <button type="button" class="btn btn-sm" (click)="go('/employer/interviews')">
                      Pipeline: {{ c.interviewStatus }} &rarr;
                    </button>
                  } @else if (c.l1Status === 'PASSED') {
                    <button type="button" class="btn btn-sm btn-accent" (click)="openReqModal(c)">
                      Request Interview &rarr;
                    </button>
                  } @else {
                    <button type="button" class="btn btn-sm" (click)="assignL1ForCandidate(c)">
                      {{ c.l1Status === 'FAILED' ? 'Re-Assign L1 →' : 'Assign L1 →' }}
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
            <button type="button" class="btn btn-sm btn-ai" (click)="runAiJobDraft()" [disabled]="aiBusy() === 'job'">
              {{ aiBusy() === 'job' ? 'Drafting JD…' : '✦ AI Auto-Fill JD & Skills' }}
            </button>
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
            <div class="field">
              <div class="summary-bar">
                <span>Role Summary (Optional)</span>
                <div class="summary-ai-tools">
                  <select class="ai-style-sel" name="jSumStyle" [ngModel]="summaryStyle()" (ngModelChange)="summaryStyle.set($event)" aria-label="AI Role Summary Style">
                    <option value="short">Short &amp; Crisp</option>
                    <option value="detailed">Detailed Structured JD</option>
                    <option value="bullets">Bullet Points</option>
                    <option value="startup">Startup / Fast-Paced</option>
                    <option value="enterprise">Enterprise / Formal</option>
                  </select>
                  <button type="button" class="btn btn-sm btn-ai" (click)="runAiRoleSummary()" [disabled]="aiBusy() === 'summary'">
                    {{ aiBusy() === 'summary' ? 'Writing…' : '✦ AI Write Summary' }}
                  </button>
                </div>
              </div>
              <textarea name="jDesc" [rows]="summaryStyle() === 'detailed' || summaryStyle() === 'bullets' ? 6 : 3" placeholder="Key responsibilities, tech stack, interview rounds..." [ngModel]="jobDesc()" (ngModelChange)="jobDesc.set($event)"></textarea>
            </div>
            <div class="btn-row">
              <button type="submit" class="btn btn-accent" [disabled]="postingJob()">
                {{ postingJob() ? 'Publishing…' : '+ Publish Direct Job' }}
              </button>
              @if (lastPublishedTitle()) {
                <span class="next-cue">
                  Live! Next:
                  <button type="button" class="link-btn" (click)="go('/employer')">Match Talent &rarr;</button>
                  &middot;
                  <button type="button" class="link-btn" (click)="go('/employer/assessments')">Assign L1 &rarr;</button>
                </span>
              }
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
                  <button type="button" class="btn btn-sm btn-ai" (click)="openAiInterviewGuide(r)" [disabled]="aiBusy() === 'iq-' + r.id">
                    {{ aiBusy() === 'iq-' + r.id ? 'Generating…' : '✦ AI L2 Questions' }}
                  </button>
                  @if (nextInterviewStage(r.status); as next) {
                    <button type="button" class="btn btn-sm btn-accent" (click)="updateInterviewStatus(r.id, next.status)">
                      {{ next.label }}
                    </button>
                  }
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
            <div class="btn-row">
              <button type="button" class="btn btn-sm btn-ai" (click)="runAiPickDomain()" [disabled]="aiBusy() === 'domain'">
                {{ aiBusy() === 'domain' ? 'Matching…' : '✦ AI Pick L1 Domain' }}
              </button>
              <button type="button" class="btn btn-sm" (click)="loadAssessments()">Refresh</button>
            </div>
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

      <!-- TAB 5: CAREERS PORTAL & WEBSITE EMBED -->
      @if (section() === 'careers') {
        <section class="saas-card stack">
          <div class="sec-head">
            <div>
              <h3>Careers Portal &amp; Website Integration</h3>
              <p class="muted">Connect {{ employer()?.company_name || 'your company' }}'s live JobScout job board to your corporate website in under 2 minutes.</p>
            </div>
            @if (employer()?.careers_slug) {
              <div class="btn-row">
                <button type="button" class="btn btn-sm" (click)="copyText(careersUrl(), 'Careers URL copied!')">Copy URL</button>
                <button type="button" class="btn btn-sm btn-accent" (click)="openLiveCareers()">
                  Preview Adapted Portal &rarr;
                </button>
              </div>
            }
          </div>

          <!-- LIVE BRAND & TEMPLATE ADAPTER -->
          <div class="brand-bar">
            <div class="brand-ctrl">
              <span>Brand Accent</span>
              <div class="swatch-row">
                <input type="color" class="color-pick" [ngModel]="brandAccent()" (ngModelChange)="brandAccent.set($event)" aria-label="Brand Accent Color" />
                @for (hex of ['#0284c7', '#ea580c', '#059669', '#4f46e5', '#e11d48', '#0f172a']; track hex) {
                  <button type="button" class="swatch" [style.background]="hex" [class.active]="brandAccent() === hex" (click)="brandAccent.set(hex)" [title]="hex"></button>
                }
              </div>
            </div>
            <label class="brand-ctrl">
              <span>Site Theme</span>
              <select [ngModel]="brandTheme()" (ngModelChange)="brandTheme.set($event)">
                <option value="light">Light Site</option>
                <option value="dark">Dark Site</option>
                <option value="transparent">Transparent (Inherit BG)</option>
              </select>
            </label>
            <label class="brand-ctrl">
              <span>Corners</span>
              <select [ngModel]="brandRadius()" (ngModelChange)="brandRadius.set($event)">
                <option value="4">Sharp (4px)</option>
                <option value="12">Balanced (12px)</option>
                <option value="18">Rounded (18px)</option>
              </select>
            </label>
            <label class="brand-ctrl">
              <span>Typography</span>
              <select [ngModel]="brandFont()" (ngModelChange)="brandFont.set($event)">
                <option value="sans">Modern Sans</option>
                <option value="serif">Editorial Serif</option>
                <option value="mono">Tech Mono</option>
              </select>
            </label>
            <label class="l1-chk" style="align-self:flex-end">
              <input type="checkbox" [ngModel]="brandChromeless()" (ngModelChange)="brandChromeless.set($event)" />
              <span>Chromeless Embed</span>
            </label>
          </div>

          <!-- ACCESS GOVERNANCE, ORIGIN LOCK & SSO POLICY -->
          <div class="brand-bar" style="background:#ffffff">
            <label class="brand-ctrl" style="min-width:210px">
              <span>Visitor Access Policy</span>
              <select [ngModel]="careersAccessMode()" (ngModelChange)="careersAccessMode.set($event)">
                <option value="PUBLIC_BROWSE_LOGIN_APPLY">Public Browse + Login to Apply</option>
                <option value="LOGIN_REQUIRED">Login Required to View &amp; Apply</option>
              </select>
            </label>
            <label class="brand-ctrl" style="min-width:210px">
              <span>Company SSO Policy</span>
              <select [ngModel]="ssoMode()" (ngModelChange)="ssoMode.set($event)">
                <option value="OPTIONAL">Email/Password + Optional Google/Outlook</option>
                <option value="CORPORATE_SSO_ONLY">Corporate Google/Outlook SSO Preferred</option>
              </select>
            </label>
            <label class="brand-ctrl" style="flex:1;min-width:220px">
              <span>Allowed Website Origins (comma-separated)</span>
              <input type="text" placeholder="e.g. https://xyzcompany.com, https://www.xyzcompany.com" [ngModel]="allowedOriginsText()" (ngModelChange)="allowedOriginsText.set($event)" style="height:34px;font-size:12.5px;padding:0 10px;border-radius:8px;border:1px solid #cbd5e1" />
            </label>
            <div class="btn-row" style="align-self:flex-end">
              <button type="button" class="btn btn-sm" (click)="saveEmbedPolicy(true)" [disabled]="savingEmbed()">Rotate Key</button>
              <button type="button" class="btn btn-sm btn-accent" (click)="saveEmbedPolicy(false)" [disabled]="savingEmbed()">
                {{ savingEmbed() ? 'Saving…' : 'Save Policy' }}
              </button>
            </div>
          </div>

          <div class="embed-grid">
            <div class="embed-card">
              <div class="title-row">
                <span class="badge badge-green">Option 1 · 10 Sec</span>
                <strong>Direct Careers Link</strong>
              </div>
              <p class="muted" style="font-size:12px">Point your website's "Careers" navbar or footer link straight to your hosted portal.</p>
              <code class="code-snip">{{ careersUrl() }}</code>
              <div>
                <button type="button" class="btn btn-sm" (click)="copyText(careersUrl(), 'Direct Careers URL copied!')">Copy Link</button>
              </div>
            </div>

            <div class="embed-card">
              <div class="title-row">
                <span class="badge badge-blue">Option 2 · Recommended</span>
                <strong>1-Line Website Embed (HTML / React / WordPress / Webflow)</strong>
              </div>
              <p class="muted" style="font-size:12px">Paste this snippet on your company's <code>/careers</code> page — every job post syncs automatically.</p>
              <code class="code-snip">{{ iframeSnippet() }}</code>
              <div>
                <button type="button" class="btn btn-sm btn-accent" (click)="copyText(iframeSnippet(), 'HTML embed snippet copied!')">Copy Embed Code</button>
              </div>
            </div>

            <div class="embed-card">
              <div class="title-row">
                <span class="badge badge-slate">Option 3 · White-Label</span>
                <strong>Custom Subdomain (DNS CNAME)</strong>
              </div>
              <p class="muted" style="font-size:12px">Host your portal on your own domain (like <code>careers.{{ employer()?.company_domain || 'yourcompany.com' }}</code>) via one DNS record.</p>
              <code class="code-snip">{{ cnameSnippet() }}</code>
              <div>
                <button type="button" class="btn btn-sm" (click)="copyText(cnameSnippet(), 'DNS CNAME record copied!')">Copy CNAME Record</button>
              </div>
            </div>

            <div class="embed-card">
              <div class="title-row">
                <span class="badge badge-slate">Option 4 · Custom UI</span>
                <strong>Live JSON Jobs API</strong>
              </div>
              <p class="muted" style="font-size:12px">Fetch open roles into your own custom frontend while routing applicants into JobScout's Auto-L1 flow.</p>
              <code class="code-snip">{{ apiSnippet() }}</code>
              <div>
                <button type="button" class="btn btn-sm" (click)="copyText(apiSnippet(), 'JSON API endpoint copied!')">Copy API Endpoint</button>
              </div>
            </div>
          </div>

          <!-- PAID MCP API KEYS & CREDIT METERING -->
          <div class="embed-card" style="background:#ffffff">
            <div class="sec-head">
              <div>
                <div class="title-row">
                  <strong>Paid MCP API Keys (Claude / Cursor / AI Agents)</strong>
                  <span class="badge badge-amber">Credit-Metered · 1–5 credits/call</span>
                </div>
                <p class="muted" style="font-size:12px">Mint a scoped <code>js_mcp_live_...</code> Bearer token to connect external AI agents. Returns <code>HTTP 402</code> when credits reach 0.</p>
              </div>
              <button type="button" class="btn btn-sm btn-accent" (click)="mintMcpKey()" [disabled]="mintingMcp()">
                {{ mintingMcp() ? 'Creating…' : '+ Create Paid MCP Key' }}
              </button>
            </div>
            @if (freshMcpKey()) {
              <div class="ai-verdict" style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:8px">
                <div>
                  <div style="font-size:11px;color:#0369a1">SAVE NOW — SHOWN ONCE ONLY</div>
                  <code style="font-size:12px">{{ freshMcpKey() }}</code>
                </div>
                <button type="button" class="btn btn-sm btn-accent" (click)="copyText(freshMcpKey()!, 'MCP Bearer key copied!')">Copy Key</button>
              </div>
            }
            @for (k of mcpKeys(); track k.id) {
              <div class="row-card" style="padding:10px 12px">
                <div>
                  <div class="title-row">
                    <strong>{{ k.label }}</strong>
                    <code>{{ k.key_prefix }}…</code>
                    <span class="badge" [class.badge-green]="k.is_active && k.credits_balance > 0" [class.badge-rose]="!k.is_active || k.credits_balance === 0">
                      {{ !k.is_active ? 'REVOKED' : (k.credits_balance + ' credits left') }}
                    </span>
                    <span class="badge badge-slate">{{ k.credits_used }} used</span>
                  </div>
                </div>
                @if (k.is_active) {
                  <button type="button" class="btn btn-sm" (click)="revokeMcpKey(k.id)">Revoke</button>
                }
              </div>
            } @empty {
              <div class="muted" style="font-size:12px">No MCP keys minted yet. Click <strong>+ Create Paid MCP Key</strong> above.</div>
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
                <div style="display:flex;justify-content:space-between;align-items:center">
                  <span>Note to Candidate / Placement Officer</span>
                  <button type="button" class="btn btn-sm btn-ai" style="padding:3px 9px;font-size:11px" (click)="runAiInviteNote()" [disabled]="aiBusy() === 'note'">
                    {{ aiBusy() === 'note' ? 'Drafting…' : '✦ AI Draft Note' }}
                  </button>
                </div>
                <textarea name="rMsg" rows="3" placeholder="Quick note about the team & role..." [ngModel]="reqMsg()" (ngModelChange)="reqMsg.set($event)"></textarea>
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

      <!-- AI COPILOT BRIEF / L2 INTERVIEW GUIDE MODAL -->
      @if (aiModal(); as am) {
        <div class="modal-backdrop">
          <div class="modal-box" style="width:min(560px, 100%)">
            <div class="modal-head">
              <div>
                <span class="badge badge-ai" style="margin-bottom:4px">✦ JobScout AI Hiring Copilot</span>
                <h3>{{ am.title }}</h3>
              </div>
              <button type="button" class="btn btn-sm" (click)="aiModal.set(null)">Close</button>
            </div>
            <div class="modal-body">
              @if (am.verdict) {
                <div class="ai-verdict">{{ am.verdict }}</div>
              }
              @if (am.strengths?.length) {
                <div>
                  <strong style="font-size:12px;color:#059669">Key Strengths</strong>
                  <ul class="ai-list">
                    @for (s of am.strengths!; track s) { <li>{{ s }}</li> }
                  </ul>
                </div>
              }
              @if (am.gaps?.length) {
                <div>
                  <strong style="font-size:12px;color:#b45309">Watch-Outs / Next Step</strong>
                  <ul class="ai-list">
                    @for (g of am.gaps!; track g) { <li>{{ g }}</li> }
                  </ul>
                </div>
              }
              @if (am.questions?.length) {
                <div>
                  <strong style="font-size:12px;color:#0284c7">Recommended L2 Technical Questions</strong>
                  <ol class="ai-list">
                    @for (qu of am.questions!; track qu) { <li>{{ qu }}</li> }
                  </ol>
                </div>
              }
              @if (am.rubric?.length) {
                <div>
                  <strong style="font-size:12px;color:#475569">Evaluation Rubric</strong>
                  <ul class="ai-list">
                    @for (rb of am.rubric!; track rb) { <li>{{ rb }}</li> }
                  </ul>
                </div>
              }
              <div class="btn-row" style="justify-content:flex-end">
                <button type="button" class="btn btn-sm btn-ai" (click)="copyAiModal()">Copy All</button>
                <button type="button" class="btn btn-sm" (click)="aiModal.set(null)">Done</button>
              </div>
            </div>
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
    .filter-bar { display: flex; flex-wrap: wrap; gap: 10px; align-items: center; }
    .filter-bar input:not([type="checkbox"]), .filter-bar select { padding: 8px 11px; border: 1px solid #cbd5e1; border-radius: 8px; font-size: 13px; background: #fff; }
    .f-grow { flex: 1 1 240px; min-width: 180px; }
    .f-city { flex: 0 1 180px; min-width: 140px; }
    .f-exp { flex: 0 1 160px; min-width: 130px; }
    .l1-chk { display: inline-flex; align-items: center; gap: 7px; font-size: 12.5px; font-weight: 700; color: #0f172a; cursor: pointer; white-space: nowrap; padding: 6px 10px; border: 1px solid #e2e8f0; border-radius: 8px; background: #f8fafc; }
    .l1-chk input[type="checkbox"] { width: 15px; height: 15px; margin: 0; flex: 0 0 auto; accent-color: #0284c7; cursor: pointer; }
    .cycle-bar { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 8px; padding: 10px 12px; }
    .cycle-step { display: flex; align-items: center; gap: 10px; padding: 8px 11px; border-radius: 10px; background: #f8fafc; border: 1px solid #e2e8f0; font-size: 12px; text-align: left; cursor: pointer; font-family: inherit; transition: border-color 180ms ease, background-color 180ms ease, transform 180ms cubic-bezier(0.22,1,0.36,1); }
    .cycle-step:hover { border-color: #0284c7; transform: translateY(-1px); }
    .cycle-step.done { border-color: #86efac; background: #f0fdf4; }
    .cycle-step.active { border-color: #0284c7; box-shadow: 0 0 0 2px rgba(2,132,199,0.14); }
    .c-num { width: 22px; height: 22px; border-radius: 50%; background: #0f172a; color: #fff; font-weight: 800; font-size: 11px; display: grid; place-items: center; flex-shrink: 0; }
    .cycle-step.done .c-num { background: #059669; }
    .next-cue { display: inline-flex; align-items: center; gap: 6px; font-size: 12px; font-weight: 600; color: #047857; background: #ecfdf5; border: 1px solid #a7f3d0; padding: 5px 10px; border-radius: 8px; }
    .link-btn { background: none; border: none; padding: 0; color: #0284c7; font-weight: 700; font-size: 12px; cursor: pointer; font-family: inherit; }
    .link-btn:hover { text-decoration: underline; }
    .talent-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(300px, 1fr)); gap: 12px; }
    @media (max-width: 900px) { .cycle-bar { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
    @media (max-width: 560px) { .cycle-bar { grid-template-columns: 1fr; } .talent-grid { grid-template-columns: 1fr; } }
    .t-card { border: 1px solid #e2e8f0; border-radius: 12px; padding: 14px; background: #fff; display: flex; flex-direction: column; gap: 9px; }
    .t-head { display: flex; flex-direction: column; gap: 3px; }
    .t-meta { font-size: 12px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .t-badges { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
    .nowrap { white-space: nowrap; }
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
    .btn-ai { background: linear-gradient(135deg, #0f172a 0%, #0369a1 100%); color: #ffffff; border-color: #0369a1; box-shadow: 0 3px 10px rgba(2, 132, 199, 0.22); }
    .btn-ai:hover:not(:disabled) { background: linear-gradient(135deg, #1e293b 0%, #0284c7 100%); color: #ffffff; border-color: #0284c7; }
    .badge-ai { background: linear-gradient(135deg, #e0f2fe 0%, #ede9fe 100%); color: #075985; border: 1px solid #7dd3fc; }
    .ai-reason { font-size: 11.5px; color: #075985; background: #f0f9ff; border: 1px solid #bae6fd; border-radius: 8px; padding: 6px 9px; font-weight: 600; }
    .ai-verdict { font-size: 13px; font-weight: 700; color: #0f172a; background: #f0f9ff; border-left: 3px solid #0284c7; padding: 9px 12px; border-radius: 6px; }
    .ai-list { margin: 5px 0 0; padding-left: 18px; display: flex; flex-direction: column; gap: 5px; font-size: 12.5px; color: #334155; }
    .summary-bar { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 8px; }
    .summary-ai-tools { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
    .ai-style-sel { padding: 4px 28px 4px 9px !important; height: 30px !important; font-size: 11.5px !important; font-weight: 600; border-radius: 8px; background-color: #ffffff; color: #0f172a; border: 1px solid #cbd5e1; }
    .embed-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(300px, 1fr)); gap: 12px; }
    .embed-card { border: 1px solid #e2e8f0; border-radius: 12px; padding: 14px; background: #f8fafc; display: flex; flex-direction: column; gap: 8px; }
    .code-snip { display: block; background: #0f172a; color: #e2e8f0; padding: 9px 11px; border-radius: 8px; font-size: 11.5px; line-height: 1.5; word-break: break-all; white-space: pre-wrap; border-left: 3px solid #38bdf8; }
    .brand-bar { display: flex; flex-wrap: wrap; gap: 12px; align-items: flex-end; padding: 12px 14px; border-radius: 12px; background: #f8fafc; border: 1px solid #e2e8f0; }
    .brand-ctrl { display: flex; flex-direction: column; gap: 4px; font-size: 11.5px; font-weight: 700; color: #334155; }
    .brand-ctrl select { height: 34px; font-size: 12.5px; padding: 0 28px 0 9px; border-radius: 8px; border: 1px solid #cbd5e1; background-color: #fff; }
    .swatch-row { display: flex; align-items: center; gap: 6px; height: 34px; }
    .color-pick { width: 32px; height: 32px; padding: 2px; border: 1px solid #cbd5e1; border-radius: 8px; background: #fff; cursor: pointer; }
    .swatch { width: 22px; height: 22px; border-radius: 50%; border: 2px solid #fff; box-shadow: 0 0 0 1px #cbd5e1; cursor: pointer; transition: transform 150ms ease; }
    .swatch:hover { transform: scale(1.12); }
    .swatch.active { box-shadow: 0 0 0 2px #0f172a; transform: scale(1.12); }
  `],
})
export class EmployerConsoleComponent implements OnInit {
  readonly store = inject(InstituteStore);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);

  readonly section = signal<'talent' | 'jobs' | 'interviews' | 'assessments' | 'careers'>('talent');
  readonly lastPublishedTitle = signal<string | null>(null);
  readonly brandAccent = signal('#0284c7');
  readonly brandTheme = signal<'light' | 'dark' | 'transparent'>('light');
  readonly brandRadius = signal('12');
  readonly brandFont = signal<'sans' | 'serif' | 'mono'>('sans');
  readonly brandChromeless = signal(true);
  readonly careersAccessMode = signal<'PUBLIC_BROWSE_LOGIN_APPLY' | 'LOGIN_REQUIRED'>('PUBLIC_BROWSE_LOGIN_APPLY');
  readonly ssoMode = signal<'OPTIONAL' | 'CORPORATE_SSO_ONLY'>('OPTIONAL');
  readonly allowedOriginsText = signal('');
  readonly savingEmbed = signal(false);
  readonly mcpKeys = signal<Array<{ id: string; label: string; key_prefix: string; credits_balance: number; credits_used: number; is_active: boolean }>>([]);
  readonly freshMcpKey = signal<string | null>(null);
  readonly mintingMcp = signal(false);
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
  readonly summaryStyle = signal<'short' | 'detailed' | 'bullets' | 'startup' | 'enterprise'>('short');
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

  // Employer AI Copilot state
  readonly aiBusy = signal<string | null>(null);
  readonly aiMatches = signal<Record<string, { score: number; reason: string }>>({});
  readonly aiModal = signal<{
    title: string;
    verdict?: string;
    strengths?: string[];
    gaps?: string[];
    questions?: string[];
    rubric?: string[];
  } | null>(null);

  ngOnInit(): void {
    const sec = (this.route.snapshot.data['section'] as 'talent' | 'jobs' | 'interviews' | 'assessments' | 'careers') || 'talent';
    this.section.set(sec);
    void this.loadMe();
    if (sec === 'talent') void this.loadTalent();
    if (sec === 'jobs') void this.loadJobs();
    if (sec === 'interviews') void this.loadInterviews();
    if (sec === 'assessments') void this.loadAssessments();
    if (sec === 'careers') void this.loadMcpKeys();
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

  async assignL1ForCandidate(c: TalentCandidate): Promise<void> {
    const role = c.targetRoles[0] || 'Software Engineer';
    const hay = `${role} ${c.skills.join(' ')}`.toLowerCase();
    const domainKey = hay.includes('devops') || hay.includes('docker') || hay.includes('aws')
      ? 'devops'
      : hay.includes('react') || hay.includes('frontend')
        ? 'frontend_react'
        : hay.includes('data') || hay.includes('ai') || hay.includes('ml')
          ? 'data_ai_ml'
          : hay.includes('qa') || hay.includes('test')
            ? 'qa_automation'
            : hay.includes('forward')
              ? 'forward_deployed'
              : 'backend_java_node';

    try {
      const res = await this.store.api<{ assessPath: string }>('/api/l1-screening/employer/invites', {
        method: 'POST',
        body: JSON.stringify({
          candidateId: c.id,
          roleTitle: role,
          domainKey,
          applicantName: c.fullName,
        }),
      });
      const url = `${window.location.origin}${res.assessPath}`;
      await navigator.clipboard?.writeText(url).catch(() => {});
      this.store.showToast(`L1 Check assigned to ${c.fullName} — link copied!`);
    } catch (err) {
      this.store.showToast(err instanceof Error ? err.message : 'Failed to assign L1 check');
    }
  }

  async loadMe(): Promise<void> {
    try {
      const res = await this.store.api<{ employer: EmployerProfile; stats: EmployerStats }>('/api/employer/me');
      if (res?.employer) {
        this.employer.set(res.employer);
        if (res.employer.careers_access_mode) this.careersAccessMode.set(res.employer.careers_access_mode);
        if (res.employer.sso_mode) this.ssoMode.set(res.employer.sso_mode);
        if (Array.isArray(res.employer.allowed_embed_origins)) {
          this.allowedOriginsText.set(res.employer.allowed_embed_origins.join(', '));
        }
      }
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
      const createdTitle = this.jobTitle().trim();
      this.jobTitle.set('');
      this.jobSkills.set('');
      this.jobCtc.set('');
      this.jobDesc.set('');
      this.lastPublishedTitle.set(createdTitle);
      this.store.showToast(`"${createdTitle}" is live! Match talent or assign L1 checks next.`);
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

  // --------------------------------------------------------------------------
  // EMPLOYER AI COPILOT ACTIONS
  // --------------------------------------------------------------------------
  async runAiTalentMatch(): Promise<void> {
    if (!this.talent().length) return;
    this.aiBusy.set('match');
    try {
      const res = await this.store.api<{ matches: Record<string, { score: number; reason: string }> }>('/api/employer/ai-assist', {
        method: 'POST',
        body: JSON.stringify({ action: 'talent_match', candidates: this.talent(), query: this.q() }),
      });
      const map = res.matches || {};
      this.aiMatches.set(map);
      this.talent.set([...this.talent()].sort((a, b) => (map[b.id]?.score || 0) - (map[a.id]?.score || 0)));
      this.store.showToast('AI Smart Match ranked candidates against your open roles.');
    } catch (err) {
      this.store.showToast(err instanceof Error ? err.message : 'AI Smart Match failed');
    } finally {
      this.aiBusy.set(null);
    }
  }

  async openAiCandidateBrief(c: TalentCandidate): Promise<void> {
    this.aiBusy.set(`brief-${c.id}`);
    try {
      const res = await this.store.api<{ title: string; verdict: string; strengths: string[]; gaps: string[]; questions: string[] }>('/api/employer/ai-assist', {
        method: 'POST',
        body: JSON.stringify({ action: 'candidate_brief', candidate: c }),
      });
      this.aiModal.set(res);
    } catch (err) {
      this.store.showToast(err instanceof Error ? err.message : 'AI Fit Brief failed');
    } finally {
      this.aiBusy.set(null);
    }
  }

  async runAiJobDraft(): Promise<void> {
    if (!this.jobTitle().trim()) {
      this.jobTitle.set('Junior DevOps Engineer');
    }
    this.aiBusy.set('job');
    try {
      const res = await this.store.api<{ skills: string; ctcRange: string; description: string }>('/api/employer/ai-assist', {
        method: 'POST',
        body: JSON.stringify({
          action: 'job_draft',
          title: this.jobTitle(),
          experienceBand: this.jobExpBand(),
          location: this.jobLocation(),
          workMode: this.jobWorkMode(),
        }),
      });
      if (res.skills) this.jobSkills.set(res.skills);
      if (res.ctcRange) this.jobCtc.set(res.ctcRange);
      if (res.description) this.jobDesc.set(res.description);
      this.store.showToast('AI populated required skills, CTC band, and role summary.');
    } catch (err) {
      this.store.showToast(err instanceof Error ? err.message : 'AI Job Draft failed');
    } finally {
      this.aiBusy.set(null);
    }
  }

  async runAiRoleSummary(): Promise<void> {
    if (!this.jobTitle().trim()) {
      this.jobTitle.set('Junior DevOps Engineer');
    }
    this.aiBusy.set('summary');
    try {
      const res = await this.store.api<{ summary: string; style: string }>('/api/employer/ai-assist', {
        method: 'POST',
        body: JSON.stringify({
          action: 'role_summary',
          style: this.summaryStyle(),
          title: this.jobTitle(),
          skills: this.jobSkills(),
          experienceBand: this.jobExpBand(),
          location: this.jobLocation(),
          workMode: this.jobWorkMode(),
          ctcRange: this.jobCtc(),
          openings: this.jobOpenings(),
        }),
      });
      if (res.summary) this.jobDesc.set(res.summary);
      this.store.showToast(`AI generated ${this.summaryStyle()} role summary tailored to ${this.employer()?.company_name || 'your company'}.`);
    } catch (err) {
      this.store.showToast(err instanceof Error ? err.message : 'AI Role Summary failed');
    } finally {
      this.aiBusy.set(null);
    }
  }

  async openAiInterviewGuide(r: InterviewRow): Promise<void> {
    this.aiBusy.set(`iq-${r.id}`);
    try {
      const res = await this.store.api<{ title: string; questions: string[]; rubric: string[] }>('/api/employer/ai-assist', {
        method: 'POST',
        body: JSON.stringify({ action: 'interview_questions', candidateName: r.candidateName, roleTitle: r.role_title }),
      });
      this.aiModal.set(res);
    } catch (err) {
      this.store.showToast(err instanceof Error ? err.message : 'AI L2 guide failed');
    } finally {
      this.aiBusy.set(null);
    }
  }

  async runAiPickDomain(): Promise<void> {
    this.aiBusy.set('domain');
    try {
      const res = await this.store.api<{ domainKey: string; rationale: string }>('/api/employer/ai-assist', {
        method: 'POST',
        body: JSON.stringify({ action: 'pick_l1_domain', roleTitle: this.assessRole() }),
      });
      if (res.domainKey) this.assessDomain.set(res.domainKey);
      this.store.showToast(res.rationale || 'AI selected the best-fit L1 domain.');
    } catch (err) {
      this.store.showToast(err instanceof Error ? err.message : 'AI Domain Pick failed');
    } finally {
      this.aiBusy.set(null);
    }
  }

  async runAiInviteNote(): Promise<void> {
    const target = this.reqTarget();
    if (!target) return;
    this.aiBusy.set('note');
    try {
      const res = await this.store.api<{ note: string }>('/api/employer/ai-assist', {
        method: 'POST',
        body: JSON.stringify({
          action: 'invite_note',
          candidateName: target.fullName,
          roleTitle: this.reqRole(),
          companyName: this.employer()?.company_name || 'our team',
          interviewMode: this.reqMode(),
          proposedSlot: this.reqSlot(),
          ctcOffered: this.reqCtc(),
        }),
      });
      if (res.note) this.reqMsg.set(res.note);
      this.store.showToast('AI drafted your interview invitation note.');
    } catch (err) {
      this.store.showToast(err instanceof Error ? err.message : 'AI Draft Note failed');
    } finally {
      this.aiBusy.set(null);
    }
  }

  go(path: string): void {
    void this.router.navigateByUrl(path);
  }

  careersQueryString(forEmbed: boolean): string {
    const qs = new URLSearchParams();
    if (forEmbed && this.brandChromeless()) qs.set('embed', '1');
    if (forEmbed && this.employer()?.embed_api_key) qs.set('key', this.employer()!.embed_api_key!);
    if (this.brandAccent() && this.brandAccent() !== '#0284c7') qs.set('accent', this.brandAccent());
    if (this.brandTheme() !== 'light') qs.set('theme', this.brandTheme());
    if (this.brandRadius() !== '12') qs.set('radius', this.brandRadius());
    if (this.brandFont() !== 'sans') qs.set('font', this.brandFont());
    const str = qs.toString();
    return str ? `?${str}` : '';
  }

  async saveEmbedPolicy(rotateKey: boolean): Promise<void> {
    this.savingEmbed.set(true);
    try {
      const origins = this.allowedOriginsText()
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      const res = await this.store.api<{ employer: Partial<EmployerProfile> }>('/api/employer/embed-settings', {
        method: 'PATCH',
        body: JSON.stringify({
          careersAccessMode: this.careersAccessMode(),
          ssoMode: this.ssoMode(),
          allowedEmbedOrigins: origins,
          rotateKey,
        }),
      });
      if (res?.employer && this.employer()) {
        this.employer.set({ ...this.employer()!, ...res.employer });
      }
      this.store.showToast(rotateKey ? 'Public Embed Key rotated & policy saved!' : 'Careers embed & SSO policy saved!');
    } catch (err) {
      this.store.showToast(err instanceof Error ? err.message : 'Failed to save embed policy');
    } finally {
      this.savingEmbed.set(false);
    }
  }

  careersUrl(): string {
    const slug = this.employer()?.careers_slug || 'your-company';
    return `${window.location.origin}/company/${slug}/careers${this.careersQueryString(false)}`;
  }

  openLiveCareers(): void {
    const slug = this.employer()?.careers_slug || 'your-company';
    void this.router.navigateByUrl(`/company/${slug}/careers${this.careersQueryString(false)}`);
  }

  iframeSnippet(): string {
    const slug = this.employer()?.careers_slug || 'your-company';
    const src = `${window.location.origin}/company/${slug}/careers${this.careersQueryString(true)}`;
    return `<iframe src="${src}" width="100%" height="820" style="border:0;border-radius:${this.brandRadius()}px;background:transparent;" allowtransparency="true" title="Careers"></iframe>`;
  }

  cnameSnippet(): string {
    const dom = this.employer()?.company_domain || 'yourcompany.com';
    return `Host: careers.${dom}\nType: CNAME\nTarget: careers.jobscout.ai`;
  }

  apiSnippet(): string {
    const slug = this.employer()?.careers_slug || 'your-company';
    const key = this.employer()?.embed_api_key || 'js_pub_key';
    return `curl -H "x-embed-key: ${key}" "${window.location.origin}/api/employer/careers/${slug}"`;
  }

  async copyText(text: string, toast: string): Promise<void> {
    await navigator.clipboard?.writeText(text).catch(() => {});
    this.store.showToast(toast);
  }

  async loadMcpKeys(): Promise<void> {
    try {
      const res = await this.store.api<{ keys: Array<any> }>('/api/mcp-keys');
      this.mcpKeys.set(res.keys || []);
    } catch {
      // Non-fatal
    }
  }

  async mintMcpKey(): Promise<void> {
    this.mintingMcp.set(true);
    try {
      const res = await this.store.api<{ apiKey: string }>('/api/mcp-keys', {
        method: 'POST',
        body: JSON.stringify({ label: `${this.employer()?.company_name || 'Employer'} MCP Key` }),
      });
      this.freshMcpKey.set(res.apiKey);
      this.store.showToast('Paid MCP key created! Copy it now — shown once only.');
      await this.loadMcpKeys();
    } catch (err) {
      this.store.showToast(err instanceof Error ? err.message : 'Failed to create MCP key');
    } finally {
      this.mintingMcp.set(false);
    }
  }

  async revokeMcpKey(id: string): Promise<void> {
    try {
      await this.store.api(`/api/mcp-keys/${id}`, { method: 'DELETE' });
      this.store.showToast('MCP API key revoked.');
      await this.loadMcpKeys();
    } catch (err) {
      this.store.showToast(err instanceof Error ? err.message : 'Failed to revoke key');
    }
  }

  nextInterviewStage(status: InterviewRow['status']): { status: InterviewRow['status']; label: string } | null {
    switch (status) {
      case 'REQUESTED': return { status: 'ACCEPTED', label: 'Accept →' };
      case 'ACCEPTED': return { status: 'SCHEDULED', label: 'Schedule →' };
      case 'SCHEDULED': return { status: 'HIRED', label: 'Mark Hired ✓' };
      default: return null;
    }
  }

  async copyAiModal(): Promise<void> {
    const m = this.aiModal();
    if (!m) return;
    const lines = [
      m.title,
      m.verdict ? `\nVerdict: ${m.verdict}` : '',
      m.strengths?.length ? `\nStrengths:\n- ${m.strengths.join('\n- ')}` : '',
      m.gaps?.length ? `\nWatch-Outs:\n- ${m.gaps.join('\n- ')}` : '',
      m.questions?.length ? `\nL2 Questions:\n1. ${m.questions.join('\n2. ')}` : '',
      m.rubric?.length ? `\nRubric:\n- ${m.rubric.join('\n- ')}` : '',
    ].filter(Boolean).join('\n');
    await navigator.clipboard?.writeText(lines).catch(() => {});
    this.store.showToast('AI brief copied to clipboard.');
  }
}

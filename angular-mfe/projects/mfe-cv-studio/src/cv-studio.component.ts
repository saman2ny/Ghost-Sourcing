/**
 * ============================================================================
 * Micro-Frontend 11: `mfe-cv-studio` (`cv-studio.component.ts`)
 * ============================================================================
 * Dedicated ATS CV Creation & Master CV Studio mapped 1-to-1 per candidate:
 * - Supports BOTH Freshers (Education + Projects + Internships first) and
 *   Experienced candidates (Work Experience with Month/Year dates first).
 * - Import & AI-parse an existing CV (paste text or upload file) OR build from scratch.
 * - Live ATS-safe single-column resume preview + ATS Readiness Score (0-100) + Print/Save PDF.
 * - Versioned Master CV saved per candidate (strictly isolated — never modifies Naukri).
 * ============================================================================
 */

import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute } from '@angular/router';
import { InstituteStore } from '@mfe/shared-api';

interface ExperienceItem {
  role: string;
  company: string;
  startMonth: string;
  startYear: string;
  endMonth: string;
  endYear: string;
  current: boolean;
  location: string;
  bulletsText: string;
}

interface ProjectItem {
  name: string;
  techStack: string;
  bulletsText: string;
}

interface EducationItem {
  degree: string;
  stream: string;
  institution: string;
  year: string;
  score: string;
}

type CvTemplateId = 'executive' | 'modern' | 'minimal' | 'emerald' | 'twocol';

interface MasterCvForm {
  candidateType: 'FRESHER' | 'EXPERIENCED';
  templateId: CvTemplateId;
  fullName: string;
  headline: string;
  email: string;
  phone: string;
  location: string;
  linkedinUrl: string;
  githubUrl: string;
  portfolioUrl: string;
  totalExperienceYears: number;
  noticePeriod: string;
  currentCtc: string;
  expectedCtc: string;
  summary: string;
  skillsText: string;
  experience: ExperienceItem[];
  projects: ProjectItem[];
  education: EducationItem[];
  certificationsText: string;
  version: number;
  updatedAt: string | null;
}

interface CvVersionItem {
  version: number;
  savedAt: string;
  candidateType: string;
  headline: string;
  snapshot: Record<string, unknown>;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

@Component({
  selector: 'mfe-cv-studio',
  standalone: true,
  imports: [CommonModule, FormsModule],
  template: `
    <div class="studio-stack">
      <section class="saas-card">
        <div class="head-row">
          <div>
            <h2>ATS CV Studio (Master CV Builder)</h2>
            <p class="muted">
              Create or import an ATS-ready Master CV mapped 1-to-1 to each candidate (Freshers &amp; Experienced). Feeds India ATS Jobs, Global Search &amp; Chrome Extension — never touches Naukri.
            </p>
          </div>
          <div class="btn-row">
            <button type="button" class="btn btn-sm" (click)="importOpen.set(!importOpen())">
              📥 Import Existing CV
            </button>
            <button type="button" class="btn btn-sm" [disabled]="!selectedCandidateId()" (click)="printPdf()">
              Print / Save PDF
            </button>
            <button
              type="button"
              class="btn btn-sm btn-accent"
              [disabled]="!selectedCandidateId() || saving()"
              (click)="saveMasterCv()"
            >
              {{ saving() ? 'Saving…' : 'Save Master CV' }}
            </button>
          </div>
        </div>

        <div class="top-controls">
          <label class="ctrl-field" style="min-width:250px;flex:1">
            <span>Candidate (1-to-1 Mapped)</span>
            <select
              [ngModel]="selectedCandidateId()"
              (ngModelChange)="onSelectCandidate($event)"
              [disabled]="store.isPersonalUser()"
            >
              <option value="" disabled>Select candidate…</option>
              @for (c of store.students(); track c.id) {
                <option [value]="c.id">{{ c.locked_full_name }} ({{ c.email }})</option>
              }
            </select>
          </label>

          <div class="ctrl-field">
            <span>Candidate Level</span>
            <div class="seg-row">
              <button
                type="button"
                class="seg-btn"
                [class.active]="form().candidateType === 'FRESHER'"
                (click)="setCandidateType('FRESHER')"
              >
                Fresher / Entry-Level
              </button>
              <button
                type="button"
                class="seg-btn"
                [class.active]="form().candidateType === 'EXPERIENCED'"
                (click)="setCandidateType('EXPERIENCED')"
              >
                Experienced
              </button>
            </div>
          </div>

          <div
            class="score-pill"
            [class.score-good]="atsScore() >= 75"
            [class.score-mid]="atsScore() >= 40 && atsScore() < 75"
            [class.score-low]="atsScore() < 40"
            title="Scores this CV 0–100 based on Target Keywords (35 pts), Domain Fit (20 pts), Impact &amp; Metrics (25 pts), Profile (10 pts), and Education (10 pts)."
          >
            <span>ATS Readiness <sup class="help-dot">?</sup></span>
            <strong>{{ atsScore() }} / 100</strong>
          </div>

          @if (form().version > 0) {
            <span class="badge badge-green">Master CV v{{ form().version }}</span>
          } @else {
            <span class="badge badge-amber">Unsaved Draft</span>
          }
        </div>

        @if (selectedCandidateId()) {
          <div class="ats-diag">
            <div class="diag-pills">
              <span class="diag-item" [class.ok]="atsReport().domainPts >= 14">
                Domain Fit: <strong>{{ atsReport().domainPts }}/20</strong>
              </span>
              <span class="diag-item" [class.ok]="atsReport().keywordPts >= 26">
                Keywords: <strong>{{ atsReport().matchedKeywords.length }}/{{ atsReport().targetKeywords.length || skillsList().length }}</strong> ({{ atsReport().keywordPts }}/35)
              </span>
              <span class="diag-item" [class.ok]="atsReport().impactPts >= 18">
                Impact &amp; Bullets: <strong>{{ atsReport().impactPts }}/25</strong>
              </span>
              <span class="diag-item" [class.ok]="atsReport().profilePts + atsReport().eduPts >= 16">
                Profile &amp; Edu: <strong>{{ atsReport().profilePts + atsReport().eduPts }}/20</strong>
              </span>
            </div>
            @if (atsReport().missingKeywords.length) {
              <div class="missing-row">
                <span class="muted" style="font-size:11.5px;font-weight:700">Missing target keywords (click to add):</span>
                @for (kw of atsReport().missingKeywords; track kw) {
                  <button type="button" class="miss-chip" (click)="addMissingKeyword(kw)">+ {{ kw }}</button>
                }
              </div>
            }
          </div>
        }

        @if (importOpen()) {
          <div class="import-box">
            <div class="import-head">
              <strong>Import Existing CV (Preserve &amp; Structure Facts)</strong>
              <label class="btn btn-sm" style="cursor:pointer">
                Upload .txt / .md File
                <input type="file" accept=".txt,.md,.csv" style="display:none" (change)="onFileSelected($event)" />
              </label>
            </div>
            <textarea
              rows="5"
              placeholder="Paste the candidate's existing resume text here — AI will extract exact roles, Month/Year dates, projects, education, and skills without inventing anything..."
              [ngModel]="importText()"
              (ngModelChange)="importText.set($event)"
            ></textarea>
            <div class="btn-row">
              <button type="button" class="btn btn-sm btn-accent" [disabled]="parsing()" (click)="parseExistingCv()">
                {{ parsing() ? 'Parsing Resume…' : '✨ Parse into Structured Master CV' }}
              </button>
              <button type="button" class="btn btn-sm" (click)="importOpen.set(false)">Cancel</button>
            </div>
          </div>
        }

        @if (versions().length) {
          <div class="ver-bar">
            <span class="muted">Previous Master CV versions:</span>
            @for (v of versions(); track v.version) {
              <button type="button" class="ver-chip" (click)="restoreVersion(v)">
                Restore v{{ v.version }} ({{ v.savedAt.slice(0, 10) }})
              </button>
            }
          </div>
        }
      </section>

      @if (loading()) {
        <div class="saas-card muted" style="text-align:center;padding:30px">Loading candidate Master CV…</div>
      } @else if (selectedCandidateId()) {
        <div class="studio-grid">
          <!-- LEFT: STRUCTURED EDITOR -->
          <div class="editor-col">
            <section class="saas-card sec-card">
              <h3>1. Header &amp; Contact</h3>
              <div class="two-col">
                <label class="field">
                  <span>Full Name (Locked)</span>
                  <input type="text" [value]="form().fullName" disabled />
                </label>
                <label class="field">
                  <span>Target Role Headline</span>
                  <input type="text" [ngModel]="form().headline" (ngModelChange)="patchForm({ headline: $event })" placeholder="e.g. Full Stack Engineer | React & Node.js" />
                </label>
                <label class="field">
                  <span>Email</span>
                  <input type="email" [ngModel]="form().email" (ngModelChange)="patchForm({ email: $event })" />
                </label>
                <label class="field">
                  <span>Phone</span>
                  <input type="text" [ngModel]="form().phone" (ngModelChange)="patchForm({ phone: $event })" placeholder="+91 9876543210" />
                </label>
                <label class="field">
                  <span>Current City / Location</span>
                  <input type="text" [ngModel]="form().location" (ngModelChange)="patchForm({ location: $event })" placeholder="Bengaluru, India" />
                </label>
                <label class="field">
                  <span>Notice Period</span>
                  <input type="text" [ngModel]="form().noticePeriod" (ngModelChange)="patchForm({ noticePeriod: $event })" placeholder="Immediate / 30 days" />
                </label>
                @if (form().candidateType === 'EXPERIENCED') {
                  <label class="field">
                    <span>Total Experience</span>
                    <select [ngModel]="form().totalExperienceYears" (ngModelChange)="patchForm({ totalExperienceYears: +$event, candidateType: +$event === 0 ? 'FRESHER' : 'EXPERIENCED' })">
                      @for (opt of expDropdownOptions; track opt.value) {
                        <option [ngValue]="opt.value">{{ opt.label }}</option>
                      }
                    </select>
                  </label>
                  <label class="field">
                    <span>Current / Expected CTC</span>
                    <div class="inline-pair">
                      <input type="text" [ngModel]="form().currentCtc" (ngModelChange)="patchForm({ currentCtc: $event })" placeholder="Current (e.g. 18 LPA)" />
                      <input type="text" [ngModel]="form().expectedCtc" (ngModelChange)="patchForm({ expectedCtc: $event })" placeholder="Expected (e.g. 26 LPA)" />
                    </div>
                  </label>
                }
                <label class="field">
                  <span>LinkedIn URL</span>
                  <input type="url" [ngModel]="form().linkedinUrl" (ngModelChange)="patchForm({ linkedinUrl: $event })" placeholder="https://linkedin.com/in/..." />
                </label>
                <label class="field">
                  <span>GitHub / Portfolio URL</span>
                  <input type="url" [ngModel]="form().githubUrl" (ngModelChange)="patchForm({ githubUrl: $event })" placeholder="https://github.com/..." />
                </label>
              </div>
            </section>

            <section class="saas-card sec-card">
              <div class="sec-head">
                <h3>2. Professional Summary &amp; Core Skills</h3>
              </div>
              <label class="field">
                <div class="field-top">
                  <span>Summary (2–4 crisp ATS lines)</span>
                  <button
                    type="button"
                    class="btn btn-sm btn-ai"
                    [disabled]="aiBusy() === 'summary'"
                    (click)="runAiSummary()"
                  >
                    {{ aiBusy() === 'summary' ? 'Writing…' : '✨ AI Summary' }}
                  </button>
                </div>
                <textarea rows="3" [ngModel]="form().summary" (ngModelChange)="patchForm({ summary: $event })"></textarea>
              </label>
              <label class="field">
                <div class="field-top">
                  <span>Core Skills (comma-separated)</span>
                  <button
                    type="button"
                    class="btn btn-sm btn-ai"
                    [disabled]="aiBusy() === 'skills'"
                    (click)="runAiSkills()"
                  >
                    {{ aiBusy() === 'skills' ? 'Suggesting…' : '✨ AI Skills' }}
                  </button>
                </div>
                <input type="text" [ngModel]="form().skillsText" (ngModelChange)="patchForm({ skillsText: $event })" placeholder="TypeScript, Angular, Node.js, PostgreSQL, AWS, Docker" />
              </label>
            </section>

            <section class="saas-card sec-card">
              <div class="sec-head">
                <h3>{{ form().candidateType === 'FRESHER' ? '3. Internships / Training (Optional)' : '3. Professional Experience (Month & Year)' }}</h3>
                <button type="button" class="btn btn-sm" (click)="addExperience()">+ Add Role</button>
              </div>
              @for (exp of form().experience; track $index; let i = $index) {
                <div class="sub-box">
                  <div class="sub-head">
                    <strong>Role #{{ i + 1 }}</strong>
                    <div class="btn-row">
                      <button
                        type="button"
                        class="btn btn-sm btn-ai"
                        [disabled]="aiBusy() === 'role:' + i"
                        (click)="runAiRole(i)"
                      >
                        {{ aiBusy() === 'role:' + i ? 'Writing…' : '✨ AI Role Bullets' }}
                      </button>
                      <button type="button" class="btn btn-sm btn-danger" (click)="removeExperience(i)">Remove</button>
                    </div>
                  </div>
                  <div class="two-col">
                    <input type="text" placeholder="Job Title / Intern Role" [ngModel]="exp.role" (ngModelChange)="updateExp(i, { role: $event })" />
                    <input type="text" placeholder="Company / Organization" [ngModel]="exp.company" (ngModelChange)="updateExp(i, { company: $event })" />
                    <div class="date-row">
                      <select [ngModel]="exp.startMonth" (ngModelChange)="updateExp(i, { startMonth: $event })">
                        @for (m of months; track m) { <option [value]="m">{{ m }}</option> }
                      </select>
                      <input type="text" maxlength="4" placeholder="YYYY" [ngModel]="exp.startYear" (ngModelChange)="updateExp(i, { startYear: $event })" />
                      <span class="muted">to</span>
                      @if (!exp.current) {
                        <select [ngModel]="exp.endMonth" (ngModelChange)="updateExp(i, { endMonth: $event })">
                          @for (m of months; track m) { <option [value]="m">{{ m }}</option> }
                        </select>
                        <input type="text" maxlength="4" placeholder="YYYY" [ngModel]="exp.endYear" (ngModelChange)="updateExp(i, { endYear: $event })" />
                      } @else {
                        <span class="badge badge-green">Present</span>
                      }
                      <label class="chk-inline">
                        <input type="checkbox" [ngModel]="exp.current" (ngModelChange)="updateExp(i, { current: $event })" />
                        <span>Current</span>
                      </label>
                    </div>
                    <input type="text" placeholder="Location (e.g. Hyderabad)" [ngModel]="exp.location" (ngModelChange)="updateExp(i, { location: $event })" />
                  </div>
                  <textarea
                    rows="3"
                    placeholder="One measurable achievement bullet per line (e.g. Reduced API latency by 35% across 40k+ users)..."
                    [ngModel]="exp.bulletsText"
                    (ngModelChange)="updateExp(i, { bulletsText: $event })"
                  ></textarea>
                </div>
              } @empty {
                <div class="muted">No roles added yet. Click <strong>+ Add Role</strong> to add work experience or internships.</div>
              }
            </section>

            <section class="saas-card sec-card">
              <div class="sec-head">
                <h3>{{ form().candidateType === 'FRESHER' ? '4. Academic & Capstone Projects' : '4. Key Projects' }}</h3>
                <button type="button" class="btn btn-sm" (click)="addProject()">+ Add Project</button>
              </div>
              @for (p of form().projects; track $index; let i = $index) {
                <div class="sub-box">
                  <div class="sub-head">
                    <strong>Project #{{ i + 1 }}</strong>
                    <div class="btn-row">
                      <button
                        type="button"
                        class="btn btn-sm btn-ai"
                        [disabled]="aiBusy() === 'project:' + i"
                        (click)="runAiProject(i)"
                      >
                        {{ aiBusy() === 'project:' + i ? 'Writing…' : '✨ AI Project Description' }}
                      </button>
                      <button type="button" class="btn btn-sm btn-danger" (click)="removeProject(i)">Remove</button>
                    </div>
                  </div>
                  <div class="two-col">
                    <input type="text" placeholder="Project Name" [ngModel]="p.name" (ngModelChange)="updateProject(i, { name: $event })" />
                    <input type="text" placeholder="Tech Stack (e.g. React, Node.js, PostgreSQL)" [ngModel]="p.techStack" (ngModelChange)="updateProject(i, { techStack: $event })" />
                  </div>
                  <textarea
                    rows="2"
                    placeholder="One bullet per line describing architecture, features, or measurable outcome..."
                    [ngModel]="p.bulletsText"
                    (ngModelChange)="updateProject(i, { bulletsText: $event })"
                  ></textarea>
                </div>
              } @empty {
                <div class="muted">Click <strong>+ Add Project</strong> — especially important for Freshers!</div>
              }
            </section>

            <section class="saas-card sec-card">
              <div class="sec-head">
                <h3>5. Education &amp; Certifications</h3>
                <button type="button" class="btn btn-sm" (click)="addEducation()">+ Add Education</button>
              </div>
              @for (ed of form().education; track $index; let i = $index) {
                <div class="sub-box">
                  <div class="sub-head">
                    <strong>Education #{{ i + 1 }}</strong>
                    <button type="button" class="btn btn-sm btn-danger" (click)="removeEducation(i)">Remove</button>
                  </div>
                  <div class="two-col">
                    <input type="text" placeholder="Degree (e.g. B.Tech / B.E. / MCA)" [ngModel]="ed.degree" (ngModelChange)="updateEdu(i, { degree: $event })" />
                    <input type="text" placeholder="Stream / Branch (e.g. Computer Science)" [ngModel]="ed.stream" (ngModelChange)="updateEdu(i, { stream: $event })" />
                    <input type="text" placeholder="College / University Name" [ngModel]="ed.institution" (ngModelChange)="updateEdu(i, { institution: $event })" />
                    <div class="inline-pair">
                      <input type="text" placeholder="Year (e.g. 2025)" [ngModel]="ed.year" (ngModelChange)="updateEdu(i, { year: $event })" />
                      <input type="text" placeholder="CGPA / %" [ngModel]="ed.score" (ngModelChange)="updateEdu(i, { score: $event })" />
                    </div>
                  </div>
                </div>
              } @empty {
                <div class="muted">Click <strong>+ Add Education</strong> to include degree, stream, college, and passing year.</div>
              }
              <label class="field" style="margin-top:6px">
                <span>Certifications (comma-separated)</span>
                <input type="text" [ngModel]="form().certificationsText" (ngModelChange)="patchForm({ certificationsText: $event })" placeholder="AWS Solutions Architect, PMP, ITIL V4" />
              </label>
            </section>
          </div>

          <!-- RIGHT: LIVE ATS-SAFE RESUME PREVIEW -->
          <div class="preview-col">
            <div class="saas-card preview-shell">
              <div class="preview-top">
                <strong>Live ATS-Safe Preview</strong>
                <span class="badge badge-slate">
                  {{ form().candidateType === 'FRESHER' ? 'Fresher Layout' : 'Experienced Layout' }}
                </span>
              </div>

              <div class="tpl-picker">
                @for (t of templates; track t.id) {
                  <button
                    type="button"
                    class="tpl-card"
                    [class.active]="form().templateId === t.id"
                    (click)="patchForm({ templateId: t.id })"
                  >
                    <span class="tpl-dot" [style.background]="t.swatch"></span>
                    <span class="tpl-info">
                      <strong>{{ t.name }}</strong>
                      <small>{{ t.tag }}</small>
                    </span>
                  </button>
                }
              </div>

              <div class="ats-paper" [innerHTML]="previewHtml()"></div>
            </div>
          </div>
        </div>
      }
    </div>
  `,
  styles: [`
    .studio-stack { display: flex; flex-direction: column; gap: 16px; }
    .head-row { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: flex-start; gap: 12px; padding-bottom: 14px; border-bottom: 1px solid #e2e8f0; margin-bottom: 14px; }
    .head-row h2 { margin: 0; font-size: 16px; color: #0f172a; }
    .head-row p { margin: 3px 0 0; font-size: 12.5px; }
    .btn-row { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
    .btn-danger { border-color: #fca5a5; color: #dc2626; background: #fef2f2; }
    .btn-ai { border-color: #fed7aa; background: #fff7ed; color: #c2410c; font-weight: 600; }
    .btn-ai:hover:not(:disabled) { background: #ffedd5; border-color: #fb923c; }
    .field-top { display: flex; justify-content: space-between; align-items: center; gap: 8px; }
    .tpl-picker { display: grid; grid-template-columns: repeat(auto-fit, minmax(120px, 1fr)); gap: 7px; }
    .tpl-card { display: flex; align-items: center; gap: 8px; text-align: left; padding: 7px 9px; border-radius: 9px; border: 1px solid #cbd5e1; background: #f8fafc; cursor: pointer; transition: all 0.14s ease; }
    .tpl-card:hover { border-color: #94a3b8; background: #fff; }
    .tpl-card.active { border-color: #ea580c; background: #fff7ed; box-shadow: 0 0 0 2px rgba(234,88,12,0.14); }
    .tpl-dot { width: 12px; height: 28px; border-radius: 4px; flex-shrink: 0; }
    .tpl-info { display: flex; flex-direction: column; line-height: 1.2; }
    .tpl-info strong { font-size: 11.5px; color: #0f172a; }
    .tpl-info small { font-size: 10px; color: #64748b; }
    .top-controls { display: flex; flex-wrap: wrap; align-items: flex-end; gap: 12px; }
    .ctrl-field { display: flex; flex-direction: column; gap: 4px; font-size: 11.5px; font-weight: 600; color: #475569; }
    .seg-row { display: inline-flex; border: 1px solid #cbd5e1; border-radius: 8px; overflow: hidden; }
    .seg-btn { border: none; background: #f8fafc; color: #475569; padding: 7px 12px; font-size: 12px; font-weight: 600; cursor: pointer; }
    .seg-btn.active { background: #0071e3; color: #fff; }
    .score-pill { display: inline-flex; align-items: center; gap: 8px; padding: 6px 12px; border-radius: 8px; font-size: 12px; border: 1px solid #cbd5e1; background: #f8fafc; }
    .score-pill.score-good { background: #ecfdf5; border-color: #a7f3d0; color: #047857; }
    .score-pill.score-mid { background: #fffbeb; border-color: #fde68a; color: #b45309; }
    .score-pill.score-low { background: #fef2f2; border-color: #fecaca; color: #b91c1c; }
    .ats-diag { margin-top: 12px; padding: 10px 12px; border-radius: 10px; background: #f8fafc; border: 1px solid #e2e8f0; display: flex; flex-direction: column; gap: 8px; }
    .diag-pills { display: flex; flex-wrap: wrap; gap: 8px; }
    .diag-item { font-size: 11.5px; padding: 3px 10px; border-radius: 999px; background: #fffbeb; border: 1px solid #fde68a; color: #92400e; }
    .diag-item.ok { background: #ecfdf5; border-color: #a7f3d0; color: #065f46; }
    .missing-row { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
    .miss-chip { border: 1px solid #fca5a5; background: #fef2f2; color: #b91c1c; border-radius: 999px; padding: 2px 9px; font-size: 11px; font-weight: 700; cursor: pointer; font-family: inherit; }
    .miss-chip:hover { background: #dc2626; color: #fff; border-color: #dc2626; }
    .help-dot { display: inline-grid; place-items: center; width: 14px; height: 14px; border-radius: 999px; background: rgba(15, 23, 42, 0.12); color: inherit; font-size: 9.5px; font-weight: 800; cursor: help; margin-left: 2px; }
    .import-box { margin-top: 12px; padding: 12px; background: #f8fafc; border: 1px solid #bfdbfe; border-radius: 10px; display: flex; flex-direction: column; gap: 8px; }
    .import-head { display: flex; justify-content: space-between; align-items: center; gap: 8px; font-size: 12.5px; }
    .ver-bar { margin-top: 10px; display: flex; flex-wrap: wrap; gap: 6px; align-items: center; font-size: 12px; }
    .ver-chip { border: 1px solid #cbd5e1; background: #fff; color: #334155; border-radius: 999px; padding: 3px 10px; font-size: 11.5px; font-weight: 600; cursor: pointer; }
    .ver-chip:hover { border-color: #ea580c; color: #c2410c; }
    .studio-grid { display: grid; grid-template-columns: minmax(0, 1.15fr) minmax(0, 0.95fr); gap: 16px; align-items: start; }
    @media (max-width: 1080px) { .studio-grid { grid-template-columns: 1fr; } }
    .editor-col { display: flex; flex-direction: column; gap: 14px; }
    .sec-card { display: flex; flex-direction: column; gap: 10px; }
    .sec-card h3 { margin: 0; font-size: 14px; color: #0f172a; }
    .sec-head { display: flex; justify-content: space-between; align-items: center; gap: 8px; }
    .two-col { display: grid; grid-template-columns: repeat(auto-fit, minmax(190px, 1fr)); gap: 10px; }
    .field { display: flex; flex-direction: column; gap: 4px; font-size: 12px; font-weight: 600; color: #334155; }
    .field input, .field textarea, .field select { width: 100%; }
    .inline-pair { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; }
    .sub-box { background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 9px; padding: 11px; display: flex; flex-direction: column; gap: 8px; }
    .sub-head { display: flex; justify-content: space-between; align-items: center; font-size: 12.5px; }
    .date-row { display: flex; flex-wrap: wrap; align-items: center; gap: 5px; }
    .date-row select { width: 78px; padding: 5px 24px 5px 7px; font-size: 12px; }
    .date-row input[type="text"] { width: 62px; padding: 5px 7px; font-size: 12px; }
    .chk-inline { display: inline-flex; align-items: center; gap: 4px; font-size: 11.5px; font-weight: 600; color: #334155; cursor: pointer; }
    .preview-col { position: sticky; top: 16px; }
    .preview-shell { display: flex; flex-direction: column; gap: 10px; }
    .preview-top { display: flex; justify-content: space-between; align-items: center; gap: 8px; font-size: 13px; }
    .ats-paper { background: #fff; border: 1px solid #cbd5e1; border-radius: 8px; padding: 22px 24px; font-size: 12.5px; line-height: 1.48; color: #0f172a; max-height: 78vh; overflow-y: auto; }
  `],
})
export class CvStudioMfeComponent implements OnInit {
  readonly store = inject(InstituteStore);
  private readonly route = inject(ActivatedRoute);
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
  readonly months = MONTHS;

  readonly selectedCandidateId = signal('');
  readonly loading = signal(false);
  readonly saving = signal(false);
  readonly importOpen = signal(false);
  readonly importText = signal('');
  readonly parsing = signal(false);
  readonly aiBusy = signal<string | null>(null);
  readonly versions = signal<CvVersionItem[]>([]);

  readonly templates: Array<{ id: CvTemplateId; name: string; tag: string; swatch: string }> = [
    { id: 'executive', name: 'Executive', tag: 'Navy Classic', swatch: '#0f172a' },
    { id: 'modern', name: 'Modern Indigo', tag: 'Banner + Chips', swatch: '#2563eb' },
    { id: 'minimal', name: 'FAANG Minimal', tag: 'Monochrome', swatch: '#334155' },
    { id: 'emerald', name: 'Emerald Tech', tag: 'Accent Rail', swatch: '#059669' },
    { id: 'twocol', name: 'Sidebar Split', tag: '2-Column Pro', swatch: '#ea580c' },
  ];

  readonly form = signal<MasterCvForm>({
    candidateType: 'EXPERIENCED',
    templateId: 'executive',
    fullName: '',
    headline: '',
    email: '',
    phone: '',
    location: 'India',
    linkedinUrl: '',
    githubUrl: '',
    portfolioUrl: '',
    totalExperienceYears: 0,
    noticePeriod: '30 days',
    currentCtc: '',
    expectedCtc: '',
    summary: '',
    skillsText: '',
    experience: [],
    projects: [],
    education: [],
    certificationsText: '',
    version: 0,
    updatedAt: null,
  });

  readonly skillsList = computed(() =>
    this.form()
      .skillsText.split(/[,;\n]+/)
      .map((s) => s.trim())
      .filter(Boolean)
  );

  readonly certsList = computed(() =>
    this.form()
      .certificationsText.split(/[,;\n]+/)
      .map((s) => s.trim())
      .filter(Boolean)
  );

  readonly selectedCandidate = computed(() => {
    const cid = this.selectedCandidateId();
    if (!cid) return null;
    if (this.store.isPersonalUser()) return this.store.personalCandidate();
    return this.store.students().find((s) => s.id === cid) || null;
  });

  // Strict 0-100 Domain & Keyword ATS Readiness Engine (zero free baseline points)
  readonly atsReport = computed(() => {
    const cid = this.selectedCandidateId();
    const f = this.form();
    if (!cid) {
      return {
        total: 0,
        profilePts: 0,
        domainPts: 0,
        keywordPts: 0,
        impactPts: 0,
        eduPts: 0,
        targetKeywords: [] as string[],
        matchedKeywords: [] as string[],
        missingKeywords: [] as string[],
      };
    }

    const cand = this.selectedCandidate();
    const targetRoles = (cand?.target_roles || []).map((r) => r.trim()).filter(Boolean);
    const targetKeywords = (cand?.approved_keywords || []).map((k) => k.trim()).filter(Boolean);

    // Build searchable CV corpus + separate "proven in work/projects" corpus
    const expText = f.experience.map((e) => `${e.role} ${e.company} ${e.bulletsText}`).join(' ');
    const projText = f.projects.map((p) => `${p.name} ${p.techStack} ${p.bulletsText}`).join(' ');
    const proofCorpus = `${expText} ${projText}`.toLowerCase();
    const corpus = `${f.headline} ${f.summary} ${f.skillsText} ${expText} ${projText} ${f.certificationsText}`.toLowerCase();

    const validProjs = f.projects.filter((p) => p.name.trim() && p.bulletsText.trim().length >= 30);
    const validExp = f.experience.filter((e) => e.role.trim() && e.company.trim() && e.bulletsText.trim().length >= 30);
    const hasWorkProof = f.candidateType === 'FRESHER' ? validProjs.length > 0 : validExp.length > 0;
    const hasEdu = f.education.some((e) => e.degree.trim() && e.institution.trim());
    const isAutoTemplateSummary = /^motivated graduate targeting /i.test(f.summary.trim());

    // 1. Contact & Profile Identity (10 pts)
    let profilePts = 0;
    if (f.fullName.trim().length >= 2) profilePts += 2;
    if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(f.email.trim())) profilePts += 2;
    if (f.phone.trim().length >= 7) profilePts += 2;
    if (f.location.trim().length >= 2) profilePts += 2;
    if (f.linkedinUrl.trim() || f.githubUrl.trim() || f.portfolioUrl.trim()) profilePts += 2;

    // 2. Domain & Target Role Alignment (20 pts — requires non-template summary + work/project proof for full score)
    let domainPts = 0;
    const roleTerms = targetRoles
      .join(' ')
      .toLowerCase()
      .split(/[^a-z0-9+#.]+/)
      .filter((t) => t.length >= 2 && !['and', 'the', 'for', 'with', 'senior', 'junior'].includes(t));
    const headSum = `${f.headline} ${f.summary}`.toLowerCase();
    if (f.headline.trim().length >= 6) domainPts += 4;
    if (f.summary.trim().length >= 80 && !isAutoTemplateSummary) domainPts += 6;
    else if (f.summary.trim().length >= 40) domainPts += 2;
    if (roleTerms.length > 0) {
      const matchedInProof = roleTerms.filter((t) => proofCorpus.includes(t)).length;
      const matchedInHead = roleTerms.filter((t) => headSum.includes(t)).length;
      domainPts += Math.round((matchedInHead / roleTerms.length) * 4);
      if (hasWorkProof) domainPts += Math.round((matchedInProof / roleTerms.length) * 6);
    } else if (hasWorkProof && f.headline.trim().length >= 6) {
      domainPts += 6;
    }

    // 3. Target Keywords & Skill Density (35 pts — listing in Skills = up to 12 pts; proving in Projects/Experience = up to 23 pts)
    let keywordPts = 0;
    const matchedKeywords: string[] = [];
    const missingKeywords: string[] = [];
    if (targetKeywords.length > 0) {
      let provenCount = 0;
      for (const kw of targetKeywords) {
        const kwLow = kw.toLowerCase();
        if (corpus.includes(kwLow)) {
          matchedKeywords.push(kw);
          if (proofCorpus.includes(kwLow)) provenCount += 1;
        } else {
          missingKeywords.push(kw);
        }
      }
      const listedPts = Math.round((matchedKeywords.length / targetKeywords.length) * 10);
      const provenPts = hasWorkProof ? Math.round((provenCount / targetKeywords.length) * 20) : 0;
      const breadthPts = this.skillsList().length >= 6 ? 5 : this.skillsList().length >= 4 ? 2 : 0;
      keywordPts = listedPts + provenPts + breadthPts;
    } else {
      const skCount = this.skillsList().length;
      const listedPts = skCount >= 6 ? 12 : skCount >= 3 ? 6 : 0;
      const provenPts = hasWorkProof ? Math.min(23, this.skillsList().filter((s) => proofCorpus.includes(s.toLowerCase())).length * 4) : 0;
      keywordPts = listedPts + provenPts;
    }

    // 4. Experience / Projects + Quantified Impact (25 pts)
    let impactPts = 0;
    const hasMetrics = /\b\d+(\.\d+)?\s*(%|x|ms|s|k|m|\+|users|hrs|days|lpa)\b/i.test(proofCorpus);
    const hasActionVerb = /\b(built|designed|deployed|automated|reduced|improved|led|architected|engineered|scaled|implemented|optimized)\b/i.test(proofCorpus);
    if (f.candidateType === 'FRESHER') {
      if (validProjs.length >= 2) impactPts += 15;
      else if (validProjs.length === 1) impactPts += 10;
    } else {
      if (validExp.length >= 2) impactPts += 15;
      else if (validExp.length === 1) impactPts += 10;
    }
    if (impactPts > 0) {
      if (hasActionVerb) impactPts += 5;
      if (hasMetrics) impactPts += 5;
    }

    // 5. Education & Hygiene (10 pts)
    const eduPts = hasEdu ? 10 : 0;

    let total = Math.min(100, profilePts + domainPts + keywordPts + impactPts + eduPts);
    // Strict ATS Reality Cap: a CV with zero Projects/Experience cannot pass ATS screening (>25)
    if (!hasWorkProof) {
      total = Math.min(total, hasEdu ? 32 : 25);
    }
    return { total, profilePts, domainPts, keywordPts, impactPts, eduPts, targetKeywords, matchedKeywords, missingKeywords };
  });

  readonly atsScore = computed(() => this.atsReport().total);

  addMissingKeyword(kw: string): void {
    const cur = this.skillsList();
    if (cur.some((s) => s.toLowerCase() === kw.toLowerCase())) return;
    this.patchForm({ skillsText: [...cur, kw].join(', ') });
  }

  readonly previewHtml = computed(() => this.renderAtsHtml(this.form()));

  ngOnInit(): void {
    const requestedId = this.route.snapshot.queryParamMap.get('candidateId') || '';
    const initial = this.store.isPersonalUser()
      ? this.store.personalCandidate()?.id || ''
      : requestedId || this.store.students()[0]?.id || '';
    if (initial) {
      this.onSelectCandidate(initial);
    }
  }

  patchForm(patch: Partial<MasterCvForm>): void {
    this.form.update((cur) => ({ ...cur, ...patch }));
  }

  setCandidateType(type: 'FRESHER' | 'EXPERIENCED'): void {
    this.patchForm({
      candidateType: type,
      totalExperienceYears: type === 'FRESHER' ? 0 : Math.max(1, this.form().totalExperienceYears || 2),
      noticePeriod: type === 'FRESHER' ? 'Immediate' : this.form().noticePeriod || '30 days',
    });
  }

  async onSelectCandidate(candId: string): Promise<void> {
    this.selectedCandidateId.set(candId);
    if (!candId) return;
    this.loading.set(true);
    try {
      const res = await this.store.api<{
        ok: boolean;
        masterCv: Record<string, unknown>;
        versions: CvVersionItem[];
      }>(`/api/extension/cv/${encodeURIComponent(candId)}`);
      this.hydrateFromPayload(res.masterCv);
      this.versions.set(res.versions || []);
    } catch (err) {
      this.store.showToast(err instanceof Error ? err.message : 'Failed to load candidate CV');
    } finally {
      this.loading.set(false);
    }
  }

  private hydrateFromPayload(raw: Record<string, unknown>): void {
    const expRaw = Array.isArray(raw['experience']) ? (raw['experience'] as Array<Record<string, unknown>>) : [];
    const projRaw = Array.isArray(raw['projects']) ? (raw['projects'] as Array<Record<string, unknown>>) : [];
    const eduRaw = Array.isArray(raw['education']) ? (raw['education'] as Array<Record<string, unknown>>) : [];
    const skillsRaw = Array.isArray(raw['skills']) ? (raw['skills'] as string[]) : [];
    const certsRaw = Array.isArray(raw['certifications']) ? (raw['certifications'] as string[]) : [];

    const validTpls: CvTemplateId[] = ['executive', 'modern', 'minimal', 'emerald', 'twocol'];
    const tplRaw = String(raw['templateId'] || 'executive') as CvTemplateId;

    this.form.set({
      candidateType: raw['candidateType'] === 'FRESHER' ? 'FRESHER' : 'EXPERIENCED',
      templateId: validTpls.includes(tplRaw) ? tplRaw : 'executive',
      fullName: String(raw['fullName'] || ''),
      headline: String(raw['headline'] || ''),
      email: String(raw['email'] || ''),
      phone: String(raw['phone'] || ''),
      location: String(raw['location'] || 'India'),
      linkedinUrl: String(raw['linkedinUrl'] || ''),
      githubUrl: String(raw['githubUrl'] || ''),
      portfolioUrl: String(raw['portfolioUrl'] || ''),
      totalExperienceYears: Number(raw['totalExperienceYears'] || 0),
      noticePeriod: String(raw['noticePeriod'] || '30 days'),
      currentCtc: String(raw['currentCtc'] || ''),
      expectedCtc: String(raw['expectedCtc'] || ''),
      summary: String(raw['summary'] || ''),
      skillsText: skillsRaw.join(', '),
      experience: expRaw.map((e) => ({
        role: String(e['role'] || ''),
        company: String(e['company'] || ''),
        startMonth: String(e['startMonth'] || 'Jan'),
        startYear: String(e['startYear'] || '2022'),
        endMonth: String(e['endMonth'] || 'Dec'),
        endYear: String(e['endYear'] || '2024'),
        current: Boolean(e['current']),
        location: String(e['location'] || ''),
        bulletsText: Array.isArray(e['bullets']) ? (e['bullets'] as string[]).join('\n') : String(e['bulletsText'] || ''),
      })),
      projects: projRaw.map((p) => ({
        name: String(p['name'] || ''),
        techStack: String(p['techStack'] || ''),
        bulletsText: Array.isArray(p['bullets']) ? (p['bullets'] as string[]).join('\n') : String(p['bulletsText'] || ''),
      })),
      education: eduRaw.map((ed) => ({
        degree: String(ed['degree'] || ''),
        stream: String(ed['stream'] || ''),
        institution: String(ed['institution'] || ''),
        year: String(ed['year'] || ''),
        score: String(ed['score'] || ''),
      })),
      certificationsText: certsRaw.join(', '),
      version: Number(raw['version'] || 0),
      updatedAt: raw['updatedAt'] ? String(raw['updatedAt']) : null,
    });
  }

  addExperience(): void {
    this.form.update((f) => ({
      ...f,
      experience: [
        ...f.experience,
        { role: '', company: '', startMonth: 'Jan', startYear: '2023', endMonth: 'Dec', endYear: '2025', current: true, location: f.location, bulletsText: '' },
      ],
    }));
  }
  updateExp(idx: number, patch: Partial<ExperienceItem>): void {
    this.form.update((f) => ({
      ...f,
      experience: f.experience.map((e, i) => (i === idx ? { ...e, ...patch } : e)),
    }));
  }
  removeExperience(idx: number): void {
    this.form.update((f) => ({ ...f, experience: f.experience.filter((_, i) => i !== idx) }));
  }

  addProject(): void {
    this.form.update((f) => ({
      ...f,
      projects: [...f.projects, { name: '', techStack: '', bulletsText: '' }],
    }));
  }
  updateProject(idx: number, patch: Partial<ProjectItem>): void {
    this.form.update((f) => ({
      ...f,
      projects: f.projects.map((p, i) => (i === idx ? { ...p, ...patch } : p)),
    }));
  }
  removeProject(idx: number): void {
    this.form.update((f) => ({ ...f, projects: f.projects.filter((_, i) => i !== idx) }));
  }

  addEducation(): void {
    this.form.update((f) => ({
      ...f,
      education: [...f.education, { degree: 'B.Tech', stream: 'Computer Science', institution: '', year: '2025', score: '' }],
    }));
  }
  updateEdu(idx: number, patch: Partial<EducationItem>): void {
    this.form.update((f) => ({
      ...f,
      education: f.education.map((e, i) => (i === idx ? { ...e, ...patch } : e)),
    }));
  }
  removeEducation(idx: number): void {
    this.form.update((f) => ({ ...f, education: f.education.filter((_, i) => i !== idx) }));
  }

  onFileSelected(ev: Event): void {
    const input = ev.target as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      this.importText.set(String(reader.result || ''));
    };
    reader.readAsText(file);
  }

  async parseExistingCv(): Promise<void> {
    const cid = this.selectedCandidateId();
    if (!cid || this.importText().trim().length < 30) {
      return this.store.showToast('Paste at least 30 characters of resume text first.');
    }
    this.parsing.set(true);
    try {
      const res = await this.store.api<{ ok: boolean; parsed: Record<string, unknown> }>(
        `/api/extension/cv/${encodeURIComponent(cid)}/parse`,
        { method: 'POST', body: JSON.stringify({ rawText: this.importText().trim() }) }
      );
      this.hydrateFromPayload({ ...res.parsed, version: this.form().version });
      this.importOpen.set(false);
      this.importText.set('');
      this.store.showToast('Existing CV parsed into structured Master CV — review & click Save Master CV.');
    } catch (err) {
      this.store.showToast(err instanceof Error ? err.message : 'CV parsing failed');
    } finally {
      this.parsing.set(false);
    }
  }

  restoreVersion(v: CvVersionItem): void {
    if (!v.snapshot) return;
    this.hydrateFromPayload(v.snapshot);
    this.store.showToast(`Loaded v${v.version} into editor — click Save Master CV to restore.`);
  }

  async saveMasterCv(): Promise<void> {
    const cid = this.selectedCandidateId();
    if (!cid) return;
    const f = this.form();
    const payload = {
      candidateType: f.candidateType,
      templateId: f.templateId,
      fullName: f.fullName,
      headline: f.headline.trim(),
      email: f.email.trim(),
      phone: f.phone.trim(),
      location: f.location.trim(),
      linkedinUrl: f.linkedinUrl.trim(),
      githubUrl: f.githubUrl.trim(),
      portfolioUrl: f.portfolioUrl.trim(),
      totalExperienceYears: Number(f.totalExperienceYears) || 0,
      noticePeriod: f.noticePeriod.trim(),
      currentCtc: f.currentCtc.trim(),
      expectedCtc: f.expectedCtc.trim(),
      summary: f.summary.trim(),
      skills: this.skillsList(),
      experience: f.experience.map((e) => ({
        role: e.role.trim(),
        company: e.company.trim(),
        startMonth: e.startMonth,
        startYear: e.startYear.trim(),
        endMonth: e.endMonth,
        endYear: e.endYear.trim(),
        current: e.current,
        location: e.location.trim(),
        bullets: e.bulletsText.split('\n').map((x) => x.trim()).filter(Boolean),
      })),
      projects: f.projects.map((p) => ({
        name: p.name.trim(),
        techStack: p.techStack.trim(),
        bullets: p.bulletsText.split('\n').map((x) => x.trim()).filter(Boolean),
      })),
      education: f.education.map((ed) => ({
        degree: ed.degree.trim(),
        stream: ed.stream.trim(),
        institution: ed.institution.trim(),
        year: ed.year.trim(),
        score: ed.score.trim(),
      })),
      certifications: this.certsList(),
    };

    this.saving.set(true);
    try {
      const res = await this.store.api<{
        ok: boolean;
        version: number;
        masterCv: Record<string, unknown>;
        versions: CvVersionItem[];
      }>(`/api/extension/cv/${encodeURIComponent(cid)}/save`, {
        method: 'POST',
        body: JSON.stringify({
          masterCv: payload,
          renderedHtml: this.previewHtml(),
          atsScore: this.atsScore(),
        }),
      });
      this.patchForm({ version: res.version, updatedAt: new Date().toISOString() });
      this.versions.set(res.versions || []);
      this.store.showToast(`Saved Master CV v${res.version} for ${f.fullName}!`);
      await this.store.refreshOverview();
    } catch (err) {
      this.store.showToast(err instanceof Error ? err.message : 'Failed to save Master CV');
    } finally {
      this.saving.set(false);
    }
  }

  async runAiSummary(): Promise<void> {
    const cid = this.selectedCandidateId();
    if (!cid) return;
    this.aiBusy.set('summary');
    try {
      const f = this.form();
      const res = await this.store.api<{ ok: boolean; summary?: string }>(
        `/api/extension/cv/${encodeURIComponent(cid)}/ai-assist`,
        {
          method: 'POST',
          body: JSON.stringify({
            section: 'summary',
            candidateType: f.candidateType,
            headline: f.headline,
            location: f.location,
            totalExperienceYears: f.totalExperienceYears,
            skills: this.skillsList(),
            existingText: f.summary,
          }),
        }
      );
      if (res.summary) {
        this.patchForm({ summary: res.summary });
        this.store.showToast('AI Professional Summary generated!');
      }
    } catch (err) {
      this.store.showToast(err instanceof Error ? err.message : 'AI Summary failed');
    } finally {
      this.aiBusy.set(null);
    }
  }

  async runAiSkills(): Promise<void> {
    const cid = this.selectedCandidateId();
    if (!cid) return;
    this.aiBusy.set('skills');
    try {
      const f = this.form();
      const res = await this.store.api<{ ok: boolean; skills?: string[] }>(
        `/api/extension/cv/${encodeURIComponent(cid)}/ai-assist`,
        {
          method: 'POST',
          body: JSON.stringify({
            section: 'skills',
            candidateType: f.candidateType,
            headline: f.headline,
            skills: this.skillsList(),
          }),
        }
      );
      if (Array.isArray(res.skills) && res.skills.length) {
        const merged = Array.from(new Set([...this.skillsList(), ...res.skills]));
        this.patchForm({ skillsText: merged.join(', ') });
        this.store.showToast(`Suggested ${res.skills.length} ATS core skills!`);
      }
    } catch (err) {
      this.store.showToast(err instanceof Error ? err.message : 'AI Skills failed');
    } finally {
      this.aiBusy.set(null);
    }
  }

  async runAiRole(idx: number): Promise<void> {
    const cid = this.selectedCandidateId();
    const exp = this.form().experience[idx];
    if (!cid || !exp) return;
    this.aiBusy.set(`role:${idx}`);
    try {
      const f = this.form();
      const res = await this.store.api<{ ok: boolean; bullets?: string[] }>(
        `/api/extension/cv/${encodeURIComponent(cid)}/ai-assist`,
        {
          method: 'POST',
          body: JSON.stringify({
            section: 'role',
            candidateType: f.candidateType,
            headline: f.headline,
            role: exp.role || f.headline,
            company: exp.company,
            skills: this.skillsList(),
            existingText: exp.bulletsText,
          }),
        }
      );
      if (Array.isArray(res.bullets) && res.bullets.length) {
        this.updateExp(idx, { bulletsText: res.bullets.join('\n') });
        this.store.showToast('AI role achievement bullets generated!');
      }
    } catch (err) {
      this.store.showToast(err instanceof Error ? err.message : 'AI Role Bullets failed');
    } finally {
      this.aiBusy.set(null);
    }
  }

  async runAiProject(idx: number): Promise<void> {
    const cid = this.selectedCandidateId();
    const proj = this.form().projects[idx];
    if (!cid || !proj) return;
    this.aiBusy.set(`project:${idx}`);
    try {
      const f = this.form();
      const res = await this.store.api<{ ok: boolean; bullets?: string[] }>(
        `/api/extension/cv/${encodeURIComponent(cid)}/ai-assist`,
        {
          method: 'POST',
          body: JSON.stringify({
            section: 'project',
            candidateType: f.candidateType,
            headline: f.headline,
            projectName: proj.name,
            techStack: proj.techStack,
            skills: this.skillsList(),
            existingText: proj.bulletsText,
          }),
        }
      );
      if (Array.isArray(res.bullets) && res.bullets.length) {
        this.updateProject(idx, { bulletsText: res.bullets.join('\n') });
        this.store.showToast('AI project description bullets generated!');
      }
    } catch (err) {
      this.store.showToast(err instanceof Error ? err.message : 'AI Project Description failed');
    } finally {
      this.aiBusy.set(null);
    }
  }

  printPdf(): void {
    const win = window.open('', '_blank', 'width=850,height=1000');
    if (!win) return;
    win.document.write(`<!doctype html><html><head><title>${this.esc(this.form().fullName)} — ATS Resume</title><style>body{font-family:Arial,Helvetica,sans-serif;color:#0f172a;padding:28px 36px;line-height:1.45;font-size:12.5px}h1{margin:0 0 4px;font-size:22px}h2{font-size:12px;letter-spacing:.08em;text-transform:uppercase;color:#1e293b;border-bottom:1.5px solid #cbd5e1;padding-bottom:3px;margin:16px 0 8px}ul{margin:4px 0 10px;padding-left:18px}li{margin-bottom:3px}</style></head><body>${this.previewHtml()}</body></html>`);
    win.document.close();
    win.focus();
    setTimeout(() => win.print(), 250);
  }

  private esc(v: string): string {
    return String(v || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
  }

  private renderAtsHtml(f: MasterCvForm): string {
    const tpl = f.templateId || 'executive';
    const contactParts = [f.email, f.phone, f.location, f.linkedinUrl, f.githubUrl]
      .map((x) => x.trim())
      .filter(Boolean)
      .map((x) => this.esc(x));
    const contact = contactParts.join(' &middot; ');

    const accent =
      tpl === 'modern'
        ? '#2563eb'
        : tpl === 'emerald'
          ? '#059669'
          : tpl === 'minimal'
            ? '#111827'
            : tpl === 'twocol'
              ? '#c2410c'
              : '#0f172a';

    const secHeading = (title: string) =>
      tpl === 'emerald'
        ? `<h2 style="font-size:11px;text-transform:uppercase;letter-spacing:.08em;color:#065f46;background:#ecfdf5;border-left:3px solid #059669;padding:4px 8px;margin:14px 0 7px">${title}</h2>`
        : tpl === 'modern'
          ? `<h2 style="font-size:11.5px;text-transform:uppercase;letter-spacing:.07em;color:#1d4ed8;border-bottom:1.5px solid #bfdbfe;padding-bottom:3px;margin:14px 0 7px">${title}</h2>`
          : tpl === 'minimal'
            ? `<h2 style="font-size:11px;text-transform:uppercase;letter-spacing:.1em;color:#111827;border-bottom:1px solid #111827;padding-bottom:2px;margin:13px 0 6px">${title}</h2>`
            : `<h2 style="font-size:11.5px;text-transform:uppercase;letter-spacing:.06em;color:${accent};border-bottom:1.5px solid #cbd5e1;padding-bottom:3px;margin:14px 0 6px">${title}</h2>`;

    const skillsHtml = this.skillsList().length
      ? tpl === 'modern' || tpl === 'emerald'
        ? `<div>${secHeading('Core Skills')}<div style="display:flex;flex-wrap:wrap;gap:5px">${this.skillsList()
            .map(
              (s) =>
                `<span style="display:inline-block;padding:2px 8px;border-radius:999px;font-size:11px;font-weight:600;background:${tpl === 'emerald' ? '#ecfdf5' : '#eff6ff'};color:${tpl === 'emerald' ? '#065f46' : '#1d4ed8'};border:1px solid ${tpl === 'emerald' ? '#a7f3d0' : '#bfdbfe'}">${this.esc(s)}</span>`
            )
            .join('')}</div></div>`
        : `<div>${secHeading('Core Skills')}<p style="margin:0">${this.skillsList().map((s) => `<strong>${this.esc(s)}</strong>`).join(' &middot; ')}</p></div>`
      : '';

    const expHtml = f.experience.length
      ? `<div>${secHeading(f.candidateType === 'FRESHER' ? 'Internships & Training' : 'Professional Experience')}${f.experience
          .map((e) => {
            const dates = `${this.esc(e.startMonth)} ${this.esc(e.startYear)} – ${e.current ? 'Present' : `${this.esc(e.endMonth)} ${this.esc(e.endYear)}`}`;
            const bullets = e.bulletsText
              .split('\n')
              .map((b) => b.trim())
              .filter(Boolean)
              .map((b) => `<li>${this.esc(b)}</li>`)
              .join('');
            return `<div style="margin-bottom:10px"><div style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap"><strong>${this.esc(e.role || 'Role')} — ${this.esc(e.company || 'Company')}</strong><span style="color:#475569;font-size:11.5px">${dates}${e.location ? ` · ${this.esc(e.location)}` : ''}</span></div>${bullets ? `<ul style="margin:4px 0 0;padding-left:18px">${bullets}</ul>` : ''}</div>`;
          })
          .join('')}</div>`
      : '';

    const projHtml = f.projects.length
      ? `<div>${secHeading(f.candidateType === 'FRESHER' ? 'Academic & Capstone Projects' : 'Key Projects')}${f.projects
          .map((p) => {
            const bullets = p.bulletsText
              .split('\n')
              .map((b) => b.trim())
              .filter(Boolean)
              .map((b) => `<li>${this.esc(b)}</li>`)
              .join('');
            return `<div style="margin-bottom:9px"><div><strong>${this.esc(p.name || 'Project')}</strong>${p.techStack ? ` <span style="color:#475569">(${this.esc(p.techStack)})</span>` : ''}</div>${bullets ? `<ul style="margin:4px 0 0;padding-left:18px">${bullets}</ul>` : ''}</div>`;
          })
          .join('')}</div>`
      : '';

    const eduHtml = f.education.length
      ? `<div>${secHeading('Education')}${f.education
          .map(
            (ed) =>
              `<div style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap;margin-bottom:5px"><div><strong>${this.esc(ed.degree)}${ed.stream ? ` — ${this.esc(ed.stream)}` : ''}</strong>, ${this.esc(ed.institution)}</div><span style="color:#475569;font-size:11.5px">${this.esc(ed.year)}${ed.score ? ` · ${this.esc(ed.score)}` : ''}</span></div>`
          )
          .join('')}</div>`
      : '';

    const certHtml = this.certsList().length
      ? `<div>${secHeading('Certifications')}<p style="margin:0">${this.certsList().map((c) => this.esc(c)).join(' &middot; ')}</p></div>`
      : '';

    const summaryHtml = f.summary
      ? `<div>${secHeading('Professional Summary')}<p style="margin:0">${this.esc(f.summary)}</p></div>`
      : '';

    if (tpl === 'twocol') {
      const leftRail = `
        <div style="background:#f8fafc;border-right:1px solid #e2e8f0;padding:14px;display:flex;flex-direction:column;gap:10px">
          <div>
            <div style="font-size:18px;font-weight:800;color:#0f172a;line-height:1.2">${this.esc(f.fullName || 'Candidate Name')}</div>
            <div style="font-size:12px;font-weight:600;color:#c2410c;margin-top:3px">${this.esc(f.headline)}</div>
          </div>
          <div style="font-size:11px;color:#475569;display:flex;flex-direction:column;gap:3px">${contactParts.map((c) => `<div>${c}</div>`).join('')}</div>
          ${skillsHtml}
          ${eduHtml}
          ${certHtml}
        </div>`;
      const rightRail = `
        <div style="padding:14px;display:flex;flex-direction:column;gap:4px">
          ${summaryHtml}
          ${f.candidateType === 'FRESHER' ? `${projHtml}${expHtml}` : `${expHtml}${projHtml}`}
        </div>`;
      return `<div style="display:grid;grid-template-columns:34% 66%;border:1px solid #e2e8f0;border-radius:6px;overflow:hidden">${leftRail}${rightRail}</div>`;
    }

    const headerHtml =
      tpl === 'modern'
        ? `<div style="background:#1e3a8a;color:#fff;padding:14px 16px;border-radius:8px;margin-bottom:12px"><div style="font-size:20px;font-weight:800">${this.esc(f.fullName || 'Candidate Name')}</div><div style="font-size:12.5px;color:#bfdbfe;margin-top:2px;font-weight:600">${this.esc(f.headline)}</div><div style="font-size:11px;color:#e0e7ff;margin-top:5px">${contact}</div></div>`
        : tpl === 'emerald'
          ? `<div style="border-left:4px solid #059669;padding-left:12px;margin-bottom:12px"><div style="font-size:20px;font-weight:800;color:#0f172a">${this.esc(f.fullName || 'Candidate Name')}</div><div style="font-size:13px;font-weight:600;color:#059669;margin-top:2px">${this.esc(f.headline)}</div><div style="font-size:11.5px;color:#475569;margin-top:4px">${contact}</div></div>`
          : tpl === 'minimal'
            ? `<div style="text-align:center;border-bottom:1px solid #111827;padding-bottom:8px;margin-bottom:10px"><div style="font-size:20px;font-weight:700;letter-spacing:.03em;color:#111827">${this.esc(f.fullName || 'Candidate Name')}</div><div style="font-size:12px;color:#374151;margin-top:2px">${this.esc(f.headline)}</div><div style="font-size:11px;color:#4b5563;margin-top:4px">${contact}</div></div>`
            : `<div style="border-bottom:2px solid #0f172a;padding-bottom:8px;margin-bottom:10px"><div style="font-size:20px;font-weight:700;color:#0f172a">${this.esc(f.fullName || 'Candidate Name')}</div><div style="font-size:13px;font-weight:600;color:#1d4ed8;margin-top:2px">${this.esc(f.headline)}</div><div style="font-size:11.5px;color:#475569;margin-top:4px">${contact}</div></div>`;

    const bodySections =
      f.candidateType === 'FRESHER'
        ? [skillsHtml, eduHtml, projHtml, expHtml, certHtml]
        : [skillsHtml, expHtml, projHtml, eduHtml, certHtml];

    return `${headerHtml}${summaryHtml}${bodySections.join('')}`;
  }
}

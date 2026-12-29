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

import { Component, OnInit, computed, effect, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { DomSanitizer, SafeHtml } from '@angular/platform-browser';
import { ActivatedRoute } from '@angular/router';
import { InstituteStore } from '@mfe/shared-api';
import {
  ALL_200_TEMPLATES,
  CURATED_ACCENT_SWATCHES,
  CvTemplatePreset,
  hexToBorderTint,
  hexToSoftTint,
  resolveTemplatePreset,
  sanitizeHexColor,
  shiftHexForGradient,
} from './cv-templates';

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
  url?: string;
  startDate?: string;
  endDate?: string;
  hidden?: boolean;
  align?: 'left' | 'center' | 'right' | 'justify';
  bulletsText: string;
}

interface EducationItem {
  degree: string;
  stream: string;
  institution: string;
  year: string;
  score: string;
}

interface LanguageItem {
  name: string;
  level: number; // 1..5 proficiency dots
}

interface ExtraSectionItem {
  title: string;
  subtitle: string;
  date: string;
  description: string;
}

interface ExtraSection {
  id: string;
  kind: 'interests' | 'courses' | 'awards' | 'organisations' | 'publications' | 'references' | 'declaration' | 'custom';
  title: string;
  items: ExtraSectionItem[];
}

interface AddContentCardSpec {
  key: string;
  title: string;
  description: string;
  icon: string;
  dashed?: boolean;
}

const ADD_CONTENT_CATALOG: AddContentCardSpec[] = [
  { key: 'summary', title: 'Summary', description: 'Add a short summary of your key strengths, experience, and career goals.', icon: 'SM' },
  { key: 'education', title: 'Education', description: 'Add your degrees and schools. Include your focus, honors, or exchange terms.', icon: 'ED' },
  { key: 'experience', title: 'Professional Experience', description: 'Add your professional roles and employer history including internships.', icon: 'EX' },
  { key: 'skills', title: 'Skills', description: 'Add your hard and soft skills that help you stand out from the crowd today.', icon: 'SK' },
  { key: 'languages', title: 'Languages', description: 'Add your languages and proficiency level to show your communication range.', icon: 'LG' },
  { key: 'certificates', title: 'Certificates', description: 'Add your industry certificates or licences. Include issuer and date earned.', icon: 'CT' },
  { key: 'interests', title: 'Interests', description: 'Add relevant personal interests that support your career story and cultural fit.', icon: 'IN' },
  { key: 'projects', title: 'Projects', description: 'Add key projects you participated in and highlight your challenges, role, and impact.', icon: 'PR' },
  { key: 'courses', title: 'Courses', description: 'Add online or in-person courses and trainings you joined and completed.', icon: 'CR' },
  { key: 'awards', title: 'Awards', description: 'Add your awards and recognitions from industry, competitions, or academia.', icon: 'AW' },
  { key: 'organisations', title: 'Organisations', description: 'Add your memberships or volunteering with organisations including your role.', icon: 'OR' },
  { key: 'publications', title: 'Publications', description: 'Add publications, articles, or books you wrote or contributed to.', icon: 'PB' },
  { key: 'references', title: 'References', description: 'Add your references from managers or coworkers, including their contact details.', icon: 'RF' },
  { key: 'declaration', title: 'Declaration', description: 'Add your declaration with date, place, and personal sign-off.', icon: 'DC' },
  { key: 'custom', title: 'Custom', description: 'Add a custom section for anything else, or combine sections cleanly.', icon: '+', dashed: true },
];

type CustomizeSectionId =
  | 'document'
  | 'templates'
  | 'layout'
  | 'font_size'
  | 'spacing'
  | 'entries'
  | 'headings'
  | 'font'
  | 'colors'
  | 'header'
  | 'photo'
  | 'links'
  | 'footer'
  | 'sections';

interface CustomizeConfig {
  docLanguage: 'English (US)' | 'English (UK)' | 'English (IN)';
  dateFormat: 'MMM YYYY' | 'MM/YYYY' | 'YYYY';
  pageFormat: 'A4' | 'Letter';
  sidebarSide: 'left' | 'right';
  sidebarWidthPct: number;
  nameSizePx: number;
  headingSizePx: number;
  entryTitlePx: number;
  entryGapPx: number;
  marginX: number;
  marginY: number;
  datePosition: 'below' | 'right';
  subtitleStyle: 'regular' | 'italic' | 'accent';
  headingStyle: 'auto' | 'shaded' | 'underline' | 'framed' | 'clean_caps';
  headingCaps: 'uppercase' | 'capitalize';
  headingIcons: 'filled' | 'none';
  bodyFont: 'auto' | 'serif' | 'sans' | 'humanist' | 'editorial' | 'mono';
  headingFont: 'auto' | 'serif' | 'sans' | 'humanist' | 'editorial' | 'mono';
  accentOnTitle: boolean;
  accentOnHeadings: boolean;
  accentOnDates: boolean;
  headerAlign: 'left' | 'center';
  contactSep: 'icon' | 'bullet' | 'bar';
  photoShape: 'circle' | 'rounded' | 'square';
  photoSizePx: number;
  photoBorder: 'none' | 'subtle' | 'accent';
  linkUnderline: boolean;
  linkBlue: boolean;
  linkIcon: boolean;
  footerPageNum: boolean;
  footerName: boolean;
  footerEmail: boolean;
  skillsStyle: 'auto' | 'bullets' | 'pills' | 'grid2' | 'grid3' | 'comma';
  langStyle: 'dots' | 'bars' | 'text';
}

const DEFAULT_CUSTOMIZE: CustomizeConfig = {
  docLanguage: 'English (US)',
  dateFormat: 'MMM YYYY',
  pageFormat: 'A4',
  sidebarSide: 'left',
  sidebarWidthPct: 38,
  nameSizePx: 24,
  headingSizePx: 10.5,
  entryTitlePx: 12,
  entryGapPx: 14,
  marginX: 38,
  marginY: 34,
  datePosition: 'below',
  subtitleStyle: 'regular',
  headingStyle: 'auto',
  headingCaps: 'uppercase',
  headingIcons: 'filled',
  bodyFont: 'auto',
  headingFont: 'auto',
  accentOnTitle: true,
  accentOnHeadings: true,
  accentOnDates: false,
  headerAlign: 'left',
  contactSep: 'icon',
  photoShape: 'circle',
  photoSizePx: 108,
  photoBorder: 'subtle',
  linkUnderline: false,
  linkBlue: false,
  linkIcon: true,
  footerPageNum: false,
  footerName: false,
  footerEmail: false,
  skillsStyle: 'auto',
  langStyle: 'dots',
};

type CvTemplateId = string;

interface MasterCvForm {
  candidateType: 'FRESHER' | 'EXPERIENCED';
  templateId: CvTemplateId;
  accentColor: string;
  showPhoto: boolean;
  photoDataUrl: string;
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
  languages: LanguageItem[];
  extraSections: ExtraSection[];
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
      <!-- PERSISTENT FLOWCV-STYLE FLOATING TOP WORKSPACE BAR -->
      <header class="fcv-topbar">
        <div class="fcv-top-left">
          <button
            type="button"
            class="fcv-nav-btn"
            [class.active]="workspaceTab() === 'overview'"
            (click)="workspaceTab.set('overview'); downloadMenuOpen.set(false)"
            title="My Resumes & Saved Versions"
          >
            &#9638; Overview
          </button>
          <span class="fcv-divider"></span>
          <div class="fcv-mode-tabs">
            <button
              type="button"
              class="fcv-tab-btn"
              [class.active]="workspaceTab() === 'content' && previewDocMode() === 'resume'"
              (click)="workspaceTab.set('content'); previewDocMode.set('resume'); downloadMenuOpen.set(false)"
            >
              Content
            </button>
            <button
              type="button"
              class="fcv-tab-btn"
              [class.active]="workspaceTab() === 'customize' && previewDocMode() === 'resume'"
              (click)="workspaceTab.set('customize'); previewDocMode.set('resume'); downloadMenuOpen.set(false)"
            >
              Customize
            </button>
            <button
              type="button"
              class="fcv-tab-btn"
              [class.active]="workspaceTab() !== 'overview' && previewDocMode() === 'cover_letter'"
              (click)="workspaceTab.set(workspaceTab() === 'overview' ? 'content' : workspaceTab()); previewDocMode.set('cover_letter'); downloadMenuOpen.set(false)"
            >
              Cover Letter
            </button>
          </div>
        </div>

        <div class="fcv-top-right">
          @if (!store.isPersonalUser()) {
            <select
              class="fcv-cand-select"
              [ngModel]="selectedCandidateId()"
              (ngModelChange)="onSelectCandidate($event)"
            >
              <option value="" disabled>Select candidate…</option>
              @for (c of store.students(); track c.id) {
                <option [value]="c.id">{{ c.locked_full_name }}</option>
              }
            </select>
          }

          <div
            class="fcv-ats-pill"
            [class.good]="atsScore() >= 75"
            [class.mid]="atsScore() >= 40 && atsScore() < 75"
            [class.low]="atsScore() < 40"
            title="ATS Readiness Score based on Keywords, Domain Fit, Impact & Education"
          >
            ATS <strong>{{ atsScore() }}/100</strong>
          </div>

          <button type="button" class="btn btn-sm" (click)="loadDemoSampleCv()" title="Load full sample resume data">
            Load Sample
          </button>

          <button
            type="button"
            class="btn btn-sm btn-accent"
            [disabled]="!selectedCandidateId() || saving()"
            (click)="saveMasterCv()"
          >
            {{ saving() ? 'Saving…' : 'Save' }}
          </button>

          <div class="fcv-dl-wrap">
            <button
              type="button"
              class="fcv-dl-btn"
              [disabled]="!selectedCandidateId()"
              (click)="downloadMenuOpen.set(!downloadMenuOpen())"
            >
              Download &#9662;
            </button>
            @if (downloadMenuOpen()) {
              <div class="fcv-dl-menu">
                <button type="button" (click)="downloadMenuOpen.set(false); printPdf(false)">
                  <strong>Visual PDF</strong>
                  <small>Keeps your active template &amp; colors</small>
                </button>
                <button type="button" (click)="downloadMenuOpen.set(false); printPdf(true)">
                  <strong>ATS-Safe PDF (99% Parse)</strong>
                  <small>Single-column Mercury Flow for portals</small>
                </button>
              </div>
            }
          </div>
        </div>
      </header>

      @if (importOpen()) {
        <section class="saas-card import-box">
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
              {{ parsing() ? 'Parsing Resume…' : 'Parse into Structured Master CV' }}
            </button>
            <button type="button" class="btn btn-sm" (click)="importOpen.set(false)">Cancel</button>
          </div>
        </section>
      }

      @if (loading()) {
        <div class="saas-card muted" style="text-align:center;padding:30px">Loading candidate Master CV…</div>
      } @else if (selectedCandidateId()) {
        <!-- ==================== VIEW 1: MY RESUMES OVERVIEW (/resumes UX) ==================== -->
        @if (workspaceTab() === 'overview') {
          <section class="fcv-overview">
            <div class="fcv-ov-head">
              <div>
                <h2>My Resumes</h2>
                <p class="muted">Unlimited Master CV versions &amp; tailored variants — synced directly to JobScout's 13,898+ jobs &amp; Direct-to-HR openings.</p>
              </div>
              <button type="button" class="btn btn-sm" (click)="importOpen.set(!importOpen())">
                Import Existing CV
              </button>
            </div>

            <div class="fcv-ov-grid">
              <!-- Dashed + New Resume Card -->
              <button type="button" class="fcv-new-card" (click)="loadDemoSampleCv(); workspaceTab.set('content')">
                <span class="fcv-plus">+</span>
                <strong>New / Sample Resume</strong>
                <small>Start with Atlantic Blue flagship</small>
              </button>

              <!-- Active Master CV Live Thumbnail Card -->
              <div class="fcv-resume-card active">
                <div class="fcv-thumb-frame" (click)="workspaceTab.set('content')">
                  <div class="fcv-thumb-sheet" [innerHTML]="previewHtml()"></div>
                </div>
                <div class="fcv-card-foot">
                  <div>
                    <strong>{{ form().headline || form().fullName || 'Master Resume' }}</strong>
                    <small>
                      {{ form().version > 0 ? 'Master CV v' + form().version : 'Unsaved Draft' }} &middot; {{ activePreset().layoutLabel }} &middot; A4
                    </small>
                  </div>
                  <div class="fcv-card-actions">
                    <button type="button" class="btn btn-sm btn-accent" (click)="workspaceTab.set('content')">Edit</button>
                    <button type="button" class="btn btn-sm" (click)="workspaceTab.set('customize')">Customize</button>
                    <button type="button" class="btn btn-sm" (click)="printPdf(false)">PDF</button>
                  </div>
                </div>
              </div>

              <!-- Saved Historical Versions -->
              @for (v of versions(); track v.version) {
                <div class="fcv-resume-card">
                  <div class="fcv-ver-preview" (click)="restoreVersion(v); workspaceTab.set('content')">
                    <span class="badge badge-green">Version v{{ v.version }}</span>
                    <strong>{{ v.headline || 'Saved Master CV' }}</strong>
                    <small class="muted">{{ v.candidateType }} &middot; Saved {{ v.savedAt.slice(0, 10) }}</small>
                  </div>
                  <div class="fcv-card-foot">
                    <div>
                      <strong>Revision v{{ v.version }}</strong>
                      <small>{{ v.savedAt.slice(0, 10) }} &middot; A4</small>
                    </div>
                    <button type="button" class="btn btn-sm" (click)="restoreVersion(v); workspaceTab.set('content')">
                      Restore &amp; Edit
                    </button>
                  </div>
                </div>
              }
            </div>
          </section>
        }

        <!-- ==================== VIEW 2: CONTENT EDITOR (/resume/content UX) ==================== -->
        @if (workspaceTab() === 'content') {
          <div class="studio-grid">
            <!-- LEFT: CLEAN FLOWCV CONTENT CARDS -->
            <div class="editor-col">
              <!-- Personal Details Summary Card (Expandable) -->
              <section class="saas-card fcv-personal-card">
                <div class="fcv-personal-top">
                  <div class="fcv-personal-meta">
                    <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
                      <h3>{{ form().fullName || 'Your Name' }}</h3>
                      <span class="badge" [class.badge-green]="form().version > 0" [class.badge-amber]="form().version === 0">
                        {{ form().version > 0 ? 'v' + form().version : 'Draft' }}
                      </span>
                    </div>
                    <div class="muted" style="font-size:12.5px;margin-top:2px">{{ form().headline || 'Add your target role headline' }}</div>
                    <div class="fcv-personal-lines">
                      <span>{{ form().email || 'Email not set' }}</span>
                      <span>&middot;</span>
                      <span>{{ form().phone || 'Phone not set' }}</span>
                      <span>&middot;</span>
                      <span>{{ form().location || 'Location not set' }}</span>
                    </div>
                  </div>
                  <div style="display:flex;align-items:center;gap:10px">
                    <label class="fcv-mini-avatar" title="Click to upload profile photo">
                      @if (form().photoDataUrl) {
                        <img [src]="form().photoDataUrl" alt="" />
                      } @else {
                        <span>{{ (form().fullName || 'CV').slice(0, 2).toUpperCase() }}</span>
                      }
                      <input type="file" accept="image/png,image/jpeg,image/webp" style="display:none" (change)="onPhotoSelected($event)" />
                    </label>
                    <button type="button" class="btn btn-sm" (click)="personalEditOpen.set(!personalEditOpen())">
                      {{ personalEditOpen() ? 'Done' : 'Edit Details' }}
                    </button>
                  </div>
                </div>

                @if (personalEditOpen()) {
                  <div class="two-col" style="margin-top:12px;padding-top:12px;border-top:1px solid #e2e8f0">
                    <label class="field">
                      <span>Full Name (Locked)</span>
                      <input type="text" [value]="form().fullName" disabled />
                    </label>
                    <label class="field">
                      <span>Target Role Headline</span>
                      <input type="text" [ngModel]="form().headline" (ngModelChange)="patchForm({ headline: $event })" placeholder="e.g. Cloud & DevOps Engineer" />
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
                      <span>Candidate Level</span>
                      <div class="seg-row">
                        <button type="button" class="seg-btn" [class.active]="form().candidateType === 'FRESHER'" (click)="setCandidateType('FRESHER')">Fresher</button>
                        <button type="button" class="seg-btn" [class.active]="form().candidateType === 'EXPERIENCED'" (click)="setCandidateType('EXPERIENCED')">Experienced</button>
                      </div>
                    </label>
                    <label class="field">
                      <span>LinkedIn URL</span>
                      <input type="url" [ngModel]="form().linkedinUrl" (ngModelChange)="patchForm({ linkedinUrl: $event })" placeholder="https://linkedin.com/in/..." />
                    </label>
                    <label class="field">
                      <span>GitHub / Portfolio URL</span>
                      <input type="url" [ngModel]="form().githubUrl" (ngModelChange)="patchForm({ githubUrl: $event })" placeholder="https://github.com/..." />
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
                    }
                  </div>
                }
              </section>

              @if (atsReport().missingKeywords.length) {
                <div class="ats-diag">
                  <div class="missing-row">
                    <span class="muted" style="font-size:11.5px;font-weight:700">Missing ATS keywords (click to add):</span>
                    @for (kw of atsReport().missingKeywords; track kw) {
                      <button type="button" class="miss-chip" (click)="addMissingKeyword(kw)">+ {{ kw }}</button>
                    }
                  </div>
                </div>
              }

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
                    {{ aiBusy() === 'summary' ? 'Writing…' : 'AI Summary' }}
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
                    {{ aiBusy() === 'skills' ? 'Suggesting…' : 'AI Skills' }}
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
                        {{ aiBusy() === 'role:' + i ? 'Writing…' : 'AI Role Bullets' }}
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
                @if (editingProjectIdx() === i) {
                  <!-- FLOWCV-STYLE "EDIT ENTRY" CARD FOR PROJECTS -->
                  <div class="fcv-edit-entry">
                    <div class="fcv-ee-head">
                      <h4>Edit Entry</h4>
                      <div class="fcv-ee-actions">
                        <button type="button" class="fcv-ee-tips-btn" (click)="projectTipsOpen.set(!projectTipsOpen())">
                          Get Tips
                        </button>
                        <button
                          type="button"
                          class="btn btn-sm"
                          [class.btn-muted-off]="p.hidden"
                          (click)="updateProject(i, { hidden: !p.hidden })"
                          [title]="p.hidden ? 'Hidden from resume (click to show)' : 'Visible on resume (click to hide)'"
                        >
                          {{ p.hidden ? 'Show' : 'Hide' }}
                        </button>
                        <button
                          type="button"
                          class="btn btn-sm btn-danger"
                          (click)="removeProject(i)"
                          title="Remove project"
                        >
                          Remove
                        </button>
                      </div>
                    </div>

                    @if (projectTipsOpen()) {
                      <div class="fcv-tips-box">
                        <strong>Project Writing Tips:</strong> Lead with the problem solved + architecture/stack, and close with a quantified outcome (e.g., <em>"Reduced release failures by 78% across 3 AWS regions"</em>). Add a live GitHub or demo link via the <strong>Link</strong> button.
                      </div>
                    }

                    <label class="field">
                      <span>Project title</span>
                      <div class="fcv-title-link-row">
                        <input
                          type="text"
                          placeholder="Enter Project title"
                          [ngModel]="p.name"
                          (ngModelChange)="updateProject(i, { name: $event })"
                        />
                        <button
                          type="button"
                          class="fcv-link-pill"
                          [class.active]="projectLinkOpen() || !!p.url"
                          (click)="projectLinkOpen.set(!projectLinkOpen())"
                        >
                          Link
                        </button>
                      </div>
                    </label>

                    @if (projectLinkOpen() || p.url) {
                      <label class="field">
                        <span>Project URL (GitHub / Live Demo)</span>
                        <input
                          type="url"
                          placeholder="https://github.com/username/project"
                          [ngModel]="p.url || ''"
                          (ngModelChange)="updateProject(i, { url: $event })"
                        />
                      </label>
                    }

                    <label class="field">
                      <span>Sub title / Tech Stack</span>
                      <input
                        type="text"
                        placeholder="Enter sub title (e.g. Kubernetes, Go, Terraform)"
                        [ngModel]="p.techStack"
                        (ngModelChange)="updateProject(i, { techStack: $event })"
                      />
                    </label>

                    <div class="two-col">
                      <label class="field">
                        <span>Start Date</span>
                        <input
                          type="text"
                          placeholder="MM/YYYY"
                          [ngModel]="p.startDate || ''"
                          (ngModelChange)="updateProject(i, { startDate: $event })"
                        />
                      </label>
                      <label class="field">
                        <span>End Date</span>
                        <input
                          type="text"
                          placeholder="MM/YYYY or Present"
                          [ngModel]="p.endDate || ''"
                          (ngModelChange)="updateProject(i, { endDate: $event })"
                        />
                      </label>
                    </div>

                    <div class="field">
                      <div class="field-top">
                        <span>Description</span>
                        <button
                          type="button"
                          class="btn btn-sm btn-ai"
                          [disabled]="aiBusy() === 'project:' + i"
                          (click)="runAiProject(i)"
                        >
                          {{ aiBusy() === 'project:' + i ? 'Writing…' : 'AI Project Description' }}
                        </button>
                      </div>
                      <div class="fcv-rte-wrap">
                        <div class="fcv-rte-toolbar">
                          <button type="button" (click)="applyProjectFormat(i, 'bold')" title="Bold (**text**)"><strong>B</strong></button>
                          <button type="button" (click)="applyProjectFormat(i, 'italic')" title="Italic (*text*)"><em>I</em></button>
                          <button type="button" (click)="applyProjectFormat(i, 'underline')" title="Underline (__text__)"><u>U</u></button>
                          <span class="fcv-rte-sep"></span>
                          <button type="button" (click)="applyProjectFormat(i, 'bullet')" title="Add bullet line">&bull; List</button>
                          <button type="button" (click)="projectLinkOpen.set(true)" title="Add project link">Link</button>
                          <span class="fcv-rte-sep"></span>
                          <button type="button" [class.active]="(p.align || 'left') === 'left'" (click)="updateProject(i, { align: 'left' })" title="Align left">&#8676;</button>
                          <button type="button" [class.active]="p.align === 'center'" (click)="updateProject(i, { align: 'center' })" title="Align center">&#8596;</button>
                          <button type="button" [class.active]="p.align === 'right'" (click)="updateProject(i, { align: 'right' })" title="Align right">&#8677;</button>
                          <button type="button" [class.active]="p.align === 'justify'" (click)="updateProject(i, { align: 'justify' })" title="Justify">&#9776;</button>
                        </div>
                        <textarea
                          rows="4"
                          class="fcv-rte-area"
                          placeholder="Describe the project and its outcomes (one bullet per line)..."
                          [style.text-align]="p.align || 'left'"
                          [ngModel]="p.bulletsText"
                          (ngModelChange)="updateProject(i, { bulletsText: $event })"
                        ></textarea>
                      </div>
                    </div>

                    <div class="fcv-ee-done-bar">
                      <button type="button" class="fcv-ee-done-btn" (click)="editingProjectIdx.set(null); projectTipsOpen.set(false); projectLinkOpen.set(false)">
                        &#10003; Done
                      </button>
                    </div>
                  </div>
                } @else {
                  <!-- COMPACT COLLAPSED PROJECT ROW (CLICK TO EDIT) -->
                  <div class="fcv-entry-row" [class.is-hidden]="p.hidden" (click)="editingProjectIdx.set(i); projectLinkOpen.set(!!p.url)">
                    <div class="fcv-entry-row-main">
                      <strong>{{ p.name || 'Untitled Project #' + (i + 1) }}</strong>
                      <small>
                        {{ p.techStack || 'Click to add subtitle, dates & outcomes' }}
                        @if (p.startDate || p.endDate) {
                          &middot; {{ p.startDate || '' }}{{ p.startDate && p.endDate ? ' – ' : '' }}{{ p.endDate || '' }}
                        }
                      </small>
                    </div>
                    <div class="fcv-entry-row-actions" (click)="$event.stopPropagation()">
                      <button
                        type="button"
                        class="btn btn-sm"
                        [class.btn-muted-off]="p.hidden"
                        (click)="updateProject(i, { hidden: !p.hidden })"
                        [title]="p.hidden ? 'Hidden from resume' : 'Visible on resume'"
                      >
                        {{ p.hidden ? 'Show' : 'Hide' }}
                      </button>
                      <button type="button" class="btn btn-sm" (click)="editingProjectIdx.set(i); projectLinkOpen.set(!!p.url)">Edit</button>
                      <button type="button" class="btn btn-sm btn-danger" (click)="removeProject(i)">Remove</button>
                    </div>
                  </div>
                }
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
                <span>Awards &amp; Certifications (comma-separated)</span>
                <input type="text" [ngModel]="form().certificationsText" (ngModelChange)="patchForm({ certificationsText: $event })" placeholder="AWS Solutions Architect, Dean's List 2023" />
              </label>

              <div class="sec-head" style="margin-top:12px">
                <span style="font-size:12px;font-weight:700;color:#334155">Languages &amp; Proficiency (5-Dot Meter)</span>
                <button type="button" class="btn btn-sm" (click)="addLanguage()">+ Add Language</button>
              </div>
              @for (lang of form().languages; track $index; let i = $index) {
                <div style="display:flex;align-items:center;gap:8px;margin-top:6px">
                  <input type="text" style="flex:1" placeholder="e.g. English" [ngModel]="lang.name" (ngModelChange)="updateLanguage(i, { name: $event })" />
                  <select style="width:110px" [ngModel]="lang.level" (ngModelChange)="updateLanguage(i, { level: +$event })">
                    <option [ngValue]="5">5 / 5 Native</option>
                    <option [ngValue]="4">4 / 5 Fluent</option>
                    <option [ngValue]="3">3 / 5 Good</option>
                    <option [ngValue]="2">2 / 5 Basic</option>
                    <option [ngValue]="1">1 / 5 Beginner</option>
                  </select>
                  <button type="button" class="btn btn-sm btn-danger" (click)="removeLanguage(i)">Remove</button>
                </div>
              } @empty {
                <div class="muted" style="font-size:11.5px">Add languages (e.g. English, Hindi, Tamil) to display the 5-dot proficiency meter.</div>
              }
            </section>
              <!-- DYNAMIC EXTRA SECTIONS ADDED VIA "+ ADD CONTENT" -->
              @for (sec of form().extraSections; track sec.id; let sIdx = $index) {
                <section [id]="'cv-sec-' + sec.id" class="saas-card sec-card">
                  <div class="sec-head">
                    <input
                      type="text"
                      class="fcv-sec-title-input"
                      [ngModel]="sec.title"
                      (ngModelChange)="updateExtraSectionTitle(sIdx, $event)"
                      placeholder="Section Title"
                    />
                    <div class="btn-row">
                      <button type="button" class="btn btn-sm" (click)="addExtraSectionItem(sIdx)">+ Add Entry</button>
                      <button type="button" class="btn btn-sm btn-danger" (click)="removeExtraSection(sIdx)">Remove Section</button>
                    </div>
                  </div>
                  @for (item of sec.items; track $index; let iIdx = $index) {
                    <div class="sub-box">
                      <div class="sub-head">
                        <strong>{{ sec.title }} #{{ iIdx + 1 }}</strong>
                        <button type="button" class="btn btn-sm btn-danger" (click)="removeExtraSectionItem(sIdx, iIdx)">Remove</button>
                      </div>
                      <div class="two-col">
                        <input
                          type="text"
                          [placeholder]="sec.kind === 'declaration' ? 'Declaration Title (e.g. Statement)' : sec.kind === 'interests' ? 'Interest (e.g. Open Source, Marathon Running)' : 'Title / Name'"
                          [ngModel]="item.title"
                          (ngModelChange)="updateExtraSectionItem(sIdx, iIdx, { title: $event })"
                        />
                        <input
                          type="text"
                          [placeholder]="sec.kind === 'references' ? 'Role & Contact (Email / Phone)' : 'Issuer / Organisation / Subtitle'"
                          [ngModel]="item.subtitle"
                          (ngModelChange)="updateExtraSectionItem(sIdx, iIdx, { subtitle: $event })"
                        />
                      </div>
                      <div class="two-col">
                        <input
                          type="text"
                          placeholder="Date / Year (optional)"
                          [ngModel]="item.date"
                          (ngModelChange)="updateExtraSectionItem(sIdx, iIdx, { date: $event })"
                        />
                        <input
                          type="text"
                          placeholder="Short description or details (optional)"
                          [ngModel]="item.description"
                          (ngModelChange)="updateExtraSectionItem(sIdx, iIdx, { description: $event })"
                        />
                      </div>
                    </div>
                  }
                </section>
              }

              <div class="fcv-add-content-bar">
                <button type="button" class="fcv-add-btn" (click)="addContentOpen.set(true)">
                  + Add Content
                </button>
              </div>
            </div>

            <!-- RIGHT: DISTRACTION-FREE STICKY LIVE A4 PREVIEW -->
            <div class="preview-col">
              <div class="fcv-preview-sticky">
                <div
                  class="stage-viewport"
                  [class.stage-3d-on]="stage3d()"
                  (mousemove)="onStageMove($event)"
                  (mouseleave)="resetTilt()"
                >
                  <div class="ats-paper-3d" [style.transform]="paperTransform()">
                    <div class="stage-glare" *ngIf="stage3d()" [style.background]="glareGradient()"></div>
                    <div
                      class="ats-paper"
                      [style.padding]="previewDocMode() === 'resume' && isFullBleedLayout() ? '0px' : (cust().marginY + 'px ' + cust().marginX + 'px')"
                      [style.overflow]="previewDocMode() === 'resume' && isFullBleedLayout() ? 'hidden' : 'visible'"
                      [innerHTML]="previewDocMode() === 'cover_letter' ? coverLetterHtml() : previewHtml()"
                    ></div>
                  </div>
                </div>
                <div class="stage-foot">
                  <span class="badge" [ngClass]="isLinearAtsLayout(activePreset().layout) ? 'badge-ats-safe' : 'badge-creative'">
                    {{ isLinearAtsLayout(activePreset().layout) ? 'ATS 99% Safe' : 'Creative 2-Col' }}
                  </span>
                  <span>{{ activePreset().layoutLabel }} &middot; {{ activePreset().fontLabel }} &middot; A4</span>
                  <button type="button" class="btn-link" (click)="workspaceTab.set('customize')">Customize Design &rarr;</button>
                </div>
              </div>
            </div>
          </div>
        }

        <!-- ==================== VIEW 3: CUSTOMIZE WORKSPACE (ALL 14 FLOWCV SECTIONS) ==================== -->
        @if (workspaceTab() === 'customize') {
          <div class="fcv-cust-grid">
            <!-- Left Sticky Anchor Rail (All 14 FlowCV Categories — Instant Panel Toggle) -->
            <nav class="fcv-anchor-rail">
              <button type="button" [class.active]="customizeAnchor() === 'document'" (click)="customizeAnchor.set('document')">Document</button>
              <button type="button" [class.active]="customizeAnchor() === 'templates'" (click)="customizeAnchor.set('templates')">Templates</button>
              <button type="button" [class.active]="customizeAnchor() === 'layout'" (click)="customizeAnchor.set('layout')">Layout</button>
              <button type="button" [class.active]="customizeAnchor() === 'font_size'" (click)="customizeAnchor.set('font_size')">Font Size</button>
              <button type="button" [class.active]="customizeAnchor() === 'spacing'" (click)="customizeAnchor.set('spacing')">Spacing</button>
              <button type="button" [class.active]="customizeAnchor() === 'entries'" (click)="customizeAnchor.set('entries')">Entries</button>
              <button type="button" [class.active]="customizeAnchor() === 'headings'" (click)="customizeAnchor.set('headings')">Headings</button>
              <button type="button" [class.active]="customizeAnchor() === 'font'" (click)="customizeAnchor.set('font')">Font</button>
              <button type="button" [class.active]="customizeAnchor() === 'colors'" (click)="customizeAnchor.set('colors')">Colors</button>
              <button type="button" [class.active]="customizeAnchor() === 'header'" (click)="customizeAnchor.set('header')">Header</button>
              <button type="button" [class.active]="customizeAnchor() === 'photo'" (click)="customizeAnchor.set('photo')">Photo</button>
              <button type="button" [class.active]="customizeAnchor() === 'links'" (click)="customizeAnchor.set('links')">Links</button>
              <button type="button" [class.active]="customizeAnchor() === 'footer'" (click)="customizeAnchor.set('footer')">Footer</button>
              <button type="button" [class.active]="customizeAnchor() === 'sections'" (click)="customizeAnchor.set('sections')">Sections &amp; ATS</button>
            </nav>

            <!-- Center Active Customization Panel (Toggles Cleanly Without Scrolling) -->
            <div class="fcv-cust-cards">
              <!-- 1. DOCUMENT SETTINGS -->
              @if (customizeAnchor() === 'document') {
                <section class="saas-card fcv-cust-card">
                  <h3>Document Settings</h3>
                  <div class="fcv-form-stack">
                    <label class="field">
                      <span>Language</span>
                      <select [ngModel]="cust().docLanguage" (ngModelChange)="patchCust({ docLanguage: $event })">
                        <option value="English (US)">English (US)</option>
                        <option value="English (UK)">English (UK)</option>
                        <option value="English (IN)">English (India)</option>
                      </select>
                    </label>
                    <label class="field">
                      <span>Date Format</span>
                      <select [ngModel]="cust().dateFormat" (ngModelChange)="patchCust({ dateFormat: $event })">
                        <option value="MMM YYYY">Jan 2023 – Present</option>
                        <option value="MM/YYYY">01/2023 – Present</option>
                        <option value="YYYY">2023 – Present</option>
                      </select>
                    </label>
                    <div class="field">
                      <span>Page Format</span>
                      <div class="seg-row">
                        <button type="button" class="seg-btn" [class.active]="cust().pageFormat === 'A4'" (click)="patchCust({ pageFormat: 'A4' })">A4 (210 &times; 297mm)</button>
                        <button type="button" class="seg-btn" [class.active]="cust().pageFormat === 'Letter'" (click)="patchCust({ pageFormat: 'Letter' })">US Letter</button>
                      </div>
                    </div>
                  </div>
                </section>
              }

              <!-- 2. DESIGN TEMPLATES -->
              @if (customizeAnchor() === 'templates') {
                <section class="saas-card fcv-cust-card">
                  <div class="sec-head">
                    <h3>Design Templates</h3>
                    <button type="button" class="btn btn-sm btn-accent" (click)="galleryOpen.set(true)">Browse All 200</button>
                  </div>
                  <p class="muted" style="margin:0 0 10px;font-size:12px">Switch your entire resume design with one click — zero data loss.</p>
                  <div class="tpl-picker">
                    @for (t of featuredTemplates; track t.id) {
                      <button
                        type="button"
                        class="tpl-card"
                        [class.active]="activePreset().id === t.id"
                        (click)="selectTemplatePreset(t)"
                      >
                        <span class="tpl-dot" [style.background]="t.defaultAccent"></span>
                        <span class="tpl-info">
                          <strong>{{ t.layoutLabel }}</strong>
                          <small>{{ t.fontLabel }}</small>
                        </span>
                      </button>
                    }
                  </div>
                </section>
              }

              <!-- 3. LAYOUT -->
              @if (customizeAnchor() === 'layout') {
                <section class="saas-card fcv-cust-card">
                  <h3>Layout &amp; Columns</h3>
                  <div class="fcv-form-stack">
                    <div class="field">
                      <span>Sidebar Position (2-Column Layouts)</span>
                      <div class="seg-row">
                        <button type="button" class="seg-btn" [class.active]="cust().sidebarSide === 'left'" (click)="patchCust({ sidebarSide: 'left' })">Left Sidebar</button>
                        <button type="button" class="seg-btn" [class.active]="cust().sidebarSide === 'right'" (click)="patchCust({ sidebarSide: 'right' })">Right Sidebar</button>
                      </div>
                    </div>
                    <div>
                      <div class="fcv-stepper-row">
                        <span>Sidebar Width</span>
                        <div class="fcv-stepper">
                          <button type="button" (click)="patchCust({ sidebarWidthPct: clampNum(cust().sidebarWidthPct - 2, 32, 44) })">&minus;</button>
                          <strong>{{ cust().sidebarWidthPct }}%</strong>
                          <button type="button" (click)="patchCust({ sidebarWidthPct: clampNum(cust().sidebarWidthPct + 2, 32, 44) })">+</button>
                        </div>
                      </div>
                      <input type="range" min="32" max="44" step="1" style="width:100%" [ngModel]="cust().sidebarWidthPct" (ngModelChange)="patchCust({ sidebarWidthPct: +$event })" />
                    </div>
                    <div class="sec-order-row">
                      <span class="color-lbl">Section Order (Single-Column Layouts):</span>
                      <div class="sec-chips">
                        @for (sec of sectionOrder(); track sec; let i = $index) {
                          <span class="sec-chip">
                            {{ sectionLabel(sec) }}
                            <button type="button" [disabled]="i === 0" (click)="moveSection(i, -1)" title="Move left">&larr;</button>
                            <button type="button" [disabled]="i === sectionOrder().length - 1" (click)="moveSection(i, 1)" title="Move right">&rarr;</button>
                          </span>
                        }
                      </div>
                    </div>
                    <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;padding-top:6px;border-top:1px solid #e2e8f0">
                      <span class="color-lbl">Interactive 3D Stage</span>
                      <button type="button" class="btn btn-sm" [class.btn-accent]="stage3d()" (click)="stage3d.set(!stage3d()); resetTilt()">
                        {{ stage3d() ? '3D Stage: ON' : '3D Stage: OFF' }}
                      </button>
                    </div>
                  </div>
                </section>
              }

              <!-- 4. FONT SIZE -->
              @if (customizeAnchor() === 'font_size') {
                <section class="saas-card fcv-cust-card">
                  <h3>Font Size</h3>
                  <div class="fcv-form-stack">
                    <div>
                      <div class="fcv-stepper-row">
                        <span>Base Font Size</span>
                        <div class="fcv-stepper">
                          <button type="button" (click)="stepFontSize(-0.5)">&minus;</button>
                          <strong>{{ customFontPx() }}px</strong>
                          <button type="button" (click)="stepFontSize(0.5)">+</button>
                        </div>
                      </div>
                      <input type="range" min="10" max="14" step="0.5" style="width:100%" [ngModel]="customFontPx()" (ngModelChange)="customFontPx.set(+$event)" />
                    </div>
                    <div>
                      <div class="fcv-stepper-row">
                        <span>Full Name Size</span>
                        <div class="fcv-stepper">
                          <button type="button" (click)="patchCust({ nameSizePx: clampNum(cust().nameSizePx - 1, 18, 30) })">&minus;</button>
                          <strong>{{ cust().nameSizePx }}px</strong>
                          <button type="button" (click)="patchCust({ nameSizePx: clampNum(cust().nameSizePx + 1, 18, 30) })">+</button>
                        </div>
                      </div>
                      <input type="range" min="18" max="30" step="1" style="width:100%" [ngModel]="cust().nameSizePx" (ngModelChange)="patchCust({ nameSizePx: +$event })" />
                    </div>
                    <div>
                      <div class="fcv-stepper-row">
                        <span>Section Headings</span>
                        <div class="fcv-stepper">
                          <button type="button" (click)="patchCust({ headingSizePx: clampNum(cust().headingSizePx - 0.5, 9.5, 14) })">&minus;</button>
                          <strong>{{ cust().headingSizePx }}px</strong>
                          <button type="button" (click)="patchCust({ headingSizePx: clampNum(cust().headingSizePx + 0.5, 9.5, 14) })">+</button>
                        </div>
                      </div>
                      <input type="range" min="9.5" max="14" step="0.5" style="width:100%" [ngModel]="cust().headingSizePx" (ngModelChange)="patchCust({ headingSizePx: +$event })" />
                    </div>
                    <div>
                      <div class="fcv-stepper-row">
                        <span>Entry Header</span>
                        <div class="fcv-stepper">
                          <button type="button" (click)="patchCust({ entryTitlePx: clampNum(cust().entryTitlePx - 0.5, 11, 14) })">&minus;</button>
                          <strong>{{ cust().entryTitlePx }}px</strong>
                          <button type="button" (click)="patchCust({ entryTitlePx: clampNum(cust().entryTitlePx + 0.5, 11, 14) })">+</button>
                        </div>
                      </div>
                      <input type="range" min="11" max="14" step="0.5" style="width:100%" [ngModel]="cust().entryTitlePx" (ngModelChange)="patchCust({ entryTitlePx: +$event })" />
                    </div>
                  </div>
                </section>
              }

              <!-- 5. SPACING -->
              @if (customizeAnchor() === 'spacing') {
                <section class="saas-card fcv-cust-card">
                  <h3>Spacing &amp; Margins</h3>
                  <div class="fcv-form-stack">
                    <div>
                      <div class="fcv-stepper-row">
                        <span>Line Height</span>
                        <div class="fcv-stepper">
                          <button type="button" (click)="stepLineHeight(-0.05)">&minus;</button>
                          <strong>{{ customLineHeight() }}</strong>
                          <button type="button" (click)="stepLineHeight(0.05)">+</button>
                        </div>
                      </div>
                      <input type="range" min="1.2" max="1.65" step="0.05" style="width:100%" [ngModel]="customLineHeight()" (ngModelChange)="customLineHeight.set(+$event)" />
                    </div>
                    <div>
                      <div class="fcv-stepper-row">
                        <span>Space Between Entries</span>
                        <div class="fcv-stepper">
                          <button type="button" (click)="patchCust({ entryGapPx: clampNum(cust().entryGapPx - 2, 8, 22) })">&minus;</button>
                          <strong>{{ cust().entryGapPx }}px</strong>
                          <button type="button" (click)="patchCust({ entryGapPx: clampNum(cust().entryGapPx + 2, 8, 22) })">+</button>
                        </div>
                      </div>
                      <input type="range" min="8" max="22" step="1" style="width:100%" [ngModel]="cust().entryGapPx" (ngModelChange)="patchCust({ entryGapPx: +$event })" />
                    </div>
                    <div>
                      <div class="fcv-stepper-row">
                        <span>Left &amp; Right Margin</span>
                        <div class="fcv-stepper">
                          <button type="button" (click)="patchCust({ marginX: clampNum(cust().marginX - 2, 18, 52) })">&minus;</button>
                          <strong>{{ cust().marginX }}px</strong>
                          <button type="button" (click)="patchCust({ marginX: clampNum(cust().marginX + 2, 18, 52) })">+</button>
                        </div>
                      </div>
                      <input type="range" min="18" max="52" step="2" style="width:100%" [ngModel]="cust().marginX" (ngModelChange)="patchCust({ marginX: +$event })" />
                    </div>
                    <div>
                      <div class="fcv-stepper-row">
                        <span>Top &amp; Bottom Margin</span>
                        <div class="fcv-stepper">
                          <button type="button" (click)="patchCust({ marginY: clampNum(cust().marginY - 2, 18, 52) })">&minus;</button>
                          <strong>{{ cust().marginY }}px</strong>
                          <button type="button" (click)="patchCust({ marginY: clampNum(cust().marginY + 2, 18, 52) })">+</button>
                        </div>
                      </div>
                      <input type="range" min="18" max="52" step="2" style="width:100%" [ngModel]="cust().marginY" (ngModelChange)="patchCust({ marginY: +$event })" />
                    </div>
                  </div>
                </section>
              }

              <!-- 6. ENTRY LAYOUT -->
              @if (customizeAnchor() === 'entries') {
                <section class="saas-card fcv-cust-card">
                  <h3>Entry Layout</h3>
                  <div class="fcv-form-stack">
                    <div class="field">
                      <span>Date &amp; Location Position</span>
                      <div class="seg-row">
                        <button type="button" class="seg-btn" [class.active]="cust().datePosition === 'below'" (click)="patchCust({ datePosition: 'below' })">Below Title</button>
                        <button type="button" class="seg-btn" [class.active]="cust().datePosition === 'right'" (click)="patchCust({ datePosition: 'right' })">Right Aligned</button>
                      </div>
                    </div>
                    <div class="field">
                      <span>Subtitle / Role Style</span>
                      <div class="seg-row">
                        <button type="button" class="seg-btn" [class.active]="cust().subtitleStyle === 'regular'" (click)="patchCust({ subtitleStyle: 'regular' })">Regular</button>
                        <button type="button" class="seg-btn" [class.active]="cust().subtitleStyle === 'italic'" (click)="patchCust({ subtitleStyle: 'italic' })">Italic</button>
                        <button type="button" class="seg-btn" [class.active]="cust().subtitleStyle === 'accent'" (click)="patchCust({ subtitleStyle: 'accent' })">Accent</button>
                      </div>
                    </div>
                  </div>
                </section>
              }

              <!-- 7. SECTION HEADINGS -->
              @if (customizeAnchor() === 'headings') {
                <section class="saas-card fcv-cust-card">
                  <h3>Section Headings</h3>
                  <div class="fcv-form-stack">
                    <div class="field">
                      <span>Heading Style</span>
                      <select [ngModel]="cust().headingStyle" (ngModelChange)="patchCust({ headingStyle: $event })">
                        <option value="auto">Template Default</option>
                        <option value="shaded">Shaded Banner Bar</option>
                        <option value="underline">Bold Bottom Rule</option>
                        <option value="framed">Framed Outline Tag</option>
                        <option value="clean_caps">Minimal Clean Caps</option>
                      </select>
                    </div>
                    <div class="field">
                      <span>Capitalization</span>
                      <div class="seg-row">
                        <button type="button" class="seg-btn" [class.active]="cust().headingCaps === 'uppercase'" (click)="patchCust({ headingCaps: 'uppercase' })">UPPERCASE</button>
                        <button type="button" class="seg-btn" [class.active]="cust().headingCaps === 'capitalize'" (click)="patchCust({ headingCaps: 'capitalize' })">Title Case</button>
                      </div>
                    </div>
                    <div class="field">
                      <span>Heading Icons</span>
                      <div class="seg-row">
                        <button type="button" class="seg-btn" [class.active]="cust().headingIcons === 'filled'" (click)="patchCust({ headingIcons: 'filled' })">Show Icons</button>
                        <button type="button" class="seg-btn" [class.active]="cust().headingIcons === 'none'" (click)="patchCust({ headingIcons: 'none' })">No Icons</button>
                      </div>
                    </div>
                  </div>
                </section>
              }

              <!-- 8. FONT FAMILY -->
              @if (customizeAnchor() === 'font') {
                <section class="saas-card fcv-cust-card">
                  <h3>Font Family</h3>
                  <div class="fcv-form-stack">
                    <label class="field">
                      <span>Body Font</span>
                      <select [ngModel]="cust().bodyFont" (ngModelChange)="patchCust({ bodyFont: $event })">
                        <option value="auto">Template Default</option>
                        <option value="serif">Editorial Serif (Georgia)</option>
                        <option value="sans">Modern Sans (Inter / Segoe UI)</option>
                        <option value="humanist">Studio Humanist (Trebuchet MS)</option>
                        <option value="editorial">Magazine Classic (Palatino)</option>
                        <option value="mono">Tech Mono (Menlo / Monospace)</option>
                      </select>
                    </label>
                    <label class="field">
                      <span>Name &amp; Heading Font</span>
                      <select [ngModel]="cust().headingFont" (ngModelChange)="patchCust({ headingFont: $event })">
                        <option value="auto">Match Body / Template</option>
                        <option value="serif">Editorial Serif (Georgia)</option>
                        <option value="sans">Modern Sans (Inter / Segoe UI)</option>
                        <option value="humanist">Studio Humanist (Trebuchet MS)</option>
                        <option value="editorial">Magazine Classic (Palatino)</option>
                        <option value="mono">Tech Mono (Menlo / Monospace)</option>
                      </select>
                    </label>
                  </div>
                </section>
              }

              <!-- 9. COLORS -->
              @if (customizeAnchor() === 'colors') {
                <section class="saas-card fcv-cust-card">
                  <h3>Colors</h3>
                  <p class="muted" style="margin:0 0 10px;font-size:12px">Pick an executive palette or enter any custom hex color.</p>
                  <div class="swatch-row" style="margin-bottom:14px">
                    @for (sw of accentSwatches; track sw.hex) {
                      <button
                        type="button"
                        class="swatch-btn"
                        [style.background]="sw.hex"
                        [class.active]="form().accentColor.toLowerCase() === sw.hex"
                        [title]="sw.name + ' (' + sw.hex + ')'"
                        (click)="patchForm({ accentColor: sw.hex })"
                      ></button>
                    }
                    <label class="custom-color-wrap" title="Pick any custom hex color">
                      <input
                        type="color"
                        [ngModel]="form().accentColor"
                        (ngModelChange)="patchForm({ accentColor: $event })"
                      />
                      <code>{{ form().accentColor }}</code>
                    </label>
                  </div>
                  <div class="fcv-chk-stack">
                    <span class="color-lbl">Apply Accent Color To:</span>
                    <label class="chk-inline"><input type="checkbox" [ngModel]="cust().accentOnTitle" (ngModelChange)="patchCust({ accentOnTitle: $event })" /> Job Title / Headline</label>
                    <label class="chk-inline"><input type="checkbox" [ngModel]="cust().accentOnHeadings" (ngModelChange)="patchCust({ accentOnHeadings: $event })" /> Section Headings</label>
                    <label class="chk-inline"><input type="checkbox" [ngModel]="cust().accentOnDates" (ngModelChange)="patchCust({ accentOnDates: $event })" /> Dates &amp; Locations</label>
                  </div>
                </section>
              }

              <!-- 10. HEADER -->
              @if (customizeAnchor() === 'header') {
                <section class="saas-card fcv-cust-card">
                  <h3>Header &amp; Contact Details</h3>
                  <div class="fcv-form-stack">
                    <div class="field">
                      <span>Header Alignment</span>
                      <div class="seg-row">
                        <button type="button" class="seg-btn" [class.active]="cust().headerAlign === 'left'" (click)="patchCust({ headerAlign: 'left' })">Left</button>
                        <button type="button" class="seg-btn" [class.active]="cust().headerAlign === 'center'" (click)="patchCust({ headerAlign: 'center' })">Center</button>
                      </div>
                    </div>
                    <div class="field">
                      <span>Contact Details Arrangement</span>
                      <div class="seg-row">
                        <button type="button" class="seg-btn" [class.active]="cust().contactSep === 'icon'" (click)="patchCust({ contactSep: 'icon' })">Icons</button>
                        <button type="button" class="seg-btn" [class.active]="cust().contactSep === 'bullet'" (click)="patchCust({ contactSep: 'bullet' })">Bullets &middot;</button>
                        <button type="button" class="seg-btn" [class.active]="cust().contactSep === 'bar'" (click)="patchCust({ contactSep: 'bar' })">Bars |</button>
                      </div>
                    </div>
                  </div>
                </section>
              }

              <!-- 11. PHOTO -->
              @if (customizeAnchor() === 'photo') {
                <section class="saas-card fcv-cust-card">
                  <h3>Profile Photo</h3>
                  <div class="fcv-form-stack">
                    <label class="chk-inline">
                      <input type="checkbox" [ngModel]="form().showPhoto" (ngModelChange)="patchForm({ showPhoto: $event })" />
                      Show Photo / Initials Avatar on Resume
                    </label>
                    <div class="field">
                      <span>Photo Shape</span>
                      <div class="seg-row">
                        <button type="button" class="seg-btn" [class.active]="cust().photoShape === 'circle'" (click)="patchCust({ photoShape: 'circle' })">Circle</button>
                        <button type="button" class="seg-btn" [class.active]="cust().photoShape === 'rounded'" (click)="patchCust({ photoShape: 'rounded' })">Rounded</button>
                        <button type="button" class="seg-btn" [class.active]="cust().photoShape === 'square'" (click)="patchCust({ photoShape: 'square' })">Square</button>
                      </div>
                    </div>
                    <div>
                      <div class="fcv-stepper-row">
                        <span>Photo Size</span>
                        <div class="fcv-stepper">
                          <button type="button" (click)="patchCust({ photoSizePx: clampNum(cust().photoSizePx - 8, 72, 128) })">&minus;</button>
                          <strong>{{ cust().photoSizePx }}px</strong>
                          <button type="button" (click)="patchCust({ photoSizePx: clampNum(cust().photoSizePx + 8, 72, 128) })">+</button>
                        </div>
                      </div>
                      <input type="range" min="72" max="128" step="4" style="width:100%" [ngModel]="cust().photoSizePx" (ngModelChange)="patchCust({ photoSizePx: +$event })" />
                    </div>
                    <div class="field">
                      <span>Photo Border</span>
                      <div class="seg-row">
                        <button type="button" class="seg-btn" [class.active]="cust().photoBorder === 'none'" (click)="patchCust({ photoBorder: 'none' })">None</button>
                        <button type="button" class="seg-btn" [class.active]="cust().photoBorder === 'subtle'" (click)="patchCust({ photoBorder: 'subtle' })">Subtle</button>
                        <button type="button" class="seg-btn" [class.active]="cust().photoBorder === 'accent'" (click)="patchCust({ photoBorder: 'accent' })">Accent</button>
                      </div>
                    </div>
                    <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
                      <label class="btn btn-sm btn-accent" style="cursor:pointer">
                        Upload Photo
                        <input type="file" accept="image/png,image/jpeg,image/webp" style="display:none" (change)="onPhotoSelected($event)" />
                      </label>
                      @if (form().photoDataUrl) {
                        <button type="button" class="btn btn-sm btn-danger" (click)="patchForm({ photoDataUrl: '' })">Remove Photo</button>
                      }
                    </div>
                  </div>
                </section>
              }

              <!-- 12. LINKS -->
              @if (customizeAnchor() === 'links') {
                <section class="saas-card fcv-cust-card">
                  <h3>Link Styling</h3>
                  <div class="fcv-chk-stack">
                    <label class="chk-inline"><input type="checkbox" [ngModel]="cust().linkUnderline" (ngModelChange)="patchCust({ linkUnderline: $event })" /> Underline LinkedIn / Portfolio links</label>
                    <label class="chk-inline"><input type="checkbox" [ngModel]="cust().linkBlue" (ngModelChange)="patchCust({ linkBlue: $event })" /> Highlight links in blue</label>
                    <label class="chk-inline"><input type="checkbox" [ngModel]="cust().linkIcon" (ngModelChange)="patchCust({ linkIcon: $event })" /> Show monochrome link icons</label>
                  </div>
                </section>
              }

              <!-- 13. FOOTER -->
              @if (customizeAnchor() === 'footer') {
                <section class="saas-card fcv-cust-card">
                  <h3>Document Footer</h3>
                  <div class="fcv-chk-stack">
                    <label class="chk-inline"><input type="checkbox" [ngModel]="cust().footerPageNum" (ngModelChange)="patchCust({ footerPageNum: $event })" /> Show Page Number (Page 1 of 1)</label>
                    <label class="chk-inline"><input type="checkbox" [ngModel]="cust().footerName" (ngModelChange)="patchCust({ footerName: $event })" /> Show Candidate Full Name</label>
                    <label class="chk-inline"><input type="checkbox" [ngModel]="cust().footerEmail" (ngModelChange)="patchCust({ footerEmail: $event })" /> Show Contact Email</label>
                  </div>
                </section>
              }

              <!-- 14. SECTIONS & ATS SAFETY -->
              @if (customizeAnchor() === 'sections') {
                <section class="saas-card fcv-cust-card">
                  <div class="sec-head">
                    <h3>Section Styles &amp; ATS Safety</h3>
                    <span class="badge" [ngClass]="isLinearAtsLayout(activePreset().layout) ? 'badge-ats-safe' : 'badge-creative'">
                      {{ isLinearAtsLayout(activePreset().layout) ? 'ATS 99% Safe' : 'Creative 2-Col' }}
                    </span>
                  </div>
                  <div class="fcv-form-stack">
                    <label class="field">
                      <span>Skills Display Style</span>
                      <select [ngModel]="cust().skillsStyle" (ngModelChange)="patchCust({ skillsStyle: $event })">
                        <option value="auto">Template Default</option>
                        <option value="bullets">Bulleted List</option>
                        <option value="pills">Modern Skill Pills</option>
                        <option value="grid2">2-Column Grid</option>
                        <option value="grid3">3-Column Grid</option>
                        <option value="comma">Compact Comma-Separated</option>
                      </select>
                    </label>
                    <div class="field">
                      <span>Languages Proficiency Indicator</span>
                      <div class="seg-row">
                        <button type="button" class="seg-btn" [class.active]="cust().langStyle === 'dots'" (click)="patchCust({ langStyle: 'dots' })">5-Dot Meter</button>
                        <button type="button" class="seg-btn" [class.active]="cust().langStyle === 'bars'" (click)="patchCust({ langStyle: 'bars' })">Progress Bar</button>
                        <button type="button" class="seg-btn" [class.active]="cust().langStyle === 'text'" (click)="patchCust({ langStyle: 'text' })">Text Level</button>
                      </div>
                    </div>
                    <div style="padding-top:10px;border-top:1px solid #e2e8f0">
                      <p class="muted" style="margin:0 0 8px;font-size:12px">
                        Atlantic Blue is ideal for direct-to-HR emails &amp; human review. For strict portal parsers (Workday, Naukri, Greenhouse), switch to Mercury Flow or export the ATS-Safe PDF directly.
                      </p>
                      <div class="btn-row">
                        <button type="button" class="btn btn-sm" (click)="selectTemplatePreset(allTemplates[1])">Switch to Mercury Flow</button>
                        <button type="button" class="btn btn-sm btn-accent" (click)="printPdf(true)">Export ATS-Safe PDF</button>
                      </div>
                    </div>
                  </div>
                </section>
              }
            </div>

            <!-- Right Sticky Live A4 Preview -->
            <div class="preview-col">
              <div class="fcv-preview-sticky">
                <div
                  class="stage-viewport"
                  [class.stage-3d-on]="stage3d()"
                  (mousemove)="onStageMove($event)"
                  (mouseleave)="resetTilt()"
                >
                  <div class="ats-paper-3d" [style.transform]="paperTransform()">
                    <div class="stage-glare" *ngIf="stage3d()" [style.background]="glareGradient()"></div>
                    <div
                      class="ats-paper"
                      [style.padding]="previewDocMode() === 'resume' && isFullBleedLayout() ? '0px' : (cust().marginY + 'px ' + cust().marginX + 'px')"
                      [style.overflow]="previewDocMode() === 'resume' && isFullBleedLayout() ? 'hidden' : 'visible'"
                      [innerHTML]="previewDocMode() === 'cover_letter' ? coverLetterHtml() : previewHtml()"
                    ></div>
                  </div>
                </div>
                <div class="stage-foot">
                  <span>Live A4 Preview &middot; {{ activePreset().layoutLabel }}</span>
                  <span>{{ activePreset().fontLabel }} &middot; {{ customFontPx() }}px</span>
                </div>
              </div>
            </div>
          </div>
        }
      }

      <!-- FLOWCV-STYLE "+ ADD CONTENT" 15-SECTION MODAL -->
      @if (addContentOpen()) {
        <div class="gal-backdrop" (click)="addContentOpen.set(false)">
          <div class="addc-modal" (click)="$event.stopPropagation()">
            <div class="addc-head">
              <h2>Add content</h2>
              <div class="addc-import-banner">
                <div>
                  <strong>Already have a resume?</strong>
                  <small>Import it to prefill your content.</small>
                </div>
                <button
                  type="button"
                  class="btn btn-sm btn-accent"
                  (click)="addContentOpen.set(false); importOpen.set(true)"
                >
                  Import resume
                </button>
              </div>
              <button type="button" class="addc-close" (click)="addContentOpen.set(false)" title="Close">&times;</button>
            </div>

            <div class="addc-grid">
              @for (card of addContentCatalog; track card.key) {
                <button
                  type="button"
                  class="addc-card"
                  [class.dashed]="card.dashed"
                  (click)="onSelectAddContent(card.key)"
                >
                  <div class="addc-card-title">
                    <span class="addc-ic">{{ card.icon }}</span>
                    <strong>{{ card.title }}</strong>
                  </div>
                  <p>{{ card.description }}</p>
                </button>
              }
            </div>
          </div>
        </div>
      }

      <!-- FLOWCV-STYLE RESUME TEMPLATES MODAL -->
      @if (galleryOpen()) {
        <div class="gal-backdrop" (click)="galleryOpen.set(false)">
          <div class="gal-modal" (click)="$event.stopPropagation()">
            <div class="gal-head">
              <div>
                <h3>Resume Templates</h3>
                <p class="muted" style="margin:2px 0 0;font-size:12.5px">
                  Choose a layout — switch templates anytime without losing your content.
                </p>
              </div>
              <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
                <div class="seg-row">
                  <button
                    type="button"
                    class="seg-btn"
                    [class.active]="galleryUniqueOnly()"
                    (click)="galleryUniqueOnly.set(true); galleryPage.set(1)"
                  >
                    Unique Designs (10)
                  </button>
                  <button
                    type="button"
                    class="seg-btn"
                    [class.active]="!galleryUniqueOnly()"
                    (click)="galleryUniqueOnly.set(false); galleryPage.set(1)"
                  >
                    All 200 Variations
                  </button>
                </div>
                <button type="button" class="addc-close" (click)="galleryOpen.set(false)" title="Close">&times;</button>
              </div>
            </div>

            <div class="gal-filters">
              <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap">
                <div class="gal-cats">
                  @for (cat of galleryCategories; track cat) {
                    <button
                      type="button"
                      class="gal-cat-btn"
                      [class.active]="galleryCategory() === cat"
                      (click)="galleryCategory.set(cat); galleryPage.set(1)"
                    >
                      {{ cat }}
                    </button>
                  }
                </div>
                @if (!galleryUniqueOnly()) {
                  <div style="display:flex;align-items:center;gap:6px;font-size:12px;color:#475569">
                    <button type="button" class="btn btn-sm" [disabled]="galleryPage() <= 1" (click)="galleryPage.set(galleryPage() - 1)">&larr; Prev</button>
                    <span>Page {{ galleryPage() }} / {{ galleryTotalPages() }} ({{ filteredGalleryTemplates().length }})</span>
                    <button type="button" class="btn btn-sm" [disabled]="galleryPage() >= galleryTotalPages()" (click)="galleryPage.set(galleryPage() + 1)">Next &rarr;</button>
                  </div>
                }
              </div>
              @if (!galleryUniqueOnly()) {
                <input
                  type="search"
                  class="gal-search"
                  [ngModel]="gallerySearch()"
                  (ngModelChange)="gallerySearch.set($event); galleryPage.set(1)"
                  placeholder="Search 200 variations (e.g. Atlantic, Mercury, Harvard, Serif, Mono, #045)..."
                />
              }
            </div>

            <div class="gal-grid">
              @for (t of pagedGalleryTemplates(); track t.id) {
                <button
                  type="button"
                  class="gal-card"
                  [class.active]="activePreset().id === t.id"
                  (click)="selectTemplatePreset(t); galleryOpen.set(false)"
                >
                  <div class="gal-live-frame">
                    <div class="gal-live-sheet" [innerHTML]="renderGalleryPreview(t.id)"></div>
                  </div>
                  <div class="gal-card-meta">
                    <div style="display:flex;justify-content:space-between;align-items:center;gap:6px">
                      <strong>{{ galleryUniqueOnly() ? t.layoutLabel : t.name }}</strong>
                      <span class="gal-ats-tag" [class.safe]="isLinearAtsLayout(t.layout)">
                        {{ isLinearAtsLayout(t.layout) ? 'ATS 99%' : '2-Col' }}
                      </span>
                    </div>
                    <small>{{ t.fontLabel }} &middot; {{ t.tags.slice(0, 3).join(' · ') }}</small>
                  </div>
                </button>
              }
            </div>
          </div>
        </div>
      }
    </div>
  `,
  styles: [`
    .studio-stack { display: flex; flex-direction: column; gap: 16px; }
    .fcv-topbar { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 12px; background: #fff; border: 1px solid #e2e8f0; border-radius: 14px; padding: 10px 14px; box-shadow: 0 2px 8px -2px rgba(15,23,42,0.06); position: sticky; top: 8px; z-index: 30; }
    .fcv-top-left, .fcv-top-right { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
    .fcv-divider { width: 1px; height: 22px; background: #e2e8f0; }
    .fcv-nav-btn { padding: 7px 12px; border-radius: 9px; border: 1px solid #e2e8f0; background: #f8fafc; color: #334155; font-size: 12.5px; font-weight: 700; cursor: pointer; }
    .fcv-nav-btn.active { background: var(--brand-navy, #0f172a); border-color: var(--brand-navy, #0f172a); color: #fff; }
    .fcv-mode-tabs { display: inline-flex; gap: 4px; background: #f1f5f9; padding: 3px; border-radius: 10px; }
    .fcv-tab-btn { padding: 6px 13px; border-radius: 8px; border: none; background: transparent; color: #475569; font-size: 12.5px; font-weight: 700; cursor: pointer; transition: all 0.14s ease; }
    .fcv-tab-btn.active { background: #fff; color: var(--brand-primary, #0284c7); box-shadow: 0 1px 3px rgba(15,23,42,0.1); }
    .fcv-cand-select { padding: 6px 10px; border-radius: 8px; border: 1px solid #cbd5e1; font-size: 12px; background: #fff; color: #0f172a; max-width: 190px; }
    .fcv-ats-pill { padding: 5px 10px; border-radius: 999px; font-size: 11.5px; font-weight: 600; background: #f1f5f9; color: #334155; }
    .fcv-ats-pill.good { background: #dcfce7; color: #166534; }
    .fcv-ats-pill.mid { background: #fef3c7; color: #92400e; }
    .fcv-ats-pill.low { background: #fee2e2; color: #991b1b; }
    .fcv-dl-wrap { position: relative; }
    .fcv-dl-btn { padding: 7px 14px; border-radius: 9px; border: none; background: var(--brand-navy, #0f172a); color: #fff; font-size: 12.5px; font-weight: 700; cursor: pointer; }
    .fcv-dl-btn:disabled { opacity: 0.5; cursor: not-allowed; }
    .fcv-dl-menu { position: absolute; right: 0; top: calc(100% + 6px); width: 230px; background: #fff; border: 1px solid #e2e8f0; border-radius: 12px; box-shadow: 0 16px 32px -8px rgba(15,23,42,0.2); padding: 6px; z-index: 60; display: flex; flex-direction: column; gap: 4px; }
    .fcv-dl-menu button { text-align: left; border: none; background: transparent; padding: 9px 10px; border-radius: 8px; cursor: pointer; display: flex; flex-direction: column; gap: 2px; }
    .fcv-dl-menu button:hover { background: #f1f5f9; }
    .fcv-dl-menu strong { font-size: 12.5px; color: #0f172a; }
    .fcv-dl-menu small { font-size: 11px; color: #64748b; }
    .fcv-overview { display: flex; flex-direction: column; gap: 16px; }
    .fcv-ov-head { display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; flex-wrap: wrap; }
    .fcv-ov-head h2 { margin: 0; font-size: 20px; color: #0f172a; }
    .fcv-ov-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(260px, 1fr)); gap: 18px; }
    .fcv-new-card { min-height: 360px; border-radius: 14px; border: 2px dashed #cbd5e1; background: #f8fafc; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 6px; cursor: pointer; color: #475569; transition: all 0.15s ease; }
    .fcv-new-card:hover { border-color: var(--brand-primary, #0284c7); background: var(--brand-primary-soft, #e0f2fe); color: var(--brand-navy, #0f172a); }
    .fcv-plus { font-size: 32px; line-height: 1; font-weight: 400; }
    .fcv-resume-card { background: #fff; border: 1px solid #e2e8f0; border-radius: 14px; overflow: hidden; display: flex; flex-direction: column; box-shadow: 0 2px 10px -4px rgba(15,23,42,0.08); }
    .fcv-resume-card.active { border-color: var(--brand-primary, #0284c7); box-shadow: 0 0 0 2px rgba(2,132,199,0.14); }
    .fcv-thumb-frame { position: relative; height: 290px; overflow: hidden; background: #f8fafc; border-bottom: 1px solid #e2e8f0; cursor: pointer; }
    .fcv-thumb-sheet { width: 720px; transform: scale(0.36); transform-origin: top left; pointer-events: none; background: #fff; }
    .fcv-ver-preview { height: 290px; padding: 24px; display: flex; flex-direction: column; justify-content: center; align-items: flex-start; gap: 8px; background: #f8fafc; border-bottom: 1px solid #e2e8f0; cursor: pointer; }
    .fcv-card-foot { padding: 12px 14px; display: flex; justify-content: space-between; align-items: center; gap: 8px; flex-wrap: wrap; }
    .fcv-card-foot strong { display: block; font-size: 13px; color: #0f172a; }
    .fcv-card-foot small { font-size: 11px; color: #64748b; }
    .fcv-card-actions { display: flex; gap: 6px; }
    .fcv-personal-card { padding: 16px; }
    .fcv-personal-top { display: flex; justify-content: space-between; align-items: center; gap: 12px; flex-wrap: wrap; }
    .fcv-personal-meta h3 { margin: 0; font-size: 16px; color: #0f172a; }
    .fcv-personal-lines { display: flex; gap: 6px; flex-wrap: wrap; font-size: 11.5px; color: #64748b; margin-top: 6px; }
    .fcv-mini-avatar { width: 46px; height: 46px; border-radius: 999px; background: var(--brand-navy, #1f2d3d); color: #fff; display: flex; align-items: center; justify-content: center; font-weight: 800; font-size: 14px; overflow: hidden; cursor: pointer; flex-shrink: 0; }
    .fcv-mini-avatar img { width: 100%; height: 100%; object-fit: cover; }
    .fcv-add-content-bar { display: flex; justify-content: center; padding: 8px 0 18px; }
    .fcv-add-btn { padding: 11px 22px; border-radius: 999px; border: none; background: linear-gradient(135deg, var(--brand-navy, #0f172a), var(--brand-primary, #0284c7)); color: #fff; font-size: 13px; font-weight: 700; cursor: pointer; box-shadow: 0 8px 20px -6px rgba(2,132,199,0.45); }
    .fcv-preview-sticky { position: sticky; top: 76px; display: flex; flex-direction: column; gap: 10px; }
    .fcv-cust-grid { display: grid; grid-template-columns: 112px minmax(300px, 420px) minmax(0, 1fr); gap: 16px; align-items: start; }
    @media (max-width: 1180px) { .fcv-cust-grid { grid-template-columns: 1fr; } .fcv-anchor-rail { flex-direction: row !important; overflow-x: auto; position: static !important; } }
    .fcv-anchor-rail { position: sticky; top: 76px; display: flex; flex-direction: column; gap: 4px; background: #fff; border: 1px solid #e2e8f0; border-radius: 12px; padding: 8px; }
    .fcv-anchor-rail button { text-align: left; border: none; background: transparent; padding: 8px 10px; border-radius: 8px; font-size: 12px; font-weight: 600; color: #475569; cursor: pointer; }
    .fcv-anchor-rail button.active { background: var(--brand-primary-soft, #e0f2fe); color: var(--brand-primary, #0284c7); font-weight: 700; }
    .fcv-cust-cards { display: flex; flex-direction: column; gap: 14px; }
    .fcv-cust-card h3 { margin: 0 0 10px; font-size: 14.5px; color: #0f172a; }
    .fcv-stepper-row { display: flex; justify-content: space-between; align-items: center; gap: 10px; margin-bottom: 6px; font-size: 12.5px; color: #334155; }
    .fcv-stepper { display: inline-flex; align-items: center; gap: 8px; background: #f8fafc; border: 1px solid #cbd5e1; border-radius: 8px; padding: 2px 6px; }
    .fcv-stepper button { width: 24px; height: 24px; border: none; background: transparent; font-size: 15px; font-weight: 700; color: #0f172a; cursor: pointer; }
    .fcv-stepper strong { min-width: 44px; text-align: center; font-size: 12px; }
    .fcv-form-stack { display: flex; flex-direction: column; gap: 12px; }
    .fcv-chk-stack { display: flex; flex-direction: column; gap: 8px; }
    .head-row { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: flex-start; gap: 12px; padding-bottom: 14px; border-bottom: 1px solid #e2e8f0; margin-bottom: 14px; }
    .head-row h2 { margin: 0; font-size: 16px; color: #0f172a; }
    .head-row p { margin: 3px 0 0; font-size: 12.5px; }
    .btn-row { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
    .btn-danger { border: 1px solid #fecaca !important; color: #b91c1c !important; background: #fff5f5 !important; font-weight: 600; transition: all 0.14s ease; }
    .btn-danger:hover:not(:disabled) { background: #fee2e2 !important; border-color: #ef4444 !important; color: #991b1b !important; }
    .btn-muted-off { border-color: #fde68a !important; background: #fffbeb !important; color: #92400e !important; }
    .btn-link { border: none; background: transparent; color: var(--brand-primary, #0284c7); font-size: 12px; font-weight: 600; cursor: pointer; padding: 2px 4px; }
    .btn-link:hover { text-decoration: underline; }
    .btn-link.danger { color: #b91c1c; }
    .btn-ai { border-color: #bae6fd; background: var(--brand-primary-soft, #e0f2fe); color: var(--brand-navy, #0f172a); font-weight: 600; }
    .btn-ai:hover:not(:disabled) { background: #bae6fd; border-color: var(--brand-primary, #0284c7); }
    .field-top { display: flex; justify-content: space-between; align-items: center; gap: 8px; }
    .tpl-picker { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
    .tpl-card { display: flex; align-items: center; gap: 7px; text-align: left; padding: 6px 8px; border-radius: 9px; border: 1px solid #cbd5e1; background: #f8fafc; cursor: pointer; transition: all 0.14s ease; }
    .tpl-card:hover { border-color: #94a3b8; background: #fff; }
    .tpl-card.active { border-color: var(--brand-primary, #0284c7); background: var(--brand-primary-soft, #e0f2fe); box-shadow: 0 0 0 2px rgba(2,132,199,0.14); }
    .tpl-dot { width: 10px; height: 26px; border-radius: 4px; flex-shrink: 0; }
    .tpl-info { display: flex; flex-direction: column; line-height: 1.2; min-width: 0; }
    .tpl-info strong { font-size: 11px; color: #0f172a; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .tpl-info small { font-size: 10px; color: #64748b; }
    .color-bar { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; padding: 8px 10px; border-radius: 9px; background: #f8fafc; border: 1px solid #e2e8f0; }
    .color-lbl { font-size: 11.5px; font-weight: 700; color: #475569; }
    .swatch-row { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
    .swatch-btn { width: 20px; height: 20px; border-radius: 999px; border: 2px solid #fff; box-shadow: 0 0 0 1px #cbd5e1; cursor: pointer; padding: 0; transition: transform 0.12s ease; }
    .swatch-btn:hover { transform: scale(1.12); }
    .swatch-btn.active { box-shadow: 0 0 0 2px #0f172a; transform: scale(1.15); }
    .custom-color-wrap { display: inline-flex; align-items: center; gap: 5px; padding: 2px 7px; border-radius: 999px; border: 1px solid #cbd5e1; background: #fff; cursor: pointer; font-size: 11px; }
    .custom-color-wrap input[type="color"] { width: 18px; height: 18px; border: none; padding: 0; background: transparent; cursor: pointer; }
    .stage-viewport { perspective: 1200px; padding: 10px 6px; border-radius: 12px; transition: background 0.25s ease; }
    .stage-viewport.stage-3d-on { background: radial-gradient(circle at 50% 20%, #f1f5f9 0%, #e2e8f0 100%); padding: 22px 18px; }
    .ats-paper-3d { position: relative; border-radius: 8px; transform-style: preserve-3d; transition: transform 0.16s ease-out, box-shadow 0.2s ease; background: #fff; }
    .ats-paper { min-height: 680px; background: #fff; padding: 22px 24px; border-radius: 8px; box-sizing: border-box; }
    .stage-3d-on .ats-paper-3d { box-shadow: 0 22px 44px -14px rgba(15, 23, 42, 0.28), 0 8px 18px -6px rgba(15, 23, 42, 0.16), 0 0 0 1px rgba(15, 23, 42, 0.08); }
    .stage-glare { position: absolute; inset: 0; pointer-events: none; border-radius: 8px; z-index: 2; }
    .stage-foot { display: flex; justify-content: space-between; align-items: center; gap: 8px; font-size: 11px; color: #64748b; flex-wrap: wrap; }
    .badge-ats-safe { background: #dcfce7; color: #166534; font-weight: 700; padding: 3px 8px; border-radius: 999px; font-size: 11px; }
    .badge-creative { background: #e0f2fe; color: #075985; font-weight: 700; padding: 3px 8px; border-radius: 999px; font-size: 11px; }
    .design-panel { padding: 10px 12px; border-radius: 10px; background: #f8fafc; border: 1px solid #e2e8f0; display: flex; flex-direction: column; gap: 10px; }
    .design-sliders { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 10px; }
    .design-sliders label { display: flex; flex-direction: column; gap: 4px; font-size: 11.5px; color: #475569; }
    .sec-order-row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
    .sec-chips { display: flex; gap: 6px; flex-wrap: wrap; }
    .sec-chip { display: inline-flex; align-items: center; gap: 4px; padding: 3px 8px; border-radius: 999px; background: #fff; border: 1px solid #cbd5e1; font-size: 11px; font-weight: 600; color: #0f172a; }
    .sec-chip button { border: none; background: transparent; cursor: pointer; font-size: 11px; padding: 0 2px; color: #0284c7; font-weight: 700; }
    .sec-chip button:disabled { opacity: 0.3; cursor: default; }
    .gal-ats-tag { padding: 2px 6px; border-radius: 999px; font-size: 9.5px; font-weight: 700; background: #e0f2fe; color: #075985; flex-shrink: 0; }
    .gal-ats-tag.safe { background: #dcfce7; color: #166534; }
    .gal-backdrop { position: fixed; inset: 0; background: rgba(15, 23, 42, 0.58); display: flex; align-items: center; justify-content: center; z-index: 120; padding: 16px; }
    .fcv-sec-title-input { font-size: 14px; font-weight: 700; color: #0f172a; border: 1px solid transparent; background: transparent; padding: 4px 6px; border-radius: 6px; width: 220px; }
    .fcv-sec-title-input:hover, .fcv-sec-title-input:focus { border-color: #cbd5e1; background: #fff; outline: none; }
    .addc-modal { background: #fff; border-radius: 18px; max-width: 1040px; width: 100%; max-height: 90vh; overflow-y: auto; padding: 24px 26px; display: flex; flex-direction: column; gap: 20px; box-shadow: 0 24px 60px -12px rgba(15, 23, 42, 0.35); }
    .addc-head { display: flex; align-items: center; justify-content: space-between; gap: 16px; flex-wrap: wrap; }
    .addc-head h2 { margin: 0; font-size: 26px; font-weight: 800; color: var(--brand-navy, #0f172a); letter-spacing: -0.02em; }
    .addc-import-banner { display: flex; align-items: center; gap: 14px; padding: 10px 16px; border-radius: 12px; background: var(--brand-primary-soft, #e0f2fe); border: 1px solid rgba(2, 132, 199, 0.22); }
    .addc-import-banner strong { display: block; font-size: 13px; color: var(--brand-navy, #0f172a); }
    .addc-import-banner small { display: block; font-size: 11.5px; color: #475569; }
    .addc-close { width: 34px; height: 34px; border-radius: 9px; border: 1px solid #e2e8f0; background: #fff; font-size: 20px; line-height: 1; color: #475569; cursor: pointer; display: grid; place-items: center; }
    .addc-close:hover { background: #f1f5f9; color: #0f172a; }
    .addc-grid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 12px; }
    @media (max-width: 960px) { .addc-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
    @media (max-width: 560px) { .addc-grid { grid-template-columns: 1fr; } }
    .addc-card { text-align: left; padding: 16px; border-radius: 12px; border: 1px solid #e2e8f0; background: #f8fafc; cursor: pointer; display: flex; flex-direction: column; gap: 6px; transition: all 0.14s ease; }
    .addc-card:hover { background: #fff; border-color: var(--brand-primary, #0284c7); box-shadow: 0 8px 20px -8px rgba(2, 132, 199, 0.22); transform: translateY(-1px); }
    .addc-card.dashed { border: 1.5px dashed #94a3b8; background: #fff; }
    .addc-card.dashed:hover { border-color: var(--brand-primary, #0284c7); background: var(--brand-primary-soft, #e0f2fe); }
    .addc-card-title { display: flex; align-items: center; gap: 8px; font-size: 14px; color: #0f172a; }
    .addc-ic { display: inline-grid; place-items: center; min-width: 24px; height: 22px; padding: 0 5px; border-radius: 6px; background: var(--brand-primary-soft, #e0f2fe); color: var(--brand-navy, #0f172a); font-size: 10px; font-weight: 800; letter-spacing: 0.04em; }
    .addc-card p { margin: 0; font-size: 12px; line-height: 1.45; color: #475569; }
    .fcv-edit-entry { background: #fff; border: 1.5px solid var(--brand-primary, #0284c7); border-radius: 14px; padding: 16px; display: flex; flex-direction: column; gap: 12px; box-shadow: 0 10px 26px -10px rgba(2, 132, 199, 0.2); }
    .fcv-ee-head { display: flex; justify-content: space-between; align-items: center; gap: 10px; }
    .fcv-ee-head h4 { margin: 0; font-size: 16px; font-weight: 800; color: var(--brand-navy, #0f172a); }
    .fcv-ee-actions { display: flex; align-items: center; gap: 6px; }
    .fcv-ee-tips-btn { border: none; background: transparent; color: #334155; font-size: 12px; font-weight: 700; cursor: pointer; padding: 5px 8px; border-radius: 8px; }
    .fcv-ee-tips-btn:hover { background: #f1f5f9; color: #0f172a; }
    .fcv-ee-icon-btn { width: 32px; height: 32px; border-radius: 8px; border: 1px solid #e2e8f0; background: #f8fafc; cursor: pointer; display: grid; place-items: center; font-size: 13px; }
    .fcv-ee-icon-btn:hover { background: #e2e8f0; }
    .fcv-ee-icon-btn.muted-off { opacity: 0.55; background: #fef2f2; border-color: #fecaca; }
    .fcv-ee-icon-btn.danger:hover { background: #fee2e2; border-color: #fca5a5; }
    .fcv-tips-box { padding: 10px 12px; border-radius: 10px; background: var(--brand-primary-soft, #e0f2fe); border: 1px solid rgba(2, 132, 199, 0.2); font-size: 12px; color: #1e293b; line-height: 1.45; }
    .fcv-title-link-row { display: flex; align-items: center; gap: 8px; }
    .fcv-title-link-row input { flex: 1; }
    .fcv-link-pill { padding: 7px 11px; border-radius: 8px; border: 1px solid #cbd5e1; background: #fff; color: #334155; font-size: 12px; font-weight: 600; cursor: pointer; white-space: nowrap; }
    .fcv-link-pill.active { border-color: var(--brand-primary, #0284c7); background: var(--brand-primary-soft, #e0f2fe); color: var(--brand-primary, #0284c7); }
    .fcv-rte-wrap { border: 1px solid #cbd5e1; border-radius: 10px; overflow: hidden; background: #fff; }
    .fcv-rte-toolbar { display: flex; align-items: center; gap: 4px; flex-wrap: wrap; padding: 6px 8px; background: #f8fafc; border-bottom: 1px solid #e2e8f0; }
    .fcv-rte-toolbar button { min-width: 28px; height: 28px; padding: 0 7px; border-radius: 6px; border: none; background: transparent; color: #334155; font-size: 12.5px; cursor: pointer; display: inline-flex; align-items: center; justify-content: center; }
    .fcv-rte-toolbar button:hover { background: #e2e8f0; color: #0f172a; }
    .fcv-rte-toolbar button.active { background: var(--brand-primary, #0284c7); color: #fff; }
    .fcv-rte-sep { width: 1px; height: 18px; background: #cbd5e1; margin: 0 4px; }
    .fcv-rte-area { width: 100%; border: none !important; border-radius: 0 !important; padding: 10px 12px; font-size: 12.5px; resize: vertical; box-sizing: border-box; outline: none; }
    .fcv-ee-done-bar { display: flex; justify-content: center; padding-top: 6px; border-top: 1px solid #e2e8f0; }
    .fcv-ee-done-btn { padding: 10px 32px; border-radius: 999px; border: none; background: linear-gradient(135deg, var(--brand-navy, #0f172a), var(--brand-primary, #0284c7)); color: #fff; font-size: 13.5px; font-weight: 700; cursor: pointer; box-shadow: 0 8px 18px -6px rgba(2, 132, 199, 0.45); }
    .fcv-entry-row { display: flex; justify-content: space-between; align-items: center; gap: 10px; padding: 11px 12px; border-radius: 10px; border: 1px solid #e2e8f0; background: #f8fafc; cursor: pointer; transition: all 0.14s ease; }
    .fcv-entry-row:hover { border-color: var(--brand-primary, #0284c7); background: #fff; }
    .fcv-entry-row.is-hidden { opacity: 0.55; }
    .fcv-entry-row-main { min-width: 0; display: flex; flex-direction: column; gap: 2px; }
    .fcv-entry-row-main strong { font-size: 13px; color: #0f172a; }
    .fcv-entry-row-main small { font-size: 11.5px; color: #64748b; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .fcv-entry-row-actions { display: flex; align-items: center; gap: 6px; flex-shrink: 0; }
    .gal-modal { background: #f4f4f1; border-radius: 18px; max-width: 1180px; width: 100%; max-height: 92vh; display: flex; flex-direction: column; padding: 24px 28px; gap: 16px; box-shadow: 0 24px 60px -12px rgba(15, 23, 42, 0.38); }
    .gal-head { display: flex; justify-content: space-between; align-items: center; gap: 12px; }
    .gal-head h3 { margin: 0; font-size: 22px; font-weight: 800; color: var(--brand-navy, #0f172a); }
    .gal-filters { display: flex; flex-direction: column; gap: 10px; }
    .gal-search { width: 100%; padding: 9px 12px; border: 1px solid #cbd5e1; border-radius: 10px; font-size: 13.5px; box-sizing: border-box; background: #fff; }
    .gal-cats { display: flex; gap: 8px; flex-wrap: wrap; }
    .gal-cat-btn { padding: 7px 16px; border-radius: 999px; border: 1px solid #cbd5e1; background: transparent; color: #1e293b; font-size: 13px; font-weight: 600; cursor: pointer; transition: all 0.14s ease; }
    .gal-cat-btn:hover { background: #fff; border-color: #64748b; }
    .gal-cat-btn.active { background: #fff; border-color: #fff; color: #0f172a; box-shadow: 0 2px 8px rgba(15,23,42,0.08); }
    .gal-grid { display: grid; grid-template-columns: repeat(3, 320px); justify-content: space-between; gap: 28px 20px; overflow-y: auto; padding: 8px 6px 18px; }
    @media (max-width: 1100px) { .gal-grid { grid-template-columns: repeat(2, 320px); justify-content: center; } }
    @media (max-width: 740px) { .gal-grid { grid-template-columns: 320px; justify-content: center; } }
    .gal-card { width: 320px; box-sizing: border-box; display: flex; flex-direction: column; gap: 10px; padding: 0; border: none; background: transparent; cursor: pointer; text-align: left; transition: transform 0.16s ease; }
    .gal-card:hover { transform: translateY(-4px); }
    .gal-live-frame { position: relative; box-sizing: border-box; width: 320px; height: 452px; overflow: hidden; border-radius: 6px; background: #fff; box-shadow: 0 10px 28px -8px rgba(15,23,42,0.16), 0 0 0 1px rgba(15,23,42,0.06); flex-shrink: 0; transition: box-shadow 0.16s ease; }
    .gal-card:hover .gal-live-frame { box-shadow: 0 18px 38px -10px rgba(15,23,42,0.24), 0 0 0 2px var(--brand-primary, #0284c7); }
    .gal-card.active .gal-live-frame { box-shadow: 0 16px 34px -10px rgba(2,132,199,0.28), 0 0 0 2.5px var(--brand-primary, #0284c7); }
    .gal-live-sheet { position: absolute; top: 0; left: 0; width: 794px; height: 1123px; box-sizing: border-box; padding: 0; transform: scale(0.40302); transform-origin: top left; pointer-events: none; background: #fff; text-align: left; overflow: hidden; }
    .gal-card-meta { display: flex; flex-direction: column; gap: 2px; }
    .gal-card-meta strong { font-size: 12.5px; color: #0f172a; }
    .gal-card-meta small { font-size: 11px; color: #64748b; }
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
    .ats-paper { background: #fff; border: 1px solid #cbd5e1; border-radius: 10px; padding: 22px 24px; font-size: 12.5px; line-height: 1.48; color: #0f172a; min-height: 840px; height: auto; box-shadow: 0 8px 24px -10px rgba(15, 23, 42, 0.14); }
  `],
})
export class CvStudioMfeComponent implements OnInit {
  readonly store = inject(InstituteStore);
  private readonly route = inject(ActivatedRoute);
  private readonly sanitizer = inject(DomSanitizer);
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

  readonly allTemplates = ALL_200_TEMPLATES;
  readonly accentSwatches = CURATED_ACCENT_SWATCHES;
  readonly featuredTemplates: CvTemplatePreset[] = [
    ALL_200_TEMPLATES[0],
    ALL_200_TEMPLATES[1],
    ALL_200_TEMPLATES[2],
    ALL_200_TEMPLATES[3],
    ALL_200_TEMPLATES[4],
    ALL_200_TEMPLATES[5],
  ];
  readonly galleryOpen = signal(false);
  readonly addContentOpen = signal(false);
  readonly editingProjectIdx = signal<number | null>(null);
  readonly projectTipsOpen = signal(false);
  readonly projectLinkOpen = signal(false);
  readonly addContentCatalog = ADD_CONTENT_CATALOG;
  readonly gallerySearch = signal('');
  readonly galleryCategory = signal('All');
  readonly galleryUniqueOnly = signal(true);
  readonly galleryPage = signal(1);
  readonly galleryPageSize = 12;
  readonly galleryCategories = ['All', 'Popular', 'Simple', 'Modern', 'Creative', 'Photo', 'Compact', 'First Job'];

  readonly stage3d = signal(false);
  readonly workspaceTab = signal<'overview' | 'content' | 'customize'>('content');
  readonly customizeAnchor = signal<CustomizeSectionId>('document');
  readonly cust = signal<CustomizeConfig>({ ...DEFAULT_CUSTOMIZE });
  readonly downloadMenuOpen = signal(false);
  readonly personalEditOpen = signal(false);
  readonly pageDensity = signal<'tight_1p' | 'full_2p'>('tight_1p');
  readonly previewDocMode = signal<'resume' | 'cover_letter'>('resume');
  readonly designPanelOpen = signal(true);
  readonly customFontPx = signal(11.5);
  readonly customLineHeight = signal(1.38);
  readonly customMarginPx = signal(22);
  readonly sectionOrder = signal<Array<'summary' | 'skills' | 'experience' | 'projects' | 'education' | 'certs'>>([
    'summary',
    'skills',
    'experience',
    'projects',
    'education',
    'certs',
  ]);
  readonly tiltX = signal(2);
  readonly tiltY = signal(-3);
  readonly glareX = signal(50);
  readonly glareY = signal(25);

  readonly form = signal<MasterCvForm>({
    candidateType: 'EXPERIENCED',
    templateId: 'tpl-001',
    accentColor: '#1f2d3d',
    showPhoto: true,
    photoDataUrl: '',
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
    languages: [
      { name: 'English', level: 5 },
      { name: 'Hindi', level: 4 },
    ],
    extraSections: [],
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

  readonly activePreset = computed(() => resolveTemplatePreset(this.form().templateId));

  readonly filteredGalleryTemplates = computed(() => {
    const q = this.gallerySearch().trim().toLowerCase();
    const cat = this.galleryCategory();
    const pool = this.galleryUniqueOnly() ? this.allTemplates.slice(0, 10) : this.allTemplates;
    return pool.filter((t) => {
      if (cat !== 'All' && !t.tags.includes(cat) && t.category !== cat) return false;
      if (!q) return true;
      return (
        t.name.toLowerCase().includes(q) ||
        t.id.toLowerCase().includes(q) ||
        t.layoutLabel.toLowerCase().includes(q) ||
        t.fontLabel.toLowerCase().includes(q) ||
        t.headerStyleLabel.toLowerCase().includes(q) ||
        t.tags.some((tg) => tg.toLowerCase().includes(q))
      );
    });
  });

  readonly galleryTotalPages = computed(() =>
    Math.max(1, Math.ceil(this.filteredGalleryTemplates().length / this.galleryPageSize))
  );

  readonly pagedGalleryTemplates = computed(() => {
    const start = (this.galleryPage() - 1) * this.galleryPageSize;
    return this.filteredGalleryTemplates().slice(start, start + this.galleryPageSize);
  });

  renderGalleryPreview(templateId: string): SafeHtml {
    const f = this.form();
    const preset = resolveTemplatePreset(templateId);
    const hasRichUserCv = f.experience.length >= 2 && f.education.length >= 1 && this.skillsList().length >= 5;
    const previewForm: MasterCvForm = hasRichUserCv
      ? { ...f, templateId, accentColor: preset.defaultAccent }
      : {
          ...f,
          candidateType: 'EXPERIENCED',
          templateId,
          accentColor: preset.defaultAccent,
          showPhoto: true,
          fullName: f.fullName || 'Priya Nair',
          headline: f.headline || 'Senior Cloud & Platform Engineer',
          email: f.email || 'priya.nair@email.com',
          phone: f.phone || '+91 98765 43210',
          location: f.location || 'Bengaluru, India',
          linkedinUrl: f.linkedinUrl || 'linkedin.com/in/priya-nair',
          githubUrl: f.githubUrl || 'github.com/priyanair',
          summary:
            'Results-driven Cloud & Platform Engineer with 5+ years of experience designing high-availability Kubernetes infrastructure, GitOps release pipelines, and FinOps cost optimization across cloud-native environments.',
          skillsText:
            'Kubernetes & EKS, Terraform & IaC, AWS Architecture, GitOps & ArgoCD, Python & Go, Prometheus & Grafana, CI/CD Automation, PostgreSQL, Linux Security',
          experience: [
            {
              role: 'Senior Cloud Platform Engineer',
              company: 'BrightPath Cloud Systems',
              startMonth: 'Jan',
              startYear: '2023',
              endMonth: '',
              endYear: '',
              current: true,
              location: 'Bengaluru, India',
              bulletsText:
                'Cut deployment lead time by 62% by migrating 24 microservices to GitOps & Amazon EKS.\nReduced monthly AWS infrastructure spend by 28% via Karpenter autoscaling and spot pools.\nMaintained 99.98% uptime SLA with end-to-end OpenTelemetry, Prometheus, and Grafana.',
            },
            {
              role: 'DevOps & Infrastructure Engineer',
              company: 'Horizon FinTech Solutions',
              startMonth: 'Jun',
              startYear: '2021',
              endMonth: 'Dec',
              endYear: '2022',
              current: false,
              location: 'Hyderabad, India',
              bulletsText:
                'Automated multi-account AWS VPC and RDS provisioning using modular Terraform.\nBuilt zero-downtime canary CI/CD workflows reducing rollback recovery under 2 minutes.',
            },
            {
              role: 'Systems Engineer',
              company: 'Kaveri Digital Technologies',
              startMonth: 'Jul',
              startYear: '2019',
              endMonth: 'May',
              endYear: '2021',
              current: false,
              location: 'Chennai, India',
              bulletsText:
                'Containerized legacy Java and Node.js applications, shrinking image sizes by 54%.\nImplemented automated backup verification and disaster-recovery runbooks.',
            },
          ],
          projects: [
            {
              name: 'Multi-Tenant Cloud FinOps & Observability Hub',
              techStack: 'Go, Prometheus, PostgreSQL, Kubernetes',
              bulletsText:
                'Built real-time pod right-sizing recommendations across 40+ services, saving $4,200/month.',
            },
          ],
          education: [
            {
              degree: 'B.E. in Computer Science & Engineering',
              stream: '',
              institution: 'Anna University',
              year: '2015 – 2019',
              score: '8.8 CGPA',
            },
          ],
          languages: [
            { name: 'English', level: 5 },
            { name: 'Hindi', level: 4 },
          ],
          extraSections: [],
          certificationsText:
            'AWS Certified Solutions Architect · Certified Kubernetes Administrator (CKA)',
        };
    return this.sanitizer.bypassSecurityTrustHtml(this.renderAtsHtml(previewForm, true));
  }

  readonly paperTransform = computed(() => {
    if (!this.stage3d()) return 'none';
    return `rotateX(${this.tiltX()}deg) rotateY(${this.tiltY()}deg) translateZ(8px)`;
  });

  readonly glareGradient = computed(
    () =>
      `radial-gradient(circle at ${this.glareX()}% ${this.glareY()}%, rgba(255,255,255,0.22) 0%, rgba(255,255,255,0) 60%)`
  );

  loadDemoSampleCv(): void {
    const f = this.form();
    this.patchForm({
      headline: f.headline || 'Cloud & DevOps Engineer',
      summary:
        'Cloud & DevOps Engineer with hands-on experience automating Kubernetes clusters, CI/CD release pipelines, and cost-efficient AWS infrastructure for high-availability microservices.',
      skillsText:
        'AWS, Kubernetes, Docker, Terraform, Jenkins, Linux, Python, Prometheus, Grafana, CI/CD, PostgreSQL, GitOps',
      experience: [
        {
          role: 'Cloud DevOps Engineer',
          company: 'Acme Cloud Systems',
          startMonth: 'Jun',
          startYear: '2023',
          endMonth: '',
          endYear: '',
          current: true,
          location: 'Bengaluru, India',
          bulletsText:
            'Cut deployment lead time by 62% by migrating 18 microservices to GitOps & Amazon EKS.\nReduced monthly AWS spend by 28% through autoscaling and spot instance node pools.\nBuilt end-to-end Prometheus & Grafana alerting maintaining 99.95% uptime SLA.',
        },
        {
          role: 'Systems Engineer',
          company: 'Kaveri Tech Solutions',
          startMonth: 'Jul',
          startYear: '2021',
          endMonth: 'May',
          endYear: '2023',
          current: false,
          location: 'Chennai, India',
          bulletsText:
            'Automated Terraform infrastructure provisioning across staging and production VPCs.\nContainerized Java & Node.js services with multi-stage Docker builds, shrinking image size by 54%.',
        },
      ],
      projects: [
        {
          name: 'Zero-Downtime Blue/Green Release Pipeline',
          techStack: 'Kubernetes, ArgoCD, GitHub Actions, Terraform',
          bulletsText:
            'Designed automated canary rollouts with instant health-check rollback across 3 AWS regions.\nReduced release failures by 78% and cut mean recovery time from 25 min to under 2 min.',
        },
        {
          name: 'Multi-Tenant Cloud Cost & Observability Hub',
          techStack: 'Python, Prometheus, Grafana, PostgreSQL, Docker',
          bulletsText:
            'Built real-time pod right-sizing alerts and FinOps dashboards tracking 40+ services, saving $4,200/month.',
        },
      ],
      education: [
        {
          degree: 'B.E. Computer Science',
          stream: 'Distributed Systems',
          institution: 'Anna University',
          year: '2021',
          score: '8.7 CGPA',
        },
      ],
      languages: [
        { name: 'English', level: 5 },
        { name: 'Hindi', level: 4 },
        { name: 'Tamil', level: 5 },
      ],
      certificationsText:
        'AWS Certified Solutions Architect · Certified Kubernetes Administrator (CKA)',
    });
    this.store.showToast('Loaded full sample CV — customize any field and click Save Master CV.');
  }

  selectTemplatePreset(t: CvTemplatePreset): void {
    this.patchForm({ templateId: t.id, accentColor: t.defaultAccent });
  }

  onStageMove(ev: MouseEvent): void {
    if (!this.stage3d()) return;
    const el = ev.currentTarget as HTMLElement | null;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const px = (ev.clientX - rect.left) / Math.max(1, rect.width);
    const py = (ev.clientY - rect.top) / Math.max(1, rect.height);
    this.tiltY.set(Number(((px - 0.5) * 10).toFixed(2)));
    this.tiltX.set(Number(((0.5 - py) * 8).toFixed(2)));
    this.glareX.set(Math.round(px * 100));
    this.glareY.set(Math.round(py * 100));
  }

  resetTilt(): void {
    this.tiltX.set(this.stage3d() ? 2 : 0);
    this.tiltY.set(this.stage3d() ? -3 : 0);
    this.glareX.set(50);
    this.glareY.set(25);
  }

  isLinearAtsLayout(layout: string): boolean {
    return !['dark_sidebar', 'stone_sidebar', 'swiss_grid', 'tech_terminal'].includes(layout);
  }

  isFullBleedLayout(): boolean {
    return true;
  }

  sectionLabel(sec: string): string {
    const map: Record<string, string> = {
      summary: 'Summary',
      skills: 'Skills',
      experience: 'Experience',
      projects: 'Projects',
      education: 'Education',
      certs: 'Certs',
    };
    return map[sec] || sec;
  }

  moveSection(idx: number, delta: number): void {
    const arr = [...this.sectionOrder()];
    const target = idx + delta;
    if (target < 0 || target >= arr.length) return;
    [arr[idx], arr[target]] = [arr[target], arr[idx]];
    this.sectionOrder.set(arr);
  }

  scrollToCustomize(id: CustomizeSectionId): void {
    this.customizeAnchor.set(id);
  }

  patchCust(patch: Partial<CustomizeConfig>): void {
    this.cust.update((c) => ({ ...c, ...patch }));
  }

  clampNum(v: number, min: number, max: number): number {
    return Math.min(max, Math.max(min, Number(v.toFixed(2))));
  }

  stepFontSize(delta: number): void {
    const next = Math.min(14, Math.max(10, Number((this.customFontPx() + delta).toFixed(1))));
    this.customFontPx.set(next);
  }

  stepLineHeight(delta: number): void {
    const next = Math.min(1.65, Math.max(1.2, Number((this.customLineHeight() + delta).toFixed(2))));
    this.customLineHeight.set(next);
  }

  stepMargin(delta: number): void {
    const next = Math.min(32, Math.max(12, this.customMarginPx() + delta));
    this.customMarginPx.set(next);
  }

  readonly previewRawHtml = computed(() => {
    this.customFontPx();
    this.customLineHeight();
    this.sectionOrder();
    this.cust();
    return this.renderAtsHtml(this.form());
  });
  readonly previewHtml = computed(() => this.sanitizer.bypassSecurityTrustHtml(this.previewRawHtml()));
  readonly coverLetterHtml = computed(() => this.sanitizer.bypassSecurityTrustHtml(this.renderCoverLetterHtml(this.form())));

  constructor() {
    // Auto-select candidate when store finishes hydrating after a hard refresh on /cv-builder
    effect(() => {
      if (this.selectedCandidateId()) return;
      const requestedId = this.route.snapshot.queryParamMap.get('candidateId') || '';
      const candidateId = this.store.isPersonalUser()
        ? this.store.personalCandidate()?.id || ''
        : requestedId || this.store.students()[0]?.id || '';
      if (candidateId) {
        queueMicrotask(() => {
          if (!this.selectedCandidateId()) {
            void this.onSelectCandidate(candidateId);
          }
        });
      }
    });
  }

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
    const langsRaw = Array.isArray(raw['languages']) ? (raw['languages'] as Array<Record<string, unknown>>) : [];
    const extraRaw = Array.isArray(raw['extraSections']) ? (raw['extraSections'] as Array<Record<string, unknown>>) : [];

    const preset = resolveTemplatePreset(String(raw['templateId'] || 'tpl-001'));
    const accent = sanitizeHexColor(String(raw['accentColor'] || ''), preset.defaultAccent);
    if (raw['customize'] && typeof raw['customize'] === 'object') {
      this.cust.set({ ...DEFAULT_CUSTOMIZE, ...(raw['customize'] as Partial<CustomizeConfig>) });
    }

    this.form.set({
      candidateType: raw['candidateType'] === 'FRESHER' ? 'FRESHER' : 'EXPERIENCED',
      templateId: preset.id,
      accentColor: accent,
      showPhoto: raw['showPhoto'] !== false,
      photoDataUrl: typeof raw['photoDataUrl'] === 'string' && raw['photoDataUrl'].startsWith('data:image/') ? raw['photoDataUrl'] : '',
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
        url: String(p['url'] || ''),
        startDate: String(p['startDate'] || ''),
        endDate: String(p['endDate'] || ''),
        hidden: Boolean(p['hidden']),
        align: (['left', 'center', 'right', 'justify'].includes(String(p['align'] || '')) ? String(p['align']) : 'left') as ProjectItem['align'],
        bulletsText: Array.isArray(p['bullets']) ? (p['bullets'] as string[]).join('\n') : String(p['bulletsText'] || ''),
      })),
      education: eduRaw.map((ed) => ({
        degree: String(ed['degree'] || ''),
        stream: String(ed['stream'] || ''),
        institution: String(ed['institution'] || ''),
        year: String(ed['year'] || ''),
        score: String(ed['score'] || ''),
      })),
      languages: langsRaw.length
        ? langsRaw.map((l) => ({
            name: String(l['name'] || ''),
            level: Math.min(5, Math.max(1, Number(l['level'] || 4))),
          }))
        : [
            { name: 'English', level: 5 },
            { name: 'Hindi', level: 4 },
          ],
      extraSections: extraRaw.map((sec, idx) => ({
        id: String(sec['id'] || `extra-${idx}`),
        kind: (['interests', 'courses', 'awards', 'organisations', 'publications', 'references', 'declaration', 'custom'].includes(
          String(sec['kind'] || '')
        )
          ? String(sec['kind'])
          : 'custom') as ExtraSection['kind'],
        title: String(sec['title'] || 'Custom Section'),
        items: Array.isArray(sec['items'])
          ? (sec['items'] as Array<Record<string, unknown>>).map((it) => ({
              title: String(it['title'] || ''),
              subtitle: String(it['subtitle'] || ''),
              date: String(it['date'] || ''),
              description: String(it['description'] || ''),
            }))
          : [],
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
    const nextIdx = this.form().projects.length;
    this.form.update((f) => ({
      ...f,
      projects: [
        ...f.projects,
        { name: '', techStack: '', url: '', startDate: '', endDate: '', hidden: false, align: 'left', bulletsText: '' },
      ],
    }));
    this.editingProjectIdx.set(nextIdx);
    this.projectLinkOpen.set(false);
    this.projectTipsOpen.set(false);
  }
  updateProject(idx: number, patch: Partial<ProjectItem>): void {
    this.form.update((f) => ({
      ...f,
      projects: f.projects.map((p, i) => (i === idx ? { ...p, ...patch } : p)),
    }));
  }
  removeProject(idx: number): void {
    this.form.update((f) => ({ ...f, projects: f.projects.filter((_, i) => i !== idx) }));
    if (this.editingProjectIdx() === idx) {
      this.editingProjectIdx.set(null);
    } else if ((this.editingProjectIdx() ?? -1) > idx) {
      this.editingProjectIdx.update((v) => (v !== null ? v - 1 : null));
    }
  }
  applyProjectFormat(idx: number, kind: 'bold' | 'italic' | 'underline' | 'bullet'): void {
    const p = this.form().projects[idx];
    if (!p) return;
    const cur = p.bulletsText || '';
    const snippet =
      kind === 'bold'
        ? '**Key achievement**'
        : kind === 'italic'
          ? '*highlight*'
          : kind === 'underline'
            ? '__metric__'
            : cur.trim()
              ? '\n• '
              : '• ';
    this.updateProject(idx, { bulletsText: kind === 'bullet' ? cur + snippet : (cur ? `${cur} ${snippet}` : snippet) });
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

  addLanguage(): void {
    this.form.update((f) => ({ ...f, languages: [...f.languages, { name: '', level: 4 }] }));
  }
  updateLanguage(idx: number, patch: Partial<LanguageItem>): void {
    this.form.update((f) => ({
      ...f,
      languages: f.languages.map((l, i) => (i === idx ? { ...l, ...patch } : l)),
    }));
  }
  removeLanguage(idx: number): void {
    this.form.update((f) => ({ ...f, languages: f.languages.filter((_, i) => i !== idx) }));
  }

  onSelectAddContent(key: string): void {
    this.addContentOpen.set(false);
    this.workspaceTab.set('content');
    if (key === 'experience') {
      this.addExperience();
      this.store.showToast('Added new Experience entry.');
      return;
    }
    if (key === 'projects') {
      this.addProject();
      this.store.showToast('Added new Project entry.');
      return;
    }
    if (key === 'education') {
      this.addEducation();
      this.store.showToast('Added new Education entry.');
      return;
    }
    if (key === 'languages') {
      this.addLanguage();
      this.store.showToast('Added new Language row.');
      return;
    }
    if (key === 'summary' || key === 'skills' || key === 'certificates') {
      this.store.showToast(`Scroll to ${key.charAt(0).toUpperCase() + key.slice(1)} in your Content panel.`);
      return;
    }
    const kind = (['interests', 'courses', 'awards', 'organisations', 'publications', 'references', 'declaration', 'custom'].includes(key)
      ? key
      : 'custom') as ExtraSection['kind'];
    const titleMap: Record<ExtraSection['kind'], string> = {
      interests: 'Interests',
      courses: 'Courses',
      awards: 'Awards',
      organisations: 'Organisations',
      publications: 'Publications',
      references: 'References',
      declaration: 'Declaration',
      custom: 'Custom Section',
    };
    const defaultItem: ExtraSectionItem =
      kind === 'declaration'
        ? {
            title: 'Declaration',
            subtitle: this.form().location || 'India',
            date: new Date().toISOString().slice(0, 10),
            description: 'I hereby declare that all information stated above is true to the best of my knowledge and belief.',
          }
        : { title: '', subtitle: '', date: '', description: '' };
    const newId = `${kind}-${Date.now()}`;
    this.form.update((f) => ({
      ...f,
      extraSections: [
        ...f.extraSections,
        { id: newId, kind, title: titleMap[kind], items: [defaultItem] },
      ],
    }));
    this.store.showToast(`Added "${titleMap[kind]}" section — fill in details to see it live.`);
    setTimeout(() => {
      document.getElementById(`cv-sec-${newId}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 60);
  }

  updateExtraSectionTitle(sIdx: number, title: string): void {
    this.form.update((f) => ({
      ...f,
      extraSections: f.extraSections.map((s, i) => (i === sIdx ? { ...s, title } : s)),
    }));
  }

  addExtraSectionItem(sIdx: number): void {
    this.form.update((f) => ({
      ...f,
      extraSections: f.extraSections.map((s, i) =>
        i === sIdx ? { ...s, items: [...s.items, { title: '', subtitle: '', date: '', description: '' }] } : s
      ),
    }));
  }

  updateExtraSectionItem(sIdx: number, iIdx: number, patch: Partial<ExtraSectionItem>): void {
    this.form.update((f) => ({
      ...f,
      extraSections: f.extraSections.map((s, i) =>
        i === sIdx
          ? { ...s, items: s.items.map((it, j) => (j === iIdx ? { ...it, ...patch } : it)) }
          : s
      ),
    }));
  }

  removeExtraSectionItem(sIdx: number, iIdx: number): void {
    this.form.update((f) => ({
      ...f,
      extraSections: f.extraSections.map((s, i) =>
        i === sIdx ? { ...s, items: s.items.filter((_, j) => j !== iIdx) } : s
      ),
    }));
  }

  removeExtraSection(sIdx: number): void {
    this.form.update((f) => ({
      ...f,
      extraSections: f.extraSections.filter((_, i) => i !== sIdx),
    }));
  }

  onPhotoSelected(ev: Event): void {
    const input = ev.target as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;
    if (file.size > 2 * 1024 * 1024) {
      this.store.showToast('Please choose an image smaller than 2 MB.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result || '');
      if (dataUrl.startsWith('data:image/')) {
        this.patchForm({ photoDataUrl: dataUrl, showPhoto: true });
      }
    };
    reader.readAsDataURL(file);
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
      accentColor: sanitizeHexColor(f.accentColor, '#1f2d3d'),
      showPhoto: f.showPhoto,
      photoDataUrl: f.photoDataUrl.startsWith('data:image/') ? f.photoDataUrl : '',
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
        url: (p.url || '').trim(),
        startDate: (p.startDate || '').trim(),
        endDate: (p.endDate || '').trim(),
        hidden: Boolean(p.hidden),
        align: p.align || 'left',
        bullets: p.bulletsText.split('\n').map((x) => x.trim()).filter(Boolean),
      })),
      education: f.education.map((ed) => ({
        degree: ed.degree.trim(),
        stream: ed.stream.trim(),
        institution: ed.institution.trim(),
        year: ed.year.trim(),
        score: ed.score.trim(),
      })),
      languages: f.languages
        .filter((l) => l.name.trim())
        .map((l) => ({ name: l.name.trim(), level: Math.min(5, Math.max(1, Number(l.level) || 4)) })),
      extraSections: f.extraSections.map((s) => ({
        id: s.id,
        kind: s.kind,
        title: s.title.trim() || 'Custom Section',
        items: s.items.map((it) => ({
          title: it.title.trim(),
          subtitle: it.subtitle.trim(),
          date: it.date.trim(),
          description: it.description.trim(),
        })),
      })),
      certifications: this.certsList(),
      customize: this.cust(),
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
          renderedHtml: this.previewRawHtml(),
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

  printPdf(forceLinearAts = false): void {
    const win = window.open('', '_blank', 'width=900,height=1050');
    if (!win) {
      this.store.showToast('Please allow pop-ups to print or save as PDF.');
      return;
    }
    const f = this.form();
    const docHtml =
      this.previewDocMode() === 'cover_letter'
        ? this.renderCoverLetterHtml(f)
        : forceLinearAts
          ? this.renderAtsHtml({ ...f, templateId: 'tpl-002' })
          : this.previewRawHtml();
    const docTitle =
      this.previewDocMode() === 'cover_letter'
        ? `${this.esc(f.fullName)} — Cover Letter`
        : `${this.esc(f.fullName)} — ${forceLinearAts ? 'ATS-Safe' : 'Visual'} Resume`;
    const c = this.cust();
    const isFullBleed =
      this.previewDocMode() === 'resume' &&
      (forceLinearAts || this.isFullBleedLayout());
    win.document.write(`<!doctype html><html><head><title>${docTitle}</title><style>@page{size:${c.pageFormat};margin:${isFullBleed ? '0' : '10mm'}}html,body{margin:0;padding:${isFullBleed ? '0' : `${c.marginY}px ${c.marginX}px`};font-family:Georgia,"Times New Roman",serif;color:#1a1f24;line-height:${this.customLineHeight()};font-size:${this.customFontPx()}px;-webkit-print-color-adjust:exact!important;print-color-adjust:exact!important}h1{margin:0 0 4px;font-size:22px}ul{margin:4px 0 10px;padding-left:18px}li{margin-bottom:3px}</style></head><body>${docHtml}</body></html>`);
    win.document.close();
    win.focus();
    setTimeout(() => win.print(), 250);
  }

  private renderCoverLetterHtml(f: MasterCvForm): string {
    const preset = resolveTemplatePreset(f.templateId);
    const accent = sanitizeHexColor(f.accentColor, preset.defaultAccent);
    const softTint = hexToSoftTint(accent, 0.08);
    const fullName = (f.fullName || 'Candidate Name').trim();
    const contact = [f.email, f.phone, f.location, f.linkedinUrl].map((x) => x.trim()).filter(Boolean).map((x) => this.esc(x)).join(' &middot; ');
    const topSkills = this.skillsList().slice(0, 6).join(', ');
    const today = new Date().toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' });
    return `<div style="font-family:${preset.fontFamily};font-size:${this.customFontPx()}px;line-height:${Math.max(1.5, this.customLineHeight())};color:#0f172a">
      <div style="border-bottom:3px solid ${accent};padding-bottom:12px;margin-bottom:18px">
        <div style="font-family:${preset.headingFontFamily};font-size:22px;font-weight:800;color:#0f172a">${this.esc(fullName)}</div>
        <div style="font-size:13px;font-weight:700;color:${accent};margin-top:2px">${this.esc(f.headline || 'Candidate')}</div>
        <div style="font-size:11px;color:#475569;margin-top:4px">${contact}</div>
      </div>
      <div style="font-size:11.5px;color:#64748b;margin-bottom:16px">${this.esc(today)}</div>
      <p style="margin:0 0 12px"><strong>Dear Hiring Manager,</strong></p>
      <p style="margin:0 0 12px;color:#334155">I am writing to express my strong interest in joining your team as a <strong>${this.esc(f.headline || 'key contributor')}</strong>. ${this.esc(f.summary || 'I bring hands-on execution, measurable delivery outcomes, and a focus on building reliable, high-impact systems.')}</p>
      ${topSkills ? `<div style="background:${softTint};border-left:3.5px solid ${accent};padding:10px 12px;border-radius:0 8px 8px 0;margin:0 0 12px;color:#1e293b"><strong>Core Verified Strengths:</strong> ${this.esc(topSkills)}</div>` : ''}
      <p style="margin:0 0 12px;color:#334155">Across my recent work and projects, I have focused on solving real engineering and business bottlenecks with measurable results. I would welcome the opportunity to discuss how my background aligns with your current priorities.</p>
      <p style="margin:18px 0 4px">Sincerely,</p>
      <div style="font-family:${preset.headingFontFamily};font-size:15px;font-weight:800;color:${accent}">${this.esc(fullName)}</div>
    </div>`;
  }

  private esc(v: string): string {
    return String(v || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
  }

  private formatRichInline(v: string): string {
    // Strictly escape HTML first so user input can never inject raw HTML/XSS, then convert safe markdown markers
    return this.esc(v)
      .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
      .replace(/__([^_]+)__/g, '<u>$1</u>')
      .replace(/\*([^*]+)\*/g, '<em>$1</em>');
  }

  private renderAtsHtml(f: MasterCvForm, isGalleryThumb = false): string {
    const preset = resolveTemplatePreset(f.templateId);
    const c = isGalleryThumb ? DEFAULT_CUSTOMIZE : this.cust();
    const accent = sanitizeHexColor(f.accentColor, preset.defaultAccent);
    const gradEnd = shiftHexForGradient(accent);
    const softTint = hexToSoftTint(accent, 0.09);
    const borderTint = hexToBorderTint(accent);
    const fontSize = `${isGalleryThumb ? 11.5 : this.customFontPx()}px`;
    const lineHeight = String(isGalleryThumb ? 1.42 : this.customLineHeight());

    const fontMap: Record<string, string> = {
      serif: 'Georgia, "Times New Roman", serif',
      sans: 'Inter, "Segoe UI", Arial, sans-serif',
      humanist: '"Trebuchet MS", "Segoe UI", sans-serif',
      editorial: '"Palatino Linotype", Palatino, Georgia, serif',
      mono: 'ui-monospace, SFMono-Regular, Menlo, monospace',
    };
    const activeBodyFont = c.bodyFont === 'auto' ? preset.fontFamily : fontMap[c.bodyFont] || preset.fontFamily;
    const activeHeadingFont = c.headingFont === 'auto' ? (c.bodyFont === 'auto' ? preset.headingFontFamily : activeBodyFont) : fontMap[c.headingFont] || preset.headingFontFamily;
    const effectiveHeaderStyle = c.headingStyle === 'auto' ? preset.headerStyle : c.headingStyle === 'shaded' ? 'pill_tag' : c.headingStyle;
    const headingTextTransform = c.headingCaps === 'capitalize' ? 'none' : 'uppercase';
    const headingColor = c.accentOnHeadings ? accent : '#1A1F24';
    const dateColor = c.accentOnDates ? accent : '#555E68';
    const photoRadius = c.photoShape === 'circle' ? '999px' : c.photoShape === 'rounded' ? '14px' : '2px';
    const photoBorderCss =
      c.photoBorder === 'none'
        ? 'none'
        : c.photoBorder === 'accent'
          ? `3px solid ${accent}`
          : '2px solid rgba(255,255,255,0.32)';

    const formatDateRange = (e: ExperienceItem): string => {
      const mNum = (m: string) => {
        const idx = MONTHS.findIndex((x) => x.toLowerCase() === (m || '').toLowerCase());
        return idx >= 0 ? String(idx + 1).padStart(2, '0') : '01';
      };
      if (c.dateFormat === 'YYYY') {
        return `${this.esc(e.startYear)} – ${e.current ? 'Present' : this.esc(e.endYear)}`;
      }
      if (c.dateFormat === 'MM/YYYY') {
        return `${mNum(e.startMonth)}/${this.esc(e.startYear)} – ${e.current ? 'Present' : `${mNum(e.endMonth)}/${this.esc(e.endYear)}`}`;
      }
      return `${this.esc(e.startMonth)} ${this.esc(e.startYear)} – ${e.current ? 'Present' : `${this.esc(e.endMonth)} ${this.esc(e.endYear)}`}`;
    };

    const fullName = (f.fullName || 'Candidate Name').trim();
    const initials = fullName
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((w) => w[0]?.toUpperCase() || '')
      .join('') || 'CV';

    const contactParts = [f.email, f.phone, f.location, f.linkedinUrl, f.githubUrl]
      .map((x) => x.trim())
      .filter(Boolean)
      .map((x) => this.esc(x));
    const sepStr = c.contactSep === 'bar' ? ' | ' : ' &middot; ';
    const contact = contactParts.join(sepStr);

    const skills = (f.skillsText || '')
      .split(/[,;\n]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    const certs = (f.certificationsText || '')
      .split(/[,;\n·]+/)
      .map((x) => x.trim())
      .filter(Boolean);

    const secHeading = (title: string, onDark = false) => {
      const hFont = `font-family:${activeHeadingFont}`;
      const sz = `${c.headingSizePx}px`;
      if (onDark) {
        return `<h2 style="${hFont};font-size:${sz};text-transform:${headingTextTransform};letter-spacing:.12em;color:rgba(255,255,255,0.9);border-bottom:1px solid rgba(255,255,255,0.22);padding-bottom:4px;margin:12px 0 7px">${title}</h2>`;
      }
      if (effectiveHeaderStyle === 'pill_tag') {
        return `<h2 style="${hFont};font-size:${sz};text-transform:${headingTextTransform};letter-spacing:.09em;color:${headingColor};background:${softTint};border-left:3.5px solid ${headingColor};padding:4px 9px;border-radius:0 6px 6px 0;margin:13px 0 7px">${title}</h2>`;
      }
      if (effectiveHeaderStyle === 'framed') {
        return `<h2 style="${hFont};font-size:${sz};text-transform:${headingTextTransform};letter-spacing:.09em;color:${headingColor};border:1.5px solid ${borderTint};border-radius:6px;padding:3px 9px;display:inline-block;margin:13px 0 7px">${title}</h2>`;
      }
      if (effectiveHeaderStyle === 'clean_caps') {
        return `<h2 style="${hFont};font-size:${sz};text-transform:${headingTextTransform};letter-spacing:.14em;color:${headingColor};font-weight:800;margin:13px 0 6px">${title}</h2>`;
      }
      return `<h2 style="${hFont};font-size:${sz};text-transform:${headingTextTransform};letter-spacing:.08em;color:${headingColor};border-bottom:2px solid ${headingColor};padding-bottom:3px;margin:13px 0 7px">${title}</h2>`;
    };

    const renderSkillsCustom = (defaultMode: 'bullets' | 'pills' | 'grid3' | 'comma' = 'pills', onDark = false) => {
      if (!skills.length) return '';
      const mode = c.skillsStyle === 'auto' ? defaultMode : c.skillsStyle;
      if (mode === 'comma') {
        return `<p style="margin:0;color:${onDark ? '#DCE3EA' : '#2F363D'};line-height:1.5">${skills.map((s) => this.esc(s)).join(', ')}</p>`;
      }
      if (mode === 'bullets') {
        return `<ul style="margin:0;padding-left:16px;color:${onDark ? '#DCE3EA' : '#2F363D'};line-height:1.52">${skills.map((s) => `<li style="margin-bottom:3px">${this.esc(s)}</li>`).join('')}</ul>`;
      }
      if (mode === 'grid2' || mode === 'grid3') {
        const cols = mode === 'grid2' ? 2 : 3;
        return `<div style="display:grid;grid-template-columns:repeat(${cols},minmax(0,1fr));gap:5px 14px;font-size:11px;color:${onDark ? '#DCE3EA' : '#2F363D'}">${skills.map((s) => `<div>&bull; ${this.esc(s)}</div>`).join('')}</div>`;
      }
      return `<div style="display:flex;flex-wrap:wrap;gap:5px">${skills
        .map((s) =>
          onDark
            ? `<span style="display:inline-block;padding:3px 8px;border-radius:999px;font-size:10.5px;font-weight:600;background:rgba(255,255,255,0.14);color:#fff;border:1px solid rgba(255,255,255,0.25)">${this.esc(s)}</span>`
            : `<span style="display:inline-block;padding:3px 9px;border-radius:999px;font-size:10.5px;font-weight:700;background:${softTint};color:${accent};border:1px solid ${borderTint}">${this.esc(s)}</span>`
        )
        .join('')}</div>`;
    };

    const renderSkillPills = (onDark = false) => renderSkillsCustom('pills', onDark);

    const renderSkillMeters = () =>
      skills.length
        ? `<div style="display:flex;flex-direction:column;gap:6px">${skills
            .slice(0, 8)
            .map((s, idx) => {
              const pct = Math.max(68, 96 - idx * 4);
              return `<div><div style="display:flex;justify-content:space-between;font-size:11px;font-weight:600;margin-bottom:2px"><span>${this.esc(s)}</span><span style="color:${accent}">${pct}%</span></div><div style="height:5px;border-radius:999px;background:#e2e8f0;overflow:hidden"><div style="width:${pct}%;height:100%;background:linear-gradient(90deg,${accent},${gradEnd});border-radius:999px"></div></div></div>`;
            })
            .join('')}</div>`
        : '';

    const renderExpBlocks = (timeline = false, carded = false) =>
      f.experience.length
        ? f.experience
            .map((e) => {
              const dates = `${this.esc(e.startMonth)} ${this.esc(e.startYear)} – ${e.current ? 'Present' : `${this.esc(e.endMonth)} ${this.esc(e.endYear)}`}`;
              const bullets = e.bulletsText
                .split('\n')
                .map((b) => b.trim())
                .filter(Boolean)
                .map((b) => `<li style="margin-bottom:2px">${this.esc(b)}</li>`)
                .join('');
              if (timeline) {
                return `<div style="position:relative;padding-left:16px;border-left:2px solid ${borderTint};margin-bottom:11px"><span style="position:absolute;left:-6px;top:3px;width:10px;height:10px;border-radius:999px;background:${accent};border:2px solid #fff;box-shadow:0 0 0 1px ${accent}"></span><div style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap"><strong style="color:#0f172a">${this.esc(e.role || 'Role')}</strong><span style="padding:1px 7px;border-radius:999px;background:${softTint};color:${accent};font-size:10.5px;font-weight:700">${dates}</span></div><div style="font-size:11.5px;color:${accent};font-weight:600;margin-top:1px">${this.esc(e.company || 'Company')}${e.location ? ` · ${this.esc(e.location)}` : ''}</div>${bullets ? `<ul style="margin:4px 0 0;padding-left:16px;color:#334155">${bullets}</ul>` : ''}</div>`;
              }
              if (carded) {
                return `<div style="padding:10px 12px;border-radius:8px;border:1px solid #e2e8f0;border-left:3.5px solid ${accent};background:#fff;margin-bottom:9px"><div style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap"><strong style="color:#0f172a">${this.esc(e.role || 'Role')} — ${this.esc(e.company || 'Company')}</strong><span style="color:${accent};font-size:11px;font-weight:700">${dates}</span></div>${bullets ? `<ul style="margin:4px 0 0;padding-left:16px;color:#334155">${bullets}</ul>` : ''}</div>`;
              }
              return `<div style="margin-bottom:9px"><div style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap"><strong>${this.esc(e.role || 'Role')} — ${this.esc(e.company || 'Company')}</strong><span style="color:#475569;font-size:11px">${dates}${e.location ? ` · ${this.esc(e.location)}` : ''}</span></div>${bullets ? `<ul style="margin:4px 0 0;padding-left:16px;color:#334155">${bullets}</ul>` : ''}</div>`;
            })
            .join('')
        : '';

    const visibleProjects = f.projects.filter((p) => !p.hidden);
    const renderProjBlocks = (carded = false) =>
      visibleProjects.length
        ? visibleProjects
            .map((p) => {
              const pDates = [p.startDate?.trim(), p.endDate?.trim()].filter(Boolean).join(' – ');
              const pUrl = (p.url || '').trim().replace(/^https?:\/\/(www\.)?/i, '');
              const pLinkStyle = `${c.linkUnderline ? 'text-decoration:underline;' : ''}${c.linkBlue ? 'color:#2563eb;' : `color:${accent};`}`;
              const bullets = p.bulletsText
                .split('\n')
                .map((b) => b.replace(/^[•\-*]\s*/, '').trim())
                .filter(Boolean)
                .map((b) => `<li>${this.formatRichInline(b)}</li>`)
                .join('');
              const alignCss = p.align ? `text-align:${p.align};` : '';
              return carded
                ? `<div style="padding:9px 11px;border-radius:8px;background:${softTint};border:1px solid ${borderTint};margin-bottom:8px;${alignCss}"><div style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap"><span style="font-weight:700;color:#0f172a">${this.esc(p.name || 'Project')}${pUrl ? ` <span style="font-size:10px;font-weight:600;${pLinkStyle}">(${this.esc(pUrl)})</span>` : ''}</span>${pDates ? `<span style="font-size:10.5px;color:${dateColor}">${this.esc(pDates)}</span>` : ''}</div>${p.techStack ? `<div style="font-size:10.5px;color:${accent};font-weight:600;margin-top:1px">${this.esc(p.techStack)}</div>` : ''}${bullets ? `<ul style="margin:4px 0 0;padding-left:16px;color:#334155">${bullets}</ul>` : ''}</div>`
                : `<div style="margin-bottom:8px;${alignCss}"><div style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap"><span><strong>${this.esc(p.name || 'Project')}</strong>${p.techStack ? ` <span style="color:${accent};font-size:11px;font-weight:600">(${this.esc(p.techStack)})</span>` : ''}${pUrl ? ` <span style="font-size:10px;${pLinkStyle}">${this.esc(pUrl)}</span>` : ''}</span>${pDates ? `<span style="font-size:10.5px;color:${dateColor}">${this.esc(pDates)}</span>` : ''}</div>${bullets ? `<ul style="margin:4px 0 0;padding-left:16px;color:#334155">${bullets}</ul>` : ''}</div>`;
            })
            .join('')
        : '';

    const renderEduBlocks = (onDark = false) =>
      f.education.length
        ? f.education
            .map(
              (ed) =>
                `<div style="margin-bottom:6px;${onDark ? 'color:rgba(255,255,255,0.92)' : ''}"><div style="font-weight:700">${this.esc(ed.degree)}${ed.stream ? ` — ${this.esc(ed.stream)}` : ''}</div><div style="font-size:11px;${onDark ? 'color:rgba(255,255,255,0.72)' : 'color:#475569'}">${this.esc(ed.institution)} · ${this.esc(ed.year)}${ed.score ? ` · ${this.esc(ed.score)}` : ''}</div></div>`
            )
            .join('')
        : '';

    const expTitle = f.candidateType === 'FRESHER' ? 'Internships & Training' : 'Experience';
    const projTitle = f.candidateType === 'FRESHER' ? 'Featured Projects' : 'Key Projects';
    const wrapStyle = `font-family:${activeBodyFont};font-size:${fontSize};line-height:${lineHeight};color:#0f172a;background:#fff`;

    const footerParts: string[] = [];
    if (c.footerName && fullName) footerParts.push(this.esc(fullName));
    if (c.footerEmail && f.email.trim()) footerParts.push(this.esc(f.email.trim()));
    if (c.footerPageNum) footerParts.push('Page 1 of 1');
    const docFooterHtml = footerParts.length
      ? `<div style="margin-top:20px;padding-top:8px;border-top:1px solid #e2e8f0;display:flex;justify-content:space-between;align-items:center;font-size:9.5px;color:#64748b">${footerParts.map((fp) => `<span>${fp}</span>`).join('')}</div>`
      : '';

    const certsBlock = certs.length
      ? `${secHeading('Certifications')}<p style="margin:0;color:#334155">${certs.map((ct) => this.esc(ct)).join(' · ')}</p>`
      : '';

    const renderExtraSectionsHtml = (bannerFn?: (title: string) => string) => {
      const sections = (f.extraSections || []).filter((s) =>
        s.items.some((it) => it.title.trim() || it.subtitle.trim() || it.description.trim())
      );
      if (!sections.length) return '';
      return sections
        .map((s) => {
          const head = bannerFn ? bannerFn(s.title || 'Additional') : secHeading(s.title || 'Additional');
          const rows = s.items
            .filter((it) => it.title.trim() || it.subtitle.trim() || it.description.trim())
            .map((it) => {
              const titleLine = it.title.trim()
                ? `<div style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap"><strong style="font-size:${c.entryTitlePx}px;color:#1A1F24">${this.esc(it.title)}</strong>${it.date.trim() ? `<span style="font-size:10.5px;color:${dateColor}">${this.esc(it.date)}</span>` : ''}</div>`
                : '';
              const subLine = it.subtitle.trim()
                ? `<div style="font-size:11px;color:#475569;margin-top:1px">${this.esc(it.subtitle)}</div>`
                : '';
              const descLine = it.description.trim()
                ? `<p style="margin:3px 0 0;color:#2F363D;line-height:1.45">${this.esc(it.description)}</p>`
                : '';
              return `<div style="margin-bottom:${Math.max(8, c.entryGapPx - 4)}px">${titleLine}${subLine}${descLine}</div>`;
            })
            .join('');
          return `${head}${rows}`;
        })
        .join('');
    };

    const emptyGuide = (sectionName: string, hint: string) =>
      `<div style="margin:10px 0;padding:10px 12px;border:1.5px dashed #cbd5e1;border-radius:8px;background:#f8fafc;color:#64748b;font-size:11.5px"><strong style="color:#475569">${sectionName}</strong> &mdash; ${hint}</div>`;

    const expContent = f.experience.length
      ? `${secHeading(expTitle)}${renderExpBlocks(true, false)}`
      : emptyGuide(expTitle, 'Add your roles on the left or click "Load Sample CV" above');
    const expPlainContent = f.experience.length
      ? `${secHeading(expTitle)}${renderExpBlocks(false, false)}`
      : emptyGuide(expTitle, 'Add your roles on the left or click "Load Sample CV" above');
    const expCardContent = f.experience.length
      ? `${secHeading(expTitle)}${renderExpBlocks(false, true)}`
      : emptyGuide(expTitle, 'Add your roles on the left or click "Load Sample CV" above');
    const projCardContent = f.projects.length
      ? `${secHeading(projTitle)}${renderProjBlocks(true)}`
      : emptyGuide(projTitle, 'Add 1–3 featured projects with tech stack & measurable outcomes');
    const eduContent = f.education.length
      ? `${secHeading('Education')}${renderEduBlocks()}`
      : emptyGuide('Education', 'Add your degree, college & graduation year');

    // Inline monochrome crisp SVG icons matching FlowCV Atlantic Blue & Mercury Flow
    const svgIcon = (name: string, color: string, size = 12) => {
      const p: Record<string, string> = {
        mail: '<path d="M2 4a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V4zm2 0 6 4.2L16 4H4z"/>',
        phone: '<path d="M4.2 2h2.6l1.3 3.4-1.7 1.3a9.5 9.5 0 0 0 4.9 4.9l1.3-1.7L16 11.2v2.6A1.7 1.7 0 0 1 14.3 15.5C8.1 15.5 2.5 9.9 2.5 3.7A1.7 1.7 0 0 1 4.2 2z"/>',
        pin: '<path d="M9 1.5A5.25 5.25 0 0 0 3.75 6.75C3.75 10.6 9 16.5 9 16.5s5.25-5.9 5.25-9.75A5.25 5.25 0 0 0 9 1.5zm0 7.1a1.85 1.85 0 1 1 0-3.7 1.85 1.85 0 0 1 0 3.7z"/>',
        linkedin: '<path d="M3 2h12a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1V3a1 1 0 0 1 1-1zm2.8 5.2H4.2v6.6h1.6V7.2zM5 4.3a1 1 0 1 0 0 2 1 1 0 0 0 0-2zm8.8 5.1c0-1.6-.9-2.4-2.2-2.4-1 0-1.6.5-1.9 1v-.8H8.1v6.6h1.6V10c0-.8.4-1.4 1.2-1.4.7 0 1.2.4 1.2 1.4v3.8h1.7V9.4z"/>',
        link: '<path d="M7.6 10.4a3.2 3.2 0 0 0 4.5 0l2.4-2.4a3.2 3.2 0 0 0-4.5-4.5L8.7 4.8m1.7 2.8a3.2 3.2 0 0 0-4.5 0L3.5 10a3.2 3.2 0 0 0 4.5 4.5l1.3-1.3" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/>',
        profile: '<path d="M3 3h12a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1zm3.5 3a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3zM4 12.5c0-1.3 1.1-2 2.5-2s2.5.7 2.5 2H4zm6-5.5h4v1.4h-4V7zm0 3h4v1.4h-4V10z"/>',
        globe: '<path d="M9 1.5a7.5 7.5 0 1 0 0 15 7.5 7.5 0 0 0 0-15zm4.8 4.5h-2.1a11 11 0 0 0-1-2.8 6 6 0 0 1 3.1 2.8zM9 3.1c.6.8 1.1 1.8 1.4 2.9H7.6c.3-1.1.8-2.1 1.4-2.9zM3.2 10.5A5.9 5.9 0 0 1 3 9c0-.5.1-1 .2-1.5h2.5c-.1.5-.1 1-.1 1.5s0 1 .1 1.5H3.2zm1 1.5h2.1c.2 1 .6 2 1 2.8a6 6 0 0 1-3.1-2.8zm2.1-6H4.2a6 6 0 0 1 3.1-2.8c-.4.8-.8 1.8-1 2.8zM9 14.9c-.6-.8-1.1-1.8-1.4-2.9h2.8c-.3 1.1-.8 2.1-1.4 2.9zm1.7-4.4H7.3c-.1-.5-.2-1-.2-1.5s.1-1 .2-1.5h3.4c.1.5.2 1 .2 1.5s-.1 1-.2 1.5zm0 4.3c.4-.8.8-1.8 1-2.8h2.1a6 6 0 0 1-3.1 2.8zm1.6-4.3c.1-.5.1-1 .1-1.5s0-1-.1-1.5h2.5c.1.5.2 1 .2 1.5s-.1 1-.2 1.5h-2.5z"/>',
        award: '<path d="M9 1.5a4.5 4.5 0 1 0 0 9 4.5 4.5 0 0 0 0-9zm0 2a2.5 2.5 0 1 1 0 5 2.5 2.5 0 0 1 0-5zM5.8 10.8 4.5 16.5 9 14.3l4.5 2.2-1.3-5.7a5.8 5.8 0 0 1-6.4 0z"/>',
        briefcase: '<path d="M6.5 3A1.5 1.5 0 0 1 8 1.5h2A1.5 1.5 0 0 1 11.5 3v1H15a1.5 1.5 0 0 1 1.5 1.5v8.5A1.5 1.5 0 0 1 15 15.5H3A1.5 1.5 0 0 1 1.5 14V5.5A1.5 1.5 0 0 1 3 4h3.5V3zm1.5 0v1h2V3H8z"/>',
        edu: '<path d="M9 2 1 6l8 4 6.5-3.25V12H17V6L9 2zm-4.5 6.9V12c0 1.4 2 2.5 4.5 2.5s4.5-1.1 4.5-2.5V8.9L9 11.2 4.5 8.9z"/>',
        skills: '<path d="M9 1.8a5.2 5.2 0 0 0-5.2 5.2c0 1.8.9 3.4 2.2 4.3V14a1 1 0 0 0 1 1h4a1 1 0 0 0 1-1v-2.7c1.3-.9 2.2-2.5 2.2-4.3A5.2 5.2 0 0 0 9 1.8zm-1.5 14.4h3v1h-3v-1z"/>',
        project: '<path d="M2.5 3.5A1.5 1.5 0 0 1 4 2h3.5l1.5 1.8H14A1.5 1.5 0 0 1 15.5 5.3v8.2A1.5 1.5 0 0 1 14 15H4a1.5 1.5 0 0 1-1.5-1.5v-10z"/>',
      };
      return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 18 18" width="${size}" height="${size}" fill="${color}" style="color:${color};flex-shrink:0;display:inline-block;vertical-align:middle">${p[name] || ''}</svg>`;
    };

    const renderLangDots = (level: number, onDark = true) => {
      if (c.langStyle === 'text') {
        const labels = ['', 'Beginner', 'Basic', 'Good', 'Fluent', 'Native'];
        return `<span style="font-size:10px;opacity:.85">${labels[level] || 'Fluent'}</span>`;
      }
      if (c.langStyle === 'bars') {
        const pct = Math.min(100, Math.max(20, level * 20));
        const fill = onDark ? '#DCE3EA' : accent;
        const track = onDark ? 'rgba(255,255,255,0.2)' : '#E2E8F0';
        return `<span style="display:inline-block;width:62px;height:5px;border-radius:999px;background:${track};overflow:hidden"><span style="display:block;width:${pct}%;height:100%;background:${fill};border-radius:999px"></span></span>`;
      }
      const filled = onDark ? '#DCE3EA' : '#1A1F24';
      const empty = onDark ? 'rgba(255,255,255,0.24)' : '#D1D5DB';
      return `<span style="display:inline-flex;gap:5px;align-items:center">${[1, 2, 3, 4, 5]
        .map((n) => `<span style="width:6.5px;height:6.5px;border-radius:999px;background:${n <= level ? filled : empty};display:inline-block"></span>`)
        .join('')}</span>`;
    };

    const langs = (f.languages || []).filter((l) => l.name.trim());
    const safePhoto = f.showPhoto && f.photoDataUrl && f.photoDataUrl.startsWith('data:image/') ? f.photoDataUrl : '';

    // 1. ATLANTIC BLUE — Exact FlowCV Flagship (Full-Bleed Sidebar + Crisp White Main Column)
    if (preset.layout === 'dark_sidebar') {
      const sideBanner = (icon: string, label: string) =>
        `<div style="background:rgba(255,255,255,0.10);padding:5px 10px;border-radius:2px;margin:20px 0 11px;display:flex;align-items:center;justify-content:center;gap:7px">${c.headingIcons === 'filled' ? svgIcon(icon, '#FFFFFF', 12) : ''}<span style="font-family:${activeHeadingFont};font-size:${c.headingSizePx}px;font-weight:700;text-transform:${headingTextTransform};letter-spacing:.09em;color:#FFFFFF">${label}</span></div>`;
      const mainBanner = (icon: string, label: string, first = false) =>
        `<div style="background:#EFEFEF;padding:5px 10px;border-radius:2px;margin:${first ? '0' : '20px'} 0 12px;display:flex;align-items:center;justify-content:center;gap:7px">${c.headingIcons === 'filled' ? svgIcon(icon, c.accentOnHeadings ? accent : '#1A1F24', 12) : ''}<span style="font-family:${activeHeadingFont};font-size:${c.headingSizePx}px;font-weight:700;text-transform:${headingTextTransform};letter-spacing:.09em;color:${headingColor}">${label}</span></div>`;

      const contactItems: Array<{ icon: string; val: string; isLink?: boolean }> = [
        { icon: 'mail', val: f.email.trim() },
        { icon: 'phone', val: f.phone.trim() },
        { icon: 'pin', val: f.location.trim() },
        { icon: 'linkedin', val: f.linkedinUrl.trim().replace(/^https?:\/\/(www\.)?/i, ''), isLink: true },
        { icon: 'link', val: (f.githubUrl || f.portfolioUrl).trim().replace(/^https?:\/\/(www\.)?/i, ''), isLink: true },
      ].filter((x) => Boolean(x.val));

      const avatarBlock = f.showPhoto
        ? safePhoto
          ? `<div style="margin:18px auto 20px;width:${c.photoSizePx}px;height:${c.photoSizePx}px;border-radius:${photoRadius};border:${photoBorderCss};overflow:hidden;background:rgba(255,255,255,0.12)"><img src="${safePhoto}" alt="" style="width:100%;height:100%;object-fit:cover;display:block" /></div>`
          : `<div style="margin:18px auto 20px;width:${c.photoSizePx}px;height:${c.photoSizePx}px;border-radius:${photoRadius};background:rgba(255,255,255,0.12);border:${photoBorderCss};display:flex;align-items:center;justify-content:center;font-family:${activeHeadingFont};font-size:32px;font-weight:700;color:#FFFFFF;letter-spacing:.04em">${this.esc(initials)}</div>`
        : '<div style="height:14px"></div>';

      const subStyleCss =
        c.subtitleStyle === 'italic'
          ? 'font-style:italic;color:#2F363D'
          : c.subtitleStyle === 'accent'
            ? `font-weight:600;color:${accent}`
            : 'color:#2F363D';

      const left = `<div style="flex:0 0 ${c.sidebarWidthPct}%;width:${c.sidebarWidthPct}%;box-sizing:border-box;background:${accent};color:#FFFFFF;padding:${c.marginY + 4}px ${Math.max(16, c.marginX - 2)}px;display:flex;flex-direction:column;text-align:${c.headerAlign}">
        <div style="font-family:${activeHeadingFont};font-size:${c.nameSizePx}px;font-weight:700;line-height:1.15;color:#FFFFFF">${this.esc(fullName)}</div>
        <div style="font-size:13px;color:${c.accentOnTitle ? '#DCE3EA' : '#FFFFFF'};margin-top:4px;line-height:1.3">${this.esc(f.headline)}</div>
        ${avatarBlock}
        <div style="display:flex;flex-direction:column;gap:7px;font-size:10.5px;color:#DCE3EA;line-height:1.35;text-align:left">
          ${contactItems
            .map((item) => {
              const linkStyle = item.isLink
                ? `${c.linkUnderline ? 'text-decoration:underline;' : ''}${c.linkBlue ? 'color:#93c5fd;' : ''}`
                : '';
              const showIc = item.isLink ? c.linkIcon && c.contactSep === 'icon' : c.contactSep === 'icon';
              return `<div style="display:flex;align-items:flex-start;gap:9px">${showIc ? `<span style="width:13px;padding-top:1px;display:inline-flex;justify-content:center;flex-shrink:0">${svgIcon(item.icon, '#FFFFFF', 11.5)}</span>` : ''}<span style="word-break:break-word;${linkStyle}">${this.esc(item.val)}</span></div>`;
            })
            .join('')}
        </div>
        ${
          f.summary
            ? `${sideBanner('profile', 'Profile')}<p style="margin:0;font-size:11px;line-height:1.52;color:#DCE3EA;text-align:left">${this.esc(f.summary)}</p>`
            : ''
        }
        ${
          langs.length
            ? `${sideBanner('globe', 'Languages')}<div style="display:flex;flex-direction:column;gap:8px;text-align:left">${langs
                .map(
                  (l) =>
                    `<div style="display:flex;justify-content:space-between;align-items:center;font-size:11px;color:#DCE3EA"><span>${this.esc(l.name)}</span>${renderLangDots(l.level, true)}</div>`
                )
                .join('')}</div>`
            : ''
        }
        ${
          certs.length
            ? `${sideBanner('award', 'Awards & Certs')}<div style="display:flex;flex-direction:column;gap:8px;text-align:left">${certs
                .map((ct) => `<div style="font-size:11px;line-height:1.38;color:#FFFFFF;font-weight:700">${this.esc(ct)}</div>`)
                .join('')}</div>`
            : ''
        }
      </div>`;

      const atlanticExp = f.experience.length
        ? f.experience
            .map((e) => {
              const dates = formatDateRange(e);
              const metaLine = `${dates}${e.location ? ` | ${this.esc(e.location)}` : ''}`;
              const bullets = e.bulletsText
                .split('\n')
                .map((b) => b.trim())
                .filter(Boolean)
                .map((b) => `<li style="margin-bottom:3px">${this.esc(b)}</li>`)
                .join('');
              const headRow =
                c.datePosition === 'right'
                  ? `<div style="display:flex;justify-content:space-between;align-items:baseline;gap:8px;flex-wrap:wrap"><div style="font-weight:700;font-size:${c.entryTitlePx}px;color:#1A1F24">${this.esc(e.company || 'Company')}</div><div style="font-size:10.5px;color:${dateColor}">${metaLine}</div></div><div style="font-size:11.5px;${subStyleCss};margin-top:1px">${this.esc(e.role || 'Role')}</div>`
                  : `<div style="font-weight:700;font-size:${c.entryTitlePx}px;color:#1A1F24">${this.esc(e.company || 'Company')}</div><div style="font-size:11.5px;${subStyleCss};margin-top:1px">${this.esc(e.role || 'Role')}</div><div style="font-size:10.5px;color:${dateColor};margin-top:1px">${metaLine}</div>`;
              return `<div style="margin-bottom:${c.entryGapPx}px">${headRow}${bullets ? `<ul style="margin:6px 0 0;padding-left:15px;color:#2F363D;line-height:1.48">${bullets}</ul>` : ''}</div>`;
            })
            .join('')
        : emptyGuide(expTitle, 'Add your roles on the left or click "Load Sample" above');

      const atlanticProj = visibleProjects.length
        ? `${mainBanner('project', projTitle)}${visibleProjects
            .map((p) => {
              const pDates = [p.startDate?.trim(), p.endDate?.trim()].filter(Boolean).join(' – ');
              const pUrl = (p.url || '').trim().replace(/^https?:\/\/(www\.)?/i, '');
              const pLinkStyle = `${c.linkUnderline ? 'text-decoration:underline;' : ''}${c.linkBlue ? 'color:#2563eb;' : `color:${accent};`}`;
              const bullets = p.bulletsText
                .split('\n')
                .map((b) => b.replace(/^[•\-*]\s*/, '').trim())
                .filter(Boolean)
                .map((b) => `<li style="margin-bottom:2px">${this.formatRichInline(b)}</li>`)
                .join('');
              const alignCss = p.align ? `text-align:${p.align};` : '';
              return `<div style="margin-bottom:${Math.max(10, c.entryGapPx - 2)}px;${alignCss}"><div style="display:flex;justify-content:space-between;align-items:baseline;gap:8px;flex-wrap:wrap"><div style="font-weight:700;font-size:${c.entryTitlePx}px;color:#1A1F24">${this.esc(p.name || 'Project')}${pUrl ? ` <span style="font-size:10px;font-weight:600;${pLinkStyle}">(${this.esc(pUrl)})</span>` : ''}</div>${pDates ? `<div style="font-size:10.5px;color:${dateColor}">${this.esc(pDates)}</div>` : ''}</div>${p.techStack ? `<div style="font-size:10.5px;color:${dateColor};margin-top:1px">${this.esc(p.techStack)}</div>` : ''}${bullets ? `<ul style="margin:5px 0 0;padding-left:15px;color:#2F363D;line-height:1.45">${bullets}</ul>` : ''}</div>`;
            })
            .join('')}`
        : '';

      const atlanticEdu = f.education.length
        ? f.education
            .map(
              (ed) =>
                `<div style="margin-bottom:${Math.max(9, c.entryGapPx - 3)}px"><div style="font-weight:700;font-size:${c.entryTitlePx}px;color:#1A1F24">${this.esc(ed.degree)}${ed.stream ? ` — ${this.esc(ed.stream)}` : ''}</div><div style="font-size:11.5px;${subStyleCss};margin-top:1px">${this.esc(ed.institution)}</div><div style="font-size:10.5px;color:${dateColor};margin-top:1px">${this.esc(ed.year)}${ed.score ? ` | ${this.esc(ed.score)}` : ''}</div></div>`
            )
            .join('')
        : emptyGuide('Education', 'Add your degree, university & graduation year');

      const atlanticSkills = skills.length
        ? renderSkillsCustom('bullets', false)
        : emptyGuide('Skills', 'Add core skills in the Content tab');

      const right = `<div style="flex:1;min-width:0;box-sizing:border-box;padding:${c.marginY + 4}px ${c.marginX}px;background:#FFFFFF;color:#2F363D;display:flex;flex-direction:column;justify-content:space-between">
        <div>
          ${mainBanner('briefcase', expTitle, true)}
          ${atlanticExp}
          ${atlanticProj}
          ${mainBanner('edu', 'Education')}
          ${atlanticEdu}
          ${mainBanner('skills', 'Skills')}
          ${atlanticSkills}
          ${renderExtraSectionsHtml((t) => mainBanner('award', t))}
        </div>
        ${docFooterHtml}
      </div>`;

      return `<div style="${wrapStyle};display:flex;flex-direction:${c.sidebarSide === 'right' ? 'row-reverse' : 'row'};align-items:stretch;width:100%;min-height:${isGalleryThumb ? '1123px' : '920px'};box-sizing:border-box">${left}${right}</div>`;
    }

    const orderSections = (map: Record<'summary' | 'skills' | 'experience' | 'projects' | 'education' | 'certs', string>) =>
      this.sectionOrder()
        .map((k) => map[k] || '')
        .join('');

    // 2. MERCURY FLOW — Exact FlowCV Single-Column ATS Flagship (Full-Bleed #EAEAEA Header + 24%/76% Date Rail)
    if (preset.layout === 'mercury_flow') {
      const mBanner = (title: string) =>
        `<div style="background:#F0F0F0;padding:5px 12px;text-align:center;font-family:${activeHeadingFont};font-size:${c.headingSizePx + 0.5}px;text-transform:${headingTextTransform};font-weight:700;color:${headingColor};margin:18px 0 11px;border-radius:2px">${title}</div>`;
      const mContacts: Array<{ icon: string; val: string; isLink?: boolean }> = [
        { icon: 'mail', val: f.email.trim() },
        { icon: 'phone', val: f.phone.trim() },
        { icon: 'linkedin', val: f.linkedinUrl.trim().replace(/^https?:\/\/(www\.)?/i, ''), isLink: true },
        { icon: 'pin', val: f.location.trim() },
      ].filter((x) => Boolean(x.val));

      const mSize = Math.min(92, Math.max(60, Math.round(c.photoSizePx * 0.72)));
      const mAvatar = f.showPhoto
        ? safePhoto
          ? `<div style="width:${mSize}px;height:${mSize}px;border-radius:${photoRadius};border:${photoBorderCss};overflow:hidden;flex-shrink:0"><img src="${safePhoto}" alt="" style="width:100%;height:100%;object-fit:cover;display:block" /></div>`
          : `<div style="width:${mSize}px;height:${mSize}px;border-radius:${photoRadius};background:${accent};color:#FFFFFF;display:flex;align-items:center;justify-content:center;font-family:${activeHeadingFont};font-size:24px;font-weight:700;flex-shrink:0">${this.esc(initials)}</div>`
        : '';

      const mHeader = `<div style="background:#EAEAEA;padding:${c.marginY}px ${c.marginX + 4}px;display:flex;align-items:center;gap:18px;text-align:${c.headerAlign}">
        ${mAvatar}
        <div style="flex:1;min-width:0">
          <div style="font-family:${activeHeadingFont};font-size:${c.nameSizePx}px;font-weight:700;color:#1A1F24;line-height:1.15">${this.esc(fullName)}</div>
          <div style="font-size:12.5px;color:${c.accentOnTitle ? accent : '#475569'};margin-top:2px">${this.esc(f.headline)}</div>
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:4px 16px;margin-top:9px;font-size:10.5px;color:#334155;text-align:left">
            ${mContacts
              .map((ct) => {
                const lStyle = ct.isLink ? `${c.linkUnderline ? 'text-decoration:underline;' : ''}${c.linkBlue ? 'color:#2563eb;' : ''}` : '';
                return `<div style="display:flex;align-items:center;gap:6px;min-width:0">${c.contactSep === 'icon' ? svgIcon(ct.icon, '#475569', 11) : ''}<span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;${lStyle}">${this.esc(ct.val)}</span></div>`;
              })
              .join('')}
          </div>
        </div>
      </div>`;

      const mSubStyle = c.subtitleStyle === 'italic' ? 'font-style:italic;color:#2F363D' : c.subtitleStyle === 'accent' ? `font-weight:600;color:${accent}` : 'color:#2F363D';
      const mExp = f.experience.length
        ? f.experience
            .map((e) => {
              const dates = formatDateRange(e);
              const bullets = e.bulletsText
                .split('\n')
                .map((b) => b.trim())
                .filter(Boolean)
                .map((b) => `<li style="margin-bottom:2px">${this.esc(b)}</li>`)
                .join('');
              return `<div style="display:flex;flex-direction:row;gap:16px;margin-bottom:${c.entryGapPx}px"><div style="flex:0 0 24%;width:24%;font-size:10.5px;color:${dateColor};line-height:1.4"><div>${dates}</div>${e.location ? `<div>${this.esc(e.location)}</div>` : ''}</div><div style="flex:1;min-width:0"><div style="font-weight:700;font-size:${c.entryTitlePx}px;color:#1A1F24">${this.esc(e.company || 'Company')}</div><div style="${mSubStyle};margin-top:1px">${this.esc(e.role || 'Role')}</div>${bullets ? `<ul style="margin:4px 0 0;padding-left:15px;color:#2F363D;line-height:1.45">${bullets}</ul>` : ''}</div></div>`;
            })
            .join('')
        : emptyGuide(expTitle, 'Add your roles in Content or click "Load Sample" above');

      const mEdu = f.education.length
        ? f.education
            .map(
              (ed) =>
                `<div style="display:flex;flex-direction:row;gap:16px;margin-bottom:${Math.max(9, c.entryGapPx - 3)}px"><div style="flex:0 0 24%;width:24%;font-size:10.5px;color:${dateColor}">${this.esc(ed.year)}${ed.score ? `<div>${this.esc(ed.score)}</div>` : ''}</div><div style="flex:1;min-width:0"><div style="font-weight:700;font-size:${c.entryTitlePx}px;color:#1A1F24">${this.esc(ed.degree)}${ed.stream ? ` — ${this.esc(ed.stream)}` : ''}</div><div style="${mSubStyle}">${this.esc(ed.institution)}</div></div></div>`
            )
            .join('')
        : emptyGuide('Education', 'Add your degree & university');

      const mSkills = skills.length ? renderSkillsCustom('grid3', false) : '';

      const mLangs = langs.length
        ? `${mBanner('Languages')}<div style="display:grid;grid-template-columns:1fr 1fr;gap:8px 28px;font-size:11px;color:#2F363D">${langs
            .map((l) => `<div style="display:flex;justify-content:space-between;align-items:center"><span>${this.esc(l.name)}</span>${renderLangDots(l.level, false)}</div>`)
            .join('')}</div>`
        : '';

      return `<div style="${wrapStyle};min-height:${isGalleryThumb ? '1123px' : '920px'};box-sizing:border-box;display:flex;flex-direction:column;justify-content:space-between"><div>${mHeader}<div style="padding:14px ${c.marginX + 6}px ${c.marginY}px">${orderSections({
        summary: f.summary ? `${mBanner('Summary')}<p style="margin:0;color:#2F363D;line-height:1.5">${this.esc(f.summary)}</p>` : '',
        experience: `${mBanner('Professional Experience')}${mExp}`,
        projects: f.projects.length ? `${mBanner(projTitle)}${renderProjBlocks(false)}` : '',
        education: `${mBanner('Education')}${mEdu}`,
        skills: mSkills ? `${mBanner('Skills')}${mSkills}` : '',
        certs: certs.length ? `${mBanner('Awards & Certifications')}<p style="margin:0;color:#2F363D">${certs.map((ct) => this.esc(ct)).join(' · ')}</p>` : '',
      })}${mLangs}${renderExtraSectionsHtml((t) => mBanner(t))}${docFooterHtml}</div></div></div>`;
    }

    // 3. CLASSIC EXECUTIVE (Rohan K. Patel FlowCV style — Bold Name + Italic Title, Photo Top-Right, 24%/76% Date Rail)
    if (preset.layout === 'classic_photo_right') {
      const cBanner = (title: string) =>
        `<div style="background:#F0F0F0;padding:5px 12px;text-align:center;font-family:${activeHeadingFont};font-size:${c.headingSizePx + 0.5}px;text-transform:${headingTextTransform};font-weight:700;color:${headingColor};margin:16px 0 10px;border-radius:2px">${title}</div>`;
      const cContacts: Array<{ icon: string; val: string }> = [
        { icon: 'mail', val: f.email.trim() },
        { icon: 'phone', val: f.phone.trim() },
        { icon: 'linkedin', val: f.linkedinUrl.trim().replace(/^https?:\/\/(www\.)?/i, '') },
        { icon: 'pin', val: f.location.trim() },
      ].filter((x) => Boolean(x.val));
      const cSize = Math.min(88, Math.max(60, Math.round(c.photoSizePx * 0.72)));
      const cAvatar = f.showPhoto
        ? safePhoto
          ? `<div style="width:${cSize}px;height:${cSize}px;border-radius:${photoRadius};border:${photoBorderCss};overflow:hidden;flex-shrink:0"><img src="${safePhoto}" alt="" style="width:100%;height:100%;object-fit:cover;display:block" /></div>`
          : `<div style="width:${cSize}px;height:${cSize}px;border-radius:${photoRadius};background:${accent};color:#fff;display:flex;align-items:center;justify-content:center;font-family:${activeHeadingFont};font-size:22px;font-weight:700;flex-shrink:0">${this.esc(initials)}</div>`
        : '';
      const cHdr = `<div style="display:flex;justify-content:space-between;align-items:center;gap:16px;padding-bottom:8px">
        <div style="flex:1;min-width:0">
          <div style="font-family:${activeHeadingFont};font-size:${c.nameSizePx}px;font-weight:700;color:#0f172a;line-height:1.15">${this.esc(fullName)} <span style="font-size:14px;font-weight:400;font-style:italic;color:${c.accentOnTitle ? accent : '#475569'}">${this.esc(f.headline)}</span></div>
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:5px 16px;margin-top:9px;font-size:10.5px;color:#334155">
            ${cContacts.map((ct) => `<div style="display:flex;align-items:center;gap:6px;min-width:0">${svgIcon(ct.icon, '#334155', 11)}<span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${this.esc(ct.val)}</span></div>`).join('')}
          </div>
        </div>
        ${cAvatar}
      </div>`;
      const cExp = f.experience.length
        ? f.experience
            .map((e) => {
              const dates = formatDateRange(e);
              const bullets = e.bulletsText.split('\n').map((b) => b.trim()).filter(Boolean).map((b) => `<li style="margin-bottom:2px">${this.esc(b)}</li>`).join('');
              return `<div style="display:flex;flex-direction:row;gap:16px;margin-bottom:${c.entryGapPx}px"><div style="flex:0 0 24%;width:24%;font-size:10.5px;color:${dateColor};line-height:1.4"><div>${dates}</div>${e.location ? `<div>${this.esc(e.location)}</div>` : ''}</div><div style="flex:1;min-width:0"><div><strong style="font-size:${c.entryTitlePx}px;color:#0f172a">${this.esc(e.company || 'Company')}</strong>, <em style="color:#334155">${this.esc(e.role || 'Role')}</em></div>${bullets ? `<ul style="margin:4px 0 0;padding-left:15px;color:#2F363D;line-height:1.45">${bullets}</ul>` : ''}</div></div>`;
            })
            .join('')
        : emptyGuide(expTitle, 'Add roles in Content or click Load Sample');
      const cEdu = f.education.length
        ? f.education
            .map((ed) => `<div style="display:flex;flex-direction:row;gap:16px;margin-bottom:9px"><div style="flex:0 0 24%;width:24%;font-size:10.5px;color:${dateColor}">${this.esc(ed.year)}${ed.score ? `<div>${this.esc(ed.score)}</div>` : ''}</div><div style="flex:1;min-width:0"><strong style="font-size:${c.entryTitlePx}px;color:#0f172a">${this.esc(ed.degree)}${ed.stream ? ` in ${this.esc(ed.stream)}` : ''}</strong>, <em style="color:#334155">${this.esc(ed.institution)}</em></div></div>`)
            .join('')
        : emptyGuide('Education', 'Add degree & university');
      const cLangs = langs.length
        ? `${cBanner('Languages')}<div style="display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:6px 14px;font-size:11px;color:#2F363D">${langs.map((l) => `<div>&bull; ${this.esc(l.name)}</div>`).join('')}</div>`
        : '';
      return `<div style="${wrapStyle};padding:${c.marginY}px ${c.marginX}px;min-height:900px;box-sizing:border-box">${cHdr}${orderSections({
        summary: f.summary ? `${cBanner('Summary')}<p style="margin:0;color:#2F363D;line-height:1.5">${this.esc(f.summary)}</p>` : '',
        experience: `${cBanner('Professional Experience')}${cExp}`,
        projects: visibleProjects.length ? `${cBanner(projTitle)}${renderProjBlocks(false)}` : '',
        education: `${cBanner('Education')}${cEdu}`,
        skills: skills.length ? `${cBanner('Skills')}${renderSkillsCustom('grid3', false)}` : '',
        certs: certs.length ? `${cBanner('Certificates')}<div style="display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:5px 12px;font-size:10.5px;color:#2F363D">${certs.map((ct) => `<div>&bull; ${this.esc(ct)}</div>`).join('')}</div>` : '',
      })}${cLangs}${renderExtraSectionsHtml((t) => cBanner(t))}${docFooterHtml}</div>`;
    }

    // 4. SOFT STONE SIDEBAR (Michael Nwosu FlowCV style — Full-Bleed #EFEFEF Light Grey Left Sidebar + Crisp White Right)
    if (preset.layout === 'stone_sidebar') {
      const sBanner = (title: string) =>
        `<div style="background:#E2E2E2;padding:5px 10px;text-align:center;font-family:${activeHeadingFont};font-size:${c.headingSizePx}px;text-transform:${headingTextTransform};font-weight:700;color:#1A1F24;margin:18px 0 10px;border-radius:2px">${title}</div>`;
      const rBanner = (title: string, first = false) =>
        `<div style="background:#F0F0F0;padding:5px 10px;text-align:center;font-family:${activeHeadingFont};font-size:${c.headingSizePx}px;text-transform:${headingTextTransform};font-weight:700;color:${headingColor};margin:${first ? '0' : '18px'} 0 11px;border-radius:2px">${title}</div>`;
      const sAvatar = f.showPhoto
        ? safePhoto
          ? `<div style="margin:16px auto 18px;width:${c.photoSizePx}px;height:${c.photoSizePx}px;border-radius:${photoRadius};overflow:hidden"><img src="${safePhoto}" alt="" style="width:100%;height:100%;object-fit:cover;display:block" /></div>`
          : `<div style="margin:16px auto 18px;width:${c.photoSizePx}px;height:${c.photoSizePx}px;border-radius:${photoRadius};background:${accent};color:#fff;display:flex;align-items:center;justify-content:center;font-family:${activeHeadingFont};font-size:28px;font-weight:700">${this.esc(initials)}</div>`
        : '<div style="height:10px"></div>';
      const sContacts: Array<{ icon: string; val: string }> = [
        { icon: 'mail', val: f.email.trim() },
        { icon: 'phone', val: f.phone.trim() },
        { icon: 'linkedin', val: f.linkedinUrl.trim().replace(/^https?:\/\/(www\.)?/i, '') },
        { icon: 'pin', val: f.location.trim() },
      ].filter((x) => Boolean(x.val));
      const sLeft = `<div style="flex:0 0 ${Math.min(40, c.sidebarWidthPct)}%;width:${Math.min(40, c.sidebarWidthPct)}%;box-sizing:border-box;background:#EFEFEF;color:#1A1F24;padding:${c.marginY + 4}px ${Math.max(16, c.marginX - 2)}px">
        <div style="font-family:${activeHeadingFont};font-size:${c.nameSizePx}px;font-weight:700;color:#1A1F24;line-height:1.15">${this.esc(fullName)}</div>
        <div style="font-size:13px;color:${c.accentOnTitle ? accent : '#475569'};margin-top:3px">${this.esc(f.headline)}</div>
        ${sAvatar}
        <div style="display:flex;flex-direction:column;gap:7px;font-size:10.5px;color:#334155">
          ${sContacts.map((ct) => `<div style="display:flex;align-items:flex-start;gap:8px">${svgIcon(ct.icon, '#1A1F24', 11.5)}<span style="word-break:break-word">${this.esc(ct.val)}</span></div>`).join('')}
        </div>
        ${f.summary ? `${sBanner('Summary')}<p style="margin:0;font-size:11px;line-height:1.5;color:#2F363D">${this.esc(f.summary)}</p>` : ''}
        ${skills.length ? `${sBanner('Skills')}${renderSkillsCustom('bullets', false)}` : ''}
        ${langs.length ? `${sBanner('Languages')}<div style="display:flex;flex-direction:column;gap:7px">${langs.map((l) => `<div style="display:flex;justify-content:space-between;align-items:center;font-size:11px"><span>${this.esc(l.name)}</span>${renderLangDots(l.level, false)}</div>`).join('')}</div>` : ''}
      </div>`;
      const sExp = f.experience.length
        ? f.experience
            .map((e) => {
              const dates = formatDateRange(e);
              const bullets = e.bulletsText.split('\n').map((b) => b.trim()).filter(Boolean).map((b) => `<li style="margin-bottom:2px">${this.esc(b)}</li>`).join('');
              return `<div style="margin-bottom:${c.entryGapPx}px"><div style="font-weight:700;font-size:${c.entryTitlePx}px;color:#1A1F24">${this.esc(e.company || 'Company')}</div><div style="color:#2F363D;margin-top:1px">${this.esc(e.role || 'Role')}</div><div style="font-size:10.5px;color:${dateColor};margin-top:1px">${dates}${e.location ? ` | ${this.esc(e.location)}` : ''}</div>${bullets ? `<ul style="margin:5px 0 0;padding-left:15px;color:#2F363D;line-height:1.45">${bullets}</ul>` : ''}</div>`;
            })
            .join('')
        : emptyGuide(expTitle, 'Add roles in Content');
      const sRight = `<div style="flex:1;min-width:0;box-sizing:border-box;padding:${c.marginY + 4}px ${c.marginX}px;background:#FFFFFF;display:flex;flex-direction:column;justify-content:space-between">
        <div>
          ${rBanner('Professional Experience', true)}${sExp}
          ${visibleProjects.length ? `${rBanner(projTitle)}${renderProjBlocks(false)}` : ''}
          ${rBanner('Education')}${renderEduBlocks()}
          ${certs.length ? `${rBanner('Certifications')}<p style="margin:0;color:#2F363D">${certs.map((ct) => this.esc(ct)).join(' · ')}</p>` : ''}
          ${renderExtraSectionsHtml((t) => rBanner(t))}
        </div>
        ${docFooterHtml}
      </div>`;
      return `<div style="${wrapStyle};display:flex;flex-direction:${c.sidebarSide === 'right' ? 'row-reverse' : 'row'};align-items:stretch;width:100%;min-height:${isGalleryThumb ? '1123px' : '920px'};box-sizing:border-box">${sLeft}${sRight}</div>`;
    }

    // 5. HARVARD CLEAN COMPACT (Olivia Bennett FlowCV style — Centered Serif Name + Thin Full Rules + Right Dates)
    if (preset.layout === 'harvard_compact') {
      const hSec = (title: string) =>
        `<div style="font-family:${activeHeadingFont};font-size:${c.headingSizePx}px;font-weight:700;text-transform:${headingTextTransform};letter-spacing:.06em;color:${headingColor};border-bottom:1.25px solid #0f172a;padding-bottom:2px;margin:13px 0 7px">${title}</div>`;
      const hHdr = `<div style="text-align:center;margin-bottom:10px">
        <div style="font-family:${activeHeadingFont};font-size:${c.nameSizePx}px;font-weight:700;color:#0f172a;line-height:1.15">${this.esc(fullName)}</div>
        <div style="font-size:12.5px;font-style:italic;color:${c.accentOnTitle ? accent : '#334155'};margin-top:2px">${this.esc(f.headline)}</div>
        <div style="font-size:10.5px;color:#475569;margin-top:4px">${contactParts.join(' | ')}</div>
      </div>`;
      const hExp = f.experience.length
        ? f.experience
            .map((e) => {
              const dates = formatDateRange(e);
              const bullets = e.bulletsText.split('\n').map((b) => b.trim()).filter(Boolean).map((b) => `<li style="margin-bottom:1.5px">${this.esc(b)}</li>`).join('');
              return `<div style="margin-bottom:${Math.max(8, c.entryGapPx - 4)}px"><div style="display:flex;justify-content:space-between;align-items:baseline;gap:8px;flex-wrap:wrap"><span><strong style="font-size:${c.entryTitlePx}px;color:#0f172a">${this.esc(e.company || 'Company')}</strong>, <em>${this.esc(e.role || 'Role')}</em></span><span style="font-size:10px;color:${dateColor}">${dates}${e.location ? ` | ${this.esc(e.location)}` : ''}</span></div>${bullets ? `<ul style="margin:3px 0 0;padding-left:15px;color:#1e293b;line-height:1.38">${bullets}</ul>` : ''}</div>`;
            })
            .join('')
        : emptyGuide(expTitle, 'Add roles in Content');
      const hEdu = f.education.length
        ? f.education
            .map((ed) => `<div style="display:flex;justify-content:space-between;gap:8px;margin-bottom:5px"><span><strong>${this.esc(ed.degree)}${ed.stream ? ` — ${this.esc(ed.stream)}` : ''}</strong>, <em>${this.esc(ed.institution)}</em></span><span style="font-size:10px;color:${dateColor}">${this.esc(ed.year)}${ed.score ? ` | ${this.esc(ed.score)}` : ''}</span></div>`)
            .join('')
        : emptyGuide('Education', 'Add degree & university');
      return `<div style="${wrapStyle};padding:${Math.max(14, c.marginY - 4)}px ${c.marginX}px;min-height:900px;box-sizing:border-box">${hHdr}${orderSections({
        summary: f.summary ? `${hSec('Summary')}<p style="margin:0;color:#1e293b;line-height:1.42">${this.esc(f.summary)}</p>` : '',
        experience: `${hSec('Professional Experience')}${hExp}`,
        projects: visibleProjects.length ? `${hSec(projTitle)}${renderProjBlocks(false)}` : '',
        education: `${hSec('Education')}${hEdu}`,
        skills: skills.length ? `${hSec('Skills')}${renderSkillsCustom('comma', false)}` : '',
        certs: certs.length ? `${hSec('Certifications')}<p style="margin:0;color:#1e293b">${certs.map((ct) => this.esc(ct)).join(' · ')}</p>` : '',
      })}${renderExtraSectionsHtml((t) => hSec(t))}${docFooterHtml}</div>`;
    }

    // 6. MODERN CLEAN RIGHT-DATE (Anna Field FlowCV style — Left Bold Name + 2-Col Icon Contacts + Right-Aligned Date/Location)
    if (preset.layout === 'modern_right_date') {
      const aBanner = (title: string) =>
        `<div style="background:#EFEFEF;padding:5px 12px;text-align:center;font-family:${activeHeadingFont};font-size:${c.headingSizePx + 0.5}px;text-transform:${headingTextTransform};font-weight:700;color:${headingColor};margin:16px 0 10px;border-radius:2px">${title}</div>`;
      const aContacts: Array<{ icon: string; val: string }> = [
        { icon: 'pin', val: f.location.trim() },
        { icon: 'mail', val: f.email.trim() },
        { icon: 'phone', val: f.phone.trim() },
        { icon: 'linkedin', val: f.linkedinUrl.trim().replace(/^https?:\/\/(www\.)?/i, '') },
      ].filter((x) => Boolean(x.val));
      const aHdr = `<div style="margin-bottom:8px;text-align:${c.headerAlign}">
        <div style="font-family:${activeHeadingFont};font-size:${c.nameSizePx + 2}px;font-weight:700;color:#0f172a;line-height:1.15">${this.esc(fullName)}</div>
        <div style="font-size:13.5px;color:${c.accentOnTitle ? accent : '#334155'};margin-top:3px">${this.esc(f.headline)}</div>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:5px 18px;margin-top:10px;font-size:10.5px;color:#334155;text-align:left">
          ${aContacts.map((ct) => `<div style="display:flex;align-items:center;gap:7px">${svgIcon(ct.icon, '#0f172a', 11)}<span>${this.esc(ct.val)}</span></div>`).join('')}
        </div>
      </div>`;
      const aExp = f.experience.length
        ? f.experience
            .map((e) => {
              const dates = formatDateRange(e);
              const bullets = e.bulletsText.split('\n').map((b) => b.trim()).filter(Boolean).map((b) => `<li style="margin-bottom:2px">${this.esc(b)}</li>`).join('');
              return `<div style="display:flex;justify-content:space-between;gap:14px;margin-bottom:${c.entryGapPx}px"><div style="flex:1;min-width:0"><div><strong style="font-size:${c.entryTitlePx}px;color:#0f172a">${this.esc(e.role || 'Role')}</strong>, <em style="color:#334155">${this.esc(e.company || 'Company')}</em></div>${bullets ? `<ul style="margin:4px 0 0;padding-left:15px;color:#2F363D;line-height:1.45">${bullets}</ul>` : ''}</div><div style="flex:0 0 26%;width:26%;text-align:right;font-size:10px;color:${dateColor};line-height:1.4;white-space:nowrap"><div>${dates}</div>${e.location ? `<div style="white-space:normal">${this.esc(e.location)}</div>` : ''}</div></div>`;
            })
            .join('')
        : emptyGuide(expTitle, 'Add roles in Content');
      const aEdu = f.education.length
        ? f.education
            .map((ed) => `<div style="display:flex;justify-content:space-between;gap:14px;margin-bottom:8px"><span><strong>${this.esc(ed.degree)}${ed.stream ? ` — ${this.esc(ed.stream)}` : ''}</strong>, <em>${this.esc(ed.institution)}</em></span><span style="text-align:right;font-size:10.5px;color:${dateColor}">${this.esc(ed.year)}${ed.score ? ` · ${this.esc(ed.score)}` : ''}</span></div>`)
            .join('')
        : emptyGuide('Education', 'Add degree & university');
      return `<div style="${wrapStyle};padding:${Math.max(24, c.marginY)}px ${Math.max(28, c.marginX + 4)}px;min-height:920px;box-sizing:border-box">${aHdr}${orderSections({
        summary: f.summary ? `${aBanner('Summary')}<p style="margin:0;color:#2F363D;line-height:1.5">${this.esc(f.summary)}</p>` : '',
        experience: `${aBanner('Professional Experience')}${aExp}`,
        projects: visibleProjects.length ? `${aBanner(projTitle)}${renderProjBlocks(false)}` : '',
        education: `${aBanner('Education')}${aEdu}`,
        skills: skills.length ? `${aBanner('Skills')}${renderSkillsCustom('grid3', false)}` : '',
        certs: certs.length ? `${aBanner('Certifications')}<p style="margin:0;color:#2F363D">${certs.map((ct) => this.esc(ct)).join(' · ')}</p>` : '',
      })}${renderExtraSectionsHtml((t) => aBanner(t))}${docFooterHtml}</div>`;
    }

    // 7. TRUE BLUE (Exact FlowCV "True Blue" — Clean Sans/Serif, Royal Blue Headings & Thin Rules, Right Dates)
    if (preset.layout === 'timeline_studio') {
      const tbSec = (title: string) =>
        `<div style="font-family:${activeHeadingFont};font-size:${c.headingSizePx}px;font-weight:700;text-transform:${headingTextTransform};letter-spacing:.07em;color:${accent};border-bottom:1.5px solid ${borderTint};padding-bottom:3px;margin:15px 0 8px">${title}</div>`;
      const tbHdr = `<div style="text-align:center;margin-bottom:10px">
        <div style="font-family:${activeHeadingFont};font-size:${c.nameSizePx + 2}px;font-weight:700;color:#0f172a;line-height:1.15">${this.esc(fullName)}</div>
        <div style="font-size:13px;font-weight:600;color:${accent};margin-top:3px">${this.esc(f.headline)}</div>
        <div style="font-size:10.5px;color:#475569;margin-top:5px">${contactParts.join(' &middot; ')}</div>
      </div>`;
      const tbExp = f.experience.length
        ? f.experience
            .map((e) => {
              const dates = formatDateRange(e);
              const bullets = e.bulletsText.split('\n').map((b) => b.trim()).filter(Boolean).map((b) => `<li style="margin-bottom:2px">${this.esc(b)}</li>`).join('');
              return `<div style="margin-bottom:${c.entryGapPx}px"><div style="display:flex;justify-content:space-between;align-items:baseline;gap:10px"><span><strong style="font-size:${c.entryTitlePx}px;color:#0f172a">${this.esc(e.company || 'Company')}</strong>, <em style="color:${accent}">${this.esc(e.role || 'Role')}</em></span><span style="font-size:10.5px;color:${dateColor};white-space:nowrap">${dates}${e.location ? ` | ${this.esc(e.location)}` : ''}</span></div>${bullets ? `<ul style="margin:4px 0 0;padding-left:16px;color:#2F363D;line-height:1.45">${bullets}</ul>` : ''}</div>`;
            })
            .join('')
        : emptyGuide(expTitle, 'Add roles in Content');
      const tbEdu = f.education.length
        ? f.education
            .map((ed) => `<div style="display:flex;justify-content:space-between;gap:10px;margin-bottom:6px"><span><strong>${this.esc(ed.degree)}${ed.stream ? ` — ${this.esc(ed.stream)}` : ''}</strong>, <em>${this.esc(ed.institution)}</em></span><span style="font-size:10.5px;color:${dateColor};white-space:nowrap">${this.esc(ed.year)}${ed.score ? ` | ${this.esc(ed.score)}` : ''}</span></div>`)
            .join('')
        : emptyGuide('Education', 'Add degree & university');
      return `<div style="${wrapStyle};padding:${c.marginY}px ${c.marginX}px;min-height:${isGalleryThumb ? '1123px' : '920px'};box-sizing:border-box">${tbHdr}${orderSections({
        summary: f.summary ? `${tbSec('Summary')}<p style="margin:0;color:#2F363D;line-height:1.48">${this.esc(f.summary)}</p>` : '',
        experience: `${tbSec('Professional Experience')}${tbExp}`,
        projects: visibleProjects.length ? `${tbSec(projTitle)}${renderProjBlocks(false)}` : '',
        education: `${tbSec('Education')}${tbEdu}`,
        skills: skills.length ? `${tbSec('Skills')}${renderSkillsCustom('grid3', false)}` : '',
        certs: certs.length ? `${tbSec('Certificates')}<p style="margin:0;color:#2F363D">${certs.map((ct) => this.esc(ct)).join(' · ')}</p>` : '',
      })}${renderExtraSectionsHtml((t) => tbSec(t))}${docFooterHtml}</div>`;
    }

    // 8. EDITORIAL RULE (Exact FlowCV "Editorial Rule" — Left Classic Serif, Crisp Full Black Rules, Pipe-Separated Skills)
    if (preset.layout === 'split_magazine') {
      const erSec = (title: string) =>
        `<div style="font-family:${activeHeadingFont};font-size:${c.headingSizePx}px;font-weight:700;text-transform:${headingTextTransform};letter-spacing:.08em;color:#111827;border-bottom:1.5px solid #111827;padding-bottom:3px;margin:15px 0 8px">${title}</div>`;
      const erHdr = `<div style="border-bottom:2px solid #111827;padding-bottom:10px;margin-bottom:10px;display:flex;justify-content:space-between;align-items:flex-end;gap:12px;flex-wrap:wrap">
        <div>
          <div style="font-family:${activeHeadingFont};font-size:${c.nameSizePx + 2}px;font-weight:700;color:#111827;line-height:1.1">${this.esc(fullName)}</div>
          <div style="font-size:13px;color:#374151;margin-top:3px">${this.esc(f.headline)}</div>
        </div>
        <div style="font-size:10.5px;color:#4B5563;text-align:right;line-height:1.45">${contactParts.slice(0, 2).join(' | ')}<br>${contactParts.slice(2, 4).join(' | ')}</div>
      </div>`;
      const erExp = f.experience.length
        ? f.experience
            .map((e) => {
              const dates = formatDateRange(e);
              const bullets = e.bulletsText.split('\n').map((b) => b.trim()).filter(Boolean).map((b) => `<li style="margin-bottom:2px">${this.esc(b)}</li>`).join('');
              return `<div style="margin-bottom:${c.entryGapPx}px"><div style="display:flex;justify-content:space-between;align-items:baseline;gap:10px"><strong style="font-size:${c.entryTitlePx}px;color:#111827">${this.esc(e.role || 'Role')} — ${this.esc(e.company || 'Company')}</strong><span style="font-size:10.5px;color:#4B5563;white-space:nowrap">${dates}${e.location ? `, ${this.esc(e.location)}` : ''}</span></div>${bullets ? `<ul style="margin:4px 0 0;padding-left:16px;color:#1F2937;line-height:1.44">${bullets}</ul>` : ''}</div>`;
            })
            .join('')
        : emptyGuide(expTitle, 'Add roles in Content');
      return `<div style="${wrapStyle};padding:${c.marginY}px ${c.marginX}px;min-height:${isGalleryThumb ? '1123px' : '920px'};box-sizing:border-box">${erHdr}${orderSections({
        summary: f.summary ? `${erSec('Profile')}<p style="margin:0;color:#1F2937;line-height:1.46">${this.esc(f.summary)}</p>` : '',
        experience: `${erSec('Experience')}${erExp}`,
        projects: visibleProjects.length ? `${erSec(projTitle)}${renderProjBlocks(false)}` : '',
        education: `${erSec('Education')}${renderEduBlocks()}`,
        skills: skills.length ? `${erSec('Skills')}<p style="margin:0;color:#1F2937;line-height:1.5">${skills.map((s) => this.esc(s)).join(' &nbsp;|&nbsp; ')}</p>` : '',
        certs: certs.length ? `${erSec('Certificates')}<p style="margin:0;color:#1F2937">${certs.map((ct) => this.esc(ct)).join(' &nbsp;|&nbsp; ')}</p>` : '',
      })}${renderExtraSectionsHtml((t) => erSec(t))}${docFooterHtml}</div>`;
    }

    // 9. MINIMAL SWISS (Clean Architectural Left-Rail Grid — Crisp Plain Typography, Zero Loud Pills)
    if (preset.layout === 'swiss_grid') {
      const row = (label: string, content: string) =>
        content
          ? `<div style="display:flex;flex-direction:row;gap:18px;padding:12px 0;border-top:1px solid #e2e8f0"><div style="flex:0 0 22%;width:22%;font-family:${activeHeadingFont};font-size:${c.headingSizePx}px;font-weight:700;text-transform:${headingTextTransform};letter-spacing:.08em;color:${headingColor};padding-top:2px">${label}</div><div style="flex:1;min-width:0">${content}</div></div>`
          : '';
      const hdr = `<div style="padding-bottom:14px"><div style="font-family:${activeHeadingFont};font-size:${c.nameSizePx + 2}px;font-weight:800;letter-spacing:-.02em;color:#0f172a">${this.esc(fullName)}</div><div style="font-size:13px;font-weight:600;color:${c.accentOnTitle ? accent : '#475569'};margin-top:3px">${this.esc(f.headline)}</div><div style="font-size:10.5px;color:#64748b;margin-top:5px">${contact}</div></div>`;
      return `<div style="${wrapStyle};padding:${c.marginY}px ${c.marginX}px;min-height:${isGalleryThumb ? '1123px' : '920px'};box-sizing:border-box">${hdr}${row('Profile', f.summary ? `<p style="margin:0;color:#334155;line-height:1.48">${this.esc(f.summary)}</p>` : '')}${row('Experience', renderExpBlocks(false, false))}${row(projTitle, renderProjBlocks(false))}${row('Education', renderEduBlocks())}${row('Skills', renderSkillsCustom('grid3', false))}${row('Certificates', certs.length ? certs.map((ct) => this.esc(ct)).join(' · ') : '')}${renderExtraSectionsHtml()}${docFooterHtml}</div>`;
    }

    // 10. FOREST SIDEBAR RIGHT (Full-Bleed 63% Crisp White Left Column + 37% Deep Forest Right Sidebar)
    const frBanner = (label: string) =>
      `<div style="background:rgba(255,255,255,0.12);padding:5px 10px;border-radius:2px;margin:18px 0 10px;font-family:${activeHeadingFont};font-size:${c.headingSizePx}px;font-weight:700;text-transform:${headingTextTransform};letter-spacing:.08em;color:#FFFFFF;text-align:center">${label}</div>`;
    const flBanner = (label: string, first = false) =>
      `<div style="border-bottom:1.5px solid ${accent};padding-bottom:3px;margin:${first ? '0' : '16px'} 0 10px;font-family:${activeHeadingFont};font-size:${c.headingSizePx}px;font-weight:700;text-transform:${headingTextTransform};letter-spacing:.08em;color:${headingColor}">${label}</div>`;
    const frAvatar = f.showPhoto
      ? safePhoto
        ? `<div style="margin:0 auto 16px;width:${c.photoSizePx}px;height:${c.photoSizePx}px;border-radius:${photoRadius};border:${photoBorderCss};overflow:hidden"><img src="${safePhoto}" alt="" style="width:100%;height:100%;object-fit:cover;display:block" /></div>`
        : `<div style="margin:0 auto 16px;width:${c.photoSizePx}px;height:${c.photoSizePx}px;border-radius:${photoRadius};background:rgba(255,255,255,0.14);border:${photoBorderCss};display:flex;align-items:center;justify-content:center;font-family:${activeHeadingFont};font-size:30px;font-weight:700;color:#FFFFFF">${this.esc(initials)}</div>`
      : '';
    const frContacts: Array<{ icon: string; val: string }> = [
      { icon: 'mail', val: f.email.trim() },
      { icon: 'phone', val: f.phone.trim() },
      { icon: 'pin', val: f.location.trim() },
      { icon: 'linkedin', val: f.linkedinUrl.trim().replace(/^https?:\/\/(www\.)?/i, '') },
    ].filter((x) => Boolean(x.val));
    const frLeft = `<div style="flex:1;min-width:0;box-sizing:border-box;padding:${c.marginY + 2}px ${c.marginX}px;background:#FFFFFF;color:#2F363D;display:flex;flex-direction:column;justify-content:space-between">
      <div>
        <div style="margin-bottom:16px">
          <div style="font-family:${activeHeadingFont};font-size:${c.nameSizePx + 2}px;font-weight:700;color:#0f172a;line-height:1.15">${this.esc(fullName)}</div>
          <div style="font-size:13.5px;font-weight:600;color:${accent};margin-top:3px">${this.esc(f.headline)}</div>
        </div>
        ${f.summary ? `${flBanner('Profile', true)}<p style="margin:0;color:#334155;line-height:1.5">${this.esc(f.summary)}</p>` : ''}
        ${flBanner('Professional Experience', !f.summary)}${renderExpBlocks(false, false)}
        ${visibleProjects.length ? `${flBanner(projTitle)}${renderProjBlocks(false)}` : ''}
        ${flBanner('Education')}${renderEduBlocks()}
        ${renderExtraSectionsHtml((t) => flBanner(t))}
      </div>
      ${docFooterHtml}
    </div>`;
    const frRight = `<div style="flex:0 0 37%;width:37%;box-sizing:border-box;background:${accent};color:#FFFFFF;padding:${c.marginY + 2}px 22px">
      ${frAvatar}
      ${frBanner('Contact')}
      <div style="display:flex;flex-direction:column;gap:7px;font-size:10.5px;color:#DCE3EA">
        ${frContacts.map((ct) => `<div style="display:flex;align-items:flex-start;gap:8px">${svgIcon(ct.icon, '#FFFFFF', 11.5)}<span style="word-break:break-word">${this.esc(ct.val)}</span></div>`).join('')}
      </div>
      ${skills.length ? `${frBanner('Skills')}${renderSkillsCustom('bullets', true)}` : ''}
      ${langs.length ? `${frBanner('Languages')}<div style="display:flex;flex-direction:column;gap:8px">${langs.map((l) => `<div style="display:flex;justify-content:space-between;align-items:center;font-size:11px;color:#DCE3EA"><span>${this.esc(l.name)}</span>${renderLangDots(l.level, true)}</div>`).join('')}</div>` : ''}
      ${certs.length ? `${frBanner('Certificates')}<div style="display:flex;flex-direction:column;gap:7px;font-size:10.5px;color:#FFFFFF">${certs.map((ct) => `<div>&bull; ${this.esc(ct)}</div>`).join('')}</div>` : ''}
    </div>`;
    return `<div style="${wrapStyle};display:flex;flex-direction:row;align-items:stretch;width:100%;min-height:${isGalleryThumb ? '1123px' : '920px'};box-sizing:border-box">${frLeft}${frRight}</div>`;
  }
}

/**
 * ============================================================================
 * Micro-Frontend 4: `mfe-global` (`global.component.ts`) — MOAT Global Search
 * ============================================================================
 */

import { Component, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { DomSanitizer, SafeHtml } from '@angular/platform-browser';
import { Candidate, GlobalMatch, InstituteStore } from '@mfe/shared-api';

interface EmpDateRow {
  company: string;
  role: string;
  fromMonth: string;
  fromYear: string;
  toMonth: string;
  toYear: string;
  isCurrent: boolean;
}

@Component({
  selector: 'mfe-global',
  standalone: true,
  imports: [CommonModule, FormsModule],
  template: `
    <section class="saas-card">
      <div class="card-head">
        <div>
          <h2>Global Search — 2-Step Keyword &amp; CV Validated Discovery</h2>
          <p class="muted">
            18 Live Enterprise &amp; Remote Boards &middot; Pick a Keyword &amp; Country to scout strictly &middot; AI CV Fit + ATS Tailored CV &middot; Auto-emails JD + CV on Apply.
          </p>
        </div>
      </div>

      <div class="stack">
        @for (s of store.students(); track s.id) {
          <div class="gl-card">
            <div class="gl-head">
              <div>
                <div class="title-row">
                  <strong>{{ s.locked_full_name }}</strong>
                  <span
                    class="badge"
                    [class.badge-blue]="s.globalStatus?.state === 'RUNNING'"
                    [class.badge-green]="(s.globalSummary?.total || 0) > 0"
                  >
                    {{ s.globalStatus?.state === 'RUNNING' ? 'SEARCHING…' : (s.globalSummary?.total || 0) + ' MATCHES' }}
                  </span>
                  @if ((s.globalSummary?.topScore || 0) > 0) {
                    <span class="badge badge-green">Top AI Fit: {{ s.globalSummary?.topScore }}%</span>
                  }
                  @if ((s.globalSummary?.applied || 0) > 0) {
                    <span class="badge badge-slate">{{ s.globalSummary?.applied }} Applied</span>
                  }
                </div>
                <div class="muted meta">{{ s.email }} &middot; {{ (s.approved_keywords || []).length }} saved keywords</div>
                @if (s.globalStatus?.message) {
                  <div class="status-msg">{{ s.globalStatus?.message }}</div>
                }
              </div>

              <div class="btn-row">
                <button type="button" class="btn btn-sm btn-ai" (click)="openAiModal(s)">✨ AI Keywords</button>
                <button
                  type="button"
                  class="btn btn-sm btn-accent"
                  [disabled]="s.globalStatus?.state === 'RUNNING'"
                  (click)="store.startGlobalSearch(s.id, selectedKeyword(s.id))"
                >
                  {{ s.globalStatus?.state === 'RUNNING' ? 'Searching…' : (selectedKeyword(s.id) ? 'Scout "' + selectedKeyword(s.id) + '"' : 'Run Global Search') }}
                </button>
                @if (s.globalStatus?.state === 'RUNNING') {
                  <button type="button" class="btn btn-sm btn-danger" (click)="store.stopGlobalSearch(s.id)">Stop</button>
                }
                <button type="button" class="btn btn-sm" (click)="openMatches(s)">
                  View Matches ({{ s.globalSummary?.total || 0 }})
                </button>
              </div>
            </div>

            <div class="scout-controls">
              <div class="kw-select-wrap">
                <span class="muted label">Scout Keyword:</span>
                <select
                  class="kw-select"
                  [value]="selectedKeyword(s.id)"
                  (change)="setSelectedKeyword(s.id, $any($event.target).value)"
                >
                  <option value="">All Saved Keywords ({{ (s.approved_keywords || []).length }})</option>
                  @for (kw of (s.approved_keywords || []); track kw) {
                    <option [value]="kw">{{ kw }}</option>
                  }
                </select>
                @if (selectedKeyword(s.id)) {
                  <button
                    type="button"
                    class="btn btn-sm btn-danger"
                    title="Delete selected keyword"
                    (click)="removeKeyword(s, selectedKeyword(s.id))"
                  >
                    &times; Remove
                  </button>
                }
              </div>
              <div class="kw-add">
                <input
                  type="text"
                  placeholder="Add or paste comma-separated keywords..."
                  [value]="kwDraft(s.id)"
                  (input)="setKwDraft(s.id, $any($event.target).value)"
                  (keydown.enter)="addKeywords(s)"
                />
                <button type="button" class="btn btn-sm" (click)="addKeywords(s)">+ Add</button>
              </div>
            </div>

            <div class="regions-row">
              <span class="muted label">Target Countries / Regions:</span>
              @for (reg of regionPresets; track reg) {
                <button
                  type="button"
                  class="reg-pill"
                  [class.active]="hasRegion(s, reg)"
                  (click)="toggleRegion(s, reg)"
                >
                  {{ hasRegion(s, reg) ? '✓ ' : '+ ' }}{{ reg }}
                </button>
              }
            </div>
          </div>
        } @empty {
          <div class="muted empty">No candidates found.</div>
        }
      </div>
    </section>

    @if (modalCandidate()) {
      <div class="modal-backdrop" (click)="closeModal()">
        <div class="modal-box" (click)="$event.stopPropagation()">
          <div class="modal-head">
            <div>
              <h3>Global Matches — {{ modalCandidate()?.locked_full_name }}</h3>
              <div class="muted">
                {{ matches().length }} validated roles for [{{ (modalCandidate()?.target_regions || ['Worldwide Remote']).join(', ') }}] &middot; Master CV &amp; Naukri CV are never altered
              </div>
            </div>
            <button type="button" class="btn btn-sm" (click)="closeModal()">Close</button>
          </div>
          <div class="modal-body">
            @for (m of matches(); track m.id) {
              <div class="match-card">
                <div class="match-head">
                  <div class="match-info">
                    <div class="title-row">
                      <strong>{{ m.title }}</strong>
                      <span class="badge badge-green">{{ m.matchScore }}% AI Fit</span>
                      @if (m.keywordValidated !== false) {
                        <span class="badge badge-teal">✓ Keyword</span>
                      }
                      @if (m.cvValidated) {
                        <span class="badge badge-blue">✓ CV Validated</span>
                      }
                      <span class="badge badge-slate">{{ m.source }}</span>
                      <span class="badge badge-amber">{{ m.regionMatched }}</span>
                      @if (m.status === 'APPLIED') {
                        <span class="badge badge-green">✓ Applied</span>
                      }
                      @if (m.emailSent) {
                        <span class="badge badge-teal">✓ Emailed</span>
                      }
                    </div>
                    <div class="muted meta">
                      <strong>{{ m.company }}</strong>{{ m.location ? ' · ' + m.location : '' }}{{ m.salary ? ' · ' + m.salary : '' }}
                    </div>
                    <div class="why-line">
                      <strong>CV Proof:</strong> {{ m.matchedProof || m.matchReason }}
                    </div>
                    @if (m.missingGaps?.length) {
                      <div class="gaps-row">
                        <span class="gaps-label">Gaps to prep:</span>
                        @for (gap of m.missingGaps; track gap) {
                          <span class="gap-pill">{{ gap }}</span>
                        }
                      </div>
                    }
                  </div>
                  <div class="btn-row">
                    @if (m.tailoredCv) {
                      <button type="button" class="btn btn-sm btn-cv" (click)="openTailoredCv(m)">
                        Tailored CV
                      </button>
                    }
                    <button type="button" class="btn btn-sm" (click)="copyPitch(m)">Copy Pitch</button>
                    <a
                      class="btn btn-sm btn-accent"
                      [href]="m.url"
                      target="_blank"
                      rel="noopener"
                      (click)="markApplied(m)"
                    >
                      {{ m.status === 'APPLIED' ? 'Open Again ↗' : 'Apply Direct ↗' }}
                    </a>
                  </div>
                </div>
                <div class="pitch-box">{{ m.aiPitch }}</div>
              </div>
            } @empty {
              <div class="muted empty">
                No matches found for the selected keyword &amp; country. Try selecting All Saved Keywords or another country pill.
              </div>
            }
          </div>
        </div>
      </div>
    }

    @if (cvPreviewMatch(); as cvMatch) {
      <div class="modal-backdrop cv-backdrop" (click)="closeCvPreview()">
        <div class="modal-box cv-box" (click)="$event.stopPropagation()">
          <div class="modal-head">
            <div>
              <div class="title-row">
                <h3>Tailored CV Copy — {{ cvMatch.company }}</h3>
                @if (cvMatch.tailoredCv?.cvFormat) {
                  <span class="badge badge-blue">{{ cvMatch.tailoredCv?.cvFormat }}</span>
                }
              </div>
              <div class="muted">
                Standalone per-JD copy for <strong>{{ cvMatch.title }}</strong> (verified CV facts only; master CV untouched)
              </div>
            </div>
            <div class="btn-row">
              @if (cvMatch.tailoredCv?.experience?.length) {
                <button type="button" class="btn btn-sm" (click)="toggleDateEditor(cvMatch)">
                  {{ editingDates() ? 'Cancel Dates' : 'Edit Dates (Month/Year)' }}
                </button>
              }
              <button type="button" class="btn btn-sm btn-accent" (click)="printTailoredCv(cvMatch)">
                Print / Save PDF
              </button>
              <button type="button" class="btn btn-sm" (click)="downloadTailoredCvHtml(cvMatch)">
                Download HTML
              </button>
              <button type="button" class="btn btn-sm" (click)="closeCvPreview()">Close</button>
            </div>
          </div>

          <div class="modal-body cv-sheet-wrap">
            @if (editingDates()) {
              <div class="date-editor-card">
                <div class="date-editor-head">
                  <strong>Set Exact Month &amp; Year per Organization</strong>
                  <span class="muted">Saved once to candidate profile &amp; used on all future Tailored CVs</span>
                </div>
                @for (row of dateRows(); track row.company + row.role; let i = $index) {
                  <div class="date-row">
                    <div class="date-co">
                      <strong>{{ row.company }}</strong>
                      <span class="muted">{{ row.role }}</span>
                    </div>
                    <div class="date-inputs">
                      <select [ngModel]="row.fromMonth" (ngModelChange)="updateDateRow(i, 'fromMonth', $event)">
                        <option value="">Month</option>
                        @for (mo of months; track mo) {
                          <option [value]="mo">{{ mo }}</option>
                        }
                      </select>
                      <input type="text" class="yr-in" placeholder="YYYY" [ngModel]="row.fromYear" (ngModelChange)="updateDateRow(i, 'fromYear', $event)" />
                      <span class="muted">to</span>
                      @if (!row.isCurrent) {
                        <select [ngModel]="row.toMonth" (ngModelChange)="updateDateRow(i, 'toMonth', $event)">
                          <option value="">Month</option>
                          @for (mo of months; track mo) {
                            <option [value]="mo">{{ mo }}</option>
                          }
                        </select>
                        <input type="text" class="yr-in" placeholder="YYYY" [ngModel]="row.toYear" (ngModelChange)="updateDateRow(i, 'toYear', $event)" />
                      } @else {
                        <span class="badge badge-green">Present</span>
                      }
                      <label class="cur-chk">
                        <input type="checkbox" [ngModel]="row.isCurrent" (ngModelChange)="updateDateRow(i, 'isCurrent', $event)" />
                        Current
                      </label>
                    </div>
                  </div>
                }
                <div class="btn-row" style="margin-top:8px">
                  <button type="button" class="btn btn-sm btn-accent" [disabled]="savingDates()" (click)="saveEmploymentDates(cvMatch)">
                    {{ savingDates() ? 'Saving…' : 'Save Dates & Update CV' }}
                  </button>
                </div>
              </div>
            }

            @if (cvMatch.tailoredCv; as tcv) {
              <div class="cv-sheet">
                <div class="cv-header">
                  <h2>{{ modalCandidate()?.locked_full_name }}</h2>
                  <div class="cv-headline">{{ tcv.headline }}</div>
                  <div class="muted">
                    {{ modalCandidate()?.email }}{{ modalCandidate()?.phone ? ' · ' + modalCandidate()?.phone : '' }}{{ modalCandidate()?.current_location ? ' · ' + modalCandidate()?.current_location : '' }}{{ (modalCandidate()?.total_experience_years || 0) > 0 ? ' · ' + modalCandidate()?.total_experience_years + '+ yrs experience' : '' }}
                  </div>
                </div>

                <div class="cv-section">
                  <h4>Professional Summary</h4>
                  <p [innerHTML]="highlightSafeHtml(tcv.summary, tcv.prioritizedSkills)"></p>
                </div>

                @if (tcv.prioritizedSkills?.length) {
                  <div class="cv-section">
                    <h4>Core Skills</h4>
                    <div class="skill-chips">
                      @for (sk of tcv.prioritizedSkills; track sk) {
                        <span class="skill-chip">{{ sk }}</span>
                      }
                    </div>
                  </div>
                }

                @if (tcv.experience?.length) {
                  <div class="cv-section">
                    <h4>Professional Experience</h4>
                    @for (exp of tcv.experience; track exp.company + exp.role) {
                      <div class="cv-entry">
                        <div class="cv-entry-head">
                          <div><strong>{{ exp.role }}</strong>@if (exp.company) { <span> — {{ exp.company }}</span> }</div>
                          <div class="cv-entry-meta">{{ exp.duration }}{{ exp.location ? ' · ' + exp.location : '' }}</div>
                        </div>
                        @if (exp.bullets?.length) {
                          <ul>
                            @for (b of exp.bullets; track b) {
                              <li [innerHTML]="highlightSafeHtml(b, tcv.prioritizedSkills)"></li>
                            }
                          </ul>
                        }
                      </div>
                    }
                  </div>
                } @else if (tcv.highlightedBullets?.length) {
                  <div class="cv-section">
                    <h4>Key Experience Highlights</h4>
                    <ul>
                      @for (b of tcv.highlightedBullets; track b) {
                        <li [innerHTML]="highlightSafeHtml(b, tcv.prioritizedSkills)"></li>
                      }
                    </ul>
                  </div>
                }

                @if (tcv.projects?.length) {
                  <div class="cv-section">
                    <h4>Key Projects</h4>
                    @for (proj of tcv.projects; track proj.name) {
                      <div class="cv-entry">
                        <div class="cv-entry-head">
                          <div><strong>{{ proj.name }}</strong></div>
                          @if (proj.techStack) {
                            <div class="cv-entry-meta">{{ proj.techStack }}</div>
                          }
                        </div>
                        @if (proj.bullets?.length) {
                          <ul>
                            @for (b of proj.bullets; track b) {
                              <li [innerHTML]="highlightSafeHtml(b, tcv.prioritizedSkills)"></li>
                            }
                          </ul>
                        }
                      </div>
                    }
                  </div>
                }

                @if (tcv.education?.length) {
                  <div class="cv-section">
                    <h4>Education</h4>
                    @for (ed of tcv.education; track ed.degree + ed.institution + ed.year) {
                      <div class="cv-entry">
                        <div class="cv-entry-head">
                          <div>
                            <strong>{{ ed.degree }}</strong>@if (ed.stream) { <span> — {{ ed.stream }}</span> }
                          </div>
                          <div class="cv-entry-meta">
                            {{ ed.courseType ? ed.courseType + (ed.year ? ' · ' : '') : '' }}{{ ed.year }}
                          </div>
                        </div>
                        @if (ed.institution) {
                          <div class="cv-entry-meta">{{ ed.institution }}</div>
                        }
                      </div>
                    }
                  </div>
                }

                @if (tcv.certifications?.length) {
                  <div class="cv-section">
                    <h4>Certifications</h4>
                    <ul>
                      @for (c of tcv.certifications; track c) {
                        <li>{{ c }}</li>
                      }
                    </ul>
                  </div>
                }
              </div>
            }
          </div>
        </div>
      </div>
    }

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
                placeholder="e.g. Remote Full Stack TypeScript & React Developer"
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
    .card-head { padding-bottom: 14px; border-bottom: 1px solid #e2e8f0; margin-bottom: 14px; }
    .card-head h2 { margin: 0; font-size: 16px; color: #0f172a; }
    .stack { display: flex; flex-direction: column; gap: 14px; }
    .gl-card { border: 1px solid #e2e8f0; border-radius: 12px; padding: 16px 18px; background: #fff; display: flex; flex-direction: column; gap: 12px; }
    .gl-head { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: flex-start; gap: 12px; }
    .title-row { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
    .meta { margin-top: 3px; }
    .status-msg { margin-top: 6px; font-size: 12px; color: #475569; }
    .btn-row { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; }
    .btn-danger { border-color: #fca5a5; color: #dc2626; background: #fef2f2; }
    .btn-ai { border-color: #fed7aa; background: #fff7ed; color: #c2410c; font-weight: 600; }
    .btn-cv { border-color: #bfdbfe; background: #eff6ff; color: #1d4ed8; font-weight: 600; }
    .badge-teal { background: #f0fdfa; color: #0f766e; border: 1px solid #99f6e4; }
    .ai-box { width: min(460px, 100%); }
    .field { display: flex; flex-direction: column; gap: 4px; font-size: 12.5px; font-weight: 600; color: #334155; }
    .scout-controls { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 10px; padding-top: 10px; border-top: 1px solid #f1f5f9; }
    .kw-select-wrap { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
    .kw-select { min-width: 220px; max-width: 320px; padding: 6px 10px; font-size: 12.5px; font-weight: 600; color: #0f172a; background: #f8fafc; border: 1px solid #cbd5e1; border-radius: 8px; cursor: pointer; }
    .kw-add { display: flex; gap: 6px; align-items: center; flex-wrap: wrap; }
    .kw-add input { width: min(260px, 60vw); padding: 5px 10px; font-size: 12px; border: 1px solid #cbd5e1; border-radius: 8px; }
    .regions-row { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; padding-top: 10px; border-top: 1px solid #f1f5f9; }
    .label { font-weight: 600; margin-right: 4px; }
    .reg-pill { border: 1px solid #e2e8f0; background: #f8fafc; color: #64748b; border-radius: 999px; padding: 3px 10px; font-size: 11.5px; font-weight: 600; cursor: pointer; }
    .reg-pill.active { border-color: #86efac; background: #f0fdf4; color: #166534; }
    .modal-backdrop { position: fixed; inset: 0; background: rgba(15,23,42,0.45); backdrop-filter: blur(4px); display: flex; align-items: center; justify-content: center; padding: 20px; z-index: 1000; }
    .cv-backdrop { z-index: 1100; }
    .modal-box { background: #fff; border: 1px solid #e2e8f0; border-radius: 14px; width: min(980px, 100%); max-height: 88vh; display: flex; flex-direction: column; overflow: hidden; box-shadow: 0 24px 60px rgba(15,23,42,0.18); }
    .cv-box { width: min(840px, 100%); }
    .modal-head { flex-shrink: 0; display: flex; justify-content: space-between; align-items: center; gap: 12px; padding: 16px 20px; border-bottom: 1px solid #e2e8f0; flex-wrap: wrap; }
    .modal-head h3 { margin: 0; font-size: 16px; color: #0f172a; }
    .modal-body { flex: 1 1 auto; min-height: 0; padding: 16px 20px; overflow-y: auto; -webkit-overflow-scrolling: touch; background: #f8fafc; display: flex; flex-direction: column; gap: 12px; }
    .match-card { background: #fff; border: 1px solid #e2e8f0; border-radius: 10px; padding: 14px 16px; display: flex; flex-direction: column; gap: 8px; }
    .match-head { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: flex-start; gap: 10px; }
    .match-info { flex: 1; min-width: 260px; }
    .why-line { font-size: 12px; color: #059669; margin-top: 5px; line-height: 1.45; }
    .gaps-row { display: flex; flex-wrap: wrap; align-items: center; gap: 5px; margin-top: 6px; }
    .gaps-label { font-size: 11.5px; font-weight: 600; color: #9a3412; }
    .gap-pill { font-size: 11px; padding: 2px 8px; border-radius: 999px; background: #fff7ed; color: #9a3412; border: 1px solid #fed7aa; }
    .pitch-box { background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; padding: 9px 11px; font-size: 12px; color: #334155; white-space: pre-line; line-height: 1.5; }
    .cv-sheet-wrap { padding: 20px; }
    .cv-sheet { background: #fff; border: 1px solid #e2e8f0; border-radius: 10px; padding: 24px 28px; display: flex; flex-direction: column; gap: 16px; }
    .cv-header { border-bottom: 2px solid #0f172a; padding-bottom: 12px; }
    .cv-header h2 { margin: 0; font-size: 20px; color: #0f172a; }
    .cv-headline { font-size: 14px; font-weight: 600; color: #1d4ed8; margin-top: 4px; }
    .cv-section h4 { margin: 0 0 8px; font-size: 11.5px; text-transform: uppercase; letter-spacing: 0.06em; color: #334155; border-bottom: 1px solid #e2e8f0; padding-bottom: 4px; }
    .cv-section p { margin: 0; font-size: 13px; color: #1e293b; line-height: 1.65; }
    .cv-section ul { margin: 4px 0 0; padding-left: 18px; font-size: 13px; color: #1e293b; line-height: 1.65; }
    .cv-section li { margin-bottom: 5px; }
    .cv-entry { margin-bottom: 12px; }
    .cv-entry:last-child { margin-bottom: 0; }
    .cv-entry-head { display: flex; justify-content: space-between; align-items: baseline; gap: 10px; flex-wrap: wrap; font-size: 13px; color: #0f172a; margin-bottom: 3px; }
    .cv-entry-meta { font-size: 12px; color: #64748b; }
    .skill-chips { display: flex; flex-wrap: wrap; gap: 6px; }
    .skill-chip { font-size: 12px; padding: 3px 10px; border-radius: 999px; background: #eff6ff; color: #1e40af; border: 1px solid #bfdbfe; font-weight: 600; }
    .date-editor-card { background: #fff; border: 1px solid #bfdbfe; border-radius: 10px; padding: 14px 16px; display: flex; flex-direction: column; gap: 10px; }
    .date-editor-head { display: flex; justify-content: space-between; align-items: baseline; flex-wrap: wrap; gap: 8px; }
    .date-row { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 10px; padding-top: 8px; border-top: 1px solid #f1f5f9; }
    .date-co { display: flex; flex-direction: column; gap: 2px; font-size: 12.5px; }
    .date-inputs { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
    .date-inputs select, .date-inputs .yr-in { padding: 4px 8px; font-size: 12px; border: 1px solid #cbd5e1; border-radius: 6px; background: #fff; }
    .date-inputs .yr-in { width: 64px; }
    .cur-chk { display: inline-flex; align-items: center; gap: 4px; font-size: 12px; color: #334155; cursor: pointer; }
    .empty { padding: 24px; text-align: center; }
  `],
})
export class GlobalMfeComponent {
  readonly store = inject(InstituteStore);
  private readonly sanitizer = inject(DomSanitizer);

  readonly regionPresets = ['Worldwide Remote', 'USA', 'UK', 'Europe', 'UAE', 'Singapore', 'Canada', 'Australia', 'India'];
  readonly months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  readonly modalCandidate = signal<Candidate | null>(null);
  readonly matches = signal<GlobalMatch[]>([]);
  readonly cvPreviewMatch = signal<GlobalMatch | null>(null);
  readonly aiTarget = signal<Candidate | null>(null);
  readonly aiPrompt = signal('');
  readonly generatingAi = signal(false);

  readonly selectedKeywords = signal<Record<string, string>>({});
  readonly kwDrafts = signal<Record<string, string>>({});
  readonly editingDates = signal(false);
  readonly savingDates = signal(false);
  readonly dateRows = signal<EmpDateRow[]>([]);

  selectedKeyword(id: string): string {
    return this.selectedKeywords()[id] || '';
  }

  setSelectedKeyword(id: string, val: string): void {
    this.selectedKeywords.update((cur) => ({ ...cur, [id]: val }));
  }

  kwDraft(id: string): string {
    return this.kwDrafts()[id] || '';
  }

  setKwDraft(id: string, val: string): void {
    this.kwDrafts.update((cur) => ({ ...cur, [id]: val }));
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
      if (!merged.some((k) => k.toLowerCase() === p.toLowerCase())) {
        merged.push(p);
      }
    }
    this.setKwDraft(s.id, '');
    await this.store.updateCandidate(s.id, { approvedKeywords: merged });
    this.setSelectedKeyword(s.id, parts[0]);
    this.store.showToast(`Added "${parts.join(', ')}" & selected for scouting!`);
  }

  async removeKeyword(s: Candidate, kw: string): Promise<void> {
    const next = (s.approved_keywords || []).filter((k) => k.toLowerCase() !== kw.toLowerCase());
    this.setSelectedKeyword(s.id, '');
    await this.store.updateCandidate(s.id, { approvedKeywords: next });
    this.store.showToast(`Removed keyword "${kw}".`);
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

  hasRegion(s: Candidate, reg: string): boolean {
    const list = s.target_regions?.length ? s.target_regions : ['Worldwide Remote'];
    return list.some((r) => r.toLowerCase() === reg.toLowerCase());
  }

  async toggleRegion(s: Candidate, reg: string): Promise<void> {
    const cur = s.target_regions?.length ? [...s.target_regions] : ['Worldwide Remote'];
    const idx = cur.findIndex((r) => r.toLowerCase() === reg.toLowerCase());
    if (idx >= 0) {
      if (cur.length <= 1) return this.store.showToast('Keep at least 1 target region');
      cur.splice(idx, 1);
    } else {
      cur.push(reg);
    }
    await this.store.updateCandidate(s.id, { targetRegions: cur });
  }

  async openMatches(s: Candidate): Promise<void> {
    this.modalCandidate.set(s);
    this.matches.set([]);
    const res = await this.store.getGlobalMatches(s.id);
    this.matches.set(res.matches || []);
  }

  closeModal(): void {
    this.closeCvPreview();
    this.modalCandidate.set(null);
  }

  openTailoredCv(m: GlobalMatch): void {
    this.editingDates.set(false);
    this.cvPreviewMatch.set(m);
  }

  closeCvPreview(): void {
    this.editingDates.set(false);
    this.cvPreviewMatch.set(null);
  }

  private parseDurationPart(part: string): { month: string; year: string } {
    const clean = (part || '').trim();
    const m = clean.match(/^([A-Za-z]{3,9})\s+(\d{4})$/);
    if (m) return { month: m[1].slice(0, 3), year: m[2] };
    const y = clean.match(/(\d{4})/);
    return { month: '', year: y ? y[1] : '' };
  }

  toggleDateEditor(m: GlobalMatch): void {
    if (this.editingDates()) {
      this.editingDates.set(false);
      return;
    }
    const exps = m.tailoredCv?.experience || [];
    const rows: EmpDateRow[] = exps.map((e) => {
      const parts = (e.duration || '').split(/\s*[–—-]\s*/);
      const from = this.parseDurationPart(parts[0] || '');
      const isCurrent = /present|current/i.test(parts[1] || '');
      const to = isCurrent ? { month: '', year: '' } : this.parseDurationPart(parts[1] || '');
      return {
        company: e.company,
        role: e.role,
        fromMonth: from.month,
        fromYear: from.year,
        toMonth: to.month,
        toYear: to.year,
        isCurrent,
      };
    });
    this.dateRows.set(rows);
    this.editingDates.set(true);
  }

  updateDateRow(idx: number, field: keyof EmpDateRow, val: string | boolean): void {
    this.dateRows.update((rows) =>
      rows.map((r, i) => (i === idx ? { ...r, [field]: val } : r))
    );
  }

  async saveEmploymentDates(m: GlobalMatch): Promise<void> {
    const cand = this.modalCandidate();
    if (!cand) return;
    this.savingDates.set(true);
    try {
      const rows = this.dateRows();
      await this.store.updateCandidate(cand.id, { employmentDates: rows });
      if (m.tailoredCv?.experience) {
        const updatedExp = m.tailoredCv.experience.map((e) => {
          const match = rows.find((r) => r.company === e.company && r.role === e.role);
          if (!match) return e;
          const from = [match.fromMonth, match.fromYear].filter(Boolean).join(' ');
          const to = match.isCurrent ? 'Present' : [match.toMonth, match.toYear].filter(Boolean).join(' ');
          const duration = from && to ? `${from} – ${to}` : from || e.duration;
          return { ...e, duration };
        });
        this.cvPreviewMatch.set({
          ...m,
          tailoredCv: { ...m.tailoredCv, experience: updatedExp },
        });
      }
      this.editingDates.set(false);
      this.store.showToast('Employment Month & Year saved to profile!');
    } catch (err) {
      this.store.showToast(err instanceof Error ? err.message : 'Failed to save dates');
    } finally {
      this.savingDates.set(false);
    }
  }

  private escHtml(s: string): string {
    return (s || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  private highlightKeywordsHtml(text: string, skills: string[] = []): string {
    let html = this.escHtml(text || '');
    const extras = [
      'Google Cloud Platform (GCP)', 'GCP', 'AWS', 'Azure', 'ServiceNow', 'ITIL V4', 'ITIL',
      'ARB/CAB', 'ARB', 'CAB', 'SLA', 'MTTR', 'DevOps', 'Agile/Scrum', 'RESTful API',
      'HLD/LLD/SAD', 'PMP', 'PMI-ACP', 'VMware', 'MBR/QBR',
    ];
    const terms = Array.from(new Set([...(skills || []), ...extras]))
      .map((t) => this.escHtml(t.trim()))
      .filter((t) => t.length >= 3)
      .sort((a, b) => b.length - a.length);

    html = html.replace(/\b(\d{1,3}(?:,\d{3})*(?:\.\d+)?(?:\+|%|\s*(?:years|yrs)))\b/gi, '<strong>$1</strong>');

    for (const term of terms.slice(0, 28)) {
      const escapedRegex = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const rx = new RegExp(`(?<![\\w>])${escapedRegex}(?![\\w<])`, 'gi');
      let count = 0;
      html = html.replace(rx, (m) => {
        count += 1;
        return count <= 2 ? `<strong>${m}</strong>` : m;
      });
    }
    return html;
  }

  highlightSafeHtml(text: string, skills: string[] = []): SafeHtml {
    return this.sanitizer.bypassSecurityTrustHtml(this.highlightKeywordsHtml(text, skills));
  }

  private buildStandaloneCvHtml(m: GlobalMatch): string {
    const cand = this.modalCandidate();
    const tcv = m.tailoredCv;
    if (!cand || !tcv) return '';
    const skillsList = tcv.prioritizedSkills || [];
    const skills = skillsList
      .map((sk) => `<span class="chip">${this.escHtml(sk)}</span>`)
      .join(' ');
    const expHtml = (tcv.experience || []).length
      ? `<h2>Professional Experience</h2>${(tcv.experience || [])
          .map((e) => {
            const meta = [e.duration, e.location].filter(Boolean).join(' · ');
            const bl = (e.bullets || [])
              .map((b) => `<li>${this.highlightKeywordsHtml(b, skillsList)}</li>`)
              .join('');
            return `<div class="entry"><div class="entry-head"><div><strong>${this.escHtml(e.role)}</strong>${e.company ? ' — ' + this.escHtml(e.company) : ''}</div><div class="entry-meta">${this.escHtml(meta)}</div></div>${bl ? `<ul>${bl}</ul>` : ''}</div>`;
          })
          .join('')}`
      : (tcv.highlightedBullets || []).length
        ? `<h2>Key Experience Highlights</h2><ul>${(tcv.highlightedBullets || []).map((b) => `<li>${this.highlightKeywordsHtml(b, skillsList)}</li>`).join('')}</ul>`
        : '';
    const projHtml = (tcv.projects || []).length
      ? `<h2>Key Projects</h2>${(tcv.projects || [])
          .map((p) => {
            const bl = (p.bullets || []).map((b) => `<li>${this.highlightKeywordsHtml(b, skillsList)}</li>`).join('');
            return `<div class="entry"><div class="entry-head"><div><strong>${this.escHtml(p.name)}</strong></div><div class="entry-meta">${this.escHtml(p.techStack || '')}</div></div>${bl ? `<ul>${bl}</ul>` : ''}</div>`;
          })
          .join('')}`
      : '';
    const eduHtml = (tcv.education || []).length
      ? `<h2>Education</h2>${(tcv.education || [])
          .map((ed) => {
            const deg = ed.stream ? `${this.escHtml(ed.degree)} — ${this.escHtml(ed.stream)}` : this.escHtml(ed.degree);
            const right = [ed.courseType, ed.year].filter(Boolean).map((x) => this.escHtml(String(x))).join(' · ');
            return `<div class="entry"><div class="entry-head"><div><strong>${deg}</strong></div><div class="entry-meta">${right}</div></div>${ed.institution ? `<div class="entry-meta">${this.escHtml(ed.institution)}</div>` : ''}</div>`;
          })
          .join('')}`
      : '';
    const certHtml = (tcv.certifications || []).length
      ? `<h2>Certifications</h2><ul>${(tcv.certifications || []).map((c) => `<li>${this.escHtml(c)}</li>`).join('')}</ul>`
      : '';
    const metaParts = [
      cand.email,
      cand.phone,
      cand.current_location,
      cand.total_experience_years ? `${cand.total_experience_years}+ yrs experience` : '',
    ]
      .filter(Boolean)
      .map((x) => this.escHtml(String(x)))
      .join(' &middot; ');

    return `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <title>${this.escHtml(cand.locked_full_name)} - Resume</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 800px; margin: 24px auto; color: #0f172a; line-height: 1.55; padding: 0 22px; }
    h1 { margin: 0; font-size: 24px; }
    .headline { color: #1d4ed8; font-weight: 600; font-size: 14.5px; margin: 4px 0 6px; }
    .meta { color: #475569; font-size: 13px; border-bottom: 2px solid #0f172a; padding-bottom: 10px; margin-bottom: 16px; }
    h2 { font-size: 12px; text-transform: uppercase; letter-spacing: 0.08em; color: #334155; border-bottom: 1px solid #cbd5e1; padding-bottom: 4px; margin: 18px 0 10px; }
    .chip { display: inline-block; background: #eff6ff; color: #1e40af; border: 1px solid #bfdbfe; border-radius: 999px; padding: 2px 10px; font-size: 12px; font-weight: 600; margin: 2px 4px 4px 0; }
    .entry { margin-bottom: 12px; }
    .entry-head { display: flex; justify-content: space-between; align-items: baseline; gap: 12px; flex-wrap: wrap; font-size: 13.5px; margin-bottom: 4px; }
    .entry-meta { font-size: 12px; color: #475569; }
    ul { margin: 4px 0 0; padding-left: 20px; }
    li { margin-bottom: 5px; font-size: 13px; }
    p { font-size: 13.5px; margin: 0; }
    @media print { body { margin: 0; padding: 12px; } }
  </style>
</head>
<body>
  <h1>${this.escHtml(cand.locked_full_name)}</h1>
  <div class="headline">${this.escHtml(tcv.headline)}</div>
  <div class="meta">${metaParts}</div>
  <h2>Professional Summary</h2>
  <p>${this.highlightKeywordsHtml(tcv.summary, skillsList)}</p>
  ${skills ? `<h2>Core Skills</h2><div>${skills}</div>` : ''}
  ${expHtml}
  ${projHtml}
  ${eduHtml}
  ${certHtml}
</body>
</html>`;
  }

  printTailoredCv(m: GlobalMatch): void {
    const html = this.buildStandaloneCvHtml(m);
    if (!html) return;
    const win = window.open('', '_blank', 'width=880,height=720');
    if (!win) {
      this.store.showToast('Please allow pop-ups to print or save as PDF.');
      return;
    }
    win.document.open();
    win.document.write(html);
    win.document.close();
    setTimeout(() => win.print(), 250);
  }

  downloadTailoredCvHtml(m: GlobalMatch): void {
    const html = this.buildStandaloneCvHtml(m);
    const cand = this.modalCandidate();
    if (!html || !cand) return;
    const safeName = `${cand.locked_full_name}_${m.company}`.replace(/[^a-zA-Z0-9_-]+/g, '_');
    const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `Tailored_CV_${safeName}.html`;
    a.click();
    URL.revokeObjectURL(url);
    this.store.showToast(`Downloaded Tailored CV for ${m.company}!`);
  }

  async copyPitch(m: GlobalMatch): Promise<void> {
    await navigator.clipboard.writeText(m.aiPitch);
    this.store.showToast(`Copied tailored pitch for ${m.company}!`);
  }

  async markApplied(m: GlobalMatch): Promise<void> {
    const cand = this.modalCandidate();
    if (!cand) return;
    await this.store.markGlobalApplied(cand.id, m.id);
    const res = await this.store.getGlobalMatches(cand.id);
    this.matches.set(res.matches || []);
  }
}

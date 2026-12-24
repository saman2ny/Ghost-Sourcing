/**
 * Slide-over Fill & Apply Drawer for Direct Career Boards (`mfe-ats`).
 *
 * Responsibility: orchestrates lazy JD detail hydration, candidate CV match +
 * cross-track dedupe guard, Before/After CV tailoring diff, Candidate Default
 * Answers Vault editing, optional Chrome MV3 handoff, and application tracking.
 * Failure behavior: renders inline error/fallback states without throwing;
 * silently degrades MV3 handoff on plain HTTP or when extension is absent.
 */

import {
  Component,
  EventEmitter,
  HostListener,
  Input,
  OnChanges,
  Output,
  SimpleChanges,
  computed,
  inject,
  signal,
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { InstituteStore } from '@mfe/shared-api';
import {
  AtsJobItem,
  CandidateApplyDefaults,
  CandidateScanResult,
  DedupeCheckResult,
  TailorDiffResult,
} from '../models/ats.models';
import { AtsApiService } from '../services/ats-api.service';
import {
  PlainDiffLine,
  buildPlainLineDiff,
  formatPlainJdBlocks,
  safeExternalUrl,
} from '../utils/sanitize.util';

@Component({
  selector: 'mfe-fill-apply-drawer',
  standalone: true,
  imports: [CommonModule, FormsModule],
  template: `
    @if (job; as activeJob) {
      <div class="drawer-backdrop" (click)="close.emit()">
        <div class="drawer-panel" role="dialog" aria-modal="true" (click)="$event.stopPropagation()">
          <div class="drawer-head">
            <div>
              <div class="title-row">
                <h3>{{ activeJob.title }}</h3>
                <span
                  class="badge"
                  [class.badge-green]="drawerStatus() === 'APPLIED'"
                  [class.badge-blue]="drawerStatus() === 'PREPARED'"
                  [class.badge-slate]="drawerStatus() === 'READY'"
                >
                  {{ drawerStatus() }}
                </span>
              </div>
              <div class="muted" style="margin-top:3px">
                {{ activeJob.company }} &middot; {{ activeJob.location }} &middot; {{ activeJob.source }}
              </div>
            </div>
            <button type="button" class="btn btn-sm" (click)="close.emit()">Close</button>
          </div>

          <div class="drawer-body">
            <!-- Job Description Panel (plain-text blocks; never raw innerHTML) -->
            <div class="d-card">
              <div class="d-card-head">
                <strong>Job Description</strong>
                <div class="btn-row">
                  @if (safeApplyUrl(); as href) {
                    <a class="btn btn-sm" [href]="href" target="_blank" rel="noopener noreferrer">
                      Open Posting
                    </a>
                  }
                  <button type="button" class="btn btn-sm" (click)="jdExpanded.set(!jdExpanded())">
                    {{ jdExpanded() ? 'Hide JD' : 'Show Full JD' }}
                  </button>
                </div>
              </div>
              @if (jdExpanded()) {
                @if (loadingJd()) {
                  <div class="info-box">Loading full job description from {{ activeJob.company }}...</div>
                } @else {
                  @if (jdWarning()) {
                    <div class="warn-box warn-amber">{{ jdWarning() }}</div>
                  }
                  <div class="jd-scroll-box">
                    @if (jdBlocks().length) {
                      @for (block of jdBlocks(); track $index) {
                        <p class="jd-para">{{ block }}</p>
                      }
                    } @else {
                      <p class="jd-para muted">No job description provided by this board.</p>
                    }
                  </div>
                }
              }
            </div>

            <!-- Step 1: Candidate Picker & Cross-Track Dedupe Guard -->
            <div class="d-card">
              <div class="d-card-head">
                <strong>1. Candidate Picker &amp; Dedupe Check</strong>
                @if (scanResult(); as scan) {
                  <span
                    class="badge"
                    [class.badge-green]="scan.scan.matchScore >= 70"
                    [class.badge-amber]="scan.scan.matchScore < 70"
                  >
                    {{ scan.scan.matchScore }}% Match
                  </span>
                }
              </div>

              <label class="field">
                <span>Organization Candidate</span>
                <select [ngModel]="selectedCandidateId()" (ngModelChange)="onSelectCandidate($event)">
                  <option value="" disabled>Select candidate...</option>
                  @for (c of store.students(); track c.id) {
                    <option [value]="c.id">{{ c.locked_full_name }} ({{ c.email }})</option>
                  }
                </select>
              </label>

              @if (scanning()) {
                <div class="info-box">Scanning candidate CV and checking cross-track history...</div>
              } @else if (scanError()) {
                <div class="warn-box warn-rose">{{ scanError() }}</div>
              } @else {
                @if (scanResult(); as scan) {
                @if (dedupeResult()?.alreadyApplied) {
                  <div class="warn-box warn-rose">
                    <strong>Duplicate Application Guard:</strong>
                    Already applied via <strong>{{ dedupeResult()?.track }}</strong>
                    @if (dedupeResult()?.appliedAt) {
                      on {{ dedupeResult()!.appliedAt!.slice(0, 10) }}
                    }
                    ({{ dedupeResult()?.status || 'APPLIED' }}).
                    <label class="override-chk">
                      <input
                        type="checkbox"
                        [ngModel]="overrideDuplicate()"
                        (ngModelChange)="overrideDuplicate.set($event)"
                      />
                      <span>Override duplicate guard and allow submission</span>
                    </label>
                  </div>
                }

                <div class="meta-grid">
                  <div><span class="muted">Location:</span> {{ scan.candidate.location }}</div>
                  <div><span class="muted">Experience:</span> {{ scan.candidate.totalExperienceYears }} yrs</div>
                  <div><span class="muted">Notice:</span> {{ scan.candidate.noticePeriod }}</div>
                  <div><span class="muted">CTC:</span> {{ scan.candidate.currentCtc }} / {{ scan.candidate.expectedCtc }}</div>
                </div>

                @if (scan.scan.matchedKeywords.length) {
                  <div class="kw-group">
                    <span class="kw-label">Matched Keywords</span>
                    <div class="chip-row">
                      @for (kw of scan.scan.matchedKeywords; track kw) {
                        <span class="badge badge-green">{{ kw }}</span>
                      }
                    </div>
                  </div>
                }
                @if (scan.scan.missingKeywords.length) {
                  <div class="kw-group">
                    <span class="kw-label">Missing Keywords</span>
                    <div class="chip-row">
                      @for (kw of scan.scan.missingKeywords; track kw) {
                        <span class="badge badge-amber">{{ kw }}</span>
                      }
                    </div>
                  </div>
                }
                }
              }
            </div>

            @if (scanResult(); as scan) {
              <!-- Step 2: CV Gate (Before vs. After Plain-Text Diff) -->
              <div class="d-card">
                <div class="d-card-head">
                  <strong>2. CV Selection (Before vs. After)</strong>
                </div>
                <div class="toggle-row">
                  <button
                    type="button"
                    class="toggle-btn"
                    [class.active]="cvMode() === 'existing'"
                    (click)="setCvMode('existing')"
                  >
                    Use Existing CV
                  </button>
                  <button
                    type="button"
                    class="toggle-btn"
                    [class.active]="cvMode() === 'tailored'"
                    [disabled]="tailoring()"
                    (click)="setCvMode('tailored')"
                  >
                    {{ tailoring() ? 'Tailoring...' : 'Tailor CV for this JD' }}
                  </button>
                </div>

                @if (cvMode() === 'tailored') {
                  @if (tailoring()) {
                    <div class="info-box">Generating fact-locked JD-tailored CV diff...</div>
                  } @else {
                    @if (tailorDiff(); as diff) {
                    @if (diff.after.addedKeywords.length) {
                      <div class="kw-group">
                        <span class="kw-label">Added Keywords</span>
                        <div class="chip-row">
                          @for (kw of diff.after.addedKeywords; track kw) {
                            <span class="badge badge-blue">+ {{ kw }}</span>
                          }
                        </div>
                      </div>
                    }
                    <div class="diff-lines">
                      <div class="diff-line diff-removed">- {{ diff.before.summary }}</div>
                      <div class="diff-line diff-added">+ {{ diff.after.summary }}</div>
                      @for (line of bulletDiffLines(); track $index) {
                        <div
                          class="diff-line"
                          [class.diff-removed]="line.kind === 'removed'"
                          [class.diff-added]="line.kind === 'added'"
                          [class.diff-unchanged]="line.kind === 'unchanged'"
                        >
                          {{ line.kind === 'removed' ? '- ' : (line.kind === 'added' ? '+ ' : '  ') }}{{ line.text }}
                        </div>
                      }
                    </div>
                    <button
                      type="button"
                      class="btn btn-sm"
                      [class.btn-approved]="tailoredApproved()"
                      (click)="tailoredApproved.set(!tailoredApproved())"
                    >
                      {{ tailoredApproved() ? 'Tailored CV Confirmed' : 'Confirm Tailored CV' }}
                    </button>
                    }
                  }
                }
              </div>

              <!-- Step 3: Payload Preview & Default Answers Vault -->
              <div class="d-card">
                <div class="d-card-head">
                  <strong>3. Payload Preview &amp; Default Answers Vault</strong>
                  <label class="inline-chk">
                    <input
                      type="checkbox"
                      [ngModel]="saveAsDefault()"
                      (ngModelChange)="saveAsDefault.set($event)"
                    />
                    <span>Save as Default</span>
                  </label>
                </div>

                <div class="vault-grid">
                  <label class="field">
                    <span>Notice Period</span>
                    <input type="text" [(ngModel)]="vault.noticePeriod" />
                  </label>
                  <label class="field">
                    <span>Work Authorization</span>
                    <input type="text" [(ngModel)]="vault.workAuthorization" />
                  </label>
                  <label class="field">
                    <span>Current CTC</span>
                    <input type="text" [(ngModel)]="vault.currentCtc" />
                  </label>
                  <label class="field">
                    <span>Expected CTC</span>
                    <input type="text" [(ngModel)]="vault.expectedCtc" />
                  </label>
                  <label class="field">
                    <span>Preferred Location</span>
                    <input type="text" [(ngModel)]="vault.preferredLocation" />
                  </label>
                  <label class="field">
                    <span>LinkedIn URL</span>
                    <input type="url" [(ngModel)]="vault.linkedinUrl" placeholder="https://linkedin.com/in/..." />
                  </label>
                  <label class="field">
                    <span>GitHub URL</span>
                    <input type="url" [(ngModel)]="vault.githubUrl" placeholder="https://github.com/..." />
                  </label>
                  <label class="field">
                    <span>Portfolio URL</span>
                    <input type="url" [(ngModel)]="vault.portfolioUrl" placeholder="https://..." />
                  </label>
                </div>

                <label class="inline-chk">
                  <input type="checkbox" [(ngModel)]="vault.willingToRelocate" />
                  <span>Willing to relocate</span>
                </label>

                <label class="field">
                  <span>Core Tech Summary</span>
                  <textarea rows="2" [(ngModel)]="vault.coreTechSummary"></textarea>
                </label>

                <label class="field">
                  <span>Optional Cover Note (CV: {{ cvMode() === 'tailored' ? 'Tailored' : 'Existing' }})</span>
                  <textarea rows="2" [ngModel]="coverNote()" (ngModelChange)="coverNote.set($event)"></textarea>
                </label>

                @if (vaultError()) {
                  <div class="warn-box warn-rose">{{ vaultError() }}</div>
                }
              </div>

              <!-- Step 4: Launch & Track -->
              <div class="d-card">
                <div class="d-card-head">
                  <strong>4. Launch &amp; Track</strong>
                </div>
                <div class="btn-row">
                  <button
                    type="button"
                    class="btn btn-sm btn-accent"
                    [disabled]="!canProceed() || launching()"
                    (click)="launchApplication()"
                  >
                    {{ launching() ? 'Preparing...' : 'Copy Apply Link + Open Manually' }}
                  </button>
                  <button
                    type="button"
                    class="btn btn-sm"
                    [disabled]="!canMarkApplied() || markingApplied() || drawerStatus() === 'APPLIED'"
                    (click)="markApplied()"
                  >
                    {{ drawerStatus() === 'APPLIED' ? 'Applied' : (markingApplied() ? 'Saving...' : 'Mark Applied') }}
                  </button>
                </div>
                @if (launchNotice()) {
                  <div class="info-box info-green">{{ launchNotice() }}</div>
                }
              </div>
            }
          </div>
        </div>
      </div>
    }
  `,
  styles: [`
    .drawer-backdrop { position: fixed; inset: 0; background: rgba(15, 23, 42, 0.45); backdrop-filter: blur(2px); display: flex; justify-content: flex-end; z-index: 1600; }
    .drawer-panel { width: min(640px, 100%); height: 100%; background: #f8fafc; display: flex; flex-direction: column; box-shadow: -12px 0 40px rgba(15, 23, 42, 0.2); }
    .drawer-head { background: #fff; padding: 14px 18px; border-bottom: 1px solid #e2e8f0; display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; }
    .drawer-head h3 { margin: 0; font-size: 15px; color: #0f172a; }
    .drawer-body { flex: 1; overflow-y: auto; padding: 14px 18px; display: flex; flex-direction: column; gap: 12px; }
    .title-row { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
    .btn-row { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
    .d-card { background: #fff; border: 1px solid #e2e8f0; border-radius: 10px; padding: 12px 14px; display: flex; flex-direction: column; gap: 9px; }
    .d-card-head { display: flex; justify-content: space-between; align-items: center; gap: 8px; font-size: 13px; color: #0f172a; }
    .field { display: flex; flex-direction: column; gap: 4px; font-size: 11.8px; font-weight: 600; color: #334155; }
    .field select, .field input, .field textarea { width: 100%; }
    .vault-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 8px 10px; }
    .meta-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(170px, 1fr)); gap: 6px 10px; font-size: 12px; color: #1e293b; }
    .jd-scroll-box { max-height: 220px; overflow-y: auto; background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; padding: 10px 12px; display: flex; flex-direction: column; gap: 7px; }
    .jd-para { margin: 0; font-size: 12px; line-height: 1.5; color: #1e293b; }
    .kw-group { display: flex; flex-direction: column; gap: 4px; }
    .kw-label { font-size: 10.5px; font-weight: 700; color: #64748b; text-transform: uppercase; letter-spacing: 0.03em; }
    .chip-row { display: flex; flex-wrap: wrap; gap: 5px; }
    .toggle-row { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
    .toggle-btn { padding: 7px 10px; border-radius: 8px; border: 1px solid #cbd5e1; background: #f8fafc; color: #334155; font-size: 12px; font-weight: 600; cursor: pointer; }
    .toggle-btn.active { border-color: #ea580c; background: #fff7ed; color: #c2410c; }
    .diff-lines { display: flex; flex-direction: column; gap: 4px; font-size: 11.8px; line-height: 1.45; }
    .diff-line { padding: 5px 8px; border-radius: 6px; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
    .diff-removed { background: #fef2f2; color: #991b1b; border: 1px solid #fecaca; }
    .diff-added { background: #ecfdf5; color: #065f46; border: 1px solid #a7f3d0; }
    .diff-unchanged { background: #f8fafc; color: #475569; border: 1px solid #e2e8f0; }
    .btn-approved { border-color: #10b981; background: #ecfdf5; color: #047857; font-weight: 700; }
    .inline-chk { display: inline-flex; align-items: center; gap: 6px; font-size: 12px; font-weight: 500; color: #334155; cursor: pointer; }
    .override-chk { display: flex; align-items: center; gap: 6px; margin-top: 6px; font-weight: 600; cursor: pointer; }
    .warn-box { padding: 9px 11px; border-radius: 8px; font-size: 12px; line-height: 1.4; }
    .warn-rose { background: #fef2f2; border: 1px solid #fecaca; color: #991b1b; }
    .warn-amber { background: #fffbeb; border: 1px solid #fde68a; color: #92400e; }
    .info-box { padding: 9px 11px; border-radius: 8px; font-size: 12px; background: #eff6ff; border: 1px solid #bfdbfe; color: #1e40af; }
    .info-green { background: #ecfdf5; border-color: #a7f3d0; color: #065f46; }
  `],
})
export class FillApplyDrawerComponent implements OnChanges {
  readonly store = inject(InstituteStore);
  private readonly api = inject(AtsApiService);

  @Input() job: AtsJobItem | null = null;
  @Output() close = new EventEmitter<void>();
  @Output() applied = new EventEmitter<{ job: AtsJobItem; candidateId: string }>();

  readonly jdText = signal('');
  readonly loadingJd = signal(false);
  readonly jdWarning = signal<string | null>(null);
  readonly jdExpanded = signal(true);

  readonly selectedCandidateId = signal('');
  readonly scanning = signal(false);
  readonly scanError = signal<string | null>(null);
  readonly scanResult = signal<CandidateScanResult | null>(null);
  readonly dedupeResult = signal<DedupeCheckResult | null>(null);
  readonly overrideDuplicate = signal(false);

  readonly cvMode = signal<'existing' | 'tailored'>('existing');
  readonly tailoring = signal(false);
  readonly tailorDiff = signal<TailorDiffResult | null>(null);
  readonly tailoredApproved = signal(false);

  readonly saveAsDefault = signal(true);
  readonly vaultError = signal<string | null>(null);
  readonly coverNote = signal('');
  readonly launching = signal(false);
  readonly launchNotice = signal<string | null>(null);
  readonly markingApplied = signal(false);
  readonly drawerStatus = signal<'READY' | 'PREPARED' | 'APPLIED'>('READY');

  vault: CandidateApplyDefaults = {
    noticePeriod: '',
    currentCtc: '',
    expectedCtc: '',
    preferredLocation: '',
    willingToRelocate: false,
    workAuthorization: 'Authorized to work in India',
    linkedinUrl: null,
    githubUrl: null,
    portfolioUrl: null,
    coreTechSummary: '',
  };

  readonly jdBlocks = computed(() => formatPlainJdBlocks(this.jdText()));
  readonly safeApplyUrl = computed(() =>
    safeExternalUrl(this.job?.directApplyUrl || this.job?.applyUrl || this.job?.hostedUrl)
  );
  readonly bulletDiffLines = computed<PlainDiffLine[]>(() => {
    const diff = this.tailorDiff();
    if (!diff) return [];
    return buildPlainLineDiff(diff.before.bullets || [], diff.after.bullets || []);
  });

  readonly canProceed = computed(() => {
    if (!this.selectedCandidateId() || !this.scanResult()) return false;
    if (this.cvMode() === 'tailored' && !this.tailoredApproved()) return false;
    return true;
  });

  readonly canMarkApplied = computed(() => {
    if (!this.canProceed()) return false;
    if (this.dedupeResult()?.alreadyApplied && !this.overrideDuplicate()) return false;
    return true;
  });

  @HostListener('document:keydown.escape')
  onEscape(): void {
    if (this.job) this.close.emit();
  }

  ngOnChanges(changes: SimpleChanges): void {
    if (changes['job'] && this.job) {
      this.initializeForJob(this.job);
    }
  }

  private initializeForJob(activeJob: AtsJobItem): void {
    this.jdText.set(activeJob.descriptionText || activeJob.description || '');
    this.jdWarning.set(null);
    this.jdExpanded.set(true);
    this.loadingJd.set(false);
    this.scanResult.set(null);
    this.scanError.set(null);
    this.dedupeResult.set(null);
    this.overrideDuplicate.set(false);
    this.cvMode.set('existing');
    this.tailorDiff.set(null);
    this.tailoredApproved.set(false);
    this.vaultError.set(null);
    this.launchNotice.set(null);
    this.drawerStatus.set('READY');

    // Always hydrate full JD lazily when the list row only carried a short preview (e.g., 320-char
    // table snippet from talent-markets-service, Workday, Oracle HCM, BambooHR, or Rippling).
    if ((activeJob.descriptionText || '').trim().length < 500) {
      this.hydrateDetail(activeJob);
    }

    const defaultId = this.store.isPersonalUser()
      ? this.store.personalCandidate()?.id || ''
      : this.store.students()[0]?.id || '';
    this.selectedCandidateId.set(defaultId);
    if (defaultId) {
      this.onSelectCandidate(defaultId);
    }
  }

  private async hydrateDetail(activeJob: AtsJobItem): Promise<void> {
    this.loadingJd.set(true);
    try {
      const res = await this.api.getJobDetail(activeJob);
      if (this.job?.externalId !== activeJob.externalId) return;
      if (res.job?.descriptionText) {
        this.jdText.set(res.job.descriptionText);
        activeJob.descriptionText = res.job.descriptionText;
      }
      if (res.warning) {
        this.jdWarning.set(res.warning);
      }
    } catch {
      this.jdWarning.set('Full description unavailable; showing cached summary.');
    } finally {
      this.loadingJd.set(false);
    }
  }

  async onSelectCandidate(candId: string): Promise<void> {
    const activeJob = this.job;
    this.selectedCandidateId.set(candId);
    if (!candId || !activeJob) return;

    this.scanning.set(true);
    this.scanError.set(null);
    this.dedupeResult.set(null);
    this.overrideDuplicate.set(false);
    this.cvMode.set('existing');
    this.tailorDiff.set(null);
    this.tailoredApproved.set(false);
    this.launchNotice.set(null);

    try {
      const [scan, dedupe, vaultRes] = await Promise.all([
        this.api.scanCandidateCv(candId, activeJob),
        this.api.checkDedupe(activeJob, candId).catch(() => ({
          alreadyApplied: false,
          track: null,
          appliedAt: null,
          status: null,
        })),
        this.api.getApplyDefaults(candId).catch(() => null),
      ]);

      this.scanResult.set(scan);
      this.dedupeResult.set(dedupe);
      this.drawerStatus.set(dedupe.alreadyApplied ? 'APPLIED' : 'READY');

      if (vaultRes?.defaults) {
        this.vault = { ...vaultRes.defaults };
      } else {
        this.vault = {
          noticePeriod: scan.candidate.noticePeriod || '',
          currentCtc: scan.candidate.currentCtc || '',
          expectedCtc: scan.candidate.expectedCtc || '',
          preferredLocation: scan.candidate.location || '',
          willingToRelocate: false,
          workAuthorization: 'Authorized to work in India',
          linkedinUrl: null,
          githubUrl: null,
          portfolioUrl: null,
          coreTechSummary: scan.candidate.summary || '',
        };
      }
      this.coverNote.set(
        `Applying for ${activeJob.title} at ${activeJob.company} with ${scan.candidate.totalExperienceYears}+ years of experience in ${scan.candidate.skills.slice(0, 5).join(', ')}.`
      );
    } catch (err) {
      this.scanError.set(err instanceof Error ? err.message : 'Failed to scan candidate CV');
    } finally {
      this.scanning.set(false);
    }
  }

  async setCvMode(mode: 'existing' | 'tailored'): Promise<void> {
    this.cvMode.set(mode);
    if (mode !== 'tailored' || this.tailorDiff() || !this.job || !this.selectedCandidateId()) return;

    this.tailoring.set(true);
    try {
      const diff = await this.api.tailorCandidateCv(this.selectedCandidateId(), this.job);
      this.tailorDiff.set(diff);
      if (diff.after.screeningAnswers?.whyInterested) {
        this.coverNote.set(diff.after.screeningAnswers.whyInterested);
      }
    } catch (err) {
      this.store.showToast(err instanceof Error ? err.message : 'CV tailoring failed');
      this.cvMode.set('existing');
    } finally {
      this.tailoring.set(false);
    }
  }

  private async persistVaultIfEnabled(): Promise<boolean> {
    if (!this.saveAsDefault() || !this.selectedCandidateId()) return true;
    this.vaultError.set(null);
    try {
      await this.api.saveApplyDefaults(this.selectedCandidateId(), {
        ...this.vault,
        linkedinUrl: this.vault.linkedinUrl ? this.vault.linkedinUrl.trim() : null,
        githubUrl: this.vault.githubUrl ? this.vault.githubUrl.trim() : null,
        portfolioUrl: this.vault.portfolioUrl ? this.vault.portfolioUrl.trim() : null,
      });
      return true;
    } catch (err) {
      this.vaultError.set(err instanceof Error ? err.message : 'Invalid Default Answers Vault fields');
      return false;
    }
  }

  /**
   * Attempts optional Chrome MV3 extension handoff silently.
   * MV3 persistence invariant: the extension's background service worker receives
   * this payload via externally_connectable -> onMessageExternal, writes it into
   * chrome.storage.local (surviving MV3 worker idle termination), and forwards it
   * to the target ATS tab via chrome.tabs.sendMessage once the apply URL loads.
   */
  private tryChromeExtensionHandoff(payload: Record<string, unknown>): boolean {
    try {
      const win = window as unknown as {
        chrome?: { runtime?: { sendMessage?: (id: string, msg: unknown, cb?: () => void) => void } };
        __AUTOSHORTLIST_EXT_ID__?: string;
      };
      const extId =
        win.__AUTOSHORTLIST_EXT_ID__ ||
        localStorage.getItem('autoshortlist_extension_id') ||
        '';
      if (!extId || !win.chrome?.runtime?.sendMessage) return false;
      win.chrome.runtime.sendMessage(extId, { type: 'ATS_APPLY_HANDOFF', payload }, () => {
        // Consume runtime.lastError silently when extension is not installed
      });
      return true;
    } catch {
      return false;
    }
  }

  async launchApplication(): Promise<void> {
    if (this.launching() || !this.job) return;
    this.launching.set(true);
    this.launchNotice.set(null);

    try {
      const vaultOk = await this.persistVaultIfEnabled();
      if (!vaultOk) return;

      const href = this.safeApplyUrl();
      const handoffSent = this.tryChromeExtensionHandoff({
        jobId: this.job.id || `${this.job.source}:${this.job.externalId}`,
        applyUrl: href,
        candidateId: this.selectedCandidateId(),
        cvMode: this.cvMode(),
        defaults: this.vault,
        coverNote: this.coverNote(),
      });

      if (href) {
        await navigator.clipboard.writeText(href).catch(() => {});
        window.open(href, '_blank', 'noopener,noreferrer');
      }

      if (this.drawerStatus() !== 'APPLIED') {
        this.drawerStatus.set('PREPARED');
      }
      this.launchNotice.set(
        handoffSent
          ? 'Payload sent to extension, apply link copied, and job opened in a new tab.'
          : 'Apply link copied and opened in a new tab. Submit on the employer page, then click Mark Applied.'
      );
    } finally {
      this.launching.set(false);
    }
  }

  async markApplied(): Promise<void> {
    if (this.markingApplied() || !this.job || !this.selectedCandidateId()) return;
    this.markingApplied.set(true);
    try {
      const vaultOk = await this.persistVaultIfEnabled();
      if (!vaultOk) return;

      const diff = this.tailorDiff();
      await this.api.markJobApplied(this.job, {
        candidateId: this.selectedCandidateId(),
        cvVersionUsed: this.cvMode(),
        tailoredKeywords: diff?.after.addedKeywords || [],
        coverNote: this.coverNote(),
        overrideDuplicate: this.overrideDuplicate(),
      });
      this.drawerStatus.set('APPLIED');
      this.applied.emit({ job: this.job, candidateId: this.selectedCandidateId() });
      this.store.showToast(`Marked "${this.job.title}" at ${this.job.company} as Applied.`);
    } catch (err) {
      this.store.showToast(err instanceof Error ? err.message : 'Failed to record application');
    } finally {
      this.markingApplied.set(false);
    }
  }
}

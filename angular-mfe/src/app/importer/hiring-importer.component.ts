import { CommonModule } from '@angular/common';
import { Component, OnInit, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';

interface GlobalCityCandidate {
  cityId: number;
  cityName: string;
  stateName: string | null;
  countryIso2: string;
  countryName: string;
  currency: string;
  locale: string | null;
  score: number;
}

interface ParsedPostDraft {
  intakeChannel: 'paste_text' | 'screenshot_ocr';
  title: string;
  companyName: string;
  skillsText: string;
  rawLocationText: string;
  areaText: string;
  workMode: 'onsite' | 'hybrid' | 'remote' | 'unknown';
  expMinYears: number | null;
  expMaxYears: number | null;
  salaryMin: number | null;
  salaryMax: number | null;
  salaryPeriod: 'annual' | 'monthly' | 'hourly' | 'unknown';
  currency: string | null;
  countryIso2: string | null;
  cityId: number | null;
  resolvedLabel: string;
  applicationEmail: string;
  domainClassification: string;
  summaryText: string;
  ocrEngine: string;
  shareToCommunity: boolean;
}

interface SavedImportedPost {
  id: string;
  title: string;
  company_name: string | null;
  skills: string[];
  raw_location_text: string | null;
  city_name: string | null;
  state_name: string | null;
  country_name: string | null;
  country_iso2: string | null;
  currency: string | null;
  work_mode: string | null;
  application_email: string | null;
  domain_classification: string;
  visibility: string;
  my_apply_status: string | null;
  created_at: string;
}

@Component({
  selector: 'app-hiring-importer',
  standalone: true,
  imports: [CommonModule, FormsModule],
  template: `
    <div class="hi-page">
      <header class="hi-header">
        <div>
          <span class="hi-badge">Global Hiring-Post Importer</span>
          <h1>Import Hiring Posts &amp; Direct-Email Co-Pilot</h1>
          <p class="hi-sub">
            Paste unstructured hiring text or upload a screenshot. Locations, currencies, and corporate email domains
            are verified strictly against global directories — never guessed.
          </p>
        </div>
        <div class="hi-scope-tabs">
          <button
            type="button"
            class="hi-tab"
            [class.active]="activeScope() === 'workspace'"
            (click)="switchScope('workspace')"
          >
            My Workspace
          </button>
          <button
            type="button"
            class="hi-tab"
            [class.active]="activeScope() === 'community'"
            (click)="switchScope('community')"
          >
            Verified Community
          </button>
        </div>
      </header>

      <section class="hi-card">
        <div class="hi-mode-row">
          <button
            type="button"
            class="hi-pill"
            [class.active]="inputMode() === 'text'"
            (click)="inputMode.set('text')"
          >
            Paste Hiring Text
          </button>
          <button
            type="button"
            class="hi-pill"
            [class.active]="inputMode() === 'screenshot'"
            (click)="inputMode.set('screenshot')"
          >
            Upload Screenshot (OCR)
          </button>
        </div>

        <div *ngIf="inputMode() === 'text'" class="hi-input-wrap">
          <label class="hi-label">Unstructured Hiring Post Text</label>
          <textarea
            class="hi-textarea"
            rows="6"
            [(ngModel)]="rawText"
            placeholder="Paste role title, skills, location, work mode, experience, stated pay, and direct email..."
          ></textarea>
        </div>

        <div *ngIf="inputMode() === 'screenshot'" class="hi-input-wrap">
          <label class="hi-label">Hiring Post Screenshot (PNG, JPEG, WebP — max 5 MB; discarded immediately after OCR)</label>
          <input type="file" accept="image/png,image/jpeg,image/webp" (change)="onFileSelected($event)" />
          <p class="hi-hint" *ngIf="selectedFileName()">Selected: {{ selectedFileName() }}</p>
        </div>

        <div class="hi-actions">
          <button type="button" class="hi-btn-primary" [disabled]="parsing()" (click)="parsePost()">
            {{ parsing() ? 'Extracting Fields...' : 'Extract & Verify Post' }}
          </button>
          <span class="hi-error" *ngIf="errorMsg()">{{ errorMsg() }}</span>
          <span class="hi-success" *ngIf="successMsg()">{{ successMsg() }}</span>
        </div>
      </section>

      <!-- Parsed Review & Disambiguation Form -->
      <section class="hi-card" *ngIf="draft() as d">
        <div class="hi-card-head">
          <h2>Review &amp; Disambiguate Before Saving</h2>
          <span class="hi-chip" [ngClass]="'cls-' + d.domainClassification">
            Email Domain: {{ formatDomainClass(d.domainClassification) }}
          </span>
        </div>

        <div class="hi-grid">
          <label class="hi-field">
            <span>Role Title *</span>
            <input type="text" [(ngModel)]="d.title" />
          </label>
          <label class="hi-field">
            <span>Company Name</span>
            <input type="text" [(ngModel)]="d.companyName" />
          </label>
          <label class="hi-field">
            <span>Direct Application Email</span>
            <input type="email" [(ngModel)]="d.applicationEmail" />
          </label>
          <label class="hi-field">
            <span>Work Mode</span>
            <select [(ngModel)]="d.workMode">
              <option value="unknown">Unspecified</option>
              <option value="remote">Remote</option>
              <option value="hybrid">Hybrid</option>
              <option value="onsite">Onsite</option>
            </select>
          </label>
          <label class="hi-field hi-col-2">
            <span>Skills (comma-separated)</span>
            <input type="text" [(ngModel)]="d.skillsText" />
          </label>
        </div>

        <!-- Global Location Disambiguator (Zero Country Defaults) -->
        <div class="hi-geo-box">
          <div class="hi-geo-head">
            <strong>Global Location Verification</strong>
            <span class="hi-geo-status" *ngIf="d.resolvedLabel">Resolved: {{ d.resolvedLabel }} ({{ d.currency || 'No currency' }})</span>
            <span class="hi-geo-warn" *ngIf="!d.resolvedLabel">
              Location unresolved or ambiguous — search &amp; select the exact city below (or leave unspecified).
            </span>
          </div>

          <div class="hi-geo-search">
            <input
              type="text"
              [(ngModel)]="geoQuery"
              (ngModelChange)="searchCities($event)"
              placeholder="Search any city worldwide..."
            />
            <button type="button" class="hi-btn-ghost" *ngIf="d.cityId" (click)="clearResolvedLocation()">
              Clear
            </button>
          </div>

          <div class="hi-geo-list" *ngIf="geoCandidates().length > 0">
            <button
              type="button"
              class="hi-geo-item"
              *ngFor="let c of geoCandidates()"
              (click)="selectCityCandidate(c)"
            >
              <span>{{ c.cityName }}<ng-container *ngIf="c.stateName">, {{ c.stateName }}</ng-container>, {{ c.countryName }}</span>
              <span class="hi-geo-curr">{{ c.countryIso2 }} · {{ c.currency }}</span>
            </button>
          </div>
        </div>

        <label class="hi-checkbox">
          <input type="checkbox" [(ngModel)]="d.shareToCommunity" [disabled]="d.domainClassification !== 'corporate_mx_ok'" />
          <span>
            Also share to JobScout Verified Community (enabled only for corporate MX verified emails; otherwise saved privately to your workspace)
          </span>
        </label>

        <div class="hi-actions">
          <button type="button" class="hi-btn-primary" [disabled]="saving()" (click)="confirmSave()">
            {{ saving() ? 'Saving...' : 'Save Imported Post' }}
          </button>
          <button type="button" class="hi-btn-ghost" (click)="draft.set(null)">Discard</button>
        </div>
      </section>

      <!-- Saved Posts List -->
      <section class="hi-list">
        <h2>{{ activeScope() === 'community' ? 'Verified Community Posts' : 'Imported Workspace Posts' }} ({{ posts().length }})</h2>
        <p class="hi-empty" *ngIf="posts().length === 0">No imported hiring posts yet.</p>

        <article class="hi-post-card" *ngFor="let p of posts()">
          <div class="hi-post-top">
            <div>
              <h3>{{ p.title }}</h3>
              <div class="hi-meta">
                <span *ngIf="p.company_name">{{ p.company_name }}</span>
                <span *ngIf="p.city_name">· {{ p.city_name }}<ng-container *ngIf="p.country_name">, {{ p.country_name }}</ng-container></span>
                <span *ngIf="!p.city_name && p.raw_location_text">· {{ p.raw_location_text }} (Unresolved)</span>
                <span *ngIf="p.work_mode && p.work_mode !== 'unknown'">· {{ p.work_mode | titlecase }}</span>
              </div>
            </div>
            <div class="hi-post-badges">
              <span class="hi-chip" [ngClass]="'cls-' + p.domain_classification">
                {{ formatDomainClass(p.domain_classification) }}
              </span>
              <span class="hi-chip cls-applied" *ngIf="p.my_apply_status === 'marked_applied'">Applied</span>
            </div>
          </div>

          <div class="hi-skills" *ngIf="p.skills?.length">
            <span class="hi-skill" *ngFor="let s of p.skills">{{ s }}</span>
          </div>

          <div class="hi-post-footer">
            <span class="hi-email" *ngIf="p.application_email">{{ p.application_email }}</span>
            <span class="hi-email" *ngIf="!p.application_email">No direct email listed</span>
            <button
              type="button"
              class="hi-btn-primary hi-btn-sm"
              *ngIf="p.application_email"
              (click)="openEmailCopilot(p)"
            >
              Direct-Email Co-Pilot
            </button>
          </div>
        </article>
      </section>

      <!-- Human-in-the-Loop Direct-Email Co-Pilot Modal -->
      <div class="hi-modal-backdrop" *ngIf="copilotPost() as cp" (click)="copilotPost.set(null)">
        <div class="hi-modal" (click)="$event.stopPropagation()">
          <div class="hi-card-head">
            <h2>Direct-Email Co-Pilot — {{ cp.title }}</h2>
            <button type="button" class="hi-btn-ghost" (click)="copilotPost.set(null)">Close</button>
          </div>
          <p class="hi-sub">
            Human-in-the-loop apply: JobScout never auto-blasts from a shared SMTP server. Edit your draft, open it in
            your own mail app, attach your resume, and click <strong>Mark as Applied</strong>.
          </p>

          <div class="hi-field">
            <span>Recipient</span>
            <input type="text" [value]="cp.application_email" readonly />
          </div>
          <div class="hi-field">
            <span>Subject</span>
            <input type="text" [(ngModel)]="copilotSubject" />
          </div>
          <div class="hi-field">
            <span>Draft Email Body</span>
            <textarea class="hi-textarea" rows="8" [(ngModel)]="copilotBody"></textarea>
          </div>

          <div class="hi-actions">
            <a
              class="hi-btn-primary"
              *ngIf="copilotMailto()"
              [href]="copilotMailto()"
              target="_blank"
              rel="noopener noreferrer"
            >
              Open in Email Client
            </a>
            <button type="button" class="hi-btn-secondary" (click)="refreshCopilotDraft()">
              Save Draft Changes
            </button>
            <button type="button" class="hi-btn-success" (click)="markApplied(cp.id)">
              Mark as Applied
            </button>
          </div>
        </div>
      </div>
    </div>
  `,
  styles: [`
    .hi-page { max-width: 1080px; margin: 0 auto; padding: 24px 20px 64px; color: var(--brand-navy, #0f172a); }
    .hi-header { display: flex; justify-content: space-between; align-items: flex-end; gap: 16px; flex-wrap: wrap; margin-bottom: 20px; }
    .hi-badge { display: inline-block; padding: 4px 10px; border-radius: 999px; font-size: 12px; font-weight: 600; background: var(--brand-primary-soft, #e0f2fe); color: var(--brand-primary-ink, #0c4a6e); margin-bottom: 8px; }
    .hi-header h1 { margin: 0 0 6px; font-size: 24px; color: var(--brand-navy, #0f172a); }
    .hi-sub { margin: 0; font-size: 14px; color: #475569; max-width: 680px; }
    .hi-scope-tabs { display: flex; gap: 8px; }
    .hi-tab, .hi-pill { padding: 8px 14px; border-radius: 8px; border: 1px solid #cbd5e1; background: #fff; color: var(--brand-navy, #0f172a); font-weight: 600; cursor: pointer; min-height: 40px; }
    .hi-tab.active, .hi-pill.active { background: var(--brand-primary-soft, #e0f2fe); border-color: var(--brand-primary, #0284c7); color: var(--brand-primary-ink, #0c4a6e); }
    .hi-card { background: var(--surface-card, #fff); border: 1px solid #e2e8f0; border-radius: 12px; padding: 20px; margin-bottom: 20px; }
    .hi-mode-row { display: flex; gap: 8px; margin-bottom: 14px; }
    .hi-label { display: block; font-size: 13px; font-weight: 600; margin-bottom: 6px; }
    .hi-textarea { width: 100%; border: 1px solid #cbd5e1; border-radius: 8px; padding: 10px 12px; font: inherit; font-size: 14px; box-sizing: border-box; }
    .hi-actions { display: flex; align-items: center; gap: 12px; margin-top: 14px; flex-wrap: wrap; }
    .hi-btn-primary { display: inline-flex; align-items: center; justify-content: center; padding: 10px 16px; border-radius: 8px; border: none; background: var(--brand-primary, #0284c7); color: #fff; font-weight: 600; cursor: pointer; text-decoration: none; min-height: 44px; }
    .hi-btn-primary:hover { background: var(--brand-primary-hover, #0369a1); }
    .hi-btn-secondary { padding: 10px 14px; border-radius: 8px; border: 1px solid var(--brand-primary, #0284c7); background: #fff; color: var(--brand-primary-ink, #0c4a6e); font-weight: 600; cursor: pointer; min-height: 44px; }
    .hi-btn-success { padding: 10px 16px; border-radius: 8px; border: none; background: #059669; color: #fff; font-weight: 600; cursor: pointer; min-height: 44px; }
    .hi-btn-ghost { padding: 8px 14px; border-radius: 8px; border: 1px solid #cbd5e1; background: #f8fafc; color: #334155; font-weight: 600; cursor: pointer; min-height: 40px; }
    .hi-btn-sm { padding: 8px 12px; min-height: 38px; font-size: 13px; }
    .hi-error { color: #be123c; font-size: 13px; font-weight: 600; }
    .hi-success { color: #047857; font-size: 13px; font-weight: 600; }
    .hi-card-head { display: flex; justify-content: space-between; align-items: center; gap: 12px; flex-wrap: wrap; margin-bottom: 14px; }
    .hi-card-head h2 { margin: 0; font-size: 18px; }
    .hi-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 12px; }
    .hi-col-2 { grid-column: 1 / -1; }
    .hi-field { display: flex; flex-direction: column; gap: 4px; margin-bottom: 10px; }
    .hi-field span { font-size: 12px; font-weight: 600; color: #475569; }
    .hi-field input, .hi-field select { padding: 9px 10px; border: 1px solid #cbd5e1; border-radius: 8px; font: inherit; font-size: 14px; }
    .hi-geo-box { margin-top: 14px; padding: 14px; border-radius: 10px; background: #f8fafc; border: 1px solid #e2e8f0; }
    .hi-geo-head { display: flex; justify-content: space-between; flex-wrap: wrap; gap: 8px; margin-bottom: 10px; font-size: 13px; }
    .hi-geo-status { color: #047857; font-weight: 600; }
    .hi-geo-warn { color: #b45309; font-weight: 600; }
    .hi-geo-search { display: flex; gap: 8px; }
    .hi-geo-search input { flex: 1; padding: 9px 10px; border: 1px solid #cbd5e1; border-radius: 8px; }
    .hi-geo-list { display: flex; flex-direction: column; gap: 6px; margin-top: 10px; max-height: 220px; overflow-y: auto; }
    .hi-geo-item { display: flex; justify-content: space-between; align-items: center; padding: 8px 10px; border-radius: 8px; border: 1px solid #e2e8f0; background: #fff; cursor: pointer; text-align: left; }
    .hi-geo-item:hover { border-color: var(--brand-primary, #0284c7); background: var(--brand-primary-soft, #e0f2fe); }
    .hi-geo-curr { font-size: 12px; font-weight: 600; color: #475569; }
    .hi-checkbox { display: flex; align-items: flex-start; gap: 8px; margin-top: 12px; font-size: 13px; color: #334155; }
    .hi-list h2 { font-size: 18px; margin: 0 0 12px; }
    .hi-post-card { background: #fff; border: 1px solid #e2e8f0; border-radius: 12px; padding: 16px; margin-bottom: 12px; }
    .hi-post-top { display: flex; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
    .hi-post-top h3 { margin: 0 0 4px; font-size: 16px; }
    .hi-meta { font-size: 13px; color: #475569; display: flex; gap: 6px; flex-wrap: wrap; }
    .hi-post-badges { display: flex; gap: 6px; align-items: center; }
    .hi-chip { padding: 4px 9px; border-radius: 999px; font-size: 11px; font-weight: 700; background: #f1f5f9; color: #334155; }
    .cls-corporate_mx_ok { background: #dcfce7; color: #166534; }
    .cls-free_or_disposable { background: #fef3c7; color: #92400e; }
    .cls-invalid_or_no_mx { background: #ffe4e6; color: #9f1239; }
    .cls-applied { background: var(--brand-primary-soft, #e0f2fe); color: var(--brand-primary-ink, #0c4a6e); }
    .hi-skills { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 10px; }
    .hi-skill { padding: 3px 8px; border-radius: 6px; font-size: 12px; background: #f1f5f9; color: #1e293b; }
    .hi-post-footer { display: flex; justify-content: space-between; align-items: center; gap: 10px; margin-top: 12px; padding-top: 10px; border-top: 1px solid #f1f5f9; flex-wrap: wrap; }
    .hi-email { font-size: 13px; color: #334155; font-family: monospace; }
    .hi-modal-backdrop { position: fixed; inset: 0; background: rgba(15, 23, 42, 0.55); display: flex; align-items: center; justify-content: center; z-index: 90; padding: 16px; }
    .hi-modal { background: #fff; border-radius: 14px; max-width: 640px; width: 100%; padding: 20px; max-height: 90vh; overflow-y: auto; }
    .hi-hint { font-size: 12px; color: #475569; margin-top: 6px; }
    .hi-empty { color: #64748b; font-size: 14px; }
  `],
})
export class HiringImporterComponent implements OnInit {
  inputMode = signal<'text' | 'screenshot'>('text');
  activeScope = signal<'workspace' | 'community'>('workspace');
  rawText = '';
  selectedFile: File | null = null;
  selectedFileName = signal('');
  parsing = signal(false);
  saving = signal(false);
  errorMsg = signal('');
  successMsg = signal('');
  draft = signal<ParsedPostDraft | null>(null);
  geoQuery = '';
  geoCandidates = signal<GlobalCityCandidate[]>([]);
  posts = signal<SavedImportedPost[]>([]);

  copilotPost = signal<SavedImportedPost | null>(null);
  copilotSubject = '';
  copilotBody = '';
  copilotMailto = signal('');

  ngOnInit(): void {
    void this.loadPosts();
  }

  formatDomainClass(cls: string): string {
    switch (cls) {
      case 'corporate_mx_ok':
        return 'Corporate MX Verified';
      case 'free_or_disposable':
        return 'Free / Disposable Email';
      case 'invalid_or_no_mx':
        return 'Invalid / No MX';
      default:
        return 'Unverified Domain';
    }
  }

  onFileSelected(ev: Event): void {
    const input = ev.target as HTMLInputElement;
    const f = input.files?.[0] || null;
    this.selectedFile = f;
    this.selectedFileName.set(f ? f.name : '');
  }

  async parsePost(): Promise<void> {
    this.errorMsg.set('');
    this.successMsg.set('');
    this.parsing.set(true);
    try {
      let resp: Response;
      if (this.inputMode() === 'screenshot') {
        if (!this.selectedFile) {
          this.errorMsg.set('Please select a PNG, JPEG, or WebP screenshot first.');
          return;
        }
        const fd = new FormData();
        fd.append('screenshot', this.selectedFile);
        resp = await fetch('/api/v1/hiring-importer/parse', {
          method: 'POST',
          credentials: 'include',
          body: fd,
        });
      } else {
        resp = await fetch('/api/v1/hiring-importer/parse', {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ rawText: this.rawText }),
        });
      }

      const data = await resp.json();
      if (!resp.ok) {
        this.errorMsg.set(data.error || 'Failed to parse hiring post');
        return;
      }

      const p = data.parsed;
      const loc = data.locationResolution;
      const resolvedLabel = loc?.resolved
        ? `${loc.resolved.cityName}${loc.resolved.stateName ? ', ' + loc.resolved.stateName : ''}, ${loc.resolved.countryName}`
        : '';

      this.draft.set({
        intakeChannel: data.intakeChannel || 'paste_text',
        title: p.title || '',
        companyName: p.companyName || '',
        skillsText: Array.isArray(p.skills) ? p.skills.join(', ') : '',
        rawLocationText: p.rawLocationText || '',
        areaText: p.areaText || '',
        workMode: p.workMode || 'unknown',
        expMinYears: p.expMinYears ?? null,
        expMaxYears: p.expMaxYears ?? null,
        salaryMin: p.salaryMin ?? null,
        salaryMax: p.salaryMax ?? null,
        salaryPeriod: p.salaryPeriod || 'unknown',
        currency: p.currency || null,
        countryIso2: p.countryIso2 || null,
        cityId: p.cityId || null,
        resolvedLabel,
        applicationEmail: p.applicationEmail || '',
        domainClassification: data.domainCheck?.classification || 'unknown',
        summaryText: p.summaryText || '',
        ocrEngine: p.ocrEngine || 'none',
        shareToCommunity: false,
      });

      this.geoCandidates.set(loc?.candidates || []);
      this.geoQuery = p.rawLocationText || '';
    } catch {
      this.errorMsg.set('Network error while extracting hiring post.');
    } finally {
      this.parsing.set(false);
    }
  }

  async searchCities(q: string): Promise<void> {
    if (!q || q.trim().length < 2) {
      this.geoCandidates.set([]);
      return;
    }
    try {
      const resp = await fetch(`/api/v1/hiring-importer/geo-search?q=${encodeURIComponent(q.trim())}`, {
        credentials: 'include',
      });
      if (resp.ok) {
        const data = await resp.json();
        this.geoCandidates.set(data.candidates || []);
      }
    } catch {
      // Ignore transient search errors
    }
  }

  selectCityCandidate(c: GlobalCityCandidate): void {
    const cur = this.draft();
    if (!cur) return;
    this.draft.set({
      ...cur,
      cityId: c.cityId,
      countryIso2: c.countryIso2,
      currency: cur.currency || c.currency,
      resolvedLabel: `${c.cityName}${c.stateName ? ', ' + c.stateName : ''}, ${c.countryName}`,
    });
    this.geoCandidates.set([]);
  }

  clearResolvedLocation(): void {
    const cur = this.draft();
    if (!cur) return;
    this.draft.set({
      ...cur,
      cityId: null,
      countryIso2: null,
      currency: null,
      resolvedLabel: '',
    });
  }

  async confirmSave(): Promise<void> {
    const d = this.draft();
    if (!d) return;
    this.saving.set(true);
    this.errorMsg.set('');
    this.successMsg.set('');
    try {
      const skills = d.skillsText
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      const resp = await fetch('/api/v1/hiring-importer/confirm', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          intakeChannel: d.intakeChannel,
          title: d.title,
          companyName: d.companyName,
          skills,
          rawLocationText: d.rawLocationText,
          areaText: d.areaText,
          workMode: d.workMode,
          expMinYears: d.expMinYears,
          expMaxYears: d.expMaxYears,
          salaryMin: d.salaryMin,
          salaryMax: d.salaryMax,
          salaryPeriod: d.salaryPeriod,
          currency: d.currency,
          countryIso2: d.countryIso2,
          cityId: d.cityId,
          applicationEmail: d.applicationEmail,
          summaryText: d.summaryText,
          shareToCommunity: d.shareToCommunity,
        }),
      });
      const data = await resp.json();
      if (!resp.ok) {
        this.errorMsg.set(data.error || 'Failed to save imported post');
        return;
      }
      this.draft.set(null);
      this.rawText = '';
      this.selectedFile = null;
      this.selectedFileName.set('');
      this.successMsg.set(data.sharedWarning || 'Hiring post saved to your workspace.');
      await this.loadPosts();
    } catch {
      this.errorMsg.set('Network error while saving hiring post.');
    } finally {
      this.saving.set(false);
    }
  }

  async switchScope(scope: 'workspace' | 'community'): Promise<void> {
    this.activeScope.set(scope);
    await this.loadPosts();
  }

  async loadPosts(): Promise<void> {
    try {
      const resp = await fetch(`/api/v1/hiring-importer/posts?scope=${this.activeScope()}`, {
        credentials: 'include',
      });
      if (resp.ok) {
        const data = await resp.json();
        this.posts.set(data.posts || []);
      }
    } catch {
      // Ignore
    }
  }

  async openEmailCopilot(post: SavedImportedPost): Promise<void> {
    this.copilotPost.set(post);
    this.copilotSubject = '';
    this.copilotBody = '';
    this.copilotMailto.set('');
    await this.fetchCopilotDraft(post.id);
  }

  async refreshCopilotDraft(): Promise<void> {
    const post = this.copilotPost();
    if (!post) return;
    await this.fetchCopilotDraft(post.id, this.copilotSubject, this.copilotBody);
  }

  private async fetchCopilotDraft(postId: string, customSubject?: string, customBody?: string): Promise<void> {
    try {
      const resp = await fetch(`/api/v1/hiring-importer/posts/${encodeURIComponent(postId)}/email-copilot`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...(customSubject ? { customSubject } : {}),
          ...(customBody ? { customBody } : {}),
        }),
      });
      const data = await resp.json();
      if (resp.ok && data.application) {
        this.copilotSubject = data.application.subject || '';
        this.copilotBody = data.application.draft_body || '';
        this.copilotMailto.set(data.mailtoUri || '');
      }
    } catch {
      // Ignore
    }
  }

  async markApplied(postId: string): Promise<void> {
    try {
      const resp = await fetch(`/api/v1/hiring-importer/posts/${encodeURIComponent(postId)}/mark-applied`, {
        method: 'POST',
        credentials: 'include',
      });
      if (resp.ok) {
        this.copilotPost.set(null);
        this.successMsg.set('Marked as applied in your tracker.');
        await this.loadPosts();
      }
    } catch {
      // Ignore
    }
  }
}

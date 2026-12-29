import { CommonModule } from '@angular/common';
import { Component, OnInit, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';

interface DirectHrPost {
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
  summary_text: string | null;
  my_apply_status: string | null;
  cv_match_score: number | null;
  matched_skills?: string[];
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
          <span class="hi-badge">Verified Direct-to-HR Openings</span>
          <h1>Direct-to-HR Jobs &amp; Email Co-Pilot</h1>
          <p class="hi-sub">
            Corporate-MX verified direct-HR openings matched against your CV profile. Review the JD, check your CV match score, and email HR directly via Co-Pilot.
          </p>
        </div>
      </header>

      <div class="hi-notice" *ngIf="successMsg()">{{ successMsg() }}</div>

      <section class="hi-list">
        <div class="hi-filter-card">
          <div class="hi-toolbar">
            <h2>Verified Direct-to-HR Openings ({{ totalPosts() }})</h2>
            <button
              type="button"
              class="hi-btn-ghost hi-btn-sm"
              *ngIf="hasActiveFilters()"
              (click)="resetFilters()"
            >
              Reset All Filters
            </button>
          </div>
          <div class="hi-filter-grid">
            <input
              type="search"
              class="hi-search"
              [(ngModel)]="searchQuery"
              (ngModelChange)="page.set(1); loadPosts()"
              placeholder="Search role, company, or keyword..."
            />
            <select
              class="hi-select"
              [(ngModel)]="selectedDomain"
              (ngModelChange)="page.set(1); loadPosts()"
              aria-label="Filter by domain"
            >
              <option value="">All Domains</option>
              <option *ngFor="let d of domainOptions()" [value]="d.label">
                {{ d.label }} ({{ d.count }})
              </option>
            </select>
            <select
              class="hi-select"
              [(ngModel)]="selectedSkill"
              (ngModelChange)="page.set(1); loadPosts()"
              aria-label="Filter by skill"
            >
              <option value="">All Skills</option>
              <option *ngFor="let s of skillOptions()" [value]="s.label">
                {{ s.label }} ({{ s.count }})
              </option>
            </select>
            <select
              class="hi-select"
              [(ngModel)]="selectedCountry"
              (ngModelChange)="selectedCity = ''; page.set(1); loadPosts()"
              aria-label="Filter by country"
            >
              <option value="">All Countries</option>
              <option *ngFor="let co of countryOptions()" [value]="co.label">
                {{ co.label }} ({{ co.count }})
              </option>
            </select>
            <select
              class="hi-select"
              [(ngModel)]="selectedCity"
              (ngModelChange)="page.set(1); loadPosts()"
              aria-label="Filter by city"
            >
              <option value="">All Cities / Regions</option>
              <option *ngFor="let ct of cityOptions()" [value]="ct.label">
                {{ ct.label }} ({{ ct.count }})
              </option>
            </select>
            <select
              class="hi-select"
              [(ngModel)]="selectedWorkMode"
              (ngModelChange)="page.set(1); loadPosts()"
              aria-label="Filter by work mode"
            >
              <option value="">All Work Modes</option>
              <option value="remote">Remote</option>
              <option value="hybrid">Hybrid</option>
              <option value="onsite">Onsite</option>
            </select>
          </div>
        </div>

        <p class="hi-empty" *ngIf="posts().length === 0">No verified direct-to-HR openings match your search.</p>

        <article class="hi-post-card" *ngFor="let p of posts()">
          <div class="hi-post-top">
            <div class="hi-post-title-col">
              <h3>{{ p.title }}</h3>
              <div class="hi-meta">
                <span *ngIf="p.company_name">{{ p.company_name }}</span>
                <span *ngIf="p.city_name">· {{ p.city_name }}<ng-container *ngIf="p.country_name">, {{ p.country_name }}</ng-container></span>
                <span *ngIf="!p.city_name && p.raw_location_text">· {{ p.raw_location_text }}</span>
                <span *ngIf="p.work_mode && p.work_mode !== 'unknown'">· {{ p.work_mode | titlecase }}</span>
              </div>
            </div>
            <div class="hi-post-badges">
              <span class="hi-chip cls-corporate_mx_ok">Corporate MX Verified</span>
              <span class="hi-chip cls-applied" *ngIf="p.my_apply_status === 'marked_applied'">Applied</span>
            </div>
          </div>

          <div class="hi-skills" *ngIf="p.skills?.length">
            <span class="hi-skill" *ngFor="let s of p.skills">{{ s }}</span>
          </div>

          <div class="hi-jd-box" *ngIf="expandedJdId() === p.id && p.summary_text">
            <div class="hi-jd-label">Job Description</div>
            <p class="hi-jd-text">{{ p.summary_text }}</p>
          </div>

          <div class="hi-post-footer">
            <span class="hi-email" *ngIf="p.application_email">{{ p.application_email }}</span>
            <span class="hi-email" *ngIf="!p.application_email">No direct email listed</span>

            <div class="hi-footer-right">
              <span
                class="hi-match-pill"
                [ngClass]="matchTone(p.cv_match_score)"
                [title]="p.cv_match_score !== null ? 'Calculated against your CV keywords & target roles' : 'Add skills in ATS CV Studio to see match rating'"
              >
                {{ p.cv_match_score !== null ? ('CV Match: ' + p.cv_match_score + '%') : 'CV Match: —' }}
              </span>
              <button
                type="button"
                class="hi-btn-ghost hi-btn-sm"
                *ngIf="p.summary_text"
                (click)="toggleJd(p.id)"
              >
                {{ expandedJdId() === p.id ? 'Hide JD' : 'View JD' }}
              </button>
              <button
                type="button"
                class="hi-btn-primary hi-btn-sm"
                *ngIf="p.application_email"
                (click)="openEmailCopilot(p)"
              >
                Direct-Email Co-Pilot
              </button>
            </div>
          </div>
        </article>

        <!-- Generic Standard Pagination Footer -->
        <div class="hi-pagination-bar" *ngIf="totalPosts() > 0">
          <span class="hi-showing">
            Showing {{ rangeStart() }}&ndash;{{ rangeEnd() }} of {{ totalPosts() }} openings
          </span>
          <div class="hi-pager-right">
            <label class="hi-perpage">
              <span>Per page:</span>
              <select
                class="hi-select hi-select-sm"
                [ngModel]="pageSize()"
                (ngModelChange)="onPageSizeChange($event)"
              >
                <option [ngValue]="10">10</option>
                <option [ngValue]="25">25</option>
                <option [ngValue]="50">50</option>
              </select>
            </label>
            <button type="button" class="hi-btn-ghost hi-btn-sm" [disabled]="page() <= 1" (click)="page.set(page() - 1); loadPosts()">&larr; Prev</button>
            <span class="hi-page-lbl">Page {{ page() }} / {{ totalPages() }}</span>
            <button type="button" class="hi-btn-ghost hi-btn-sm" [disabled]="page() >= totalPages()" (click)="page.set(page() + 1); loadPosts()">Next &rarr;</button>
          </div>
        </div>
      </section>

      <!-- Single-Line Clean Direct-Email Co-Pilot Modal -->
      <div class="hi-modal-backdrop" *ngIf="copilotPost() as cp" (click)="copilotPost.set(null)">
        <div class="hi-modal" (click)="$event.stopPropagation()">
          <div class="hi-modal-head">
            <h2 class="hi-modal-title" [title]="'Direct-Email Co-Pilot — ' + cp.title">
              Direct-Email Co-Pilot &mdash; {{ cp.title }}
            </h2>
            <button type="button" class="hi-btn-ghost hi-btn-sm" (click)="copilotPost.set(null)">Close</button>
          </div>

          <p class="hi-modal-sub">
            Review your draft, open it in your own mail app, attach your resume, and click <strong>Mark as Applied</strong>.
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
            <textarea class="hi-textarea" rows="7" [(ngModel)]="copilotBody"></textarea>
          </div>

          <div class="hi-modal-actions">
            <a
              class="hi-btn-primary hi-btn-sm"
              *ngIf="copilotMailto()"
              [href]="copilotMailto()"
              target="_blank"
              rel="noopener noreferrer"
            >
              Open in Email Client
            </a>
            <button type="button" class="hi-btn-secondary hi-btn-sm" (click)="refreshCopilotDraft()">
              Save Draft
            </button>
            <button type="button" class="hi-btn-success hi-btn-sm" (click)="markApplied(cp.id)">
              Mark as Applied
            </button>
          </div>
        </div>
      </div>
    </div>
  `,
  styles: [`
    .hi-page { max-width: 1120px; margin: 0 auto; padding: 24px 20px 64px; color: var(--brand-navy, #0f172a); }
    .hi-header { margin-bottom: 18px; }
    .hi-badge { display: inline-block; padding: 4px 10px; border-radius: 999px; font-size: 12px; font-weight: 600; background: var(--brand-primary-soft, #e0f2fe); color: var(--brand-primary-ink, #0c4a6e); margin-bottom: 8px; }
    .hi-header h1 { margin: 0 0 6px; font-size: 24px; color: var(--brand-navy, #0f172a); }
    .hi-sub { margin: 0; font-size: 14px; color: #475569; max-width: 720px; }
    .hi-notice { background: #dcfce7; color: #166534; padding: 10px 14px; border-radius: 10px; font-size: 13px; font-weight: 600; margin-bottom: 14px; }
    .hi-filter-card { background: var(--surface-card, #fff); border: 1px solid #e2e8f0; border-radius: 12px; padding: 14px 16px; margin-bottom: 14px; }
    .hi-toolbar { display: flex; justify-content: space-between; align-items: center; gap: 12px; flex-wrap: wrap; margin-bottom: 12px; }
    .hi-toolbar h2 { margin: 0; font-size: 17px; }
    .hi-filter-grid { display: grid; grid-template-columns: minmax(200px, 1.5fr) repeat(5, minmax(140px, 1fr)); gap: 8px; align-items: center; }
    @media (max-width: 1024px) { .hi-filter-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
    @media (max-width: 640px) { .hi-filter-grid { grid-template-columns: 1fr; } }
    .hi-search { width: 100%; padding: 8px 12px; border: 1px solid #cbd5e1; border-radius: 8px; font-size: 13.5px; background: #fff; min-height: 38px; box-sizing: border-box; }
    .hi-select { width: 100%; padding: 8px 28px 8px 10px; border: 1px solid #cbd5e1; border-radius: 8px; font-size: 13px; background: #fff; color: var(--brand-navy, #0f172a); min-height: 38px; cursor: pointer; box-sizing: border-box; }
    .hi-select-sm { padding: 6px 24px 6px 9px; min-height: 34px; font-size: 13px; }
    .hi-pagination-bar { display: flex; justify-content: space-between; align-items: center; gap: 12px; flex-wrap: wrap; margin-top: 16px; padding: 12px 16px; background: var(--surface-card, #fff); border: 1px solid #e2e8f0; border-radius: 12px; }
    .hi-showing { font-size: 13px; color: #475569; font-weight: 500; }
    .hi-pager-right { display: flex; align-items: center; gap: 8px; flex-wrap: nowrap; }
    .hi-perpage { display: inline-flex; align-items: center; gap: 6px; font-size: 13px; color: #475569; margin-right: 4px; }
    .hi-page-lbl { font-size: 13px; color: #475569; font-weight: 600; white-space: nowrap; }
    .hi-post-card { background: var(--surface-card, #fff); border: 1px solid #e2e8f0; border-radius: 12px; padding: 16px; margin-bottom: 12px; }
    .hi-post-top { display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; }
    .hi-post-title-col h3 { margin: 0 0 4px; font-size: 16px; color: var(--brand-navy, #0f172a); }
    .hi-meta { font-size: 13px; color: #475569; display: flex; gap: 6px; flex-wrap: wrap; }
    .hi-post-badges { display: flex; gap: 6px; align-items: center; flex-shrink: 0; }
    .hi-chip { padding: 4px 10px; border-radius: 999px; font-size: 11.5px; font-weight: 700; white-space: nowrap; }
    .cls-corporate_mx_ok { background: #dcfce7; color: #166534; }
    .cls-applied { background: var(--brand-primary-soft, #e0f2fe); color: var(--brand-primary-ink, #0c4a6e); }
    .hi-skills { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 10px; }
    .hi-skill { padding: 3px 8px; border-radius: 6px; font-size: 12px; background: #f1f5f9; color: #1e293b; font-weight: 500; }
    .hi-jd-box { margin-top: 12px; padding: 12px 14px; border-radius: 10px; background: #f8fafc; border: 1px solid #e2e8f0; }
    .hi-jd-label { font-size: 11.5px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.04em; color: #64748b; margin-bottom: 6px; }
    .hi-jd-text { margin: 0; font-size: 13.5px; color: #334155; line-height: 1.55; }
    .hi-post-footer { display: flex; justify-content: space-between; align-items: center; gap: 12px; margin-top: 12px; padding-top: 10px; border-top: 1px solid #f1f5f9; flex-wrap: wrap; }
    .hi-email { font-size: 13px; color: #334155; font-family: monospace; }
    .hi-footer-right { display: flex; align-items: center; gap: 8px; flex-wrap: nowrap; }
    .hi-match-pill { padding: 6px 11px; border-radius: 999px; font-size: 12px; font-weight: 700; white-space: nowrap; }
    .match-high { background: #dcfce7; color: #166534; }
    .match-mid { background: #fef3c7; color: #92400e; }
    .match-low { background: #f1f5f9; color: #475569; }
    .hi-btn-primary { display: inline-flex; align-items: center; justify-content: center; padding: 9px 14px; border-radius: 8px; border: none; background: var(--brand-primary, #0284c7); color: #fff; font-weight: 600; cursor: pointer; text-decoration: none; white-space: nowrap; }
    .hi-btn-primary:hover { background: var(--brand-primary-hover, #0369a1); }
    .hi-btn-secondary { display: inline-flex; align-items: center; justify-content: center; padding: 9px 14px; border-radius: 8px; border: 1px solid var(--brand-primary, #0284c7); background: #fff; color: var(--brand-primary-ink, #0c4a6e); font-weight: 600; cursor: pointer; white-space: nowrap; }
    .hi-btn-success { display: inline-flex; align-items: center; justify-content: center; padding: 9px 14px; border-radius: 8px; border: none; background: #059669; color: #fff; font-weight: 600; cursor: pointer; white-space: nowrap; }
    .hi-btn-ghost { display: inline-flex; align-items: center; justify-content: center; padding: 8px 12px; border-radius: 8px; border: 1px solid #cbd5e1; background: #f8fafc; color: #334155; font-weight: 600; cursor: pointer; white-space: nowrap; }
    .hi-btn-sm { padding: 8px 13px; min-height: 36px; font-size: 13px; }
    .hi-empty { color: #64748b; font-size: 14px; }
    .hi-modal-backdrop { position: fixed; inset: 0; background: rgba(15, 23, 42, 0.55); display: flex; align-items: center; justify-content: center; z-index: 90; padding: 16px; }
    .hi-modal { background: #fff; border-radius: 14px; max-width: 660px; width: 100%; padding: 20px 22px; max-height: 90vh; overflow-y: auto; }
    .hi-modal-head { display: flex; justify-content: space-between; align-items: center; gap: 12px; flex-wrap: nowrap; margin-bottom: 10px; }
    .hi-modal-title { margin: 0; font-size: 17px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; flex: 1; min-width: 0; color: var(--brand-navy, #0f172a); }
    .hi-modal-sub { margin: 0 0 14px; font-size: 13px; color: #475569; }
    .hi-field { display: flex; flex-direction: column; gap: 4px; margin-bottom: 10px; }
    .hi-field span { font-size: 12px; font-weight: 600; color: #475569; }
    .hi-field input, .hi-textarea { width: 100%; padding: 9px 11px; border: 1px solid #cbd5e1; border-radius: 8px; font: inherit; font-size: 13.5px; box-sizing: border-box; }
    .hi-modal-actions { display: flex; align-items: center; gap: 10px; flex-wrap: nowrap; margin-top: 14px; }
  `],
})
export class HiringImporterComponent implements OnInit {
  searchQuery = '';
  selectedDomain = '';
  selectedSkill = '';
  selectedCountry = '';
  selectedCity = '';
  selectedWorkMode = '';
  page = signal<number>(1);
  pageSize = signal<number>(25);
  totalPages = signal<number>(1);
  totalPosts = signal<number>(0);
  domainOptions = signal<Array<{ label: string; count: number }>>([]);
  skillOptions = signal<Array<{ label: string; count: number }>>([]);
  countryOptions = signal<Array<{ label: string; count: number }>>([]);
  cityOptions = signal<Array<{ label: string; count: number }>>([]);
  posts = signal<DirectHrPost[]>([]);
  expandedJdId = signal<string | null>(null);
  successMsg = signal('');

  copilotPost = signal<DirectHrPost | null>(null);
  copilotSubject = '';
  copilotBody = '';
  copilotMailto = signal('');

  ngOnInit(): void {
    void this.loadPosts();
  }

  matchTone(score: number | null): string {
    if (score === null) return 'match-low';
    if (score >= 70) return 'match-high';
    if (score >= 40) return 'match-mid';
    return 'match-low';
  }

  toggleJd(postId: string): void {
    this.expandedJdId.set(this.expandedJdId() === postId ? null : postId);
  }

  rangeStart(): number {
    if (this.totalPosts() === 0) return 0;
    return (this.page() - 1) * this.pageSize() + 1;
  }

  rangeEnd(): number {
    return Math.min(this.page() * this.pageSize(), this.totalPosts());
  }

  onPageSizeChange(nextSize: number): void {
    this.pageSize.set(Number(nextSize) || 25);
    this.page.set(1);
    void this.loadPosts();
  }

  hasActiveFilters(): boolean {
    return Boolean(
      this.searchQuery ||
        this.selectedDomain ||
        this.selectedSkill ||
        this.selectedCountry ||
        this.selectedCity ||
        this.selectedWorkMode
    );
  }

  resetFilters(): void {
    this.searchQuery = '';
    this.selectedDomain = '';
    this.selectedSkill = '';
    this.selectedCountry = '';
    this.selectedCity = '';
    this.selectedWorkMode = '';
    this.page.set(1);
    void this.loadPosts();
  }

  async loadPosts(): Promise<void> {
    try {
      const qs = new URLSearchParams({
        page: String(this.page()),
        limit: String(this.pageSize()),
      });
      if (this.searchQuery.trim()) qs.set('q', this.searchQuery.trim());
      if (this.selectedDomain) qs.set('domain', this.selectedDomain);
      if (this.selectedSkill) qs.set('skill', this.selectedSkill);
      if (this.selectedCountry) qs.set('country', this.selectedCountry);
      if (this.selectedCity) qs.set('city', this.selectedCity);
      if (this.selectedWorkMode) qs.set('workMode', this.selectedWorkMode);
      const resp = await fetch(`/api/v1/hiring-importer/posts?${qs.toString()}`, {
        credentials: 'include',
      });
      if (resp.ok) {
        const data = await resp.json();
        this.posts.set(data.posts || []);
        this.totalPosts.set(Number(data.pagination?.total ?? (data.posts || []).length));
        this.totalPages.set(Number(data.pagination?.totalPages ?? 1));
        if (data.filters) {
          this.domainOptions.set(data.filters.domains || []);
          this.skillOptions.set(data.filters.skills || []);
          this.countryOptions.set(data.filters.countries || []);
          this.cityOptions.set(data.filters.cities || []);
        }
      }
    } catch {
      // Ignore
    }
  }

  async openEmailCopilot(post: DirectHrPost): Promise<void> {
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
    this.successMsg.set('Draft updated.');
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

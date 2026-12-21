/**
 * ============================================================================
 * Micro-Frontend 7: `mfe-personal` (`personal.component.ts`) — Personal Console
 * ============================================================================
 * SYNTAX: Standalone Angular 19 component lazily loaded at `/personal`.
 * BUSINESS LOGIC: Clean self-service dashboard for Individual / Layman users:
 * - Own profile overview + editable location & target regions.
 * - Keyword chips + 1-click Groq AI Keyword Generator (`/api/personal/ai-keywords`).
 * - Naukri & Indeed portal status + Run / Resume / Stop controls + quota banner.
 * - Quick link to Global Search & My Application Logs.
 * ============================================================================
 */

import { Component, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { Candidate, InstituteStore } from '@mfe/shared-api';

@Component({
  selector: 'mfe-personal',
  standalone: true,
  imports: [CommonModule, FormsModule],
  template: `
    @if (store.personalCandidate(); as me) {
      <div class="personal-stack">
        <section class="saas-card">
          <div class="head-row">
            <div>
              <h2>Welcome, {{ me.locked_full_name }}</h2>
              <p class="muted">{{ me.email }} &middot; {{ me.current_location || 'India' }}
                @if (me.total_experience_years != null) {
                  &middot; {{ me.total_experience_years }} yrs experience
                }
              </p>
            </div>
            <div class="btn-row">
              <button type="button" class="btn btn-sm btn-accent" (click)="go('/global')">
                Global Matches ({{ me.globalSummary?.total || 0 }})
              </button>
              <button type="button" class="btn btn-sm" (click)="go('/logs')">
                My Logs ({{ store.logCount() }})
              </button>
            </div>
          </div>

          <div class="metrics-grid">
            <div class="metric-box">
              <div class="metric-label">NAUKRI APPLIED</div>
              <div class="metric-val green">{{ me.portalRuns.naukri.applied || 0 }}</div>
            </div>
            <div class="metric-box">
              <div class="metric-label">INDEED APPLIED</div>
              <div class="metric-val green">{{ me.portalRuns.indeed.applied || 0 }}</div>
            </div>
            <div class="metric-box">
              <div class="metric-label">GLOBAL MATCHES</div>
              <div class="metric-val">{{ me.globalSummary?.total || 0 }}</div>
            </div>
            <div class="metric-box">
              <div class="metric-label">TOP AI FIT</div>
              <div class="metric-val">{{ me.globalSummary?.topScore || 0 }}%</div>
            </div>
          </div>
        </section>

        <section class="saas-card">
          <div class="section-head">
            <div>
              <h3>Portal Automation</h3>
              <p class="muted">Run or pause automated job applications on your connected portals.</p>
            </div>
          </div>

          <div class="portal-grid">
            <div class="portal-box">
              <div class="portal-top">
                <div class="title-row">
                  <strong>Naukri</strong>
                  <span class="badge" [class.badge-green]="me.naukri_status === 'ACTIVE'" [class.badge-amber]="me.naukri_status !== 'ACTIVE'">
                    {{ me.naukri_status === 'ACTIVE' ? 'CONNECTED' : (me.naukri_status || 'NOT_CONNECTED') }}
                  </span>
                  @if (isQuotaPaused(me)) {
                    <span class="badge badge-amber">QUOTA PAUSED</span>
                  } @else if (isRunning(me, 'naukri')) {
                    <span class="badge badge-blue">RUNNING</span>
                  }
                </div>
                <div class="btn-row">
                  @if (me.naukri_status === 'ACTIVE') {
                    <button
                      type="button"
                      class="btn btn-sm btn-accent"
                      [disabled]="isRunning(me, 'naukri') || isQuotaPaused(me)"
                      (click)="store.startPortalRun(me.id, 'naukri')"
                    >
                      {{ isQuotaPaused(me) ? 'Quota Reached' : isRunning(me, 'naukri') ? 'Running…' : 'Run Naukri' }}
                    </button>
                    @if (isRunning(me, 'naukri')) {
                      <button type="button" class="btn btn-sm btn-danger" (click)="store.stopPortalRun(me.id, 'naukri')">Stop</button>
                    }
                  }
                </div>
              </div>
              @if (me.naukriFlag?.message) {
                <div class="notice">{{ me.naukriFlag?.message }}</div>
              }
            </div>

            <div class="portal-box">
              <div class="portal-top">
                <div class="title-row">
                  <strong>Indeed</strong>
                  <span class="badge" [class.badge-green]="me.indeed_status === 'ACTIVE'" [class.badge-amber]="me.indeed_status !== 'ACTIVE'">
                    {{ me.indeed_status === 'ACTIVE' ? 'CONNECTED' : (me.indeed_status || 'NOT_CONNECTED') }}
                  </span>
                  @if (isRunning(me, 'indeed')) {
                    <span class="badge badge-blue">RUNNING</span>
                  }
                </div>
                <div class="btn-row">
                  @if (me.indeed_status === 'ACTIVE') {
                    <button
                      type="button"
                      class="btn btn-sm btn-accent"
                      [disabled]="isRunning(me, 'indeed')"
                      (click)="store.startPortalRun(me.id, 'indeed')"
                    >
                      {{ isRunning(me, 'indeed') ? 'Running…' : 'Run Indeed' }}
                    </button>
                    @if (isRunning(me, 'indeed')) {
                      <button type="button" class="btn btn-sm btn-danger" (click)="store.stopPortalRun(me.id, 'indeed')">Stop</button>
                    }
                  }
                </div>
              </div>
            </div>
          </div>
        </section>

        <section class="saas-card">
          <div class="section-head">
            <div>
              <h3>My Job Keywords &amp; AI Generator</h3>
              <p class="muted">Describe your target role to generate crisp keywords with Groq AI, or add/remove them manually.</p>
            </div>
          </div>

          <div class="ai-row">
            <input
              type="text"
              placeholder="e.g. Senior React & TypeScript Frontend Engineer"
              [ngModel]="rolePrompt()"
              (ngModelChange)="rolePrompt.set($event)"
              (keydown.enter)="generateAi(me)"
            />
            <button type="button" class="btn btn-sm btn-accent" [disabled]="generating()" (click)="generateAi(me)">
              {{ generating() ? 'Generating…' : 'Generate AI Keywords' }}
            </button>
          </div>

          <div class="kw-add-row">
            <input
              type="text"
              placeholder="Add custom keyword..."
              [ngModel]="newKw()"
              (ngModelChange)="newKw.set($event)"
              (keydown.enter)="addKeyword(me)"
            />
            <button type="button" class="btn btn-sm" (click)="addKeyword(me)">+ Add</button>
          </div>

          <div class="chip-wrap">
            @for (kw of me.approved_keywords || []; track kw) {
              <span class="badge badge-slate kw-chip">
                {{ kw }}
                <button type="button" class="chip-x" (click)="removeKeyword(me, kw)">&times;</button>
              </span>
            } @empty {
              <div class="muted">No keywords yet — generate them with AI above!</div>
            }
          </div>

          <div class="regions-row">
            <span class="muted label">Target Regions:</span>
            @for (reg of regionPresets; track reg) {
              <button
                type="button"
                class="reg-pill"
                [class.active]="hasRegion(me, reg)"
                (click)="toggleRegion(me, reg)"
              >
                {{ hasRegion(me, reg) ? '✓ ' : '+ ' }}{{ reg }}
              </button>
            }
          </div>
        </section>
      </div>
    } @else {
      <section class="saas-card">
        <div class="muted empty">Loading your personal profile...</div>
      </section>
    }
  `,
  styles: [`
    .personal-stack { display: flex; flex-direction: column; gap: 16px; }
    .head-row { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 12px; margin-bottom: 14px; }
    .head-row h2, .section-head h3 { margin: 0; font-size: 16px; color: #0f172a; }
    .section-head { margin-bottom: 12px; }
    .btn-row { display: flex; gap: 8px; flex-wrap: wrap; }
    .btn-danger { border-color: #fca5a5; color: #dc2626; background: #fef2f2; }
    .metrics-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(140px, 1fr)); gap: 10px; }
    .metric-box { background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; padding: 10px 12px; }
    .metric-label { font-size: 10.5px; font-weight: 700; color: #64748b; letter-spacing: 0.04em; }
    .metric-val { font-size: 18px; font-weight: 700; color: #0f172a; margin-top: 2px; }
    .metric-val.green { color: #059669; }
    .portal-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(280px, 1fr)); gap: 12px; }
    .portal-box { border: 1px solid #e2e8f0; border-radius: 10px; padding: 14px; background: #fff; display: flex; flex-direction: column; gap: 10px; }
    .portal-top { display: flex; justify-content: space-between; align-items: center; gap: 8px; flex-wrap: wrap; }
    .title-row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
    .notice { background: #fffbeb; border: 1px solid #fde68a; border-left: 4px solid #d97706; color: #92400e; border-radius: 8px; padding: 8px 10px; font-size: 12px; }
    .ai-row { display: flex; gap: 8px; margin-bottom: 10px; }
    .ai-row input { flex: 1; }
    .kw-add-row { display: flex; gap: 8px; margin-bottom: 12px; }
    .kw-add-row input { width: 240px; }
    .chip-wrap { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 14px; }
    .kw-chip { display: inline-flex; align-items: center; gap: 5px; }
    .chip-x { border: none; background: transparent; color: inherit; cursor: pointer; font-weight: 700; padding: 0; font-size: 13px; line-height: 1; }
    .regions-row { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; padding-top: 12px; border-top: 1px solid #f1f5f9; }
    .label { font-weight: 600; margin-right: 4px; }
    .reg-pill { border: 1px solid #e2e8f0; background: #f8fafc; color: #64748b; border-radius: 999px; padding: 3px 10px; font-size: 11.5px; font-weight: 600; cursor: pointer; }
    .reg-pill.active { border-color: #86efac; background: #f0fdf4; color: #166534; }
    .empty { padding: 24px; text-align: center; }
  `],
})
export class PersonalMfeComponent {
  readonly store = inject(InstituteStore);
  private readonly router = inject(Router);

  readonly rolePrompt = signal('');
  readonly newKw = signal('');
  readonly generating = signal(false);
  readonly regionPresets = ['Worldwide Remote', 'USA', 'UK', 'Europe', 'UAE', 'Singapore', 'Canada', 'Australia', 'India'];

  isQuotaPaused(c: Candidate): boolean {
    return c.portalRuns?.naukri?.state === 'QUOTA_PAUSED' || c.naukriFlag?.code === 'DAILY_LIMIT';
  }

  isRunning(c: Candidate, mod: 'naukri' | 'indeed'): boolean {
    return ['RUNNING', 'QUEUED', 'IN_PROGRESS'].includes(c.portalRuns?.[mod]?.state || '');
  }

  async generateAi(c: Candidate): Promise<void> {
    const prompt = this.rolePrompt().trim();
    if (!prompt) return this.store.showToast('Enter a target role first.');
    this.generating.set(true);
    try {
      await this.store.generateAiKeywords(c.id, prompt, true);
      this.rolePrompt.set('');
    } catch (err) {
      this.store.showToast(err instanceof Error ? err.message : 'AI generation failed');
    } finally {
      this.generating.set(false);
    }
  }

  async addKeyword(c: Candidate): Promise<void> {
    const val = this.newKw().trim();
    if (!val) return;
    const next = [...(c.approved_keywords || []), val];
    this.newKw.set('');
    await this.store.updateCandidate(c.id, { approvedKeywords: next });
    this.store.showToast(`Added "${val}"`);
  }

  async removeKeyword(c: Candidate, kw: string): Promise<void> {
    const next = (c.approved_keywords || []).filter((k) => k.toLowerCase() !== kw.toLowerCase());
    await this.store.updateCandidate(c.id, { approvedKeywords: next });
    this.store.showToast(`Removed "${kw}"`);
  }

  hasRegion(c: Candidate, reg: string): boolean {
    const list = c.target_regions?.length ? c.target_regions : ['Worldwide Remote'];
    return list.some((r) => r.toLowerCase() === reg.toLowerCase());
  }

  async toggleRegion(c: Candidate, reg: string): Promise<void> {
    const cur = c.target_regions?.length ? [...c.target_regions] : ['Worldwide Remote'];
    const idx = cur.findIndex((r) => r.toLowerCase() === reg.toLowerCase());
    if (idx >= 0) {
      if (cur.length <= 1) return this.store.showToast('Keep at least 1 target region');
      cur.splice(idx, 1);
    } else {
      cur.push(reg);
    }
    await this.store.updateCandidate(c.id, { targetRegions: cur });
  }

  go(path: string): void {
    this.router.navigateByUrl(path);
  }
}

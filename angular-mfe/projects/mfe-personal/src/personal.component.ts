/**
 * ============================================================================
 * Micro-Frontend 7: `mfe-personal` (`personal.component.ts`) — Candidate Portal
 * ============================================================================
 * SYNTAX: Standalone Angular 19 component lazily loaded at `/candidate` and
 * `/candidate/usage` (driven by `ActivatedRoute.data['section']`).
 * BUSINESS LOGIC:
 * - `dashboard`: Profile overview, Groq AI keyword generator, Naukri automation
 *   controls, and target region selectors.
 * - `usage`: Dedicated Seats & AI Token Consumption rings + self-service
 *   token recharge requests to Super Admin.
 * ============================================================================
 */

import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { Candidate, InstituteStore } from '@mfe/shared-api';

@Component({
  selector: 'mfe-personal',
  standalone: true,
  imports: [CommonModule, FormsModule],
  template: `
    @if (store.personalCandidate(); as me) {
      @if (section() === 'usage') {
        <div class="personal-stack">
          <div class="usage-head">
            <div>
              <h2 class="u-title">Seats &amp; AI Token Usage</h2>
              <p class="muted">Track your active seat allocation, AI token consumption, and request top-ups directly from Super Admin.</p>
            </div>
            <button type="button" class="btn btn-sm" (click)="go('/candidate')">&larr; Back to Dashboard</button>
          </div>

          <section class="usage-grid">
            <div class="saas-card u-card">
              <div class="u-top">
                <div>
                  <div class="metric-label">SEAT ALLOCATION</div>
                  <div class="u-sub">Active workspace seat assigned to your account</div>
                </div>
                <span class="badge badge-green">ACTIVE</span>
              </div>
              <div class="ring-row">
                <svg viewBox="0 0 42 42" class="donut">
                  <circle class="donut-bg" cx="21" cy="21" r="15.915" />
                  <circle class="donut-seg" cx="21" cy="21" r="15.915" stroke="#0071e3" stroke-dasharray="100 0" stroke-dashoffset="25" />
                  <text x="21" y="23.5" class="donut-txt">1/1</text>
                </svg>
                <div class="ring-stats">
                  <div class="rs-val">1 / 1 Seat Active</div>
                  <div class="muted">{{ me.institute_id ? 'Institute-Sponsored Seat' : 'Direct Candidate (Job Seeker Pro)' }}</div>
                  <div class="muted">{{ me.email }}</div>
                </div>
              </div>
            </div>

            <div class="saas-card u-card">
              <div class="u-top">
                <div>
                  <div class="metric-label">AI TOKEN CONSUMPTION</div>
                  <div class="u-sub">CV tailoring, AI keyword generation &amp; interview prep</div>
                </div>
                <span class="badge" [class.badge-green]="tokenPct() < 80" [class.badge-amber]="tokenPct() >= 80 && tokenPct() < 95" [class.badge-rose]="tokenPct() >= 95">
                  {{ tokenPct() }}% Used
                </span>
              </div>
              <div class="ring-row">
                <svg viewBox="0 0 42 42" class="donut">
                  <circle class="donut-bg" cx="21" cy="21" r="15.915" />
                  <circle class="donut-seg" cx="21" cy="21" r="15.915" [attr.stroke]="tokenPct() >= 90 ? '#dc2626' : '#059669'" [attr.stroke-dasharray]="tokenPct() + ' ' + (100 - tokenPct())" stroke-dashoffset="25" />
                  <text x="21" y="23.5" class="donut-txt">{{ tokenPct() }}%</text>
                </svg>
                <div class="ring-stats">
                  <div class="rs-val">{{ tokensUsed().toLocaleString() }} / {{ tokenLimit().toLocaleString() }}</div>
                  <div class="muted">{{ tokensRemaining().toLocaleString() }} tokens remaining</div>
                  <div class="bar-track" style="margin-top:6px">
                    <div class="bar-fill" [style.width.%]="tokenPct()" [style.background]="tokenPct() >= 90 ? '#dc2626' : '#059669'"></div>
                  </div>
                </div>
              </div>
            </div>
          </section>

          <section class="saas-card">
            <div class="section-head">
              <h3>Usage Breakdown</h3>
              <p class="muted">Real-time activity across your allocated seat and AI quota.</p>
            </div>
            <div class="metrics-grid">
              <div class="metric-box">
                <div class="metric-label">SEATS CONSUMED</div>
                <div class="metric-val">1 / 1</div>
              </div>
              <div class="metric-box">
                <div class="metric-label">TOKENS CONSUMED</div>
                <div class="metric-val">{{ tokensUsed().toLocaleString() }}</div>
              </div>
              <div class="metric-box">
                <div class="metric-label">TOKENS REMAINING</div>
                <div class="metric-val green">{{ tokensRemaining().toLocaleString() }}</div>
              </div>
              <div class="metric-box">
                <div class="metric-label">PORTAL APPLIES</div>
                <div class="metric-val">{{ me.portalRuns.naukri.applied || 0 }}</div>
              </div>
              <div class="metric-box">
                <div class="metric-label">AI MATCHES SCORED</div>
                <div class="metric-val">{{ me.globalSummary?.total || 0 }}</div>
              </div>
            </div>
          </section>

          <section class="saas-card">
            <div class="section-head" style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:10px">
              <div>
                <h3>Plan Entitlement &amp; Daily Swipe Quota</h3>
                <p class="muted">
                  Active Plan: <strong>{{ entitlement()?.displayName || 'Free' }}</strong> &middot;
                  Right-Swipes Today:
                  <strong>
                    {{ (swipeUsage()?.rightSwipes || 0) + (swipeUsage()?.superApplies || 0) }} /
                    {{ swipeUsage()?.dailyLimit != null ? swipeUsage()!.dailyLimit : 'Unlimited' }}
                  </strong>
                </p>
              </div>
              <div style="display:flex;gap:8px;align-items:center">
                @if (!me.institute_id && entitlement()?.planCode === 'free') {
                  <button type="button" class="btn btn-sm btn-accent" (click)="upgradeToPro()" [disabled]="upgrading()">
                    {{ upgrading() ? 'Upgrading…' : 'Upgrade to Individual Pro' }}
                  </button>
                } @else if (!me.institute_id && entitlement()?.planCode === 'individual_pro') {
                  <button type="button" class="btn btn-sm" (click)="downgradeToFree()" [disabled]="upgrading()">
                    Downgrade to Free
                  </button>
                }
              </div>
            </div>
          </section>

          <section class="saas-card">
            <div class="section-head">
              <h3>Request AI Token Recharge</h3>
              <p class="muted">Running low on AI tokens? Send a recharge request directly to Platform Super Admin.</p>
            </div>
            <div class="plan-chips">
              @for (amt of [250000, 500000, 1000000]; track amt) {
                <button
                  type="button"
                  class="reg-pill"
                  [class.active]="rechargeAmt() === amt"
                  (click)="rechargeAmt.set(amt)"
                >
                  +{{ (amt / 1000).toLocaleString() }}K tokens
                </button>
              }
            </div>
            <div class="ai-row" style="margin-top:10px;margin-bottom:0">
              <input
                type="number"
                min="50000"
                step="50000"
                style="max-width:170px"
                [ngModel]="rechargeAmt()"
                (ngModelChange)="rechargeAmt.set(+$event)"
              />
              <input
                type="text"
                placeholder="Optional note (e.g. Tailoring CVs for upcoming interviews)"
                [ngModel]="rechargeNote()"
                (ngModelChange)="rechargeNote.set($event)"
              />
              <button type="button" class="btn btn-sm btn-accent" [disabled]="requesting()" (click)="submitRecharge()">
                {{ requesting() ? 'Sending...' : 'Request Recharge' }}
              </button>
            </div>
          </section>
        </div>
      } @else {
      <div class="personal-stack">
        <section class="saas-card">
          <div class="head-row">
            <div>
              <div class="title-row">
                <h2>Welcome, {{ me.locked_full_name }}</h2>
                @if (me.institute_id) {
                  <span class="badge badge-blue">Institute Funnel Seat</span>
                } @else {
                  <span class="badge badge-green">Direct B2C (Job Seeker Pro)</span>
                }
              </div>
              <p class="muted">{{ me.email }} &middot; {{ me.current_location || 'India' }}
                @if (me.total_experience_years != null) {
                  &middot; {{ me.total_experience_years }} yrs experience
                }
              </p>
            </div>
            <div class="btn-row">
              <button type="button" class="btn btn-sm btn-accent" (click)="go('/markets')">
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
              <div class="metric-label">GLOBAL MATCHES</div>
              <div class="metric-val">{{ me.globalSummary?.total || 0 }}</div>
            </div>
            <div class="metric-box">
              <div class="metric-label">TOP AI FIT</div>
              <div class="metric-val">{{ me.globalSummary?.topScore || 0 }}%</div>
            </div>
            <div class="metric-box clickable" (click)="go('/candidate/usage')">
              <div class="metric-label">SEAT &amp; AI TOKENS</div>
              <div class="metric-val">{{ tokenPct() }}% used</div>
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
                  } @else {
                    <button type="button" class="btn btn-sm btn-accent" (click)="go('/naukri/onboarding')">Connect / Sign Up</button>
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
                  <span class="badge badge-blue">CO-PILOT APPLY</span>
                </div>
                <div class="btn-row">
                  <button type="button" class="btn btn-sm btn-accent" (click)="go('/indeed')">Apply Queue</button>
                  <button type="button" class="btn btn-sm" (click)="go('/indeed/onboarding')">Onboarding</button>
                </div>
              </div>
              <div class="muted" style="font-size:12px">Connect existing Indeed account or onboard freshly for assisted Easy Apply.</div>
            </div>

            <div class="portal-box">
              <div class="portal-top">
                <div class="title-row">
                  <strong>Shine</strong>
                  <span class="badge badge-blue">FASTTRACK APPLY</span>
                </div>
                <div class="btn-row">
                  <button type="button" class="btn btn-sm btn-accent" (click)="go('/shine')">Apply Queue</button>
                  <button type="button" class="btn btn-sm" (click)="go('/shine/onboarding')">Onboarding</button>
                </div>
              </div>
              <div class="muted" style="font-size:12px">Connect existing Shine account or sign up freshly to queue applications.</div>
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
      }
    } @else {
      <section class="saas-card">
        <div class="muted empty">Loading your personal profile...</div>
      </section>
    }
  `,
  styles: [`
    .personal-stack { display: flex; flex-direction: column; gap: 16px; }
    .usage-head { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: flex-end; gap: 12px; }
    .u-title { margin: 0 0 3px; font-size: 20px; font-weight: 800; letter-spacing: -0.02em; color: #0b0f19; }
    .usage-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(320px, 1fr)); gap: 14px; }
    .u-card { display: flex; flex-direction: column; gap: 14px; }
    .u-top { display: flex; justify-content: space-between; align-items: flex-start; gap: 10px; }
    .u-sub { font-size: 12px; color: #64748b; margin-top: 2px; }
    .ring-row { display: flex; align-items: center; gap: 16px; }
    .ring-stats { flex: 1; display: flex; flex-direction: column; gap: 3px; }
    .rs-val { font-size: 16px; font-weight: 800; color: #0b0f19; }
    .donut { width: 76px; height: 76px; flex-shrink: 0; }
    .donut-bg { fill: none; stroke: rgba(15, 23, 42, 0.08); stroke-width: 4; }
    .donut-seg { fill: none; stroke-width: 4; stroke-linecap: round; transition: stroke-dasharray 300ms ease; }
    .donut-txt { font-size: 8.5px; font-weight: 800; fill: #0b0f19; text-anchor: middle; }
    .bar-track { height: 7px; border-radius: 999px; background: rgba(15, 23, 42, 0.08); overflow: hidden; }
    .bar-fill { height: 100%; border-radius: 999px; transition: width 300ms ease; }
    .plan-chips { display: flex; flex-wrap: wrap; gap: 8px; }
    .clickable { cursor: pointer; transition: border-color 150ms ease; }
    .clickable:hover { border-color: #0071e3; }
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
export class PersonalMfeComponent implements OnInit {
  readonly store = inject(InstituteStore);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);

  readonly section = signal<'dashboard' | 'usage'>('dashboard');
  readonly rolePrompt = signal('');
  readonly newKw = signal('');
  readonly generating = signal(false);
  readonly rechargeAmt = signal(500000);
  readonly rechargeNote = signal('');
  readonly requesting = signal(false);
  readonly upgrading = signal(false);
  readonly entitlement = signal<{ planCode: string; displayName: string; autoApplyEnabled: boolean } | null>(null);
  readonly swipeUsage = signal<{ rightSwipes: number; superApplies: number; dailyLimit: number | null; remaining: number | null } | null>(null);
  readonly regionPresets = ['Worldwide Remote', 'USA', 'UK', 'Europe', 'UAE', 'Singapore', 'Canada', 'Australia', 'India'];

  ngOnInit(): void {
    const sec = this.route.snapshot.data['section'] as 'dashboard' | 'usage' | undefined;
    if (sec) this.section.set(sec);
    void this.loadEntitlement();
    this.route.data.subscribe((d) => {
      if (d['section']) this.section.set(d['section']);
    });
  }

  async loadEntitlement(): Promise<void> {
    try {
      const res = await this.store.api<{ entitlement: any; swipeUsage: any }>('/api/entitlements/me');
      if (res?.entitlement) this.entitlement.set(res.entitlement);
      if (res?.swipeUsage) this.swipeUsage.set(res.swipeUsage);
    } catch { /* non-fatal */ }
  }

  async upgradeToPro(): Promise<void> {
    this.upgrading.set(true);
    try {
      await this.store.api('/api/billing/checkout', {
        method: 'POST',
        body: JSON.stringify({ planCode: 'individual_pro', currency: 'INR' }),
      });
      this.store.showToast('Upgraded to Individual Pro! Unlimited swipes & auto-apply unlocked.');
      await this.loadEntitlement();
    } catch (err) {
      this.store.showToast(err instanceof Error ? err.message : 'Upgrade failed');
    } finally {
      this.upgrading.set(false);
    }
  }

  async downgradeToFree(): Promise<void> {
    this.upgrading.set(true);
    try {
      await this.store.api('/api/billing/cancel', {
        method: 'POST',
        body: JSON.stringify({ immediate: true }),
      });
      this.store.showToast('Reverted to Free plan (all resumes & applications preserved).');
      await this.loadEntitlement();
    } catch (err) {
      this.store.showToast(err instanceof Error ? err.message : 'Downgrade failed');
    } finally {
      this.upgrading.set(false);
    }
  }

  readonly tokensUsed = computed(() => this.store.personalTokenUsage()?.used || 0);
  readonly tokenLimit = computed(() => this.store.personalTokenUsage()?.limit || 250000);
  readonly tokensRemaining = computed(() => Math.max(0, this.tokenLimit() - this.tokensUsed()));
  readonly tokenPct = computed(() => {
    const lim = this.tokenLimit();
    return lim > 0 ? Math.min(100, Math.round((this.tokensUsed() / lim) * 100)) : 0;
  });

  async submitRecharge(): Promise<void> {
    if (this.rechargeAmt() <= 0) return;
    this.requesting.set(true);
    try {
      await this.store.requestTokenRecharge(this.rechargeAmt(), this.rechargeNote().trim());
      this.rechargeNote.set('');
    } catch (err) {
      this.store.showToast(err instanceof Error ? err.message : 'Recharge request failed');
    } finally {
      this.requesting.set(false);
    }
  }

  isQuotaPaused(c: Candidate): boolean {
    return c.portalRuns?.naukri?.state === 'QUOTA_PAUSED' || c.naukriFlag?.code === 'DAILY_LIMIT';
  }

  isRunning(c: Candidate, mod: 'naukri'): boolean {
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

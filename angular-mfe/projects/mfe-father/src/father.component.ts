/**
 * ============================================================================
 * Micro-Frontend 6: `mfe-father` (`father.component.ts`) — Father Admin Console
 * ============================================================================
 * SYNTAX: Standalone Angular 19 component lazily loaded at `/father`.
 * BUSINESS LOGIC:
 * - Platform-wide KPIs (Institutes, Active Institutes, Total Candidates,
 *   Individual/Personal Users, Active Runs, Token Consumption).
 * - Institute management: search, toggle ACTIVE / SUSPENDED, inline update
 *   seat limits (`max_candidates`), token limits (`token_limit`), and granted
 *   modules (`naukri`, `global`).
 * - Quick tabs to inspect Individual (Layman) users separately from Institute
 *   candidates.
 * ============================================================================
 */

import { Component, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import {
  FEATURE_CATALOG,
  FeatureKey,
  InstituteRecord,
  InstituteStore,
  PLAN_PRESETS,
  PlanTier,
  detectPlanTier,
  sanitizeFeatureList,
} from '@mfe/shared-api';

@Component({
  selector: 'mfe-father',
  standalone: true,
  imports: [CommonModule, FormsModule],
  template: `
    <div class="father-stack">
      <section class="kpi-grid">
        <div class="saas-card kpi-card">
          <div class="kpi-label">INSTITUTES</div>
          <div class="kpi-val">{{ store.fatherSummary()?.totalInstitutes || 0 }}</div>
          <div class="muted">{{ store.fatherSummary()?.activeInstitutes || 0 }} active</div>
        </div>
        <div class="saas-card kpi-card">
          <div class="kpi-label">TOTAL CANDIDATES</div>
          <div class="kpi-val">{{ store.fatherSummary()?.totalCandidates || 0 }}</div>
          <div class="muted">{{ store.fatherSummary()?.individualCandidates || 0 }} direct candidates</div>
        </div>
        <div class="saas-card kpi-card">
          <div class="kpi-label">LIVE RUNS</div>
          <div class="kpi-val blue">{{ store.fatherSummary()?.activeRuns || 0 }}</div>
          <div class="muted">{{ store.fatherSummary()?.totalApplications || 0 }} recent applications</div>
        </div>
        <div class="saas-card kpi-card">
          <div class="kpi-label">TOKEN USAGE</div>
          <div class="kpi-val">{{ (store.fatherSummary()?.totalTokensUsed || 0).toLocaleString() }}</div>
          <div class="muted">of {{ (store.fatherSummary()?.totalTokenLimit || 0).toLocaleString() }} limit</div>
        </div>
      </section>

      @if (totalPendingRequests() > 0) {
        <div class="req-alert">
          <span>
            <strong>{{ totalPendingRequests() }} Pending Request(s)</strong> —
            {{ store.rechargeRequests().length }} AI Token Recharge &middot; {{ store.seatTopupRequests().length }} Seat Top-Up
          </span>
          <button type="button" class="btn btn-sm btn-accent" (click)="tab.set('requests')">
            Review Requests
          </button>
        </div>
      }

      <section class="saas-card">
        <div class="card-head">
          <div class="tab-bar">
            <button type="button" class="btn btn-sm" [class.btn-accent]="tab() === 'institutes'" (click)="tab.set('institutes')">
              Organizations ({{ store.institutes().length }})
            </button>
            <button type="button" class="btn btn-sm" [class.btn-accent]="tab() === 'matrix'" (click)="tab.set('matrix')">
              Feature Matrix
            </button>
            <button type="button" class="btn btn-sm" [class.btn-accent]="tab() === 'requests'" (click)="tab.set('requests')">
              Recharge &amp; Seat Requests ({{ totalPendingRequests() }})
            </button>
            <button type="button" class="btn btn-sm" [class.btn-accent]="tab() === 'individuals'" (click)="tab.set('individuals')">
              Direct Candidates ({{ individualUsers().length }})
            </button>
          </div>
          <input
            type="search"
            class="search-input"
            placeholder="Search institute or user..."
            [ngModel]="query()"
            (ngModelChange)="query.set($event)"
          />
        </div>

        @if (tab() === 'institutes') {
          <div class="list-stack">
            @for (inst of filteredInstitutes(); track inst.id) {
              <div class="inst-card">
                <div class="inst-top">
                  <div>
                    <div class="title-row">
                      <strong>{{ inst.name }}</strong>
                      <span
                        class="badge"
                        [class.badge-green]="inst.status === 'ACTIVE'"
                        [class.badge-rose]="inst.status !== 'ACTIVE'"
                      >
                        {{ inst.status }}
                      </span>
                      <span class="badge badge-blue">{{ planTierOf(inst) }}</span>
                      <span class="badge badge-slate">
                        Seats: {{ inst.candidates_created_count || 0 }} / {{ inst.max_candidates || 0 }}
                      </span>
                      <span class="badge badge-slate">
                        Tokens: {{ (inst.tokens_used || 0).toLocaleString() }} / {{ (inst.token_limit || 0).toLocaleString() }}
                      </span>
                    </div>
                    <div class="mod-row">
                      @for (m of coreFeatures; track m.key) {
                        <button
                          type="button"
                          class="mod-pill"
                          [disabled]="savingOrgId() === inst.id"
                          [class.active]="hasModule(inst, m.key)"
                          (click)="toggleModule(inst, m.key)"
                        >
                          {{ hasModule(inst, m.key) ? '✓ ' : '+ ' }}{{ m.label }}
                        </button>
                      }
                    </div>
                  </div>

                  <div class="action-row">
                    <button
                      type="button"
                      class="btn btn-sm btn-recharge"
                      (click)="toggleQuickRecharge(inst)"
                    >
                      {{ rechargingId() === inst.id ? 'Cancel' : '+ Recharge' }}
                    </button>
                    <button
                      type="button"
                      class="btn btn-sm"
                      (click)="toggleStatus(inst)"
                    >
                      {{ inst.status === 'ACTIVE' ? 'Suspend' : 'Activate' }}
                    </button>
                    <button
                      type="button"
                      class="btn btn-sm"
                      (click)="toggleEdit(inst)"
                    >
                      {{ editingId() === inst.id ? 'Cancel' : 'Edit Quotas' }}
                    </button>
                  </div>
                </div>

                @if (rechargingId() === inst.id) {
                  <div class="edit-bar">
                    <label class="inline-field">
                      <span>Add AI Tokens</span>
                      <input type="number" min="10000" step="50000" [ngModel]="addTokensAmount()" (ngModelChange)="addTokensAmount.set(+$event)" />
                    </label>
                    <button type="button" class="btn btn-sm" (click)="addTokensAmount.set(250000)">+250K</button>
                    <button type="button" class="btn btn-sm" (click)="addTokensAmount.set(500000)">+500K</button>
                    <button type="button" class="btn btn-sm" (click)="addTokensAmount.set(1000000)">+1M</button>
                    <button type="button" class="btn btn-sm btn-accent" (click)="submitDirectRecharge(inst)">
                      Recharge Now
                    </button>
                  </div>
                }

                @if (editingId() === inst.id) {
                  <div class="edit-bar">
                    <label class="inline-field">
                      <span>Max Seats</span>
                      <input type="number" min="1" [ngModel]="editSeats()" (ngModelChange)="editSeats.set(+$event)" />
                    </label>
                    <label class="inline-field">
                      <span>Token Limit</span>
                      <input type="number" min="0" step="1000" [ngModel]="editTokens()" (ngModelChange)="editTokens.set(+$event)" />
                    </label>
                    <button type="button" class="btn btn-sm btn-accent" (click)="saveQuotas(inst)">
                      Save Quotas
                    </button>
                  </div>
                }
              </div>
            } @empty {
              <div class="muted empty">No matching institutes found.</div>
            }
          </div>
        } @else if (tab() === 'matrix') {
          <div class="matrix-stack">
            <p class="muted matrix-note">
              Control which Core and Business modules are enabled per organization. Changes apply immediately to each organization&rsquo;s sidebar and workspace.
            </p>
            @for (inst of filteredInstitutes(); track inst.id) {
              <div class="inst-card">
                <div class="matrix-head">
                  <div class="title-row">
                    <strong>{{ inst.name }}</strong>
                    <span class="badge badge-blue">{{ planTierOf(inst) }}</span>
                    @if (savingOrgId() === inst.id) {
                      <span class="muted" style="font-size:12px">Saving&hellip;</span>
                    }
                  </div>
                  <div class="preset-row">
                    <span class="muted preset-lbl">Plan Preset:</span>
                    @for (preset of planPresetNames; track preset) {
                      <button
                        type="button"
                        class="btn btn-sm"
                        [class.btn-accent]="planTierOf(inst) === preset"
                        [disabled]="savingOrgId() === inst.id"
                        (click)="applyPlanPreset(inst, preset)"
                      >
                        {{ preset }}
                      </button>
                    }
                  </div>
                </div>

                <div class="matrix-group">
                  <div class="group-lbl">CORE PLATFORM</div>
                  <div class="mod-row">
                    @for (m of coreFeatures; track m.key) {
                      <button
                        type="button"
                        class="mod-pill"
                        [disabled]="savingOrgId() === inst.id"
                        [class.active]="hasModule(inst, m.key)"
                        (click)="toggleModule(inst, m.key)"
                      >
                        {{ hasModule(inst, m.key) ? '✓ ' : '+ ' }}{{ m.label }}
                      </button>
                    }
                  </div>
                </div>

                <div class="matrix-group">
                  <div class="group-lbl">BUSINESS MODULES</div>
                  <div class="mod-row">
                    @for (m of businessFeatures; track m.key) {
                      <button
                        type="button"
                        class="mod-pill"
                        [disabled]="savingOrgId() === inst.id"
                        [class.active]="hasModule(inst, m.key)"
                        (click)="toggleModule(inst, m.key)"
                      >
                        {{ hasModule(inst, m.key) ? '✓ ' : '+ ' }}{{ m.label }}
                      </button>
                    }
                  </div>
                </div>
              </div>
            } @empty {
              <div class="muted empty">No organizations match your search.</div>
            }
          </div>
        } @else if (tab() === 'requests') {
          <div class="req-sections">
            <div>
              <h3 class="sub-h3">Pending AI Token Recharge Requests ({{ store.rechargeRequests().length }})</h3>
              <div class="list-stack">
                @for (r of store.rechargeRequests(); track r.id) {
                  <div class="inst-card">
                    <div class="inst-top">
                      <div>
                        <div class="title-row">
                          <strong>{{ r.tenantName }}</strong>
                          <span class="badge badge-blue">{{ r.tenantType }}</span>
                          <span class="badge badge-green">+{{ r.requestedTokens.toLocaleString() }} tokens</span>
                        </div>
                        <div class="muted meta-line">
                          {{ r.requesterEmail }}
                          @if (r.note) { &middot; "{{ r.note }}" }
                        </div>
                      </div>
                      <div class="action-row">
                        <button type="button" class="btn btn-sm btn-accent" (click)="store.resolveRechargeRequest(r.id, 'APPROVE')">
                          Approve &amp; Recharge
                        </button>
                        <button type="button" class="btn btn-sm" (click)="store.resolveRechargeRequest(r.id, 'REJECT')">
                          Reject
                        </button>
                      </div>
                    </div>
                  </div>
                } @empty {
                  <div class="muted empty">No pending AI token recharge requests.</div>
                }
              </div>
            </div>

            <div>
              <h3 class="sub-h3">Pending Candidate Seat Top-Up Requests ({{ store.seatTopupRequests().length }})</h3>
              <div class="list-stack">
                @for (s of store.seatTopupRequests(); track s.id) {
                  <div class="inst-card">
                    <div class="inst-top">
                      <div>
                        <div class="title-row">
                          <strong>{{ s.tenantName }}</strong>
                          <span class="badge badge-amber">+{{ s.requestedSeats }} seats</span>
                          @if (s.currentMaxCandidates != null) {
                            <span class="badge badge-slate">Current max: {{ s.currentMaxCandidates }}</span>
                          }
                        </div>
                        <div class="muted meta-line">
                          {{ s.requesterEmail }}
                          @if (s.note) { &middot; "{{ s.note }}" }
                        </div>
                      </div>
                      <div class="action-row">
                        <button type="button" class="btn btn-sm btn-accent" (click)="store.resolveSeatTopupRequest(s.id, 'APPROVE')">
                          Approve &amp; Add Seats
                        </button>
                        <button type="button" class="btn btn-sm" (click)="store.resolveSeatTopupRequest(s.id, 'REJECT')">
                          Reject
                        </button>
                      </div>
                    </div>
                  </div>
                } @empty {
                  <div class="muted empty">No pending seat top-up requests.</div>
                }
              </div>
            </div>
          </div>
        } @else {
          <div class="list-stack">
            @for (u of filteredIndividuals(); track u.id) {
              <div class="inst-card">
                <div class="inst-top">
                  <div>
                    <div class="title-row">
                      <strong>{{ u.locked_full_name }}</strong>
                      <span class="badge" [class.badge-green]="u.status === 'ACTIVE'" [class.badge-amber]="u.status !== 'ACTIVE'">
                        {{ u.status }}
                      </span>
                      <span class="badge badge-slate">Naukri: {{ u.portalRuns.naukri.applied || 0 }}</span>
                      <span class="badge badge-slate">Global: {{ u.globalSummary?.total || 0 }}</span>
                    </div>
                    <div class="muted meta-line">{{ u.email }} &middot; {{ u.current_location || 'India' }}</div>
                  </div>
                  <div class="action-row">
                    <button type="button" class="btn btn-sm" (click)="go('/auto-apply')">Auto-Apply</button>
                    <button type="button" class="btn btn-sm" (click)="go('/markets')">Markets</button>
                    <button type="button" class="btn btn-sm" (click)="go('/logs')">Logs</button>
                  </div>
                </div>
              </div>
            } @empty {
              <div class="muted empty">No direct candidates found.</div>
            }
          </div>
        }
      </section>
    </div>
  `,
  styles: [`
    .father-stack { display: flex; flex-direction: column; gap: 16px; }
    .kpi-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(190px, 1fr)); gap: 12px; }
    .kpi-card { display: flex; flex-direction: column; gap: 4px; }
    .kpi-label { font-size: 11px; font-weight: 700; color: #64748b; letter-spacing: 0.04em; }
    .kpi-val { font-size: 24px; font-weight: 700; color: #0f172a; }
    .kpi-val.blue { color: #2563eb; }
    .card-head { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 12px; padding-bottom: 14px; border-bottom: 1px solid #e2e8f0; margin-bottom: 14px; }
    .tab-bar { display: flex; gap: 8px; flex-wrap: wrap; }
    .search-input { width: 250px; }
    .list-stack { display: flex; flex-direction: column; gap: 10px; }
    .inst-card { border: 1px solid #e2e8f0; border-radius: 10px; padding: 14px 16px; background: #fff; display: flex; flex-direction: column; gap: 10px; }
    .inst-top { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: flex-start; gap: 12px; }
    .title-row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
    .meta-line { margin-top: 4px; }
    .mod-row { display: flex; gap: 6px; margin-top: 8px; flex-wrap: wrap; }
    .mod-pill { border: 1px solid #e2e8f0; background: #f8fafc; color: #64748b; border-radius: 999px; padding: 3px 10px; font-size: 11.5px; font-weight: 600; cursor: pointer; }
    .mod-pill.active { border-color: #86efac; background: #f0fdf4; color: #166534; }
    .mod-pill:disabled { opacity: 0.6; cursor: wait; }
    .matrix-stack { display: flex; flex-direction: column; gap: 12px; }
    .matrix-note { margin: 0; font-size: 12.5px; }
    .matrix-head { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 10px; padding-bottom: 10px; border-bottom: 1px solid #f1f5f9; }
    .preset-row { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
    .preset-lbl { font-size: 12px; font-weight: 600; }
    .matrix-group { display: flex; flex-direction: column; gap: 4px; }
    .group-lbl { font-size: 10.5px; font-weight: 700; color: #64748b; letter-spacing: 0.04em; }
    .action-row { display: flex; gap: 8px; flex-wrap: wrap; }
    .btn-recharge { border-color: #fed7aa; background: #fff7ed; color: #c2410c; font-weight: 600; }
    .req-alert { display: flex; justify-content: space-between; align-items: center; gap: 12px; flex-wrap: wrap; background: #fff7ed; border: 1px solid #fed7aa; color: #9a3412; border-radius: 10px; padding: 11px 16px; font-size: 13px; }
    .req-sections { display: flex; flex-direction: column; gap: 18px; }
    .sub-h3 { margin: 0 0 10px; font-size: 13.5px; color: #0f172a; }
    .edit-bar { display: flex; flex-wrap: wrap; align-items: flex-end; gap: 12px; padding-top: 10px; border-top: 1px solid #f1f5f9; }
    .inline-field { display: flex; flex-direction: column; gap: 4px; font-size: 12px; font-weight: 600; color: #334155; }
    .inline-field input { width: 130px; }
    .empty { padding: 24px; text-align: center; }
  `],
})
export class FatherMfeComponent {
  readonly store = inject(InstituteStore);
  private readonly router = inject(Router);

  readonly tab = signal<'institutes' | 'matrix' | 'requests' | 'individuals'>('institutes');
  readonly query = signal('');
  readonly editingId = signal<string | null>(null);
  readonly rechargingId = signal<string | null>(null);
  readonly savingOrgId = signal<string | null>(null);
  readonly addTokensAmount = signal(500000);
  readonly editSeats = signal(10);
  readonly editTokens = signal(10000);
  readonly coreFeatures = FEATURE_CATALOG.filter((f) => f.group === 'core');
  readonly businessFeatures = FEATURE_CATALOG.filter((f) => f.group === 'business');
  readonly planPresetNames: Array<Exclude<PlanTier, 'Custom'>> = ['Starter', 'Growth', 'Enterprise'];

  readonly totalPendingRequests = computed(
    () => this.store.rechargeRequests().length + this.store.seatTopupRequests().length
  );

  readonly individualUsers = computed(() =>
    this.store.students().filter((s) => !s.institute_id)
  );

  readonly filteredInstitutes = computed(() => {
    const q = this.query().trim().toLowerCase();
    return this.store.institutes().filter(
      (i) => !q || i.name.toLowerCase().includes(q) || i.status.toLowerCase().includes(q)
    );
  });

  readonly filteredIndividuals = computed(() => {
    const q = this.query().trim().toLowerCase();
    return this.individualUsers().filter(
      (u) =>
        !q ||
        [u.locked_full_name, u.email, u.current_location || ''].join(' ').toLowerCase().includes(q)
    );
  });

  planTierOf(inst: InstituteRecord): PlanTier {
    return detectPlanTier(inst.granted_modules);
  }

  hasModule(inst: InstituteRecord, mod: FeatureKey): boolean {
    return sanitizeFeatureList(inst.granted_modules).includes(mod);
  }

  async toggleModule(inst: InstituteRecord, mod: FeatureKey): Promise<void> {
    if (this.savingOrgId()) return;
    const cur = sanitizeFeatureList(inst.granted_modules);
    const next = cur.includes(mod) ? cur.filter((m) => m !== mod) : [...cur, mod];
    this.savingOrgId.set(inst.id);
    try {
      await this.store.updateInstitute(inst.id, { grantedModules: next });
    } finally {
      this.savingOrgId.set(null);
    }
  }

  async applyPlanPreset(inst: InstituteRecord, preset: Exclude<PlanTier, 'Custom'>): Promise<void> {
    if (this.savingOrgId()) return;
    this.savingOrgId.set(inst.id);
    try {
      await this.store.updateInstitute(inst.id, {
        grantedModules: [...PLAN_PRESETS[preset]],
      });
    } finally {
      this.savingOrgId.set(null);
    }
  }

  async toggleStatus(inst: InstituteRecord): Promise<void> {
    const next = inst.status === 'ACTIVE' ? 'SUSPENDED' : 'ACTIVE';
    await this.store.updateInstitute(inst.id, { status: next });
  }

  toggleQuickRecharge(inst: InstituteRecord): void {
    if (this.rechargingId() === inst.id) {
      this.rechargingId.set(null);
      return;
    }
    this.editingId.set(null);
    this.rechargingId.set(inst.id);
    this.addTokensAmount.set(500000);
  }

  async submitDirectRecharge(inst: InstituteRecord): Promise<void> {
    if (this.addTokensAmount() <= 0) return;
    await this.store.rechargeInstituteTokens(inst.id, this.addTokensAmount());
    this.rechargingId.set(null);
  }

  toggleEdit(inst: InstituteRecord): void {
    if (this.editingId() === inst.id) {
      this.editingId.set(null);
      return;
    }
    this.editingId.set(inst.id);
    this.editSeats.set(inst.max_candidates || 10);
    this.editTokens.set(inst.token_limit || 10000);
  }

  async saveQuotas(inst: InstituteRecord): Promise<void> {
    await this.store.updateInstitute(inst.id, {
      maxCandidates: this.editSeats(),
      tokenLimit: this.editTokens(),
    });
    this.editingId.set(null);
  }

  go(path: string): void {
    this.router.navigateByUrl(path);
  }
}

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
 *   modules (`naukri`, `indeed`, `global`).
 * - Quick tabs to inspect Individual (Layman) users separately from Institute
 *   candidates.
 * ============================================================================
 */

import { Component, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { InstituteRecord, InstituteStore } from '@mfe/shared-api';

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
          <div class="muted">{{ store.fatherSummary()?.individualCandidates || 0 }} individual / personal</div>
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

      <section class="saas-card">
        <div class="card-head">
          <div class="tab-bar">
            <button type="button" class="btn btn-sm" [class.btn-accent]="tab() === 'institutes'" (click)="tab.set('institutes')">
              Institutes ({{ store.institutes().length }})
            </button>
            <button type="button" class="btn btn-sm" [class.btn-accent]="tab() === 'individuals'" (click)="tab.set('individuals')">
              Individual / Personal Users ({{ individualUsers().length }})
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
                      <span class="badge badge-slate">
                        Seats: {{ inst.candidates_created_count || 0 }} / {{ inst.max_candidates || 0 }}
                      </span>
                      <span class="badge badge-slate">
                        Tokens: {{ (inst.tokens_used || 0).toLocaleString() }} / {{ (inst.token_limit || 0).toLocaleString() }}
                      </span>
                    </div>
                    <div class="mod-row">
                      @for (m of allModules; track m) {
                        <button
                          type="button"
                          class="mod-pill"
                          [class.active]="hasModule(inst, m)"
                          (click)="toggleModule(inst, m)"
                        >
                          {{ hasModule(inst, m) ? '✓ ' : '+ ' }}{{ m }}
                        </button>
                      }
                    </div>
                  </div>

                  <div class="action-row">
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
                    <button type="button" class="btn btn-sm" (click)="go('/naukri')">Naukri</button>
                    <button type="button" class="btn btn-sm" (click)="go('/global')">Global</button>
                    <button type="button" class="btn btn-sm" (click)="go('/logs')">Logs</button>
                  </div>
                </div>
              </div>
            } @empty {
              <div class="muted empty">No individual / personal users found.</div>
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
    .mod-pill { border: 1px solid #e2e8f0; background: #f8fafc; color: #64748b; border-radius: 999px; padding: 2px 10px; font-size: 11.5px; font-weight: 600; cursor: pointer; text-transform: capitalize; }
    .mod-pill.active { border-color: #86efac; background: #f0fdf4; color: #166534; }
    .action-row { display: flex; gap: 8px; flex-wrap: wrap; }
    .edit-bar { display: flex; flex-wrap: wrap; align-items: flex-end; gap: 12px; padding-top: 10px; border-top: 1px solid #f1f5f9; }
    .inline-field { display: flex; flex-direction: column; gap: 4px; font-size: 12px; font-weight: 600; color: #334155; }
    .inline-field input { width: 130px; }
    .empty { padding: 24px; text-align: center; }
  `],
})
export class FatherMfeComponent {
  readonly store = inject(InstituteStore);
  private readonly router = inject(Router);

  readonly tab = signal<'institutes' | 'individuals'>('institutes');
  readonly query = signal('');
  readonly editingId = signal<string | null>(null);
  readonly editSeats = signal(10);
  readonly editTokens = signal(10000);
  readonly allModules = ['naukri', 'indeed', 'global'];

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

  hasModule(inst: InstituteRecord, mod: string): boolean {
    return (inst.granted_modules || []).some((m) => m.toLowerCase() === mod);
  }

  async toggleModule(inst: InstituteRecord, mod: string): Promise<void> {
    const cur = [...(inst.granted_modules || [])];
    const idx = cur.findIndex((m) => m.toLowerCase() === mod);
    if (idx >= 0) cur.splice(idx, 1);
    else cur.push(mod);
    await this.store.updateInstitute(inst.id, { grantedModules: cur });
  }

  async toggleStatus(inst: InstituteRecord): Promise<void> {
    const next = inst.status === 'ACTIVE' ? 'SUSPENDED' : 'ACTIVE';
    await this.store.updateInstitute(inst.id, { status: next });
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

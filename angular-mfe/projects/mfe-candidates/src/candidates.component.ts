/**
 * ============================================================================
 * Micro-Frontend 1: `mfe-candidates` (`candidates.component.ts`)
 * ============================================================================
 * SYNTAX: Angular 19 standalone component (`standalone: true`) with Signals
 * (`signal()`, `computed()`) and modern `@for` / `@if` control flow.
 * BUSINESS LOGIC: Displays the candidate roster; for Super Admin, dynamically
 * groups and filters candidates under their owning Organization (e.g. Dream
 * Placers Academy) plus a separate group for Direct / Individual Candidates.
 * ============================================================================
 */

import { Component, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { Candidate, InstituteStore } from '@mfe/shared-api';

interface OrgCandidateGroup {
  key: string;
  orgName: string;
  orgStatus?: string;
  isDirect: boolean;
  candidates: Candidate[];
}

@Component({
  selector: 'mfe-candidates',
  standalone: true,
  imports: [CommonModule, FormsModule],
  template: `
    <section class="saas-card">
      <div class="card-head">
        <div>
          <h2>{{ store.isFatherAdmin() ? 'All Candidates by Organization' : 'Candidates' }}</h2>
          <p class="muted">
            {{
              store.isFatherAdmin()
                ? 'Candidates dynamically mapped under each registered organization and direct self-service accounts.'
                : 'Manage candidate profiles, target roles, and live channel activity.'
            }}
          </p>
        </div>
        <div class="head-controls">
          @if (store.isFatherAdmin()) {
            <select [ngModel]="selectedOrg()" (ngModelChange)="selectedOrg.set($event)">
              <option value="ALL">All Organizations ({{ store.students().length }})</option>
              @for (opt of orgOptions(); track opt.key) {
                <option [value]="opt.key">{{ opt.label }} ({{ opt.count }})</option>
              }
            </select>
          }
          <input
            type="search"
            class="search-input"
            placeholder="Search candidate, email, org, skill..."
            [ngModel]="query()"
            (ngModelChange)="query.set($event)"
          />
        </div>
      </div>

      @if (store.isFatherAdmin()) {
        <div class="group-stack">
          @for (grp of grouped(); track grp.key) {
            <div class="org-group">
              <div class="org-group-head">
                <div class="row-top">
                  <strong>{{ grp.orgName }}</strong>
                  @if (grp.isDirect) {
                    <span class="badge badge-blue">SELF-SERVICE</span>
                  } @else if (grp.orgStatus) {
                    <span class="badge" [class.badge-green]="grp.orgStatus === 'ACTIVE'" [class.badge-amber]="grp.orgStatus !== 'ACTIVE'">
                      {{ grp.orgStatus }}
                    </span>
                  }
                </div>
                <span class="badge badge-slate">{{ grp.candidates.length }} {{ grp.candidates.length === 1 ? 'candidate' : 'candidates' }}</span>
              </div>

              <div class="cand-list">
                @for (s of grp.candidates; track s.id) {
                  <div class="cand-row">
                    <div class="cand-main">
                      <div class="avatar">{{ initials(s.locked_full_name) }}</div>
                      <div class="cand-meta">
                        <div class="row-top">
                          <strong>{{ s.locked_full_name }}</strong>
                          <span class="badge" [class.badge-green]="s.status === 'ACTIVE'" [class.badge-amber]="s.status !== 'ACTIVE'">
                            {{ s.status }}
                          </span>
                          @if (s.total_experience_years != null) {
                            <span class="badge badge-slate">{{ s.total_experience_years }} yrs</span>
                          }
                        </div>
                        <div class="muted">{{ s.email }} &middot; {{ s.current_location || 'India' }}</div>
                      </div>
                    </div>

                    <div class="row-actions">
                      <span class="stat-pill">Naukri: <strong>{{ s.portalRuns.naukri.applied }}</strong></span>
                      <button type="button" class="btn btn-sm" (click)="go('/markets')">
                        Markets: <strong>{{ s.globalSummary?.total || 0 }}</strong>
                      </button>
                      <button type="button" class="btn btn-sm" (click)="go('/logs')">Logs</button>
                    </div>
                  </div>
                }
              </div>
            </div>
          } @empty {
            <div class="muted empty-state">No matching candidates found.</div>
          }
        </div>
      } @else {
        <div class="cand-list">
          @for (s of filtered(); track s.id) {
            <div class="cand-row">
              <div class="cand-main">
                <div class="avatar">{{ initials(s.locked_full_name) }}</div>
                <div class="cand-meta">
                  <div class="row-top">
                    <strong>{{ s.locked_full_name }}</strong>
                    <span class="badge" [class.badge-green]="s.status === 'ACTIVE'" [class.badge-amber]="s.status !== 'ACTIVE'">
                      {{ s.status }}
                    </span>
                    @if (s.total_experience_years != null) {
                      <span class="badge badge-slate">{{ s.total_experience_years }} yrs</span>
                    }
                  </div>
                  <div class="muted">{{ s.email }} &middot; {{ s.current_location || 'India' }}</div>
                </div>
              </div>

              <div class="row-actions">
                <button type="button" class="btn btn-sm" (click)="go('/naukri')">
                  Naukri: <strong>{{ s.portalRuns.naukri.applied }}</strong>
                </button>
                <button type="button" class="btn btn-sm" (click)="go('/markets')">
                  Markets: <strong>{{ s.globalSummary?.total || 0 }}</strong>
                </button>
                <button type="button" class="btn btn-sm" (click)="go('/logs')">Logs</button>
              </div>
            </div>
          } @empty {
            <div class="muted empty-state">No matching candidates found.</div>
          }
        </div>
      }
    </section>
  `,
  styles: [`
    .card-head { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 12px; padding-bottom: 14px; border-bottom: 1px solid #e2e8f0; margin-bottom: 14px; }
    .card-head h2 { margin: 0; font-size: 16px; color: #0f172a; }
    .head-controls { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
    .head-controls select { width: 230px; }
    .search-input { width: 240px; }
    .group-stack { display: flex; flex-direction: column; gap: 16px; }
    .org-group { border: 1px solid #e2e8f0; border-radius: 12px; background: #f8fafc; padding: 12px; display: flex; flex-direction: column; gap: 10px; }
    .org-group-head { display: flex; justify-content: space-between; align-items: center; gap: 10px; padding: 2px 4px; }
    .cand-list { display: flex; flex-direction: column; gap: 8px; }
    .cand-row { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 12px; padding: 13px 15px; border: 1px solid #e2e8f0; border-radius: 10px; background: #fff; }
    .cand-main { display: flex; align-items: center; gap: 12px; min-width: 240px; }
    .avatar { width: 38px; height: 38px; border-radius: 10px; background: #fff7ed; color: #ea580c; font-weight: 700; font-size: 13px; display: grid; place-items: center; flex-shrink: 0; }
    .row-top { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
    .row-actions { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
    .stat-pill { font-size: 12px; color: #334155; background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; padding: 5px 10px; }
    .empty-state { padding: 24px; text-align: center; }
  `],
})
export class CandidatesMfeComponent {
  readonly store = inject(InstituteStore);
  private readonly router = inject(Router);
  readonly query = signal('');
  readonly selectedOrg = signal('ALL');

  private readonly instMap = computed(() => {
    const map = new Map<string, { name: string; status: string }>();
    for (const inst of this.store.institutes()) {
      map.set(inst.id, { name: inst.name, status: inst.status });
    }
    return map;
  });

  readonly orgOptions = computed(() => {
    const counts = new Map<string, number>();
    let directCount = 0;
    for (const s of this.store.students()) {
      if (s.institute_id) {
        counts.set(s.institute_id, (counts.get(s.institute_id) || 0) + 1);
      } else {
        directCount++;
      }
    }
    const opts = this.store.institutes().map((i) => ({
      key: i.id,
      label: i.name,
      count: counts.get(i.id) || 0,
    }));
    if (directCount > 0) {
      opts.push({ key: '__DIRECT__', label: 'Direct / Individual Candidates', count: directCount });
    }
    return opts;
  });

  readonly filtered = computed(() => {
    const q = this.query().trim().toLowerCase();
    const orgFilter = this.selectedOrg();
    const map = this.instMap();
    return this.store.students().filter((s) => {
      if (this.store.isFatherAdmin() && orgFilter !== 'ALL') {
        if (orgFilter === '__DIRECT__' && s.institute_id) return false;
        if (orgFilter !== '__DIRECT__' && s.institute_id !== orgFilter) return false;
      }
      if (!q) return true;
      const orgName = s.institute_id ? map.get(s.institute_id)?.name || '' : 'direct individual';
      return [s.locked_full_name, s.email, s.current_location || '', orgName, ...(s.approved_keywords || [])]
        .join(' ')
        .toLowerCase()
        .includes(q);
    });
  });

  // Dynamically groups candidates by owning institute, keeping Direct Candidates in their own section.
  readonly grouped = computed<OrgCandidateGroup[]>(() => {
    const map = this.instMap();
    const buckets = new Map<string, OrgCandidateGroup>();

    for (const s of this.filtered()) {
      const key = s.institute_id || '__DIRECT__';
      let grp = buckets.get(key);
      if (!grp) {
        const inst = s.institute_id ? map.get(s.institute_id) : undefined;
        grp = {
          key,
          orgName: inst ? inst.name : 'Direct / Individual Candidates',
          orgStatus: inst?.status,
          isDirect: !s.institute_id,
          candidates: [],
        };
        buckets.set(key, grp);
      }
      grp.candidates.push(s);
    }

    return Array.from(buckets.values()).sort((a, b) => {
      if (a.isDirect !== b.isDirect) return a.isDirect ? 1 : -1;
      return a.orgName.localeCompare(b.orgName);
    });
  });

  initials(name: string): string {
    return (name || 'U')
      .split(/\s+/)
      .slice(0, 2)
      .map((p) => p[0]?.toUpperCase() || '')
      .join('');
  }

  go(path: string): void {
    this.router.navigateByUrl(path);
  }
}

/**
 * ============================================================================
 * Micro-Frontend 1: `mfe-candidates` (`candidates.component.ts`)
 * ============================================================================
 * SYNTAX: Angular 19 standalone component (`standalone: true`) with Signals
 * (`signal()`, `computed()`) and modern `@for` / `@if` control flow.
 * BUSINESS LOGIC: Displays the clean Institute candidate roster with live
 * Naukri/Indeed/Global status badges, experience, and search filtering.
 * ============================================================================
 */

import { Component, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { InstituteStore } from '@mfe/shared-api';

@Component({
  selector: 'mfe-candidates',
  standalone: true,
  imports: [CommonModule, FormsModule],
  template: `
    <section class="saas-card">
      <div class="card-head">
        <div>
          <h2>Candidates</h2>
          <p class="muted">Manage candidate profiles, target roles, and live portal connections.</p>
        </div>
        <input
          type="search"
          class="search-input"
          placeholder="Search candidate, email, skill..."
          [ngModel]="query()"
          (ngModelChange)="query.set($event)"
        />
      </div>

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
              <button type="button" class="btn btn-sm" (click)="go('/global')">
                Global: <strong>{{ s.globalSummary?.total || 0 }}</strong>
              </button>
              <button type="button" class="btn btn-sm" (click)="go('/logs')">Logs</button>
            </div>
          </div>
        } @empty {
          <div class="muted empty-state">No matching candidates found.</div>
        }
      </div>
    </section>
  `,
  styles: [`
    .card-head { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 12px; padding-bottom: 14px; border-bottom: 1px solid #e2e8f0; margin-bottom: 14px; }
    .card-head h2 { margin: 0; font-size: 16px; color: #0f172a; }
    .search-input { width: 260px; }
    .cand-list { display: flex; flex-direction: column; gap: 10px; }
    .cand-row { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 12px; padding: 14px 16px; border: 1px solid #e2e8f0; border-radius: 10px; background: #fff; }
    .cand-main { display: flex; align-items: center; gap: 12px; min-width: 240px; }
    .avatar { width: 38px; height: 38px; border-radius: 10px; background: #fff7ed; color: #ea580c; font-weight: 700; font-size: 13px; display: grid; place-items: center; flex-shrink: 0; }
    .row-top { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
    .row-actions { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
    .empty-state { padding: 24px; text-align: center; }
  `],
})
export class CandidatesMfeComponent {
  readonly store = inject(InstituteStore);
  private readonly router = inject(Router);
  readonly query = signal('');

  readonly filtered = computed(() => {
    const q = this.query().trim().toLowerCase();
    const all = this.store.students();
    if (!q) return all;
    return all.filter((s) =>
      [s.locked_full_name, s.email, s.current_location || '', ...(s.approved_keywords || [])]
        .join(' ')
        .toLowerCase()
        .includes(q)
    );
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

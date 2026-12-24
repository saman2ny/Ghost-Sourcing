/**
 * ============================================================================
 * Micro-Frontend 5: `mfe-logs` (`logs.component.ts`)
 * ============================================================================
 * SYNTAX: Standalone Angular component using `computed()` to filter and
 * paginate application logs by candidate and channel reactively.
 * BUSINESS LOGIC: Displays clean application logs (Role, Company, Channel,
 * Status, Time, Open Link) with client-side pagination.
 * ============================================================================
 */

import { Component, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { InstituteStore } from '@mfe/shared-api';

@Component({
  selector: 'mfe-logs',
  standalone: true,
  imports: [CommonModule, FormsModule],
  template: `
    <section class="saas-card">
      <div class="card-head">
        <div>
          <h2>All Application Logs</h2>
          <p class="muted">Verified Auto-Apply and Industry Talent Market applications across all candidates.</p>
        </div>
        <div class="filters">
          <select [ngModel]="selectedCandidate()" (ngModelChange)="onCandidateChange($event)">
            <option value="ALL">All Candidates</option>
            @for (s of store.students(); track s.id) {
              <option [value]="s.id">{{ s.locked_full_name }}</option>
            }
          </select>
          <select [ngModel]="selectedModule()" (ngModelChange)="onModuleChange($event)">
            <option value="ALL">All Channels</option>
            <option value="naukri">Naukri</option>
            <option value="greenhouse">Greenhouse</option>
            <option value="lever">Lever</option>
            <option value="ashby">Ashby</option>
            <option value="workday">Workday</option>
          </select>
        </div>
      </div>

      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Role</th>
              <th>Company</th>
              <th>Channel</th>
              <th>Status</th>
              <th>Time</th>
              <th>Link</th>
            </tr>
          </thead>
          <tbody>
            @for (a of paged(); track a.id) {
              <tr>
                <td><strong>{{ a.title }}</strong></td>
                <td>{{ a.company }}</td>
                <td><span class="badge badge-slate">{{ formatChannel(a.module) }}</span></td>
                <td>
                  <span
                    class="badge"
                    [class.badge-green]="a.status === 'APPLIED'"
                    [class.badge-amber]="a.status === 'EXTERNAL_REDIRECT'"
                    [class.badge-rose]="a.status === 'FAILED'"
                  >
                    {{ a.status }}
                  </span>
                </td>
                <td class="muted">{{ a.applied_at | date: 'short' }}</td>
                <td>
                  @if (a.url) {
                    <a [href]="a.url" target="_blank" rel="noopener noreferrer" class="open-link">Open &nearr;</a>
                  }
                </td>
              </tr>
            } @empty {
              <tr><td colspan="6" class="muted empty">No logs matching filter.</td></tr>
            }
          </tbody>
        </table>
      </div>

      @if (filtered().length > 0) {
        <div class="pager-bar">
          <div class="muted pager-info">
            Showing {{ pageStart() }}&ndash;{{ pageEnd() }} of {{ filtered().length }} logs
          </div>
          <div class="pager-controls">
            <label class="pager-size">
              <span class="muted">Per page:</span>
              <select [ngModel]="pageSize()" (ngModelChange)="onPageSizeChange(+$event)">
                <option [value]="10">10</option>
                <option [value]="25">25</option>
                <option [value]="50">50</option>
                <option [value]="100">100</option>
              </select>
            </label>
            <button type="button" class="btn btn-sm" [disabled]="safePage() <= 1" (click)="goToPage(safePage() - 1)">
              &larr; Prev
            </button>
            <span class="pager-page">Page {{ safePage() }} / {{ totalPages() }}</span>
            <button type="button" class="btn btn-sm" [disabled]="safePage() >= totalPages()" (click)="goToPage(safePage() + 1)">
              Next &rarr;
            </button>
          </div>
        </div>
      }
    </section>
  `,
  styles: [`
    .card-head { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 12px; padding-bottom: 14px; border-bottom: 1px solid #e2e8f0; margin-bottom: 14px; }
    .card-head h2 { margin: 0; font-size: 16px; color: #0f172a; }
    .filters { display: flex; gap: 8px; }
    .filters select { width: 170px; }
    .table-wrap { overflow-x: auto; }
    .open-link { color: #ea580c; font-weight: 600; text-decoration: none; font-size: 12.5px; }
    .empty { text-align: center; padding: 24px; }
    .pager-bar { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 10px; margin-top: 14px; padding-top: 12px; border-top: 1px solid #e2e8f0; font-size: 12.5px; }
    .pager-controls { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
    .pager-size { display: inline-flex; align-items: center; gap: 6px; }
    .pager-size select { width: auto; min-width: 64px; padding: 4px 8px; font-size: 12px; }
    .pager-page { font-weight: 600; color: #334155; padding: 0 4px; }
  `],
})
export class LogsMfeComponent {
  readonly store = inject(InstituteStore);
  readonly selectedCandidate = signal('ALL');
  readonly selectedModule = signal('ALL');
  readonly page = signal(1);
  readonly pageSize = signal(25);

  readonly filtered = computed(() => {
    const cid = this.selectedCandidate();
    const mod = this.selectedModule();
    return this.store.applications().filter(
      (a) => (cid === 'ALL' || a.candidate_id === cid) && (mod === 'ALL' || a.module.toLowerCase() === mod)
    );
  });

  readonly totalPages = computed(() => Math.max(1, Math.ceil(this.filtered().length / this.pageSize())));

  // Clamp page index when filters reduce the total count below the active page.
  readonly safePage = computed(() => Math.min(this.page(), this.totalPages()));

  readonly paged = computed(() => {
    const start = (this.safePage() - 1) * this.pageSize();
    return this.filtered().slice(start, start + this.pageSize());
  });

  readonly pageStart = computed(() => (this.filtered().length ? (this.safePage() - 1) * this.pageSize() + 1 : 0));
  readonly pageEnd = computed(() => Math.min(this.safePage() * this.pageSize(), this.filtered().length));

  onCandidateChange(value: string): void {
    this.selectedCandidate.set(value);
    this.page.set(1);
  }

  onModuleChange(value: string): void {
    this.selectedModule.set(value);
    this.page.set(1);
  }

  onPageSizeChange(size: number): void {
    this.pageSize.set(size);
    this.page.set(1);
  }

  goToPage(next: number): void {
    this.page.set(Math.max(1, Math.min(next, this.totalPages())));
  }

  formatChannel(module: string): string {
    return module?.toLowerCase() === 'naukri' ? 'Naukri' : module;
  }
}

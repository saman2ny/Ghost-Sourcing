/**
 * ============================================================================
 * Micro-Frontend 5: `mfe-logs` (`logs.component.ts`)
 * ============================================================================
 * SYNTAX: Standalone Angular component using `computed()` to filter logs by
 * candidate and portal module reactively with zero manual DOM manipulation.
 * BUSINESS LOGIC: Displays clean application logs (Role, Company, Portal,
 * Status, Time, Open Link) — no Fit column clutter.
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
          <p class="muted">Verified Naukri, Indeed &amp; Global applications across all candidates.</p>
        </div>
        <div class="filters">
          <select [ngModel]="selectedCandidate()" (ngModelChange)="selectedCandidate.set($event)">
            <option value="ALL">All Candidates</option>
            @for (s of store.students(); track s.id) {
              <option [value]="s.id">{{ s.locked_full_name }}</option>
            }
          </select>
          <select [ngModel]="selectedModule()" (ngModelChange)="selectedModule.set($event)">
            <option value="ALL">All Portals</option>
            <option value="naukri">Naukri</option>
            <option value="indeed">Indeed</option>
            <option value="global">Global</option>
          </select>
        </div>
      </div>

      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Role</th>
              <th>Company</th>
              <th>Portal</th>
              <th>Status</th>
              <th>Time</th>
              <th>Link</th>
            </tr>
          </thead>
          <tbody>
            @for (a of filtered(); track a.id) {
              <tr>
                <td><strong>{{ a.title }}</strong></td>
                <td>{{ a.company }}</td>
                <td><span class="badge badge-slate">{{ a.module }}</span></td>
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
                    <a [href]="a.url" target="_blank" rel="noopener" class="open-link">Open &nearr;</a>
                  }
                </td>
              </tr>
            } @empty {
              <tr><td colspan="6" class="muted empty">No logs matching filter.</td></tr>
            }
          </tbody>
        </table>
      </div>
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
  `],
})
export class LogsMfeComponent {
  readonly store = inject(InstituteStore);
  readonly selectedCandidate = signal('ALL');
  readonly selectedModule = signal('ALL');

  readonly filtered = computed(() => {
    const cid = this.selectedCandidate();
    const mod = this.selectedModule();
    return this.store.applications().filter(
      (a) => (cid === 'ALL' || a.candidate_id === cid) && (mod === 'ALL' || a.module.toLowerCase() === mod)
    );
  });
}

/**
 * ============================================================================
 * Micro-Frontend 9: `mfe-interviews` (`interviews.component.ts`)
 * ============================================================================
 * Dedicated per-institute Candidate Interview & Round Tracker:
 * - Isolated per Organization (`institute_id`) for Organization Admins
 * - Organization-filterable across all institutes for Super Admin
 * - Self-service view for Candidate Members
 * - Tracks Company, Role, Source, Current Round, Status, Date, Offer CTC & Notes
 * - Inline 1-click Round & Status updates + Quick-fill from Applied Jobs + CSV Export
 * ============================================================================
 */

import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { CandidateInterview, InstituteStore } from '@mfe/shared-api';

@Component({
  selector: 'mfe-interviews',
  standalone: true,
  imports: [CommonModule, FormsModule],
  template: `
    <div class="intv-stack">
      <section class="kpi-grid">
        <div class="saas-card kpi-card">
          <div class="kpi-label">TOTAL PIPELINES</div>
          <div class="kpi-val">{{ filtered().length }}</div>
          <div class="muted">{{ uniqueCandidatesCount() }} candidate(s)</div>
        </div>
        <div class="saas-card kpi-card">
          <div class="kpi-label">SCHEDULED / ACTIVE</div>
          <div class="kpi-val blue">{{ countByStatus(['SCHEDULED', 'IN_PROGRESS']) }}</div>
          <div class="muted">Upcoming &amp; active rounds</div>
        </div>
        <div class="saas-card kpi-card">
          <div class="kpi-label">ROUNDS CLEARED</div>
          <div class="kpi-val green">{{ countByStatus(['CLEARED']) }}</div>
          <div class="muted">Advancing to next stage</div>
        </div>
        <div class="saas-card kpi-card">
          <div class="kpi-label">OFFERS RECEIVED</div>
          <div class="kpi-val green">{{ countByStatus(['OFFERED']) }}</div>
          <div class="muted">Selected candidates</div>
        </div>
        <div class="saas-card kpi-card">
          <div class="kpi-label">ON HOLD / REJECTED</div>
          <div class="kpi-val">{{ countByStatus(['ON_HOLD', 'REJECTED']) }}</div>
          <div class="muted">{{ countByStatus(['REJECTED']) }} rejected</div>
        </div>
      </section>

      <section class="saas-card">
        <div class="card-head">
          <div>
            <h2>Interview &amp; Round Tracker</h2>
            <p class="muted">
              @if (store.isFatherAdmin()) {
                Track company interviews, rounds, and selection status across every organization.
              } @else if (store.isPersonalUser()) {
                Track your company interviews, upcoming rounds, feedback, and offers.
              } @else {
                Dedicated interview pipeline for {{ store.institute()?.name || 'your organization' }} — company, round, and live candidate status.
              }
            </p>
          </div>
          <div class="btn-row">
            <button type="button" class="btn btn-sm" (click)="store.refreshInterviews()">Refresh</button>
            <button type="button" class="btn btn-sm" [disabled]="!filtered().length" (click)="exportCsv()">Export CSV</button>
            <button type="button" class="btn btn-sm btn-accent" (click)="openAddModal()">+ Add Interview</button>
          </div>
        </div>

        <div class="filter-bar">
          <input
            type="search"
            class="search-input"
            placeholder="Search candidate, company, role..."
            [ngModel]="query()"
            (ngModelChange)="query.set($event)"
          />
          @if (store.isFatherAdmin()) {
            <select [ngModel]="filterInstitute()" (ngModelChange)="filterInstitute.set($event)">
              <option value="">All Organizations</option>
              @for (inst of store.institutes(); track inst.id) {
                <option [value]="inst.id">{{ inst.name }}</option>
              }
              <option value="__DIRECT__">Direct Candidates</option>
            </select>
          }
          @if (!store.isPersonalUser()) {
            <select [ngModel]="filterCandidate()" (ngModelChange)="filterCandidate.set($event)">
              <option value="">All Candidates</option>
              @for (c of store.students(); track c.id) {
                <option [value]="c.id">{{ c.locked_full_name }}</option>
              }
            </select>
          }
          <select [ngModel]="filterRound()" (ngModelChange)="filterRound.set($event)">
            <option value="">All Rounds</option>
            @for (r of rounds; track r) {
              <option [value]="r">{{ r }}</option>
            }
          </select>
          <select [ngModel]="filterStatus()" (ngModelChange)="filterStatus.set($event)">
            <option value="">All Statuses</option>
            @for (st of statuses; track st) {
              <option [value]="st">{{ formatStatus(st) }}</option>
            }
          </select>
        </div>

        @if (filtered().length) {
          <div class="table-wrap">
            <table class="intv-table">
              <thead>
                <tr>
                  <th>Candidate</th>
                  <th>Company &amp; Role</th>
                  <th>Current Round</th>
                  <th>Status</th>
                  <th>Date &amp; Offer</th>
                  <th>Notes</th>
                  <th style="text-align:right">Actions</th>
                </tr>
              </thead>
              <tbody>
                @for (item of filtered(); track item.id) {
                  <tr>
                    <td>
                      <div class="cand-name">{{ item.candidateName }}</div>
                      @if (store.isFatherAdmin() && item.instituteName) {
                        <span class="badge badge-slate">{{ item.instituteName }}</span>
                      }
                    </td>
                    <td>
                      <div class="company-name">{{ item.company }}</div>
                      <div class="muted role-line">
                        {{ item.role }}
                        <span class="src-chip">{{ item.source }}</span>
                      </div>
                    </td>
                    <td>
                      <select
                        class="inline-select"
                        [ngModel]="item.round"
                        (ngModelChange)="quickUpdate(item.id, { round: $event })"
                      >
                        @for (r of rounds; track r) {
                          <option [value]="r">{{ r }}</option>
                        }
                      </select>
                    </td>
                    <td>
                      <select
                        class="inline-select status-sel"
                        [class.st-green]="item.status === 'CLEARED' || item.status === 'OFFERED'"
                        [class.st-blue]="item.status === 'SCHEDULED' || item.status === 'IN_PROGRESS'"
                        [class.st-amber]="item.status === 'ON_HOLD'"
                        [class.st-rose]="item.status === 'REJECTED'"
                        [ngModel]="item.status"
                        (ngModelChange)="quickUpdate(item.id, { status: $event })"
                      >
                        @for (st of statuses; track st) {
                          <option [value]="st">{{ formatStatus(st) }}</option>
                        }
                      </select>
                    </td>
                    <td>
                      <div class="date-text">{{ item.interviewDate || '—' }}</div>
                      @if (item.ctcOffered) {
                        <span class="badge badge-green">{{ item.ctcOffered }}</span>
                      }
                    </td>
                    <td class="notes-cell">{{ item.notes || '—' }}</td>
                    <td style="text-align:right;white-space:nowrap">
                      <button type="button" class="btn btn-sm" (click)="openEditModal(item)">Edit</button>
                      <button type="button" class="btn btn-sm btn-danger" style="margin-left:6px" (click)="remove(item)">Delete</button>
                    </td>
                  </tr>
                }
              </tbody>
            </table>
          </div>
        } @else {
          <div class="empty-state">
            <strong>No interview rounds tracked yet</strong>
            <p class="muted">Click <strong>+ Add Interview</strong> to log a candidate's company, interview round, and live selection status.</p>
            <button type="button" class="btn btn-sm btn-accent" (click)="openAddModal()">+ Add First Interview</button>
          </div>
        }
      </section>
    </div>

    @if (modalOpen()) {
      <div class="modal-backdrop" (click)="modalOpen.set(false)">
        <form class="modal-box" (click)="$event.stopPropagation()" (ngSubmit)="saveModal()">
          <div class="modal-head">
            <h3>{{ editingId() ? 'Edit Interview Record' : 'Add Candidate Interview' }}</h3>
            <button type="button" class="btn btn-sm" (click)="modalOpen.set(false)">Close</button>
          </div>
          <div class="modal-body">
            @if (!editingId()) {
              <label class="field">
                <span>Candidate <em class="req">*</em></span>
                <select name="fCandidate" [ngModel]="fCandidateId()" (ngModelChange)="fCandidateId.set($event)" [disabled]="store.isPersonalUser()" required>
                  <option value="" disabled>Select candidate...</option>
                  @for (c of store.students(); track c.id) {
                    <option [value]="c.id">{{ c.locked_full_name }} ({{ c.email }})</option>
                  }
                </select>
              </label>

              @if (recentCompaniesForSelected().length) {
                <div class="quick-fill">
                  <span class="muted" style="font-size:11.5px">Quick-fill from applied jobs:</span>
                  <div class="quick-chips">
                    @for (app of recentCompaniesForSelected(); track app.id) {
                      <button type="button" class="quick-chip" (click)="fillFromApplication(app.company, app.title, app.module)">
                        {{ app.company }} &middot; {{ app.title }}
                      </button>
                    }
                  </div>
                </div>
              }
            }

            <div class="two-col">
              <label class="field">
                <span>Company <em class="req">*</em></span>
                <input type="text" name="fCompany" placeholder="e.g. TCS, EPAM Systems, Stripe" [ngModel]="fCompany()" (ngModelChange)="fCompany.set($event)" required />
              </label>
              <label class="field">
                <span>Role / Designation <em class="req">*</em></span>
                <input type="text" name="fRole" placeholder="e.g. Technical Delivery Manager" [ngModel]="fRole()" (ngModelChange)="fRole.set($event)" required />
              </label>
            </div>

            <div class="three-col">
              <label class="field">
                <span>Source</span>
                <select name="fSource" [ngModel]="fSource()" (ngModelChange)="fSource.set($event)">
                  @for (src of sources; track src) {
                    <option [value]="src">{{ src }}</option>
                  }
                </select>
              </label>
              <label class="field">
                <span>Current Round</span>
                <select name="fRound" [ngModel]="fRound()" (ngModelChange)="fRound.set($event)">
                  @for (r of rounds; track r) {
                    <option [value]="r">{{ r }}</option>
                  }
                </select>
              </label>
              <label class="field">
                <span>Status</span>
                <select name="fStatus" [ngModel]="fStatus()" (ngModelChange)="fStatus.set($event)">
                  @for (st of statuses; track st) {
                    <option [value]="st">{{ formatStatus(st) }}</option>
                  }
                </select>
              </label>
            </div>

            <div class="two-col">
              <label class="field">
                <span>Interview Date</span>
                <input type="date" name="fDate" [ngModel]="fDate()" (ngModelChange)="fDate.set($event)" />
              </label>
              <label class="field">
                <span>CTC Offered (optional)</span>
                <input type="text" name="fCtc" placeholder="e.g. 24 LPA / $140K" [ngModel]="fCtc()" (ngModelChange)="fCtc.set($event)" />
              </label>
            </div>

            <label class="field">
              <span>Feedback / Notes</span>
              <textarea name="fNotes" rows="3" placeholder="Interviewer feedback, next round topic, panel details..." [ngModel]="fNotes()" (ngModelChange)="fNotes.set($event)"></textarea>
            </label>

            <button type="submit" class="btn btn-accent save-btn" [disabled]="saving()">
              {{ saving() ? 'Saving…' : (editingId() ? 'Save Changes' : 'Save Interview Record') }}
            </button>
          </div>
        </form>
      </div>
    }
  `,
  styles: [`
    .intv-stack { display: flex; flex-direction: column; gap: 16px; }
    .kpi-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(170px, 1fr)); gap: 12px; }
    .kpi-card { display: flex; flex-direction: column; gap: 4px; }
    .kpi-label { font-size: 10.5px; font-weight: 700; color: #64748b; letter-spacing: 0.04em; }
    .kpi-val { font-size: 24px; font-weight: 700; color: #0f172a; }
    .kpi-val.blue { color: #2563eb; }
    .kpi-val.green { color: #059669; }
    .card-head { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: flex-start; gap: 12px; padding-bottom: 14px; border-bottom: 1px solid #e2e8f0; margin-bottom: 14px; }
    .card-head h2 { margin: 0; font-size: 16px; color: #0f172a; }
    .card-head p { margin: 3px 0 0; font-size: 12.5px; }
    .btn-row { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; }
    .btn-danger { border-color: #fca5a5; color: #dc2626; background: #fef2f2; }
    .filter-bar { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 14px; }
    .search-input { flex: 1; min-width: 210px; padding: 7px 11px; font-size: 12.5px; border: 1px solid #cbd5e1; border-radius: 8px; }
    .filter-bar select { padding: 7px 32px 7px 11px; font-size: 12.5px; border: 1px solid #cbd5e1; border-radius: 8px; background-color: #fff; }
    .table-wrap { overflow-x: auto; }
    .intv-table { width: 100%; border-collapse: collapse; font-size: 12.5px; }
    .intv-table th { text-align: left; font-size: 11px; text-transform: uppercase; letter-spacing: 0.04em; color: #64748b; padding: 9px 10px; border-bottom: 1px solid #e2e8f0; background: #f8fafc; }
    .intv-table td { padding: 11px 10px; border-bottom: 1px solid #f1f5f9; vertical-align: top; }
    .cand-name { font-weight: 700; color: #0f172a; margin-bottom: 3px; }
    .company-name { font-weight: 700; color: #0f172a; }
    .role-line { font-size: 12px; display: flex; align-items: center; gap: 6px; flex-wrap: wrap; margin-top: 2px; }
    .src-chip { font-size: 10.5px; font-weight: 600; background: #f1f5f9; color: #475569; border-radius: 999px; padding: 1px 7px; }
    .inline-select { padding: 5px 28px 5px 9px; font-size: 12px; border: 1px solid #cbd5e1; border-radius: 7px; background-color: #fff; font-weight: 600; color: #1e293b; }
    .status-sel.st-green { background-color: #f0fdf4; border-color: #86efac; color: #166534; }
    .status-sel.st-blue { background-color: #eff6ff; border-color: #93c5fd; color: #1d4ed8; }
    .status-sel.st-amber { background-color: #fffbeb; border-color: #fde68a; color: #92400e; }
    .status-sel.st-rose { background-color: #fef2f2; border-color: #fecaca; color: #b91c1c; }
    .date-text { font-weight: 600; color: #334155; margin-bottom: 3px; }
    .notes-cell { max-width: 220px; color: #475569; font-size: 12px; line-height: 1.4; }
    .empty-state { padding: 36px 20px; text-align: center; display: flex; flex-direction: column; align-items: center; gap: 8px; }
    .modal-backdrop { position: fixed; inset: 0; background: rgba(15,23,42,0.45); backdrop-filter: blur(4px); display: flex; align-items: center; justify-content: center; padding: 20px; z-index: 1500; }
    .modal-box { background: #fff; border: 1px solid #e2e8f0; border-radius: 14px; width: min(560px, 100%); max-height: 90vh; display: flex; flex-direction: column; overflow: hidden; box-shadow: 0 20px 50px rgba(15,23,42,0.2); }
    .modal-head { display: flex; justify-content: space-between; align-items: center; gap: 10px; padding: 15px 18px; border-bottom: 1px solid #e2e8f0; }
    .modal-head h3 { margin: 0; font-size: 15.5px; color: #0f172a; }
    .modal-body { padding: 16px 18px; overflow-y: auto; display: flex; flex-direction: column; gap: 12px; }
    .two-col { display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: 10px; }
    .three-col { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 10px; }
    .field { display: flex; flex-direction: column; gap: 4px; font-size: 12.5px; font-weight: 600; color: #334155; }
    .field input, .field textarea { padding: 8px 11px; font-size: 13px; border: 1px solid #cbd5e1; border-radius: 8px; background-color: #fff; font-family: inherit; }
    .field select { padding: 8px 32px 8px 11px; font-size: 13px; border: 1px solid #cbd5e1; border-radius: 8px; background-color: #fff; font-family: inherit; }
    .req { color: #dc2626; font-style: normal; }
    .quick-fill { display: flex; flex-direction: column; gap: 5px; }
    .quick-chips { display: flex; flex-wrap: wrap; gap: 6px; }
    .quick-chip { border: 1px solid #bfdbfe; background: #eff6ff; color: #1d4ed8; border-radius: 999px; padding: 3px 9px; font-size: 11px; font-weight: 600; cursor: pointer; }
    .quick-chip:hover { background: #dbeafe; }
    .save-btn { width: 100%; justify-content: center; padding: 9px; }
  `],
})
export class InterviewsMfeComponent implements OnInit {
  readonly store = inject(InstituteStore);

  readonly rounds = [
    'Screening',
    'Technical Round 1',
    'Technical Round 2',
    'System Design',
    'Managerial Round',
    'HR Round',
    'Final Round',
  ];
  readonly statuses = ['SCHEDULED', 'IN_PROGRESS', 'CLEARED', 'OFFERED', 'ON_HOLD', 'REJECTED'];
  readonly sources = ['Naukri', 'Greenhouse', 'Lever', 'Global Search', 'Direct / Referral'];

  readonly query = signal('');
  readonly filterInstitute = signal('');
  readonly filterCandidate = signal('');
  readonly filterRound = signal('');
  readonly filterStatus = signal('');

  readonly modalOpen = signal(false);
  readonly editingId = signal<string | null>(null);
  readonly saving = signal(false);

  readonly fCandidateId = signal('');
  readonly fCompany = signal('');
  readonly fRole = signal('');
  readonly fSource = signal('Naukri');
  readonly fRound = signal('Screening');
  readonly fStatus = signal('SCHEDULED');
  readonly fDate = signal('');
  readonly fCtc = signal('');
  readonly fNotes = signal('');

  ngOnInit(): void {
    this.store.refreshInterviews();
  }

  readonly filtered = computed(() => {
    const q = this.query().trim().toLowerCase();
    const inst = this.filterInstitute();
    const cand = this.filterCandidate();
    const rnd = this.filterRound();
    const st = this.filterStatus();

    return this.store.interviews().filter((item) => {
      if (inst === '__DIRECT__' && item.instituteId) return false;
      if (inst && inst !== '__DIRECT__' && item.instituteId !== inst) return false;
      if (cand && item.candidateId !== cand) return false;
      if (rnd && item.round !== rnd) return false;
      if (st && item.status !== st) return false;
      if (q) {
        const hay = `${item.candidateName} ${item.company} ${item.role} ${item.round} ${item.notes || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  });

  readonly uniqueCandidatesCount = computed(
    () => new Set(this.filtered().map((i) => i.candidateId)).size
  );

  readonly recentCompaniesForSelected = computed(() => {
    const cid = this.fCandidateId();
    if (!cid) return [];
    const seen = new Set<string>();
    return this.store
      .applications()
      .filter((a) => a.candidate_id === cid && a.company)
      .filter((a) => {
        const k = `${a.company.toLowerCase()}::${a.title.toLowerCase()}`;
        if (seen.has(k)) return false;
        seen.add(k);
        return true;
      })
      .slice(0, 5);
  });

  countByStatus(list: string[]): number {
    return this.filtered().filter((i) => list.includes(i.status)).length;
  }

  formatStatus(st: string): string {
    return st.replace(/_/g, ' ');
  }

  openAddModal(): void {
    this.editingId.set(null);
    const defaultCand = this.store.isPersonalUser()
      ? this.store.personalCandidate()?.id || ''
      : this.filterCandidate() || this.store.students()[0]?.id || '';
    this.fCandidateId.set(defaultCand);
    this.fCompany.set('');
    this.fRole.set('');
    this.fSource.set('Naukri');
    this.fRound.set('Screening');
    this.fStatus.set('SCHEDULED');
    this.fDate.set(new Date().toISOString().slice(0, 10));
    this.fCtc.set('');
    this.fNotes.set('');
    this.modalOpen.set(true);
  }

  openEditModal(item: CandidateInterview): void {
    this.editingId.set(item.id);
    this.fCandidateId.set(item.candidateId);
    this.fCompany.set(item.company);
    this.fRole.set(item.role);
    this.fSource.set(item.source || 'Naukri');
    this.fRound.set(item.round || 'Screening');
    this.fStatus.set(item.status || 'SCHEDULED');
    this.fDate.set(item.interviewDate || '');
    this.fCtc.set(item.ctcOffered || '');
    this.fNotes.set(item.notes || '');
    this.modalOpen.set(true);
  }

  fillFromApplication(company: string, role: string, mod: string): void {
    this.fCompany.set(company);
    this.fRole.set(role);
    const m = (mod || '').toLowerCase();
    if (m.includes('naukri')) this.fSource.set('Naukri');
    else if (m.includes('greenhouse')) this.fSource.set('Greenhouse');
    else if (m.includes('lever')) this.fSource.set('Lever');
    else if (m.includes('global')) this.fSource.set('Global Search');
  }

  async saveModal(): Promise<void> {
    if (!this.fCompany().trim() || !this.fRole().trim()) return;
    this.saving.set(true);
    try {
      const id = this.editingId();
      if (id) {
        await this.store.updateInterview(id, {
          company: this.fCompany().trim(),
          role: this.fRole().trim(),
          source: this.fSource(),
          round: this.fRound(),
          status: this.fStatus(),
          interviewDate: this.fDate().trim(),
          ctcOffered: this.fCtc().trim(),
          notes: this.fNotes().trim(),
        });
      } else {
        if (!this.fCandidateId()) return;
        await this.store.createInterview({
          candidateId: this.fCandidateId(),
          company: this.fCompany().trim(),
          role: this.fRole().trim(),
          source: this.fSource(),
          round: this.fRound(),
          status: this.fStatus(),
          interviewDate: this.fDate().trim() || undefined,
          ctcOffered: this.fCtc().trim() || undefined,
          notes: this.fNotes().trim() || undefined,
        });
      }
      this.modalOpen.set(false);
    } catch (err) {
      this.store.showToast(err instanceof Error ? err.message : 'Could not save interview');
    } finally {
      this.saving.set(false);
    }
  }

  async quickUpdate(id: string, patch: { round?: string; status?: string }): Promise<void> {
    try {
      await this.store.updateInterview(id, patch);
    } catch (err) {
      this.store.showToast(err instanceof Error ? err.message : 'Update failed');
    }
  }

  async remove(item: CandidateInterview): Promise<void> {
    try {
      await this.store.deleteInterview(item.id);
    } catch (err) {
      this.store.showToast(err instanceof Error ? err.message : 'Delete failed');
    }
  }

  exportCsv(): void {
    const headers = ['Candidate', 'Organization', 'Company', 'Role', 'Source', 'Round', 'Status', 'Interview Date', 'CTC Offered', 'Notes'];
    const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const rows = this.filtered().map((i) =>
      [i.candidateName, i.instituteName || '', i.company, i.role, i.source, i.round, i.status, i.interviewDate || '', i.ctcOffered || '', i.notes || '']
        .map(esc)
        .join(',')
    );
    const csv = [headers.join(','), ...rows].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `interviews-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }
}

/**
 * ============================================================================
 * Reusable Portal Account Quota & Soft-Delete Audit Card
 * ============================================================================
 * Tracks up to 3 lifetime accounts per portal (`naukri`, `indeed`, `shine`)
 * per candidate (both B2B Institute and B2C Direct). Soft-deletes preserve
 * lifetime creation counts and surface blocked >3 attempts.
 * ============================================================================
 */

import { Component, EventEmitter, Input, OnChanges, OnInit, Output, effect, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { InstituteStore } from '@mfe/shared-api';

interface PortalAccountRow {
  id: string;
  portal: string;
  account_email: string;
  account_phone: string | null;
  status: 'ACTIVE' | 'DELETED';
  created_at: string;
  deleted_at: string | null;
}

interface PortalQuota {
  portal: string;
  maxAllowed: number;
  totalCreated: number;
  activeCount: number;
  deletedCount: number;
  remaining: number;
  blockedAttempts: number;
  limitReached: boolean;
}

@Component({
  selector: 'mfe-portal-quota-card',
  standalone: true,
  imports: [CommonModule, FormsModule],
  template: `
    <div class="quota-box">
      <div class="q-head">
        <div>
          <div class="q-title">
            <strong>{{ portalLabel() }} Account Quota (Lifetime Limit: {{ quota().totalCreated }} / {{ quota().maxAllowed }})</strong>
            <span class="badge" [class.badge-green]="!quota().limitReached" [class.badge-rose]="quota().limitReached">
              {{ quota().limitReached ? '3/3 LIMIT REACHED' : quota().remaining + ' remaining' }}
            </span>
            @if (quota().blockedAttempts > 0) {
              <span class="badge badge-rose">{{ quota().blockedAttempts }} blocked attempt(s)</span>
            }
          </div>
          <div class="muted" style="font-size:12px">
            Active: <strong>{{ quota().activeCount }}</strong> &middot;
            Deleted (still counted): <strong>{{ quota().deletedCount }}</strong> &middot;
            Deleting an account does not reset the 3-account lifetime cap.
          </div>
        </div>
        @if (!store.isPersonalUser() && store.students().length > 1) {
          <select class="q-sel" [ngModel]="activeCandidateId()" (ngModelChange)="onCandChange($event)">
            @for (s of store.students(); track s.id) {
              <option [value]="s.id">{{ s.locked_full_name }} ({{ s.email }})</option>
            }
          </select>
        }
      </div>

      <div class="mode-bar">
        <button
          type="button"
          class="mode-btn"
          [class.active]="mode() === 'existing'"
          (click)="setMode('existing')"
        >
          Connect Existing {{ portalLabel() }} Account
        </button>
        <button
          type="button"
          class="mode-btn"
          [class.active]="mode() === 'fresh'"
          (click)="setMode('fresh')"
        >
          Create Fresh {{ portalLabel() }} Account
        </button>
      </div>

      @if (activeCandidateId()) {
        @if (quota().limitReached) {
          <div class="q-err">
            Lifetime limit reached (3 / 3) for {{ portalLabel() }}. Deleting an account does not reset the cap — contact Super Admin for override.
          </div>
        }

        @if (errorMsg()) {
          <div class="q-err">{{ errorMsg() }}</div>
        }

        @if (accounts().length) {
          <div class="q-list">
            @for (a of accounts(); track a.id) {
              <div class="q-row" [class.deleted]="a.status === 'DELETED'">
                <div>
                  <strong>{{ a.account_email }}</strong>
                  @if (a.account_phone) { <span class="muted"> &middot; {{ a.account_phone }}</span> }
                  <span class="badge" style="margin-left:6px" [class.badge-green]="a.status === 'ACTIVE'" [class.badge-slate]="a.status === 'DELETED'">
                    {{ a.status }}
                  </span>
                  <div class="muted" style="font-size:11px">
                    Created {{ a.created_at | date: 'short' }}
                    @if (a.deleted_at) { &middot; Deleted {{ a.deleted_at | date: 'short' }} }
                  </div>
                </div>
                @if (a.status === 'ACTIVE') {
                  <button type="button" class="btn btn-sm btn-del" [disabled]="busy()" (click)="softDelete(a.id)">
                    Delete
                  </button>
                } @else {
                  <span class="muted" style="font-size:11px;font-weight:700">Counted in 3/3</span>
                }
              </div>
            }
          </div>
        }
      } @else {
        <div class="muted" style="font-size:12px">Enroll or select a candidate to track {{ portalLabel() }} accounts.</div>
      }
    </div>
  `,
  styles: [`
    .quota-box { border: 1px solid rgba(0, 113, 227, 0.22); background: rgba(248, 250, 252, 0.92); border-radius: 12px; padding: 12px 14px; margin-bottom: 14px; display: flex; flex-direction: column; gap: 10px; }
    .q-head { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 10px; }
    .q-title { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; font-size: 13px; color: #0f172a; margin-bottom: 2px; }
    .mode-bar { display: inline-flex; border: 1px solid #cbd5e1; border-radius: 9px; overflow: hidden; align-self: flex-start; background: #fff; }
    .mode-btn { border: none; background: transparent; color: #475569; padding: 6px 13px; font-size: 12px; font-weight: 700; cursor: pointer; font-family: inherit; transition: all 140ms ease; }
    .mode-btn.active { background: #0071e3; color: #fff; }
    .q-sel { max-width: 240px; height: 32px !important; font-size: 12px !important; }
    .q-err { background: #fef2f2; border: 1px solid #fecaca; color: #b91c1c; border-radius: 8px; padding: 7px 10px; font-size: 12px; font-weight: 600; }
    .q-list { display: flex; flex-direction: column; gap: 6px; }
    .q-row { display: flex; justify-content: space-between; align-items: center; gap: 10px; background: #fff; border: 1px solid #e2e8f0; border-radius: 8px; padding: 8px 11px; font-size: 12.5px; }
    .q-row.deleted { opacity: 0.65; background: #f8fafc; }
    .btn-del { border-color: #fecaca; color: #dc2626; background: #fef2f2; }
  `],
})
export class PortalQuotaCardComponent implements OnInit, OnChanges {
  @Input() portal: 'naukri' | 'indeed' | 'shine' = 'naukri';
  @Input() candidateId = '';
  @Input() refreshKey = 0;
  @Input() set selectedMode(m: 'existing' | 'fresh' | undefined) {
    if (m && m !== this.mode()) this.mode.set(m);
  }
  @Output() modeChange = new EventEmitter<'existing' | 'fresh'>();

  readonly store = inject(InstituteStore);
  readonly mode = signal<'existing' | 'fresh'>('existing');
  readonly activeCandidateId = signal('');

  setMode(m: 'existing' | 'fresh'): void {
    this.mode.set(m);
    this.errorMsg.set(null);
    this.modeChange.emit(m);
  }
  readonly accounts = signal<PortalAccountRow[]>([]);
  readonly quota = signal<PortalQuota>({
    portal: 'naukri',
    maxAllowed: 3,
    totalCreated: 0,
    activeCount: 0,
    deletedCount: 0,
    remaining: 3,
    blockedAttempts: 0,
    limitReached: false,
  });
  readonly busy = signal(false);
  readonly errorMsg = signal<string | null>(null);

  constructor() {
    // Automatically bind once store.students() or store.personalCandidate() finishes loading
    effect(() => {
      const students = this.store.students();
      const personal = this.store.personalCandidate();
      const fallback = this.store.isPersonalUser() ? personal?.id || '' : students[0]?.id || '';
      const desired = this.candidateId || this.activeCandidateId() || fallback;
      if (desired && desired !== this.activeCandidateId()) {
        this.activeCandidateId.set(desired);
        void this.loadQuota(desired);
      }
    });
  }

  portalLabel(): string {
    return this.portal === 'indeed' ? 'Indeed' : this.portal === 'shine' ? 'Shine' : 'Naukri';
  }

  ngOnInit(): void {
    this.syncCandidateAndLoad();
  }

  ngOnChanges(): void {
    this.syncCandidateAndLoad();
  }

  private syncCandidateAndLoad(): void {
    const cid =
      this.candidateId ||
      (this.store.isPersonalUser() ? this.store.personalCandidate()?.id || '' : this.store.students()[0]?.id || '');
    this.activeCandidateId.set(cid);
    if (cid) void this.loadQuota(cid);
  }

  onCandChange(cid: string): void {
    this.activeCandidateId.set(cid);
    this.errorMsg.set(null);
    if (cid) void this.loadQuota(cid);
  }

  async loadQuota(cid: string): Promise<void> {
    try {
      const res = await this.store.api<{ accounts: PortalAccountRow[]; quota: PortalQuota }>(
        `/api/portal-accounts/${this.portal}?candidateId=${encodeURIComponent(cid)}`
      );
      if (res?.quota) this.quota.set(res.quota);
      if (Array.isArray(res?.accounts)) this.accounts.set(res.accounts);
    } catch {
      // Non-fatal
    }
  }

  async softDelete(id: string): Promise<void> {
    this.busy.set(true);
    this.errorMsg.set(null);
    try {
      const res = await this.store.api<{ accounts: PortalAccountRow[]; quota: PortalQuota }>(
        `/api/portal-accounts/${encodeURIComponent(id)}`,
        { method: 'DELETE' }
      );
      if (res?.quota) this.quota.set(res.quota);
      if (Array.isArray(res?.accounts)) this.accounts.set(res.accounts);
      this.store.showToast(`${this.portalLabel()} account deleted (lifetime count remains ${res.quota.totalCreated}/3).`);
    } catch (err) {
      this.errorMsg.set(err instanceof Error ? err.message : 'Delete failed.');
    } finally {
      this.busy.set(false);
    }
  }
}

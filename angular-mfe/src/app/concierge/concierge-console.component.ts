import { CommonModule } from '@angular/common';
import { Component, OnInit, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';

interface ConciergeAssignment {
  id: string;
  candidate_id: string;
  candidate_email?: string;
  status: string;
  alias_email: string | null;
  consent_accepted_at: string | null;
  consent_revoked_at: string | null;
  daily_target_apps: number;
  weekly_actions?: number;
}

@Component({
  selector: 'app-concierge-console',
  standalone: true,
  imports: [CommonModule, FormsModule],
  template: `
    <div class="cc-page">
      <header class="cc-head">
        <div>
          <span class="cc-badge">Isolated Operator Queue</span>
          <h1>Concierge Workspace</h1>
          <p class="cc-sub">
            Only candidates explicitly assigned to you with active consent appear here. Every action is audit-logged.
          </p>
        </div>
        <button type="button" class="cc-btn-ghost" (click)="loadAssignments()">Refresh</button>
      </header>

      <p class="cc-err" *ngIf="errMsg()">{{ errMsg() }}</p>
      <p class="cc-ok" *ngIf="okMsg()">{{ okMsg() }}</p>

      <div class="cc-empty" *ngIf="assignments().length === 0">No active concierge assignments yet.</div>

      <article class="cc-card" *ngFor="let a of assignments()">
        <div class="cc-row">
          <div>
            <h3>{{ a.candidate_email || a.candidate_id }}</h3>
            <div class="cc-meta">
              <span>Status: <strong>{{ a.status }}</strong></span>
              <span *ngIf="a.alias_email">· Alias: <code>{{ a.alias_email }}</code></span>
              <span>· Daily Target: {{ a.daily_target_apps }}/day</span>
              <span>· Last 7d Logged: {{ a.weekly_actions ?? 0 }}</span>
            </div>
          </div>
          <span class="cc-pill" [class.ok]="a.consent_accepted_at && !a.consent_revoked_at">
            {{ a.consent_accepted_at && !a.consent_revoked_at ? 'Consent Active' : 'Awaiting Consent' }}
          </span>
        </div>

        <div class="cc-log-form" *ngIf="a.consent_accepted_at && !a.consent_revoked_at">
          <input type="text" [(ngModel)]="actionText" placeholder="Action (e.g. submitted_application)" />
          <input type="text" [(ngModel)]="portalText" placeholder="Portal (e.g. company_direct)" />
          <input type="text" [(ngModel)]="jobRefText" placeholder="Job ref / company" />
          <button type="button" class="cc-btn-primary" (click)="logAction(a.id)">Log Action</button>
        </div>
      </article>
    </div>
  `,
  styles: [`
    .cc-page { max-width: 960px; margin: 0 auto; padding: 24px 20px 64px; color: var(--brand-navy, #0f172a); }
    .cc-head { display: flex; justify-content: space-between; align-items: flex-end; gap: 12px; margin-bottom: 20px; }
    .cc-badge { display: inline-block; padding: 4px 10px; border-radius: 999px; font-size: 12px; font-weight: 600; background: var(--brand-primary-soft, #e0f2fe); color: var(--brand-primary-ink, #0c4a6e); margin-bottom: 6px; }
    .cc-head h1 { margin: 0 0 4px; font-size: 24px; }
    .cc-sub { margin: 0; font-size: 14px; color: #475569; }
    .cc-card { background: var(--surface-card, #fff); border: 1px solid #e2e8f0; border-radius: 12px; padding: 16px; margin-bottom: 12px; }
    .cc-row { display: flex; justify-content: space-between; align-items: center; gap: 12px; flex-wrap: wrap; }
    .cc-row h3 { margin: 0 0 4px; font-size: 16px; }
    .cc-meta { display: flex; gap: 8px; flex-wrap: wrap; font-size: 13px; color: #475569; }
    .cc-pill { padding: 4px 10px; border-radius: 999px; font-size: 12px; font-weight: 700; background: #fef3c7; color: #92400e; }
    .cc-pill.ok { background: #dcfce7; color: #166534; }
    .cc-log-form { display: grid; grid-template-columns: repeat(auto-fit, minmax(160px, 1fr)); gap: 8px; margin-top: 12px; padding-top: 12px; border-top: 1px solid #f1f5f9; }
    .cc-log-form input { padding: 8px 10px; border: 1px solid #cbd5e1; border-radius: 8px; font-size: 13px; }
    .cc-btn-primary { padding: 9px 14px; border: none; border-radius: 8px; background: var(--brand-primary, #0284c7); color: #fff; font-weight: 600; cursor: pointer; min-height: 40px; }
    .cc-btn-ghost { padding: 8px 14px; border: 1px solid #cbd5e1; border-radius: 8px; background: #fff; font-weight: 600; cursor: pointer; min-height: 40px; }
    .cc-err { color: #be123c; font-weight: 600; font-size: 13px; }
    .cc-ok { color: #047857; font-weight: 600; font-size: 13px; }
    .cc-empty { color: #64748b; font-size: 14px; }
  `],
})
export class ConciergeConsoleComponent implements OnInit {
  assignments = signal<ConciergeAssignment[]>([]);
  errMsg = signal('');
  okMsg = signal('');
  actionText = '';
  portalText = '';
  jobRefText = '';

  ngOnInit(): void {
    void this.loadAssignments();
  }

  async loadAssignments(): Promise<void> {
    this.errMsg.set('');
    try {
      const resp = await fetch('/api/v1/concierge/assignments', { credentials: 'include' });
      const data = await resp.json();
      if (!resp.ok) {
        this.errMsg.set(data.error || 'Could not load concierge assignments');
        return;
      }
      this.assignments.set(data.assignments || []);
    } catch {
      this.errMsg.set('Network error loading concierge assignments.');
    }
  }

  async logAction(assignmentId: string): Promise<void> {
    this.errMsg.set('');
    this.okMsg.set('');
    if (!this.actionText.trim()) {
      this.errMsg.set('Enter an action description first.');
      return;
    }
    try {
      const resp = await fetch(`/api/v1/concierge/assignments/${encodeURIComponent(assignmentId)}/log`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: this.actionText.trim(),
          portal: this.portalText.trim(),
          jobRef: this.jobRefText.trim(),
        }),
      });
      const data = await resp.json();
      if (!resp.ok) {
        this.errMsg.set(data.error || 'Could not log action');
        return;
      }
      this.actionText = '';
      this.portalText = '';
      this.jobRefText = '';
      this.okMsg.set('Activity logged.');
      await this.loadAssignments();
    } catch {
      this.errMsg.set('Network error logging action.');
    }
  }
}

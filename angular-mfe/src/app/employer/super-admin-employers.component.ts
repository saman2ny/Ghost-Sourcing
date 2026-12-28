/**
 * ============================================================================
 * Super Admin — Employer Governance & Verification (`super-admin-employers.component.ts`)
 * ============================================================================
 * Lets Super Admin inspect all self-serve & provisioned Employers, verify or
 * suspend employer accounts, and provision Verified Employer logins directly.
 * ============================================================================
 */

import { Component, OnInit, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { InstituteStore } from '@mfe/shared-api';

interface AdminEmployerRow {
  id: string;
  company_name: string;
  work_email: string;
  company_domain: string;
  contact_name: string;
  city: string;
  industry: string;
  company_size: string;
  verification_status: 'VERIFIED' | 'PENDING_VERIFICATION' | 'SUSPENDED';
  domain_trust_tier: 'CORPORATE' | 'PERSONAL_REVIEW';
  openJobsCount: number;
  interviewsCount: number;
  hiredCount: number;
  created_at: string;
}

@Component({
  selector: 'as-super-admin-employers',
  standalone: true,
  imports: [CommonModule, FormsModule],
  template: `
    <div class="stack">
      <section class="saas-card stack">
        <div class="head">
          <div>
            <h2>Employers &amp; Hiring Partners ({{ employers().length }})</h2>
            <p class="muted">Self-serve &amp; provisioned corporate employers accessing JobScout's verified talent pool.</p>
          </div>
          <button type="button" class="btn btn-sm" (click)="load()">Refresh</button>
        </div>

        <form class="create-box" (ngSubmit)="createEmployer()">
          <div class="sec-hdr">Provision Verified Employer Login</div>
          <div class="grid-4">
            <input type="text" name="cName" placeholder="Company Name *" [ngModel]="companyName()" (ngModelChange)="companyName.set($event)" required />
            <input type="text" name="ctName" placeholder="Hiring Manager Name *" [ngModel]="contactName()" (ngModelChange)="contactName.set($event)" required />
            <input type="email" name="wEmail" placeholder="Work Email *" [ngModel]="workEmail()" (ngModelChange)="workEmail.set($event)" required />
            <input type="text" name="cCity" placeholder="City (e.g. Bengaluru)" [ngModel]="city()" (ngModelChange)="city.set($event)" />
          </div>
          <div class="btn-row">
            <button type="submit" class="btn btn-sm btn-accent" [disabled]="creating()">
              {{ creating() ? 'Provisioning…' : '+ Create Verified Employer' }}
            </button>
            @if (lastCreds()) {
              <span class="cred-pill">
                Created: <strong>{{ lastCreds()!.email }}</strong> / <code>{{ lastCreds()!.password }}</code>
              </span>
            }
          </div>
        </form>

        <div class="list-stack">
          @for (e of employers(); track e.id) {
            <div class="emp-row">
              <div>
                <div class="title-row">
                  <strong>{{ e.company_name }}</strong>
                  <span class="badge" [class.badge-green]="e.verification_status === 'VERIFIED'" [class.badge-amber]="e.verification_status === 'PENDING_VERIFICATION'" [class.badge-rose]="e.verification_status === 'SUSPENDED'">
                    {{ e.verification_status }}
                  </span>
                  <span class="badge badge-slate">{{ e.domain_trust_tier }}</span>
                </div>
                <div class="muted" style="font-size:12px;margin-top:3px">
                  {{ e.contact_name }} &middot; {{ e.work_email }} &middot; {{ e.city }} &middot;
                  Open Jobs: <strong>{{ e.openJobsCount }}</strong> &middot;
                  Interviews: <strong>{{ e.interviewsCount }}</strong> &middot;
                  Hired: <strong>{{ e.hiredCount }}</strong>
                </div>
              </div>
              <div class="btn-row">
                @if (e.verification_status !== 'VERIFIED') {
                  <button type="button" class="btn btn-sm btn-accent" (click)="setStatus(e.id, 'VERIFIED')">Verify</button>
                }
                @if (e.verification_status !== 'SUSPENDED') {
                  <button type="button" class="btn btn-sm btn-danger" (click)="setStatus(e.id, 'SUSPENDED')">Suspend</button>
                }
              </div>
            </div>
          } @empty {
            <div class="muted" style="padding:20px;text-align:center">No employers registered yet.</div>
          }
        </div>
      </section>
    </div>
  `,
  styles: [`
    .stack { display: flex; flex-direction: column; gap: 14px; }
    .head { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 10px; }
    .head h2 { margin: 0; font-size: 16px; color: #0f172a; }
    .head p { margin: 3px 0 0; font-size: 12.5px; }
    .create-box { background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 10px; padding: 12px 14px; display: flex; flex-direction: column; gap: 10px; }
    .sec-hdr { font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.05em; color: #64748b; }
    .grid-4 { display: grid; grid-template-columns: repeat(auto-fit, minmax(170px, 1fr)); gap: 8px; }
    .grid-4 input { padding: 8px 10px; border: 1px solid #cbd5e1; border-radius: 8px; font-size: 13px; background: #fff; }
    .btn-row { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
    .cred-pill { font-size: 12px; background: #ecfdf5; border: 1px solid #a7f3d0; color: #065f46; padding: 4px 10px; border-radius: 8px; }
    .list-stack { display: flex; flex-direction: column; gap: 8px; }
    .emp-row { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 10px; border: 1px solid #e2e8f0; border-radius: 10px; padding: 12px 14px; background: #fff; }
    .title-row { display: flex; flex-wrap: wrap; align-items: center; gap: 7px; }
  `],
})
export class SuperAdminEmployersComponent implements OnInit {
  readonly store = inject(InstituteStore);
  readonly employers = signal<AdminEmployerRow[]>([]);
  readonly companyName = signal('');
  readonly contactName = signal('');
  readonly workEmail = signal('');
  readonly city = signal('Bengaluru');
  readonly creating = signal(false);
  readonly lastCreds = signal<{ email: string; password: string } | null>(null);

  ngOnInit(): void {
    void this.load();
  }

  async load(): Promise<void> {
    try {
      const res = await this.store.api<{ employers: AdminEmployerRow[] }>('/api/employer/admin/list');
      this.employers.set(res.employers || []);
    } catch {
      // Non-fatal
    }
  }

  async createEmployer(): Promise<void> {
    if (!this.companyName().trim() || !this.contactName().trim() || !this.workEmail().trim()) return;
    this.creating.set(true);
    try {
      const res = await this.store.api<{ credentials: { email: string; password: string } }>('/api/employer/admin/create', {
        method: 'POST',
        body: JSON.stringify({
          companyName: this.companyName(),
          contactName: this.contactName(),
          workEmail: this.workEmail(),
          city: this.city(),
        }),
      });
      this.lastCreds.set(res.credentials);
      this.companyName.set('');
      this.contactName.set('');
      this.workEmail.set('');
      this.store.showToast('Verified Employer provisioned!');
      await this.load();
    } catch (err) {
      this.store.showToast(err instanceof Error ? err.message : 'Failed to create employer');
    } finally {
      this.creating.set(false);
    }
  }

  async setStatus(id: string, verificationStatus: string): Promise<void> {
    await this.store.api(`/api/employer/admin/${id}/status`, {
      method: 'PATCH',
      body: JSON.stringify({ verificationStatus }),
    });
    this.store.showToast(`Employer marked ${verificationStatus}.`);
    await this.load();
  }
}

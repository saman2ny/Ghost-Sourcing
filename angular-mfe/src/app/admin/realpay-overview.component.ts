import { Component, OnInit, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';

interface OverviewSummary {
  b2cCount: number;
  instituteCount: number;
  instituteAdminCount: number;
  instituteCandidateCount: number;
  b2cMrrInr: number;
  b2cMrrUsd: number;
  instMrrInr: number;
  instMrrUsd: number;
  dailySaves: number;
  monthlyAutoApplies: number;
  monthlyTailors: number;
  linkedinCopilotItems: number;
  pausedChallenges: number;
  mutualMatches: number;
  mcpCreditsConsumed: number;
}

interface AccountRow {
  userId: string;
  tenantId: string;
  label: string;
  email: string;
  orgName: string;
  account_type: 'b2c' | 'institute_candidate' | 'institute_admin';
  market_scope: string;
  plan_code: string;
  seat_limit: number | null;
  enabled_portals: string[];
  status: string;
}

interface PlanOption {
  code: string;
  display_name: string;
  audience: string;
  market_scope: string;
  max_seats: number | null;
}

@Component({
  selector: 'js-admin-realpay-overview',
  standalone: true,
  imports: [CommonModule, FormsModule],
  template: `
    <div class="ov-wrap">
      <div class="ov-head">
        <div>
          <span class="badge badge-blue">SUPER ADMIN &middot; PLAN &amp; MODULE CONTROL</span>
          <h1>RealPay &amp; Subscriptions Overview</h1>
          <p class="muted">Assign paid B2C / Institute plans, adjust seat quotas (up to 10,000+ seats), and monitor usage with paginated tables.</p>
        </div>
        <div class="ov-filters">
          <input
            type="search"
            placeholder="Search email or institute..."
            [ngModel]="search()"
            (ngModelChange)="search.set($event); page.set(1); load()"
            style="min-width:190px"
          />
          <select [ngModel]="accountType()" (ngModelChange)="accountType.set($event); page.set(1); load()" aria-label="Filter account type">
            <option value="all">All Account Types</option>
            <option value="b2c">B2C Direct</option>
            <option value="institute_candidate">Institute Candidates</option>
            <option value="institute_admin">Institute Admins</option>
          </select>
          <select [ngModel]="market()" (ngModelChange)="market.set($event); page.set(1); load()" aria-label="Filter market scope">
            <option value="all">All Markets</option>
            <option value="india">India Track</option>
            <option value="global">Global Track</option>
          </select>
          <button type="button" class="btn btn-accent" (click)="load()">Refresh</button>
        </div>
      </div>

      @if (notice()) {
        <div style="background:var(--brand-primary-soft,#e0f2fe);color:var(--brand-primary-ink,#075985);padding:10px 14px;border-radius:10px;font-size:13px;font-weight:600">
          {{ notice() }}
        </div>
      }

      <div style="display:flex;gap:8px;flex-wrap:wrap;border-bottom:1px solid var(--border-subtle,#dbe2ec);padding-bottom:10px">
        <button type="button" class="btn btn-sm" [class.btn-accent]="activeTab() === 'overview'" (click)="activeTab.set('overview')">Overview</button>
        <button type="button" class="btn btn-sm" [class.btn-accent]="activeTab() === 'usage'" (click)="activeTab.set('usage')">Usage &amp; Limits ({{ totalFiltered() }})</button>
        <button type="button" class="btn btn-sm" [class.btn-accent]="activeTab() === 'health'" (click)="activeTab.set('health'); loadHealth()">Data Health &amp; Moderation</button>
      </div>

      @if (activeTab() === 'overview' && summary(); as s) {
        <div class="kpi-grid">
          <div class="saas-card kpi">
            <span class="muted">B2C Direct Users</span>
            <strong>{{ s.b2cCount }}</strong>
            <span class="sub">MRR: &#8377;{{ s.b2cMrrInr.toLocaleString('en-IN') }} &middot; \${{ s.b2cMrrUsd }}</span>
          </div>
          <div class="saas-card kpi">
            <span class="muted">Institutes &amp; Seats</span>
            <strong>{{ s.instituteCount }} orgs &middot; {{ s.instituteCandidateCount }} seats</strong>
            <span class="sub">MRR: &#8377;{{ s.instMrrInr.toLocaleString('en-IN') }} &middot; \${{ s.instMrrUsd }}</span>
          </div>
          <div class="saas-card kpi">
            <span class="muted">Automation &amp; Co-Pilot</span>
            <strong>{{ s.dailySaves }} saves &middot; {{ s.monthlyAutoApplies }} applies</strong>
            <span class="sub">LinkedIn Co-Pilot: {{ s.linkedinCopilotItems }} &middot; Paused CAPTCHA: {{ s.pausedChallenges }}</span>
          </div>
          <div class="saas-card kpi">
            <span class="muted">Matches &amp; MCP Credits</span>
            <strong>{{ s.mutualMatches }} matches</strong>
            <span class="sub">MCP credits used: {{ s.mcpCreditsConsumed }}</span>
          </div>
        </div>
      }

      @if (activeTab() === 'usage') {
      <div class="saas-card">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px;flex-wrap:wrap;gap:8px">
          <h3 style="margin:0;font-size:15px">Accounts &amp; Subscriptions ({{ totalFiltered() }} total &middot; Page {{ page() }} / {{ totalPages() }})</h3>
          <div style="display:flex;gap:6px">
            <button type="button" class="btn btn-sm" [disabled]="page() <= 1" (click)="page.set(page() - 1); load()">&larr; Prev</button>
            <button type="button" class="btn btn-sm" [disabled]="page() >= totalPages()" (click)="page.set(page() + 1); load()">Next &rarr;</button>
          </div>
        </div>
        <div style="overflow-x:auto">
          <table class="ov-table">
            <thead>
              <tr>
                <th>User / Org</th>
                <th>Account Type</th>
                <th>Market</th>
                <th>Plan &amp; Seats</th>
                <th>Enabled Portals</th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody>
              @for (a of accounts(); track a.userId) {
                <tr>
                  <td>
                    <strong>{{ a.label }}</strong>
                    <div class="muted">{{ a.orgName }}</div>
                  </td>
                  <td>
                    <span class="badge" [class.badge-blue]="a.account_type === 'b2c'" [class.badge-green]="a.account_type === 'institute_candidate'" [class.badge-slate]="a.account_type === 'institute_admin'">
                      {{ a.account_type }}
                    </span>
                  </td>
                  <td>{{ a.market_scope }}</td>
                  <td>
                    <code>{{ a.plan_code }}</code>
                    @if (a.seat_limit) { <div class="muted">{{ a.seat_limit }} seats</div> }
                  </td>
                  <td>{{ a.enabled_portals.join(', ') }}</td>
                  <td>
                    <button type="button" class="btn btn-sm btn-accent" (click)="openAssign(a)">Assign Plan</button>
                  </td>
                </tr>
              }
            </tbody>
          </table>
        </div>
      </div>
      }

      @if (activeTab() === 'health' && dataHealth(); as dh) {
        <div class="kpi-grid">
          <div class="saas-card kpi">
            <span class="muted">Global Geography</span>
            <strong>{{ dh.counts['geoCountries'] }} countries</strong>
            <span class="sub">{{ dh.counts['geoCities'] }} cities &middot; {{ dh.counts['geoAliases'] }} aliases</span>
          </div>
          <div class="saas-card kpi">
            <span class="muted">Email Domain &amp; FX Cache</span>
            <strong>{{ dh.counts['emailDomains'] }} domains</strong>
            <span class="sub">{{ dh.counts['fxRates'] }} FX rate pairs cached</span>
          </div>
          <div class="saas-card kpi">
            <span class="muted">Moderation Queue</span>
            <strong>{{ dh.counts['pendingTakedowns'] }} takedowns</strong>
            <span class="sub">{{ dh.counts['pendingIntakes'] }} recruiter intake drafts pending</span>
          </div>
        </div>
      }

      @if (editing(); as target) {
        <div class="modal-bg" (click)="editing.set(null)">
          <div class="saas-card modal-card" (click)="$event.stopPropagation()">
            <h3 style="margin:0 0 6px">Assign Plan &amp; Seats</h3>
            <p class="muted" style="margin:0 0 14px">{{ target.label }} ({{ target.orgName }})</p>
            <div style="display:flex;flex-direction:column;gap:12px">
              <label class="field">
                <span>Select Plan (auto-updates portals &amp; monthly caps)</span>
                <select [(ngModel)]="assignPlanCode">
                  @for (p of availablePlans(); track p.code) {
                    <option [value]="p.code">{{ p.display_name }} ({{ p.code }} &middot; {{ p.market_scope }})</option>
                  }
                </select>
              </label>
              <label class="field">
                <span>Seat Limit (for Institutes, up to 10,000)</span>
                <input type="number" min="1" max="10000" [(ngModel)]="assignSeats" placeholder="e.g. 1000" />
              </label>
              <div style="display:flex;gap:8px;justify-content:flex-end;margin-top:6px">
                <button type="button" class="btn" (click)="editing.set(null)">Cancel</button>
                <button type="button" class="btn btn-accent" (click)="saveAssign()">Save &amp; Apply Instantly</button>
              </div>
            </div>
          </div>
        </div>
      }
    </div>
  `,
  styles: [`
    .ov-wrap { display: flex; flex-direction: column; gap: 16px; }
    .ov-head { display: flex; justify-content: space-between; align-items: flex-end; gap: 12px; flex-wrap: wrap; }
    .ov-head h1 { margin: 6px 0 4px; font-size: 22px; color: var(--brand-navy, #0f172a); }
    .ov-filters { display: flex; gap: 8px; flex-wrap: wrap; }
    .kpi-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 12px; }
    .kpi { display: flex; flex-direction: column; gap: 4px; }
    .kpi strong { font-size: 20px; color: var(--brand-navy, #0f172a); }
    .kpi .sub { font-size: 12px; color: var(--brand-primary-ink, #075985); }
    .ov-table { width: 100%; border-collapse: collapse; font-size: 13px; }
    .ov-table th, .ov-table td { text-align: left; padding: 10px 12px; border-bottom: 1px solid var(--border-subtle, #dbe2ec); }
    .ov-table th { font-size: 11.5px; text-transform: uppercase; color: var(--text-muted, #64748b); }
    .modal-bg { position: fixed; inset: 0; background: rgba(15, 23, 42, 0.45); display: grid; place-items: center; z-index: 950; padding: 16px; }
    .modal-card { max-width: 440px; width: 100%; }
    .field { display: flex; flex-direction: column; gap: 4px; font-size: 12.5px; font-weight: 600; }
  `],
})
export class AdminRealpayOverviewComponent implements OnInit {
  readonly summary = signal<OverviewSummary | null>(null);
  readonly accounts = signal<AccountRow[]>([]);
  readonly availablePlans = signal<PlanOption[]>([]);
  readonly accountType = signal('all');
  readonly market = signal('all');
  readonly search = signal('');
  readonly page = signal(1);
  readonly totalPages = signal(1);
  readonly totalFiltered = signal(0);
  readonly editing = signal<AccountRow | null>(null);
  readonly notice = signal<string | null>(null);
  readonly activeTab = signal<'overview' | 'usage' | 'health'>('overview');
  readonly dataHealth = signal<{ counts: Record<string, number> } | null>(null);

  assignPlanCode = 'institute_starter_in';
  assignSeats: number | null = 25;

  ngOnInit(): void {
    void this.load();
  }

  async load(): Promise<void> {
    const r = await fetch(
      `/api/v1/admin/realpay-overview?accountType=${encodeURIComponent(this.accountType())}&market=${encodeURIComponent(this.market())}&q=${encodeURIComponent(this.search())}&page=${this.page()}&limit=50`,
      { credentials: 'include' }
    );
    if (!r.ok) return;
    const d = await r.json();
    this.summary.set(d.summary || null);
    this.accounts.set(Array.isArray(d.accounts) ? d.accounts : []);
    this.availablePlans.set(Array.isArray(d.availablePlans) ? d.availablePlans : []);
    this.totalPages.set(Number(d.pagination?.totalPages || 1));
    this.totalFiltered.set(Number(d.pagination?.totalFiltered || 0));
  }

  async loadHealth(): Promise<void> {
    const r = await fetch('/api/v1/admin/data-health', { credentials: 'include' });
    if (!r.ok) return;
    const d = await r.json();
    this.dataHealth.set(d);
  }

  openAssign(row: AccountRow): void {
    this.editing.set(row);
    this.assignPlanCode = row.plan_code !== 'unassigned' ? row.plan_code : (row.account_type === 'b2c' ? 'individual_pro_in' : 'institute_starter_in');
    this.assignSeats = row.seat_limit || (row.account_type === 'b2c' ? 1 : 25);
  }

  async saveAssign(): Promise<void> {
    const target = this.editing();
    if (!target) return;
    const r = await fetch('/api/v1/admin/assign-plan', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({
        tenantId: target.tenantId,
        userId: target.account_type === 'b2c' ? target.userId : null,
        planCode: this.assignPlanCode,
        seatLimit: this.assignSeats,
      }),
    });
    if (r.ok) {
      this.notice.set(`Assigned ${this.assignPlanCode} (${this.assignSeats || 'default'} seats) to ${target.label}.`);
      this.editing.set(null);
      await this.load();
    }
  }
}

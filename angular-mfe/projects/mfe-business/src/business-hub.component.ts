/**
 * ============================================================================
 * Micro-Frontend: `@mfe/business` (`business-hub.component.ts`)
 * ============================================================================
 * Route-driven standalone component serving Super Admin gated Business Modules:
 *   1. Employer Outreach & Shareable Shortlist Packets (`/outreach`)
 *   2. Batches & Placement Outcomes (`/batches`)
 *   3. AI Interview Prep & Readiness (`/prep`)
 *   4. Billing, Credits & Invoice Ledger (`/billing`)
 *   5. Offers & Placement Fee Tracker (`/offers`)
 *   6. Team & Permissions (`/team`)
 *   7. Candidate Alerts Hub (`/alerts`)
 *   8. White-Label & Branding (`/branding`)
 * ============================================================================
 */

import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute } from '@angular/router';
import { FeatureKey, InstituteStore } from '@mfe/shared-api';
import {
  AlertLog,
  AlertRule,
  BatchRecord,
  BillingLedgerEntry,
  OfferRecord,
  OrgBranding,
  PrepSession,
  TeamMember,
} from './business.api';

type BizModuleRoute =
  | 'batches'
  | 'prep'
  | 'billing'
  | 'offers'
  | 'team'
  | 'alerts'
  | 'branding';

const ROUTE_TO_FEATURE: Record<BizModuleRoute, FeatureKey> = {
  batches: 'batches_outcomes',
  prep: 'ai_interview_prep',
  billing: 'billing_credits',
  offers: 'offers_fees',
  team: 'team_permissions',
  alerts: 'candidate_alerts',
  branding: 'white_label',
};

@Component({
  selector: 'mfe-business-hub',
  standalone: true,
  imports: [CommonModule, FormsModule],
  template: `
    @if (!isEnabled()) {
      <section class="saas-card locked-card">
        <h2>Module Not Enabled</h2>
        <p class="muted">
          This module is currently disabled for your organization plan ({{ store.institutePlanTier() }}).
          Ask Platform Super Admin to enable it in <strong>Super Admin &rsaquo; Feature Matrix</strong>.
        </p>
      </section>
    } @else {
      <!-- ================================================================ -->
      <!-- 1. BATCHES & PLACEMENT OUTCOMES                                  -->
      <!-- ================================================================ -->
      @if (activeModule() === 'batches') {
        <section class="saas-card stack">
          <div class="head">
            <div>
              <h2>Batches &amp; Placement Outcomes</h2>
              <p class="muted">Track cohort placement rate, average CTC, and export placement reports.</p>
            </div>
            <button type="button" class="btn btn-sm" [disabled]="!batchList().length" (click)="exportBatchesCsv()">Export CSV</button>
          </div>

          <div class="kpi-grid">
            <div class="kpi-box"><div class="kpi-lbl">TOTAL BATCHES</div><div class="kpi-val">{{ batchList().length }}</div></div>
            <div class="kpi-box"><div class="kpi-lbl">ENROLLED</div><div class="kpi-val">{{ batchStats().enrolled }}</div></div>
            <div class="kpi-box"><div class="kpi-lbl">PLACED</div><div class="kpi-val green">{{ batchStats().placed }}</div></div>
            <div class="kpi-box"><div class="kpi-lbl">PLACEMENT RATE</div><div class="kpi-val blue">{{ batchStats().rate }}%</div></div>
          </div>

          <form class="form-grid" (ngSubmit)="createBatch()">
            <input type="text" name="bName" placeholder="Batch Name (e.g. Java Q1) *" [ngModel]="bName()" (ngModelChange)="bName.set($event)" required />
            <input type="text" name="bTrainer" placeholder="Trainer / Mentor" [ngModel]="bTrainer()" (ngModelChange)="bTrainer.set($event)" />
            <input type="text" name="bRole" placeholder="Target Role" [ngModel]="bRole()" (ngModelChange)="bRole.set($event)" />
            <input type="date" name="bDate" [ngModel]="bStartDate()" (ngModelChange)="bStartDate.set($event)" />
            <input type="number" name="bPlaced" min="0" placeholder="Placed Count" [ngModel]="bPlaced()" (ngModelChange)="bPlaced.set(+$event)" />
            <input type="number" name="bCtc" min="0" step="0.5" placeholder="Avg CTC (LPA)" [ngModel]="bCtc()" (ngModelChange)="bCtc.set(+$event)" />
            <button type="submit" class="btn btn-accent" [disabled]="busy()">+ Create Batch</button>
          </form>

          @if (store.students().length) {
            <div class="pick-row">
              <span class="muted lbl">Assign candidates:</span>
              @for (s of store.students().slice(0, 12); track s.id) {
                <button
                  type="button"
                  class="pill"
                  [class.pill-on]="bSelectedCands().includes(s.id)"
                  (click)="toggleCand(bSelectedCands, s.id)"
                >
                  {{ bSelectedCands().includes(s.id) ? '✓ ' : '+ ' }}{{ s.locked_full_name }}
                </button>
              }
            </div>
          }

          <div class="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Batch</th>
                  <th>Trainer</th>
                  <th>Target Role</th>
                  <th>Enrolled</th>
                  <th>Placed</th>
                  <th>Avg CTC</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                @for (b of batchList(); track b.id) {
                  <tr>
                    <td><strong>{{ b.name }}</strong><div class="muted sub">{{ b.startDate || 'Active' }}</div></td>
                    <td>{{ b.trainer || '—' }}</td>
                    <td>{{ b.targetRole || '—' }}</td>
                    <td>{{ b.candidateIds.length }}</td>
                    <td><span class="badge badge-green">{{ b.placedCount }}</span></td>
                    <td>{{ b.avgCtcLpa ? b.avgCtcLpa + ' LPA' : '—' }}</td>
                    <td><button type="button" class="btn btn-sm" (click)="deleteBatch(b.id)">Remove</button></td>
                  </tr>
                } @empty {
                  <tr><td colspan="7" class="muted empty">No batches created yet.</td></tr>
                }
              </tbody>
            </table>
          </div>
        </section>
      }

      <!-- ================================================================ -->
      <!-- 3. AI INTERVIEW PREP & READINESS                                 -->
      <!-- ================================================================ -->
      @if (activeModule() === 'prep') {
        <section class="saas-card stack">
          <div class="head">
            <div>
              <h2>AI Interview Prep &amp; Readiness</h2>
              <p class="muted">Generate role-specific technical and behavioral mock Q&amp;A packs per candidate.</p>
            </div>
          </div>

          <form class="form-grid" (ngSubmit)="generatePrep()">
            <select name="pCand" [ngModel]="pCandidateId()" (ngModelChange)="pCandidateId.set($event)">
              <option value="">Select Candidate</option>
              @for (s of store.students(); track s.id) {
                <option [value]="s.id">{{ s.locked_full_name }}</option>
              }
            </select>
            <input type="text" name="pRole" placeholder="Target Role *" [ngModel]="pRole()" (ngModelChange)="pRole.set($event)" required />
            <input type="text" name="pComp" placeholder="Target Company" [ngModel]="pCompany()" (ngModelChange)="pCompany.set($event)" />
            <button type="submit" class="btn btn-accent" [disabled]="busy()">
              {{ busy() ? 'Generating…' : 'Generate Prep Kit' }}
            </button>
          </form>

          <div class="card-list">
            @for (s of prepList(); track s.id) {
              <div class="sub-card">
                <div class="sub-head">
                  <div>
                    <strong>{{ s.candidateName }} &middot; {{ s.targetRole }}</strong>
                    <span class="muted"> ({{ s.company }})</span>
                  </div>
                  <div class="act-cell">
                    <span class="badge badge-green">{{ s.readinessScore }}% Ready</span>
                    <button type="button" class="btn btn-sm" (click)="deletePrep(s.id)">Remove</button>
                  </div>
                </div>
                <div class="qa-list">
                  @for (q of s.questions; track q.question) {
                    <div class="qa-item">
                      <span class="badge badge-slate">{{ q.category }}</span>
                      <div>
                        <strong>{{ q.question }}</strong>
                        <div class="muted sub">{{ q.tip }}</div>
                      </div>
                    </div>
                  }
                </div>
              </div>
            } @empty {
              <div class="muted empty">Generate a mock interview prep kit above to track candidate readiness.</div>
            }
          </div>
        </section>
      }

      <!-- ================================================================ -->
      <!-- 3. BILLING, CREDITS & INVOICE LEDGER                             -->
      <!-- ================================================================ -->
      @if (activeModule() === 'billing') {
        <section class="saas-card stack">
          <div class="head">
            <div>
              <h2>Billing, Seats &amp; Credits</h2>
              <p class="muted">Active plan entitlements, credit request history, and invoices.</p>
            </div>
            <div class="act-cell">
              <span class="badge badge-blue">{{ store.institutePlanTier() }} Plan</span>
              <button type="button" class="btn btn-sm" (click)="requestSeats()">+ Request 10 Seats</button>
              <button type="button" class="btn btn-sm btn-accent" (click)="requestTokens()">+ Request 500K Tokens</button>
            </div>
          </div>

          @if (store.isTrialExpired()) {
            <div class="trial-card expired">
              <div>
                <strong>7-Day Free Pilot Expired</strong>
                <div class="muted">Automation and new candidate seats are paused. Request a paid plan upgrade below so Super Admin can unlock Starter ($99/mo) or Growth ($249/mo).</div>
              </div>
              <button type="button" class="btn btn-sm btn-accent" (click)="requestSeats()">Request Paid Upgrade</button>
            </div>
          } @else if (store.isTrialActive()) {
            <div class="trial-card">
              <div>
                <strong>7-Day Free Pilot &middot; {{ store.trialDaysLeft() }} day(s) remaining</strong>
                <div class="muted">Trial ends on {{ store.trialEndsAt() | date: 'mediumDate' }}. On Day 8, automation pauses until upgraded to a paid plan.</div>
              </div>
              <span class="badge badge-blue">Free Pilot</span>
            </div>
          }

          <div class="kpi-grid">
            <div class="kpi-box">
              <div class="kpi-lbl">CANDIDATE SEATS</div>
              <div class="kpi-val">{{ store.createdCandidates() }} / {{ store.maxCandidates() }}</div>
              <div class="muted sub">{{ store.remainingSeats() }} remaining ({{ seatPct() }}% used)</div>
              <div class="u-bar"><div class="u-fill" [style.width.%]="seatPct()" style="background:#0071e3"></div></div>
            </div>
            <div class="kpi-box">
              <div class="kpi-lbl">AI TOKEN USAGE</div>
              <div class="kpi-val green">{{ store.remainingTokens().toLocaleString() }} left</div>
              <div class="muted sub">{{ store.tokensUsed().toLocaleString() }} / {{ store.tokenLimit().toLocaleString() }} used ({{ tokenPct() }}%)</div>
              <div class="u-bar"><div class="u-fill" [style.width.%]="tokenPct()" style="background:#059669"></div></div>
            </div>
            <div class="kpi-box">
              <div class="kpi-lbl">ACTIVE PLAN</div>
              <div class="kpi-val">{{ entitlement()?.displayName || store.institutePlanTier() }}</div>
              <div class="muted sub">{{ entitlement()?.status || 'active' }} &middot; {{ billingCurrency() }}</div>
            </div>
          </div>

          <!-- PHASE 4 SELF-SERVE SUBSCRIPTION & PLAN CHECKOUT (DB-DRIVEN INR/USD) -->
          <div style="border:1px solid #e2e8f0;border-radius:12px;padding:14px;background:#f8fafc;display:flex;flex-direction:column;gap:12px">
            <div style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:10px">
              <div>
                <strong style="font-size:14px">Self-Serve Plan &amp; Billing ({{ billingCurrency() }})</strong>
                <div class="muted" style="font-size:12px">Upgrade seats instantly or downgrade to Free with zero data loss.</div>
              </div>
              <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
                <select class="mini-sel" [ngModel]="billingCurrency()" (ngModelChange)="billingCurrency.set($event); loadBillingPlans()">
                  <option value="INR">India (INR ₹)</option>
                  <option value="USD">Global (USD $)</option>
                </select>
                <input type="text" placeholder="GSTIN (Optional)" [ngModel]="billingGstin()" (ngModelChange)="billingGstin.set($event)" style="height:32px;font-size:12px;width:160px" />
                @if (entitlement()?.planCode && entitlement()!.planCode !== 'free') {
                  <button type="button" class="btn btn-sm" (click)="cancelSelfServePlan()" [disabled]="busy()">Downgrade to Free</button>
                }
              </div>
            </div>
            <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(210px,1fr));gap:10px">
              @for (pl of b2bPlans(); track pl.code) {
                <div style="background:#fff;border:1px solid #e2e8f0;border-radius:10px;padding:12px;display:flex;flex-direction:column;gap:6px">
                  <div style="display:flex;justify-content:space-between;align-items:center">
                    <strong>{{ pl.displayName }}</strong>
                    @if (entitlement()?.planCode === pl.code) {
                      <span class="badge badge-green">Current</span>
                    }
                  </div>
                  <div style="font-size:18px;font-weight:800;color:#0284c7">{{ pl.price.formatted }}<span class="muted" style="font-size:11px;font-weight:600"> / {{ pl.price.billingInterval }}</span></div>
                  <div class="muted" style="font-size:11.5px">{{ pl.maxSeats ? ('Up to ' + pl.maxSeats + ' seats') : 'Custom seats' }} &middot; ROI Embed {{ pl.roiEmbedEnabled ? '✓' : '—' }}</div>
                  <button type="button" class="btn btn-sm btn-accent" style="margin-top:auto" [disabled]="busy() || entitlement()?.planCode === pl.code" (click)="checkoutSelfServePlan(pl.code)">
                    {{ entitlement()?.planCode === pl.code ? 'Active Plan' : 'Activate ' + pl.displayName }}
                  </button>
                </div>
              }
            </div>
          </div>

          <div class="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Invoice #</th>
                  <th>Type</th>
                  <th>Description</th>
                  <th>Amount (INR)</th>
                  <th>Status</th>
                  <th>Date</th>
                </tr>
              </thead>
              <tbody>
                @for (row of billingLedger(); track row.id) {
                  <tr>
                    <td><strong>{{ row.invoiceNo }}</strong></td>
                    <td><span class="badge badge-slate">{{ row.type }}</span></td>
                    <td>{{ row.description }}</td>
                    <td>&#8377;{{ row.amountInr.toLocaleString() }}</td>
                    <td><span class="badge" [class.badge-green]="row.status === 'PAID'" [class.badge-amber]="row.status !== 'PAID'">{{ row.status }}</span></td>
                    <td class="muted">{{ row.createdAt | date: 'mediumDate' }}</td>
                  </tr>
                } @empty {
                  <tr><td colspan="6" class="muted empty">No billing or credit requests logged yet.</td></tr>
                }
              </tbody>
            </table>
          </div>
        </section>
      }

      <!-- ================================================================ -->
      <!-- 5. OFFERS & PLACEMENT FEE TRACKER                                -->
      <!-- ================================================================ -->
      @if (activeModule() === 'offers') {
        <section class="saas-card stack">
          <div class="head">
            <div>
              <h2>Offers &amp; Placement Fee Tracker</h2>
              <p class="muted">Track candidate offers, joining dates, and placement fee / ISA collections.</p>
            </div>
          </div>

          <div class="kpi-grid">
            <div class="kpi-box"><div class="kpi-lbl">TOTAL OFFERS</div><div class="kpi-val">{{ offerList().length }}</div></div>
            <div class="kpi-box"><div class="kpi-lbl">JOINED</div><div class="kpi-val green">{{ offerStats().joined }}</div></div>
            <div class="kpi-box"><div class="kpi-lbl">FEE COLLECTED</div><div class="kpi-val green">&#8377;{{ offerStats().collected.toLocaleString() }}</div></div>
            <div class="kpi-box"><div class="kpi-lbl">FEE PENDING</div><div class="kpi-val">&#8377;{{ offerStats().pending.toLocaleString() }}</div></div>
          </div>

          <form class="form-grid" (ngSubmit)="createOffer()">
            <input type="text" name="ofCand" placeholder="Candidate Name *" [ngModel]="ofCand()" (ngModelChange)="ofCand.set($event)" required />
            <input type="text" name="ofComp" placeholder="Company *" [ngModel]="ofCompany()" (ngModelChange)="ofCompany.set($event)" required />
            <input type="text" name="ofRole" placeholder="Role *" [ngModel]="ofRole()" (ngModelChange)="ofRole.set($event)" required />
            <input type="number" name="ofCtc" min="0" step="0.5" placeholder="CTC (LPA)" [ngModel]="ofCtc()" (ngModelChange)="ofCtc.set(+$event)" />
            <input type="number" name="ofFee" min="0" placeholder="Total Fee (INR)" [ngModel]="ofFeeTotal()" (ngModelChange)="ofFeeTotal.set(+$event)" />
            <select name="ofModel" [ngModel]="ofFeeModel()" (ngModelChange)="ofFeeModel.set($event)">
              <option value="FLAT">Flat Fee</option>
              <option value="PERCENT_CTC">% of CTC</option>
              <option value="ISA">Pay-After-Placement (ISA)</option>
            </select>
            <button type="submit" class="btn btn-accent" [disabled]="busy()">+ Log Offer</button>
          </form>

          <div class="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Candidate</th>
                  <th>Company &amp; Role</th>
                  <th>CTC</th>
                  <th>Fee Model</th>
                  <th>Collected / Total</th>
                  <th>Status</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                @for (o of offerList(); track o.id) {
                  <tr>
                    <td><strong>{{ o.candidateName }}</strong></td>
                    <td>{{ o.company }} &middot; {{ o.role }}</td>
                    <td>{{ o.ctcLpa ? o.ctcLpa + ' LPA' : '—' }}</td>
                    <td><span class="badge badge-slate">{{ o.feeModel }}</span></td>
                    <td>&#8377;{{ o.feeCollected.toLocaleString() }} / &#8377;{{ o.feeTotal.toLocaleString() }}</td>
                    <td>
                      <select class="mini-sel" [ngModel]="o.status" (ngModelChange)="updateOfferStatus(o.id, $event)">
                        <option value="OFFERED">Offered</option>
                        <option value="ACCEPTED">Accepted</option>
                        <option value="JOINED">Joined</option>
                        <option value="DROPPED">Dropped</option>
                      </select>
                    </td>
                    <td class="act-cell">
                      <button type="button" class="btn btn-sm" (click)="markOfferPaid(o)">Mark Paid</button>
                      <button type="button" class="btn btn-sm" (click)="deleteOffer(o.id)">Remove</button>
                    </td>
                  </tr>
                } @empty {
                  <tr><td colspan="7" class="muted empty">No offers logged yet.</td></tr>
                }
              </tbody>
            </table>
          </div>

          <!-- PHASE 4 INSTITUTE REALPAY NET-SAVINGS ROI TRACKER & EMBED -->
          <div style="border:1px solid #e2e8f0;border-radius:12px;padding:14px;background:#f8fafc;display:flex;flex-direction:column;gap:10px;margin-top:6px">
            <div style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:10px">
              <div>
                <strong style="font-size:14px">RealPay Net-Savings ROI Tracker &amp; Embeddable Feed</strong>
                <div class="muted" style="font-size:12px">
                  Avg CTC: <strong>&#8377;{{ roiSummary().avgAnnualCtcInr.toLocaleString('en-IN') }}</strong> &middot;
                  Avg Monthly Surplus: <strong style="color:#059669">&#8377;{{ roiSummary().avgMonthlySurplusInr.toLocaleString('en-IN') }}/mo</strong>
                </div>
              </div>
              <div style="display:flex;gap:8px;flex-wrap:wrap">
                <a href="/api/v1/billing/offers/export.csv" class="btn btn-sm">Export Formula-Safe CSV &darr;</a>
                <button type="button" class="btn btn-sm btn-accent" (click)="copyRoiEmbed()">Copy Signed ROI Embed &lt;iframe&gt;</button>
              </div>
            </div>
            <form class="form-grid" (ngSubmit)="recordRoiOffer()">
              <input type="text" name="rCohort" placeholder="Cohort (e.g. DevOps Q4) *" [ngModel]="rCohort()" (ngModelChange)="rCohort.set($event)" required />
              <input type="text" name="rComp" placeholder="Company *" [ngModel]="rCompany()" (ngModelChange)="rCompany.set($event)" required />
              <input type="text" name="rRole" placeholder="Role Title *" [ngModel]="rRole()" (ngModelChange)="rRole.set($event)" required />
              <input type="text" name="rCity" placeholder="City Area (e.g. Bengaluru)" [ngModel]="rCity()" (ngModelChange)="rCity.set($event)" />
              <select name="rMode" [ngModel]="rWorkMode()" (ngModelChange)="rWorkMode.set($event)">
                <option value="hybrid">Hybrid</option>
                <option value="onsite">On-site</option>
                <option value="remote">Remote</option>
              </select>
              <input type="number" name="rCtc" min="100000" step="50000" placeholder="Annual CTC (INR) *" [ngModel]="rAnnualCtc()" (ngModelChange)="rAnnualCtc.set(+$event)" required />
              <button type="submit" class="btn btn-accent" [disabled]="busy()">+ Record RealPay Offer</button>
            </form>
          </div>
        </section>
      }

      <!-- ================================================================ -->
      <!-- 6. TEAM & PERMISSIONS                                            -->
      <!-- ================================================================ -->
      @if (activeModule() === 'team') {
        <section class="saas-card stack">
          <div class="head">
            <div>
              <h2>Team &amp; Permissions</h2>
              <p class="muted">Manage placement officers, trainers, counselors, and batch assignments.</p>
            </div>
          </div>

          <form class="form-grid" (ngSubmit)="addTeamMember()">
            <input type="text" name="tName" placeholder="Staff Full Name *" [ngModel]="tName()" (ngModelChange)="tName.set($event)" required />
            <input type="email" name="tEmail" placeholder="Work Email *" [ngModel]="tEmail()" (ngModelChange)="tEmail.set($event)" required />
            <select name="tRole" [ngModel]="tRole()" (ngModelChange)="tRole.set($event)">
              <option value="PLACEMENT_OFFICER">Placement Officer</option>
              <option value="TRAINER">Trainer</option>
              <option value="COUNSELOR">Counselor</option>
              <option value="VIEWER">Read-Only Viewer</option>
            </select>
            <input type="text" name="tBatch" placeholder="Assigned Batch" [ngModel]="tBatch()" (ngModelChange)="tBatch.set($event)" />
            <button type="submit" class="btn btn-accent" [disabled]="busy()">+ Add Member</button>
          </form>

          <div class="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Email</th>
                  <th>Role</th>
                  <th>Assigned Batch</th>
                  <th>Status</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                @for (m of teamList(); track m.id) {
                  <tr>
                    <td><strong>{{ m.name }}</strong></td>
                    <td class="muted">{{ m.email }}</td>
                    <td><span class="badge badge-slate">{{ m.role }}</span></td>
                    <td>{{ m.assignedBatch }}</td>
                    <td><span class="badge" [class.badge-green]="m.status === 'ACTIVE'" [class.badge-amber]="m.status !== 'ACTIVE'">{{ m.status }}</span></td>
                    <td class="act-cell">
                      <button type="button" class="btn btn-sm" (click)="toggleTeamStatus(m)">
                        {{ m.status === 'ACTIVE' ? 'Pause' : 'Activate' }}
                      </button>
                      <button type="button" class="btn btn-sm" (click)="deleteTeamMember(m.id)">Remove</button>
                    </td>
                  </tr>
                } @empty {
                  <tr><td colspan="6" class="muted empty">No team members added yet.</td></tr>
                }
              </tbody>
            </table>
          </div>
        </section>
      }

      <!-- ================================================================ -->
      <!-- 7. CANDIDATE ALERTS HUB                                          -->
      <!-- ================================================================ -->
      @if (activeModule() === 'alerts') {
        <section class="saas-card stack">
          <div class="head">
            <div>
              <h2>Candidate Alerts Hub</h2>
              <p class="muted">Automated WhatsApp, Email, and SMS triggers plus instant candidate broadcasts.</p>
            </div>
          </div>

          <div class="card-list">
            @for (r of alertRules(); track r.id) {
              <div class="rule-row">
                <div>
                  <strong>{{ r.label }}</strong>
                  <span class="badge badge-slate" style="margin-left:8px">{{ r.channel }}</span>
                </div>
                <label class="toggle-lbl">
                  <input type="checkbox" [checked]="r.enabled" (change)="toggleAlertRule(r.id)" />
                  <span>{{ r.enabled ? 'Enabled' : 'Paused' }}</span>
                </label>
              </div>
            }
          </div>

          <form class="form-grid" (ngSubmit)="sendAlertBroadcast()">
            <select name="aChan" [ngModel]="aChannel()" (ngModelChange)="aChannel.set($event)">
              <option value="WHATSAPP">WhatsApp</option>
              <option value="EMAIL">Email</option>
              <option value="SMS">SMS</option>
            </select>
            <input type="text" name="aAud" placeholder="Audience (e.g. Chennai HR Batch)" [ngModel]="aAudience()" (ngModelChange)="aAudience.set($event)" />
            <input type="text" name="aMsg" placeholder="Broadcast message *" [ngModel]="aMessage()" (ngModelChange)="aMessage.set($event)" required />
            <button type="submit" class="btn btn-accent" [disabled]="busy()">Send Broadcast</button>
          </form>

          <div class="table-wrap">
            <table>
              <thead>
                <tr><th>Channel</th><th>Audience</th><th>Message</th><th>Status</th><th>Time</th></tr>
              </thead>
              <tbody>
                @for (l of alertLogs(); track l.id) {
                  <tr>
                    <td><span class="badge badge-slate">{{ l.channel }}</span></td>
                    <td>{{ l.audience }}</td>
                    <td>{{ l.message }}</td>
                    <td><span class="badge badge-green">{{ l.status }}</span></td>
                    <td class="muted">{{ l.sentAt | date: 'short' }}</td>
                  </tr>
                } @empty {
                  <tr><td colspan="5" class="muted empty">No alert broadcasts sent yet.</td></tr>
                }
              </tbody>
            </table>
          </div>
        </section>
      }

      <!-- ================================================================ -->
      <!-- 8. WHITE-LABEL & CUSTOM DOMAIN BRANDING                          -->
      <!-- ================================================================ -->
      @if (activeModule() === 'branding') {
        <section class="saas-card stack">
          <div class="head">
            <div>
              <h2>White-Label &amp; Custom Domain</h2>
              <p class="muted">Customize organization name, portal accent color, custom domain, and PDF header branding.</p>
            </div>
          </div>

          <form class="brand-form" (ngSubmit)="saveBranding()">
            <label class="field">
              <span>Organization Brand Name</span>
              <input type="text" name="brName" placeholder="e.g. Dream Placers Academy" [ngModel]="brName()" (ngModelChange)="brName.set($event)" />
            </label>
            <label class="field">
              <span>Custom Portal Domain</span>
              <input type="text" name="brDom" placeholder="e.g. placements.dreamplacers.in" [ngModel]="brDomain()" (ngModelChange)="brDomain.set($event)" />
            </label>
            <label class="field">
              <span>Logo URL (HTTPS only)</span>
              <input type="url" name="brLogo" placeholder="https://..." [ngModel]="brLogo()" (ngModelChange)="brLogo.set($event)" />
            </label>
            <label class="field">
              <span>Brand Accent Color</span>
              <div class="color-row">
                <input type="color" name="brColPick" [ngModel]="brColor()" (ngModelChange)="brColor.set($event)" />
                <input type="text" name="brColHex" [ngModel]="brColor()" (ngModelChange)="brColor.set($event)" />
              </div>
            </label>
            <label class="field">
              <span>Support Email</span>
              <input type="email" name="brSup" placeholder="placements@yourdomain.in" [ngModel]="brSupport()" (ngModelChange)="brSupport.set($event)" />
            </label>
            <label class="field">
              <span>Branded PDF / Shortlist Footer Note</span>
              <input type="text" name="brNote" placeholder="Verified Placement Cell Candidate Profile" [ngModel]="brPdfNote()" (ngModelChange)="brPdfNote.set($event)" />
            </label>
            <div>
              <button type="submit" class="btn btn-accent" [disabled]="busy()">
                {{ busy() ? 'Saving…' : 'Save White-Label Settings' }}
              </button>
            </div>
          </form>
        </section>
      }
    }
  `,
  styles: [`
    .stack { display: flex; flex-direction: column; gap: 14px; }
    .head { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 10px; padding-bottom: 12px; border-bottom: 1px solid #e2e8f0; }
    .head h2 { margin: 0; font-size: 16px; color: #0f172a; }
    .locked-card { padding: 28px; text-align: center; }
    .form-grid { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
    .form-grid input, .form-grid select { padding: 7px 10px; font-size: 12.5px; border: 1px solid #cbd5e1; border-radius: 8px; min-width: 150px; flex: 1 1 160px; }
    .pick-row { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
    .lbl { font-size: 12px; font-weight: 600; }
    .pill { border: 1px solid #e2e8f0; background: #f8fafc; color: #475569; border-radius: 999px; padding: 3px 10px; font-size: 11.5px; cursor: pointer; }
    .pill-on { border-color: #86efac; background: #f0fdf4; color: #166534; font-weight: 600; }
    .kpi-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(160px, 1fr)); gap: 10px; }
    .kpi-box { background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 10px; padding: 12px 14px; }
    .kpi-lbl { font-size: 10.5px; font-weight: 700; color: #64748b; letter-spacing: 0.04em; }
    .kpi-val { font-size: 20px; font-weight: 700; color: #0f172a; margin-top: 2px; }
    .kpi-val.green { color: #059669; }
    .u-bar { height: 6px; border-radius: 999px; background: rgba(15, 23, 42, 0.08); overflow: hidden; margin-top: 8px; }
    .u-fill { height: 100%; border-radius: 999px; transition: width 300ms ease; }
    .trial-card { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 12px; padding: 12px 16px; border-radius: 12px; background: rgba(239, 246, 255, 0.85); border: 1px solid rgba(0, 113, 227, 0.25); font-size: 13px; color: #0f172a; }
    .trial-card.expired { background: #fef2f2; border-color: #fecaca; color: #991b1b; }
    .kpi-val.blue { color: #2563eb; }
    .table-wrap { overflow-x: auto; }
    .act-cell { display: flex; gap: 6px; flex-wrap: wrap; align-items: center; }
    .mini-sel { padding: 4px 8px; font-size: 12px; border: 1px solid #cbd5e1; border-radius: 6px; }
    .sub { font-size: 11.5px; }
    .empty { text-align: center; padding: 20px; }
    .card-list { display: flex; flex-direction: column; gap: 10px; }
    .sub-card { border: 1px solid #e2e8f0; border-radius: 10px; padding: 12px 14px; background: #f8fafc; display: flex; flex-direction: column; gap: 10px; }
    .sub-head { display: flex; justify-content: space-between; align-items: center; gap: 10px; flex-wrap: wrap; }
    .qa-list { display: flex; flex-direction: column; gap: 8px; }
    .qa-item { display: flex; align-items: flex-start; gap: 10px; background: #fff; border: 1px solid #e2e8f0; border-radius: 8px; padding: 9px 11px; font-size: 12.5px; }
    .rule-row { display: flex; justify-content: space-between; align-items: center; gap: 10px; border: 1px solid #e2e8f0; border-radius: 8px; padding: 10px 12px; background: #f8fafc; font-size: 13px; }
    .toggle-lbl { display: inline-flex; align-items: center; gap: 6px; font-size: 12px; font-weight: 600; cursor: pointer; }
    .brand-form { display: grid; grid-template-columns: repeat(auto-fit, minmax(260px, 1fr)); gap: 12px; }
    .field { display: flex; flex-direction: column; gap: 4px; font-size: 12.5px; font-weight: 600; color: #334155; }
    .field input { padding: 8px 10px; font-size: 13px; border: 1px solid #cbd5e1; border-radius: 8px; }
    .color-row { display: flex; gap: 8px; align-items: center; }
    .color-row input[type="color"] { width: 42px; height: 36px; padding: 2px; }
  `],
})
export class BusinessHubMfeComponent implements OnInit {
  readonly store = inject(InstituteStore);
  private readonly route = inject(ActivatedRoute);

  readonly activeModule = signal<BizModuleRoute>('batches');
  readonly busy = signal(false);

  // Module 1: Batches
  readonly batchList = signal<BatchRecord[]>([]);
  readonly bName = signal('');
  readonly bTrainer = signal('');
  readonly bRole = signal('');
  readonly bStartDate = signal('');
  readonly bPlaced = signal(0);
  readonly bCtc = signal(0);
  readonly bSelectedCands = signal<string[]>([]);

  // Module 3: AI Prep
  readonly prepList = signal<PrepSession[]>([]);
  readonly pCandidateId = signal('');
  readonly pRole = signal('');
  readonly pCompany = signal('');

  // Module 4: Billing + Phase 4 Self-Serve Entitlements
  readonly billingLedger = signal<BillingLedgerEntry[]>([]);
  readonly entitlement = signal<{ planCode: string; displayName: string; status: string; maxSeats: number | null; taxIdGstin: string | null } | null>(null);
  readonly billingCurrency = signal<'INR' | 'USD'>('INR');
  readonly billingGstin = signal('');
  readonly b2bPlans = signal<Array<{ code: string; displayName: string; audience: string; maxSeats: number | null; roiEmbedEnabled: boolean; price: { formatted: string; billingInterval: string } }>>([]);

  // Module 5: Offers + Phase 4 RealPay ROI Tracker
  readonly offerList = signal<OfferRecord[]>([]);
  readonly roiSummary = signal<{ totalOffers: number; avgAnnualCtcInr: number; avgMonthlySurplusInr: number }>({ totalOffers: 0, avgAnnualCtcInr: 0, avgMonthlySurplusInr: 0 });
  readonly roiTenantId = signal('');
  readonly rCohort = signal('');
  readonly rCompany = signal('');
  readonly rRole = signal('');
  readonly rCity = signal('Bengaluru');
  readonly rWorkMode = signal<'onsite' | 'hybrid' | 'remote'>('hybrid');
  readonly rAnnualCtc = signal(800000);
  readonly ofCand = signal('');
  readonly ofCompany = signal('');
  readonly ofRole = signal('');
  readonly ofCtc = signal(0);
  readonly ofFeeTotal = signal(0);
  readonly ofFeeModel = signal<OfferRecord['feeModel']>('FLAT');

  // Module 6: Team
  readonly teamList = signal<TeamMember[]>([]);
  readonly tName = signal('');
  readonly tEmail = signal('');
  readonly tRole = signal<TeamMember['role']>('PLACEMENT_OFFICER');
  readonly tBatch = signal('');

  // Module 7: Alerts
  readonly alertRules = signal<AlertRule[]>([]);
  readonly alertLogs = signal<AlertLog[]>([]);
  readonly aChannel = signal<AlertRule['channel']>('WHATSAPP');
  readonly aAudience = signal('All Active Candidates');
  readonly aMessage = signal('');

  // Module 8: Branding
  readonly brName = signal('');
  readonly brDomain = signal('');
  readonly brLogo = signal('');
  readonly brColor = signal('#ea580c');
  readonly brSupport = signal('');
  readonly brPdfNote = signal('');

  readonly isEnabled = computed(() =>
    this.activeModule() === 'billing' || this.store.hasFeature(ROUTE_TO_FEATURE[this.activeModule()])
  );

  readonly seatPct = computed(() => {
    const cap = this.store.maxCandidates() || 0;
    return cap > 0 ? Math.min(100, Math.round((this.store.createdCandidates() / cap) * 100)) : 0;
  });

  readonly tokenPct = computed(() => {
    const lim = this.store.tokenLimit() || 0;
    return lim > 0 ? Math.min(100, Math.round((this.store.tokensUsed() / lim) * 100)) : 0;
  });

  readonly batchStats = computed(() => {
    const list = this.batchList();
    const enrolled = list.reduce((a, b) => a + b.candidateIds.length, 0);
    const placed = list.reduce((a, b) => a + (b.placedCount || 0), 0);
    const rate = enrolled > 0 ? Math.min(100, Math.round((placed / enrolled) * 100)) : 0;
    return { enrolled, placed, rate };
  });

  readonly offerStats = computed(() => {
    const list = this.offerList();
    const joined = list.filter((o) => o.status === 'JOINED').length;
    const total = list.reduce((a, o) => a + (o.feeTotal || 0), 0);
    const collected = list.reduce((a, o) => a + (o.feeCollected || 0), 0);
    return { joined, collected, pending: Math.max(0, total - collected) };
  });

  ngOnInit(): void {
    const mod = (this.route.snapshot.data['module'] as BizModuleRoute) || 'batches';
    this.activeModule.set(mod);
    if (this.isEnabled()) {
      void this.loadActiveModule(mod);
    }
  }

  async loadEntitlement(): Promise<void> {
    try {
      const res = await this.store.api<{ entitlement: any }>('/api/entitlements/me');
      if (res?.entitlement) {
        this.entitlement.set(res.entitlement);
        if (res.entitlement.taxIdGstin) this.billingGstin.set(res.entitlement.taxIdGstin);
      }
    } catch { /* non-fatal */ }
  }

  async loadBillingPlans(): Promise<void> {
    try {
      const res = await this.store.api<{ plans: Array<any> }>(`/api/billing/plans?currency=${this.billingCurrency()}`);
      this.b2bPlans.set((res.plans || []).filter((p) => p.audience === 'b2b' || p.audience === 'enterprise'));
    } catch { /* non-fatal */ }
  }

  async checkoutSelfServePlan(planCode: string): Promise<void> {
    this.busy.set(true);
    try {
      const res = await this.store.api<{ entitlement: any }>('/api/billing/checkout', {
        method: 'POST',
        body: JSON.stringify({ planCode, currency: this.billingCurrency(), taxIdGstin: this.billingGstin() || null }),
      });
      if (res?.entitlement) this.entitlement.set(res.entitlement);
      this.store.showToast(`Activated ${res?.entitlement?.displayName || planCode}!`);
      await this.store.refreshOverview();
    } catch (err) {
      this.store.showToast(err instanceof Error ? err.message : 'Checkout failed');
    } finally {
      this.busy.set(false);
    }
  }

  async cancelSelfServePlan(): Promise<void> {
    this.busy.set(true);
    try {
      const res = await this.store.api<{ entitlement: any }>('/api/billing/cancel', {
        method: 'POST',
        body: JSON.stringify({ immediate: true }),
      });
      if (res?.entitlement) this.entitlement.set(res.entitlement);
      this.store.showToast('Downgraded to Free (all resumes & records preserved).');
    } catch (err) {
      this.store.showToast(err instanceof Error ? err.message : 'Cancel failed');
    } finally {
      this.busy.set(false);
    }
  }

  async loadRoiOffers(): Promise<void> {
    try {
      const res = await this.store.api<{ tenantId: string; summary: any }>('/api/billing/offers');
      if (res?.tenantId) this.roiTenantId.set(res.tenantId);
      if (res?.summary) this.roiSummary.set(res.summary);
    } catch { /* non-fatal */ }
  }

  async recordRoiOffer(): Promise<void> {
    if (!this.rCohort().trim() || !this.rCompany().trim() || !this.rRole().trim()) return;
    this.busy.set(true);
    try {
      await this.store.api('/api/billing/offers', {
        method: 'POST',
        body: JSON.stringify({
          cohortName: this.rCohort(),
          companyName: this.rCompany(),
          roleTitle: this.rRole(),
          cityArea: this.rCity(),
          workMode: this.rWorkMode(),
          annualCtcInr: this.rAnnualCtc(),
          status: 'accepted',
        }),
      });
      this.rCohort.set('');
      this.rCompany.set('');
      this.rRole.set('');
      this.store.showToast('RealPay offer recorded in ROI tracker!');
      await this.loadRoiOffers();
    } catch (err) {
      this.store.showToast(err instanceof Error ? err.message : 'Failed to record offer');
    } finally {
      this.busy.set(false);
    }
  }

  async copyRoiEmbed(): Promise<void> {
    try {
      const res = await this.store.api<{ embedPath: string }>('/api/v1/billing/roi/embed-token');
      const url = `${window.location.origin}${res.embedPath}`;
      const iframe = `<iframe src="${url}" width="100%" height="360" style="border:0;border-radius:12px;" title="Placement ROI"></iframe>`;
      await navigator.clipboard?.writeText(iframe).catch(() => {});
      this.store.showToast('Copied signed 7-day ROI embed <iframe> (zero PII)!');
    } catch (err) {
      this.store.showToast(err instanceof Error ? err.message : 'Failed to mint ROI embed token');
    }
  }

  toggleCand(sig: typeof this.bSelectedCands, id: string): void {
    const cur = sig();
    sig.set(cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]);
  }

  private async loadActiveModule(mod: BizModuleRoute): Promise<void> {
    try {
      if (mod === 'batches') {
        const res = await this.store.api<{ items: BatchRecord[] }>('/api/business/batches');
        this.batchList.set(res.items || []);
      } else if (mod === 'prep') {
        const res = await this.store.api<{ items: PrepSession[] }>('/api/business/prep');
        this.prepList.set(res.items || []);
      } else if (mod === 'billing') {
        const res = await this.store.api<{ ledger: BillingLedgerEntry[] }>('/api/business/billing');
        this.billingLedger.set(res.ledger || []);
        await Promise.all([this.loadEntitlement(), this.loadBillingPlans()]);
      } else if (mod === 'offers') {
        const res = await this.store.api<{ items: OfferRecord[] }>('/api/business/offers');
        this.offerList.set(res.items || []);
        await this.loadRoiOffers();
      } else if (mod === 'team') {
        const res = await this.store.api<{ members: TeamMember[] }>('/api/business/team');
        this.teamList.set(res.members || []);
      } else if (mod === 'alerts') {
        const res = await this.store.api<{ rules: AlertRule[]; logs: AlertLog[] }>('/api/business/alerts');
        this.alertRules.set(res.rules || []);
        this.alertLogs.set(res.logs || []);
      } else if (mod === 'branding') {
        const res = await this.store.api<{ branding: OrgBranding | null }>('/api/business/branding');
        if (res.branding) {
          this.brName.set(res.branding.brandName || '');
          this.brDomain.set(res.branding.customDomain || '');
          this.brLogo.set(res.branding.logoUrl || '');
          this.brColor.set(res.branding.accentColor || '#ea580c');
          this.brSupport.set(res.branding.supportEmail || '');
          this.brPdfNote.set(res.branding.pdfHeaderNote || '');
        }
      }
    } catch (err) {
      this.store.showToast(err instanceof Error ? err.message : 'Failed to load module');
    }
  }

  // --- 1. Batches ---
  async createBatch(): Promise<void> {
    if (!this.bName().trim() || this.busy()) return;
    this.busy.set(true);
    try {
      const res = await this.store.api<{ item: BatchRecord }>('/api/business/batches', {
        method: 'POST',
        body: JSON.stringify({
          name: this.bName(),
          trainer: this.bTrainer(),
          targetRole: this.bRole(),
          startDate: this.bStartDate(),
          placedCount: this.bPlaced(),
          avgCtcLpa: this.bCtc(),
          candidateIds: this.bSelectedCands(),
        }),
      });
      this.batchList.update((l) => [res.item, ...l]);
      this.bName.set('');
      this.bTrainer.set('');
      this.bRole.set('');
      this.bPlaced.set(0);
      this.bCtc.set(0);
      this.bSelectedCands.set([]);
      this.store.showToast('Batch created.');
    } finally {
      this.busy.set(false);
    }
  }

  async deleteBatch(id: string): Promise<void> {
    await this.store.api(`/api/business/batches/${encodeURIComponent(id)}`, { method: 'DELETE' });
    this.batchList.update((l) => l.filter((x) => x.id !== id));
  }

  exportBatchesCsv(): void {
    const header = ['Batch', 'Trainer', 'Target Role', 'Start Date', 'Enrolled', 'Placed', 'Avg CTC (LPA)'];
    const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const rows = this.batchList().map((b) =>
      [b.name, b.trainer, b.targetRole, b.startDate, b.candidateIds.length, b.placedCount, b.avgCtcLpa].map(esc).join(',')
    );
    const blob = new Blob([[header.join(','), ...rows].join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `batches-placement-report-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  // --- 3. AI Interview Prep ---
  async generatePrep(): Promise<void> {
    if (!this.pRole().trim() || this.busy()) return;
    this.busy.set(true);
    try {
      const cand = this.store.students().find((s) => s.id === this.pCandidateId());
      const res = await this.store.api<{ item: PrepSession }>('/api/business/prep', {
        method: 'POST',
        body: JSON.stringify({
          candidateId: cand?.id || '',
          candidateName: cand?.locked_full_name || 'Candidate',
          targetRole: this.pRole(),
          company: this.pCompany(),
          skills: (cand?.approved_keywords || []).slice(0, 10).join(', '),
        }),
      });
      this.prepList.update((l) => [res.item, ...l]);
      this.pRole.set('');
      this.pCompany.set('');
      this.store.showToast('AI Interview Prep kit generated.');
    } finally {
      this.busy.set(false);
    }
  }

  async deletePrep(id: string): Promise<void> {
    await this.store.api(`/api/business/prep/${encodeURIComponent(id)}`, { method: 'DELETE' });
    this.prepList.update((l) => l.filter((x) => x.id !== id));
  }

  // --- 4. Billing ---
  async requestSeats(): Promise<void> {
    await this.store.requestSeatTopup(10, 'Requested via Billing & Credits');
    const res = await this.store.api<{ entry: BillingLedgerEntry }>('/api/business/billing/ledger', {
      method: 'POST',
      body: JSON.stringify({ type: 'SEAT_TOPUP', description: '+10 Candidate Seats Top-Up Request', amountInr: 4999, status: 'REQUESTED' }),
    });
    this.billingLedger.update((l) => [res.entry, ...l]);
  }

  async requestTokens(): Promise<void> {
    await this.store.requestTokenRecharge(500000, 'Requested via Billing & Credits');
    const res = await this.store.api<{ entry: BillingLedgerEntry }>('/api/business/billing/ledger', {
      method: 'POST',
      body: JSON.stringify({ type: 'TOKEN_RECHARGE', description: '+500,000 AI Tokens Recharge Request', amountInr: 2499, status: 'REQUESTED' }),
    });
    this.billingLedger.update((l) => [res.entry, ...l]);
  }

  // --- 5. Offers ---
  async createOffer(): Promise<void> {
    if (!this.ofCand().trim() || !this.ofCompany().trim() || !this.ofRole().trim() || this.busy()) return;
    this.busy.set(true);
    try {
      const res = await this.store.api<{ item: OfferRecord }>('/api/business/offers', {
        method: 'POST',
        body: JSON.stringify({
          candidateName: this.ofCand(),
          company: this.ofCompany(),
          role: this.ofRole(),
          ctcLpa: this.ofCtc(),
          feeTotal: this.ofFeeTotal(),
          feeModel: this.ofFeeModel(),
        }),
      });
      this.offerList.update((l) => [res.item, ...l]);
      this.ofCand.set('');
      this.ofCompany.set('');
      this.ofRole.set('');
      this.ofCtc.set(0);
      this.ofFeeTotal.set(0);
      this.store.showToast('Offer logged.');
    } finally {
      this.busy.set(false);
    }
  }

  async updateOfferStatus(id: string, status: OfferRecord['status']): Promise<void> {
    await this.store.api(`/api/business/offers/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify({ status }),
    });
    this.offerList.update((l) => l.map((x) => (x.id === id ? { ...x, status } : x)));
  }

  async markOfferPaid(o: OfferRecord): Promise<void> {
    await this.store.api(`/api/business/offers/${encodeURIComponent(o.id)}`, {
      method: 'PATCH',
      body: JSON.stringify({ feeCollected: o.feeTotal }),
    });
    this.offerList.update((l) => l.map((x) => (x.id === o.id ? { ...x, feeCollected: o.feeTotal } : x)));
    this.store.showToast('Placement fee marked collected.');
  }

  async deleteOffer(id: string): Promise<void> {
    await this.store.api(`/api/business/offers/${encodeURIComponent(id)}`, { method: 'DELETE' });
    this.offerList.update((l) => l.filter((x) => x.id !== id));
  }

  // --- 6. Team ---
  async addTeamMember(): Promise<void> {
    if (!this.tName().trim() || !this.tEmail().trim() || this.busy()) return;
    this.busy.set(true);
    try {
      const res = await this.store.api<{ member: TeamMember }>('/api/business/team', {
        method: 'POST',
        body: JSON.stringify({
          name: this.tName(),
          email: this.tEmail(),
          role: this.tRole(),
          assignedBatch: this.tBatch(),
        }),
      });
      this.teamList.update((l) => [res.member, ...l]);
      this.tName.set('');
      this.tEmail.set('');
      this.tBatch.set('');
      this.store.showToast('Team member added.');
    } catch (err) {
      this.store.showToast(err instanceof Error ? err.message : 'Failed to add member');
    } finally {
      this.busy.set(false);
    }
  }

  async toggleTeamStatus(m: TeamMember): Promise<void> {
    const status = m.status === 'ACTIVE' ? 'PAUSED' : 'ACTIVE';
    await this.store.api(`/api/business/team/${encodeURIComponent(m.id)}`, {
      method: 'PATCH',
      body: JSON.stringify({ status }),
    });
    this.teamList.update((l) => l.map((x) => (x.id === m.id ? { ...x, status } : x)));
  }

  async deleteTeamMember(id: string): Promise<void> {
    await this.store.api(`/api/business/team/${encodeURIComponent(id)}`, { method: 'DELETE' });
    this.teamList.update((l) => l.filter((x) => x.id !== id));
  }

  // --- 7. Alerts ---
  async toggleAlertRule(id: string): Promise<void> {
    const next = this.alertRules().map((r) => (r.id === id ? { ...r, enabled: !r.enabled } : r));
    this.alertRules.set(next);
    await this.store.api('/api/business/alerts/rules', {
      method: 'PUT',
      body: JSON.stringify({ rules: next }),
    });
  }

  async sendAlertBroadcast(): Promise<void> {
    if (!this.aMessage().trim() || this.busy()) return;
    this.busy.set(true);
    try {
      const res = await this.store.api<{ log: AlertLog }>('/api/business/alerts/send', {
        method: 'POST',
        body: JSON.stringify({
          channel: this.aChannel(),
          audience: this.aAudience(),
          recipientCount: Math.max(1, this.store.students().length),
          message: this.aMessage(),
        }),
      });
      this.alertLogs.update((l) => [res.log, ...l]);
      this.aMessage.set('');
      this.store.showToast('Alert broadcast queued.');
    } finally {
      this.busy.set(false);
    }
  }

  // --- 8. Branding ---
  async saveBranding(): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true);
    try {
      const res = await this.store.api<{ branding: OrgBranding }>('/api/business/branding', {
        method: 'PUT',
        body: JSON.stringify({
          brandName: this.brName(),
          customDomain: this.brDomain(),
          logoUrl: this.brLogo(),
          accentColor: this.brColor(),
          supportEmail: this.brSupport(),
          pdfHeaderNote: this.brPdfNote(),
        }),
      });
      this.store.orgBranding.set(res.branding);
      this.store.showToast('White-label branding saved & applied.');
    } finally {
      this.busy.set(false);
    }
  }
}

/**
 * ============================================================================
 * Micro-Frontend 6: `mfe-father` (`father.component.ts`) — Super Admin Console
 * ============================================================================
 * SYNTAX: Standalone Angular 19 component lazily loaded across 6 dedicated
 * `/super-admin/*` routes driven by `ActivatedRoute.data['section']`.
 * BUSINESS LOGIC:
 * - `analytics`: KPIs + 6 executive charts (Plan Mix/MRR, Capacity Donuts,
 *   Regional Coverage, Module Adoption, Lead Pipeline, Top Org Utilization).
 * - `institutes`: Filter/sort/paginate 100+ orgs, CSV export, trial conversion.
 * - `matrix`, `requests`, `individuals`, `leads`: Isolated admin modules.
 * ============================================================================
 */

import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import {
  FEATURE_CATALOG,
  FeatureKey,
  InstituteRecord,
  InstituteStore,
  PLAN_PRESETS,
  PlanTier,
  detectPlanTier,
  sanitizeFeatureList,
} from '@mfe/shared-api';

@Component({
  selector: 'mfe-father',
  standalone: true,
  imports: [CommonModule, FormsModule],
  template: `
    <div class="father-stack">
      @if (section() === 'analytics') {
        <div class="module-head">
          <div>
            <h2 class="mod-title">Executive Analytics &amp; Platform Intelligence</h2>
            <p class="muted">Real-time revenue mix, regional distribution, module adoption, pipeline funnel, and tenant utilization.</p>
          </div>
          <div class="head-right">
            <button type="button" class="btn btn-sm" (click)="exportOrgsCsv()">Export CSV</button>
            <button type="button" class="btn btn-sm btn-accent" (click)="openOrgModal()">+ New Organization</button>
            <button type="button" class="btn btn-sm" (click)="openIndModal()">+ New Individual</button>
          </div>
        </div>

        <section class="kpi-grid">
          <div class="saas-card kpi-card">
            <div class="kpi-label">INSTITUTES</div>
            <div class="kpi-val">{{ store.fatherSummary()?.totalInstitutes || 0 }}</div>
            <div class="muted">{{ store.fatherSummary()?.activeInstitutes || 0 }} active</div>
          </div>
          <div class="saas-card kpi-card">
            <div class="kpi-label">ESTIMATED MRR</div>
            <div class="kpi-val blue">&#36;{{ estimatedMrrUsd().toLocaleString() }}</div>
            <div class="muted">Active orgs + B2C Pro</div>
          </div>
          <div class="saas-card kpi-card">
            <div class="kpi-label">TOTAL CANDIDATES</div>
            <div class="kpi-val">{{ store.fatherSummary()?.totalCandidates || 0 }}</div>
            <div class="muted">{{ store.fatherSummary()?.individualCandidates || 0 }} direct B2C</div>
          </div>
          <div class="saas-card kpi-card">
            <div class="kpi-label">LIVE RUNS</div>
            <div class="kpi-val">{{ store.fatherSummary()?.activeRuns || 0 }}</div>
            <div class="muted">{{ store.fatherSummary()?.totalApplications || 0 }} recent applications</div>
          </div>
          <div class="saas-card kpi-card">
            <div class="kpi-label">TOKEN USAGE</div>
            <div class="kpi-val">{{ (store.fatherSummary()?.totalTokensUsed || 0).toLocaleString() }}</div>
            <div class="muted">of {{ (store.fatherSummary()?.totalTokenLimit || 0).toLocaleString() }} limit</div>
          </div>
        </section>

        @if (totalPendingRequests() > 0) {
          <div class="req-alert">
            <span>
              <strong>{{ totalPendingRequests() }} Pending Request(s)</strong> —
              {{ store.rechargeRequests().length }} AI Token Recharge &middot; {{ store.seatTopupRequests().length }} Seat Top-Up
            </span>
            <button type="button" class="btn btn-sm btn-accent" (click)="go('/super-admin/requests')">
              Review Requests &rarr;
            </button>
          </div>
        }

        <section class="charts-grid">
          <div class="saas-card chart-card">
            <div class="chart-head">
              <div>
                <div class="kpi-label">1. PLAN MIX &amp; REVENUE</div>
                <div class="chart-sub">Organizations grouped by subscription tier</div>
              </div>
              <span class="badge badge-blue">&#36;{{ estimatedMrrUsd().toLocaleString() }}/mo</span>
            </div>
            <div class="bar-stack">
              @for (row of planDistribution(); track row.tier) {
                <div class="bar-row">
                  <div class="bar-meta">
                    <span class="bar-name">{{ row.tier }}</span>
                    <span class="bar-val">{{ row.count }} orgs ({{ row.pct }}%)</span>
                  </div>
                  <div class="bar-track">
                    <div class="bar-fill" [style.width.%]="row.pct" [style.background]="row.color"></div>
                  </div>
                </div>
              }
            </div>
          </div>

          <div class="saas-card chart-card">
            <div class="chart-head">
              <div>
                <div class="kpi-label">2. PLATFORM CAPACITY RINGS</div>
                <div class="chart-sub">Seat fill rate, AI token burn, and active ratio</div>
              </div>
              <button type="button" class="btn btn-sm" (click)="go('/super-admin/organizations')">Manage Orgs &rarr;</button>
            </div>
            <div class="ring-grid">
              <div class="ring-item">
                <svg viewBox="0 0 42 42" class="donut">
                  <circle class="donut-bg" cx="21" cy="21" r="15.915" />
                  <circle class="donut-seg" cx="21" cy="21" r="15.915" stroke="#0071e3" [attr.stroke-dasharray]="seatUtilPct() + ' ' + (100 - seatUtilPct())" stroke-dashoffset="25" />
                  <text x="21" y="23.5" class="donut-txt">{{ seatUtilPct() }}%</text>
                </svg>
                <div class="ring-lbl">Seat Capacity</div>
                <div class="muted">{{ totalSeatsUsed() }} / {{ totalSeatsCap() }}</div>
              </div>

              <div class="ring-item">
                <svg viewBox="0 0 42 42" class="donut">
                  <circle class="donut-bg" cx="21" cy="21" r="15.915" />
                  <circle class="donut-seg" cx="21" cy="21" r="15.915" stroke="#059669" [attr.stroke-dasharray]="tokenUtilPct() + ' ' + (100 - tokenUtilPct())" stroke-dashoffset="25" />
                  <text x="21" y="23.5" class="donut-txt">{{ tokenUtilPct() }}%</text>
                </svg>
                <div class="ring-lbl">AI Token Burn</div>
                <div class="muted">{{ (store.fatherSummary()?.totalTokensUsed || 0).toLocaleString() }}</div>
              </div>

              <div class="ring-item">
                <svg viewBox="0 0 42 42" class="donut">
                  <circle class="donut-bg" cx="21" cy="21" r="15.915" />
                  <circle class="donut-seg" cx="21" cy="21" r="15.915" stroke="#0f172a" [attr.stroke-dasharray]="activeOrgPct() + ' ' + (100 - activeOrgPct())" stroke-dashoffset="25" />
                  <text x="21" y="23.5" class="donut-txt">{{ activeOrgPct() }}%</text>
                </svg>
                <div class="ring-lbl">Active Orgs</div>
                <div class="muted">{{ store.fatherSummary()?.activeInstitutes || 0 }} / {{ store.institutes().length }}</div>
              </div>
            </div>
          </div>

          <div class="saas-card chart-card">
            <div class="chart-head">
              <div>
                <div class="kpi-label">3. GLOBAL REGIONAL COVERAGE</div>
                <div class="chart-sub">Organizations provisioned by primary hiring hub</div>
              </div>
              <span class="badge badge-slate">{{ regionDistribution().length }} hubs</span>
            </div>
            <div class="bar-stack">
              @for (reg of regionDistribution(); track reg.region) {
                <div class="bar-row">
                  <div class="bar-meta">
                    <span class="bar-name">{{ reg.region }}</span>
                    <span class="bar-val">{{ reg.count }} orgs ({{ reg.pct }}%)</span>
                  </div>
                  <div class="bar-track">
                    <div class="bar-fill" [style.width.%]="reg.pct" [style.background]="reg.color"></div>
                  </div>
                </div>
              } @empty {
                <div class="muted">No regional data yet.</div>
              }
            </div>
          </div>

          <div class="saas-card chart-card">
            <div class="chart-head">
              <div>
                <div class="kpi-label">4. MODULE ADOPTION MATRIX</div>
                <div class="chart-sub">Percentage of organizations with each module enabled</div>
              </div>
              <button type="button" class="btn btn-sm" (click)="go('/super-admin/feature-matrix')">Feature Matrix &rarr;</button>
            </div>
            <div class="col-chart">
              @for (m of moduleAdoption(); track m.key) {
                <div class="col-item">
                  <div class="col-pct">{{ m.pct }}%</div>
                  <div class="col-track">
                    <div class="col-fill" [style.height.%]="m.pct" [style.background]="m.color"></div>
                  </div>
                  <div class="col-lbl">{{ m.label }}</div>
                </div>
              }
            </div>
          </div>

          <div class="saas-card chart-card">
            <div class="chart-head">
              <div>
                <div class="kpi-label">5. LEAD &amp; APPLICATION PIPELINE</div>
                <div class="chart-sub">Website enquiries, pilot conversions, and placement activity</div>
              </div>
              <button type="button" class="btn btn-sm" (click)="go('/super-admin/leads')">Leads Inbox &rarr;</button>
            </div>
            <div class="bar-stack">
              @for (stage of pipelineStages(); track stage.label) {
                <div class="bar-row">
                  <div class="bar-meta">
                    <span class="bar-name">{{ stage.label }}</span>
                    <span class="bar-val">{{ stage.count }}</span>
                  </div>
                  <div class="bar-track">
                    <div class="bar-fill" [style.width.%]="stage.pct" [style.background]="stage.color"></div>
                  </div>
                </div>
              }
            </div>
          </div>

          <div class="saas-card chart-card">
            <div class="chart-head">
              <div>
                <div class="kpi-label">6. TOP ORGANIZATIONS BY UTILIZATION</div>
                <div class="chart-sub">Seat fill vs. AI token consumption across active tenants</div>
              </div>
              <span class="badge badge-green">Top {{ topOrgUsage().length }}</span>
            </div>
            <div class="bar-stack">
              @for (org of topOrgUsage(); track org.id) {
                <div class="bar-row">
                  <div class="bar-meta">
                    <span class="bar-name">{{ org.name }}</span>
                    <span class="bar-val">{{ org.seatsUsed }}/{{ org.maxSeats }} seats &middot; {{ org.tokenPct }}% tokens</span>
                  </div>
                  <div class="dual-bars">
                    <div class="bar-track"><div class="bar-fill" [style.width.%]="org.seatPct" style="background:#0071e3"></div></div>
                    <div class="bar-track"><div class="bar-fill" [style.width.%]="org.tokenPct" style="background:#059669"></div></div>
                  </div>
                </div>
              } @empty {
                <div class="muted">Provision an organization to track utilization.</div>
              }
            </div>
          </div>
        </section>
      } @else {
        <div class="module-head">
          <div>
            <h2 class="mod-title">{{ moduleMeta().title }}</h2>
            <p class="muted">{{ moduleMeta().subtitle }}</p>
          </div>
          <div class="head-right">
            @if (section() === 'institutes' || section() === 'matrix') {
              <button type="button" class="btn btn-sm" (click)="exportOrgsCsv()">Export CSV</button>
              <button type="button" class="btn btn-sm btn-accent" (click)="openOrgModal()">+ New Organization</button>
            } @else if (section() === 'individuals') {
              <button type="button" class="btn btn-sm btn-accent" (click)="openIndModal()">+ New Individual</button>
            } @else if (section() === 'leads') {
              <button type="button" class="btn btn-sm" (click)="loadEnquiries()">Refresh Leads</button>
              <button type="button" class="btn btn-sm btn-accent" (click)="openOrgModal()">+ Provision Org</button>
            }
          </div>
        </div>

        <section class="saas-card">
          @if (section() === 'institutes' || section() === 'matrix' || section() === 'individuals') {
            <div class="card-head">
              <div class="filter-bar" style="margin-bottom:0">
                <input
                  type="search"
                  class="search-input"
                  [placeholder]="section() === 'individuals' ? 'Search candidate name, email, city...' : 'Search org, email, or region...'"
                  [ngModel]="query()"
                  (ngModelChange)="setQuery($event)"
                />
                @if (section() === 'institutes' || section() === 'matrix') {
                  <select class="f-sel" [ngModel]="statusFilter()" (ngModelChange)="statusFilter.set($event); orgPage.set(1)">
                    <option value="ALL">All Statuses</option>
                    <option value="ACTIVE">Active Only</option>
                    <option value="SUSPENDED">Suspended / Paused</option>
                  </select>
                  <select class="f-sel" [ngModel]="planFilter()" (ngModelChange)="planFilter.set($event); orgPage.set(1)">
                    <option value="ALL">All Plans</option>
                    <option value="Starter">Starter</option>
                    <option value="Growth">Growth</option>
                    <option value="Enterprise">Enterprise</option>
                    <option value="Custom">Custom / Pilot</option>
                  </select>
                  <select class="f-sel" [ngModel]="sortBy()" (ngModelChange)="sortBy.set($event); orgPage.set(1)">
                    <option value="newest">Sort: Newest</option>
                    <option value="seats">Sort: Most Seats Used</option>
                    <option value="tokens">Sort: Most Tokens Used</option>
                    <option value="name">Sort: Name (A–Z)</option>
                  </select>
                }
              </div>
              <span class="muted">
                @if (section() === 'individuals') {
                  {{ filteredIndividuals().length }} candidate(s)
                } @else {
                  {{ filteredInstitutes().length }} organization(s)
                }
              </span>
            </div>
          }

          @if (provisionedCreds(); as creds) {
            <div class="creds-banner">
              <div>
                <div class="title-row">
                  <strong>{{ creds.label }} Provisioned!</strong>
                  <span class="badge badge-blue">{{ creds.role }}</span>
                  <span class="badge badge-slate">{{ creds.portalLabel }}</span>
                </div>
                <div class="creds-line">
                  <span>User UUID: <code>{{ creds.userId }}</code></span>
                  @if (creds.entityId) {
                    <span>Record UUID: <code>{{ creds.entityId }}</code></span>
                  }
                </div>
                <div class="creds-line">
                  <span>Email: <code>{{ creds.email }}</code></span>
                  <span>Temp Password: <code>{{ creds.tempPassword }}</code></span>
                  <span class="badge" [class.badge-green]="creds.emailSent" [class.badge-amber]="!creds.emailSent">
                    {{ creds.emailSent ? 'Welcome Email Sent' : 'Copy & Share Manually' }}
                  </span>
                </div>
              </div>
              <div class="action-row">
                <button type="button" class="btn btn-sm btn-accent" (click)="copyCreds(creds)">Copy Login</button>
                <button type="button" class="btn btn-sm" (click)="provisionedCreds.set(null)">Dismiss</button>
              </div>
            </div>
          }

          @if (section() === 'institutes') {
          <div class="list-stack">
            @for (inst of pagedInstitutes(); track inst.id) {
              <div class="inst-card">
                <div class="inst-top">
                  <div>
                    <div class="title-row">
                      <strong>{{ inst.name }}</strong>
                      <span
                        class="badge"
                        [class.badge-green]="inst.status === 'ACTIVE'"
                        [class.badge-rose]="inst.status !== 'ACTIVE'"
                      >
                        {{ inst.status }}
                      </span>
                      @if (inst.trial_ends_at) {
                        <span class="badge" [class.badge-amber]="trialDaysOf(inst) > 0" [class.badge-rose]="trialDaysOf(inst) <= 0">
                          {{ trialDaysOf(inst) > 0 ? ('Pilot: ' + trialDaysOf(inst) + 'd left') : 'Trial Expired' }}
                        </span>
                      }
                      <span class="badge badge-blue">{{ planTierOf(inst) }}</span>
                      <span class="badge badge-slate">
                        Seats: {{ inst.candidates_created_count || 0 }} / {{ inst.max_candidates || 0 }}
                      </span>
                      <span class="badge badge-slate">
                        Tokens: {{ (inst.tokens_used || 0).toLocaleString() }} / {{ (inst.token_limit || 0).toLocaleString() }}
                      </span>
                    </div>
                    <div class="muted meta-line">
                      {{ inst.admin_email || 'No admin email' }}
                      @if (inst.granted_regions?.length) { &middot; {{ inst.granted_regions?.join(', ') }} }
                      @if (inst.created_at) { &middot; Joined {{ inst.created_at | date: 'mediumDate' }} }
                    </div>
                    <div class="mod-row">
                      @for (m of coreFeatures; track m.key) {
                        <button
                          type="button"
                          class="mod-pill"
                          [disabled]="savingOrgId() === inst.id"
                          [class.active]="hasModule(inst, m.key)"
                          (click)="toggleModule(inst, m.key)"
                        >
                          {{ hasModule(inst, m.key) ? '✓ ' : '+ ' }}{{ m.label }}
                        </button>
                      }
                    </div>
                  </div>

                  <div class="action-row">
                    @if (inst.trial_ends_at) {
                      <button type="button" class="btn btn-sm btn-accent" (click)="convertPilotToPaid(inst)">
                        Convert to Paid
                      </button>
                    }
                    <button
                      type="button"
                      class="btn btn-sm btn-recharge"
                      (click)="toggleQuickRecharge(inst)"
                    >
                      {{ rechargingId() === inst.id ? 'Cancel' : '+ Recharge' }}
                    </button>
                    <button
                      type="button"
                      class="btn btn-sm"
                      (click)="toggleStatus(inst)"
                    >
                      {{ inst.status === 'ACTIVE' ? 'Suspend' : 'Activate' }}
                    </button>
                    <button
                      type="button"
                      class="btn btn-sm"
                      (click)="toggleEdit(inst)"
                    >
                      {{ editingId() === inst.id ? 'Cancel' : 'Edit Quotas' }}
                    </button>
                  </div>
                </div>

                @if (rechargingId() === inst.id) {
                  <div class="edit-bar">
                    <label class="inline-field">
                      <span>Add AI Tokens</span>
                      <input type="number" min="10000" step="50000" [ngModel]="addTokensAmount()" (ngModelChange)="addTokensAmount.set(+$event)" />
                    </label>
                    <button type="button" class="btn btn-sm" (click)="addTokensAmount.set(250000)">+250K</button>
                    <button type="button" class="btn btn-sm" (click)="addTokensAmount.set(500000)">+500K</button>
                    <button type="button" class="btn btn-sm" (click)="addTokensAmount.set(1000000)">+1M</button>
                    <button type="button" class="btn btn-sm btn-accent" (click)="submitDirectRecharge(inst)">
                      Recharge Now
                    </button>
                  </div>
                }

                @if (editingId() === inst.id) {
                  <div class="edit-bar">
                    <label class="inline-field">
                      <span>Max Seats</span>
                      <input type="number" min="1" [ngModel]="editSeats()" (ngModelChange)="editSeats.set(+$event)" />
                    </label>
                    <label class="inline-field">
                      <span>Token Limit</span>
                      <input type="number" min="0" step="1000" [ngModel]="editTokens()" (ngModelChange)="editTokens.set(+$event)" />
                    </label>
                    <button type="button" class="btn btn-sm btn-accent" (click)="saveQuotas(inst)">
                      Save Quotas
                    </button>
                  </div>
                }
              </div>
            } @empty {
              <div class="muted empty">No matching institutes found.</div>
            }
          </div>
          @if (orgTotalPages() > 1) {
            <div class="pager">
              <button type="button" class="btn btn-sm" [disabled]="orgPage() <= 1" (click)="orgPage.set(orgPage() - 1)">&larr; Prev</button>
              <span class="muted">Page {{ orgPage() }} of {{ orgTotalPages() }} ({{ filteredInstitutes().length }} total)</span>
              <button type="button" class="btn btn-sm" [disabled]="orgPage() >= orgTotalPages()" (click)="orgPage.set(orgPage() + 1)">Next &rarr;</button>
            </div>
          }
        } @else if (section() === 'matrix') {
          <div class="matrix-stack">
            <p class="muted matrix-note">
              Control which Core and Business modules are enabled per organization. Changes apply immediately to each organization&rsquo;s sidebar and workspace.
            </p>
            @for (inst of pagedInstitutes(); track inst.id) {
              <div class="inst-card">
                <div class="matrix-head">
                  <div class="title-row">
                    <strong>{{ inst.name }}</strong>
                    <span class="badge badge-blue">{{ planTierOf(inst) }}</span>
                    @if (savingOrgId() === inst.id) {
                      <span class="muted" style="font-size:12px">Saving&hellip;</span>
                    }
                  </div>
                  <div class="preset-row">
                    <span class="muted preset-lbl">Plan Preset:</span>
                    @for (preset of planPresetNames; track preset) {
                      <button
                        type="button"
                        class="btn btn-sm"
                        [class.btn-accent]="planTierOf(inst) === preset"
                        [disabled]="savingOrgId() === inst.id"
                        (click)="applyPlanPreset(inst, preset)"
                      >
                        {{ preset }}
                      </button>
                    }
                  </div>
                </div>

                <div class="matrix-group">
                  <div class="group-lbl">CORE PLATFORM</div>
                  <div class="mod-row">
                    @for (m of coreFeatures; track m.key) {
                      <button
                        type="button"
                        class="mod-pill"
                        [disabled]="savingOrgId() === inst.id"
                        [class.active]="hasModule(inst, m.key)"
                        (click)="toggleModule(inst, m.key)"
                      >
                        {{ hasModule(inst, m.key) ? '✓ ' : '+ ' }}{{ m.label }}
                      </button>
                    }
                  </div>
                </div>

                <div class="matrix-group">
                  <div class="group-lbl">BUSINESS MODULES</div>
                  <div class="mod-row">
                    @for (m of businessFeatures; track m.key) {
                      <button
                        type="button"
                        class="mod-pill"
                        [disabled]="savingOrgId() === inst.id"
                        [class.active]="hasModule(inst, m.key)"
                        (click)="toggleModule(inst, m.key)"
                      >
                        {{ hasModule(inst, m.key) ? '✓ ' : '+ ' }}{{ m.label }}
                      </button>
                    }
                  </div>
                </div>
              </div>
            } @empty {
              <div class="muted empty">No organizations match your search.</div>
            }
          </div>
        } @else if (section() === 'requests') {
          <div class="req-sections">
            <div>
              <h3 class="sub-h3">Pending AI Token Recharge Requests ({{ store.rechargeRequests().length }})</h3>
              <div class="list-stack">
                @for (r of store.rechargeRequests(); track r.id) {
                  <div class="inst-card">
                    <div class="inst-top">
                      <div>
                        <div class="title-row">
                          <strong>{{ r.tenantName }}</strong>
                          <span class="badge badge-blue">{{ r.tenantType }}</span>
                          <span class="badge badge-green">+{{ r.requestedTokens.toLocaleString() }} tokens</span>
                        </div>
                        <div class="muted meta-line">
                          {{ r.requesterEmail }}
                          @if (r.note) { &middot; "{{ r.note }}" }
                        </div>
                      </div>
                      <div class="action-row">
                        <button type="button" class="btn btn-sm btn-accent" (click)="store.resolveRechargeRequest(r.id, 'APPROVE')">
                          Approve &amp; Recharge
                        </button>
                        <button type="button" class="btn btn-sm" (click)="store.resolveRechargeRequest(r.id, 'REJECT')">
                          Reject
                        </button>
                      </div>
                    </div>
                  </div>
                } @empty {
                  <div class="muted empty">No pending AI token recharge requests.</div>
                }
              </div>
            </div>

            <div>
              <h3 class="sub-h3">Pending Candidate Seat Top-Up Requests ({{ store.seatTopupRequests().length }})</h3>
              <div class="list-stack">
                @for (s of store.seatTopupRequests(); track s.id) {
                  <div class="inst-card">
                    <div class="inst-top">
                      <div>
                        <div class="title-row">
                          <strong>{{ s.tenantName }}</strong>
                          <span class="badge badge-amber">+{{ s.requestedSeats }} seats</span>
                          @if (s.currentMaxCandidates != null) {
                            <span class="badge badge-slate">Current max: {{ s.currentMaxCandidates }}</span>
                          }
                        </div>
                        <div class="muted meta-line">
                          {{ s.requesterEmail }}
                          @if (s.note) { &middot; "{{ s.note }}" }
                        </div>
                      </div>
                      <div class="action-row">
                        <button type="button" class="btn btn-sm btn-accent" (click)="store.resolveSeatTopupRequest(s.id, 'APPROVE')">
                          Approve &amp; Add Seats
                        </button>
                        <button type="button" class="btn btn-sm" (click)="store.resolveSeatTopupRequest(s.id, 'REJECT')">
                          Reject
                        </button>
                      </div>
                    </div>
                  </div>
                } @empty {
                  <div class="muted empty">No pending seat top-up requests.</div>
                }
              </div>
            </div>
          </div>
        } @else if (section() === 'individuals') {
          <div class="list-stack">
            @for (u of pagedIndividuals(); track u.id) {
              <div class="inst-card">
                <div class="inst-top">
                  <div>
                    <div class="title-row">
                      <strong>{{ u.locked_full_name }}</strong>
                      <span class="badge" [class.badge-green]="u.status === 'ACTIVE'" [class.badge-amber]="u.status !== 'ACTIVE'">
                        {{ u.status }}
                      </span>
                      <span class="badge badge-slate">Naukri: {{ u.portalRuns.naukri.applied || 0 }}</span>
                      <span class="badge badge-slate">Global: {{ u.globalSummary?.total || 0 }}</span>
                    </div>
                    <div class="muted meta-line">{{ u.email }} &middot; {{ u.current_location || 'India' }}</div>
                  </div>
                  <div class="action-row">
                    <button type="button" class="btn btn-sm" (click)="go('/auto-apply')">Auto-Apply</button>
                    <button type="button" class="btn btn-sm" (click)="go('/markets')">Markets</button>
                    <button type="button" class="btn btn-sm" (click)="go('/logs')">Logs</button>
                  </div>
                </div>
              </div>
            } @empty {
              <div class="muted empty">No direct candidates found.</div>
            }
          </div>
          @if (indTotalPages() > 1) {
            <div class="pager">
              <button type="button" class="btn btn-sm" [disabled]="indPage() <= 1" (click)="indPage.set(indPage() - 1)">&larr; Prev</button>
              <span class="muted">Page {{ indPage() }} of {{ indTotalPages() }} ({{ filteredIndividuals().length }} total)</span>
              <button type="button" class="btn btn-sm" [disabled]="indPage() >= indTotalPages()" (click)="indPage.set(indPage() + 1)">Next &rarr;</button>
            </div>
          }
        } @else if (section() === 'leads') {
          <div class="list-stack">
            @for (lead of pagedLeads(); track lead.id) {
              <div class="inst-card">
                <div class="inst-top">
                  <div>
                    <div class="title-row">
                      <strong>{{ lead.organization || lead.name }}</strong>
                      <span class="badge badge-blue">{{ lead.interest || 'Demo' }}</span>
                      @if (lead.volume) {
                        <span class="badge badge-slate">{{ lead.volume }} seats</span>
                      }
                      <span class="badge badge-green">{{ lead.status || 'RECEIVED' }}</span>
                    </div>
                    <div class="muted meta-line">
                      {{ lead.name }} &middot; {{ lead.email }}@if (lead.phone) { &middot; {{ lead.phone }} }
                    </div>
                    @if (lead.message) {
                      <div class="muted" style="margin-top:6px;font-size:12.5px">{{ lead.message }}</div>
                    }
                  </div>
                  <div class="action-row">
                    @if (!(lead.interest || '').toLowerCase().includes('career')) {
                      <button type="button" class="btn btn-sm btn-accent" (click)="convertLeadToOrg(lead)">
                        Provision Org &rarr;
                      </button>
                    }
                  </div>
                </div>
              </div>
            } @empty {
              <div class="muted empty">No website enquiries or pilot requests recorded yet.</div>
            }
          </div>
          @if (leadTotalPages() > 1) {
            <div class="pager">
              <button type="button" class="btn btn-sm" [disabled]="leadPage() <= 1" (click)="leadPage.set(leadPage() - 1)">&larr; Prev</button>
              <span class="muted">Page {{ leadPage() }} of {{ leadTotalPages() }} ({{ enquiries().length }} total)</span>
              <button type="button" class="btn btn-sm" [disabled]="leadPage() >= leadTotalPages()" (click)="leadPage.set(leadPage() + 1)">Next &rarr;</button>
            </div>
          }
        }
        </section>
      }

      @if (orgModalOpen()) {
        <div class="modal-backdrop" (click)="orgModalOpen.set(false)">
          <form class="modal-box" (click)="$event.stopPropagation()" (ngSubmit)="submitCreateOrg()">
            <div class="modal-head">
              <h3>Provision Organization / Institute Admin</h3>
              <button type="button" class="btn btn-sm" (click)="orgModalOpen.set(false)">Close</button>
            </div>
            <div class="modal-body">
              <div class="form-2">
                <label class="m-field">
                  <span>Organization / Academy Name *</span>
                  <input type="text" name="orgName" required placeholder="Apex Career Academy" [ngModel]="orgName()" (ngModelChange)="orgName.set($event)" />
                </label>
                <label class="m-field">
                  <span>Admin Work Email *</span>
                  <input type="email" name="orgEmail" required placeholder="admin@academy.com" [ngModel]="orgEmail()" (ngModelChange)="orgEmail.set($event)" />
                </label>
              </div>
              <div class="form-2">
                <label class="m-field">
                  <span>Business Plan Tier</span>
                  <select name="orgPlan" [ngModel]="orgPlan()" (ngModelChange)="applyOrgPlanTemplate($event)">
                    <option value="Pilot">7-Day Free Pilot (5 seats · 250K tokens)</option>
                    <option value="Starter">Starter Institute ($99/mo · 25 seats)</option>
                    <option value="Growth">Growth Academy ($249/mo · 100 seats)</option>
                    <option value="Enterprise">Enterprise (Custom · 500 seats)</option>
                  </select>
                </label>
                <label class="m-field">
                  <span>Primary Hiring Region</span>
                  <select name="orgRegion" [ngModel]="orgRegion()" (ngModelChange)="orgRegion.set($event)">
                    <option value="Worldwide">Worldwide</option>
                    <option value="India">India</option>
                    <option value="United States">United States</option>
                    <option value="United Kingdom">United Kingdom</option>
                    <option value="Europe">Europe</option>
                    <option value="UAE">UAE / MENA</option>
                    <option value="Singapore">Singapore / APAC</option>
                  </select>
                </label>
              </div>
              <div class="form-2">
                <label class="m-field">
                  <span>Candidate Seat Quota</span>
                  <input type="number" name="orgSeats" min="1" max="5000" [ngModel]="orgSeats()" (ngModelChange)="orgSeats.set(+$event)" />
                </label>
                <label class="m-field">
                  <span>AI Token Limit</span>
                  <input type="number" name="orgTokens" min="10000" step="50000" [ngModel]="orgTokens()" (ngModelChange)="orgTokens.set(+$event)" />
                </label>
              </div>
              @if (modalError()) {
                <div class="err-line">{{ modalError() }}</div>
              }
              <button type="submit" class="btn btn-accent" style="width:100%;justify-content:center" [disabled]="creatingTenant()">
                {{ creatingTenant() ? 'Provisioning Organization...' : 'Create Organization & Send Credentials' }}
              </button>
            </div>
          </form>
        </div>
      }

      @if (indModalOpen()) {
        <div class="modal-backdrop" (click)="indModalOpen.set(false)">
          <form class="modal-box" (click)="$event.stopPropagation()" (ngSubmit)="submitCreateIndividual()">
            <div class="modal-head">
              <h3>Provision Individual / Personal Account (Job Seeker Pro)</h3>
              <button type="button" class="btn btn-sm" (click)="indModalOpen.set(false)">Close</button>
            </div>
            <div class="modal-body">
              <div class="form-2">
                <label class="m-field">
                  <span>Candidate Full Name *</span>
                  <input type="text" name="indName" required placeholder="Alex Morgan" [ngModel]="indName()" (ngModelChange)="indName.set($event)" />
                </label>
                <label class="m-field">
                  <span>Email Address *</span>
                  <input type="email" name="indEmail" required placeholder="alex@domain.com" [ngModel]="indEmail()" (ngModelChange)="indEmail.set($event)" />
                </label>
              </div>
              <label class="m-field">
                <span>Target Hiring Region</span>
                <select name="indRegion" [ngModel]="indRegion()" (ngModelChange)="indRegion.set($event)">
                  <option value="Worldwide">Worldwide</option>
                  <option value="India">India</option>
                  <option value="United States">United States</option>
                  <option value="United Kingdom">United Kingdom</option>
                  <option value="Europe">Europe</option>
                  <option value="UAE">UAE / MENA</option>
                  <option value="Singapore">Singapore / APAC</option>
                </select>
              </label>
              @if (modalError()) {
                <div class="err-line">{{ modalError() }}</div>
              }
              <button type="submit" class="btn btn-accent" style="width:100%;justify-content:center" [disabled]="creatingTenant()">
                {{ creatingTenant() ? 'Provisioning Account...' : 'Create Personal Account & Send Credentials' }}
              </button>
            </div>
          </form>
        </div>
      }
    </div>
  `,
  styles: [`
    .father-stack { display: flex; flex-direction: column; gap: 16px; }
    .module-head { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: flex-end; gap: 12px; }
    .mod-title { margin: 0 0 3px; font-size: 20px; font-weight: 800; letter-spacing: -0.02em; color: #0b0f19; }
    .kpi-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(175px, 1fr)); gap: 12px; }
    .charts-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(360px, 1fr)); gap: 14px; }
    .col-chart { display: grid; grid-template-columns: repeat(auto-fit, minmax(54px, 1fr)); gap: 10px; align-items: end; height: 148px; padding-top: 8px; }
    .col-item { display: flex; flex-direction: column; align-items: center; gap: 5px; height: 100%; }
    .col-pct { font-size: 11px; font-weight: 700; color: #0b0f19; }
    .col-track { flex: 1; width: 22px; border-radius: 999px; background: rgba(15, 23, 42, 0.08); display: flex; align-items: flex-end; overflow: hidden; }
    .col-fill { width: 100%; border-radius: 999px; transition: height 300ms ease; min-height: 4px; }
    .col-lbl { font-size: 10.5px; font-weight: 600; color: #64748b; text-align: center; line-height: 1.2; }
    .dual-bars { display: flex; flex-direction: column; gap: 4px; }
    .chart-card { display: flex; flex-direction: column; gap: 14px; }
    .chart-head { display: flex; justify-content: space-between; align-items: flex-start; gap: 10px; flex-wrap: wrap; }
    .chart-sub { font-size: 12px; color: #64748b; margin-top: 2px; }
    .bar-stack { display: flex; flex-direction: column; gap: 10px; }
    .bar-row { display: flex; flex-direction: column; gap: 4px; }
    .bar-meta { display: flex; justify-content: space-between; font-size: 12.2px; }
    .bar-name { font-weight: 700; color: #0b0f19; }
    .bar-val { color: #64748b; font-weight: 600; }
    .bar-track { height: 7px; border-radius: 999px; background: rgba(15, 23, 42, 0.08); overflow: hidden; }
    .bar-fill { height: 100%; border-radius: 999px; transition: width 300ms ease; }
    .ring-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 10px; text-align: center; }
    .ring-item { display: flex; flex-direction: column; align-items: center; gap: 4px; }
    .donut { width: 72px; height: 72px; }
    .donut-bg { fill: none; stroke: rgba(15, 23, 42, 0.08); stroke-width: 4; }
    .donut-seg { fill: none; stroke-width: 4; stroke-linecap: round; transition: stroke-dasharray 300ms ease; }
    .donut-txt { font-size: 9px; font-weight: 800; fill: #0b0f19; text-anchor: middle; }
    .ring-lbl { font-size: 12px; font-weight: 700; color: #0b0f19; }
    .filter-bar { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin-bottom: 14px; }
    .f-sel { height: 34px !important; font-size: 12.5px !important; padding: 0 30px 0 10px !important; }
    .pager { display: flex; justify-content: space-between; align-items: center; gap: 10px; margin-top: 14px; padding-top: 12px; border-top: 1px solid rgba(15, 23, 42, 0.08); }
    .kpi-card { display: flex; flex-direction: column; gap: 4px; }
    .kpi-label { font-size: 11px; font-weight: 700; color: #64748b; letter-spacing: 0.04em; }
    .kpi-val { font-size: 24px; font-weight: 700; color: #0f172a; }
    .kpi-val.blue { color: #2563eb; }
    .card-head { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 12px; padding-bottom: 14px; border-bottom: 1px solid #e2e8f0; margin-bottom: 14px; }
    .tab-bar { display: flex; gap: 8px; flex-wrap: wrap; }
    .head-right { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
    .search-input { width: 220px; }
    .creds-banner { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 12px; padding: 14px 16px; border-radius: 14px; background: rgba(236, 253, 245, 0.92); border: 1px solid #6ee7b7; margin-bottom: 14px; font-size: 13px; color: #065f46; }
    .creds-line { display: flex; flex-wrap: wrap; align-items: center; gap: 12px; margin-top: 6px; }
    .creds-line code { background: rgba(255,255,255,0.85); padding: 2px 7px; border-radius: 6px; font-weight: 700; color: #0b0f19; }
    .modal-backdrop { position: fixed; inset: 0; background: rgba(15,23,42,0.42); backdrop-filter: blur(8px); display: flex; align-items: center; justify-content: center; padding: 20px; z-index: 1600; }
    .modal-box { background: linear-gradient(145deg, rgba(255,255,255,0.96), rgba(255,255,255,0.86)); backdrop-filter: blur(32px); border: 1px solid rgba(255,255,255,0.92); outline: 1px solid rgba(15,23,42,0.08); border-radius: 20px; width: min(560px, 100%); overflow: hidden; box-shadow: 0 24px 60px rgba(15,23,42,0.22); }
    .modal-head { display: flex; justify-content: space-between; align-items: center; gap: 10px; padding: 16px 20px; border-bottom: 1px solid rgba(15,23,42,0.08); }
    .modal-head h3 { margin: 0; font-size: 15.5px; font-weight: 800; color: #0b0f19; }
    .modal-body { padding: 18px 20px; display: flex; flex-direction: column; gap: 14px; }
    .form-2 { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; }
    .m-field { display: flex; flex-direction: column; gap: 5px; font-size: 12.5px; font-weight: 700; color: #0b0f19; }
    .err-line { background: #fef2f2; color: #b91c1c; border: 1px solid #fecaca; border-radius: 10px; padding: 9px 12px; font-size: 12.5px; font-weight: 600; }
    .list-stack { display: flex; flex-direction: column; gap: 10px; }
    .inst-card { border: 1px solid #e2e8f0; border-radius: 10px; padding: 14px 16px; background: #fff; display: flex; flex-direction: column; gap: 10px; }
    .inst-top { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: flex-start; gap: 12px; }
    .title-row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
    .meta-line { margin-top: 4px; }
    .mod-row { display: flex; gap: 6px; margin-top: 8px; flex-wrap: wrap; }
    .mod-pill { border: 1px solid #e2e8f0; background: #f8fafc; color: #64748b; border-radius: 999px; padding: 3px 10px; font-size: 11.5px; font-weight: 600; cursor: pointer; }
    .mod-pill.active { border-color: #86efac; background: #f0fdf4; color: #166534; }
    .mod-pill:disabled { opacity: 0.6; cursor: wait; }
    .matrix-stack { display: flex; flex-direction: column; gap: 12px; }
    .matrix-note { margin: 0; font-size: 12.5px; }
    .matrix-head { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 10px; padding-bottom: 10px; border-bottom: 1px solid #f1f5f9; }
    .preset-row { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
    .preset-lbl { font-size: 12px; font-weight: 600; }
    .matrix-group { display: flex; flex-direction: column; gap: 4px; }
    .group-lbl { font-size: 10.5px; font-weight: 700; color: #64748b; letter-spacing: 0.04em; }
    .action-row { display: flex; gap: 8px; flex-wrap: wrap; }
    .btn-recharge { border-color: #fed7aa; background: #fff7ed; color: #c2410c; font-weight: 600; }
    .req-alert { display: flex; justify-content: space-between; align-items: center; gap: 12px; flex-wrap: wrap; background: #fff7ed; border: 1px solid #fed7aa; color: #9a3412; border-radius: 10px; padding: 11px 16px; font-size: 13px; }
    .req-sections { display: flex; flex-direction: column; gap: 18px; }
    .sub-h3 { margin: 0 0 10px; font-size: 13.5px; color: #0f172a; }
    .edit-bar { display: flex; flex-wrap: wrap; align-items: flex-end; gap: 12px; padding-top: 10px; border-top: 1px solid #f1f5f9; }
    .inline-field { display: flex; flex-direction: column; gap: 4px; font-size: 12px; font-weight: 600; color: #334155; }
    .inline-field input { width: 130px; }
    .empty { padding: 24px; text-align: center; }
  `],
})
export class FatherMfeComponent implements OnInit {
  readonly store = inject(InstituteStore);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);

  readonly section = signal<'analytics' | 'institutes' | 'matrix' | 'requests' | 'individuals' | 'leads'>('analytics');
  readonly query = signal('');
  readonly statusFilter = signal<'ALL' | 'ACTIVE' | 'SUSPENDED'>('ALL');
  readonly planFilter = signal<'ALL' | PlanTier>('ALL');
  readonly sortBy = signal<'newest' | 'seats' | 'tokens' | 'name'>('newest');
  readonly pageSize = 10;
  readonly orgPage = signal(1);
  readonly indPage = signal(1);
  readonly leadPage = signal(1);
  readonly editingId = signal<string | null>(null);
  readonly rechargingId = signal<string | null>(null);
  readonly savingOrgId = signal<string | null>(null);
  readonly addTokensAmount = signal(500000);
  readonly editSeats = signal(10);
  readonly editTokens = signal(10000);
  readonly coreFeatures = FEATURE_CATALOG.filter((f) => f.group === 'core');
  readonly businessFeatures = FEATURE_CATALOG.filter((f) => f.group === 'business');
  readonly planPresetNames: Array<Exclude<PlanTier, 'Custom'>> = ['Starter', 'Growth', 'Enterprise'];

  // Provisioning modals & website enquiries
  readonly orgModalOpen = signal(false);
  readonly indModalOpen = signal(false);
  readonly creatingTenant = signal(false);
  readonly modalError = signal<string | null>(null);
  readonly orgName = signal('');
  readonly orgEmail = signal('');
  readonly orgPlan = signal<'Pilot' | 'Starter' | 'Growth' | 'Enterprise'>('Pilot');
  readonly orgRegion = signal('Worldwide');
  readonly orgSeats = signal(5);
  readonly orgTokens = signal(250000);
  readonly indName = signal('');
  readonly indEmail = signal('');
  readonly indRegion = signal('Worldwide');
  readonly provisionedCreds = signal<{
    label: string;
    email: string;
    tempPassword: string;
    emailSent: boolean;
    userId: string;
    entityId?: string;
    role: string;
    portalLabel: string;
  } | null>(null);
  readonly enquiries = signal<Array<{ id: string; name: string; email: string; phone?: string; organization?: string; interest?: string; volume?: string; message?: string; status?: string }>>([]);

  ngOnInit(): void {
    const sec = this.route.snapshot.data['section'] as 'analytics' | 'institutes' | 'matrix' | 'requests' | 'individuals' | 'leads' | undefined;
    if (sec) this.section.set(sec);
    this.route.data.subscribe((d) => {
      if (d['section']) this.section.set(d['section']);
    });
    this.loadEnquiries();
  }

  readonly moduleMeta = computed(() => {
    switch (this.section()) {
      case 'institutes':
        return { title: 'Organizations', subtitle: 'Provision institutes, manage seat & AI token quotas, filter by plan or status, and export CSV.' };
      case 'matrix':
        return { title: 'Feature Matrix', subtitle: 'Enable or restrict platform modules per organization or apply Starter / Growth / Enterprise presets.' };
      case 'requests':
        return { title: 'Recharge & Seat Requests', subtitle: 'Approve or reject incoming AI token top-ups and candidate seat expansion requests.' };
      case 'individuals':
        return { title: 'Direct Candidates (B2C)', subtitle: 'Manage standalone Job Seeker Pro accounts not tied to any coaching institute.' };
      case 'leads':
        return { title: 'Enquiries & Pilot Leads', subtitle: 'Inbound website demo bookings, careers, and 7-day institute pilot requests.' };
      default:
        return { title: 'Executive Analytics & Platform Intelligence', subtitle: 'Real-time platform metrics.' };
    }
  });

  async loadEnquiries(): Promise<void> {
    try {
      const res = await this.store.api<{ rows?: Array<{ id: string; name: string; email: string; phone?: string; organization?: string; interest?: string; volume?: string; message?: string; status?: string }> }>('/api/business/admin/enquiries');
      this.enquiries.set(Array.isArray(res?.rows) ? res.rows : []);
    } catch {
      // Non-fatal if endpoint unavailable
    }
  }

  applyOrgPlanTemplate(plan: 'Pilot' | 'Starter' | 'Growth' | 'Enterprise'): void {
    this.orgPlan.set(plan);
    if (plan === 'Pilot') { this.orgSeats.set(5); this.orgTokens.set(250000); }
    else if (plan === 'Starter') { this.orgSeats.set(25); this.orgTokens.set(500000); }
    else if (plan === 'Growth') { this.orgSeats.set(100); this.orgTokens.set(2000000); }
    else { this.orgSeats.set(500); this.orgTokens.set(5000000); }
  }

  openOrgModal(): void {
    this.modalError.set(null);
    this.orgName.set('');
    this.orgEmail.set('');
    this.applyOrgPlanTemplate('Pilot');
    this.orgRegion.set('Worldwide');
    this.orgModalOpen.set(true);
  }

  openIndModal(): void {
    this.modalError.set(null);
    this.indName.set('');
    this.indEmail.set('');
    this.indRegion.set('Worldwide');
    this.indModalOpen.set(true);
  }

  convertLeadToOrg(lead: { name: string; email: string; organization?: string; interest?: string; volume?: string }): void {
    this.modalError.set(null);
    this.orgName.set(lead.organization || lead.name);
    this.orgEmail.set(lead.email);
    const vol = (lead.volume || '').toLowerCase();
    const intr = (lead.interest || '').toLowerCase();
    if (intr.includes('pilot')) this.applyOrgPlanTemplate('Pilot');
    else if (vol.includes('500') || intr.includes('enterprise')) this.applyOrgPlanTemplate('Enterprise');
    else if (vol.includes('100')) this.applyOrgPlanTemplate('Growth');
    else this.applyOrgPlanTemplate('Starter');
    this.orgRegion.set('Worldwide');
    this.orgModalOpen.set(true);
  }

  async submitCreateOrg(): Promise<void> {
    if (!this.orgName().trim() || !this.orgEmail().trim()) {
      this.modalError.set('Organization name and valid admin email are required.');
      return;
    }
    this.creatingTenant.set(true);
    this.modalError.set(null);
    const plan = this.orgPlan();
    const modules =
      plan === 'Pilot'
        ? [...PLAN_PRESETS.Starter, 'white_label']
        : [...PLAN_PRESETS[plan]];
    try {
      const res = await this.store.api<{
        institute?: { id: string };
        user?: { id: string; role: string };
        tempPassword?: string;
        emailSent?: boolean;
      }>('/api/father/create-tenant', {
        method: 'POST',
        body: JSON.stringify({
          tenantType: 'INSTITUTE',
          name: this.orgName().trim(),
          email: this.orgEmail().trim(),
          grantedModules: modules,
          grantedRegions: [this.orgRegion()],
          maxCandidates: this.orgSeats(),
          tokenLimit: this.orgTokens(),
          isPilot: plan === 'Pilot',
          trialDays: plan === 'Pilot' ? 7 : 0,
        }),
      });
      this.orgModalOpen.set(false);
      this.provisionedCreds.set({
        label: `Organization "${this.orgName().trim()}"`,
        email: this.orgEmail().trim(),
        tempPassword: res.tempPassword || '(emailed)',
        emailSent: Boolean(res.emailSent),
        userId: res.user?.id || '(created)',
        entityId: res.institute?.id,
        role: res.user?.role || 'INSTITUTE_ADMIN',
        portalLabel: 'Organization Console',
      });
      await this.store.refreshOverview();
    } catch (err) {
      this.modalError.set(err instanceof Error ? err.message : 'Failed to provision organization.');
    } finally {
      this.creatingTenant.set(false);
    }
  }

  async submitCreateIndividual(): Promise<void> {
    if (!this.indName().trim() || !this.indEmail().trim()) {
      this.modalError.set('Full name and valid email are required.');
      return;
    }
    this.creatingTenant.set(true);
    this.modalError.set(null);
    try {
      const res = await this.store.api<{
        candidate?: { id: string };
        user?: { id: string; role: string };
        tempPassword?: string;
        emailSent?: boolean;
      }>('/api/father/create-tenant', {
        method: 'POST',
        body: JSON.stringify({
          tenantType: 'INDIVIDUAL',
          lockedFullName: this.indName().trim(),
          email: this.indEmail().trim(),
          grantedModules: ['naukri', 'global', 'cv_builder', 'ai_interview_prep', 'interviews', 'insights'],
          grantedRegions: [this.indRegion()],
        }),
      });
      this.indModalOpen.set(false);
      this.provisionedCreds.set({
        label: `Personal Account "${this.indName().trim()}"`,
        email: this.indEmail().trim(),
        tempPassword: res.tempPassword || '(emailed)',
        emailSent: Boolean(res.emailSent),
        userId: res.user?.id || '(created)',
        entityId: res.candidate?.id,
        role: res.user?.role || 'INDIVIDUAL_USER',
        portalLabel: 'Direct Candidate Portal',
      });
      await this.store.refreshOverview();
    } catch (err) {
      this.modalError.set(err instanceof Error ? err.message : 'Failed to provision personal account.');
    } finally {
      this.creatingTenant.set(false);
    }
  }

  copyCreds(creds: { email: string; tempPassword: string }): void {
    navigator.clipboard?.writeText(`Email: ${creds.email}\nTemporary Password: ${creds.tempPassword}\nLogin: ${window.location.origin}`);
  }

  readonly totalPendingRequests = computed(
    () => this.store.rechargeRequests().length + this.store.seatTopupRequests().length
  );

  readonly individualUsers = computed(() =>
    this.store.students().filter((s) => !s.institute_id)
  );

  setQuery(val: string): void {
    this.query.set(val);
    this.orgPage.set(1);
    this.indPage.set(1);
    this.leadPage.set(1);
  }

  readonly filteredInstitutes = computed(() => {
    const q = this.query().trim().toLowerCase();
    const st = this.statusFilter();
    const pf = this.planFilter();
    const sort = this.sortBy();
    const list = this.store.institutes().filter((i) => {
      if (st === 'ACTIVE' && i.status !== 'ACTIVE') return false;
      if (st === 'SUSPENDED' && i.status === 'ACTIVE') return false;
      if (pf !== 'ALL' && this.planTierOf(i) !== pf) return false;
      if (!q) return true;
      return [i.name, i.admin_email || '', i.status, ...(i.granted_regions || [])]
        .join(' ')
        .toLowerCase()
        .includes(q);
    });
    return [...list].sort((a, b) => {
      if (sort === 'seats') return (b.candidates_created_count || 0) - (a.candidates_created_count || 0);
      if (sort === 'tokens') return (b.tokens_used || 0) - (a.tokens_used || 0);
      if (sort === 'name') return a.name.localeCompare(b.name);
      return String(b.created_at || '').localeCompare(String(a.created_at || ''));
    });
  });

  readonly orgTotalPages = computed(() => Math.max(1, Math.ceil(this.filteredInstitutes().length / this.pageSize)));
  readonly pagedInstitutes = computed(() => {
    const p = Math.min(this.orgPage(), this.orgTotalPages());
    const start = (p - 1) * this.pageSize;
    return this.filteredInstitutes().slice(start, start + this.pageSize);
  });

  readonly filteredIndividuals = computed(() => {
    const q = this.query().trim().toLowerCase();
    return this.individualUsers().filter(
      (u) =>
        !q ||
        [u.locked_full_name, u.email, u.current_location || ''].join(' ').toLowerCase().includes(q)
    );
  });

  readonly indTotalPages = computed(() => Math.max(1, Math.ceil(this.filteredIndividuals().length / this.pageSize)));
  readonly pagedIndividuals = computed(() => {
    const p = Math.min(this.indPage(), this.indTotalPages());
    const start = (p - 1) * this.pageSize;
    return this.filteredIndividuals().slice(start, start + this.pageSize);
  });

  readonly leadTotalPages = computed(() => Math.max(1, Math.ceil(this.enquiries().length / this.pageSize)));
  readonly pagedLeads = computed(() => {
    const p = Math.min(this.leadPage(), this.leadTotalPages());
    const start = (p - 1) * this.pageSize;
    return this.enquiries().slice(start, start + this.pageSize);
  });

  readonly totalSeatsUsed = computed(() =>
    this.store.institutes().reduce((acc, i) => acc + (i.candidates_created_count || 0), 0)
  );
  readonly totalSeatsCap = computed(() =>
    this.store.institutes().reduce((acc, i) => acc + (i.max_candidates || 0), 0)
  );
  readonly seatUtilPct = computed(() => {
    const cap = this.totalSeatsCap();
    return cap > 0 ? Math.min(100, Math.round((this.totalSeatsUsed() / cap) * 100)) : 0;
  });
  readonly tokenUtilPct = computed(() => {
    const used = this.store.fatherSummary()?.totalTokensUsed || 0;
    const lim = this.store.fatherSummary()?.totalTokenLimit || 0;
    return lim > 0 ? Math.min(100, Math.round((used / lim) * 100)) : 0;
  });
  readonly activeOrgPct = computed(() => {
    const tot = this.store.institutes().length;
    if (!tot) return 0;
    const act = this.store.institutes().filter((i) => i.status === 'ACTIVE').length;
    return Math.round((act / tot) * 100);
  });

  readonly estimatedMrrUsd = computed(() => {
    let mrr = this.individualUsers().length * 12;
    for (const inst of this.store.institutes()) {
      if (inst.status !== 'ACTIVE') continue;
      const tier = this.planTierOf(inst);
      if (tier === 'Starter') mrr += 99;
      else if (tier === 'Growth') mrr += 249;
      else if (tier === 'Enterprise') mrr += 799;
      else if ((inst.max_candidates || 0) > 5) mrr += 99;
    }
    return mrr;
  });

  readonly planDistribution = computed(() => {
    const insts = this.store.institutes();
    const tot = insts.length || 1;
    const counts: Record<PlanTier, number> = { Starter: 0, Growth: 0, Enterprise: 0, Custom: 0 };
    for (const i of insts) counts[this.planTierOf(i)] += 1;
    return [
      { tier: 'Starter ($99/mo)', count: counts.Starter, pct: Math.round((counts.Starter / tot) * 100), color: '#64748b' },
      { tier: 'Growth ($249/mo)', count: counts.Growth, pct: Math.round((counts.Growth / tot) * 100), color: '#0071e3' },
      { tier: 'Enterprise', count: counts.Enterprise, pct: Math.round((counts.Enterprise / tot) * 100), color: '#0f172a' },
      { tier: 'Pilot / Custom', count: counts.Custom, pct: Math.round((counts.Custom / tot) * 100), color: '#059669' },
    ];
  });

  readonly regionDistribution = computed(() => {
    const insts = this.store.institutes();
    const map = new Map<string, number>();
    for (const inst of insts) {
      const regs = inst.granted_regions?.length ? inst.granted_regions : ['Worldwide'];
      for (const r of regs) map.set(r, (map.get(r) || 0) + 1);
    }
    const total = Math.max(1, Array.from(map.values()).reduce((a, b) => a + b, 0));
    const palette = ['#0071e3', '#0f172a', '#059669', '#6366f1', '#d97706', '#64748b'];
    return Array.from(map.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 6)
      .map(([region, count], idx) => ({
        region,
        count,
        pct: Math.round((count / total) * 100),
        color: palette[idx % palette.length],
      }));
  });

  readonly moduleAdoption = computed(() => {
    const insts = this.store.institutes();
    const tot = Math.max(1, insts.length);
    const tracked: Array<{ key: FeatureKey; label: string; color: string }> = [
      { key: 'naukri', label: 'Portals', color: '#0071e3' },
      { key: 'markets', label: 'Markets', color: '#0f172a' },
      { key: 'cv_studio', label: 'CV Studio', color: '#059669' },
      { key: 'interviews', label: 'Interviews', color: '#6366f1' },
      { key: 'insights', label: 'Insights', color: '#0284c7' },
      { key: 'white_label', label: 'White-Label', color: '#d97706' },
    ];
    return tracked.map((m) => {
      const enabled = insts.filter((i) => this.hasModule(i, m.key)).length;
      return { ...m, count: enabled, pct: insts.length ? Math.round((enabled / tot) * 100) : 0 };
    });
  });

  readonly pipelineStages = computed(() => {
    const leads = this.enquiries().length;
    const orgs = this.store.institutes().length;
    const cands = this.store.fatherSummary()?.totalCandidates || 0;
    const apps = this.store.fatherSummary()?.totalApplications || 0;
    const maxVal = Math.max(1, leads, orgs, cands, apps);
    return [
      { label: 'Website Enquiries & Pilot Leads', count: leads, pct: Math.max(leads ? 8 : 0, Math.round((leads / maxVal) * 100)), color: '#6366f1' },
      { label: 'Provisioned Organizations', count: orgs, pct: Math.max(orgs ? 8 : 0, Math.round((orgs / maxVal) * 100)), color: '#0071e3' },
      { label: 'Active Platform Candidates', count: cands, pct: Math.max(cands ? 8 : 0, Math.round((cands / maxVal) * 100)), color: '#059669' },
      { label: 'Automated Applications Logged', count: apps, pct: Math.max(apps ? 8 : 0, Math.round((apps / maxVal) * 100)), color: '#0f172a' },
    ];
  });

  readonly topOrgUsage = computed(() => {
    return [...this.store.institutes()]
      .sort((a, b) => (b.candidates_created_count || 0) - (a.candidates_created_count || 0) || (b.tokens_used || 0) - (a.tokens_used || 0))
      .slice(0, 5)
      .map((i) => {
        const maxSeats = Math.max(1, i.max_candidates || 1);
        const maxTok = Math.max(1, i.token_limit || 1);
        return {
          id: i.id,
          name: i.name,
          seatsUsed: i.candidates_created_count || 0,
          maxSeats: i.max_candidates || 0,
          seatPct: Math.min(100, Math.round(((i.candidates_created_count || 0) / maxSeats) * 100)),
          tokenPct: Math.min(100, Math.round(((i.tokens_used || 0) / maxTok) * 100)),
        };
      });
  });

  exportOrgsCsv(): void {
    const header = ['Name', 'Admin Email', 'Status', 'Plan', 'Seats Used', 'Max Seats', 'Tokens Used', 'Token Limit', 'Regions'];
    const lines = this.filteredInstitutes().map((i) => [
      i.name,
      i.admin_email || '',
      i.status,
      this.planTierOf(i),
      i.candidates_created_count || 0,
      i.max_candidates || 0,
      i.tokens_used || 0,
      i.token_limit || 0,
      (i.granted_regions || []).join('; '),
    ]);
    const csv = [header, ...lines].map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `jobscout-organizations-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  planTierOf(inst: InstituteRecord): PlanTier {
    return detectPlanTier(inst.granted_modules);
  }

  trialDaysOf(inst: InstituteRecord): number {
    if (!inst.trial_ends_at) return 0;
    const ms = new Date(inst.trial_ends_at).getTime() - Date.now();
    return Math.max(0, Math.ceil(ms / 86400_000));
  }

  async convertPilotToPaid(inst: InstituteRecord): Promise<void> {
    await this.store.updateInstitute(inst.id, {
      status: 'ACTIVE',
      trial_ends_at: null,
      maxCandidates: Math.max(25, inst.max_candidates || 25),
      tokenLimit: Math.max(500000, inst.token_limit || 500000),
      grantedModules: [...PLAN_PRESETS.Starter],
    });
  }

  hasModule(inst: InstituteRecord, mod: FeatureKey): boolean {
    return sanitizeFeatureList(inst.granted_modules).includes(mod);
  }

  async toggleModule(inst: InstituteRecord, mod: FeatureKey): Promise<void> {
    if (this.savingOrgId()) return;
    const cur = sanitizeFeatureList(inst.granted_modules);
    const next = cur.includes(mod) ? cur.filter((m) => m !== mod) : [...cur, mod];
    this.savingOrgId.set(inst.id);
    try {
      await this.store.updateInstitute(inst.id, { grantedModules: next });
    } finally {
      this.savingOrgId.set(null);
    }
  }

  async applyPlanPreset(inst: InstituteRecord, preset: Exclude<PlanTier, 'Custom'>): Promise<void> {
    if (this.savingOrgId()) return;
    this.savingOrgId.set(inst.id);
    try {
      await this.store.updateInstitute(inst.id, {
        grantedModules: [...PLAN_PRESETS[preset]],
      });
    } finally {
      this.savingOrgId.set(null);
    }
  }

  async toggleStatus(inst: InstituteRecord): Promise<void> {
    const next = inst.status === 'ACTIVE' ? 'SUSPENDED' : 'ACTIVE';
    await this.store.updateInstitute(inst.id, { status: next });
  }

  toggleQuickRecharge(inst: InstituteRecord): void {
    if (this.rechargingId() === inst.id) {
      this.rechargingId.set(null);
      return;
    }
    this.editingId.set(null);
    this.rechargingId.set(inst.id);
    this.addTokensAmount.set(500000);
  }

  async submitDirectRecharge(inst: InstituteRecord): Promise<void> {
    if (this.addTokensAmount() <= 0) return;
    await this.store.rechargeInstituteTokens(inst.id, this.addTokensAmount());
    this.rechargingId.set(null);
  }

  toggleEdit(inst: InstituteRecord): void {
    if (this.editingId() === inst.id) {
      this.editingId.set(null);
      return;
    }
    this.editingId.set(inst.id);
    this.editSeats.set(inst.max_candidates || 10);
    this.editTokens.set(inst.token_limit || 10000);
  }

  async saveQuotas(inst: InstituteRecord): Promise<void> {
    await this.store.updateInstitute(inst.id, {
      maxCandidates: this.editSeats(),
      tokenLimit: this.editTokens(),
    });
    this.editingId.set(null);
  }

  go(path: string): void {
    this.router.navigateByUrl(path);
  }
}

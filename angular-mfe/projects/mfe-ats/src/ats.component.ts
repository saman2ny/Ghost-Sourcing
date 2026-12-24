/**
 * Micro-Frontend: Direct Career Boards (`mfe-ats`).
 *
 * Responsibility: renders the unified worldwide ATS + JobSpy job directory with
 * searchable cascading filters, Early Applicant / Fresh / Stale freshness color
 * coding, compact auto-sync header + JobSpy status popover, pagination, and the
 * modular Fill & Apply slide-over drawer.
 */

import { Component, HostListener, OnDestroy, OnInit, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { InstituteStore } from '@mfe/shared-api';
import {
  ApplicantWindow,
  AtsBoardItem,
  AtsJobItem,
  EnrichmentStatus,
  EnterpriseSyncStatusInfo,
  JobSpySyncStatusInfo,
  SyncStatusInfo,
} from './models/ats.models';
import { AtsApiService } from './services/ats-api.service';
import { FillApplyDrawerComponent } from './components/fill-apply-drawer.component';

@Component({
  selector: 'mfe-ats',
  standalone: true,
  imports: [CommonModule, FormsModule, FillApplyDrawerComponent],
  template: `
    <div class="ats-stack">
      <section class="saas-card">
        <div class="head-row">
          <div>
            <h2>Direct Career Boards (Global, India &amp; Tier-1 to Tier-5)</h2>
            <div class="sync-row">
              <span class="sync-dot"></span>
              <span class="muted sync-status-line">{{ syncStatusLine() }}</span>
              <div class="popover-wrap" (click)="$event.stopPropagation()">
                <button
                  type="button"
                  class="link-btn"
                  (click)="syncPopoverOpen.set(!syncPopoverOpen())"
                >
                  Sync Details
                </button>
                @if (syncPopoverOpen()) {
                  <div class="sync-popover">
                    <div class="pop-title">Background Sync Status</div>
                    <div class="pop-line">
                      <span class="muted">ATS Cron:</span> {{ syncStatus()?.cronPattern || '0 */2 * * *' }}
                    </div>
                    <div class="pop-line">
                      <span class="muted">Fresh vs Stale:</span>
                      <strong>{{ freshTotalCount() }}</strong> Fresh &middot; <strong>{{ staleCount() }}</strong> Stale (&gt;35d)
                    </div>
                    <div class="pop-line">
                      <span class="muted">JobSpy Last Sync:</span>
                      {{ jobspySyncStatus()?.lastSyncedAt ? jobspySyncStatus()!.lastSyncedAt!.slice(0, 16).replace('T', ' ') + ' UTC' : 'Not run yet' }}
                    </div>
                    @if (departmentBreakdown().length) {
                      <div class="pop-sources">
                        <div class="pop-sub-title">JobSpy Fetched by Department</div>
                        <div class="pop-dept-list">
                          @for (row of departmentBreakdown(); track row.label) {
                            <div class="pop-src-row" [class.pop-zero]="row.count === 0">
                              <span>{{ row.label }}</span>
                              <strong>{{ row.count }}</strong>
                            </div>
                          }
                        </div>
                      </div>
                    }
                    @if (enterpriseCompanies().length) {
                      <div class="pop-sources">
                        <div class="pop-sub-title">Enterprise Career Portals</div>
                        <div class="pop-dept-list">
                          @for (row of enterpriseCompanies(); track row.company) {
                            <div class="pop-src-row" [class.pop-zero]="row.sampleErrors.length > 0">
                              <span>{{ row.company }} ({{ row.status === 'pending_adapter' ? 'pending' : row.portalType }})</span>
                              <strong>{{ row.rolesFetched }}</strong>
                            </div>
                          }
                        </div>
                      </div>
                    }
                    @if (sourceBreakdown().length) {
                      <div class="pop-sources">
                        <div class="pop-sub-title">Live Counts by Source</div>
                        <div class="pop-src-grid">
                          @for (row of sourceBreakdown(); track row.label) {
                            <div class="pop-src-row">
                              <span>{{ row.label }}</span>
                              <strong>{{ row.count }}</strong>
                            </div>
                          }
                        </div>
                      </div>
                    }
                    @if (jobspyWarnings().length) {
                      <div class="pop-warn-list">
                        <div class="pop-warn-title">Site Warnings / Rate Limits</div>
                        @for (w of jobspyWarnings(); track w) {
                          <div class="pop-warn-item">{{ w }}</div>
                        }
                      </div>
                    }
                  </div>
                }
              </div>
            </div>
          </div>
          <div class="btn-row">
            <button
              type="button"
              class="btn btn-sm"
              [disabled]="polling()"
              (click)="pollNow()"
              title="Manual fallback sync (boards auto-sync every 2 hours)"
            >
              {{ polling() ? 'Syncing...' : 'Sync Now' }}
            </button>
          </div>
        </div>

        <div class="kpi-grid">
          <div class="kpi-box">
            <div class="kpi-label">MATCHING ROLES</div>
            <div class="kpi-val">{{ filtered().length }}</div>
          </div>
          <div class="kpi-box">
            <div class="kpi-label">EARLY APPLICANT (&le;72H)</div>
            <div class="kpi-val green">{{ earlyCount() }}</div>
          </div>
          <div class="kpi-box">
            <div class="kpi-label">STALE (&gt;35D)</div>
            <div class="kpi-val amber">{{ staleCount() }}</div>
          </div>
          <div class="kpi-box">
            <div class="kpi-label">COMPANIES COVERED</div>
            <div class="kpi-val blue">{{ totalActiveBoardsCount() }}</div>
            @if (hasActiveFilters()) {
              <div class="kpi-sub">{{ filteredCompaniesCount() }} match filter</div>
            }
          </div>
        </div>

        <div class="filter-bar">
          <div class="filter-field filter-field-search">
            <label class="filter-label" for="ats-search-input">SEARCH</label>
            <input
              id="ats-search-input"
              type="search"
              class="search-input"
              placeholder="Search role, skill, company, or city..."
              [ngModel]="query()"
              (ngModelChange)="onQueryChange($event)"
            />
          </div>

          <!-- Searchable Dropdown: Industry -->
          <div class="filter-field">
            <span class="filter-label">INDUSTRY</span>
            <div class="sdd" (click)="$event.stopPropagation()">
              <button type="button" class="sdd-btn" [class.sdd-active]="!!selectedIndustry()" (click)="toggleDropdown('industry')">
                <span>{{ selectedIndustry() || ('All Industries (' + industries().length + ')') }}</span>
                <span class="sdd-caret">&#9662;</span>
              </button>
              @if (openDropdown() === 'industry') {
                <div class="sdd-menu">
                  <input
                    type="text"
                    class="sdd-search"
                    placeholder="Search industry..."
                    [ngModel]="dropdownSearch()"
                    (ngModelChange)="dropdownSearch.set($event)"
                    (click)="$event.stopPropagation()"
                  />
                  <div class="sdd-list">
                    <button type="button" class="sdd-item" [class.selected]="!selectedIndustry()" (click)="onIndustryChange(''); closeDropdown()">
                      All Industries ({{ industries().length }})
                    </button>
                    @for (ind of filterDropdownOptions(industries()); track ind) {
                      <button type="button" class="sdd-item" [class.selected]="selectedIndustry() === ind" (click)="onIndustryChange(ind); closeDropdown()">
                        {{ ind }}
                      </button>
                    }
                  </div>
                </div>
              }
            </div>
          </div>

          <!-- Searchable Dropdown: Department -->
          <div class="filter-field">
            <span class="filter-label">DEPARTMENT</span>
            <div class="sdd" (click)="$event.stopPropagation()">
              <button type="button" class="sdd-btn" [class.sdd-active]="!!selectedDepartment()" (click)="toggleDropdown('department')">
                <span>{{ selectedDepartment() || ('All Departments (' + departments().length + ')') }}</span>
                <span class="sdd-caret">&#9662;</span>
              </button>
              @if (openDropdown() === 'department') {
                <div class="sdd-menu">
                  <input
                    type="text"
                    class="sdd-search"
                    placeholder="Search department..."
                    [ngModel]="dropdownSearch()"
                    (ngModelChange)="dropdownSearch.set($event)"
                    (click)="$event.stopPropagation()"
                  />
                  <div class="sdd-list">
                    <button type="button" class="sdd-item" [class.selected]="!selectedDepartment()" (click)="onDepartmentChange(''); closeDropdown()">
                      All Departments ({{ departments().length }})
                    </button>
                    @for (dept of filterDropdownOptions(departments()); track dept) {
                      <button type="button" class="sdd-item" [class.selected]="selectedDepartment() === dept" (click)="onDepartmentChange(dept); closeDropdown()">
                        {{ dept }}
                      </button>
                    }
                  </div>
                </div>
              }
            </div>
          </div>

          <!-- Searchable Dropdown: Role -->
          <div class="filter-field">
            <span class="filter-label">ROLE / FUNCTION</span>
            <div class="sdd" (click)="$event.stopPropagation()">
              <button type="button" class="sdd-btn" [class.sdd-active]="!!selectedRole()" (click)="toggleDropdown('role')">
                <span>{{ selectedRole() || ('All Roles (' + roles().length + ')') }}</span>
                <span class="sdd-caret">&#9662;</span>
              </button>
              @if (openDropdown() === 'role') {
                <div class="sdd-menu">
                  <input
                    type="text"
                    class="sdd-search"
                    placeholder="Search role..."
                    [ngModel]="dropdownSearch()"
                    (ngModelChange)="dropdownSearch.set($event)"
                    (click)="$event.stopPropagation()"
                  />
                  <div class="sdd-list">
                    <button type="button" class="sdd-item" [class.selected]="!selectedRole()" (click)="onRoleChange(''); closeDropdown()">
                      All Roles ({{ roles().length }})
                    </button>
                    @for (r of filterDropdownOptions(roles()); track r) {
                      <button type="button" class="sdd-item" [class.selected]="selectedRole() === r" (click)="onRoleChange(r); closeDropdown()">
                        {{ r }}
                      </button>
                    }
                  </div>
                </div>
              }
            </div>
          </div>

          <!-- Searchable Dropdown: Company Tier -->
          <div class="filter-field">
            <span class="filter-label">COMPANY TIER</span>
            <div class="sdd" (click)="$event.stopPropagation()">
              <button type="button" class="sdd-btn" [class.sdd-active]="!!selectedTier()" (click)="toggleDropdown('tier')">
                <span>{{ selectedTier() || 'All Tiers' }}</span>
                <span class="sdd-caret">&#9662;</span>
              </button>
              @if (openDropdown() === 'tier') {
                <div class="sdd-menu">
                  <input
                    type="text"
                    class="sdd-search"
                    placeholder="Search tier..."
                    [ngModel]="dropdownSearch()"
                    (ngModelChange)="dropdownSearch.set($event)"
                    (click)="$event.stopPropagation()"
                  />
                  <div class="sdd-list">
                    <button type="button" class="sdd-item" [class.selected]="!selectedTier()" (click)="onTierChange(''); closeDropdown()">
                      All Tiers
                    </button>
                    @for (t of filterDropdownOptions(tiers()); track t) {
                      <button type="button" class="sdd-item" [class.selected]="selectedTier() === t" (click)="onTierChange(t); closeDropdown()">
                        {{ t }}
                      </button>
                    }
                  </div>
                </div>
              }
            </div>
          </div>
        </div>

        <div class="filter-bar">
          <!-- Searchable Dropdown: Country -->
          <div class="filter-field">
            <span class="filter-label">COUNTRY</span>
            <div class="sdd" (click)="$event.stopPropagation()">
              <button type="button" class="sdd-btn" [class.sdd-active]="!!selectedCountry()" (click)="toggleDropdown('country')">
                <span>{{ selectedCountry() || ('All Countries (' + countries().length + ')') }}</span>
                <span class="sdd-caret">&#9662;</span>
              </button>
              @if (openDropdown() === 'country') {
                <div class="sdd-menu">
                  <input
                    type="text"
                    class="sdd-search"
                    placeholder="Search country..."
                    [ngModel]="dropdownSearch()"
                    (ngModelChange)="dropdownSearch.set($event)"
                    (click)="$event.stopPropagation()"
                  />
                  <div class="sdd-list">
                    <button type="button" class="sdd-item" [class.selected]="!selectedCountry()" (click)="onCountryChange(''); closeDropdown()">
                      All Countries ({{ countries().length }})
                    </button>
                    @for (cty of filterDropdownOptions(countries()); track cty) {
                      <button type="button" class="sdd-item" [class.selected]="selectedCountry() === cty" (click)="onCountryChange(cty); closeDropdown()">
                        {{ cty }}
                      </button>
                    }
                  </div>
                </div>
              }
            </div>
          </div>

          <!-- Searchable Dropdown: City -->
          <div class="filter-field">
            <span class="filter-label">CITY / LOCATION</span>
            <div class="sdd" (click)="$event.stopPropagation()">
              <button type="button" class="sdd-btn" [class.sdd-active]="!!selectedCity()" (click)="toggleDropdown('city')">
                <span>{{ selectedCity() || ('All Cities (' + cities().length + ')') }}</span>
                <span class="sdd-caret">&#9662;</span>
              </button>
              @if (openDropdown() === 'city') {
                <div class="sdd-menu">
                  <input
                    type="text"
                    class="sdd-search"
                    placeholder="Type city name..."
                    [ngModel]="dropdownSearch()"
                    (ngModelChange)="dropdownSearch.set($event)"
                    (click)="$event.stopPropagation()"
                  />
                  <div class="sdd-list">
                    <button type="button" class="sdd-item" [class.selected]="!selectedCity()" (click)="onCityChange(''); closeDropdown()">
                      All Cities ({{ cities().length }})
                    </button>
                    @for (ci of filterDropdownOptions(cities()).slice(0, 80); track ci) {
                      <button type="button" class="sdd-item" [class.selected]="selectedCity() === ci" (click)="onCityChange(ci); closeDropdown()">
                        {{ ci }}
                      </button>
                    }
                  </div>
                </div>
              }
            </div>
          </div>

          <!-- Searchable Dropdown: Company -->
          <div class="filter-field">
            <span class="filter-label">COMPANY</span>
            <div class="sdd" (click)="$event.stopPropagation()">
              <button type="button" class="sdd-btn" [class.sdd-active]="!!selectedCompany()" (click)="toggleDropdown('company')">
                <span>{{ selectedCompany() || ('All Companies (' + companies().length + ')') }}</span>
                <span class="sdd-caret">&#9662;</span>
              </button>
              @if (openDropdown() === 'company') {
                <div class="sdd-menu">
                  <input
                    type="text"
                    class="sdd-search"
                    placeholder="Type company name..."
                    [ngModel]="dropdownSearch()"
                    (ngModelChange)="dropdownSearch.set($event)"
                    (click)="$event.stopPropagation()"
                  />
                  <div class="sdd-list">
                    <button type="button" class="sdd-item" [class.selected]="!selectedCompany()" (click)="onCompanyChange(''); closeDropdown()">
                      All Companies ({{ companies().length }})
                    </button>
                    @for (c of filterDropdownOptions(companies()).slice(0, 80); track c) {
                      <button type="button" class="sdd-item" [class.selected]="selectedCompany() === c" (click)="onCompanyChange(c); closeDropdown()">
                        {{ c }}
                      </button>
                    }
                  </div>
                </div>
              }
            </div>
          </div>

          <div class="filter-field">
            <label class="filter-label" for="ats-source-select">JOB SOURCE / ATS</label>
            <select id="ats-source-select" class="source-select" [ngModel]="selectedSource()" (ngModelChange)="onSourceChange($event)">
              <option value="">All Sources</option>
              <option value="greenhouse">Greenhouse</option>
              <option value="lever">Lever</option>
              <option value="ashby">Ashby</option>
              <option value="workable">Workable</option>
              <option value="smartrecruiters">SmartRecruiters</option>
              <option value="recruitee">Recruitee</option>
              <option value="personio">Personio</option>
              <option value="teamtailor">Teamtailor</option>
              <option value="pinpoint">Pinpoint</option>
              <option value="breezy">Breezy</option>
              <option value="bamboohr">BambooHR</option>
              <option value="rippling">Rippling</option>
              <option value="workday">Workday</option>
              <option value="oraclehcm">Oracle HCM</option>
              <option value="phenom_direct">Phenom Direct</option>
              <option value="eightfold_direct">Eightfold Direct</option>
              <option value="successfactors_direct">SuccessFactors Direct</option>
              <option value="enterprise_direct">Enterprise Direct</option>
              <option value="linkedin_jobspy">LinkedIn (JobSpy)</option>
              <option value="indeed_jobspy">Indeed (JobSpy)</option>
              <option value="glassdoor_jobspy">Glassdoor (JobSpy)</option>
              <option value="naukri_jobspy">Naukri (JobSpy)</option>
              <option value="seek">SEEK</option>
              <option value="bayt">Bayt</option>
            </select>
          </div>

          <label class="chk-pill chk-early">
            <input type="checkbox" [ngModel]="earlyOnly()" (ngModelChange)="onEarlyOnlyToggle($event)" />
            <span>Early Applicant Only (&le;72h)</span>
          </label>
          <label class="chk-pill">
            <input type="checkbox" [ngModel]="remoteOnly()" (ngModelChange)="onRemoteToggle($event)" />
            <span>Remote Only</span>
          </label>
          <label class="chk-pill">
            <input type="checkbox" [ngModel]="hideStale()" (ngModelChange)="onHideStaleToggle($event)" />
            <span>Hide Stale (&gt;35d)</span>
          </label>
          @if (hasActiveFilters()) {
            <button type="button" class="btn btn-sm" (click)="clearFilters()">Clear Filters</button>
          }
        </div>

        @if (enrichmentStatus() === 'queued' || enrichmentStatus() === 'running') {
          <div class="enrich-banner" role="status" aria-live="polite">
            <span class="enrich-dot"></span>
            <span>Checking live boards for more matching roles...</span>
          </div>
        }

        @if (filtered().length) {
          <div class="jobs-list">
            @for (job of pagedJobs(); track (job.id || (job.source + ':' + job.externalId))) {
              <div
                class="job-card"
                [class.accent-early-24]="applicantWindowOf(job) === 'EARLY_24H'"
                [class.accent-early-72]="applicantWindowOf(job) === 'EARLY_72H'"
                [class.accent-fresh]="applicantWindowOf(job) === 'FRESH_35D'"
                [class.accent-stale]="applicantWindowOf(job) === 'STALE'"
              >
                <div class="job-main">
                  <div class="title-row">
                    <strong>{{ job.title }}</strong>
                    <span class="badge badge-slate">{{ job.company }}</span>
                    @if (job.companyTier) {
                      <span
                        class="badge"
                        [class.badge-purple]="job.companyTier.startsWith('Tier-1')"
                        [class.badge-blue]="job.companyTier.startsWith('Tier-2')"
                        [class.badge-green]="job.companyTier.startsWith('Tier-3')"
                      >
                        {{ job.companyTier.split(' ')[0] }}
                      </span>
                    }
                    @if (job.industry) {
                      <span class="badge badge-slate">{{ job.industry }}</span>
                    }
                    @if (job.isRemote) {
                      <span class="badge badge-blue">Remote</span>
                    }
                    @if (job.salaryMinInrLpa != null && job.salaryMaxInrLpa != null) {
                      <span class="badge badge-blue">
                        INR {{ job.salaryMinInrLpa }}-{{ job.salaryMaxInrLpa }} LPA
                      </span>
                    }
                  </div>
                  <div class="muted meta-line">
                    {{ job.location }}
                    @if (job.department) { &middot; {{ job.department }} }
                    @if (job.roleCategory) { &middot; {{ job.roleCategory }} }
                  </div>
                </div>
                <div class="btn-row">
                  <span class="badge badge-slate">{{ sourceBadgeLabel(job) }}</span>
                  @if (applicantWindowOf(job) === 'EARLY_24H') {
                    <span class="badge badge-early-24">Early Applicant (&lt;24h)</span>
                  } @else if (applicantWindowOf(job) === 'EARLY_72H') {
                    <span class="badge badge-early-72">Early (&lt;3d)</span>
                  } @else if (applicantWindowOf(job) === 'FRESH_35D') {
                    <span class="badge badge-fresh">Fresh ({{ job.ageDays }}d)</span>
                  } @else {
                    <span class="badge badge-amber">Stale ({{ job.ageDays }}d)</span>
                  }
                  <button
                    type="button"
                    class="btn btn-sm"
                    [class.btn-accent]="!isApplied(job)"
                    [class.btn-applied]="isApplied(job)"
                    (click)="openFillDrawer(job)"
                  >
                    {{ isApplied(job) ? 'Applied' : 'Fill & Apply' }}
                  </button>
                </div>
              </div>
            }
          </div>

          <div class="pagination-bar">
            <div class="muted">
              Showing <strong>{{ pageStart() }}-{{ pageEnd() }}</strong> of <strong>{{ filtered().length }}</strong> roles
            </div>
            <div class="pg-controls">
              <label class="pg-size">
                <span class="muted">Per page:</span>
                <select [ngModel]="pageSize()" (ngModelChange)="onPageSizeChange(+$event)">
                  <option [value]="25">25</option>
                  <option [value]="50">50</option>
                  <option [value]="100">100</option>
                </select>
              </label>
              <button type="button" class="btn btn-sm" [disabled]="page() <= 1" (click)="goToPage(page() - 1)">
                Prev
              </button>
              @for (p of visiblePages(); track p) {
                <button
                  type="button"
                  class="btn btn-sm"
                  [class.btn-accent]="p === page()"
                  (click)="goToPage(p)"
                >
                  {{ p }}
                </button>
              }
              <button type="button" class="btn btn-sm" [disabled]="page() >= totalPages()" (click)="goToPage(page() + 1)">
                Next
              </button>
            </div>
          </div>
        } @else if (jobs().length > 0) {
          <div class="empty-state">
            <strong>No roles match this filter combination</strong>
            <p class="muted">{{ jobs().length }} synced roles available. Clear a filter to broaden results.</p>
            <button type="button" class="btn btn-sm" (click)="clearFilters()">Clear Filters</button>
          </div>
        } @else {
          <div class="empty-state">
            <strong>{{ loading() ? 'Loading synced career board jobs...' : 'Waiting for first scheduled sync' }}</strong>
            <p class="muted">Boards auto-sync every 2 hours, or click Sync Now for a manual sync.</p>
            <button type="button" class="btn btn-sm" [disabled]="polling()" (click)="pollNow()">
              {{ polling() ? 'Syncing...' : 'Sync Now' }}
            </button>
          </div>
        }
      </section>
    </div>

    <mfe-fill-apply-drawer
      [job]="drawerJob()"
      (close)="drawerJob.set(null)"
      (applied)="onDrawerApplied($event)"
    />
  `,
  styles: [`
    .ats-stack { display: flex; flex-direction: column; gap: 16px; }
    .head-row { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: flex-start; gap: 12px; padding-bottom: 14px; border-bottom: 1px solid #e2e8f0; margin-bottom: 14px; }
    .head-row h2 { margin: 0; font-size: 16px; color: #0f172a; }
    .sync-row { display: flex; flex-wrap: wrap; align-items: center; gap: 7px; margin-top: 4px; }
    .sync-status-line { font-size: 12px; color: #475569; }
    .sync-dot { width: 7px; height: 7px; border-radius: 50%; background: #10b981; display: inline-block; flex-shrink: 0; }
    .popover-wrap { position: relative; }
    .link-btn { border: none; background: transparent; color: #64748b; font-size: 11.5px; text-decoration: underline; cursor: pointer; padding: 0; }
    .sync-popover { position: absolute; top: calc(100% + 6px); left: 0; z-index: 950; width: 320px; background: #fff; border: 1px solid #cbd5e1; border-radius: 10px; box-shadow: 0 10px 26px rgba(15, 23, 42, 0.14); padding: 10px 12px; font-size: 12px; display: flex; flex-direction: column; gap: 6px; }
    .pop-title { font-weight: 700; color: #0f172a; }
    .pop-sub-title { font-size: 11px; font-weight: 700; color: #475569; margin-bottom: 4px; }
    .pop-sources { border-top: 1px solid #e2e8f0; padding-top: 6px; }
    .pop-src-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 3px 10px; max-height: 170px; overflow-y: auto; }
    .pop-dept-list { display: flex; flex-direction: column; gap: 3px; }
    .pop-src-row { display: flex; justify-content: space-between; font-size: 11.5px; color: #334155; }
    .pop-src-row.pop-zero { color: #b45309; background: #fffbeb; padding: 2px 5px; border-radius: 4px; }
    .pop-line { color: #334155; }
    .pop-warn-list { border-top: 1px solid #e2e8f0; padding-top: 6px; display: flex; flex-direction: column; gap: 4px; }
    .pop-warn-title { font-size: 11px; font-weight: 700; color: #b45309; }
    .pop-warn-item { font-size: 11.5px; color: #92400e; background: #fffbeb; padding: 4px 6px; border-radius: 5px; }
    .btn-row { display: flex; flex-wrap: wrap; gap: 7px; align-items: center; }
    .kpi-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 10px; margin-bottom: 14px; }
    .kpi-box { background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 10px; padding: 10px 12px; }
    .kpi-label { font-size: 10.5px; font-weight: 700; color: #64748b; letter-spacing: 0.04em; }
    .kpi-val { font-size: 22px; font-weight: 700; color: #0f172a; margin-top: 2px; }
    .kpi-val.green { color: #059669; }
    .kpi-val.blue { color: #2563eb; }
    .kpi-val.amber { color: #d97706; }
    .kpi-sub { font-size: 11px; color: #64748b; margin-top: 2px; }
    .filter-bar { display: flex; flex-wrap: wrap; gap: 10px 8px; align-items: flex-end; margin-bottom: 12px; }
    .filter-field { display: flex; flex-direction: column; gap: 4px; }
    .filter-field-search { flex: 1; min-width: 220px; }
    .filter-label { font-size: 10px; font-weight: 700; color: #64748b; letter-spacing: 0.05em; text-transform: uppercase; line-height: 1; padding-left: 2px; }
    .search-input { width: 100%; height: 34px; box-sizing: border-box; }
    .source-select { height: 34px; box-sizing: border-box; min-width: 150px; }
    .sdd { position: relative; }
    .sdd-btn { display: inline-flex; align-items: center; justify-content: space-between; gap: 8px; height: 34px; box-sizing: border-box; min-width: 150px; max-width: 225px; padding: 0 11px; border-radius: 8px; border: 1px solid #cbd5e1; background: #fff; color: #0f172a; font-size: 12.5px; font-weight: 500; cursor: pointer; text-align: left; }
    .sdd-btn span:first-child { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .sdd-btn.sdd-active { border-color: #ea580c; background: #fff7ed; color: #c2410c; font-weight: 600; }
    .sdd-caret { font-size: 11px; color: #64748b; flex-shrink: 0; }
    .sdd-menu { position: absolute; top: calc(100% + 4px); left: 0; z-index: 900; width: 250px; background: #fff; border: 1px solid #cbd5e1; border-radius: 10px; box-shadow: 0 10px 28px rgba(15, 23, 42, 0.14); padding: 8px; display: flex; flex-direction: column; gap: 6px; }
    .sdd-search { width: 100%; padding: 6px 9px; font-size: 12px; border: 1px solid #cbd5e1; border-radius: 7px; }
    .sdd-list { max-height: 220px; overflow-y: auto; display: flex; flex-direction: column; gap: 2px; }
    .sdd-item { width: 100%; text-align: left; padding: 6px 8px; border: none; background: transparent; border-radius: 6px; font-size: 12px; color: #1e293b; cursor: pointer; }
    .sdd-item:hover { background: #f1f5f9; }
    .sdd-item.selected { background: #fff7ed; color: #c2410c; font-weight: 600; }
    .chk-pill { display: inline-flex; align-items: center; gap: 6px; font-size: 12px; font-weight: 600; color: #334155; background: #f8fafc; border: 1px solid #cbd5e1; border-radius: 8px; padding: 6px 10px; cursor: pointer; }
    .chk-early { border-color: #99f6e4; background: #f0fdfa; color: #0f766e; }
    .enrich-banner { display: flex; align-items: center; gap: 8px; padding: 8px 12px; margin-bottom: 10px; border-radius: 8px; border: 1px solid #fed7aa; background: #fff7ed; color: #9a3412; font-size: 12px; font-weight: 500; }
    .enrich-dot { width: 7px; height: 7px; border-radius: 50%; background: #ea580c; flex-shrink: 0; }
    .jobs-list { display: flex; flex-direction: column; gap: 9px; }
    .job-card { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 10px; border: 1px solid #e2e8f0; border-left-width: 4px; border-radius: 10px; padding: 12px 14px; background: #fff; }
    .job-card.accent-early-24 { border-left-color: #10b981; }
    .job-card.accent-early-72 { border-left-color: #0d9488; }
    .job-card.accent-fresh { border-left-color: #3b82f6; }
    .job-card.accent-stale { border-left-color: #d97706; opacity: 0.8; background: #fffdf7; }
    .job-main { display: flex; flex-direction: column; gap: 4px; }
    .title-row { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; font-size: 13.5px; color: #0f172a; }
    .meta-line { font-size: 12px; }
    .badge-purple { background: #f3e8ff; color: #7e22ce; border: 1px solid #d8b4fe; }
    .badge-early-24 { background: #dcfce7; color: #166534; border: 1px solid #86efac; font-weight: 700; }
    .badge-early-72 { background: #ccfbf1; color: #0f766e; border: 1px solid #5eead4; font-weight: 700; }
    .badge-fresh { background: #eff6ff; color: #1d4ed8; border: 1px solid #bfdbfe; }
    .btn-applied { border-color: #10b981; background: #ecfdf5; color: #047857; font-weight: 700; }
    .pagination-bar { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 10px; margin-top: 14px; padding-top: 12px; border-top: 1px solid #e2e8f0; font-size: 12.5px; }
    .pg-controls { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
    .pg-size { display: inline-flex; align-items: center; gap: 6px; margin-right: 6px; }
    .pg-size select { padding: 4px 24px 4px 8px; font-size: 12px; }
    .empty-state { padding: 36px 20px; text-align: center; display: flex; flex-direction: column; align-items: center; gap: 8px; }
  `],
})
export class AtsMfeComponent implements OnInit, OnDestroy {
  readonly store = inject(InstituteStore);
  private readonly api = inject(AtsApiService);

  readonly jobs = signal<AtsJobItem[]>([]);
  readonly boards = signal<AtsBoardItem[]>([]);
  readonly syncStatus = signal<SyncStatusInfo | null>(null);
  readonly jobspySyncStatus = signal<JobSpySyncStatusInfo | null>(null);
  readonly enterpriseSyncStatus = signal<EnterpriseSyncStatusInfo | null>(null);
  readonly loading = signal(false);
  readonly polling = signal(false);
  readonly syncPopoverOpen = signal(false);
  readonly enrichmentStatus = signal<EnrichmentStatus>('idle');
  readonly enrichmentKey = signal<string | null>(null);
  private enrichDebounceTimer: ReturnType<typeof setTimeout> | null = null;
  private enrichPollTimer: ReturnType<typeof setTimeout> | null = null;
  private enrichPollAttempts = 0;

  readonly openDropdown = signal<string | null>(null);
  readonly dropdownSearch = signal('');

  readonly page = signal(1);
  readonly pageSize = signal(25);

  readonly query = signal('');
  readonly selectedIndustry = signal('');
  readonly selectedDepartment = signal('');
  readonly selectedRole = signal('');
  readonly selectedTier = signal('');
  readonly selectedCountry = signal('');
  readonly selectedCity = signal('');
  readonly selectedCompany = signal('');
  readonly selectedSource = signal('');
  readonly earlyOnly = signal(false);
  readonly remoteOnly = signal(false);
  // Default unchecked so STALE (>35d) roles remain visible with amber styling unless explicitly hidden
  readonly hideStale = signal(false);

  readonly drawerJob = signal<AtsJobItem | null>(null);
  readonly localAppliedKeys = signal<Set<string>>(new Set());

  readonly industries = computed(() =>
    Array.from(new Set(this.jobs().map((j) => j.industry || 'Product & Cloud SaaS').filter(Boolean))).sort((a, b) =>
      a.localeCompare(b)
    )
  );
  readonly departments = computed(() => {
    const ind = this.selectedIndustry();
    const pool = ind ? this.jobs().filter((j) => (j.industry || 'Product & Cloud SaaS') === ind) : this.jobs();
    return Array.from(new Set(pool.map((j) => j.department || '').filter(Boolean))).sort((a, b) => a.localeCompare(b));
  });
  readonly roles = computed(() => {
    const ind = this.selectedIndustry();
    const dept = this.selectedDepartment();
    const pool = this.jobs().filter((j) => {
      if (ind && (j.industry || 'Product & Cloud SaaS') !== ind) return false;
      if (dept && (j.department || '') !== dept) return false;
      return true;
    });
    return Array.from(new Set(pool.map((j) => j.roleCategory || '').filter(Boolean))).sort((a, b) =>
      a.localeCompare(b)
    );
  });
  readonly tiers = computed(() => {
    const order = [
      'Tier-1 (Enterprise / Big Tech)',
      'Tier-2 (Growth / GCC)',
      'Tier-3 / SMB & Startups',
    ];
    const present = new Set(this.jobs().map((j) => j.companyTier || 'Tier-2 (Growth / GCC)'));
    return order.filter((t) => present.has(t));
  });
  readonly companies = computed(() => {
    const ind = this.selectedIndustry();
    const tier = this.selectedTier();
    const cty = this.selectedCountry();
    const pool = this.jobs().filter((j) => {
      if (ind && (j.industry || 'Product & Cloud SaaS') !== ind) return false;
      if (tier && (j.companyTier || 'Tier-2 (Growth / GCC)') !== tier) return false;
      if (cty) {
        if (cty === 'India') {
          if (!this.matchesIndiaLocation(j)) return false;
        } else if ((j.country || 'India') !== cty) {
          return false;
        }
      }
      return true;
    });
    return Array.from(new Set(pool.map((j) => j.company))).sort((a, b) => a.localeCompare(b));
  });
  readonly countries = computed(() =>
    Array.from(new Set(this.jobs().map((j) => j.country || 'India').filter(Boolean))).sort((a, b) => {
      if (a === 'India') return -1;
      if (b === 'India') return 1;
      if (a === 'Worldwide Remote') return -1;
      if (b === 'Worldwide Remote') return 1;
      return a.localeCompare(b);
    })
  );
  readonly cities = computed(() => {
    const ind = this.selectedIndustry();
    const dept = this.selectedDepartment();
    const role = this.selectedRole();
    const tier = this.selectedTier();
    const cty = this.selectedCountry();
    const pool = this.jobs().filter((j) => {
      if (ind && (j.industry || 'Product & Cloud SaaS') !== ind) return false;
      if (dept && (j.department || '') !== dept) return false;
      if (role && (j.roleCategory || '') !== role) return false;
      if (tier && (j.companyTier || 'Tier-2 (Growth / GCC)') !== tier) return false;
      if (cty) {
        if (cty === 'India') {
          if (!this.matchesIndiaLocation(j)) return false;
        } else if ((j.country || 'India') !== cty) {
          return false;
        }
      }
      return true;
    });
    return Array.from(new Set(pool.map((j) => j.city || '').filter(Boolean))).sort((a, b) => a.localeCompare(b));
  });

  readonly earlyCount = computed(() =>
    this.filtered().filter((j) => {
      const w = this.applicantWindowOf(j);
      return w === 'EARLY_24H' || w === 'EARLY_72H';
    }).length
  );
  readonly staleCount = computed(() =>
    this.jobs().filter((j) => this.applicantWindowOf(j) === 'STALE').length
  );
  readonly freshTotalCount = computed(() => this.jobs().length - this.staleCount());
  readonly sourceBreakdown = computed(() => {
    const counts = new Map<string, number>();
    for (const j of this.jobs()) {
      const label = this.sourceBadgeLabel(j);
      counts.set(label, (counts.get(label) || 0) + 1);
    }
    return Array.from(counts.entries())
      .map(([label, count]) => ({ label, count }))
      .sort((a, b) => b.count - a.count);
  });

  readonly enterpriseCompanies = computed(
    () => this.enterpriseSyncStatus()?.companies || []
  );

  readonly departmentBreakdown = computed(() => {
    const counts = this.jobspySyncStatus()?.countsByDepartment;
    if (!counts || typeof counts !== 'object') return [];
    return Object.entries(counts)
      .map(([label, count]) => ({ label, count: Number(count) || 0 }))
      .sort((a, b) => a.label.localeCompare(b.label));
  });

  readonly hasActiveFilters = computed(() =>
    Boolean(
      this.query().trim() ||
        this.selectedIndustry() ||
        this.selectedDepartment() ||
        this.selectedRole() ||
        this.selectedTier() ||
        this.selectedCountry() ||
        this.selectedCity() ||
        this.selectedCompany() ||
        this.selectedSource() ||
        this.earlyOnly() ||
        this.remoteOnly() ||
        this.hideStale()
    )
  );

  readonly jobspyWarnings = computed(() => {
    const st = this.jobspySyncStatus();
    if (!st) return [];
    const lines: string[] = [];
    const counts = st.errorCountsBySite || {};
    for (const [site, msg] of Object.entries(st.errorsBySite || {})) {
      const cnt = counts[site];
      lines.push(cnt && cnt > 1 ? `${site} (${cnt} errors): ${msg}` : `${site}: ${msg}`);
    }
    for (const [site, msg] of Object.entries(st.warningsBySite || {})) {
      lines.push(`${site}: ${msg}`);
    }
    return lines;
  });

  // Reflect distinct active companies across ALL synced sources (direct ATS boards +
  // JobSpy/aggregator feeds) so Companies Covered stays aligned with Sync Details.
  readonly totalActiveBoardsCount = computed(() => {
    const activeBoards = this.boards().filter((b) => b.enabled !== false).length;
    const distinctJobCompanies = new Set(
      this.jobs()
        .map((j) => String(j.company || '').trim().toLowerCase())
        .filter(Boolean)
    ).size;
    return Math.max(activeBoards, distinctJobCompanies);
  });
  readonly filteredCompaniesCount = computed(
    () => new Set(this.filtered().map((j) => j.company)).size
  );

  private matchesIndiaLocation(job: AtsJobItem): boolean {
    if ((job.country || '').toLowerCase() === 'india') return true;
    const hay = `${job.location || ''} ${job.city || ''} ${job.country || ''}`;
    return /\b(india|chennai|bengaluru|bangalore|hyderabad|pune|mumbai|delhi|noida|gurugram|gurgaon|tamil nadu|karnataka|maharashtra|telangana|kerala|gujarat|haryana|kolkata|ahmedabad|kochi|coimbatore|jaipur|indore|chandigarh|trivandrum|thiruvananthapuram)\b/i.test(
      hay
    );
  }

  readonly syncStatusLine = computed(() => {
    const st = this.syncStatus();
    const covered = this.totalActiveBoardsCount();
    if (!st || !st.lastSyncedAt) {
      return `Auto-sync every 2h · ${covered} companies covered`;
    }
    const nowMs = Date.now();
    const lastMs = Date.parse(st.lastSyncedAt);
    const agoMin = Number.isFinite(lastMs) ? Math.max(0, Math.round((nowMs - lastMs) / 60_000)) : 0;
    const agoLabel =
      agoMin < 1 ? 'just now' : agoMin < 60 ? `${agoMin} min ago` : `${Math.round(agoMin / 60)}h ago`;

    let nextLabel = '2h';
    if (st.nextSyncAt) {
      const nextMs = Date.parse(st.nextSyncAt);
      if (Number.isFinite(nextMs) && nextMs > nowMs) {
        const diffMin = Math.round((nextMs - nowMs) / 60_000);
        nextLabel = diffMin >= 60 ? `${Math.max(1, Math.round(diffMin / 60))}h` : `${Math.max(1, diffMin)} min`;
      }
    }
    return `Auto-synced ${agoLabel} · Next sync in ${nextLabel} · ${covered} companies covered`;
  });

  readonly filtered = computed(() => {
    const q = this.query().trim().toLowerCase();
    const ind = this.selectedIndustry();
    const dept = this.selectedDepartment();
    const role = this.selectedRole();
    const tier = this.selectedTier();
    const cty = this.selectedCountry();
    const ci = this.selectedCity();
    const comp = this.selectedCompany();
    const src = this.selectedSource();
    const onlyEarly = this.earlyOnly();
    const onlyRemote = this.remoteOnly();
    const onlyNonStale = this.hideStale();

    const cleanTok = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    const canonicalKey = (j: AtsJobItem) => {
      const normCompany = cleanTok(j.company)
        .replace(/\b(private limited|pvt ltd|limited|ltd|llp|inc|llc)\b/g, '')
        .replace(/\s+/g, ' ')
        .trim();
      const normTitle = cleanTok(j.title)
        .replace(/\b(urgent|immediate|walk\s*in|we\s+are|looking\s+for|hiring\s+for|openings?\s+for|wfh|work\s+from\s+home|females?\s+only|males?\s+only|pan\s+india)\b/g, ' ')
        .replace(/\bc2h\s+hiring\b/g, 'c2h')
        .replace(/\bpermanent\s+hiring\b/g, 'permanent')
        .replace(/\b(recruiter|engineer|developer|analyst|manager|executive|associate|specialist|consultant|architect|designer|tester)s\b/g, '$1')
        .replace(/\s+/g, ' ')
        .trim();
      const rawTokens = Array.from(
        new Set(
          String(j.location || '')
            .split(/[,;/|]+/)
            .map((t) =>
              cleanTok(t)
                .replace(/\ball\s+areas\b/g, '')
                .replace(/\bbangalore\b/g, 'bengaluru')
                .replace(/\bgurgaon\b/g, 'gurugram')
                .replace(/\s+/g, ' ')
                .trim()
            )
            .filter(Boolean)
        )
      ).sort();
      const nonCountry = rawTokens.filter(
        (t) => !['india', 'in', 'tamil nadu', 'karnataka', 'maharashtra', 'telangana', 'west bengal', 'delhi ncr', 'uttar pradesh', 'haryana', 'gujarat', 'kerala'].includes(t)
      );
      const locKey =
        nonCountry.length >= 2
          ? rawTokens.includes('india')
            ? 'india'
            : nonCountry[0]
          : rawTokens.join(',');
      return `${normCompany}::${normTitle}::${locKey}`;
    };

    const seen = new Set<string>();
    return this.jobs()
      .filter((j) => {
        const dk = canonicalKey(j);
        if (seen.has(dk)) return false;
        seen.add(dk);

        const win = this.applicantWindowOf(j);
        if (onlyNonStale && win === 'STALE') return false;
        if (onlyEarly && win !== 'EARLY_24H' && win !== 'EARLY_72H') return false;
        if (ind && (j.industry || 'Product & Cloud SaaS') !== ind) return false;
        if (dept && (j.department || '') !== dept) return false;
        if (role && (j.roleCategory || '') !== role) return false;
        if (tier && (j.companyTier || 'Tier-2 (Growth / GCC)') !== tier) return false;
        if (cty) {
          if (cty === 'India') {
            if (!this.matchesIndiaLocation(j)) return false;
          } else if ((j.country || 'India') !== cty) {
            return false;
          }
        }
        if (ci) {
          const ciLow = ci.toLowerCase();
          const cityHay = `${j.city || ''} ${j.location || ''}`.toLowerCase();
          const isBlrAlias =
            (ciLow === 'bengaluru' && cityHay.includes('bangalore')) ||
            (ciLow === 'bangalore' && cityHay.includes('bengaluru'));
          const isGgnAlias =
            (ciLow === 'gurugram' && cityHay.includes('gurgaon')) ||
            (ciLow === 'gurgaon' && cityHay.includes('gurugram'));
          if (!cityHay.includes(ciLow) && !isBlrAlias && !isGgnAlias) return false;
        }
        if (comp && j.company !== comp) return false;
        if (src) {
          const normSrc = String(j.ats || j.source || '').toLowerCase();
          if (normSrc !== src) return false;
        }
        if (onlyRemote && !j.isRemote) return false;
        if (q) {
          const hay = `${j.title} ${j.company} ${j.location} ${j.country || ''} ${j.city || ''} ${j.industry || ''} ${j.department || ''} ${j.roleCategory || ''} ${j.source}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .sort((a, b) => (a.ageHours ?? a.ageDays * 24) - (b.ageHours ?? b.ageDays * 24));
  });

  readonly totalPages = computed(() => Math.max(1, Math.ceil(this.filtered().length / this.pageSize())));
  readonly pagedJobs = computed(() => {
    const size = this.pageSize();
    const p = Math.min(this.page(), this.totalPages());
    const start = (p - 1) * size;
    return this.filtered().slice(start, start + size);
  });
  readonly pageStart = computed(() => (this.filtered().length ? (this.page() - 1) * this.pageSize() + 1 : 0));
  readonly pageEnd = computed(() => Math.min(this.filtered().length, this.page() * this.pageSize()));
  readonly visiblePages = computed(() => {
    const total = this.totalPages();
    const cur = this.page();
    const pages: number[] = [];
    for (let i = Math.max(1, cur - 2); i <= Math.min(total, cur + 2); i++) pages.push(i);
    return pages;
  });

  readonly appliedIndex = computed(() => {
    const set = new Set<string>(this.localAppliedKeys());
    for (const app of this.store.applications()) {
      const k = `${app.company || ''}::${app.title || ''}`.toLowerCase().replace(/[^a-z0-9:]+/g, ' ').trim();
      if (k !== '::') set.add(k);
    }
    return set;
  });

  @HostListener('document:click')
  onDocumentClick(): void {
    if (this.openDropdown()) this.closeDropdown();
    if (this.syncPopoverOpen()) this.syncPopoverOpen.set(false);
  }

  ngOnInit(): void {
    this.loadCached();
  }

  ngOnDestroy(): void {
    this.clearEnrichmentTimers();
  }

  private clearEnrichmentTimers(): void {
    if (this.enrichDebounceTimer) {
      clearTimeout(this.enrichDebounceTimer);
      this.enrichDebounceTimer = null;
    }
    if (this.enrichPollTimer) {
      clearTimeout(this.enrichPollTimer);
      this.enrichPollTimer = null;
    }
  }

  // Trigger universal filter-agnostic on-demand enrichment when any active filter
  // combination returns fewer than 10 roles, without hiding existing results.
  private scheduleOnDemandCheck(): void {
    this.clearEnrichmentTimers();
    const country = this.selectedCountry().trim();
    const city = this.selectedCity().trim();
    const industry = this.selectedIndustry().trim();
    const department = this.selectedDepartment().trim();
    const q = this.query().trim();
    const hasTriggerFilter = Boolean(industry || department || city || q);

    if (!hasTriggerFilter || this.filtered().length >= 10) {
      this.enrichmentStatus.set('idle');
      this.enrichmentKey.set(null);
      return;
    }

    this.enrichDebounceTimer = setTimeout(() => {
      void this.triggerOnDemandEnrichment({ country, city, industry, department, q });
    }, 450);
  }

  private async triggerOnDemandEnrichment(filters: {
    country: string;
    city: string;
    industry: string;
    department: string;
    q: string;
  }): Promise<void> {
    try {
      const res = await this.api.getJobs(this.hideStale(), filters);
      if (Array.isArray(res.jobs)) this.jobs.set(res.jobs);
      if (Array.isArray(res.boards)) this.boards.set(res.boards);
      if (res.syncStatus) this.syncStatus.set(res.syncStatus);
      if (res.jobspySyncStatus) this.jobspySyncStatus.set(res.jobspySyncStatus);
      if (res.enterpriseSyncStatus) this.enterpriseSyncStatus.set(res.enterpriseSyncStatus);

      const status: EnrichmentStatus = res.enrichmentStatus || 'idle';
      this.enrichmentStatus.set(status);
      this.enrichmentKey.set(res.enrichmentKey || null);

      if ((status === 'queued' || status === 'running') && res.enrichmentKey) {
        this.enrichPollAttempts = 0;
        this.pollEnrichmentUntilDone(res.enrichmentKey);
      }
    } catch {
      // Non-blocking: never disrupt existing cached results if enrichment check fails
    }
  }

  private pollEnrichmentUntilDone(key: string): void {
    if (this.enrichPollAttempts >= 24) {
      this.enrichmentStatus.set('idle');
      return;
    }
    this.enrichPollAttempts += 1;
    this.enrichPollTimer = setTimeout(async () => {
      // Stop polling if the user changed filters to a different enrichment key
      if (this.enrichmentKey() !== key) return;
      try {
        const res = await this.api.getEnrichmentStatus(key);
        if (this.enrichmentKey() !== key) return;
        if (res.status === 'running') {
          this.enrichmentStatus.set('running');
          this.pollEnrichmentUntilDone(key);
        } else {
          this.enrichmentStatus.set(res.status || 'idle');
          // Silently refresh once when background enrichment finishes
          await this.loadCached(true);
        }
      } catch {
        this.enrichmentStatus.set('idle');
      }
    }, 5000);
  }

  toggleDropdown(name: string): void {
    if (this.openDropdown() === name) {
      this.closeDropdown();
    } else {
      this.openDropdown.set(name);
      this.dropdownSearch.set('');
    }
  }

  closeDropdown(): void {
    this.openDropdown.set(null);
    this.dropdownSearch.set('');
  }

  filterDropdownOptions(list: string[]): string[] {
    const s = this.dropdownSearch().trim().toLowerCase();
    return s ? list.filter((item) => item.toLowerCase().includes(s)) : list;
  }

  applicantWindowOf(job: AtsJobItem): ApplicantWindow {
    if (job.applicantWindow) return job.applicantWindow;
    const hrs = typeof job.ageHours === 'number' ? job.ageHours : job.ageDays * 24;
    if (hrs <= 24) return 'EARLY_24H';
    if (hrs <= 72) return 'EARLY_72H';
    if (hrs <= 35 * 24 && !job.isStaleGhostRisk) return 'FRESH_35D';
    return 'STALE';
  }

  sourceBadgeLabel(job: AtsJobItem): string {
    const s = String(job.ats || job.source || '').toLowerCase();
    const map: Record<string, string> = {
      greenhouse: 'Greenhouse',
      lever: 'Lever',
      ashby: 'Ashby',
      workable: 'Workable',
      smartrecruiters: 'SmartRecruiters',
      recruitee: 'Recruitee',
      personio: 'Personio',
      teamtailor: 'Teamtailor',
      pinpoint: 'Pinpoint',
      breezy: 'Breezy',
      bamboohr: 'BambooHR',
      rippling: 'Rippling',
      workday: 'Workday',
      oraclehcm: 'Oracle HCM',
      phenom_direct: 'Phenom Direct',
      eightfold_direct: 'Eightfold Direct',
      successfactors_direct: 'SuccessFactors Direct',
      enterprise_direct: 'Enterprise Direct',
      linkedin_jobspy: 'LinkedIn (JobSpy)',
      indeed_jobspy: 'Indeed (JobSpy)',
      glassdoor_jobspy: 'Glassdoor (JobSpy)',
      naukri_jobspy: 'Naukri (JobSpy)',
      seek: 'SEEK',
      bayt: 'Bayt',
      jobspy: 'JobSpy',
    };
    return map[s] || 'Direct Board';
  }

  isApplied(job: AtsJobItem): boolean {
    const k = `${job.company}::${job.title}`.toLowerCase().replace(/[^a-z0-9:]+/g, ' ').trim();
    return this.appliedIndex().has(k);
  }

  onQueryChange(val: string): void { this.query.set(val); this.page.set(1); this.scheduleOnDemandCheck(); }
  onIndustryChange(ind: string): void { this.selectedIndustry.set(ind); this.selectedDepartment.set(''); this.selectedRole.set(''); this.selectedCompany.set(''); this.page.set(1); this.scheduleOnDemandCheck(); }
  onDepartmentChange(dept: string): void { this.selectedDepartment.set(dept); this.selectedRole.set(''); this.page.set(1); this.scheduleOnDemandCheck(); }
  onRoleChange(r: string): void { this.selectedRole.set(r); this.page.set(1); }
  onTierChange(t: string): void { this.selectedTier.set(t); this.selectedCompany.set(''); this.page.set(1); }
  // Cascading Country change: reset City and drop Company only if it has no roles
  // in the new country. Preserve Industry, Department, Role, Tier, Source, search, and toggles.
  onCountryChange(cty: string): void {
    this.selectedCountry.set(cty);
    this.selectedCity.set('');
    const currentCompany = this.selectedCompany();
    if (currentCompany && !this.companies().includes(currentCompany)) {
      this.selectedCompany.set('');
    }
    this.page.set(1);
    this.scheduleOnDemandCheck();
  }
  onCityChange(ci: string): void {
    this.selectedCity.set(ci);
    this.page.set(1);
    this.scheduleOnDemandCheck();
  }
  onCompanyChange(c: string): void { this.selectedCompany.set(c); this.page.set(1); }
  onSourceChange(v: string): void { this.selectedSource.set(v); this.page.set(1); }
  onEarlyOnlyToggle(v: boolean): void { this.earlyOnly.set(v); this.page.set(1); }
  onRemoteToggle(v: boolean): void { this.remoteOnly.set(v); this.page.set(1); }
  onHideStaleToggle(v: boolean): void { this.hideStale.set(v); this.page.set(1); }

  clearFilters(): void {
    this.query.set('');
    this.selectedIndustry.set('');
    this.selectedDepartment.set('');
    this.selectedRole.set('');
    this.selectedTier.set('');
    this.selectedCountry.set('');
    this.selectedCity.set('');
    this.selectedCompany.set('');
    this.selectedSource.set('');
    this.earlyOnly.set(false);
    this.remoteOnly.set(false);
    this.hideStale.set(false);
    this.page.set(1);
  }

  goToPage(p: number): void {
    this.page.set(Math.max(1, Math.min(this.totalPages(), p)));
  }

  onPageSizeChange(size: number): void {
    this.pageSize.set(size || 25);
    this.page.set(1);
  }

  openFillDrawer(job: AtsJobItem): void {
    this.drawerJob.set(job);
  }

  onDrawerApplied(ev: { job: AtsJobItem; candidateId: string }): void {
    const k = `${ev.job.company}::${ev.job.title}`.toLowerCase().replace(/[^a-z0-9:]+/g, ' ').trim();
    const next = new Set(this.localAppliedKeys());
    next.add(k);
    this.localAppliedKeys.set(next);
    this.store.refreshOverview().catch(() => {});
  }

  async loadCached(silent = false): Promise<void> {
    if (!silent) this.loading.set(true);
    try {
      const res = await this.api.getJobs(false);
      this.jobs.set(res.jobs || []);
      this.boards.set(res.boards || []);
      if (res.syncStatus) this.syncStatus.set(res.syncStatus);
      if (res.jobspySyncStatus) this.jobspySyncStatus.set(res.jobspySyncStatus);
      if (res.enterpriseSyncStatus) this.enterpriseSyncStatus.set(res.enterpriseSyncStatus);
    } catch (err) {
      if (!silent) this.store.showToast(err instanceof Error ? err.message : 'Failed to load ATS jobs');
    } finally {
      if (!silent) this.loading.set(false);
    }
  }

  async pollNow(): Promise<void> {
    this.polling.set(true);
    try {
      const res = await this.api.syncNow();
      this.jobs.set(res.jobs || []);
      this.boards.set(res.boards || []);
      if (res.syncStatus) this.syncStatus.set(res.syncStatus);
      const added = res.syncStatus?.lastSyncStats?.added ?? 0;
      this.store.showToast(`found ${res.summary.totalActiveIndiaJobs} roles (${added} newly added)`);
    } catch (err) {
      this.store.showToast(err instanceof Error ? err.message : 'Manual sync failed');
    } finally {
      this.polling.set(false);
    }
  }
}

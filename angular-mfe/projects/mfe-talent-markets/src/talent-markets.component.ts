/**
 * Micro-Frontend: Industry Talent Markets (`mfe-talent-markets`).
 *
 * Responsibility: renders a fast, JobsPipe-style high-density job table backed by
 * the Rust `talent-markets-service` (`/api/markets/summary`, `/api/markets/jobs`,
 * `/api/markets/sync`). Loads only 25 lightweight rows per page (<50ms) across
 * dedicated Industry Hubs with inline filter chips, Seniority & Skills pills,
 * a live Sync button, and reusable Fill & Apply drawer.
 */

import { Component, HostListener, OnDestroy, OnInit, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { InstituteStore } from '@mfe/shared-api';
import { AtsJobItem, FillApplyDrawerComponent } from '@mfe/ats';

interface IndustryHubSummary {
  slug: string;
  label: string;
  industry: string;
  totalJobs: number;
  freshJobs: number;
}

interface MarketJobRow {
  id: string;
  source: string;
  externalId: string;
  boardSlug: string;
  company: string;
  title: string;
  location: string;
  country: string;
  city: string;
  isRemote: boolean;
  industry: string;
  companyTier: string;
  department: string;
  roleCategory: string;
  seniority: string;
  skills: string[];
  postedAt: string | null;
  ageHours: number;
  ageDays: number;
  applicantWindow: string;
  isStale: boolean;
  applyUrl: string;
  hostedUrl: string;
  salaryMinInrLpa?: number | null;
  salaryMaxInrLpa?: number | null;
  descriptionText: string;
}

interface MarketFacets {
  countries: string[];
  cities: string[];
  departments: string[];
  companies: string[];
  skills: string[];
  seniorities: string[];
}

interface CompanyVelocityRow {
  company: string;
  industry: string;
  companyTier: string;
  totalRoles: number;
  freshRoles: number;
  early72hRoles: number;
  topCities: string[];
  topDepartments: string[];
  sources: string[];
}

interface SavedSignal {
  id: string;
  label: string;
  hub: string;
  country: string;
  city: string;
  department: string;
  seniority: string;
  company: string;
  skill: string;
  q: string;
  hideStale: boolean;
  totalMatches?: number;
  new24hCount?: number;
}

@Component({
  selector: 'mfe-talent-markets',
  standalone: true,
  imports: [CommonModule, FormsModule, FillApplyDrawerComponent],
  template: `
    <div class="tm-wrap">
      <!-- Top Header -->
      <div class="tm-header">
        <div>
          <h2>Industry Talent Markets</h2>
          <p class="tm-sub">
            Fast server-paginated live job explorer &middot;
            <strong>{{ totalCatalogJobs() | number }}</strong> roles across
            <strong>{{ companiesCovered() | number }}</strong> companies
          </p>
        </div>
        <div class="tm-actions">
          <div class="view-switch">
            <button type="button" class="vs-btn" [class.vs-on]="viewMode() === 'jobs'" (click)="switchView('jobs')">
              Job Posts
            </button>
            <button type="button" class="vs-btn" [class.vs-on]="viewMode() === 'companies'" (click)="switchView('companies')">
              Hiring Companies
            </button>
          </div>
          <button type="button" class="tm-btn" (click)="saveCurrentSignal()">Save Signal</button>
          <button type="button" class="tm-btn" (click)="shareCurrentView()">Share View</button>
          @if (viewMode() === 'jobs' && rows().length > 0) {
            <button type="button" class="tm-btn" (click)="exportCsv()">Export CSV</button>
          }
          <button type="button" class="tm-btn tm-btn-sync" [disabled]="syncing()" (click)="syncNow()">
            {{ syncing() ? 'Syncing...' : 'Sync Now' }}
          </button>
        </div>
      </div>

      @if (savedSignals().length) {
        <div class="signals-bar">
          <span class="sig-label">Saved Signals:</span>
          @for (sig of savedSignals(); track sig.id) {
            <span class="sig-pill">
              <button type="button" class="sig-apply" (click)="applySignal(sig)">
                {{ sig.label }}
                @if ((sig.new24hCount || 0) > 0) {
                  <span class="sig-new">+{{ sig.new24hCount }} new</span>
                }
              </button>
              <button type="button" class="sig-del" (click)="removeSignal(sig.id)" aria-label="Remove signal">&times;</button>
            </span>
          }
        </div>
      }

      <!-- Industry Hub Strip (with live server-side counts) -->
      <div class="hub-strip">
        <button
          type="button"
          class="hub-pill"
          [class.active]="activeHubSlug() === 'all'"
          (click)="selectHub('all')"
        >
          <span>All Markets</span>
          <span class="hub-count">{{ totalCatalogJobs() | number }}</span>
        </button>
        @for (hub of hubs(); track hub.slug) {
          <button
            type="button"
            class="hub-pill"
            [class.active]="activeHubSlug() === hub.slug"
            (click)="selectHub(hub.slug)"
          >
            <span>{{ hub.label }}</span>
            <span class="hub-count">{{ hub.totalJobs | number }}</span>
          </button>
        }
      </div>

      <!-- JobsPipe-style Inline Filter Toolbar -->
      <div class="toolbar">
        <div class="search-box">
          <input
            type="search"
            placeholder="Search role, skill, company..."
            [ngModel]="query()"
            (ngModelChange)="onQueryInput($event)"
          />
        </div>

        <!-- Inline chip: Source / Feed -->
        <div class="chip-wrap" (click)="$event.stopPropagation()">
          <button type="button" class="chip" [class.chip-on]="!!selectedSource()" (click)="toggleMenu('source')">
            <span>{{ selectedSource() ? 'Feed: ' + sourceLabel(selectedSource()) : 'Feed / Source +' }}</span>
          </button>
          @if (openMenu() === 'source') {
            <div class="chip-menu">
              <button type="button" class="menu-item" (click)="setSource(''); closeMenu()">All Feeds</button>
              @for (f of feedOptions; track f.value) {
                <button type="button" class="menu-item" [class.sel]="selectedSource() === f.value" (click)="setSource(f.value); closeMenu()">
                  {{ f.label }}
                </button>
              }
            </div>
          }
        </div>

        <!-- Inline chip: Experience -->
        <div class="chip-wrap" (click)="$event.stopPropagation()">
          <button type="button" class="chip" [class.chip-on]="!!selectedExp()" (click)="toggleMenu('exp')">
            <span>{{ selectedExp() ? 'Exp: ' + expLabel(selectedExp()) : 'Experience +' }}</span>
          </button>
          @if (openMenu() === 'exp') {
            <div class="chip-menu">
              <button type="button" class="menu-item" (click)="setExp(''); closeMenu()">All Experience</button>
              @for (e of expOptions; track e.value) {
                <button type="button" class="menu-item" [class.sel]="selectedExp() === e.value" (click)="setExp(e.value); closeMenu()">
                  {{ e.label }}
                </button>
              }
            </div>
          }
        </div>

        <!-- Inline chip: Skills -->
        <div class="chip-wrap" (click)="$event.stopPropagation()">
          <button type="button" class="chip" [class.chip-on]="!!selectedSkill()" (click)="toggleMenu('skill')">
            <span>{{ selectedSkill() ? 'Skill: ' + selectedSkill() : 'Skills +' }}</span>
          </button>
          @if (openMenu() === 'skill') {
            <div class="chip-menu">
              <button type="button" class="menu-item" (click)="setSkill(''); closeMenu()">All Skills</button>
              @for (sk of facets().skills; track sk) {
                <button type="button" class="menu-item" [class.sel]="selectedSkill() === sk" (click)="setSkill(sk); closeMenu()">
                  {{ sk }}
                </button>
              }
            </div>
          }
        </div>

        <!-- Inline chip: Company -->
        <div class="chip-wrap" (click)="$event.stopPropagation()">
          <button type="button" class="chip" [class.chip-on]="!!selectedCompany()" (click)="toggleMenu('company')">
            <span>{{ selectedCompany() ? 'Company: ' + selectedCompany() : 'Company +' }}</span>
          </button>
          @if (openMenu() === 'company') {
            <div class="chip-menu">
              <input
                type="text"
                class="menu-search"
                placeholder="Filter company..."
                [ngModel]="menuSearch()"
                (ngModelChange)="menuSearch.set($event)"
                (click)="$event.stopPropagation()"
              />
              <button type="button" class="menu-item" (click)="setCompany(''); closeMenu()">All Companies</button>
              @for (c of filteredMenu(facets().companies).slice(0, 60); track c) {
                <button type="button" class="menu-item" [class.sel]="selectedCompany() === c" (click)="setCompany(c); closeMenu()">
                  {{ c }}
                </button>
              }
            </div>
          }
        </div>

        <!-- Inline chip: Location / City -->
        <div class="chip-wrap" (click)="$event.stopPropagation()">
          <button type="button" class="chip" [class.chip-on]="!!selectedCity()" (click)="toggleMenu('city')">
            <span>{{ selectedCity() ? 'Location: ' + selectedCity() : 'Location +' }}</span>
          </button>
          @if (openMenu() === 'city') {
            <div class="chip-menu">
              <input
                type="text"
                class="menu-search"
                placeholder="Filter city..."
                [ngModel]="menuSearch()"
                (ngModelChange)="menuSearch.set($event)"
                (click)="$event.stopPropagation()"
              />
              <button type="button" class="menu-item" (click)="setCity(''); closeMenu()">All Cities</button>
              @for (ci of filteredMenu(facets().cities).slice(0, 60); track ci) {
                <button type="button" class="menu-item" [class.sel]="selectedCity() === ci" (click)="setCity(ci); closeMenu()">
                  {{ ci }}
                </button>
              }
            </div>
          }
        </div>

        <!-- Inline chip: Function / Department -->
        <div class="chip-wrap" (click)="$event.stopPropagation()">
          <button type="button" class="chip" [class.chip-on]="!!selectedDepartment()" (click)="toggleMenu('dept')">
            <span>{{ selectedDepartment() ? 'Function: ' + selectedDepartment() : 'Function +' }}</span>
          </button>
          @if (openMenu() === 'dept') {
            <div class="chip-menu">
              <button type="button" class="menu-item" (click)="setDepartment(''); closeMenu()">All Functions</button>
              @for (d of facets().departments; track d) {
                <button type="button" class="menu-item" [class.sel]="selectedDepartment() === d" (click)="setDepartment(d); closeMenu()">
                  {{ d }}
                </button>
              }
            </div>
          }
        </div>

        <!-- Inline chip: Seniority -->
        <div class="chip-wrap" (click)="$event.stopPropagation()">
          <button type="button" class="chip" [class.chip-on]="!!selectedSeniority()" (click)="toggleMenu('seniority')">
            <span>{{ selectedSeniority() ? 'Seniority: ' + selectedSeniority() : 'Seniority +' }}</span>
          </button>
          @if (openMenu() === 'seniority') {
            <div class="chip-menu">
              <button type="button" class="menu-item" (click)="setSeniority(''); closeMenu()">All Levels</button>
              @for (s of facets().seniorities; track s) {
                <button type="button" class="menu-item" [class.sel]="selectedSeniority() === s" (click)="setSeniority(s); closeMenu()">
                  {{ s }}
                </button>
              }
            </div>
          }
        </div>

        <!-- Country chip with clear X -->
        <div class="chip-wrap" (click)="$event.stopPropagation()">
          <button type="button" class="chip" [class.chip-on]="!!selectedCountry()" (click)="toggleMenu('country')">
            <span>Country: {{ selectedCountry() || 'All' }}</span>
          </button>
          @if (openMenu() === 'country') {
            <div class="chip-menu">
              <button type="button" class="menu-item" (click)="setCountry(''); closeMenu()">All Countries</button>
              @for (cty of facets().countries; track cty) {
                <button type="button" class="menu-item" [class.sel]="selectedCountry() === cty" (click)="setCountry(cty); closeMenu()">
                  {{ cty }}
                </button>
              }
            </div>
          }
        </div>

        <!-- Posted Window chip -->
        <div class="chip-wrap" (click)="$event.stopPropagation()">
          <button type="button" class="chip" [class.chip-on]="!!postedWithin()" (click)="toggleMenu('posted')">
            <span>{{ postedWithin() ? 'Posted: <' + postedWithin() : 'Posted +' }}</span>
          </button>
          @if (openMenu() === 'posted') {
            <div class="chip-menu">
              <button type="button" class="menu-item" [class.sel]="!postedWithin()" (click)="setPostedWithin(''); closeMenu()">Any Time</button>
              <button type="button" class="menu-item" [class.sel]="postedWithin() === '24h'" (click)="setPostedWithin('24h'); closeMenu()">Last 24 hours</button>
              <button type="button" class="menu-item" [class.sel]="postedWithin() === '3d'" (click)="setPostedWithin('3d'); closeMenu()">Last 3 days</button>
              <button type="button" class="menu-item" [class.sel]="postedWithin() === '7d'" (click)="setPostedWithin('7d'); closeMenu()">Last 7 days</button>
            </div>
          }
        </div>

        <label class="chip-chk">
          <input type="checkbox" [ngModel]="remoteOnly()" (ngModelChange)="onRemoteOnly($event)" />
          <span>Remote</span>
        </label>

        <label class="chip-chk">
          <input type="checkbox" [ngModel]="hasSalary()" (ngModelChange)="onHasSalary($event)" />
          <span>Has Salary</span>
        </label>

        <label class="chip-chk">
          <input type="checkbox" [ngModel]="hideStale()" (ngModelChange)="onHideStale($event)" />
          <span>Hide Stale</span>
        </label>

        @if (hasFilters()) {
          <button type="button" class="reset-link" (click)="resetFilters()">Reset</button>
        }
      </div>

      <!-- High-Density JobsPipe-Style Table (Jobs View vs. Hiring Companies View) -->
      @if (viewMode() === 'companies') {
        <div class="table-card">
          <div class="table-scroll">
            <table class="jp-table">
              <thead>
                <tr>
                  <th>Company</th>
                  <th>Industry</th>
                  <th>Early (&le;72h)</th>
                  <th>Fresh (&le;35d)</th>
                  <th>Total Open</th>
                  <th>Top Cities</th>
                  <th>Sources</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                @if (loadingCompanies()) {
                  <tr><td colspan="8" class="empty-cell">Loading hiring velocity...</td></tr>
                } @else if (companyRows().length === 0) {
                  <tr><td colspan="8" class="empty-cell">No companies match the active filters.</td></tr>
                } @else {
                  @for (co of companyRows(); track co.company) {
                    <tr>
                      <td>
                        <div class="co-cell">
                          <span class="co-avatar">{{ initials(co.company) }}</span>
                          <span class="co-name" [title]="co.company">{{ co.company }}</span>
                        </div>
                      </td>
                      <td><span class="pill pill-mid">{{ co.industry }}</span></td>
                      <td><strong class="txt-green">{{ co.early72hRoles }}</strong></td>
                      <td><strong>{{ co.freshRoles }}</strong></td>
                      <td>{{ co.totalRoles }}</td>
                      <td class="muted-cell">{{ co.topCities.join(', ') || '-' }}</td>
                      <td>
                        <div class="skills-row">
                          @for (s of co.sources.slice(0, 2); track s) {
                            <span class="skill-pill">{{ sourceLabel(s) }}</span>
                          }
                        </div>
                      </td>
                      <td>
                        <button type="button" class="apply-btn" (click)="inspectCompanyRoles(co.company)">
                          View Roles
                        </button>
                      </td>
                    </tr>
                  }
                }
              </tbody>
            </table>
          </div>
          <div class="table-footer">
            <div class="foot-left">
              Showing top <strong>{{ companyRows().length }}</strong> of <strong>{{ totalCompaniesMatched() | number }}</strong> active hiring companies
            </div>
          </div>
        </div>
      } @else {
      <div class="table-card">
        <div class="table-scroll">
          <table class="jp-table">
            <thead>
              <tr>
                <th class="col-company">Company</th>
                <th class="col-posted">Posted</th>
                <th class="col-title">Job title</th>
                <th class="col-fn">Function</th>
                <th class="col-sen">Seniority</th>
                <th class="col-skills">Skills</th>
                <th class="col-act">Action</th>
              </tr>
            </thead>
            <tbody>
              @if (loading()) {
                <tr>
                  <td colspan="7" class="empty-cell">Loading jobs...</td>
                </tr>
              } @else if (rows().length === 0) {
                <tr>
                  <td colspan="7" class="empty-cell">No roles match the active filters. Try clearing a filter or clicking Sync Now.</td>
                </tr>
              } @else {
                @for (job of rows(); track job.id) {
                  <tr [class.row-stale]="job.isStale">
                    <td class="col-company">
                      <div class="co-cell">
                        <span class="co-avatar">{{ initials(job.company) }}</span>
                        <span class="co-name" [title]="job.company">{{ job.company }}</span>
                      </div>
                    </td>
                    <td class="col-posted">
                      <span class="posted-txt">{{ formatPosted(job) }}</span>
                    </td>
                    <td class="col-title">
                      <div class="title-main">{{ job.title }}</div>
                      <div class="title-sub">
                        {{ job.location }} &middot; {{ sourceLabel(job.source, job.boardSlug) }}
                        @if (job.isRemote) {
                          <span class="mini-tag mini-rem">Remote</span>
                        }
                        @if (formatSalary(job); as sal) {
                          <span class="mini-tag mini-sal">{{ sal }}</span>
                        }
                      </div>
                    </td>
                    <td class="col-fn">
                      <span class="pill pill-fn">{{ job.department }}</span>
                    </td>
                    <td class="col-sen">
                      <span
                        class="pill"
                        [class.pill-dir]="job.seniority === 'Director / VP'"
                        [class.pill-lead]="job.seniority === 'Lead / Principal'"
                        [class.pill-sr]="job.seniority === 'Senior'"
                        [class.pill-mid]="job.seniority === 'Mid-Level'"
                        [class.pill-entry]="job.seniority === 'Entry / Intern'"
                      >
                        {{ job.seniority }}
                      </span>
                    </td>
                    <td class="col-skills">
                      <div class="skills-row">
                        @for (sk of job.skills.slice(0, 2); track sk) {
                          <span class="skill-pill">{{ sk }}</span>
                        }
                        @if (job.skills.length > 2) {
                          <span class="skill-more">+{{ job.skills.length - 2 }}</span>
                        }
                        @if (job.skills.length === 0) {
                          <span class="muted">-</span>
                        }
                      </div>
                    </td>
                    <td class="col-act">
                      <button type="button" class="apply-btn" (click)="openDrawer(job)">
                        Fill &amp; Apply
                      </button>
                    </td>
                  </tr>
                }
              }
            </tbody>
          </table>
        </div>

        <!-- Pagination Footer -->
        <div class="table-footer">
          <div class="foot-left">
            Showing <strong>{{ rangeStart() }}&ndash;{{ rangeEnd() }}</strong> of <strong>{{ totalRows() | number }}</strong>
          </div>
          <div class="foot-right">
            <label class="rpp">
              <span>Rows per page</span>
              <select [ngModel]="limit()" (ngModelChange)="onLimitChange(+$event)">
                <option [value]="25">25</option>
                <option [value]="50">50</option>
                <option [value]="100">100</option>
              </select>
            </label>
            <span class="page-info">Page {{ page() }} of {{ totalPages() }}</span>
            <button type="button" class="pg-btn" [disabled]="page() <= 1" (click)="goPage(page() - 1)">Prev</button>
            <button type="button" class="pg-btn" [disabled]="page() >= totalPages()" (click)="goPage(page() + 1)">Next</button>
          </div>
        </div>
      </div>
      }
    </div>

    <mfe-fill-apply-drawer
      [job]="drawerJob()"
      (close)="drawerJob.set(null)"
      (applied)="drawerJob.set(null)"
    />
  `,
  styles: [`
    .tm-wrap { display: flex; flex-direction: column; gap: 12px; }
    .tm-header { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 10px; }
    .tm-header h2 { margin: 0; font-size: 17px; color: #0f172a; font-weight: 700; }
    .tm-sub { margin: 2px 0 0; font-size: 12px; color: #64748b; }
    .tm-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 7px; }
    .view-switch { display: inline-flex; border: 1px solid #cbd5e1; border-radius: 8px; overflow: hidden; background: #f8fafc; }
    .vs-btn { border: none; background: transparent; padding: 6px 11px; font-size: 12px; font-weight: 600; color: #475569; cursor: pointer; }
    .vs-btn.vs-on { background: #0f172a; color: #fff; }
    .signals-bar { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; padding: 6px 10px; background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; font-size: 12px; }
    .sig-label { font-size: 11px; font-weight: 700; color: #64748b; text-transform: uppercase; letter-spacing: 0.04em; }
    .sig-pill { display: inline-flex; align-items: center; gap: 4px; background: #fff; border: 1px solid #cbd5e1; border-radius: 999px; padding: 2px 8px; }
    .sig-apply { border: none; background: transparent; font-size: 11.5px; font-weight: 600; color: #0f172a; cursor: pointer; padding: 0; display: inline-flex; align-items: center; gap: 5px; }
    .sig-new { font-size: 10px; font-weight: 700; color: #047857; background: #d1fae5; padding: 1px 5px; border-radius: 999px; }
    .sig-del { border: none; background: transparent; color: #94a3b8; cursor: pointer; font-size: 13px; line-height: 1; padding: 0 2px; }
    .sig-del:hover { color: #dc2626; }
    .txt-green { color: #059669; }
    .muted-cell { color: #64748b; font-size: 12px; }
    .tm-btn { padding: 7px 13px; border-radius: 8px; font-size: 12.5px; font-weight: 600; cursor: pointer; border: 1px solid #cbd5e1; background: #fff; color: #0f172a; }
    .tm-btn-sync { border-color: #ea580c; background: #ea580c; color: #fff; }
    .tm-btn-sync:disabled { opacity: 0.6; cursor: not-allowed; }
    .hub-strip { display: flex; flex-wrap: wrap; gap: 6px; }
    .hub-pill { display: inline-flex; align-items: center; gap: 7px; padding: 6px 11px; border-radius: 999px; border: 1px solid #e2e8f0; background: #fff; color: #334155; font-size: 12px; font-weight: 500; cursor: pointer; }
    .hub-pill:hover { border-color: #cbd5e1; background: #f8fafc; }
    .hub-pill.active { border-color: #ea580c; background: #fff7ed; color: #c2410c; font-weight: 600; }
    .hub-count { font-size: 11px; font-weight: 700; color: #64748b; background: #f1f5f9; padding: 1px 6px; border-radius: 999px; }
    .hub-pill.active .hub-count { background: #ffedd5; color: #c2410c; }
    .toolbar { display: flex; flex-wrap: wrap; align-items: center; gap: 7px; background: #fff; border: 1px solid #e2e8f0; border-radius: 10px; padding: 8px 10px; }
    .search-box { flex: 1; min-width: 200px; }
    .search-box input { width: 100%; height: 32px; border: 1px solid #cbd5e1; border-radius: 7px; padding: 0 10px; font-size: 12.5px; box-sizing: border-box; }
    .chip-wrap { position: relative; }
    .chip { height: 32px; padding: 0 10px; border-radius: 7px; border: 1px solid #e2e8f0; background: #f8fafc; color: #334155; font-size: 12px; font-weight: 500; cursor: pointer; white-space: nowrap; }
    .chip:hover { border-color: #cbd5e1; background: #f1f5f9; }
    .chip-on { border-color: #ea580c; background: #fff7ed; color: #c2410c; font-weight: 600; }
    .chip-menu { position: absolute; top: calc(100% + 4px); left: 0; z-index: 900; width: 220px; max-height: 250px; overflow-y: auto; background: #fff; border: 1px solid #cbd5e1; border-radius: 9px; box-shadow: 0 10px 26px rgba(15, 23, 42, 0.14); padding: 6px; display: flex; flex-direction: column; gap: 2px; }
    .menu-search { width: 100%; padding: 5px 8px; margin-bottom: 4px; border: 1px solid #cbd5e1; border-radius: 6px; font-size: 12px; box-sizing: border-box; }
    .menu-item { text-align: left; border: none; background: transparent; padding: 5px 8px; border-radius: 6px; font-size: 12px; color: #1e293b; cursor: pointer; }
    .menu-item:hover { background: #f1f5f9; }
    .menu-item.sel { background: #fff7ed; color: #c2410c; font-weight: 600; }
    .chip-chk { display: inline-flex; align-items: center; gap: 5px; font-size: 12px; color: #334155; padding: 0 6px; cursor: pointer; }
    .mini-tag { display: inline-block; margin-left: 6px; padding: 1px 6px; border-radius: 999px; font-size: 10.5px; font-weight: 600; }
    .mini-rem { background: #eff6ff; color: #1d4ed8; }
    .mini-sal { background: #ecfdf5; color: #047857; }
    .reset-link { border: none; background: transparent; color: #dc2626; font-size: 12px; font-weight: 600; cursor: pointer; padding: 0 4px; }
    .table-card { background: #fff; border: 1px solid #e2e8f0; border-radius: 10px; overflow: hidden; }
    .table-scroll { overflow-x: auto; }
    .jp-table { width: 100%; border-collapse: collapse; font-size: 12.5px; }
    .jp-table thead th { text-align: left; font-size: 11px; font-weight: 600; color: #64748b; padding: 10px 12px; border-bottom: 1px solid #e2e8f0; background: #f8fafc; white-space: nowrap; }
    .jp-table tbody td { padding: 9px 12px; border-bottom: 1px solid #f1f5f9; vertical-align: middle; color: #0f172a; }
    .jp-table tbody tr:hover { background: #f8fafc; }
    .row-stale { opacity: 0.72; }
    .co-cell { display: flex; align-items: center; gap: 8px; max-width: 190px; }
    .co-avatar { width: 24px; height: 24px; border-radius: 6px; background: #eef2ff; color: #4338ca; font-size: 10.5px; font-weight: 700; display: inline-flex; align-items: center; justify-content: center; flex-shrink: 0; }
    .co-name { font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .posted-txt { color: #64748b; font-size: 12px; white-space: nowrap; }
    .title-main { font-weight: 600; color: #0f172a; max-width: 310px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .title-sub { font-size: 11px; color: #64748b; margin-top: 2px; max-width: 310px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .pill { display: inline-block; padding: 2px 8px; border-radius: 6px; font-size: 11px; font-weight: 600; white-space: nowrap; }
    .pill-fn { background: #fef2f2; color: #b91c1c; border: 1px solid #fecaca; }
    .pill-dir { background: #f3e8ff; color: #7e22ce; border: 1px solid #e9d5ff; }
    .pill-lead { background: #ede9fe; color: #6d28d9; border: 1px solid #ddd6fe; }
    .pill-sr { background: #fffbeb; color: #b45309; border: 1px solid #fde68a; }
    .pill-mid { background: #eff6ff; color: #1d4ed8; border: 1px solid #bfdbfe; }
    .pill-entry { background: #ecfdf5; color: #047857; border: 1px solid #a7f3d0; }
    .skills-row { display: flex; align-items: center; gap: 4px; flex-wrap: nowrap; }
    .skill-pill { background: #f1f5f9; color: #334155; border: 1px solid #e2e8f0; border-radius: 5px; padding: 2px 6px; font-size: 11px; white-space: nowrap; }
    .skill-more { font-size: 11px; color: #64748b; font-weight: 600; padding: 0 3px; }
    .apply-btn { padding: 5px 10px; border-radius: 7px; border: 1px solid #ea580c; background: #fff7ed; color: #c2410c; font-size: 11.5px; font-weight: 600; cursor: pointer; white-space: nowrap; }
    .apply-btn:hover { background: #ea580c; color: #fff; }
    .empty-cell { text-align: center; padding: 36px 16px !important; color: #64748b; }
    .table-footer { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 10px; padding: 10px 14px; background: #f8fafc; font-size: 12px; color: #475569; }
    .foot-right { display: flex; align-items: center; gap: 8px; }
    .rpp { display: inline-flex; align-items: center; gap: 6px; }
    .rpp select { height: 28px; border: 1px solid #cbd5e1; border-radius: 6px; padding: 0 6px; font-size: 12px; background: #fff; }
    .pg-btn { height: 28px; padding: 0 10px; border: 1px solid #cbd5e1; border-radius: 6px; background: #fff; color: #0f172a; font-size: 12px; cursor: pointer; }
    .pg-btn:disabled { opacity: 0.45; cursor: not-allowed; }
    .muted { color: #94a3b8; }
  `],
})
export class TalentMarketsMfeComponent implements OnInit, OnDestroy {
  private readonly store = inject(InstituteStore);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);

  readonly hubs = signal<IndustryHubSummary[]>([]);
  readonly totalCatalogJobs = signal(0);
  readonly companiesCovered = signal(0);
  readonly rows = signal<MarketJobRow[]>([]);
  readonly totalRows = signal(0);
  readonly totalPages = signal(1);
  readonly page = signal(1);
  readonly limit = signal(25);
  readonly loading = signal(false);
  readonly loadingCompanies = signal(false);
  readonly syncing = signal(false);
  readonly viewMode = signal<'jobs' | 'companies'>('jobs');
  readonly companyRows = signal<CompanyVelocityRow[]>([]);
  readonly totalCompaniesMatched = signal(0);
  readonly savedSignals = signal<SavedSignal[]>([]);
  private readonly SIGNALS_STORAGE_KEY = 'as_market_signals_v1';

  readonly activeHubSlug = signal('all');
  readonly query = signal('');
  readonly selectedCountry = signal('');
  readonly selectedCity = signal('');
  readonly selectedDepartment = signal('');
  readonly selectedSeniority = signal('');
  readonly selectedCompany = signal('');
  readonly selectedSkill = signal('');
  readonly selectedSource = signal('');
  readonly selectedExp = signal('');
  readonly postedWithin = signal('');

  readonly expOptions: Array<{ value: string; label: string }> = [
    { value: '0-1', label: 'Fresher (0–1 yr)' },
    { value: '1-3', label: '1–3 years' },
    { value: '3-5', label: '3–5 years' },
    { value: '5-8', label: '5–8 years' },
    { value: '8+', label: '8+ years' },
  ];
  readonly remoteOnly = signal(false);
  readonly hasSalary = signal(false);
  readonly hideStale = signal(false);

  readonly feedOptions: Array<{ value: string; label: string }> = [
    { value: 'weworkremotely', label: 'WeWorkRemotely' },
    { value: 'remoteok', label: 'RemoteOK' },
    { value: 'remotive', label: 'Remotive' },
    { value: 'himalayas', label: 'Himalayas' },
    { value: 'jobicy', label: 'Jobicy' },
    { value: 'arbeitnow', label: 'Arbeitnow' },
    { value: 'naukri_jobspy', label: 'Naukri' },
    { value: 'indeed_jobspy', label: 'Indeed' },
    { value: 'glassdoor_jobspy', label: 'Glassdoor' },
    { value: 'linkedin_jobspy', label: 'LinkedIn' },
    { value: 'workday', label: 'Workday (Direct)' },
    { value: 'greenhouse', label: 'Greenhouse (Direct)' },
    { value: 'smartrecruiters', label: 'SmartRecruiters' },
    { value: 'lever', label: 'Lever (Direct)' },
    { value: 'ashby', label: 'Ashby (Direct)' },
  ];

  readonly openMenu = signal<string | null>(null);
  readonly menuSearch = signal('');
  readonly drawerJob = signal<AtsJobItem | null>(null);

  readonly facets = signal<MarketFacets>({
    countries: ['India'],
    cities: [],
    departments: [],
    companies: [],
    skills: [],
    seniorities: ['Director / VP', 'Lead / Principal', 'Senior', 'Mid-Level', 'Entry / Intern'],
  });

  private searchTimer: ReturnType<typeof setTimeout> | null = null;

  readonly rangeStart = computed(() => (this.totalRows() === 0 ? 0 : (this.page() - 1) * this.limit() + 1));
  readonly rangeEnd = computed(() => Math.min(this.totalRows(), this.page() * this.limit()));
  readonly hasFilters = computed(() =>
    Boolean(
      this.query().trim() ||
        this.selectedCity() ||
        this.selectedDepartment() ||
        this.selectedSeniority() ||
        this.selectedCompany() ||
        this.selectedSkill() ||
        this.selectedSource() ||
        this.selectedExp() ||
        this.selectedCountry() ||
        this.postedWithin() ||
        this.remoteOnly() ||
        this.hasSalary() ||
        this.hideStale()
    )
  );

  @HostListener('document:click')
  onDocClick(): void {
    if (this.openMenu()) this.closeMenu();
  }

  ngOnInit(): void {
    const initialHub = this.route.snapshot.paramMap.get('hub') || 'all';
    const qp = this.route.snapshot.queryParamMap;
    this.activeHubSlug.set(initialHub);
    if (qp.has('country')) this.selectedCountry.set(qp.get('country') || '');
    if (qp.has('city')) this.selectedCity.set(qp.get('city') || '');
    if (qp.has('dept')) this.selectedDepartment.set(qp.get('dept') || '');
    if (qp.has('sen')) this.selectedSeniority.set(qp.get('sen') || '');
    if (qp.has('company')) this.selectedCompany.set(qp.get('company') || '');
    if (qp.has('skill')) this.selectedSkill.set(qp.get('skill') || '');
    if (qp.has('q')) this.query.set(qp.get('q') || '');
    if (qp.has('posted')) this.postedWithin.set(qp.get('posted') || '');
    if (qp.get('remote') === 'true') this.remoteOnly.set(true);
    if (qp.get('hasSalary') === 'true') this.hasSalary.set(true);
    if (qp.get('hideStale') === 'true') this.hideStale.set(true);
    this.loadSavedSignals();
    void this.loadSummary();
    void this.loadPage();
  }

  ngOnDestroy(): void {
    if (this.searchTimer) clearTimeout(this.searchTimer);
  }

  toggleMenu(name: string): void {
    if (this.openMenu() === name) this.closeMenu();
    else {
      this.openMenu.set(name);
      this.menuSearch.set('');
    }
  }

  closeMenu(): void {
    this.openMenu.set(null);
    this.menuSearch.set('');
  }

  filteredMenu(list: string[]): string[] {
    const q = this.menuSearch().trim().toLowerCase();
    return q ? list.filter((x) => x.toLowerCase().includes(q)) : list;
  }

  selectHub(slug: string): void {
    this.activeHubSlug.set(slug);
    this.page.set(1);
    if (this.viewMode() === 'companies') void this.loadCompanies();
    else void this.loadPage();
  }

  onQueryInput(val: string): void {
    this.query.set(val);
    this.page.set(1);
    if (this.searchTimer) clearTimeout(this.searchTimer);
    this.searchTimer = setTimeout(() => void this.loadPage(), 250);
  }

  setSkill(v: string): void { this.selectedSkill.set(v); this.page.set(1); void this.loadPage(); }
  setSource(v: string): void {
    this.selectedSource.set(v);
    if (['weworkremotely', 'remoteok', 'remotive', 'himalayas', 'jobicy', 'arbeitnow'].includes(v)) {
      this.selectedCountry.set('');
    }
    this.page.set(1);
    void this.loadPage();
  }
  setExp(v: string): void { this.selectedExp.set(v); this.page.set(1); void this.loadPage(); }
  expLabel(v: string): string { return this.expOptions.find((e) => e.value === v)?.label || v; }
  setCompany(v: string): void { this.selectedCompany.set(v); this.page.set(1); void this.loadPage(); }
  setCity(v: string): void { this.selectedCity.set(v); this.page.set(1); void this.loadPage(); }
  setDepartment(v: string): void { this.selectedDepartment.set(v); this.page.set(1); void this.loadPage(); }
  setSeniority(v: string): void { this.selectedSeniority.set(v); this.page.set(1); void this.loadPage(); }
  setCountry(v: string): void {
    this.selectedCountry.set(v);
    this.selectedCity.set('');
    this.page.set(1);
    void this.loadPage();
  }
  setPostedWithin(v: string): void { this.postedWithin.set(v); this.page.set(1); void this.loadPage(); }
  onRemoteOnly(v: boolean): void { this.remoteOnly.set(v); this.page.set(1); void this.loadPage(); }
  onHasSalary(v: boolean): void { this.hasSalary.set(v); this.page.set(1); void this.loadPage(); }
  onHideStale(v: boolean): void { this.hideStale.set(v); this.page.set(1); void this.loadPage(); }

  resetFilters(): void {
    this.query.set('');
    this.selectedCountry.set('');
    this.selectedCity.set('');
    this.selectedDepartment.set('');
    this.selectedSeniority.set('');
    this.selectedCompany.set('');
    this.selectedSkill.set('');
    this.selectedSource.set('');
    this.selectedExp.set('');
    this.postedWithin.set('');
    this.remoteOnly.set(false);
    this.hasSalary.set(false);
    this.hideStale.set(false);
    this.page.set(1);
    void this.loadPage();
  }

  formatSalary(job: MarketJobRow): string {
    const min = job.salaryMinInrLpa;
    const max = job.salaryMaxInrLpa;
    if (min != null && max != null && min > 0 && max > 0) {
      return min === max ? `₹${min} LPA` : `₹${min}–${max} LPA`;
    }
    if (min != null && min > 0) return `₹${min}+ LPA`;
    if (max != null && max > 0) return `Up to ₹${max} LPA`;
    return '';
  }

  onLimitChange(v: number): void {
    this.limit.set(v || 25);
    this.page.set(1);
    void this.loadPage();
  }

  goPage(p: number): void {
    this.page.set(Math.max(1, Math.min(this.totalPages(), p)));
    void this.loadPage();
  }

  initials(company: string): string {
    const words = String(company || '?').trim().split(/\s+/);
    return ((words[0]?.[0] || '') + (words[1]?.[0] || words[0]?.[1] || '')).toUpperCase() || 'CO';
  }

  formatPosted(job: MarketJobRow): string {
    if (job.ageHours <= 24) return `${Math.max(1, Math.round(job.ageHours))}h ago`;
    if (job.postedAt) {
      const dt = new Date(job.postedAt);
      if (!Number.isNaN(dt.getTime())) {
        return dt.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
      }
    }
    return `${job.ageDays}d ago`;
  }

  sourceLabel(src: string, boardSlug?: string): string {
    const m: Record<string, string> = {
      weworkremotely: 'WeWorkRemotely',
      remoteok: 'RemoteOK',
      remotive: 'Remotive',
      himalayas: 'Himalayas',
      jobicy: 'Jobicy',
      arbeitnow: 'Arbeitnow',
      greenhouse: 'Greenhouse',
      lever: 'Lever',
      ashby: 'Ashby',
      workday: 'Workday',
      oraclehcm: 'Oracle HCM',
      smartrecruiters: 'SmartRecruiters',
      phenom_direct: 'Phenom Direct',
      eightfold_direct: 'Eightfold Direct',
      successfactors_direct: 'SuccessFactors',
      indeed_jobspy: 'Indeed',
      naukri_jobspy: 'Naukri',
      linkedin_jobspy: 'LinkedIn',
      glassdoor_jobspy: 'Glassdoor',
    };
    const key = (src === 'aggregator' && boardSlug ? boardSlug : src).toLowerCase();
    return m[key] || m[src.toLowerCase()] || src;
  }

  openDrawer(row: MarketJobRow): void {
    const item: AtsJobItem = {
      id: row.id,
      source: row.source,
      ats: row.source,
      externalId: row.externalId,
      boardSlug: row.boardSlug,
      company: row.company,
      title: row.title,
      location: row.location,
      country: row.country,
      city: row.city,
      isRemote: row.isRemote,
      industry: row.industry,
      companyTier: row.companyTier,
      department: row.department,
      roleCategory: row.roleCategory,
      descriptionText: row.descriptionText,
      applyUrl: row.applyUrl,
      hostedUrl: row.hostedUrl || row.applyUrl,
      postedAt: row.postedAt,
      ageHours: row.ageHours,
      ageDays: row.ageDays,
      isStaleGhostRisk: row.isStale,
      salaryMinInrLpa: row.salaryMinInrLpa,
      salaryMaxInrLpa: row.salaryMaxInrLpa,
    };
    this.drawerJob.set(item);
  }

  async loadSummary(): Promise<void> {
    try {
      const res = await this.store.api<{
        ok: boolean;
        totalJobs: number;
        companiesCovered: number;
        hubs: IndustryHubSummary[];
      }>('/api/markets/summary');
      this.hubs.set(res.hubs || []);
      this.totalCatalogJobs.set(res.totalJobs || 0);
      this.companiesCovered.set(res.companiesCovered || 0);
    } catch {
      // non-blocking
    }
  }

  private syncUrlQueryParams(): void {
    const queryParams: Record<string, string | null> = {
      country: this.selectedCountry() !== 'India' ? this.selectedCountry() || '' : null,
      city: this.selectedCity() || null,
      dept: this.selectedDepartment() || null,
      sen: this.selectedSeniority() || null,
      company: this.selectedCompany() || null,
      skill: this.selectedSkill() || null,
      q: this.query().trim() || null,
      posted: this.postedWithin() || null,
      remote: this.remoteOnly() ? 'true' : null,
      hasSalary: this.hasSalary() ? 'true' : null,
      hideStale: this.hideStale() ? 'true' : null,
    };
    const path = this.activeHubSlug() === 'all' ? ['/markets'] : ['/markets', this.activeHubSlug()];
    void this.router.navigate(path, { queryParams, replaceUrl: true });
  }

  switchView(mode: 'jobs' | 'companies'): void {
    this.viewMode.set(mode);
    if (mode === 'companies') void this.loadCompanies();
    else void this.loadPage();
  }

  inspectCompanyRoles(company: string): void {
    this.selectedCompany.set(company);
    this.viewMode.set('jobs');
    this.page.set(1);
    void this.loadPage();
  }

  private async loadSavedSignals(): Promise<void> {
    try {
      const res = await this.store.api<{ ok: boolean; signals: SavedSignal[] }>('/api/markets/signals');
      if (Array.isArray(res.signals)) this.savedSignals.set(res.signals);
    } catch {
      // non-blocking
    }
  }

  async saveCurrentSignal(): Promise<void> {
    const parts = [
      this.activeHubSlug() !== 'all' ? this.activeHubSlug() : '',
      this.selectedCity() || this.selectedCountry(),
      this.selectedDepartment(),
      this.selectedSkill(),
      this.query().trim(),
    ].filter(Boolean);
    const label = parts.join(' · ') || 'All Markets';
    const sig: SavedSignal = {
      id: `sig-${Date.now()}`,
      label: label.slice(0, 48),
      hub: this.activeHubSlug(),
      country: this.selectedCountry(),
      city: this.selectedCity(),
      department: this.selectedDepartment(),
      seniority: this.selectedSeniority(),
      company: this.selectedCompany(),
      skill: this.selectedSkill(),
      q: this.query().trim(),
      hideStale: this.hideStale(),
    };
    try {
      const res = await this.store.api<{ ok: boolean; signals: SavedSignal[] }>('/api/markets/signals', {
        method: 'POST',
        body: JSON.stringify(sig),
      });
      if (Array.isArray(res.signals)) this.savedSignals.set(res.signals);
      this.store.showToast(`Saved signal: ${sig.label}`);
    } catch {
      this.store.showToast('Failed to save signal');
    }
  }

  applySignal(sig: SavedSignal): void {
    this.activeHubSlug.set(sig.hub || 'all');
    this.selectedCountry.set(sig.country);
    this.selectedCity.set(sig.city);
    this.selectedDepartment.set(sig.department);
    this.selectedSeniority.set(sig.seniority);
    this.selectedCompany.set(sig.company);
    this.selectedSkill.set(sig.skill);
    this.query.set(sig.q);
    this.hideStale.set(sig.hideStale);
    this.page.set(1);
    if (this.viewMode() === 'companies') void this.loadCompanies();
    else void this.loadPage();
  }

  async removeSignal(id: string): Promise<void> {
    try {
      const res = await this.store.api<{ ok: boolean; signals: SavedSignal[] }>(
        `/api/markets/signals/${encodeURIComponent(id)}`,
        { method: 'DELETE' }
      );
      if (Array.isArray(res.signals)) this.savedSignals.set(res.signals);
    } catch {
      this.savedSignals.set(this.savedSignals().filter((s) => s.id !== id));
    }
  }

  async shareCurrentView(): Promise<void> {
    this.syncUrlQueryParams();
    try {
      await navigator.clipboard.writeText(window.location.href);
      this.store.showToast('Shareable view URL copied');
    } catch {
      this.store.showToast('Copy URL from browser address bar');
    }
  }

  exportCsv(): void {
    const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const header = ['Company', 'Posted', 'Job Title', 'Location', 'Function', 'Seniority', 'Skills', 'Source', 'Apply URL'];
    const lines = [header.map(esc).join(',')];
    for (const r of this.rows()) {
      lines.push(
        [
          r.company,
          this.formatPosted(r),
          r.title,
          r.location,
          r.department,
          r.seniority,
          r.skills.join('; '),
          this.sourceLabel(r.source, r.boardSlug),
          r.applyUrl,
        ]
          .map(esc)
          .join(',')
      );
    }
    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `talent-markets-${this.activeHubSlug()}-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  async loadCompanies(): Promise<void> {
    this.loadingCompanies.set(true);
    this.syncUrlQueryParams();
    try {
      const params = new URLSearchParams();
      if (this.activeHubSlug() !== 'all') params.set('industry', this.activeHubSlug());
      if (this.selectedCountry()) params.set('country', this.selectedCountry());
      if (this.selectedCity()) params.set('city', this.selectedCity());
      if (this.selectedDepartment()) params.set('department', this.selectedDepartment());
      if (this.query().trim()) params.set('q', this.query().trim());
      if (this.postedWithin()) params.set('postedWithin', this.postedWithin());
      if (this.remoteOnly()) params.set('remoteOnly', 'true');
      if (this.hasSalary()) params.set('hasSalary', 'true');
      if (this.hideStale()) params.set('hideStale', 'true');

      const res = await this.store.api<{
        ok: boolean;
        totalCompanies: number;
        companies: CompanyVelocityRow[];
      }>(`/api/markets/companies?${params.toString()}`);
      this.companyRows.set(res.companies || []);
      this.totalCompaniesMatched.set(res.totalCompanies || 0);
    } catch (err) {
      this.store.showToast(err instanceof Error ? err.message : 'Failed to load companies');
    } finally {
      this.loadingCompanies.set(false);
    }
  }

  async loadPage(): Promise<void> {
    this.loading.set(true);
    this.syncUrlQueryParams();
    try {
      const params = new URLSearchParams();
      if (this.activeHubSlug() !== 'all') params.set('industry', this.activeHubSlug());
      if (this.selectedCountry()) params.set('country', this.selectedCountry());
      if (this.selectedCity()) params.set('city', this.selectedCity());
      if (this.selectedDepartment()) params.set('department', this.selectedDepartment());
      if (this.selectedSeniority()) params.set('seniority', this.selectedSeniority());
      if (this.selectedCompany()) params.set('company', this.selectedCompany());
      if (this.selectedSkill()) params.set('skill', this.selectedSkill());
      if (this.selectedSource()) params.set('source', this.selectedSource());
      if (this.selectedExp()) params.set('exp', this.selectedExp());
      if (this.query().trim()) params.set('q', this.query().trim());
      if (this.postedWithin()) params.set('postedWithin', this.postedWithin());
      if (this.remoteOnly()) params.set('remoteOnly', 'true');
      if (this.hasSalary()) params.set('hasSalary', 'true');
      if (this.hideStale()) params.set('hideStale', 'true');
      params.set('page', String(this.page()));
      params.set('limit', String(this.limit()));

      const res = await this.store.api<{
        ok: boolean;
        rows: MarketJobRow[];
        total: number;
        totalPages: number;
        facets?: MarketFacets;
      }>(`/api/markets/jobs?${params.toString()}`);

      this.rows.set(res.rows || []);
      this.totalRows.set(res.total || 0);
      this.totalPages.set(res.totalPages || 1);
      if (res.facets) this.facets.set(res.facets);
    } catch (err) {
      this.store.showToast(err instanceof Error ? err.message : 'Failed to load market jobs');
    } finally {
      this.loading.set(false);
    }
  }

  async syncNow(): Promise<void> {
    this.syncing.set(true);
    try {
      await this.store.api('/api/markets/sync', { method: 'POST' });
      await Promise.all([this.loadSummary(), this.loadPage()]);
      this.store.showToast('Talent Markets synced');
    } catch (err) {
      this.store.showToast(err instanceof Error ? err.message : 'Sync failed');
    } finally {
      this.syncing.set(false);
    }
  }
}

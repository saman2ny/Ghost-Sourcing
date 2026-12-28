/**
 * ============================================================================
 * Branded Company Careers Portal (`company-careers.component.ts`)
 * ============================================================================
 * Route: `/company/:slug/careers` (Zero-Trust: requires authenticated login).
 * Hosts each provisioned Employer's open jobs under a branded header:
 *   "Careers at <Company Name> · Powered by JobScout"
 * with Role/Skill Search, Location & Experience filters, Job IDs, Openings,
 * and an About Company sidebar.
 * ============================================================================
 */

import { Component, OnInit, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { InstituteStore } from '@mfe/shared-api';

interface CompanyMeta {
  id: string;
  slug: string;
  name: string;
  domain: string;
  website: string | null;
  city: string;
  country: string;
  industry: string;
  companySize: string;
  verificationStatus: string;
}

interface CareerJobRow {
  id: string;
  title: string;
  skills: string[];
  experience_band: string;
  location: string;
  work_mode: string;
  ctc_range: string | null;
  openings: number;
  description: string | null;
  created_at: string;
}

@Component({
  selector: 'as-company-careers',
  standalone: true,
  imports: [CommonModule, FormsModule],
  template: `
    <div
      class="cc-wrap"
      [class.cc-embed]="embedMode()"
      [class.cc-dark]="themeMode() === 'dark'"
      [class.cc-transparent]="themeMode() === 'transparent'"
      [style.--cc-accent]="accentColor()"
      [style.--cc-radius]="cardRadius()"
      [style.--cc-font]="fontStack()"
    >
      <!-- Branded Top Banner (compact search-only bar when embedded in XYZ Company site) -->
      @if (!embedMode()) {
        <section class="cc-banner">
          <div class="cc-top-bar">
            <div class="cc-brand">
              <strong>{{ company()?.name || 'Company' }}</strong>
              @if (company()?.verificationStatus === 'VERIFIED') {
                <span class="ver-pill">Verified Employer</span>
              }
            </div>
            <span class="powered">Powered by <strong>JobScout</strong></span>
          </div>
          <div class="cc-hero">
            <h1>Careers at {{ company()?.name || '...' }}</h1>
            <form class="cc-search" (ngSubmit)="load()">
              <input type="search" name="q" placeholder="Type a job name, role or skill" [ngModel]="q()" (ngModelChange)="q.set($event)" />
              <input type="text" name="loc" placeholder="Location" [ngModel]="location()" (ngModelChange)="location.set($event)" style="max-width:190px" />
              <select name="exp" [ngModel]="expBand()" (ngModelChange)="expBand.set($event); load()" style="max-width:170px">
                <option value="">Experience</option>
                <option value="0-1">0 – 1 Year</option>
                <option value="1-3">1 – 3 Years</option>
                <option value="3-5">3 – 5 Years</option>
                <option value="5-8">5 – 8 Years</option>
                <option value="8+">8+ Years</option>
              </select>
              <button type="submit" class="btn-search">SEARCH</button>
            </form>
          </div>
        </section>
      } @else {
        <form class="cc-search cc-search-embed" (ngSubmit)="load()">
          <input type="search" name="q" placeholder="Search open roles or skills..." [ngModel]="q()" (ngModelChange)="q.set($event)" />
          <input type="text" name="loc" placeholder="Location" [ngModel]="location()" (ngModelChange)="location.set($event)" style="max-width:180px" />
          <select name="exp" [ngModel]="expBand()" (ngModelChange)="expBand.set($event); load()" style="max-width:160px">
            <option value="">Experience</option>
            <option value="0-1">0 – 1 Year</option>
            <option value="1-3">1 – 3 Years</option>
            <option value="3-5">3 – 5 Years</option>
            <option value="5-8">5 – 8 Years</option>
            <option value="8+">8+ Years</option>
          </select>
          <button type="submit" class="btn-search">SEARCH</button>
        </form>
      }

      @if (loginGateCompany(); as lg) {
        <div class="saas-card" style="text-align:center;padding:34px 24px;display:flex;flex-direction:column;align-items:center;gap:12px">
          <span class="badge badge-blue">Login Required by {{ lg.name }}</span>
          <h3 style="margin:0;font-size:18px">Sign in to view &amp; apply for open roles at {{ lg.name }}</h3>
          <p class="muted" style="max-width:480px;margin:0;font-size:13px">
            {{ lg.name }} has enabled authenticated access for its careers portal. Sign in with your JobScout account to view and apply for open roles.
          </p>
          <div style="display:flex;flex-wrap:wrap;gap:8px;justify-content:center;margin-top:6px">
            <button type="button" class="btn btn-accent" (click)="goToLogin()">Sign In to Continue &rarr;</button>
          </div>
        </div>
      } @else if (error()) {
        <div class="saas-card err-box">{{ error() }}</div>
      } @else {
        <div class="cc-grid">
          <!-- LEFT: JOB LISTINGS -->
          <section class="saas-card cc-list-card">
            <div class="cc-count"><strong>{{ jobs().length }}</strong> job(s) found</div>
            <div class="cc-list">
              @for (j of jobs(); track j.id) {
                <div class="cc-job">
                  <div class="cc-job-main">
                    <div class="cc-job-title">{{ j.title }}</div>
                    <div class="cc-job-meta">
                      <span>Job ID: <code>{{ j.id.slice(0, 8).toUpperCase() }}</code></span>
                      <span>&middot; {{ j.experience_band }} Years</span>
                      <span>&middot; {{ j.openings }} Opening(s)</span>
                      <span>&middot; {{ j.location }} ({{ j.work_mode }})</span>
                      @if (j.ctc_range) {
                        <span>&middot; <strong>{{ j.ctc_range }}</strong></span>
                      }
                    </div>
                    @if (j.description) {
                      <p class="muted" style="margin:6px 0 0;font-size:12.5px">{{ j.description }}</p>
                    }
                    <div class="chips">
                      @for (sk of j.skills; track sk) {
                        <span class="chip">{{ sk }}</span>
                      }
                    </div>
                  </div>
                  <button type="button" class="btn btn-sm btn-accent" [disabled]="applyingId() === j.id" (click)="applyForJob(j)">
                    {{ applyingId() === j.id ? 'Applying…' : 'Apply & Start L1 →' }}
                  </button>
                </div>
              } @empty {
                <div class="muted" style="padding:28px;text-align:center">No open jobs match your search right now.</div>
              }
            </div>
          </section>

          <!-- RIGHT: ABOUT COMPANY -->
          <aside class="saas-card cc-about">
            <h3>About {{ company()?.name }}</h3>
            <p class="muted" style="font-size:13px;line-height:1.55">
              {{ company()?.name }} is a verified hiring partner on JobScout operating in <strong>{{ company()?.industry }}</strong> from <strong>{{ company()?.city }}, {{ company()?.country }}</strong>.
            </p>
            <div class="about-meta">
              <div><span class="muted">Industry</span><strong>{{ company()?.industry }}</strong></div>
              <div><span class="muted">Headquarters</span><strong>{{ company()?.city }}, {{ company()?.country }}</strong></div>
              <div><span class="muted">Company Size</span><strong>{{ company()?.companySize }} employees</strong></div>
              <div><span class="muted">Domain</span><code>{{ company()?.domain }}</code></div>
            </div>
          </aside>
        </div>
      }
    </div>
  `,
  styles: [`
    .cc-wrap { --cc-accent: #0284c7; --cc-radius: 12px; --cc-font: inherit; font-family: var(--cc-font); display: flex; flex-direction: column; gap: 16px; }
    .cc-banner { border-radius: var(--cc-radius); overflow: hidden; border: 1px solid rgba(15,23,42,0.2); background: linear-gradient(135deg, #0f172a 0%, var(--cc-accent) 100%); color: #fff; }
    .cc-top-bar { display: flex; justify-content: space-between; align-items: center; padding: 12px 22px; background: rgba(2, 6, 23, 0.45); border-bottom: 1px solid rgba(255,255,255,0.1); font-size: 13px; }
    .cc-brand { display: flex; align-items: center; gap: 10px; font-size: 15px; }
    .ver-pill { font-size: 10.5px; font-weight: 700; background: rgba(16,185,129,0.2); color: #6ee7b7; border: 1px solid rgba(16,185,129,0.45); padding: 2px 8px; border-radius: 999px; }
    .powered { font-size: 12px; color: #cbd5e1; }
    .cc-hero { padding: 28px 22px; display: flex; flex-direction: column; gap: 16px; }
    .cc-hero h1 { margin: 0; font-size: 26px; font-weight: 800; letter-spacing: -0.02em; }
    .cc-search { display: flex; flex-wrap: wrap; gap: 8px; background: #fff; padding: 6px; border-radius: var(--cc-radius); }
    .cc-search-embed { border: 1px solid #cbd5e1; box-shadow: 0 2px 8px rgba(15,23,42,0.05); }
    .cc-search input, .cc-search select { flex: 1; min-width: 150px; border: 1px solid #e2e8f0; border-radius: calc(var(--cc-radius) * 0.6); padding: 9px 11px; font-size: 13px; color: #0f172a; background: #fff; }
    .btn-search { border: none; border-radius: calc(var(--cc-radius) * 0.6); background: var(--cc-accent); color: #fff; font-weight: 800; font-size: 12.5px; padding: 0 20px; cursor: pointer; letter-spacing: 0.05em; }
    .cc-grid { display: grid; grid-template-columns: 1fr 310px; gap: 16px; align-items: start; }
    .cc-embed .cc-grid { grid-template-columns: 1fr; }
    .cc-embed .cc-about { display: none; }
    .cc-list-card, .cc-about { border-radius: var(--cc-radius) !important; }
    .cc-list-card { padding: 0; overflow: hidden; }
    .cc-count { padding: 14px 18px; border-bottom: 1px solid #e2e8f0; font-size: 13.5px; color: #334155; background: #f8fafc; }
    .cc-list { display: flex; flex-direction: column; }
    .cc-job { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 12px; padding: 16px 18px; border-bottom: 1px solid #e2e8f0; }
    .cc-job:last-child { border-bottom: none; }
    .cc-job-main { flex: 1; min-width: 240px; }
    .cc-job-title { font-size: 15.5px; font-weight: 700; color: var(--cc-accent); }
    .cc-job-meta { font-size: 12px; color: #475569; margin-top: 4px; display: flex; flex-wrap: wrap; gap: 6px; }
    .cc-wrap .btn-accent { background: var(--cc-accent) !important; border-color: var(--cc-accent) !important; }
    .chips { display: flex; flex-wrap: wrap; gap: 5px; margin-top: 8px; }
    .chip { font-size: 11px; font-weight: 600; background: #f1f5f9; color: #334155; padding: 2px 8px; border-radius: 999px; }
    .cc-about { display: flex; flex-direction: column; gap: 12px; }
    .cc-about h3 { margin: 0; font-size: 16px; color: #0f172a; }
    .about-meta { display: flex; flex-direction: column; gap: 8px; padding-top: 8px; border-top: 1px solid #e2e8f0; font-size: 12.5px; }
    .about-meta > div { display: flex; justify-content: space-between; gap: 8px; }
    .err-box { background: #fef2f2; border: 1px solid #fecaca; color: #b91c1c; font-weight: 600; }

    /* Dark Mode Adaptation for Dark-Themed Company Websites */
    .cc-dark { color: #f1f5f9; }
    .cc-dark .saas-card { background: #0f172a; border-color: #1e293b; color: #f1f5f9; }
    .cc-dark .cc-count { background: #1e293b; color: #cbd5e1; border-bottom-color: #334155; }
    .cc-dark .cc-job { border-bottom-color: #1e293b; }
    .cc-dark .cc-job-meta, .cc-dark .muted { color: #94a3b8; }
    .cc-dark .chip { background: #1e293b; color: #e2e8f0; }
    .cc-dark .cc-about h3 { color: #f8fafc; }
    .cc-dark .about-meta { border-top-color: #1e293b; }
    .cc-dark .cc-search { background: #0f172a; border-color: #334155; }
    .cc-dark .cc-search input, .cc-dark .cc-search select { background: #1e293b; border-color: #334155; color: #f8fafc; }

    /* Transparent Mode — Inherits Host Website Background */
    .cc-transparent .saas-card { background: transparent; box-shadow: none; border: 1px solid rgba(148,163,184,0.35); backdrop-filter: none; }
    .cc-transparent .cc-count { background: transparent; }

    @media (max-width: 860px) { .cc-grid { grid-template-columns: 1fr; } }
  `],
})
export class CompanyCareersComponent implements OnInit {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  readonly store = inject(InstituteStore);

  private slug = '';
  readonly company = signal<CompanyMeta | null>(null);
  readonly jobs = signal<CareerJobRow[]>([]);
  readonly error = signal<string | null>(null);
  readonly loginGateCompany = signal<{ name: string; slug: string; domain?: string; ssoMode?: string } | null>(null);
  readonly isAuthed = signal(false);
  readonly q = signal('');
  readonly location = signal('');
  readonly expBand = signal('');
  readonly applyingId = signal<string | null>(null);
  readonly embedMode = signal(false);
  readonly accentColor = signal('#0284c7');
  readonly themeMode = signal<'light' | 'dark' | 'transparent'>('light');
  readonly cardRadius = signal('12px');
  readonly fontStack = signal('inherit');
  private embedKey = '';

  ngOnInit(): void {
    this.slug = this.route.snapshot.paramMap.get('slug') || '';
    const qp = this.route.snapshot.queryParamMap;
    this.embedMode.set(qp.get('embed') === '1');
    this.embedKey = (qp.get('key') || '').trim();
    const rawAccent = (qp.get('accent') || '').trim();
    if (/^#[0-9a-fA-F]{6}$/.test(rawAccent)) this.accentColor.set(rawAccent);
    const rawTheme = qp.get('theme');
    if (rawTheme === 'dark' || rawTheme === 'transparent' || rawTheme === 'light') this.themeMode.set(rawTheme);
    const rawRad = Number(qp.get('radius'));
    if (!Number.isNaN(rawRad) && rawRad >= 0 && rawRad <= 24) this.cardRadius.set(`${rawRad}px`);
    const rawFont = qp.get('font');
    if (rawFont === 'serif') this.fontStack.set('Georgia, Cambria, "Times New Roman", serif');
    else if (rawFont === 'mono') this.fontStack.set('"JetBrains Mono", ui-monospace, monospace');
    void this.load();
  }

  private notifyParentHeight(): void {
    if (!this.embedMode() || typeof window === 'undefined' || window.parent === window) return;
    setTimeout(() => {
      window.parent.postMessage({ type: 'jobscout-careers-height', height: document.documentElement.scrollHeight }, '*');
    }, 60);
  }

  async load(): Promise<void> {
    this.error.set(null);
    this.loginGateCompany.set(null);
    try {
      const qs = new URLSearchParams();
      if (this.q().trim()) qs.set('q', this.q().trim());
      if (this.location().trim()) qs.set('location', this.location().trim());
      if (this.expBand()) qs.set('expBand', this.expBand());
      if (this.embedKey) qs.set('key', this.embedKey);

      const resp = await fetch(`/api/employer/careers/${encodeURIComponent(this.slug)}?${qs.toString()}`, {
        credentials: 'include',
        headers: this.embedKey ? { 'x-embed-key': this.embedKey } : {},
      });
      const res = (await resp.json().catch(() => ({}))) as {
        company?: CompanyMeta;
        jobs?: CareerJobRow[];
        authenticated?: boolean;
        loginRequired?: boolean;
        error?: string;
      };
      if (resp.status === 401 && res.loginRequired) {
        this.loginGateCompany.set({
          name: res.company?.name || this.slug,
          slug: this.slug,
          domain: res.company?.domain,
        });
        return;
      }
      if (!resp.ok) {
        this.error.set(res.error || 'Careers portal not found.');
        return;
      }
      this.isAuthed.set(Boolean(res.authenticated));
      this.company.set(res.company || null);
      this.jobs.set(res.jobs || []);
      this.notifyParentHeight();
    } catch (err) {
      this.error.set(err instanceof Error ? err.message : 'Careers portal not found.');
    }
  }

  goToLogin(): void {
    const ret = encodeURIComponent(window.location.pathname + window.location.search);
    window.location.href = `/?returnUrl=${ret}`;
  }

  ssoLoginUrl(provider: 'google' | 'microsoft'): string {
    const ret = encodeURIComponent(window.location.pathname + window.location.search);
    return `/api/auth/sso/${provider}?returnUrl=${ret}`;
  }

  async applyForJob(j: CareerJobRow): Promise<void> {
    if (!this.isAuthed() && this.store.authenticated() !== true) {
      this.store.showToast('Please sign in to apply and launch your L1 check.');
      this.goToLogin();
      return;
    }
    this.applyingId.set(j.id);
    try {
      const res = await this.store.api<{ assessPath: string }>(
        `/api/employer/careers/${encodeURIComponent(this.slug)}/apply`,
        {
          method: 'POST',
          body: JSON.stringify({ jobId: j.id }),
        }
      );
      this.store.showToast(`Applied for ${j.title}! Launching L1 Technical Screening...`);
      if (res?.assessPath) {
        await this.router.navigateByUrl(res.assessPath);
      }
    } catch (err) {
      this.store.showToast(err instanceof Error ? err.message : 'Application failed');
    } finally {
      this.applyingId.set(null);
    }
  }
}

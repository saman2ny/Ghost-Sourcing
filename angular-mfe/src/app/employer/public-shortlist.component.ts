/**
 * ============================================================================
 * Public Zero-Login Verified Shortlist Viewer (`public-shortlist.component.ts`)
 * ============================================================================
 * Allows any employer / hiring manager to open an institute-shared shortlist
 * link (`/shortlist/:token`) without enterprise setup, review ATS-verified
 * candidates, and jump straight into free 60-second Employer Signup.
 * ============================================================================
 */

import { Component, OnInit, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ActivatedRoute, Router } from '@angular/router';

interface PublicShortlistMeta {
  title: string;
  roleFocus: string | null;
  viewsCount: number;
  instituteName: string;
  createdAt: string;
}

interface PublicCandidate {
  id: string;
  fullName: string;
  location: string;
  workStatus: string;
  experienceYears: number;
  noticePeriod: string;
  targetRoles: string[];
  skills: string[];
  atsScore: number;
  l1Status?: string;
  l1Score?: number | null;
}

@Component({
  selector: 'as-public-shortlist',
  standalone: true,
  imports: [CommonModule],
  template: `
    <div class="pub-wrap">
      <div class="pub-shell">
        <header class="saas-card pub-head">
          <div>
            <span class="badge badge-blue">JobScout Verified Shortlist &middot; Zero-Setup</span>
            <h1>{{ meta()?.title || 'Verified Talent Shortlist' }}</h1>
            <p class="muted">
              Curated by <strong>{{ meta()?.instituteName || 'Partner Institute' }}</strong>
              @if (meta()?.roleFocus) { &middot; Focus: {{ meta()?.roleFocus }} }
              &middot; {{ candidates().length }} pre-vetted candidate(s)
            </p>
          </div>
          <button type="button" class="btn btn-accent" (click)="goEmployerSignup()">
            Hire / Request Interview (Free 60s Signup) &rarr;
          </button>
        </header>

        @if (error()) {
          <div class="saas-card err-box">{{ error() }}</div>
        } @else {
          <div class="pub-grid">
            @for (c of candidates(); track c.id) {
              <div class="saas-card c-card">
                <div class="c-top">
                  <div>
                    <strong>{{ c.fullName }}</strong>
                    <div class="muted" style="font-size:12px">{{ c.location }} &middot; {{ c.experienceYears }} yrs &middot; Notice: {{ c.noticePeriod }}</div>
                  </div>
                  <div style="display:flex;flex-direction:column;align-items:flex-end;gap:4px">
                    @if (c.l1Status === 'PASSED') {
                      <span class="badge badge-green">L1 Verified ({{ c.l1Score }}/100)</span>
                    } @else if (c.l1Status === 'FAILED' || c.l1Status === 'DISQUALIFIED') {
                      <span class="badge badge-rose">L1 {{ c.l1Status }}</span>
                    }
                    <span class="badge badge-slate">ATS {{ c.atsScore }}/100</span>
                  </div>
                </div>
                @if (c.targetRoles.length) {
                  <div style="font-size:12.5px;color:#334155"><strong>Roles:</strong> {{ c.targetRoles.join(', ') }}</div>
                }
                <div class="chips">
                  @for (sk of c.skills.slice(0, 8); track sk) {
                    <span class="chip">{{ sk }}</span>
                  }
                </div>
                <div class="c-foot">
                  <button type="button" class="btn btn-sm btn-accent" (click)="goEmployerSignup()">
                    Request Interview &rarr;
                  </button>
                </div>
              </div>
            } @empty {
              <div class="saas-card muted" style="padding:24px;text-align:center">Loading verified shortlist...</div>
            }
          </div>
        }
      </div>
    </div>
  `,
  styles: [`
    .pub-wrap { min-height: 100vh; background: #f5f5f7; padding: 28px 18px; }
    .pub-shell { max-width: 1080px; margin: 0 auto; display: flex; flex-direction: column; gap: 16px; }
    .pub-head { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 14px; }
    .pub-head h1 { margin: 8px 0 4px; font-size: 22px; color: #0f172a; }
    .pub-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(310px, 1fr)); gap: 14px; }
    .c-card { display: flex; flex-direction: column; gap: 10px; }
    .c-top { display: flex; justify-content: space-between; align-items: flex-start; gap: 8px; }
    .chips { display: flex; flex-wrap: wrap; gap: 6px; }
    .chip { font-size: 11px; font-weight: 600; background: #f1f5f9; color: #334155; padding: 3px 9px; border-radius: 999px; }
    .c-foot { margin-top: auto; padding-top: 8px; border-top: 1px solid #f1f5f9; display: flex; justify-content: flex-end; }
    .err-box { color: #b91c1c; background: #fef2f2; border: 1px solid #fecaca; padding: 16px; font-weight: 600; }
  `],
})
export class PublicShortlistComponent implements OnInit {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);

  readonly meta = signal<PublicShortlistMeta | null>(null);
  readonly candidates = signal<PublicCandidate[]>([]);
  readonly error = signal<string | null>(null);

  async ngOnInit(): Promise<void> {
    const token = this.route.snapshot.paramMap.get('token') || '';
    try {
      const res = await fetch(`/api/employer/shortlists/public/${encodeURIComponent(token)}`, { credentials: 'include' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Shortlist unavailable');
      this.meta.set(data.shortlist);
      this.candidates.set(data.candidates || []);
    } catch (err) {
      this.error.set(err instanceof Error ? err.message : 'Shortlist link not found.');
    }
  }

  goEmployerSignup(): void {
    void this.router.navigateByUrl('/employer');
  }
}

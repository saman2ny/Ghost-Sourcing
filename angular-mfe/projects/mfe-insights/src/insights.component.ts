/**
 * ============================================================================
 * Micro-Frontend 8: `mfe-insights` (`insights.component.ts`)
 * ============================================================================
 * BUSINESS LOGIC:
 * - Uncluttered Placement & Skill-Gap Insights across all 3 portals
 *   (Naukri + Indeed + Global Search).
 * - Missing Skill Radar (Groq AI) with 1-click "+ Add to Keywords".
 * - Top Keyword Demand bars from live Naukri `queryCursors`.
 * - 1-click sanitized Placement CSV Report export for institutes/parents.
 * ============================================================================
 */

import { Component, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { Candidate, InstituteStore } from '@mfe/shared-api';

interface MissingSkillItem {
  skill: string;
  impactPct: number;
  reason: string;
}

@Component({
  selector: 'mfe-insights',
  standalone: true,
  imports: [CommonModule, FormsModule],
  template: `
    <div class="ins-stack">
      <section class="saas-card">
        <div class="top-bar">
          <div>
            <h2>Placement &amp; Skill Insights</h2>
            <p class="muted">Multi-portal reach, missing-skill radar, and batch placement export.</p>
          </div>
          <div class="top-actions">
            @if (!store.isPersonalUser() && store.students().length > 0) {
              <select [ngModel]="selectedId()" (ngModelChange)="onSelectCandidate($event)">
                @for (s of store.students(); track s.id) {
                  <option [value]="s.id">{{ s.locked_full_name }}</option>
                }
              </select>
              <button type="button" class="btn btn-sm" (click)="exportCsv()">Export Placement CSV</button>
            }
          </div>
        </div>

        <div class="kpi-grid">
          <div class="kpi-box">
            <div class="kpi-label">APPLIED (ALL PORTALS)</div>
            <div class="kpi-val green">{{ totalAppliedAll() }}</div>
            <div class="muted kpi-sub">Naukri + Indeed + Global</div>
          </div>
          <div class="kpi-box">
            <div class="kpi-label">3-TICK VALIDATED</div>
            <div class="kpi-val blue">{{ totalThreeTick() }}</div>
            <div class="muted kpi-sub">High-match Naukri roles</div>
          </div>
          <div class="kpi-box">
            <div class="kpi-label">PORTAL COVERAGE</div>
            <div class="kpi-val">{{ activePortalsCount() }} / 3</div>
            <div class="muted kpi-sub">Naukri &middot; Indeed &middot; Global</div>
          </div>
          <div class="kpi-box">
            <div class="kpi-label">TOP KEYWORD DEMAND</div>
            <div class="kpi-val">{{ topKeywordDemand().count.toLocaleString() }}</div>
            <div class="muted kpi-sub">{{ topKeywordDemand().label }}</div>
          </div>
        </div>
      </section>

      @if (activeCandidate(); as cand) {
        <div class="two-col">
          <section class="saas-card panel">
            <div class="panel-head">
              <div>
                <h3>Missing Skill Radar</h3>
                <p class="muted">Skills recruiters ask for that aren't in {{ cand.locked_full_name }}'s keywords yet.</p>
              </div>
              <button
                type="button"
                class="btn btn-sm btn-accent"
                [disabled]="analyzing()"
                (click)="analyzeGap(cand)"
              >
                {{ analyzing() ? 'Analyzing…' : gapSkills().length ? 'Refresh Radar' : 'Analyze Missing Skills' }}
              </button>
            </div>

            @if (gapSummary()) {
              <div class="summary-pill">{{ gapSummary() }}</div>
            }

            <div class="skill-list">
              @for (item of gapSkills(); track item.skill) {
                <div class="skill-row">
                  <div class="skill-info">
                    <div class="title-row">
                      <strong>{{ item.skill }}</strong>
                      <span class="badge badge-green">+{{ item.impactPct }}% reach</span>
                    </div>
                    <div class="muted skill-reason">{{ item.reason }}</div>
                  </div>
                  <button
                    type="button"
                    class="btn btn-sm"
                    [disabled]="hasKeyword(cand, item.skill)"
                    (click)="addSkill(cand, item.skill)"
                  >
                    {{ hasKeyword(cand, item.skill) ? '✓ Added' : '+ Add' }}
                  </button>
                </div>
              } @empty {
                <div class="muted empty-box">
                  Click <strong>Analyze Missing Skills</strong> to see which missing skills can unlock more interview calls.
                </div>
              }
            </div>
          </section>

          <section class="saas-card panel">
            <div class="panel-head">
              <div>
                <h3>Multi-Portal Coverage &amp; Demand</h3>
                <p class="muted">Where {{ cand.locked_full_name }} is active vs. untapped job sources.</p>
              </div>
            </div>

            <div class="portal-list">
              <div class="portal-row">
                <div>
                  <strong>Naukri</strong>
                  <span class="badge" [class.badge-green]="cand.naukri_status === 'ACTIVE'" [class.badge-amber]="cand.naukri_status !== 'ACTIVE'">
                    {{ cand.naukri_status === 'ACTIVE' ? 'CONNECTED' : cand.naukri_status }}
                  </span>
                </div>
                <div class="portal-right">
                  <span class="muted">{{ cand.portalRuns.naukri.applied || 0 }} applied</span>
                  <button type="button" class="btn btn-sm" (click)="go('/naukri')">Open</button>
                </div>
              </div>

              <div class="portal-row">
                <div>
                  <strong>Indeed</strong>
                  <span class="badge" [class.badge-green]="cand.indeed_status === 'ACTIVE'" [class.badge-amber]="cand.indeed_status !== 'ACTIVE'">
                    {{ cand.indeed_status === 'ACTIVE' ? 'CONNECTED' : (cand.indeed_status || 'NOT_CONNECTED') }}
                  </span>
                </div>
                <div class="portal-right">
                  <span class="muted">{{ cand.portalRuns.indeed.applied || 0 }} applied</span>
                  <button type="button" class="btn btn-sm" (click)="go('/indeed')">Open</button>
                </div>
              </div>

              <div class="portal-row">
                <div>
                  <strong>Global Remote Boards</strong>
                  <span class="badge" [class.badge-green]="(cand.globalSummary?.total || 0) > 0" [class.badge-slate]="(cand.globalSummary?.total || 0) === 0">
                    {{ (cand.globalSummary?.total || 0) > 0 ? (cand.globalSummary?.total + ' matches') : 'READY' }}
                  </span>
                </div>
                <div class="portal-right">
                  <span class="muted">{{ cand.globalSummary?.applied || 0 }} applied</span>
                  <button type="button" class="btn btn-sm" (click)="go('/global')">Open</button>
                </div>
              </div>
            </div>

            @if (topKeywords(cand).length) {
              <div class="demand-section">
                <div class="demand-title">Top Demand Keywords (Live Naukri Market)</div>
                @for (k of topKeywords(cand); track k.label) {
                  <div class="demand-item">
                    <div class="demand-head">
                      <span>{{ k.label }}</span>
                      <strong>{{ k.count.toLocaleString() }} jobs</strong>
                    </div>
                    <div class="demand-track">
                      <div class="demand-fill" [style.width.%]="k.pct"></div>
                    </div>
                  </div>
                }
              </div>
            }
          </section>
        </div>

        <!-- CV READINESS & FUTURE CAREER PREDICTION -->
        <div class="two-col">
          <section class="saas-card panel">
            <div class="panel-head">
              <div>
                <h3>CV Health &amp; ATS Readiness</h3>
                <p class="muted">Real-time audit of {{ cand.locked_full_name }}'s keyword coverage, CV tailoring, and portal readiness.</p>
              </div>
              <span class="badge" [class.badge-green]="cvReadinessScore(cand) >= 75" [class.badge-amber]="cvReadinessScore(cand) < 75">
                {{ cvReadinessScore(cand) }}% Ready
              </span>
            </div>

            <div class="audit-list">
              @for (chk of cvChecks(cand); track chk.label) {
                <div class="audit-row">
                  <span class="badge" [class.badge-green]="chk.ok" [class.badge-amber]="!chk.ok">
                    {{ chk.ok ? '✓ Pass' : 'Action' }}
                  </span>
                  <div class="audit-body">
                    <strong>{{ chk.label }}</strong>
                    <div class="muted" style="font-size:12px">{{ chk.detail }}</div>
                  </div>
                </div>
              }
            </div>
          </section>

          <section class="saas-card panel">
            <div class="panel-head">
              <div>
                <h3>Future Career &amp; Market Prediction</h3>
                <p class="muted">12–24 month role trajectory, hiring velocity, and next-step growth forecast.</p>
              </div>
              <span class="badge badge-blue">{{ futureForecast(cand).outlook }}</span>
            </div>

            <div class="forecast-grid">
              <div class="forecast-box">
                <div class="kpi-label">NEXT ROLE TRAJECTORY</div>
                <div class="forecast-val">{{ futureForecast(cand).nextRole }}</div>
                <div class="muted" style="font-size:12px">{{ futureForecast(cand).trajectoryNote }}</div>
              </div>
              <div class="forecast-box">
                <div class="kpi-label">ESTIMATED INTERVIEW LIFT</div>
                <div class="forecast-val green">{{ futureForecast(cand).interviewLift }}</div>
                <div class="muted" style="font-size:12px">{{ futureForecast(cand).liftNote }}</div>
              </div>
            </div>

            <div class="forecast-tips">
              <div class="demand-title">Recommended Next Moves</div>
              <ul>
                @for (tip of futureForecast(cand).actions; track tip) {
                  <li>{{ tip }}</li>
                }
              </ul>
            </div>
          </section>
        </div>
      } @else {
        <section class="saas-card">
          <div class="muted empty-box">No candidate data loaded yet.</div>
        </section>
      }
    </div>
  `,
  styles: [`
    .ins-stack { display: flex; flex-direction: column; gap: 16px; }
    .top-bar { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 12px; padding-bottom: 14px; border-bottom: 1px solid #e2e8f0; margin-bottom: 14px; }
    .top-bar h2 { margin: 0; font-size: 16px; color: #0f172a; }
    .top-actions { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; }
    .top-actions select { width: 200px; }
    .kpi-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(170px, 1fr)); gap: 10px; }
    .kpi-box { background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 10px; padding: 12px 14px; }
    .kpi-label { font-size: 10.5px; font-weight: 700; color: #64748b; letter-spacing: 0.04em; }
    .kpi-val { font-size: 22px; font-weight: 700; color: #0f172a; margin-top: 2px; }
    .kpi-val.green { color: #059669; }
    .kpi-val.blue { color: #2563eb; }
    .kpi-sub { font-size: 11.5px; margin-top: 2px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }

    .two-col { display: grid; grid-template-columns: repeat(auto-fit, minmax(340px, 1fr)); gap: 16px; align-items: start; }
    .panel { display: flex; flex-direction: column; gap: 12px; }
    .panel-head { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: flex-start; gap: 10px; padding-bottom: 10px; border-bottom: 1px solid #f1f5f9; }
    .panel-head h3 { margin: 0 0 2px; font-size: 15px; color: #0f172a; }
    .summary-pill { background: #eff6ff; border: 1px solid #bfdbfe; color: #1e40af; border-radius: 8px; padding: 8px 11px; font-size: 12.5px; }

    .skill-list { display: flex; flex-direction: column; gap: 8px; }
    .skill-row { display: flex; justify-content: space-between; align-items: center; gap: 10px; border: 1px solid #e2e8f0; border-radius: 9px; padding: 10px 12px; background: #fff; }
    .skill-info { min-width: 0; }
    .title-row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; font-size: 13px; color: #0f172a; }
    .skill-reason { font-size: 12px; margin-top: 2px; }
    .empty-box { padding: 20px; text-align: center; font-size: 13px; }

    .portal-list { display: flex; flex-direction: column; gap: 8px; }
    .portal-row { display: flex; justify-content: space-between; align-items: center; gap: 10px; border: 1px solid #e2e8f0; border-radius: 9px; padding: 10px 12px; background: #f8fafc; font-size: 13px; }
    .portal-row > div:first-child { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
    .portal-right { display: flex; align-items: center; gap: 10px; }

    .demand-section { border-top: 1px solid #f1f5f9; padding-top: 12px; display: flex; flex-direction: column; gap: 9px; }
    .demand-title { font-size: 12px; font-weight: 700; color: #334155; }
    .demand-item { display: flex; flex-direction: column; gap: 4px; }
    .demand-head { display: flex; justify-content: space-between; font-size: 12px; color: #334155; }
    .demand-track { height: 6px; border-radius: 999px; background: #e2e8f0; overflow: hidden; }
    .demand-fill { height: 100%; border-radius: 999px; background: linear-gradient(90deg, #ea580c, #f97316); }

    .audit-list { display: flex; flex-direction: column; gap: 8px; }
    .audit-row { display: flex; align-items: flex-start; gap: 10px; padding: 9px 11px; border: 1px solid #e2e8f0; border-radius: 9px; background: #f8fafc; font-size: 12.5px; }
    .audit-body { flex: 1; }
    .forecast-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: 10px; }
    .forecast-box { background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 9px; padding: 11px 13px; }
    .forecast-val { font-size: 15px; font-weight: 700; color: #0f172a; margin: 4px 0 2px; }
    .forecast-val.green { color: #059669; }
    .forecast-tips ul { margin: 6px 0 0; padding-left: 18px; font-size: 12.5px; color: #334155; line-height: 1.55; }
    .forecast-tips li { margin-bottom: 4px; }
  `],
})
export class InsightsMfeComponent {
  readonly store = inject(InstituteStore);
  private readonly router = inject(Router);

  readonly manualSelectedId = signal<string>('');
  readonly analyzing = signal(false);
  readonly gapSummary = signal<string | null>(null);
  readonly gapSkills = signal<MissingSkillItem[]>([]);

  readonly selectedId = computed(() => {
    const manual = this.manualSelectedId();
    const list = this.store.students();
    if (manual && list.some((s) => s.id === manual)) return manual;
    return list[0]?.id || '';
  });

  readonly activeCandidate = computed(() => {
    const id = this.selectedId();
    return this.store.students().find((s) => s.id === id) || null;
  });

  readonly totalAppliedAll = computed(() =>
    this.store
      .students()
      .reduce(
        (acc, s) =>
          acc +
          (s.portalRuns?.naukri?.applied || 0) +
          (s.portalRuns?.indeed?.applied || 0) +
          (s.globalSummary?.applied || 0),
        0
      )
  );

  readonly totalThreeTick = computed(() =>
    this.store.students().reduce((acc, s) => acc + (s.portalRuns?.naukri?.nativeReady || 0), 0)
  );

  readonly activePortalsCount = computed(() => {
    const c = this.activeCandidate();
    if (!c) return 0;
    let n = 0;
    if (c.naukri_status === 'ACTIVE') n++;
    if (c.indeed_status === 'ACTIVE') n++;
    if ((c.globalSummary?.total || 0) > 0) n++;
    return n;
  });

  readonly topKeywordDemand = computed(() => {
    const c = this.activeCandidate();
    if (!c) return { label: 'Run Naukri to measure', count: 0 };
    const top = this.topKeywords(c)[0];
    return top ? { label: top.label, count: top.count } : { label: 'Run Naukri to measure', count: 0 };
  });

  onSelectCandidate(id: string): void {
    this.manualSelectedId.set(id);
    this.gapSummary.set(null);
    this.gapSkills.set([]);
  }

  topKeywords(c: Candidate): Array<{ label: string; count: number; pct: number }> {
    const cursors = c.portalRuns?.naukri?.queryCursors as Record<
      string,
      { keyword?: string; totalJobsAvailable?: number }
    > | null | undefined;
    if (!cursors) return [];
    const items = Object.entries(cursors)
      .map(([k, v]) => ({
        label: v?.keyword || k.split('__')[0],
        count: Number(v?.totalJobsAvailable || 0),
      }))
      .filter((x) => x.count > 0)
      .sort((a, b) => b.count - a.count)
      .slice(0, 6);
    const max = items[0]?.count || 1;
    return items.map((x) => ({ ...x, pct: Math.max(8, Math.round((x.count / max) * 100)) }));
  }

  hasKeyword(c: Candidate, skill: string): boolean {
    return (c.approved_keywords || []).some((k) => k.toLowerCase() === skill.toLowerCase());
  }

  async analyzeGap(c: Candidate): Promise<void> {
    this.analyzing.set(true);
    try {
      const res = await this.store.api<{ summary: string; missingSkills: MissingSkillItem[] }>(
        '/api/insights/skill-gap',
        { method: 'POST', body: JSON.stringify({ candidateId: c.id }) }
      );
      this.gapSummary.set(res.summary || null);
      this.gapSkills.set(res.missingSkills || []);
    } catch (err) {
      this.store.showToast(err instanceof Error ? err.message : 'Skill-gap analysis failed');
    } finally {
      this.analyzing.set(false);
    }
  }

  async addSkill(c: Candidate, skill: string): Promise<void> {
    if (this.hasKeyword(c, skill)) return;
    const next = [...(c.approved_keywords || []), skill];
    await this.store.updateCandidate(c.id, { approvedKeywords: next });
    this.store.showToast(`Added "${skill}" to ${c.locked_full_name}'s keywords!`);
  }

  exportCsv(): void {
    const header = ['Name', 'Email', 'Location', 'Status', 'Naukri Applied', '3-Tick Validated', 'Indeed Applied', 'Global Matches', 'Keywords Count'];
    const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const rows = this.store.students().map((s) =>
      [
        s.locked_full_name,
        s.email,
        s.current_location || 'India',
        s.status,
        s.portalRuns?.naukri?.applied || 0,
        s.portalRuns?.naukri?.nativeReady || 0,
        s.portalRuns?.indeed?.applied || 0,
        s.globalSummary?.total || 0,
        (s.approved_keywords || []).length,
      ]
        .map(esc)
        .join(',')
    );
    const csv = [header.join(','), ...rows].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `autoshortlist-placement-report-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    this.store.showToast('Placement CSV report downloaded!');
  }

  cvReadinessScore(c: Candidate): number {
    let score = 35;
    if ((c.approved_keywords || []).length >= 8) score += 20;
    else if ((c.approved_keywords || []).length >= 3) score += 10;
    if ((c.target_roles || []).length >= 1) score += 10;
    if (c.naukri_status === 'ACTIVE') score += 15;
    if (c.indeed_status === 'ACTIVE') score += 10;
    if ((c.globalSummary?.total || 0) > 0) score += 10;
    return Math.min(100, score);
  }

  cvChecks(c: Candidate): Array<{ label: string; detail: string; ok: boolean }> {
    const kwCount = (c.approved_keywords || []).length;
    const regions = c.target_regions?.length ? c.target_regions.join(', ') : 'Worldwide Remote';
    return [
      {
        label: `Keyword Depth (${kwCount} saved)`,
        detail: kwCount >= 8 ? 'Strong keyword spread across primary & adjacent titles.' : 'Add 8–15 role & stack keywords (or use AI Keywords) to widen match reach.',
        ok: kwCount >= 8,
      },
      {
        label: 'Multi-Portal Active Coverage',
        detail: c.naukri_status === 'ACTIVE' && c.indeed_status === 'ACTIVE'
          ? 'Connected on both Naukri & Indeed plus Global Search.'
          : 'Connect both Naukri & Indeed to maximize India + Global interview calls.',
        ok: c.naukri_status === 'ACTIVE' && c.indeed_status === 'ACTIVE',
      },
      {
        label: `Global Search & Per-JD Tailored CV (${regions})`,
        detail: (c.globalSummary?.total || 0) > 0
          ? `${c.globalSummary?.total} verified matches ready with bolded ATS Tailored CVs.`
          : 'Run Global Search to generate JD-tailored CVs & gap reports for direct company careers.',
        ok: (c.globalSummary?.total || 0) > 0,
      },
    ];
  }

  futureForecast(c: Candidate): {
    outlook: string;
    nextRole: string;
    trajectoryNote: string;
    interviewLift: string;
    liftNote: string;
    actions: string[];
  } {
    const exp = c.total_experience_years || 0;
    const primaryRole = (c.target_roles || [])[0] || (c.approved_keywords || [])[0] || 'Tech Specialist';
    const nextRole =
      exp >= 12
        ? `Director / Principal — ${primaryRole}`
        : exp >= 6
          ? `Lead / Senior ${primaryRole}`
          : exp >= 2
            ? `Mid-Senior ${primaryRole}`
            : `Associate ${primaryRole}`;
    const liftPct = (c.indeed_status !== 'ACTIVE' ? 25 : 10) + ((c.globalSummary?.total || 0) === 0 ? 20 : 10) + (this.gapSkills().length ? 15 : 10);
    return {
      outlook: exp >= 10 ? 'High Enterprise Demand' : 'Strong Growth Market',
      nextRole,
      trajectoryNote: `Based on ${exp} yrs experience & ${(c.approved_keywords || []).length} verified skills across India + Global boards.`,
      interviewLift: `+${liftPct}% more calls`,
      liftNote: 'Projected when combining 3-tick Naukri + Indeed + JD-tailored Global CVs.',
      actions: [
        'Run Missing Skill Radar above and add top 2–3 high-impact skills you genuinely hold.',
        'Use Global Search per-JD Tailored CVs (with exact Month/Year dates & bold metrics) for direct enterprise career portals.',
        exp >= 8
          ? 'Target Leadership / Architecture / Cloud Transformation roles in UK, Europe, UAE & India GCCs.'
          : 'Keep Naukri & Indeed active daily (50/day quota) while targeting high-growth product companies on Global Search.',
      ],
    };
  }

  go(path: string): void {
    this.router.navigateByUrl(path);
  }
}

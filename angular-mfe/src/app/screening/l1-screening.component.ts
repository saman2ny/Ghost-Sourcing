/**
 * ============================================================================
 * Strict L1 Domain Screening — Proctored Exam & Scorecard (`l1-screening.component.ts`)
 * ============================================================================
 * Authentic domain check across 6 engineering tracks:
 *   - 5 Hard Debugging/Architecture MCQs (50 pts, min 30/50)
 *   - 2 Production Incident / Architecture Scenarios (50 pts, min 30/50)
 *   - Overall Hard Gate: >= 75/100 + Anti-Cheat Proctoring (3 tab switches = DISQUALIFIED)
 * ============================================================================
 */

import { Component, OnDestroy, OnInit, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { InstituteStore } from '@mfe/shared-api';

interface DomainMeta {
  key: string;
  label: string;
  tagline: string;
  durationSec: number;
  mcqCount: number;
  scenarioCount: number;
  passThreshold: number;
}

interface ActiveExam {
  attemptId: string;
  domainKey: string;
  domainLabel: string;
  durationSec: number;
  passThreshold: number;
  rules: string[];
  mcqs: Array<{ id: string; prompt: string; options: string[] }>;
  scenarios: Array<{ id: string; prompt: string; minWords: number }>;
}

interface ScreeningResult {
  attemptId: string;
  domainKey: string;
  domainLabel: string;
  mcqScore: number;
  scenarioScore: number;
  totalScore: number;
  passThreshold: number;
  verdict: 'PASSED' | 'FAILED' | 'DISQUALIFIED';
  failureReasons: string[];
  tabSwitches: number;
  pasteAttempts: number;
  durationSec: number;
}

interface HistoryRow {
  id: string;
  domain_label: string;
  mcq_score: number;
  scenario_score: number;
  total_score: number;
  verdict: string;
  failure_reasons: string[];
  tab_switches: number;
  completed_at: string | null;
}

@Component({
  selector: 'as-l1-screening',
  standalone: true,
  imports: [CommonModule, FormsModule],
  template: `
    <div class="l1-wrap">
      <!-- HEADER -->
      <section class="saas-card l1-head">
        <div>
          <div class="title-row">
            <h2>Strict L1 Domain Screening</h2>
            <span class="badge badge-blue">Hard Pass Bar: 75/100</span>
            <span class="badge badge-rose">Proctored &middot; Real Fail Gate</span>
          </div>
          <p class="muted" style="margin:4px 0 0;font-size:13px">
            Zero rubber-stamping. Candidates must pass BOTH Domain MCQs (&ge;30/50) and Production Scenarios (&ge;30/50) with &ge;75/100 overall to earn the <strong>L1 Verified</strong> badge visible to Employers.
          </p>
        </div>

        @if (!store.isPersonalUser() && store.students().length > 0 && !activeExam()) {
          <label class="cand-sel-wrap">
            <span class="muted" style="font-size:11px;font-weight:700">CANDIDATE</span>
            <select [ngModel]="selectedCandId()" (ngModelChange)="onCandChange($event)">
              @for (s of store.students(); track s.id) {
                <option [value]="s.id">{{ s.locked_full_name }} ({{ s.email }})</option>
              }
            </select>
          </label>
        }
      </section>

      <!-- ACTIVE PROCTORED EXAM -->
      @if (activeExam(); as exam) {
        <section class="saas-card exam-bar">
          <div>
            <strong>{{ exam.domainLabel }} &mdash; L1 Strict Assessment</strong>
            <div class="muted" style="font-size:12px">
              Tab switches: <strong [style.color]="tabSwitches() > 0 ? '#dc2626' : '#059669'">{{ tabSwitches() }} / 2 max</strong>
              &middot; Paste blocks: <strong>{{ pasteAttempts() }}</strong>
            </div>
          </div>
          <div class="timer-pill" [class.timer-low]="secondsLeft() <= 120">
            Time Left: {{ formatTime(secondsLeft()) }}
          </div>
        </section>

        @if (tabSwitches() > 0) {
          <div class="proctor-warn">
            Warning: Tab switch detected ({{ tabSwitches() }}). Reaching 3 tab switches automatically DISQUALIFIES this attempt with 0/100.
          </div>
        }

        <section class="saas-card stack">
          <div class="sec-hdr">Section 1: Domain Debugging &amp; Architecture MCQs (50 pts &middot; Min 30/50)</div>
          @for (q of exam.mcqs; track q.id; let idx = $index) {
            <div class="q-card">
              <div class="q-prompt"><strong>Q{{ idx + 1 }}.</strong> {{ q.prompt }}</div>
              <div class="opt-list">
                @for (opt of q.options; track opt; let oi = $index) {
                  <label class="opt-row" [class.opt-sel]="mcqAnswers()[q.id] === oi">
                    <input type="radio" [name]="'mcq-' + q.id" [checked]="mcqAnswers()[q.id] === oi" (change)="setMcq(q.id, oi)" />
                    <span>{{ opt }}</span>
                  </label>
                }
              </div>
            </div>
          }

          <div class="sec-hdr" style="margin-top:8px">Section 2: Production Incident &amp; System Design Scenarios (50 pts &middot; Min 30/50 &middot; Copy-Paste Monitored)</div>
          @for (s of exam.scenarios; track s.id; let sidx = $index) {
            <div class="q-card">
              <div class="q-prompt"><strong>Scenario {{ sidx + 1 }}.</strong> {{ s.prompt }}</div>
              <textarea
                rows="5"
                [placeholder]="'Write a thorough, hands-on technical answer (minimum ' + s.minWords + ' words; generic answers fail)...'"
                [ngModel]="scenarioAnswers()[s.id] || ''"
                (ngModelChange)="setScenario(s.id, $event)"
                (paste)="onScenarioPaste($event)"
              ></textarea>
              <div class="muted" style="font-size:11.5px">
                Words: <strong>{{ countWords(scenarioAnswers()[s.id] || '') }}</strong> / {{ s.minWords }} minimum
              </div>
            </div>
          }

          <div class="btn-row">
            <button type="button" class="btn btn-accent" [disabled]="submitting()" (click)="submitExam()">
              {{ submitting() ? 'Grading Strictly…' : 'Submit L1 Domain Screening' }}
            </button>
          </div>
        </section>
      } @else {
        <!-- LATEST RESULT SCORECARD -->
        @if (lastResult(); as res) {
          <section class="saas-card result-card" [class.res-pass]="res.verdict === 'PASSED'" [class.res-fail]="res.verdict !== 'PASSED'">
            <div class="res-top">
              <div>
                <span class="badge" [class.badge-green]="res.verdict === 'PASSED'" [class.badge-rose]="res.verdict !== 'PASSED'">
                  {{ res.verdict === 'PASSED' ? 'L1 DOMAIN VERIFIED (PASSED)' : res.verdict === 'DISQUALIFIED' ? 'DISQUALIFIED (PROCTORING)' : 'FAILED — DOMAIN CHECK NOT MET' }}
                </span>
                <h3>{{ res.domainLabel }} &mdash; {{ res.totalScore }} / 100</h3>
              </div>
              <div class="res-metrics">
                <div class="rm"><span>MCQs</span><strong>{{ res.mcqScore }} / 50</strong></div>
                <div class="rm"><span>Scenarios</span><strong>{{ res.scenarioScore }} / 50</strong></div>
                <div class="rm"><span>Tab Switches</span><strong>{{ res.tabSwitches }}</strong></div>
              </div>
            </div>

            @if (res.failureReasons.length > 0) {
              <div class="fail-box">
                <strong>Exact Gaps / Failure Breakdown:</strong>
                <ul>
                  @for (reason of res.failureReasons; track reason) {
                    <li>{{ reason }}</li>
                  }
                </ul>
              </div>
            } @else {
              <div class="pass-note">
                Candidate passed both Section 1 (MCQs) and Section 2 (Production Scenarios) above the 75/100 bar. Their <strong>L1 Verified</strong> badge is now live in the Employer Talent Pool and Verified Shortlists.
              </div>
            }
          </section>
        }

        <!-- DOMAIN SELECTION GRID -->
        <section class="saas-card stack">
          <div class="sec-hdr">Choose Domain to Run Strict L1 Screening</div>
          <div class="domain-grid">
            @for (d of domains(); track d.key) {
              <div class="d-card">
                <div>
                  <strong>{{ d.label }}</strong>
                  <p class="muted" style="margin:4px 0 8px;font-size:12px">{{ d.tagline }}</p>
                  <div class="muted" style="font-size:11.5px">
                    {{ d.mcqCount }} Hard MCQs + {{ d.scenarioCount }} Prod Scenarios &middot; 15 min &middot; Pass &ge; {{ d.passThreshold }}/100
                  </div>
                </div>
                <button type="button" class="btn btn-sm btn-accent" [disabled]="starting() || !selectedCandId()" (click)="startExam(d.key)">
                  {{ starting() ? 'Starting…' : 'Start Strict L1 Check →' }}
                </button>
              </div>
            }
          </div>
        </section>

        <!-- ATTEMPT HISTORY -->
        @if (history().length > 0) {
          <section class="saas-card stack">
            <div class="sec-hdr">L1 Screening Audit History ({{ history().length }})</div>
            <div class="hist-list">
              @for (h of history(); track h.id) {
                <div class="hist-row">
                  <div>
                    <div class="title-row">
                      <strong>{{ h.domain_label }}</strong>
                      <span class="badge" [class.badge-green]="h.verdict === 'PASSED'" [class.badge-rose]="h.verdict === 'FAILED' || h.verdict === 'DISQUALIFIED'" [class.badge-amber]="h.verdict === 'IN_PROGRESS'">
                        {{ h.verdict }}
                      </span>
                      <span class="badge badge-slate">{{ h.total_score }} / 100</span>
                    </div>
                    <div class="muted" style="font-size:12px;margin-top:3px">
                      MCQs: {{ h.mcq_score }}/50 &middot; Scenarios: {{ h.scenario_score }}/50 &middot; Tab switches: {{ h.tab_switches }}
                      @if (h.completed_at) { &middot; {{ h.completed_at | date: 'short' }} }
                    </div>
                  </div>
                </div>
              }
            </div>
          </section>
        }
      }
    </div>
  `,
  styles: [`
    .l1-wrap { display: flex; flex-direction: column; gap: 14px; }
    .l1-head { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 12px; }
    .l1-head h2 { margin: 0; font-size: 18px; color: #0f172a; }
    .title-row { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
    .cand-sel-wrap { display: flex; flex-direction: column; gap: 3px; min-width: 240px; }
    .cand-sel-wrap select { padding: 7px 10px; border: 1px solid #cbd5e1; border-radius: 8px; font-size: 13px; background: #fff; }
    .stack { display: flex; flex-direction: column; gap: 12px; }
    .sec-hdr { font-size: 11.5px; font-weight: 800; text-transform: uppercase; letter-spacing: 0.05em; color: #64748b; }
    .domain-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(290px, 1fr)); gap: 12px; }
    .d-card { border: 1px solid #e2e8f0; border-radius: 12px; padding: 14px; background: #fff; display: flex; flex-direction: column; justify-content: space-between; gap: 12px; }
    .exam-bar { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 10px; background: #f8fafc; }
    .timer-pill { padding: 6px 14px; border-radius: 999px; background: #0f172a; color: #fff; font-weight: 800; font-size: 13px; font-variant-numeric: tabular-nums; }
    .timer-pill.timer-low { background: #dc2626; }
    .proctor-warn { background: #fef2f2; border: 1px solid #fca5a5; color: #b91c1c; border-radius: 10px; padding: 10px 14px; font-size: 12.5px; font-weight: 700; }
    .q-card { border: 1px solid #e2e8f0; border-radius: 12px; padding: 14px; background: #fff; display: flex; flex-direction: column; gap: 10px; }
    .q-prompt { font-size: 13.5px; color: #0f172a; line-height: 1.45; }
    .opt-list { display: flex; flex-direction: column; gap: 6px; }
    .opt-row { display: flex; align-items: flex-start; gap: 9px; padding: 8px 11px; border: 1px solid #e2e8f0; border-radius: 8px; font-size: 12.8px; color: #334155; cursor: pointer; }
    .opt-row.opt-sel { border-color: #0071e3; background: rgba(0, 113, 227, 0.06); color: #0f172a; font-weight: 600; }
    .q-card textarea { width: 100%; box-sizing: border-box; padding: 10px 12px; border: 1px solid #cbd5e1; border-radius: 9px; font-size: 13px; font-family: inherit; resize: vertical; }
    .result-card.res-pass { border-color: #86efac; background: #f0fdf4; }
    .result-card.res-fail { border-color: #fecaca; background: #fef2f2; }
    .res-top { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 12px; }
    .res-top h3 { margin: 6px 0 0; font-size: 18px; color: #0f172a; }
    .res-metrics { display: flex; gap: 10px; }
    .rm { background: #fff; border: 1px solid #e2e8f0; border-radius: 9px; padding: 7px 12px; text-align: center; }
    .rm span { display: block; font-size: 10px; font-weight: 700; color: #64748b; text-transform: uppercase; }
    .rm strong { font-size: 15px; color: #0f172a; }
    .fail-box { margin-top: 12px; background: #fff; border: 1px solid #fecaca; border-radius: 10px; padding: 12px 14px; font-size: 12.5px; color: #991b1b; }
    .fail-box ul { margin: 6px 0 0; padding-left: 18px; display: flex; flex-direction: column; gap: 4px; }
    .pass-note { margin-top: 10px; font-size: 13px; color: #065f46; }
    .hist-list { display: flex; flex-direction: column; gap: 8px; }
    .hist-row { border: 1px solid #e2e8f0; border-radius: 10px; padding: 10px 14px; background: #fff; }
    .btn-row { display: flex; gap: 10px; }
  `],
})
export class L1ScreeningComponent implements OnInit, OnDestroy {
  readonly store = inject(InstituteStore);

  readonly domains = signal<DomainMeta[]>([]);
  readonly selectedCandId = signal('');
  readonly history = signal<HistoryRow[]>([]);
  readonly activeExam = signal<ActiveExam | null>(null);
  readonly lastResult = signal<ScreeningResult | null>(null);
  readonly starting = signal(false);
  readonly submitting = signal(false);

  readonly mcqAnswers = signal<Record<string, number>>({});
  readonly scenarioAnswers = signal<Record<string, string>>({});
  readonly tabSwitches = signal(0);
  readonly pasteAttempts = signal(0);
  readonly secondsLeft = signal(900);

  private timerRef: ReturnType<typeof setInterval> | null = null;
  private visHandler = () => {
    if (document.hidden && this.activeExam()) {
      this.tabSwitches.update((v) => v + 1);
      if (this.tabSwitches() >= 3) {
        void this.submitExam();
      }
    }
  };

  async ngOnInit(): Promise<void> {
    document.addEventListener('visibilitychange', this.visHandler);
    const cid = this.store.isPersonalUser()
      ? this.store.personalCandidate()?.id || ''
      : this.store.students()[0]?.id || '';
    this.selectedCandId.set(cid);
    await this.loadDomains();
    if (cid) await this.loadHistory(cid);
  }

  ngOnDestroy(): void {
    document.removeEventListener('visibilitychange', this.visHandler);
    if (this.timerRef) clearInterval(this.timerRef);
  }

  async loadDomains(): Promise<void> {
    try {
      const res = await this.store.api<{ domains: DomainMeta[] }>('/api/l1-screening/domains');
      this.domains.set(res.domains || []);
    } catch {
      // Non-fatal
    }
  }

  onCandChange(cid: string): void {
    this.selectedCandId.set(cid);
    this.lastResult.set(null);
    if (cid) void this.loadHistory(cid);
  }

  async loadHistory(cid: string): Promise<void> {
    try {
      const res = await this.store.api<{ attempts: HistoryRow[] }>(
        `/api/l1-screening/history?candidateId=${encodeURIComponent(cid)}`
      );
      this.history.set(res.attempts || []);
    } catch {
      // Non-fatal
    }
  }

  async startExam(domainKey: string): Promise<void> {
    if (!this.selectedCandId()) return;
    this.starting.set(true);
    this.lastResult.set(null);
    try {
      const res = await this.store.api<ActiveExam>('/api/l1-screening/start', {
        method: 'POST',
        body: JSON.stringify({ domainKey, candidateId: this.selectedCandId() }),
      });
      this.activeExam.set(res);
      this.mcqAnswers.set({});
      this.scenarioAnswers.set({});
      this.tabSwitches.set(0);
      this.pasteAttempts.set(0);
      this.secondsLeft.set(res.durationSec || 900);
      if (this.timerRef) clearInterval(this.timerRef);
      this.timerRef = setInterval(() => {
        const next = this.secondsLeft() - 1;
        this.secondsLeft.set(Math.max(0, next));
        if (next <= 0) {
          void this.submitExam();
        }
      }, 1000);
    } catch (err) {
      this.store.showToast(err instanceof Error ? err.message : 'Failed to start screening');
    } finally {
      this.starting.set(false);
    }
  }

  setMcq(qId: string, optionIdx: number): void {
    this.mcqAnswers.update((cur) => ({ ...cur, [qId]: optionIdx }));
  }

  setScenario(sId: string, text: string): void {
    this.scenarioAnswers.update((cur) => ({ ...cur, [sId]: text }));
  }

  onScenarioPaste(ev: ClipboardEvent): void {
    ev.preventDefault();
    this.pasteAttempts.update((v) => v + 1);
    this.store.showToast('Copy-paste is disabled during proctored L1 domain scenarios.');
  }

  countWords(text: string): number {
    return (text || '').trim().split(/\s+/).filter(Boolean).length;
  }

  formatTime(sec: number): string {
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }

  async submitExam(): Promise<void> {
    const exam = this.activeExam();
    if (!exam || this.submitting()) return;
    this.submitting.set(true);
    if (this.timerRef) {
      clearInterval(this.timerRef);
      this.timerRef = null;
    }
    try {
      const res = await this.store.api<{ result: ScreeningResult }>(
        `/api/l1-screening/${encodeURIComponent(exam.attemptId)}/submit`,
        {
          method: 'POST',
          body: JSON.stringify({
            mcqAnswers: this.mcqAnswers(),
            scenarioAnswers: this.scenarioAnswers(),
            tabSwitches: this.tabSwitches(),
            pasteAttempts: this.pasteAttempts(),
          }),
        }
      );
      this.activeExam.set(null);
      this.lastResult.set(res.result);
      this.store.showToast(
        res.result.verdict === 'PASSED'
          ? `PASSED L1 Screening (${res.result.totalScore}/100) — Verified badge active!`
          : `${res.result.verdict} (${res.result.totalScore}/100) — Review domain gaps below.`
      );
      if (this.selectedCandId()) await this.loadHistory(this.selectedCandId());
    } catch (err) {
      this.store.showToast(err instanceof Error ? err.message : 'Submit failed');
    } finally {
      this.submitting.set(false);
    }
  }
}

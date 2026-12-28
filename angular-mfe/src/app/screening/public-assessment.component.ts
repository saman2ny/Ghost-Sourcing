/**
 * ============================================================================
 * Isolated Company-Branded L1 Assessment Portal (`public-assessment.component.ts`)
 * ============================================================================
 * Route: `/assess/:token` (100% isolated from JobScout's paid Candidate Portal).
 * Anonymous external applicants or employer-invited candidates take the timed,
 * proctored L1 domain exam here — zero sidebar, zero mingling with Naukri/CVs.
 * ============================================================================
 */

import { Component, OnDestroy, OnInit, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute } from '@angular/router';

interface InviteMeta {
  company_name: string;
  role_title: string;
  domain_key: string;
  domain_label: string;
  applicant_name: string | null;
  applicant_email: string | null;
  status: string;
  total_score: number | null;
  mcq_score: number | null;
  scenario_score: number | null;
  failure_reasons: string[];
  tab_switches: number;
}

interface StartedExam {
  companyName: string;
  roleTitle: string;
  domainLabel: string;
  durationSec: number;
  passThreshold: number;
  mcqs: Array<{ id: string; prompt: string; options: string[] }>;
  scenarios: Array<{ id: string; prompt: string; minWords: number }>;
}

interface FinalResult {
  companyName: string;
  roleTitle: string;
  domainLabel: string;
  mcqScore: number;
  scenarioScore: number;
  totalScore: number;
  passThreshold: number;
  verdict: 'PASSED' | 'FAILED' | 'DISQUALIFIED';
  failureReasons: string[];
  tabSwitches: number;
}

@Component({
  selector: 'as-public-assessment',
  standalone: true,
  imports: [CommonModule, FormsModule],
  template: `
    <div class="pa-wrap">
      <div class="pa-shell">
        <header class="saas-card pa-head">
          <div>
            <span class="badge badge-blue">Employer-Assigned Technical Assessment &middot; Isolated Session</span>
            <h1>{{ meta()?.company_name || 'Company' }} &mdash; {{ meta()?.role_title || 'L1 Screening' }}</h1>
            <p class="muted" style="margin:4px 0 0;font-size:13px">
              Domain: <strong>{{ meta()?.domain_label }}</strong> &middot; Pass Bar: <strong>75 / 100</strong> (MCQs &ge;30/50 &amp; Scenarios &ge;30/50) &middot; Proctored
            </p>
          </div>
          @if (exam()) {
            <div class="timer-pill" [class.low]="secondsLeft() <= 120">{{ formatTime(secondsLeft()) }}</div>
          }
        </header>

        @if (error()) {
          <div class="saas-card err-box">{{ error() }}</div>
        } @else if (result()) {
          <section class="saas-card" [class.res-pass]="result()!.verdict === 'PASSED'" [class.res-fail]="result()!.verdict !== 'PASSED'">
            <span class="badge" [class.badge-green]="result()!.verdict === 'PASSED'" [class.badge-rose]="result()!.verdict !== 'PASSED'">
              {{ result()!.verdict === 'PASSED' ? 'PASSED — SENT TO EMPLOYER' : result()!.verdict === 'DISQUALIFIED' ? 'DISQUALIFIED (PROCTORING)' : 'FAILED — DOMAIN CHECK NOT MET' }}
            </span>
            <h2 style="margin:8px 0 4px">{{ result()!.totalScore }} / 100 (MCQs: {{ result()!.mcqScore }}/50 &middot; Scenarios: {{ result()!.scenarioScore }}/50)</h2>
            <p class="muted" style="font-size:13px">Your verified L1 scorecard has been submitted directly to <strong>{{ result()!.companyName }}</strong>.</p>
            @if (result()!.failureReasons.length) {
              <div class="fail-list">
                <strong>Feedback / Missed Concepts:</strong>
                <ul>
                  @for (f of result()!.failureReasons; track f) { <li>{{ f }}</li> }
                </ul>
              </div>
            }
          </section>
        } @else if (exam()) {
          @if (tabSwitches() > 0) {
            <div class="proctor-warn">
              Proctoring Alert: {{ tabSwitches() }} / 2 tab switch(es) recorded. Reaching 3 tab switches disqualifies this test automatically.
            </div>
          }
          <section class="saas-card stack">
            <div class="sec-hdr">Section 1: Domain Debugging &amp; Architecture MCQs (50 pts)</div>
            @for (q of exam()!.mcqs; track q.id; let i = $index) {
              <div class="q-card">
                <div class="q-prompt"><strong>Q{{ i + 1 }}.</strong> {{ q.prompt }}</div>
                <div class="opt-list">
                  @for (opt of q.options; track opt; let oi = $index) {
                    <label class="opt-row" [class.opt-sel]="mcqAnswers()[q.id] === oi">
                      <input type="radio" [name]="'q-' + q.id" [checked]="mcqAnswers()[q.id] === oi" (change)="setMcq(q.id, oi)" />
                      <span>{{ opt }}</span>
                    </label>
                  }
                </div>
              </div>
            }

            <div class="sec-hdr" style="margin-top:8px">Section 2: Production Incident Scenarios (50 pts &middot; Copy-Paste Blocked)</div>
            @for (s of exam()!.scenarios; track s.id; let si = $index) {
              <div class="q-card">
                <div class="q-prompt"><strong>Scenario {{ si + 1 }}.</strong> {{ s.prompt }}</div>
                <textarea
                  rows="5"
                  [placeholder]="'Write a detailed technical answer (minimum ' + s.minWords + ' words)...'"
                  [ngModel]="scenarioAnswers()[s.id] || ''"
                  (ngModelChange)="setScenario(s.id, $event)"
                  (paste)="onPaste($event)"
                ></textarea>
              </div>
            }

            <div>
              <button type="button" class="btn btn-accent" [disabled]="submitting()" (click)="submit()">
                {{ submitting() ? 'Grading Strictly…' : 'Submit Assessment to ' + exam()!.companyName }}
              </button>
            </div>
          </section>
        } @else if (meta()) {
          <section class="saas-card stack">
            <h3 style="margin:0">Candidate Check-In</h3>
            <p class="muted" style="margin:0;font-size:13px">
              This is an isolated employer screening session for <strong>{{ meta()!.company_name }}</strong>. Copy-paste is disabled and 3+ tab switches disqualify the attempt.
            </p>
            <div class="grid-2">
              <label class="field">
                <span>Full Name *</span>
                <input type="text" [ngModel]="name()" (ngModelChange)="name.set($event)" placeholder="Your full name" required />
              </label>
              <label class="field">
                <span>Email Address *</span>
                <input type="email" [ngModel]="email()" (ngModelChange)="email.set($event)" placeholder="you@email.com" required />
              </label>
            </div>
            <div>
              <button type="button" class="btn btn-accent" [disabled]="starting()" (click)="start()">
                {{ starting() ? 'Starting Proctored Session…' : 'Start 15-Minute L1 Assessment →' }}
              </button>
            </div>
          </section>
        }
      </div>
    </div>
  `,
  styles: [`
    .pa-wrap { min-height: 100vh; background: #f1f5f9; padding: 28px 16px; }
    .pa-shell { max-width: 880px; margin: 0 auto; display: flex; flex-direction: column; gap: 14px; }
    .pa-head { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 12px; }
    .pa-head h1 { margin: 6px 0 0; font-size: 20px; color: #0f172a; }
    .timer-pill { padding: 7px 14px; border-radius: 999px; background: #0f172a; color: #fff; font-weight: 800; font-size: 13px; }
    .timer-pill.low { background: #dc2626; }
    .stack { display: flex; flex-direction: column; gap: 12px; }
    .grid-2 { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 12px; }
    .field { display: flex; flex-direction: column; gap: 5px; font-size: 12.5px; font-weight: 700; color: #334155; }
    .field input { padding: 9px 11px; border: 1px solid #cbd5e1; border-radius: 8px; font-size: 13.5px; background: #fff; }
    .sec-hdr { font-size: 11px; font-weight: 800; text-transform: uppercase; letter-spacing: 0.05em; color: #64748b; }
    .q-card { border: 1px solid #e2e8f0; border-radius: 10px; padding: 14px; background: #fff; display: flex; flex-direction: column; gap: 9px; }
    .q-prompt { font-size: 13.5px; color: #0f172a; line-height: 1.45; }
    .opt-list { display: flex; flex-direction: column; gap: 6px; }
    .opt-row { display: flex; align-items: flex-start; gap: 8px; padding: 8px 10px; border: 1px solid #e2e8f0; border-radius: 8px; font-size: 12.8px; cursor: pointer; }
    .opt-row.opt-sel { border-color: #0284c7; background: #f0f9ff; font-weight: 600; }
    .q-card textarea { width: 100%; box-sizing: border-box; padding: 10px; border: 1px solid #cbd5e1; border-radius: 8px; font-size: 13px; font-family: inherit; }
    .proctor-warn { background: #fef2f2; border: 1px solid #fca5a5; color: #b91c1c; border-radius: 10px; padding: 10px 14px; font-size: 12.5px; font-weight: 700; }
    .err-box { background: #fef2f2; border: 1px solid #fecaca; color: #b91c1c; font-weight: 600; }
    .res-pass { border-color: #86efac; background: #f0fdf4; }
    .res-fail { border-color: #fecaca; background: #fef2f2; }
    .fail-list { margin-top: 10px; background: #fff; border: 1px solid #fecaca; border-radius: 8px; padding: 12px 14px; font-size: 12.5px; color: #991b1b; }
    .fail-list ul { margin: 6px 0 0; padding-left: 18px; }
  `],
})
export class PublicAssessmentComponent implements OnInit, OnDestroy {
  private readonly route = inject(ActivatedRoute);
  private token = '';

  readonly meta = signal<InviteMeta | null>(null);
  readonly exam = signal<StartedExam | null>(null);
  readonly result = signal<FinalResult | null>(null);
  readonly error = signal<string | null>(null);
  readonly name = signal('');
  readonly email = signal('');
  readonly starting = signal(false);
  readonly submitting = signal(false);

  readonly mcqAnswers = signal<Record<string, number>>({});
  readonly scenarioAnswers = signal<Record<string, string>>({});
  readonly tabSwitches = signal(0);
  readonly pasteAttempts = signal(0);
  readonly secondsLeft = signal(900);

  private timerRef: ReturnType<typeof setInterval> | null = null;
  private visHandler = () => {
    if (document.hidden && this.exam()) {
      this.tabSwitches.update((v) => v + 1);
      if (this.tabSwitches() >= 3) void this.submit();
    }
  };

  async ngOnInit(): Promise<void> {
    document.addEventListener('visibilitychange', this.visHandler);
    this.token = this.route.snapshot.paramMap.get('token') || '';
    try {
      const r = await fetch(`/api/l1-screening/assess/${encodeURIComponent(this.token)}`, { credentials: 'include' });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || 'Assessment unavailable');
      this.meta.set(d.invite);
      if (d.invite.applicant_name) this.name.set(d.invite.applicant_name);
      if (d.invite.applicant_email) this.email.set(d.invite.applicant_email);
      if (['PASSED', 'FAILED', 'DISQUALIFIED'].includes(d.invite.status)) {
        this.result.set({
          companyName: d.invite.company_name,
          roleTitle: d.invite.role_title,
          domainLabel: d.invite.domain_label,
          mcqScore: d.invite.mcq_score ?? 0,
          scenarioScore: d.invite.scenario_score ?? 0,
          totalScore: d.invite.total_score ?? 0,
          passThreshold: 75,
          verdict: d.invite.status,
          failureReasons: d.invite.failure_reasons || [],
          tabSwitches: d.invite.tab_switches ?? 0,
        });
      }
    } catch (err) {
      this.error.set(err instanceof Error ? err.message : 'Invalid assessment link.');
    }
  }

  ngOnDestroy(): void {
    document.removeEventListener('visibilitychange', this.visHandler);
    if (this.timerRef) clearInterval(this.timerRef);
  }

  async start(): Promise<void> {
    this.starting.set(true);
    this.error.set(null);
    try {
      const r = await fetch(`/api/l1-screening/assess/${encodeURIComponent(this.token)}/start`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ applicantName: this.name(), applicantEmail: this.email() }),
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || 'Could not start assessment');
      this.exam.set(d);
      this.secondsLeft.set(d.durationSec || 900);
      this.timerRef = setInterval(() => {
        const next = this.secondsLeft() - 1;
        this.secondsLeft.set(Math.max(0, next));
        if (next <= 0) void this.submit();
      }, 1000);
    } catch (err) {
      this.error.set(err instanceof Error ? err.message : 'Failed to start');
    } finally {
      this.starting.set(false);
    }
  }

  setMcq(id: string, idx: number): void {
    this.mcqAnswers.update((c) => ({ ...c, [id]: idx }));
  }

  setScenario(id: string, val: string): void {
    this.scenarioAnswers.update((c) => ({ ...c, [id]: val }));
  }

  onPaste(ev: ClipboardEvent): void {
    ev.preventDefault();
    this.pasteAttempts.update((v) => v + 1);
  }

  formatTime(sec: number): string {
    return `${String(Math.floor(sec / 60)).padStart(2, '0')}:${String(sec % 60).padStart(2, '0')}`;
  }

  async submit(): Promise<void> {
    if (!this.exam() || this.submitting()) return;
    this.submitting.set(true);
    if (this.timerRef) {
      clearInterval(this.timerRef);
      this.timerRef = null;
    }
    try {
      const r = await fetch(`/api/l1-screening/assess/${encodeURIComponent(this.token)}/submit`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mcqAnswers: this.mcqAnswers(),
          scenarioAnswers: this.scenarioAnswers(),
          tabSwitches: this.tabSwitches(),
          pasteAttempts: this.pasteAttempts(),
        }),
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || 'Submission failed');
      this.exam.set(null);
      this.result.set(d.result);
    } catch (err) {
      this.error.set(err instanceof Error ? err.message : 'Submit failed');
    } finally {
      this.submitting.set(false);
    }
  }
}

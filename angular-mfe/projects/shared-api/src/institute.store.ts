/**
 * ============================================================================
 * Shared Reactive Store (`institute.store.ts`)
 * ============================================================================
 */

import { Injectable, computed, signal } from '@angular/core';
import {
  CORE_DEFAULT_FEATURES,
  FeatureKey,
  PlanTier,
  detectPlanTier,
  sanitizeFeatureList,
} from './feature-flags';
import {
  ApplicationLog,
  AuthUser,
  Candidate,
  CandidateInterview,
  CopilotPendingItem,
  FatherOverviewResponse,
  FatherSummary,
  GlobalMatch,
  InstituteRecord,
  InviteRecord,
  OverviewResponse,
  PersonalOverviewResponse,
  SeatTopupRequest,
  TokenRechargeRequest,
} from './models';

@Injectable({ providedIn: 'root' })
export class InstituteStore {
  readonly currentUser = signal<AuthUser | null>(null);
  readonly institute = signal<InstituteRecord | null>(null);
  readonly institutes = signal<InstituteRecord[]>([]);
  readonly fatherSummary = signal<FatherSummary | null>(null);
  readonly personalCandidate = signal<Candidate | null>(null);
  readonly personalTokenUsage = signal<{ used: number; limit: number } | null>(null);
  readonly students = signal<Candidate[]>([]);
  readonly invites = signal<InviteRecord[]>([]);
  readonly copilotPending = signal<CopilotPendingItem[]>([]);
  readonly interviews = signal<CandidateInterview[]>([]);
  readonly rechargeRequests = signal<TokenRechargeRequest[]>([]);
  readonly seatTopupRequests = signal<SeatTopupRequest[]>([]);
  readonly applications = signal<ApplicationLog[]>([]);
  readonly orgBranding = signal<{
    brandName?: string;
    customDomain?: string;
    logoUrl?: string;
    accentColor?: string;
    pdfHeaderNote?: string;
    supportEmail?: string;
  } | null>(null);
  readonly queuedRuns = signal<Record<string, boolean>>({});
  readonly lastRunResponses = signal<Record<string, Record<string, unknown>>>({});
  readonly loading = signal<boolean>(false);
  readonly toast = signal<string | null>(null);
  readonly authenticated = signal<boolean | null>(null);

  readonly role = computed(() => this.currentUser()?.role || '');
  readonly isFatherAdmin = computed(() => this.role() === 'FATHER_ADMIN');
  readonly isInstituteAdmin = computed(() => this.role() === 'INSTITUTE_ADMIN');
  readonly isEmployerUser = computed(() => this.role() === 'EMPLOYER_USER');
  readonly isPersonalUser = computed(
    () => this.authenticated() === true && !this.isFatherAdmin() && !this.isInstituteAdmin() && !this.isEmployerUser()
  );

  readonly candidateCount = computed(() => this.students().length);
  readonly instituteCount = computed(() => this.institutes().length);
  readonly interviewCount = computed(() => this.interviews().length);
  readonly logCount = computed(() => this.applications().length);

  readonly institutePlanTier = computed<PlanTier>(() =>
    detectPlanTier(this.institute()?.granted_modules)
  );

  /**
   * Evaluates Super Admin module grants for the active workspace.
   * Super Admin always sees all modules; legacy orgs with only `naukri`
   * retain core defaults until Super Admin explicitly customizes them.
   */
  hasFeature(key: FeatureKey): boolean {
    if (this.isFatherAdmin()) return true;
    if (this.isPersonalUser()) {
      return key === 'ai_interview_prep' || CORE_DEFAULT_FEATURES.includes(key);
    }
    const raw = this.institute()?.granted_modules;
    if (!raw || raw.length === 0) {
      return CORE_DEFAULT_FEATURES.includes(key);
    }
    const clean = sanitizeFeatureList(raw);
    const hasExplicitMatrix = clean.some((m) => m !== 'naukri');
    if (!hasExplicitMatrix && CORE_DEFAULT_FEATURES.includes(key)) {
      return key === 'naukri' ? clean.includes('naukri') : true;
    }
    return clean.includes(key);
  }

  // Institute Candidate Seat Quota & Flag
  readonly maxCandidates = computed(() => this.institute()?.max_candidates ?? 0);
  readonly createdCandidates = computed(() => {
    const inst = this.institute();
    if (!inst) return this.students().length;
    return Math.max(inst.candidates_created_count ?? 0, this.students().length);
  });
  readonly remainingSeats = computed(() => Math.max(0, this.maxCandidates() - this.createdCandidates()));
  readonly seatUsagePct = computed(() => {
    const max = this.maxCandidates();
    if (max <= 0) return 0;
    return Math.min(100, Math.round((this.createdCandidates() / max) * 100));
  });
  readonly seatLimitReached = computed(
    () => this.isInstituteAdmin() && this.maxCandidates() > 0 && this.remainingSeats() <= 0
  );
  readonly seatFlag = computed<'OK' | 'LOW' | 'LIMIT_REACHED'>(() => {
    if (this.seatLimitReached()) return 'LIMIT_REACHED';
    if (this.maxCandidates() > 0 && (this.remainingSeats() <= 3 || this.seatUsagePct() >= 85)) return 'LOW';
    return 'OK';
  });

  // Institute & Personal AI Token Quota & Flag
  readonly tokensUsed = computed(() => {
    if (this.isPersonalUser()) return this.personalTokenUsage()?.used ?? 0;
    return this.institute()?.tokens_used ?? 0;
  });
  readonly tokenLimit = computed(() => {
    if (this.isPersonalUser()) return this.personalTokenUsage()?.limit ?? 250000;
    return this.institute()?.token_limit ?? 0;
  });
  readonly remainingTokens = computed(() => Math.max(0, this.tokenLimit() - this.tokensUsed()));
  readonly tokenUsagePct = computed(() => {
    const lim = this.tokenLimit();
    if (lim <= 0) return 0;
    return Math.min(100, Math.round((this.tokensUsed() / lim) * 100));
  });
  readonly tokenFlag = computed<'OK' | 'LOW' | 'EXHAUSTED'>(() => {
    if (this.tokenLimit() > 0 && this.remainingTokens() <= 0) return 'EXHAUSTED';
    if (this.tokenLimit() > 0 && this.tokenUsagePct() >= 80) return 'LOW';
    return 'OK';
  });

  // 7-Day Free Pilot Trial State
  readonly trialEndsAt = computed(() => this.institute()?.trial_ends_at || null);
  readonly trialDaysLeft = computed<number | null>(() => {
    const ends = this.trialEndsAt();
    if (!ends) return null;
    const ms = new Date(ends).getTime() - Date.now();
    return Math.max(0, Math.ceil(ms / 86400_000));
  });
  readonly isTrialExpired = computed(() => {
    const inst = this.institute();
    if (!inst) return false;
    if (inst.status === 'TRIAL_EXPIRED') return true;
    const ends = inst.trial_ends_at;
    return Boolean(ends && new Date(ends).getTime() < Date.now());
  });
  readonly isTrialActive = computed(() =>
    Boolean(this.trialEndsAt()) && !this.isTrialExpired()
  );

  private pollTimer: ReturnType<typeof setTimeout> | null = null;
  private toastTimer: ReturnType<typeof setTimeout> | null = null;

  showToast(message: string): void {
    this.toast.set(message);
    if (this.toastTimer) clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => this.toast.set(null), 4000);
  }

  async api<T>(path: string, init: RequestInit = {}): Promise<T> {
    const res = await fetch(path, {
      credentials: 'include',
      ...init,
      headers: {
        ...(init.body ? { 'Content-Type': 'application/json' } : {}),
        ...(init.headers || {}),
      },
    });
    const ct = res.headers.get('content-type') || '';
    if (!ct.includes('application/json')) {
      if (res.status === 404) {
        throw new Error(`API endpoint not found (404): ${path}`);
      }
      if (res.status === 401 || res.status === 403) {
        throw new Error(`Authentication required (${res.status}) — please sign in again.`);
      }
      if (!res.ok) {
        throw new Error(`Server error (${res.status} ${res.statusText || 'Request failed'}) on ${path}`);
      }
      throw new Error(`Unexpected non-JSON response (${res.status}) from ${path}`);
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error((data as { error?: string }).error || `Request failed (${res.status})`);
    }
    return data as T;
  }

  async checkSession(): Promise<boolean> {
    try {
      const res = await this.api<{ user: AuthUser }>('/api/auth/me');
      this.currentUser.set(res.user || null);
      this.authenticated.set(true);
      return true;
    } catch {
      this.currentUser.set(null);
      this.authenticated.set(false);
      return false;
    }
  }

  defaultRoute(): string {
    if (this.isFatherAdmin()) return '/super-admin';
    if (this.isEmployerUser()) return '/employer';
    if (this.isPersonalUser()) return '/candidate';
    return '/auto-apply';
  }

  async login(email: string, password: string, totpCode = ''): Promise<{ requiresTotp?: boolean }> {
    const res = await this.api<{ ok?: boolean; requiresTotp?: boolean }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password, ...(totpCode ? { totpCode } : {}) }),
    });
    if (res?.requiresTotp) {
      return { requiresTotp: true };
    }
    const ok = await this.checkSession();
    if (!ok) throw new Error('Session verification failed after login');
    await this.refreshOverview();
    return {};
  }

  async logout(): Promise<void> {
    await this.api('/api/auth/logout', { method: 'POST' }).catch(() => {});
    if (this.pollTimer) clearTimeout(this.pollTimer);
    this.currentUser.set(null);
    this.authenticated.set(false);
    this.institute.set(null);
    this.institutes.set([]);
    this.fatherSummary.set(null);
    this.personalCandidate.set(null);
    this.students.set([]);
    this.applications.set([]);
  }

  private schedulePollIfLive(list: Candidate[]): void {
    const q = this.queuedRuns();
    const hasLive =
      Object.values(q).some(Boolean) ||
      list.some(
        (s) =>
          ['RUNNING', 'QUEUED', 'IN_PROGRESS'].includes(s.portalRuns?.naukri?.state || '') ||
          s.globalStatus?.state === 'RUNNING'
      );
    for (const s of list) {
      if (s.portalRuns?.naukri?.state === 'RUNNING' && q[`${s.id}:naukri`]) {
        this.queuedRuns.update((cur) => ({ ...cur, [`${s.id}:naukri`]: false }));
      }
    }
    if (this.pollTimer) clearTimeout(this.pollTimer);
    if (hasLive) {
      this.pollTimer = setTimeout(() => this.refreshOverview(), 3000);
    }
  }

  async refreshOverview(): Promise<void> {
    this.loading.set(true);
    try {
      if (this.isFatherAdmin()) {
        const data = await this.api<FatherOverviewResponse>('/api/admin/overview');
        this.fatherSummary.set(data.summary);
        this.institutes.set(data.institutes || []);
        this.students.set(data.students || []);
        this.applications.set(data.applications || []);
        this.rechargeRequests.set(data.rechargeRequests || []);
        this.seatTopupRequests.set(data.seatTopupRequests || []);
        this.schedulePollIfLive(data.students || []);
      } else if (this.isEmployerUser()) {
        // Employer Console fetches its own /api/employer/* data directly
        return;
      } else if (this.isPersonalUser()) {
        const data = await this.api<PersonalOverviewResponse>('/api/personal/overview');
        this.personalCandidate.set(data.candidate || null);
        this.personalTokenUsage.set(data.tokenUsage || { used: 0, limit: 250000 });
        const list = data.candidate ? [data.candidate] : [];
        this.students.set(list);
        this.applications.set(data.applications || []);
        this.schedulePollIfLive(list);
      } else {
        const data = await this.api<OverviewResponse>('/api/institute/overview');
        this.institute.set(data.institute);
        this.students.set(data.students || []);
        this.applications.set(data.applications || []);
        this.schedulePollIfLive(data.students || []);
      }
    } catch (err) {
      this.showToast(err instanceof Error ? err.message : 'Failed to load overview');
    } finally {
      this.loading.set(false);
    }
    this.refreshInterviews();
    this.refreshBranding();
  }

  async refreshBranding(): Promise<void> {
    if (!this.isInstituteAdmin() && !this.isFatherAdmin()) return;
    try {
      const res = await this.api<{ branding: Record<string, string> | null }>('/api/business/branding');
      this.orgBranding.set(res.branding || null);
    } catch {
      // ignore if branding not configured
    }
  }

  async updateInstitute(id: string, patch: Record<string, unknown>): Promise<void> {
    await this.api(`/api/admin/institutes/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    });
    this.showToast('Institute updated.');
    await this.refreshOverview();
  }

  async requestTokenRecharge(requestedTokens: number, note = ''): Promise<void> {
    const endpoint = this.isPersonalUser()
      ? '/api/individual/request-recharge'
      : '/api/institute/request-recharge';
    await this.api(endpoint, {
      method: 'POST',
      body: JSON.stringify({ requestedTokens, note }),
    });
    this.showToast(`Requested +${requestedTokens.toLocaleString()} AI tokens from Platform Super Admin.`);
  }

  async requestSeatTopup(requestedSeats: number, note = ''): Promise<void> {
    await this.api('/api/institute/request-seat-topup', {
      method: 'POST',
      body: JSON.stringify({ requestedSeats, note }),
    });
    this.showToast(`Requested +${requestedSeats} candidate seats from Platform Super Admin.`);
  }

  async resolveRechargeRequest(id: string, action: 'APPROVE' | 'REJECT'): Promise<void> {
    await this.api(`/api/admin/recharge-requests/${encodeURIComponent(id)}/resolve`, {
      method: 'POST',
      body: JSON.stringify({ action }),
    });
    this.showToast(action === 'APPROVE' ? 'Approved & recharged AI tokens!' : 'Recharge request rejected.');
    await this.refreshOverview();
  }

  async resolveSeatTopupRequest(id: string, action: 'APPROVE' | 'REJECT'): Promise<void> {
    await this.api(`/api/admin/seat-topup-requests/${encodeURIComponent(id)}/resolve`, {
      method: 'POST',
      body: JSON.stringify({ action }),
    });
    this.showToast(action === 'APPROVE' ? 'Approved & added candidate seats!' : 'Seat top-up request rejected.');
    await this.refreshOverview();
  }

  async rechargeInstituteTokens(instituteId: string, addTokens: number): Promise<void> {
    await this.api(`/api/admin/institutes/${encodeURIComponent(instituteId)}/recharge-tokens`, {
      method: 'POST',
      body: JSON.stringify({ addTokens }),
    });
    this.showToast(`Recharged +${addTokens.toLocaleString()} AI tokens!`);
    await this.refreshOverview();
  }

  async refreshInterviews(): Promise<void> {
    try {
      const res = await this.api<{ interviews: CandidateInterview[] }>('/api/interviews');
      this.interviews.set(res.interviews || []);
    } catch {
      // ignore if not ready
    }
  }

  async createInterview(payload: {
    candidateId: string;
    company: string;
    role: string;
    source: string;
    round: string;
    status: string;
    interviewDate?: string;
    ctcOffered?: string;
    notes?: string;
  }): Promise<void> {
    await this.api('/api/interviews', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    this.showToast(`Added interview: ${payload.company} (${payload.round})`);
    await this.refreshInterviews();
  }

  async updateInterview(
    id: string,
    patch: Partial<{
      company: string;
      role: string;
      source: string;
      round: string;
      status: string;
      interviewDate: string;
      ctcOffered: string;
      notes: string;
    }>
  ): Promise<void> {
    await this.api(`/api/interviews/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    });
    this.showToast('Interview updated.');
    await this.refreshInterviews();
  }

  async deleteInterview(id: string): Promise<void> {
    await this.api(`/api/interviews/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
    this.showToast('Interview removed.');
    await this.refreshInterviews();
  }

  async refreshInvites(): Promise<void> {
    if (!this.isInstituteAdmin()) return;
    try {
      const res = await this.api<{ invites: InviteRecord[] }>('/api/institute/invites');
      this.invites.set(res.invites || []);
    } catch {
      // ignore
    }
  }

  async createInvite(label: string, grantedModules: string[] = ['naukri']): Promise<string> {
    const res = await this.api<{ invite: InviteRecord; invitePath: string }>('/api/institute/invites', {
      method: 'POST',
      body: JSON.stringify({ label, grantedModules }),
    });
    const fullUrl = `${window.location.origin}${res.invitePath}`;
    await this.refreshInvites();
    this.showToast('Candidate invite link generated!');
    return fullUrl;
  }

  async createCandidate(payload: {
    lockedFullName: string;
    email: string;
    phone?: string;
    currentLocation?: string;
    totalExperienceYears?: number;
    targetRoles: string[];
    approvedKeywords: string[];
  }): Promise<Candidate | null> {
    const res = await this.api<{ student?: Candidate; candidate?: Candidate; id?: string }>('/api/institute/students', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    this.showToast(`Added candidate "${payload.lockedFullName}"!`);
    await this.refreshOverview();
    return res.student || res.candidate || this.students().find((s) => s.email.toLowerCase() === payload.email.toLowerCase()) || null;
  }

  async updateCandidate(id: string, patch: Record<string, unknown>): Promise<void> {
    if (this.isPersonalUser()) {
      await this.api('/api/personal/profile', {
        method: 'PATCH',
        body: JSON.stringify(patch),
      });
    } else {
      await this.api(`/api/institute/students/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        body: JSON.stringify(patch),
      });
    }
    await this.refreshOverview();
  }

  async generateAiKeywords(id: string, rolePrompt: string, replaceExisting = true): Promise<void> {
    const path = this.isPersonalUser()
      ? '/api/personal/ai-keywords'
      : `/api/institute/students/${encodeURIComponent(id)}/ai-keywords`;
    await this.api(path, {
      method: 'POST',
      body: JSON.stringify({ rolePrompt, replaceExisting }),
    });
    this.showToast('AI keywords generated & saved!');
    await this.refreshOverview();
  }

  async startPortalRun(id: string, module: 'naukri'): Promise<Record<string, unknown> | null> {
    const key = `${id}:${module}`;
    this.queuedRuns.update((cur) => ({ ...cur, [key]: true }));
    try {
      const resp = await this.api<Record<string, unknown>>(
        `/api/institute/students/${encodeURIComponent(id)}/auto-apply`,
        {
          method: 'POST',
          body: JSON.stringify({ module }),
        }
      );
      this.lastRunResponses.update((cur) => ({ ...cur, [key]: resp }));
      this.showToast(`Naukri queued (${resp['jobId'] || 'QUEUED'})!`);
      await this.refreshOverview();
      return resp;
    } catch (err) {
      this.queuedRuns.update((cur) => ({ ...cur, [key]: false }));
      const msg = err instanceof Error ? err.message : 'Failed to queue run';
      this.lastRunResponses.update((cur) => ({ ...cur, [key]: { ok: false, error: msg } }));
      this.showToast(msg);
      return null;
    }
  }

  async freshScanNaukri(id: string): Promise<void> {
    try {
      await this.api(`/api/institute/students/${encodeURIComponent(id)}/naukri/reset-cursors`, {
        method: 'POST',
      });
      await this.startPortalRun(id, 'naukri');
    } catch (err) {
      this.showToast(err instanceof Error ? err.message : 'Failed to start fresh scan');
    }
  }

  async stopPortalRun(id: string, module: 'naukri'): Promise<void> {
    const key = `${id}:${module}`;
    try {
      const resp = await this.api<Record<string, unknown>>(
        `/api/institute/students/${encodeURIComponent(id)}/auto-apply/stop`,
        {
          method: 'POST',
          body: JSON.stringify({ module }),
        }
      );
      this.queuedRuns.update((cur) => ({ ...cur, [key]: false }));
      this.lastRunResponses.update((cur) => ({ ...cur, [key]: { ...resp, state: 'STOPPED' } }));
      this.showToast('Stop signal sent — pausing cleanly.');
      await this.refreshOverview();
    } catch (err) {
      this.showToast(err instanceof Error ? err.message : 'Failed to stop run');
    }
  }

  async startGlobalSearch(id: string, selectedKeyword = ''): Promise<void> {
    const path = this.isPersonalUser()
      ? '/api/personal/global-search/start'
      : `/api/institute/students/${encodeURIComponent(id)}/global-search/start`;
    const kw = selectedKeyword.trim();
    await this.api(path, {
      method: 'POST',
      body: JSON.stringify(kw ? { selectedKeyword: kw } : {}),
    });
    this.showToast(kw ? `Global Search started for "${kw}"!` : 'Global AI Search started across live sources!');
    await this.refreshOverview();
  }

  async stopGlobalSearch(id: string): Promise<void> {
    const path = this.isPersonalUser()
      ? '/api/personal/global-search/stop'
      : `/api/institute/students/${encodeURIComponent(id)}/global-search/stop`;
    await this.api(path, { method: 'POST' });
    this.showToast('Global Search stopped.');
    await this.refreshOverview();
  }

  async getGlobalMatches(id: string): Promise<{ matches: GlobalMatch[] }> {
    const path = this.isPersonalUser()
      ? '/api/personal/global-matches'
      : `/api/institute/students/${encodeURIComponent(id)}/global-matches`;
    return this.api<{ matches: GlobalMatch[] }>(path);
  }

  async markGlobalApplied(
    id: string,
    jobId: string
  ): Promise<{ ok: boolean; updated: boolean; emailSent?: boolean; emailError?: string | null }> {
    const path = this.isPersonalUser()
      ? `/api/personal/global-matches/${encodeURIComponent(jobId)}/mark-applied`
      : `/api/institute/students/${encodeURIComponent(id)}/global-matches/${encodeURIComponent(jobId)}/mark-applied`;
    const resp = await this.api<{ ok: boolean; updated: boolean; emailSent?: boolean; emailError?: string | null }>(
      path,
      { method: 'POST' }
    );
    if (resp.emailSent) {
      this.showToast('Marked Applied & emailed JD + Tailored CV to candidate!');
    } else if (resp.emailError) {
      this.showToast(`Marked Applied (email skipped: ${resp.emailError})`);
    } else {
      this.showToast('Marked Applied & logged.');
    }
    await this.refreshOverview();
    return resp;
  }

  /** Phase 1: Resumes a paused portal session after native verification. */
  async resumePortalSession(portal: 'naukri' | 'linkedin' | 'global', candidateId: string): Promise<void> {
    await this.api(`/api/portal/sessions/${encodeURIComponent(portal)}/${encodeURIComponent(candidateId)}/resume`, {
      method: 'POST',
    });
    this.showToast(`${portal.toUpperCase()} session resumed cleanly!`);
    await this.refreshOverview();
  }

  /** Phase 1 Co-Pilot: loads PENDING_REVIEW jobs awaiting manual candidate submission. */
  async refreshCopilotPending(): Promise<void> {
    try {
      const res = await this.api<{ items: CopilotPendingItem[] }>('/api/copilot/pending');
      this.copilotPending.set(res.items || []);
    } catch {
      // ignore if migration 006 not applied yet
    }
  }

  /** Phase 1 Co-Pilot: marks a PENDING_REVIEW job as submitted. */
  async markCopilotSubmitted(id: string): Promise<void> {
    await this.api(`/api/copilot/${encodeURIComponent(id)}/mark-submitted`, { method: 'POST' });
    this.showToast('Co-Pilot application marked as submitted!');
    await Promise.all([this.refreshCopilotPending(), this.refreshOverview()]);
  }
}

/**
 * Typed HTTP client wrapper for Direct Career Boards, lazy JD detail hydration,
 * cross-track dedupe guard, application tracking, and Candidate Default Answers Vault.
 */

import { Injectable, inject } from '@angular/core';
import { InstituteStore } from '@mfe/shared-api';
import {
  AtsBoardItem,
  AtsJobItem,
  CandidateApplyDefaults,
  CandidateScanResult,
  DedupeCheckResult,
  EnrichmentStatus,
  EnterpriseSyncStatusInfo,
  JobSpySyncStatusInfo,
  SyncStatusInfo,
  TailorDiffResult,
} from '../models/ats.models';

@Injectable({ providedIn: 'root' })
export class AtsApiService {
  private readonly store = inject(InstituteStore);

  getJobs(
    hideStale = false,
    filters?: {
      country?: string;
      city?: string;
      industry?: string;
      department?: string;
      q?: string;
    }
  ): Promise<{
    ok: boolean;
    jobs: AtsJobItem[];
    boards: AtsBoardItem[];
    staleCount?: number;
    syncStatus?: SyncStatusInfo;
    jobspySyncStatus?: JobSpySyncStatusInfo;
    enterpriseSyncStatus?: EnterpriseSyncStatusInfo;
    enrichmentStatus?: EnrichmentStatus;
    enrichmentKey?: string | null;
  }> {
    const params = new URLSearchParams();
    params.set('hideStale', hideStale ? 'true' : 'false');
    if (filters?.country) params.set('country', filters.country);
    if (filters?.city) params.set('city', filters.city);
    if (filters?.industry) params.set('industry', filters.industry);
    if (filters?.department) params.set('department', filters.department);
    if (filters?.q) params.set('q', filters.q);
    return this.store.api(`/api/extension/ats/jobs?${params.toString()}`);
  }

  getEnrichmentStatus(key: string): Promise<{ ok: boolean; status: EnrichmentStatus }> {
    return this.store.api(`/api/extension/ats/enrichment-status?key=${encodeURIComponent(key)}`);
  }

  syncNow(): Promise<{
    ok: boolean;
    summary: { totalActiveIndiaJobs: number; boardsSucceeded: number; boardsPolled: number };
    jobs: AtsJobItem[];
    boards: AtsBoardItem[];
    syncStatus?: SyncStatusInfo;
  }> {
    return this.store.api('/api/extension/ats/poll', { method: 'POST' });
  }

  getJobDetail(job: AtsJobItem): Promise<{
    ok: boolean;
    hydrated: boolean;
    warning?: string | null;
    job: AtsJobItem | null;
  }> {
    const id = encodeURIComponent(job.id || `${job.source}:${job.externalId}`);
    const qs = new URLSearchParams({
      source: job.source,
      boardSlug: job.boardSlug,
      externalId: job.externalId,
    });
    return this.store.api(`/api/ats/jobs/${id}/detail?${qs.toString()}`);
  }

  checkDedupe(job: AtsJobItem, candidateId: string): Promise<DedupeCheckResult> {
    const id = encodeURIComponent(job.id || `${job.source}:${job.externalId}`);
    const qs = new URLSearchParams({ candidateId });
    return this.store.api(`/api/ats/jobs/${id}/dedupe-check?${qs.toString()}`);
  }

  scanCandidateCv(candidateId: string, job: AtsJobItem): Promise<CandidateScanResult> {
    return this.store.api('/api/extension/ats/scan-cv', {
      method: 'POST',
      body: JSON.stringify({ candidateId, job }),
    });
  }

  tailorCandidateCv(candidateId: string, job: AtsJobItem): Promise<TailorDiffResult> {
    return this.store.api('/api/extension/ats/tailor-cv', {
      method: 'POST',
      body: JSON.stringify({ candidateId, job }),
    });
  }

  getApplyDefaults(candidateId: string): Promise<{ ok: boolean; defaults: CandidateApplyDefaults }> {
    return this.store.api(`/api/candidates/${encodeURIComponent(candidateId)}/apply-defaults`);
  }

  saveApplyDefaults(
    candidateId: string,
    defaults: CandidateApplyDefaults
  ): Promise<{ ok: boolean; defaults: CandidateApplyDefaults }> {
    return this.store.api(`/api/candidates/${encodeURIComponent(candidateId)}/apply-defaults`, {
      method: 'PUT',
      body: JSON.stringify(defaults),
    });
  }

  markJobApplied(
    job: AtsJobItem,
    payload: {
      candidateId: string;
      cvVersionUsed: 'existing' | 'tailored';
      tailoredKeywords: string[];
      coverNote: string;
      overrideDuplicate: boolean;
    }
  ): Promise<{ ok: boolean }> {
    const id = encodeURIComponent(job.id || `${job.source}:${job.externalId}`);
    return this.store.api(`/api/ats/jobs/${id}/apply`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }
}

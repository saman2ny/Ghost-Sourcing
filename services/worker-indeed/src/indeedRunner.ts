import { BrowserContext } from 'playwright';
import { SupabaseClient } from '@supabase/supabase-js';
import { CandidateRow, sanitizeApprovedKeywords } from '@autoshortlist/shared-core';

type RunProgressJob = {
  id?: string | number;
  updateProgress: (data: any) => Promise<any>;
};

export async function runIndeedCandidateLane(
  supabase: SupabaseClient,
  context: BrowserContext,
  candidate: CandidateRow,
  runJob?: RunProgressJob
) {
  const page = await context.newPage();
  const maxJds = Math.min(25, candidate.daily_apply_cap || 25);
  const runRef = runJob?.id != null ? String(runJob.id) : null;
  const recentJobs: Array<Record<string, unknown>> = [];
  let processed = 0;
  let total = 0;

  const emitProgress = async (currentStep: string, lastJob?: Record<string, unknown>) => {
    if (lastJob) {
      recentJobs.unshift({ ...lastJob, at: new Date().toISOString() });
      if (recentJobs.length > 8) recentJobs.length = 8;
    }
    try {
      await runJob?.updateProgress({
        runRef,
        candidateId: candidate.id,
        module: 'indeed',
        status: 'RUNNING',
        processed,
        total,
        currentStep,
        recentJobs: recentJobs.slice(0, 5),
      });
    } catch { /* best effort */ }
  };

  try {
    await emitProgress('Scouting Indeed jobs');
    const { data: existingRows } = await supabase
      .from('applied_jobs')
      .select('external_job_id')
      .eq('candidate_id', candidate.id)
      .eq('module', 'indeed');

    const seen = new Set((existingRows || []).map((r: { external_job_id: string }) => r.external_job_id));
    const roleQuery = encodeURIComponent((candidate.target_roles[0] || candidate.approved_keywords[0] || 'software developer'));
    const locQuery = encodeURIComponent(candidate.current_location || 'India');

    await page.goto(`https://in.indeed.com/jobs?q=${roleQuery}&l=${locQuery}`, {
      waitUntil: 'domcontentloaded',
      timeout: 60000,
    });
    await page.waitForTimeout(2500);

    const cards = await page.evaluate(() =>
      Array.from(document.querySelectorAll('a[data-jk]')).map((el) => ({
        id: el.getAttribute('data-jk') || '',
        title: el.textContent?.trim() || 'Role',
        url: el.getAttribute('href') || '',
      }))
    );

    total = Math.min(cards.length, maxJds);
    await emitProgress(total ? `Found ${total} Indeed jobs. Recording...` : 'No new Indeed jobs found.');

    let recorded = 0;
    for (const card of cards) {
      if (recorded >= maxJds) break;
      if (!card.id || seen.has(card.id)) continue;
      seen.add(card.id);

      const fullUrl = card.url.startsWith('http') ? card.url : `https://in.indeed.com${card.url}`;
      sanitizeApprovedKeywords(candidate.approved_keywords, candidate.approved_keywords);

      const row: Record<string, unknown> = {
        candidate_id: candidate.id,
        module: 'indeed',
        external_job_id: card.id,
        title: card.title,
        company: 'Indeed Listing',
        url: fullUrl,
        status: 'EXTERNAL_REDIRECT',
        fit_score: 75,
        run_ref: runRef,
        location: candidate.current_location || null,
      };
      const { data, error } = await supabase.from('applied_jobs').insert(row).select('id, title, company, status, applied_at, location, url').single();
      if (error) {
        const fallback = { ...row } as Record<string, unknown>;
        delete fallback.run_ref;
        delete fallback.location;
        await supabase.from('applied_jobs').insert(fallback);
      }

      await supabase.rpc('append_candidate_application', {
        p_candidate_id: candidate.id,
        p_entry: { module: 'indeed', externalJobId: card.id, title: card.title, status: 'EXTERNAL_REDIRECT', appliedAt: new Date().toISOString(), runRef },
      });
      recorded += 1;
      processed += 1;
      await emitProgress(`Recorded ${card.title}`, {
        ...((data as Record<string, unknown>) || {}),
        title: card.title,
        company: 'Indeed Listing',
        status: 'EXTERNAL_REDIRECT',
        location: candidate.current_location || '',
        url: fullUrl,
      });
    }

    await emitProgress(`Completed. Recorded ${recorded} Indeed jobs.`);
    return { scouted: cards.length, recorded, processed, total, runRef };
  } finally {
    await context.close().catch(() => {});
  }
}

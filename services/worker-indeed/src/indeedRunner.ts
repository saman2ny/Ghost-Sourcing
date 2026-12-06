import { BrowserContext } from 'playwright';
import { SupabaseClient } from '@supabase/supabase-js';
import { CandidateRow, sanitizeApprovedKeywords } from '@autoshortlist/shared-core';

export async function runIndeedCandidateLane(
  supabase: SupabaseClient,
  context: BrowserContext,
  candidate: CandidateRow
) {
  const page = await context.newPage();
  const maxJds = Math.min(25, candidate.daily_apply_cap || 25);

  try {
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

    let recorded = 0;
    for (const card of cards) {
      if (recorded >= maxJds) break;
      if (!card.id || seen.has(card.id)) continue;
      seen.add(card.id);

      const fullUrl = card.url.startsWith('http') ? card.url : `https://in.indeed.com${card.url}`;
      sanitizeApprovedKeywords(candidate.approved_keywords, candidate.approved_keywords);

      await supabase.from('applied_jobs').insert({
        candidate_id: candidate.id,
        module: 'indeed',
        external_job_id: card.id,
        title: card.title,
        company: 'Indeed Listing',
        url: fullUrl,
        status: 'EXTERNAL_REDIRECT',
        fit_score: 75,
      });

      await supabase.rpc('append_candidate_application', {
        p_candidate_id: candidate.id,
        p_entry: { module: 'indeed', externalJobId: card.id, title: card.title, status: 'EXTERNAL_REDIRECT', appliedAt: new Date().toISOString() },
      });
      recorded += 1;
    }

    return { scouted: cards.length, recorded };
  } finally {
    await context.close().catch(() => {});
  }
}

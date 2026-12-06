"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.runGlobalCandidateLane = runGlobalCandidateLane;
async function runGlobalCandidateLane(supabase, context, candidate) {
    const page = await context.newPage();
    const maxJds = Math.min(25, candidate.daily_apply_cap || 25);
    const regions = candidate.target_regions.length ? candidate.target_regions : ['Remote'];
    const role = encodeURIComponent(candidate.target_roles[0] || candidate.approved_keywords[0] || 'software engineer');
    try {
        const { data: existingRows } = await supabase
            .from('applied_jobs')
            .select('external_job_id')
            .eq('candidate_id', candidate.id)
            .eq('module', 'global');
        const seen = new Set((existingRows || []).map((r) => r.external_job_id));
        let recorded = 0;
        for (const region of regions) {
            if (recorded >= maxJds)
                break;
            const regParam = encodeURIComponent(region);
            await page.goto(`https://www.indeed.com/jobs?q=${role}&l=${regParam}`, {
                waitUntil: 'domcontentloaded',
                timeout: 60000,
            });
            await page.waitForTimeout(2000);
            const cards = await page.evaluate(() => Array.from(document.querySelectorAll('a[data-jk]')).map((el) => ({
                id: el.getAttribute('data-jk') || '',
                title: el.textContent?.trim() || 'Global Role',
                url: el.getAttribute('href') || '',
            })));
            for (const card of cards) {
                if (recorded >= maxJds)
                    break;
                if (!card.id || seen.has(card.id))
                    continue;
                seen.add(card.id);
                const fullUrl = card.url.startsWith('http') ? card.url : `https://www.indeed.com${card.url}`;
                await supabase.from('applied_jobs').insert({
                    candidate_id: candidate.id,
                    module: 'global',
                    external_job_id: card.id,
                    title: `${card.title} (${region})`,
                    company: 'Global Listing',
                    url: fullUrl,
                    status: 'EXTERNAL_REDIRECT',
                    fit_score: 75,
                });
                await supabase.rpc('append_candidate_application', {
                    p_candidate_id: candidate.id,
                    p_entry: { module: 'global', region, externalJobId: card.id, title: card.title, status: 'EXTERNAL_REDIRECT', appliedAt: new Date().toISOString() },
                });
                recorded += 1;
            }
        }
        return { regions, recorded };
    }
    finally {
        await context.close().catch(() => { });
    }
}
//# sourceMappingURL=globalRunner.js.map
"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.getIstDateString = getIstDateString;
exports.runPermissionGatedDispatch = runPermissionGatedDispatch;
function getIstDateString(date = new Date()) {
    return new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Kolkata',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
    }).format(date);
}
/**
 * Intersects candidate.granted_modules with institute.granted_modules (for INSTITUTE tenants)
 * and enqueues deterministic daily jobs: <candidateId>_<module>_YYYY-MM-DD.
 */
async function runPermissionGatedDispatch(supabase, queues) {
    const istDate = getIstDateString();
    const [instRes, candRes] = await Promise.all([
        supabase.from('institutes').select('*').eq('status', 'ACTIVE'),
        supabase
            .from('candidates')
            .select('*')
            .eq('auto_apply_paused', false)
            .eq('name_mismatch_flag', false),
    ]);
    if (instRes.error)
        throw new Error(instRes.error.message);
    if (candRes.error)
        throw new Error(candRes.error.message);
    const activeInstitutes = new Map();
    for (const inst of (instRes.data || [])) {
        activeInstitutes.set(inst.id, inst);
    }
    let enqueued = 0;
    for (const cand of (candRes.data || [])) {
        let effectiveModules = cand.granted_modules || [];
        let instituteName = null;
        if (cand.tenant_type === 'INSTITUTE') {
            const inst = cand.institute_id ? activeInstitutes.get(cand.institute_id) : undefined;
            if (!inst)
                continue;
            if (Number(inst.tokens_used) >= Number(inst.token_limit))
                continue;
            instituteName = inst.name;
            const instSet = new Set(inst.granted_modules || []);
            effectiveModules = effectiveModules.filter((m) => instSet.has(m));
        }
        for (const mod of effectiveModules) {
            const modStatus = mod === 'naukri' ? cand.naukri_status : mod === 'indeed' ? cand.indeed_status : cand.global_status;
            if (modStatus !== 'ACTIVE')
                continue;
            const targetQueue = queues[mod];
            if (!targetQueue)
                continue;
            await targetQueue.add('apply-run', {
                candidateId: cand.id,
                candidateName: cand.locked_full_name,
                tenantType: cand.tenant_type,
                instituteId: cand.institute_id,
                instituteName,
                module: mod,
            }, {
                jobId: `${cand.id}_${mod}_${istDate}`,
                removeOnComplete: { count: 200 },
                removeOnFail: { count: 200 },
            });
            enqueued += 1;
        }
    }
    console.log(`[dispatch-scheduler] Enqueued ${enqueued} module jobs for ${istDate}`);
    return { istDate, enqueued };
}
//# sourceMappingURL=dispatcher.js.map
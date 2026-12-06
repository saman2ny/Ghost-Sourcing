import { SupabaseClient } from '@supabase/supabase-js';
import { Queue } from 'bullmq';
import { ModuleName } from '@autoshortlist/shared-core';
export declare function getIstDateString(date?: Date): string;
/**
 * Intersects candidate.granted_modules with institute.granted_modules (for INSTITUTE tenants)
 * and enqueues deterministic daily jobs: <candidateId>_<module>_YYYY-MM-DD.
 */
export declare function runPermissionGatedDispatch(supabase: SupabaseClient, queues: Record<ModuleName, Queue>): Promise<{
    istDate: string;
    enqueued: number;
}>;

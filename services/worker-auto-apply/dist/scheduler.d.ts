import { Queue } from 'bullmq';
export declare const NAUKRI_QUEUE_NAME = "worker-naukri";
export type NaukriSchedulerQueues = {
    naukri: Queue;
};
/**
 * Registers idempotent BullMQ job schedulers for Naukri pacing/profile freshness.
 * Uses upsertJobScheduler so restarts are safe (no duplicates).
 */
export declare function registerNaukriSchedulers(queues: NaukriSchedulerQueues): Promise<void>;
export declare function jitterDelayMs(maxMs?: number): number;

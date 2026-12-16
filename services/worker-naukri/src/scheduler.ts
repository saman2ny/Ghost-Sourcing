import { Queue } from 'bullmq';

export const NAUKRI_QUEUE_NAME = 'worker-naukri';

export type NaukriSchedulerQueues = {
  naukri: Queue;
};

/**
 * Registers idempotent BullMQ job schedulers for Naukri pacing/profile freshness.
 * Uses upsertJobScheduler so restarts are safe (no duplicates).
 */
export async function registerNaukriSchedulers(queues: NaukriSchedulerQueues): Promise<void> {
  const { naukri } = queues;
  const tz = 'Asia/Kolkata';

  // a) Profile freshness boost: 9:00 AM IST Mon-Sat
  await naukri.upsertJobScheduler(
    'naukri-profile-boost',
    { pattern: '0 0 9 * * 1-6', tz },
    {
      name: 'naukri-profile-boost',
      data: { source: 'scheduler' },
      opts: {
        removeOnComplete: { count: 50 },
        removeOnFail: { count: 100 },
      },
    }
  );

  // b) Paced apply windows: 10:30 AM IST and 4:00 PM IST Mon-Sat
  await naukri.upsertJobScheduler(
    'naukri-apply-window-1',
    { pattern: '0 30 10 * * 1-6', tz },
    {
      name: 'naukri-apply-window',
      data: { source: 'scheduler', window: 'window-1', windowQuota: 15 },
      opts: {
        removeOnComplete: { count: 50 },
        removeOnFail: { count: 100 },
      },
    }
  );

  await naukri.upsertJobScheduler(
    'naukri-apply-window-2',
    { pattern: '0 0 16 * * 1-6', tz },
    {
      name: 'naukri-apply-window',
      data: { source: 'scheduler', window: 'window-2', windowQuota: 15 },
      opts: {
        removeOnComplete: { count: 50 },
        removeOnFail: { count: 100 },
      },
    }
  );
}

export function jitterDelayMs(maxMs = 90_000): number {
  return Math.floor(Math.random() * Math.max(0, maxMs));
}

'use strict';

/**
 * AutoShortlist (NaukriGhost) entrypoint.
 * Boots the BullMQ 4-lane worker, daily 9:00 AM IST scheduler, and Glassmorphism web console.
 */

const { CONFIG, redisConnection } = require('./src/config');
const { ghostQueue, createWorker, registerDailyScheduler, closeBrowser } = require('./src/worker');
const { createApp } = require('./src/server');

async function start() {
  const worker = createWorker();
  await registerDailyScheduler();

  const app = createApp();
  const server = app.listen(CONFIG.port, () => {
    console.log(`[Bootstrap] AutoShortlist Glass Console: http://localhost:${CONFIG.port}`);
    console.log(`[Bootstrap] Bull Board UI: http://localhost:${CONFIG.port}/admin/queues`);
  });

  const shutdown = async (signal) => {
    console.log(`[Shutdown] Received ${signal}, closing gracefully...`);
    server.close();
    await worker.close();
    await ghostQueue.close();
    await closeBrowser();
    await redisConnection.quit();
    process.exit(0);
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

start().catch((err) => {
  console.error('[FATAL] Failed to start NaukriGhost:', err);
  process.exit(1);
});

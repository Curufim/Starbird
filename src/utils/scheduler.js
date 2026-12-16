// src/utils/scheduler.js
const { createLogger } = require('./logger');
const logger = createLogger('SCHEDULER');

/**
 * Schedule a daily task at a fixed UTC time.
 * @param {number} hour - UTC hour (0-23)
 * @param {number} minute - UTC minute (0-59)
 * @param {Function} task - async function to execute
 */
function scheduleDaily(hour, minute, task) {
  // Calculate the next occurrence
  const now = new Date();
  let next = new Date(Date.UTC(
    now.getUTCFullYear(),
    now.getUTCMonth(),
    now.getUTCDate(),
    hour,
    minute,
    0,
    0
  ));

  // If that time has already passed today, schedule for tomorrow
  if (next <= now) {
    next.setUTCDate(next.getUTCDate() + 1);
  }

  const delay = next.getTime() - now.getTime();
  logger.info(`Scheduling daily task at ${hour}:${String(minute).padStart(2, '0')} UTC. First run in ${(delay / 1000 / 60).toFixed(1)} minutes.`);

  const runAndReschedule = async () => {
    try {
      await task();
    } catch (error) {
      logger.error('Scheduled task error:', error);
    }

    // Schedule the next run for the following day
    const tomorrow = new Date(Date.UTC(
      new Date().getUTCFullYear(),
      new Date().getUTCMonth(),
      new Date().getUTCDate() + 1,
      hour,
      minute,
      0,
      0
    ));
    const nextDelay = tomorrow.getTime() - Date.now();
    setTimeout(runAndReschedule, nextDelay);
    logger.info(`Next daily task scheduled for ${tomorrow.toISOString()}`);
  };

  // Use setTimeout for the first call
  setTimeout(runAndReschedule, delay);
}

module.exports = { scheduleDaily };
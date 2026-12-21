import { releaseDuePoints } from './points';
import { completeExpired, lapseUnpaid, sendPaymentReminders } from './promotions';

let running = false;

/**
 * Housekeeping that has to happen without anyone asking: release points whose hold ended, finish promotions whose time is up, lapse unpaid approvals and send payment reminders.
 * Every step is a conditional update, so running on two server instances at once is harmless.
 */
export async function runRewardJobs(): Promise<void> {
  if (running) return;
  running = true;
  try {
    for (const [name, fn] of [
      ['points release', () => releaseDuePoints()],
      ['promotion completion', () => completeExpired()],
      ['unpaid lapse', () => lapseUnpaid()],
      ['pay-by reminders', () => sendPaymentReminders()],
    ] as const) {
      try {
        await fn();
      } catch (err) {
        console.error(`reward job "${name}" failed`, err);
      }
    }
  } finally {
    running = false;
  }
}

export function startRewardJobs(everyMs = Number(process.env.REWARD_JOBS_INTERVAL_MS) || 20_000): NodeJS.Timeout {
  const t = setInterval(() => void runRewardJobs(), everyMs);
  t.unref();
  return t;
}

/**
 * n8n's cron timers stand still while the computer sleeps and fire late by the
 * time slept. A container that has run through a sleep needs a restart.
 */
export function needsRestart(containerStartedAt, lastSleepAt) {
  return !!lastSleepAt && Date.parse(lastSleepAt) > Date.parse(containerStartedAt);
}

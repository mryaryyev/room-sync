import { PlannedEvent } from './simulation.types';

/*
 * Two clocks: the scenario runs on simulated time (`at`), compressed by `speed`;
 * delays between a sale and its notification are real milliseconds and are NOT compressed.
 * Compressing them too would turn a 5 s mode B notice into 0.7 ms at speed 7200
 * and hide the very race that causes overbooking.
 */

/** Wall-clock ms from the start of the run when the channel creates (sells) the message. */
export function creationTime(p: PlannedEvent, speed: number): number {
  return p.at / speed;
}

/** Wall-clock ms from the start of the run when the message reaches us. */
export function arrivalTime(p: PlannedEvent, speed: number): number {
  return creationTime(p, speed) + p.delayMs;
}

/**
 * Wall-clock ms since the run's first day began (00:00 UTC of `startDate`), 0 before it.
 * A run that resumes uses this as its position in the plan: the plan is anchored to that
 * moment instead of to the process start, so a restart continues the same day.
 */
export function elapsedSinceStart(startDate: string, now: number): number {
  return Math.max(0, now - Date.parse(`${startDate}T00:00:00Z`));
}

/**
 * The messages a resumed run sends: those the channels have not created yet, up to `horizonMs`
 * ahead. Every message waits on its own timer, so a whole year at once would not fit in memory;
 * a run that stops at the horizon is restarted and resumes from there.
 */
export function remainingPlan(
  plan: PlannedEvent[],
  speed: number,
  elapsedMs: number,
  horizonMs = Infinity,
): PlannedEvent[] {
  return plan.filter((p) => {
    const created = creationTime(p, speed);
    return created >= elapsedMs && created < elapsedMs + horizonMs;
  });
}

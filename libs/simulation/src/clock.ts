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

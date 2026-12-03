export type DependencyState = 'up' | 'down';

export interface HealthReport {
  ok: boolean;
  db: DependencyState;
  redis: DependencyState;
}

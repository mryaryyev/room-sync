/** Validated settings every app reads. Field names match the environment variables. */
export interface AppConfig {
  NODE_ENV: string;
  PORT: number;
  DATABASE_URL: string;
  REDIS_URL: string;
  /** Base URL of the channels' inventory endpoints, used by the demo seed. */
  CHANNEL_PUSH_BASE_URL: string;
  /** How many room types up a mode B booking may move when its type is full (0 = none). */
  UPGRADE_STEPS: number;
}

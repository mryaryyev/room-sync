/** One entry of ACCESS_TOKENS: only the SHA-256 of the token is configured, never the token. */
export interface AccessTokenEntry {
  name: string;
  scope: 'read' | 'write';
  sha256: string;
}

/** Validated settings every app reads. Field names match the environment variables. */
export interface AppConfig {
  NODE_ENV: string;
  PORT: number;
  DATABASE_URL: string;
  REDIS_URL: string;
  /** Base URL of the channels' inventory and booking-list endpoints, used by the demo seed. */
  CHANNEL_PUSH_BASE_URL: string;
  /** How many room types up a mode B booking may move when its type is full (0 = none). */
  UPGRADE_STEPS: number;
  /** A channel is never called silent before this many minutes without an event. */
  HEALTH_MIN_SILENCE_MINUTES: number;
  /** Silent = no event for longer than this × the channel's usual gap at that hour. */
  HEALTH_SILENCE_FACTOR: number;
  /** This many failed inventory updates in a row (all attempts used) raise an alert. */
  HEALTH_PUSH_FAILURES: number;
  /** How often the worker probes each channel (asks for its recent bookings). */
  HEALTH_PROBE_EVERY_SECONDS: number;
  /** This many failed probes in a row raise an UNREACHABLE alert. */
  HEALTH_PROBE_FAILURES: number;
  /** A listed booking that has not reached us this many minutes after its sale raises an alert. */
  HEALTH_MISSED_GRACE_MINUTES: number;
  /** Tokens for writes (GraphQL mutations, MCP write tools). Empty: nobody may write. */
  ACCESS_TOKENS: AccessTokenEntry[];
}

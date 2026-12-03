/** Validated settings every app reads. Field names match the environment variables. */
export interface AppConfig {
  NODE_ENV: string;
  PORT: number;
  DATABASE_URL: string;
  REDIS_URL: string;
}

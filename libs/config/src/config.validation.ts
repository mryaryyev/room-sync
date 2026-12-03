import { ConfigValidationError } from './config.errors';
import { AccessTokenEntry, AppConfig } from './config.types';

const DEFAULT_PORT = 3000;
/** The channel simulator listens here by default (SIM_PUSH_PORT). */
const DEFAULT_CHANNEL_PUSH_BASE_URL = 'http://localhost:4100';
/** One type up at the same price (step 01 decision). */
const DEFAULT_UPGRADE_STEPS = 1;
const DEFAULT_HEALTH = {
  minSilenceMinutes: 30,
  silenceFactor: 3,
  pushFailures: 3,
  probeEverySeconds: 300,
  probeFailures: 3,
  missedGraceMinutes: 10,
};

/**
 * Turns raw environment values into a typed AppConfig.
 * Collects every problem first, so one failed start shows all missing values.
 */
export function validateConfig(raw: Record<string, unknown>): AppConfig {
  const problems: string[] = [];

  const required = (name: string): string => {
    const value = raw[name];
    if (typeof value !== 'string' || value.trim() === '') {
      problems.push(`${name} is required`);
      return '';
    }
    return value;
  };

  const urlWithScheme = (name: string, schemes: string[]): string => {
    const value = required(name);
    if (value && !schemes.some((scheme) => value.startsWith(`${scheme}://`))) {
      problems.push(`${name} must start with ${schemes.map((s) => `${s}://`).join(' or ')}`);
    }
    return value;
  };

  const port = (name: string): number => {
    const value = raw[name];
    if (value === undefined || value === '') {
      return DEFAULT_PORT;
    }
    const parsed = Number(value);
    if (!Number.isInteger(parsed) || parsed < 1 || parsed > 65535) {
      problems.push(`${name} must be an integer between 1 and 65535`);
    }
    return parsed;
  };

  const optionalHttpUrl = (name: string, fallback: string): string => {
    const value = raw[name];
    if (value === undefined || value === '') {
      return fallback;
    }
    const text = String(value);
    if (!/^https?:\/\//.test(text)) {
      problems.push(`${name} must start with http:// or https://`);
    }
    return text.replace(/\/+$/, '');
  };

  const nonNegativeInt = (name: string, fallback: number): number => {
    const value = raw[name];
    if (value === undefined || value === '') {
      return fallback;
    }
    const parsed = Number(value);
    if (!Number.isInteger(parsed) || parsed < 0) {
      problems.push(`${name} must be a non-negative integer`);
    }
    return parsed;
  };

  const positiveInt = (name: string, fallback: number): number => {
    const value = raw[name];
    if (value === undefined || value === '') {
      return fallback;
    }
    const parsed = Number(value);
    if (!Number.isInteger(parsed) || parsed < 1) {
      problems.push(`${name} must be a positive integer`);
    }
    return parsed;
  };

  /** 'name:scope:sha256,…' — scope read or write, sha256 of the token in hex. */
  const accessTokens = (name: string): AccessTokenEntry[] => {
    const value = raw[name];
    if (value === undefined || String(value).trim() === '') {
      return [];
    }
    const entries: AccessTokenEntry[] = [];
    for (const item of String(value).split(',')) {
      const m = /^([a-z0-9][a-z0-9_-]{0,39}):(read|write):([0-9a-f]{64})$/.exec(item.trim());
      if (!m) {
        problems.push(`${name} entries must look like name:read|write:<sha256 hex>`);
        return [];
      }
      if (entries.some((e) => e.name === m[1])) {
        problems.push(`${name} has the name ${m[1]} twice`);
      }
      entries.push({ name: m[1], scope: m[2] as 'read' | 'write', sha256: m[3] });
    }
    return entries;
  };

  const config: AppConfig = {
    NODE_ENV: typeof raw.NODE_ENV === 'string' && raw.NODE_ENV ? raw.NODE_ENV : 'development',
    PORT: port('PORT'),
    DATABASE_URL: urlWithScheme('DATABASE_URL', ['postgres', 'postgresql']),
    REDIS_URL: urlWithScheme('REDIS_URL', ['redis', 'rediss']),
    CHANNEL_PUSH_BASE_URL: optionalHttpUrl('CHANNEL_PUSH_BASE_URL', DEFAULT_CHANNEL_PUSH_BASE_URL),
    UPGRADE_STEPS: nonNegativeInt('UPGRADE_STEPS', DEFAULT_UPGRADE_STEPS),
    HEALTH_MIN_SILENCE_MINUTES: positiveInt(
      'HEALTH_MIN_SILENCE_MINUTES',
      DEFAULT_HEALTH.minSilenceMinutes,
    ),
    HEALTH_SILENCE_FACTOR: positiveInt('HEALTH_SILENCE_FACTOR', DEFAULT_HEALTH.silenceFactor),
    HEALTH_PUSH_FAILURES: positiveInt('HEALTH_PUSH_FAILURES', DEFAULT_HEALTH.pushFailures),
    HEALTH_PROBE_EVERY_SECONDS: positiveInt(
      'HEALTH_PROBE_EVERY_SECONDS',
      DEFAULT_HEALTH.probeEverySeconds,
    ),
    HEALTH_PROBE_FAILURES: positiveInt('HEALTH_PROBE_FAILURES', DEFAULT_HEALTH.probeFailures),
    HEALTH_MISSED_GRACE_MINUTES: positiveInt(
      'HEALTH_MISSED_GRACE_MINUTES',
      DEFAULT_HEALTH.missedGraceMinutes,
    ),
    ACCESS_TOKENS: accessTokens('ACCESS_TOKENS'),
  };

  if (problems.length > 0) {
    throw new ConfigValidationError(problems);
  }
  return config;
}

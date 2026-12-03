import { ConfigValidationError } from './config.errors';
import { AppConfig } from './config.types';

const DEFAULT_PORT = 3000;
/** The channel simulator listens here by default (SIM_PUSH_PORT). */
const DEFAULT_CHANNEL_PUSH_BASE_URL = 'http://localhost:4100';
/** One type up at the same price (step 01 decision). */
const DEFAULT_UPGRADE_STEPS = 1;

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

  const config: AppConfig = {
    NODE_ENV: typeof raw.NODE_ENV === 'string' && raw.NODE_ENV ? raw.NODE_ENV : 'development',
    PORT: port('PORT'),
    DATABASE_URL: urlWithScheme('DATABASE_URL', ['postgres', 'postgresql']),
    REDIS_URL: urlWithScheme('REDIS_URL', ['redis', 'rediss']),
    CHANNEL_PUSH_BASE_URL: optionalHttpUrl('CHANNEL_PUSH_BASE_URL', DEFAULT_CHANNEL_PUSH_BASE_URL),
    UPGRADE_STEPS: nonNegativeInt('UPGRADE_STEPS', DEFAULT_UPGRADE_STEPS),
  };

  if (problems.length > 0) {
    throw new ConfigValidationError(problems);
  }
  return config;
}

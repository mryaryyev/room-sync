import { ConfigValidationError } from './config.errors';
import { AppConfig } from './config.types';

const DEFAULT_PORT = 3000;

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

  const config: AppConfig = {
    NODE_ENV: typeof raw.NODE_ENV === 'string' && raw.NODE_ENV ? raw.NODE_ENV : 'development',
    PORT: port('PORT'),
    DATABASE_URL: urlWithScheme('DATABASE_URL', ['postgres', 'postgresql']),
    REDIS_URL: urlWithScheme('REDIS_URL', ['redis', 'rediss']),
  };

  if (problems.length > 0) {
    throw new ConfigValidationError(problems);
  }
  return config;
}

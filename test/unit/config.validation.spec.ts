import { ConfigValidationError, validateConfig } from '@app/config';

const valid = {
  DATABASE_URL: 'postgres://u:p@localhost:5432/db',
  REDIS_URL: 'redis://localhost:6379',
};

describe('validateConfig', () => {
  it('accepts a complete environment and fills defaults', () => {
    expect(validateConfig(valid)).toEqual({
      NODE_ENV: 'development',
      PORT: 3000,
      DATABASE_URL: valid.DATABASE_URL,
      REDIS_URL: valid.REDIS_URL,
      CHANNEL_PUSH_BASE_URL: 'http://localhost:4100',
      UPGRADE_STEPS: 1,
      HEALTH_MIN_SILENCE_MINUTES: 30,
      HEALTH_SILENCE_FACTOR: 3,
      HEALTH_PUSH_FAILURES: 3,
      HEALTH_PROBE_EVERY_SECONDS: 300,
      HEALTH_PROBE_FAILURES: 3,
      HEALTH_MISSED_GRACE_MINUTES: 10,
      ACCESS_TOKENS: [],
    });
  });

  it('access tokens: name, scope and the SHA-256 of the token, never the token', () => {
    const hash = 'a'.repeat(64);
    expect(
      validateConfig({ ...valid, ACCESS_TOKENS: `owner:write:${hash}, demo:read:${hash}` })
        .ACCESS_TOKENS,
    ).toEqual([
      { name: 'owner', scope: 'write', sha256: hash },
      { name: 'demo', scope: 'read', sha256: hash },
    ]);
    expect(() => validateConfig({ ...valid, ACCESS_TOKENS: 'owner:write:secret' })).toThrow(
      'ACCESS_TOKENS entries must look like name:read|write:<sha256 hex>',
    );
    expect(() => validateConfig({ ...valid, ACCESS_TOKENS: `owner:admin:${hash}` })).toThrow(
      'ACCESS_TOKENS entries must look like',
    );
    expect(() =>
      validateConfig({ ...valid, ACCESS_TOKENS: `owner:read:${hash},owner:write:${hash}` }),
    ).toThrow('ACCESS_TOKENS has the name owner twice');
  });

  it('health thresholds are positive integers', () => {
    expect(
      validateConfig({ ...valid, HEALTH_MIN_SILENCE_MINUTES: '5' }).HEALTH_MIN_SILENCE_MINUTES,
    ).toBe(5);
    expect(() => validateConfig({ ...valid, HEALTH_PUSH_FAILURES: '0' })).toThrow(
      'HEALTH_PUSH_FAILURES must be a positive integer',
    );
    expect(() => validateConfig({ ...valid, HEALTH_PROBE_FAILURES: '0' })).toThrow(
      'HEALTH_PROBE_FAILURES must be a positive integer',
    );
    expect(() => validateConfig({ ...valid, HEALTH_SILENCE_FACTOR: '1.5' })).toThrow(
      'HEALTH_SILENCE_FACTOR must be a positive integer',
    );
  });

  it('takes UPGRADE_STEPS 0 or more and rejects anything else', () => {
    expect(validateConfig({ ...valid, UPGRADE_STEPS: '0' }).UPGRADE_STEPS).toBe(0);
    expect(validateConfig({ ...valid, UPGRADE_STEPS: '2' }).UPGRADE_STEPS).toBe(2);
    for (const bad of ['-1', '1.5', 'one']) {
      expect(() => validateConfig({ ...valid, UPGRADE_STEPS: bad })).toThrow(
        'UPGRADE_STEPS must be a non-negative integer',
      );
    }
  });

  it('takes an optional channel push base URL and rejects one without http(s)', () => {
    expect(
      validateConfig({ ...valid, CHANNEL_PUSH_BASE_URL: 'http://sim:4100/' }).CHANNEL_PUSH_BASE_URL,
    ).toBe('http://sim:4100');
    expect(() => validateConfig({ ...valid, CHANNEL_PUSH_BASE_URL: 'sim:4100' })).toThrow(
      ConfigValidationError,
    );
  });

  it('parses PORT as a number', () => {
    expect(validateConfig({ ...valid, PORT: '8080' }).PORT).toBe(8080);
  });

  it('lists every missing value in one error', () => {
    const error = (() => {
      try {
        validateConfig({});
      } catch (e) {
        return e;
      }
    })();
    expect(error).toBeInstanceOf(ConfigValidationError);
    expect((error as ConfigValidationError).problems).toEqual([
      'DATABASE_URL is required',
      'REDIS_URL is required',
    ]);
  });

  it('rejects a URL with the wrong scheme', () => {
    expect(() => validateConfig({ ...valid, DATABASE_URL: 'mysql://x' })).toThrow(
      'DATABASE_URL must start with postgres:// or postgresql://',
    );
  });

  it('rejects an invalid PORT', () => {
    expect(() => validateConfig({ ...valid, PORT: 'abc' })).toThrow('PORT must be an integer');
    expect(() => validateConfig({ ...valid, PORT: '70000' })).toThrow('PORT must be an integer');
  });
});

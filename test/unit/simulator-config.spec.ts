import { ConfigValidationError, validateSimulatorConfig } from '@app/config';

describe('validateSimulatorConfig', () => {
  it('needs nothing: every value has a default, no database settings', () => {
    expect(validateSimulatorConfig({})).toEqual({
      SIM_TARGET_URL: 'http://localhost:3000',
      SIM_SEED: 42,
      SIM_START_DATE: '2026-12-07',
      SIM_DAYS: 14,
      SIM_BOOKINGS_PER_DAY: 40,
      SIM_SPEED: 7200,
      SIM_SYNC: 'on',
      SIM_RESUME: 'off',
      SIM_PUSH_PORT: 4100,
      SIM_MODE_B_KEEP_FREE: 0,
      SIM_PUSH_FAIL_CHANNEL: '',
      SIM_PROBE_FAIL_CHANNEL: '',
      SIM_DROP_EVENTS_CHANNEL: '',
    });
  });

  it('SIM_START_DATE is a real calendar date', () => {
    expect(validateSimulatorConfig({ SIM_START_DATE: '2026-12-03' }).SIM_START_DATE).toBe(
      '2026-12-03',
    );
    for (const bad of ['2026-02-30', '2026-12-3', 'yesterday']) {
      expect(() => validateSimulatorConfig({ SIM_START_DATE: bad })).toThrow(
        'SIM_START_DATE must be a date (YYYY-MM-DD)',
      );
    }
  });

  it('SIM_MODE_B_KEEP_FREE is 0 or more', () => {
    expect(validateSimulatorConfig({ SIM_MODE_B_KEEP_FREE: '1' }).SIM_MODE_B_KEEP_FREE).toBe(1);
    expect(() => validateSimulatorConfig({ SIM_MODE_B_KEEP_FREE: '-1' })).toThrow(
      'SIM_MODE_B_KEEP_FREE must be a non-negative integer',
    );
  });

  it('SIM_SYNC and SIM_RESUME are on or off; SIM_PUSH_PORT is a port', () => {
    expect(validateSimulatorConfig({ SIM_SYNC: 'off' }).SIM_SYNC).toBe('off');
    expect(() => validateSimulatorConfig({ SIM_SYNC: 'yes' })).toThrow(ConfigValidationError);
    expect(validateSimulatorConfig({ SIM_RESUME: 'on' }).SIM_RESUME).toBe('on');
    expect(() => validateSimulatorConfig({ SIM_RESUME: 'yes' })).toThrow(ConfigValidationError);
    expect(() => validateSimulatorConfig({ SIM_PUSH_PORT: '70000' })).toThrow(
      ConfigValidationError,
    );
  });

  it('parses given values and trims a trailing slash from the URL', () => {
    const cfg = validateSimulatorConfig({
      SIM_TARGET_URL: 'http://api:3000/',
      SIM_SEED: '7',
      SIM_SPEED: '600',
    });
    expect(cfg).toMatchObject({ SIM_TARGET_URL: 'http://api:3000', SIM_SEED: 7, SIM_SPEED: 600 });
  });

  it('lists every invalid value in one error', () => {
    let error: unknown;
    try {
      validateSimulatorConfig({ SIM_TARGET_URL: 'api:3000', SIM_DAYS: '0', SIM_SPEED: '1.5' });
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(ConfigValidationError);
    expect((error as ConfigValidationError).problems).toEqual([
      'SIM_TARGET_URL must start with http:// or https://',
      'SIM_DAYS must be a positive integer',
      'SIM_SPEED must be a positive integer',
    ]);
  });
});

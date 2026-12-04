import { DynamicModule, Injectable, Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { ConfigValidationError } from './config.errors';
import { envFilePaths } from './env-files';

/** Settings of the OTA simulator. It talks to the API over HTTP and needs no database. */
export interface SimulatorConfig {
  SIM_TARGET_URL: string;
  SIM_SEED: number;
  /** First day of sales, YYYY-MM-DD in the property's zone. */
  SIM_START_DATE: string;
  SIM_DAYS: number;
  SIM_BOOKINGS_PER_DAY: number;
  SIM_SPEED: number;
  /** on: channels receive inventory updates and stop selling closed types. off: no sync. */
  SIM_SYNC: 'on' | 'off';
  /**
   * on: the plan is anchored to SIM_START_DATE and a restart continues from now, skipping what
   * was already sent (a long-running demo). off: every run starts the plan from its beginning.
   */
  SIM_RESUME: 'on' | 'off';
  /** Port where the simulated channels receive inventory updates. */
  SIM_PUSH_PORT: number;
  /** Last room protection: mode B channels stop selling a type at this many free rooms (0 = off). */
  SIM_MODE_B_KEEP_FREE: number;
  /** A channel code whose inventory endpoint answers 500 (a broken connection); empty = none. */
  SIM_PUSH_FAIL_CHANNEL: string;
  /** A channel code whose booking list (the health probe) answers 500; empty = none. */
  SIM_PROBE_FAIL_CHANNEL: string;
  /** A channel code whose events never reach the API (it still sells and lists them); empty = none. */
  SIM_DROP_EVENTS_CHANNEL: string;
}

const DEFAULTS: SimulatorConfig = {
  SIM_TARGET_URL: 'http://localhost:3000',
  SIM_SEED: 42,
  // Fixed so a run with the same seed sends the same messages (measurements, tests).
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
};

/** Every value is optional; a given value must be valid. All problems are listed at once. */
export function validateSimulatorConfig(raw: Record<string, unknown>): SimulatorConfig {
  const problems: string[] = [];
  const given = (name: keyof SimulatorConfig) => raw[name] !== undefined && raw[name] !== '';

  const positiveInt = (
    name: Exclude<
      keyof SimulatorConfig,
      | 'SIM_TARGET_URL'
      | 'SIM_START_DATE'
      | 'SIM_SYNC'
      | 'SIM_RESUME'
      | 'SIM_MODE_B_KEEP_FREE'
      | 'SIM_PUSH_FAIL_CHANNEL'
      | 'SIM_PROBE_FAIL_CHANNEL'
      | 'SIM_DROP_EVENTS_CHANNEL'
    >,
  ): number => {
    if (!given(name)) {
      return DEFAULTS[name];
    }
    const value = Number(raw[name]);
    if (!Number.isInteger(value) || value < 1) {
      problems.push(`${name} must be a positive integer`);
    }
    return value;
  };

  const nonNegativeInt = (name: 'SIM_MODE_B_KEEP_FREE'): number => {
    if (!given(name)) {
      return DEFAULTS[name];
    }
    const value = Number(raw[name]);
    if (!Number.isInteger(value) || value < 0) {
      problems.push(`${name} must be a non-negative integer`);
    }
    return value;
  };

  let url = DEFAULTS.SIM_TARGET_URL;
  if (given('SIM_TARGET_URL')) {
    url = String(raw.SIM_TARGET_URL);
    if (!/^https?:\/\//.test(url)) {
      problems.push('SIM_TARGET_URL must start with http:// or https://');
    }
  }

  let startDate = DEFAULTS.SIM_START_DATE;
  if (given('SIM_START_DATE')) {
    startDate = String(raw.SIM_START_DATE);
    const parsed = new Date(`${startDate}T00:00:00Z`);
    // The round trip rejects dates that do not exist, such as 2026-02-30.
    if (
      !/^\d{4}-\d{2}-\d{2}$/.test(startDate) ||
      Number.isNaN(parsed.getTime()) ||
      parsed.toISOString().slice(0, 10) !== startDate
    ) {
      problems.push('SIM_START_DATE must be a date (YYYY-MM-DD)');
    }
  }

  let sync = DEFAULTS.SIM_SYNC;
  if (given('SIM_SYNC')) {
    const value = String(raw.SIM_SYNC);
    if (value === 'on' || value === 'off') {
      sync = value;
    } else {
      problems.push('SIM_SYNC must be on or off');
    }
  }

  let resume = DEFAULTS.SIM_RESUME;
  if (given('SIM_RESUME')) {
    const value = String(raw.SIM_RESUME);
    if (value === 'on' || value === 'off') {
      resume = value;
    } else {
      problems.push('SIM_RESUME must be on or off');
    }
  }

  const config: SimulatorConfig = {
    SIM_TARGET_URL: url.replace(/\/+$/, ''),
    SIM_SEED: positiveInt('SIM_SEED'),
    SIM_START_DATE: startDate,
    SIM_DAYS: positiveInt('SIM_DAYS'),
    SIM_BOOKINGS_PER_DAY: positiveInt('SIM_BOOKINGS_PER_DAY'),
    SIM_SPEED: positiveInt('SIM_SPEED'),
    SIM_SYNC: sync,
    SIM_RESUME: resume,
    SIM_PUSH_PORT: positiveInt('SIM_PUSH_PORT'),
    SIM_MODE_B_KEEP_FREE: nonNegativeInt('SIM_MODE_B_KEEP_FREE'),
    SIM_PUSH_FAIL_CHANNEL: given('SIM_PUSH_FAIL_CHANNEL') ? String(raw.SIM_PUSH_FAIL_CHANNEL) : '',
    SIM_PROBE_FAIL_CHANNEL: given('SIM_PROBE_FAIL_CHANNEL')
      ? String(raw.SIM_PROBE_FAIL_CHANNEL)
      : '',
    SIM_DROP_EVENTS_CHANNEL: given('SIM_DROP_EVENTS_CHANNEL')
      ? String(raw.SIM_DROP_EVENTS_CHANNEL)
      : '',
  };
  if (config.SIM_PUSH_PORT > 65535) {
    problems.push('SIM_PUSH_PORT must be at most 65535');
  }
  if (problems.length > 0) {
    throw new ConfigValidationError(problems);
  }
  return config;
}

@Injectable()
export class SimulatorConfigService {
  constructor(private readonly config: ConfigService<SimulatorConfig, true>) {}

  get targetUrl(): string {
    return this.config.get('SIM_TARGET_URL', { infer: true });
  }

  get seed(): number {
    return this.config.get('SIM_SEED', { infer: true });
  }

  get startDate(): string {
    return this.config.get('SIM_START_DATE', { infer: true });
  }

  get days(): number {
    return this.config.get('SIM_DAYS', { infer: true });
  }

  get bookingsPerDay(): number {
    return this.config.get('SIM_BOOKINGS_PER_DAY', { infer: true });
  }

  get speed(): number {
    return this.config.get('SIM_SPEED', { infer: true });
  }

  get sync(): boolean {
    return this.config.get('SIM_SYNC', { infer: true }) === 'on';
  }

  get resume(): boolean {
    return this.config.get('SIM_RESUME', { infer: true }) === 'on';
  }

  get pushPort(): number {
    return this.config.get('SIM_PUSH_PORT', { infer: true });
  }

  get modeBKeepFree(): number {
    return this.config.get('SIM_MODE_B_KEEP_FREE', { infer: true });
  }

  get pushFailChannel(): string | null {
    return this.config.get('SIM_PUSH_FAIL_CHANNEL', { infer: true }) || null;
  }

  get probeFailChannel(): string | null {
    return this.config.get('SIM_PROBE_FAIL_CHANNEL', { infer: true }) || null;
  }

  get dropEventsChannel(): string | null {
    return this.config.get('SIM_DROP_EVENTS_CHANNEL', { infer: true }) || null;
  }
}

/** Same env files as the other apps, but only the simulator's settings are validated. */
@Module({})
export class SimulatorConfigModule {
  static forRoot(): DynamicModule {
    return {
      module: SimulatorConfigModule,
      global: true,
      imports: [
        ConfigModule.forRoot({ envFilePath: envFilePaths(), validate: validateSimulatorConfig }),
      ],
      providers: [SimulatorConfigService],
      exports: [SimulatorConfigService],
    };
  }
}

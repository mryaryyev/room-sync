import { DynamicModule, Injectable, Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { ConfigValidationError } from './config.errors';
import { envFilePaths } from './env-files';

/** Settings of the OTA simulator. It talks to the API over HTTP and needs no database. */
export interface SimulatorConfig {
  SIM_TARGET_URL: string;
  SIM_SEED: number;
  SIM_DAYS: number;
  SIM_BOOKINGS_PER_DAY: number;
  SIM_SPEED: number;
}

const DEFAULTS: SimulatorConfig = {
  SIM_TARGET_URL: 'http://localhost:3000',
  SIM_SEED: 42,
  SIM_DAYS: 14,
  SIM_BOOKINGS_PER_DAY: 40,
  SIM_SPEED: 7200,
};

/** Every value is optional; a given value must be valid. All problems are listed at once. */
export function validateSimulatorConfig(raw: Record<string, unknown>): SimulatorConfig {
  const problems: string[] = [];
  const given = (name: keyof SimulatorConfig) => raw[name] !== undefined && raw[name] !== '';

  const positiveInt = (name: Exclude<keyof SimulatorConfig, 'SIM_TARGET_URL'>): number => {
    if (!given(name)) {
      return DEFAULTS[name];
    }
    const value = Number(raw[name]);
    if (!Number.isInteger(value) || value < 1) {
      problems.push(`${name} must be a positive integer`);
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

  const config: SimulatorConfig = {
    SIM_TARGET_URL: url.replace(/\/+$/, ''),
    SIM_SEED: positiveInt('SIM_SEED'),
    SIM_DAYS: positiveInt('SIM_DAYS'),
    SIM_BOOKINGS_PER_DAY: positiveInt('SIM_BOOKINGS_PER_DAY'),
    SIM_SPEED: positiveInt('SIM_SPEED'),
  };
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

  get days(): number {
    return this.config.get('SIM_DAYS', { infer: true });
  }

  get bookingsPerDay(): number {
    return this.config.get('SIM_BOOKINGS_PER_DAY', { infer: true });
  }

  get speed(): number {
    return this.config.get('SIM_SPEED', { infer: true });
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

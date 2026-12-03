import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AccessTokenEntry, AppConfig } from './config.types';

/** Typed access to the validated settings. Values were checked at startup. */
@Injectable()
export class AppConfigService {
  constructor(private readonly config: ConfigService<AppConfig, true>) {}

  get nodeEnv(): string {
    return this.config.get('NODE_ENV', { infer: true });
  }

  get isProduction(): boolean {
    return this.nodeEnv === 'production';
  }

  get port(): number {
    return this.config.get('PORT', { infer: true });
  }

  get databaseUrl(): string {
    return this.config.get('DATABASE_URL', { infer: true });
  }

  get redisUrl(): string {
    return this.config.get('REDIS_URL', { infer: true });
  }

  get channelPushBaseUrl(): string {
    return this.config.get('CHANNEL_PUSH_BASE_URL', { infer: true });
  }

  get upgradeSteps(): number {
    return this.config.get('UPGRADE_STEPS', { infer: true });
  }

  get healthMinSilenceMinutes(): number {
    return this.config.get('HEALTH_MIN_SILENCE_MINUTES', { infer: true });
  }

  get healthSilenceFactor(): number {
    return this.config.get('HEALTH_SILENCE_FACTOR', { infer: true });
  }

  get healthPushFailures(): number {
    return this.config.get('HEALTH_PUSH_FAILURES', { infer: true });
  }

  get healthProbeEverySeconds(): number {
    return this.config.get('HEALTH_PROBE_EVERY_SECONDS', { infer: true });
  }

  get healthProbeFailures(): number {
    return this.config.get('HEALTH_PROBE_FAILURES', { infer: true });
  }

  get healthMissedGraceMinutes(): number {
    return this.config.get('HEALTH_MISSED_GRACE_MINUTES', { infer: true });
  }

  get accessTokens(): AccessTokenEntry[] {
    return this.config.get('ACCESS_TOKENS', { infer: true });
  }
}

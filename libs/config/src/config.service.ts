import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AppConfig } from './config.types';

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
}

import { Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { ChannelHealthService } from '@app/channel-health';
import { AppConfigService } from '@app/config';

/** How often alerts are checked. Alerts are idempotent, so several workers may run it. */
export const HEALTH_CHECK_EVERY_MS = 60_000;

/** Probes the channels (HEALTH_PROBE_EVERY_SECONDS) and checks alerts every minute. */
@Injectable()
export class ChannelHealthChecker implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(ChannelHealthChecker.name);
  private timers: NodeJS.Timeout[] = [];

  constructor(
    private readonly health: ChannelHealthService,
    private readonly config: AppConfigService,
  ) {}

  onApplicationBootstrap(): void {
    const fail = (what: string) => (error: Error) => this.logger.error(`${what}: ${error.message}`);
    this.timers = [
      setInterval(() => {
        this.health.probe().catch(fail('health probe'));
      }, this.config.healthProbeEverySeconds * 1000),
      setInterval(() => {
        this.health.check().catch(fail('health check'));
      }, HEALTH_CHECK_EVERY_MS),
    ];
  }

  onModuleDestroy(): void {
    this.timers.forEach(clearInterval);
  }
}

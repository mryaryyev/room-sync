import { Injectable, Logger } from '@nestjs/common';
import { SimulatorConfigService } from '@app/config';
import {
  ChannelViewsService,
  DEFAULT_SCENARIO,
  SendReport,
  SimulationService,
} from '@app/simulation';

/** Runs the default scenario with the configured seed, size, speed and sync against the API. */
@Injectable()
export class SimulationRunner {
  private readonly logger = new Logger('Simulator');

  constructor(
    private readonly config: SimulatorConfigService,
    private readonly simulation: SimulationService,
    private readonly views: ChannelViewsService,
  ) {}

  async run(): Promise<SendReport> {
    const scenario = {
      ...DEFAULT_SCENARIO,
      seed: this.config.seed,
      startDate: this.config.startDate,
      days: this.config.days,
      bookingsPerDay: this.config.bookingsPerDay,
      speed: this.config.speed,
    };
    const plan = this.simulation.plan(scenario);
    this.logger.log(
      `seed ${scenario.seed}: ${plan.length} messages over ${scenario.days} days from ${scenario.startDate}, ` +
        `about ${this.simulation.durationSeconds(plan, scenario.speed)} s → ${this.config.targetUrl}`,
    );
    this.views.reset(scenario.seed);
    const broken = this.config.pushFailChannel;
    if (broken) {
      this.views.failing.add(broken);
      this.logger.warn(`channel ${broken} rejects inventory updates (simulated broken connection)`);
    }
    const unreachable = this.config.probeFailChannel;
    if (unreachable) {
      this.views.probeFailing.add(unreachable);
      this.logger.warn(`channel ${unreachable} fails health probes (simulated broken connection)`);
    }
    const mute = this.config.dropEventsChannel;
    if (mute) {
      this.logger.warn(`channel ${mute} sells but its events never reach the API`);
    }
    const report = await this.simulation.send(plan, {
      baseUrl: this.config.targetUrl,
      speed: scenario.speed,
      // Sync off: channels never learn about other channels' sales (baseline for measuring).
      views: this.config.sync ? (channel) => this.views.view(channel) : undefined,
      modeBKeepFree: this.config.modeBKeepFree,
      onSold: (channel, externalId) => this.views.recordSale(channel, externalId),
      dropEventsOf: new Set(mute ? [mute] : []),
    });
    this.logger.log(
      `report ${JSON.stringify({ ...report, sync: this.config.sync, modeBKeepFree: this.config.modeBKeepFree, updatesReceived: this.views.received })}`,
    );
    return report;
  }
}

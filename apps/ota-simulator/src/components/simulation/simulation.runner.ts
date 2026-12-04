import { Injectable, Logger } from '@nestjs/common';
import { SimulatorConfigService } from '@app/config';
import {
  ChannelViewsService,
  DEFAULT_SCENARIO,
  SendReport,
  SimulationService,
  dayStartOf,
  elapsedSinceStart,
  remainingPlan,
} from '@app/simulation';

const RESUME_HORIZON_MS = 24 * 60 * 60 * 1000;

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
    const fullPlan = this.simulation.plan(scenario);
    // Resume: continue the same plan from where the clock is now, one day at a time. The run ends
    // after that day and the container restarts it (restart: unless-stopped), so it resumes again.
    const resume = this.config.resume;
    // The day's messages already past are sent at once (the dashboard shows the whole day),
    // then the rest at their own moment, up to 24 h from now.
    const startOffsetMs = resume ? elapsedSinceStart(scenario.startDate, Date.now()) : 0;
    const from = dayStartOf(startOffsetMs, scenario.speed);
    const plan = resume
      ? remainingPlan(fullPlan, scenario.speed, from, startOffsetMs - from + RESUME_HORIZON_MS)
      : fullPlan;
    if (resume) {
      const caughtUp = plan.filter((p) => p.at / scenario.speed < startOffsetMs).length;
      this.logger.log(
        `resuming ${Math.round(startOffsetMs / 1000)} s into the plan: ${caughtUp} messages of today at once, ` +
          `${plan.length - caughtUp} in the next 24 h`,
      );
    }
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
      startOffsetMs,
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

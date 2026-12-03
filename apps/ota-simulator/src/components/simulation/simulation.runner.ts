import { Injectable, Logger } from '@nestjs/common';
import { SimulatorConfigService } from '@app/config';
import { DEFAULT_SCENARIO, SendReport, SimulationService } from '@app/simulation';

/** Runs the default scenario with the configured seed, size and speed against the API. */
@Injectable()
export class SimulationRunner {
  private readonly logger = new Logger('Simulator');

  constructor(
    private readonly config: SimulatorConfigService,
    private readonly simulation: SimulationService,
  ) {}

  async run(): Promise<SendReport> {
    const scenario = {
      ...DEFAULT_SCENARIO,
      seed: this.config.seed,
      days: this.config.days,
      bookingsPerDay: this.config.bookingsPerDay,
      speed: this.config.speed,
    };
    const plan = this.simulation.plan(scenario);
    this.logger.log(
      `seed ${scenario.seed}: ${plan.length} messages over ${scenario.days} days, ` +
        `about ${this.simulation.durationSeconds(plan, scenario.speed)} s → ${this.config.targetUrl}`,
    );
    const report = await this.simulation.send(plan, {
      baseUrl: this.config.targetUrl,
      speed: scenario.speed,
    });
    this.logger.log(`report ${JSON.stringify(report)}`);
    return report;
  }
}

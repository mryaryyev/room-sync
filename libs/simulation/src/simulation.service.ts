import { Injectable } from '@nestjs/common';
import { arrivalTime } from './clock';
import { generateEvents } from './plan-generator';
import { sendAll } from './sender';
import { PlannedEvent, ScenarioConfig, SendOptions, SendReport } from './simulation.types';

/** Builds a scenario's messages and replays them against the intake API. */
@Injectable()
export class SimulationService {
  plan(cfg: ScenarioConfig): PlannedEvent[] {
    return generateEvents(cfg);
  }

  /** Real seconds the replay will take (last arrival). */
  durationSeconds(plan: PlannedEvent[], speed: number): number {
    const last = plan.reduce((max, p) => Math.max(max, arrivalTime(p, speed)), 0);
    return Math.round(last / 1000);
  }

  send(plan: PlannedEvent[], opts: SendOptions): Promise<SendReport> {
    return sendAll(plan, opts);
  }
}

import { ChannelMode } from '@app/contracts';
import { ScenarioConfig } from './simulation.types';

/** Starting values from the data model step. Scenario assumptions, not real traffic. */
export const DEFAULT_SCENARIO: ScenarioConfig = {
  seed: 42,
  startDate: '2026-12-07',
  days: 14,
  bookingsPerDay: 40,
  speed: 7200,
  channels: [
    { code: 'ota-a', mode: ChannelMode.A, weight: 1 },
    { code: 'ota-b1', mode: ChannelMode.B, weight: 1 },
    { code: 'ota-b2', mode: ChannelMode.B, weight: 1 },
  ],
  roomTypes: [
    { name: 'Standard', weight: 15 },
    { name: 'Deluxe', weight: 10 },
    { name: 'Suite', weight: 5 },
  ],
  hourlyShare: 0.4,
  notifyDelayMs: { min: 0, max: 5000 },
  duplicateRate: 0.05,
  reorderRate: 0.02,
  cancelRate: 0.1,
  modifyRate: 0.05,
};

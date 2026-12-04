import { ChannelEvent, ChannelMode, IntakeResult } from '@app/contracts';
import type { ChannelView } from './channel-view';

export interface ChannelConfig {
  code: string;
  mode: ChannelMode;
  /** Share of demand that goes to this channel. */
  weight: number;
}

export interface ScenarioConfig {
  seed: number;
  /** First local date of the simulated period. */
  startDate: string;
  days: number;
  /** Bookings created per simulated day, all channels together. */
  bookingsPerDay: number;
  /**
   * Simulated ms per wall-clock ms. Only sale times are compressed; network and processing
   * delays (notifyDelayMs, retries) stay in real ms. 7200 = one simulated day in 12 s.
   */
  speed: number;
  channels: ChannelConfig[];
  roomTypes: { name: string; weight: number }[];
  hourlyShare: number;
  /** Mode B: delay between the sale and the notification, real ms. */
  notifyDelayMs: { min: number; max: number };
  duplicateRate: number;
  reorderRate: number;
  cancelRate: number;
  modifyRate: number;
}

/** One message a channel will send. */
export interface PlannedEvent {
  channel: string;
  mode: ChannelMode;
  /** Simulated ms from the start when the channel creates (sells) this version. */
  at: number;
  /** Real ms between creating it and it reaching us (mode B notice, retry, reordering). */
  delayMs: number;
  event: ChannelEvent;
  /** True for a retry of an already planned message. */
  duplicate: boolean;
}

export interface SendOptions {
  baseUrl: string;
  /** Must be the speed the plan was generated with (ScenarioConfig.speed). */
  speed: number;
  /** Retries after a network error or 5xx, like a real channel would. */
  maxRetries?: number;
  retryDelayMs?: number;
  /**
   * The channels' own inventory views (channel sync). When given, a mode B channel does not
   * sell a booking its view shows as closed: a lost sale instead of an overbooking.
   */
  views?: (channel: string) => ChannelView;
  /** Called once per booking a channel sold (its own booking list). */
  onSold?: (channel: string, externalId: string) => void;
  /**
   * Channels whose events never reach the API (a broken sending side). Mode B channels still
   * sell and list those bookings; mode A channels cannot sell without an answer.
   */
  dropEventsOf?: Set<string>;
  /**
   * Last room protection, with views: a mode B channel also stops selling a type when its view
   * shows this many rooms or fewer free. Default 0 (stop only when full).
   */
  modeBKeepFree?: number;
  /**
   * Where in the plan the replay starts, in wall-clock ms (a resumed run). Messages are timed
   * as if the run had started this long ago. Default 0.
   */
  startOffsetMs?: number;
}

export type SendOutcome = IntakeResult | 'ERROR' | 'SKIPPED';

export interface SendReport {
  sent: number;
  byResult: Record<SendOutcome, number>;
  /** Bookings the channels consider sold (mode B: all; mode A: only accepted). */
  sold: number;
  /** Mode A bookings refused before the sale. */
  refused: number;
  retries: number;
  /** Mode B bookings not sold because the channel's view showed the type as closed. */
  closedByView: number;
}

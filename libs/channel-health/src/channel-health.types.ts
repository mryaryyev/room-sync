import type { ChannelMode } from '@app/contracts';
import { ChannelAlertKind } from './channel-health.enum';

/** What the silence rule needs about one channel at a given moment. */
export interface SilenceBaseline {
  channelId: string;
  code: string;
  /** True when the channel can be probed; silence then is not judged (an empty list is healthy). */
  probed: boolean;
  /** Latest event received up to the moment; null if the channel never sent one. */
  lastEventAt: Date | null;
  /** Gaps between events in the last 7 days that started in the same local hour as lastEventAt. */
  sameHourGaps: number;
  /** 95th percentile of those gaps, seconds. */
  sameHourP95Seconds: number | null;
  /** Longest gap in the last 7 days, seconds (used when the hour has too little history). */
  maxGapSeconds: number | null;
}

export interface ChannelAlert {
  kind: ChannelAlertKind;
  detail: string;
  openedAt: Date;
}

export interface ChannelHealth {
  code: string;
  mode: ChannelMode;
  ok: boolean;
  lastEventAt: Date | null;
  lastDeliveredAt: Date | null;
  /** Last probe the channel answered; null if it never did or cannot be probed. */
  lastProbeOkAt: Date | null;
  /** Bookings the last successful probe listed that never reached us. */
  missingBookings: string[];
  alerts: ChannelAlert[];
}

/** A channel the worker probes. */
export interface ProbeTarget {
  channelId: string;
  code: string;
  url: string;
}

/** Probe state of one channel, as the alert rule reads it. */
export interface ProbeState {
  channelId: string;
  code: string;
  /** Failed probes in a row; 0 after a successful one. */
  failures: number;
  lastOkAt: Date | null;
  /** Bookings the last successful probe listed that never reached us. */
  missing: string[];
}

/** What one check changed; the worker logs it. */
export interface HealthCheckResult {
  opened: { code: string; kind: ChannelAlertKind; detail: string }[];
  resolved: { code: string; kind: ChannelAlertKind }[];
}

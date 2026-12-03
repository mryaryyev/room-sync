import { Injectable, Logger } from '@nestjs/common';
import { PUSH_MAX_ATTEMPTS } from '@app/booking';
import { AppConfigService } from '@app/config';
import { ChannelBookingEntry, ChannelBookingList } from '@app/contracts';
import { ChannelAlertKind } from './channel-health.enum';
import { ChannelHealthRepository } from './channel-health.repository';
import {
  ChannelHealth,
  HealthCheckResult,
  ProbeTarget,
  SilenceBaseline,
} from './channel-health.types';

/** How long a channel may take to list its bookings. */
export const PROBE_TIMEOUT_MS = 3000;

/** Too few gaps in an hour to call one "usual"; then the longest gap of the week is used. */
export const MIN_SAME_HOUR_GAPS = 3;

const minutes = (seconds: number) => Math.round(seconds / 60);

/** How many missing booking ids an alert names. */
const NAMED_MISSING = 3;

const isEntry = (e: unknown): e is ChannelBookingEntry =>
  typeof (e as ChannelBookingEntry)?.externalId === 'string' &&
  !Number.isNaN(Date.parse((e as ChannelBookingEntry)?.soldAt));

/**
 * Notices broken channel connections: a channel that does not answer probes, one that went quiet
 * for longer than usual (when it cannot be probed), or one that stopped accepting inventory
 * updates. Alerts open and resolve; resolved ones are kept.
 */
@Injectable()
export class ChannelHealthService {
  private readonly logger = new Logger(ChannelHealthService.name);

  constructor(
    private readonly repository: ChannelHealthRepository,
    private readonly config: AppConfigService,
  ) {}

  /**
   * Silence threshold in seconds: the usual gap at that hour × the factor, never below the
   * minimum. A channel with no history at all gets the minimum.
   */
  silenceThresholdSeconds(b: SilenceBaseline): number {
    const usual = b.sameHourGaps >= MIN_SAME_HOUR_GAPS ? b.sameHourP95Seconds : b.maxGapSeconds;
    return Math.max(
      this.config.healthMinSilenceMinutes * 60,
      this.config.healthSilenceFactor * (usual ?? 0),
    );
  }

  /**
   * Asks every probed channel for its recent bookings and stores the result. Healthy = a 2xx
   * answer with a booking list, even an empty one (nothing sold is not a broken connection).
   * Reconciliation: listed bookings sold more than HEALTH_MISSED_GRACE_MINUTES ago whose events
   * never reached us are stored as missing (the channel's sending side is broken).
   */
  async probe(now: Date = new Date()): Promise<{ code: string; ok: boolean; missing: string[] }[]> {
    const targets = await this.repository.probeTargets();
    const graceMs = this.config.healthMissedGraceMinutes * 60_000;
    return Promise.all(
      targets.map(async (t) => {
        const bookings = await this.list(t);
        if (!bookings) {
          await this.repository.recordProbe(t.channelId, { ok: false }, now);
          return { code: t.code, ok: false, missing: [] };
        }
        const due = bookings
          .filter((b) => now.getTime() - Date.parse(b.soldAt) > graceMs)
          .map((b) => b.externalId);
        const missing = due.length ? await this.repository.notReceived(t.channelId, due) : [];
        await this.repository.recordProbe(t.channelId, { ok: true, missing }, now);
        return { code: t.code, ok: true, missing };
      }),
    );
  }

  /** The channel's booking list, or null when it does not give one. */
  private async list(t: ProbeTarget): Promise<ChannelBookingEntry[] | null> {
    try {
      const res = await fetch(t.url, { signal: AbortSignal.timeout(PROBE_TIMEOUT_MS) });
      if (!res.ok) {
        return null;
      }
      const body = (await res.json()) as Partial<ChannelBookingList>;
      return Array.isArray(body.bookings) && body.bookings.every(isEntry) ? body.bookings : null;
    } catch {
      return null; // network error, timeout or a body we cannot read
    }
  }

  /** Opens and resolves alerts as of `now` (a parameter, so tests can move the clock). */
  async check(now: Date = new Date()): Promise<HealthCheckResult> {
    const result: HealthCheckResult = { opened: [], resolved: [] };

    const probeLimit = this.config.healthProbeFailures;
    for (const p of await this.repository.probeStates()) {
      if (p.failures >= probeLimit) {
        const since = p.lastOkAt ? `last answer ${p.lastOkAt.toISOString()}` : 'never answered';
        const detail = `${p.failures} probes in a row failed (${since})`;
        if (
          await this.repository.openAlert(p.channelId, ChannelAlertKind.UNREACHABLE, detail, now)
        ) {
          result.opened.push({ code: p.code, kind: ChannelAlertKind.UNREACHABLE, detail });
        }
      } else if (
        p.failures === 0 &&
        (await this.repository.resolveAlert(p.channelId, ChannelAlertKind.UNREACHABLE, now))
      ) {
        result.resolved.push({ code: p.code, kind: ChannelAlertKind.UNREACHABLE });
      }

      // Reconciliation, judged only on a fresh answer.
      if (p.failures > 0) {
        continue;
      }
      if (p.missing.length > 0) {
        const named = p.missing.slice(0, NAMED_MISSING).join(', ');
        const more = p.missing.length > NAMED_MISSING ? ', …' : '';
        const detail = `${p.missing.length} listed bookings sold over ${this.config.healthMissedGraceMinutes} min ago never reached us (${named}${more})`;
        if (
          await this.repository.openAlert(
            p.channelId,
            ChannelAlertKind.MISSED_BOOKINGS,
            detail,
            now,
          )
        ) {
          result.opened.push({ code: p.code, kind: ChannelAlertKind.MISSED_BOOKINGS, detail });
        }
      } else if (
        await this.repository.resolveAlert(p.channelId, ChannelAlertKind.MISSED_BOOKINGS, now)
      ) {
        result.resolved.push({ code: p.code, kind: ChannelAlertKind.MISSED_BOOKINGS });
      }
    }

    for (const b of await this.repository.silenceBaselines(now)) {
      if (b.probed) {
        // The probe tells a quiet channel from a broken one; silence alone is not an alert.
        if (await this.repository.resolveAlert(b.channelId, ChannelAlertKind.SILENT, now)) {
          result.resolved.push({ code: b.code, kind: ChannelAlertKind.SILENT });
        }
        continue;
      }
      if (!b.lastEventAt) {
        continue; // never sent anything: nothing to compare with
      }
      const silentFor = (now.getTime() - b.lastEventAt.getTime()) / 1000;
      const threshold = this.silenceThresholdSeconds(b);
      if (silentFor > threshold) {
        const detail = `no event for ${minutes(silentFor)} min (usual at this hour: up to ${minutes(threshold)} min)`;
        if (await this.repository.openAlert(b.channelId, ChannelAlertKind.SILENT, detail, now)) {
          result.opened.push({ code: b.code, kind: ChannelAlertKind.SILENT, detail });
        }
      } else if (await this.repository.resolveAlert(b.channelId, ChannelAlertKind.SILENT, now)) {
        result.resolved.push({ code: b.code, kind: ChannelAlertKind.SILENT });
      }
    }

    const n = this.config.healthPushFailures;
    for (const p of await this.repository.recentPushOutcomes(n, PUSH_MAX_ATTEMPTS)) {
      if (p.finished === n && p.failed === n) {
        const detail = `last ${n} inventory updates failed after ${PUSH_MAX_ATTEMPTS} attempts each`;
        if (
          await this.repository.openAlert(p.channelId, ChannelAlertKind.PUSH_FAILING, detail, now)
        ) {
          result.opened.push({ code: p.code, kind: ChannelAlertKind.PUSH_FAILING, detail });
        }
      } else if (
        p.newestOk === true &&
        (await this.repository.resolveAlert(p.channelId, ChannelAlertKind.PUSH_FAILING, now))
      ) {
        result.resolved.push({ code: p.code, kind: ChannelAlertKind.PUSH_FAILING });
      }
    }

    for (const o of result.opened) {
      this.logger.warn(`channel ${o.code}: ${o.kind} (${o.detail})`);
    }
    for (const r of result.resolved) {
      this.logger.log(`channel ${r.code}: ${r.kind} resolved`);
    }
    return result;
  }

  /** Every channel with its open alerts (for the dashboard). */
  async overview(): Promise<ChannelHealth[]> {
    const rows = await this.repository.overview();
    return rows.map((r) => ({ ...r, ok: r.alerts.length === 0 }));
  }
}

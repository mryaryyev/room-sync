import { Inject, Injectable } from '@nestjs/common';
import type { Pool } from 'pg';
import type { ChannelMode } from '@app/contracts';
import { PG_POOL } from '@app/database';
import { ChannelAlertKind } from './channel-health.enum';
import { ChannelAlert, ProbeState, ProbeTarget, SilenceBaseline } from './channel-health.types';

/** SQL of channel health: probes, arrivals, failed inventory updates and alerts. */
@Injectable()
export class ChannelHealthRepository {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  /** Channels that list their recent bookings (the probe). */
  async probeTargets(): Promise<ProbeTarget[]> {
    const { rows } = await this.pool.query<{ id: string; code: string; probe_url: string }>(
      'SELECT id, code, probe_url FROM channel WHERE probe_url IS NOT NULL ORDER BY id',
    );
    return rows.map((r) => ({ channelId: r.id, code: r.code, url: r.probe_url }));
  }

  /** Of the given external ids, those of which no event from the channel ever reached us. */
  async notReceived(channelId: string, externalIds: string[]): Promise<string[]> {
    const { rows } = await this.pool.query<{ id: string }>(
      `SELECT id FROM unnest($2::text[]) WITH ORDINALITY AS l (id, n)
        WHERE NOT EXISTS (SELECT 1 FROM channel_event e
                           WHERE e.channel_id = $1 AND e.external_id = l.id)
        ORDER BY n`,
      [channelId, externalIds],
    );
    return rows.map((r) => r.id);
  }

  /**
   * Stores one probe result: a success resets the count of failures in a row and replaces the
   * missing bookings; a failure keeps the last known missing bookings.
   */
  async recordProbe(
    channelId: string,
    result: { ok: true; missing: string[] } | { ok: false },
    now: Date,
  ): Promise<void> {
    await this.pool.query(
      `UPDATE channel
          SET probe_failures = CASE WHEN $2 THEN 0 ELSE probe_failures + 1 END,
              last_probe_at = $3,
              last_probe_ok_at = CASE WHEN $2 THEN $3 ELSE last_probe_ok_at END,
              probe_missing = CASE WHEN $2 THEN $4::text[] ELSE probe_missing END
        WHERE id = $1`,
      [channelId, result.ok, now, result.ok ? result.missing : []],
    );
  }

  /** Probe state of every channel that can be probed and was probed at least once. */
  async probeStates(): Promise<ProbeState[]> {
    const { rows } = await this.pool.query<{
      id: string;
      code: string;
      probe_failures: number;
      last_probe_ok_at: Date | null;
      probe_missing: string[];
    }>(
      `SELECT id, code, probe_failures, last_probe_ok_at, probe_missing FROM channel
        WHERE probe_url IS NOT NULL AND last_probe_at IS NOT NULL ORDER BY id`,
    );
    return rows.map((r) => ({
      channelId: r.id,
      code: r.code,
      failures: r.probe_failures,
      lastOkAt: r.last_probe_ok_at,
      missing: r.probe_missing,
    }));
  }

  /**
   * Per channel, as of `now`: the last event and the usual gap between events in the local hour
   * the silence started (the property's time zone). Night gaps are long, so a quiet night is
   * compared with other nights, not with a busy afternoon.
   */
  async silenceBaselines(now: Date): Promise<SilenceBaseline[]> {
    const { rows } = await this.pool.query<{
      channel_id: string;
      code: string;
      probed: boolean;
      last_event_at: Date | null;
      same_hour_gaps: number;
      same_hour_p95: number | null;
      max_gap: number | null;
    }>(
      `WITH last AS (
         SELECT c.id AS channel_id, c.code, c.probe_url IS NOT NULL AS probed, p.timezone,
                (SELECT max(e.received_at) FROM channel_event e
                  WHERE e.channel_id = c.id AND e.received_at <= $1) AS last_event_at
           FROM channel c JOIN property p ON p.id = c.property_id
       ),
       arrivals AS (
         SELECT e.channel_id, e.received_at,
                lag(e.received_at) OVER (PARTITION BY e.channel_id ORDER BY e.received_at) AS prev
           FROM channel_event e
          WHERE e.received_at <= $1 AND e.received_at > $1::timestamptz - interval '7 days'
       ),
       gaps AS (
         SELECT a.channel_id, extract(epoch FROM a.received_at - a.prev) AS seconds,
                extract(hour FROM a.prev AT TIME ZONE l.timezone)
                  = extract(hour FROM l.last_event_at AT TIME ZONE l.timezone) AS same_hour
           FROM arrivals a JOIN last l ON l.channel_id = a.channel_id
          WHERE a.prev IS NOT NULL
       )
       SELECT l.channel_id, l.code, l.probed, l.last_event_at,
              count(g.seconds) FILTER (WHERE g.same_hour)::int AS same_hour_gaps,
              percentile_cont(0.95) WITHIN GROUP (ORDER BY g.seconds)
                FILTER (WHERE g.same_hour) AS same_hour_p95,
              max(g.seconds) AS max_gap
         FROM last l LEFT JOIN gaps g ON g.channel_id = l.channel_id
        GROUP BY l.channel_id, l.code, l.probed, l.last_event_at
        ORDER BY l.channel_id`,
      [now],
    );
    return rows.map((r) => ({
      channelId: r.channel_id,
      code: r.code,
      probed: r.probed,
      lastEventAt: r.last_event_at,
      sameHourGaps: r.same_hour_gaps,
      sameHourP95Seconds: r.same_hour_p95 === null ? null : Number(r.same_hour_p95),
      maxGapSeconds: r.max_gap === null ? null : Number(r.max_gap),
    }));
  }

  /**
   * Per channel: how many of its latest `n` finished inventory updates failed, and whether the
   * newest finished one was delivered. Finished = delivered, or every attempt used.
   */
  async recentPushOutcomes(
    n: number,
    maxAttempts: number,
  ): Promise<
    {
      channelId: string;
      code: string;
      failed: number;
      finished: number;
      newestOk: boolean | null;
    }[]
  > {
    const { rows } = await this.pool.query<{
      channel_id: string;
      code: string;
      failed: number;
      finished: number;
      newest_ok: boolean | null;
    }>(
      `SELECT c.id AS channel_id, c.code,
              count(f.id) FILTER (WHERE NOT f.ok)::int AS failed,
              count(f.id)::int AS finished,
              (array_agg(f.ok ORDER BY f.id DESC))[1] AS newest_ok
         FROM channel c
         LEFT JOIN LATERAL (
           SELECT p.id, p.delivered_at IS NOT NULL AS ok
             FROM inventory_push p
            WHERE p.channel_id = c.id AND (p.delivered_at IS NOT NULL OR p.attempts >= $2)
            ORDER BY p.id DESC
            LIMIT $1
         ) f ON true
        GROUP BY c.id, c.code
        ORDER BY c.id`,
      [n, maxAttempts],
    );
    return rows.map((r) => ({
      channelId: r.channel_id,
      code: r.code,
      failed: r.failed,
      finished: r.finished,
      newestOk: r.newest_ok,
    }));
  }

  /** Opens an alert unless one of the kind is already open. True if a new one was opened. */
  async openAlert(
    channelId: string,
    kind: ChannelAlertKind,
    detail: string,
    now: Date,
  ): Promise<boolean> {
    const { rowCount } = await this.pool.query(
      `INSERT INTO channel_alert (channel_id, kind, detail, opened_at) VALUES ($1, $2, $3, $4)
       ON CONFLICT (channel_id, kind) WHERE resolved_at IS NULL DO NOTHING`,
      [channelId, kind, detail, now],
    );
    return rowCount === 1;
  }

  /** Resolves the open alert of the kind, if any. True if one was resolved. */
  async resolveAlert(channelId: string, kind: ChannelAlertKind, now: Date): Promise<boolean> {
    const { rowCount } = await this.pool.query(
      `UPDATE channel_alert SET resolved_at = $3
        WHERE channel_id = $1 AND kind = $2 AND resolved_at IS NULL`,
      [channelId, kind, now],
    );
    return rowCount === 1;
  }

  /** Every channel with its last event, last delivered update and open alerts. */
  async overview(): Promise<
    {
      code: string;
      mode: ChannelMode;
      lastEventAt: Date | null;
      lastDeliveredAt: Date | null;
      lastProbeOkAt: Date | null;
      missingBookings: string[];
      alerts: ChannelAlert[];
    }[]
  > {
    const { rows } = await this.pool.query<{
      code: string;
      mode: ChannelMode;
      last_event_at: Date | null;
      last_delivered_at: Date | null;
      last_probe_ok_at: Date | null;
      probe_missing: string[];
      alerts: { kind: ChannelAlertKind; detail: string; opened_at: string }[];
    }>(
      `SELECT c.code, c.mode, c.last_probe_ok_at, c.probe_missing,
              (SELECT max(received_at) FROM channel_event WHERE channel_id = c.id) AS last_event_at,
              (SELECT max(delivered_at) FROM inventory_push WHERE channel_id = c.id) AS last_delivered_at,
              COALESCE((SELECT json_agg(json_build_object('kind', a.kind, 'detail', a.detail,
                                                          'opened_at', a.opened_at) ORDER BY a.id)
                          FROM channel_alert a
                         WHERE a.channel_id = c.id AND a.resolved_at IS NULL), '[]') AS alerts
         FROM channel c
        ORDER BY c.id`,
    );
    return rows.map((r) => ({
      code: r.code,
      mode: r.mode,
      lastEventAt: r.last_event_at,
      lastDeliveredAt: r.last_delivered_at,
      lastProbeOkAt: r.last_probe_ok_at,
      missingBookings: r.probe_missing,
      alerts: r.alerts.map((a) => ({
        kind: a.kind,
        detail: a.detail,
        openedAt: new Date(a.opened_at),
      })),
    }));
  }
}

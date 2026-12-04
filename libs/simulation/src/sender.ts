import {
  ChannelEventType,
  ChannelMode,
  IntakeResponse,
  IntakeResult,
  channelEventPath,
} from '@app/contracts';
import { arrivalTime, creationTime } from './clock';
import { PlannedEvent, SendOptions, SendReport } from './simulation.types';

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Replays a plan against the intake API in wall-clock time.
 * Each message waits for its own moment and does not wait for earlier answers,
 * so slow answers do not delay later messages (channels are independent).
 */
export async function sendAll(plan: PlannedEvent[], opts: SendOptions): Promise<SendReport> {
  const report: SendReport = {
    sent: 0,
    byResult: {
      [IntakeResult.ACCEPTED]: 0,
      [IntakeResult.DUPLICATE]: 0,
      [IntakeResult.REJECTED]: 0,
      ERROR: 0,
      SKIPPED: 0,
    },
    sold: 0,
    refused: 0,
    retries: 0,
    closedByView: 0,
  };
  // Mode A bookings that were refused: the channel never sold them, so it sends nothing more.
  const refused = new Set<string>();
  const maxRetries = opts.maxRetries ?? 3;
  const retryDelayMs = opts.retryDelayMs ?? 500;
  const started = Date.now() - (opts.startOffsetMs ?? 0);
  const until = (wallMs: number) => sleep(Math.max(0, wallMs - (Date.now() - started)));

  const deliver = async (p: PlannedEvent): Promise<void> => {
    const key = `${p.channel}/${p.event.externalId}`;
    const isNewBook = p.event.type === ChannelEventType.BOOK && !p.duplicate;

    // First the moment of the sale (compressed), then the notification delay (real ms).
    await until(creationTime(p, opts.speed));
    if (refused.has(key)) {
      report.byResult.SKIPPED += 1;
      return;
    }
    // A mode B channel checks its own view at the moment of the sale.
    if (
      opts.views &&
      p.mode === ChannelMode.B &&
      isNewBook &&
      p.event.booking &&
      opts.views(p.channel).isClosed(p.event.booking, opts.modeBKeepFree ?? 0)
    ) {
      refused.add(key); // never sold: nothing more is sent for this booking
      report.closedByView += 1;
      report.byResult.SKIPPED += 1;
      return;
    }
    if (p.mode === ChannelMode.B && isNewBook) {
      report.sold += 1; // Mode B: the guest already has a confirmation.
      opts.onSold?.(p.channel, p.event.externalId);
    }
    if (opts.dropEventsOf?.has(p.channel)) {
      report.byResult.SKIPPED += 1; // the channel's sending is broken: nothing reaches the API
      return;
    }
    await until(arrivalTime(p, opts.speed));
    if (refused.has(key)) {
      report.byResult.SKIPPED += 1; // refused while this message was on its way
      return;
    }

    for (let attempt = 0; ; attempt++) {
      try {
        const res = await fetch(opts.baseUrl + channelEventPath(p.channel), {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(p.event),
        });
        if (res.status >= 500) {
          throw new Error(`HTTP ${res.status}`);
        }
        const body = (await res.json()) as IntakeResponse;
        report.sent += 1;
        report.byResult[body.result] = (report.byResult[body.result] ?? 0) + 1;
        if (p.mode === ChannelMode.A && isNewBook) {
          if (body.result === IntakeResult.REJECTED) {
            refused.add(key);
            report.refused += 1;
          } else {
            report.sold += 1;
            opts.onSold?.(p.channel, p.event.externalId);
          }
        }
        return;
      } catch {
        if (attempt >= maxRetries) {
          report.byResult.ERROR += 1;
          return;
        }
        report.retries += 1;
        await sleep(retryDelayMs * 2 ** attempt);
      }
    }
  };

  await Promise.all(plan.map(deliver));
  return report;
}

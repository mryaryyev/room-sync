import { Injectable } from '@nestjs/common';
import { ChannelBookingEntry, InventoryUpdate } from '@app/contracts';
import { ChannelView } from './channel-view';
import { Rng } from './rng';

/** A channel's own processing lag before a received update shows (01: 0–3 s, real ms). */
export const VIEW_APPLY_DELAY_MS = { min: 0, max: 3000 };

/** The simulated channels' views. Updates arrive over HTTP and show after a random lag. */
@Injectable()
export class ChannelViewsService {
  private readonly views = new Map<string, ChannelView>();
  private rng = new Rng(1);
  received = 0;
  /** Channels whose inventory endpoint is broken (answers 500), to exercise health alerts. */
  readonly failing = new Set<string>();
  /** Channels whose booking list (the health probe) is broken (answers 500). */
  readonly probeFailing = new Set<string>();
  /** Bookings each channel sold, oldest first (what its booking list shows). */
  private readonly sold = new Map<string, ChannelBookingEntry[]>();

  /** Same seed, same lags. */
  reset(seed: number): void {
    this.views.clear();
    this.sold.clear();
    this.rng = new Rng(seed);
    this.received = 0;
  }

  view(channel: string): ChannelView {
    let v = this.views.get(channel);
    if (!v) {
      v = new ChannelView();
      this.views.set(channel, v);
    }
    return v;
  }

  /** A booking the channel sold; it shows in the channel's booking list. */
  recordSale(channel: string, externalId: string, soldAt = new Date()): void {
    const list = this.sold.get(channel) ?? [];
    list.push({ externalId, soldAt: soldAt.toISOString() });
    this.sold.set(channel, list);
  }

  /** The channel's latest bookings, newest first; empty when it sold nothing. */
  recentBookings(channel: string, limit = 50): ChannelBookingEntry[] {
    return (this.sold.get(channel) ?? []).slice(-limit).reverse();
  }

  receive(channel: string, update: InventoryUpdate): void {
    this.received += 1;
    const delay = this.rng.int(VIEW_APPLY_DELAY_MS.min, VIEW_APPLY_DELAY_MS.max);
    // unref: a pending lag does not keep the process alive at the end of a run.
    setTimeout(() => this.view(channel).apply(update), delay).unref();
  }
}

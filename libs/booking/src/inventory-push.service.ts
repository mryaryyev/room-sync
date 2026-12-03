import { Injectable } from '@nestjs/common';
import type { PoolClient } from 'pg';
import { InventoryService } from '@app/inventory';
import { Footprint, PushCause } from './booking.types';
import { InventoryPushRepository } from './inventory-push.repository';
import { PUSH_MAX_ATTEMPTS } from './push-queue';

/** How long a channel may take to answer one update. */
export const PUSH_TIMEOUT_MS = 3000;

/**
 * Inventory updates to channels, through an outbox: rows are written in the event's
 * transaction, delivered by the worker afterwards, retried on failure.
 * Every channel gets the update, the one that sold too: its own view may be stale.
 */
@Injectable()
export class InventoryPushService {
  constructor(
    private readonly repository: InventoryPushRepository,
    private readonly inventory: InventoryService,
  ) {}

  /** Writes one update per (channel, footprint) with the free count as seen inside `tx`. */
  async record(
    propertyId: string,
    footprints: Footprint[],
    cause: PushCause,
    tx: PoolClient,
  ): Promise<string[]> {
    const ids: string[] = [];
    for (const f of footprints) {
      const free = (await this.inventory.findFreeRooms(f.roomTypeId, f.start, f.occupiedEnd, tx))
        .length;
      ids.push(...(await this.repository.insertForChannels(propertyId, f, free, cause, tx)));
    }
    return ids;
  }

  /**
   * Sends one update to the channel's current URL. Throws when the channel does not accept
   * it (network error, timeout, non-2xx), so the queue retries. Delivered already: no-op.
   */
  async deliver(pushId: string): Promise<void> {
    const pending = await this.repository.findPending(pushId);
    if (!pending) {
      return;
    }
    let delivered = false;
    try {
      const res = await fetch(pending.url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(pending.update),
        signal: AbortSignal.timeout(PUSH_TIMEOUT_MS),
      });
      delivered = res.ok;
    } finally {
      await this.repository.markAttempt(pushId, delivered);
    }
    if (!delivered) {
      throw new Error(`channel did not accept update ${pushId}`);
    }
  }

  /** Undelivered updates older than `graceMs` that still have attempts left. */
  stale(graceMs: number, limit = 500): Promise<string[]> {
    return this.repository.findStale(graceMs, PUSH_MAX_ATTEMPTS, limit);
  }
}

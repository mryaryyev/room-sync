import { Inject, Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { EventEmitter, on } from 'node:events';
import type Redis from 'ioredis';
import { REDIS_CLIENT } from '@app/database';
import { InventoryChange } from './read-model.types';

/** Redis channel the worker publishes to after an event commits. */
export const INVENTORY_CHANGED_CHANNEL = 'room-sync:inventory-changed';

/**
 * "Something changed at this property", across processes: the worker publishes after each
 * processed event, every API process subscribes and hands it to its GraphQL subscribers.
 * Only a signal: clients fetch the data again, so the message never has to match a schema.
 */
@Injectable()
export class InventorySignalService implements OnModuleDestroy {
  private readonly logger = new Logger(InventorySignalService.name);
  private readonly local = new EventEmitter().setMaxListeners(0);
  private subscriber?: Redis;

  constructor(@Inject(REDIS_CLIENT) private readonly redis: Redis) {}

  /** Worker side. A lost signal only delays the screen; it never fails the event. */
  async publish(propertyId: string, changedAt = new Date()): Promise<void> {
    try {
      const message: InventoryChange = { propertyId, changedAt };
      await this.redis.publish(INVENTORY_CHANGED_CHANNEL, JSON.stringify(message));
    } catch (error) {
      this.logger.warn(`inventory signal not sent: ${(error as Error).message}`);
    }
  }

  /**
   * API side: changes of one property until the iterator is returned (the client unsubscribes).
   * Not an async generator: a generator waiting for the next value cannot be closed until one
   * arrives, so its listener would leak; the `on()` iterator closes at once.
   */
  async changes(propertyId: string): Promise<AsyncIterableIterator<InventoryChange>> {
    await this.listen();
    const inner = on(this.local, propertyId);
    const iterator: AsyncIterableIterator<InventoryChange> = {
      next: async () => {
        const r = (await inner.next()) as IteratorResult<[InventoryChange]>;
        return r.done ? { done: true, value: undefined } : { done: false, value: r.value[0] };
      },
      return: async () => {
        await inner.return?.();
        return { done: true, value: undefined };
      },
      [Symbol.asyncIterator]: () => iterator,
    };
    return iterator;
  }

  /** One extra Redis connection per API process, opened on the first subscriber. */
  private async listen(): Promise<void> {
    if (this.subscriber) {
      return;
    }
    this.subscriber = this.redis.duplicate();
    this.subscriber.on('message', (_channel: string, raw: string) => {
      const m = JSON.parse(raw) as { propertyId: string; changedAt: string };
      this.local.emit(m.propertyId, { propertyId: m.propertyId, changedAt: new Date(m.changedAt) });
    });
    await this.subscriber.subscribe(INVENTORY_CHANGED_CHANNEL);
  }

  async onModuleDestroy(): Promise<void> {
    this.local.removeAllListeners();
    await this.subscriber?.quit();
  }
}

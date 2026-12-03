import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { Queue } from 'bullmq';
import { AppConfigService } from '@app/config';
import { PushJob } from './booking.types';
import { bullConnection } from './event-queue';
import { INVENTORY_PUSH_QUEUE, PUSH_JOB_OPTIONS, pushJobId } from './push-queue';

/** Puts outbox rows on the inventory push queue. Queuing the same row twice is a no-op. */
@Injectable()
export class PushQueueService implements OnModuleDestroy {
  private queue?: Queue<PushJob>;

  constructor(private readonly config: AppConfigService) {}

  async enqueue(pushIds: string[]): Promise<void> {
    if (pushIds.length === 0) {
      return;
    }
    this.queue ??= new Queue<PushJob>(INVENTORY_PUSH_QUEUE, {
      connection: bullConnection(this.config.redisUrl),
    });
    await this.queue.addBulk(
      pushIds.map((pushId) => ({
        name: 'push',
        data: { pushId },
        opts: { ...PUSH_JOB_OPTIONS, jobId: pushJobId(pushId) },
      })),
    );
  }

  async onModuleDestroy(): Promise<void> {
    await this.queue?.close();
  }
}

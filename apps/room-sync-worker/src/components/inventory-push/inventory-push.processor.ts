import { Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { Job, Worker } from 'bullmq';
import {
  INVENTORY_PUSH_QUEUE,
  InventoryPushService,
  PushJob,
  PushQueueService,
  bullConnection,
} from '@app/booking';
import { AppConfigService } from '@app/config';

/** How often undelivered outbox rows are checked, and how old they must be. */
export const OUTBOX_SWEEP_EVERY_MS = 10_000;
export const OUTBOX_GRACE_MS = 5_000;

/**
 * Delivers inventory updates to channels (20 at a time; each retried by the queue),
 * and sweeps the outbox for updates whose job was never queued.
 */
@Injectable()
export class InventoryPushProcessor implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(InventoryPushProcessor.name);
  private worker?: Worker<PushJob>;
  private timer?: NodeJS.Timeout;

  constructor(
    private readonly pushes: InventoryPushService,
    private readonly pushQueue: PushQueueService,
    private readonly config: AppConfigService,
  ) {}

  onApplicationBootstrap(): void {
    this.worker = new Worker<PushJob>(
      INVENTORY_PUSH_QUEUE,
      (job: Job<PushJob>) => this.pushes.deliver(job.data.pushId),
      { connection: bullConnection(this.config.redisUrl), concurrency: 20 },
    );
    this.worker.on('failed', (job, error) =>
      this.logger.warn(`push ${job?.data.pushId} attempt ${job?.attemptsMade}: ${error.message}`),
    );
    this.timer = setInterval(() => {
      this.sweep().catch((error: Error) => this.logger.error(`outbox sweep: ${error.message}`));
    }, OUTBOX_SWEEP_EVERY_MS);
  }

  /** Queues undelivered updates older than the grace period. Returns how many were found. */
  async sweep(graceMs = OUTBOX_GRACE_MS): Promise<number> {
    const ids = await this.pushes.stale(graceMs);
    await this.pushQueue.enqueue(ids);
    return ids.length;
  }

  async onModuleDestroy(): Promise<void> {
    clearInterval(this.timer);
    await this.worker?.close();
  }
}

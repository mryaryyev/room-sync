import { Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { Job, Worker } from 'bullmq';
import {
  EventJob,
  EventProcessorService,
  EventResult,
  PushQueueService,
  bullConnection,
  eventQueueName,
} from '@app/booking';
import { AppConfigService } from '@app/config';

/**
 * One BullMQ worker per property, each handling one event at a time (concurrency 1).
 * Properties are read at startup: a property added later needs a worker restart.
 * After an event commits, its inventory updates (already in the outbox) are queued.
 */
@Injectable()
export class ChannelEventsProcessor implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(ChannelEventsProcessor.name);
  private readonly workers: Worker<EventJob, EventResult>[] = [];

  constructor(
    private readonly processor: EventProcessorService,
    private readonly pushQueue: PushQueueService,
    private readonly config: AppConfigService,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    const connection = bullConnection(this.config.redisUrl);
    const propertyIds = await this.processor.propertyIds();
    for (const id of propertyIds) {
      const worker = new Worker<EventJob, EventResult>(
        eventQueueName(id),
        (job: Job<EventJob>) => this.handle(job.data.eventId),
        { connection, concurrency: 1 },
      );
      worker.on('failed', (job, error) =>
        this.logger.error(`event ${job?.data.eventId}: ${error.message}`),
      );
      this.workers.push(worker);
    }
    this.logger.log(`consuming events of ${propertyIds.length} property queue(s)`);
  }

  /**
   * The job's return value is the decision (mode A intake waits for it). If the worker stops
   * between commit and enqueue, the outbox sweep queues the updates later.
   */
  private async handle(eventId: string): Promise<EventResult> {
    const outcome = await this.processor.process(eventId);
    await this.pushQueue.enqueue(outcome.pushIds);
    return outcome.result;
  }

  async onModuleDestroy(): Promise<void> {
    await Promise.all(this.workers.map((w) => w.close()));
  }
}

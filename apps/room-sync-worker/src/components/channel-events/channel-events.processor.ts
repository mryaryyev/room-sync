import { Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { Job, Worker } from 'bullmq';
import {
  EventJob,
  EventProcessorService,
  EventResult,
  bullConnection,
  eventQueueName,
} from '@app/booking';
import { AppConfigService } from '@app/config';

/**
 * One BullMQ worker per property, each handling one event at a time (concurrency 1).
 * Properties are read at startup: a property added later needs a worker restart.
 */
@Injectable()
export class ChannelEventsProcessor implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(ChannelEventsProcessor.name);
  private readonly workers: Worker<EventJob, EventResult>[] = [];

  constructor(
    private readonly processor: EventProcessorService,
    private readonly config: AppConfigService,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    const connection = bullConnection(this.config.redisUrl);
    const propertyIds = await this.processor.propertyIds();
    for (const id of propertyIds) {
      const worker = new Worker<EventJob, EventResult>(
        eventQueueName(id),
        (job: Job<EventJob>) => this.processor.process(job.data.eventId),
        { connection, concurrency: 1 },
      );
      worker.on('failed', (job, error) =>
        this.logger.error(`event ${job?.data.eventId}: ${error.message}`),
      );
      this.workers.push(worker);
    }
    this.logger.log(`consuming events of ${propertyIds.length} property queue(s)`);
  }

  async onModuleDestroy(): Promise<void> {
    await Promise.all(this.workers.map((w) => w.close()));
  }
}

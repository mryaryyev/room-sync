import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { Queue, QueueEvents } from 'bullmq';
import { ChannelEvent, ChannelEventType, ChannelMode, IntakeResult } from '@app/contracts';
import { AppConfigService } from '@app/config';
import { EventResult } from './booking.enum';
import { ChannelNotFoundError, DecisionPendingError } from './booking.errors';
import { BookingRepository } from './booking.repository';
import { Channel, EventJob } from './booking.types';
import { EVENT_JOB_OPTIONS, bullConnection, eventQueueName } from './event-queue';

/** How long a mode A channel waits for the decision before it gets 503 (and retries). */
export const MODE_A_WAIT_MS = 5000;

interface PropertyQueue {
  queue: Queue<EventJob>;
  events: QueueEvents;
}

/**
 * Receives channel events: stores each one once (inbox) and queues it for the property's
 * worker. Mode B gets an answer at once; a mode A BOOK waits for the worker's decision.
 */
@Injectable()
export class IntakeService implements OnModuleDestroy {
  private readonly queues = new Map<string, PropertyQueue>();

  constructor(
    private readonly repository: BookingRepository,
    private readonly config: AppConfigService,
  ) {}

  async receive(channelCode: string, event: ChannelEvent): Promise<IntakeResult> {
    const channel = await this.repository.findChannel(channelCode);
    if (!channel) {
      throw new ChannelNotFoundError(channelCode);
    }
    const waitsForDecision = channel.mode === ChannelMode.A && event.type === ChannelEventType.BOOK;
    const eventId = await this.repository.insertEvent(channel.id, event);
    if (!eventId) {
      return this.duplicateAnswer(channel, event, waitsForDecision);
    }

    const { queue, events } = this.queueFor(channel.propertyId);
    const job = await queue.add('event', { eventId }, EVENT_JOB_OPTIONS);
    if (!waitsForDecision) {
      return IntakeResult.ACCEPTED;
    }
    let result: EventResult;
    try {
      result = (await job.waitUntilFinished(events, MODE_A_WAIT_MS)) as EventResult;
    } catch {
      // Timed out (or the job failed): stored and queued, the channel retries.
      throw new DecisionPendingError(eventId);
    }
    return result === EventResult.REJECTED ? IntakeResult.REJECTED : IntakeResult.ACCEPTED;
  }

  /**
   * A retry repeats the first decision: a refused mode A booking stays refused.
   * A mode A BOOK whose decision is still pending gets 503 again, never DUPLICATE:
   * the channel would read DUPLICATE as "sell", and the worker may still refuse it.
   */
  private async duplicateAnswer(
    channel: Channel,
    event: ChannelEvent,
    waitsForDecision: boolean,
  ): Promise<IntakeResult> {
    const stored = await this.repository.findStoredEvent(
      channel.id,
      event.externalId,
      event.version,
    );
    if (stored?.result === EventResult.REJECTED) {
      return IntakeResult.REJECTED;
    }
    if (waitsForDecision && stored && stored.result === null) {
      throw new DecisionPendingError(stored.id);
    }
    return IntakeResult.DUPLICATE;
  }

  private queueFor(propertyId: string): PropertyQueue {
    let entry = this.queues.get(propertyId);
    if (!entry) {
      const connection = bullConnection(this.config.redisUrl);
      const name = eventQueueName(propertyId);
      entry = {
        queue: new Queue<EventJob>(name, { connection }),
        events: new QueueEvents(name, { connection }),
      };
      this.queues.set(propertyId, entry);
    }
    return entry;
  }

  async onModuleDestroy(): Promise<void> {
    for (const { queue, events } of this.queues.values()) {
      await events.close();
      await queue.close();
    }
    this.queues.clear();
  }
}

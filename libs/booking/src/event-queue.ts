/**
 * One queue per property, processed with concurrency 1: events of a property are handled
 * strictly one after another, different properties in parallel (like a Kafka partition key).
 * Open-source BullMQ has no per-key groups, so the key is in the queue name.
 */
export const eventQueueName = (propertyId: string): string => `channel-events-p${propertyId}`;

/** BullMQ needs its own Redis connections with no per-command retry limit. */
export function bullConnection(url: string): { url: string; maxRetriesPerRequest: null } {
  return { url, maxRetriesPerRequest: null };
}

/** A failed job (deadlock, lost connection) is retried; the processor is idempotent. */
export const EVENT_JOB_OPTIONS = {
  removeOnComplete: 1000,
  attempts: 3,
  backoff: { type: 'exponential', delay: 200 },
} as const;

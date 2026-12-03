/** One shared queue delivers inventory updates to all channels. */
export const INVENTORY_PUSH_QUEUE = 'inventory-push';

export const PUSH_MAX_ATTEMPTS = 5;

/** 5 attempts, 200 ms, 400 ms, 800 ms, 1.6 s apart. Failed jobs are kept, so the id stays taken. */
export const PUSH_JOB_OPTIONS = {
  attempts: PUSH_MAX_ATTEMPTS,
  backoff: { type: 'exponential', delay: 200 },
  removeOnComplete: 1000,
} as const;

/** The same update is never queued twice: the outbox sweep and the worker use this id. */
export const pushJobId = (pushId: string): string => `push-${pushId}`;

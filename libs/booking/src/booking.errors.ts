import { DomainError, DomainErrorKind, Message } from '@app/common';

export class ChannelNotFoundError extends DomainError {
  readonly kind = DomainErrorKind.NOT_FOUND;

  constructor(readonly code: string) {
    super(Message.CHANNEL_NOT_FOUND, `unknown channel ${code}`);
  }
}

export class ChannelEventNotFoundError extends DomainError {
  readonly kind = DomainErrorKind.NOT_FOUND;

  constructor(readonly eventId: string) {
    super(Message.NOT_FOUND, `channel event ${eventId} not found`);
  }
}

/**
 * Mode A: the decision was not ready in time. The event is stored and queued;
 * the channel retries and gets the stored decision then.
 */
export class DecisionPendingError extends DomainError {
  readonly kind = DomainErrorKind.UNAVAILABLE;

  constructor(readonly eventId: string) {
    super(Message.DECISION_PENDING, `no decision yet for event ${eventId}`);
  }
}

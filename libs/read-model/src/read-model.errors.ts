import { DomainError, DomainErrorKind, Message } from '@app/common';

export class PropertyNotFoundError extends DomainError {
  readonly kind = DomainErrorKind.NOT_FOUND;

  constructor(readonly propertyId: string) {
    super(Message.PROPERTY_NOT_FOUND, `property ${propertyId} not found`);
  }
}

export class InvalidTimeRangeError extends DomainError {
  readonly kind = DomainErrorKind.INVALID_INPUT;

  constructor(from: Date, to: Date) {
    super(Message.INVALID_TIME_RANGE, `bad range ${from.toISOString()} – ${to.toISOString()}`);
  }
}

import { DomainError, DomainErrorKind, Message } from '@app/common';

export class RoomNotFoundError extends DomainError {
  readonly kind = DomainErrorKind.NOT_FOUND;

  constructor(propertyId: string, number: string) {
    super(Message.ROOM_NOT_FOUND, `room ${number} not found at property ${propertyId}`);
  }
}

export class InvalidBlockRangeError extends DomainError {
  readonly kind = DomainErrorKind.INVALID_INPUT;

  constructor(detail: string) {
    super(Message.INVALID_BLOCK_RANGE, detail);
  }
}

export class BlockNotFoundError extends DomainError {
  readonly kind = DomainErrorKind.NOT_FOUND;

  constructor(blockId: string) {
    super(Message.BLOCK_NOT_FOUND, `active block ${blockId} not found`);
  }
}

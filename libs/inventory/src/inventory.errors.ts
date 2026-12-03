import { DomainError, DomainErrorKind, Message } from '@app/common';

/** The room is already held for an overlapping range (PostgreSQL exclusion violation 23P01). */
export class RoomUnavailableError extends DomainError {
  readonly kind = DomainErrorKind.CONFLICT;

  constructor(readonly roomId: string) {
    super(Message.ROOM_UNAVAILABLE, `room ${roomId} is held for an overlapping range`);
  }
}

export class ProductNotFoundError extends DomainError {
  readonly kind = DomainErrorKind.NOT_FOUND;

  constructor(readonly productId: string) {
    super(Message.PRODUCT_NOT_FOUND, `product ${productId} not found`);
  }
}

/** The date or time does not fit the product (bad format, outside the selling window, ...). */
export class InvalidStayRequestError extends DomainError {
  readonly kind = DomainErrorKind.INVALID_INPUT;

  constructor(detail: string) {
    super(Message.INVALID_STAY_REQUEST, detail);
  }
}

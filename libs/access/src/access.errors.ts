import { DomainError, DomainErrorKind, Message } from '@app/common';

/** A token was sent but matches none of ACCESS_TOKENS. */
export class InvalidAccessTokenError extends DomainError {
  readonly kind = DomainErrorKind.UNAUTHENTICATED;

  constructor() {
    super(Message.ACCESS_TOKEN_INVALID);
  }
}

export class WriteAccessRequiredError extends DomainError {
  readonly kind = DomainErrorKind.FORBIDDEN;

  constructor(name: string) {
    super(Message.WRITE_ACCESS_REQUIRED, `${name} has no write scope`);
  }
}

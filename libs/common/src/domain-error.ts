import { Message } from './message.enum';

/** What went wrong, independent of the transport. The exception filter maps it to HTTP/GraphQL. */
export enum DomainErrorKind {
  NOT_FOUND = 'NOT_FOUND',
  CONFLICT = 'CONFLICT',
  INVALID_INPUT = 'INVALID_INPUT',
  UNAVAILABLE = 'UNAVAILABLE',
  UNAUTHENTICATED = 'UNAUTHENTICATED',
  FORBIDDEN = 'FORBIDDEN',
}

/**
 * Base class for errors thrown by lib services. Libs never throw HTTP exceptions;
 * each domain extends this class in its own `<domain>.errors.ts`.
 */
export abstract class DomainError extends Error {
  abstract readonly kind: DomainErrorKind;

  protected constructor(
    readonly publicMessage: Message,
    detail?: string,
  ) {
    super(detail ?? publicMessage);
    this.name = new.target.name;
  }
}

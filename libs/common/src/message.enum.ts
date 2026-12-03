/** User-facing messages. Every text an API client can see comes from here. */
export enum Message {
  DEPENDENCY_DOWN = 'A required service is not available',
  NOT_FOUND = 'The requested item was not found',
  CONFLICT = 'The request conflicts with the current state',
  INVALID_INPUT = 'The request is not valid',
  UNAVAILABLE = 'The service cannot answer right now, try again',
}

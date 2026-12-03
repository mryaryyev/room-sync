/** User-facing messages. Every text an API client can see comes from here. */
export enum Message {
  DEPENDENCY_DOWN = 'A required service is not available',
  NOT_FOUND = 'The requested item was not found',
  CONFLICT = 'The request conflicts with the current state',
  INVALID_INPUT = 'The request is not valid',
  UNAVAILABLE = 'The service cannot answer right now, try again',

  // Inventory
  ROOM_UNAVAILABLE = 'The room is not available for the requested time',
  PRODUCT_NOT_FOUND = 'The product was not found',
  INVALID_STAY_REQUEST = 'The requested date or time cannot be booked for this product',

  // Booking intake
  CHANNEL_NOT_FOUND = 'The sales channel is not known',
  DECISION_PENDING = 'The booking is stored but not decided yet, send it again',

  // Dashboard reads
  PROPERTY_NOT_FOUND = 'The property was not found',
  INVALID_TIME_RANGE = 'The time range must start before it ends and be at most 31 days long',

  // Operator actions (blocks)
  ROOM_NOT_FOUND = 'The room was not found at this property',
  INVALID_BLOCK_RANGE = 'A block needs local times YYYY-MM-DDTHH:MM, must end after it starts and after now, and be at most 31 days long',
  BLOCK_NOT_FOUND = 'The block was not found or is already released',

  // Access
  ACCESS_TOKEN_INVALID = 'The access token is not valid',
  WRITE_ACCESS_REQUIRED = 'This action needs an access token with write scope',

  // Simulator
  SIMULATED_CHANNEL_DOWN = 'This simulated channel does not accept inventory updates',
}

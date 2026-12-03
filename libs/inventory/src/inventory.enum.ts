/** Matches the `product_kind` enum in PostgreSQL. */
export enum ProductKind {
  OVERNIGHT = 'OVERNIGHT',
  HOURLY = 'HOURLY',
}

/** Matches the `assignment_kind` enum: a guest's stay or an owner's block. */
export enum AssignmentKind {
  STAY = 'STAY',
  BLOCK = 'BLOCK',
}

/** Why a room is held. STAY: ASSIGNED / UPGRADE; BLOCK: MAINTENANCE / STOP_SELL. */
export enum HoldReason {
  ASSIGNED = 'ASSIGNED',
  UPGRADE = 'UPGRADE',
  MAINTENANCE = 'MAINTENANCE',
  STOP_SELL = 'STOP_SELL',
}

/** Why the owner takes a room off sale. Matches the BLOCK reasons of `assignment`. */
export enum BlockReason {
  MAINTENANCE = 'MAINTENANCE',
  STOP_SELL = 'STOP_SELL',
}

/** Which door the action came through. */
export enum ActionSource {
  MCP = 'MCP',
  GRAPHQL = 'GRAPHQL',
}

export enum OperatorActionKind {
  BLOCK_ROOM = 'BLOCK_ROOM',
  RELEASE_BLOCK = 'RELEASE_BLOCK',
}

/** How the person confirmed the action. */
export enum Confirmation {
  /** The MCP server asked the person (elicitation); the model cannot answer it. */
  ELICITATION = 'ELICITATION',
  /** The MCP client's own permission prompt for a destructive tool. */
  CLIENT = 'CLIENT',
  /** A GraphQL caller with write access; its own screen asks the person. */
  CALLER = 'CALLER',
}

export enum ActionOutcome {
  APPLIED = 'APPLIED',
  /** The person said no. */
  DECLINED = 'DECLINED',
  /** The room was taken between the preview and the write. */
  REFUSED = 'REFUSED',
}

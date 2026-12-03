/** A command the CLI can run: `room-sync-cli <name> [args...]`. */
export interface CliCommand {
  readonly name: string;
  readonly description: string;
  /** Returns the process exit code. */
  run(args: string[]): Promise<number>;
}

/** Injection token for the list of registered commands. */
export const CLI_COMMANDS = Symbol('CLI_COMMANDS');

import { Inject, Injectable, Logger } from '@nestjs/common';
import { CLI_COMMANDS, CliCommand } from './cli-command';

/** Picks the command named in argv and runs it. Unknown or missing names print the list. */
@Injectable()
export class CliRunner {
  private readonly logger = new Logger('Cli');

  constructor(@Inject(CLI_COMMANDS) private readonly commands: CliCommand[]) {}

  async run(argv: string[]): Promise<number> {
    const [name, ...args] = argv;
    const command = this.commands.find((c) => c.name === name);
    if (!command) {
      if (name) {
        this.logger.error(`unknown command: ${name}`);
      }
      this.logger.log(
        `commands: ${this.commands.map((c) => `${c.name} (${c.description})`).join(', ')}`,
      );
      return 1;
    }
    return command.run(args);
  }
}

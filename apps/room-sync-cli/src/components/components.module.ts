import { Module } from '@nestjs/common';
import { CLI_COMMANDS, CliCommand } from '../cli-command';
import { CliRunner } from '../cli-runner';
import { HealthCheckCommand } from './health-check/health-check.command';
import { HealthCheckModule } from './health-check/health-check.module';

/** Every CLI command is registered here: import its module and add it to CLI_COMMANDS. */
@Module({
  imports: [HealthCheckModule],
  providers: [
    {
      provide: CLI_COMMANDS,
      inject: [HealthCheckCommand],
      useFactory: (...commands: CliCommand[]) => commands,
    },
    CliRunner,
  ],
  exports: [CliRunner],
})
export class ComponentsModule {}

import { Module } from '@nestjs/common';
import { CLI_COMMANDS, CliCommand } from '../cli-command';
import { CliRunner } from '../cli-runner';
import { HealthCheckCommand } from './health-check/health-check.command';
import { HealthCheckModule } from './health-check/health-check.module';
import { MigrateCommand } from './migrate/migrate.command';
import { MigrateModule } from './migrate/migrate.module';
import { SeedCommand } from './seed/seed.command';
import { SeedModule } from './seed/seed.module';

/** Every CLI command is registered here: import its module and add it to CLI_COMMANDS. */
@Module({
  imports: [HealthCheckModule, MigrateModule, SeedModule],
  providers: [
    {
      provide: CLI_COMMANDS,
      inject: [HealthCheckCommand, MigrateCommand, SeedCommand],
      useFactory: (...commands: CliCommand[]) => commands,
    },
    CliRunner,
  ],
  exports: [CliRunner],
})
export class ComponentsModule {}

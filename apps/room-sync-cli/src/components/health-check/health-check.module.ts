import { Module } from '@nestjs/common';
import { DatabaseModule } from '@app/database';
import { HealthCheckCommand } from './health-check.command';

@Module({
  imports: [DatabaseModule],
  providers: [HealthCheckCommand],
  exports: [HealthCheckCommand],
})
export class HealthCheckModule {}

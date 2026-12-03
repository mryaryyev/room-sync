import { Module } from '@nestjs/common';
import { DatabaseModule } from '@app/database';
import { HealthController } from './health.controller';
import { HealthResolver } from './health.resolver';

@Module({
  imports: [DatabaseModule],
  controllers: [HealthController],
  providers: [HealthResolver],
})
export class HealthModule {}

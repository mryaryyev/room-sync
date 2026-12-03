import { Module } from '@nestjs/common';
import { HealthModule } from './health/health.module';

/** Every feature of the API is registered here. */
@Module({
  imports: [HealthModule],
})
export class ComponentsModule {}

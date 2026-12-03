import { Module } from '@nestjs/common';
import { ChannelIntakeModule } from './channel-intake/channel-intake.module';
import { HealthModule } from './health/health.module';

/** Every feature of the API is registered here. */
@Module({
  imports: [ChannelIntakeModule, HealthModule],
})
export class ComponentsModule {}

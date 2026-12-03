import { Module } from '@nestjs/common';
import { ChannelHealthModule } from './channel-health/channel-health.module';
import { ChannelIntakeModule } from './channel-intake/channel-intake.module';
import { HealthModule } from './health/health.module';

/** Every feature of the API is registered here. */
@Module({
  imports: [ChannelHealthModule, ChannelIntakeModule, HealthModule],
})
export class ComponentsModule {}

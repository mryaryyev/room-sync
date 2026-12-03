import { Module } from '@nestjs/common';
import { BoardModule } from './board/board.module';
import { ChannelHealthModule } from './channel-health/channel-health.module';
import { ChannelIntakeModule } from './channel-intake/channel-intake.module';
import { HealthModule } from './health/health.module';

/** Every feature of the API is registered here. */
@Module({
  imports: [BoardModule, ChannelHealthModule, ChannelIntakeModule, HealthModule],
})
export class ComponentsModule {}

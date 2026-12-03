import { Module } from '@nestjs/common';
import { ChannelEventsModule } from './channel-events/channel-events.module';

/** Every feature of the worker (queue processors, scheduled jobs) is registered here. */
@Module({
  imports: [ChannelEventsModule],
})
export class ComponentsModule {}

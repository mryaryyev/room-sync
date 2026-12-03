import { Module } from '@nestjs/common';
import { ChannelEventsModule } from './channel-events/channel-events.module';
import { ChannelHealthModule } from './channel-health/channel-health.module';
import { InventoryPushModule } from './inventory-push/inventory-push.module';

/** Every feature of the worker (queue processors, scheduled jobs) is registered here. */
@Module({
  imports: [ChannelEventsModule, ChannelHealthModule, InventoryPushModule],
})
export class ComponentsModule {}

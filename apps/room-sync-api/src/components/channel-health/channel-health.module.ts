import { Module } from '@nestjs/common';
import { ChannelHealthModule as ChannelHealthLibModule } from '@app/channel-health';
import { ChannelHealthResolver } from './channel-health.resolver';

@Module({
  imports: [ChannelHealthLibModule],
  providers: [ChannelHealthResolver],
})
export class ChannelHealthModule {}

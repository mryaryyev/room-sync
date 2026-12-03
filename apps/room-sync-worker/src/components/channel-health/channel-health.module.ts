import { Module } from '@nestjs/common';
import { ChannelHealthModule as ChannelHealthLibModule } from '@app/channel-health';
import { ChannelHealthChecker } from './channel-health.checker';

@Module({
  imports: [ChannelHealthLibModule],
  providers: [ChannelHealthChecker],
})
export class ChannelHealthModule {}

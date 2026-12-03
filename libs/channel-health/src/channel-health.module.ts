import { Module } from '@nestjs/common';
import { DatabaseModule } from '@app/database';
import { ChannelHealthRepository } from './channel-health.repository';
import { ChannelHealthService } from './channel-health.service';

/** Channel connection health: probes, silence and failing inventory updates. Needs AppConfigModule. */
@Module({
  imports: [DatabaseModule],
  providers: [ChannelHealthRepository, ChannelHealthService],
  exports: [ChannelHealthService],
})
export class ChannelHealthModule {}

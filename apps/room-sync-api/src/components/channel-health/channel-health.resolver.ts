import { Query, Resolver } from '@nestjs/graphql';
import { ChannelHealthService } from '@app/channel-health';
import { ChannelHealthDto } from './dto/channel-health.dto';

@Resolver(() => ChannelHealthDto)
export class ChannelHealthResolver {
  constructor(private readonly health: ChannelHealthService) {}

  /** Every channel: last event, last delivered inventory update, open alerts. */
  @Query(() => [ChannelHealthDto])
  channelHealth(): Promise<ChannelHealthDto[]> {
    return this.health.overview();
  }
}

import { Module } from '@nestjs/common';
import { BookingModule } from '@app/booking';
import { ChannelEventsProcessor } from './channel-events.processor';

@Module({
  imports: [BookingModule],
  providers: [ChannelEventsProcessor],
})
export class ChannelEventsModule {}

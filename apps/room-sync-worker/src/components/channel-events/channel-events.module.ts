import { Module } from '@nestjs/common';
import { BookingModule } from '@app/booking';
import { ReadModelModule } from '@app/read-model';
import { ChannelEventsProcessor } from './channel-events.processor';

@Module({
  imports: [BookingModule, ReadModelModule],
  providers: [ChannelEventsProcessor],
})
export class ChannelEventsModule {}

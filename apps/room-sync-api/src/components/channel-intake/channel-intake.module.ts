import { Module } from '@nestjs/common';
import { BookingModule } from '@app/booking';
import { ChannelIntakeController } from './channel-intake.controller';

@Module({
  imports: [BookingModule],
  controllers: [ChannelIntakeController],
})
export class ChannelIntakeModule {}
